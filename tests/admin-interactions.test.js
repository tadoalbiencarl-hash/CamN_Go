// Real interaction tests of the admin components in a simulated browser (jsdom).
// jsdom is OPTIONAL (the project has no dependencies): run `npm i --no-save jsdom` first, otherwise these tests are skipped.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
let JSDOM = null; try { ({ JSDOM } = require('jsdom')); } catch (e) { /* skipped below */ }
const skip = JSDOM ? false : 'jsdom not installed (npm i --no-save jsdom)';
const src = (f) => fs.readFileSync(path.join(__dirname, '..', 'admin', 'js', f), 'utf8');

function boot() {
  const dom = new JSDOM('<!DOCTYPE html><body><div class="proto-banner">b</div><div class="shell"><button id="opener">open</button><main id="m"></main></div></body>', { runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  ['../../shared/internal/lifecycles.js', 'logic.js', 'ui.js'].forEach((f) => w.eval(fs.readFileSync(path.join(__dirname, '..', 'admin', 'js', f), 'utf8')));
  const d = w.document;
  const api = {
    w, d, U: w.CamNGo.ui, mount: (n) => d.getElementById('m').appendChild(n),
    type(input, v) { input.value = v; input.dispatchEvent(new w.Event('input', { bubbles: true })); },
    change(sel, v) { sel.value = v; sel.dispatchEvent(new w.Event('change', { bubbles: true })); },
    key(target, k, o) { target.dispatchEvent(new w.KeyboardEvent('keydown', Object.assign({ key: k, bubbles: true, cancelable: true }, o))); },
    tick: (ms) => new Promise((r) => setTimeout(r, ms || 5)),
    cells: (t, i) => [...t.querySelectorAll('tbody tr')].map((tr) => tr.children[i].textContent)
  };
  return api;
}
const mk = (n) => Array.from({ length: n }, (_, i) => ({ ref: 'R' + String(i + 1).padStart(2, '0'), name: (i % 2 ? 'Odd ' : 'Even ') + 'Sample', amt: (i * 7) % 11, status: ['approved', 'rejected', 'under_review'][i % 3] }));
const cols = [{ key: 'ref', label: 'Ref' }, { key: 'name', label: 'Name' }, { key: 'amt', label: 'Amount', type: 'number', align: 'right' }, { key: 'status', label: 'Status', type: 'status' }];

test('dataTable: renders page 1 with status line, sortable headers, data-labels for the stacked mobile layout', { skip }, () => {
  const t = boot(), el = t.U.dataTable({ columns: cols, rows: mk(12), pageSize: 5, noun: 'items' }); t.mount(el);
  assert.equal(el.querySelectorAll('tbody tr').length, 5);
  assert.equal(el.querySelector('.dt-status').textContent, 'Showing 1\u20135 of 12 items.');
  assert.ok([...el.querySelectorAll('tbody td')].every((td) => td.getAttribute('data-label')));
  assert.equal(el.querySelector('th[scope=col]').getAttribute('aria-sort'), 'none');
});
test('dataTable: search filters live and a no-match shows a clear button that restores rows', { skip }, () => {
  const t = boot(), el = t.U.dataTable({ columns: cols, rows: mk(12), pageSize: 20 }); t.mount(el);
  t.type(el.querySelector('.dt-search'), 'odd'); assert.equal(el.querySelectorAll('tbody tr').length, 6);
  t.type(el.querySelector('.dt-search'), 'zzz'); assert.equal(el.querySelectorAll('tbody tr').length, 0);
  assert.match(el.querySelector('.empty h3').textContent, /No matching/);
  el.querySelector('.empty button').click(); assert.equal(el.querySelectorAll('tbody tr').length, 12); assert.equal(el.querySelector('.dt-search').value, '');
});
test('dataTable: filter dropdown is built from the data and combines with search', { skip }, () => {
  const t = boot(), el = t.U.dataTable({ columns: cols, rows: mk(12), pageSize: 20, filters: [{ key: 'status', label: 'Status' }] }); t.mount(el);
  const sel = el.querySelector('.dt-filters select');
  assert.deepEqual([...sel.options].map((o) => o.textContent), ['All', 'Approved', 'Rejected', 'Under review']);
  t.change(sel, 'approved'); assert.equal(el.querySelectorAll('tbody tr').length, 4);
  t.type(el.querySelector('.dt-search'), 'odd'); assert.equal(el.querySelectorAll('tbody tr').length, 2);
  assert.match(el.querySelector('.dt-status').textContent, /filtered from 12/);
});
test('dataTable: clicking a heading sorts asc, desc, then off; aria-sort follows and focus stays on the heading', { skip }, () => {
  const t = boot(), el = t.U.dataTable({ columns: cols, rows: mk(6), pageSize: 20 }); t.mount(el);
  const btn = () => el.querySelector('.th-sort[data-key=amt]'), th = () => btn().closest('th');
  btn().click(); assert.equal(th().getAttribute('aria-sort'), 'ascending');
  const asc = t.cells(el, 2).map(Number); assert.deepEqual(asc, [...asc].sort((a, b) => a - b)); assert.equal(t.d.activeElement, btn());
  btn().click(); assert.equal(th().getAttribute('aria-sort'), 'descending'); const desc = t.cells(el, 2).map(Number); assert.deepEqual(desc, [...desc].sort((a, b) => b - a));
  btn().click(); assert.equal(th().getAttribute('aria-sort'), 'none'); assert.equal(t.cells(el, 0)[0], 'R01');
});
test('dataTable: pagination, page size, disabled bounds, and live status text', { skip }, () => {
  const t = boot(), el = t.U.dataTable({ columns: cols, rows: mk(12), pageSize: 5 }); t.mount(el);
  const nav = () => el.querySelectorAll('.dt-nav button');
  assert.equal(nav()[0].disabled, true); nav()[1].click();
  assert.equal(el.querySelector('.dt-page').textContent, 'Page 2 of 3'); assert.equal(t.cells(el, 0)[0], 'R06');
  nav()[1].click(); assert.equal(el.querySelectorAll('tbody tr').length, 2); assert.equal(nav()[1].disabled, true);
  assert.equal(el.querySelector('.dt-status').textContent, 'Showing 11\u201312 of 12 results.');
  t.change(el.querySelector('#' + el.querySelector('.dt-ctl-size select').id), '25'); assert.equal(el.querySelectorAll('tbody tr').length, 12); assert.equal(el.querySelector('.dt-page').textContent, 'Page 1 of 1');
});
test('dataTable: loading -> ready, error -> retry, empty state, and stale loads are ignored', { skip }, async () => {
  const t = boot(); let fail = true, calls = 0;
  const el = t.U.dataTable({ columns: cols, noun: 'items', empty: { title: 'Nothing here', text: 'Soon.' }, load() { calls++; return t.tick(10).then(() => { if (fail) throw new Error('Boom'); return calls > 2 ? [] : mk(3); }); } }); t.mount(el);
  assert.ok(el.querySelector('.state-loading')); assert.equal(el.getAttribute('aria-busy'), 'true');
  await t.tick(30); assert.match(el.querySelector('.state-error').textContent, /Could not load items\..*Boom/); assert.equal(el.getAttribute('aria-busy'), 'false');
  fail = false; el.querySelector('.state-error button').click(); assert.ok(el.querySelector('.state-loading'));
  await t.tick(30); assert.equal(el.querySelectorAll('tbody tr').length, 3);
  el.dt.reload(); await t.tick(30); assert.equal(el.querySelector('.empty h3').textContent, 'Nothing here');
  // stale: start a slow reload then a new one; only the latest wins
  let n = 0; const el2 = t.U.dataTable({ columns: cols, load() { const k = ++n; return t.tick(k === 1 ? 40 : 5).then(() => (k === 1 ? mk(1) : mk(4))); } }); t.mount(el2);
  el2.dt.reload(); await t.tick(80); assert.equal(el2.querySelectorAll('tbody tr').length, 4);
});
test('dataTable: row actions render per row and fire with the right row', { skip }, () => {
  const t = boot(), seen = [], el = t.U.dataTable({ columns: cols, rows: mk(3), actions: (r) => [{ label: 'View', ariaLabel: 'View ' + r.ref, onClick: () => seen.push(r.ref) }], rowLabel: (r) => r.ref }); t.mount(el);
  el.querySelectorAll('tbody tr')[1].querySelector('button').click(); assert.deepEqual(seen, ['R02']);
  assert.equal(el.querySelector('[role=group]').getAttribute('aria-label'), 'Actions for R01');
});
test('dataTable: text from data is shown as text, never as markup', { skip }, () => {
  const t = boot(), el = t.U.dataTable({ columns: cols, rows: [{ ref: '<img src=x onerror=alert(1)>', name: '<b>x</b>', amt: 1, status: 'approved' }] }); t.mount(el);
  assert.equal(el.querySelectorAll('img, b').length, 0); assert.match(el.querySelector('td').textContent, /<img/);
});

test('modal: is an accessible dialog, focuses inside, traps Tab, closes on Esc and restores focus', { skip }, () => {
  const t = boot(), opener = t.d.getElementById('opener'); opener.focus();
  let reason = null; const m = t.U.modal({ title: 'Hello', body: 'Body text', actions: [{ label: 'One' }, { label: 'Two', variant: 'primary' }], onClose: (r) => { reason = r; } });
  const dlg = t.d.querySelector('[role=dialog]');
  assert.equal(dlg.getAttribute('aria-modal'), 'true'); assert.equal(t.d.getElementById(dlg.getAttribute('aria-labelledby')).textContent, 'Hello');
  assert.ok(dlg.contains(t.d.activeElement)); assert.ok(t.d.querySelector('.shell').hasAttribute('inert')); assert.ok(t.d.body.classList.contains('modal-open'));
  const f = [...dlg.querySelectorAll('button')], last = f[f.length - 1]; last.focus(); t.key(last, 'Tab'); assert.equal(t.d.activeElement, f[0]);
  t.key(f[0], 'Tab', { shiftKey: true }); assert.equal(t.d.activeElement, last);
  t.key(last, 'Escape'); assert.equal(t.d.querySelector('.modal-backdrop'), null); assert.equal(reason, 'escape');
  assert.equal(t.d.activeElement, opener); assert.equal(t.d.querySelector('.shell').hasAttribute('inert'), false); assert.equal(t.d.body.classList.contains('modal-open'), false);
});
test('modal: backdrop click and X close it; clicks inside do not; action returning false keeps it open', { skip }, () => {
  const t = boot(); let m = t.U.modal({ title: 'A', body: 'x', actions: [{ label: 'Stay', onClick: () => false }, { label: 'Go' }] });
  t.d.querySelector('.modal').dispatchEvent(new t.w.MouseEvent('mousedown', { bubbles: true })); assert.ok(t.d.querySelector('.modal-backdrop'));
  [...t.d.querySelectorAll('.modal-foot button')][0].click(); assert.ok(t.d.querySelector('.modal-backdrop'));
  [...t.d.querySelectorAll('.modal-foot button')][1].click(); assert.equal(t.d.querySelector('.modal-backdrop'), null);
  m = t.U.modal({ title: 'B', body: 'x' }); t.d.querySelector('.modal-backdrop').dispatchEvent(new t.w.MouseEvent('mousedown', { bubbles: true })); assert.equal(t.d.querySelector('.modal-backdrop'), null);
  m = t.U.modal({ title: 'C', body: 'x' }); t.d.querySelector('.modal-x').click(); assert.equal(t.d.querySelector('.modal-backdrop'), null);
});
test('modal: async action disables buttons while busy; dismissible:false ignores Esc', { skip }, async () => {
  const t = boot(); let release; t.U.modal({ title: 'S', body: 'x', actions: [{ label: 'Save', onClick: () => new Promise((r) => { release = r; }) }] });
  const b = t.d.querySelector('.modal-foot button'); b.click(); assert.equal(b.disabled, true); release(); await t.tick(); assert.equal(t.d.querySelector('.modal-backdrop'), null);
  t.U.modal({ title: 'N', body: 'x', dismissible: false, actions: [{ label: 'OK' }] }); t.key(t.d.querySelector('.modal-foot button'), 'Escape'); assert.ok(t.d.querySelector('.modal-backdrop')); assert.equal(t.d.querySelector('.modal-x'), null);
});
test('stacked modals: only the top one is interactive and the one below returns on close', { skip }, () => {
  const t = boot(); t.U.modal({ title: 'Lower', body: 'x' }); t.U.modal({ title: 'Upper', body: 'y' });
  const [lo, up] = t.d.querySelectorAll('.modal-backdrop'); assert.ok(lo.hasAttribute('inert')); assert.equal(up.hasAttribute('inert'), false);
  t.key(up.querySelector('.modal'), 'Escape'); assert.equal(t.d.querySelectorAll('.modal-backdrop').length, 1); assert.equal(t.d.querySelector('.modal-backdrop').hasAttribute('inert'), false); assert.ok(t.d.querySelector('.shell').hasAttribute('inert'));
});
test('confirm: resolves true on confirm, false on cancel/Esc; danger focuses Cancel; uses alertdialog', { skip }, async () => {
  const t = boot(); let p = t.U.confirm({ title: 'Sure?', message: 'msg', confirmLabel: 'Do it' });
  const dlg = t.d.querySelector('[role=alertdialog]'); assert.ok(dlg); assert.match(t.d.getElementById(dlg.getAttribute('aria-describedby')).textContent, /msg/);
  assert.equal(t.d.activeElement.textContent, 'Do it'); [...dlg.querySelectorAll('button')].find((b) => b.textContent === 'Do it').click(); assert.equal(await p, true);
  p = t.U.confirm({ title: 'Remove?', danger: true, confirmLabel: 'Remove' }); assert.equal(t.d.activeElement.textContent, 'Cancel');
  assert.ok(t.d.querySelector('.btn-danger')); t.d.activeElement.click(); assert.equal(await p, false);
  p = t.U.confirm({ title: 'Esc?' }); t.key(t.d.querySelector('.modal'), 'Escape'); assert.equal(await p, false);
});
test('actionButtons: confirm-protected button runs only after confirming', { skip }, async () => {
  const t = boot(); let ran = 0; const g = t.U.actionButtons([{ label: 'Remove', variant: 'danger', confirm: { title: 'Remove?', confirmLabel: 'Yes' }, onClick: () => { ran++; } }, { label: 'Plain', onClick: () => { ran += 10; } }], { label: 'Row' }); t.mount(g);
  g.children[1].click(); assert.equal(ran, 10); g.children[0].click(); t.d.querySelector('.modal-foot .btn-secondary').click(); await t.tick(); assert.equal(ran, 10);
  g.children[0].click(); t.d.querySelector('.modal-foot .btn-danger').click(); await t.tick(); assert.equal(ran, 11);
});

const FIELDS = [
  { key: 'name', label: 'Customer name', required: true, minLength: 2 }, { key: 'email', label: 'Email', type: 'email', required: true },
  { key: 'start', label: 'Start', type: 'date' }, { key: 'end', label: 'End', type: 'date', after: 'start' },
  { key: 'qty', label: 'Quantity', type: 'number', integer: true, min: 1, max: 5, required: true }, { key: 'ok', label: 'Confirm', type: 'checkbox', required: true }
];
const ctl = (f, k) => f.querySelector('[name=' + k + ']');
test('form: invalid submit blocks onSubmit, shows inline errors + summary, marks fields invalid and focuses the first', { skip }, () => {
  const t = boot(); let called = 0, f = t.U.form({ fields: FIELDS, onSubmit: () => { called++; } }); t.mount(f);
  f.requestSubmit ? f.requestSubmit() : f.dispatchEvent(new t.w.Event('submit', { cancelable: true, bubbles: true }));
  assert.equal(called, 0); assert.equal(ctl(f, 'name').getAttribute('aria-invalid'), 'true'); assert.equal(t.d.activeElement, ctl(f, 'name'));
  assert.match(f.querySelector('.form-summary').textContent, /Fix 4 problems/);
  const errId = ctl(f, 'name').getAttribute('aria-describedby').split(' ').pop(); assert.equal(t.d.getElementById(errId).textContent, 'Enter customer name.'); assert.equal(t.d.getElementById(errId).hidden, false);
});
test('form: errors clear as the user fixes fields; cross-field date rule re-checks; valid submit passes typed values', { skip }, () => {
  const t = boot(); let got = null, f = t.U.form({ fields: FIELDS, onSubmit: (v) => { got = v; } }); t.mount(f);
  f.dispatchEvent(new t.w.Event('submit', { cancelable: true, bubbles: true }));
  t.type(ctl(f, 'name'), 'Amy Sample'); assert.equal(ctl(f, 'name').hasAttribute('aria-invalid'), false);
  t.type(ctl(f, 'email'), 'bad'); assert.equal(ctl(f, 'email').getAttribute('aria-invalid'), 'true'); t.type(ctl(f, 'email'), 'amy@example.invalid'); assert.equal(ctl(f, 'email').hasAttribute('aria-invalid'), false);
  t.type(ctl(f, 'start'), '2026-05-10'); t.type(ctl(f, 'end'), '2026-05-01'); assert.equal(ctl(f, 'end').getAttribute('aria-invalid'), 'true');
  t.type(ctl(f, 'start'), '2026-04-01'); assert.equal(ctl(f, 'end').hasAttribute('aria-invalid'), false);
  t.type(ctl(f, 'qty'), '9'); f.dispatchEvent(new t.w.Event('submit', { cancelable: true, bubbles: true })); assert.equal(got, null); assert.match(t.d.getElementById(ctl(f, 'qty').getAttribute('aria-describedby').split(' ').pop()).textContent, /at most 5/);
  t.type(ctl(f, 'qty'), '3'); ctl(f, 'ok').checked = true; ctl(f, 'ok').dispatchEvent(new t.w.Event('change', { bubbles: true }));
  f.dispatchEvent(new t.w.Event('submit', { cancelable: true, bubbles: true }));
  assert.deepEqual(JSON.parse(JSON.stringify(got)), { name: 'Amy Sample', email: 'amy@example.invalid', start: '2026-04-01', end: '2026-05-01', qty: 3, ok: true });
  assert.equal(f.querySelector('.form-summary').hidden, true);
});
test('form: async submit shows busy state; a rejection shows a form-level error and keeps values', { skip }, async () => {
  const t = boot(); let reject, f = t.U.form({ fields: [{ key: 'a', label: 'A', required: true }], values: { a: 'keep me' }, submitLabel: 'Save', onSubmit: () => new Promise((_, rj) => { reject = rj; }) }); t.mount(f);
  const btn = f.querySelector('[type=submit]'); f.dispatchEvent(new t.w.Event('submit', { cancelable: true, bubbles: true }));
  assert.equal(btn.disabled, true); assert.equal(btn.textContent, 'Saving\u2026'); reject(new Error('Server said no.')); await t.tick();
  assert.equal(btn.disabled, false); assert.equal(btn.textContent, 'Save'); assert.match(f.querySelector('.form-error').textContent, /Could not save\. Server said no\./); assert.equal(ctl(f, 'a').value, 'keep me');
});
test('form: error summary links focus their field; reset clears everything', { skip }, () => {
  const t = boot(), f = t.U.form({ fields: FIELDS, onSubmit() {} }); t.mount(f); f.dispatchEvent(new t.w.Event('submit', { cancelable: true, bubbles: true }));
  const link = [...f.querySelectorAll('.form-summary a')][1]; link.click(); assert.equal(t.d.activeElement, ctl(f, 'email'));
  f.api.reset(); assert.equal(f.querySelector('.form-summary').hidden, true); assert.equal(ctl(f, 'name').hasAttribute('aria-invalid'), false);
});
test('form inside a modal: submit success closes the dialog', { skip }, async () => {
  const t = boot(); let m; const f = t.U.form({ fields: [{ key: 'a', label: 'A', required: true }], onSubmit: () => Promise.resolve().then(() => m.close('saved')) });
  m = t.U.modal({ title: 'Add', body: f }); assert.equal(t.d.activeElement, ctl(f, 'a')); t.type(ctl(f, 'a'), 'x'); f.dispatchEvent(new t.w.Event('submit', { cancelable: true, bubbles: true })); await t.tick(); assert.equal(t.d.querySelector('.modal-backdrop'), null);
});

test('notify: success/warning/error/info use the right roles, dismiss works, errors persist, others time out', { skip }, async () => {
  const t = boot(), U = t.U;
  const ok = U.notify.success('Saved', { timeout: 20 }), warn = U.notify.warning('Careful', { timeout: 0 }), bad = U.notify.error('Broke'), info = U.notify.info('FYI', { timeout: 0 });
  const toasts = [...t.d.querySelectorAll('.toast')]; assert.deepEqual(toasts.map((x) => x.getAttribute('role')), ['status', 'alert', 'alert', 'status']);
  assert.match(toasts[0].textContent, /^Success: /); assert.match(toasts[2].textContent, /^Error: /); assert.ok(toasts[2].classList.contains('toast-bad'));
  await t.tick(60); assert.equal(t.d.querySelectorAll('.toast').length, 3); assert.equal(t.d.querySelector('.toast-ok'), null);
  t.d.querySelector('.toast-warn .toast-close').click(); assert.equal(t.d.querySelector('.toast-warn'), null); bad(); assert.equal(t.d.querySelector('.toast-bad'), null);
  for (let i = 0; i < 7; i++) U.notify.info('n' + i, { timeout: 0 }); assert.ok(t.d.querySelectorAll('.toast').length <= 4);
});
test('statusBadge, loadingState and errorState render accessible markup', { skip }, () => {
  const t = boot(), U = t.U; const b = U.statusBadge('under_review'); assert.equal(b.textContent, 'Under review'); assert.ok(b.classList.contains('badge-pending'));
  assert.equal(U.statusBadge('weird').textContent, 'Weird'); assert.equal(U.loadingState().getAttribute('role'), 'status');
  let retried = 0; const e = U.errorState({ onRetry: () => { retried++; } }); assert.equal(e.getAttribute('role'), 'alert'); e.querySelector('button').click(); assert.equal(retried, 1);
});
test('component gallery page runs end to end: table, filter, confirm-then-change status, add via modal form', { skip }, async () => {
  const root = path.join(__dirname, '..', 'admin'), errs = [];
  const { VirtualConsole } = require('jsdom'), vc = new VirtualConsole(); vc.on('jsdomError', (e) => errs.push(e.message));
  const dom = await JSDOM.fromFile(path.join(root, 'dev-components.html'), { runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc, beforeParse(w) { w.matchMedia = () => ({ matches: false, addEventListener() {}, addListener() {} }); } });
  const w = dom.window, d = w.document; await new Promise((r) => setTimeout(r, 700));
  assert.deepEqual(errs, []); const table = d.querySelector('.dt'); assert.equal(table.querySelectorAll('tbody tr').length, 5);
  assert.match(table.querySelector('.dt-status').textContent, /of 27 applications/);
  const q = table.querySelector('.dt-search'); q.value = 'SAMPLE-APP-027'; q.dispatchEvent(new w.Event('input', { bubbles: true })); assert.equal(table.querySelectorAll('tbody tr').length, 1);
  const before = table.querySelector('.badge').textContent; const row = table.querySelector('tbody tr'); const acts = [...row.querySelectorAll('.row-actions button')]; assert.ok(acts.length >= 2);
  acts[1].click(); d.querySelector('.modal-foot .btn-primary, .modal-foot .btn-danger').click(); await new Promise((r) => setTimeout(r, 20));
  assert.notEqual(table.querySelector('.badge').textContent, before); assert.ok(d.querySelector('.toast-ok'));
  d.querySelector('.card-body .btn-primary').click(); const m = d.querySelector('[role=dialog]'); assert.ok(m); m.querySelector('[type=submit]').click();
  m.querySelector('form').dispatchEvent(new w.Event('submit', { cancelable: true, bubbles: true })); assert.match(m.querySelector('.form-summary').textContent, /problems/);
  w.close();
});
