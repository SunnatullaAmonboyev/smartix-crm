function shouldSendCyclePaymentReminder({
  remainingLessons,
  paymentConfirmed,
  currentCycle,
  remindedCycle,
}) {
  const remaining = Number(remainingLessons);
  const cycle = Number(currentCycle);
  return [1, 2].includes(remaining)
    && !paymentConfirmed
    && Number.isInteger(cycle)
    && cycle > 0
    && Number(remindedCycle) !== cycle;
}

module.exports = { shouldSendCyclePaymentReminder };
