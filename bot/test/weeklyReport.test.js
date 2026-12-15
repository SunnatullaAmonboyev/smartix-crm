const test = require('node:test');
const assert = require('node:assert/strict');
const { buildWeeklyReportMessage } = require('../src/utils/weeklyReport');

test('weekly report includes attendance and test outcomes', () => {
  const message = buildWeeklyReportMessage({
    startDate: '2026-12-07',
    endDate: '2026-12-13',
    students: [{
      name: 'Ali',
      group: 'Matematika',
      attended: 2,
      absent: 1,
      excused: 0,
    }],
    tests: [{ student: 'Ali', title: 'Algebra', score: 8, maxScore: 10 }],
  });

  assert.match(message, /Ali \(Matematika\): keldi 2, kelmadi 1, sababli 0/);
  assert.match(message, /Ali — Algebra: 8\/10/);
});
