// S3.2-FIX: the prototype dataService and shared rules follow the same protections as the database (F2-F6).
const test = require('node:test'), assert = require('node:assert/strict');
const D = require('../shared/js/dates.js'), LC = require('../shared/internal/lifecycles.js');
const Sample = require('../admin/js/data/sample-data.js');
const { createService } = require('../admin/js/data/data-service.js');
const TODAY = new Date(2026, 10, 22), day = (n) => D.toISO(D.addDays(TODAY, n));
function twoModels() { const d = Sample.build(TODAY); for (const k of ['customers', 'units', 'applications', 'reservations', 'rentals', 'extensions', 'charges', 'payments']) d[k] = []; d.cameraModels.push({ id: 'other-cam', name: 'Other Cam' }); return createService({ today: TODAY, data: d }); }
const CUST = { name: 'Test Person', phone: '0900-000-0001', email: 'test.person@example.test', address: 'Sample address 1', notes: '' };
async function world(s) {
  const c = (await s.createCustomer(CUST)).record, u1 = (await s.createUnit({ modelId: 'canon-sx740', serial: 'TEST-0001', note: '' })).record, u2 = (await s.createUnit({ modelId: 'other-cam', serial: 'TEST-0002', note: '' })).record;
  const a = (await s.createApplication({ customerId: c.id, modelId: 'canon-sx740', pickup: day(3), ret: day(5), idType: 'Sample ID', notes: '' })).record;
  await s.startReview(a.id); await s.decideApplication(a.id, { decision: 'approved', idVerified: true, note: '' });
  return { c, u1, u2, a };
}

test('F2: a reservation cannot use a camera of a different model than the application asked for', async () => {
  const s = twoModels(), { u1, u2, a } = await world(s);
  const bad = await s.createReservation({ applicationId: a.id, unitId: u2.id, start: day(3), end: day(5) });
  assert.equal(bad.ok, false); assert.match(bad.errors.unitId, /different camera model/);
  const ok = await s.createReservation({ applicationId: a.id, unitId: u1.id, start: day(3), end: day(5) }); assert.equal(ok.ok, true);
  const moved = await s.updateReservation(ok.record.id, { unitId: u2.id, start: day(3), end: day(5) });
  assert.equal(moved.ok, false); assert.match(moved.errors.unitId, /different camera model/);
  assert.equal((await s.listReservations())[0].unitId, u1.id, 'unchanged after the refused move');
});
test('F2: changing a booked unit\'s model is refused; an unbooked unit may change', async () => {
  const s = twoModels(), { u1, u2, a } = await world(s);
  await s.createReservation({ applicationId: a.id, unitId: u1.id, start: day(3), end: day(5) });
  const r = await s.updateUnit(u1.id, { modelId: 'other-cam', serial: u1.serial, note: '' });
  assert.equal(r.ok, false); assert.match(r.errors.modelId, /has bookings \(V-001\)/);
  assert.equal((await s.updateUnit(u2.id, { modelId: 'canon-sx740', serial: u2.serial, note: '' })).ok, true);
});
test('F3: conversion to a rental is impossible without payment + handover (shared rule and service)', async () => {
  assert.equal(LC.canTransition('reservation', 'confirmed', 'converted_to_rental', {}).reason, 'condition_not_met');
  assert.equal(LC.canTransition('reservation', 'confirmed', 'converted_to_rental', { paymentConfirmed: true }).ok, false);
  assert.equal(LC.canTransition('reservation', 'confirmed', 'converted_to_rental', { paymentConfirmed: true, handoverConfirmed: true }).ok, true);
  assert.equal(LC.canTransition('reservation', 'pending', 'converted_to_rental', { paymentConfirmed: true, handoverConfirmed: true }).ok, false);
  const s = twoModels(); assert.deepEqual(Object.keys(s).filter((k) => /convert/i.test(k)), [], 'the service offers no direct conversion');
});
test('F4: a reserved or rented unit cannot be released by hand; reserved/rented cannot be chosen by hand', async () => {
  const d = Sample.build(TODAY), s = createService({ today: TODAY, data: d }), units = await s.listUnits();
  const rented = units.find((u) => u.status === 'rented'), reserved = units.find((u) => u.status === 'reserved');
  assert.ok(rented, 'sample has a rented unit');
  for (const u of [rented, reserved].filter(Boolean)) { const r = await s.setUnitStatus(u.id, { status: 'available', note: '' }); assert.equal(r.ok, false); assert.match(r.errors._form, /released by its reservation or rental/); }
  const free = units.find((u) => u.status === 'available'); assert.ok(free);
  for (const st of ['reserved', 'rented']) assert.equal((await s.setUnitStatus(free.id, { status: st, note: '' })).ok, false, st);
  assert.deepEqual(LC.TRUSTED_ONLY.filter((k) => /^unit:(reserved|rented)|>reserved|>rented/.test(k)).length >= 4, true);
});
test('F5: rejecting or asking for info needs a meaningful note; approval does not', async () => {
  const s = twoModels(), c = (await s.createCustomer(CUST)).record;
  const mk = async () => { const a = (await s.createApplication({ customerId: c.id, modelId: 'canon-sx740', pickup: day(3), ret: day(5), idType: 'Sample ID', notes: '' })).record; await s.startReview(a.id); return a; };
  for (const decision of ['rejected', 'needs_info']) {
    const a = await mk();
    for (const note of ['', '   ', 'no']) { const r = await s.decideApplication(a.id, { decision, idVerified: false, note }); assert.equal(r.ok, false, decision + ':' + JSON.stringify(note)); assert.ok(r.errors.note, 'note error'); }
    assert.equal((await s.decideApplication(a.id, { decision, idVerified: false, note: 'ID photo is blurry' })).ok, true);
  }
  const a = await mk(); assert.equal((await s.decideApplication(a.id, { decision: 'approved', idVerified: true, note: '' })).ok, true);
});
test('F6: ID-status values are one shared list, used by every decision', async () => {
  assert.deepEqual(LC.ID_STATUSES, ['awaiting_review', 'verified', 'more_info']);
  const s = twoModels(), c = (await s.createCustomer(CUST)).record, seen = new Set();
  for (const [decision, note] of [['approved', ''], ['needs_info', 'please resend the ID'], ['rejected', 'ID could not be verified']]) {
    const a = (await s.createApplication({ customerId: c.id, modelId: 'canon-sx740', pickup: day(3), ret: day(5), idType: 'Sample ID', notes: '' })).record; await s.startReview(a.id);
    await s.decideApplication(a.id, { decision, idVerified: decision === 'approved', note }); seen.add((await s.listApplications()).find((x) => x.id === a.id).idStatus);
  }
  for (const v of seen) assert.ok(LC.ID_STATUSES.includes(v), v); assert.deepEqual([...seen].sort(), ['awaiting_review', 'more_info', 'verified']);
});
test('shared lifecycle rules: manual vs trusted-only changes', () => {
  assert.equal(LC.isManual('application', 'under_review', 'approved'), false); assert.equal(LC.isManual('application', 'under_review', 'rejected'), true);
  assert.equal(LC.isManual('reservation', 'pending', 'confirmed'), true); assert.equal(LC.isManual('unit', 'available', 'under_maintenance'), true);
  assert.equal(LC.isManual('unit', 'returned_inspection_pending', 'available'), false); assert.equal(LC.isManual('rental', 'active', 'returned'), false);
  assert.equal(LC.TRUSTED_ONLY.length, 12);
});
