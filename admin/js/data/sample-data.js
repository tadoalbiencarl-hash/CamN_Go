/* FICTIONAL sample dataset for the admin prototype. Nothing here is real: names end in "Sample", emails use @example.test,
   phones are 0900-000-xxxx, and there are no ID numbers or images. Dates are relative to `today` so the demo always looks current.
   Records are linked: customer -> application -> reservation -> rental -> charges / payments / extensions, and units.
   Charges and payments are HISTORICAL SNAPSHOTS (amounts fixed when recorded); changing the prototype rules never rewrites them.
   Older closed rentals (R-Hnn) have no application/reservation: they only give the history some volume. */
(function (root) {
  'use strict';
  var node = typeof module === 'object' && module.exports;
  var D = node ? require('../../../shared/js/dates.js') : root.CamNGo.dates;
  var P = node ? require('../../../shared/js/pricing.js') : root.CamNGo.pricing;
  var F = node ? require('../../../shared/internal/fees.js') : root.CamNGo.fees;

  function build(today) {
    var iso = D.toISO, add = D.addDays;
    function day(o) { return iso(add(today, o)); }
    var customers = ['Ana', 'Ben', 'Carla', 'Dino', 'Ella', 'Franco', 'Gina', 'Hugo', 'Ivan'].map(function (n, i) {
      return { id: 'C-00' + (i + 1), name: n + ' Sample', email: n.toLowerCase() + '@example.test', phone: '0900-000-000' + (i + 1), address: 'Sample address ' + (i + 1) + ', Sample City', createdAt: day(-60 + i) };
    });
    var units = [['rented', 'Out on rental R-1001'], ['rented', 'Out on rental R-1002'], ['returned_inspection_pending', 'Returned today'], ['available', ''], ['reserved', 'Held for V-2003'], ['under_maintenance', 'Sample note: lens cleaning']]
      .map(function (u, i) { return { id: 'CAM-00' + (i + 1), modelId: 'canon-sx740', serial: 'SAMPLE-000' + (i + 1), status: u[0], note: u[1] }; });
    var applications = [], reservations = [], rentals = [], extensions = [], charges = [], payments = [], cn = 0, pn = 0;
    function charge(rid, kind, amount, date, note) { cn++; charges.push({ id: 'CH-' + (1000 + cn), rentalId: rid, kind: kind, amount: amount, date: date, note: note }); }
    function pay(rid, amount, date) { pn++; payments.push({ id: 'P-' + (1000 + pn), rentalId: rid, amount: amount, date: date, receipt: 'SAMPLE-RC-' + (1000 + pn), method: 'cash', voided: false }); }
    function app(id, c, pk, rt, st, idSt, made, resId) { applications.push({ id: id, customerId: c, modelId: 'canon-sx740', pickup: day(pk), ret: day(rt), idType: 'Sample ID type', status: st, idStatus: idSt, createdAt: day(made), reservationId: resId || null }); }
    function res(id, appId, c, unit, s, e, st, rid) { reservations.push({ id: id, applicationId: appId, customerId: c, unitId: unit, start: day(s), end: day(e), status: st, rentalId: rid || null }); }
    function rent(id, resId, c, unit, s, e, st, ret, insp) {
      var days = D.rentalDays(add(today, s), add(today, e));
      rentals.push({ id: id, reservationId: resId, customerId: c, unitId: unit, start: day(s), end: day(e), status: st, actualReturn: ret == null ? null : day(ret), inspectionComplete: !!insp });
      charge(id, 'rental', P.rentalCost(days), day(s), days + '-day rental'); return P.rentalCost(days);
    }
    app('A-3001', 'C-008', 6, 8, 'submitted', 'awaiting_review', 0, 'V-2002'); app('A-3002', 'C-006', 9, 10, 'under_review', 'awaiting_review', -1, 'V-2004');
    app('A-3003', 'C-005', 0, 2, 'approved', 'verified', -3, 'V-2003'); app('A-3004', 'C-007', 1, 3, 'approved', 'verified', -2, 'V-2001');
    app('A-3005', 'C-003', -3, 0, 'approved', 'verified', -8, 'V-1003'); app('A-3006', 'C-002', -6, -3, 'approved', 'verified', -12, 'V-1002');
    app('A-3007', 'C-001', -2, 0, 'approved', 'verified', -9, 'V-1001'); app('A-3008', 'C-004', 12, 14, 'needs_info', 'more_info', -2, null);
    app('A-3009', 'C-009', 4, 5, 'rejected', 'id_rejected', -5, null); app('A-2990', 'C-004', -20, -18, 'approved', 'verified', -25, 'V-0990');
    res('V-2001', 'A-3004', 'C-007', 'CAM-004', 1, 3, 'confirmed'); res('V-2002', 'A-3001', 'C-008', null, 6, 8, 'pending');
    res('V-2003', 'A-3003', 'C-005', 'CAM-005', 0, 2, 'confirmed'); res('V-2004', 'A-3002', 'C-006', null, 9, 10, 'pending');
    res('V-1001', 'A-3007', 'C-001', 'CAM-001', -2, 0, 'converted_to_rental', 'R-1001'); res('V-1002', 'A-3006', 'C-002', 'CAM-002', -6, -3, 'converted_to_rental', 'R-1002');
    res('V-1003', 'A-3005', 'C-003', 'CAM-003', -3, 0, 'converted_to_rental', 'R-1003'); res('V-0990', 'A-2990', 'C-004', 'CAM-004', -20, -18, 'converted_to_rental', 'R-1004');

    pay('R-1001', rent('R-1001', 'V-1001', 'C-001', 'CAM-001', -2, 0, 'active', null, false), day(-2));
    extensions.push({ id: 'X-1001', rentalId: 'R-1001', days: 1, status: 'requested', fee: null, requestedOn: day(0) }); // not yet approved: nothing charged
    pay('R-1002', rent('R-1002', 'V-1002', 'C-002', 'CAM-002', -6, -3, 'active', null, false), day(-6));
    extensions.push({ id: 'X-1002', rentalId: 'R-1002', days: 2, status: 'approved', fee: F.extensionFee(2).fee, requestedOn: day(-4) });
    charge('R-1002', 'extension', F.extensionFee(2).fee, day(-4), '2-day extension');
    var od = D.dayDiff(F.approvedDeadline(add(today, -3), 2), today);          // overdue days so far; one charge per day, fixed when it accrued
    for (var k = 1; k <= od; k++) charge('R-1002', 'overdue', F.overdueFee(1), day(-1 + k), 'Overdue day ' + k);
    pay('R-1003', rent('R-1003', 'V-1003', 'C-003', 'CAM-003', -3, 0, 'returned', 0, false), day(-3));
    pay('R-1004', rent('R-1004', 'V-0990', 'C-004', 'CAM-004', -20, -18, 'closed', -18, true), day(-18));
    // Older closed rentals: [months ago, day of month, rental days]
    [[5, 3, 2], [5, 15, 4], [5, 24, 1], [4, 6, 3], [4, 12, 5], [4, 20, 2], [3, 2, 4], [3, 14, 1], [3, 22, 6], [2, 5, 3], [2, 19, 4], [1, 4, 5], [1, 18, 3], [1, 25, 4], [0, 2, 3], [0, 9, 2]]
      .forEach(function (h, i) {
        var end = new Date(today.getFullYear(), today.getMonth() - h[0], h[1]); if (end > today) return;
        var id = 'R-H' + String(i + 1).padStart(2, '0'), s = D.dayDiff(today, add(end, -(h[2] - 1))), e = D.dayDiff(today, end);
        pay(id, rent(id, null, customers[i % 9].id, 'CAM-00' + (1 + i % 6), s, e, 'closed', e, true), iso(end));
      });
    return { today: day(0), customers: customers, cameraModels: [{ id: 'canon-sx740', name: 'Canon SX740' }], units: units, applications: applications, reservations: reservations, rentals: rentals, extensions: extensions, charges: charges, payments: payments };
  }
  var api = { build: build };
  if (node) module.exports = api; else { root.CamNGo = root.CamNGo || {}; root.CamNGo.adminData = root.CamNGo.adminData || {}; root.CamNGo.adminData.build = build; }
})(typeof self !== 'undefined' ? self : globalThis);
