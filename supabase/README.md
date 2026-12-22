# Supabase database (S3.2 FINAL)

One migration: `migrations/20261221000000_s32_database_foundation.sql`. Tables: `admins`, `customers`, `camera_models`, `camera_units`,
`applications`, `reservations`, `lifecycle_transitions` (reference data) + the function `approve_application()`. It inserts **no business
records** and contains **no keys or passwords**. Nothing in the website or admin app uses it yet. It has been executed only on a local
PostgreSQL 16 with a stand-in for Supabase's `auth` schema and roles. **It has not been applied to a real Supabase project.**

## Install (owner, once, in the Supabase dashboard of CamN-Go-Rentals)
1. **Back up first** (a new project is empty, so this is only a habit). Do not run this migration twice: the second run is refused by design.
2. **Auth > Sign In / Providers:** turn **off** "Allow new users to sign up". (A stranger who signs up still gets no data, but there is no reason to allow it.)
3. **SQL Editor > New query:** paste the whole migration file, **Run**. It is one transaction: all of it applies or none of it.
   Never paste `supabase/tests/00_supabase_stub.sql` into Supabase.
4. **Auth > Users > Add user:** create the two administrator accounts (strong, unique passwords).
5. **Make them administrators** (SQL Editor, as project owner; replace the placeholders with the ids shown in Auth > Users):
   ```sql
   insert into public.admins (user_id, display_name, role) values
     ('<ADMIN-1-USER-UUID>', 'Admin 1', 'owner'),
     ('<ADMIN-2-USER-UUID>', 'Admin 2', 'admin');
   ```
   This is the **only** way to create an administrator. Nobody can do it through the API.
6. **Enter the business configuration** (SQL Editor, as owner). Rates are data, not code, and are PROVISIONAL (the business owner decides the final values):
   ```sql
   insert into public.camera_models (slug, name, short_rate_centavos, long_rate_centavos, long_from_days)
   values ('canon-sx740', 'Canon SX740', 35000, 30000, 4);   -- PHP 350/day for 1-3 days; PHP 300/day for every day from day 4
   ```
   Change a rate later with a normal `update`; existing reservations keep the price they were quoted.

## Post-installation verification checklist (Supabase dashboard / SQL editor)
- [ ] **Database > Tables:** all 7 public tables show **RLS enabled**. **Advisors > Security** reports no "RLS disabled" and no exposed-table warnings.
- [ ] `select count(*) from public.lifecycle_transitions;` returns **31**.
- [ ] `select proname, prosecdef, proconfig from pg_proc p join pg_namespace n on n.oid=p.pronamespace where nspname='public';` shows every function with `search_path=""`.
- [ ] `select grantee, privilege_type, table_name from information_schema.role_table_grants where table_schema='public' and grantee in ('anon','authenticated') order by 3,1;` lists **no** `anon` rows and **no** `DELETE`/`TRUNCATE`.
- [ ] `select routine_name, grantee from information_schema.routine_privileges where routine_schema='public' and grantee in ('anon','authenticated','PUBLIC','service_role');` shows only `is_admin` and `approve_application` for `authenticated`.
- [ ] **Anonymous check:** with the project URL and the public (anon) key, a REST request such as `GET /rest/v1/customers` returns **401/403 "permission denied"**, never data (try every table).
- [ ] **Stranger check:** sign up/sign in a throwaway user that is not in `admins`: every table returns **0 rows** and inserts fail.
- [ ] **Admin check:** an administrator can read and insert customers/units/applications/reservations; an attempt to `insert`/`update` on `public.admins` through the API fails.
- [ ] Extension `btree_gist` is installed (Database > Extensions) and `\d public.reservations` shows the `reservations_no_double_booking` exclusion constraint.
- [ ] Re-read **Remaining risks** in `S32-FINAL-REPORT.md`.

## Who can do what
| Caller | Access |
|---|---|
| Not signed in (`anon`) | Nothing: no grants, no policies, cannot call functions. |
| Signed in but not an active admin | Nothing visible, nothing writable (RLS), cannot approve. |
| Active admin | Read everything listed above; create/edit customers, models, units, applications, reservations; approve via `approve_application()` only. **Never delete.** Cannot touch `admins`. Cannot set prices, reviewers, customers on reservations, or protected statuses. |
| Service role (future server functions only) | Bypasses RLS, but **triggers still apply**: no deletes, no protected lifecycle changes, no price/reviewer overrides. Holds no function grants. Its key must never be in a browser or in Git. |

