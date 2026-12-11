// AUTOMATED (Node, no browser): validated write operations, business rules, persistence adapter, clean start.
// All people, emails and numbers are fictional.
const test = require('node:test'), assert = require('node:assert/strict');
const D = require('../shared/js/dates.js');
const { createService, FIELDS } = require('../admin/js/data/data-service.js');
const { createSessionStore, KEY } = require('../admin/js/data/store.js');
const TODAY = new Date(2026, 10, 22), day = (n) => D.toISO(D.addDays(TODAY, n));
const fresh = (o) => createService(Object.assign({ today: TODAY }, o));
const CUST = { name: 'Test Person', phone: '0900-000-0001', email: 'test.person@example.test', address: 'Sample address 1', notes: '' };
const UNIT = { modelId: 'canon-sx740', serial: 'TEST-0001', note: '' };
async function seed(s, o) {                      // one customer, N units, one approved application
  o = Object.assign({ units: 1, pickup: day(2), ret: day(4) }, o);
  const c = (await s.createCustomer(CUST)).record; const us = [];
  for (let i = 0; i < o.units; i++) us.push((await s.createUnit({ ...UNIT, serial: 'TEST-000' + (i + 1) })).record);
  const a = (await s.createApplication({ customerId: c.id, modelId: 'canon-sx740', pickup: o.pickup, ret: o.ret, idType: 'Sample ID', notes: '' })).record;
  await s.startReview(a.id); await s.decideApplication(a.id, { decision: 'approved', idVerified: true, note: '' });
  return { c, us, a };
}

test('clean start: every record list is empty, all statistics are zero, default rules are kept', async () => {
  const s = fresh(), sum = await s.getDashboardSummary();
  for (const m of ['listCustomers', 'listApplications', 'listUnits', 'listReservations', 'listRentals', 'listPayments', 'listCharges', 'getTodaySchedule', 'listUnitAvailability']) assert.deepEqual(await s[m](), [], m);
  for (const k of ['applicationsAwaitingReview', 'pickupsToday', 'returnsDueToday', 'activeRentals', 'overdueRentals', 'cashThisMonth', 'outstandingBalance', 'unitsTotal', 'customersTotal']) assert.equal(sum[k], 0, k);
  assert.equal(sum.sample, false); assert.equal(s.meta.source, 'entered');
  const r = await s.getRules(); assert.deepEqual(r.rates, { shortRate: 350, longRate: 300, longFromDays: 4 }); assert.equal(r.rules.extensionFeePerDay, 500); assert.equal(r.rules.overdueFeePerDay, 1000); assert.deepEqual(r.changed, []);
  assert.equal((await s.listCameraModels()).length, 1);
});
test('the fictional dataset is kept separately and only used when asked for', async () => {
  const s = fresh({ sample: true }); assert.equal(s.meta.source, 'sample'); assert.ok((await s.listCustomers()).length > 0);
  assert.ok((await s.listCustomers()).every((c) => /Sample$/.test(c.name) && /@example\.test$/.test(c.email) && /^0900-000-/.test(c.phone)));
});

test('customers: create, validate, reject duplicates, edit, copy-safe, unknown id rejects', async () => {
  const s = fresh(), a = await s.createCustomer(CUST); assert.equal(a.ok, true); assert.equal(a.record.id, 'C-001'); assert.equal(a.record.createdAt, '2026-11-22');
  assert.equal((await s.createCustomer({ ...CUST, name: 'Second Person', phone: '0900-000-0002', email: '' })).record.id, 'C-002');
  const bad = await s.createCustomer({ name: '', phone: '123', email: 'nope' }); assert.equal(bad.ok, false); assert.deepEqual(Object.keys(bad.errors).sort(), ['email', 'name', 'phone']);
  const dup = await s.createCustomer({ ...CUST, name: 'Other', phone: '09000000001', email: 'TEST.PERSON@example.test' }); assert.match(dup.errors.phone, /C-001/); assert.match(dup.errors.email, /C-001/);   // same number with different formatting, email case-insensitive
  assert.equal((await s.createCustomer({ ...CUST, phone: '+639000000009', email: '' })).ok, true);                 // +63 format accepted
  const up = await s.updateCustomer('C-001', { ...CUST, name: 'Renamed Person' }); assert.equal(up.ok, true); assert.equal((await s.getCustomer('C-001')).name, 'Renamed Person');
  assert.equal((await s.updateCustomer('C-002', { ...CUST, name: 'X Person' })).ok, false);                        // C-002 cannot take C-001's number
  assert.equal((await s.updateCustomer('C-001', { ...CUST })).ok, true);                                           // own number is not a duplicate
  await assert.rejects(s.updateCustomer('C-999', CUST), /not found/);
  const list = await s.listCustomers(); list[0].name = 'tampered'; assert.notEqual((await s.listCustomers())[0].name, 'tampered');
  assert.equal((await s.listCustomers({ q: 'second person' })).length, 1);
});

