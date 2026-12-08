// Pure logic behind the admin components: table query, validation, status display (no DOM needed).
const test = require('node:test'), assert = require('node:assert/strict');
const L = require('../admin/js/logic.js');
const LC = require('../shared/internal/lifecycles.js');

const cols = [
  { key: 'ref', label: 'Ref' }, { key: 'name', label: 'Name' },
  { key: 'start', label: 'Start', type: 'date' }, { key: 'amount', label: 'Amount', type: 'number' },
  { key: 'status', label: 'Status', type: 'status' }
];
const rows = [
  { ref: 'A-10', name: 'Zed Sample', start: '2026-03-01', amount: 900, status: 'approved' },
  { ref: 'A-2', name: 'amy Sample', start: '2026-01-15', amount: 100, status: 'under_review' },
  { ref: 'A-1', name: 'Bob Demo', start: '', amount: null, status: 'approved' },
  { ref: 'A-3', name: 'Cy Demo', start: '2026-02-10', amount: 100, status: 'rejected' }
];
const refs = (q) => q.rows.map((r) => r.ref);

test('search is case-insensitive, multi-term (AND), and matches status labels', () => {
  assert.deepEqual(refs(L.queryTable(rows, cols, { search: 'SAMPLE' })), ['A-10', 'A-2']);
  assert.deepEqual(refs(L.queryTable(rows, cols, { search: 'sample 900' })), ['A-10']);
  assert.deepEqual(refs(L.queryTable(rows, cols, { search: 'under review' })), ['A-2']);
  assert.equal(L.queryTable(rows, cols, { search: 'nomatch' }).total, 0);
});
test('filters narrow exactly and combine with search; empty value means All', () => {
  assert.deepEqual(refs(L.queryTable(rows, cols, { filters: { status: 'approved' } })), ['A-10', 'A-1']);
  assert.deepEqual(refs(L.queryTable(rows, cols, { filters: { status: 'approved' }, search: 'demo' })), ['A-1']);
  assert.equal(L.queryTable(rows, cols, { filters: { status: '' } }).total, 4);
});
test('sorting: natural text order, numbers, dates, desc, stable ties, empty values last', () => {
  assert.deepEqual(refs(L.queryTable(rows, cols, { sort: { key: 'ref', dir: 'asc' } })), ['A-1', 'A-2', 'A-3', 'A-10']);
  assert.deepEqual(refs(L.queryTable(rows, cols, { sort: { key: 'name', dir: 'asc' } })), ['A-2', 'A-1', 'A-3', 'A-10']);
  assert.deepEqual(refs(L.queryTable(rows, cols, { sort: { key: 'amount', dir: 'asc' } })), ['A-2', 'A-3', 'A-10', 'A-1']);
  assert.deepEqual(refs(L.queryTable(rows, cols, { sort: { key: 'amount', dir: 'desc' } })), ['A-10', 'A-2', 'A-3', 'A-1']);
  assert.deepEqual(refs(L.queryTable(rows, cols, { sort: { key: 'start', dir: 'asc' } })), ['A-2', 'A-3', 'A-10', 'A-1']);
  assert.deepEqual(refs(L.queryTable(rows, cols, { sort: { key: 'start', dir: 'desc' } })), ['A-10', 'A-3', 'A-2', 'A-1']);
});
test('paging: slices, clamps page, reports ranges', () => {
  const q = L.queryTable(rows, cols, { pageSize: 3, page: 2 });
  assert.deepEqual([q.page, q.pageCount, q.from, q.to, q.total, q.rows.length], [2, 2, 4, 4, 4, 1]);
  assert.equal(L.queryTable(rows, cols, { pageSize: 3, page: 99 }).page, 2);
  assert.equal(L.queryTable(rows, cols, { pageSize: 3, page: -4 }).page, 1);
  const none = L.queryTable([], cols, { pageSize: 5 });
  assert.deepEqual([none.total, none.pageCount, none.from, none.to, none.page], [0, 1, 0, 0, 1]);
});
test('queryTable never mutates its input rows', () => {
  const copy = JSON.stringify(rows); L.queryTable(rows, cols, { sort: { key: 'ref', dir: 'desc' }, search: 'a' });
  assert.equal(JSON.stringify(rows), copy);
});
test('distinct gives sorted unique values for filter menus', () => {
  assert.deepEqual(L.distinct(rows, cols[4]), ['approved', 'rejected', 'under_review']);
});

