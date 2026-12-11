// SIMULATED BROWSER (jsdom, optional: `npm i --no-save jsdom`). Drives the real admin page scripts the way the owner will:
// each page is a separate window sharing one store (like pages of one browser tab). jsdom is not a real browser: no layout, no real focus.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const D = require('../shared/js/dates.js'), loader = require('../admin/js/loader.js');
const { createService } = require('../admin/js/data/data-service.js'), { createSessionStore, KEY } = require('../admin/js/data/store.js');
let JSDOM = null; try { ({ JSDOM } = require('jsdom')); } catch (e) { /* skipped below */ }
const skip = JSDOM ? false : 'jsdom not installed (npm i --no-save jsdom)';
const TODAY = new Date(2026, 10, 22), day = (n) => D.toISO(D.addDays(TODAY, n)), tick = (ms = 50) => new Promise((r) => setTimeout(r, ms));
const newStore = () => { const mem = {}; return { mem, store: createSessionStore(() => ({ getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } })) }; };
const svcFor = (store) => createService({ today: TODAY, store });

async function open(page, store) {
  const dom = new JSDOM('<!DOCTYPE html><body><main><div id="overview-root"></div><div id="page-root"></div></main></body>', { runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window, errors = []; w.addEventListener('error', (e) => errors.push(e.message));
  const load = (s) => w.eval(fs.readFileSync(path.join(__dirname, '..', 'admin', s), 'utf8'));
  for (const s of loader.SCRIPTS.filter((x) => x !== 'js/shell.js')) load(s);
  w.CamNGo.adminData.serviceOptions = { today: TODAY, store };       // same store object = same "browser tab"
  for (const s of loader.PAGE_SCRIPTS[page]) load(s);
  await tick(70); return { w, d: w.document, errors };
}
const btn = (d, text, scope) => [...(scope || d).querySelectorAll('button')].find((b) => b.textContent.trim() === text);
const click = (w, n) => { assert.ok(n, 'element to click exists'); n.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); };
const ctl = (d, name) => d.querySelector('.modal [name="' + name + '"]');
const set = (w, n, v) => { assert.ok(n, 'control exists'); if (n.type === 'checkbox') n.checked = !!v; else n.value = v; n.dispatchEvent(new w.Event('input', { bubbles: true })); n.dispatchEvent(new w.Event('change', { bubbles: true })); };
const submit = (w, d) => d.querySelector('.modal form').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
const rows = (d) => [...d.querySelectorAll('.dt tbody tr')].map((tr) => [...tr.children].map((c) => c.textContent.trim()));
const stat = (d, label) => [...d.querySelectorAll('.stat')].find((s) => s.querySelector('.stat-label').textContent === label).querySelector('.stat-value').textContent;
const rowFor = (d, id) => rows(d).find((r) => r[0] === id);

test('every business page starts empty with a clear empty state and the data-persistence notice', { skip }, async () => {
  const { store } = newStore();
  for (const [page, empty] of [['inventory', 'No camera units yet'], ['customers', 'No customers yet'], ['applications', 'No applications yet'], ['reservations', 'No reservations yet']]) {
    const { d, errors } = await open(page, store); assert.deepEqual(errors, [], page);
    assert.match(d.body.textContent, new RegExp(empty), page); assert.equal(rows(d).length, 0, page);
    assert.match(d.querySelector('.notice').textContent, /this tab only/i, page); assert.match(d.querySelector('.notice').textContent, /fictional/i, page);
  }
  const mem = createSessionStore(() => null), { d } = await open('customers', mem); assert.match(d.querySelector('.notice').textContent, /NOT being kept/);
});
test('overview starts with zero statistics, helpful empty states and a getting-started hint', { skip }, async () => {
  const { d, errors } = await open('overview', newStore().store); assert.deepEqual(errors, []);
  for (const [k, v] of Object.entries({ 'Applications awaiting review': '0', 'Pickups today': '0', 'Returns due today': '0', 'Active rentals': '0', 'Overdue rentals': '0', 'Cash received this month': '\u20B10', 'Outstanding balance': '\u20B10', 'Units available today': '0 of 0' })) assert.equal(stat(d, k), v, k);
  assert.match(d.body.textContent, /Getting started/); assert.match(d.body.textContent, /No camera units yet/); assert.match(d.body.textContent, /Nothing scheduled today/); assert.match(d.body.textContent, /No applications yet/);
  assert.doesNotMatch(d.body.textContent, /Sample data\./); assert.match(d.body.textContent, /Your test records/);
});

test('inventory: register a unit (validation, duplicate serial), edit it, change its status', { skip }, async () => {
  const { store, mem } = newStore(); let { w, d } = await open('inventory', store);
  click(w, btn(d, 'Register camera unit')); submit(w, d); await tick();
  assert.match(d.querySelector('.modal .form-summary').textContent, /Enter serial number/);
  set(w, ctl(d, 'serial'), 'TEST-0001'); set(w, ctl(d, 'note'), 'Fictional test unit'); submit(w, d); await tick(80);
  assert.equal(d.querySelector('.modal'), null, 'dialog closes after saving');
  assert.deepEqual(rowFor(d, 'CAM-001').slice(0, 6), ['CAM-001', 'Canon SX740', 'TEST-0001', 'Available', 'Available now', 'Fictional test unit']);
  assert.equal(JSON.parse(mem[KEY]).units.length, 1);
  click(w, btn(d, 'Register camera unit')); set(w, ctl(d, 'serial'), 'test-0001'); submit(w, d); await tick(80);
  assert.ok(d.querySelector('.modal'), 'dialog stays open on a business-rule error'); assert.match(d.querySelector('.modal').textContent, /CAM-001 already uses this serial number/);
  click(w, btn(d, 'Cancel', d.querySelector('.modal'))); await tick();
  click(w, btn(d, 'Edit')); set(w, ctl(d, 'serial'), 'TEST-0001-B'); submit(w, d); await tick(80); assert.equal(rowFor(d, 'CAM-001')[2], 'TEST-0001-B');
  click(w, btn(d, 'Change status')); assert.ok(!ctl(d, 'inspectionComplete'), 'inspection checkbox only for returned units');
  const opts = [...ctl(d, 'status').options].map((o) => o.value); assert.deepEqual(opts, ['', 'under_maintenance', 'damaged', 'retired']);
  set(w, ctl(d, 'status'), 'under_maintenance'); submit(w, d); await tick(80); assert.equal(rowFor(d, 'CAM-001')[3], 'Under maintenance'); assert.equal(rowFor(d, 'CAM-001')[4], 'Not available');
  assert.match(d.body.textContent, /0 available now/);
});
test('customers: add, validate, duplicate phone, search, view, edit; markup in names is shown as text', { skip }, async () => {
  const { store } = newStore(); let { w, d } = await open('customers', store);
  click(w, btn(d, 'Add customer')); set(w, ctl(d, 'name'), 'Ana Test'); set(w, ctl(d, 'phone'), '12345'); submit(w, d); await tick();
  assert.match(d.querySelector('.modal .form-summary').textContent, /Philippine mobile number/);
  set(w, ctl(d, 'phone'), '0900-000-0101'); set(w, ctl(d, 'email'), 'ana@example.test'); submit(w, d); await tick(80);
  assert.equal(rowFor(d, 'C-001')[1], 'Ana Test');
  click(w, btn(d, 'Add customer')); set(w, ctl(d, 'name'), '<img src=x onerror=alert(1)>'); set(w, ctl(d, 'phone'), '09000000101'); submit(w, d); await tick(80);
  assert.match(d.querySelector('.modal').textContent, /already has this number/); set(w, ctl(d, 'phone'), '0900-000-0102'); submit(w, d); await tick(80);
  assert.equal(rowFor(d, 'C-002')[1], '<img src=x onerror=alert(1)>'); assert.equal(d.querySelectorAll('.dt img').length, 0, 'markup is text, not elements');
  const search = d.querySelector('.dt-search'); search.value = 'ana'; search.dispatchEvent(new w.Event('input', { bubbles: true })); assert.deepEqual(rows(d).map((r) => r[0]), ['C-001']);
  search.value = ''; search.dispatchEvent(new w.Event('input', { bubbles: true }));
  click(w, btn(d, 'View', [...d.querySelectorAll('tbody tr')].find((t) => t.children[0].textContent.trim() === 'C-001'))); await tick(); assert.match(d.querySelector('.modal').textContent, /0900-000-0101/); assert.match(d.querySelector('.modal').textContent, /No applications yet/);
  click(w, btn(d, 'Edit customer', d.querySelector('.modal'))); await tick(20); assert.equal(ctl(d, 'name').value, 'Ana Test'); set(w, ctl(d, 'name'), 'Ana Renamed'); submit(w, d); await tick(80); assert.equal(rowFor(d, 'C-001')[1], 'Ana Renamed');
});

test('full workflow across pages: application -> review -> approval -> reservation -> no double-booking -> confirm -> overview', { skip }, async () => {
  const { store } = newStore(), seed = svcFor(store);
  await seed.createUnit({ modelId: 'canon-sx740', serial: 'TEST-0001' }); await seed.createUnit({ modelId: 'canon-sx740', serial: 'TEST-0002' });
  await seed.createCustomer({ name: 'Ben Test', phone: '0900-000-0201', email: 'ben@example.test' });

  let { w, d, errors } = await open('applications', store);                                                         // 1. create the application
  click(w, btn(d, 'New application')); set(w, ctl(d, 'customerId'), 'C-001'); set(w, ctl(d, 'pickup'), day(0)); set(w, ctl(d, 'ret'), day(2)); set(w, ctl(d, 'idType'), 'Sample ID'); submit(w, d); await tick(80);
  assert.deepEqual(rowFor(d, 'A-001').slice(0, 7), ['A-001', 'Ben Test', 'Nov 22, 2026', 'Nov 24, 2026', 'Submitted', 'Awaiting review', 'Nov 22, 2026']);
  click(w, btn(d, 'Start review')); await tick(80); assert.equal(rowFor(d, 'A-001')[4], 'Under review');                  // 2. review
  click(w, btn(d, 'Review and decide')); await tick(60); assert.match(d.querySelector('.modal').textContent, /estimate \u20B11,050/);
  set(w, ctl(d, 'decision'), 'approved'); submit(w, d); await tick(); assert.match(d.querySelector('.modal .form-summary').textContent, /Check the customer/);   // ID must be checked first
  set(w, ctl(d, 'idVerified'), true); submit(w, d); await tick(80);
  assert.deepEqual(rowFor(d, 'A-001').slice(4, 6), ['Approved', 'Verified']); assert.ok(btn(d, 'Create reservation'));
  assert.equal(JSON.parse(JSON.stringify((await svcFor(store).listReservations()))).length, 0, 'approving reserved nothing');

  ({ w, d } = await open('reservations', store));                                                                   // 3. reserve a camera
  assert.match(d.body.textContent, /1 approved application waiting/); click(w, btn(d, 'New reservation')); await tick(80);
  assert.equal(ctl(d, 'applicationId').value, 'A-001'); assert.equal(ctl(d, 'start').value, day(0)); assert.equal(ctl(d, 'end').value, day(2));
  assert.match(d.querySelector('.modal').textContent, /3 days \u00D7 \u20B1350 = \u20B11,050/);
  assert.deepEqual([...ctl(d, 'unitId').options].map((o) => o.textContent), ['Choose a unit\u2026', 'CAM-001 \u00B7 available', 'CAM-002 \u00B7 available']);
  submit(w, d); await tick(); assert.match(d.querySelector('.modal .form-summary').textContent, /Choose camera unit/);
  set(w, ctl(d, 'unitId'), 'CAM-001'); submit(w, d); await tick(80);
  assert.deepEqual(rowFor(d, 'V-001').slice(0, 7), ['V-001', 'Ben Test', 'CAM-001', 'Nov 22, 2026', 'Nov 24, 2026', '\u20B11,050', 'Pending']);

  const later = svcFor(store);                                                                                      // like a fresh page load: reads the saved records
  const second = await later.createApplication({ customerId: 'C-001', modelId: 'canon-sx740', pickup: day(1), ret: day(3) });   // 4. a second, overlapping booking
  await later.startReview(second.record.id); await later.decideApplication(second.record.id, { decision: 'approved', idVerified: true });
  ({ w, d } = await open('reservations', store)); click(w, btn(d, 'New reservation')); await tick(80);
  const o1 = [...ctl(d, 'unitId').options].find((o) => o.value === 'CAM-001'), o2 = [...ctl(d, 'unitId').options].find((o) => o.value === 'CAM-002');
  assert.equal(o1.disabled, true); assert.match(o1.textContent, /not available: booked \(V-001\)/); assert.equal(o2.disabled, false);        // the double booking is blocked on screen too
  set(w, ctl(d, 'unitId'), 'CAM-002'); submit(w, d); await tick(80); assert.equal(rowFor(d, 'V-002')[2], 'CAM-002');

  click(w, btn(d, 'Confirm', d.querySelector('tbody tr'))); await tick(80); assert.equal(rowFor(d, 'V-001')[6], 'Confirmed');   // 5. confirm, then cancel with a confirmation dialog
  ({ w, d } = await open('overview', store));                                                                       // 6. the overview reflects all of it
  for (const [k, v] of Object.entries({ 'Applications awaiting review': '0', 'Pickups today': '1', 'Returns due today': '0', 'Active rentals': '0', 'Units available today': '1 of 2', 'Cash received this month': '\u20B10' })) assert.equal(stat(d, k), v, k);
  assert.match(d.body.textContent, /Pickup/); assert.match(d.body.textContent, /Ben Test/); assert.doesNotMatch(d.body.textContent, /Getting started/);
  ({ w, d } = await open('reservations', store)); click(w, btn(d, 'Cancel', d.querySelector('tbody tr'))); await tick(); click(w, btn(d, 'Cancel reservation', d.querySelector('.modal'))); await tick(80);
  assert.equal(rowFor(d, 'V-001')[6], 'Cancelled'); const v1 = [...d.querySelectorAll('tbody tr')].find((tr) => tr.children[0].textContent.trim() === 'V-001'); assert.ok(!btn(d, 'Cancel', v1) && !btn(d, 'Confirm', v1), 'a cancelled reservation offers no further actions');
  assert.deepEqual(errors, []);
});
test('reservation form: editing a pending reservation keeps its own slot; changing dates refreshes price and availability', { skip }, async () => {
  const { store } = newStore(), s = svcFor(store);
  await s.createUnit({ modelId: 'canon-sx740', serial: 'TEST-0001' }); await s.createCustomer({ name: 'Cara Test', phone: '0900-000-0301', email: '' });
  const a = (await s.createApplication({ customerId: 'C-001', modelId: 'canon-sx740', pickup: day(1), ret: day(3) })).record; await s.startReview(a.id); await s.decideApplication(a.id, { decision: 'approved', idVerified: true });
  await s.createReservation({ applicationId: a.id, start: day(1), end: day(3), unitId: 'CAM-001' });
  const { w, d } = await open('reservations', store); click(w, btn(d, 'Edit')); await tick(80);
  assert.equal(ctl(d, 'unitId').value, 'CAM-001'); assert.match([...ctl(d, 'unitId').options].find((o) => o.value === 'CAM-001').textContent, /available/);   // its own slot is not a conflict
  set(w, ctl(d, 'end'), day(5)); await tick(80); assert.match(d.querySelector('.modal').textContent, /5 days \u00D7 \u20B1300 = \u20B11,500/);
  submit(w, d); await tick(80); assert.equal(rowFor(d, 'V-001')[5], '\u20B11,500');
});
test('shell: Clear test data asks for confirmation, then empties the store and reloads', { skip }, async () => {
  const { store, mem } = newStore(), s = svcFor(store); await s.createCustomer({ name: 'Dan Test', phone: '0900-000-0401' }); assert.ok(mem[KEY]);
  const dom = new JSDOM('<!DOCTYPE html><body><div class="proto-banner"></div><aside id="sidebar"></aside><button id="menu-btn"></button><div id="scrim" hidden></div><main></main></body>', { runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window; w.matchMedia = () => ({ matches: false, addEventListener() {} }); w.document.body.setAttribute('data-page', 'customers');
  for (const f of loader.SCRIPTS) w.eval(fs.readFileSync(path.join(__dirname, '..', 'admin', f), 'utf8'));
  w.CamNGo.adminData.serviceOptions = { today: TODAY, store };
  assert.match(w.document.getElementById('sidebar').textContent, /Test data/); assert.match(w.document.getElementById('sidebar').textContent, /this tab only/i);
  click(w, btn(w.document, 'Clear test data')); await tick(); assert.match(w.document.querySelector('.modal').textContent, /cannot be undone/);
  click(w, btn(w.document, 'Cancel', w.document.querySelector('.modal'))); await tick(); assert.ok(mem[KEY], 'cancelling keeps the data');
  click(w, btn(w.document, 'Clear test data')); await tick(); click(w, btn(w.document, 'Clear everything')); await tick(60); assert.equal(mem[KEY], undefined, 'confirming empties the store');
});
