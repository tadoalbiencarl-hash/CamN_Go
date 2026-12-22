-- Executed tests for the S3.2 migration (plain SQL). ONE transaction, rolled back at the end: nothing persists.
-- Fixtures are obviously fictional. Runs on a LOCAL PostgreSQL with a stand-in for Supabase's auth schema/roles
-- (00_supabase_stub.sql). It does NOT prove behaviour on a real Supabase project.
\set ON_ERROR_STOP on
\set U1 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1'
\set U2 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa2'
\set U3 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa3'
\set U4 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa4'
\set M1 '11111111-1111-1111-1111-111111111111'
\set M2 '11111111-1111-1111-1111-111111111112'
begin;
create schema t;
create table t.results (n serial primary key, label text, ok boolean, detail text);
create function t.check(label text, cond boolean, detail text default null) returns void language sql as
  $$ insert into t.results (label, ok, detail) values (label, coalesce(cond, false), detail) $$;
create function t.try(r text, uid uuid, stmt text) returns text language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(uid::text, ''), true);
  execute format('set local role %I', r); execute stmt; execute 'reset role'; return 'ok';
exception when others then execute 'reset role'; return sqlstate;
end $$;
create function t.rows(r text, uid uuid, stmt text) returns bigint language plpgsql as $$
declare n bigint;
begin
  perform set_config('request.jwt.claim.sub', coalesce(uid::text, ''), true);
  execute format('set local role %I', r); execute stmt; get diagnostics n = row_count; execute 'reset role'; return n;
exception when others then execute 'reset role'; return -1;
end $$;
create function t.cnt(r text, uid uuid, tbl text) returns bigint language plpgsql as $$
declare n bigint;
begin
  perform set_config('request.jwt.claim.sub', coalesce(uid::text, ''), true);
  execute format('set local role %I', r); execute format('select count(*) from %s', tbl) into n; execute 'reset role'; return n;
exception when others then execute 'reset role'; return -1;
end $$;
create function t.is(label text, r text, uid uuid, stmt text, expected text) returns void language plpgsql as $$
declare got text := t.try(r, uid, stmt);
begin perform t.check(label, got = expected, 'expected ' || expected || ', got ' || got); end $$;
create function t.eq(label text, got text, expected text) returns void language sql as
  $$ select t.check(label, got is not distinct from expected, 'expected ' || coalesce(expected, 'NULL') || ', got ' || coalesce(got, 'NULL')) $$;
create function t.as_admin(uid uuid) returns boolean language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', uid::text, true); return public.is_admin(); end $$;

-- ---- fixtures (fictional) ----
insert into auth.users (id, email) values (:'U1', 'admin1@example.test'), (:'U2', 'admin2@example.test'), (:'U3', 'stranger@example.test'), (:'U4', 'former@example.test');
insert into public.admins (user_id, display_name, role, is_active) values (:'U1', 'Admin One', 'owner', true), (:'U2', 'Admin Two', 'admin', true), (:'U4', 'Former Admin', 'admin', false);
insert into public.camera_models (id, slug, name, short_rate_centavos, long_rate_centavos, long_from_days) values (:'M1', 'test-model', 'Test Model', 35000, 30000, 4), (:'M2', 'other-model', 'Other Model', 50000, 45000, 4);
insert into public.camera_units (id, unit_code, camera_model_id, serial_number) select ('22222222-2222-2222-2222-22222222222' || n)::uuid, 'CAM-00' || n, :'M1', 'TEST-SN-' || n from generate_series(1, 4) n;
insert into public.camera_units (id, unit_code, camera_model_id, serial_number) values ('22222222-2222-2222-2222-222222222225', 'CAM-005', :'M2', 'TEST-SN-5');
insert into public.customers (id, full_name, phone, email) values ('33333333-3333-3333-3333-333333333331', 'Ana Sample', '0900-000-0001', 'ana@example.test'), ('33333333-3333-3333-3333-333333333332', 'Ben Sample', '0900-000-0002', null);
create function t.mk_app(n int, model uuid default '11111111-1111-1111-1111-111111111111', cust text default '33333333-3333-3333-3333-333333333331') returns uuid language plpgsql as $$
declare v_id uuid := ('44444444-4444-4444-4444-4444444444' || lpad(n::text, 2, '0'))::uuid;
begin
  insert into public.applications (id, customer_id, camera_model_id, pickup_date, return_date) values (v_id, cust::uuid, model, '2099-03-01', '2099-03-03');
  perform set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1', true);
  update public.applications set status = 'under_review' where applications.id = v_id;
  update public.applications set status = 'approved', id_status = 'verified' where applications.id = v_id;
  return v_id;
end $$;
select t.mk_app(n) from generate_series(1, 24) n;
select t.mk_app(25, :'M2');
create function t.aid(n int) returns text language sql as $$ select '44444444-4444-4444-4444-4444444444' || lpad(n::text, 2, '0') $$;
create function t.uid(n int) returns text language sql as $$ select '22222222-2222-2222-2222-22222222222' || n $$;
create function t.ins(app int, unit int, s date, e date, reason text default 'agreed with the customer') returns text language sql as $$
  select format('insert into public.reservations (application_id, unit_id, start_date, end_date, date_change_reason) values (%L, %L, %L, %L, %L)', t.aid(app), t.uid(unit), s, e, reason) $$;
create function t.rid(app int) returns uuid language sql as $$ select id from public.reservations where application_id = t.aid(app)::uuid order by created_at limit 1 $$;
create function t.upd_res(app int, set_sql text) returns text language sql as $$ select format('update public.reservations set %s where id = %L', set_sql, t.rid(app)) $$;
create function t.rsv(app int, col text) returns text language plpgsql as $$ declare v text; begin execute format('select %I::text from public.reservations where id = %L', col, t.rid(app)) into v; return v; end $$;
-- stand-in for a future trusted workflow (owner-owned SECURITY DEFINER): proves the authorised path still works
create function t.trusted_set(tbl text, rid uuid, newstatus text) returns void language plpgsql security definer as $$
begin
  perform set_config('camngo.allow_guarded', 'on', true);
  execute format('update public.%I set status = %L where id = %L', tbl, newstatus, rid);
  perform set_config('camngo.allow_guarded', 'off', true);
end $$;
grant usage on schema t to authenticated, service_role;
grant execute on function t.trusted_set(text, uuid, text) to authenticated;

