-- S3.2.1 regression tests (plain SQL, EXECUTED on a local PostgreSQL with the auth stub). ONE transaction, rolled back at the end.
-- Findings: (1) service_role privileges + default grants, (2) reservation price snapshot on combined changes, (3) archived customers.
-- Fictional fixtures only. Does NOT prove behaviour on a real Supabase project.
\set ON_ERROR_STOP on
\set U1 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1'
\set M1 '11111111-1111-1111-1111-111111111111'
begin;
create schema t;
create table t.results (n serial primary key, label text, ok boolean, detail text);
create function t.check(label text, cond boolean, detail text default null) returns void language sql as $$ insert into t.results (label, ok, detail) values (label, coalesce(cond, false), detail) $$;
create function t.try(r text, uid uuid, stmt text) returns text language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(uid::text, ''), true);
  execute format('set local role %I', r); execute stmt; execute 'reset role'; return 'ok';
exception when others then execute 'reset role'; perform set_config('t.msg', sqlerrm, true); return sqlstate;
end $$;
-- run a statement as the current (owner) role and undo it; returns 'ok' or the SQLSTATE
create function t.plain(stmt text) returns text language plpgsql as $$
begin execute stmt; raise sqlstate 'ZZZZZ'; exception when sqlstate 'ZZZZZ' then return 'ok'; when others then return sqlstate; end $$;
create function t.is(label text, r text, uid uuid, stmt text, expected text) returns void language plpgsql as $$
declare got text := t.try(r, uid, stmt);
begin perform t.check(label, got = expected, 'expected ' || expected || ', got ' || got || coalesce(' (' || nullif(current_setting('t.msg', true), '') || ')', '')); end $$;
create function t.eq(label text, got text, expected text) returns void language sql as $$ select t.check(label, got is not distinct from expected, 'expected ' || coalesce(expected, 'NULL') || ', got ' || coalesce(got, 'NULL')) $$;

insert into auth.users (id, email) values (:'U1', 'admin1@example.test');
insert into public.admins (user_id, display_name, role) values (:'U1', 'Admin One', 'owner');
insert into public.camera_models (id, slug, name, short_rate_centavos, long_rate_centavos, long_from_days) values (:'M1', 'reg-model', 'Regression Model', 35000, 30000, 4);
insert into public.camera_units (id, unit_code, camera_model_id, serial_number) select ('22222222-2222-2222-2222-2222222222' || lpad(n::text, 2, '0'))::uuid, 'CAM-' || lpad(n::text, 3, '0'), :'M1', 'REG-SN-' || n from generate_series(1, 11) n;
update public.camera_units set status = 'under_maintenance' where unit_code = 'CAM-011';
insert into public.customers (id, full_name, phone, email) values
  ('33333333-3333-3333-3333-333333333331', 'Ana Sample', '0900-000-0001', 'ana@example.test'),
  ('33333333-3333-3333-3333-333333333333', 'Cara Sample', '0900-000-0003', 'cara@example.test'),
  ('33333333-3333-3333-3333-333333333334', 'Dan Sample', '0900-000-0004', 'dan@example.test'),
  ('33333333-3333-3333-3333-333333333335', 'Eli Sample', '0900-000-0105', 'eli@example.test');
create function t.aid(n int) returns text language sql as $$ select '44444444-4444-4444-4444-4444444444' || lpad(n::text, 2, '0') $$;
create function t.uid(n int) returns text language sql as $$ select '22222222-2222-2222-2222-2222222222' || lpad(n::text, 2, '0') $$;
create function t.mk_app(n int, cust text default '33333333-3333-3333-3333-333333333331', approve boolean default true) returns uuid language plpgsql as $$
declare v_id uuid := t.aid(n)::uuid;
begin
  insert into public.applications (id, customer_id, camera_model_id, pickup_date, return_date) values (v_id, cust::uuid, '11111111-1111-1111-1111-111111111111', '2099-03-01', '2099-03-03');
  perform set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1', true);
  update public.applications set status = 'under_review' where applications.id = v_id;
  if approve then update public.applications set status = 'approved', id_status = 'verified' where applications.id = v_id; end if;
  return v_id;
end $$;
create function t.ins(app int, unit int, s date, e date, reason text default 'agreed with the customer') returns text language sql as $$
  select format('insert into public.reservations (application_id, unit_id, start_date, end_date, date_change_reason) values (%L, %L, %L, %L, %L)', t.aid(app), t.uid(unit), s, e, reason) $$;
