function tashkentDate(timestamp) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tashkent' }).format(new Date(timestamp));
}

function buildDashboardMetrics({ transactions, payments, selectedMonth, monthKeys }) {
  const recordedPaymentIds = new Set(
    transactions.map((transaction) => transaction.payment_id).filter(Boolean),
  );
  const legacyPaymentKeys = new Set(
    transactions
      .filter((transaction) =>
        transaction.type === 'income' && transaction.category === 'O‘quvchi to‘lovi',
      )
      .map((transaction) => JSON.stringify([
        transaction.description,
        Number(transaction.amount),
        transaction.payment_method,
      ])),
  );
  const paymentTransactions = payments
    .filter((payment) => {
      if (recordedPaymentIds.has(payment.id)) return false;
      const description = `${payment.students?.full_name || ''} — ${payment.groups?.name || ''} (${payment.cycle_number}-sikl)`;
      const paymentMethod = payment.payment_method === 'cash' ? 'cash' : 'card';
      return !legacyPaymentKeys.has(JSON.stringify([
        description,
        Number(payment.amount),
        paymentMethod,
      ]));
    })
    .map((payment) => ({
      id: `payment-${payment.id}`,
      type: 'income',
      scope: 'center',
      category: 'O‘quvchi to‘lovi',
      amount: Number(payment.amount || 0),
      payment_method: payment.payment_method,
      description: [payment.students?.full_name, payment.groups?.name].filter(Boolean).join(' — ') || null,
      transaction_date: tashkentDate(payment.confirmed_at || payment.paid_at),
      created_at: payment.confirmed_at || payment.paid_at,
      payment_id: payment.id,
    }));

  const operations = [...transactions, ...paymentTransactions];
  const monthlyTrend = monthKeys.map((month) => ({
    month,
    income: 0,
    expenses: 0,
  }));
  const trendByMonth = new Map(monthlyTrend.map((month) => [month.month, month]));
  let income = 0;
  let expenses = 0;

  for (const operation of operations) {
    const amount = Number(operation.amount || 0);
    const operationMonth = String(operation.transaction_date || '').slice(0, 7);
    const trend = trendByMonth.get(operationMonth);

    if (operation.type === 'income') {
      if (trend) trend.income += amount;
      if (operationMonth === selectedMonth) income += amount;
    } else if (operation.type === 'expense') {
      if (trend) trend.expenses += amount;
      if (operationMonth === selectedMonth) expenses += amount;
    }
  }

  const recentTransactions = operations
    .filter((operation) => String(operation.transaction_date || '').startsWith(`${selectedMonth}-`))
    .sort((left, right) => {
      const dateDifference = new Date(right.created_at || right.transaction_date) -
        new Date(left.created_at || left.transaction_date);
      return dateDifference || String(right.id).localeCompare(String(left.id));
    })
    .slice(0, 10);

  return {
    income,
    expenses,
    netProfit: income - expenses,
    monthlyTrend,
    recentTransactions,
  };
}

module.exports = { buildDashboardMetrics };