test('units: register, unique serial, edit, new units start available', async () => {
  const s = fresh(), u = await s.createUnit(UNIT); assert.equal(u.record.id, 'CAM-001'); assert.equal(u.record.status, 'available');
  assert.match((await s.createUnit({ ...UNIT, serial: 'test-0001' })).errors.serial, /CAM-001/);
  assert.equal((await s.createUnit({ ...UNIT, modelId: 'unknown' })).errors.modelId, 'Choose a camera model.');
  assert.equal((await s.createUnit({ modelId: 'canon-sx740', serial: '' })).ok, false);
  assert.equal((await s.updateUnit('CAM-001', { ...UNIT, note: 'Fresh battery' })).record.note, 'Fresh battery');
  await assert.rejects(s.updateUnit('CAM-404', UNIT), /not found/);
  assert.deepEqual((await s.listUnitAvailability()).map((x) => [x.id, x.availableNow]), [['CAM-001', true]]);
});
test('unit status: lifecycle rules, automatic states refused, bookings block taking a unit out of service', async () => {
  const s = fresh(), { us, a } = await seed(s);
  assert.equal((await s.setUnitStatus(us[0].id, { status: 'reserved' })).errors._form, 'That status is set automatically by reservations and rentals.');
  await s.createReservation({ applicationId: a.id, start: day(2), end: day(4), unitId: us[0].id });
  assert.match((await s.setUnitStatus(us[0].id, { status: 'under_maintenance' })).errors._form, /has bookings \(V-001\)/);
  await s.cancelReservation('V-001');
  assert.equal((await s.setUnitStatus(us[0].id, { status: 'under_maintenance', note: 'Lens cleaning' })).ok, true);
  assert.equal((await s.setUnitStatus(us[0].id, { status: 'available' })).ok, true);
  await s.setUnitStatus(us[0].id, { status: 'retired' }); assert.match((await s.setUnitStatus(us[0].id, { status: 'available' })).errors._form, /retired unit cannot/);   // retired is final
  const sm = fresh({ sample: true });                                                                              // CAM-003 returned, inspection pending
  assert.match((await sm.setUnitStatus('CAM-003', { status: 'available' })).errors._form, /inspection is complete/);
  assert.equal((await sm.setUnitStatus('CAM-003', { status: 'available', inspectionComplete: true })).ok, true);
  assert.equal((await sm.getDashboardSummary()).inspectionsPending, 0);                                            // the linked rental no longer waits for inspection
});

