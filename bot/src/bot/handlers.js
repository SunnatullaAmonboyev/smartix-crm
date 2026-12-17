const { Markup } = require('telegraf');
const supabase = require('../config/supabase');
const { isTestAvailable } = require('../utils/testSchedule');
const {
  broadcastMessage,
  getConfiguredGroupChat,
  isAdminUser,
  sendPrivateMessage,
} = require('../utils/telegramDelivery');
const { normalizeAnswerKey, parseTestDuration } = require('../utils/testWizard');
const {
  getLargestPhotoFileId,
  normalizeQuizQuestion,
  parseCorrectOption,
} = require('../utils/quiz');
const {
  buildInlineQuizShareResult,
  getDailyQuizLeaderboard,
  getGroupLink,
} = require('../jobs/quiz');

const testSessions = new Map();
const adminWizards = new Map();
const TEST_CREATE_BUTTON = '📝 Test tashkil etish';
const BROADCAST_BUTTON = '📢 Xabar yuborish';
const QUIZ_MENU_BUTTON = '🧠 Quiz bo‘limi';
const QUIZ_ADD_BUTTON = '➕ Savol qo‘shish';
const QUIZ_STATUS_BUTTON = '📊 Baza holati';
const QUIZ_TOGGLE_ON_BUTTON = '▶️ Quizni yoqish';
const QUIZ_TOGGLE_OFF_BUTTON = '⏸ To‘xtatish';
const QUIZ_LEADERBOARD_BUTTON = '🏆 Bugungi reyting';
const QUIZ_BACK_BUTTON = '⬅️ Asosiy menyu';
const MINI_APP_BUTTON = '🚀 SMARTIX Mini App ni ochish';
const GUEST_MESSAGE = 'Siz mehmon sifatida ro‘yxatga olindingiz, olimpiada va e’lonlar haqida xabar olib turasiz.';

function normalizePhone(phone) {
  return String(phone || '').replace(/\D/g, '');
}

