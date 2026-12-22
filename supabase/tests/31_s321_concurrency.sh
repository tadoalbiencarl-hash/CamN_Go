#!/usr/bin/env bash
# S3.2.1 concurrency tests: REAL simultaneous database sessions (committed data, no mocks). Usage: bash 31_s321_concurrency.sh <database>
# The database must already contain 00_supabase_stub.sql and the migration. Fixtures use their own ids and are never mixed with other tests.
set -uo pipefail
DB="${1:?database name}"; Q="psql -X -q -At -d $DB"; FAIL=0
ok() { echo "  PASS  $1"; }; bad() { echo "  FAIL  $1  ($2)"; FAIL=1; }
ADM=cafe0000-0000-0000-0000-000000000001; MODEL=cafe0000-0000-0000-0000-0000000000a1
$Q -v ON_ERROR_STOP=1 <<SQL >/dev/null
insert into auth.users (id, email) values ('$ADM', 'cc321@example.test');
insert into public.admins (user_id, display_name, role) values ('$ADM', 'Concurrency 321', 'admin');
insert into public.camera_models (id, slug, name, short_rate_centavos, long_rate_centavos) values ('$MODEL', 's321-model', 'S321 Model', 35000, 30000);
insert into public.camera_units (id, unit_code, camera_model_id, serial_number) select ('cafe0000-0000-0000-0000-0000000000b' || n)::uuid, 'CAM-90' || n, '$MODEL', 'S321-SN-' || n from generate_series(1, 4) n;
insert into public.customers (id, full_name, phone) select ('cafe0000-0000-0000-0000-0000000000c' || n)::uuid, 'Race Sample ' || n, '0900-000-070' || n from generate_series(1, 4) n;
-- apps 1,2: under review for customers 1,2 (to approve); apps 3: approved for customer 3 (to reserve); app 4: approved for customer 4 (reservation re-price race)
insert into public.applications (id, customer_id, camera_model_id, pickup_date, return_date) select ('cafe0000-0000-0000-0000-0000000000d' || n)::uuid, ('cafe0000-0000-0000-0000-0000000000c' || n)::uuid, '$MODEL', '2099-05-01', '2099-05-03' from generate_series(1, 4) n;
select set_config('request.jwt.claim.sub', '$ADM', false);
update public.applications set status = 'under_review' where id::text like 'cafe%';
update public.applications set status = 'approved', id_status = 'verified' where id::text like '%d3' or id::text like '%d4';
SQL
as_admin() { echo "begin; set local role authenticated; select set_config('request.jwt.claim.sub', '$ADM', true);"; }
C1="cafe0000-0000-0000-0000-0000000000c1"; C2="cafe0000-0000-0000-0000-0000000000c2"; C3="cafe0000-0000-0000-0000-0000000000c3"
D1="cafe0000-0000-0000-0000-0000000000d1"; D2="cafe0000-0000-0000-0000-0000000000d2"; D3="cafe0000-0000-0000-0000-0000000000d3"; D4="cafe0000-0000-0000-0000-0000000000d4"

echo "Scenario 1: an UNCOMMITTED archive of the customer, then an approval -> the approval must wait, then be refused"
( $Q -c "begin; update public.customers set archived_at = now() where id = '$C1'; select pg_sleep(3); commit;" >/dev/null 2>&1 ) & sleep 1
S=$(date +%s); R=$($Q -c "$(as_admin) select public.approve_application('$D1', true); commit;" 2>&1 | grep -i error | head -1); E=$(( $(date +%s) - S )); wait
[[ "$R" == *archived* ]] && ok "approval refused (customer archived)" || bad "approval not refused" "$R"
[ "$E" -ge 1 ] && ok "approval waited for the archive to finish (${E}s)" || bad "approval did not wait" "${E}s"
[ "$($Q -c "select status from public.applications where id='$D1'")" = "under_review" ] && ok "application stayed under review" || bad "application status changed" ""

echo "Scenario 2: an approval in flight, then an archive of the same customer -> archive waits, approval stands"
( $Q -c "$(as_admin) select public.approve_application('$D2', true); select pg_sleep(3); commit;" >/dev/null 2>&1 ) & sleep 1
S=$(date +%s); $Q -c "update public.customers set archived_at = now() where id = '$C2';" >/dev/null 2>&1; E=$(( $(date +%s) - S )); wait
[ "$E" -ge 1 ] && ok "archive waited for the approval to finish (${E}s)" || bad "archive did not wait" "${E}s"
[ "$($Q -c "select status from public.applications where id='$D2'")" = "approved" ] && ok "approval stands" || bad "approval lost" ""

echo "Scenario 3: an UNCOMMITTED archive, then a new reservation for that customer -> reservation waits, then is refused"
( $Q -c "begin; update public.customers set archived_at = now() where id = '$C3'; select pg_sleep(3); commit;" >/dev/null 2>&1 ) & sleep 1
S=$(date +%s); R=$($Q -c "$(as_admin) insert into public.reservations (application_id, unit_id, start_date, end_date) values ('$D3', 'cafe0000-0000-0000-0000-0000000000b1', '2099-05-01', '2099-05-03'); commit;" 2>&1 | grep -i error | head -1); E=$(( $(date +%s) - S )); wait
[[ "$R" == *archived* ]] && ok "reservation refused (customer archived)" || bad "reservation not refused" "$R"
[ "$E" -ge 1 ] && ok "reservation waited for the archive (${E}s)" || bad "reservation did not wait" "${E}s"
[ "$($Q -c "select count(*) from public.reservations where application_id='$D3'")" = "0" ] && ok "no reservation was stored" || bad "reservation stored" ""

echo "Scenario 4: two sessions change the SAME pending reservation at once (A confirms + moves dates, B moves the dates differently)"
$Q -c "$(as_admin) insert into public.reservations (application_id, unit_id, start_date, end_date) values ('$D4', 'cafe0000-0000-0000-0000-0000000000b2', '2099-05-01', '2099-05-03'); commit;" >/dev/null 2>&1
( $Q -c "$(as_admin) update public.reservations set status = 'confirmed', end_date = '2099-05-04', date_change_reason = 'session A moved it' where application_id = '$D4'; select pg_sleep(3); commit;" >/dev/null 2>&1 ) & sleep 1
R=$($Q -c "$(as_admin) update public.reservations set end_date = '2099-05-09', date_change_reason = 'session B moved it' where application_id = '$D4'; commit;" 2>&1 | grep -i error | head -1); wait
[[ "$R" == *"Only pending"* ]] && ok "B refused: after A's commit the reservation is confirmed and frozen" || bad "B was not refused" "$R"
[ "$($Q -c "select status||'/'||end_date||'/'||quoted_days||'/'||quoted_total_centavos from public.reservations where application_id='$D4'")" = "confirmed/2099-05-04/4/120000" ] && ok "final record = A's dates, 4 days re-priced at the long rate (120000)" || bad "unexpected final record" "$($Q -c "select status||'/'||end_date||'/'||quoted_days||'/'||quoted_total_centavos from public.reservations where application_id='$D4'")"
[ $FAIL -eq 0 ] && echo "S3.2.1 CONCURRENCY TESTS PASSED" || { echo "S3.2.1 CONCURRENCY TESTS FAILED"; exit 1; }