const V = (values, fields) => L.validate(values, fields);
test('validation: required, length, pattern', () => {
  const f = [{ key: 'n', label: 'Customer name', required: true, minLength: 2, maxLength: 5, pattern: '^[A-Za-z]+$', patternMessage: 'Letters only.' }];
  assert.equal(V({ n: '' }, f).errors.n, 'Enter customer name.');
  assert.equal(V({ n: '   ' }, f).errors.n, 'Enter customer name.');
  assert.match(V({ n: 'A' }, f).errors.n, /at least 2/);
  assert.match(V({ n: 'Abcdefg' }, f).errors.n, /5 characters or fewer/);
  assert.equal(V({ n: 'Ab1' }, f).errors.n, 'Letters only.');
  assert.equal(V({ n: 'Abc' }, f).ok, true);
});
test('validation: optional fields may be empty but are checked when filled', () => {
  const f = [{ key: 'e', label: 'Email', type: 'email' }];
  assert.equal(V({ e: '' }, f).ok, true);
  assert.equal(V({ e: 'nope' }, f).ok, false);
  assert.equal(V({ e: 'a@b.co' }, f).ok, true);
});
test('validation: numbers (range, whole, not-a-number)', () => {
  const f = [{ key: 'q', label: 'Quantity', type: 'number', integer: true, min: 1, max: 5 }];
  assert.match(V({ q: '0' }, f).errors.q, /at least 1/); assert.match(V({ q: '6' }, f).errors.q, /at most 5/);
  assert.match(V({ q: '2.5' }, f).errors.q, /whole number/); assert.match(V({ q: 'abc' }, f).errors.q, /must be a number/);
  assert.equal(V({ q: '3' }, f).ok, true); assert.equal(V({ q: 3 }, f).ok, true);
});
test('validation: dates must be real and respect "after"', () => {
  const f = [{ key: 's', label: 'Start', type: 'date', required: true }, { key: 'e', label: 'End date', type: 'date', required: true, after: 's', afterLabel: 'the start date' }];
  assert.equal(V({ s: '2026-02-30', e: '2026-03-01' }, f).errors.s, 'Enter a real date.');
  assert.match(V({ s: '2026-03-05', e: '2026-03-01' }, f).errors.e, /cannot be before the start date/);
  assert.equal(V({ s: '2026-03-05', e: '2026-03-05' }, f).ok, true);
  assert.match(V({ s: '', e: '' }, f).errors.s, /Choose start/);
});
test('validation: required checkbox and custom rule', () => {
  const f = [{ key: 'ok', label: 'Fictional data', type: 'checkbox', required: true }, { key: 'x', label: 'X', custom: (v) => (v === 'bad' ? 'X is bad.' : null) }];
  assert.match(V({ ok: false, x: '' }, f).errors.ok, /Confirm/); assert.equal(V({ ok: true, x: 'bad' }, f).errors.x, 'X is bad.');
  assert.equal(V({ ok: true, x: 'fine' }, f).ok, true);
});
test('status display covers every lifecycle and payment status, with a safe fallback', () => {
  const names = new Set(Object.values(LC.TRANSITIONS).flatMap((t) => Object.keys(t)));
  ['unpaid', 'paid', 'partially_paid', 'overpaid'].forEach((n) => names.add(n));
  assert.deepEqual([...names].filter((n) => !L.STATUS[n]), []);
  assert.deepEqual(L.statusInfo('under_review'), { label: 'Under review', tone: 'pending' });
  assert.deepEqual(L.statusInfo('mystery_state'), { label: 'Mystery state', tone: 'neutral' });
  assert.deepEqual(L.statusInfo(undefined), { label: 'Unknown', tone: 'neutral' });
  for (const k of Object.keys(L.STATUS)) assert.ok(['ok', 'pending', 'warn', 'bad', 'info', 'neutral'].includes(L.STATUS[k][1]), k);
});
