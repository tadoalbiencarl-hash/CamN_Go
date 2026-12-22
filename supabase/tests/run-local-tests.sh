#!/usr/bin/env bash
# Runs the S3.2 migration and tests on a LOCAL throwaway PostgreSQL (15+). Never touches Supabase.
# Usage (as a Postgres superuser, e.g. `su postgres -c`):  bash supabase/tests/run-local-tests.sh
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; DB="${DB:-camngo_s32_test}"
psql -q -d postgres -c "drop database if exists $DB" -c "create database $DB"
P="psql -q -v ON_ERROR_STOP=1 -d $DB"
$P -f "$HERE/00_supabase_stub.sql"
$P -f "$HERE"/../migrations/*_s32_database_foundation.sql
echo "== migration applied =="
psql -d "$DB" -v ON_ERROR_STOP=1 -f "$HERE/10_foundation_tests.sql" | tee /tmp/s32_tests.out | sed -n "/FAILURES/,\$p"
grep -q "ALL PASSED" /tmp/s32_tests.out
bash "$HERE/20_concurrency.sh" "$DB"
echo "== S3.2.1 regression tests (service_role, pricing, archived customers) =="
psql -d "$DB" -v ON_ERROR_STOP=1 -f "$HERE/30_s321_regression.sql" | tee /tmp/s321_tests.out | sed -n '/FAILURES/,$p'
grep -q "ALL PASSED" /tmp/s321_tests.out
bash "$HERE/31_s321_concurrency.sh" "$DB"
echo "== re-apply check: the migration must not apply twice =="
if $P -f "$HERE"/../migrations/*_s32_database_foundation.sql >/dev/null 2>&1; then echo "UNEXPECTED: applied twice"; exit 1; else echo "second apply refused (expected)"; fi
psql -q -d postgres -c "drop database $DB"
echo "ALL LOCAL DATABASE TESTS PASSED"
