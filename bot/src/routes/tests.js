const express = require('express');
const { createClient } = require('@supabase/supabase-js');
const { Telegraf } = require('telegraf');
const { authMiddleware, requireRole } = require('../middleware/auth');
const { generateTestReportPdf } = require('../utils/pdfReport');

const router = express.Router();

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_KEY
);

const bot = process.env.BOT_TOKEN ? new Telegraf(process.env.BOT_TOKEN) : null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function generateUniqueTestCode() {
  for (let i = 0; i < 15; i++) {
    const code = Math.floor(100 + Math.random() * 900);
    const { data } = await supabase
      .from('online_tests')
      .select('id')
      .eq('test_code', code)
      .maybeSingle();
    if (!data) return code;
  }
  return Math.floor(1000 + Math.random() * 9000);
}

function buildPodiumCaption(test, submissions) {
  const maxScore = Number(test.question_count) || 20;
  const total = submissions.length;

  const lines = [
    `🏆 <b>OLIMPIADA NATIJALARI</b>`,
    ``,
    `📚 <b>${test.title}</b> (Kod: #${test.test_code || '---'})`,
    `👥 Qatnashdi: <b>${total} nafar o‘quvchi</b>`,
    ``,
  ];

  if (total === 0) {
    lines.push(`Hozircha javob yuborgan o‘quvchilar yo‘q.`);
  } else {
    const top10 = submissions.slice(0, 10);
    const podium = top10.slice(0, 3);
    const others = top10.slice(3);

    const medals = ['🥇', '🥈', '🥉'];
    lines.push(`<b>Eng yaxshi natijalar:</b>`);
    podium.forEach((s, i) => {
      lines.push(`${medals[i]} ${i + 1}. ${s.student_name || "Noma'lum"} — <b>${s.correct_count}/${maxScore}</b>`);
    });

    if (others.length > 0) {
      lines.push(``);
      lines.push(`<b>Yuqori o‘rinlar:</b>`);
      others.forEach((s, i) => {
        lines.push(`🏅 ${i + 4}. ${s.student_name || "Noma'lum"} — <b>${s.correct_count}/${maxScore}</b>`);
      });
    }
  }

  lines.push(``);
  lines.push(`👏 Barcha bilimdon o‘quvchilarimizni tabriklaymiz!`);
  if (process.env.CHANNEL_USERNAME) {
    lines.push(`@${process.env.CHANNEL_USERNAME.replace(/^@/, '')}`);
  }

  return lines.join('\n');
}

async function publishTestResults(testId) {
  const { data: test, error: testErr } = await supabase
    .from('online_tests')
    .select('*')
    .eq('id', testId)
    .single();

  if (testErr || !test) throw new Error('Test topilmadi');
  if (test.results_published) {
    return { alreadyPublished: true, totalSubmissions: 0, sentCount: 0 };
  }

  const { data: rawSubs, error: subErr } = await supabase
    .from('test_submissions')
    .select('*')
    .eq('test_id', testId);

  if (subErr) throw subErr;

  const submissions = (rawSubs || []).sort((a, b) => {
    const diff = (Number(b.correct_count) || 0) - (Number(a.correct_count) || 0);
    if (diff !== 0) return diff;
    const durA = a.duration_seconds ?? 999999;
    const durB = b.duration_seconds ?? 999999;
    if (durA !== durB) return durA - durB;
    return new Date(a.submitted_at || 0) - new Date(b.submitted_at || 0);
  });

  const pdfBuffer = await generateTestReportPdf(test, submissions);
  const caption = buildPodiumCaption(test, submissions);
  const safeTitle = (test.title || 'Olimpiada_natijalari').replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '_');
  const filename = `${safeTitle}_${test.test_code || 'report'}.pdf`;

  let sentCount = 0;

  if (bot) {
    if (process.env.CHANNEL_USERNAME) {
      const channelId = '@' + process.env.CHANNEL_USERNAME.replace(/^@/, '');
      try {
        await bot.telegram.sendDocument(
          channelId,
          { source: pdfBuffer, filename },
          { caption, parse_mode: 'HTML' }
        );
        sentCount++;
      } catch (e) {
        console.error('Kanalga PDF yuborishda xato:', e.message);
      }
    }

    const adminIds = (process.env.ADMIN_IDS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    for (const adminId of adminIds) {
      try {
        await bot.telegram.sendDocument(
          adminId,
          { source: pdfBuffer, filename },
          { caption, parse_mode: 'HTML' }
        );
        await sleep(40);
      } catch (e) {
        console.error(`Adminga (${adminId}) PDF yuborishda xato:`, e.message);
      }
    }

    const { data: botUsers } = await supabase
      .from('bot_users')
      .select('telegram_id');

    const adminSet = new Set(adminIds);
    for (const u of botUsers || []) {
      if (!u.telegram_id || adminSet.has(String(u.telegram_id))) continue;
      try {
        await bot.telegram.sendDocument(
          u.telegram_id,
          { source: pdfBuffer, filename },
          { caption, parse_mode: 'HTML' }
        );
        sentCount++;
        await sleep(40);
      } catch (_) {}
    }
  }

  await supabase
    .from('online_tests')
    .update({ results_published: true })
    .eq('id', testId);

  return { totalSubmissions: submissions.length, sentCount };
}

