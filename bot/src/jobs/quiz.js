const cron = require('node-cron');
const supabase = require('../config/supabase');
const { getConfiguredGroupChat } = require('../utils/telegramDelivery');
const {
  buildDailyLeaderboardMessage,
  buildQuizDelivery,
  buildQuizShareMessage,
  getTashkentDate,
  isQuizSendTime,
} = require('../utils/quiz');

const SHARE_QUERY = 'quiz_share';

function getGroupLink(chat) {
  const configuredLink = String(process.env.TELEGRAM_GROUP_LINK || '').trim();
  const link = configuredLink || chat.invite_link || (chat.username && `https://t.me/${chat.username}`);
  if (!link || !/^https:\/\/t\.me\//i.test(link)) {
    throw new Error('Quiz uchun TELEGRAM_GROUP_LINK yoki guruh invite linki sozlanmagan');
  }
  return link;
}

async function getQuizSetting() {
  const { data, error } = await supabase
    .from('quiz_settings')
    .select('is_enabled')
    .eq('id', true)
    .single();
  if (error) throw error;
  return data.is_enabled;
}

async function sendNextQuizQuestion(bot, now = new Date()) {
  if (!isQuizSendTime(now)) return { sent: false, reason: 'outside_schedule' };
  if (!(await getQuizSetting())) return { sent: false, reason: 'disabled' };

  const { chatId, chat } = await getConfiguredGroupChat(bot);
  const groupLink = getGroupLink(chat);
  const { data: questions, error: claimError } = await supabase.rpc('claim_next_quiz_question');
  if (claimError) throw claimError;
  const question = questions?.[0];
  if (!question) return { sent: false, reason: 'empty' };

  let pollSent = false;
  try {
    const delivery = buildQuizDelivery(question.question, Boolean(question.image_file_id));

    if (question.image_file_id) {
      if (delivery.photoCaption) {
        await bot.telegram.sendPhoto(chatId, question.image_file_id, {
          caption: delivery.photoCaption,
        });
      } else {
        await bot.telegram.sendPhoto(chatId, question.image_file_id);
      }
    } else if (delivery.precedingMessage) {
      await bot.telegram.sendMessage(chatId, delivery.precedingMessage);
    }

    const pollMessage = await bot.telegram.sendPoll(
      chatId,
      delivery.pollQuestion,
      question.options,
      {
        type: 'quiz',
        correct_option_id: question.correct_option_id,
        is_anonymous: false,
      }
    );
    pollSent = true;

    const quizDate = getTashkentDate(now);
    const { error: completeError } = await supabase.rpc('complete_quiz_question', {
      p_question_id: question.id,
      p_poll_id: pollMessage.poll.id,
      p_group_chat_id: chatId,
      p_message_id: pollMessage.message_id,
      p_quiz_date: quizDate,
    });
    if (completeError) throw completeError;

    try {
      await bot.telegram.sendMessage(chatId, buildQuizShareMessage(groupLink), {
        reply_to_message_id: pollMessage.message_id,
        reply_markup: {
          inline_keyboard: [[{
            text: '📤 Guruhlarga / do‘stlarga ulashish',
            switch_inline_query: SHARE_QUERY,
          }]],
        },
      });
    } catch (shareError) {
      console.error('Quiz ulashish xabari yuborilmadi:', shareError.message);
    }

    return { sent: true, pollId: pollMessage.poll.id };
  } catch (error) {
    if (!pollSent) {
      const { error: releaseError } = await supabase
        .from('quiz_questions')
        .update({ claimed_at: null })
        .eq('id', question.id)
        .eq('is_sent', false);
      if (releaseError) {
        console.error('Quiz savoli bandligini bo‘shatib bo‘lmadi:', releaseError.message);
      }
    }
    throw error;
  }
}

