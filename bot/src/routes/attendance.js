const express = require('express');
const supabase = require('../config/supabase');
const { authMiddleware, requireRole } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');

const router = express.Router();
router.use(authMiddleware);

// Guruhda dars va davomat belgilash (O'qituvchi / Admin)
router.post('/mark', requireRole('admin', 'teacher'), async (req, res) => {
  try {
    const { group_id, lesson_date, topic = '', records = [] } = req.body || {};
    if (!group_id || !Array.isArray(records) || records.length === 0) {
      return res.status(400).json({ error: 'Guruh va davomat ro‘yxati majburiy' });
    }

    const dateStr = lesson_date || new Date().toISOString().slice(0, 10);

    // Guruh ma'lumotini olish (lessons_per_cycle uchun)
    const { data: group } = await supabase
      .from('groups')
      .select('id, name, lessons_per_cycle')
      .eq('id', group_id)
      .single();

    if (!group) return res.status(404).json({ error: 'Guruh topilmadi' });

    // Darsni yaratish yoki mavjudini olish
    const { data: lesson, error: lessonErr } = await supabase
      .from('lessons')
      .upsert(
        [
          {
            group_id,
            lesson_date: dateStr,
            topic: String(topic).trim() || null,
            created_by: req.user.id,
          },
        ],
        { onConflict: 'group_id,lesson_date' }
      )
      .select()
      .single();

    if (lessonErr) throw lessonErr;

    const bot = req.app.get('bot');
    const results = [];

    for (const rec of records) {
      const { student_id, status, note = null } = rec;
      if (!student_id || !['keldi', 'kelmadi', 'sababli'].includes(status)) continue;

      // Oldingi holatni tekshirish (qayta bosilganda 2 marta sanab yubormaslik uchun)
      const { data: prevAtt } = await supabase
        .from('attendance')
        .select('status')
        .eq('lesson_id', lesson.id)
        .eq('student_id', student_id)
        .maybeSingle();

      const { data: savedAtt, error: attErr } = await supabase
        .from('attendance')
        .upsert(
          [
            {
              lesson_id: lesson.id,
              student_id,
              status,
              note,
              marked_by: req.user.id,
            },
          ],
          { onConflict: 'lesson_id,student_id' }
        )
        .select()
        .single();

      if (attErr) throw attErr;
      results.push(savedAtt);

      // 13 darslik hisoblagichni yangilash
      let delta = 0;
      if (prevAtt?.status !== 'keldi' && status === 'keldi') delta = 1;
      if (prevAtt?.status === 'keldi' && status !== 'keldi') delta = -1;

      const { data: enrollment } = await supabase
        .from('enrollments')
        .select('*')
        .eq('student_id', student_id)
        .eq('group_id', group_id)
        .maybeSingle();

      let newCount = enrollment ? enrollment.lessons_attended_in_cycle : 0;
      if (enrollment && delta !== 0) {
        newCount = Math.max(0, enrollment.lessons_attended_in_cycle + delta);
        await supabase
          .from('enrollments')
          .update({ lessons_attended_in_cycle: newCount })
          .eq('id', enrollment.id);
      }

      // Ota-onalarga Telegram xabarnoma yuborish
      if (bot) {
        const { data: student } = await supabase
          .from('students')
          .select('full_name, student_contacts(telegram_chat_id)')
          .eq('id', student_id)
          .single();

        const chatIds = (student?.student_contacts || [])
          .map((c) => c.telegram_chat_id)
          .filter(Boolean);

        if (chatIds.length > 0) {
          const statusLabel =
            status === 'keldi' ? '✅ Keldi' : status === 'kelmadi' ? '❌ Kelmadi' : '🟡 Sababli';
          let msg =
            `📚 ${group.name} (${dateStr})\n` +
            `🎓 O‘quvchi: ${student.full_name}\n` +
            `📌 Holat: ${statusLabel}\n` +
            `📊 Sikl: ${newCount} / ${group.lessons_per_cycle} dars`;

          const remaining = group.lessons_per_cycle - newCount;
          if (remaining === 3) {
            msg += `\n\n⏳ Eslatma: To‘lov davri tugashiga 3 ta dars qoldi!`;
          } else if (remaining <= 0) {
            msg += `\n\n💳 To‘lov davri (${group.lessons_per_cycle} ta dars) tugadi. To‘lov qilishingizni so‘raymiz.`;
          }

          for (const chatId of chatIds) {
            bot.telegram.sendMessage(chatId, msg).catch(() => {});
          }
        }
      }
    }

    await logAudit({
      userId: req.user.id,
      action: 'ATTENDANCE_MARKED',
      entity: 'lessons',
      entityId: lesson.id,
      details: { group_id, date: dateStr, count: results.length },
    });

    res.json({ lesson, attendance: results });
  } catch (err) {
    console.error('Davomat xatosi:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// Guruh davomati tarixi va foizi
router.get('/group/:groupId', requireRole('admin', 'teacher'), async (req, res) => {
  const { data: lessons, error } = await supabase
    .from('lessons')
    .select('*, attendance(*, students(full_name, student_code))')
    .eq('group_id', req.params.groupId)
    .order('lesson_date', { ascending: false })
    .limit(30);

  if (error) return res.status(500).json({ error: error.message });
  res.json({ lessons });
});

// Ota-ona va o'quvchi uchun shaxsiy davomat
router.get('/my', async (req, res) => {
  const { data: contacts } = await supabase
    .from('student_contacts')
    .select('student_id')
    .eq('telegram_chat_id', req.user.telegram_id);

  const studentIds = (contacts || []).map((c) => c.student_id);
  if (studentIds.length === 0) return res.json({ records: [] });

  const { data, error } = await supabase
    .from('attendance')
    .select('*, lessons(lesson_date, topic, groups(name))')
    .in('student_id', studentIds)
    .order('created_at', { ascending: false })
    .limit(50);

  if (error) return res.status(500).json({ error: error.message });
  res.json({ records: data });
});

module.exports = router;