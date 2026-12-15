const test = require('node:test');
const assert = require('node:assert/strict');
const { shouldSendCyclePaymentReminder } = require('../src/utils/reminderRules');

test('payment reminder is due once per cycle at one or two lessons remaining', () => {
  const common = { paymentConfirmed: false, currentCycle: 3, remindedCycle: 2 };
  assert.equal(shouldSendCyclePaymentReminder({ ...common, remainingLessons: 2 }), true);
  assert.equal(shouldSendCyclePaymentReminder({ ...common, remainingLessons: 1 }), true);
  assert.equal(shouldSendCyclePaymentReminder({ ...common, remainingLessons: 3 }), false);
  assert.equal(shouldSendCyclePaymentReminder({ ...common, remainingLessons: 1, remindedCycle: 3 }), false);
  assert.equal(shouldSendCyclePaymentReminder({ ...common, remainingLessons: 1, paymentConfirmed: true }), false);
});
