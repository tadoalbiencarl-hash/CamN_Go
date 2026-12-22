// Static checks of the S3.2 SQL migration (no database needed). The EXECUTED database tests live in supabase/tests/ (run-local-tests.sh).
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const LC = require('../shared/internal/lifecycles.js');
const dir = path.join(__dirname, '..', 'supabase', 'migrations');
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql'));
const file = files[0], sql = fs.readFileSync(path.join(dir, file), 'utf8');
const code = sql.split('\n').filter((l) => !/^\s*--/.test(l)).join('\n');          // without full-line comments
const tables = [...code.matchAll(/create table public\.(\w+)/g)].map((m) => m[1]);

test('migration file is named for Supabase and is the only one', () => { assert.equal(files.length, 1); assert.match(file, /^\d{14}_[a-z0-9_]+\.sql$/); });
test('creates the expected tables, and every table has RLS enabled explicitly', () => {
  assert.deepEqual(tables.sort(), ['admins', 'applications', 'camera_models', 'camera_units', 'customers', 'lifecycle_transitions', 'reservations']);
  for (const t of tables) assert.match(code, new RegExp('alter table public\\.' + t + '\\s+enable row level security'), t);
});
test('no anonymous access: anon is never granted anything and no policy targets anon/public', () => {
  assert.doesNotMatch(code, /grant[^;]*\bto\b[^;]*\banon\b/i);
  for (const m of code.matchAll(/create policy[^;]*;/gi)) { assert.match(m[0], /\bto authenticated\b/); assert.match(m[0], /public\.is_admin\(\)/); }
  assert.doesNotMatch(code, /create policy[^;]*\bfor all\b/i); assert.doesNotMatch(code, /create policy[^;]*\bfor delete\b/i);
  assert.doesNotMatch(code, /\busing\s*\(\s*true\s*\)/i); assert.doesNotMatch(code, /with check\s*\(\s*true\s*\)/i);
});
test('grants are explicit and least-privilege: no delete/truncate, no write access to admins, nothing on lifecycle_transitions', () => {
  const grants = [...code.matchAll(/grant ([^;]*?) to authenticated;/gi)].map((m) => m[1]);
  for (const g of grants) { assert.doesNotMatch(g, /\b(delete|truncate|all)\b/i); if (/lifecycle_transitions/.test(g)) assert.match(g.trim(), /^select on public\.lifecycle_transitions$/i, 'reference table is read-only'); }
  assert.ok(grants.every((g) => !/on public\.admins/i.test(g) || /^select on public\.admins$/i.test(g.trim())), 'admins is read-only for authenticated');
  assert.match(code, /revoke all on all tables\s+in schema public from public, anon, authenticated/i);
  assert.match(code, /alter default privileges for role postgres in schema public revoke all on tables\s+from anon, authenticated/i);
});
test('admin authorization cannot come from user-editable data or be self-assigned', () => {
  assert.doesNotMatch(code, /raw_user_meta_data|raw_app_meta_data|user_metadata|app_metadata/i);
  assert.match(code, /create or replace function public\.is_admin\(\)[\s\S]*?security definer set search_path = ''/);
  assert.match(code, /a\.user_id = auth\.uid\(\) and a\.is_active/);
  assert.doesNotMatch(code, /create policy admins_(insert|update|delete)/i);
});
test('every function pins search_path', () => {
  const fns = [...code.matchAll(/create or replace function public\.(\w+)\([\s\S]*?\$\$;?/g)];
  assert.ok(fns.length >= 9);
  for (const m of fns) assert.match(m[0], /set search_path = ''/, m[1]);
});
test('double-booking protection uses an exclusion constraint with INCLUSIVE ranges and only live statuses', () => {
  assert.match(code, /exclude using gist \(\s*unit_id with =,\s*daterange\(start_date, end_date, '\[\]'\) with &&\s*\) where \(status in \('pending', 'confirmed', 'converted_to_rental'\)\)/);
  assert.match(code, /create extension if not exists btree_gist/);
  assert.match(code, /quoted_days = \(end_date - start_date\) \+ 1/);
  const dates = require('../shared/js/dates.js'), a = dates.parseISO('2026-06-05'), b = dates.parseISO('2026-06-07');
  assert.equal(dates.rentalDays(a, b), 3, 'JS rule: inclusive counting, which the SQL check mirrors');
  assert.equal(dates.rangesOverlap('2026-06-07', '2026-06-09', '2026-06-05', '2026-06-07'), true, 'JS rule: a shared end day overlaps, as the SQL range does');
});
test('lifecycle_transitions in SQL equals shared/internal/lifecycles.js exactly (transitions, guards AND manual/trusted-only flags)', () => {
  const block = code.match(/insert into public\.lifecycle_transitions[\s\S]*?;/)[0];
  const rows = [...block.matchAll(/\('(application|reservation|rental|unit)',\s*'(\w+)',\s*'(\w+)',\s*(null|'\w+'),\s*(true|false)\)/g)].map((m) => ({ k: m[1] + ':' + m[2] + '>' + m[3], g: m[4] === 'null' ? null : m[4].slice(1, -1), manual: m[5] === 'true' }));
  const fromJs = []; for (const e of Object.keys(LC.TRANSITIONS)) for (const f of Object.keys(LC.TRANSITIONS[e])) for (const t of LC.TRANSITIONS[e][f]) fromJs.push(e + ':' + f + '>' + t);
  assert.deepEqual(rows.map((r) => r.k).sort(), fromJs.sort());
  assert.deepEqual(rows.filter((r) => r.g).map((r) => r.k).sort(), Object.keys(LC.GUARDS).sort(), 'every SQL guard has a JavaScript guard and vice versa');
  assert.deepEqual(rows.filter((r) => !r.manual).map((r) => r.k).sort(), [...LC.TRUSTED_ONLY].sort(), 'trusted-only changes agree');
  for (const r of rows) assert.equal(LC.isManual(...r.k.replace('>', ':').split(':')), r.manual, r.k);
  assert.equal(LC.canTransition('reservation', 'confirmed', 'converted_to_rental', {}).ok, false);
});
test('ID statuses, minimum decision note and applicant rules agree between SQL and JavaScript (F5, F6)', () => {
  const ids = [...code.match(/id_status\s+text not null default 'awaiting_review' check \(id_status in \(([^)]*)\)/)[1].matchAll(/'(\w+)'/g)].map((m) => m[1]);
  assert.deepEqual(ids.sort(), [...LC.ID_STATUSES].sort());
  assert.match(code, new RegExp("applications_note_required check \\(status not in \\('rejected', 'needs_info'\\) or char_length\\(btrim\\(coalesce\\(decision_note, ''\\)\\)\\) >= " + LC.MIN_DECISION_NOTE + '\\)'));
});
test('S3.2-FIX design checks: nullable customer, snapshot, approval function, locks, Manila dates, price columns, reviewer', () => {
  assert.match(code, /customer_id\s+uuid references public\.customers \(id\) on delete restrict,\s+-- null until approval/);
  assert.match(code, /applications_identity_present check \(customer_id is not null or \(applicant_name is not null and applicant_phone is not null\)\)/);
  assert.match(code, /applications_approved_has_customer check \(status <> 'approved' or customer_id is not null\)/);
  assert.match(code, /create or replace function public\.approve_application\([\s\S]*?security definer set search_path = ''/);
  assert.match(code, /if not public\.is_admin\(\) then[\s\S]*?insufficient_privilege/);
  assert.match(code, /for update;\s+-- serialises concurrent approvals/);
  assert.match(code, /exception when unique_violation/);
  assert.match(code, /where u\.id = new\.unit_id for share;/);
  assert.match(code, /perform 1 from public\.camera_units u where u\.id = new\.id for update;/);
  assert.match(code, /unit_model is distinct from app\.camera_model_id/);
  assert.match(code, /Asia\/Manila/);
  assert.match(code, /public\.quote_rental\(unit_model, new\.start_date, new\.end_date\)/);
  const grantOf = (tbl, kind) => (code.match(new RegExp('grant ' + kind + ' \\(([^)]*)\\) on public\\.' + tbl + ' to authenticated')) || [])[1] || '';
  for (const kind of ['insert', 'update']) { assert.doesNotMatch(grantOf('reservations', kind), /quoted_|customer_id/); assert.doesNotMatch(grantOf('applications', kind), /reviewed_|id_status/); }
  assert.doesNotMatch(grantOf('applications', 'insert'), /\bstatus\b/); assert.doesNotMatch(grantOf('camera_units', 'insert'), /\bstatus\b/);
  const execs = [...code.matchAll(/grant execute on function ([\w.]+)\(([^)]*)\) to ([\w, ]+);/g)].map((m) => m[1] + ' -> ' + m[3]);
  assert.deepEqual(execs, ['public.is_admin -> authenticated', 'public.approve_application -> authenticated']);
  assert.match(code, /admins[\s\S]*?references auth\.users \(id\) on delete restrict/);
  assert.match(code, /alter default privileges for role postgres revoke execute on functions from public/);
  assert.match(code, /revoke all on all functions in schema public from public, anon, authenticated, service_role/);
});
test('status CHECK lists match the lifecycle status names', () => {
  const names = (e) => Object.keys(LC.TRANSITIONS[e]).sort();
  const list = (table) => [...code.match(new RegExp('create table public\\.' + table + '[\\s\\S]*?\\n\\);'))[0].match(/status\s+text not null default '\w+' check \(status in\s*\(([^)]*)\)/)[1].matchAll(/'(\w+)'/g)].map((m) => m[1]).sort();
  assert.deepEqual(list('applications'), names('application')); assert.deepEqual(list('reservations'), names('reservation')); assert.deepEqual(list('camera_units'), names('unit'));
});
test('money is whole centavos (bigint); no floating point or numeric money columns', () => {
  assert.doesNotMatch(code, /\b(float|real|double precision|numeric|decimal|money)\b/i);
  for (const c of ['short_rate_centavos', 'long_rate_centavos', 'quoted_daily_rate_centavos', 'quoted_total_centavos']) assert.match(code, new RegExp(c + '\\s+bigint'));
});
test('business records are never hard-deleted and nothing is seeded', () => {
  for (const t of ['customers', 'camera_models', 'camera_units', 'applications', 'reservations']) assert.match(code, new RegExp('create trigger ' + t + '_no_delete\\s+before delete on public\\.' + t));
  const inserts = [...code.matchAll(/insert into public\.(\w+)/g)].map((m) => m[1]); assert.deepEqual([...new Set(inserts)].sort(), ['customers', 'lifecycle_transitions'], 'only reference data, plus the customer created inside approve_application');
  const fn = code.match(/create or replace function public\.approve_application[\s\S]*?end \$\$;/)[0]; assert.match(fn, /insert into public\.customers/);
  assert.equal((code.match(/insert into public\.customers/g) || []).length, 1, 'customers are written in exactly one place');
});
test('no secrets, passwords or project identifiers anywhere under supabase/', () => {
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
  for (const f of walk(path.join(__dirname, '..', 'supabase'))) {
    const s = fs.readFileSync(f, 'utf8');
    assert.doesNotMatch(s, /eyJ[A-Za-z0-9_-]{20,}|sb_secret_|sb_publishable_|service_role_key\s*[:=]|postgres(ql)?:\/\/\S+:\S+@|\.supabase\.co/i, f);
  }
});
test('customer site and admin interface are untouched by the database stage', () => {
  for (const f of ['index.html', 'cameras.html', 'application.html', 'availability.html', 'policies.html', 'js/main.js']) assert.doesNotMatch(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), /supabase/i, f);
});

