/* Development-only component gallery. Every demo uses FICTIONAL records held in memory only. */
(function () {
  'use strict';
  var U = window.CamNGo.ui, L = window.CamNGo.adminLogic, LC = window.CamNGo.lifecycles, el = U.el, root = document.getElementById('gallery');
  function section(title, content) { root.appendChild(U.card({ title: title, body: content })); }
  function money(n) { return '\u20b1 ' + Number(n).toLocaleString('en-US'); }

  /* ----- fictional sample applications ----- */
  var NAMES = ['Sample Customer', 'Demo Person', 'Test Renter', 'Example Client'];
  var CAMS = ['Sample Camera A', 'Sample Camera B', 'Sample Lens Kit', 'Sample Action Cam', 'Sample Tripod Set'];
  var ST = ['submitted', 'under_review', 'needs_info', 'approved', 'rejected'];
  var apps = [];
  for (var i = 1; i <= 27; i++) {
    apps.push({ ref: 'SAMPLE-APP-' + String(i).padStart(3, '0'), name: NAMES[i % 4] + ' ' + i, email: 'sample' + i + '@example.invalid', camera: CAMS[i % 5],
      start: '2026-0' + (1 + (i % 9)) + '-' + String(1 + (i * 3) % 27).padStart(2, '0'), status: ST[i % 5], amount: 500 + (i * 137) % 2400 });
  }
  var table; // main demo table

  function details(r) {
    var dl = el('dl', { class: 'demo-detail' });
    [['Reference', r.ref], ['Customer', r.name], ['Email', r.email], ['Camera', r.camera], ['Start date', r.start], ['Amount', money(r.amount)]].forEach(function (p) { dl.appendChild(el('dt', { text: p[0] })); dl.appendChild(el('dd', { text: p[1] })); });
    dl.appendChild(el('dt', { text: 'Status' })); dl.appendChild(el('dd', {}, U.statusBadge(r.status)));
    return dl;
  }
  function moveTo(r, to) {
    var res = LC.canTransition('application', r.status, to, {});          // existing lifecycle rules decide what is allowed
    if (!res.ok) { U.notify.error('That change is not allowed: ' + res.reason.replace(/_/g, ' ') + '.'); return; }
    r.status = to; table.dt.setRows(apps); U.notify.success(r.ref + ' is now ' + L.statusInfo(to).label + '.');
  }
  var VERB = { under_review: 'Review', approved: 'Approve', rejected: 'Reject', needs_info: 'Needs info' };
  function rowActions(r) {
    var items = [{ label: 'View', ariaLabel: 'View ' + r.ref, onClick: function () { U.modal({ title: 'Application ' + r.ref, body: details(r), actions: [{ label: 'Close', variant: 'secondary' }] }); } }];
    ((LC.TRANSITIONS.application[r.status]) || []).forEach(function (to) {
      var bad = to === 'rejected';
      items.push({ label: VERB[to] || L.statusInfo(to).label, variant: bad ? 'danger' : 'secondary', ariaLabel: (bad ? 'Reject ' : 'Move to ' + L.statusInfo(to).label + ': ') + r.ref,
        confirm: { title: bad ? 'Reject ' + r.ref + '?' : 'Change status of ' + r.ref + '?', message: 'Status will change from ' + L.statusInfo(r.status).label + ' to ' + L.statusInfo(to).label + '. This only changes fictional sample data.', confirmLabel: bad ? 'Reject' : 'Change status' },
        onClick: function () { moveTo(r, to); } });
    });
    return items;
  }
  table = U.dataTable({
    caption: 'Fictional sample applications', noun: 'applications', pageSize: 5, rowLabel: function (r) { return r.ref; }, searchLabel: 'Search applications',
    columns: [
      { key: 'ref', label: 'Reference' }, { key: 'name', label: 'Customer' }, { key: 'camera', label: 'Camera' },
      { key: 'start', label: 'Start date', type: 'date' },
      { key: 'status', label: 'Status', type: 'status', render: function (r) { return U.statusBadge(r.status); } },
      { key: 'amount', label: 'Amount', type: 'number', align: 'right', render: function (r) { return money(r.amount); }, text: function (r) { return String(r.amount); } }
    ],
    filters: [{ key: 'status', label: 'Status' }, { key: 'camera', label: 'Camera' }], rows: apps, actions: rowActions
  });

  var addBtn = U.button('Add sample application', { onClick: openAdd });
  var FIELDS = [
    { key: 'name', label: 'Customer name', required: true, minLength: 2, maxLength: 60, hint: 'Use a fictional name.' },
    { key: 'email', label: 'Email', type: 'email', required: true },
    { key: 'camera', label: 'Camera', type: 'select', required: true, options: [{ value: '', label: 'Choose\u2026' }].concat(CAMS) },
    { key: 'start', label: 'Start date', type: 'date', required: true },
    { key: 'end', label: 'End date', type: 'date', required: true, after: 'start', afterLabel: 'the start date' },
    { key: 'qty', label: 'Number of items', type: 'number', required: true, integer: true, min: 1, max: 5, hint: 'Demo rule: 1 to 5.' },
    { key: 'notes', label: 'Notes', type: 'textarea', maxLength: 120, hint: 'Optional. Up to 120 characters.' },
    { key: 'ok', label: 'I confirm this is fictional sample data', type: 'checkbox', required: true }
  ];
  function openAdd() {
    var m, form = U.form({ fields: FIELDS, submitLabel: 'Add application', onCancel: function () { m.close('cancel'); },
      onSubmit: function (v) {
        return new Promise(function (res) { setTimeout(res, 400); }).then(function () {
          var n = apps.length + 1; apps.unshift({ ref: 'SAMPLE-APP-' + String(n).padStart(3, '0'), name: v.name, email: v.email, camera: v.camera, start: v.start, status: 'submitted', amount: 500 * v.qty });
          table.dt.setRows(apps); m.close('saved'); U.notify.success('Added ' + v.name + ' to the sample list.');
        });
      } });
    m = U.modal({ title: 'Add sample application', size: 'lg', body: form });
  }
  section('Data table: search, filter, sort, paging, actions', el('div', { class: 'stack' }, [el('div', { class: 'row' }, addBtn),
    el('p', { class: 'hint', text: 'Try: search "camera b", filter by status, click a column heading to sort, change rows per page, then use Review / Approve / Reject (uses the existing lifecycle rules). Narrow the window below 700px to see the stacked layout. Changes live in memory only.' }), table]));

  /* ----- loading / error / empty states ----- */
  var mode = 'ok';
  var stateTable = U.dataTable({ noun: 'sample records', caption: 'State demo', pageSize: 5,
    columns: [{ key: 'ref', label: 'Reference' }, { key: 'item', label: 'Item' }],
    empty: { title: 'No sample records yet', text: 'Records will appear here once they exist.' },
    load: function () { return new Promise(function (res, rej) { setTimeout(function () { if (mode === 'error') rej(new Error('The sample server did not respond.')); else res(mode === 'empty' ? [] : [{ ref: 'SAMPLE-1', item: 'Loaded item one' }, { ref: 'SAMPLE-2', item: 'Loaded item two' }]); }, 1200); }); } });
  function setMode(m) { return function () { mode = m; stateTable.dt.reload(); }; }
  section('Loading, empty and error states', el('div', { class: 'stack' }, [el('div', { class: 'row' }, [
    U.button('Load OK', { variant: 'secondary', small: true, onClick: setMode('ok') }), U.button('Load empty', { variant: 'secondary', small: true, onClick: setMode('empty') }), U.button('Simulate error', { variant: 'secondary', small: true, onClick: setMode('error') })]), stateTable]));

  /* ----- dialogs ----- */
  var out = el('p', { class: 'hint', role: 'status', text: 'Result will appear here.' });
  section('Modal and confirmation dialogs', el('div', { class: 'stack' }, [el('div', { class: 'row' }, [
    U.button('Open modal', { variant: 'secondary', onClick: function () { U.modal({ title: 'Sample modal', body: 'Press Esc, click outside, or use a button to close. Tab stays inside the dialog.', actions: [{ label: 'Close', variant: 'secondary' }, { label: 'Got it', variant: 'primary' }] }); } }),
    U.button('Confirm (normal)', { variant: 'secondary', onClick: function () { U.confirm({ title: 'Save changes?', message: 'This will update the sample record.', confirmLabel: 'Save' }).then(function (ok) { out.textContent = ok ? 'Confirmed.' : 'Cancelled.'; }); } }),
    U.button('Confirm (danger)', { variant: 'danger', onClick: function () { U.confirm({ title: 'Remove sample record?', message: 'This cannot be undone in the sample list.', confirmLabel: 'Remove', danger: true }).then(function (ok) { out.textContent = ok ? 'Removed (sample).' : 'Cancelled.'; }); } })]), out]));

  /* ----- notifications ----- */
  section('Notifications', el('div', { class: 'row' }, [
    U.button('Success', { variant: 'secondary', small: true, onClick: function () { U.notify.success('Saved to the sample list.'); } }),
    U.button('Warning', { variant: 'secondary', small: true, onClick: function () { U.notify.warning('This item is due soon.'); } }),
    U.button('Error', { variant: 'secondary', small: true, onClick: function () { U.notify.error('Could not save. Try again.'); } }),
    U.button('Info', { variant: 'secondary', small: true, onClick: function () { U.notify.info('Sample data resets when you reload.'); } })]));

  /* ----- inline form ----- */
  var inline = U.form({ submitLabel: 'Check form', fields: [
    { key: 'a', label: 'Sample name', required: true, minLength: 2 }, { key: 'b', label: 'Sample email', type: 'email', required: true }, { key: 'c', label: 'Quantity', type: 'number', integer: true, min: 1, max: 10, hint: '1 to 10.' }],
    onSubmit: function (v) { U.notify.success('Form is valid: ' + JSON.stringify(v)); } });
  section('Form validation (inline)', inline);

  /* ----- static references ----- */
  section('Status badges', el('div', { class: 'row' }, Object.keys(L.STATUS).map(function (k) { return U.statusBadge(k); })));
  section('Action buttons', el('div', { class: 'stack' }, [
    el('div', { class: 'row' }, [U.button('Primary'), U.button('Secondary', { variant: 'secondary' }), U.button('Danger', { variant: 'danger' }), U.button('Small', { small: true }), U.button('Busy', { busy: true }), U.button('Disabled', { disabled: true })]),
    U.actionButtons([{ label: 'View' }, { label: 'Approve', variant: 'primary' }, { label: 'Remove', variant: 'danger', confirm: { title: 'Remove?', message: 'Sample only.', confirmLabel: 'Remove' }, onClick: function () { U.notify.success('Removed (sample).'); } }], { label: 'Sample actions' })]));
  section('Stat cards', el('div', { class: 'stat-grid' }, [U.statCard({ label: 'Sample stat', value: 12, note: 'Fictional value' }), U.statCard({ label: 'Another stat', value: money(4200), note: 'Fictional value' }), U.statCard({ label: 'Third stat', value: '3 of 5' })]));
  section('Notices', el('div', { class: 'stack' }, [U.notice({ tone: 'info', title: 'Heads up.', text: 'This is an informational notice.' }), U.notice({ tone: 'warn', title: 'Check this.', text: 'Something needs attention.' }), U.notice({ tone: 'bad', title: 'Could not save.', text: 'Enter a valid date and try again.' }), U.notice({ tone: 'ok', title: 'Saved.', text: 'Your change was applied to sample data.' })]));
  section('Empty, loading and error blocks', el('div', { class: 'stack' }, [U.emptyState({ title: 'No applications yet', text: 'New applications appear here once customers submit them.' }), U.loadingState({ text: 'Loading\u2026' }), U.errorState({ title: 'Could not load data.', text: 'The sample server did not respond.', onRetry: function () { U.notify.info('Retrying (sample).'); } })]));
  section('Placeholder panel', U.placeholder({ title: 'Not built yet', planned: ['Planned item one', 'Planned item two'] }));
})();
