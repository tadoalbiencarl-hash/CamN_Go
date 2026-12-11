/* Overview: every figure is calculated by the dataService from FICTIONAL sample data. Reuses the shared admin UI components. */
(function () {
  'use strict';
  var U = CamNGo.ui, el = U.el, svc = CamNGo.adminData.getService(), root = document.getElementById('overview-root');
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  function peso(n) { return '\u20B1' + Math.round(n).toLocaleString('en-PH'); }
  function fmt(iso) { if (!iso) return '\u2014'; var p = iso.split('-'), d = new Date(+p[0], p[1] - 1, +p[2]); return DOW[d.getDay()] + ', ' + MON[d.getMonth()] + ' ' + d.getDate(); }
  function plural(n, w) { return n + ' ' + w + (n === 1 ? '' : 's'); }
  function section(node) { return el('div', { class: 'ov-section' }, node); }
  var KIND = { pickup: 'Pickup', 'return': 'Return due', inspection: 'Inspection due' };

  function unitDetail(u) {
    if (u.availableNow) return 'Available now' + (u.nextBooking ? ' \u00B7 next: ' + u.nextBooking.ref + ' from ' + fmt(u.nextBooking.start) : ' \u00B7 no upcoming bookings');
    if (u.status === 'returned_inspection_pending') return 'Returned; inspection pending';
    if (u.currentRef) return u.overdue ? u.currentRef + ' is overdue (return date unknown)' : u.currentRef + (u.busyUntil ? ' until ' + fmt(u.busyUntil) : '');
    return u.note || 'Not available';
  }

  function draw(s, sched, overdue, units, rules) {
    var changed = rules.changed.length, isSample = svc.meta.source === 'sample', TAG = isSample ? ' (sample)' : '';
    var stats = [
      ['Applications awaiting review', s.applicationsAwaitingReview, s.applicationsNeedingInfo + ' waiting for customer info'], ['Pickups today', s.pickupsToday, 'Confirmed reservations'],
      ['Returns due today', s.returnsDueToday, 'Active rentals due back'], ['Active rentals', s.activeRentals, s.inspectionsPending + ' returned, awaiting inspection'],
      ['Overdue rentals', s.overdueRentals, peso(s.overdueFeesAccrued) + ' overdue fees charged so far'], ['Cash received this month', peso(s.cashThisMonth), 'Recorded cash payments'],
      ['Outstanding balance', peso(s.outstandingBalance), 'Charged but not yet paid'], ['Units available today', s.unitsAvailableNow + ' of ' + s.unitsTotal, 'Free to rent right now']
    ].map(function (x) { return U.statCard({ label: x[0], value: x[1], note: x[2] }); });

    var rulesBtn = U.button('Prototype rules', { variant: 'secondary', onClick: openRules });
    var bar = el('div', { class: 'ov-bar' }, [el('div', { class: 'row' }, [U.badge(changed ? 'Rules: ' + changed + ' changed (in memory only)' : 'Rules: provisional defaults', changed ? 'warn' : 'neutral'),
      el('span', { class: 'hint', text: 'Rules affect quotes and estimates only. Recorded charges and payments never change.' })]), rulesBtn]);

    var schedBody = sched.length ? U.table({ caption: "Today's pickups, returns and inspections" + TAG, columns: [{ key: 'type', label: 'Type' }, { key: 'customer', label: 'Customer' }, { key: 'unit', label: 'Unit' }, { key: 'ref', label: 'Reference' }, { key: 'status', label: 'Status' }],
      rows: sched.map(function (r) { return { type: KIND[r.kind], customer: r.customer, unit: r.unitId || 'Not assigned', ref: r.ref, status: U.statusBadge(r.status) }; }) })
      : U.emptyState({ title: 'Nothing scheduled today', text: 'No pickups, returns or inspections are due today.' });
    var overBody = overdue.length ? U.table({ caption: 'Overdue rentals' + TAG, columns: [{ key: 'ref', label: 'Rental' }, { key: 'customer', label: 'Customer' }, { key: 'unit', label: 'Unit' }, { key: 'due', label: 'Was due' },
      { key: 'days', label: 'Days overdue', align: 'right' }, { key: 'fees', label: 'Overdue fees', align: 'right' }, { key: 'balance', label: 'Balance', align: 'right' }],
      rows: overdue.map(function (r) { return { ref: r.id, customer: r.customer, unit: r.unitId, due: fmt(r.deadline), days: r.overdueDays, fees: peso(r.overdueFees), balance: peso(r.balance) }; }) })
      : U.emptyState({ title: 'No overdue rentals', text: 'Every active rental is within its approved return date.' });

    var invBody = !s.unitsTotal ? U.emptyState({ title: 'No camera units yet', text: 'Register your cameras on the Inventory page.' }) : el('div', { class: 'stack' }, [el('p', { text: s.unitsAvailableNow + ' of ' + s.unitsTotal + ' units available today.' }), U.table({ caption: 'Camera units and availability' + TAG,
      columns: [{ key: 'unit', label: 'Unit' }, { key: 'status', label: 'Status' }, { key: 'detail', label: 'Availability' }],
      rows: units.map(function (u) { return { unit: u.id, status: U.statusBadge(u.status), detail: unitDetail(u) }; }) })]);

    var e = s.estimates, est = U.table({ caption: 'Estimates that use the current rules', columns: [{ key: 'item', label: 'Item' }, { key: 'basis', label: 'Based on' }, { key: 'amount', label: 'Estimate', align: 'right' }],
      rows: [{ item: 'Upcoming reservations', basis: plural(e.upcomingReservations, 'pending or confirmed reservation') + ', quoted at current rates', amount: peso(e.upcomingReservationsQuote) },
        { item: 'Pending extension requests', basis: plural(e.pendingExtensionRequests, 'request') + ' at the current extension fee' + (e.pendingExtensionNeedsReview ? '; ' + e.pendingExtensionNeedsReview + ' over the limit need admin review' : ''), amount: peso(e.pendingExtensionQuote) },
        { item: 'Overdue fees added tomorrow', basis: plural(s.overdueRentals, 'overdue rental') + ' still out, at the current overdue fee', amount: peso(e.overdueFeeNextDay) }] });

    var apps = U.dataTable({ caption: isSample ? 'Sample applications' : 'Recent applications', noun: 'applications', empty: { title: 'No applications yet', text: 'Create one on the Applications page.' }, pageSize: 5, searchLabel: 'Search applications', rowLabel: function (r) { return r.id; }, sort: { key: 'createdAt', dir: 'desc' },
      load: function () { return svc.listApplications(); }, filters: [{ key: 'status', label: 'Status' }],
      columns: [{ key: 'id', label: 'Application' }, { key: 'customer', label: 'Customer' }, { key: 'pickup', label: 'Pickup', type: 'date', render: function (r) { return fmt(r.pickup); } },
        { key: 'status', label: 'Status', type: 'status', render: function (r) { return U.statusBadge(r.status); } }, { key: 'idStatus', label: 'ID check', render: function (r) { return U.statusBadge(r.idStatus); } },
        { key: 'createdAt', label: 'Submitted', type: 'date', render: function (r) { return fmt(r.createdAt); } }] });

    root.textContent = '';
    [isSample ? U.notice({ tone: 'info', title: 'Sample data.', text: 'Every figure is calculated from fictional records. Prices, fees and limits are provisional and not yet approved by the business owner.' })
        : U.notice({ tone: 'info', title: 'Your test records.', text: 'Every figure is calculated from the fictional records you entered in this admin. Prices, fees and limits are provisional and not yet approved by the business owner.' }),
      isSample ? null : U.dataNotice(svc.meta),
      !isSample && !s.unitsTotal && !s.customersTotal ? U.notice({ tone: 'neutral', title: 'Getting started.', text: 'Nothing is recorded yet. Suggested order: register a camera unit (Inventory), add a customer (Customers), create and approve an application (Applications), then reserve a camera (Reservations). This page updates as you go.' }) : null, bar,
      el('div', { class: 'stat-grid' }, stats),
      section(el('div', { class: 'ov-grid' }, [U.card({ title: "Today's schedule", body: schedBody }), U.card({ title: 'Overdue rentals', body: overBody })])),
      section(U.card({ title: 'Inventory availability', body: invBody })), section(U.card({ title: 'Recent applications', body: apps })),
      section(U.card({ title: 'Estimates that use the current rules', body: el('div', { class: 'stack' }, [est, el('p', { class: 'hint', text: 'Provisional: these amounts change when the prototype rules change.' })]) }))
    ].filter(Boolean).forEach(function (n) { root.appendChild(n); });
  }

  function render() {
    root.textContent = ''; root.appendChild(U.loadingState({ text: 'Loading overview\u2026' }));
    return Promise.all([svc.getDashboardSummary(), svc.getTodaySchedule(), svc.listRentals({ overdue: true }), svc.listUnitAvailability(), svc.getRules()])
      .then(function (r) { draw(r[0], r[1], r[2], r[3], r[4]); })
      .catch(function (err) { root.textContent = ''; root.appendChild(U.errorState({ title: 'Could not load the overview.', text: err && err.message, onRetry: render })); });
  }

  /* ---- Prototype rules ---- */
  var FIELDS = [['shortRate', 'Short-rental daily rate (\u20B1)', 'Per day, below the long-rental threshold. Advertised: 1 to 3 days.', 0], ['longRate', 'Long-rental daily rate (\u20B1)', 'Per day at or above the threshold. Advertised: 4 days and above.', 0],
    ['longFromDays', 'Long-rental threshold (days)', 'At least 2.', 2], ['extensionFeePerDay', 'Extension fee per day (\u20B1)', 'Provisional; not shown to customers.', 0],
    ['maxExtensionDays', 'Maximum extension days', 'Longer requests need admin review.', 0], ['overdueFeePerDay', 'Overdue fee per day (\u20B1)', 'Provisional; not shown to customers.', 0]];
  function openRules() {
    svc.getRules().then(function (v) {
      var form = U.form({ fields: FIELDS.map(function (f) { return { key: f[0], label: f[1], hint: f[2], type: 'number', required: true, integer: true, min: f[3], max: 1000000 }; }), values: Object.assign({}, v.rates, v.rules), submitLabel: 'Apply rules',
        onSubmit: function (vals) {
          return svc.setRules(vals).then(function (res) {
            if (!res.ok) { form.api.setErrors(res.errors); throw new Error('Some values were not accepted.'); }
            U.notify.success('Rules applied to quotes and estimates. Recorded charges and payments are unchanged.'); return render();
          });
        } });
      U.modal({ title: 'Prototype rules', size: 'lg', body: el('div', { class: 'stack' }, [U.notice({ tone: 'warn', title: 'Provisional.', text: 'Working assumptions the owner has not approved. Changes live in memory on this page only, reset when you reload, and never touch the customer website, recorded charges, or recorded payments.' }), form]),
        actions: [{ label: 'Reset to defaults', variant: 'secondary', onClick: function () { return svc.resetRules().then(function () { U.notify.info('Rules reset to the provisional defaults.'); return render(); }); } }, { label: 'Close' }] });
    });
  }

  render();
})();
