const express = require('express');
const supabase = require('../config/supabase');
const { authMiddleware, requireRole } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');

const router = express.Router();
router.use(authMiddleware);

function normalizePhone(phone) {
  return String(phone || '').replace(/\D/g, '');
}

async function generateUniqueStudentCode() {
  for (let i = 0; i < 15; i++) {
    const code = String(Math.floor(1000 + Math.random() * 9000));
    const { data } = await supabase
      .from('students')
      .select('id')
      .eq('student_code', code)
      .maybeSingle();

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
  if (!telegram_id || !full_name) {
    return res.status(400).json({
      error: 'Telegram ID va ism-familiya majburiy',
    });
  }

  const { data, error } = await supabase
    .from('users')
    .upsert(
      [
        {
          telegram_id: Number(telegram_id),
          full_name: String(full_name).trim(),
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

router.delete('/teachers/:id', requireRole('admin'), async (req, res) => {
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

  if (!subject_id || !name) {
    return res.status(400).json({
      error: 'Fan va guruh nomi majburiy',
    });
  }

  const cleanFee = Number(monthly_fee || 0);
  const cleanLessons = Number(lessons_per_cycle || 13);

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
        teacher_id: teacher_id || req.user.id,
        name: String(name).trim(),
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
  const { name, monthly_fee, lessons_per_cycle } = req.body || {};
  const updates = {};

  if (name !== undefined) {
    updates.name = String(name).trim();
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

// --- O'QUVCHILAR ---
router.get('/students', requireRole('admin', 'teacher'), async (req, res) => {
  try {
    const search = String(req.query.search || '').trim();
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
      group_id,
      contacts = [],
    } = req.body || {};

    if (!full_name) {
      return res.status(400).json({
        error: 'O‘quvchining ism-familiyasi majburiy',
      });
    }

    if (group_id) {
      try {
        const canAccess = await teacherCanAccessGroup(req, group_id);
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
        },
      ])
      .select()
      .single();

    if (stuErr) throw stuErr;

    const cleanContacts = contacts
      .map((contact) => ({
        student_id: student.id,
        phone: normalizePhone(contact.phone),
        relation: ['father', 'mother', 'brother', 'other'].includes(
          contact.relation
        )
          ? contact.relation
          : 'other',
      }))
      .filter((contact) => contact.phone.length >= 9);

    if (cleanContacts.length > 0) {
      const { error: contactErr } = await supabase
        .from('student_contacts')
        .upsert(cleanContacts, { onConflict: 'student_id,phone' });

      if (contactErr) throw contactErr;
    }

    if (group_id) {
      const { error: enrollmentErr } = await supabase
        .from('enrollments')
        .insert([{ student_id: student.id, group_id }]);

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
    res.status(500).json({
      error: 'O‘quvchini qo‘shib bo‘lmadi',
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

    const { full_name, phone, school, grade, status } = req.body || {};
    const updates = {};

    if (full_name !== undefined) {
      updates.full_name = String(full_name).trim();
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

    if (['active', 'paused', 'graduated'].includes(status)) {
      updates.status = status;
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
  const { error } = await supabase
    .from('students')
    .delete()
    .eq('id', req.params.id);

  if (error) {
    return res.status(400).json({
      error: 'O‘quvchini o‘chirib bo‘lmadi',
    });
  }

  await logAudit({
    userId: req.user.id,
    action: 'STUDENT_DELETED',
    entity: 'students',
    entityId: req.params.id,
  });

  res.json({ deleted: true });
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

    const { data, error } = await supabase
      .from('student_contacts')
      .upsert(
        [
          {
            student_id: req.params.id,
            phone: cleanPhone,
            relation: ['father', 'mother', 'brother', 'other'].includes(relation)
              ? relation
              : 'other',
          },
        ],
        { onConflict: 'student_id,phone' }
      )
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

module.exports = router;