-- =====================================================================================================================
-- Cam & Go Rentals - S3.2 database foundation (initial migration, FINAL revision)
-- Target: Supabase (PostgreSQL 15+). Review before applying. Contains NO business records and NO secrets.
--
-- Scope: admins (identity + authorization), customers, camera_models, camera_units, applications, reservations,
--        lifecycle_transitions (reference data), approve_application() (the only way to approve), triggers, indexes,
--        Row Level Security and explicit grants.
-- Not in scope (later migrations): rentals, extensions, payments, charges, returns/inspections, ID files, audit_log,
--        the customer-website submission endpoint.
--
-- Conventions (docs/DATABASE-PLAN.md): money = integer centavos; rental dates = plain `date`, counted INCLUSIVELY
-- (pickup day is Day 1; bookings that share any day overlap); business records are never hard-deleted.
-- Business policy values (daily rates, thresholds) live in DATA (camera_models), not in code. They are PROVISIONAL: the
-- business owner decides the final values, and changing them never rewrites an existing reservation's price.
-- "Trusted context" = code running as the database owner (this migration's SECURITY DEFINER functions, or the owner in the
-- SQL editor). anon, authenticated and service_role are NOT trusted for lifecycle-protected changes.
-- =====================================================================================================================

begin;

create schema if not exists extensions;
create extension if not exists btree_gist with schema extensions;   -- lets one exclusion constraint combine "unit =" with "dates overlap"

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Generic helper triggers
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.set_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

create or replace function public.prevent_delete() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'Records in % are never deleted. Use a status or archived_at instead.', tg_table_name using errcode = 'restrict_violation';
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Administrator identity and authorization
--    Authorization lives ONLY in this table (never in user-editable metadata). Ordinary users can neither insert nor update
--    it (no grants, no policies). Administrators are DEACTIVATED (is_active = false), never deleted: the foreign key to
--    auth.users is RESTRICT and reviewer references keep history.
-- ---------------------------------------------------------------------------------------------------------------------
create table public.admins (
  user_id      uuid primary key references auth.users (id) on delete restrict,
  display_name text not null check (char_length(btrim(display_name)) between 2 and 80),
  role         text not null default 'admin' check (role in ('owner', 'admin')),
  is_active    boolean not null default true,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
comment on table public.admins is 'The business administrators. A signed-in user is an admin only if an active row exists here. Deactivate, never delete.';

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admins a where a.user_id = auth.uid() and a.is_active);
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Reference data: allowed status changes (mirrors shared/internal/lifecycles.js and docs/LIFECYCLES.md)
--    manual = true  : a signed-in administrator may make this change directly.
--    manual = false : only a trusted workflow may (approve_application() now; rental/handover/inspection functions in Stage 4).
--    guard          : a condition the database cannot verify yet; the trusted workflow must also open `camngo.allow_guarded`.
-- ---------------------------------------------------------------------------------------------------------------------
create table public.lifecycle_transitions (
  entity      text not null check (entity in ('application', 'reservation', 'rental', 'unit')),
  from_status text not null,
  to_status   text not null,
  guard       text,
  manual      boolean not null,
  primary key (entity, from_status, to_status)
);
insert into public.lifecycle_transitions (entity, from_status, to_status, guard, manual) values
  ('application', 'submitted',    'under_review', null, true),
  ('application', 'under_review', 'approved',     null, false),
  ('application', 'under_review', 'rejected',     null, true),
  ('application', 'under_review', 'needs_info',   null, true),
  ('application', 'needs_info',   'under_review', null, true),
  ('application', 'needs_info',   'rejected',     null, true),
  ('reservation', 'pending',      'confirmed',    null, true),
  ('reservation', 'pending',      'cancelled',    null, true),
  ('reservation', 'confirmed',    'converted_to_rental', 'payment_confirmed_and_handover', false),
  ('reservation', 'confirmed',    'cancelled',    null, true),
  ('reservation', 'confirmed',    'no_show',      null, true),
  ('rental',      'active',       'returned',     null, false),
  ('rental',      'active',       'disputed',     null, false),
  ('rental',      'returned',     'closed',       'inspection_complete_and_balance_settled', false),
  ('rental',      'returned',     'disputed',     null, false),
  ('rental',      'disputed',     'closed',       'resolution_noted', false),
  ('unit',        'available',    'reserved',     null, false),
  ('unit',        'available',    'under_maintenance', null, true),
  ('unit',        'available',    'damaged',      null, true),
  ('unit',        'available',    'retired',      null, true),
  ('unit',        'reserved',     'available',    null, false),
  ('unit',        'reserved',     'rented',       'payment_confirmed_and_handover', false),
  ('unit',        'rented',       'returned_inspection_pending', null, false),
  ('unit',        'returned_inspection_pending', 'available', 'inspection_complete', false),
  ('unit',        'returned_inspection_pending', 'under_maintenance', null, true),
  ('unit',        'returned_inspection_pending', 'damaged', null, true),
  ('unit',        'under_maintenance', 'available', null, true),
  ('unit',        'under_maintenance', 'damaged',   null, true),
  ('unit',        'under_maintenance', 'retired',   null, true),
  ('unit',        'damaged',      'under_maintenance', null, true),
  ('unit',        'damaged',      'retired',      null, true);