create function t.rid(app int) returns uuid language sql as $$ select id from public.reservations where application_id = t.aid(app)::uuid order by created_at limit 1 $$;
create function t.upd(app int, set_sql text) returns text language sql as $$ select format('update public.reservations set %s where id = %L', set_sql, t.rid(app)) $$;
create function t.rsv(app int, col text) returns text language plpgsql as $$ declare v text; begin execute format('select %I::text from public.reservations where id = %L', col, t.rid(app)) into v; return v; end $$;
select t.mk_app(n) from unnest(array[1,2,3,4,5,6,7,8,13]) n;

-- ================= Finding 1: service_role privileges and default grants =================
select t.check('S1 service_role holds no TRUNCATE on any public table', not exists (select 1 from pg_tables x where x.schemaname = 'public' and has_table_privilege('service_role', format('%I.%I', x.schemaname, x.tablename), 'TRUNCATE')));
select t.check('S2 service_role holds no DELETE, REFERENCES or TRIGGER on any public table', not exists (select 1 from pg_tables x, unnest(array['DELETE','REFERENCES','TRIGGER']) p where x.schemaname = 'public' and has_table_privilege('service_role', format('%I.%I', x.schemaname, x.tablename), p)));
select t.check('S3 service_role cannot write the authorisation/reference tables (admins, lifecycle_transitions)', not exists (select 1 from unnest(array['admins','lifecycle_transitions']) x, unnest(array['INSERT','UPDATE']) p where has_table_privilege('service_role', 'public.' || x, p)));
select t.is('S3b service_role cannot make someone an administrator', 'service_role', null, format('insert into public.admins (user_id, display_name) values (%L, %L)', :'U1', 'Nobody'), '42501');
select t.is('S3c service_role cannot add a lifecycle transition', 'service_role', null, $$insert into public.lifecycle_transitions (entity, from_status, to_status) values ('reservation', 'cancelled', 'pending')$$, '42501');
select t.is('S3d service_role cannot rewrite a guard flag on lifecycle_transitions', 'service_role', null, 'update public.lifecycle_transitions set guard = null', '42501');
select t.check('S4 service_role can still read every table', not exists (select 1 from pg_tables x where x.schemaname = 'public' and not has_table_privilege('service_role', format('%I.%I', x.schemaname, x.tablename), 'SELECT')));
select t.is('S4b service_role can still insert a customer (future server functions)', 'service_role', null, $$insert into public.customers (full_name, phone) values ('Zed Sample', '0900-000-0099')$$, 'ok');
select t.is('S4c service_role can still update a unit note', 'service_role', null, $$update public.camera_units set condition_notes = 'ok' where unit_code = 'CAM-001'$$, 'ok');
create table public.zz_probe (id int);
create function public.zz_fn() returns int language sql as 'select 1';
select t.check('S5 a NEW table is not granted to anon, authenticated or service_role by default', not exists (select 1 from unnest(array['anon','authenticated','service_role']) r, unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p where has_table_privilege(r, 'public.zz_probe', p)));
select t.check('S5b a NEW function is not executable by anon, authenticated, service_role or PUBLIC by default', not exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where p.proname = 'zz_fn' and a.privilege_type = 'EXECUTE' and (a.grantee = 0 or a.grantee in (select oid from pg_roles where rolname in ('anon','authenticated','service_role')))));
drop function public.zz_fn(); drop table public.zz_probe;

