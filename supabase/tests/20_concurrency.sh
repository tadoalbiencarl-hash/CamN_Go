#!/usr/bin/env bash
# Concurrency tests: several REAL database sessions at once (committed data, no mocks), LOCAL PostgreSQL + auth stub only.
# Usage: bash 20_concurrency.sh <database>   (database must already contain 00_supabase_stub.sql + the migration)
set -uo pipefail
DB="${1:?database name}"; Q="psql -X -q -At -d $DB"; FAIL=0; PASS=0
ok() { echo "  PASS  $1"; PASS=$((PASS+1)); }; bad() { echo "  FAIL  $1  ($2)"; FAIL=$((FAIL+1)); }
A='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb1'
$Q -v ON_ERROR_STOP=1 <<SQL >/dev/null
insert into auth.users (id, email) values ('$A', 'cc-admin@example.test');
insert into public.admins (user_id, display_name, role) values ('$A', 'Concurrency Admin', 'admin');
insert into public.camera_models (id, slug, name, short_rate_centavos, long_rate_centavos) values ('cccccccc-cccc-cccc-cccc-ccccccccccc1', 'cc-model', 'CC Model', 35000, 30000);
insert into public.camera_units (id, unit_code, camera_model_id, serial_number) select ('dddddddd-dddd-dddd-dddd-ddddddddddd' || n)::uuid, 'CAM-10' || n, 'cccccccc-cccc-cccc-cccc-ccccccccccc1', 'CC-SN-' || n from generate_series(1, 9) n;
insert into public.customers (id, full_name, phone) values ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee1', 'Concurrent Sample', '0900-000-0500');
insert into public.applications (id, customer_id, camera_model_id, pickup_date, return_date)
  select ('ffffffff-ffff-ffff-ffff-ffffffffff' || lpad(n::text, 2, '0'))::uuid, 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee1', 'cccccccc-cccc-cccc-cccc-ccccccccccc1', '2099-05-01', '2099-05-02' from generate_series(1, 29) n;
select set_config('request.jwt.claim.sub', '$A', false);
update public.applications set status = 'under_review';
update public.applications set status = 'approved', id_status = 'verified';
-- reservations that already exist (trusted setup): app27 on unit7, app28 on unit1, app29 on unit2
insert into public.reservations (application_id, customer_id, unit_id, start_date, end_date, date_change_reason, quoted_days, quoted_daily_rate_centavos, quoted_total_centavos) values
  ('ffffffff-ffff-ffff-ffff-ffffffffff27','eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee1','dddddddd-dddd-dddd-dddd-ddddddddddd7','2099-10-01','2099-10-02','setup data',0,0,0),
  ('ffffffff-ffff-ffff-ffff-ffffffffff28','eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee1','dddddddd-dddd-dddd-dddd-ddddddddddd1','2099-10-05','2099-10-06','setup data',0,0,0),
  ('ffffffff-ffff-ffff-ffff-ffffffffff29','eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee1','dddddddd-dddd-dddd-dddd-ddddddddddd2','2099-10-05','2099-10-06','setup data',0,0,0);
-- applicants waiting for approval (no customer record yet)
insert into public.applications (id, applicant_name, applicant_phone, applicant_email, camera_model_id, pickup_date, return_date, source) values
  ('ffffffff-ffff-ffff-ffff-ffffffffff30','Same Person','0900-000-7001','same@example.test','cccccccc-cccc-cccc-cccc-ccccccccccc1','2099-05-01','2099-05-02','customer_web'),
  ('ffffffff-ffff-ffff-ffff-ffffffffff31','Same Person','+639000007001','SAME@example.test','cccccccc-cccc-cccc-cccc-ccccccccccc1','2099-06-01','2099-06-02','customer_web'),
  ('ffffffff-ffff-ffff-ffff-ffffffffff32','Solo Person','0900-000-7002',null,'cccccccc-cccc-cccc-cccc-ccccccccccc1','2099-05-01','2099-05-02','customer_web');