async function sendDailyQuizLeaderboard(bot, date = getTashkentDate()) {
  const { data: claimed, error: claimError } = await supabase.rpc('claim_quiz_daily_report', {
    p_report_date: date,
  });
  if (claimError) throw claimError;
  if (!claimed) return { sent: false, reason: 'already_claimed' };

  try {
    const leaderboard = await getDailyQuizLeaderboard(date);
    const { chatId } = await getConfiguredGroupChat(bot);
    await bot.telegram.sendMessage(chatId, leaderboard.message);
    const { error: sentError } = await supabase
      .from('quiz_daily_reports')
      .update({ sent_at: new Date().toISOString(), claimed_at: null })
      .eq('report_date', date);
    if (sentError) throw sentError;
    return { sent: true, count: leaderboard.entries.length };
  } catch (error) {
    const { error: releaseError } = await supabase
      .from('quiz_daily_reports')
      .update({ claimed_at: null })
      .eq('report_date', date)
      .is('sent_at', null);
    if (releaseError) {
      console.error('Quiz reytingi bandligini bo‘shatib bo‘lmadi:', releaseError.message);
    }
    throw error;
  }
}

async function getDailyQuizLeaderboard(date = getTashkentDate()) {
  const { data: scores, error: scoresError } = await supabase
    .from('quiz_daily_scores')
    .select('telegram_id, correct_count, answered_count')
    .eq('score_date', date)
    .gt('answered_count', 0)
    .order('correct_count', { ascending: false })
    .order('answered_count', { ascending: false })
    .order('telegram_id', { ascending: true })
    .limit(10);
  if (scoresError) throw scoresError;

  const userIds = (scores || []).map((score) => score.telegram_id);
  let users = [];
  if (userIds.length > 0) {
    const { data, error } = await supabase
      .from('bot_users')
      .select('telegram_id, full_name')
      .in('telegram_id', userIds);
    if (error) throw error;
    users = data || [];
  }
  const namesById = new Map(users.map((user) => [String(user.telegram_id), user.full_name]));
  const entries = (scores || []).map((score) => ({
    ...score,
    full_name: namesById.get(String(score.telegram_id)) || `Foydalanuvchi ${score.telegram_id}`,
  }));
  return { entries, message: buildDailyLeaderboardMessage(date, entries) };
}

function startQuizJobs(bot) {
  let quizSendRunning = false;
  const tasks = [];

  tasks.push(cron.schedule(
    '*/10 8-23 * * *',
    async () => {
      if (quizSendRunning) {
        console.warn('Avto-quiz sikli oldingisi tugamagani uchun o‘tkazib yuborildi.');
        return;
      }

      quizSendRunning = true;
      try {
        const result = await sendNextQuizQuestion(bot);
        if (result.sent) console.log(`Quiz yuborildi (poll ${result.pollId})`);
      } catch (error) {
        console.error('Avto-quiz yuborish xatosi:', error.message);
      } finally {
        quizSendRunning = false;
      }
    },
    { timezone: 'Asia/Tashkent' }
  ));

  tasks.push(cron.schedule(
    '59 23 * * *',
    async () => {
      try {
        const result = await sendDailyQuizLeaderboard(bot);
        if (result.sent) console.log(`Quiz reytingi yuborildi (${result.count} ishtirokchi)`);
      } catch (error) {
        console.error('Quiz kunlik reytingi xatosi:', error.message);
      }
    },
    { timezone: 'Asia/Tashkent' }
  ));

  return tasks;
}

function buildInlineQuizShareResult(groupLink) {
  return {
    type: 'article',
    id: 'quiz_share',
    title: 'SMARTIX Quizni ulashish',
    description: 'Quiz guruhiga do‘stlaringizni taklif qiling',
    input_message_content: {
      message_text: buildQuizShareMessage(groupLink),
    },
    reply_markup: {
      inline_keyboard: [[{
        text: 'Quiz guruhiga qo‘shilish',
        url: groupLink,
      }]],
    },
  };
}

module.exports = {
  buildInlineQuizShareResult,
  getDailyQuizLeaderboard,
  getGroupLink,
  sendDailyQuizLeaderboard,
  sendNextQuizQuestion,
  startQuizJobs,
};
