// Static checks of the admin shell (Stage 2B, Checkpoint 1): pages, banner, noindex, loading order, safety.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const { NAV, DEV_NAV, BANNER } = require('../admin/js/nav.js');
const loader = require('../admin/js/loader.js');
const ui = require('../admin/js/ui.js');
const ALL = [...NAV, ...DEV_NAV];
const pages = ALL.map((n) => 'admin/' + n.href);
const adminJs = ['admin/js/nav.js', 'admin/js/loader.js', 'admin/js/logic.js', 'admin/js/ui.js', 'admin/js/shell.js', 'admin/js/pages/dev-components.js', 'admin/js/pages/overview.js', 'admin/js/pages/customers.js', 'admin/js/pages/inventory.js', 'admin/js/pages/applications.js', 'admin/js/pages/reservations.js', 'admin/js/data/sample-data.js', 'admin/js/data/data-service.js', 'admin/js/data/store.js'].filter((f) => fs.existsSync(path.join(root, f)));

test('required admin pages exist and nav keys/hrefs are unique', () => {
  const want = ['index', 'applications', 'customers', 'inventory', 'reservations', 'rentals', 'payments', 'reports', 'settings', 'audit-log', 'dev-components'];
  assert.deepEqual(ALL.map((n) => n.href.replace('.html', '')), want);
  assert.equal(new Set(ALL.map((n) => n.key)).size, ALL.length);
  for (const p of pages) assert.ok(fs.existsSync(path.join(root, p)), p);
});
test('banner text is exact', () => assert.equal(BANNER, 'PROTOTYPE \u00b7 FICTIONAL SAMPLE DATA \u00b7 NO LOGIN YET'));
test('every admin page has noindex, the exact banner, one h1, skip link and main landmark', () => {
  for (const p of pages) {
    const h = read(p);
    assert.match(h, /<meta name="robots" content="[^"]*noindex/, p);
    assert.ok(h.includes('<div class="proto-banner" role="note">' + BANNER + '</div>'), p);
    assert.equal((h.match(/<h1[ >]/g) || []).length, 1, p);
    assert.match(h, /<a class="skip" href="#main">/, p);
    assert.match(h, /<main id="main"/, p);
    assert.match(h, /<html lang="en">/, p);
    assert.match(h, /<meta name="viewport"/, p);
  }
});
test('each page declares its own data-page key and loads only tokens, admin.css and loader.js', () => {
  for (const n of ALL) {
    const h = read('admin/' + n.href);
    assert.ok(h.includes(`<body data-page="${n.key}">`), n.href);
    assert.ok(h.indexOf('../shared/css/tokens.css') > 0 && h.indexOf('../shared/css/tokens.css') < h.indexOf('css/admin.css'), n.href);
    assert.deepEqual([...h.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]), ['js/loader.js'], n.href);
    assert.doesNotMatch(h, /<script(?![^>]*src=)/, n.href + ' has inline script');
  }
});
test('loader lists existing scripts, shared logic before admin code', () => {
  for (const s of [...loader.SCRIPTS, ...Object.values(loader.PAGE_SCRIPTS).flat()]) assert.ok(fs.existsSync(path.join(root, 'admin', s)), s);
  const i = (s) => loader.SCRIPTS.indexOf(s);
  assert.ok(i('../shared/js/dates.js') < i('../shared/js/pricing.js') && i('../shared/js/pricing.js') < i('../shared/internal/fees.js'));
  assert.ok(i('../shared/internal/rules.js') < i('../shared/internal/fees.js'));
  assert.ok(i('js/logic.js') > 0 && i('js/logic.js') < i('js/ui.js'));
  assert.ok(i('js/nav.js') < i('js/ui.js') && i('js/ui.js') < i('js/shell.js'));
  assert.ok(['components', 'overview'].every((k) => k in loader.PAGE_SCRIPTS));   // business pages add their own keys (checked by tests/admin-workflow.test.js)
  assert.ok(i('js/data/store.js') > 0 && i('js/data/store.js') < i('js/data/data-service.js') && i('js/logic.js') < i('js/data/data-service.js'));
  assert.ok(i('../shared/internal/lifecycles.js') < i('js/data/data-service.js'));
});
test('every local href/src in admin pages exists', () => {
  for (const p of pages) for (const m of read(p).matchAll(/(?:href|src)="([^"#?]+)/g)) {
    if (/^(https?:|mailto:)/.test(m[1])) continue;
    assert.ok(fs.existsSync(path.join(root, 'admin', m[1])), `${p}: ${m[1]}`);
  }
});
test('admin code has no network, backend or secrets; only store.js may use sessionStorage; nothing uses localStorage/IndexedDB/cookies', () => {
  for (const f of [...adminJs, 'admin/css/admin.css', ...pages]) {
    const s = read(f);
    assert.doesNotMatch(s, /\bfetch\(|XMLHttpRequest|WebSocket|localStorage|indexedDB|document\.cookie|supabase/i, f);
    if (f !== 'admin/js/data/store.js') assert.doesNotMatch(s, /sessionStorage/i, f + ' must not touch storage directly');
    assert.doesNotMatch(s, /api[_-]?key|secret|password|token\s*[:=]\s*['"]/i, f);
    assert.doesNotMatch(s, /https?:\/\/(?!www\.w3\.org)/, f + ' has external URL');
  }
});
test('admin UI code never uses innerHTML or eval', () => {
  for (const f of adminJs) assert.doesNotMatch(read(f), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function/, f);
});
test('customer website does not link to or load the admin area', () => {
  for (const f of ['index', 'cameras', 'availability', 'application', 'policies'].map((p) => p + '.html').concat(['js/main.js'])) assert.doesNotMatch(read(f), /admin\//, f);
});
test('tokens.css keeps original palette and adds admin tokens', () => {
  const t = read('shared/css/tokens.css');
  assert.match(t, /--bg:#f6f1e9[\s\S]*--brown:#8a5a3c/); assert.match(t, /--side:#/); assert.match(t, /--font-display:/);
});
test('ui helpers: tone falls back to neutral', () => {
  assert.equal(ui.tone('ok'), 'ok'); assert.equal(ui.tone('weird'), 'neutral'); assert.equal(ui.tone(undefined), 'neutral');
});
