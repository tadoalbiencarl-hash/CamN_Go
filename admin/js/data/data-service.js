/* dataService: the ONLY way admin screens get data. Today it reads FICTIONAL sample data held in memory (nothing is stored in the browser).
   Stage 3 replaces this file with one that talks to the real backend, keeping the same method names, so screens do not change.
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
  var sample = node ? require('./sample-data.js') : root.CamNGo.adminData;

  var RULE_KEYS = ['extensionFeePerDay', 'maxExtensionDays', 'overdueFeePerDay'], RATE_KEYS = ['shortRate', 'longRate', 'longFromDays'];
  var MIN = { shortRate: 0, longRate: 0, longFromDays: 2, extensionFeePerDay: 0, maxExtensionDays: 0, overdueFeePerDay: 0 }, MAXV = 1000000, FAR = '9999-12-31';
  var NOT_BOOKABLE = ['under_maintenance', 'damaged', 'retired'];
  function sum(a) { return a.reduce(function (s, x) { return s + x; }, 0); }
  function pick(o, ks) { var r = {}; ks.forEach(function (k) { r[k] = o[k]; }); return r; }
  function clone(v) { return JSON.parse(JSON.stringify(v)); }
  function done(v) { return Promise.resolve(clone(v)); }

  function createService(opts) {
    opts = opts || {};
    var today = opts.today || D.today(), T = D.toISO(today), data = clone(opts.data || sample.build(today));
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
    function availability(start, end) {
      var ok = D.parseISO(start) && D.parseISO(end) && D.rentalDays(D.parseISO(start), D.parseISO(end)) > 0;
      if (!ok) return null;
      return data.units.map(function (u) {
        var c = NOT_BOOKABLE.indexOf(u.status) >= 0 ? [{ ref: u.id, kind: u.status }] : blocks(u).filter(function (b) { return overlaps(b, start, end); });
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
      return { today: T, sample: true,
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

    function filt(rows, f) { f = f || {}; return rows.filter(function (r) { return (!f.status || r.status === f.status) && (!f.q || JSON.stringify(r).toLowerCase().indexOf(String(f.q).toLowerCase()) >= 0); }); }
    return {
      meta: { source: 'sample', fictional: true },
      getRules: function () { return done(rulesView()); }, setRules: setRules, resetRules: resetRules,
      quote: function (s, e) { return done(quoteSync(s, e)); },
      getDashboardSummary: function () { return done(summary()); }, getTodaySchedule: function () { return done(schedule()); },
      listUnitAvailability: function () { return done(unitAvailability()); },
      getAvailability: function (s, e) { var a = availability(s, e); return a ? done(a) : Promise.reject(new Error('Enter real dates with the return on or after the pickup.')); },
      listCustomers: function (f) { return done(filt(data.customers, f)); },
      getCustomer: function (id) { var c = cust[id]; if (!c) return Promise.reject(new Error('Customer not found: ' + id)); var rs = rentals().filter(function (r) { return r.customerId === id; });
        return done(Object.assign({}, c, { applications: data.applications.filter(function (a) { return a.customerId === id; }), rentals: rs, balance: sum(rs.map(function (r) { return Math.max(0, r.balance); })) })); },
      listApplications: function (f) { return done(filt(data.applications.map(function (a) { return Object.assign({}, a, { customer: cname(a.customerId) }); }), f)); },
      listUnits: function (f) { return done(filt(data.units, f)); },
      listReservations: function (f) { return done(filt(data.reservations.map(function (v) { return Object.assign({}, v, { customer: cname(v.customerId) }); }), f)); },
      listRentals: function (f) { var rows = rentals(); if (f && f.overdue) rows = rows.filter(function (r) { return r.overdue; }); return done(filt(rows, f)); },
      getRental: function (id) { var r = data.rentals.filter(function (x) { return x.id === id; })[0]; if (!r) return Promise.reject(new Error('Rental not found: ' + id));
        return done(Object.assign(rentalView(r), { charges: data.charges.filter(function (c) { return c.rentalId === id; }), payments: data.payments.filter(function (p) { return p.rentalId === id; }), extensions: data.extensions.filter(function (x) { return x.rentalId === id; }) })); },
      listCharges: function (f) { return done(filt(data.charges, f)); }, listPayments: function (f) { return done(filt(data.payments, f)); }
    };
  }
  var api = { createService: createService };
  if (node) module.exports = api; else { root.CamNGo = root.CamNGo || {}; root.CamNGo.adminData = root.CamNGo.adminData || {}; root.CamNGo.adminData.createService = createService; }
})(typeof self !== 'undefined' ? self : globalThis);
