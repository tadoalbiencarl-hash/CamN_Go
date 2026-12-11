/* Customers: add, edit, search and view customer records. All data access goes through the dataService. Fictional information only. */
(function () {
  'use strict';
  var U = CamNGo.ui, el = U.el, svc = CamNGo.adminData.getService(), F = CamNGo.adminData.FIELDS, root = document.getElementById('page-root');

  function openForm(c) {
    U.formModal({ title: c ? 'Edit ' + c.name : 'Add customer', fields: F.customer, values: c || {}, submitLabel: c ? 'Save changes' : 'Add customer',
      intro: U.notice({ tone: 'warn', text: 'Prototype: enter fictional details only. Never type real ID numbers or real personal information.' }),
      save: function (v) { return c ? svc.updateCustomer(c.id, v) : svc.createCustomer(v); },
      onSaved: function (res) { U.notify.success((c ? 'Saved ' : 'Added ') + res.record.name + ' (' + res.record.id + ').'); render(); } });
  }
  function line(label, value) { return el('p', {}, [el('strong', { text: label + ': ' }), value || '\u2014']); }
  function view(id) {
    svc.getCustomer(id).then(function (c) {
      var apps = c.applications.length ? U.table({ caption: 'Applications', columns: [{ key: 'id', label: 'Application' }, { key: 'dates', label: 'Dates' }, { key: 'status', label: 'Status' }],
        rows: c.applications.map(function (a) { return { id: a.id, dates: U.fmtDate(a.pickup) + ' to ' + U.fmtDate(a.ret), status: U.statusBadge(a.status) }; }) }) : el('p', { class: 'hint', text: 'No applications yet.' });
      var res = c.reservations.length ? U.table({ caption: 'Reservations', columns: [{ key: 'id', label: 'Reservation' }, { key: 'unit', label: 'Unit' }, { key: 'dates', label: 'Dates' }, { key: 'status', label: 'Status' }],
        rows: c.reservations.map(function (v) { return { id: v.id, unit: v.unitId || '\u2014', dates: U.fmtDate(v.start) + ' to ' + U.fmtDate(v.end), status: U.statusBadge(v.status) }; }) }) : el('p', { class: 'hint', text: 'No reservations yet.' });
      U.modal({ title: c.name + ' \u00B7 ' + c.id, size: 'lg', body: el('div', { class: 'stack' }, [line('Mobile', c.phone), line('Email', c.email), line('Address', c.address), line('Notes', c.notes), line('Added', U.fmtDate(c.createdAt)),
        line('Outstanding balance', U.peso(c.balance)), el('h3', { text: 'Applications' }), apps, el('h3', { text: 'Reservations' }), res]),
        actions: [{ label: 'Edit customer', variant: 'primary', onClick: function () { setTimeout(function () { openForm(c); }, 0); } }, { label: 'Close' }] });
    });
  }
  function draw(rows) {
    root.textContent = '';
    root.appendChild(U.dataNotice(svc.meta));
    root.appendChild(el('div', { class: 'ov-bar' }, [el('span', { class: 'hint', text: rows.length + (rows.length === 1 ? ' customer' : ' customers') }), U.button('Add customer', { onClick: function () { openForm(null); } })]));
    root.appendChild(U.card({ title: 'Customers', body: U.dataTable({ caption: 'Customers', noun: 'customers', pageSize: 10, searchLabel: 'Search customers', rowLabel: function (r) { return r.name; }, sort: { key: 'name', dir: 'asc' }, rows: rows,
      empty: { title: 'No customers yet', text: 'Add your first customer to start recording applications.' },
      columns: [{ key: 'id', label: 'ID' }, { key: 'name', label: 'Name' }, { key: 'phone', label: 'Mobile' }, { key: 'email', label: 'Email' }, { key: 'createdAt', label: 'Added', type: 'date', render: function (r) { return U.fmtDate(r.createdAt); } }],
      actions: function (r) { return [{ label: 'View', onClick: function () { view(r.id); } }, { label: 'Edit', onClick: function () { openForm(r); } }]; } }) }));
  }
  function render() {
    root.textContent = ''; root.appendChild(U.loadingState({ text: 'Loading customers\u2026' }));
    return svc.listCustomers().then(draw).catch(function (e) { root.textContent = ''; root.appendChild(U.errorState({ title: 'Could not load customers.', text: e && e.message, onRetry: render })); });
  }
  render();
})();
