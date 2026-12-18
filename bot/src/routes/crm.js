const express = require('express');
const supabase = require('../config/supabase');
const { authMiddleware, requireRole } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');

const router = express.Router();
router.use(authMiddleware);

function normalizePhone(phone) {
  return String(phone || '').replace(/\D/g, '');
}

function isValidDateOnly(value) {
  if (!value) return true;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

async function generateUniqueStudentCode() {
  for (let i = 0; i < 15; i++) {
    const code = String(Math.floor(1000 + Math.random() * 9000));
    const { data, error } = await supabase
      .from('students')
      .select('id')
      .eq('student_code', code)
      .maybeSingle();

    if (error) throw error;
    if (!data) return code;
  }

  throw new Error('Noyob 4 xonali ID yaratib bo‘lmadi');
}

async function getTeacherGroupIds(teacherId) {
  const { data, error } = await supabase
    .from('groups')
    .select('id')
    .eq('teacher_id', teacherId)
    .eq('is_active', true);

  if (error) throw error;
  return (data || []).map((group) => group.id);
}

async function getTeacherStudentIds(teacherId) {
  const groupIds = await getTeacherGroupIds(teacherId);

  if (groupIds.length === 0) return [];

  const { data, error } = await supabase
    .from('enrollments')
    .select('student_id')
    .in('group_id', groupIds)
    .eq('status', 'active');

  if (error) throw error;

  return [...new Set((data || []).map((item) => item.student_id))];
}

async function teacherCanAccessGroup(req, groupId) {
  if (req.user.role !== 'teacher') return true;
  if (!groupId) return false;

  const { data, error } = await supabase
    .from('groups')
    .select('id')
    .eq('id', groupId)
    .eq('teacher_id', req.user.id)
    .eq('is_active', true)
    .maybeSingle();

  if (error) throw error;
  return Boolean(data);
}

async function teacherCanAccessStudent(req, studentId) {
  if (req.user.role !== 'teacher') return true;

  const studentIds = await getTeacherStudentIds(req.user.id);
  return studentIds.includes(studentId);
}

// --- FANLAR ---
router.get('/subjects', async (req, res) => {
  const { data, error } = await supabase
    .from('subjects')
    .select('*')
    .order('name');

  if (error) {
    return res.status(500).json({ error: 'Fanlarni yuklab bo‘lmadi' });
  }

  res.json({ subjects: data || [] });
});

router.post('/subjects', requireRole('admin'), async (req, res) => {
  const name = String(req.body?.name || '').trim();
  if (!name) {
    return res.status(400).json({ error: 'Fan nomi bo‘sh bo‘lmasligi kerak' });
  }

  const { data, error } = await supabase
    .from('subjects')
    .insert([{ name }])
    .select()
    .single();

  if (error) {
    return res.status(400).json({ error: 'Bu fan allaqachon mavjud yoki noto‘g‘ri' });
  }

  await logAudit({
    userId: req.user.id,
    action: 'SUBJECT_CREATED',
    entity: 'subjects',
    entityId: data.id,
    details: { name },
  });

  res.status(201).json({ subject: data });
});

router.put('/subjects/:id', requireRole('admin'), async (req, res) => {
  const name = String(req.body?.name || '').trim();
  if (!name) {
    return res.status(400).json({ error: 'Fan nomi bo‘sh bo‘lmasligi kerak' });
  }

  const { data, error } = await supabase
    .from('subjects')
    .update({ name })
    .eq('id', req.params.id)
    .select()
    .single();

  if (error) {
    return res.status(400).json({ error: 'Fan nomini yangilab bo‘lmadi' });
  }

  await logAudit({
    userId: req.user.id,
    action: 'SUBJECT_UPDATED',
    entity: 'subjects',
    entityId: data.id,
    details: { name },
  });

  res.json({ subject: data });
});

router.delete('/subjects/:id', requireRole('admin'), async (req, res) => {
  const { error } = await supabase
    .from('subjects')
    .delete()
    .eq('id', req.params.id);

  if (error) {
    return res.status(400).json({
      error: 'Bu fanga bog‘langan guruhlar borligi sababli o‘chirib bo‘lmaydi',
    });
  }

  await logAudit({
    userId: req.user.id,
    action: 'SUBJECT_DELETED',
    entity: 'subjects',
    entityId: req.params.id,
  });

  res.json({ deleted: true });
});

// --- O'QITUVCHILAR ---
router.get('/teachers', requireRole('admin'), async (req, res) => {
  const { data, error } = await supabase
    .from('users')
    .select('id, telegram_id, full_name, phone, role, created_at')
    .in('role', ['teacher', 'admin'])
    .order('created_at', { ascending: false });

  if (error) {
    return res.status(500).json({ error: 'O‘qituvchilarni yuklab bo‘lmadi' });
  }

  res.json({ teachers: data || [] });
});

router.post('/teachers', requireRole('admin'), async (req, res) => {
  const { telegram_id, full_name, phone } = req.body || {};
  const cleanTelegramId = String(telegram_id || '').trim();
  if (!/^\d+$/.test(cleanTelegramId) || !Number.isSafeInteger(Number(cleanTelegramId)) || !full_name) {
    return res.status(400).json({
      error: 'Telegram ID va ism-familiya majburiy',
    });
  }

  const { data: existingUser, error: existingUserError } = await supabase
    .from('users')
    .select('id, role')
    .eq('telegram_id', Number(cleanTelegramId))
    .maybeSingle();
  if (existingUserError) return res.status(500).json({ error: 'Foydalanuvchini tekshirib bo‘lmadi' });
  if (existingUser?.role === 'admin') {
    return res.status(409).json({ error: 'Administrator hisobini o‘qituvchi qilib o‘zgartirib bo‘lmaydi' });
  }

  const { data, error } = await supabase
    .from('users')
    .upsert(
      [
        {
          telegram_id: Number(cleanTelegramId),
          full_name: cleanName,
          phone: normalizePhone(phone) || null,
          role: 'teacher',
        },
      ],
      { onConflict: 'telegram_id' }
    )
    .select('id, telegram_id, full_name, phone, role')
    .single();

  if (error) {
    return res.status(400).json({ error: 'O‘qituvchini qo‘shib bo‘lmadi' });
  }

  await logAudit({
    userId: req.user.id,
    action: 'TEACHER_ADDED',
    entity: 'users',
    entityId: data.id,
    details: { full_name: data.full_name },
  });

  res.status(201).json({ teacher: data });
});

router.put('/teachers/:id', requireRole('admin'), async (req, res) => {
  const { full_name, telegram_id, phone } = req.body || {};
  const updates = {};

  if (full_name !== undefined) {
    const cleanName = String(full_name).trim();
    if (!cleanName) return res.status(400).json({ error: 'Ism-familiya bo‘sh bo‘lmasligi kerak' });
    updates.full_name = cleanName;
  }

  if (telegram_id !== undefined) {
    const cleanTelegramId = String(telegram_id).trim();
    if (!/^\d+$/.test(cleanTelegramId) || !Number.isSafeInteger(Number(cleanTelegramId))) {
      return res.status(400).json({ error: 'Telegram ID noto‘g‘ri' });
    }
    updates.telegram_id = Number(cleanTelegramId);
  }

  if (phone !== undefined) updates.phone = normalizePhone(phone) || null;
  if (Object.keys(updates).length === 0) {
    return res.status(400).json({ error: 'Yangilash uchun ma’lumot berilmadi' });
  }

  const { data, error } = await supabase
    .from('users')
    .update(updates)
    .eq('id', req.params.id)
    .eq('role', 'teacher')
    .select('id, telegram_id, full_name, phone, role')
    .maybeSingle();

  if (error) return res.status(400).json({ error: 'O‘qituvchini yangilab bo‘lmadi' });
  if (!data) return res.status(404).json({ error: 'O‘qituvchi topilmadi' });

  await logAudit({
    userId: req.user.id,
    action: 'TEACHER_UPDATED',
    entity: 'users',
    entityId: data.id,
    details: updates,
  });

  res.json({ teacher: data });
});

router.delete('/teachers/:id', requireRole('admin'), async (req, res) => {
  const { data: teacher, error: teacherLookupError } = await supabase
    .from('users')
    .select('id')
    .eq('id', req.params.id)
    .eq('role', 'teacher')
    .maybeSingle();
  if (teacherLookupError) return res.status(500).json({ error: 'O‘qituvchini tekshirib bo‘lmadi' });
  if (!teacher) return res.status(404).json({ error: 'O‘qituvchi topilmadi' });

  const { error: groupError } = await supabase
    .from('groups')
    .update({ teacher_id: null })
    .eq('teacher_id', req.params.id);
  if (groupError) {
    return res.status(400).json({ error: 'O‘qituvchining guruhlarini ajratib bo‘lmadi' });
  }

  const { error } = await supabase
    .from('users')
    .update({ role: 'parent' })
    .eq('id', req.params.id)
    .neq('role', 'admin');

  if (error) {
    return res.status(400).json({ error: 'O‘qituvchini o‘chirib bo‘lmadi' });
  }

  await logAudit({
    userId: req.user.id,
    action: 'TEACHER_REMOVED',
    entity: 'users',
    entityId: req.params.id,
  });

  res.json({ removed: true });
});

// --- GURUHLAR ---
router.get('/groups', requireRole('admin', 'teacher'), async (req, res) => {
  let query = supabase
    .from('groups')
    .select('*, subjects(name)')
    .eq('is_active', true)
    .order('created_at', { ascending: false });

  if (req.user.role === 'teacher') {
    query = query.eq('teacher_id', req.user.id);
  }

  const { data, error } = await query;

  if (error) {
    return res.status(500).json({ error: 'Guruhlarni yuklab bo‘lmadi' });
  }

  res.json({ groups: data || [] });
});

router.post('/groups', requireRole('admin'), async (req, res) => {
  const {
    subject_id,
    teacher_id,
    name,
    monthly_fee,
    lessons_per_cycle = 13,
  } = req.body || {};
  const cleanName = String(name || '').trim();

  if (!subject_id || !cleanName) {
    return res.status(400).json({
      error: 'Fan va guruh nomi majburiy',
    });
  }

  const cleanFee = Number(monthly_fee === undefined || monthly_fee === '' ? 0 : monthly_fee);
  const cleanLessons = Number(lessons_per_cycle === undefined || lessons_per_cycle === '' ? 13 : lessons_per_cycle);

  if (teacher_id) {
    const { data: teacher, error: teacherError } = await supabase
      .from('users')
      .select('id')
      .eq('id', teacher_id)
      .eq('role', 'teacher')
      .maybeSingle();
    if (teacherError) return res.status(500).json({ error: 'O‘qituvchini tekshirib bo‘lmadi' });
    if (!teacher) return res.status(400).json({ error: 'Tanlangan o‘qituvchi topilmadi' });
  }

  if (!Number.isFinite(cleanFee) || cleanFee < 0) {
    return res.status(400).json({ error: 'To‘lov summasi noto‘g‘ri' });
  }

  if (!Number.isInteger(cleanLessons) || cleanLessons < 1) {
    return res.status(400).json({ error: 'Darslar soni noto‘g‘ri' });
  }

  const { data, error } = await supabase
    .from('groups')
    .insert([
      {
        subject_id,
        teacher_id: teacher_id || null,
        name: cleanName,
        monthly_fee: cleanFee,
        lessons_per_cycle: cleanLessons,
      },
    ])
    .select('*, subjects(name)')
    .single();

  if (error) {
    return res.status(400).json({ error: 'Guruh yaratib bo‘lmadi' });
  }

  await logAudit({
    userId: req.user.id,
    action: 'GROUP_CREATED',
    entity: 'groups',
    entityId: data.id,
    details: { name: data.name },
  });

  res.status(201).json({ group: data });
});

router.put('/groups/:id', requireRole('admin'), async (req, res) => {
  const { name, subject_id, monthly_fee, lessons_per_cycle, teacher_id } = req.body || {};
  const updates = {};

  if (name !== undefined) {
    const cleanName = String(name).trim();
    if (!cleanName) return res.status(400).json({ error: 'Guruh nomi bo‘sh bo‘lmasligi kerak' });
    updates.name = cleanName;
  }

  if (subject_id !== undefined) {
    const { data: subject, error: subjectError } = await supabase
      .from('subjects')
      .select('id')
      .eq('id', subject_id)
      .maybeSingle();
    if (subjectError) return res.status(500).json({ error: 'Fanni tekshirib bo‘lmadi' });
    if (!subject) return res.status(400).json({ error: 'Tanlangan fan topilmadi' });
    updates.subject_id = subject_id;
  }

  if (monthly_fee !== undefined) {
    const cleanFee = Number(monthly_fee);
    if (!Number.isFinite(cleanFee) || cleanFee < 0) {
      return res.status(400).json({ error: 'To‘lov summasi noto‘g‘ri' });
    }
    updates.monthly_fee = cleanFee;
  }

  if (lessons_per_cycle !== undefined) {
    const cleanLessons = Number(lessons_per_cycle);
    if (!Number.isInteger(cleanLessons) || cleanLessons < 1) {
      return res.status(400).json({ error: 'Darslar soni noto‘g‘ri' });
    }
    updates.lessons_per_cycle = cleanLessons;
  }

  if (teacher_id !== undefined) {
    if (teacher_id) {
      const { data: teacher, error: teacherError } = await supabase
        .from('users')
        .select('id')
        .eq('id', teacher_id)
        .eq('role', 'teacher')
        .maybeSingle();
      if (teacherError) return res.status(500).json({ error: 'O‘qituvchini tekshirib bo‘lmadi' });
      if (!teacher) return res.status(400).json({ error: 'Tanlangan o‘qituvchi topilmadi' });
    }
    updates.teacher_id = teacher_id || null;
  }

  const { data, error } = await supabase
    .from('groups')
    .update(updates)
    .eq('id', req.params.id)
    .select('*, subjects(name)')
    .single();

  if (error) {
    return res.status(400).json({ error: 'Guruhni yangilab bo‘lmadi' });
  }

  await logAudit({
    userId: req.user.id,
    action: 'GROUP_UPDATED',
    entity: 'groups',
    entityId: data.id,
    details: updates,
  });

  res.json({ group: data });
});

router.delete('/groups/:id', requireRole('admin'), async (req, res) => {
  const { error } = await supabase
    .from('groups')
    .update({ is_active: false })
    .eq('id', req.params.id);

  if (error) {
    return res.status(400).json({ error: 'Guruhni arxivlab bo‘lmadi' });
  }

  await logAudit({
    userId: req.user.id,
    action: 'GROUP_ARCHIVED',
    entity: 'groups',
    entityId: req.params.id,
  });

  res.json({ archived: true });
});

router.post('/groups/:id/students', requireRole('admin', 'teacher'), async (req, res) => {
  try {
    const studentIds = [...new Set((req.body?.student_ids || []).filter((id) => typeof id === 'string'))];
    if (!studentIds.length) {
      return res.status(400).json({ error: 'Kamida bitta o‘quvchini tanlang' });
    }

    if (!(await teacherCanAccessGroup(req, req.params.id))) {
      return res.status(403).json({ error: 'Bu guruh sizga biriktirilmagan' });
    }

    for (const studentId of studentIds) {
      if (!(await teacherCanAccessStudent(req, studentId))) {
        return res.status(403).json({ error: 'Tanlangan o‘quvchiga ruxsatingiz yo‘q' });
      }
    }

    const { data: existing, error: existingError } = await supabase
      .from('enrollments')
      .select('student_id, status')
      .eq('group_id', req.params.id)
      .in('student_id', studentIds);
    if (existingError) throw existingError;

    const { data: enrolled, error } = await supabase
      .from('enrollments')
      .upsert(
        studentIds.map((student_id) => ({ student_id, group_id: req.params.id, status: 'active' })),
        { onConflict: 'student_id,group_id' },
      )
      .select('student_id, group_id, status');
    if (error) throw error;

    await logAudit({
      userId: req.user.id,
      action: 'GROUP_STUDENTS_ADDED',
      entity: 'enrollments',
      entityId: req.params.id,
      details: { student_ids: studentIds },
    });

    res.status(200).json({
      enrollments: enrolled || [],
      restoredCount: (existing || []).filter((item) => item.status === 'left').length,
    });
  } catch (err) {
    const reason = err?.message || String(err);
    console.error('Guruhga o‘quvchi qo‘shish xatosi:', reason);
    res.status(500).json({ error: `O‘quvchilarni guruhga qo‘shib bo‘lmadi: ${reason}` });
  }
});

router.delete('/groups/:id/students/:studentId', requireRole('admin', 'teacher'), async (req, res) => {
  try {
    if (!(await teacherCanAccessGroup(req, req.params.id))) {
      return res.status(403).json({ error: 'Bu guruh sizga biriktirilmagan' });
    }

    const { data, error } = await supabase
      .from('enrollments')
      .update({ status: 'left' })
      .eq('group_id', req.params.id)
      .eq('student_id', req.params.studentId)
      .eq('status', 'active')
      .select('id')
      .maybeSingle();

    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Faol a’zolik topilmadi' });

    await logAudit({
      userId: req.user.id,
      action: 'GROUP_STUDENT_REMOVED',
      entity: 'enrollments',
      entityId: data.id,
      details: { group_id: req.params.id, student_id: req.params.studentId },
    });
    res.json({ removed: true });
  } catch (err) {
    console.error('Guruhdan o‘quvchi chiqarish xatosi:', err.message);
    res.status(500).json({ error: 'O‘quvchini guruhdan chiqarib bo‘lmadi' });
  }
});

// --- O'QUVCHILAR ---
router.get('/students', requireRole('admin', 'teacher'), async (req, res) => {
  try {
    const search = String(req.query.search || '')
      .replace(/[,%()]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    let query;

    if (req.user.role === 'teacher') {
      const studentIds = await getTeacherStudentIds(req.user.id);

      if (studentIds.length === 0) {
        return res.json({ students: [] });
      }

      query = supabase
        .from('students')
        .select(
          '*, student_contacts(*), enrollments(*, groups(name, monthly_fee, lessons_per_cycle))'
        )
        .eq('status', 'active')
        .in('id', studentIds)
        .order('created_at', { ascending: false });
    } else {
      query = supabase
        .from('students')
        .select(
          '*, student_contacts(*), enrollments(*, groups(name, monthly_fee, lessons_per_cycle))'
        )
        .order('created_at', { ascending: false });
    }

    if (search) {
      query = query.or(
        `full_name.ilike.%${search}%,student_code.ilike.%${search}%`
      );
    }

    const { data, error } = await query;

    if (error) {
      return res.status(500).json({ error: 'O‘quvchilarni yuklab bo‘lmadi' });
    }

    res.json({ students: data || [] });
  } catch (err) {
    res.status(500).json({ error: 'O‘quvchilarni yuklab bo‘lmadi' });
  }
});

router.post('/students', requireRole('admin', 'teacher'), async (req, res) => {
  try {
    const {
      full_name,
      phone,
      school,
      grade,
      birth_date,
      group_id,
      group_ids = [],
      contacts = [],
    } = req.body || {};

    const cleanName = String(full_name || '').trim();
    if (!cleanName) {
      return res.status(400).json({
        error: 'O‘quvchining ism-familiyasi majburiy',
      });
    }
    if (birth_date && !isValidDateOnly(birth_date)) {
      return res.status(400).json({ error: 'Tug‘ilgan sana noto‘g‘ri' });
    }
    if (contacts !== undefined && !Array.isArray(contacts)) {
      return res.status(400).json({ error: 'Kontaktlar ro‘yxati noto‘g‘ri' });
    }
    const cleanContacts = (contacts || []).map((contact) => ({
      phone: normalizePhone(contact?.phone),
      relation: ['father', 'mother', 'brother', 'other'].includes(contact?.relation)
        ? contact.relation
        : 'other',
    }));
    if (cleanContacts.some((contact) => contact.phone.length < 9)) {
      return res.status(400).json({ error: 'Kontakt telefon raqami noto‘g‘ri' });
    }

    const groupIds = [...new Set([
      ...(Array.isArray(group_ids) ? group_ids : []),
      ...(group_id ? [group_id] : []),
    ].filter((id) => typeof id === 'string' && id))];

    for (const assignedGroupId of groupIds) {
      try {
        const canAccess = await teacherCanAccessGroup(req, assignedGroupId);
        if (!canAccess) {
          return res.status(403).json({
            error: 'Bu guruh sizga biriktirilmagan',
          });
        }
      } catch {
        return res.status(500).json({
          error: 'Guruhni tekshirib bo‘lmadi',
        });
      }
    }

    const studentCode = await generateUniqueStudentCode();

    const { data: student, error: stuErr } = await supabase
      .from('students')
      .insert([
        {
          student_code: studentCode,
          full_name: String(full_name).trim(),
          phone: normalizePhone(phone) || null,
          school: school ? String(school).trim() : null,
          grade: grade ? String(grade).trim() : null,
          birth_date: req.body?.birth_date || null,
          notes: req.body?.notes ? String(req.body.notes).trim() : null,
        },
      ])
      .select()
      .single();

    if (stuErr) throw stuErr;

    const contactRows = cleanContacts
      .map((contact) => ({
        student_id: student.id,
        phone: contact.phone,
        relation: contact.relation,
      }))
      .filter((contact, index, list) => list.findIndex((item) => item.phone === contact.phone) === index);

    if (contactRows.length > 0) {
      const { error: contactErr } = await supabase
        .from('student_contacts')
        .upsert(contactRows, { onConflict: 'student_id,phone' });

      if (contactErr) throw contactErr;
    }

    if (groupIds.length) {
      const { error: enrollmentErr } = await supabase
        .from('enrollments')
        .insert(groupIds.map((assignedGroupId) => ({ student_id: student.id, group_id: assignedGroupId })));

      if (enrollmentErr) throw enrollmentErr;
    }

    await logAudit({
      userId: req.user.id,
      action: 'STUDENT_CREATED',
      entity: 'students',
      entityId: student.id,
      details: {
        student_code: studentCode,
        full_name: student.full_name,
      },
    });

    res.status(201).json({ student });
  } catch (err) {
    const reason = err?.message || String(err);
    res.status(500).json({
      error: `O‘quvchini qo‘shib bo‘lmadi: ${reason}`,
    });
  }
});

router.put('/students/:id', requireRole('admin', 'teacher'), async (req, res) => {
  try {
    const canAccess = await teacherCanAccessStudent(req, req.params.id);
    if (!canAccess) {
      return res.status(403).json({
        error: 'Bu o‘quvchi sizga biriktirilmagan',
      });
    }

    const { full_name, phone, school, grade, status, birth_date, notes } = req.body || {};
    const updates = {};

    if (full_name !== undefined) {
      const cleanName = String(full_name).trim();
      if (!cleanName) return res.status(400).json({ error: 'Ism-familiya bo‘sh bo‘lmasligi kerak' });
      updates.full_name = cleanName;
    }

    if (phone !== undefined) {
      updates.phone = normalizePhone(phone) || null;
    }

    if (school !== undefined) {
      updates.school = String(school).trim() || null;
    }

    if (grade !== undefined) {
      updates.grade = String(grade).trim() || null;
    }

    if (birth_date !== undefined) {
      if (!isValidDateOnly(birth_date)) {
        return res.status(400).json({ error: 'Tug‘ilgan sana noto‘g‘ri' });
      }
      updates.birth_date = birth_date || null;
    }

    if (notes !== undefined) {
      updates.notes = String(notes).trim() || null;
    }

    if (['active', 'paused', 'graduated'].includes(status)) {
      updates.status = status;
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: 'Yangilash uchun ma’lumot berilmadi' });
    }
    const { data, error } = await supabase
      .from('students')
      .update(updates)
      .eq('id', req.params.id)
      .select()
      .single();

    if (error) {
      return res.status(400).json({
        error: 'O‘quvchini yangilab bo‘lmadi',
      });
    }

    await logAudit({
      userId: req.user.id,
      action: 'STUDENT_UPDATED',
      entity: 'students',
      entityId: data.id,
      details: updates,
    });

    res.json({ student: data });
  } catch (err) {
    res.status(500).json({
      error: 'O‘quvchini yangilab bo‘lmadi',
    });
  }
});