-- ======================= A. Structure =======================
select t.check('A1 RLS enabled on all 7 tables', (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity) = 7);
select t.check('A2 anon holds no privilege on any table', not exists (select 1 from pg_tables x, unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p where x.schemaname = 'public' and has_table_privilege('anon', 'public.' || x.tablename, p)));
select t.check('A3 authenticated has no DELETE/TRUNCATE on any table', not exists (select 1 from pg_tables x, unnest(array['DELETE','TRUNCATE']) p where x.schemaname = 'public' and has_table_privilege('authenticated', 'public.' || x.tablename, p)));
select t.check('A4 lifecycle_transitions is read-only for authenticated', has_table_privilege('authenticated', 'public.lifecycle_transitions', 'SELECT') and not has_table_privilege('authenticated', 'public.lifecycle_transitions', 'INSERT') and not has_table_privilege('authenticated', 'public.lifecycle_transitions', 'UPDATE'));
select t.check('A5 authenticated cannot INSERT/UPDATE admins (no self-assignment)', not has_table_privilege('authenticated', 'public.admins', 'INSERT') and not has_table_privilege('authenticated', 'public.admins', 'UPDATE') and not has_column_privilege('authenticated', 'public.admins', 'role', 'UPDATE') and not has_column_privilege('authenticated', 'public.admins', 'is_active', 'UPDATE'));
select t.check('A6 PUBLIC, anon and service_role cannot execute any function in schema public', not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and (has_function_privilege('anon', p.oid, 'EXECUTE') or has_function_privilege('public', p.oid, 'EXECUTE') or has_function_privilege('service_role', p.oid, 'EXECUTE'))));
select t.check('A7 authenticated may execute only is_admin() and approve_application()', (select array_agg(p.proname::text order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and has_function_privilege('authenticated', p.oid, 'EXECUTE')) = array['approve_application', 'is_admin']);
select t.check('A8 every public function pins search_path', not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and not coalesce(array_to_string(p.proconfig, ',') ~ 'search_path=""', false)));
select t.check('A9 every table has a primary key', not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and not exists (select 1 from pg_constraint k where k.conrelid = c.oid and k.contype = 'p')));
select t.check('A10 lifecycle_transitions holds 31 rows', (select count(*) from public.lifecycle_transitions) = 31);
select t.check('A11 clients cannot write protected columns (prices, reviewer, id_status, derived customer, generated/identity columns)', not exists (select 1 from (values
  ('reservations','quoted_days'),('reservations','quoted_daily_rate_centavos'),('reservations','quoted_total_centavos'),('reservations','customer_id'),
  ('applications','reviewed_by'),('applications','reviewed_at'),('applications','id_status'),('customers','phone_normalized'),('applications','applicant_phone_normalized'),
  ('customers','customer_no'),('applications','application_no'),('reservations','reservation_no')) v(tb, col), unnest(array['INSERT','UPDATE']) p
  where has_column_privilege('authenticated', 'public.' || v.tb, v.col, p)) and not has_column_privilege('authenticated', 'public.reservations', 'application_id', 'UPDATE') and not has_column_privilege('authenticated', 'public.applications', 'status', 'INSERT'));
select t.check('A12 service_role cannot execute approve_application()', not has_function_privilege('service_role', 'public.approve_application(uuid,boolean,text,uuid)', 'EXECUTE'));

-- ======================= B. Anonymous visitor =======================
select t.is('B' || n || ' anon cannot SELECT ' || tb, 'anon', null, 'select * from public.' || tb, '42501') from unnest(array['customers','applications','reservations','camera_units','camera_models','admins','lifecycle_transitions']) with ordinality as x(tb, n);
select t.is('B8 anon cannot INSERT a customer', 'anon', null, $$insert into public.customers (full_name, phone) values ('Eve Sample', '0900-000-0099')$$, '42501');
select t.is('B9 anon cannot call is_admin()', 'anon', null, 'select public.is_admin()', '42501');
select t.is('B10 anon cannot call approve_application()', 'anon', null, format('select public.approve_application(%L, true)', t.aid(1)), '42501');
select t.is('B11 anon cannot insert an application', 'anon', null, format($$insert into public.applications (applicant_name, applicant_phone, camera_model_id, pickup_date, return_date) values ('Eve Sample', '0900-000-0099', %L, '2099-01-01', '2099-01-02')$$, :'M1'), '42501');

-- ======================= C. Signed-in stranger =======================
select t.check('C1 stranger sees 0 rows in every table', t.cnt('authenticated', :'U3', 'public.customers') = 0 and t.cnt('authenticated', :'U3', 'public.applications') = 0 and t.cnt('authenticated', :'U3', 'public.reservations') = 0 and t.cnt('authenticated', :'U3', 'public.camera_units') = 0 and t.cnt('authenticated', :'U3', 'public.camera_models') = 0 and t.cnt('authenticated', :'U3', 'public.admins') = 0 and t.cnt('authenticated', :'U3', 'public.lifecycle_transitions') = 0);
select t.is('C2 stranger cannot INSERT a customer (RLS)', 'authenticated', :'U3', $$insert into public.customers (full_name, phone) values ('Eve Sample', '0900-000-0099')$$, '42501');
select t.check('C3 stranger UPDATE changes 0 rows', t.rows('authenticated', :'U3', $$update public.customers set full_name = 'HACKED Sample'$$) = 0 and (select full_name from public.customers where phone = '0900-000-0001') = 'Ana Sample');
select t.is('C4 stranger cannot self-assign as admin (INSERT)', 'authenticated', :'U3', format('insert into public.admins (user_id, display_name, role) values (%L, %L, %L)', :'U3', 'Eve', 'owner'), '42501');
select t.is('C5 stranger cannot promote via UPDATE admins', 'authenticated', :'U3', format('update public.admins set is_active = true, role = %L where user_id = %L', 'owner', :'U4'), '42501');
select t.is('C6 stranger cannot DELETE admins', 'authenticated', :'U3', 'delete from public.admins', '42501');
select t.check('C7 is_admin(): false for stranger, true for U1 and U2, false for deactivated U4', not t.as_admin(:'U3') and t.as_admin(:'U1') and t.as_admin(:'U2') and not t.as_admin(:'U4'));
update auth.users set raw_user_meta_data = '{"role":"admin","is_admin":true}'::jsonb where id = :'U3';
select t.check('C8 user-editable metadata ({role:admin}) grants nothing', t.cnt('authenticated', :'U3', 'public.customers') = 0 and not t.as_admin(:'U3'));
select t.is('C9 stranger cannot call approve_application()', 'authenticated', :'U3', format('select public.approve_application(%L, true)', t.aid(1)), '42501');
select t.is('C10 stranger cannot reserve a camera (RLS WITH CHECK)', 'authenticated', :'U3', t.ins(1, 1, '2099-11-01', '2099-11-02'), '42501');

-- ======================= D. Deactivated administrator =======================
select t.check('D1 deactivated admin sees nothing', t.cnt('authenticated', :'U4', 'public.customers') = 0 and t.cnt('authenticated', :'U4', 'public.applications') = 0);
select t.is('D2 deactivated admin cannot INSERT', 'authenticated', :'U4', $$insert into public.customers (full_name, phone) values ('Eve Sample', '0900-000-0098')$$, '42501');
select t.is('D3 deactivated admin cannot call approve_application()', 'authenticated', :'U4', format('select public.approve_application(%L, true)', t.aid(1)), '42501');
select t.is('D4 deactivated admin cannot reserve', 'authenticated', :'U4', t.ins(1, 1, '2099-11-01', '2099-11-02'), '42501');
select t.is('F9a an admin''s auth user cannot be deleted (deactivate instead)', 'postgres', null, format('delete from auth.users where id = %L', :'U2'), '23503');