test('applications: validated creation, source marked admin_manual, starts submitted', async () => {
  const s = fresh(), c = (await s.createCustomer(CUST)).record, base = { customerId: c.id, modelId: 'canon-sx740', pickup: day(1), ret: day(3), idType: '', notes: '' };
  const ok = await s.createApplication(base); assert.equal(ok.record.id, 'A-001'); assert.deepEqual([ok.record.status, ok.record.idStatus, ok.record.source, ok.record.reservationId], ['submitted', 'awaiting_review', 'admin_manual', null]);
  assert.equal((await s.createApplication({ ...base, customerId: 'C-404' })).errors.customerId, 'Choose an existing customer.');
  assert.equal((await s.createApplication({ ...base, pickup: day(-1), ret: day(1) })).errors.pickup, 'Pickup cannot be in the past.');
  assert.match((await s.createApplication({ ...base, ret: day(0) })).errors.ret, /cannot be before/);
  assert.equal((await s.createApplication({ ...base, pickup: '2026-02-30' })).ok, false);                          // not a real date
  assert.equal((await s.createApplication({ ...base, pickup: day(0), ret: day(0) })).ok, true);                    // same-day rental is allowed (inclusive days)
});
test('application review follows the lifecycle; approval needs a manual ID check; decisions need reasons', async () => {
  const s = fresh(), c = (await s.createCustomer(CUST)).record, mk = async () => (await s.createApplication({ customerId: c.id, modelId: 'canon-sx740', pickup: day(1), ret: day(2) })).record.id;
  const a = await mk();
  assert.match((await s.decideApplication(a, { decision: 'approved', idVerified: true })).errors._form, /submitted and cannot be changed to approved/);   // review must start first
  assert.equal((await s.startReview(a)).ok, true); assert.match((await s.startReview(a)).errors._form, /under review and cannot/);
  assert.match((await s.decideApplication(a, { decision: 'approved', idVerified: false })).errors.idVerified, /Check the customer/);
  assert.match((await s.decideApplication(a, { decision: 'rejected', idVerified: false, note: '' })).errors.note, /short note/);
  assert.equal((await s.decideApplication(a, { decision: '', idVerified: false })).errors.decision, 'Choose decision.');
  const nf = await s.decideApplication(a, { decision: 'needs_info', note: 'Photo was blurry' }); assert.deepEqual([nf.record.status, nf.record.idStatus, nf.record.decisionNote], ['needs_info', 'more_info', 'Photo was blurry']);
  assert.equal((await s.startReview(a)).ok, true);                                                                  // resume review
  const ap = await s.decideApplication(a, { decision: 'approved', idVerified: true }); assert.deepEqual([ap.record.status, ap.record.idStatus, ap.record.decidedOn, ap.record.reservationId], ['approved', 'verified', '2026-11-22', null]);   // approval reserves nothing
  assert.match((await s.decideApplication(a, { decision: 'rejected', note: 'x' })).errors._form, /approved and cannot/);                         // final
  const r = await mk(); await s.startReview(r); assert.equal((await s.decideApplication(r, { decision: 'rejected', note: 'Details did not match' })).record.status, 'rejected');
  await assert.rejects(s.startReview('A-404'), /not found/);
});

