/* dataService: the ONLY way admin screens read or change data. It starts EMPTY (the owner enters fictional test records); the fictional dataset in
   sample-data.js is used only when createService({sample:true}) is asked for (automated tests). Records live in memory and, if a `store` is given,
   are saved through that adapter (store.js: this browser tab only). Stage 3 replaces this file with one that talks to the real backend, keeping the same method names, so screens do not change.
   Every method returns a Promise, and returns copies (callers cannot change the data by accident).
   Rules (rates, extension and overdue fees) are PROVISIONAL and adjustable in memory. They only affect QUOTES and ESTIMATES for work not yet
   charged; recorded charges and payments are historical snapshots and never change. */
(function (root) {
  'use strict';
  var node = typeof module === 'object' && module.exports;
  var D = node ? require('../../../shared/js/dates.js') : root.CamNGo.dates;
  var P = node ? require('../../../shared/js/pricing.js') : root.CamNGo.pricing;
  var RULES = node ? require('../../../shared/internal/rules.js') : root.CamNGo.rules;
  var F = node ? require('../../../shared/internal/fees.js') : root.CamNGo.fees;
  var L = node ? require('../logic.js') : root.CamNGo.adminLogic;
  var LC = node ? require('../../../shared/internal/lifecycles.js') : root.CamNGo.lifecycles;
  var sample = node ? require('./sample-data.js') : root.CamNGo.adminData;

  var RULE_KEYS = ['extensionFeePerDay', 'maxExtensionDays', 'overdueFeePerDay'], RATE_KEYS = ['shortRate', 'longRate', 'longFromDays'];
  var MIN = { shortRate: 0, longRate: 0, longFromDays: 2, extensionFeePerDay: 0, maxExtensionDays: 0, overdueFeePerDay: 0 }, MAXV = 1000000, FAR = '9999-12-31';
  var NOT_BOOKABLE = ['under_maintenance', 'damaged', 'retired'];
  var MANUAL_UNIT = ['available', 'under_maintenance', 'damaged', 'retired'];
  var PHONE_RE = /^(09\d{9}|\+639\d{9})$/;
  function phoneCheck(v) { return PHONE_RE.test(String(v).replace(/[\s-]/g, '')) ? null : 'Enter a Philippine mobile number like 0900-000-0001.'; }
  /** Field rules shared by the service (always enforced) and the admin forms (early feedback). Selects get their options from the page. */
  var FIELDS = {
    customer: [
      { key: 'name', label: 'Full name', required: true, minLength: 2, maxLength: 80 },
      { key: 'phone', label: 'Mobile number', type: 'tel', required: true, custom: phoneCheck, hint: 'Fictional numbers only, for example 0900-000-0001.' },
      { key: 'email', label: 'Email', type: 'email', maxLength: 120, hint: 'Optional. Use an @example.test address.' },
      { key: 'address', label: 'Address', maxLength: 200, wide: true },
      { key: 'notes', label: 'Notes', type: 'textarea', maxLength: 500 }],
    unit: [
      { key: 'modelId', label: 'Camera model', type: 'select', required: true },
      { key: 'serial', label: 'Serial number', required: true, minLength: 2, maxLength: 40, hint: 'Use a made-up serial for testing.' },
      { key: 'note', label: 'Note', maxLength: 200, wide: true }],
    unitStatus: [
      { key: 'status', label: 'New status', type: 'select', required: true },
      { key: 'inspectionComplete', label: 'The inspection is complete', type: 'checkbox' },
      { key: 'note', label: 'Note', maxLength: 200, wide: true }],
    application: [
      { key: 'customerId', label: 'Customer', type: 'select', required: true },
      { key: 'modelId', label: 'Camera model', type: 'select', required: true },
      { key: 'pickup', label: 'Pickup date', type: 'date', required: true },
      { key: 'ret', label: 'Return date', type: 'date', required: true, after: 'pickup', afterLabel: 'the pickup date' },
      { key: 'idType', label: 'Type of ID shown', maxLength: 40, hint: 'Only the type, such as "Sample ID". Never type an ID number here.' },
      { key: 'notes', label: 'Notes', type: 'textarea', maxLength: 500 }],
    decision: [
      { key: 'decision', label: 'Decision', type: 'select', required: true },
      { key: 'idVerified', label: 'I checked the customer\u2019s ID myself (no ID file or number is stored here)', type: 'checkbox',
        custom: function (v, vals) { return vals.decision === 'approved' && !v ? 'Check the customer\u2019s ID, then tick this box, before approving.' : null; } },
      { key: 'note', label: 'Note', type: 'textarea', maxLength: 500,
        custom: function (v, vals) { return vals.decision && vals.decision !== 'approved' && !String(v || '').trim() ? 'Add a short note explaining this decision.' : null; } }],
    reservation: [
      { key: 'applicationId', label: 'Approved application', type: 'select', required: true },
      { key: 'start', label: 'Pickup date', type: 'date', required: true },
      { key: 'end', label: 'Return date', type: 'date', required: true, after: 'start', afterLabel: 'the pickup date' },
      { key: 'unitId', label: 'Camera unit', type: 'select', required: true }]
  };
  function emptyData(t) { return { today: t, customers: [], cameraModels: [{ id: 'canon-sx740', name: 'Canon SX740' }], units: [], applications: [], reservations: [], rentals: [], extensions: [], charges: [], payments: [] }; }
  function validShape(d) { return !!d && ['customers', 'cameraModels', 'units', 'applications', 'reservations', 'rentals', 'extensions', 'charges', 'payments'].every(function (k) { return Array.isArray(d[k]); }); }
  function sum(a) { return a.reduce(function (s, x) { return s + x; }, 0); }
  function pick(o, ks) { var r = {}; ks.forEach(function (k) { r[k] = o[k]; }); return r; }
  function clone(v) { return JSON.parse(JSON.stringify(v)); }
  function done(v) { return Promise.resolve(clone(v)); }

  function createService(opts) {
    opts = opts || {};
    var today = opts.today || D.today(), T = D.toISO(today), data, source = 'entered';
    if (opts.data) { data = clone(opts.data); source = 'custom'; }
    else if (opts.sample) { data = clone(sample.build(today)); source = 'sample'; }
    else { var saved = opts.store ? opts.store.load() : null; data = validShape(saved) ? saved : emptyData(T); }
    function persist() { if (opts.store) opts.store.save(data); }
    var defaults = { rates: pick(P.RATES, RATE_KEYS), rules: pick(RULES, RULE_KEYS) };
    var st = { rates: Object.assign({}, defaults.rates), rules: Object.assign({}, defaults.rules) };
    var by = function (rows) { var m = {}; rows.forEach(function (r) { m[r.id] = r; }); return m; }, cust = by(data.customers);
    function cname(id) { return cust[id] ? cust[id].name : '\u2014'; }

    /* ---- rules ---- */
    function rulesView() {
      var changed = RATE_KEYS.filter(function (k) { return st.rates[k] !== defaults.rates[k]; }).concat(RULE_KEYS.filter(function (k) { return st.rules[k] !== defaults.rules[k]; }));
      return { rates: st.rates, rules: st.rules, defaults: defaults, changed: changed };
    }
    function setRules(patch) {
      var errors = {};
      Object.keys(patch || {}).forEach(function (k) {
        var v = patch[k];
        if (!(k in MIN)) { errors[k] = 'Unknown setting.'; return; }
        if (typeof v !== 'number' || !Number.isInteger(v) || v < MIN[k] || v > MAXV) { errors[k] = 'Enter a whole number from ' + MIN[k] + ' to ' + MAXV + '.'; return; }
        if (RATE_KEYS.indexOf(k) >= 0) st.rates[k] = v; else st.rules[k] = v;
      });
      return done({ ok: !Object.keys(errors).length, errors: errors, view: rulesView() });
    }
    function resetRules() { st.rates = Object.assign({}, defaults.rates); st.rules = Object.assign({}, defaults.rules); return done(rulesView()); }
    /** Price for a date range under the CURRENT rules (a quote; nothing is recorded). */
    function quoteSync(start, end) {
      var a = D.parseISO(start), b = D.parseISO(end), days = a && b ? D.rentalDays(a, b) : 0;
      if (!days) return { ok: false, error: 'Enter real dates with the return on or after the pickup.' };
      return { ok: true, days: days, dailyRate: P.dailyRate(days, st.rates), total: P.rentalCost(days, st.rates) };
    }

    /* ---- rentals: balances come from recorded charges and payments only ---- */
    function rentalView(r) {
      var ex = data.extensions.filter(function (x) { return x.rentalId === r.id; }), approved = sum(ex.filter(function (x) { return x.status === 'approved'; }).map(function (x) { return x.days; }));
      var deadline = F.approvedDeadline(D.parseISO(r.end), approved), asOf = r.actualReturn ? D.parseISO(r.actualReturn) : today;
      var od = r.status === 'closed' ? 0 : F.overdueDays(deadline, asOf), overdue = r.status === 'active' && od > 0;
      var ch = data.charges.filter(function (c) { return c.rentalId === r.id; }), pm = data.payments.filter(function (p) { return p.rentalId === r.id && !p.voided; });
      var charged = sum(ch.map(function (c) { return c.amount; })), paid = sum(pm.map(function (p) { return p.amount; }));
      return Object.assign({}, r, { customer: cname(r.customerId), extensionDays: approved, deadline: D.toISO(deadline), overdueDays: od, overdue: overdue, displayStatus: overdue ? 'overdue' : r.status,
        charged: charged, paid: paid, balance: charged - paid, overdueFees: sum(ch.filter(function (c) { return c.kind === 'overdue'; }).map(function (c) { return c.amount; })) });
    }
    function rentals() { return data.rentals.map(rentalView); }

    /* ---- inventory: which ranges a unit is committed for ---- */
    function blocks(u) {
      var out = [];
      data.reservations.forEach(function (v) { if (v.unitId === u.id && (v.status === 'confirmed' || v.status === 'pending')) out.push({ ref: v.id, kind: 'reservation', start: v.start, end: v.end }); });
      rentals().forEach(function (r) {
        if (r.unitId !== u.id) return;
        if (r.status === 'active') out.push({ ref: r.id, kind: 'rental', start: r.start, end: r.overdue ? FAR : r.deadline, overdue: r.overdue }); // an overdue camera is still out: no known return date
        else if (r.status === 'returned' && !r.inspectionComplete) out.push({ ref: r.id, kind: 'inspection', start: T, end: T });
      });
      return out;
    }
    function overlaps(b, s, e) { return D.rangesOverlap(D.parseISO(b.start), D.parseISO(b.end), D.parseISO(s), D.parseISO(e)); }
    function availability(start, end, exceptRef) {
      var ok = D.parseISO(start) && D.parseISO(end) && D.rentalDays(D.parseISO(start), D.parseISO(end)) > 0;
      if (!ok) return null;
      return data.units.map(function (u) {
        var c = NOT_BOOKABLE.indexOf(u.status) >= 0 ? [{ ref: u.id, kind: u.status }] : blocks(u).filter(function (b) { return b.ref !== exceptRef && overlaps(b, start, end); });
        return { unitId: u.id, status: u.status, available: c.length === 0, conflicts: c };
      });
    }
    function unitAvailability() {
      return data.units.map(function (u) {
        var bl = blocks(u), now = bl.filter(function (b) { return overlaps(b, T, T); })[0] || null;
        var next = bl.filter(function (b) { return b.start > T; }).sort(function (a, b) { return a.start < b.start ? -1 : 1; })[0] || null;
        return { id: u.id, status: u.status, note: u.note, availableNow: u.status === 'available' && !now, currentRef: now ? now.ref : null,
          busyUntil: now && now.end !== FAR ? now.end : null, overdue: !!(now && now.overdue), nextBooking: next ? { ref: next.ref, start: next.start } : null };
      });
    }

    /* ---- dashboard ---- */
    function schedule() {
      var rows = [];
      data.reservations.forEach(function (v) { if (v.status === 'confirmed' && v.start === T) rows.push({ kind: 'pickup', ref: v.id, customer: cname(v.customerId), unitId: v.unitId, status: v.status }); });
      rentals().forEach(function (r) {
        if (r.status === 'active' && r.deadline === T) rows.push({ kind: 'return', ref: r.id, customer: r.customer, unitId: r.unitId, status: r.status });
        if (r.status === 'returned' && !r.inspectionComplete) rows.push({ kind: 'inspection', ref: r.id, customer: r.customer, unitId: r.unitId, status: 'returned_inspection_pending' });
      });
      return rows;
    }
    function summary() {
      var rs = rentals(), apps = data.applications, ym = T.slice(0, 7), od = rs.filter(function (r) { return r.overdue; }), ua = unitAvailability();
      var upcoming = data.reservations.filter(function (v) { return (v.status === 'pending' || v.status === 'confirmed') && v.end >= T; });
      var ext = data.extensions.filter(function (x) { return x.status === 'requested'; }).map(function (x) { return F.extensionFee(x.days, st.rules); });
      var byStatus = {}; data.units.forEach(function (u) { byStatus[u.status] = (byStatus[u.status] || 0) + 1; });
      return { today: T, sample: source === 'sample', customersTotal: data.customers.length, applicationsTotal: apps.length, reservationsTotal: data.reservations.length,
        applicationsAwaitingReview: apps.filter(function (a) { return a.status === 'submitted' || a.status === 'under_review'; }).length, applicationsNeedingInfo: apps.filter(function (a) { return a.status === 'needs_info'; }).length,
        pickupsToday: data.reservations.filter(function (v) { return v.status === 'confirmed' && v.start === T; }).length, returnsDueToday: rs.filter(function (r) { return r.status === 'active' && r.deadline === T; }).length,
        activeRentals: rs.filter(function (r) { return r.status === 'active'; }).length, overdueRentals: od.length, overdueFeesAccrued: sum(od.map(function (r) { return r.overdueFees; })),
        inspectionsPending: rs.filter(function (r) { return r.status === 'returned' && !r.inspectionComplete; }).length,
        cashThisMonth: sum(data.payments.filter(function (p) { return !p.voided && p.date.slice(0, 7) === ym; }).map(function (p) { return p.amount; })),
        outstandingBalance: sum(rs.map(function (r) { return Math.max(0, r.balance); })),
        unitsAvailableNow: ua.filter(function (u) { return u.availableNow; }).length, unitsTotal: data.units.length, unitsByStatus: byStatus,
        estimates: { upcomingReservations: upcoming.length, upcomingReservationsQuote: sum(upcoming.map(function (v) { return quoteSync(v.start, v.end).total; })),
          pendingExtensionRequests: ext.length, pendingExtensionQuote: sum(ext.map(function (e) { return e.allowed ? e.fee : 0; })), pendingExtensionNeedsReview: ext.filter(function (e) { return !e.allowed; }).length,
          overdueFeeNextDay: F.overdueFee(od.length, st.rules) },
        rulesChanged: rulesView().changed };
    }

    /* ================= validated WRITE operations =================
       Every write returns Promise<{ok, errors, record?}>. Validation and business-rule problems RESOLVE with ok:false and
       errors = { fieldKey: message, _form: message }. Unknown ids REJECT with Error. Nothing is changed unless ok is true. */
    function find(rows, id) { for (var i = 0; i < rows.length; i++) if (rows[i].id === id) return rows[i]; return null; }
    function has(o) { return Object.keys(o).length > 0; }
    function nextId(prefix, rows) { var max = 0; rows.forEach(function (r) { var m = String(r.id).match(/^[A-Z]+-(\d+)$/); if (m && r.id.indexOf(prefix + '-') === 0) max = Math.max(max, +m[1]); }); return prefix + '-' + String(max + 1).padStart(3, '0'); }
    function take(v, keys) { var o = {}; keys.forEach(function (k) { var x = v ? v[k] : undefined; o[k] = typeof x === 'string' ? x.trim() : x; }); return o; }
    function V(key, v, skip) { return L.validate(v, FIELDS[key].filter(function (f) { return !skip || skip.indexOf(f.key) < 0; })).errors; }
    function bad(errors) { return { ok: false, errors: errors }; }
    function formErr(m) { return bad({ _form: m }); }
    function ok(rec) { persist(); return { ok: true, errors: {}, record: rec }; }
    function lbl(s) { return L.statusInfo(s).label.toLowerCase(); }
    function badMove(what, rec, to) { return formErr('This ' + what + ' is ' + lbl(rec.status) + ' and cannot be changed to ' + lbl(to) + '.'); }
    function notFound(what, id) { return Promise.reject(new Error(what + ' not found: ' + id)); }
    function normPhone(p) { return String(p).replace(/[\s-]/g, '').replace(/^\+63/, '0'); }
    function modelOk(id) { return !!find(data.cameraModels, id); }

    function customerErrors(r, selfId) {
      var e = V('customer', r);
      data.customers.forEach(function (c) {
        if (c.id === selfId) return;
        if (!e.phone && normPhone(c.phone) === normPhone(r.phone)) e.phone = 'Another customer (' + c.id + ') already has this number.';
        if (!e.email && r.email && c.email && c.email.toLowerCase() === r.email.toLowerCase()) e.email = 'Another customer (' + c.id + ') already has this email.';
      });
      return e;
    }
    function createCustomer(v) {
      var r = take(v, ['name', 'phone', 'email', 'address', 'notes']), e = customerErrors(r); if (has(e)) return done(bad(e));
      var rec = Object.assign({ id: nextId('C', data.customers) }, r, { createdAt: T }); data.customers.push(rec); cust[rec.id] = rec; return done(ok(rec));
    }
    function updateCustomer(id, v) {
      var c = find(data.customers, id); if (!c) return notFound('Customer', id);
      var r = take(v, ['name', 'phone', 'email', 'address', 'notes']), e = customerErrors(r, id); if (has(e)) return done(bad(e));
      Object.assign(c, r); return done(ok(c));
    }

    function unitErrors(r, selfId) {
      var e = V('unit', r); if (!e.modelId && !modelOk(r.modelId)) e.modelId = 'Choose a camera model.';
      if (!e.serial) data.units.forEach(function (u) { if (u.id !== selfId && u.serial.toLowerCase() === r.serial.toLowerCase()) e.serial = u.id + ' already uses this serial number.'; });
      return e;
    }
    function createUnit(v) {
      var r = take(v, ['modelId', 'serial', 'note']), e = unitErrors(r); if (has(e)) return done(bad(e));
      var rec = Object.assign({ id: nextId('CAM', data.units) }, r, { status: 'available' }); data.units.push(rec); return done(ok(rec));
    }
    function updateUnit(id, v) {
      var u = find(data.units, id); if (!u) return notFound('Unit', id);
      var r = take(v, ['modelId', 'serial', 'note']), e = unitErrors(r, id); if (has(e)) return done(bad(e));
      if (r.modelId !== u.modelId) { var bl = blocks(u); if (bl.length) return done(bad({ modelId: u.id + ' has bookings (' + bl.map(function (b) { return b.ref; }).join(', ') + '), so its model cannot change.' })); }
      Object.assign(u, r); return done(ok(u));
    }
    /** Manual status changes only. 'reserved' and 'rented' are driven by reservations and rentals, never set by hand. */
    function setUnitStatus(id, v) {
      var u = find(data.units, id); if (!u) return notFound('Unit', id);
      var r = take(v, ['status', 'note', 'inspectionComplete']), e = V('unitStatus', r); if (has(e)) return done(bad(e));
      if (MANUAL_UNIT.indexOf(r.status) < 0) return done(formErr('That status is set automatically by reservations and rentals.'));
      if (u.status === 'reserved' || u.status === 'rented') return done(formErr('A ' + lbl(u.status) + ' unit is released by its reservation or rental, not by hand.'));   // [S3.2-FIX F4]
      var t = LC.canTransition('unit', u.status, r.status, { inspectionComplete: r.inspectionComplete === true });
      if (!t.ok) return done(formErr(t.reason === 'condition_not_met' ? 'Confirm the inspection is complete before making this unit available.' : 'A ' + lbl(u.status) + ' unit cannot be changed to ' + lbl(r.status) + '.'));
      if (['under_maintenance', 'damaged', 'retired'].indexOf(r.status) >= 0) {
        var bl = blocks(u); if (bl.length) return done(formErr(u.id + ' has bookings (' + bl.map(function (b) { return b.ref; }).join(', ') + '). Cancel or reassign them first.'));
      }
      if (u.status === 'returned_inspection_pending' && r.inspectionComplete === true) data.rentals.forEach(function (x) { if (x.unitId === u.id && x.status === 'returned') x.inspectionComplete = true; });
      u.status = r.status; u.note = r.note; return done(ok(u));
    }

    function createApplication(v) {
      var r = take(v, ['customerId', 'modelId', 'pickup', 'ret', 'idType', 'notes']), e = V('application', r);
      if (!e.customerId && !cust[r.customerId]) e.customerId = 'Choose an existing customer.';
      if (!e.modelId && !modelOk(r.modelId)) e.modelId = 'Choose a camera model.';
      if (!e.pickup && r.pickup < T) e.pickup = 'Pickup cannot be in the past.';
      if (has(e)) return done(bad(e));
      // source marks where it came from. Today only 'admin_manual'; the customer-site intake will add 'customer_web' (see docs/APPLICATION-INTAKE-PLAN.md).
      var rec = Object.assign({ id: nextId('A', data.applications) }, r, { status: 'submitted', idStatus: 'awaiting_review', createdAt: T, reservationId: null, source: 'admin_manual' });
      data.applications.push(rec); return done(ok(rec));
    }
    function startReview(id) {
      var a = find(data.applications, id); if (!a) return notFound('Application', id);
      var t = LC.canTransition('application', a.status, 'under_review'); if (!t.ok) return done(badMove('application', a, 'under_review'));
      a.status = 'under_review'; return done(ok(a));
    }
    /** v: {decision: approved|rejected|needs_info, idVerified: boolean (the admin checked the ID by hand), note}. Approval never creates a reservation. */
    function decideApplication(id, v) {
      var a = find(data.applications, id); if (!a) return notFound('Application', id);
      var r = take(v, ['decision', 'idVerified', 'note']), e = V('decision', r); if (has(e)) return done(bad(e));
      var t = LC.canTransition('application', a.status, r.decision); if (!t.ok) return done(badMove('application', a, r.decision));
      if (r.decision !== 'approved' && String(r.note || '').trim().length < LC.MIN_DECISION_NOTE) return done(bad({ note: 'Add a note of at least ' + LC.MIN_DECISION_NOTE + ' characters explaining this decision.' }));   // [S3.2-FIX F5]
      a.status = r.decision; a.decisionNote = r.note || ''; a.decidedOn = T;
      if (r.decision === 'approved') a.idStatus = 'verified'; else if (r.decision === 'needs_info') a.idStatus = 'more_info';
      if (LC.ID_STATUSES.indexOf(a.idStatus) < 0) throw new Error('Unknown ID status ' + a.idStatus);                                    // [S3.2-FIX F6]
      return done(ok(a));
    }

    /* ---- reservations: the service itself prevents double-booking (inclusive date overlap, as everywhere else) ---- */
    function liveReservation(appId, exceptId) { return data.reservations.filter(function (x) { return x.applicationId === appId && x.id !== exceptId && ['pending', 'confirmed', 'converted_to_rental'].indexOf(x.status) >= 0; })[0] || null; }
    function bookingError(unitId, start, end, exceptId) {
      var u = find(data.units, unitId); if (!u) return 'Choose a camera unit.';
      if (NOT_BOOKABLE.indexOf(u.status) >= 0) return u.id + ' is ' + lbl(u.status) + ' and cannot be booked.';
      var c = blocks(u).filter(function (b) { return b.ref !== exceptId && overlaps(b, start, end); })[0];
      return c ? u.id + ' is already committed (' + c.ref + ', ' + (c.end === FAR ? 'from ' + c.start + ', return date unknown' : c.start + ' to ' + c.end) + ') for those dates.' : null;
    }
    /** [S3.2-FIX F2] the camera must be the model the application asked for (same rule as the database). */
    function modelMismatch(unitId, app) { var u = find(data.units, unitId); return u && app && u.modelId !== app.modelId ? u.id + ' is a different camera model from the one this application asked for.' : null; }
    function snapshot(rec) { var q = quoteSync(rec.start, rec.end); rec.quotedDays = q.days; rec.quotedDailyRate = q.dailyRate; rec.quotedTotal = q.total; } // agreed amount: fixed now, never rewritten by rule changes
    function createReservation(v) {
      var r = take(v, ['applicationId', 'start', 'end', 'unitId']), e = V('reservation', r);
      var a = !e.applicationId && find(data.applications, r.applicationId);
      if (!e.applicationId) { if (!a) e.applicationId = 'Choose an existing application.'; else if (a.status !== 'approved') e.applicationId = 'Only approved applications can be reserved.'; else if (liveReservation(a.id)) e.applicationId = 'This application already has reservation ' + liveReservation(a.id).id + '.'; }
      if (!e.start && r.start < T) e.start = 'Pickup cannot be in the past.';
      if (!has(e)) { var be = bookingError(r.unitId, r.start, r.end); if (be) e.unitId = be; }
      if (!has(e) && a) { var mm = modelMismatch(r.unitId, a); if (mm) e.unitId = mm; }
      if (has(e)) return done(bad(e));
      var rec = { id: nextId('V', data.reservations), applicationId: a.id, customerId: a.customerId, unitId: r.unitId, start: r.start, end: r.end, status: 'pending', rentalId: null, createdAt: T };
      snapshot(rec); data.reservations.push(rec); a.reservationId = rec.id; return done(ok(rec));
    }
    /** Pending reservations only: change the unit and/or dates (the quote is re-snapshotted). */
    function updateReservation(id, v) {
      var x = find(data.reservations, id); if (!x) return notFound('Reservation', id);
      if (x.status !== 'pending') return done(formErr('Only pending reservations can be edited. Cancel this one and create a new reservation instead.'));
      var r = take(v, ['start', 'end', 'unitId']), e = V('reservation', r, ['applicationId']);
      if (!e.start && r.start < T) e.start = 'Pickup cannot be in the past.';
      if (!has(e)) { var be = bookingError(r.unitId, r.start, r.end, id); if (be) e.unitId = be; }
      if (!has(e)) { var mm = modelMismatch(r.unitId, find(data.applications, x.applicationId)); if (mm) e.unitId = mm; }
      if (has(e)) return done(bad(e));
      x.unitId = r.unitId; x.start = r.start; x.end = r.end; snapshot(x); return done(ok(x));
    }
    function moveReservation(id, to, recheck) {
      var x = find(data.reservations, id); if (!x) return notFound('Reservation', id);
      if (to === 'converted_to_rental') return done(formErr('A reservation becomes a rental only through the payment-confirmation and handover workflow.'));   // [S3.2-FIX F3]
      var t = LC.canTransition('reservation', x.status, to); if (!t.ok) return done(badMove('reservation', x, to));
      if (recheck) { var be = bookingError(x.unitId, x.start, x.end, id); if (be) return done(formErr(be)); }
      x.status = to; return done(ok(x));
    }

    function clearAll() { data = emptyData(T); cust = by(data.customers); if (opts.store) opts.store.clear(); return done({ ok: true }); }

    function filt(rows, f) { f = f || {}; return rows.filter(function (r) { return (!f.status || r.status === f.status) && (!f.q || JSON.stringify(r).toLowerCase().indexOf(String(f.q).toLowerCase()) >= 0); }); }
    return {
      meta: { source: source, fictional: true, get persistence() { return opts.store ? opts.store.kind() : 'memory'; } },
      createCustomer: createCustomer, updateCustomer: updateCustomer, createUnit: createUnit, updateUnit: updateUnit, setUnitStatus: setUnitStatus,
      createApplication: createApplication, startReview: startReview, decideApplication: decideApplication,
      createReservation: createReservation, updateReservation: updateReservation,
      confirmReservation: function (id) { return moveReservation(id, 'confirmed', true); }, cancelReservation: function (id) { return moveReservation(id, 'cancelled', false); }, markNoShow: function (id) { return moveReservation(id, 'no_show', false); },
      clearAll: clearAll, listCameraModels: function () { return done(data.cameraModels); },
      getRules: function () { return done(rulesView()); }, setRules: setRules, resetRules: resetRules,
      quote: function (s, e) { return done(quoteSync(s, e)); },
      getDashboardSummary: function () { return done(summary()); }, getTodaySchedule: function () { return done(schedule()); },
      listUnitAvailability: function () { return done(unitAvailability()); },
      getAvailability: function (s, e, o) { var a = availability(s, e, o && o.exceptReservationId); return a ? done(a) : Promise.reject(new Error('Enter real dates with the return on or after the pickup.')); },
      listCustomers: function (f) { return done(filt(data.customers, f)); },
      getCustomer: function (id) { var c = cust[id]; if (!c) return Promise.reject(new Error('Customer not found: ' + id)); var rs = rentals().filter(function (r) { return r.customerId === id; });
        return done(Object.assign({}, c, { applications: data.applications.filter(function (a) { return a.customerId === id; }), reservations: data.reservations.filter(function (v) { return v.customerId === id; }), rentals: rs, balance: sum(rs.map(function (r) { return Math.max(0, r.balance); })) })); },
      listApplications: function (f) { return done(filt(data.applications.map(function (a) { return Object.assign({}, a, { customer: cname(a.customerId) }); }), f)); },
      listUnits: function (f) { return done(filt(data.units, f)); },
      listReservations: function (f) { return done(filt(data.reservations.map(function (v) { return Object.assign({}, v, { customer: cname(v.customerId) }); }), f)); },
      listRentals: function (f) { var rows = rentals(); if (f && f.overdue) rows = rows.filter(function (r) { return r.overdue; }); return done(filt(rows, f)); },
      getRental: function (id) { var r = data.rentals.filter(function (x) { return x.id === id; })[0]; if (!r) return Promise.reject(new Error('Rental not found: ' + id));
        return done(Object.assign(rentalView(r), { charges: data.charges.filter(function (c) { return c.rentalId === id; }), payments: data.payments.filter(function (p) { return p.rentalId === id; }), extensions: data.extensions.filter(function (x) { return x.rentalId === id; }) })); },
      listCharges: function (f) { return done(filt(data.charges, f)); }, listPayments: function (f) { return done(filt(data.payments, f)); }
    };
  }
  var api = { createService: createService, FIELDS: FIELDS, MANUAL_UNIT_STATUSES: MANUAL_UNIT };
  if (node) module.exports = api;
  else {
    root.CamNGo = root.CamNGo || {}; var A = root.CamNGo.adminData = root.CamNGo.adminData || {};
    A.createService = createService; A.FIELDS = FIELDS; A.MANUAL_UNIT_STATUSES = MANUAL_UNIT;
    var shared = null;   // one service per page; pages read A.serviceOptions first (tests set it)
    A.getService = function () { if (!shared) shared = createService(A.serviceOptions || { store: A.store }); return shared; };
  }
})(typeof self !== 'undefined' ? self : globalThis);
