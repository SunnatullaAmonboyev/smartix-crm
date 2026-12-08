const express = require('express');
const supabase = require('../config/supabase');
const { authMiddleware, requireRole } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');

const router = express.Router();
router.use(authMiddleware);

function isValidAmount(val) {
  const num = Number(val);
  return Number.isFinite(num) && num > 0 && num <= 100000000;
}

// Oylik to'lovlar jadvali (O'qituvchi faqat o'z guruhini ko'radi)
router.get('/monthly-payments', requireRole('admin', 'teacher'), async (req, res) => {
  try {
    const { group_id, month } = req.query;
    if (!group_id) return res.status(400).json({ error: 'Guruh tanlanmagan' });

    if (req.user.role === 'teacher') {
      const { data: grp } = await supabase
        .from('groups')
        .select('teacher_id')
        .eq('id', group_id)
        .maybeSingle();
      if (!grp || grp.teacher_id !== req.user.id) {
        return res.status(403).json({ error: 'Bu guruh sizga biriktirilmagan' });
      }
    }

    const monthStr = month || new Date().toISOString().slice(0, 7);
    const [year, mon] = monthStr.split('-').map(Number);
    const lastDay = new Date(year, mon, 0).getDate();
    const startTs = `${monthStr}-01T00:00:00.000Z`;
    const endTs = `${monthStr}-${String(lastDay).padStart(2, '0')}T23:59:59.999Z`;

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
      .lte('paid_at', endTs);

    if (payErr) throw payErr;

    const payByStudent = {};
    for (const p of monthPayments || []) {
      payByStudent[p.student_id] = p;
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
router.post('/payments/quick-save', requireRole('admin'), async (req, res) => {
  try {
    const { student_id, group_id, amount, paid_date, auto_notify = true } = req.body || {};
    if (!student_id || !group_id || !isValidAmount(amount)) {
      return res.status(400).json({ error: 'O‘quvchi, guruh va to‘g‘ri summa majburiy' });
    }

    const cleanDate = paid_date || new Date().toISOString().slice(0, 10);
    const monthStr = cleanDate.slice(0, 7);
    const [year, mon] = monthStr.split('-').map(Number);
    const lastDay = new Date(year, mon, 0).getDate();
    const startTs = `${monthStr}-01T00:00:00.000Z`;
    const endTs = `${monthStr}-${String(lastDay).padStart(2, '0')}T23:59:59.999Z`;

    // Shu oy uchun tasdiqlangan to'lov bor-yo'qligini tekshirish
    const { data: existingMonthPay } = await supabase
      .from('payments')
      .select('id, cycle_number')
      .eq('student_id', student_id)
      .eq('group_id', group_id)
      .eq('status', 'confirmed')
      .gte('paid_at', startTs)
      .lte('paid_at', endTs)
      .maybeSingle();

    const paidAt = `${cleanDate}T12:00:00.000Z`;

    if (existingMonthPay) {
      // Mavjud to'lovni tahrirlash: siklni qayta oshirmaymiz!
      const { data: updated, error: updErr } = await supabase
        .from('payments')
        .update({ amount: Number(amount), paid_at: paidAt })
        .eq('id', existingMonthPay.id)
        .select()
        .single();

      if (updErr) throw updErr;

      await logAudit({
        userId: req.user.id,
        action: 'PAYMENT_UPDATED',
        entity: 'payments',
        entityId: updated.id,
        details: { student_id, amount: Number(amount), paid_date: cleanDate },
      });

      return res.json({ payment: updated, updated: true });
    }

    // Yangi to'lov: siklni olamiz va +1 qilamiz
    const { data: enrollment } = await supabase
      .from('enrollments')
      .select('current_cycle')
      .eq('student_id', student_id)
      .eq('group_id', group_id)
      .maybeSingle();

    const cycleNumber = enrollment ? enrollment.current_cycle : 1;

    const { data: payment, error } = await supabase
      .from('payments')
      .upsert(
        [
          {
            student_id,
            group_id,
            cycle_number: cycleNumber,
            amount: Number(amount),
            payment_method: 'cash',
            status: 'confirmed',
            paid_at: paidAt,
            confirmed_by: req.user.id,
            confirmed_at: new Date().toISOString(),
          },
        ],
        { onConflict: 'student_id,group_id,cycle_number' }
      )
      .select('*, students(full_name, student_contacts(telegram_chat_id)), groups(name)')
      .single();

    if (error) throw error;

    await supabase
      .from('enrollments')
      .update({
        current_cycle: cycleNumber + 1,
        lessons_attended_in_cycle: 0,
      })
      .eq('student_id', student_id)
      .eq('group_id', group_id);

    await supabase.from('transactions').insert([
      {
        type: 'income',
        scope: 'center',
        category: 'O‘quvchi to‘lovi',
        amount: Number(amount),
        payment_method: 'cash',
        description: `${payment.students?.full_name || ''} — ${payment.groups?.name || ''}`,
        transaction_date: cleanDate,
        created_by: req.user.id,
      },
    ]);

    const bot = req.app.get('bot');
    if (bot && auto_notify && payment.students?.student_contacts) {
      const chatIds = payment.students.student_contacts
        .map((c) => c.telegram_chat_id)
        .filter(Boolean);
      const msg =
        `✅ To‘lov qabul qilindi!\n` +
        `🎓 O‘quvchi: ${payment.students.full_name}\n` +
        `📚 Guruh: ${payment.groups?.name || ''}\n` +
        `💵 Summa: ${Number(amount).toLocaleString()} so‘m\n` +
        `📅 Sana: ${cleanDate}`;
      for (const chatId of chatIds) {
        bot.telegram.sendMessage(chatId, msg).catch(() => {});
      }
    }

    await logAudit({
      userId: req.user.id,
      action: 'PAYMENT_QUICK_SAVED',
      entity: 'payments',
      entityId: payment.id,
      details: { student_id, amount: Number(amount), paid_date: cleanDate },
    });

    res.json({ payment });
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

    const { data: group } = group_id
      ? await supabase.from('groups').select('name, monthly_fee').eq('id', group_id).maybeSingle()
      : { data: null };

    const { data: students } = await supabase
      .from('students')
      .select('id, full_name, student_contacts(telegram_chat_id)')
      .in('id', student_ids);

    const bot = req.app.get('bot');
    let sentCount = 0;

    if (bot && students) {
      const feeText = group?.monthly_fee ? `${Number(group.monthly_fee).toLocaleString()} so‘m` : 'oylik to‘lov';
      for (const s of students) {
        const chatIds = (s.student_contacts || []).map((c) => c.telegram_chat_id).filter(Boolean);
        const msg =
          `💳 To‘lov eslatmasi:\n` +
          `Hurmatli ota-ona! ${s.full_name} (${group?.name || 'guruh'}) uchun ${feeText} to‘lovini amalga oshirishingizni so‘raymiz.`;
        for (const chatId of chatIds) {
          await bot.telegram.sendMessage(chatId, msg).catch(() => {});
          sentCount++;
        }
      }
    }

    await logAudit({
      userId: req.user.id,
      action: 'PAYMENT_REQUEST_SENT',
      entity: 'payments',
      details: { student_ids_count: student_ids.length, sentCount },
    });

    res.json({ sentCount });
  } catch (err) {
    console.error('Payment request xatosi:', err.message);
    res.status(500).json({ error: 'Eslatma yuborishda xatolik' });
  }
});

// To'lovlar ro'yxati
router.get('/payments', async (req, res) => {
  try {
    if (req.user.role === 'admin' || req.user.role === 'teacher') {
      const { data, error } = await supabase
        .from('payments')
        .select('*, students(full_name, student_code), groups(name)')
        .order('created_at', { ascending: false })
        .limit(100);
      if (error) throw error;
      return res.json({ payments: data });
    }

    const { data: contacts } = await supabase
      .from('student_contacts')
      .select('student_id')
      .eq('telegram_chat_id', req.user.telegram_id);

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
router.post('/payments', async (req, res) => {
  try {
    const { student_id, group_id, amount, payment_method = 'card', receipt_note = '' } = req.body || {};
    if (!student_id || !group_id || !isValidAmount(amount)) {
      return res.status(400).json({ error: 'O‘quvchi, guruh va to‘g‘ri summa majburiy' });
    }

    const { data: enrollment } = await supabase
      .from('enrollments')
      .select('current_cycle')
      .eq('student_id', student_id)
      .eq('group_id', group_id)
      .maybeSingle();

    const cycleNumber = enrollment ? enrollment.current_cycle : 1;

    const { data: payment, error } = await supabase
      .from('payments')
      .insert([
        {
          student_id,
          group_id,
          cycle_number: cycleNumber,
          amount: Number(amount),
          payment_method: ['cash', 'card', 'transfer'].includes(payment_method) ? payment_method : 'card',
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
    const { data: existing, error: findErr } = await supabase
      .from('payments')
      .select('*, students(full_name, student_contacts(telegram_chat_id)), groups(name)')
      .eq('id', req.params.id)
      .single();

    if (findErr || !existing) return res.status(404).json({ error: 'To‘lov topilmadi' });
    if (existing.status === 'confirmed') {
      return res.status(400).json({ error: 'Bu to‘lov allaqachon tasdiqlangan' });
    }

    const { data: confirmed, error: updErr } = await supabase
      .from('payments')
      .update({
        status: 'confirmed',
        confirmed_by: req.user.id,
        confirmed_at: new Date().toISOString(),
      })
      .eq('id', existing.id)
      .select()
      .single();

    if (updErr) throw updErr;

    await supabase
      .from('enrollments')
      .update({
        current_cycle: existing.cycle_number + 1,
        lessons_attended_in_cycle: 0,
      })
      .eq('student_id', existing.student_id)
      .eq('group_id', existing.group_id);

    await supabase.from('transactions').insert([
      {
        type: 'income',
        scope: 'center',
        category: 'O‘quvchi to‘lovi',
        amount: existing.amount,
        payment_method: existing.payment_method === 'cash' ? 'cash' : 'card',
        description: `${existing.students?.full_name || ''} — ${existing.groups?.name || ''} (${existing.cycle_number}-sikl)`,
        created_by: req.user.id,
      },
    ]);

    const bot = req.app.get('bot');
    if (bot && existing.students?.student_contacts) {
      const chatIds = existing.students.student_contacts.map((c) => c.telegram_chat_id).filter(Boolean);
      const msg =
        `✅ To‘lov tasdiqlandi!\n` +
        `🎓 O‘quvchi: ${existing.students.full_name}\n` +
        `📚 Guruh: ${existing.groups?.name || ''}\n` +
        `💵 Summa: ${Number(existing.amount).toLocaleString()} so‘m\n` +
        `🔄 Yangi ${existing.cycle_number + 1}-sikl (13 dars) boshlandi.`;
      for (const chatId of chatIds) {
        bot.telegram.sendMessage(chatId, msg).catch(() => {});
      }
    }

    await logAudit({
      userId: req.user.id,
      action: 'PAYMENT_CONFIRMED',
      entity: 'payments',
      entityId: confirmed.id,
      details: { amount: existing.amount, cycle: existing.cycle_number },
    });

    res.json({ payment: confirmed });
  } catch (err) {
    res.status(500).json({ error: 'To‘lovni tasdiqlashda xatolik' });
  }
});

// Kunlik daromad va xarajat kiritish
router.post('/transactions', requireRole('admin', 'teacher'), async (req, res) => {
  try {
    const { type, scope = 'center', category, amount, payment_method = 'cash', description = '', transaction_date } = req.body || {};
    if (!['income', 'expense'].includes(type) || !category || !isValidAmount(amount)) {
      return res.status(400).json({ error: 'Tur, kategoriya va to‘g‘ri summa majburiy' });
    }

    const { data, error } = await supabase
      .from('transactions')
      .insert([
        {
          type,
          scope: ['center', 'personal'].includes(scope) ? scope : 'center',
          category: String(category).trim(),
          amount: Number(amount),
          payment_method: ['cash', 'card'].includes(payment_method) ? payment_method : 'cash',
          description: String(description).trim() || null,
          transaction_date: transaction_date || new Date().toISOString().slice(0, 10),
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
      details: { type, scope, category, amount: Number(amount) },
    });

    res.status(201).json({ transaction: data });
  } catch (err) {
    res.status(500).json({ error: 'Amaliyotni saqlashda xatolik' });
  }
});

// Moliyaviy xulosa va Sof foyda
router.get('/summary', requireRole('admin', 'teacher'), async (req, res) => {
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