-- ======================= E. Active administrators: allowed, and still limited =======================
select t.check('E1 admin sees customers/units/applications', t.cnt('authenticated', :'U1', 'public.customers') = 2 and t.cnt('authenticated', :'U2', 'public.camera_units') = 5 and t.cnt('authenticated', :'U1', 'public.applications') = (select count(*) from public.applications));
select t.check('E2 admin can read the admin list (3 rows) and the transition reference (31 rows)', t.cnt('authenticated', :'U2', 'public.admins') = 3 and t.cnt('authenticated', :'U1', 'public.lifecycle_transitions') = 31);
select t.is('E3 admin can INSERT a customer', 'authenticated', :'U1', $$insert into public.customers (full_name, phone, email) values ('Cy Sample', '+639000000003', 'CY@example.test')$$, 'ok');
select t.check('E4 admin can UPDATE a customer', t.rows('authenticated', :'U2', $$update public.customers set notes = 'called' where phone = '0900-000-0001'$$) = 1);
select t.is('E5 admin cannot DELETE a customer (no grant)', 'authenticated', :'U1', 'delete from public.customers', '42501');
select t.is('E6 admin cannot change a customer id', 'authenticated', :'U1', $$update public.customers set id = gen_random_uuid()$$, '42501');
select t.is('E7 admin cannot rewrite created_at', 'authenticated', :'U1', $$update public.customers set created_at = now() - interval '1 year'$$, '42501');
select t.is('E8 phone_normalized (generated) cannot be written', 'authenticated', :'U1', $$update public.customers set phone_normalized = '09000000000'$$, '428C9');
select t.is('E9 admin cannot INSERT into admins', 'authenticated', :'U1', format('insert into public.admins (user_id, display_name) values (%L, %L)', :'U3', 'Eve'), '42501');
select t.is('E10 admin cannot UPDATE admins (cannot elevate or reactivate)', 'authenticated', :'U2', format('update public.admins set role = %L where user_id = %L', 'owner', :'U2'), '42501');
select t.is('E11 admin cannot write lifecycle_transitions', 'authenticated', :'U1', $$update public.lifecycle_transitions set manual = true$$, '42501');
select t.is('E12 admin cannot TRUNCATE', 'authenticated', :'U1', 'truncate public.customers', '42501');
select t.is('E13 identity numbers cannot be rewritten', 'authenticated', :'U1', 'update public.applications set application_no = 999', '428C9');

-- ======================= F. Table constraints =======================
select t.is('F1 customer: bad phone', 'authenticated', :'U1', $$insert into public.customers (full_name, phone) values ('Dee Sample', '12345')$$, '23514');
select t.is('F2 customer: landline-like phone', 'authenticated', :'U1', $$insert into public.customers (full_name, phone) values ('Dee Sample', '0212345678')$$, '23514');
select t.is('F3 customer: bad email', 'authenticated', :'U1', $$insert into public.customers (full_name, phone, email) values ('Dee Sample', '0900-000-0010', 'not-an-email')$$, '23514');
select t.is('F4 customer: one-letter name', 'authenticated', :'U1', $$insert into public.customers (full_name, phone) values ('D', '0900-000-0011')$$, '23514');
select t.is('F5 customer: duplicate phone in another format (+63 vs 09)', 'authenticated', :'U1', $$insert into public.customers (full_name, phone) values ('Dee Sample', '+639000000001')$$, '23505');
select t.is('F6 customer: duplicate phone with spaces', 'authenticated', :'U1', $$insert into public.customers (full_name, phone) values ('Dee Sample', '0900 000 0001')$$, '23505');
select t.is('F7 customer: duplicate email ignoring case', 'authenticated', :'U1', $$insert into public.customers (full_name, phone, email) values ('Dee Sample', '0900-000-0012', 'ANA@example.TEST')$$, '23505');
select t.is('F8 customer: two customers may both have no email', 'authenticated', :'U1', $$insert into public.customers (full_name, phone) values ('Eli Sample', '0900-000-0013'), ('Fay Sample', '0900-000-0014')$$, 'ok');
select t.eq('F9 phone_normalized is computed (+63 form stored as 09...)', (select phone_normalized from public.customers where full_name = 'Cy Sample'), '09000000003');
select t.is('F10 model: negative rate', 'authenticated', :'U1', $$insert into public.camera_models (slug, name, short_rate_centavos, long_rate_centavos) values ('m2', 'Model Two', -1, 100)$$, '23514');
select t.is('F11 model: long_from_days below 2', 'authenticated', :'U1', $$insert into public.camera_models (slug, name, short_rate_centavos, long_rate_centavos, long_from_days) values ('m2', 'Model Two', 100, 100, 1)$$, '23514');
select t.is('F12 model: slug format', 'authenticated', :'U1', $$insert into public.camera_models (slug, name, short_rate_centavos, long_rate_centavos) values ('Bad Slug', 'Model Two', 100, 100)$$, '23514');
select t.is('F13 model: duplicate slug', 'authenticated', :'U1', $$insert into public.camera_models (slug, name, short_rate_centavos, long_rate_centavos) values ('test-model', 'Model Two', 100, 100)$$, '23505');
select t.is('F14 unit: bad unit_code', 'authenticated', :'U1', format($$insert into public.camera_units (unit_code, camera_model_id, serial_number) values ('cam1', %L, 'SN-X1')$$, :'M1'), '23514');
select t.is('F15 unit: duplicate unit_code', 'authenticated', :'U1', format($$insert into public.camera_units (unit_code, camera_model_id, serial_number) values ('CAM-001', %L, 'SN-X2')$$, :'M1'), '23505');
select t.is('F16 unit: duplicate serial ignoring case', 'authenticated', :'U1', format($$insert into public.camera_units (unit_code, camera_model_id, serial_number) values ('CAM-009', %L, 'test-sn-1')$$, :'M1'), '23505');
select t.is('F17 unit: unknown model', 'authenticated', :'U1', $$insert into public.camera_units (unit_code, camera_model_id, serial_number) values ('CAM-009', gen_random_uuid(), 'SN-X3')$$, '23503');
select t.is('F18 unit: status cannot be chosen at creation (always starts available)', 'authenticated', :'U1', format($$insert into public.camera_units (unit_code, camera_model_id, serial_number, status) values ('CAM-009', %L, 'SN-X4', 'rented')$$, :'M1'), '42501');
select t.is('F19 unit: unknown status value (via update)', 'authenticated', :'U1', $$update public.camera_units set status = 'broken' where unit_code = 'CAM-004'$$, '23514');
select t.is('F20 application: return before pickup', 'authenticated', :'U1', format($$insert into public.applications (customer_id, camera_model_id, pickup_date, return_date) values ('33333333-3333-3333-3333-333333333331', %L, '2099-03-05', '2099-03-04')$$, :'M1'), '23514');
select t.is('F21 application: same-day rental is allowed', 'authenticated', :'U1', format($$insert into public.applications (customer_id, camera_model_id, pickup_date, return_date) values ('33333333-3333-3333-3333-333333333331', %L, '2099-03-05', '2099-03-05')$$, :'M1'), 'ok');
select t.is('F22 application: unknown customer', 'authenticated', :'U1', format($$insert into public.applications (customer_id, camera_model_id, pickup_date, return_date) values (gen_random_uuid(), %L, '2099-03-05', '2099-03-06')$$, :'M1'), '23503');
select t.is('F23 application: a client cannot choose status at creation', 'authenticated', :'U1', format($$insert into public.applications (customer_id, camera_model_id, pickup_date, return_date, status) values ('33333333-3333-3333-3333-333333333331', %L, '2099-03-05', '2099-03-06', 'approved')$$, :'M1'), '42501');
select t.is('F24 application: unknown source', 'authenticated', :'U1', format($$insert into public.applications (customer_id, camera_model_id, pickup_date, return_date, source) values ('33333333-3333-3333-3333-333333333331', %L, '2099-03-05', '2099-03-06', 'carrier_pigeon')$$, :'M1'), '23514');

