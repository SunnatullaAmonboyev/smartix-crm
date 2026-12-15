const express = require('express');
const supabase = require('../config/supabase');
const { authMiddleware, requireRole } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');
const { buildDashboardMetrics } = require('../utils/dashboardMetrics');
const { sendPrivateMessage } = require('../utils/telegramDelivery');

const router = express.Router();
router.use(authMiddleware);

function isValidAmount(val) {
  const num = Number(val);
  return Number.isFinite(num) && num > 0 && num <= 100000000;
}

function isValidDateOnly(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function getTashkentDate() {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tashkent' }).format(new Date());
}

function getMonthDate(month) {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match || Number(match[1]) < 1000 || Number(match[2]) < 1 || Number(match[2]) > 12) {
    return null;
  }
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    key: month,
  };
}

async function fetchDashboardTransactions(startDate, endDate) {
  const transactions = [];
  let offset = 0;
  const pageSize = 1000;

  while (true) {
    const { data, error } = await supabase
      .from('transactions')
      .select('id, payment_id, type, scope, category, amount, payment_method, description, transaction_date, created_at')
      .gte('transaction_date', startDate)
      .lt('transaction_date', endDate)
      .order('transaction_date', { ascending: false })
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(offset, offset + pageSize - 1);
    if (error) throw error;

    transactions.push(...(data || []));
    if ((data || []).length < pageSize) return transactions;
    offset += pageSize;
  }
}

async function fetchDashboardPayments(startTimestamp, endTimestamp) {
  const payments = [];
  let offset = 0;
  const pageSize = 1000;

  while (true) {
    const { data, error } = await supabase
      .from('payments')
      .select('id, amount, paid_at, confirmed_at, payment_method, cycle_number, students(full_name), groups(name)')
      .eq('status', 'confirmed')
      .gte('confirmed_at', startTimestamp)
      .lt('confirmed_at', endTimestamp)
      .order('confirmed_at', { ascending: false })
      .order('id', { ascending: false })
      .range(offset, offset + pageSize - 1);
    if (error) throw error;

    payments.push(...(data || []));
    if ((data || []).length < pageSize) return payments;
    offset += pageSize;
  }
}

