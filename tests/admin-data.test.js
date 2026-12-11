const test = require('node:test'), assert = require('node:assert/strict');
const sample = require('../admin/js/data/sample-data.js'), { createService } = require('../admin/js/data/data-service.js');
const lifecycles = require('../shared/internal/lifecycles.js'), D = require('../shared/js/dates.js');
const TODAY = new Date(2026, 10, 22), data = sample.build(TODAY), svc = () => createService({ sample: true, today: TODAY });
const ids = (a) => new Set(a.map((x) => x.id));

test('sample data is clearly fictional and holds no ID details', () => {
  data.customers.forEach((c) => { assert.match(c.name, / Sample$/); assert.match(c.email, /@example\.test$/); assert.match(c.phone, /^0900-000-\d{4}$/); assert.match(c.address, /^Sample address/); });
  const all = JSON.stringify(data);
  assert.doesNotMatch(all, /"(idNumber|idImage|idPhoto|photo|password|token|secret|apiKey)"/i); assert.doesNotMatch(all, /@(?!example\.test)[a-z0-9.-]+\.[a-z]{2,}/i);
  data.payments.forEach((p) => { assert.match(p.receipt, /^SAMPLE-RC-/); assert.equal(p.method, 'cash'); }); data.units.forEach((u) => assert.match(u.serial, /^SAMPLE-/));
});
test('records are interconnected: every reference resolves and ids are unique', () => {
  const C = ids(data.customers), U = ids(data.units), A = ids(data.applications), V = ids(data.reservations), R = ids(data.rentals);
  for (const [name, rows] of Object.entries({ customers: data.customers, units: data.units, applications: data.applications, reservations: data.reservations, rentals: data.rentals, charges: data.charges, payments: data.payments, extensions: data.extensions })) assert.equal(ids(rows).size, rows.length, name + ' ids unique');
  data.applications.forEach((a) => { assert.ok(C.has(a.customerId), a.id); assert.ok(a.reservationId === null || V.has(a.reservationId), a.id); });
  data.reservations.forEach((v) => { assert.ok(C.has(v.customerId) && A.has(v.applicationId), v.id); assert.ok(v.unitId === null || U.has(v.unitId), v.id); assert.ok(v.rentalId === null || R.has(v.rentalId), v.id); });
  data.rentals.forEach((r) => { assert.ok(C.has(r.customerId) && U.has(r.unitId), r.id); assert.ok(r.reservationId === null || V.has(r.reservationId), r.id); });
  [...data.charges, ...data.payments, ...data.extensions].forEach((x) => assert.ok(R.has(x.rentalId), x.id));
  data.applications.filter((a) => a.reservationId).forEach((a) => assert.equal(data.reservations.find((v) => v.id === a.reservationId).applicationId, a.id, 'application <-> reservation agree'));
  data.reservations.filter((v) => v.rentalId).forEach((v) => { const r = data.rentals.find((x) => x.id === v.rentalId); assert.equal(r.reservationId, v.id); assert.equal(r.unitId, v.unitId); assert.equal(r.customerId, v.customerId); });
});
test('statuses agree across records and follow the lifecycle vocabulary', () => {
  for (const [entity, rows] of [['application', data.applications], ['reservation', data.reservations], ['rental', data.rentals], ['unit', data.units]]) rows.forEach((x) => assert.ok(lifecycles.TRANSITIONS[entity][x.status], entity + ' ' + x.id + ' ' + x.status));
  const out = data.rentals.filter((r) => r.status === 'active').map((r) => r.unitId), insp = data.rentals.filter((r) => r.status === 'returned' && !r.inspectionComplete).map((r) => r.unitId);
  data.units.forEach((u) => {
    assert.equal(u.status === 'rented', out.includes(u.id), u.id + ' rented <=> has an active rental'); assert.equal(u.status === 'returned_inspection_pending', insp.includes(u.id), u.id + ' inspection');
    if (u.status === 'reserved') assert.ok(data.reservations.some((v) => v.unitId === u.id && v.status === 'confirmed'), u.id + ' reserved has a confirmed reservation');
  });
  data.rentals.filter((r) => r.status === 'active').forEach((r) => assert.ok(data.payments.some((p) => p.rentalId === r.id), r.id + ' active only after a cash payment'));
});
test('every service method returns a Promise; results are copies', async () => {
  const s = svc();
  for (const m of ['getRules', 'resetRules', 'getDashboardSummary', 'getTodaySchedule', 'listUnitAvailability', 'listCustomers', 'listApplications', 'listUnits', 'listReservations', 'listRentals', 'listCharges', 'listPayments']) assert.ok(s[m]() instanceof Promise, m);
  assert.ok(s.setRules({}) instanceof Promise && s.quote('2026-11-22', '2026-11-23') instanceof Promise && s.getRental('R-1001') instanceof Promise && s.getCustomer('C-001') instanceof Promise);
  assert.deepEqual({ ...s.meta }, { source: 'sample', fictional: true, persistence: 'memory' });
  const u = await s.listUnits(); u[0].status = 'retired'; assert.equal((await s.listUnits())[0].status, 'rented');
  await assert.rejects(s.getRental('nope'), /not found/); await assert.rejects(s.getCustomer('nope'), /not found/); await assert.rejects(s.getAvailability('2026-11-25', '2026-11-24'), /real dates/);
});
test('dashboard statistics for the fixed sample date', async () => {
  const d = await svc().getDashboardSummary();
  assert.deepEqual([d.applicationsAwaitingReview, d.applicationsNeedingInfo, d.pickupsToday, d.returnsDueToday, d.activeRentals, d.overdueRentals, d.inspectionsPending], [2, 1, 1, 1, 2, 1, 1]);
  assert.equal(d.overdueFeesAccrued, 1000); assert.equal(d.outstandingBalance, 2000, 'R-1002: 1200 + 1000 + 1000 charged, 1200 paid');
  assert.equal(d.unitsAvailableNow, 1); assert.equal(d.unitsTotal, 6); assert.deepEqual(d.unitsByStatus, { rented: 2, returned_inspection_pending: 1, available: 1, reserved: 1, under_maintenance: 1 });
  assert.equal(d.cashThisMonth, data.payments.filter((p) => p.date.startsWith('2026-11')).reduce((s, p) => s + p.amount, 0));
  assert.deepEqual(d.estimates, { upcomingReservations: 4, upcomingReservationsQuote: 3850, pendingExtensionRequests: 1, pendingExtensionQuote: 500, pendingExtensionNeedsReview: 0, overdueFeeNextDay: 1000 });
});
test("today's schedule lists pickups, returns due, and inspections", async () => {
  const s = await svc().getTodaySchedule(); assert.deepEqual(s.map((r) => r.kind + ':' + r.ref).sort(), ['inspection:R-1003', 'pickup:V-2003', 'return:R-1001']);
});
test('rentals: totals come from recorded charges and payments; overdue is derived', async () => {
  const r = await svc().getRental('R-1002');
  assert.equal(r.deadline, '2026-11-21'); assert.equal(r.overdueDays, 1); assert.equal(r.displayStatus, 'overdue'); assert.equal(r.extensionDays, 2);
  assert.deepEqual([r.charged, r.paid, r.balance, r.overdueFees], [3200, 1200, 2000, 1000]); assert.deepEqual(r.charges.map((c) => c.kind).sort(), ['extension', 'overdue', 'rental']);
  const ok = await svc().getRental('R-1001'); assert.deepEqual([ok.balance, ok.overdue, ok.extensionDays, ok.deadline], [0, false, 0, '2026-11-22']);
  assert.equal((await svc().listRentals({ overdue: true })).length, 1);
});
test('customer history is derived from linked records', async () => {
  const c = await svc().getCustomer('C-002'); assert.equal(c.applications.length, 1); assert.ok(c.rentals.some((r) => r.id === 'R-1002') && c.rentals.every((r) => r.customerId === 'C-002'), 'history includes older closed rentals'); assert.equal(c.balance, 2000, 'only R-1002 is unsettled');
});
test('changing rules updates quotes and estimates but never recorded charges or payments', async () => {
  const s = svc(), before = { ch: await s.listCharges(), pay: await s.listPayments(), sum: await s.getDashboardSummary(), r: await s.listRentals() };
  const frozen = (d) => [d.outstandingBalance, d.overdueFeesAccrued, d.cashThisMonth].join();
  for (const [patch, check] of [[{ shortRate: 400 }, (d) => assert.equal(d.estimates.upcomingReservationsQuote, 4400)], [{ extensionFeePerDay: 600 }, (d) => assert.equal(d.estimates.pendingExtensionQuote, 600)],
    [{ maxExtensionDays: 0 }, (d) => { assert.equal(d.estimates.pendingExtensionQuote, 0); assert.equal(d.estimates.pendingExtensionNeedsReview, 1); }], [{ overdueFeePerDay: 2000 }, (d) => assert.equal(d.estimates.overdueFeeNextDay, 2000)],
    [{ longFromDays: 3, longRate: 250 }, (d) => assert.equal(d.estimates.upcomingReservationsQuote, 3 * 3 * 250 + 2 * 350)]]) {
    const r = await s.setRules(patch); assert.ok(r.ok); const d = await s.getDashboardSummary(); check(d); assert.equal(frozen(d), frozen(before.sum), JSON.stringify(patch));
    assert.deepEqual(await s.listCharges(), before.ch); assert.deepEqual(await s.listPayments(), before.pay); assert.deepEqual(await s.listRentals(), before.r); await s.resetRules();
  }
});
test('reset restores defaults; invalid values are rejected without changing anything', async () => {
  const s = svc(); await s.setRules({ overdueFeePerDay: 2500, shortRate: 500 }); assert.deepEqual((await s.getRules()).changed.sort(), ['overdueFeePerDay', 'shortRate']);
  assert.equal((await s.getDashboardSummary()).rulesChanged.length, 2); await s.resetRules(); assert.deepEqual((await s.getRules()).changed, []); assert.equal((await s.getDashboardSummary()).estimates.overdueFeeNextDay, 1000);
  for (const bad of [-1, 1.5, NaN, 'abc', null, 1e9]) { const r = await s.setRules({ overdueFeePerDay: bad }); assert.equal(r.ok, false, String(bad)); assert.ok(r.errors.overdueFeePerDay); }
  assert.equal((await s.setRules({ longFromDays: 1 })).ok, false); assert.equal((await s.setRules({ nonsense: 1 })).errors.nonsense, 'Unknown setting.'); assert.deepEqual((await s.getRules()).changed, []);
  const a = svc(), b = svc(); await a.setRules({ overdueFeePerDay: 5000 }); assert.equal((await b.getDashboardSummary()).estimates.overdueFeeNextDay, 1000, 'rules are per service instance');
});
test('quote uses the current rules and uses inclusive day counting', async () => {
  const s = svc(); assert.deepEqual(await s.quote('2026-11-24', '2026-11-26'), { ok: true, days: 3, dailyRate: 350, total: 1050 });
  assert.equal((await s.quote('2026-11-24', '2026-11-24')).total, 350); assert.equal((await s.quote('2026-11-24', '2026-11-27')).total, 1200);
  await s.setRules({ shortRate: 400 }); assert.equal((await s.quote('2026-11-24', '2026-11-26')).total, 1200); assert.equal((await s.quote('2026-11-26', '2026-11-24')).ok, false); assert.equal((await s.quote('x', 'y')).ok, false);
});
test('availability: conflicts with reservations, active/overdue rentals, inspection and unbookable units', async () => {
  const s = svc(), free = async (a, b) => (await s.getAvailability(a, b)).filter((u) => u.available).map((u) => u.unitId);
  assert.deepEqual(await free('2026-11-23', '2026-11-25'), ['CAM-001', 'CAM-003'], 'CAM-004/005 reserved, CAM-002 overdue (still out), CAM-006 maintenance');
  assert.deepEqual(await free('2026-11-26', '2026-11-27'), ['CAM-001', 'CAM-003', 'CAM-004', 'CAM-005']);
  assert.deepEqual(await free('2026-11-22', '2026-11-22'), ['CAM-004'], 'today: CAM-001 due back today, CAM-003 awaiting inspection');
  const c = (await s.getAvailability('2026-11-23', '2026-11-23')).find((u) => u.unitId === 'CAM-004').conflicts; assert.equal(c[0].ref, 'V-2001');
  const ua = await s.listUnitAvailability(), u = (id) => ua.find((x) => x.id === id);
  assert.equal(u('CAM-004').availableNow, true); assert.equal(u('CAM-004').nextBooking.ref, 'V-2001'); assert.equal(u('CAM-005').availableNow, false); assert.equal(u('CAM-002').overdue, true); assert.equal(u('CAM-002').busyUntil, null); assert.equal(u('CAM-006').availableNow, false);
});
test('relative dates: the same sample stays consistent on another day', async () => {
  const d2 = await createService({ sample: true, today: new Date(2027, 2, 3) }).getDashboardSummary(); assert.deepEqual([d2.pickupsToday, d2.returnsDueToday, d2.overdueRentals, d2.outstandingBalance], [1, 1, 1, 2000]);
});
