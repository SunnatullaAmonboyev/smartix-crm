const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeAnswerKey, parseTestDuration } = require('../src/utils/testWizard');

test('answer keys accept plain and numbered formats', () => {
  assert.equal(normalizeAnswerKey('abcd'), 'ABCD');
  assert.equal(normalizeAnswerKey('1a2b3c'), 'ABC');
  assert.equal(normalizeAnswerKey('1a3b'), null);
  assert.equal(normalizeAnswerKey('1a2x'), null);
});

test('test durations are bounded positive whole minutes', () => {
  assert.equal(parseTestDuration('30'), 30);
  assert.equal(parseTestDuration('0'), null);
  assert.equal(parseTestDuration('30.5'), null);
  assert.equal(parseTestDuration('1441'), null);
});