async function teacherOwnsGroup(teacherId, groupId) {
  const { data, error } = await supabase
    .from('groups')
    .select('id')
    .eq('id', groupId)
    .eq('teacher_id', teacherId)
    .eq('is_active', true)
    .maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

// Oylik to'lovlar jadvali (O'qituvchi faqat o'z guruhini ko'radi)
router.get('/monthly-payments', requireRole('admin', 'teacher'), async (req, res) => {
  try {
    const { group_id, month } = req.query;
    if (!group_id) return res.status(400).json({ error: 'Guruh tanlanmagan' });

    if (req.user.role === 'teacher' && !(await teacherOwnsGroup(req.user.id, group_id))) {
      return res.status(403).json({ error: 'Bu guruh sizga biriktirilmagan' });
    }

    const monthStr = month || getTashkentDate().slice(0, 7);
    const monthMatch = /^(\d{4})-(\d{2})$/.exec(monthStr);
    if (!monthMatch || Number(monthMatch[1]) < 1000 || Number(monthMatch[2]) < 1 || Number(monthMatch[2]) > 12) {
      return res.status(400).json({ error: 'Oy formati YYYY-MM bo‘lishi kerak' });
    }
    const year = Number(monthMatch[1]);
    const monthNumber = Number(monthMatch[2]);
    const startTs = new Date(Date.UTC(year, monthNumber - 1, 1) - 5 * 60 * 60 * 1000).toISOString();
    const endTs = new Date(Date.UTC(year, monthNumber, 1) - 5 * 60 * 60 * 1000).toISOString();

    const { data: enrolls, error: enrErr } = await supabase
      .from('enrollments')
      .select('student_id, current_cycle, students(id, full_name, student_code, phone, student_contacts(phone))')
      .eq('group_id', group_id)
      .eq('status', 'active');

    if (enrErr) throw enrErr;

    const { data: monthPayments, error: payErr } = await supabase
      .from('payments')
      .select('*')
      .eq('group_id', group_id)
      .eq('status', 'confirmed')
      .gte('paid_at', startTs)
      .lt('paid_at', endTs)
      .order('paid_at', { ascending: false });

    if (payErr) throw payErr;

    const payByStudent = {};
    for (const p of monthPayments || []) {
      if (!payByStudent[p.student_id]) payByStudent[p.student_id] = p;
    }

    let total = 0;
    const rows = (enrolls || [])
      .map((e) => {
        const stu = e.students;
        const pay = payByStudent[e.student_id];
        const amount = pay ? Number(pay.amount) : 0;
        total += amount;
        const contactPhone = stu?.phone || stu?.student_contacts?.[0]?.phone || '-';

        return {
          student_id: stu?.id || e.student_id,
          student_code: stu?.student_code || '----',
          full_name: stu?.full_name || 'Noma’lum',
          contact: contactPhone,
          current_cycle: e.current_cycle || 1,
          amount,
          paid_date: pay ? String(pay.paid_at).slice(0, 10) : '',
          payment_id: pay?.id || null,
        };
      })
      .sort((a, b) => a.full_name.localeCompare(b.full_name));

    res.json({ month: monthStr, total, rows });
  } catch (err) {
    console.error('Monthly payments xatosi:', err.message);
    res.status(500).json({ error: 'To‘lovlar jadvalini yuklashda xatolik' });
  }
});

// Jadvaldan to'lovni tezkor kiritish (qayta saqlashda sikl 2 marta oshmaydi!)
// Jadvaldan to'lovni atomik saqlash (PostgreSQL Transaction orqali)
router.post('/payments/quick-save', requireRole('admin'), async (req, res) => {
  try {
    const { student_id, group_id, amount, paid_date, auto_notify = true } = req.body || {};
    if (!student_id || !group_id || !isValidAmount(amount)) {
      return res.status(400).json({ error: 'O‘quvchi, guruh va to‘g‘ri summa majburiy' });
    }

    const cleanDate = paid_date || getTashkentDate();
    if (!isValidDateOnly(cleanDate) || cleanDate > getTashkentDate()) {
      return res.status(400).json({ error: 'To‘lov sanasi noto‘g‘ri yoki kelajakda' });
    }
    const { data: activeGroup, error: groupLookupError } = await supabase
      .from('groups')
      .select('id')
      .eq('id', group_id)
      .eq('is_active', true)
      .maybeSingle();
    if (groupLookupError) throw groupLookupError;
    if (!activeGroup) return res.status(404).json({ error: 'Faol guruh topilmadi' });

    const { data: enrollment, error: enrollmentError } = await supabase
      .from('enrollments')
      .select('id, current_cycle')
      .eq('student_id', student_id)
      .eq('group_id', group_id)
      .eq('status', 'active')
      .maybeSingle();
    if (enrollmentError) throw enrollmentError;
    if (!enrollment) return res.status(400).json({ error: 'O‘quvchi ushbu guruhda faol emas' });

    const { data: rpcRes, error: rpcErr } = await supabase.rpc('confirm_quick_payment', {
      p_student_id: student_id,
      p_group_id: group_id,
      p_amount: Number(amount),
      p_paid_date: cleanDate,
      p_admin_id: req.user.id,
    });

    if (rpcErr) throw rpcErr;

    const bot = req.app.get('bot');
    let notificationsAttempted = 0;
    let notificationsSent = 0;
    let notificationsFailed = 0;
    if (bot && auto_notify && !rpcRes?.updated) {
      const [
        { data: stu, error: studentError },
        { data: grp, error: groupError },
      ] = await Promise.all([
        supabase.from('students').select('full_name, student_contacts(telegram_chat_id)').eq('id', student_id).single(),
        supabase.from('groups').select('name, lessons_per_cycle').eq('id', group_id).single(),
      ]);
      if (studentError || groupError) {
        notificationsFailed += 1;
        console.error('To‘lov xabari uchun ma’lumot olinmadi:', studentError?.message || groupError?.message);
      } else {
        const chatIds = (stu?.student_contacts || []).map((c) => c.telegram_chat_id).filter(Boolean);
        const msg =
          `🧾 To‘lov cheki — tasdiqlandi\n` +
          `🎓 O‘quvchi: ${stu?.full_name || ''}\n` +
          `📚 Guruh: ${grp?.name || ''}\n` +
          `💵 Summa: ${Number(amount).toLocaleString()} so‘m\n` +
          `📅 Sana: ${cleanDate}\n` +
          `🔄 To‘lov sikli: ${Number(enrollment.current_cycle) || 1}\n` +
          `📚 Yangi siklda qoldiq darslar: ${Number(grp?.lessons_per_cycle) || 13}`;
        for (const chatId of chatIds) {
          notificationsAttempted += 1;
          try {
            await sendPrivateMessage(bot, chatId, msg);
            notificationsSent += 1;
          } catch (notifyError) {
            notificationsFailed += 1;
            console.error('To‘lov xabari yuborilmadi:', notifyError.message);
          }
        }
      }
    }

    await logAudit({
      userId: req.user.id,
      action: rpcRes?.updated ? 'PAYMENT_UPDATED' : 'PAYMENT_QUICK_SAVED',
      entity: 'payments',
      entityId: rpcRes?.payment_id,
      details: { student_id, amount: Number(amount), paid_date: cleanDate },
    });

    res.json({
      ok: true,
      ...rpcRes,
      notifications: {
        enabled: Boolean(bot && auto_notify),
        attempted: notificationsAttempted,
        sent: notificationsSent,
        failed: notificationsFailed,
      },
    });
  } catch (err) {
    console.error('Quick-save xatosi:', err.message);
    res.status(500).json({ error: 'To‘lovni saqlashda xatolik yuz berdi' });
  }
});

// Qarzdorlarga To'lov so'rash xabarini yuborish
router.post('/payments/request', requireRole('admin', 'teacher'), async (req, res) => {
  try {
    const { student_ids = [], group_id } = req.body || {};
    if (!Array.isArray(student_ids) || student_ids.length === 0) {
      return res.status(400).json({ error: 'Kamida bitta o‘quvchini belgilang' });
    }
    if (!group_id || student_ids.some((id) => typeof id !== 'string' || !id)) {
      return res.status(400).json({ error: 'Guruh va to‘g‘ri o‘quvchi IDlari majburiy' });
    }
    const cleanStudentIds = [...new Set(student_ids)];
    if (req.user.role === 'teacher' && !(await teacherOwnsGroup(req.user.id, group_id))) {
      return res.status(403).json({ error: 'Bu guruh sizga biriktirilmagan' });
    }

    const { data: group, error: groupError } = await supabase
      .from('groups')
      .select('name, monthly_fee, is_active')
      .eq('id', group_id)
      .maybeSingle();
    if (groupError) throw groupError;
    if (!group || !group.is_active) return res.status(404).json({ error: 'Faol guruh topilmadi' });

    const { data: enrollments, error: enrollmentError } = await supabase
      .from('enrollments')
      .select('student_id')
      .eq('group_id', group_id)
      .eq('status', 'active')
      .in('student_id', cleanStudentIds);
    if (enrollmentError) throw enrollmentError;
    if ((enrollments || []).length !== cleanStudentIds.length) {
      return res.status(400).json({ error: 'Tanlangan o‘quvchilarning barchasi ushbu guruhda faol bo‘lishi kerak' });
    }

    const { data: students, error: studentsError } = await supabase
      .from('students')
      .select('id, full_name, student_contacts(telegram_chat_id)')
      .in('id', cleanStudentIds);
    if (studentsError) throw studentsError;

    const bot = req.app.get('bot');
    let attempted = 0;
    let sentCount = 0;
    let failedCount = 0;

    if (bot && students) {
      const feeText = group.monthly_fee ? `${Number(group.monthly_fee).toLocaleString()} so‘m` : 'oylik to‘lov';
      for (const s of students) {
        const chatIds = (s.student_contacts || []).map((c) => c.telegram_chat_id).filter(Boolean);
        const msg =
          `💳 To‘lov eslatmasi:\n` +
          `Hurmatli ota-ona! ${s.full_name} (${group.name}) uchun ${feeText} to‘lovini amalga oshirishingizni so‘raymiz.`;
        for (const chatId of chatIds) {
          attempted += 1;
          try {
            await sendPrivateMessage(bot, chatId, msg);
            sentCount += 1;
          } catch (notifyError) {
            failedCount += 1;
            console.error('To‘lov eslatmasi yuborilmadi:', notifyError.message);
          }
        }
      }
    }

    await logAudit({
      userId: req.user.id,
      action: 'PAYMENT_REQUEST_SENT',
      entity: 'payments',
      details: { student_ids_count: cleanStudentIds.length, attempted, sentCount, failedCount },
    });

    res.json({ attempted, sentCount, failedCount });
  } catch (err) {
    console.error('Payment request xatosi:', err.message);
    res.status(500).json({ error: 'Eslatma yuborishda xatolik' });
  }
});

// To'lovlar ro'yxati
router.get('/payments', async (req, res) => {
  try {
    if (req.user.role === 'admin' || req.user.role === 'teacher') {
      let query = supabase
        .from('payments')
        .select('*, students(full_name, student_code), groups(name)')
        .order('created_at', { ascending: false })
        .limit(100);
      if (req.user.role === 'teacher') {
        const { data: groups, error: groupsError } = await supabase
          .from('groups')
          .select('id')
          .eq('teacher_id', req.user.id)
          .eq('is_active', true);
        if (groupsError) throw groupsError;
        const groupIds = (groups || []).map((group) => group.id);
        if (!groupIds.length) return res.json({ payments: [] });
        query = query.in('group_id', groupIds);
      }
      const { data, error } = await query;
      if (error) throw error;
      return res.json({ payments: data });
    }

    const { data: contacts, error: contactsError } = await supabase
      .from('student_contacts')
      .select('student_id')
      .eq('telegram_chat_id', req.user.telegram_id);
    if (contactsError) throw contactsError;

    const studentIds = (contacts || []).map((c) => c.student_id);
    if (studentIds.length === 0) return res.json({ payments: [] });

    const { data, error } = await supabase
      .from('payments')
      .select('*, students(full_name, student_code), groups(name)')
      .in('student_id', studentIds)
      .order('created_at', { ascending: false });
    if (error) throw error;
    res.json({ payments: data });
  } catch (err) {
    res.status(500).json({ error: 'To‘lovlar ro‘yxatini olishda xatolik' });
  }
});

// Yangi to'lov kiritish
router.post('/payments', requireRole('admin', 'teacher', 'parent', 'student'), async (req, res) => {
  try {
    const { student_id, group_id, amount, payment_method = 'card', receipt_note = '' } = req.body || {};
    if (!student_id || !group_id || !isValidAmount(amount)) {
      return res.status(400).json({ error: 'O‘quvchi, guruh va to‘g‘ri summa majburiy' });
    }
    if (!['cash', 'card', 'transfer'].includes(payment_method)) {
      return res.status(400).json({ error: 'To‘lov usuli noto‘g‘ri' });
    }
    if (req.user.role === 'teacher' && !(await teacherOwnsGroup(req.user.id, group_id))) {
      return res.status(403).json({ error: 'Bu guruh sizga biriktirilmagan' });
    }
    if (req.user.role === 'parent' || req.user.role === 'student') {
      const { data: contact, error: contactError } = await supabase
        .from('student_contacts')
        .select('id')
        .eq('student_id', student_id)
        .eq('telegram_chat_id', req.user.telegram_id)
        .limit(1)
        .maybeSingle();
      if (contactError) throw contactError;
      if (!contact) return res.status(403).json({ error: 'Bu o‘quvchi uchun to‘lov kiritish huquqingiz yo‘q' });
    }
    const { data: activeGroup, error: groupLookupError } = await supabase
      .from('groups')
      .select('id')
      .eq('id', group_id)
      .eq('is_active', true)
      .maybeSingle();
    if (groupLookupError) throw groupLookupError;
    if (!activeGroup) return res.status(404).json({ error: 'Faol guruh topilmadi' });

    const { data: enrollment, error: enrollmentError } = await supabase
      .from('enrollments')
      .select('current_cycle')
      .eq('student_id', student_id)
      .eq('group_id', group_id)
      .eq('status', 'active')
      .maybeSingle();
    if (enrollmentError) throw enrollmentError;
    if (!enrollment) return res.status(400).json({ error: 'O‘quvchi ushbu guruhda faol emas' });

    const cycleNumber = enrollment.current_cycle || 1;

    const { data: payment, error } = await supabase
      .from('payments')
      .insert([
        {
          student_id,
          group_id,
          cycle_number: cycleNumber,
          amount: Number(amount),
          payment_method,
          status: 'pending',
          receipt_note: String(receipt_note).trim() || null,
        },
      ])
      .select()
      .single();

    if (error) {
      if (error.code === '23505') {
        return res.status(409).json({ error: `${cycleNumber}-sikldagi to‘lov allaqachon kiritilgan` });
      }
      throw error;
    }

    await logAudit({
      userId: req.user.id,
      action: 'PAYMENT_SUBMITTED',
      entity: 'payments',
      entityId: payment.id,
      details: { student_id, group_id, amount: Number(amount), cycleNumber },
    });

    res.status(201).json({ payment });
  } catch (err) {
    res.status(500).json({ error: 'To‘lov kiritishda xatolik' });
  }
});

// To'lovni tasdiqlash
router.post('/payments/:id/confirm', requireRole('admin'), async (req, res) => {
  try {
    const { data: confirmation, error: confirmationError } = await supabase.rpc(
      'confirm_payment_submission',
      { p_payment_id: req.params.id, p_admin_id: req.user.id },
    );
    if (confirmationError) {
      if (confirmationError.message.includes('PAYMENT_NOT_FOUND')) {
        return res.status(404).json({ error: 'To‘lov topilmadi' });
      }
      if (confirmationError.message.includes('PAYMENT_NOT_PENDING')) {
        return res.status(409).json({ error: 'Bu to‘lovni tasdiqlab bo‘lmaydi' });
      }
      throw confirmationError;
    }
    if (confirmation?.already_confirmed) {
      return res.status(409).json({ error: 'Bu to‘lov allaqachon tasdiqlangan' });
    }

    const payment = confirmation.payment;
    const { data: contacts, error: contactsError } = await supabase
      .from('student_contacts')
      .select('telegram_chat_id')
      .eq('student_id', payment.student_id)
      .not('telegram_chat_id', 'is', null);
    const { data: group, error: groupError } = await supabase
      .from('groups')
      .select('name, lessons_per_cycle')
      .eq('id', payment.group_id)
      .maybeSingle();
    const { data: enrollment, error: enrollmentError } = await supabase
      .from('enrollments')
      .select('current_cycle, lessons_attended_in_cycle')
      .eq('student_id', payment.student_id)
      .eq('group_id', payment.group_id)
      .maybeSingle();

    const bot = req.app.get('bot');
    let notificationsAttempted = 0;
    let notificationsSent = 0;
    let notificationsFailed = 0;
    if (contactsError || groupError || enrollmentError) {
      notificationsFailed += 1;
      console.error(
        'To‘lov xabari uchun ma’lumot olinmadi:',
        contactsError?.message || groupError?.message || enrollmentError?.message
      );
    } else if (bot && contacts) {
      const chatIds = contacts.map((contact) => contact.telegram_chat_id).filter(Boolean);
      const cycleLessons = Number(group?.lessons_per_cycle) || 13;
      const remainingLessons = Math.max(
        0,
        cycleLessons - Number(enrollment?.lessons_attended_in_cycle || 0)
      );
      const msg =
        `🧾 To‘lov cheki — tasdiqlandi\n` +
        `🎓 O‘quvchi: ${confirmation.student_name || ''}\n` +
        `📚 Guruh: ${group?.name || confirmation.group_name || ''}\n` +
        `💵 Summa: ${Number(payment.amount).toLocaleString()} so‘m\n` +
        `🔄 To‘lov sikli: ${payment.cycle_number}\n` +
        `📊 Joriy ${enrollment?.current_cycle || payment.cycle_number + 1}-sikl qoldig‘i: ` +
        `${remainingLessons}/${cycleLessons} dars.`;
      for (const chatId of chatIds) {
        notificationsAttempted += 1;
        try {
          await sendPrivateMessage(bot, chatId, msg);
          notificationsSent += 1;
        } catch (notifyError) {
          notificationsFailed += 1;
          console.error('To‘lov tasdiqlash xabari yuborilmadi:', notifyError.message);
        }
      }
    }

    await logAudit({
      userId: req.user.id,
      action: 'PAYMENT_CONFIRMED',
      entity: 'payments',
      entityId: payment.id,
      details: { amount: payment.amount, cycle: payment.cycle_number },
    });

    res.json({
      payment,
      notifications: {
        enabled: Boolean(bot),
        attempted: notificationsAttempted,
        sent: notificationsSent,
        failed: notificationsFailed,
      },
    });
  } catch (err) {
    res.status(500).json({ error: 'To‘lovni tasdiqlashda xatolik' });
  }
});

// Kunlik daromad va xarajat kiritish
router.post('/transactions', requireRole('admin'), async (req, res) => {
  try {
    const { type, scope = 'center', category, amount, payment_method = 'cash', description = '', transaction_date } = req.body || {};
    const cleanCategory = String(category || '').trim();
    const cleanDate = transaction_date || getTashkentDate();
    if (!['income', 'expense'].includes(type) || !cleanCategory || !isValidAmount(amount)) {
      return res.status(400).json({ error: 'Tur, kategoriya va to‘g‘ri summa majburiy' });
    }
    if (!['center', 'personal'].includes(scope)) {
      return res.status(400).json({ error: 'Amaliyot turi noto‘g‘ri' });
    }
    if (!['cash', 'card'].includes(payment_method)) {
      return res.status(400).json({ error: 'To‘lov usuli noto‘g‘ri' });
    }
    if (!isValidDateOnly(cleanDate)) {
      return res.status(400).json({ error: 'Amaliyot sanasi noto‘g‘ri' });
    }

    const { data, error } = await supabase
      .from('transactions')
      .insert([
        {
          type,
          scope,
          category: cleanCategory,
          amount: Number(amount),
          payment_method,
          description: String(description).trim() || null,
          transaction_date: cleanDate,
          created_by: req.user.id,
        },
      ])
      .select()
      .single();

    if (error) throw error;

    await logAudit({
      userId: req.user.id,
      action: 'TRANSACTION_CREATED',
      entity: 'transactions',
      entityId: data.id,
      details: { type, scope, category: cleanCategory, amount: Number(amount) },
    });

    res.status(201).json({ transaction: data });
  } catch (err) {
    res.status(500).json({ error: 'Amaliyotni saqlashda xatolik' });
  }
});

router.get('/dashboard', requireRole('admin'), async (req, res) => {
  try {
    const selectedMonth = req.query.month || getTashkentDate().slice(0, 7);
    const monthDate = typeof selectedMonth === 'string' ? getMonthDate(selectedMonth) : null;
    if (!monthDate) {
      return res.status(400).json({ error: 'Oy formati YYYY-MM bo‘lishi kerak' });
    }

    const monthStartDate = `${monthDate.key}-01`;
    const monthStartTimestamp = new Date(
      Date.UTC(monthDate.year, monthDate.month - 1, 1) - 5 * 60 * 60 * 1000,
    ).toISOString();
    const selectedEndDate = new Date(Date.UTC(monthDate.year, monthDate.month, 1))
      .toISOString()
      .slice(0, 10);
    const selectedEndTimestamp = new Date(
      Date.UTC(monthDate.year, monthDate.month, 1) - 5 * 60 * 60 * 1000,
    ).toISOString();
    const trendStartDate = new Date(Date.UTC(monthDate.year, monthDate.month - 6, 1))
      .toISOString()
      .slice(0, 10);
    const trendStartTimestamp = new Date(
      Date.UTC(monthDate.year, monthDate.month - 6, 1) - 5 * 60 * 60 * 1000,
    ).toISOString();

    const [
      { count: newStudents, error: newStudentsError },
      { count: activeStudents, error: activeStudentsError },
      transactions,
      payments,
    ] = await Promise.all([
      supabase
        .from('students')
        .select('id', { count: 'exact', head: true })
        .gte('created_at', monthStartTimestamp)
        .lt('created_at', selectedEndTimestamp),
      supabase
        .from('students')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'active'),
      fetchDashboardTransactions(trendStartDate, selectedEndDate),
      fetchDashboardPayments(trendStartTimestamp, selectedEndTimestamp),
    ]);

    if (newStudentsError) throw newStudentsError;
    if (activeStudentsError) throw activeStudentsError;

    const monthKeys = Array.from({ length: 6 }, (_, index) =>
      new Date(Date.UTC(monthDate.year, monthDate.month - 6 + index, 1))
        .toISOString()
        .slice(0, 7),
    );
    const metrics = buildDashboardMetrics({
      transactions,
      payments,
      selectedMonth: monthDate.key,
      monthKeys,
    });

    res.json({
      month: monthDate.key,
      newStudents: newStudents || 0,
      activeStudents: activeStudents || 0,
      ...metrics,
    });
  } catch (err) {
    console.error('Bosh menyu statistikasi xatosi:', err.message);
    res.status(500).json({ error: 'Bosh menyu ma’lumotlarini yuklab bo‘lmadi' });
  }
});