test('reservations: only approved applications; one live reservation each; pending with a price snapshot', async () => {
  const s = fresh(), { a, us } = await seed(s, { units: 2 });
  const sub = (await s.createApplication({ customerId: 'C-001', modelId: 'canon-sx740', pickup: day(2), ret: day(3) })).record;
  assert.equal((await s.createReservation({ applicationId: sub.id, start: day(2), end: day(3), unitId: 'CAM-001' })).errors.applicationId, 'Only approved applications can be reserved.');
  assert.equal((await s.createReservation({ applicationId: 'A-404', start: day(2), end: day(3), unitId: 'CAM-001' })).errors.applicationId, 'Choose an existing application.');
  const r = await s.createReservation({ applicationId: a.id, start: day(2), end: day(4), unitId: 'CAM-001' });
  assert.deepEqual([r.record.id, r.record.status, r.record.customerId, r.record.quotedDays, r.record.quotedDailyRate, r.record.quotedTotal], ['V-001', 'pending', 'C-001', 3, 350, 1050]);
  assert.match((await s.createReservation({ applicationId: a.id, start: day(5), end: day(6), unitId: 'CAM-002' })).errors.applicationId, /already has reservation V-001/);
  assert.equal((await s.listApplications()).find((x) => x.id === a.id).reservationId, 'V-001');
  assert.equal((await s.createReservation({ applicationId: a.id, start: day(-1), end: day(1), unitId: 'CAM-002' })).ok, false);
  await s.cancelReservation('V-001');                                                                               // a cancelled reservation frees the application
  assert.equal((await s.createReservation({ applicationId: a.id, start: day(5), end: day(8), unitId: 'CAM-002' })).record.quotedTotal, 1200);   // 4 days -> long rate for ALL days
});
test('reservations prevent double-booking (inclusive overlap), also for pending, and respect unit status', async () => {
  const s = fresh(), { a } = await seed(s, { units: 2 });
  const second = (await s.createApplication({ customerId: 'C-001', modelId: 'canon-sx740', pickup: day(4), ret: day(6) })).record; await s.startReview(second.id); await s.decideApplication(second.id, { decision: 'approved', idVerified: true });
  await s.createReservation({ applicationId: a.id, start: day(2), end: day(4), unitId: 'CAM-001' });
  const touch = await s.createReservation({ applicationId: second.id, start: day(4), end: day(6), unitId: 'CAM-001' });                 // starts on the other's last day
  assert.match(touch.errors.unitId, /CAM-001 is already committed \(V-001, 2026-11-24 to 2026-11-26\)/); assert.equal((await s.listReservations()).length, 1);
  assert.equal((await s.createReservation({ applicationId: second.id, start: day(5), end: day(6), unitId: 'CAM-001' })).ok, true);  // day after the last day is free
  assert.equal((await s.createReservation({ applicationId: second.id, start: day(4), end: day(6), unitId: 'CAM-002' })).errors.applicationId.includes('already has'), true);
  await s.setUnitStatus('CAM-002', { status: 'damaged' }); const t = fresh(); await seed(t, { units: 2 }); await t.setUnitStatus('CAM-002', { status: 'damaged' });
  assert.match((await t.createReservation({ applicationId: 'A-001', start: day(2), end: day(4), unitId: 'CAM-002' })).errors.unitId, /damaged and cannot be booked/);
  const av = await s.getAvailability(day(2), day(4)); assert.deepEqual(av.map((u) => [u.unitId, u.available]), [['CAM-001', false], ['CAM-002', false]]);
  const excl = await s.getAvailability(day(2), day(4), { exceptReservationId: 'V-001' }); assert.equal(excl[0].available, true);
});
test('reservation confirm / cancel / no-show / edit follow the lifecycle and re-check availability', async () => {
  const s = fresh(), { a } = await seed(s, { units: 2 });
  await s.createReservation({ applicationId: a.id, start: day(2), end: day(4), unitId: 'CAM-001' });
  assert.equal((await s.confirmReservation('V-001')).record.status, 'confirmed'); assert.match((await s.confirmReservation('V-001')).errors._form, /confirmed and cannot/);
  assert.match((await s.updateReservation('V-001', { start: day(2), end: day(4), unitId: 'CAM-002' })).errors._form, /Only pending reservations can be edited/);
  assert.equal((await s.markNoShow('V-001')).record.status, 'no_show'); assert.equal((await s.getAvailability(day(2), day(4)))[0].available, true);   // no-show frees the unit
  assert.match((await s.cancelReservation('V-001')).errors._form, /no-show and cannot/);
  // edit a pending reservation: may keep its own slot, may move to another unit/dates, re-snapshots the price
  const b = await seed(fresh(), { units: 2 }); void b;
  const t = fresh(); const sd = await seed(t, { units: 2 }); await t.createReservation({ applicationId: sd.a.id, start: day(2), end: day(4), unitId: 'CAM-001' });
  assert.equal((await t.updateReservation('V-001', { start: day(2), end: day(5), unitId: 'CAM-001' })).record.quotedTotal, 1200);   // own slot is not a conflict; 4 days now
  const e = await t.updateReservation('V-001', { start: day(3), end: day(3), unitId: 'CAM-002' }); assert.deepEqual([e.record.unitId, e.record.quotedTotal], ['CAM-002', 350]);
  await assert.rejects(t.confirmReservation('V-404'), /not found/);
});
test('the agreed price never changes when prototype rules change; quotes do', async () => {
  const s = fresh(), { a } = await seed(s);
  await s.createReservation({ applicationId: a.id, start: day(2), end: day(4), unitId: 'CAM-001' });
  await s.setRules({ shortRate: 999 });
  assert.equal((await s.listReservations())[0].quotedTotal, 1050);                                                  // snapshot untouched
  assert.equal((await s.quote(day(2), day(4))).total, 2997);                                                        // new quotes follow the rules
  assert.equal((await s.getDashboardSummary()).estimates.upcomingReservationsQuote, 2997);                          // hypothetical estimate, clearly separate
});
test('dashboard reflects entered records automatically', async () => {
  const s = fresh(); let sum = await s.getDashboardSummary(); assert.equal(sum.applicationsAwaitingReview, 0);
  const c = (await s.createCustomer(CUST)).record; await s.createUnit(UNIT); await s.createUnit({ ...UNIT, serial: 'TEST-0002' });
  const a1 = (await s.createApplication({ customerId: c.id, modelId: 'canon-sx740', pickup: day(0), ret: day(1) })).record; await s.createApplication({ customerId: c.id, modelId: 'canon-sx740', pickup: day(3), ret: day(4) });
  sum = await s.getDashboardSummary(); assert.deepEqual([sum.customersTotal, sum.applicationsTotal, sum.applicationsAwaitingReview, sum.unitsTotal, sum.unitsAvailableNow], [1, 2, 2, 2, 2]);
  await s.startReview(a1.id); await s.decideApplication(a1.id, { decision: 'approved', idVerified: true });
  await s.createReservation({ applicationId: a1.id, start: day(0), end: day(1), unitId: 'CAM-001' }); await s.confirmReservation('V-001');
  sum = await s.getDashboardSummary(); assert.deepEqual([sum.applicationsAwaitingReview, sum.pickupsToday, sum.reservationsTotal, sum.estimates.upcomingReservations, sum.unitsAvailableNow], [1, 1, 1, 1, 1]);   // CAM-001 is committed today, so only CAM-002 is free
  assert.deepEqual((await s.getTodaySchedule()).map((r) => [r.kind, r.ref, r.unitId, r.customer]), [['pickup', 'V-001', 'CAM-001', 'Test Person']]);
  await s.setUnitStatus('CAM-002', { status: 'under_maintenance' }); assert.equal((await s.getDashboardSummary()).unitsAvailableNow, 0);
  assert.equal((await s.getDashboardSummary()).unitsByStatus.under_maintenance, 1);
});
test('writes do not touch recorded money: no rental, charge or payment is ever created by these operations', async () => {
  const s = fresh(), { a } = await seed(s); await s.createReservation({ applicationId: a.id, start: day(2), end: day(4), unitId: 'CAM-001' }); await s.confirmReservation('V-001');
  for (const m of ['listRentals', 'listCharges', 'listPayments']) assert.deepEqual(await s[m](), [], m); assert.equal((await s.getDashboardSummary()).cashThisMonth, 0);
});