-- SECURITY INVOKER on purpose: current_user is then the real caller, so signed-in users and the service role can never make
-- a non-manual or guarded change, while this migration's definer functions (running as the owner) can.
create or replace function public.enforce_status_transition() returns trigger
language plpgsql set search_path = '' as $$
declare
  ent text := tg_argv[0];
  initial text := tg_argv[1];
  g text;
  m boolean;
  trusted boolean := current_user not in ('anon', 'authenticated', 'service_role');
begin
  if tg_op = 'INSERT' then
    if new.status <> initial then
      raise exception '% must start as "%", not "%".', ent, initial, new.status using errcode = 'check_violation';
    end if;
    return new;
  end if;
  if new.status is not distinct from old.status then return new; end if;
  select t.guard, t.manual into g, m from public.lifecycle_transitions t where t.entity = ent and t.from_status = old.status and t.to_status = new.status;
  if not found then
    raise exception 'A % cannot change from "%" to "%".', ent, old.status, new.status using errcode = 'check_violation';
  end if;
  if not m and not trusted then
    raise exception 'A % cannot be changed from "%" to "%" directly; this happens through its own workflow.', ent, old.status, new.status using errcode = 'check_violation';
  end if;
  if g is not null and not (trusted and coalesce(current_setting('camngo.allow_guarded', true), '') = 'on') then
    raise exception 'Changing a % from "%" to "%" needs: %.', ent, old.status, new.status, g using errcode = 'check_violation';
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Customers
-- ---------------------------------------------------------------------------------------------------------------------
create table public.customers (
  id               uuid primary key default gen_random_uuid(),
  customer_no      bigint generated always as identity unique,
  full_name        text not null check (char_length(btrim(full_name)) between 2 and 80),
  phone            text not null,
  phone_normalized text generated always as (regexp_replace(regexp_replace(phone, '[\s-]', '', 'g'), '^\+63', '0')) stored,
  email            text check (email is null or (char_length(email) <= 120 and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  address          text check (char_length(address) <= 200),
  notes            text check (char_length(notes) <= 500),
  flagged          boolean not null default false,
  archived_at      timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint customers_phone_ph_mobile check (phone_normalized ~ '^09[0-9]{9}$')
);
create unique index customers_phone_uidx on public.customers (phone_normalized);
create unique index customers_email_uidx on public.customers (lower(btrim(email))) where email is not null;
comment on table public.customers is 'Personal data. ID numbers and ID images must never be stored here.';

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Camera models (rates = adjustable business configuration) and individual units
-- ---------------------------------------------------------------------------------------------------------------------
create table public.camera_models (
  id              uuid primary key default gen_random_uuid(),
  slug            text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name            text not null unique check (char_length(btrim(name)) between 2 and 80),
  description     text check (char_length(description) <= 500),
  short_rate_centavos bigint not null check (short_rate_centavos >= 0),   -- per day while days < long_from_days
  long_rate_centavos  bigint not null check (long_rate_centavos >= 0),    -- per day, for EVERY day, once days >= long_from_days
  long_from_days      integer not null default 4 check (long_from_days >= 2),
  is_active       boolean not null default true,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
comment on column public.camera_models.short_rate_centavos is 'Current provisional list price (35000 = PHP 350.00). A reservation copies the price it quoted; later changes never rewrite it.';

create table public.camera_units (
  id              uuid primary key default gen_random_uuid(),
  unit_code       text not null unique check (unit_code ~ '^[A-Z]{2,5}-[0-9]{3,}$'),
  camera_model_id uuid not null references public.camera_models (id) on delete restrict,
  serial_number   text not null check (char_length(btrim(serial_number)) between 2 and 40),
  status          text not null default 'available' check (status in
                    ('available', 'reserved', 'rented', 'returned_inspection_pending', 'under_maintenance', 'damaged', 'retired')),
  condition_notes text check (char_length(condition_notes) <= 200),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create unique index camera_units_serial_uidx on public.camera_units (lower(serial_number));
create index camera_units_model_idx on public.camera_units (camera_model_id);
create index camera_units_status_idx on public.camera_units (status);

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Applications. A customer record is NOT required to apply: the applicant is held as a snapshot and a customer is created or
--    matched atomically when an administrator approves (approve_application below).
-- ---------------------------------------------------------------------------------------------------------------------
create table public.applications (
  id              uuid primary key default gen_random_uuid(),
  application_no  bigint generated always as identity unique,
  customer_id     uuid references public.customers (id) on delete restrict,        -- null until approval (or set on an admin-made application)
  applicant_name  text check (char_length(btrim(applicant_name)) between 2 and 80),
  applicant_phone text,
  applicant_phone_normalized text generated always as (regexp_replace(regexp_replace(applicant_phone, '[\s-]', '', 'g'), '^\+63', '0')) stored,
  applicant_email text check (applicant_email is null or (char_length(applicant_email) <= 120 and applicant_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  applicant_email_normalized text generated always as (lower(btrim(applicant_email))) stored,
  applicant_address text check (char_length(applicant_address) <= 200),
  camera_model_id uuid not null references public.camera_models (id) on delete restrict,
  pickup_date     date not null,                    -- the ORIGINAL request; a reservation may differ (with a reason) but these never change
  return_date     date not null,
  id_type         text check (char_length(id_type) <= 40),            -- the TYPE only, never an ID number or image
  status          text not null default 'submitted' check (status in ('submitted', 'under_review', 'approved', 'rejected', 'needs_info')),
  id_status       text not null default 'awaiting_review' check (id_status in ('awaiting_review', 'verified', 'more_info')),
  source          text not null default 'admin_manual' check (source in ('admin_manual', 'customer_web')),
  notes           text check (char_length(notes) <= 500),
  decision_note   text check (char_length(decision_note) <= 500),
  reviewed_by     uuid references public.admins (user_id) on delete restrict,       -- set ONLY by trusted database logic
  reviewed_at     timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint applications_dates_ok check (return_date >= pickup_date),
  constraint applications_identity_present check (customer_id is not null or (applicant_name is not null and applicant_phone is not null)),
  constraint applications_applicant_phone_ph check (applicant_phone is null or applicant_phone_normalized ~ '^09[0-9]{9}$'),
  constraint applications_approved_has_customer check (status <> 'approved' or customer_id is not null),
  constraint applications_decision_has_reviewer check (status not in ('approved', 'rejected') or (reviewed_by is not null and reviewed_at is not null)),
  constraint applications_approval_needs_verified_id check (status <> 'approved' or id_status = 'verified'),
  constraint applications_note_required check (status not in ('rejected', 'needs_info') or char_length(btrim(coalesce(decision_note, ''))) >= 5),  -- provisional minimum: 5 characters
  constraint applications_id_customer_uq unique (id, customer_id)
);
create index applications_customer_idx on public.applications (customer_id) where customer_id is not null;
create index applications_model_idx on public.applications (camera_model_id);
create index applications_status_idx on public.applications (status, created_at desc);
create index applications_reviewer_idx on public.applications (reviewed_by) where reviewed_by is not null;
create index applications_applicant_phone_idx on public.applications (applicant_phone_normalized) where applicant_phone is not null;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. Reservations (dates held for one unit) + double-booking protection + automatic pricing
-- ---------------------------------------------------------------------------------------------------------------------
create table public.reservations (
  id             uuid primary key default gen_random_uuid(),
  reservation_no bigint generated always as identity unique,
  application_id uuid not null,
  customer_id    uuid not null,                       -- always taken from the application by trigger
  unit_id        uuid not null references public.camera_units (id) on delete restrict,
  start_date     date not null,
  end_date       date not null,
  status         text not null default 'pending' check (status in ('pending', 'confirmed', 'converted_to_rental', 'cancelled', 'no_show')),
  date_change_reason text check (date_change_reason is null or char_length(btrim(date_change_reason)) between 5 and 200),
  -- Agreed price snapshot, computed by the database from the camera model's rates. Clients cannot write these columns.
  quoted_days                 integer not null,
  quoted_daily_rate_centavos  bigint  not null check (quoted_daily_rate_centavos >= 0),
  quoted_total_centavos       bigint  not null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint reservations_application_fk foreign key (application_id, customer_id) references public.applications (id, customer_id) on delete restrict,
  constraint reservations_dates_ok check (end_date >= start_date),
  constraint reservations_days_inclusive check (quoted_days = (end_date - start_date) + 1),
  constraint reservations_total_ok check (quoted_total_centavos = quoted_days * quoted_daily_rate_centavos),
  -- NO DOUBLE BOOKING (inclusive): 5-7 Jan and 7-9 Jan clash, 5-7 and 8-9 do not. Cancelled/no-show free the unit.
  -- converted_to_rental keeps holding its original dates; the rentals migration must add extensions/overdue time.
  constraint reservations_no_double_booking exclude using gist (
    unit_id with =,
    daterange(start_date, end_date, '[]') with &&
  ) where (status in ('pending', 'confirmed', 'converted_to_rental'))
);
create unique index reservations_one_live_per_application_uidx on public.reservations (application_id)
  where status in ('pending', 'confirmed', 'converted_to_rental');
create index reservations_application_idx on public.reservations (application_id);
create index reservations_customer_idx on public.reservations (customer_id);
create index reservations_unit_idx on public.reservations (unit_id);
create index reservations_status_start_idx on public.reservations (status, start_date);

-- Authoritative price from the camera model's configured rates. Inclusive day counting. Internal: not callable through the API.
create or replace function public.quote_rental(p_model uuid, p_start date, p_end date)
returns table (days integer, daily_rate_centavos bigint, total_centavos bigint)
language sql stable security definer set search_path = '' as $$
  select d.n, r.rate, d.n * r.rate
  from (select ((p_end - p_start) + 1) as n) d
  join (select case when ((p_end - p_start) + 1) >= m.long_from_days then m.long_rate_centavos else m.short_rate_centavos end as rate
        from public.camera_models m where m.id = p_model) r on true;
$$;

-- Applications guard: reviewer attribution, snapshot immutability, model changes, Asia/Manila date validation.
-- ("client" = a request from anon/authenticated/service_role; trusted owner imports of historical data are not checked for past dates.)
create or replace function public.applications_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  manila_today date := (now() at time zone 'Asia/Manila')::date;
  client boolean := coalesce(current_setting('role', true), '') in ('anon', 'authenticated', 'service_role');
begin
  if tg_op = 'INSERT' then
    new.reviewed_by := null; new.reviewed_at := null;                                   -- never client-supplied
    if client and new.pickup_date < manila_today then
      raise exception 'The pickup date cannot be in the past (Asia/Manila date is %).', manila_today using errcode = 'check_violation';
    end if;
    return new;
  end if;
  if new.status is distinct from old.status then
    if auth.uid() is not null then new.reviewed_by := auth.uid(); new.reviewed_at := now();       -- the signed-in admin, from the JWT
    else new.reviewed_by := old.reviewed_by; new.reviewed_at := old.reviewed_at; end if;
    if new.status = 'needs_info' then new.id_status := 'more_info'; end if;
  else
    new.reviewed_by := old.reviewed_by; new.reviewed_at := old.reviewed_at;
  end if;
  if old.status in ('approved', 'rejected') and (
       new.customer_id is distinct from old.customer_id or new.camera_model_id is distinct from old.camera_model_id
       or new.pickup_date is distinct from old.pickup_date or new.return_date is distinct from old.return_date
       or new.applicant_name is distinct from old.applicant_name or new.applicant_phone is distinct from old.applicant_phone
       or new.applicant_email is distinct from old.applicant_email or new.applicant_address is distinct from old.applicant_address) then
    raise exception 'A decided application cannot be changed.' using errcode = 'check_violation';
  end if;
  if new.camera_model_id is distinct from old.camera_model_id and exists (
       select 1 from public.reservations r where r.application_id = new.id and r.status in ('pending', 'confirmed', 'converted_to_rental')) then
    raise exception 'This application has a live reservation, so its camera model cannot change.' using errcode = 'check_violation';
  end if;
  if client and new.pickup_date is distinct from old.pickup_date and new.pickup_date < manila_today then
    raise exception 'The pickup date cannot be in the past (Asia/Manila date is %).', manila_today using errcode = 'check_violation';
  end if;
  return new;
end $$;

-- Reservation guard: model match, availability, Manila dates, reason for changed dates, authoritative pricing, frozen history.
create or replace function public.reservations_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  manila_today date := (now() at time zone 'Asia/Manila')::date;
  client boolean := coalesce(current_setting('role', true), '') in ('anon', 'authenticated', 'service_role');
  app public.applications%rowtype;
  unit_status text;
  unit_model uuid;
  dates_changed boolean := false;
  unit_changed boolean := false;
  q record;
begin
  if tg_op = 'UPDATE' then
    if new.application_id is distinct from old.application_id then
      raise exception 'A reservation cannot be moved to another application.' using errcode = 'check_violation';
    end if;
    new.customer_id := old.customer_id;
    dates_changed := new.start_date is distinct from old.start_date or new.end_date is distinct from old.end_date;
    unit_changed := new.unit_id is distinct from old.unit_id;
    if old.status <> 'pending' then
      if dates_changed or unit_changed or new.date_change_reason is distinct from old.date_change_reason then
        raise exception 'Only pending reservations can be edited. Cancel this one and create a new reservation.' using errcode = 'check_violation';
      end if;
      new.quoted_days := old.quoted_days; new.quoted_daily_rate_centavos := old.quoted_daily_rate_centavos; new.quoted_total_centavos := old.quoted_total_centavos;
    end if;
    if new.status in ('cancelled', 'no_show') then return new; end if;            -- freeing a unit needs no further checks
  end if;

  -- Lock the unit row (FOR SHARE) so a concurrent "take out of service" or model change cannot slip past this check.
  select u.status, u.camera_model_id into unit_status, unit_model from public.camera_units u where u.id = new.unit_id for share;
  if unit_status is null then return new; end if;                                 -- unknown unit: the foreign key reports it
  if new.status in ('pending', 'confirmed') and unit_status in ('under_maintenance', 'damaged', 'retired') then
    raise exception 'That camera is % and cannot be booked.', unit_status using errcode = 'check_violation';
  end if;

  select a.* into app from public.applications a where a.id = new.application_id;
  if tg_op = 'INSERT' then
    if app.id is null or app.status is distinct from 'approved' then
      raise exception 'Only approved applications can be reserved.' using errcode = 'check_violation';
    end if;
    -- S3.2.1: no NEW reservation for an archived customer. FOR SHARE makes a concurrent archive wait for this transaction (or us wait for it).
    perform 1 from public.customers c where c.id = app.customer_id and c.archived_at is null for share;
    if not found then raise exception 'This applicant''s customer record is archived, so a new reservation cannot be made.' using errcode = 'check_violation'; end if;
    new.customer_id := app.customer_id;
    dates_changed := true; unit_changed := true;
  end if;

  if (unit_changed or dates_changed) and unit_model is distinct from app.camera_model_id then
    raise exception 'That camera is a different model from the one the application asked for.' using errcode = 'check_violation';
  end if;
  if dates_changed then
    if client and new.start_date < manila_today then
      raise exception 'The pickup date cannot be in the past (Asia/Manila date is %).', manila_today using errcode = 'check_violation';
    end if;
    if tg_op = 'INSERT' then
      if (new.start_date, new.end_date) is distinct from (app.pickup_date, app.return_date)
         and char_length(btrim(coalesce(new.date_change_reason, ''))) < 5 then
        raise exception 'These dates differ from the application. Record the reason for the change.' using errcode = 'check_violation';
      end if;
    elsif char_length(btrim(coalesce(new.date_change_reason, ''))) < 5 or new.date_change_reason is not distinct from old.date_change_reason then
      raise exception 'Changing reservation dates needs a new reason for the change.' using errcode = 'check_violation';
    end if;
  end if;
  -- S3.2.1: re-price whenever a PENDING reservation's unit or dates change, even if the same update also confirms it
  -- (previously only status 'pending' re-priced, so confirm + change kept a stale snapshot or was refused by the days check).
  if tg_op = 'INSERT' or (old.status = 'pending' and (unit_changed or dates_changed)) then
    select * into q from public.quote_rental(unit_model, new.start_date, new.end_date);
    new.quoted_days := q.days; new.quoted_daily_rate_centavos := q.daily_rate_centavos; new.quoted_total_centavos := q.total_centavos;
  elsif tg_op = 'UPDATE' then
    new.quoted_days := old.quoted_days; new.quoted_daily_rate_centavos := old.quoted_daily_rate_centavos; new.quoted_total_centavos := old.quoted_total_centavos;
  end if;
  return new;
end $$;

-- Unit guard: lock its own row first, THEN look for bookings, so a booking made at the same moment cannot be missed.
create or replace function public.camera_units_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    perform 1 from public.camera_units u where u.id = new.id for update;
    if new.status is distinct from old.status and new.status in ('under_maintenance', 'damaged', 'retired')
       and exists (select 1 from public.reservations r where r.unit_id = new.id and r.status in ('pending', 'confirmed')) then
      raise exception 'This camera has pending or confirmed reservations. Cancel or reassign them first.' using errcode = 'check_violation';
    end if;
    if new.camera_model_id is distinct from old.camera_model_id
       and exists (select 1 from public.reservations r where r.unit_id = new.id and r.status in ('pending', 'confirmed', 'converted_to_rental')) then
      raise exception 'This camera has live reservations, so its model cannot change.' using errcode = 'check_violation';
    end if;
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 8. approve_application(): the ONLY way to approve. Atomically checks the ID confirmation, creates or matches the customer,
--    and approves. Callable only by an active administrator. Never overwrites an existing customer. Conflicts need a human.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.approve_application(p_application_id uuid, p_id_verified boolean, p_note text default null, p_customer_id uuid default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  app public.applications%rowtype;
  cid uuid;
  by_phone public.customers%rowtype;
  by_email public.customers%rowtype;
  tries integer := 0;
begin
  if not public.is_admin() then
    raise exception 'Only an active administrator can approve applications.' using errcode = 'insufficient_privilege';
  end if;
  if p_id_verified is not true then
    raise exception 'Confirm that you checked the applicant''s ID before approving.' using errcode = 'check_violation';
  end if;
  select * into app from public.applications a where a.id = p_application_id for update;      -- serialises concurrent approvals of one application
  if not found then raise exception 'Application not found.' using errcode = 'no_data_found'; end if;
  if app.status <> 'under_review' then
    raise exception 'Only an application under review can be approved (this one is %).', app.status using errcode = 'check_violation';
  end if;

  if p_customer_id is not null then                                  -- manual resolution: the administrator chose this customer
    if app.customer_id is not null and app.customer_id <> p_customer_id then
      raise exception 'This application is already linked to a different customer.' using errcode = 'check_violation';
    end if;
    perform 1 from public.customers c where c.id = p_customer_id and c.archived_at is null;
    if not found then raise exception 'The chosen customer does not exist or is archived.' using errcode = 'check_violation'; end if;
    cid := p_customer_id;
  elsif app.customer_id is not null then                             -- administrator-made application with a customer already linked
    cid := app.customer_id;
  else
    loop
      select * into by_phone from public.customers c where c.phone_normalized = app.applicant_phone_normalized;
      by_email := null;
      if app.applicant_email_normalized is not null then
        select * into by_email from public.customers c where lower(btrim(c.email)) = app.applicant_email_normalized;
      end if;
      if by_phone.id is not null and by_email.id is not null and by_phone.id <> by_email.id then
        raise exception 'Identity conflict: the phone number belongs to one customer and the email to another. Resolve manually.' using errcode = 'CG001', detail = by_phone.id || ',' || by_email.id;
      elsif by_phone.id is not null then
        if by_phone.archived_at is not null then
          raise exception 'Identity conflict: the phone number belongs to an archived customer. Resolve manually.' using errcode = 'CG001', detail = by_phone.id::text;
        end if;
        if app.applicant_email_normalized is not null and by_phone.email is not null and lower(btrim(by_phone.email)) <> app.applicant_email_normalized then
          raise exception 'Identity conflict: this phone number belongs to a customer with a different email. Resolve manually.' using errcode = 'CG001', detail = by_phone.id::text;
        end if;
        cid := by_phone.id; exit;                                    -- match; the stored customer is left exactly as it is
      elsif by_email.id is not null then
        raise exception 'Identity conflict: this email belongs to a customer with a different phone number. Resolve manually.' using errcode = 'CG001', detail = by_email.id::text;
      end if;
      begin
        insert into public.customers (full_name, phone, email, address)
        values (app.applicant_name, app.applicant_phone, app.applicant_email, app.applicant_address) returning id into cid;
        exit;
      exception when unique_violation then                           -- someone created the same person a moment ago: look again
        tries := tries + 1;
        if tries > 3 then raise; end if;
      end;
    end loop;
  end if;

  -- S3.2.1: whichever way the customer was found (linked already, chosen by hand, matched or just created), it must be active.
  -- FOR SHARE: a concurrent "archive this customer" waits for this approval, and an uncommitted archive makes us wait and then refuse.
  perform 1 from public.customers c where c.id = cid and c.archived_at is null for share;
  if not found then
    raise exception 'This applicant''s customer record is archived. Unarchive it or choose another customer before approving.' using errcode = 'check_violation';
  end if;

  update public.applications a
     set customer_id = cid, status = 'approved', id_status = 'verified', decision_note = coalesce(nullif(btrim(p_note), ''), a.decision_note)
   where a.id = app.id;                                              -- the guard stamps reviewed_by / reviewed_at from the JWT
  return cid;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 9. Triggers
-- ---------------------------------------------------------------------------------------------------------------------
create trigger admins_updated_at        before update on public.admins         for each row execute function public.set_updated_at();
create trigger customers_updated_at     before update on public.customers      for each row execute function public.set_updated_at();
create trigger camera_models_updated_at before update on public.camera_models  for each row execute function public.set_updated_at();
create trigger camera_units_updated_at  before update on public.camera_units   for each row execute function public.set_updated_at();
create trigger applications_updated_at  before update on public.applications   for each row execute function public.set_updated_at();
create trigger reservations_updated_at  before update on public.reservations   for each row execute function public.set_updated_at();

create trigger camera_units_status   before insert or update of status on public.camera_units  for each row execute function public.enforce_status_transition('unit', 'available');
create trigger applications_status   before insert or update of status on public.applications  for each row execute function public.enforce_status_transition('application', 'submitted');
create trigger reservations_status   before insert or update of status on public.reservations  for each row execute function public.enforce_status_transition('reservation', 'pending');
create trigger camera_units_guard    before update on public.camera_units  for each row execute function public.camera_units_guard();
create trigger applications_guard    before insert or update on public.applications for each row execute function public.applications_guard();
create trigger reservations_guard    before insert or update on public.reservations for each row execute function public.reservations_guard();

create trigger customers_no_delete      before delete on public.customers      for each row execute function public.prevent_delete();
create trigger camera_models_no_delete  before delete on public.camera_models  for each row execute function public.prevent_delete();
create trigger camera_units_no_delete   before delete on public.camera_units   for each row execute function public.prevent_delete();
create trigger applications_no_delete   before delete on public.applications   for each row execute function public.prevent_delete();
create trigger reservations_no_delete   before delete on public.reservations   for each row execute function public.prevent_delete();

-- S3.2.1: ROW triggers do not fire for TRUNCATE, so block it explicitly (even for the table owner). Deliberate maintenance on a
-- throwaway database can use `alter table ... disable trigger <name>_no_truncate`; never do that on the live project.
create or replace function public.prevent_truncate() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'Records in % are never truncated.', tg_table_name using errcode = 'restrict_violation';
end $$;
create trigger admins_no_truncate                before truncate on public.admins                for each statement execute function public.prevent_truncate();
create trigger lifecycle_transitions_no_truncate before truncate on public.lifecycle_transitions for each statement execute function public.prevent_truncate();
create trigger customers_no_truncate             before truncate on public.customers             for each statement execute function public.prevent_truncate();
create trigger camera_models_no_truncate         before truncate on public.camera_models         for each statement execute function public.prevent_truncate();
create trigger camera_units_no_truncate          before truncate on public.camera_units          for each statement execute function public.prevent_truncate();
create trigger applications_no_truncate          before truncate on public.applications          for each statement execute function public.prevent_truncate();
create trigger reservations_no_truncate          before truncate on public.reservations          for each statement execute function public.prevent_truncate();

-- ---------------------------------------------------------------------------------------------------------------------
-- 10. Row Level Security: explicitly ON for every table. Only active administrators get any policy; anon gets nothing.
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.admins                enable row level security;
alter table public.lifecycle_transitions enable row level security;
alter table public.customers             enable row level security;
alter table public.camera_models         enable row level security;
alter table public.camera_units          enable row level security;
alter table public.applications          enable row level security;
alter table public.reservations          enable row level security;

create policy admins_select on public.admins for select to authenticated using ((select public.is_admin()));
create policy lifecycle_transitions_select on public.lifecycle_transitions for select to authenticated using ((select public.is_admin()));

create policy customers_select on public.customers for select to authenticated using ((select public.is_admin()));
create policy customers_insert on public.customers for insert to authenticated with check ((select public.is_admin()));
create policy customers_update on public.customers for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

create policy camera_models_select on public.camera_models for select to authenticated using ((select public.is_admin()));
create policy camera_models_insert on public.camera_models for insert to authenticated with check ((select public.is_admin()));
create policy camera_models_update on public.camera_models for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

create policy camera_units_select on public.camera_units for select to authenticated using ((select public.is_admin()));
create policy camera_units_insert on public.camera_units for insert to authenticated with check ((select public.is_admin()));
create policy camera_units_update on public.camera_units for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

create policy applications_select on public.applications for select to authenticated using ((select public.is_admin()));
create policy applications_insert on public.applications for insert to authenticated with check ((select public.is_admin()));
create policy applications_update on public.applications for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

create policy reservations_select on public.reservations for select to authenticated using ((select public.is_admin()));
create policy reservations_insert on public.reservations for insert to authenticated with check ((select public.is_admin()));
create policy reservations_update on public.reservations for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
-- There is deliberately NO delete policy anywhere.

-- ---------------------------------------------------------------------------------------------------------------------
-- 11. Explicit API grants (least privilege). Supabase can auto-grant new objects to anon/authenticated, so strip that first.
--     NOTE for every future migration: new tables/functions get Supabase's default grants; repeat the revoke + explicit grants.
-- ---------------------------------------------------------------------------------------------------------------------
alter default privileges for role postgres in schema public revoke all on tables    from anon, authenticated, service_role;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated, service_role;
alter default privileges for role postgres in schema public revoke all on functions from anon, authenticated, service_role;
alter default privileges for role postgres revoke execute on functions from public;                      -- PostgreSQL's built-in "everyone may execute"

revoke all on all tables    in schema public from public, anon, authenticated, service_role;
revoke all on all sequences in schema public from public, anon, authenticated, service_role;
revoke all on all functions in schema public from public, anon, authenticated, service_role;

grant select on public.admins to authenticated;                                   -- read only; never writable through the API
grant select on public.lifecycle_transitions to authenticated;                    -- reference data, admins only via RLS; never writable
grant select on public.customers, public.camera_models, public.camera_units, public.applications, public.reservations to authenticated;
grant insert (full_name, phone, email, address, notes, flagged, archived_at) on public.customers to authenticated;
grant update (full_name, phone, email, address, notes, flagged, archived_at) on public.customers to authenticated;
grant insert (slug, name, description, short_rate_centavos, long_rate_centavos, long_from_days, is_active) on public.camera_models to authenticated;
grant update (slug, name, description, short_rate_centavos, long_rate_centavos, long_from_days, is_active) on public.camera_models to authenticated;
grant insert (unit_code, camera_model_id, serial_number, condition_notes) on public.camera_units to authenticated;                -- units always start 'available'
grant update (unit_code, camera_model_id, serial_number, status, condition_notes) on public.camera_units to authenticated;
-- Applications: status starts 'submitted'; reviewer, review time and id_status are set by trusted logic only.
grant insert (customer_id, applicant_name, applicant_phone, applicant_email, applicant_address, camera_model_id, pickup_date, return_date, id_type, source, notes) on public.applications to authenticated;
grant update (customer_id, applicant_name, applicant_phone, applicant_email, applicant_address, camera_model_id, pickup_date, return_date, id_type, status, notes, decision_note) on public.applications to authenticated;
-- Reservations: price columns and customer are computed by the database; status starts 'pending'.
grant insert (application_id, unit_id, start_date, end_date, date_change_reason) on public.reservations to authenticated;
grant update (unit_id, start_date, end_date, date_change_reason, status) on public.reservations to authenticated;

grant execute on function public.is_admin() to authenticated;                                      -- answers only about the caller
grant execute on function public.approve_application(uuid, boolean, text, uuid) to authenticated;  -- checks is_admin() itself

-- The server-side role (future server functions only; its key must never reach the browser or Git). RLS is bypassed, so
-- lifecycle rules, deletes and price/reviewer protection are enforced by triggers and constraints, not by RLS.
grant usage on schema public to service_role;
-- S3.2.1 least privilege: read everything; insert/update only the five business tables. NEVER delete, truncate, reference or
-- add triggers, and NEVER write admins (who is an administrator) or lifecycle_transitions (the rules). New tables get nothing by default.
grant select on all tables in schema public to service_role;
grant insert, update on public.customers, public.camera_models, public.camera_units, public.applications, public.reservations to service_role;

commit;

-- ---------------------------------------------------------------------------------------------------------------------
-- Notes for later stages (informational)
-- * Rentals/extensions: add their own exclusion (or extend reservation end dates) so an approved extension or an overdue camera
--   blocks the unit the same way. Non-manual and guarded transitions are released by trusted SECURITY DEFINER functions that check
--   payment/handover/inspection and then `set local camngo.allow_guarded = 'on'`.
-- * Public intake: a rate-limited server function inserts a 'submitted' application (source 'customer_web', applicant_* snapshot)
--   and must NOT write customers. See supabase/README.md "Public intake security".
-- * Admin MFA: enforce AAL2 in policies (e.g. (select auth.jwt() ->> 'aal') = 'aal2') once both admins have enrolled TOTP.
-- * Reservation date-change history: only the latest reason is kept here; a future audit_log trigger records every change.
-- =====================================================================================================================
