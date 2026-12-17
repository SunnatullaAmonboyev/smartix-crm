function getTashkentDate(date = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tashkent' }).format(date);
}

function getTashkentTimeParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Tashkent',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  return Object.fromEntries(parts.map(({ type, value }) => [type, value]));
}

function isWithinQuizHours(date = new Date()) {
  const { hour, minute } = getTashkentTimeParts(date);
  const hourNumber = Number(hour);
  const minuteNumber = Number(minute);
  return hourNumber >= 8
    && hourNumber <= 23
    && (hourNumber < 23 || minuteNumber <= 50);
}

function isQuizSendTime(date = new Date()) {
  if (!isWithinQuizHours(date)) return false;
  return Number(getTashkentTimeParts(date).minute) % 10 === 0;
}

function parseCorrectOption(value) {
  const text = String(value || '').trim();
  if (!/^[1-4]$/.test(text)) return null;
  return Number(text) - 1;
}

function getLargestPhotoFileId(photos) {
  return photos?.[photos.length - 1]?.file_id || null;
}

function buildQuizShareMessage(groupLink) {
  return `${groupLink}\nTopa oldingizmi? Guruhlarga yuboring, ular ham topa olarmikan!`;
}

function buildDailyLeaderboardMessage(date, entries) {
  const lines = entries.map((entry, index) => {
    const name = String(entry.full_name || 'Foydalanuvchi').replace(/\s+/g, ' ').trim();
    return `${index + 1}. ${name} — ${entry.correct_count} ta to‘g‘ri (${entry.answered_count} ta javob)`;
  });
  return `🏆 Bugungi quiz reytingi (${date})\n\n${lines.length ? lines.join('\n') : 'Bugun faol ishtirokchilar topilmadi.'}`;
}

module.exports = {
  buildDailyLeaderboardMessage,
  buildQuizShareMessage,
  getLargestPhotoFileId,
  getTashkentDate,
  isQuizSendTime,
  isWithinQuizHours,
  parseCorrectOption,
};
