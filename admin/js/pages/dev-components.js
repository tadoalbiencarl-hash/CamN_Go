/* Development-only component gallery: renders each reusable component with fictional sample values. */
(function () {
  'use strict';
  var U = window.CamNGo.ui, el = U.el, root = document.getElementById('gallery');
  function section(title, content) { root.appendChild(U.card({ title: title, body: content })); }
  section('Status badges', el('div', { class: 'row' }, [
    U.badge('Confirmed', 'ok'), U.badge('Pending review', 'pending'), U.badge('Due soon', 'warn'), U.badge('Overdue', 'bad'), U.badge('Info', 'info'), U.badge('Archived', 'neutral')]));
  section('Buttons', el('div', { class: 'row' }, [
    U.button('Save changes'), U.button('Cancel', { variant: 'secondary' }), U.button('Remove', { variant: 'danger' }), U.button('Small', { small: true }), U.button('Disabled', { disabled: true })]));
  section('Stat cards', el('div', { class: 'stat-grid' }, [
    U.statCard({ label: 'Sample stat', value: 12, note: 'Fictional value' }), U.statCard({ label: 'Another stat', value: '\u20b1 4,200', note: 'Fictional value' }), U.statCard({ label: 'Third stat', value: '3 of 5' })]));
  section('Notices', el('div', { class: 'stack' }, [
    U.notice({ tone: 'info', title: 'Heads up.', text: 'This is an informational notice.' }), U.notice({ tone: 'warn', title: 'Check this.', text: 'Something needs attention.' }),
    U.notice({ tone: 'bad', title: 'Could not save.', text: 'Enter a valid date and try again.' }), U.notice({ tone: 'ok', title: 'Saved.', text: 'Your change was applied to sample data.' })]));
  section('Table', U.table({ caption: 'Sample table with fictional rows', columns: [{ key: 'ref', label: 'Reference' }, { key: 'item', label: 'Item' }, { key: 'status', label: 'Status' }, { key: 'amt', label: 'Amount', align: 'right' }],
    rows: [{ ref: 'SAMPLE-001', item: 'Sample camera A', status: U.badge('Confirmed', 'ok'), amt: '\u20b1 1,050' }, { ref: 'SAMPLE-002', item: 'Sample camera B', status: U.badge('Pending review', 'pending'), amt: '\u20b1 700' }] }));
  section('Form fields', el('div', { class: 'form-grid' }, [
    U.field({ label: 'Sample name', placeholder: 'Fictional name', hint: 'Helper text explains what to enter.' }), U.field({ label: 'Start date', type: 'date' }), U.field({ label: 'Status', type: 'select', options: ['Pending', 'Approved', 'Declined'] })]));
  section('Empty state', U.emptyState({ title: 'No applications yet', text: 'New applications appear here once customers submit them.' }));
  section('Placeholder panel', U.placeholder({ title: 'Not built yet', planned: ['Planned item one', 'Planned item two'] }));
})();