## Rules enforced by the database
- **Customer on approval:** an application needs no customer record. `approve_application(app, id_verified, note, customer_id?)` (admins only) locks the application, normalises phone/email, **matches** an existing customer (never overwriting it) or **creates** one, and approves, all in one transaction. A phone/email that disagrees with a stored customer, or an archived match, raises `CG001` and changes nothing: an administrator resolves it by choosing the customer explicitly (`customer_id`) or correcting the data. Rejected applicants never become customers. Approved applications always have a linked customer.
- **Pricing:** the database computes `quoted_days/rate/total` from the camera model's rates (inclusive day counting; the long rate applies to every day from `long_from_days`). Clients cannot write these columns. A pending reservation is re-priced when its dates or unit change; a confirmed one is frozen.
- **Dates:** a reservation may differ from the application's dates only with a recorded reason (5+ characters; a changed date needs a *new* reason). The application's original dates never change. New bookings/applications cannot start before today in **Asia/Manila**; historical records and trusted owner imports are unaffected.
- **Double booking:** inclusive-date exclusion constraint per unit (concurrency-safe). Unit row locks make "take out of service", "change model", "move" and "confirm" serialise correctly against new bookings in either order.
- **Camera model consistency:** a reservation's unit must be the model the application asked for; a unit with live bookings cannot change model.
- **Protected lifecycle:** `reserved`/`rented`, reservation conversion to a rental, and inspection release are refused for administrators and the service role. They are released only by trusted owner-run workflows (Stage 4). Approval only via `approve_application()`.
- **Review attribution:** `reviewed_by`/`reviewed_at` are stamped from the signed-in user; clients cannot write them. Rejected and needs-info decisions need a note of 5+ characters (provisional).
- Records are never hard-deleted; money is whole centavos.

## Administrators: deactivate, never delete
To remove someone's access: `update public.admins set is_active = false where user_id = '<uuid>';`. Do **not** delete the admin row or the Auth user: the foreign keys are RESTRICT so review history stays attributable. Reactivate with `is_active = true`.

## Future requirements (documented, not implemented)
- **MFA:** enrol TOTP for both administrators, then require it in policies, e.g. replace `(select public.is_admin())` with `(select public.is_admin()) and (select auth.jwt() ->> 'aal') = 'aal2'`. Test with a spare account before enforcing so you cannot lock yourself out.
- **Public intake (customer website):** never give the website direct table access. Add a server-side function (Edge Function or `security definer` RPC) that: accepts only the application fields; validates and length-limits every value; rate-limits per IP/phone and adds bot protection (CAPTCHA); inserts `status='submitted'`, `source='customer_web'` with the `applicant_*` snapshot and **no** customer record; returns no personal data. ID images go to a private storage bucket with signed URLs, never public. The website uses only the public (anon) key; the service key lives only on the server.
- **Separate deployments** (website vs admin) share one database safely because all access is decided by RLS and the rules above, not by which site calls it. Keep the admin site's sign-in separate and never expose it in the public site's code.
- **Each future migration** must repeat the explicit revoke/grant pattern in section 11 of the migration (Supabase auto-grants new objects).

## Tests (local PostgreSQL 15+ only, never on Supabase)
- `node --test`: includes `tests/db-migration.test.js` (static checks of the SQL, incl. SQL vs JavaScript lifecycle consistency) and `tests/admin-s32fix.test.js`. The UI tests need `npm i --no-save jsdom`, otherwise they are skipped.
- `bash supabase/tests/run-local-tests.sh` as a PostgreSQL superuser (e.g. `su postgres -c`): scratch database, auth stand-in, migration, `10_foundation_tests.sql` (executed assertions) and `20_concurrency.sh` (real simultaneous sessions); then drops the database.
- **Not covered:** the real Supabase `auth` schema, PostgREST/JWT handling, Supabase's own default privileges and advisors, and every user-interface integration.

## S3.2.1 corrections (before the first apply)
- **service_role is least-privilege.** It can read every table and insert/update the five business tables. It can NOT delete, truncate, reference, add triggers, or write `admins` / `lifecycle_transitions` (so a leaked server key cannot make anyone an administrator or loosen a lifecycle rule). Default grants for **new** tables, sequences and functions are revoked from `anon`, `authenticated` and `service_role`: every future migration must grant explicitly. Objects created by other roles (for example `supabase_admin`) can still receive Supabase's defaults, so keep running the grant checklist above after each migration.
- **TRUNCATE is blocked** on all tables by a statement trigger, even for the table owner. Disposable test databases only: `alter table <t> disable trigger <t>_no_truncate`.
- **Pricing:** whenever a pending reservation's unit or dates change, it is re-priced from the current price list, even if the same update also confirms it. A plain confirmation keeps the agreed snapshot.
- **Archived customers:** `approve_application` (every path) and new reservations refuse an archived customer. The check locks the customer row, so a simultaneous archive cannot slip through.
- Tests: `supabase/tests/30_s321_regression.sql` and `31_s321_concurrency.sh` (run by `run-local-tests.sh`).
