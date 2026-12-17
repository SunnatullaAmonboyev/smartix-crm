const cron = require('node-cron');
const supabase = require('../config/supabase');
const { publishTestResults } = require('../routes/tests');
const {
  broadcastMessage,
  isPrivateChatId,
  sendPrivateMessage,
} = require('../utils/telegramDelivery');
const { shouldSendCyclePaymentReminder } = require('../utils/reminderRules');
const { buildWeeklyReportMessage } = require('../utils/weeklyReport');

function getTashkentDate(date = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tashkent' }).format(date);
}

function shiftDate(dateText, days) {
  const date = new Date(`${dateText}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function tashkentMidnight(dateText) {
  const [year, month, day] = dateText.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day, -5)).toISOString();
}

function splitTelegramMessage(message, limit = 3900) {
  const chunks = [];
  let chunk = '';
  for (const line of message.split('\n')) {
    if (chunk && chunk.length + line.length + 1 > limit) {
      chunks.push(chunk);
      chunk = '';
    }
    chunk += `${chunk ? '\n' : ''}${line}`;
  }
  if (chunk) chunks.push(chunk);
  return chunks;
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

async function sendPaymentReminders(bot) {
  const { data: enrollments, error } = await supabase
    .from('enrollments')
    .select(
      'id, student_id, group_id, current_cycle, lessons_attended_in_cycle, payment_reminder_cycle, students(full_name, student_contacts(telegram_chat_id)), groups(name, lessons_per_cycle, monthly_fee)'
    )
    .eq('status', 'active');
  if (error) throw error;

  for (const enrollment of enrollments || []) {
    const total = Number(enrollment.groups?.lessons_per_cycle) || 13;
    const remaining = total - Number(enrollment.lessons_attended_in_cycle || 0);
    const cycle = Number(enrollment.current_cycle) || 1;
    const { data: paid, error: paymentError } = await supabase
      .from('payments')
      .select('id')
      .eq('student_id', enrollment.student_id)
      .eq('group_id', enrollment.group_id)
      .eq('cycle_number', cycle)
      .eq('status', 'confirmed')
      .maybeSingle();
    if (paymentError) throw paymentError;
    if (!shouldSendCyclePaymentReminder({
      remainingLessons: remaining,
      paymentConfirmed: Boolean(paid),
      currentCycle: cycle,
      remindedCycle: enrollment.payment_reminder_cycle,
    })) {
      continue;
    }

    const chatIds = [...new Set(
      (enrollment.students?.student_contacts || [])
        .map((contact) => String(contact.telegram_chat_id || ''))
        .filter(Boolean)
    )];
    if (chatIds.length === 0) continue;

    let claimQuery = supabase
      .from('enrollments')
      .update({ payment_reminder_cycle: cycle })
      .eq('id', enrollment.id);
    claimQuery = enrollment.payment_reminder_cycle == null
      ? claimQuery.is('payment_reminder_cycle', null)
      : claimQuery.eq('payment_reminder_cycle', enrollment.payment_reminder_cycle);
    const { data: claimed, error: claimError } = await claimQuery.select('id').maybeSingle();
    if (claimError) throw claimError;
    if (!claimed) continue;

    const fee = Number(enrollment.groups?.monthly_fee || 0).toLocaleString();
    const message =
      `⏳ To‘lov eslatmasi:\n` +
      `🎓 ${enrollment.students?.full_name || 'O‘quvchi'} (${enrollment.groups?.name || 'Guruh'})\n` +
      `Sikl tugashiga ${remaining} ta dars qoldi.\n` +
      `💵 Summa: ${fee} so‘m`;
    let sentCount = 0;
    for (const chatId of chatIds) {
      if (!isPrivateChatId(chatId)) {
        console.error(`To‘lov eslatmasi private chat bo‘lmagani uchun yuborilmadi (${chatId})`);
        continue;
      }
      try {
        await sendPrivateMessage(bot, chatId, message);
        sentCount += 1;
      } catch (sendError) {
        console.error(`To‘lov eslatmasi yuborilmadi (${chatId}):`, sendError.message);
      }
    }

    if (sentCount === 0) {
      let releaseQuery = supabase
        .from('enrollments')
        .update({ payment_reminder_cycle: enrollment.payment_reminder_cycle })
        .eq('id', enrollment.id)
        .eq('payment_reminder_cycle', cycle);
      const { error: releaseError } = await releaseQuery;
      if (releaseError) throw releaseError;
    }
  }
}

async function sendWeeklyReports(bot) {
  const endDate = getTashkentDate();
  const startDate = shiftDate(endDate, -6);
  const startTimestamp = tashkentMidnight(startDate);
  const endTimestamp = tashkentMidnight(shiftDate(endDate, 1));

  const { data: enrollments, error: enrollmentError } = await supabase
    .from('enrollments')
    .select('student_id, group_id, students(full_name, student_contacts(telegram_chat_id)), groups(name)')
    .eq('status', 'active');
  if (enrollmentError) throw enrollmentError;

  const chats = new Map();
  const studentChats = new Map();
  const groupIds = new Set();
  for (const enrollment of enrollments || []) {
    groupIds.add(enrollment.group_id);
    const student = {
      id: enrollment.student_id,
      name: enrollment.students?.full_name || 'O‘quvchi',
      groupId: enrollment.group_id,
      group: enrollment.groups?.name || 'Guruh',
    };
    for (const contact of enrollment.students?.student_contacts || []) {
      const chatId = String(contact.telegram_chat_id || '');
      if (!isPrivateChatId(chatId)) continue;
      if (!chats.has(chatId)) chats.set(chatId, new Map());
      chats.get(chatId).set(`${student.id}:${student.groupId}`, student);
      if (!studentChats.has(student.id)) studentChats.set(student.id, new Set());
      studentChats.get(student.id).add(chatId);
    }
  }

  const chatIds = [...chats.keys()];
  if (chatIds.length === 0) return { sentCount: 0, failedCount: 0 };

  let lessons = [];
  if (groupIds.size > 0) {
    lessons = await fetchAllRows(() => supabase
      .from('lessons')
      .select('id, group_id, lesson_date')
      .in('group_id', [...groupIds])
      .gte('lesson_date', startDate)
      .lte('lesson_date', endDate)
      .order('lesson_date', { ascending: true }));
  }

  const lessonGroups = new Map(lessons.map((lesson) => [lesson.id, lesson.group_id]));
  const attendanceCounts = new Map();
  if (lessons.length > 0) {
    const attendance = await fetchAllRows(() => supabase
      .from('attendance')
      .select('student_id, lesson_id, status')
      .in('lesson_id', lessons.map((lesson) => lesson.id)));
    for (const record of attendance) {
      const groupId = lessonGroups.get(record.lesson_id);
      const key = `${record.student_id}:${groupId}`;
      const counts = attendanceCounts.get(key) || { attended: 0, absent: 0, excused: 0 };
      if (record.status === 'keldi') counts.attended += 1;
      if (record.status === 'kelmadi') counts.absent += 1;
      if (record.status === 'sababli') counts.excused += 1;
      attendanceCounts.set(key, counts);
    }
  }

  const linkedStudentIds = [...new Set((enrollments || []).map((enrollment) => enrollment.student_id))];
  const submissionsById = new Map();
  const selectSubmissions = () => supabase
    .from('test_submissions')
    .select(
      'id, student_id, telegram_id, student_name, correct_count, score, submitted_at, ' +
      'online_tests(title, question_count), students(full_name)'
    )
    .gte('submitted_at', startTimestamp)
    .lt('submitted_at', endTimestamp)
    .order('submitted_at', { ascending: false });

  if (linkedStudentIds.length > 0) {
    const linkedSubmissions = await fetchAllRows(() => selectSubmissions().in('student_id', linkedStudentIds));
    for (const submission of linkedSubmissions) submissionsById.set(submission.id, submission);
  }
  const chatSubmissions = await fetchAllRows(() => selectSubmissions().in('telegram_id', chatIds));
  for (const submission of chatSubmissions) submissionsById.set(submission.id, submission);

  const testsByChat = new Map();
  for (const submission of submissionsById.values()) {
    const test = Array.isArray(submission.online_tests)
      ? submission.online_tests[0]
      : submission.online_tests;
    const linkedStudentId = submission.student_id && String(submission.student_id);
    const chatTargets = linkedStudentId
      ? [...(studentChats.get(linkedStudentId) || [])]
      : [String(submission.telegram_id)];
    for (const chatId of chatTargets) {
      if (!chats.has(chatId)) continue;
      if (!testsByChat.has(chatId)) testsByChat.set(chatId, []);
      testsByChat.get(chatId).push({
        student: submission.students?.full_name || submission.student_name || '',
        title: test?.title || 'Test',
        score: Number(submission.correct_count ?? submission.score ?? 0),
        maxScore: Number(test?.question_count) || 0,
      });
    }
  }

  let sentCount = 0;
  let failedCount = 0;
  for (const chatId of chatIds) {
    const studentSummaries = [...chats.get(chatId).values()].map((student) => ({
      name: student.name,
      group: student.group,
      ...(attendanceCounts.get(`${student.id}:${student.groupId}`)
        || { attended: 0, absent: 0, excused: 0 }),
    }));
    const message = buildWeeklyReportMessage({
      startDate,
      endDate,
      students: studentSummaries,
      tests: testsByChat.get(chatId) || [],
    });
    try {
      for (const chunk of splitTelegramMessage(message)) {
        await sendPrivateMessage(bot, chatId, chunk);
      }
      sentCount += 1;
    } catch (sendError) {
      failedCount += 1;
      console.error(`Haftalik hisobot yuborilmadi (${chatId}):`, sendError.message);
    }
  }
  return { sentCount, failedCount };
}

function startReminderJob(bot) {
  const tasks = [];

  tasks.push(cron.schedule(
    '0 9 * * *',
    async () => {
      try {
        await sendPaymentReminders(bot);
      } catch (error) {
        console.error('To‘lov eslatmasi taymeri xatosi:', error.message);
      }
    },
    { timezone: 'Asia/Tashkent' }
  ));

  tasks.push(cron.schedule(
    '0 18 * * 0',
    async () => {
      try {
        const result = await sendWeeklyReports(bot);
        console.log(
          `Haftalik hisobotlar: ${result.sentCount} yuborildi, ${result.failedCount} yuborilmadi`
        );
      } catch (error) {
        console.error('Haftalik hisobot taymeri xatosi:', error.message);
      }
    },
    { timezone: 'Asia/Tashkent' }
  ));

  tasks.push(cron.schedule('* * * * *', async () => {
    try {
      const nowIso = new Date().toISOString();
      const { data: expiredTests, error: expiredError } = await supabase
        .from('online_tests')
        .select('id')
        .eq('results_published', false)
        .not('ends_at', 'is', null)
        .lte('ends_at', nowIso);
      if (expiredError) throw expiredError;
      if (!expiredTests?.length) return;

      for (const test of expiredTests) {
        const { data: claimed, error: claimError } = await supabase
          .from('online_tests')
          .update({ status: 'finished' })
          .eq('id', test.id)
          .eq('results_published', false)
          .select('id')
          .maybeSingle();
        if (claimError) throw claimError;
        if (!claimed) continue;

        try {
          await publishTestResults(test.id);
        } catch (publishError) {
          console.error('Test natijalarini yuborishda xato:', publishError.message);
        }
      }
    } catch (error) {
      console.error('Test natija taymeri xatosi:', error.message);
    }
  }));

  tasks.push(cron.schedule(
    '0 21 28-31 * *',
    async () => {
      try {
        const today = getTashkentDate();
        if (shiftDate(today, 1).slice(8, 10) !== '01') return;

        const startOfMonth = tashkentMidnight(`${today.slice(0, 7)}-01`);
        const [users, submissions] = await Promise.all([
          fetchAllRows(() => supabase
            .from('bot_users')
            .select('telegram_id, full_name, bonus_points')
            .order('telegram_id', { ascending: true })),
          fetchAllRows(() => supabase
            .from('test_submissions')
            .select('telegram_id, score, correct_count')
            .gte('submitted_at', startOfMonth)
            .order('submitted_at', { ascending: true })),
        ]);

        const scoreMap = new Map();
        for (const submission of submissions) {
          const id = String(submission.telegram_id);
          const points = Number(submission.score ?? submission.correct_count ?? 0);
          scoreMap.set(id, (scoreMap.get(id) || 0) + points);
        }
        const board = users
          .map((user) => ({
            name: user.full_name,
            total: (scoreMap.get(String(user.telegram_id)) || 0) + Number(user.bonus_points || 0),
          }))
          .sort((a, b) => b.total - a.total)
          .slice(0, 10);
        if (!board.length) return;

        const lines = board.map((user, index) => `${index + 1}. ${user.name} — ${user.total} ball`);
        const message =
          `👑 OYNING ENG YAXSHI O‘QUVCHISI VA TOP-10!\n\n` +
          `🥇 Oy g‘olibi: ${board[0].name} (${board[0].total} ball)\n\n` +
          `📊 Umumiy oylik reyting (Test + Referal ballari):\n${lines.join('\n')}`;
        const delivery = await broadcastMessage(bot, supabase, message);
        console.log(
          `Oylik reyting: ${delivery.sentCount}/${delivery.recipientCount} shaxsiy chatga va guruhga yuborildi`
        );
      } catch (error) {
        console.error('Oylik reyting xatosi:', error.message);
      }
    },
    { timezone: 'Asia/Tashkent' }
  ));

  return tasks;
}

module.exports = {
  sendPaymentReminders,
  sendWeeklyReports,
  startReminderJob,
};
