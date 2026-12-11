// Overview behaviour in a simulated browser (jsdom is optional: `npm i --no-save jsdom`, otherwise skipped).
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), loader = require('../admin/js/loader.js');
let JSDOM = null; try { ({ JSDOM } = require('jsdom')); } catch (e) { /* skipped below */ }
const skip = JSDOM ? false : 'jsdom not installed (npm i --no-save jsdom)';
const tick = (ms = 25) => new Promise((r) => setTimeout(r, ms));

async function boot(opts) {
  const dom = new JSDOM('<!DOCTYPE html><body><main><div id="overview-root"></div></main></body>', { runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window, errors = []; w.addEventListener('error', (e) => errors.push(e.message));
  // same scripts and order as the real page, except the shell (navigation) which Overview does not need
  const load = (s) => w.eval(fs.readFileSync(path.join(__dirname, '..', 'admin', s), 'utf8'));
  for (const s of loader.SCRIPTS.filter((x) => x !== 'js/shell.js')) load(s);
  w.eval('CamNGo.adminData.serviceOptions = ' + JSON.stringify(opts || { sample: true }));   // tests choose the dataset
  for (const s of loader.PAGE_SCRIPTS.overview) load(s);
  await tick(60); return { w, d: w.document, errors };
}
const stat = (d, label) => [...d.querySelectorAll('.stat')].find((s) => s.querySelector('.stat-label').textContent === label);
const val = (d, label) => stat(d, label).querySelector('.stat-value').textContent;
const card = (d, title) => [...d.querySelectorAll('.card')].find((c) => c.querySelector('.card-title').textContent === title);
const cells = (node) => [...node.querySelectorAll('tbody tr')].map((tr) => [...tr.children].map((c) => c.textContent.trim()));
const fieldInput = (d, start) => d.getElementById([...d.querySelectorAll('.modal label')].find((l) => l.textContent.startsWith(start)).getAttribute('for'));
const submit = (w, form) => form.dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));

