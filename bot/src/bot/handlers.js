const { Markup } = require('telegraf');
const supabase = require('../config/supabase');

const testSessions = new Map();

function normalizePhone(phone) {
  return String(phone || '').replace(/\D/g, '');
}

function getAdminIds() {
  const raw = [process.env.ADMIN_IDS, process.env.ADMIN_TELEGRAM_ID]
    .filter(Boolean)
    .join(',');
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function isAdmin(telegramId) {
  return getAdminIds().includes(String(telegramId));
}

async function ensureBotUser(ctx, refCode = null) {
  const tgId = String(ctx.from.id);
  const fullName = [ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(' ') || 'Foydalanuvchi';
  const username = ctx.from.username || null;

  const { data: existing } = await supabase
    .from('bot_users')
    .select('*')
    .eq('telegram_id', tgId)
    .maybeSingle();

  if (existing) {
    return existing;
  }

  let validRef = null;
  if (refCode && refCode !== tgId) {
    const { data: referrer } = await supabase
      .from('bot_users')
      .select('telegram_id, referral_count, bonus_points')
      .eq('telegram_id', refCode)
      .maybeSingle();

    if (referrer) {
      validRef = refCode;
      await supabase
        .from('bot_users')
        .update({
          referral_count: (Number(referrer.referral_count) || 0) + 1,
          bonus_points: (Number(referrer.bonus_points) || 0) + 20,
        })
        .eq('telegram_id', refCode);

      try {
        await ctx.telegram.sendMessage(
          refCode,
          `🎉 Sizning havolangiz orqali yangi do‘stingiz (${fullName}) qo‘shildi! (+20 ball)`
        );
      } catch (_) {}
    }
  }

  const { data: created } = await supabase
    .from('bot_users')
    .insert({
      telegram_id: tgId,
      full_name: fullName,
      username,
      referred_by: validRef,
      referral_count: 0,
      bonus_points: 0,
    })
    .select()
    .single();

  return created || { telegram_id: tgId, full_name: fullName, referral_count: 0, bonus_points: 0 };
}

async function checkReferralGate(ctx, botUser) {
  if (isAdmin(ctx.from.id)) return true;
  const count = Number(botUser?.referral_count) || 0;
  if (count >= 3) return true;

  const me = await ctx.telegram.getMe();
  const refLink = `https://t.me/${me.username}?start=ref_${ctx.from.id}`;

  await ctx.reply(
    `🔒 <b>Testlarda qatnashish uchun 3 ta do‘stingizni taklif qiling!</b>\n\n` +
      `📊 Sizning takliflaringiz: <b>${count} / 3 ta</b>\n` +
      `🎁 Har bir do‘st uchun <b>+20 bonus ball</b> beriladi.\n\n` +
      `👇 Shaxsiy havolangizni do‘stlaringizga yuboring:\n${refLink}`,
    { parse_mode: 'HTML' }
  );
  return false;
}

async function sendStudentSummary(ctx, studentIds) {
  const { data: students } = await supabase
    .from('students')
    .select('id, student_code, full_name, enrollments(lessons_attended_in_cycle, current_cycle, groups(name, lessons_per_cycle))')
    .in('id', studentIds);

  if (!students || students.length === 0) return;

  for (const s of students) {
    const enroll = s.enrollments?.[0];
    const groupName = enroll?.groups?.name || 'Guruh biriktirilmagan';
    const attended = enroll?.lessons_attended_in_cycle ?? 0;
    const total = enroll?.groups?.lessons_per_cycle ?? 13;

    await ctx.reply(
      `✅ Muvaffaqiyatli ulandi!\n\n` +
        `🎓 O‘quvchi: ${s.full_name} (ID: ${s.student_code})\n` +
        `📚 Guruh: ${groupName}\n` +
        `📊 Joriy sikl davomati: ${attended} / ${total} dars`
    );
  }
}

async function startInteractiveTest(ctx, testId) {
  const tgId = String(ctx.from.id);
  const botUser = await ensureBotUser(ctx);
  if (!(await checkReferralGate(ctx, botUser))) return;

  const { data: test } = await supabase
    .from('online_tests')
    .select('*')
    .eq('id', testId)
    .maybeSingle();

  if (!test) return ctx.reply('❌ Bunday test topilmadi.');
  if (test.ends_at && new Date(test.ends_at) < new Date()) {
    return ctx.reply('⏰ Kechirasiz, bu testning vaqti tugagan.');
  }

  const { data: existingSub } = await supabase
    .from('test_submissions')
    .select('id, correct_count')
    .eq('test_id', test.id)
    .eq('telegram_id', tgId)
    .maybeSingle();

  if (existingSub) {
    return ctx.reply(
      `ℹ️ Siz <b>${test.title}</b> testini allaqachon ishlagansiz.\nNatijangiz: <b>${existingSub.correct_count}/${test.question_count}</b>`,
      { parse_mode: 'HTML' }
    );
  }

  const qCount = Number(test.question_count) || test.correct_answers.length;
  testSessions.set(tgId, {
    testId: test.id,
    title: test.title,
    qCount,
    correctKey: test.correct_answers.toUpperCase(),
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
    } catch (_) {}
  }
  await ctx.reply(text, { parse_mode: 'HTML', ...keyboard });
}

function registerBotHandlers(bot) {
  bot.start(async (ctx) => {
    const payload = (ctx.startPayload || '').trim();
    const refCode = payload.startsWith('ref_') ? payload.replace('ref_', '') : null;
    await ensureBotUser(ctx, refCode);

    if (payload.startsWith('test_')) {
      const testId = payload.replace('test_', '');
      return startInteractiveTest(ctx, testId);
    }

    const appUrl = process.env.MINI_APP_URL || '';
    const buttons = [
      [Markup.button.contactRequest('📱 Telefon raqamni ulash')],
      ['🆔 4 xonali ID orqali ulash'],
    ];

    if (appUrl.startsWith('https://')) {
      buttons.push([Markup.button.webApp('🚀 SMARTIX Mini App ni ochish', appUrl)]);
    }

    await ctx.reply(
      'Assalomu alaykum! SMARTIX TEACHER CRM botiga xush kelibsiz.\n\n' +
        'Farzandingiz davomati va to‘lovlarini kuzatish uchun telefon raqamingizni ulashing yoki 4 xonali ID kodni yuboring:',
      Markup.keyboard(buttons).resize()
    );
  });

  bot.hears('🆔 4 xonali ID orqali ulash', (ctx) => {
    ctx.reply('O‘quvchining 4 xonali ID raqamini yuboring (masalan: 4829):');
  });

  // Kontaktni ulash (oxirgi 9 ta raqam bo'yicha barcha formatlarni taniydi)
  bot.on('contact', async (ctx) => {
    const userPhone = normalizePhone(ctx.message.contact.phone_number);
    const last9 = userPhone.slice(-9);
    const chatId = ctx.chat.id;

    if (last9.length < 9) {
      return ctx.reply('Telefon raqami noto‘g‘ri formatda keldi. 4 xonali ID orqali urinib ko‘ring.');
    }

    const { data: allContacts } = await supabase
      .from('student_contacts')
      .select('id, student_id, phone');

    const matches = (allContacts || []).filter(
      (c) => normalizePhone(c.phone).slice(-9) === last9
    );

    let studentIds = [...new Set(matches.map((m) => m.student_id))];

    if (matches.length > 0) {
      await supabase
        .from('student_contacts')
        .update({ telegram_chat_id: chatId })
        .in('id', matches.map((m) => m.id));
    } else {
      const { data: allStudents } = await supabase.from('students').select('*');
      const matchedStudents = (allStudents || []).filter(
        (s) =>
          normalizePhone(s.parent_phone).slice(-9) === last9 ||
          normalizePhone(s.phone).slice(-9) === last9
      );

      if (matchedStudents.length > 0) {
        studentIds = matchedStudents.map((s) => s.id);
        for (const s of matchedStudents) {
          await supabase.from('student_contacts').upsert(
            [
              {
                student_id: s.id,
                phone: userPhone,
                relation: 'parent',
                telegram_chat_id: chatId,
              },
            ],
            { onConflict: 'student_id,phone' }
          );
        }
      }
    }

    if (studentIds.length === 0) {
      return ctx.reply(
        'Kechirasiz, bu telefon raqami tizimdagi birorta o‘quvchiga biriktirilmagan. 4 xonali ID orqali urinib ko‘ring yoki o‘qituvchiga murojaat qiling.'
      );
    }

    await sendStudentSummary(ctx, studentIds);
  });

  // 4 xonali ID orqali bog'lash
  bot.hears(/^\d{4}$/, async (ctx) => {
    const code = ctx.message.text.trim();
    const chatId = ctx.chat.id;

    const { data: student } = await supabase
      .from('students')
      .select('id')
      .eq('student_code', code)
      .maybeSingle();

    if (!student) {
      return ctx.reply('Bunday 4 xonali ID topilmadi. Tekshirib qayta yuboring.');
    }

    await supabase.from('student_contacts').upsert(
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

    await sendStudentSummary(ctx, [student.id]);
  });

  // 390*abcd... yoki 390*1a2b3c... formatida matnli test javobini qabul qilish
  bot.hears(/^(\d{3,4})\*(.+)$/, async (ctx) => {
    const testCode = Number(ctx.match[1]);
    const rawPart = ctx.match[2].toUpperCase().replace(/[^A-D]/g, '');
    const tgId = String(ctx.from.id);

    const botUser = await ensureBotUser(ctx);
    if (!(await checkReferralGate(ctx, botUser))) return;

    const { data: test } = await supabase
      .from('online_tests')
      .select('*')
      .eq('test_code', testCode)
      .maybeSingle();

    if (!test) {
      return ctx.reply(`❌ #${testCode} kodli test topilmadi.`);
    }

    if (test.ends_at && new Date(test.ends_at) < new Date()) {
      return ctx.reply('⏰ Kechirasiz, bu testning vaqti tugagan.');
    }

    const { data: existingSub } = await supabase
      .from('test_submissions')
      .select('id, correct_count')
      .eq('test_id', test.id)
      .eq('telegram_id', tgId)
      .maybeSingle();

    if (existingSub) {
      return ctx.reply(
        `ℹ️ Siz <b>${test.title}</b> testini allaqachon topshirgansiz.\nNatijangiz: <b>${existingSub.correct_count}/${test.question_count}</b>`,
        { parse_mode: 'HTML' }
      );
    }

    const key = (test.correct_answers || '').toUpperCase();
    const qCount = Number(test.question_count) || key.length;

    if (rawPart.length !== qCount) {
      return ctx.reply(
        `⚠️ Javoblar soni mos kelmadi!\n` +
          `Bu testda <b>${qCount} ta</b> savol bor, siz esa <b>${rawPart.length} ta</b> harf yubordingiz.\n` +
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

    await supabase.from('test_submissions').insert({
      test_id: test.id,
      telegram_id: tgId,
      student_name: studentName,
      answers: rawPart,
      score: correct,
      correct_count: correct,
      duration_seconds: 0,
      submitted_at: new Date().toISOString(),
    });

    await ctx.reply(
      `✅ <b>Javoblaringiz qabul qilindi!</b>\n\n` +
        `📚 Test: <b>${test.title}</b> (#${testCode})\n` +
        `👤 Ism: ${studentName}\n` +
        `🎯 Natija: <b>${correct} / ${qCount} ball (${pct}%)</b>\n\n` +
        `📄 Umumiy natijalar va PDF hisobot test yakunlangach kanalda e’lon qilinadi.`,
      { parse_mode: 'HTML' }
    );
  });

  // Inline A/B/C/D tugmalari orqali test ishlash
  bot.action(/^ans_([^_]+)_(\d+)_([A-D])$/, async (ctx) => {
    const testId = ctx.match[1];
    const qIdx = Number(ctx.match[2]);
    const choice = ctx.match[3];
    const tgId = String(ctx.from.id);

    await ctx.answerCbQuery();

    const session = testSessions.get(tgId);
    if (!session || String(session.testId) !== String(testId)) {
      return ctx.reply('⚠️ Test sessiyasi eskirgan. Qaytadan boshlash uchun kanaldan test tugmasini bosing.');
    }

    session.answers[qIdx] = choice;

    if (qIdx + 1 < session.qCount) {
      return sendQuestionStep(ctx, tgId, qIdx + 1, true);
    }

    testSessions.delete(tgId);
    const userAnswers = session.answers.join('');
    let correct = 0;
    for (let i = 0; i < session.qCount; i++) {
      if (userAnswers[i] === session.correctKey[i]) correct++;
    }

    const durationSeconds = Math.max(1, Math.round((Date.now() - session.startedAt) / 1000));
    const studentName = [ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(' ') || 'O‘quvchi';
    const pct = Math.round((correct / session.qCount) * 100);

    await supabase.from('test_submissions').insert({
      test_id: session.testId,
      telegram_id: tgId,
      student_name: studentName,
      answers: userAnswers,
      score: correct,
      correct_count: correct,
      duration_seconds: durationSeconds,
      submitted_at: new Date().toISOString(),
    });

    try {
      await ctx.editMessageText(
        `✅ <b>Test yakunlandi!</b>\n\n` +
          `📚 Test: <b>${session.title}</b>\n` +
          `🎯 Natijangiz: <b>${correct} / ${session.qCount} ball (${pct}%)</b>\n` +
          `⏱ Sarflangan vaqt: ${durationSeconds} soniya\n\n` +
          `📄 Umumiy natijalar va PDF hisobot test tugagach e’lon qilinadi.`,
        { parse_mode: 'HTML' }
      );
    } catch (_) {}
  });

  // Admin buyrug'i
  bot.command('admin', async (ctx) => {
    if (!isAdmin(ctx.from.id)) {
      return ctx.reply(`Bu buyruq faqat administrator uchun. (Sizning ID: ${ctx.from.id})`);
    }

    const [{ count: studentsCount }, { count: pendingCount }] = await Promise.all([
      supabase.from('students').select('id', { count: 'exact', head: true }).eq('status', 'active'),
      supabase.from('payments').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
    ]);

    ctx.reply(
      `🛡 Admin Tezkor Hisoboti:\n` +
        `👥 Faol o‘quvchilar: ${studentsCount || 0} ta\n` +
        `⏳ Tasdiqlanmagan to‘lovlar: ${pendingCount || 0} ta`
    );
  });
}

module.exports = { registerBotHandlers };