update public.applications set status = 'under_review' where applicant_phone is not null;
create schema c;
grant usage on schema c to public;
create function c.go(stmt text) returns text language plpgsql as \$f\$      -- run a statement as the signed-in admin; 'ok' or SQLSTATE
begin
  perform set_config('request.jwt.claim.sub', '$A', true); set local role authenticated; execute stmt; reset role; return 'ok';
exception when others then reset role; return sqlstate;
end \$f\$;
create function c.ins(app int, unit int, s date, e date) returns text language sql as \$f\$
  select c.go(format('insert into public.reservations (application_id, unit_id, start_date, end_date, date_change_reason) values (%L, %L, %L, %L, %L)',
    ('ffffffff-ffff-ffff-ffff-ffffffffff' || lpad(app::text, 2, '0')), ('dddddddd-dddd-dddd-dddd-ddddddddddd' || unit), s, e, 'agreed with customer')) \$f\$;
create function c.maint(unit int) returns text language sql as \$f\$
  select c.go(format('update public.camera_units set status = %L where id = %L', 'under_maintenance', 'dddddddd-dddd-dddd-dddd-ddddddddddd' || unit)) \$f\$;
create function c.move(app int, unit int) returns text language sql as \$f\$
  select c.go(format('update public.reservations set unit_id = %L where application_id = %L', 'dddddddd-dddd-dddd-dddd-ddddddddddd' || unit, 'ffffffff-ffff-ffff-ffff-ffffffffff' || lpad(app::text, 2, '0'))) \$f\$;
create function c.approve(appid text) returns text language plpgsql as \$f\$
declare v uuid;
begin
  perform set_config('request.jwt.claim.sub', '$A', true); set local role authenticated;
  select public.approve_application(appid::uuid, true, 'checked') into v; reset role; return v::text;
exception when others then reset role; return sqlstate;
end \$f\$;
SQL
now() { date +%s.%N; }
hold() { $Q <<SQL
begin; select set_config('request.jwt.claim.sub','$A',true); set local role authenticated;
$1
select pg_sleep(3); $2
SQL
}
elapsed_gt() { [ "$(echo "$2 - $1 > 1.5" | bc)" = 1 ]; }
INV="select count(*) from public.camera_units u where u.status in ('under_maintenance','damaged','retired') and exists (select 1 from public.reservations r where r.unit_id = u.id and r.status in ('pending','confirmed'))"

echo "Scenario 1: B overlaps A's UNCOMMITTED booking -> B waits, then is refused after A commits"
( hold "insert into public.reservations (application_id, unit_id, start_date, end_date, date_change_reason) values ('ffffffff-ffff-ffff-ffff-ffffffffff01','dddddddd-dddd-dddd-dddd-ddddddddddd1','2099-03-10','2099-03-12','agreed with customer');" "commit;" ) &
sleep 1; t0=$(now); R=$($Q -c "select c.ins(2, 1, '2099-03-12', '2099-03-14')"); t1=$(now); wait
[ "$R" = "23P01" ] && ok "B refused with 23P01 (exclusion_violation)" || bad "B result" "$R"
elapsed_gt $t0 $t1 && ok "B had to wait for A" || bad "B did not wait" "-"

echo "Scenario 2: A rolls back -> the waiting B is then allowed"
( hold "insert into public.reservations (application_id, unit_id, start_date, end_date, date_change_reason) values ('ffffffff-ffff-ffff-ffff-ffffffffff03','dddddddd-dddd-dddd-dddd-ddddddddddd3','2099-04-10','2099-04-12','agreed with customer');" "rollback;" ) &
sleep 1; t0=$(now); R=$($Q -c "select c.ins(4, 3, '2099-04-11', '2099-04-13')"); t1=$(now); wait
[ "$R" = "ok" ] && ok "B succeeded after A rolled back" || bad "B result" "$R"
elapsed_gt $t0 $t1 && ok "B waited for A's outcome" || bad "B did not wait" "-"

