const test = require('node:test');
const assert = require('node:assert/strict');
const { buildDashboardMetrics } = require('../src/utils/dashboardMetrics');

test('aggregates income and expenses without counting linked payments twice', () => {
  const metrics = buildDashboardMetrics({
    selectedMonth: '2026-12',
    monthKeys: ['2026-11', '2026-12'],
    transactions: [
      {
        id: 'income-1',
        payment_id: 'payment-1',
        type: 'income',
        amount: 100,
        transaction_date: '2026-12-03',
        created_at: '2026-12-03T08:00:00.000Z',
      },
      {
        id: 'expense-1',
        payment_id: null,
        type: 'expense',
        scope: 'personal',
        amount: 25,
        transaction_date: '2026-12-04',
        created_at: '2026-12-04T08:00:00.000Z',
      },
      {
        id: 'old-income',
        payment_id: null,
        type: 'income',
        amount: 40,
        transaction_date: '2026-11-18',
        created_at: '2026-11-18T08:00:00.000Z',
      },
    ],
    payments: [
      { id: 'payment-1', amount: 100, paid_at: '2026-12-03T08:00:00.000Z' },
      { id: 'payment-2', amount: 50, paid_at: '2026-12-05T08:00:00.000Z' },
    ],
  });

  assert.equal(metrics.income, 150);
  assert.equal(metrics.expenses, 25);
  assert.equal(metrics.netProfit, 125);
  assert.equal(metrics.monthlyTrend[0].income, 40);
  assert.equal(metrics.monthlyTrend[1].income, 150);
  assert.equal(metrics.recentTransactions.length, 3);
  assert.equal(metrics.recentTransactions[0].id, 'payment-payment-2');
});

test('does not duplicate a legacy confirmed payment already posted to transactions', () => {
  const metrics = buildDashboardMetrics({
    selectedMonth: '2026-12',
    monthKeys: ['2026-12'],
    transactions: [{
      id: 'legacy-payment-income',
      payment_id: null,
      type: 'income',
      category: 'O‘quvchi to‘lovi',
      amount: 125000,
      payment_method: 'card',
      description: 'Aziza Karimova — Matematika (2-sikl)',
      transaction_date: '2026-12-10',
      created_at: '2026-12-10T09:00:00.000Z',
    }],
    payments: [{
      id: 'confirmed-payment',
      amount: 125000,
      cycle_number: 2,
      payment_method: 'transfer',
      confirmed_at: '2026-12-10T09:00:00.000Z',
      students: { full_name: 'Aziza Karimova' },
      groups: { name: 'Matematika' },
    }],
  });

  assert.equal(metrics.income, 125000);
  assert.equal(metrics.recentTransactions.length, 1);
});