-- ======================= G. Applications without a customer; decisions; reviewer attribution =======================
create function t.snap(name text, phone text, email text, model text default '11111111-1111-1111-1111-111111111111') returns text language sql as $$
  select format($f$insert into public.applications (applicant_name, applicant_phone, applicant_email, camera_model_id, pickup_date, return_date, source) values (%L, %L, %L, %L, '2099-04-01', '2099-04-03', 'customer_web')$f$, name, phone, email, model) $$;
create function t.app_by_phone(phone text) returns uuid language sql as $$ select id from public.applications where applicant_phone = phone order by application_no desc limit 1 $$;
create function t.setst(r text, uid uuid, appid uuid, st text, note text default null) returns text language plpgsql as $$
begin return t.try(r, uid, format('update public.applications set status = %L, decision_note = coalesce(%L, decision_note) where id = %L', st, note, appid)); end $$;
select t.is('G1 an application can be created with NO customer record (applicant snapshot)', 'authenticated', :'U1', t.snap('Gina Sample', '0900-000-1001', 'gina@example.test'), 'ok');
select t.check('G2 ...it is stored with no customer and no reviewer', (select customer_id is null and reviewed_by is null and status = 'submitted' and id_status = 'awaiting_review' from public.applications where applicant_phone = '0900-000-1001'));
select t.is('G3 no customer AND no applicant snapshot is refused', 'authenticated', :'U1', format($$insert into public.applications (camera_model_id, pickup_date, return_date) values (%L, '2099-04-01', '2099-04-03')$$, :'M1'), '23514');
select t.is('G4 snapshot phone must be a Philippine mobile number', 'authenticated', :'U1', t.snap('Hal Sample', '555', null), '23514');
select t.is('G5 snapshot email must look like an email', 'authenticated', :'U1', t.snap('Hal Sample', '0900-000-1002', 'nope'), '23514');
select t.is('G6 administrator-made application with an existing customer still works', 'authenticated', :'U1', format($$insert into public.applications (customer_id, camera_model_id, pickup_date, return_date) values ('33333333-3333-3333-3333-333333333332', %L, '2099-04-01', '2099-04-03')$$, :'M1'), 'ok');
select t.is('G7 a client cannot supply reviewed_by on insert', 'authenticated', :'U1', format($$insert into public.applications (applicant_name, applicant_phone, camera_model_id, pickup_date, return_date, reviewed_by) values ('Ira Sample', '0900-000-1003', %L, '2099-04-01', '2099-04-03', %L)$$, :'M1', :'U2'), '42501');
select t.is('G8 a client cannot set id_status', 'authenticated', :'U1', format('update public.applications set id_status = %L where id = %L', 'verified', t.app_by_phone('0900-000-1001')), '42501');
select t.is('G9 a client cannot set reviewed_by / reviewed_at on update', 'authenticated', :'U1', format('update public.applications set reviewed_by = %L where id = %L', :'U2', t.app_by_phone('0900-000-1001')), '42501');
select t.eq('G10 submitted -> approved directly is refused', t.setst('authenticated', :'U1', t.app_by_phone('0900-000-1001'), 'approved'), '23514');
select t.eq('G11 submitted -> under_review is allowed', t.setst('authenticated', :'U1', t.app_by_phone('0900-000-1001'), 'under_review'), 'ok');
select t.check('G12 reviewer is stamped from the signed-in admin (U1), with a timestamp, not client-chosen', (select reviewed_by = :'U1'::uuid and reviewed_at is not null from public.applications where applicant_phone = '0900-000-1001'));
select t.eq('G13 under_review -> approved DIRECTLY is refused (only approve_application may approve)', t.setst('authenticated', :'U2', t.app_by_phone('0900-000-1001'), 'approved'), '23514');
select t.eq('G14 ...even for the server role', t.setst('service_role', null, t.app_by_phone('0900-000-1001'), 'approved'), '23514');
select t.eq('G15 reject WITHOUT a note is refused', t.setst('authenticated', :'U2', t.app_by_phone('0900-000-1001'), 'rejected'), '23514');
select t.eq('G16 reject with a too-short note is refused', t.setst('authenticated', :'U2', t.app_by_phone('0900-000-1001'), 'rejected', 'no'), '23514');
select t.eq('G17 needs_info WITHOUT a note is refused', t.setst('authenticated', :'U2', t.app_by_phone('0900-000-1001'), 'needs_info'), '23514');
select t.eq('G18 needs_info with a note is allowed', t.setst('authenticated', :'U2', t.app_by_phone('0900-000-1001'), 'needs_info', 'ID photo is blurry, please resend'), 'ok');
select t.check('G19 ...it sets id_status to more_info and re-stamps the reviewer to U2', (select id_status = 'more_info' and reviewed_by = :'U2'::uuid from public.applications where applicant_phone = '0900-000-1001'));
select t.eq('G20 needs_info -> under_review', t.setst('authenticated', :'U1', t.app_by_phone('0900-000-1001'), 'under_review'), 'ok');
select set_config('t.cust_before', (select count(*)::text from public.customers), true);
select t.eq('G21 reject WITH a meaningful note is allowed', t.setst('authenticated', :'U1', t.app_by_phone('0900-000-1001'), 'rejected', 'ID could not be verified'), 'ok');
select t.check('G22 REJECTION creates no customer record', (select count(*)::text from public.customers) = current_setting('t.cust_before') and not exists (select 1 from public.customers where phone = '0900-000-1001') and (select customer_id is null and status = 'rejected' and reviewed_by = :'U1'::uuid from public.applications where applicant_phone = '0900-000-1001'));
select t.eq('G23 a rejected application is final', t.setst('authenticated', :'U1', t.app_by_phone('0900-000-1001'), 'under_review'), '23514');
select t.is('G24 a decided application''s snapshot cannot be edited', 'authenticated', :'U1', format('update public.applications set applicant_name = %L where id = %L', 'Changed Name', t.app_by_phone('0900-000-1001')), '23514');