test('persistence adapter: round trip, new service restores records, clearAll empties, bad data ignored, memory fallback', async () => {
  const mem = {}, fake = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } };
  const store = createSessionStore(() => fake); assert.equal(store.kind(), 'session');
  const s1 = fresh({ store }); await s1.createCustomer(CUST); await s1.createUnit(UNIT); assert.ok(mem[KEY]);
  const s2 = fresh({ store }); assert.deepEqual((await s2.listCustomers()).map((c) => c.id), ['C-001']); assert.equal((await s2.createCustomer({ ...CUST, phone: '0900-000-0002', email: '' })).record.id, 'C-002');   // ids continue
  assert.equal((await fresh({ store }).listCustomers()).length, 2);
  await s2.clearAll(); assert.equal(mem[KEY], undefined); assert.deepEqual(await s2.listCustomers(), []); assert.equal((await fresh({ store }).listCustomers()).length, 0);
  mem[KEY] = '{"customers":"not an array"}'; assert.deepEqual(await fresh({ store }).listCustomers(), []);        // malformed stored data is ignored
  mem[KEY] = '{not json'; assert.deepEqual(await fresh({ store }).listCustomers(), []);
  const none = createSessionStore(() => null); assert.equal(none.kind(), 'memory'); assert.equal(none.save({}), false); assert.equal(none.load(), null);
  const noStore = fresh(); assert.equal(noStore.meta.persistence, 'memory'); assert.equal(fresh({ store }).meta.persistence, 'session');
  const throwing = createSessionStore(() => ({ getItem() { throw new Error('x'); }, setItem() { throw new Error('quota'); }, removeItem() {} })); assert.equal(throwing.save({}), false); assert.equal(throwing.load(), null);
});
test('stored data holds only what was entered: no ID files or ID numbers have a place in any record', async () => {
  const s = fresh(); await seed(s); const all = JSON.stringify([await s.listCustomers(), await s.listApplications(), await s.listUnits()]);
  assert.doesNotMatch(all, /idimage|idNumber|file|passport|base64/i);
  assert.deepEqual(FIELDS.application.map((f) => f.key), ['customerId', 'modelId', 'pickup', 'ret', 'idType', 'notes']);
});