test('overview shows calculated statistics from the sample data, clearly labelled as fictional', { skip }, async () => {
  const { d, errors } = await boot();
  assert.deepEqual(errors, []);
  assert.match(d.querySelector('.notice').textContent, /fictional/i); assert.match(d.querySelector('.notice').textContent, /not yet approved/i);
  const want = { 'Applications awaiting review': '2', 'Pickups today': '1', 'Returns due today': '1', 'Active rentals': '2', 'Overdue rentals': '1', 'Outstanding balance': '\u20B12,000', 'Units available today': '1 of 6' };
  for (const [k, v] of Object.entries(want)) assert.equal(val(d, k), v, k);
  assert.match(stat(d, 'Overdue rentals').textContent, /\u20B11,000 overdue fees/); assert.match(stat(d, 'Applications awaiting review').textContent, /1 waiting for customer info/); assert.match(stat(d, 'Active rentals').textContent, /1 returned, awaiting inspection/);
  assert.match(val(d, 'Cash received this month'), /^\u20B1[\d,]+$/);
});
test("today's schedule, overdue rentals and inventory availability list the linked records", { skip }, async () => {
  const { d } = await boot();
  const sched = cells(card(d, "Today's schedule")).map((r) => r.slice(0, 4).join('|')).sort();
  assert.deepEqual(sched, ['Inspection due|Carla Sample|CAM-003|R-1003', 'Pickup|Ella Sample|CAM-005|V-2003', 'Return due|Ana Sample|CAM-001|R-1001']);
  const over = cells(card(d, 'Overdue rentals')); assert.equal(over.length, 1); assert.deepEqual([over[0][0], over[0][1], over[0][2], over[0][4], over[0][5], over[0][6]], ['R-1002', 'Ben Sample', 'CAM-002', '1', '\u20B11,000', '\u20B12,000']);
  const inv = cells(card(d, 'Inventory availability')); assert.equal(inv.length, 6);
  const row = (u) => inv.find((r) => r[0] === u).join(' | ');
  assert.match(row('CAM-004'), /Available now · next: V-2001/); assert.match(row('CAM-002'), /overdue \(return date unknown\)/); assert.match(row('CAM-003'), /inspection pending/i); assert.match(row('CAM-006'), /lens cleaning/); assert.match(card(d, 'Inventory availability').textContent, /1 of 6 units available today/);
});
test('recent applications table searches, filters and pages', { skip }, async () => {
  const { w, d } = await boot(); const c = card(d, 'Recent applications');
  assert.equal(cells(c).length, 5, 'first page of 5 (10 sample applications)'); assert.match(c.textContent, /A-3001/);
  const search = c.querySelector('input[type=search]'); search.value = 'hugo'; search.dispatchEvent(new w.Event('input', { bubbles: true })); await tick();
  assert.deepEqual(cells(c).map((r) => r[0]), ['A-3001']);
  search.value = 'zzz'; search.dispatchEvent(new w.Event('input', { bubbles: true })); await tick(); assert.match(c.textContent, /No matching applications/);
});
test('Prototype rules: apply recalculates estimates; history is untouched; reset restores defaults', { skip }, async () => {
  const { w, d, errors } = await boot(), est = () => card(d, 'Estimates that use the current rules').textContent, bar = () => d.querySelector('.ov-bar').textContent;
  assert.match(est(), /\u20B13,850/); assert.match(est(), /\u20B1500/); assert.match(est(), /\u20B11,000/); assert.match(bar(), /provisional defaults/);
  [...d.querySelectorAll('button')].find((b) => b.textContent === 'Prototype rules').click(); await tick();
  assert.ok(d.querySelector('.modal')); assert.match(d.querySelector('.modal').textContent, /not approved/); assert.equal(d.querySelectorAll('.modal input[type=number]').length, 6);
  fieldInput(d, 'Short-rental daily rate').value = '400'; fieldInput(d, 'Overdue fee per day').value = '2000'; fieldInput(d, 'Extension fee per day').value = '600';
  submit(w, d.querySelector('.modal form')); await tick(80);
  assert.match(est(), /\u20B14,400/); assert.match(est(), /\u20B1600/); assert.match(est(), /\u20B12,000/); assert.match(bar(), /3 changed/);
  assert.equal(val(d, 'Outstanding balance'), '\u20B12,000', 'recorded charges and payments unchanged'); assert.match(stat(d, 'Overdue rentals').textContent, /\u20B11,000 overdue fees charged so far/);
  assert.equal(cells(card(d, 'Overdue rentals'))[0][5], '\u20B11,000', 'recorded overdue charge unchanged');
  assert.ok(d.querySelector('.modal'), 'dialog stays open for further edits');
  [...d.querySelectorAll('.modal button')].find((b) => b.textContent === 'Reset to defaults').click(); await tick(80);
  assert.equal(d.querySelector('.modal'), null, 'reset closes the dialog'); assert.match(est(), /\u20B13,850/); assert.match(bar(), /provisional defaults/);
  assert.deepEqual(errors, []);
});
test('Prototype rules: invalid values are blocked with a message and nothing changes', { skip }, async () => {
  const { w, d } = await boot(); [...d.querySelectorAll('button')].find((b) => b.textContent === 'Prototype rules').click(); await tick();
  fieldInput(d, 'Overdue fee per day').value = '-5'; fieldInput(d, 'Long-rental threshold').value = '1'; submit(w, d.querySelector('.modal form')); await tick(50);
  assert.match(d.querySelector('.modal').textContent, /must be at least 0/); assert.match(d.querySelector('.modal').textContent, /must be at least 2/);
  assert.match(d.querySelector('.ov-bar').textContent, /provisional defaults/); assert.match(card(d, 'Estimates that use the current rules').textContent, /\u20B13,850/);
});
test('the Overview page and loader are wired together and the page has no inline script or placeholder', () => {
  const h = fs.readFileSync(path.join(__dirname, '..', 'admin', 'index.html'), 'utf8');
  assert.match(h, /id="overview-root"/); assert.doesNotMatch(h, /data-placeholder/); assert.deepEqual(loader.PAGE_SCRIPTS.overview, ['js/pages/overview.js']);
  assert.ok(loader.SCRIPTS.indexOf('js/data/data-service.js') > loader.SCRIPTS.indexOf('../shared/internal/fees.js') && loader.SCRIPTS.indexOf('js/data/data-service.js') < loader.SCRIPTS.indexOf('js/ui.js'));
});
