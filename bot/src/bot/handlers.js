const { Markup } = require('telegraf');
const supabase = require('../config/supabase');

function normalizePhone(phone) {
  return String(phone || '').replace(/\D/g, '');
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

function registerBotHandlers(bot) {
  bot.start(async (ctx) => {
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

  // Kontaktni ulash (Ota, Ona, Aka — barcha kiritilgan raqamlarni taniydi)
  bot.on('contact', async (ctx) => {
    const userPhone = normalizePhone(ctx.message.contact.phone_number);
    const chatId = ctx.chat.id;

    const { data: matches, error } = await supabase
      .from('student_contacts')
      .select('id, student_id, phone')
      .ilike('phone', `%${userPhone.slice(-9)}`);

    if (error || !matches || matches.length === 0) {
      return ctx.reply(
        'Kechirasiz, bu telefon raqami tizimdagi birorta o‘quvchiga biriktirilmagan. 4 xonali ID orqali urinib ko‘ring yoki o‘qituvchiga murojaat qiling.'
      );
    }

    const matchIds = matches.map((m) => m.id);
    await supabase
      .from('student_contacts')
      .update({ telegram_chat_id: chatId })
      .in('id', matchIds);

    const studentIds = [...new Set(matches.map((m) => m.student_id))];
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

  // Admin buyrug'i
  bot.command('admin', async (ctx) => {
    const adminId = String(process.env.ADMIN_TELEGRAM_ID || '').trim();
    if (String(ctx.from.id) !== adminId) {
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