router.delete('/students/:id', requireRole('admin'), async (req, res) => {
  try {
    const { data: archived, error } = await supabase.rpc('archive_student', {
      p_student_id: req.params.id,
    });

    if (error) {
      return res.status(400).json({
        error: `O‘quvchini arxivlab bo‘lmadi: ${error.message}`,
      });
    }
    if (!archived) return res.status(404).json({ error: 'O‘quvchi topilmadi' });

    await logAudit({
      userId: req.user.id,
      action: 'STUDENT_ARCHIVED',
      entity: 'students',
      entityId: req.params.id,
    });

    res.json({ archived: true });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    res.status(500).json({
      error: `O‘quvchini arxivlab bo‘lmadi: ${reason}`,
    });
  }
});

router.post('/students/:id/contacts', requireRole(
  'admin',
  'teacher'
), async (req, res) => {
  try {
    const canAccess = await teacherCanAccessStudent(req, req.params.id);
    if (!canAccess) {
      return res.status(403).json({
        error: 'Bu o‘quvchi sizga biriktirilmagan',
      });
    }

    const { phone, relation = 'other' } = req.body || {};
    const cleanPhone = normalizePhone(phone);

    if (cleanPhone.length < 9) {
      return res.status(400).json({
        error: 'Telefon raqami noto‘g‘ri',
      });
    }

    const cleanRelation = ['father', 'mother', 'brother', 'other'].includes(relation)
      ? relation
      : 'other';
    const { data: existing, error: existingError } = await supabase
      .from('student_contacts')
      .select('id')
      .eq('student_id', req.params.id)
      .eq('phone', cleanPhone)
      .maybeSingle();
    if (existingError) throw existingError;

    const { data, error } = existing
      ? await supabase
          .from('student_contacts')
          .update({ relation: cleanRelation })
          .eq('id', existing.id)
          .select()
          .single()
      : await supabase
          .from('student_contacts')
          .insert([{ student_id: req.params.id, phone: cleanPhone, relation: cleanRelation }])
          .select()
          .single();

    if (error) {
      return res.status(400).json({
        error: 'Kontaktni saqlab bo‘lmadi',
      });
    }

    await logAudit({
      userId: req.user.id,
      action: 'STUDENT_CONTACT_ADDED',
      entity: 'student_contacts',
      entityId: data.id,
      details: {
        student_id: req.params.id,
        relation: data.relation,
      },
    });

    res.status(201).json({ contact: data });
  } catch (err) {
    res.status(500).json({
      error: 'Kontaktni saqlab bo‘lmadi',
    });
  }
});

router.delete('/students/:id/contacts/:contactId', requireRole('admin', 'teacher'), async (req, res) => {
  try {
    const canAccess = await teacherCanAccessStudent(req, req.params.id);
    if (!canAccess) {
      return res.status(403).json({ error: 'Bu o‘quvchiga ruxsatingiz yo‘q' });
    }

    const { data, error } = await supabase
      .from('student_contacts')
      .delete()
      .eq('id', req.params.contactId)
      .eq('student_id', req.params.id)
      .in('relation', ['father', 'mother'])
      .select('id')
      .maybeSingle();

    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Ota-ona kontakti topilmadi' });

    await logAudit({
      userId: req.user.id,
      action: 'STUDENT_CONTACT_REMOVED',
      entity: 'student_contacts',
      entityId: data.id,
      details: { student_id: req.params.id },
    });

    res.json({ removed: true });
  } catch (err) {
    console.error('Kontaktni o‘chirish xatosi:', err.message);
    res.status(500).json({ error: 'Kontaktni o‘chirishda xatolik' });
  }
});

module.exports = router;