// Moliyaviy xulosa va Sof foyda
router.get('/summary', requireRole('admin'), async (req, res) => {
  try {
    const { data: txs, error } = await supabase
      .from('transactions')
      .select('*')
      .order('transaction_date', { ascending: false })
      .limit(200);
    if (error) throw error;

    let centerIncome = 0;
    let centerExpense = 0;
    let personalExpense = 0;
    let cashBalance = 0;
    let cardBalance = 0;

    for (const t of txs) {
      const amt = Number(t.amount || 0);
      if (t.type === 'income') {
        centerIncome += amt;
        if (t.payment_method === 'cash') cashBalance += amt;
        else cardBalance += amt;
      } else {
        if (t.scope === 'personal') personalExpense += amt;
        else centerExpense += amt;

        if (t.payment_method === 'cash') cashBalance -= amt;
        else cardBalance -= amt;
      }
    }

    const { count: pendingPayments } = await supabase
      .from('payments')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'pending');

    res.json({
      summary: {
        centerIncome,
        centerExpense,
        netProfit: centerIncome - centerExpense,
        personalExpense,
        cashBalance,
        cardBalance,
        pendingPayments: pendingPayments || 0,
      },
      recentTransactions: txs.slice(0, 20),
    });
  } catch (err) {
    res.status(500).json({ error: 'Hisobotni olishda xatolik' });
  }
});

module.exports = router;