const cron = require('node-cron');
const supabase = require('../config/supabase');

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function startReminderJob(bot) {
  // 1. Har kuni 09:00 da 13 darslik to'lov eslatmasi
  cron.schedule(
    '0 9 * * *',
    async () => {
      try {
        const { data: enrollments, error } = await supabase
          .from('enrollments')
          .select(
            'id, student_id, group_id, current_cycle, lessons_attended_in_cycle, students(full_name, student_contacts(telegram_chat_id)), groups(name, lessons_per_cycle, monthly_fee)'
          )
          .eq('status', 'active');

        if (error || !enrollments) return;

        for (const enr of enrollments) {
          const total = enr.groups?.lessons_per_cycle || 13;
          const remaining = total - enr.lessons_attended_in_cycle;
          if (remaining > 3) continue;

          const { data: paid } = await supabase
            .from('payments')
            .select('id')
            .eq('student_id', enr.student_id)
            .eq('group_id', enr.group_id)
            .eq('cycle_number', enr.current_cycle)
            .eq('status', 'confirmed')
            .maybeSingle();

          if (paid) continue;

          const chatIds = (enr.students?.student_contacts || [])
            .map((c) => c.telegram_chat_id)
            .filter(Boolean);

          if (chatIds.length === 0) continue;

          const feeText = Number(enr.groups?.monthly_fee || 0).toLocaleString();
          const msg =
            remaining > 0
              ? `⏳ To‘lov eslatmasi:\n🎓 ${enr.students.full_name} (${enr.groups.name})\nTo‘lov muddati tugashiga ${remaining} ta dars qoldi.\n💵 Summa: ${feeText} so‘m`
              : `💳 To‘lov vaqti keldi:\n🎓 ${enr.students.full_name} (${enr.groups.name})\n${total} ta darslik sikl yakunlandi. Iltimos, to‘lovni amalga oshiring (${feeText} so‘m).`;

          for (const chatId of chatIds) {
            bot.telegram.sendMessage(chatId, msg).catch(() => {});
          }
        }
      } catch (err) {
        console.error('Eslatma taymeri xatosi:', err.message);
      }
    },
    { timezone: 'Asia/Tashkent' }
  );

  // 2. Har daqiqada tugagan onlayn testlarni tekshirib Top-10 e'lon qilish
  cron.schedule('* * * * *', async () => {
    try {
      const nowIso = new Date().toISOString();
      const { data: expiredTests } = await supabase
        .from('online_tests')
        .select('*')
        .eq('status', 'active')
        .eq('results_published', false)
        .lte('ends_at', nowIso);

      if (!expiredTests || expiredTests.length === 0) return;

      for (const test of expiredTests) {
        // Takroriy yuborilmasligi uchun darhol belgilash
        await supabase
          .from('online_tests')
          .update({ status: 'finished', results_published: true })
          .eq('id', test.id);

        const { data: subs } = await supabase
          .from('test_submissions')
          .select('*')
          .eq('test_id', test.id)
          .order('score', { ascending: false })
          .order('duration_seconds', { ascending: true });

        const list = subs || [];
        const top10 = list.slice(0, 10);
        const topLines =
          top10.length > 0
            ? top10
                .map(
                  (s, i) =>
                    `${i + 1}. ${s.student_name} — ${s.score} ball (${s.correct_count}/${test.question_count}, ${s.duration_seconds}s)`
                )
                .join('\n')
            : 'Hali hech kim qatnashmadi.';

        const channelName = process.env.CHANNEL_USERNAME
          ? `@${process.env.CHANNEL_USERNAME.replace(/^@/, '')}`
          : '@SMARTIX_CENTER';

        const reportMsg =
          `🏁 TEST YAKUNLANDI: ${test.title}\n` +
          `👥 Jami qatnashchilar: ${list.length} ta\n\n` +
          `🏆 TOP-10 NATIJALAR:\n${topLines}\n\n` +
          `📢 Keyingi testlar va sovrinlar: ${channelName}`;

        if (process.env.CHANNEL_ID) {
          bot.telegram.sendMessage(process.env.CHANNEL_ID, reportMsg).catch(() => {});
        }

        const adminId = String(process.env.ADMIN_TELEGRAM_ID || '').split(',')[0].trim();
        if (adminId) {
          bot.telegram.sendMessage(adminId, reportMsg).catch(() => {});
        }

        const { data: users } = await supabase.from('bot_users').select('telegram_id');
        for (const u of users || []) {
          bot.telegram.sendMessage(u.telegram_id, reportMsg).catch(() => {});
          await sleep(40);
        }
      }
    } catch (err) {
      console.error('Test natija taymeri xatosi:', err.message);
    }
  });

  // 3. Har oyning oxirgi kuni soat 21:00 da Oylik G'olibni e'lon qilish
  cron.schedule(
    '0 21 28-31 * *',
    async () => {
      try {
        const now = new Date();
        const tomorrow = new Date(now);
        tomorrow.setDate(now.getDate() + 1);
        if (tomorrow.getDate() !== 1) return; // Faqat oyning eng oxirgi kuni

        const startOfMonth = `${now.toISOString().slice(0, 7)}-01T00:00:00.000Z`;
        const [{ data: users }, { data: subs }] = await Promise.all([
          supabase.from('bot_users').select('telegram_id, full_name, referral_count, bonus_points'),
          supabase.from('test_submissions').select('telegram_id, score').gte('submitted_at', startOfMonth),
        ]);

        const scoreMap = {};
        for (const s of subs || []) {
          scoreMap[s.telegram_id] = (scoreMap[s.telegram_id] || 0) + Number(s.score || 0);
        }

        const board = (users || [])
          .map((u) => ({
            name: u.full_name,
            total: (scoreMap[u.telegram_id] || 0) + (u.bonus_points || 0),
          }))
          .sort((a, b) => b.total - a.total)
          .slice(0, 10);

        if (board.length === 0) return;

        const lines = board.map((b, i) => `${i + 1}. ${b.name} — ${b.total} ball`).join('\n');
        const msg =
          `👑 OYNING ENG YAXSHI O‘QUVCHISI VA TOP-10!\n\n` +
          `🥇 Oy g‘olibi: ${board[0].name} (${board[0].total} ball)\n\n` +
          `📊 Umumiy oylik reyting (Test + Referal ballari):\n${lines}\n\n` +
          `📢 @SMARTIX_CENTER`;

        if (process.env.CHANNEL_ID) {
          bot.telegram.sendMessage(process.env.CHANNEL_ID, msg).catch(() => {});
        }
        for (const u of users || []) {
          bot.telegram.sendMessage(u.telegram_id, msg).catch(() => {});
          await sleep(40);
        }
      } catch (err) {
        console.error('Oylik reyting xatosi:', err.message);
      }
    },
    { timezone: 'Asia/Tashkent' }
  );
}

module.exports = { startReminderJob };