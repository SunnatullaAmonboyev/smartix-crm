const express = require('express');
const supabase = require('../config/supabase');
const { authMiddleware, requireRole } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');
const { sendPrivateMessage } = require('../utils/telegramDelivery');

const router = express.Router();
router.use(authMiddleware);

// Materiallar ro'yxati (fan bo'yicha filtrlash mumkin)
router.get('/materials', async (req, res) => {
  let query = supabase
    .from('lms_materials')
    .select('*, subjects(name)')
    .order('created_at', { ascending: false });

  if (req.query.subject_id) {
    query = query.eq('subject_id', req.query.subject_id);
  }

  const { data, error } = await query;
  if (error) return res.status(500).json({ error: error.message });
  res.json({ materials: data });
});

// Yangi material/video/test qo'shish (O'qituvchi / Admin)
router.post('/materials', requireRole('admin', 'teacher'), async (req, res) => {
  const { subject_id, title, material_type, content_url = '', description = '' } = req.body || {};
  if (!subject_id || !title || !['video', 'theory', 'exercise', 'test'].includes(material_type)) {
    return res.status(400).json({ error: 'Fan, sarlavha va material turi majburiy' });
  }

  const { data, error } = await supabase
    .from('lms_materials')
    .insert([
      {
        subject_id,
        title: String(title).trim(),
        material_type,
        content_url: String(content_url).trim() || null,
        description: String(description).trim() || null,
        created_by: req.user.id,
      },
    ])
    .select('*, subjects(name)')
    .single();

  if (error) return res.status(400).json({ error: error.message });

  await logAudit({
    userId: req.user.id,
    action: 'LMS_MATERIAL_CREATED',
    entity: 'lms_materials',
    entityId: data.id,
    details: { title: data.title, material_type },
  });

  res.status(201).json({ material: data });
});

// O'quvchi test/mashq natijasini kiritish va ota-onaga yuborish
router.post('/results', requireRole('admin', 'teacher'), async (req, res) => {
  try {
    const { material_id, student_id, score, max_score = 100 } = req.body || {};
    if (!material_id || !student_id || score === undefined) {
      return res.status(400).json({ error: 'Material, o‘quvchi va ball majburiy' });
    }
    const cleanScore = Number(score);
    const cleanMaxScore = Number(max_score);
    if (!Number.isFinite(cleanScore) || !Number.isFinite(cleanMaxScore) || cleanMaxScore <= 0 || cleanScore < 0 || cleanScore > cleanMaxScore) {
      return res.status(400).json({ error: 'Ball va maksimal ball noto‘g‘ri' });
    }

    const { data: material, error: materialError } = await supabase
      .from('lms_materials')
      .select('id')
      .eq('id', material_id)
      .maybeSingle();
    if (materialError) throw materialError;
    if (!material) return res.status(404).json({ error: 'Material topilmadi' });

    const { data: student, error: studentError } = await supabase
      .from('students')
      .select('id')
      .eq('id', student_id)
      .maybeSingle();
    if (studentError) throw studentError;
    if (!student) return res.status(404).json({ error: 'O‘quvchi topilmadi' });

    if (req.user.role === 'teacher') {
      const { data: enrollment, error: enrollmentError } = await supabase
        .from('enrollments')
        .select('id, groups!inner(teacher_id)')
        .eq('student_id', student_id)
        .eq('status', 'active')
        .eq('groups.teacher_id', req.user.id)
        .limit(1)
        .maybeSingle();
      if (enrollmentError) throw enrollmentError;
      if (!enrollment) return res.status(403).json({ error: 'Bu o‘quvchiga natija kiritish huquqingiz yo‘q' });
    }

    const { data: result, error } = await supabase
      .from('test_results')
      .insert([
        {
          material_id,
          student_id,
          score: cleanScore,
          max_score: cleanMaxScore,
        },
      ])
      .select('*, lms_materials(title), students(full_name, student_contacts(telegram_chat_id))')
      .single();

    if (error) throw error;

    const bot = req.app.get('bot');
    if (bot && result.students?.student_contacts) {
      const chatIds = result.students.student_contacts
        .map((c) => c.telegram_chat_id)
        .filter(Boolean);
      const msg =
        `📝 Yangi test/mashq natijasi!\n` +
        `🎓 O‘quvchi: ${result.students.full_name}\n` +
        `📖 Mavzu: ${result.lms_materials?.title || ''}\n` +
        `🏆 Natija: ${result.score} / ${result.max_score}`;
      for (const chatId of chatIds) {
        try {
          await sendPrivateMessage(bot, chatId, msg);
        } catch (notifyError) {
          console.error('LMS natija xabari yuborilmadi:', notifyError.message);
        }
      }
    }

    res.status(201).json({ result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// O'quvchi/Ota-ona natijalari
router.get('/results/my', async (req, res) => {
  const { data: contacts, error: contactsError } = await supabase
    .from('student_contacts')
    .select('student_id')
    .eq('telegram_chat_id', req.user.telegram_id);
  if (contactsError) return res.status(500).json({ error: 'O‘quvchi kontaktlarini tekshirib bo‘lmadi' });

  const studentIds = (contacts || []).map((c) => c.student_id);
  if (studentIds.length === 0) return res.json({ results: [] });

  const { data, error } = await supabase
    .from('test_results')
    .select('*, lms_materials(title, material_type, subjects(name)), students(full_name)')
    .in('student_id', studentIds)
    .order('recorded_at', { ascending: false });

  if (error) return res.status(500).json({ error: error.message });
  res.json({ results: data });
});

module.exports = router;