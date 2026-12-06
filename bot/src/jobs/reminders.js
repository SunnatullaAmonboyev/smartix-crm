const cron = require('node-cron');
const supabase = require('../config/supabase');

function startReminderJob(bot) {
  // Har kuni Toshkent vaqti bilan soat 09:00 da ishga tushadi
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

          // Shu sikl uchun tasdiqlangan to'lov bor-yo'qligini tekshirish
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
}

module.exports = { startReminderJob };