-- ======================= H. approve_application(): customer created or matched atomically =======================
create function t.mk_review(name text, phone text, email text, model text default '11111111-1111-1111-1111-111111111111') returns uuid language plpgsql as $$
declare id uuid;
begin
  perform t.try('authenticated', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1', t.snap(name, phone, email, model));
  id := t.app_by_phone(phone);
  perform t.setst('authenticated', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1', id, 'under_review');
  return id;
end $$;
create function t.approve(r text, uid uuid, appid uuid, verified boolean default true, note text default null, cust uuid default null) returns text language plpgsql as $$
declare v uuid;
begin
  perform set_config('request.jwt.claim.sub', coalesce(uid::text, ''), true);
  execute format('set local role %I', r);
  select public.approve_application(appid, verified, note, cust) into v; execute 'reset role'; return v::text;
exception when others then execute 'reset role'; return 'ERR:' || sqlstate;
end $$;
select set_config('t.h1', t.mk_review('Nina Sample', '0900-000-2001', 'nina@example.test')::text, true);
select t.eq('H1 approval without ticking the ID check is refused', t.approve('authenticated', :'U1', current_setting('t.h1')::uuid, false), 'ERR:23514');
select t.eq('H2 anon cannot approve', t.approve('anon', null, current_setting('t.h1')::uuid), 'ERR:42501');
select t.eq('H3 a stranger cannot approve', t.approve('authenticated', :'U3', current_setting('t.h1')::uuid), 'ERR:42501');
select t.eq('H4 a deactivated admin cannot approve', t.approve('authenticated', :'U4', current_setting('t.h1')::uuid), 'ERR:42501');
select t.eq('H5 the service role cannot approve (no execute grant)', t.approve('service_role', null, current_setting('t.h1')::uuid), 'ERR:42501');
select t.check('H6 none of those attempts changed anything', (select status = 'under_review' and customer_id is null from public.applications where id = current_setting('t.h1')::uuid));
select t.eq('H7 an application that is not under_review cannot be approved', t.approve('authenticated', :'U1', t.aid(1)::uuid), 'ERR:23514');
select set_config('t.c0', (select count(*)::text from public.customers), true);
select set_config('t.h1c', t.approve('authenticated', :'U1', current_setting('t.h1')::uuid, true, 'ID checked in person'), true);
select t.check('H8 an administrator approves: a NEW customer is created from the snapshot and linked', (select count(*)::text from public.customers) = (current_setting('t.c0')::int + 1)::text and exists (select 1 from public.customers where id = current_setting('t.h1c')::uuid and full_name = 'Nina Sample' and phone_normalized = '09000002001' and email = 'nina@example.test'));
select t.check('H9 ...the application is approved, verified, linked, and reviewer-stamped by the caller', (select status = 'approved' and id_status = 'verified' and customer_id = current_setting('t.h1c')::uuid and reviewed_by = :'U1'::uuid and reviewed_at is not null and decision_note = 'ID checked in person' from public.applications where id = current_setting('t.h1')::uuid));
select t.eq('H10 approving twice is refused', t.approve('authenticated', :'U1', current_setting('t.h1')::uuid), 'ERR:23514');
select set_config('t.h2', t.mk_review('NINA B. SAMPLE', '+639000002001', 'NINA@Example.TEST')::text, true);
select set_config('t.c1', (select count(*)::text from public.customers), true);
select t.eq('H11 same phone (+63 form) and same email (other case) MATCHES the existing customer', t.approve('authenticated', :'U2', current_setting('t.h2')::uuid, true), current_setting('t.h1c'));
select t.check('H12 ...no second customer was created, and the stored customer was NOT overwritten', (select count(*)::text from public.customers) = current_setting('t.c1') and (select full_name = 'Nina Sample' and phone = '0900-000-2001' and email = 'nina@example.test' from public.customers where id = current_setting('t.h1c')::uuid));
select set_config('t.h3', t.mk_review('Ben S.', '0900-000-0002', 'ben@example.test')::text, true);
select t.eq('H13 phone matches an existing customer without an email: matched', t.approve('authenticated', :'U1', current_setting('t.h3')::uuid), '33333333-3333-3333-3333-333333333332');
select t.check('H14 ...and that customer''s email was left empty (no silent overwrite)', (select email is null and full_name = 'Ben Sample' from public.customers where id = '33333333-3333-3333-3333-333333333332'));
select set_config('t.c2', (select count(*)::text from public.customers), true);
select set_config('t.h4', t.mk_review('Ana X.', '0900-000-0001', 'other@example.test')::text, true);
select t.eq('H15 CONFLICT: phone of one customer with a different email', t.approve('authenticated', :'U1', current_setting('t.h4')::uuid), 'ERR:CG001');
select set_config('t.h5', t.mk_review('Ana Y.', '0900-000-3001', 'ana@example.test')::text, true);
select t.eq('H16 CONFLICT: email of one customer with a different phone', t.approve('authenticated', :'U1', current_setting('t.h5')::uuid), 'ERR:CG001');
select set_config('t.h6', t.mk_review('Mix Z.', '0900-000-0001', 'nina@example.test')::text, true);
select t.eq('H17 CONFLICT: phone belongs to one customer and email to another', t.approve('authenticated', :'U1', current_setting('t.h6')::uuid), 'ERR:CG001');
select t.check('H18 conflicts changed nothing (atomic): same customer count, applications still under_review, nobody overwritten', (select count(*)::text from public.customers) = current_setting('t.c2') and (select count(*) from public.applications where id in (current_setting('t.h4')::uuid, current_setting('t.h5')::uuid, current_setting('t.h6')::uuid) and status = 'under_review' and customer_id is null) = 3 and (select email from public.customers where phone = '0900-000-0001') = 'ana@example.test');
select t.eq('H19 manual resolution: the administrator chooses the existing customer explicitly', t.approve('authenticated', :'U1', current_setting('t.h4')::uuid, true, null, '33333333-3333-3333-3333-333333333331'), '33333333-3333-3333-3333-333333333331');
select t.check('H20 ...Ana''s stored email is still her own', (select email = 'ana@example.test' from public.customers where id = '33333333-3333-3333-3333-333333333331') and (select status = 'approved' and customer_id = '33333333-3333-3333-3333-333333333331'::uuid from public.applications where id = current_setting('t.h4')::uuid));
select t.eq('H21 choosing a customer that does not exist is refused', t.approve('authenticated', :'U1', current_setting('t.h5')::uuid, true, null, gen_random_uuid()), 'ERR:23514');
update public.customers set archived_at = now() where id = '33333333-3333-3333-3333-333333333332';
select set_config('t.h7', t.mk_review('Ben Again', '0900-000-0002', null)::text, true);
select t.eq('H22 CONFLICT: the matching customer is archived', t.approve('authenticated', :'U1', current_setting('t.h7')::uuid), 'ERR:CG001');
select t.eq('H23 choosing an archived customer is refused', t.approve('authenticated', :'U1', current_setting('t.h7')::uuid, true, null, '33333333-3333-3333-3333-333333333332'), 'ERR:23514');
update public.customers set archived_at = null where id = '33333333-3333-3333-3333-333333333332';
select t.is('H24 manual application (customer linked) is created', 'authenticated', :'U1', format($$insert into public.applications (customer_id, camera_model_id, pickup_date, return_date) values ('33333333-3333-3333-3333-333333333331', %L, '2099-04-10', '2099-04-11')$$, :'M1'), 'ok');
select set_config('t.h8', (select id::text from public.applications where pickup_date = '2099-04-10'), true);
select t.eq('H24b under_review', t.setst('authenticated', :'U1', current_setting('t.h8')::uuid, 'under_review'), 'ok');
select set_config('t.c3', (select count(*)::text from public.customers), true);
select t.eq('H25 approving it links the existing customer and creates nobody new', t.approve('authenticated', :'U1', current_setting('t.h8')::uuid), '33333333-3333-3333-3333-333333333331');
select t.check('H26 customer count unchanged by that approval', (select count(*)::text from public.customers) = current_setting('t.c3'));
select t.eq('H27 an approved application always has a linked customer (constraint)', t.try('postgres', null, format('update public.applications set customer_id = null where id = %L', current_setting('t.h8'))), '23514');

-- ======================= I. Reservations: pricing, model match, dates, availability =======================
select t.is('I1 reservation for an approved application (dates differ from the application: reason given)', 'authenticated', :'U1', t.ins(1, 2, '2099-06-05', '2099-06-07'), 'ok');
select t.check('I2 price is computed by the database: 3 days x 35000 = 105000 (inclusive counting)', t.rsv(1, 'quoted_days') = '3' and t.rsv(1, 'quoted_daily_rate_centavos') = '35000' and t.rsv(1, 'quoted_total_centavos') = '105000');
select t.check('I3 customer is taken from the application, not from the client', t.rsv(1, 'customer_id') = '33333333-3333-3333-3333-333333333331');
select t.is('I4 1 day = 35000', 'authenticated', :'U1', t.ins(2, 2, '2099-06-10', '2099-06-10'), 'ok');
select t.is('I5 4 days: 30000 for EVERY day = 120000', 'authenticated', :'U1', t.ins(3, 2, '2099-06-20', '2099-06-23'), 'ok');
select t.check('I6 prices follow the model rates: 1 day / 4 days', t.rsv(2, 'quoted_total_centavos') = '35000' and t.rsv(3, 'quoted_days') = '4' and t.rsv(3, 'quoted_daily_rate_centavos') = '30000' and t.rsv(3, 'quoted_total_centavos') = '120000');
select t.is('I7 price manipulation: client supplies quoted_total_centavos', 'authenticated', :'U1', format($f$insert into public.reservations (application_id, unit_id, start_date, end_date, date_change_reason, quoted_total_centavos) values (%L, %L, '2099-07-01', '2099-07-01', 'agreed', 1)$f$, t.aid(4), t.uid(3)), '42501');
select t.is('I8 price manipulation: client supplies quoted_days / rate', 'authenticated', :'U1', format($f$insert into public.reservations (application_id, unit_id, start_date, end_date, date_change_reason, quoted_days, quoted_daily_rate_centavos) values (%L, %L, '2099-07-01', '2099-07-01', 'agreed', 1, 1)$f$, t.aid(4), t.uid(3)), '42501');
select t.is('I9 price manipulation on UPDATE', 'authenticated', :'U1', t.upd_res(1, 'quoted_total_centavos = 1'), '42501');
select t.is('I10 client cannot choose another customer for the reservation', 'authenticated', :'U1', format($f$insert into public.reservations (application_id, customer_id, unit_id, start_date, end_date, date_change_reason) values (%L, '33333333-3333-3333-3333-333333333332', %L, '2099-07-01', '2099-07-01', 'agreed')$f$, t.aid(4), t.uid(3)), '42501');
select t.is('I11 client cannot choose the reservation status at creation', 'authenticated', :'U1', format($f$insert into public.reservations (application_id, unit_id, start_date, end_date, date_change_reason, status) values (%L, %L, '2099-07-01', '2099-07-01', 'agreed', 'confirmed')$f$, t.aid(4), t.uid(3)), '42501');
select t.is('I12 dates that differ from the application WITHOUT a reason are refused', 'authenticated', :'U1', format($f$insert into public.reservations (application_id, unit_id, start_date, end_date) values (%L, %L, '2099-07-01', '2099-07-02')$f$, t.aid(4), t.uid(3)), '23514');
select t.is('I13 ...a too-short reason is refused', 'authenticated', :'U1', t.ins(4, 3, '2099-07-01', '2099-07-02', 'ok'), '23514');
select t.is('I14 dates equal to the application need no reason', 'authenticated', :'U1', format($f$insert into public.reservations (application_id, unit_id, start_date, end_date) values (%L, %L, '2099-03-01', '2099-03-03')$f$, t.aid(4), t.uid(3)), 'ok');
select t.check('I15 the application''s ORIGINAL dates are preserved', (select pickup_date = '2099-03-01' and return_date = '2099-03-03' from public.applications where id = t.aid(1)::uuid));
select t.is('I16 reason is stored when dates were changed', 'authenticated', :'U1', t.ins(5, 3, '2099-08-01', '2099-08-02', 'customer asked to start later'), 'ok');
select t.eq('I17 ...stored text', t.rsv(5, 'date_change_reason'), 'customer asked to start later');
select t.is('I18 date change WITHOUT a new reason is refused', 'authenticated', :'U1', t.upd_res(5, $$start_date = '2099-08-05', end_date = '2099-08-09'$$), '23514');
select t.is('I19 ...re-using the same reason is refused', 'authenticated', :'U1', t.upd_res(5, $$start_date = '2099-08-05', end_date = '2099-08-09', date_change_reason = 'customer asked to start later'$$), '23514');
select t.is('I20 date change WITH a new reason is accepted', 'authenticated', :'U1', t.upd_res(5, $$start_date = '2099-08-05', end_date = '2099-08-09', date_change_reason = 'customer extended the trip'$$), 'ok');
select t.check('I21 ...days and price were recalculated by the database (5 days x 30000 = 150000)', t.rsv(5, 'quoted_days') = '5' and t.rsv(5, 'quoted_daily_rate_centavos') = '30000' and t.rsv(5, 'quoted_total_centavos') = '150000');
select t.is('I22 ...and availability was rechecked: moving onto a taken unit/date is refused (23P01)', 'authenticated', :'U1', t.upd_res(5, format('unit_id = %L, start_date = %L, end_date = %L, date_change_reason = %L', t.uid(2), '2099-06-06', '2099-06-08', 'trying a busy date')), '23P01');
select t.eq('I23 stored dates unchanged after the refused edit', t.rsv(5, 'start_date'), '2099-08-05');
select t.is('I24 changing the pending unit alone is allowed and needs no reason', 'authenticated', :'U1', t.upd_res(5, format('unit_id = %L', t.uid(2))), 'ok');
select t.is('I25 end before start', 'authenticated', :'U1', t.ins(6, 3, '2099-10-07', '2099-10-05'), '23514');
select t.is('I26 a unit of a DIFFERENT model than the application asked for is refused', 'authenticated', :'U1', t.ins(6, 5, '2099-10-01', '2099-10-02'), '23514');
select t.is('I27 ...also when moving a pending reservation to a wrong-model unit', 'authenticated', :'U1', t.upd_res(2, format('unit_id = %L', t.uid(5))), '23514');
select t.is('I28 the right model works (application 25 asked for model 2)', 'authenticated', :'U1', t.ins(25, 5, '2099-10-01', '2099-10-02'), 'ok');
select t.is('I29 changing a unit''s model while it has pending/confirmed reservations is refused', 'authenticated', :'U1', format('update public.camera_units set camera_model_id = %L where unit_code = %L', :'M2', 'CAM-002'), '23514');
select t.is('I30 ...and the application''s model cannot change under a live reservation', 'authenticated', :'U1', format('update public.applications set camera_model_id = %L where id = %L', :'M2', t.aid(1)), '23514');
select t.is('I31 a unit with NO live reservations may change model', 'authenticated', :'U1', format('update public.camera_units set camera_model_id = %L where unit_code = %L', :'M2', 'CAM-004'), 'ok');
select t.is('I31b ...and back', 'authenticated', :'U1', format('update public.camera_units set camera_model_id = %L where unit_code = %L', :'M1', 'CAM-004'), 'ok');
select t.is('I32 confirm a reservation (price becomes frozen)', 'authenticated', :'U1', t.upd_res(1, $$status = 'confirmed'$$), 'ok');
select t.is('I33 the owner changes the model rate (adjustable business configuration)', 'authenticated', :'U1', format('update public.camera_models set short_rate_centavos = 40000 where id = %L', :'M1'), 'ok');
select t.check('I34 the confirmed reservation keeps its agreed price', t.rsv(1, 'quoted_total_centavos') = '105000' and t.rsv(1, 'quoted_daily_rate_centavos') = '35000');
select t.is('I35 a NEW reservation uses the new rate (1 day = 40000)', 'authenticated', :'U1', t.ins(7, 3, '2099-12-01', '2099-12-01'), 'ok');
select t.eq('I36 ...stored total', t.rsv(7, 'quoted_total_centavos'), '40000');
select t.is('I37 a pending reservation is re-priced at the NEW rate when its dates change', 'authenticated', :'U1', t.upd_res(2, $$start_date = '2099-06-11', end_date = '2099-06-11', date_change_reason = 'moved by one day'$$), 'ok');
select t.eq('I38 ...stored total', t.rsv(2, 'quoted_total_centavos'), '40000');
select t.is('I39 a confirmed reservation''s dates are frozen', 'authenticated', :'U1', t.upd_res(1, $$start_date = '2099-06-06', end_date = '2099-06-08', date_change_reason = 'late change attempt'$$), '23514');
select t.is('I40 ...and so is its reason', 'authenticated', :'U1', t.upd_res(1, $$date_change_reason = 'rewriting history'$$), '23514');
select t.is('I41 restore the rate', 'authenticated', :'U1', format('update public.camera_models set short_rate_centavos = 35000 where id = %L', :'M1'), 'ok');
select t.eq('I42 model rate columns hold integer centavos only', (select data_type from information_schema.columns where table_name = 'camera_models' and column_name = 'short_rate_centavos'), 'bigint');
select t.is('I43 a client cannot create a reservation in the PAST (Asia/Manila date)', 'authenticated', :'U1', t.ins(8, 3, '2020-01-01', '2020-01-02', 'backdating attempt'), '23514');
select t.is('I44 a client cannot create an application dated in the past', 'authenticated', :'U1', format($$insert into public.applications (applicant_name, applicant_phone, camera_model_id, pickup_date, return_date) values ('Old Sample', '0900-000-4001', %L, '2020-01-01', '2020-01-02')$$, :'M1'), '23514');
select t.is('I46 today (Manila) IS allowed', 'authenticated', :'U1', format($$insert into public.applications (applicant_name, applicant_phone, camera_model_id, pickup_date, return_date) values ('Today Sample', '0900-000-4002', %L, (now() at time zone 'Asia/Manila')::date, (now() at time zone 'Asia/Manila')::date)$$, :'M1'), 'ok');
select t.is('I47 yesterday (Manila) is refused', 'authenticated', :'U1', format($$insert into public.applications (applicant_name, applicant_phone, camera_model_id, pickup_date, return_date) values ('Yday Sample', '0900-000-4003', %L, (now() at time zone 'Asia/Manila')::date - 1, (now() at time zone 'Asia/Manila')::date)$$, :'M1'), '23514');
insert into public.reservations (application_id, unit_id, start_date, end_date, date_change_reason, status, customer_id, quoted_days, quoted_daily_rate_centavos, quoted_total_centavos)
  values (t.aid(9)::uuid, t.uid(1)::uuid, '2020-05-01', '2020-05-03', 'historical import', 'pending', '33333333-3333-3333-3333-333333333331', 0, 0, 0);
select t.check('I48 a trusted historical import is accepted and priced by the database', t.rsv(9, 'quoted_days') = '3' and t.rsv(9, 'quoted_total_centavos') = '105000');
select t.is('I49 an admin can still confirm it (dates untouched, so the past-date rule does not apply)', 'authenticated', :'U1', t.upd_res(9, $$status = 'confirmed'$$), 'ok');
select t.is('I50 ...and cancel it', 'authenticated', :'U1', t.upd_res(9, $$status = 'cancelled'$$), 'ok');

-- ======================= J. Double booking (inclusive dates) =======================
select t.is('J1 clash: new range starts ON the existing end day (7-9 vs 5-7)', 'authenticated', :'U1', t.ins(10, 2, '2099-06-07', '2099-06-09'), '23P01');
select t.is('J2 clash: new range ends ON the existing start day (3-5 vs 5-7)', 'authenticated', :'U1', t.ins(10, 2, '2099-06-03', '2099-06-05'), '23P01');
select t.is('J3 clash: inside', 'authenticated', :'U1', t.ins(10, 2, '2099-06-06', '2099-06-06'), '23P01');
select t.is('J4 clash: covers', 'authenticated', :'U1', t.ins(10, 2, '2099-06-01', '2099-06-30'), '23P01');
select t.is('J5 clash: identical dates', 'authenticated', :'U1', t.ins(10, 2, '2099-06-05', '2099-06-07'), '23P01');
select t.is('J6 no clash: next day (8-9 after 5-7)', 'authenticated', :'U1', t.ins(10, 2, '2099-06-08', '2099-06-09'), 'ok');
select t.is('J7 no clash: day before (3-4 before 5-7)', 'authenticated', :'U1', t.ins(11, 2, '2099-06-03', '2099-06-04'), 'ok');
select t.is('J8 no clash: same dates on a DIFFERENT unit', 'authenticated', :'U1', t.ins(12, 3, '2099-06-05', '2099-06-07'), 'ok');
select t.is('J9 cancelling frees the unit', 'authenticated', :'U1', t.upd_res(10, $$status = 'cancelled'$$), 'ok');
select t.is('J10 ...so the same dates can be booked again', 'authenticated', :'U1', t.ins(13, 2, '2099-06-08', '2099-06-09'), 'ok');
select t.is('J11 one live reservation per application', 'authenticated', :'U1', t.ins(13, 3, '2099-09-01', '2099-09-02'), '23505');
select t.is('J12 only approved applications can be reserved', 'authenticated', :'U1', format($f$insert into public.reservations (application_id, unit_id, start_date, end_date, date_change_reason) values (%L, %L, '2099-08-01', '2099-08-01', 'x agreed')$f$, current_setting('t.h7'), t.uid(3)), '23514');
select t.is('J13 retire an available camera', 'authenticated', :'U1', $$update public.camera_units set status = 'retired' where unit_code = 'CAM-004'$$, 'ok');
select t.is('J14 ...booking a retired camera is refused', 'authenticated', :'U1', t.ins(14, 4, '2099-10-05', '2099-10-07'), '23514');
select t.is('J15 a camera with pending/confirmed reservations cannot go to maintenance', 'authenticated', :'U1', $$update public.camera_units set status = 'under_maintenance' where unit_code = 'CAM-002'$$, '23514');
select t.is('J16 a cancelled reservation cannot be re-confirmed', 'authenticated', :'U1', t.upd_res(10, $$status = 'confirmed'$$), '23514');
select t.is('J17 a reservation cannot be moved to another application', 'authenticated', :'U1', t.upd_res(13, format('application_id = %L', t.aid(14))), '42501');
select t.is('J18 admin cannot delete a reservation', 'authenticated', :'U1', 'delete from public.reservations', '42501');

-- ======================= K. Protected lifecycle: conversion, manual reserved/rented, releases =======================
select t.is('K1 pending -> converted_to_rental is not a listed change', 'authenticated', :'U1', t.upd_res(13, $$status = 'converted_to_rental'$$), '23514');
select t.is('K2 admin cannot convert a confirmed reservation directly', 'authenticated', :'U1', t.upd_res(1, $$status = 'converted_to_rental'$$), '23514');
select t.is('K3 ...the service role cannot either', 'service_role', null, t.upd_res(1, $$status = 'converted_to_rental'$$), '23514');
select t.is('K4 ...nor can a signed-in admin by opening the guard themselves', 'authenticated', :'U1', 'set local camngo.allow_guarded = ' || quote_literal('on') || '; ' || t.upd_res(1, $$status = 'converted_to_rental'$$), '23514');
select t.is('K5 ...nor the service role with the guard open', 'service_role', null, 'set local camngo.allow_guarded = ' || quote_literal('on') || '; ' || t.upd_res(1, $$status = 'converted_to_rental'$$), '23514');
select t.eq('K6 reservation still confirmed after all attempts', t.rsv(1, 'status'), 'confirmed');
select t.is('K7 only a trusted (owner-run) workflow can convert: stand-in for the future Stage 4 function', 'authenticated', :'U1', format('select t.trusted_set(%L, %L, %L)', 'reservations', t.rid(1), 'converted_to_rental'), 'ok');
select t.eq('K8 ...which then holds the dates', t.rsv(1, 'status'), 'converted_to_rental');
select t.is('K9 and still blocks the unit (double-booking protection intact)', 'authenticated', :'U1', t.ins(15, 2, '2099-06-06', '2099-06-06'), '23P01');
select t.is('K10 admin cannot set a unit to reserved by hand', 'authenticated', :'U1', $$update public.camera_units set status = 'reserved' where unit_code = 'CAM-001'$$, '23514');
select t.is('K11 ...nor to rented', 'authenticated', :'U1', $$update public.camera_units set status = 'rented' where unit_code = 'CAM-001'$$, '23514');
select t.is('K12 ...the service role cannot either', 'service_role', null, $$update public.camera_units set status = 'reserved' where unit_code = 'CAM-001'$$, '23514');
select t.is('K13 ...nor with the guard open by a client', 'authenticated', :'U1', 'set local camngo.allow_guarded = ' || quote_literal('on') || '; update public.camera_units set status = ' || quote_literal('rented') || ' where unit_code = ' || quote_literal('CAM-001'), '23514');
select t.eq('K14 unit still available', (select status from public.camera_units where unit_code = 'CAM-001'), 'available');
select t.is('K15 a trusted workflow CAN reserve a unit (stand-in)', 'authenticated', :'U1', format('select t.trusted_set(%L, %L, %L)', 'camera_units', t.uid(1)::uuid, 'reserved'), 'ok');
select t.is('K16 admin cannot RELEASE a reserved unit by hand', 'authenticated', :'U1', $$update public.camera_units set status = 'available' where unit_code = 'CAM-001'$$, '23514');
select t.is('K17 ...nor mark a reserved unit under maintenance (not a listed change)', 'authenticated', :'U1', $$update public.camera_units set status = 'under_maintenance' where unit_code = 'CAM-001'$$, '23514');
select t.is('K18 a trusted workflow rents it (guarded: payment + handover)', 'authenticated', :'U1', format('select t.trusted_set(%L, %L, %L)', 'camera_units', t.uid(1)::uuid, 'rented'), 'ok');
select t.is('K19 admin cannot release a rented unit', 'authenticated', :'U1', $$update public.camera_units set status = 'returned_inspection_pending' where unit_code = 'CAM-001'$$, '23514');
select t.is('K20 a trusted workflow records the return', 'authenticated', :'U1', format('select t.trusted_set(%L, %L, %L)', 'camera_units', t.uid(1)::uuid, 'returned_inspection_pending'), 'ok');
select t.is('K21 admin cannot release an inspection-pending unit to available (never automatic)', 'authenticated', :'U1', $$update public.camera_units set status = 'available' where unit_code = 'CAM-001'$$, '23514');
select t.is('K22 ...but may record the inspection outcome as maintenance', 'authenticated', :'U1', $$update public.camera_units set status = 'under_maintenance' where unit_code = 'CAM-001'$$, 'ok');
select t.is('K23 maintenance -> available is a manual change', 'authenticated', :'U1', $$update public.camera_units set status = 'available' where unit_code = 'CAM-001'$$, 'ok');
select t.is('K24 retired is final', 'authenticated', :'U1', $$update public.camera_units set status = 'available' where unit_code = 'CAM-004'$$, '23514');
select t.is('K25 a unit must start available (even a trusted insert of another status is refused)', 'postgres', null, format($$insert into public.camera_units (unit_code, camera_model_id, serial_number, status) values ('CAM-777', %L, 'SN-777', 'rented')$$, :'M1'), '23514');
select t.check('K26 non-manual transitions are exactly: approval, conversion, all rental changes, and the reserved/rented/inspection-release unit changes (12)', (select count(*) from public.lifecycle_transitions where not manual) = 12 and not exists (select 1 from public.lifecycle_transitions where not manual and entity = 'reservation' and to_status <> 'converted_to_rental'));

-- ======================= L. Records are never deleted (even by the server role) =======================
select t.is('L1 service_role has no DELETE privilege (S3.2.1): a customer', 'service_role', null, $$delete from public.customers where full_name = 'Ben Sample'$$, '42501');
select t.is('L2 service_role has no DELETE privilege (S3.2.1): a reservation', 'service_role', null, 'delete from public.reservations', '42501');
select t.is('L3 service_role has no DELETE privilege (S3.2.1): a unit', 'service_role', null, 'delete from public.camera_units', '42501');
select t.is('L4 service_role has no DELETE privilege (S3.2.1): an application', 'service_role', null, 'delete from public.applications', '42501');
select t.is('L3b the delete trigger still stops the table OWNER (defence in depth)', 'postgres', null, 'delete from public.camera_units', '23001');
select t.check('L5 service_role can read (bypasses RLS, server-side only)', t.cnt('service_role', null, 'public.customers') > 0);

create temp view summary as select count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed from t.results;
\echo
\echo '---- FAILURES (should be empty) ----'
select n, label, detail from t.results where not ok order by n;
\echo '---- SUMMARY ----'
select passed, failed from summary;
select case when (select failed from summary) = 0 then 'ALL PASSED' else 'SOME FAILED' end as result;
rollback;
