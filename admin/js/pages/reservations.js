/* Reservations: assign a camera unit to an approved application, choose dates, see the price, and never double-book.
   The dataService enforces the no-double-booking rule; this screen only shows availability early. The price is an estimate at the
   current provisional rates and is stored with the reservation as a snapshot (later rule changes never rewrite it). */
(function () {
  'use strict';
  var U = CamNGo.ui, el = U.el, svc = CamNGo.adminData.getService(), F = CamNGo.adminData.FIELDS, root = document.getElementById('page-root');
  var apps = [], units = [];
  function opt(v, l, d) { return el('option', { value: v, text: l, disabled: d || null }); }
  function reasonFor(c) { return c.kind === 'reservation' ? 'booked (' + c.ref + ')' : c.kind === 'rental' ? 'rented (' + c.ref + ')' : c.kind === 'inspection' ? 'awaiting inspection' : c.kind.replace(/_/g, ' '); }

  function openForm(existing, preApp) {
    var eligible = existing ? apps.filter(function (a) { return a.id === existing.applicationId; }) : apps.filter(function (a) { return a.status === 'approved' && !a.liveReservation; });
    if (!eligible.length) { U.notify.warning('No approved application is waiting for a reservation. Approve an application first.'); return; }
    var byId = {}; eligible.forEach(function (a) { byId[a.id] = a; });
    var fields = F.reservation.map(function (f) { return f.key === 'applicationId' ? Object.assign({}, f, { options: (existing ? [] : [{ value: '', label: 'Choose an application\u2026' }]).concat(eligible.map(function (a) { return { value: a.id, label: a.id + ' \u00B7 ' + a.customer }; })) }) : f; });
    var first = existing || (preApp && byId[preApp] ? { applicationId: preApp, start: byId[preApp].pickup, end: byId[preApp].ret } : eligible.length === 1 ? { applicationId: eligible[0].id, start: eligible[0].pickup, end: eligible[0].ret } : {});
    var panel = el('div', { class: 'stack', 'aria-live': 'polite' });
    var m = U.formModal({ title: existing ? 'Edit reservation ' + existing.id : 'New reservation', size: 'lg', fields: fields, values: first, submitLabel: existing ? 'Save changes' : 'Create reservation',
      intro: el('div', { class: 'stack' }, [U.notice({ tone: 'info', text: 'Only approved applications can be reserved. The reservation starts as Pending and holds the camera; confirm it after you have checked availability and arranged payment.' }), panel]),
      save: function (v) { return existing ? svc.updateReservation(existing.id, v) : svc.createReservation(v); },
      onSaved: function (res) { U.notify.success((existing ? 'Saved ' : 'Created ') + res.record.id + ' for ' + res.record.unitId + '.'); render(); } });
    var form = m.form, ctl = function (k) { return form.querySelector('[name="' + k + '"]'); }, unitSel = ctl('unitId'), lastApp = ctl('applicationId').value, token = 0;
    function refresh(prefill) {
      var a = byId[ctl('applicationId').value]; if (prefill && a) { ctl('start').value = a.pickup; ctl('end').value = a.ret; }
      var s = ctl('start').value, e = ctl('end').value, keep = unitSel.value, mine = ++token;
      Promise.all([svc.quote(s, e), svc.getAvailability(s, e, { exceptReservationId: existing && existing.id }).catch(function () { return null; })]).then(function (r) {
        if (mine !== token) return;
        var q = r[0], av = r[1]; panel.textContent = '';
        panel.appendChild(el('p', {}, [el('strong', { text: 'Price estimate: ' }), q.ok ? q.days + (q.days === 1 ? ' day' : ' days') + ' \u00D7 ' + U.peso(q.dailyRate) + ' = ' + U.peso(q.total) + ' (provisional rates)' : 'enter valid dates to see the price']));
        while (unitSel.firstChild) unitSel.removeChild(unitSel.firstChild);
        unitSel.appendChild(opt('', av ? 'Choose a unit\u2026' : 'Enter valid dates first'));
        (av || []).forEach(function (u) { unitSel.appendChild(opt(u.unitId, u.unitId + (u.available ? ' \u00B7 available' : ' \u00B7 not available: ' + reasonFor(u.conflicts[0])), !u.available)); });
        if (!units.length) panel.appendChild(el('p', { class: 'hint', text: 'No camera units are registered yet. Add one in Inventory.' }));
        else if (av && !av.some(function (u) { return u.available; })) panel.appendChild(el('p', { class: 'hint', text: 'No unit is free for these dates.' }));
        unitSel.value = keep && av && av.some(function (u) { return u.unitId === keep && u.available; }) ? keep : '';
      });
    }
    form.addEventListener('change', function (ev) { var isApp = ev.target === ctl('applicationId'); refresh(isApp && ctl('applicationId').value !== lastApp); lastApp = ctl('applicationId').value; });
    form.addEventListener('input', function (ev) { if (ev.target.type === 'date') refresh(false); });
    refresh(false); if (existing) unitSel.value = existing.unitId;
    // keep the existing unit selected once availability has loaded
    if (existing) setTimeout(function () { if (!unitSel.value) unitSel.value = existing.unitId; }, 0);
  }
  function act(p, msg) { p.then(function (res) { if (res.ok) { U.notify.success(msg); render(); } else U.notify.error(res.errors._form || 'That change was not accepted.'); }); }
  function actions(r) {
    var out = [];
    if (r.status === 'pending') out.push({ label: 'Confirm', variant: 'primary', onClick: function () { act(svc.confirmReservation(r.id), r.id + ' confirmed.'); } }, { label: 'Edit', onClick: function () { openForm(r); } });
    if (r.status === 'confirmed') out.push({ label: 'No-show', confirm: { title: 'Mark as no-show?', message: 'The customer did not collect the camera. ' + r.unitId + ' becomes free for those dates.', confirmLabel: 'Mark no-show' }, onClick: function () { act(svc.markNoShow(r.id), r.id + ' marked as no-show.'); } });
    if (r.status === 'pending' || r.status === 'confirmed') out.push({ label: 'Cancel', variant: 'danger', confirm: { title: 'Cancel ' + r.id + '?', message: r.unitId + ' becomes free for those dates. The application stays approved.', confirmLabel: 'Cancel reservation' }, onClick: function () { act(svc.cancelReservation(r.id), r.id + ' cancelled.'); } });
    return out;
  }
  function draw(rows) {
    var waiting = apps.filter(function (a) { return a.status === 'approved' && !a.liveReservation; }).length, pre = new URLSearchParams(window.location.search).get('application');
    root.textContent = '';
    root.appendChild(U.dataNotice(svc.meta));
    root.appendChild(el('div', { class: 'ov-bar' }, [el('span', { class: 'hint', text: waiting + (waiting === 1 ? ' approved application' : ' approved applications') + ' waiting for a reservation' }), U.button('New reservation', { disabled: !waiting, title: waiting ? null : 'Approve an application first', onClick: function () { openForm(null); } })]));
    root.appendChild(U.card({ title: 'Reservations', body: U.dataTable({ caption: 'Reservations', noun: 'reservations', pageSize: 10, searchLabel: 'Search reservations', rowLabel: function (r) { return r.id; }, sort: { key: 'start', dir: 'asc' }, rows: rows,
      empty: { title: 'No reservations yet', text: 'Approve an application, then reserve a camera unit for it here.' }, filters: [{ key: 'status', label: 'Status' }],
      columns: [{ key: 'id', label: 'Reservation' }, { key: 'customer', label: 'Customer' }, { key: 'unitId', label: 'Unit', render: function (r) { return r.unitId || 'Not assigned'; } },
        { key: 'start', label: 'Pickup', type: 'date', render: function (r) { return U.fmtDate(r.start); } }, { key: 'end', label: 'Return', type: 'date', render: function (r) { return U.fmtDate(r.end); } },
        { key: 'quotedTotal', label: 'Quoted price', type: 'number', align: 'right', render: function (r) { return r.quotedTotal == null ? '\u2014' : U.peso(r.quotedTotal); } },
        { key: 'status', label: 'Status', type: 'status', render: function (r) { return U.statusBadge(r.status); } }],
      actions: actions }) }));
    if (pre) { window.history.replaceState(null, '', window.location.pathname); openForm(null, pre); }
  }
  function render() {
    root.textContent = ''; root.appendChild(U.loadingState({ text: 'Loading reservations\u2026' }));
    return Promise.all([svc.listReservations(), svc.listApplications(), svc.listUnits()]).then(function (r) {
      units = r[2]; apps = r[1].map(function (a) { return Object.assign({}, a, { liveReservation: r[0].some(function (v) { return v.applicationId === a.id && ['pending', 'confirmed', 'converted_to_rental'].indexOf(v.status) >= 0; }) }); }); draw(r[0]);
    }).catch(function (e) { root.textContent = ''; root.appendChild(U.errorState({ title: 'Could not load reservations.', text: e && e.message, onRetry: render })); });
  }
  render();
})();
