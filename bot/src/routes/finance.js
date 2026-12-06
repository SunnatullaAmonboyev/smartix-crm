const express = require('express');
const supabase = require('../config/supabase');
const { authMiddleware, requireRole } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');

const router = express.Router();
router.use(authMiddleware);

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

    // Ota-ona yoki o'quvchi faqat o'ziga tegishli to'lovlarni ko'radi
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
    res.status(500).json({ error: err.message });
  }
});

// Yangi to'lov kiritish (tasdiqlanmaguncha pending holatida turadi)
router.post('/payments', async (req, res) => {
  try {
    const { student_id, group_id, amount, payment_method = 'card', receipt_note = '' } =
      req.body || {};
    if (!student_id || !group_id || !amount) {
      return res.status(400).json({ error: 'O‘quvchi, guruh va summa majburiy' });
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
          payment_method: ['cash', 'card', 'transfer'].includes(payment_method)
            ? payment_method
            : 'card',
          status: 'pending',
          receipt_note: String(receipt_note).trim() || null,
        },
      ])
      .select()
      .single();

    if (error) {
      if (error.code === '23505') {
        return res
          .status(409)
          .json({ error: `${cycleNumber}-sikldagi to‘lov allaqachon kiritilgan` });
      }
      throw error;
    }

    await logAudit({
      userId: req.user.id,
      action: 'PAYMENT_SUBMITTED',
      entity: 'payments',
      entityId: payment.id,
      details: { student_id, group_id, amount, cycleNumber },
    });

    res.status(201).json({ payment });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// To'lovni tasdiqlash (faqat Admin — tasdiqlangach 13 darslik sikl yangilanadi)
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

    // Keyingi 13 darslik siklni boshlash
    await supabase
      .from('enrollments')
      .update({
        current_cycle: existing.cycle_number + 1,
        lessons_attended_in_cycle: 0,
      })
      .eq('student_id', existing.student_id)
      .eq('group_id', existing.group_id);

    // Markaz tushumiga avtomatik yozish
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

    // Ota-onalarga tasdiq xabari yuborish
    const bot = req.app.get('bot');
    if (bot && existing.students?.student_contacts) {
      const chatIds = existing.students.student_contacts
        .map((c) => c.telegram_chat_id)
        .filter(Boolean);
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
    res.status(500).json({ error: err.message });
  }
});

// Kunlik daromad va xarajat kiritish
router.post('/transactions', requireRole('admin', 'teacher'), async (req, res) => {
  try {
    const {
      type,
      scope = 'center',
      category,
      amount,
      payment_method = 'cash',
      description = '',
      transaction_date,
    } = req.body || {};

    if (!['income', 'expense'].includes(type) || !category || !amount) {
      return res.status(400).json({ error: 'Tur, kategoriya va summa majburiy' });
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
      details: { type, scope, category, amount },
    });

    res.status(201).json({ transaction: data });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Moliyaviy xulosa va Sof foyda (Dashboard)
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
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;