router.get('/', authMiddleware, async (req, res) => {
  try {
    const { data: tests, error } = await supabase
      .from('online_tests')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) return res.status(500).json({ error: error.message });

    const { data: subs } = await supabase.from('test_submissions').select('test_id');
    const countMap = {};
    (subs || []).forEach((s) => {
      countMap[s.test_id] = (countMap[s.test_id] || 0) + 1;
    });

    const enriched = (tests || []).map((t) => ({
      ...t,
      submission_count: countMap[t.id] || 0,
    }));

    res.json({ tests: enriched });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/', authMiddleware, requireRole(['admin', 'teacher']), async (req, res) => {
  try {
    const { title, correct_answers, answer_key, question_count, ends_at, description } = req.body;
    const rawAnswers = (correct_answers || answer_key || '').toUpperCase().replace(/[^A-D]/g, '');

    if (!title || !rawAnswers) {
      return res.status(400).json({ error: 'Sarlavha va to‘g‘ri javoblar kaliti majburiy' });
    }

    const qCount = Number(question_count) || rawAnswers.length;
    const testCode = await generateUniqueTestCode();

    const { data: created, error } = await supabase
      .from('online_tests')
      .insert({
        title: title.trim(),
        correct_answers: rawAnswers,
        question_count: qCount,
        test_code: testCode,
        ends_at: ends_at || null,
        description: description || null,
        results_published: false,
      })
      .select()
      .single();

    if (error) return res.status(500).json({ error: error.message });

    if (bot && process.env.CHANNEL_USERNAME) {
      try {
        const me = await bot.telegram.getMe();
        const botUsername = me.username;
        const channelId = '@' + process.env.CHANNEL_USERNAME.replace(/^@/, '');

        const sample = rawAnswers.slice(0, 4).toLowerCase() || 'abcd';
        const deadlineText = ends_at
          ? `\n⏰ Tugash vaqti: ${new Date(ends_at).toLocaleString('uz-UZ', { timeZone: 'Asia/Tashkent' })}`
          : '';

        const text = [
          `🏆 <b>${created.title}</b>`,
          ``,
          `🔢 Testlar soni: <b>${qCount} ta</b>`,
          `‼️ Test kodi: <b>${testCode}</b>${deadlineText}`,
          ``,
          `📌 <b>Javob yuborishning 2 usuli:</b>`,
          `1️⃣ Pastdagi tugma orqali botga kiring va <b>A/B/C/D</b> tugmalarini bosing.`,
          `2️⃣ Yoki botga quyidagi ko‘rinishda yozib yuboring:`,
          `<code>${testCode}*${sample}...</code> (${qCount} ta) yoki <code>${testCode}*1a2b3c...</code>`,
          ``,
          `👉 @${botUsername}`,
          `Barchaga omad!`,
        ].join('\n');

        await bot.telegram.sendMessage(channelId, text, {
          parse_mode: 'HTML',
          reply_markup: {
            inline_keyboard: [
              [
                {
                  text: '📝 Testni ishlash (Botga o‘tish)',
                  url: `https://t.me/${botUsername}?start=test_${created.id}`,
                },
              ],
            ],
          },
        });
      } catch (e) {
        console.error('Kanalga test e’loni yuborishda xato:', e.message);
      }
    }

    res.status(201).json({ test: created });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/:id/submissions', authMiddleware, async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('test_submissions')
      .select('*')
      .eq('test_id', req.params.id)
      .order('correct_count', { ascending: false })
      .order('duration_seconds', { ascending: true });

    if (error) return res.status(500).json({ error: error.message });
    res.json({ submissions: data || [] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/:id/publish', authMiddleware, requireRole(['admin']), async (req, res) => {
  try {
    const result = await publishTestResults(req.params.id);
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/:id', authMiddleware, requireRole(['admin']), async (req, res) => {
  try {
    const { error } = await supabase.from('online_tests').delete().eq('id', req.params.id);
    if (error) return res.status(500).json({ error: error.message });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
module.exports.publishTestResults = publishTestResults;
module.exports.buildPodiumCaption = buildPodiumCaption;