// ---- S3.2.1 (STATIC checks of the SQL text only; the behaviour is proven by the EXECUTED tests in supabase/tests/30_ and 31_) ----
test('S3.2.1 service_role is least-privilege: no "grant all", no write on admins/lifecycle_transitions, default grants revoked', () => {
  assert.doesNotMatch(code, /grant all[^;]*service_role/i);
  assert.match(code, /grant select on all tables in schema public to service_role/);
  const w = code.match(/grant insert, update on ([^;]+) to service_role/); assert.ok(w, 'explicit insert/update grant');
  assert.deepEqual(w[1].split(',').map((x) => x.trim()).sort(), ['public.applications', 'public.camera_models', 'public.camera_units', 'public.customers', 'public.reservations']);
  assert.doesNotMatch(w[1], /admins|lifecycle_transitions/);
  for (const o of ['tables   ', 'sequences', 'functions']) assert.match(code, new RegExp('alter default privileges for role postgres in schema public revoke all on ' + o.trim() + '\\s+from anon, authenticated, service_role'));
  assert.match(code, /revoke all on all tables\s+in schema public from public, anon, authenticated, service_role/);
  assert.doesNotMatch(code, /grant[^;]*\b(truncate|delete)\b[^;]*to (anon|authenticated|service_role)/i);
});
test('S3.2.1 TRUNCATE is blocked by a statement trigger on every table', () => {
  assert.match(code, /create or replace function public\.prevent_truncate\(\)/);
  for (const t of tables) assert.match(code, new RegExp('create trigger ' + t + '_no_truncate\\s+before truncate on public\\.' + t + '\\s+for each statement'), t);
});
test('S3.2.1 reservation guard re-prices on any pending-time unit/date change, whatever the new status', () => {
  assert.match(code, /if tg_op = 'INSERT' or \(old\.status = 'pending' and \(unit_changed or dates_changed\)\) then\s+select \* into q from public\.quote_rental/);
  assert.doesNotMatch(code, /\(unit_changed or dates_changed\) and new\.status = 'pending'/);
});
test('S3.2.1 archived customers are refused (with a lock) at approval and at reservation creation', () => {
  const locks = code.match(/where c\.id = (cid|app\.customer_id) and c\.archived_at is null for share;/g) || [];
  assert.equal(locks.length, 2, 'approve_application and reservations_guard both lock the customer row');
  const ap = code.slice(code.indexOf('create or replace function public.approve_application'));
  assert.ok(ap.indexOf('c.id = cid and c.archived_at is null for share') < ap.indexOf("set customer_id = cid, status = 'approved'"), 'check comes before the approving update');
});
test('S3.2.1 executed-test files are wired into the local runner', () => {
  const t = path.join(__dirname, '..', 'supabase', 'tests'), run = fs.readFileSync(path.join(t, 'run-local-tests.sh'), 'utf8');
  for (const f of ['30_s321_regression.sql', '31_s321_concurrency.sh']) { assert.ok(fs.existsSync(path.join(t, f)), f); assert.ok(run.includes(f), f + ' in runner'); }
});
