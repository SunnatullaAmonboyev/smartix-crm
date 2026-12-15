const test = require('node:test');
const assert = require('node:assert/strict');
const { parseTashkentDateTime, isTestAvailable } = require('../src/utils/testSchedule');

test('parses valid local Tashkent date-time as UTC', () => {
  assert.equal(
    parseTashkentDateTime('2026-12-15T10:30'),
    '2026-12-15T05:30:00.000Z',
  );
});

test('rejects invalid local calendar dates and times', () => {
  assert.equal(parseTashkentDateTime('2026-02-30T10:30'), null);
  assert.equal(parseTashkentDateTime('2026-12-15T24:00'), null);
  assert.equal(parseTashkentDateTime('not-a-date'), null);
});

test('test availability includes its start and excludes its end', () => {
  const test = {
    status: 'active',
    results_published: false,
    starts_at: '2026-12-15T05:00:00.000Z',
    ends_at: '2026-12-15T06:00:00.000Z',
  };

  assert.equal(isTestAvailable(test, Date.parse(test.starts_at)), true);
  assert.equal(isTestAvailable(test, Date.parse(test.ends_at)), false);
  assert.equal(isTestAvailable({ ...test, status: 'finished' }, Date.parse(test.starts_at)), false);
  assert.equal(isTestAvailable({ ...test, results_published: true }, Date.parse(test.starts_at)), false);
});
