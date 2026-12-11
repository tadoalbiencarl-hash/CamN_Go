/* Inventory: register, edit and manage camera units. Reserved/rented states are set by reservations and rentals, never by hand. */
(function () {
  'use strict';
  var U = CamNGo.ui, el = U.el, svc = CamNGo.adminData.getService(), A = CamNGo.adminData, F = A.FIELDS, root = document.getElementById('page-root');
  var models = [];
  function modelOpts() { return models.map(function (m) { return { value: m.id, label: m.name }; }); }
  function withOptions(fields, key, opts, extra) { return fields.map(function (f) { return f.key === key ? Object.assign({}, f, { options: opts }, extra) : f; }); }
  function modelName(id) { var m = models.filter(function (x) { return x.id === id; })[0]; return m ? m.name : id; }

  function openUnit(u) {
    U.formModal({ title: u ? 'Edit ' + u.id : 'Register camera unit', fields: withOptions(F.unit, 'modelId', modelOpts()), values: u || { modelId: models[0] && models[0].id }, submitLabel: u ? 'Save changes' : 'Register unit',
      save: function (v) { return u ? svc.updateUnit(u.id, v) : svc.createUnit(v); },
      onSaved: function (res) { U.notify.success((u ? 'Saved ' : 'Registered ') + res.record.id + '.'); render(); } });
  }
  function targets(u) { return (CamNGo.lifecycles.TRANSITIONS.unit[u.status] || []).filter(function (s) { return A.MANUAL_UNIT_STATUSES.indexOf(s) >= 0; }); }
  function openStatus(u) {
    var t = targets(u), fields = withOptions(F.unitStatus, 'status', [{ value: '', label: 'Choose\u2026' }].concat(t.map(function (s) { return { value: s, label: CamNGo.adminLogic.statusInfo(s).label }; })));
    if (u.status !== 'returned_inspection_pending') fields = fields.filter(function (f) { return f.key !== 'inspectionComplete'; });
    U.formModal({ title: 'Change status of ' + u.id, fields: fields, values: { status: '', note: u.note || '' }, submitLabel: 'Change status',
      intro: el('p', {}, ['Current status: ', U.statusBadge(u.status), ' Reserved and rented are set automatically by reservations and rentals.']),
      save: function (v) { return svc.setUnitStatus(u.id, v); }, onSaved: function (res) { U.notify.success(res.record.id + ' is now ' + CamNGo.adminLogic.statusInfo(res.record.status).label.toLowerCase() + '.'); render(); } });
  }
  function detail(a) {
    if (a.availableNow) return 'Available now' + (a.nextBooking ? ' \u00B7 next: ' + a.nextBooking.ref + ' from ' + U.fmtDate(a.nextBooking.start) : '');
    if (a.currentRef) return a.currentRef + (a.overdue ? ' (overdue, return date unknown)' : a.busyUntil ? ' until ' + U.fmtDate(a.busyUntil) : '');
    return 'Not available';
  }
  function draw(units, avail) {
    var byId = {}; avail.forEach(function (a) { byId[a.id] = a; });
    var rows = units.map(function (u) { return Object.assign({}, u, { model: modelName(u.modelId), availability: detail(byId[u.id] || {}) }); });
    root.textContent = '';
    root.appendChild(U.dataNotice(svc.meta));
    root.appendChild(el('div', { class: 'ov-bar' }, [el('span', { class: 'hint', text: rows.length + (rows.length === 1 ? ' unit' : ' units') + ' \u00B7 ' + avail.filter(function (a) { return a.availableNow; }).length + ' available now' }), U.button('Register camera unit', { onClick: function () { openUnit(null); } })]));
    root.appendChild(U.card({ title: 'Camera units', body: U.dataTable({ caption: 'Camera units', noun: 'camera units', pageSize: 10, searchLabel: 'Search units', rowLabel: function (r) { return r.id; }, sort: { key: 'id', dir: 'asc' }, rows: rows,
      empty: { title: 'No camera units yet', text: 'Register each physical camera as its own unit, for example CAM-001.' }, filters: [{ key: 'status', label: 'Status' }],
      columns: [{ key: 'id', label: 'Unit' }, { key: 'model', label: 'Model' }, { key: 'serial', label: 'Serial' }, { key: 'status', label: 'Status', type: 'status', render: function (r) { return U.statusBadge(r.status); } }, { key: 'availability', label: 'Availability' }, { key: 'note', label: 'Note' }],
      actions: function (r) { return [{ label: 'Edit', onClick: function () { openUnit(r); } }, { label: 'Change status', disabled: !targets(r).length, title: targets(r).length ? null : 'No manual status change is possible from here.', onClick: function () { openStatus(r); } }]; } }) }));
  }
  function render() {
    root.textContent = ''; root.appendChild(U.loadingState({ text: 'Loading inventory\u2026' }));
    return Promise.all([svc.listUnits(), svc.listUnitAvailability(), svc.listCameraModels()]).then(function (r) { models = r[2]; draw(r[0], r[1]); })
      .catch(function (e) { root.textContent = ''; root.appendChild(U.errorState({ title: 'Could not load inventory.', text: e && e.message, onRetry: render })); });
  }
  render();
})();
