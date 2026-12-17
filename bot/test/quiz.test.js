const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildQuizDelivery,
  buildDailyLeaderboardMessage,
  buildQuizShareMessage,
  getLargestPhotoFileId,
  getTashkentDate,
  isQuizSendTime,
  isWithinQuizHours,
  normalizeQuizQuestion,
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

test('quiz questions are normalized and limited to 1000 characters', () => {
  assert.equal(normalizeQuizQuestion('  Question  '), 'Question');
  assert.equal(normalizeQuizQuestion('x'.repeat(1000)), 'x'.repeat(1000));
  assert.equal(normalizeQuizQuestion(''), null);
  assert.equal(normalizeQuizQuestion(' '.repeat(2)), null);
  assert.equal(normalizeQuizQuestion('x'.repeat(1001)), null);
});

test('long quiz questions are delivered before polls using short poll prompts', () => {
  const longQuestion = 'Q'.repeat(301);

  assert.deepEqual(buildQuizDelivery('Short question', true), {
    photoCaption: null,
    precedingMessage: null,
    pollQuestion: 'Short question',
  });
  assert.deepEqual(buildQuizDelivery(longQuestion, true), {
    photoCaption: longQuestion,
    precedingMessage: null,
    pollQuestion: 'Rasmdagi savolning to‘g‘ri javobini tanlang:',
  });
  assert.deepEqual(buildQuizDelivery(longQuestion, false), {
    photoCaption: null,
    precedingMessage: longQuestion,
    pollQuestion: 'Yuqoridagi savolning to‘g‘ri javobini tanlang:',
  });
});

test('quiz share and leaderboard messages include links and participant scores', () => {
  assert.match(buildQuizShareMessage('https://t.me/smartix'), /Topa oldingizmi\?/);
  assert.match(buildQuizShareMessage('https://t.me/smartix'), /https:\/\/t\.me\/smartix/);

  const message = buildDailyLeaderboardMessage('2026-12-17', [
    { full_name: 'Ali Valiyev', correct_count: 3, answered_count: 4 },
  ]);
  assert.match(message, /1\. Ali Valiyev — 3 ta to‘g‘ri \(4 ta javob\)/);
});
