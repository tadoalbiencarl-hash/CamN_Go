const test = require('node:test'), assert = require('node:assert/strict');
const D = require('../shared/js/dates.js'), P = require('../shared/js/pricing.js'), F = require('../shared/internal/fees.js');
test('no override: behaviour identical to before', () => {
  assert.equal(P.rentalCost(3), 1050); assert.equal(P.rentalCost(4), 1200); assert.equal(P.rentalCost(3, undefined), 1050); assert.equal(P.dailyRate(4, null), 300);
  assert.equal(F.extensionFee(2).fee, 1000); assert.equal(F.overdueFee(3), 3000); assert.equal(F.totalOwed({ rentalDays: 3, extensionDays: 2, overdueDays: 1 }).total, 3050);
});
test('rate override changes price and threshold, defaults untouched', () => {
  const r = { shortRate: 400, longRate: 250, longFromDays: 3 };
  assert.equal(P.rentalCost(2, r), 800); assert.equal(P.rentalCost(3, r), 750);
  assert.equal(P.costForRange(D.parseISO('2026-12-14'), D.parseISO('2026-12-16'), r), 750); assert.equal(P.rentalCost(3), 1050);
});
test('rules override changes extension and overdue fees and the limit, defaults untouched', () => {
  const k = { extensionFeePerDay: 600, maxExtensionDays: 1, overdueFeePerDay: 2000 };
  assert.equal(F.extensionFee(1, k).fee, 600); assert.equal(F.extensionFee(2, k).allowed, false); assert.equal(F.overdueFee(2, k), 4000);
  assert.equal(F.totalOwed({ rentalDays: 4, extensionDays: 1, overdueDays: 1 }, k, { shortRate: 350, longRate: 300, longFromDays: 4 }).total, 1200 + 600 + 2000);
  assert.equal(F.extensionFee(2).allowed, true);
});
test('public pricing module still exposes only the three advertised rate keys', () => assert.deepEqual(Object.keys(P.RATES).sort(), ['longFromDays', 'longRate', 'shortRate']));
