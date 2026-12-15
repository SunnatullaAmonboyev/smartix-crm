const express = require('express');
const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');
const { Telegraf } = require('telegraf');
const { authMiddleware, requireRole } = require('../middleware/auth');
const { generateTestReportPdf } = require('../utils/pdfReport');
const { parseTashkentDateTime } = require('../utils/testSchedule');
const { broadcastDocument, broadcastMessage } = require('../utils/telegramDelivery');
const { normalizeAnswerKey } = require('../utils/testWizard');

const router = express.Router();

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_KEY
);

const bot = process.env.BOT_TOKEN ? new Telegraf(process.env.BOT_TOKEN) : null;

function escapeHtml(value) {
  return String(value || '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character]);
}

async function fetchAllRows(buildQuery) {
  const rows = [];
  const pageSize = 1000;
  let offset = 0;
  while (true) {
    const { data, error } = await buildQuery().range(offset, offset + pageSize - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < pageSize) return rows;
    offset += pageSize;
  }
}

async function generateUniqueTestCode() {
  for (let i = 0; i < 15; i++) {
    const code = crypto.randomInt(100, 10000);
    const { data, error } = await supabase
      .from('online_tests')
      .select('id')
      .eq('test_code', code)
      .maybeSingle();
    if (error) throw error;
    if (!data) return code;
  }
  throw new Error('Noyob test kodi yaratib bo‘lmadi');
}

function buildPodiumCaption(test, submissions) {
  const maxScore = Number(test.question_count) || 20;
  const total = submissions.length;

  const lines = [
    `🏆 <b>OLIMPIADA NATIJALARI</b>`,
    ``,
    `📚 <b>${escapeHtml(test.title)}</b> (Kod: #${test.test_code || '---'})`,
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
      lines.push(`${medals[i]} ${i + 1}. ${escapeHtml(s.student_name || "Noma'lum")} — <b>${s.correct_count}/${maxScore}</b>`);
    });

    if (others.length > 0) {
      lines.push(``);
      lines.push(`<b>Yuqori o‘rinlar:</b>`);
      others.forEach((s, i) => {
        lines.push(`🏅 ${i + 4}. ${escapeHtml(s.student_name || "Noma'lum")} — <b>${s.correct_count}/${maxScore}</b>`);
      });
    }
  }

  lines.push(``);
  lines.push(`👏 Barcha bilimdon o‘quvchilarimizni tabriklaymiz!`);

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

  const rawSubs = await fetchAllRows(() => supabase
    .from('test_submissions')
    .select('*')
    .eq('test_id', testId)
    .order('submitted_at', { ascending: true }));

  const submissions = rawSubs.sort((a, b) => {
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

  if (!bot) throw new Error('BOT_TOKEN sozlanmagan; test natijalarini yuborib bo‘lmadi');
  const delivery = await broadcastDocument(
    bot,
    supabase,
    { source: pdfBuffer, filename },
    { caption, parse_mode: 'HTML' }
  );

  const { error: publishError } = await supabase
    .from('online_tests')
    .update({ results_published: true })
    .eq('id', testId);
  if (publishError) throw publishError;

  return {
    totalSubmissions: submissions.length,
    sentCount: delivery.sentCount,
    failedCount: delivery.failedCount,
    groupSent: delivery.groupSent,
  };
}

router.get('/', authMiddleware, requireRole('admin', 'teacher'), async (req, res) => {
  try {
    const { data: tests, error } = await supabase
      .from('online_tests')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) return res.status(500).json({ error: error.message });

    const { data: subs, error: subsError } = await supabase.from('test_submissions').select('test_id');
    if (subsError) return res.status(500).json({ error: 'Test topshirishlar sonini yuklab bo‘lmadi' });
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

router.post('/', authMiddleware, requireRole('admin'), async (req, res) => {
  try {
    const {
      title,
      correct_answers,
      answer_key,
      question_count,
      duration_minutes,
      starts_at,
      ends_at,
    } = req.body || {};
    const rawAnswers = normalizeAnswerKey(correct_answers || answer_key);

    const startDate = parseTashkentDateTime(starts_at);
    const endDate = parseTashkentDateTime(ends_at);
    const qCount = question_count === undefined ? (rawAnswers?.length || 0) : Number(question_count);
    const durationMinutes = duration_minutes === undefined
      ? Math.ceil((new Date(endDate).getTime() - new Date(startDate).getTime()) / 60000)
      : Number(duration_minutes);
    if (!String(title || '').trim() || !rawAnswers || !startDate || !endDate) {
      return res.status(400).json({ error: 'Sarlavha, javob kaliti va test boshlanish/tugash vaqti majburiy' });
    }
    if (
      !Number.isInteger(qCount)
      || qCount < 1
      || qCount !== rawAnswers.length
      || !Number.isInteger(durationMinutes)
      || durationMinutes < 1
      || new Date(startDate) >= new Date(endDate)
    ) {
      return res.status(400).json({ error: 'Savollar soni yoki test vaqti noto‘g‘ri' });
    }

    let created;
    let error;
    for (let attempt = 0; attempt < 5; attempt++) {
      const testCode = await generateUniqueTestCode();
      const result = await supabase
        .from('online_tests')
        .insert({
          title: String(title).trim(),
          answer_key: rawAnswers,
          question_count: qCount,
          duration_minutes: durationMinutes,
          test_code: testCode,
          starts_at: startDate,
          ends_at: endDate,
          results_published: false,
        })
        .select()
        .single();
      if (!result.error) {
        created = result.data;
        break;
      }
      if (result.error.code !== '23505') throw result.error;
      error = result.error;
    }

    if (!created) throw error || new Error('Test yaratib bo‘lmadi');

    let notification = { sent: false, error: 'BOT_TOKEN sozlanmagan' };
    if (bot) {
      try {
        const me = await bot.telegram.getMe();
        const botUsername = me.username;

        const sample = rawAnswers.slice(0, 4).toLowerCase() || 'abcd';
        const deadlineText = ends_at
          ? `\n⏰ Tugash vaqti: ${new Date(endDate).toLocaleString('uz-UZ', { timeZone: 'Asia/Tashkent' })}`
          : '';

        const text = [
          `🏆 <b>${escapeHtml(created.title)}</b>`,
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

        notification = await broadcastMessage(bot, supabase, text, {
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
        console.error('Test yaratildi, e’lon yuborilmadi:', e.message);
        notification = { sent: false, error: e.message };
      }
    }

    res.status(201).json({ test: created, notification });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/:id/submissions', authMiddleware, requireRole('admin', 'teacher'), async (req, res) => {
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
    const { data, error } = await supabase
      .from('online_tests')
      .update({ status: 'finished' })
      .eq('id', req.params.id)
      .select('id')
      .maybeSingle();
    if (error) return res.status(500).json({ error: error.message });
    if (!data) return res.status(404).json({ error: 'Test topilmadi' });
    res.json({ archived: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
module.exports.publishTestResults = publishTestResults;
module.exports.buildPodiumCaption = buildPodiumCaption;