-- ================= Finding 2: reservation price snapshot and availability =================
select t.is('P0 setup: reservation 1 (3 days) on CAM-001', 'authenticated', :'U1', t.ins(1, 1, '2099-03-01', '2099-03-03'), 'ok');
select t.eq('P0b 3 days at the short rate', t.rsv(1, 'quoted_total_centavos'), '105000');
select t.is('P1 confirm AND move the return date in ONE update (6 days)', 'authenticated', :'U1', t.upd(1, $$status = 'confirmed', end_date = '2099-03-06', date_change_reason = 'customer keeps it longer'$$), 'ok');
select t.eq('P1b price is recalculated for the new dates (6 days at the long rate for ALL days)', t.rsv(1, 'quoted_total_centavos'), '180000');
select t.eq('P1c days follow the new dates', t.rsv(1, 'quoted_days'), '6');
select t.eq('P1d the reservation is confirmed', t.rsv(1, 'status'), 'confirmed');
select t.is('P2 setup: reservation 2 on CAM-002', 'authenticated', :'U1', t.ins(2, 2, '2099-03-01', '2099-03-03'), 'ok');
select t.is('P2b confirm AND switch to another free unit in ONE update', 'authenticated', :'U1', t.upd(2, format($$status = 'confirmed', unit_id = %L, date_change_reason = 'unit swapped'$$, t.uid(3))), 'ok');
select t.eq('P2c unit really changed', t.rsv(2, 'unit_id'), t.uid(3));
select t.eq('P2d same model and dates: price unchanged', t.rsv(2, 'quoted_total_centavos'), '105000');
select t.is('P3 setup: reservation 3 on CAM-004', 'authenticated', :'U1', t.ins(3, 4, '2099-03-01', '2099-03-03'), 'ok');
select t.is('P3b confirm + move onto a unit booked by someone else is refused (no double booking)', 'authenticated', :'U1', t.upd(3, format($$status = 'confirmed', unit_id = %L, date_change_reason = 'swap units please'$$, t.uid(1))), '23P01');
select t.eq('P3c refused update changed nothing', t.rsv(3, 'status') || '/' || t.rsv(3, 'unit_id'), 'pending/' || t.uid(4));
select t.is('P3d confirm + move the dates (longer stay) in one update is accepted when the unit is free', 'authenticated', :'U1', t.upd(3, $$status = 'confirmed', start_date = '2099-03-05', end_date = '2099-03-09', date_change_reason = 'later'$$), 'ok');
select t.is('P4 setup: reservation 4 on CAM-005', 'authenticated', :'U1', t.ins(4, 5, '2099-03-01', '2099-03-03'), 'ok');
select t.is('P4b confirm + move to a unit under maintenance is refused', 'authenticated', :'U1', t.upd(4, format($$status = 'confirmed', unit_id = %L, date_change_reason = 'swap units please'$$, t.uid(11))), '23514');
select t.check('P4b2 ...and the reason is the unit being under maintenance', current_setting('t.msg', true) like '%under_maintenance%', current_setting('t.msg', true));
select t.is('P4c confirm + move the pickup into the past is refused for a signed-in admin', 'authenticated', :'U1', t.upd(4, $$status = 'confirmed', start_date = '2020-01-01', end_date = '2020-01-03', date_change_reason = 'backdate'$$), '23514');
select t.check('P4d ...and the reason is the Manila date rule', current_setting('t.msg', true) like '%cannot be in the past%', current_setting('t.msg', true));
select t.is('P5 setup: reservation 5 on CAM-006', 'authenticated', :'U1', t.ins(5, 6, '2099-03-01', '2099-03-03'), 'ok');
update public.camera_models set short_rate_centavos = 99900 where id = :'M1';
select t.is('P5b plain confirmation (no change to dates or unit) after a price-list change', 'authenticated', :'U1', t.upd(5, $$status = 'confirmed'$$), 'ok');
select t.eq('P5c the agreed price snapshot is kept (the price list moved on)', t.rsv(5, 'quoted_total_centavos'), '105000');
select t.is('P5d a confirmed reservation can no longer change its dates', 'authenticated', :'U1', t.upd(5, $$end_date = '2099-03-09', date_change_reason = 'too late'$$), '23514');
select t.is('P5e quote columns are not writable by an admin', 'authenticated', :'U1', t.upd(5, 'quoted_total_centavos = 1'), '42501');
update public.camera_models set short_rate_centavos = 35000 where id = :'M1';
select t.is('P6 setup: reservation 6 on CAM-007', 'authenticated', :'U1', t.ins(6, 7, '2099-03-01', '2099-03-03'), 'ok');
select t.is('P6b pending: change unit AND dates together (4 days, status stays pending)', 'authenticated', :'U1', t.upd(6, format($$unit_id = %L, end_date = '2099-03-04', date_change_reason = 'one more day'$$, t.uid(8))), 'ok');
select t.eq('P6c re-priced at the long rate for all 4 days', t.rsv(6, 'quoted_total_centavos'), '120000');
select t.is('P7 setup: reservation 7 on CAM-009', 'authenticated', :'U1', t.ins(7, 9, '2099-03-01', '2099-03-03'), 'ok');
select t.is('P7b trusted server role: confirm AND change dates in one update', 'service_role', null, t.upd(7, $$status = 'confirmed', end_date = '2099-03-04', date_change_reason = 'server correction'$$), 'ok');
select t.eq('P7c server-side change is priced too', t.rsv(7, 'quoted_total_centavos'), '120000');