function escapeHtml(value) {
  return String(value || '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character]);
}

async function ensureBotUser(ctx, refCode = null, profileUpdates = {}) {
  const tgId = String(ctx.from.id);
  const fullName = [ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(' ') || 'Foydalanuvchi';
  const username = ctx.from.username || null;

  const { data: existing, error: existingError } = await supabase
    .from('bot_users')
    .select('telegram_id, full_name, username, phone, is_guest, referral_count, bonus_points')
    .eq('telegram_id', tgId)
    .maybeSingle();
  if (existingError) throw existingError;

  if (existing) {
    const { data: updated, error: updateError } = await supabase
      .from('bot_users')
      .update({ full_name: fullName, username, ...profileUpdates })
      .eq('telegram_id', tgId)
      .select()
      .single();
    if (updateError) throw updateError;
    return updated;
  }

  let validRef = null;
  if (refCode && refCode !== tgId) {
    const { data: referrer, error: referrerError } = await supabase
      .from('bot_users')
      .select('telegram_id, referral_count, bonus_points')
      .eq('telegram_id', refCode)
      .maybeSingle();
    if (referrerError) throw referrerError;

    if (referrer) {
      validRef = refCode;
      const { error: referralUpdateError } = await supabase
        .from('bot_users')
        .update({
          referral_count: (Number(referrer.referral_count) || 0) + 1,
          bonus_points: (Number(referrer.bonus_points) || 0) + 20,
        })
        .eq('telegram_id', refCode);
      if (referralUpdateError) throw referralUpdateError;

      try {
        await sendPrivateMessage(
          ctx,
          refCode,
          `🎉 Sizning havolangiz orqali yangi do‘stingiz (${fullName}) qo‘shildi! (+20 ball)`
        );
      } catch (error) {
        console.error('Taklif xabari yuborilmadi:', error.message);
      }
    }
  }

  const { data: created, error: createError } = await supabase
    .from('bot_users')
    .insert({
      telegram_id: tgId,
      full_name: fullName,
      username,
      phone: profileUpdates.phone || null,
      is_guest: Object.prototype.hasOwnProperty.call(profileUpdates, 'is_guest')
        ? profileUpdates.is_guest
        : !isAdminUser(ctx.from),
      referred_by: validRef,
      referral_count: 0,
      bonus_points: 0,
    })
    .select()
    .single();
  if (createError?.code === '23505') {
    return ensureBotUser(ctx, null, profileUpdates);
  }
  if (createError) throw createError;

  return created;
}

async function sendStudentSummary(ctx, studentIds) {
  const { data: students, error } = await supabase
    .from('students')
    .select('id, student_code, full_name, enrollments(status, lessons_attended_in_cycle, current_cycle, groups(name, lessons_per_cycle))')
    .in('id', studentIds);

  if (error) {
    console.error('O‘quvchi ma’lumotlarini yuklab bo‘lmadi:', error.message);
    return ctx.reply('O‘quvchi ma’lumotlarini hozir yuklab bo‘lmadi. Keyinroq urinib ko‘ring.');
  }
  if (!students || students.length === 0) return;

  for (const s of students) {
    const activeEnrollments = (s.enrollments || []).filter((enrollment) => enrollment.status === 'active');
    const groupLines = activeEnrollments.map((enrollment) => {
      const groupName = enrollment.groups?.name || 'Guruh';
      const attended = enrollment.lessons_attended_in_cycle ?? 0;
      const total = enrollment.groups?.lessons_per_cycle ?? 13;
      return `• ${groupName}: ${attended} / ${total} dars`;
    });

    await ctx.reply(
      `✅ Muvaffaqiyatli ulandi!\n\n` +
        `🎓 O‘quvchi: ${s.full_name} (ID: ${s.student_code})\n` +
        `📚 Guruhlar:\n${groupLines.length ? groupLines.join('\n') : 'Guruh biriktirilmagan'}`
    );
  }
}

async function getLinkedStudentId(telegramId) {
  const { data: contacts, error } = await supabase
    .from('student_contacts')
    .select('student_id')
    .eq('telegram_chat_id', telegramId);
  if (error) throw error;

  const studentIds = [...new Set((contacts || []).map((contact) => contact.student_id))];
  return studentIds.length === 1 ? studentIds[0] : null;
}

async function startInteractiveTest(ctx, testId) {
  const tgId = String(ctx.from.id);
  await ensureBotUser(ctx);

  const { data: test, error: testError } = await supabase
    .from('online_tests')
    .select('*')
    .eq('id', testId)
    .maybeSingle();

  if (testError) throw testError;
  if (!test) return ctx.reply('❌ Bunday test topilmadi.');
  if (!isTestAvailable(test)) {
    return ctx.reply('⏰ Bu test hozir ishlash uchun ochiq emas.');
  }

  const { data: existingSub } = await supabase
    .from('test_submissions')
    .select('id, correct_count')
    .eq('test_id', test.id)
    .eq('telegram_id', tgId)
    .maybeSingle();

  if (existingSub) {
    return ctx.reply(
    `ℹ️ Siz <b>${escapeHtml(test.title)}</b> testini allaqachon ishlagansiz.\nNatijangiz: <b>${existingSub.correct_count}/${test.question_count}</b>`,
      { parse_mode: 'HTML' }
    );
  }

  const correctKey = String(test.answer_key || '').toUpperCase();
  const qCount = Number(test.question_count) || correctKey.length;
  if (!Number.isInteger(qCount) || qCount < 1 || correctKey.length !== qCount) {
    throw new Error('Test savollari soni javob kalitiga mos emas');
  }
  testSessions.set(tgId, {
    testId: test.id,
    title: escapeHtml(test.title),
    qCount,
    correctKey,
    startedAt: Date.now(),
    answers: [],
  });

  await sendQuestionStep(ctx, tgId, 0, false);
}

async function sendQuestionStep(ctx, tgId, qIdx, edit = true) {
  const session = testSessions.get(tgId);
  if (!session) return;

  const text =
    `📝 <b>${session.title}</b>\n\n` +
    `❓ <b>${qIdx + 1}-savol</b> (${qIdx + 1} / ${session.qCount})\n` +
    `Javob variantini tanlang:`;

  const keyboard = Markup.inlineKeyboard([
    ['A', 'B', 'C', 'D'].map((opt) =>
      Markup.button.callback(opt, `ans_${session.testId}_${qIdx}_${opt}`)
    ),
  ]);

  if (edit) {
    try {
      await ctx.editMessageText(text, { parse_mode: 'HTML', ...keyboard });
      return;
    } catch (error) {
      console.error('Test savolini tahrirlab bo‘lmadi:', error.message);
    }
  }
  await ctx.reply(text, { parse_mode: 'HTML', ...keyboard });
}

async function handleAdminWizardText(ctx, bot) {
  const telegramId = String(ctx.from.id);
  const wizard = adminWizards.get(telegramId);
  if (!wizard) return false;

  const text = String(ctx.message.text || '').trim();
  if (text === '/cancel') {
    adminWizards.delete(telegramId);
    await ctx.reply('Amal bekor qilindi.');
    return true;
  }

  if (wizard.step === 'broadcast') {
    if (!text || text.length > 4000) {
      await ctx.reply('Xabar 1–4000 belgi oralig‘ida bo‘lishi kerak. Qayta yuboring yoki /cancel yozing.');
      return true;
    }

    adminWizards.delete(telegramId);
    try {
      const delivery = await broadcastMessage(bot, supabase, text);
      await ctx.reply(
        `Xabar shaxsiy chatlarga: ${delivery.sentCount}/${delivery.recipientCount}. ` +
          `Yuborilmagan: ${delivery.failedCount}. Guruhga: ${delivery.groupSent ? 'ha' : 'yo‘q'}.` +
          (delivery.groupError ? ` Sabab: ${delivery.groupError}` : '')
      );
    } catch (error) {
      console.error('Ommaviy xabar yuborilmadi:', error.message);
      await ctx.reply(`Xabar yuborilmadi: ${error.message}`);
    }
    return true;
  }

  if (wizard.step === 'title') {
    if (!text || text.length > 120) {
      await ctx.reply('Test nomi/fani 1–120 belgi oralig‘ida bo‘lishi kerak.');
      return true;
    }
    wizard.title = text;
    wizard.step = 'code';
    await ctx.reply('Test uchun 3 yoki 4 xonali noyob kod yuboring (100–9999):');
    return true;
  }

  if (wizard.step === 'code') {
    if (!/^\d{3,4}$/.test(text) || Number(text) < 100) {
      await ctx.reply('Kod 100–9999 oralig‘idagi 3 yoki 4 xonali son bo‘lishi kerak.');
      return true;
    }
    const { data: existing, error } = await supabase
      .from('online_tests')
      .select('id')
      .eq('test_code', Number(text))
      .maybeSingle();
    if (error) throw error;
    if (existing) {
      await ctx.reply('Bu kod band. Boshqa noyob kod yuboring:');
      return true;
    }
    wizard.testCode = Number(text);
    wizard.step = 'duration';
    await ctx.reply('Test davomiyligini daqiqada yuboring (1–1440, masalan 30 yoki 45):');
    return true;
  }

  if (wizard.step === 'duration') {
    const duration = parseTestDuration(text);
    if (!duration) {
      await ctx.reply('Davomiylik 1–1440 oralig‘idagi butun daqiqa bo‘lishi kerak.');
      return true;
    }
    wizard.duration = duration;
    wizard.step = 'answer_key';
    await ctx.reply('To‘g‘ri javoblar kalitini yuboring: abcd... yoki 1a2b3c... formatida:');
    return true;
  }

  if (wizard.step === 'answer_key') {
    const answerKey = normalizeAnswerKey(text);
    if (!answerKey) {
      await ctx.reply('Kalit formati noto‘g‘ri. Faqat A/B/C/D harflarini yoki 1a2b3c... formatini yuboring.');
      return true;
    }

    adminWizards.delete(telegramId);
    const startsAt = new Date();
    const endsAt = new Date(startsAt.getTime() + wizard.duration * 60 * 1000);
    const { data: created, error } = await supabase
      .from('online_tests')
      .insert({
        title: wizard.title,
        answer_key: answerKey,
        question_count: answerKey.length,
        duration_minutes: wizard.duration,
        test_code: wizard.testCode,
        starts_at: startsAt.toISOString(),
        ends_at: endsAt.toISOString(),
        status: 'active',
        results_published: false,
      })
      .select()
      .single();
    if (error?.code === '23505') {
      await ctx.reply('Bu test kodi boshqa testda ishlatildi. Testni qayta boshlang va boshqa kod tanlang.');
      return true;
    }
    if (error) throw error;

    try {
      const me = await ctx.telegram.getMe();
      const announcement = [
        `📝 <b>${escapeHtml(created.title)}</b>`,
        `🔢 Test kodi: <b>${created.test_code}</b>`,
        `❓ Savollar: <b>${created.question_count}</b>`,
        `⏱ Davomiyligi: <b>${wizard.duration} daqiqa</b>`,
        `⏰ Tugash vaqti: ${endsAt.toLocaleString('uz-UZ', { timeZone: 'Asia/Tashkent' })}`,
        '',
        `Testni botda ishlash uchun quyidagi tugmani bosing.`,
      ].join('\n');
      const delivery = await broadcastMessage(bot, supabase, announcement, {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [[{
            text: '📝 Testni ishlash',
            url: `https://t.me/${me.username}?start=test_${created.id}`,
          }]],
        },
      });
      await ctx.reply(
        `Test yaratildi. Shaxsiy chatlarga: ${delivery.sentCount}/${delivery.recipientCount}; ` +
          `guruhga: ${delivery.groupSent ? 'ha' : 'yo‘q'}.` +
          (delivery.groupError ? ` Sabab: ${delivery.groupError}` : '')
      );
    } catch (notifyError) {
      console.error('Test yaratildi, e’lon yuborilmadi:', notifyError.message);
      await ctx.reply(`Test yaratildi, ammo e’lon yuborilmadi: ${notifyError.message}`);
    }
    return true;
  }

  if (wizard.step === 'quiz_question') {
    const question = normalizeQuizQuestion(text);
    if (!question) {
      await ctx.reply('Savol matni 1–1000 belgi oralig‘ida bo‘lishi kerak. Qayta yuboring:');
      return true;
    }
    wizard.question = question;
    wizard.imageFileId = null;
    wizard.options = [];
    wizard.step = 'quiz_option';
    await ctx.reply('1-variantni yuboring (1–100 belgi):');
    return true;
  }

  if (wizard.step === 'quiz_option') {
    if (!text || text.length > 100) {
      await ctx.reply(`${wizard.options.length + 1}-variant 1–100 belgi oralig‘ida bo‘lishi kerak. Qayta yuboring:`);
      return true;
    }
    wizard.options.push(text);
    if (wizard.options.length < 4) {
      await ctx.reply(`${wizard.options.length + 1}-variantni yuboring (1–100 belgi):`);
      return true;
    }
    wizard.step = 'quiz_correct_option';
    await ctx.reply('To‘g‘ri javob raqamini yuboring (1–4):');
    return true;
  }

  if (wizard.step === 'quiz_correct_option') {
    const correctOption = parseCorrectOption(text);
    if (correctOption === null) {
      await ctx.reply('To‘g‘ri javob 1, 2, 3 yoki 4 bo‘lishi kerak:');
      return true;
    }

    const { error } = await supabase.from('quiz_questions').insert({
      question: wizard.question,
      options: wizard.options,
      correct_option_id: correctOption,
      image_file_id: wizard.imageFileId || null,
      created_by: telegramId,
    });
    if (error) throw error;

    adminWizards.delete(telegramId);
    await ctx.reply('✅ Savol quiz bazasiga saqlandi.');
    return true;
  }

  return false;
}

async function showQuizMenu(ctx) {
  const { data, error } = await supabase
    .from('quiz_settings')
    .select('is_enabled')
    .eq('id', true)
    .single();
  if (error) throw error;

  const toggleButton = data.is_enabled ? QUIZ_TOGGLE_OFF_BUTTON : QUIZ_TOGGLE_ON_BUTTON;
  await ctx.reply(
    `🧠 Quiz bo‘limi\nAvto-quiz: ${data.is_enabled ? 'yoqilgan' : 'to‘xtatilgan'}`,
    Markup.keyboard([
      [QUIZ_ADD_BUTTON],
      [QUIZ_STATUS_BUTTON],
      [toggleButton],
      [QUIZ_LEADERBOARD_BUTTON],
      [QUIZ_BACK_BUTTON],
    ]).resize()
  );
}

async function reportQuizHandlerError(ctx, operation, error) {
  console.error(`Quiz ${operation} xatosi:`, error.message);
  if (ctx.inlineQuery) {
    try {
      await ctx.answerInlineQuery([]);
    } catch (answerError) {
      console.error('Quiz inline xato javobini yuborib bo‘lmadi:', answerError.message);
    }
    return;
  }
  if (ctx.chat?.type !== 'private') return;

  try {
    await ctx.reply('Quiz amali bajarilmadi. Iltimos, qayta urinib ko‘ring.');
  } catch (replyError) {
    console.error('Quiz xato xabari yuborib bo‘lmadi:', replyError.message);
  }
}

async function runQuizHandler(ctx, operation, handler) {
  try {
    await handler();
  } catch (error) {
    await reportQuizHandlerError(ctx, operation, error);
  }
}

function registerBotHandlers(bot) {
  bot.catch((error, ctx) => {
    console.error(`Telegram update (${ctx.updateType}) xatosi:`, error.message);
  });

  bot.use(async (ctx, next) => {
    const isQuizUpdate = Boolean(ctx.update?.poll_answer || ctx.update?.inline_query);
    if (ctx.chat?.type !== 'private' && !isQuizUpdate) return;
    return next();
  });

  bot.on('poll_answer', async (ctx) => runQuizHandler(ctx, 'javob qaydi', async () => {
    const pollAnswer = ctx.update.poll_answer;
    const { data: quizPoll, error: pollError } = await supabase
      .from('quiz_polls')
      .select('poll_id')
      .eq('poll_id', pollAnswer.poll_id)
      .maybeSingle();
    if (pollError) throw pollError;
    if (!quizPoll) return;

    if (pollAnswer.option_ids.length > 1) {
      throw new Error('Quiz poll javobida bir nechta variant tanlangan');
    }
    const user = pollAnswer.user;
    const fullName = [user.first_name, user.last_name].filter(Boolean).join(' ') || 'Foydalanuvchi';
    const { error } = await supabase.rpc('record_quiz_answer', {
      p_poll_id: pollAnswer.poll_id,
      p_telegram_id: user.id,
      p_option_id: pollAnswer.option_ids.length === 0 ? null : pollAnswer.option_ids[0],
      p_full_name: fullName,
      p_username: user.username || null,
    });
    if (error) throw error;
  }));

  bot.on('inline_query', async (ctx) => runQuizHandler(ctx, 'ulashish', async () => {
    if (ctx.inlineQuery.query.trim() !== 'quiz_share') {
      await ctx.answerInlineQuery([]);
      return;
    }
    const { chat } = await getConfiguredGroupChat(bot);
    await ctx.answerInlineQuery(
      [buildInlineQuizShareResult(getGroupLink(chat))],
      { cache_time: 0, is_personal: true }
    );
  }));

  bot.start(async (ctx) => {
    const payload = (ctx.startPayload || '').trim();
    const refCode = payload.startsWith('ref_') ? payload.replace('ref_', '') : null;
    const botUser = await ensureBotUser(ctx, refCode);

    if (payload.startsWith('test_')) {
      const testId = payload.replace('test_', '');
      return startInteractiveTest(ctx, testId);
    }

    const appUrl = process.env.MINI_APP_URL || '';
    const admin = isAdminUser(ctx.from);
    const buttons = admin
      ? [
          [appUrl.startsWith('https://')
            ? Markup.button.webApp(MINI_APP_BUTTON, appUrl)
            : MINI_APP_BUTTON],
          [TEST_CREATE_BUTTON],
          [QUIZ_MENU_BUTTON],
          [BROADCAST_BUTTON],
        ]
      : [
          [Markup.button.contactRequest('📱 Telefon raqamni ulash')],
          ['🆔 4 xonali ID orqali ulash'],
        ];

    await ctx.reply(
      admin
        ? 'Assalomu alaykum! SMARTIX administrator menyusi.'
        : 'Assalomu alaykum! SMARTIX TEACHER CRM botiga xush kelibsiz.\n\n' +
          'Farzandingiz davomati va to‘lovlarini kuzatish uchun telefon raqamingizni ulashing yoki 4 xonali ID kodni yuboring:',
      Markup.keyboard(buttons).resize()
    );
  });

  bot.hears(MINI_APP_BUTTON, async (ctx) => {
    if (!isAdminUser(ctx.from)) return;
    await ctx.reply('MINI_APP_URL sozlanmagan yoki HTTPS havola emas.');
  });

  bot.hears(TEST_CREATE_BUTTON, async (ctx) => {
    if (!isAdminUser(ctx.from)) return;
    adminWizards.set(String(ctx.from.id), { step: 'title' });
    await ctx.reply('Test nomi yoki fanini yuboring. Bekor qilish uchun /cancel yozing:');
  });

  bot.hears(BROADCAST_BUTTON, async (ctx) => {
    if (!isAdminUser(ctx.from)) return;
    adminWizards.set(String(ctx.from.id), { step: 'broadcast' });
    await ctx.reply('Barcha bot foydalanuvchilari va belgilangan guruhga yuboriladigan xabarni yozing. Bekor qilish uchun /cancel:');
  });

  bot.hears(QUIZ_MENU_BUTTON, async (ctx) => runQuizHandler(ctx, 'menyu', async () => {
    if (!isAdminUser(ctx.from)) return;
    await showQuizMenu(ctx);
  }));

  bot.hears(QUIZ_ADD_BUTTON, async (ctx) => runQuizHandler(ctx, 'savol qo‘shish', async () => {
    if (!isAdminUser(ctx.from)) return;
    adminWizards.set(String(ctx.from.id), { step: 'quiz_question' });
    await ctx.reply('Quiz savol matnini yoki caption yozilgan rasmni yuboring (1–1000 belgi). Bekor qilish uchun /cancel yozing:');
  }));

  bot.on('photo', async (ctx) => runQuizHandler(ctx, 'rasmli savol', async () => {
    if (!isAdminUser(ctx.from)) return;
    const wizard = adminWizards.get(String(ctx.from.id));
    if (wizard?.step !== 'quiz_question') return;

    const caption = normalizeQuizQuestion(ctx.message.caption);
    if (!caption) {
      await ctx.reply('Rasmga 1–1000 belgilik savol captionini qo‘shib yuboring:');
      return;
    }

    const imageFileId = getLargestPhotoFileId(ctx.message.photo);
    if (!imageFileId) {
      await ctx.reply('Rasmni o‘qib bo‘lmadi. Qaytadan yuboring yoki savol matnini yuboring:');
      return;
    }

    wizard.question = caption;
    wizard.imageFileId = imageFileId;
    wizard.options = [];
    wizard.step = 'quiz_option';
    await ctx.reply('Rasmli savol qabul qilindi. 1-variantni yuboring (1–100 belgi):');
  }));

  bot.hears(QUIZ_STATUS_BUTTON, async (ctx) => runQuizHandler(ctx, 'baza holati', async () => {
    if (!isAdminUser(ctx.from)) return;
    const [
      { count: pendingCount, error: pendingError },
      { count: sentCount, error: sentError },
    ] = await Promise.all([
      supabase.from('quiz_questions').select('id', { count: 'exact', head: true }).eq('is_sent', false),
      supabase.from('quiz_questions').select('id', { count: 'exact', head: true }).eq('is_sent', true),
    ]);
    if (pendingError) throw pendingError;
    if (sentError) throw sentError;
    await ctx.reply(`📊 Quiz bazasi holati:\n🕒 Navbatda: ${pendingCount || 0} ta\n✅ Yuborilgan: ${sentCount || 0} ta`);
  }));

  bot.hears([QUIZ_TOGGLE_ON_BUTTON, QUIZ_TOGGLE_OFF_BUTTON], async (ctx) => runQuizHandler(ctx, 'yoqish/to‘xtatish', async () => {
    if (!isAdminUser(ctx.from)) return;
    const { data: setting, error: readError } = await supabase
      .from('quiz_settings')
      .select('is_enabled')
      .eq('id', true)
      .single();
    if (readError) throw readError;

    const isEnabled = !setting.is_enabled;
    const { error: updateError } = await supabase
      .from('quiz_settings')
      .update({ is_enabled: isEnabled, updated_at: new Date().toISOString() })
      .eq('id', true);
    if (updateError) throw updateError;
    await ctx.reply(`Avto-quiz ${isEnabled ? 'yoqildi' : 'to‘xtatildi'}.`);
    await showQuizMenu(ctx);
  }));

  bot.hears(QUIZ_LEADERBOARD_BUTTON, async (ctx) => runQuizHandler(ctx, 'reyting', async () => {
    if (!isAdminUser(ctx.from)) return;
    const leaderboard = await getDailyQuizLeaderboard();
    await ctx.reply(leaderboard.message);
  }));

  bot.hears(QUIZ_BACK_BUTTON, async (ctx) => runQuizHandler(ctx, 'menyuga qaytish', async () => {
    if (!isAdminUser(ctx.from)) return;
    adminWizards.delete(String(ctx.from.id));
    const appUrl = process.env.MINI_APP_URL || '';
    const buttons = [
      [appUrl.startsWith('https://')
        ? Markup.button.webApp(MINI_APP_BUTTON, appUrl)
        : MINI_APP_BUTTON],
      [TEST_CREATE_BUTTON],
      [QUIZ_MENU_BUTTON],
      [BROADCAST_BUTTON],
    ];
    await ctx.reply('SMARTIX administrator menyusi.', Markup.keyboard(buttons).resize());
  }));

  bot.on('text', async (ctx, next) => {
    if (!isAdminUser(ctx.from)) return next();
    try {
      if (await handleAdminWizardText(ctx, bot)) return;
    } catch (error) {
      const wizard = adminWizards.get(String(ctx.from.id));
      if (!wizard?.step.startsWith('quiz_')) throw error;
      await reportQuizHandlerError(ctx, 'savol yaratish', error);
      return;
    }
    return next();
  });

  bot.hears('🆔 4 xonali ID orqali ulash', (ctx) => {
    ctx.reply('O‘quvchining 4 xonali ID raqamini yuboring (masalan: 4829):');
  });

  // Kontaktni ulash (oxirgi 9 ta raqam bo'yicha barcha formatlarni taniydi)
  bot.on('contact', async (ctx) => {
    const contact = ctx.message.contact;
    if (contact.user_id && contact.user_id !== ctx.from.id) {
      return ctx.reply('Faqat o‘zingizning telefon raqamingizni ulashing yoki 4 xonali ID orqali ulang.');
    }

    const userPhone = normalizePhone(contact.phone_number);
    const last9 = userPhone.slice(-9);
    const chatId = ctx.chat.id;

    if (last9.length < 9) {
      await ensureBotUser(ctx, null, { phone: userPhone, is_guest: true });
      return ctx.reply('Telefon raqami noto‘g‘ri formatda keldi. 4 xonali ID orqali urinib ko‘ring.');
    }

    await ensureBotUser(ctx, null, { phone: userPhone, is_guest: true });

    const { data: allContacts, error: contactsError } = await supabase
      .from('student_contacts')
      .select('id, student_id, phone');
    if (contactsError) throw contactsError;

    const matches = (allContacts || []).filter(
      (c) => normalizePhone(c.phone).slice(-9) === last9
    );

    let studentIds = [...new Set(matches.map((m) => m.student_id))];

    if (matches.length > 0) {
      const { error: linkError } = await supabase
        .from('student_contacts')
        .update({ telegram_chat_id: chatId })
        .in('id', matches.map((m) => m.id));
      if (linkError) throw linkError;
    } else {
      const { data: allStudents, error: studentsError } = await supabase.from('students').select('id, phone');
      if (studentsError) throw studentsError;
      const matchedStudents = (allStudents || []).filter(
        (student) => normalizePhone(student.phone).slice(-9) === last9
      );

      if (matchedStudents.length > 0) {
        studentIds = matchedStudents.map((s) => s.id);
        for (const s of matchedStudents) {
          const { error: contactInsertError } = await supabase.from('student_contacts').upsert(
            [
              {
                student_id: s.id,
                phone: userPhone,
                relation: 'other',
                telegram_chat_id: chatId,
              },
            ],
            { onConflict: 'student_id,phone' }
          );
          if (contactInsertError) throw contactInsertError;
        }
      }
    }

    if (studentIds.length === 0) {
      await ensureBotUser(ctx, null, { phone: userPhone, is_guest: true });
      return ctx.reply(GUEST_MESSAGE);
    }

    await ensureBotUser(ctx, null, { phone: userPhone, is_guest: false });
    await sendStudentSummary(ctx, studentIds);
  });

  // 4 xonali ID orqali bog'lash
  bot.hears(/^\d{4}$/, async (ctx) => {
    const code = ctx.message.text.trim();
    const chatId = ctx.chat.id;

    const { data: student, error: studentError } = await supabase
      .from('students')
      .select('id, full_name')
      .eq('student_code', code)
      .maybeSingle();
    if (studentError) throw studentError;

    if (!student) {
      await ensureBotUser(ctx, null, { is_guest: true });
      return ctx.reply(GUEST_MESSAGE);
    }

    await ensureBotUser(ctx, null, { is_guest: false });
    const { error: linkError } = await supabase.from('student_contacts').upsert(
      [
        {
          student_id: student.id,
          phone: `tg_${chatId}`,
          relation: 'other',
          telegram_chat_id: chatId,
        },
      ],
      { onConflict: 'student_id,phone' }
    );
    if (linkError) throw linkError;

    await sendStudentSummary(ctx, [student.id]);
  });

  // 390*abcd... yoki 390*1a2b3c... formatida matnli test javobini qabul qilish
  bot.hears(/^(\d{3,4})\*(.+)$/, async (ctx) => {
    const testCode = Number(ctx.match[1]);
    const rawPart = normalizeAnswerKey(ctx.match[2]);
    const tgId = String(ctx.from.id);

    await ensureBotUser(ctx);

    const { data: test, error: testError } = await supabase
      .from('online_tests')
      .select('*')
      .eq('test_code', testCode)
      .maybeSingle();

    if (testError) throw testError;
    if (!test) {
      return ctx.reply(`❌ #${testCode} kodli test topilmadi.`);
    }

    if (!isTestAvailable(test)) {
      return ctx.reply('⏰ Bu test hozir javob qabul qilmayapti.');
    }

    const { data: existingSub } = await supabase
      .from('test_submissions')
      .select('id, correct_count')
      .eq('test_id', test.id)
      .eq('telegram_id', tgId)
      .maybeSingle();

    if (existingSub) {
      return ctx.reply(
        `ℹ️ Siz <b>${escapeHtml(test.title)}</b> testini allaqachon topshirgansiz.\nNatijangiz: <b>${existingSub.correct_count}/${test.question_count}</b>`,
        { parse_mode: 'HTML' }
      );
    }

    const key = String(test.answer_key || '').toUpperCase();
    const qCount = Number(test.question_count) || key.length;

    if (!Number.isInteger(qCount) || qCount < 1 || key.length !== qCount) {
      throw new Error('Test savollari soni javob kalitiga mos emas');
    }

    if (!rawPart || rawPart.length !== qCount) {
      return ctx.reply(
        `⚠️ Javoblar soni mos kelmadi!\n` +
          `Bu testda <b>${qCount} ta</b> savol bor. Javob kalitini <code>abcd...</code> yoki <code>1a2b3c...</code> ko‘rinishida yuboring.\n` +
          `Namuna: <code>${testCode}*${'abcd'.repeat(Math.ceil(qCount / 4)).slice(0, qCount)}</code>`,
        { parse_mode: 'HTML' }
      );
    }

    let correct = 0;
    for (let i = 0; i < qCount; i++) {
      if (rawPart[i] === key[i]) correct++;
    }

    const studentName = [ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(' ') || 'O‘quvchi';
    const pct = Math.round((correct / qCount) * 100);
    const linkedStudentId = await getLinkedStudentId(tgId);

    const { error: submissionError } = await supabase.from('test_submissions').insert({
      test_id: test.id,
      student_id: linkedStudentId,
      telegram_id: tgId,
      student_name: studentName,
      answers: rawPart,
      score: correct,
      correct_count: correct,
      duration_seconds: 0,
      submitted_at: new Date().toISOString(),
    });
    if (submissionError?.code === '23505') {
      return ctx.reply(`ℹ️ Siz <b>${escapeHtml(test.title)}</b> testini allaqachon topshirgansiz.`, { parse_mode: 'HTML' });
    }
    if (submissionError) throw submissionError;

    await ctx.reply(
      `✅ <b>Javoblaringiz qabul qilindi!</b>\n\n` +
        `📚 Test: <b>${escapeHtml(test.title)}</b> (#${testCode})\n` +
        `👤 Ism: ${escapeHtml(studentName)}\n` +
        `🎯 Natija: <b>${correct} / ${qCount} ball (${pct}%)</b>\n\n` +
        `📄 Umumiy natijalar test yakunlangach shaxsiy chatlarga va belgilangan Telegram guruhga yuboriladi.`,
      { parse_mode: 'HTML' }
    );
  });

  // Inline A/B/C/D tugmalari orqali test ishlash
  bot.action(/^ans_([^_]+)_(\d+)_([A-D])$/, async (ctx) => {
    const testId = ctx.match[1];
    const qIdx = Number(ctx.match[2]);
    const choice = ctx.match[3];
    const tgId = String(ctx.from.id);

    const session = testSessions.get(tgId);
    if (!session || String(session.testId) !== String(testId)) {
      return ctx.answerCbQuery('Test sessiyasi eskirgan. Qaytadan boshlang.', { show_alert: true });
    }
    const { data: activeTest, error: activeTestError } = await supabase
      .from('online_tests')
      .select('starts_at, ends_at, status, results_published')
      .eq('id', session.testId)
      .maybeSingle();
    if (activeTestError) throw activeTestError;
    if (!isTestAvailable(activeTest)) {
      testSessions.delete(tgId);
      await ctx.answerCbQuery('Test vaqti tugagan yoki test yopilgan.', { show_alert: true });
      return ctx.reply('⏰ Test vaqti tugadi yoki test yopildi. Javoblar qabul qilinmaydi.');
    }
    if (qIdx !== session.answers.length) {
      return ctx.answerCbQuery('Bu savolga javob berilgan yoki u endi faol emas.', { show_alert: true });
    }
    await ctx.answerCbQuery();

    session.answers[qIdx] = choice;

    if (qIdx + 1 < session.qCount) {
      return sendQuestionStep(ctx, tgId, qIdx + 1, true);
    }

    const userAnswers = session.answers.join('');
    let correct = 0;
    for (let i = 0; i < session.qCount; i++) {
      if (userAnswers[i] === session.correctKey[i]) correct++;
    }

    const durationSeconds = Math.max(1, Math.round((Date.now() - session.startedAt) / 1000));
    const studentName = [ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(' ') || 'O‘quvchi';
    const pct = Math.round((correct / session.qCount) * 100);
    const linkedStudentId = await getLinkedStudentId(tgId);

    const { error: submissionError } = await supabase.from('test_submissions').insert({
      test_id: session.testId,
      student_id: linkedStudentId,
      telegram_id: tgId,
      student_name: studentName,
      answers: userAnswers,
      score: correct,
      correct_count: correct,
      duration_seconds: durationSeconds,
      submitted_at: new Date().toISOString(),
    });
    if (submissionError?.code === '23505') {
      testSessions.delete(tgId);
      return ctx.reply('ℹ️ Bu test uchun javobingiz avval saqlangan.');
    }
    if (submissionError) throw submissionError;
    testSessions.delete(tgId);

    try {
      await ctx.editMessageText(
        `✅ <b>Test yakunlandi!</b>\n\n` +
          `📚 Test: <b>${session.title}</b>\n` +
          `🎯 Natijangiz: <b>${correct} / ${session.qCount} ball (${pct}%)</b>\n` +
          `⏱ Sarflangan vaqt: ${durationSeconds} soniya\n\n` +
          `📄 Umumiy natijalar test tugagach shaxsiy chatlarga va belgilangan Telegram guruhga yuboriladi.`,
        { parse_mode: 'HTML' }
      );
    } catch (editError) {
      console.error('Test natija xabarini tahrirlab bo‘lmadi:', editError.message);
      await ctx.reply(
        `✅ Test yakunlandi. Natijangiz: ${correct} / ${session.qCount} (${pct}%).`,
      );
    }
  });

  // Admin buyrug'i
  bot.command('admin', async (ctx) => {
    if (!isAdminUser(ctx.from)) {
      return ctx.reply(`Bu buyruq faqat administrator uchun. (Sizning ID: ${ctx.from.id})`);
    }

    const [
      { count: studentsCount, error: studentsError },
      { count: pendingCount, error: paymentsError },
    ] = await Promise.all([
      supabase.from('students').select('id', { count: 'exact', head: true }).eq('status', 'active'),
      supabase.from('payments').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
    ]);
    if (studentsError) throw studentsError;
    if (paymentsError) throw paymentsError;

    await ctx.reply(
      `🛡 Admin Tezkor Hisoboti:\n` +
        `👥 Faol o‘quvchilar: ${studentsCount || 0} ta\n` +
        `⏳ Tasdiqlanmagan to‘lovlar: ${pendingCount || 0} ta`
    );
  });
}

module.exports = { registerBotHandlers };