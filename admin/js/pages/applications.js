/* Applications: manually create, review, approve or reject. Approving NEVER reserves a camera: that is done in Reservations.
   ID checking is manual: the admin ticks a box to confirm they checked the ID. No ID file or number is stored. */
(function () {
  'use strict';
  var U = CamNGo.ui, el = U.el, svc = CamNGo.adminData.getService(), F = CamNGo.adminData.FIELDS, root = document.getElementById('page-root');
  var customers = [], models = [];
  function withOptions(fields, key, opts) { return fields.map(function (f) { return f.key === key ? Object.assign({}, f, { options: opts }) : f; }); }
  function customerName(id) { var c = customers.filter(function (x) { return x.id === id; })[0]; return c ? c.name : id; }

  function openNew() {
    var f = withOptions(withOptions(F.application, 'customerId', [{ value: '', label: 'Choose a customer\u2026' }].concat(customers.map(function (c) { return { value: c.id, label: c.name + ' (' + c.id + ')' }; }))), 'modelId', models.map(function (m) { return { value: m.id, label: m.name }; }));
    U.formModal({ title: 'New application', fields: f, values: { modelId: models[0] && models[0].id }, submitLabel: 'Create application',
      intro: U.notice({ tone: 'info', text: 'This records an application by hand. It starts as Submitted; nothing is approved or reserved until you review it.' }),
      save: function (v) { return svc.createApplication(v); }, onSaved: function (res) { U.notify.success('Created application ' + res.record.id + '.'); render(); } });
  }
  function review(a) {
    svc.quote(a.pickup, a.ret).then(function (q) {
      var opts = [{ value: '', label: 'Choose\u2026' }, { value: 'approved', label: 'Approve' }, { value: 'needs_info', label: 'Ask the customer for more information' }, { value: 'rejected', label: 'Reject' }];
      var summary = el('div', { class: 'stack' }, [el('p', {}, [el('strong', { text: a.id + ' \u00B7 ' + customerName(a.customerId) }), ' ', U.statusBadge(a.status)]),
        el('p', { text: 'Dates: ' + U.fmtDate(a.pickup) + ' to ' + U.fmtDate(a.ret) + (q.ok ? ' (' + q.days + (q.days === 1 ? ' day' : ' days') + ', estimate ' + U.peso(q.total) + ' at the current provisional rates)' : '') }),
        el('p', { text: 'ID shown: ' + (a.idType || 'not stated') + '. ID check: ' + CamNGo.adminLogic.statusInfo(a.idStatus).label + '.' }), a.notes ? el('p', { text: 'Notes: ' + a.notes }) : null]);
      U.formModal({ title: 'Review application', size: 'lg', intro: summary, fields: withOptions(F.decision, 'decision', opts), values: { decision: '', note: a.decisionNote || '' }, submitLabel: 'Save decision',
        save: function (v) { return svc.decideApplication(a.id, v); },
        onSaved: function (res) { U.notify.success(a.id + ' is now ' + CamNGo.adminLogic.statusInfo(res.record.status).label.toLowerCase() + '.' + (res.record.status === 'approved' ? ' Create its reservation in Reservations.' : '')); render(); } });
    });
  }
  function startReview(a) { svc.startReview(a.id).then(function (res) { if (res.ok) { U.notify.success(a.id + ' is under review.'); render(); } else U.notify.error(res.errors._form); }); }
  function actions(a) {
    if (a.status === 'submitted') return [{ label: 'Start review', variant: 'primary', onClick: function () { startReview(a); } }];
    if (a.status === 'needs_info') return [{ label: 'Resume review', onClick: function () { startReview(a); } }];
    if (a.status === 'under_review') return [{ label: 'Review and decide', variant: 'primary', onClick: function () { review(a); } }];
    if (a.status === 'approved' && !a.reservationId) return [{ label: 'Create reservation', onClick: function () { window.location.href = 'reservations.html?application=' + encodeURIComponent(a.id); } }];
    return [];
  }
  function draw(rows) {
    root.textContent = '';
    root.appendChild(U.dataNotice(svc.meta));
    root.appendChild(el('div', { class: 'ov-bar' }, [el('span', { class: 'hint', text: customers.length ? rows.length + (rows.length === 1 ? ' application' : ' applications') : 'Add a customer first (Customers page), then record their application here.' }),
      U.button('New application', { disabled: !customers.length, onClick: openNew })]));
    root.appendChild(U.card({ title: 'Applications', body: U.dataTable({ caption: 'Applications', noun: 'applications', pageSize: 10, searchLabel: 'Search applications', rowLabel: function (r) { return r.id; }, sort: { key: 'createdAt', dir: 'desc' }, rows: rows,
      empty: { title: 'No applications yet', text: 'Applications you create here, and later those submitted on the customer website, will appear in this list.' }, filters: [{ key: 'status', label: 'Status' }],
      columns: [{ key: 'id', label: 'Application' }, { key: 'customer', label: 'Customer' }, { key: 'pickup', label: 'Pickup', type: 'date', render: function (r) { return U.fmtDate(r.pickup); } }, { key: 'ret', label: 'Return', type: 'date', render: function (r) { return U.fmtDate(r.ret); } },
        { key: 'status', label: 'Status', type: 'status', render: function (r) { return U.statusBadge(r.status); } }, { key: 'idStatus', label: 'ID check', render: function (r) { return U.statusBadge(r.idStatus); } }, { key: 'createdAt', label: 'Created', type: 'date', render: function (r) { return U.fmtDate(r.createdAt); } }],
      actions: actions }) }));
  }
  function render() {
    root.textContent = ''; root.appendChild(U.loadingState({ text: 'Loading applications\u2026' }));
    return Promise.all([svc.listApplications(), svc.listCustomers(), svc.listCameraModels()]).then(function (r) { customers = r[1]; models = r[2]; draw(r[0]); })
      .catch(function (e) { root.textContent = ''; root.appendChild(U.errorState({ title: 'Could not load applications.', text: e && e.message, onRetry: render })); });
  }
  render();
})();