echo "Scenario 3: 10 simultaneous sessions fight for the SAME unit and dates -> exactly one wins"
for i in $(seq 5 14); do ( $Q -c "select c.ins($i, 4, '2099-08-01', '2099-08-03')" > /tmp/cc_$i.out ) & done; wait
OKS=$(cat /tmp/cc_{5..14}.out | grep -c '^ok$'); CLASH=$(cat /tmp/cc_{5..14}.out | grep -c '^23P01$')
[ "$OKS" = 1 ] && ok "exactly 1 booking succeeded" || bad "successes" "$OKS"
[ "$CLASH" = 9 ] && ok "the other 9 were refused with 23P01" || bad "clashes" "$CLASH"
rm -f /tmp/cc_*.out

echo "Scenario 4: 10 sessions book DIFFERENT adjacent days of one unit -> all succeed"
for i in $(seq 15 24); do d=$(printf '2099-09-%02d' $((i-14))); ( $Q -c "select c.ins($i, 5, '$d', '$d')" > /tmp/cc_$i.out ) & done; wait
OKS=$(cat /tmp/cc_{15..24}.out | grep -c '^ok$'); [ "$OKS" = 10 ] && ok "all 10 adjacent single-day bookings succeeded" || bad "successes" "$OKS"
rm -f /tmp/cc_*.out

echo "Scenario 5: updated_at changes across real transactions"
$Q -c "update customers set notes='x' where phone='0900-000-0500'" >/dev/null
[ "$($Q -c "select updated_at > created_at from customers where phone='0900-000-0500'")" = t ] && ok "updated_at moved forward" || bad "updated_at" "-"

echo "Scenario 6 (F1, order 1): maintenance starts FIRST, a reservation for that unit arrives meanwhile"
( hold "update public.camera_units set status = 'under_maintenance' where id = 'dddddddd-dddd-dddd-dddd-ddddddddddd6';" "commit;" ) &
sleep 1; t0=$(now); R=$($Q -c "select c.ins(25, 6, '2099-11-01', '2099-11-02')"); t1=$(now); wait
[ "$R" = "23514" ] && ok "reservation refused (unit went out of service)" || bad "reservation result" "$R"
elapsed_gt $t0 $t1 && ok "the reservation waited for the maintenance transaction" || bad "no wait" "-"
[ "$($Q -c "select count(*) from public.reservations where unit_id='dddddddd-dddd-dddd-dddd-ddddddddddd6'")" = 0 ] && ok "no reservation exists on the unit in maintenance" || bad "reservation slipped in" "-"

echo "Scenario 7 (F1, order 2): a reservation starts FIRST, maintenance for that unit arrives meanwhile"
( hold "insert into public.reservations (application_id, unit_id, start_date, end_date, date_change_reason) values ('ffffffff-ffff-ffff-ffff-ffffffffff26','dddddddd-dddd-dddd-dddd-ddddddddddd8','2099-11-05','2099-11-06','agreed with customer');" "commit;" ) &
sleep 1; t0=$(now); R=$($Q -c "select c.maint(8)"); t1=$(now); wait
[ "$R" = "23514" ] && ok "maintenance refused (a reservation now exists)" || bad "maintenance result" "$R"
elapsed_gt $t0 $t1 && ok "maintenance waited for the reservation transaction" || bad "no wait" "-"
[ "$($Q -c "select status from public.camera_units where id='dddddddd-dddd-dddd-dddd-ddddddddddd8'")" = available ] && ok "unit stayed available" || bad "unit status" "-"

echo "Scenario 8: reservation CONFIRMATION in flight, maintenance arrives meanwhile"
( hold "update public.reservations set status = 'confirmed' where application_id = 'ffffffff-ffff-ffff-ffff-ffffffffff27';" "commit;" ) &
sleep 1; t0=$(now); R=$($Q -c "select c.maint(7)"); t1=$(now); wait
[ "$R" = "23514" ] && ok "maintenance refused against the confirmed reservation" || bad "maintenance result" "$R"
elapsed_gt $t0 $t1 && ok "maintenance waited for the confirmation" || bad "no wait" "-"