select t.is('P8 setup: reservation 13 on CAM-007 (3 days)', 'authenticated', :'U1', t.ins(13, 7, '2099-03-01', '2099-03-03'), 'ok');
update public.camera_models set short_rate_centavos = 40000 where id = :'M1';
select t.is('P8b confirm AND shift the dates by a month (same length) after a price-list change', 'authenticated', :'U1', t.upd(13, $$status = 'confirmed', start_date = '2099-04-01', end_date = '2099-04-03', date_change_reason = 'moved a month'$$), 'ok');
select t.eq('P8c moved dates are re-priced at the CURRENT list price, not the old snapshot', t.rsv(13, 'quoted_total_centavos'), '120000');
select t.eq('P8d and the rate follows', t.rsv(13, 'quoted_daily_rate_centavos'), '40000');
update public.camera_models set short_rate_centavos = 35000 where id = :'M1';

-- ================= Finding 3: archived customers =================
select t.mk_app(9, '33333333-3333-3333-3333-333333333333', false);                                -- under review, linked to Cara
update public.customers set archived_at = now() where id = '33333333-3333-3333-3333-333333333333';
select t.is('A1 approval of an application already linked to an ARCHIVED customer is refused', 'authenticated', :'U1', format('select public.approve_application(%L, true)', t.aid(9)), '23514');
select t.check('A1c ...because the customer is archived', current_setting('t.msg', true) like '%archived%', current_setting('t.msg', true));
select t.eq('A1b the refused application is still under review', (select status from public.applications where id = t.aid(9)::uuid), 'under_review');
select t.mk_app(10, '33333333-3333-3333-3333-333333333331', false);
select t.is('A2 choosing an archived customer by hand is refused', 'authenticated', :'U1', format('select public.approve_application(%L, true, null, %L)', t.aid(10), '33333333-3333-3333-3333-333333333333'), '23514');
select t.is('A3 an application linked to an ACTIVE customer still approves', 'authenticated', :'U1', format('select public.approve_application(%L, true)', t.aid(10)), 'ok');
update public.customers set archived_at = null where id = '33333333-3333-3333-3333-333333333333';
select t.is('A4 after un-archiving, the first application approves normally', 'authenticated', :'U1', format('select public.approve_application(%L, true)', t.aid(9)), 'ok');
select t.mk_app(11, '33333333-3333-3333-3333-333333333334', true);                                -- approved while Dan is active
update public.customers set archived_at = now() where id = '33333333-3333-3333-3333-333333333334';
select t.is('A5 a NEW reservation for an approved application of an archived customer is refused', 'authenticated', :'U1', t.ins(11, 10, '2099-03-01', '2099-03-03'), '23514');
select t.check('A5c ...because the customer is archived', current_setting('t.msg', true) like '%archived%', current_setting('t.msg', true));
select t.is('A5b the same reservation works for an active customer', 'authenticated', :'U1', t.ins(8, 10, '2099-03-01', '2099-03-03'), 'ok');
update public.customers set archived_at = now() where id = '33333333-3333-3333-3333-333333333335';
insert into public.applications (id, applicant_name, applicant_phone, camera_model_id, pickup_date, return_date, source) values (t.aid(12)::uuid, 'Eli Sample', '0900-000-0105', :'M1', '2099-03-01', '2099-03-03', 'customer_web');
select set_config('request.jwt.claim.sub', :'U1', true);
update public.applications set status = 'under_review' where id = t.aid(12)::uuid;
select t.is('A6 a web application whose phone matches an archived customer is still an identity conflict', 'authenticated', :'U1', format('select public.approve_application(%L, true)', t.aid(12)), 'CG001');

-- ================= S6 last: it checks TRUNCATE for the table OWNER (each attempt is undone) =================
select t.check('S6 even the table owner cannot TRUNCATE any of the 7 tables (cascade included)', (select bool_and(t.plain('truncate public.' || x || ' cascade') = '23001') from unnest(array['admins','lifecycle_transitions','customers','camera_models','camera_units','applications','reservations']) x));

create temp view summary as select count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed from t.results;
\echo
\echo '---- FAILURES (should be empty) ----'
select n, label, detail from t.results where not ok order by n;
\echo '---- SUMMARY ----'
select passed, failed from summary;
select case when (select failed from summary) = 0 then 'ALL PASSED' else 'SOME FAILED' end as result;
rollback;
