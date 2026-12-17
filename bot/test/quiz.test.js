const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildDailyLeaderboardMessage,
  buildQuizShareMessage,
  getLargestPhotoFileId,
  getTashkentDate,
  isQuizSendTime,
  isWithinQuizHours,
  parseCorrectOption,
} = require('../src/utils/quiz');

test('quiz schedule follows Tashkent time and includes both daily boundaries', () => {
  assert.equal(isQuizSendTime(new Date('2026-12-17T03:00:00.000Z')), true);
  assert.equal(isQuizSendTime(new Date('2026-12-17T18:50:00.000Z')), true);
  assert.equal(isWithinQuizHours(new Date('2026-12-17T18:51:00.000Z')), false);
  assert.equal(isWithinQuizHours(new Date('2026-12-17T02:59:00.000Z')), false);
  assert.equal(isQuizSendTime(new Date('2026-12-17T03:05:00.000Z')), false);
});

test('quiz dates use the Asia/Tashkent calendar date', () => {
  assert.equal(getTashkentDate(new Date('2026-12-16T20:00:00.000Z')), '2026-12-17');
});

test('correct quiz choice is converted from admin 1-based input to Telegram option index', () => {
  assert.equal(parseCorrectOption('1'), 0);
  assert.equal(parseCorrectOption('4'), 3);
  assert.equal(parseCorrectOption('0'), null);
  assert.equal(parseCorrectOption('2.0'), null);
});

test('quiz stores the largest Telegram photo variant file_id', () => {
  assert.equal(getLargestPhotoFileId([
    { file_id: 'small' },
    { file_id: 'large' },
  ]), 'large');
  assert.equal(getLargestPhotoFileId([]), null);
});

test('quiz share and leaderboard messages include links and participant scores', () => {
  assert.match(buildQuizShareMessage('https://t.me/smartix'), /Topa oldingizmi\?/);
  assert.match(buildQuizShareMessage('https://t.me/smartix'), /https:\/\/t\.me\/smartix/);

  const message = buildDailyLeaderboardMessage('2026-12-17', [
    { full_name: 'Ali Valiyev', correct_count: 3, answered_count: 4 },
  ]);
  assert.match(message, /1\. Ali Valiyev — 3 ta to‘g‘ri \(4 ta javob\)/);
});
