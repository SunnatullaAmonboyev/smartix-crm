const express = require('express');
const supabase = require('../config/supabase');
const { authMiddleware, requireRole } = require('../middleware/auth');
const { logAudit } = require('../utils/audit');

const router = express.Router();
router.use(authMiddleware);

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

router.get('/', requireRole('admin', 'teacher'), async (req, res) => {
  const { data, error } = await supabase
    .from('online_tests')
    .select('*, test_submissions(count)')
    .order('created_at', { ascending: false })
    .limit(50);

  if (error) return res.status(500).json({ error: error.message });
  res.json({ tests: data });
});

router.post('/', requireRole('admin', 'teacher'), async (req, res) => {
  try {
    const { title, answer_key, starts_at, ends_at, announce = true } = req.body || {};
    const cleanKey = String(answer_key || '')
      .toUpperCase()
      .replace(/[^A-D]/g, '');

    if (!title || cleanKey.length === 0 || !starts_at || !ends_at) {
      return res.status(400).json({ error: 'Test nomi, javoblar (A/B/C/D) va vaqtlar majburiy' });
    }

    const { data: test, error } = await supabase
      .from('online_tests')
      .insert([
        {
          title: String(title).trim(),
          answer_key: cleanKey,
          question_count: cleanKey.length,
          starts_at: new Date(starts_at).toISOString(),
          ends_at: new Date(ends_at).toISOString(),
          status: 'active',
        },
      ])
      .select()
      .single();

    if (error) throw error;

    const bot = req.app.get('bot');
    if (bot && announce) {
      const botInfo = bot.botInfo || (await bot.telegram.getMe());
      const botLink = `https://t.me/${botInfo.username}?start=test`;
      const channelPromo = process.env.CHANNEL_USERNAME
        ? `\n📢 Kanalimiz: @${process.env.CHANNEL_USERNAME.replace(/^@/, '')}`
        : '';

      const msg =
        `🔥 YANGI ONLAYN TEST BOSHLANDI!\n\n` +
        `📝 Test: ${test.title}\n` +
        `❓ Savollar soni: ${test.question_count} ta\n` +
        `⏰ Tugash vaqti: ${new Date(test.ends_at).toLocaleString('uz-UZ', { timeZone: 'Asia/Tashkent' })}\n\n` +
        `👇 Quyidagi tugmani bosib javoblarni yuboring!` +
        channelPromo;

      const extra = {
        reply_markup: {
          inline_keyboard: [[{ text: '📝 Testni ishlash (Botga o‘tish)', url: botLink }]],
        },
      };

      if (process.env.CHANNEL_ID) {
        bot.telegram.sendMessage(process.env.CHANNEL_ID, msg, extra).catch(() => {});
      }

      const { data: users } = await supabase.from('bot_users').select('telegram_id');
      for (const u of users || []) {
        bot.telegram.sendMessage(u.telegram_id, msg, extra).catch(() => {});
        await sleep(40);
      }
    }

    await logAudit({
      userId: req.user.id,
      action: 'ONLINE_TEST_CREATED',
      entity: 'online_tests',
      entityId: test.id,
      details: { title: test.title, question_count: test.question_count },
    });

    res.status(201).json({ test });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/:id/report', requireRole('admin', 'teacher'), async (req, res) => {
  const { data: submissions, error } = await supabase
    .from('test_submissions')
    .select('*')
    .eq('test_id', req.params.id)
    .order('score', { ascending: false })
    .order('duration_seconds', { ascending: true });

  if (error) return res.status(500).json({ error: error.message });
  res.json({ totalParticipants: submissions.length, submissions });
});

router.get('/monthly/leaderboard', requireRole('admin', 'teacher'), async (req, res) => {
  try {
    const startOfMonth = `${new Date().toISOString().slice(0, 7)}-01T00:00:00.000Z`;
    const [{ data: users }, { data: subs }] = await Promise.all([
      supabase.from('bot_users').select('telegram_id, full_name, referral_count, bonus_points'),
      supabase.from('test_submissions').select('telegram_id, score').gte('submitted_at', startOfMonth),
    ]);

    const scoreMap = {};
    for (const s of subs || []) {
      scoreMap[s.telegram_id] = (scoreMap[s.telegram_id] || 0) + Number(s.score || 0);
    }

    const board = (users || [])
      .map((u) => {
        const testPoints = scoreMap[u.telegram_id] || 0;
        const refPoints = u.bonus_points || 0;
        return {
          telegram_id: u.telegram_id,
          full_name: u.full_name,
          referral_count: u.referral_count || 0,
          test_points: testPoints,
          bonus_points: refPoints,
          total_points: testPoints + refPoints,
        };
      })
      .sort((a, b) => b.total_points - a.total_points)
      .slice(0, 20);

    res.json({ leaderboard: board });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;