echo "Scenario 9a: a reservation is MOVED to unit 9 while maintenance on unit 9 starts first"
( hold "update public.camera_units set status = 'under_maintenance' where id = 'dddddddd-dddd-dddd-dddd-ddddddddddd9';" "commit;" ) &
sleep 1; t0=$(now); R=$($Q -c "select c.move(29, 9)"); t1=$(now); wait
[ "$R" = "23514" ] && ok "the move was refused (unit 9 out of service)" || bad "move result" "$R"
elapsed_gt $t0 $t1 && ok "the move waited for the maintenance transaction" || bad "no wait" "-"

echo "Scenario 9b: a reservation is MOVED to unit 3 first, maintenance on unit 3 arrives meanwhile"
( hold "update public.reservations set unit_id = 'dddddddd-dddd-dddd-dddd-ddddddddddd3' where application_id = 'ffffffff-ffff-ffff-ffff-ffffffffff28';" "commit;" ) &
sleep 1; t0=$(now); R=$($Q -c "select c.maint(3)"); t1=$(now); wait
[ "$R" = "23514" ] && ok "maintenance refused (the moved reservation is now on unit 3)" || bad "maintenance result" "$R"
elapsed_gt $t0 $t1 && ok "maintenance waited for the move" || bad "no wait" "-"

echo "Invariant after all races"
[ "$($Q -c "$INV")" = 0 ] && ok "no out-of-service unit holds a pending/confirmed reservation" || bad "invariant violated" "$($Q -c "$INV")"

echo "Scenario 10: two applications by the SAME new person are approved at the same moment"
( $Q -c "select c.approve('ffffffff-ffff-ffff-ffff-ffffffffff30')" > /tmp/cc_a.out ) & ( $Q -c "select c.approve('ffffffff-ffff-ffff-ffff-ffffffffff31')" > /tmp/cc_b.out ) & wait
A1=$(cat /tmp/cc_a.out); B1=$(cat /tmp/cc_b.out)
[ "$A1" = "$B1" ] && [ ${#A1} = 36 ] && ok "both approvals succeeded and returned the SAME customer id" || bad "results" "$A1 / $B1"
[ "$($Q -c "select count(*) from public.customers where phone_normalized = '09000007001'")" = 1 ] && ok "exactly one customer record exists for that person" || bad "customer count" "-"
[ "$($Q -c "select count(*) from public.applications where id in ('ffffffff-ffff-ffff-ffff-ffffffffff30','ffffffff-ffff-ffff-ffff-ffffffffff31') and status='approved' and customer_id='$A1'")" = 2 ] && ok "both applications are approved and linked to it" || bad "links" "-"
rm -f /tmp/cc_*.out

echo "Scenario 11: the SAME application is approved by two sessions at once"
for i in 1 2; do ( $Q -c "select c.approve('ffffffff-ffff-ffff-ffff-ffffffffff32')" > /tmp/cc_$i.out ) & done; wait
G=$(grep -cE '^[0-9a-f-]{36}$' /tmp/cc_1.out /tmp/cc_2.out | awk -F: '{s+=$2} END {print s}'); E=$(cat /tmp/cc_1.out /tmp/cc_2.out | grep -c '^23514$')
[ "$G" = 1 ] && [ "$E" = 1 ] && ok "one approval succeeded, the other was refused (23514)" || bad "results" "success=$G refused=$E"
[ "$($Q -c "select count(*) from public.customers where phone_normalized = '09000007002'")" = 1 ] && ok "exactly one customer created" || bad "customer count" "-"
rm -f /tmp/cc_*.out
echo; echo "concurrency checks: $PASS passed, $FAIL failed"
exit $FAIL
