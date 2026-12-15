const express = require('express');
const supabase = require('../config/supabase');
const { authMiddleware, requireRole } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');
const { sendPrivateMessage } = require('../utils/telegramDelivery');

const router = express.Router();
router.use(authMiddleware);

const UZ_MONTHS = [
  'Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'Iyun',
  'Iyul', 'Avgust', 'Sentabr', 'Oktabr', 'Noyabr', 'Dekabr',
];

function getTashkentNow() {
  const now = new Date();
  return new Date(now.getTime() + (now.getTimezoneOffset() + 300) * 60000);
}

async function ensureTeacherOwnsGroup(req, groupId) {
  if (req.user.role !== 'teacher') return true;
  const { data: grp, error } = await supabase
    .from('groups')
    .select('teacher_id')
    .eq('id', groupId)
    .eq('is_active', true)
    .maybeSingle();
  if (error) throw error;
  return grp && grp.teacher_id === req.user.id;
}

// Oylik 1-31 kunlik davomat jadvali (Tarteeb uslubida)
router.get('/month', requireRole('admin', 'teacher'), async (req, res) => {
  try {
    const { group_id, month } = req.query;
    if (!group_id) return res.status(400).json({ error: 'Guruh tanlanmagan' });

    if (!(await ensureTeacherOwnsGroup(req, group_id))) {
      return res.status(403).json({ error: 'Siz faqat o‘z guruhlaringiz davomatini ko‘rishingiz mumkin' });
    }

    const tNow = getTashkentNow();
    const defaultMonth = `${tNow.getFullYear()}-${String(tNow.getMonth() + 1).padStart(2, '0')}`;
    const monthStr = month || defaultMonth;
    const monthMatch = /^(\d{4})-(\d{2})$/.exec(monthStr);
    if (!monthMatch || Number(monthMatch[2]) < 1 || Number(monthMatch[2]) > 12) {
      return res.status(400).json({ error: 'Oy formati YYYY-MM bo‘lishi kerak' });
    }
    const [year, mon] = monthMatch.slice(1).map(Number);
    const lastDay = new Date(year, mon, 0).getDate();
    const startDate = `${monthStr}-01`;
    const endDate = `${monthStr}-${String(lastDay).padStart(2, '0')}`;

    const { data: enrolls, error: enrErr } = await supabase
      .from('enrollments')
      .select('student_id, lessons_attended_in_cycle, current_cycle, students(id, full_name, student_code)')
      .eq('group_id', group_id)
      .eq('status', 'active');

    if (enrErr) throw enrErr;

    const { data: lessons, error: lesErr } = await supabase
      .from('lessons')
      .select('id, lesson_date, attendance(student_id, status, note)')
      .eq('group_id', group_id)
      .gte('lesson_date', startDate)
      .lte('lesson_date', endDate);

    if (lesErr) throw lesErr;

    const grid = {};
    const notes = {};
    for (const l of lessons || []) {
      grid[l.lesson_date] = {};
      notes[l.lesson_date] = {};
      for (const a of l.attendance || []) {
        grid[l.lesson_date][a.student_id] = a.status;
        notes[l.lesson_date][a.student_id] = a.note || '';
      }
    }

    const students = (enrolls || [])
      .map((e) => ({
        id: e.students?.id || e.student_id,
        full_name: e.students?.full_name || 'Noma’lum',
        student_code: e.students?.student_code || '----',
        attended_cycle: e.lessons_attended_in_cycle || 0,
        current_cycle: e.current_cycle || 1,
      }))
      .sort((a, b) => a.full_name.localeCompare(b.full_name));

    res.json({ month: monthStr, daysInMonth: lastDay, students, grid, notes });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Guruhda dars va davomat belgilash (Keldi / Kelmadi / Sababli + To'lov holati/motivatsiya)
router.post('/mark', requireRole('admin', 'teacher'), async (req, res) => {
  try {
    const { group_id, lesson_date, topic = '', records = [] } = req.body || {};
    if (!group_id || !Array.isArray(records) || records.length === 0) {
      return res.status(400).json({ error: 'Guruh va davomat ro‘yxati majburiy' });
    }

    if (!(await ensureTeacherOwnsGroup(req, group_id))) {
      return res.status(403).json({ error: 'Siz faqat o‘z guruhlaringizga davomat belgilashingiz mumkin' });
    }

    const tNow = getTashkentNow();
    const defaultDate = `${tNow.getFullYear()}-${String(tNow.getMonth() + 1).padStart(2, '0')}-${String(tNow.getDate()).padStart(2, '0')}`;
    const dateStr = lesson_date || defaultDate;
    const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(dateStr)
      ? new Date(`${dateStr}T00:00:00Z`)
      : null;
    if (!parsedDate || Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== dateStr) {
      return res.status(400).json({ error: 'Dars sanasi noto‘g‘ri' });
    }
    if (dateStr > defaultDate) {
      return res.status(400).json({ error: 'Kelajakdagi sana uchun davomat belgilab bo‘lmaydi' });
    }

    const cleanRecords = [...new Map(records.map((record) => [record?.student_id, record])).values()];
    if (cleanRecords.some((record) =>
      !record?.student_id || !['keldi', 'kelmadi', 'sababli'].includes(record.status)
    )) {
      return res.status(400).json({ error: 'Davomat ro‘yxatida noto‘g‘ri o‘quvchi yoki holat bor' });
    }

    const studentIds = cleanRecords.map((record) => record.student_id);
    const { data: enrollments, error: enrollmentError } = await supabase
      .from('enrollments')
      .select('student_id')
      .eq('group_id', group_id)
      .eq('status', 'active')
      .in('student_id', studentIds);
    if (enrollmentError) throw enrollmentError;
    if ((enrollments || []).length !== studentIds.length) {
      return res.status(400).json({ error: 'Davomatga kiritilgan o‘quvchi ushbu guruhning faol a’zosi emas' });
    }

    const monthPrefix = dateStr.slice(0, 7);
    const monthIdx = Number(dateStr.slice(5, 7)) - 1;
    const monthName = UZ_MONTHS[monthIdx] || 'Joriy';

    const { data: group, error: groupError } = await supabase
      .from('groups')
      .select('id, name, monthly_fee, lessons_per_cycle')
      .eq('id', group_id)
      .maybeSingle();

    if (groupError) throw groupError;
    if (!group) return res.status(404).json({ error: 'Guruh topilmadi' });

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
    let notificationsSent = 0;
    let notificationsFailed = 0;
    let notificationsAttempted = 0;

    for (const rec of cleanRecords) {
      const { student_id, status, note = null } = rec;

      const { data: prevAtt, error: prevAttError } = await supabase
        .from('attendance')
        .select('status')
        .eq('lesson_id', lesson.id)
        .eq('student_id', student_id)
        .maybeSingle();
      if (prevAttError) throw prevAttError;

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

      let delta = 0;
      if (prevAtt?.status !== 'keldi' && status === 'keldi') delta = 1;
      if (prevAtt?.status === 'keldi' && status !== 'keldi') delta = -1;

      const { data: enrollment, error: enrollmentReadError } = await supabase
        .from('enrollments')
        .select('id, lessons_attended_in_cycle')
        .eq('student_id', student_id)
        .eq('group_id', group_id)
        .maybeSingle();
      if (enrollmentReadError) throw enrollmentReadError;

      let newCount = enrollment ? enrollment.lessons_attended_in_cycle : 0;
      if (enrollment && delta !== 0) {
        newCount = Math.max(0, enrollment.lessons_attended_in_cycle + delta);
        const { error: enrollmentUpdateError } = await supabase
          .from('enrollments')
          .update({ lessons_attended_in_cycle: newCount })
          .eq('id', enrollment.id);
        if (enrollmentUpdateError) throw enrollmentUpdateError;
      }

      if (bot) {
        const [
          { data: student, error: studentError },
          { data: paidThisMonth, error: paymentError },
        ] = await Promise.all([
          supabase
            .from('students')
            .select('full_name, student_contacts(telegram_chat_id)')
            .eq('id', student_id)
            .single(),
          supabase
            .from('payments')
            .select('id')
            .eq('student_id', student_id)
            .eq('group_id', group_id)
            .eq('status', 'confirmed')
            .gte('paid_at', `${monthPrefix}-01T00:00:00.000Z`)
            .limit(1)
            .maybeSingle(),
        ]);
        if (studentError) throw studentError;
        if (paymentError) throw paymentError;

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
            `📊 Sikl: ${newCount} / ${group.lessons_per_cycle || 13} dars`;

          if (paidThisMonth) {
            msg += `\n\n🌟 ${monthName} oyi to‘lovini vaqtida amalga oshirganingiz uchun rahmat! Farzandingizning bilimi doimo yuksalaversin!`;
          } else {
            const feeText = Number(group.monthly_fee || 0).toLocaleString();
            msg += `\n\n💳 Eslatma: ${monthName} oyi uchun to‘lov hali amalga oshirilmagan (${feeText} so‘m).`;
          }

          for (const chatId of chatIds) {
            notificationsAttempted += 1;
            try {
              await sendPrivateMessage(bot, chatId, msg);
              notificationsSent += 1;
            } catch (notifyError) {
              notificationsFailed += 1;
              console.error(`Davomat Telegram xabari yuborilmadi (${chatId}):`, notifyError.message);
            }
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

    res.json({
      lesson,
      attendance: results,
      notifications: {
        enabled: Boolean(bot),
        attempted: notificationsAttempted,
        sent: notificationsSent,
        failed: notificationsFailed,
      },
    });
  } catch (err) {
    console.error('Davomat xatosi:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// Guruh davomati tarixi
router.get('/group/:groupId', requireRole('admin', 'teacher'), async (req, res) => {
  if (!(await ensureTeacherOwnsGroup(req, req.params.groupId))) {
    return res.status(403).json({ error: 'Siz faqat o‘z guruhlaringiz davomatini ko‘rishingiz mumkin' });
  }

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