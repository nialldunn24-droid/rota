-- Rota marketplace: core schema.
-- Money is always integer pence (bigint). Percentages are basis points (bps).
-- Financial event tables are append-only (enforced by triggers in a later migration).

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
create type public.app_role as enum ('customer', 'operator', 'admin', 'finance');
create type public.coverage_status as enum ('inactive', 'waitlist', 'active', 'paused');
create type public.operator_status as enum ('applicant', 'approved', 'suspended', 'offboarded');
create type public.address_source as enum ('provider', 'manual');
create type public.collection_source as enum ('customer_confirmed', 'council_verified', 'unknown');
create type public.bin_type as enum ('general', 'recycling', 'garden', 'food', 'other');
create type public.product_kind as enum ('recurring', 'one_off');
create type public.subscription_status as enum ('pending_mandate', 'active', 'paused', 'past_due', 'cancelled');
create type public.job_type as enum ('subscription_clean', 'one_off');
create type public.job_status as enum ('scheduled', 'in_progress', 'completed', 'skipped', 'failed', 'cancelled');
create type public.completion_method as enum ('photo', 'qr');
create type public.route_status as enum ('planned', 'in_progress', 'completed');
create type public.document_type as enum ('insurance', 'identity', 'right_to_work', 'waste_carrier', 'other');
create type public.document_status as enum ('pending', 'verified', 'rejected', 'expired');
create type public.order_status as enum ('awaiting_approval', 'approved', 'awaiting_payment', 'scheduled', 'completed', 'cancelled');
create type public.order_payment_method as enum ('gocardless_mandate', 'stripe_card');
create type public.payment_provider as enum ('gocardless', 'stripe');
create type public.payment_status as enum ('pending', 'submitted', 'confirmed', 'paid_out', 'failed', 'cancelled', 'charged_back', 'refunded');
create type public.earning_status as enum ('pending', 'available', 'transferring', 'transferred', 'reversed');
create type public.transfer_status as enum ('pending', 'created', 'paid', 'failed', 'reversed');
create type public.payout_status as enum ('pending', 'in_transit', 'paid', 'failed', 'canceled');
create type public.refund_status as enum ('pending', 'succeeded', 'failed');
create type public.notification_channel as enum ('sms', 'whatsapp', 'email');
create type public.notification_category as enum ('transactional', 'marketing');
create type public.notification_status as enum ('queued', 'sent', 'delivered', 'failed', 'suppressed');
create type public.campaign_status as enum ('draft', 'scheduled', 'sending', 'sent', 'cancelled');
create type public.task_status as enum ('pending', 'running', 'done', 'failed');
create type public.reschedule_status as enum ('previewed', 'applied', 'undone', 'discarded');

-- ---------------------------------------------------------------------------
-- Shared helpers
-- ---------------------------------------------------------------------------
create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- Platform settings (single row, all business config lives in the DB)
-- ---------------------------------------------------------------------------
create table public.platform_settings (
  id boolean primary key default true check (id),
  commission_bps integer not null default 2500 check (commission_bps between 0 and 10000),
  service_interval_days integer not null default 28 check (service_interval_days between 7 and 90),
  skip_cutoff_hours integer not null default 48 check (skip_cutoff_hours between 0 and 336),
  max_skips_per_year integer not null default 2 check (max_skips_per_year between 0 and 12),
  booking_lead_days integer not null default 2 check (booking_lead_days between 0 and 30),
  capacity_buffer_bps integer not null default 1500 check (capacity_buffer_bps between 0 and 5000),
  payment_failures_before_pause integer not null default 2 check (payment_failures_before_pause between 1 and 10),
  reschedule_undo_minutes integer not null default 30 check (reschedule_undo_minutes between 0 and 1440),
  one_off_cancel_cutoff_hours integer not null default 24 check (one_off_cancel_cutoff_hours between 0 and 336),
  earning_release_days integer not null default 0 check (earning_release_days between 0 and 60),
  support_email text not null default 'hello@rota.co.uk',
  support_phone text not null default '0191 496 0123',
  updated_at timestamptz not null default now(),
  updated_by uuid
);
create trigger platform_settings_touch before update on public.platform_settings
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Authentication and profiles
-- ---------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '' check (char_length(full_name) <= 200),
  email text check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  phone text check (phone is null or phone ~ '^\+?[0-9 ]{7,20}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create unique index profiles_email_unique on public.profiles (lower(email)) where deleted_at is null;
create trigger profiles_touch before update on public.profiles for each row execute function public.touch_updated_at();

create table public.user_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  role public.app_role not null,
  granted_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  unique (user_id, role)
);

create table public.customer_profiles (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  gocardless_customer_id text unique,
  stripe_customer_id text unique,
  referral_code text unique default upper(substr(encode(gen_random_bytes(6), 'hex'), 1, 8)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger customer_profiles_touch before update on public.customer_profiles for each row execute function public.touch_updated_at();

create table public.operator_profiles (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  display_name text not null,
  status public.operator_status not null default 'applicant',
  trading_name text,
  home_postcode text,
  home_lat double precision,
  home_lng double precision,
  insurance_verified_at timestamptz,
  identity_verified_at timestamptz,
  right_to_work_verified_at timestamptz,
  waste_compliance_confirmed_at timestamptz,
  approved_at timestamptz,
  approved_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- An operator can only be approved once all vetting checks are recorded.
  constraint operator_approval_requires_vetting check (
    status <> 'approved' or (
      insurance_verified_at is not null and identity_verified_at is not null
      and right_to_work_verified_at is not null
    )
  )
);
create trigger operator_profiles_touch before update on public.operator_profiles for each row execute function public.touch_updated_at();

create table public.admin_profiles (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  job_title text,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Geographic coverage
-- ---------------------------------------------------------------------------
-- A service area is a postcode sector (e.g. "DH1 4"). Routes are templates that
-- run on a fixed weekday and serve one or more sectors.
create table public.route_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  service_weekday smallint not null check (service_weekday between 1 and 7), -- ISO: 1 = Monday
  default_operator_id uuid references public.operator_profiles(user_id),
  backup_operator_id uuid references public.operator_profiles(user_id),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (backup_operator_id is null or backup_operator_id <> default_operator_id)
);
create trigger route_templates_touch before update on public.route_templates for each row execute function public.touch_updated_at();

create table public.route_capacity (
  id uuid primary key default gen_random_uuid(),
  route_template_id uuid not null references public.route_templates(id) on delete cascade,
  effective_from date not null default current_date,
  daily_capacity integer not null check (daily_capacity between 0 and 500),
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  unique (route_template_id, effective_from)
);

create table public.service_areas (
  id uuid primary key default gen_random_uuid(),
  sector text not null unique check (sector ~ '^[A-Z]{1,2}[0-9][0-9A-Z]? [0-9]$'),
  district text not null check (district ~ '^[A-Z]{1,2}[0-9][0-9A-Z]?$'),
  name text not null,
  status public.coverage_status not null default 'inactive',
  route_template_id uuid references public.route_templates(id),
  signups_paused boolean not null default false,
  activated_at timestamptz,
  activated_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index service_areas_district_idx on public.service_areas (district);
create trigger service_areas_touch before update on public.service_areas for each row execute function public.touch_updated_at();

create table public.postcodes (
  id uuid primary key default gen_random_uuid(),
  postcode text not null unique check (postcode ~ '^[A-Z]{1,2}[0-9][0-9A-Z]? [0-9][A-Z]{2}$'),
  sector text not null,
  district text not null,
  service_area_id uuid references public.service_areas(id),
  lat double precision,
  lng double precision,
  admin_district text,
  looked_up_at timestamptz not null default now()
);
create index postcodes_sector_idx on public.postcodes (sector);
create index postcodes_service_area_idx on public.postcodes (service_area_id);

create table public.streets (
  id uuid primary key default gen_random_uuid(),
  service_area_id uuid not null references public.service_areas(id) on delete cascade,
  name text not null,
  town text,
  route_order integer not null default 0,
  included boolean not null default true,
  created_at timestamptz not null default now(),
  unique (service_area_id, name)
);

create table public.operator_coverage (
  id uuid primary key default gen_random_uuid(),
  operator_id uuid not null references public.operator_profiles(user_id) on delete cascade,
  service_area_id uuid not null references public.service_areas(id) on delete cascade,
  confirmed_at timestamptz,
  confirmed_by uuid references public.profiles(id),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (operator_id, service_area_id)
);
create index operator_coverage_area_idx on public.operator_coverage (service_area_id) where active;

create table public.waitlist_entries (
  id uuid primary key default gen_random_uuid(),
  email text not null check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  postcode text not null,
  sector text not null,
  district text not null,
  wants_to_operate boolean not null default false,
  notified_at timestamptz,
  created_at timestamptz not null default now(),
  unique (email, postcode)
);
create index waitlist_sector_idx on public.waitlist_entries (sector);

-- ---------------------------------------------------------------------------
-- Properties
-- ---------------------------------------------------------------------------
create table public.properties (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customer_profiles(user_id) on delete restrict,
  address_line1 text not null check (char_length(address_line1) between 1 and 200),
  address_line2 text,
  town text not null,
  postcode text not null,
  postcode_id uuid references public.postcodes(id),
  service_area_id uuid references public.service_areas(id),
  street_id uuid references public.streets(id),
  house_number integer,
  uprn text,
  lat double precision,
  lng double precision,
  address_source public.address_source not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index properties_customer_idx on public.properties (customer_id);
create index properties_area_idx on public.properties (service_area_id);
create unique index properties_uprn_active on public.properties (uprn) where uprn is not null and deleted_at is null;
create trigger properties_touch before update on public.properties for each row execute function public.touch_updated_at();

create table public.property_access_instructions (
  property_id uuid primary key references public.properties(id) on delete cascade,
  instructions text check (char_length(instructions) <= 1000),
  gate_code text check (char_length(gate_code) <= 40),
  hazards text check (char_length(hazards) <= 300),
  photo_path text,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id)
);
create trigger access_touch before update on public.property_access_instructions for each row execute function public.touch_updated_at();

create table public.property_collection_schedules (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties(id) on delete cascade,
  bin_type public.bin_type,
  collection_weekday smallint check (collection_weekday between 1 and 7),
  source public.collection_source not null default 'unknown',
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  unique (property_id, bin_type)
);

-- ---------------------------------------------------------------------------
-- Services and pricing
-- ---------------------------------------------------------------------------
create table public.service_categories (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9-]+$'),
  name text not null,
  kind public.product_kind not null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.service_products (
  id uuid primary key default gen_random_uuid(),
  category_id uuid not null references public.service_categories(id),
  slug text not null unique check (slug ~ '^[a-z0-9-]+$'),
  name text not null,
  description text,
  kind public.product_kind not null,
  season text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- Recurring tiers: the rule with the largest min_bins <= n applies;
-- price = monthly_price_pence + (n - min_bins) * extra_bin_pence.
-- One-off: one_off_price_pence.
create table public.pricing_rules (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.service_products(id),
  min_bins integer check (min_bins is null or min_bins >= 1),
  monthly_price_pence bigint check (monthly_price_pence is null or monthly_price_pence > 0),
  extra_bin_pence bigint not null default 0 check (extra_bin_pence >= 0),
  one_off_price_pence bigint check (one_off_price_pence is null or one_off_price_pence > 0),
  effective_from date not null default current_date,
  effective_to date,
  created_at timestamptz not null default now(),
  check (effective_to is null or effective_to > effective_from),
  check ((min_bins is not null and monthly_price_pence is not null) or one_off_price_pence is not null)
);
create unique index pricing_rules_unique on public.pricing_rules (product_id, coalesce(min_bins, 0), effective_from);

create table public.service_area_pricing (
  id uuid primary key default gen_random_uuid(),
  service_area_id uuid not null references public.service_areas(id) on delete cascade,
  product_id uuid not null references public.service_products(id),
  min_bins integer check (min_bins is null or min_bins >= 1),
  monthly_price_pence bigint check (monthly_price_pence is null or monthly_price_pence > 0),
  extra_bin_pence bigint not null default 0 check (extra_bin_pence >= 0),
  one_off_price_pence bigint check (one_off_price_pence is null or one_off_price_pence > 0),
  effective_from date not null default current_date,
  effective_to date,
  created_at timestamptz not null default now(),
  check ((min_bins is not null and monthly_price_pence is not null) or one_off_price_pence is not null)
);
create unique index area_pricing_unique on public.service_area_pricing (service_area_id, product_id, coalesce(min_bins, 0), effective_from);

-- ---------------------------------------------------------------------------
-- Subscriptions
-- ---------------------------------------------------------------------------
create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customer_profiles(user_id),
  property_id uuid not null references public.properties(id),
  product_id uuid not null references public.service_products(id),
  status public.subscription_status not null default 'pending_mandate',
  bin_count integer not null check (bin_count between 1 and 10),
  monthly_price_pence bigint not null check (monthly_price_pence > 0),
  service_interval_days integer not null default 28,
  anchor_date date,                  -- first confirmed clean; cycles are anchor + n * interval
  proposed_first_date date,          -- shown at checkout, not a commitment
  billing_day_of_month smallint check (billing_day_of_month between 1 and 28),
  gocardless_billing_request_id text unique,
  gocardless_mandate_id text unique,
  gocardless_subscription_id text unique,
  consecutive_payment_failures integer not null default 0,
  paused_until date,
  cancel_requested_at timestamptz,
  cancelled_at timestamptz,
  cancel_reason text,
  activated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (status <> 'active' or anchor_date is not null)
);
create unique index subscriptions_one_live_per_property on public.subscriptions (property_id) where status <> 'cancelled';
create index subscriptions_customer_idx on public.subscriptions (customer_id);
create index subscriptions_status_idx on public.subscriptions (status);
create trigger subscriptions_touch before update on public.subscriptions for each row execute function public.touch_updated_at();

create table public.subscription_items (
  id uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references public.subscriptions(id) on delete cascade,
  position integer not null check (position >= 1),
  bin_type public.bin_type not null default 'general',
  label text,
  created_at timestamptz not null default now(),
  removed_at timestamptz,
  unique (subscription_id, position)
);

create table public.subscription_events (
  id bigint generated always as identity primary key,
  subscription_id uuid not null references public.subscriptions(id),
  event_type text not null,
  payload jsonb not null default '{}'::jsonb,
  actor_id uuid,
  created_at timestamptz not null default now()
);
create index subscription_events_sub_idx on public.subscription_events (subscription_id, created_at);

create table public.subscription_skips (
  id uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references public.subscriptions(id),
  job_id uuid not null unique,           -- FK added after jobs exists
  skipped_by uuid not null references public.profiles(id),
  reason text,
  created_at timestamptz not null default now()
);
create index subscription_skips_sub_idx on public.subscription_skips (subscription_id, created_at);

-- ---------------------------------------------------------------------------
-- Operators
-- ---------------------------------------------------------------------------
create table public.operator_availability (
  id uuid primary key default gen_random_uuid(),
  operator_id uuid not null references public.operator_profiles(user_id) on delete cascade,
  date date not null,
  is_available boolean not null default false,
  reason text,
  created_at timestamptz not null default now(),
  unique (operator_id, date)
);

create table public.operator_documents (
  id uuid primary key default gen_random_uuid(),
  operator_id uuid not null references public.operator_profiles(user_id) on delete cascade,
  doc_type public.document_type not null,
  storage_path text not null unique,
  status public.document_status not null default 'pending',
  expires_on date,
  verified_by uuid references public.profiles(id),
  verified_at timestamptz,
  notes text,
  created_at timestamptz not null default now()
);
create index operator_documents_operator_idx on public.operator_documents (operator_id);

create table public.operator_payout_accounts (
  operator_id uuid primary key references public.operator_profiles(user_id) on delete cascade,
  stripe_account_id text not null unique,
  account_type text not null default 'express',
  details_submitted boolean not null default false,
  charges_enabled boolean not null default false,
  payouts_enabled boolean not null default false,
  transfers_capability text,
  requirements_due text[] not null default '{}',
  bank_last4 text,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create trigger payout_accounts_touch before update on public.operator_payout_accounts for each row execute function public.touch_updated_at();

create table public.operator_performance (
  id uuid primary key default gen_random_uuid(),
  operator_id uuid not null references public.operator_profiles(user_id) on delete cascade,
  period_start date not null,
  period_end date not null,
  jobs_scheduled integer not null default 0,
  jobs_completed integer not null default 0,
  jobs_failed integer not null default 0,
  photo_proofs integer not null default 0,
  qr_proofs integer not null default 0,
  earnings_pence bigint not null default 0,
  computed_at timestamptz not null default now(),
  unique (operator_id, period_start)
);

-- ---------------------------------------------------------------------------
-- One-off service orders (seasonal extras). Always require explicit approval.
-- ---------------------------------------------------------------------------
create table public.service_orders (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customer_profiles(user_id),
  property_id uuid not null references public.properties(id),
  product_id uuid not null references public.service_products(id),
  price_pence bigint not null check (price_pence > 0),
  status public.order_status not null default 'awaiting_approval',
  payment_method public.order_payment_method,
  scheduled_date date,
  approved_at timestamptz,
  approval_text text,               -- exact wording the customer approved
  stripe_checkout_session_id text unique,
  campaign_id uuid,
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (status in ('awaiting_approval', 'cancelled') or approved_at is not null)
);
create index service_orders_customer_idx on public.service_orders (customer_id);
create trigger service_orders_touch before update on public.service_orders for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Jobs and routes
-- ---------------------------------------------------------------------------
create table public.routes (
  id uuid primary key default gen_random_uuid(),
  route_template_id uuid not null references public.route_templates(id),
  service_date date not null,
  operator_id uuid references public.operator_profiles(user_id),
  status public.route_status not null default 'planned',
  estimated_duration_minutes integer,
  estimated_distance_m integer,
  last_recalculated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (route_template_id, service_date)
);
create index routes_operator_date_idx on public.routes (operator_id, service_date);
create trigger routes_touch before update on public.routes for each row execute function public.touch_updated_at();

create table public.jobs (
  id uuid primary key default gen_random_uuid(),
  job_type public.job_type not null,
  subscription_id uuid references public.subscriptions(id),
  service_order_id uuid unique references public.service_orders(id),
  cycle_index integer check (cycle_index >= 0),
  customer_id uuid not null references public.customer_profiles(user_id),
  property_id uuid not null references public.properties(id),
  product_id uuid not null references public.service_products(id),
  service_date date not null,
  original_service_date date not null,
  status public.job_status not null default 'scheduled',
  bin_count integer not null default 0 check (bin_count >= 0),
  -- Financial snapshot taken when the job is created. Later price or
  -- commission changes never rewrite a job that already exists.
  gross_value_pence bigint not null check (gross_value_pence >= 0),
  commission_bps integer not null check (commission_bps between 0 and 10000),
  operator_id uuid references public.operator_profiles(user_id),
  route_id uuid references public.routes(id) on delete set null,
  arrived_at timestamptz,
  completed_at timestamptz,
  completion_method public.completion_method,
  completion_lat double precision,
  completion_lng double precision,
  completion_submission_id uuid unique,
  failure_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((job_type = 'subscription_clean') = (subscription_id is not null and cycle_index is not null)),
  check ((job_type = 'one_off') = (service_order_id is not null)),
  check (status <> 'completed' or (completed_at is not null and completion_method is not null and operator_id is not null))
);
create unique index jobs_subscription_cycle_unique on public.jobs (subscription_id, cycle_index) where subscription_id is not null;
create index jobs_date_status_idx on public.jobs (service_date, status);
create index jobs_operator_date_idx on public.jobs (operator_id, service_date);
create index jobs_customer_idx on public.jobs (customer_id);
create index jobs_route_idx on public.jobs (route_id);
create trigger jobs_touch before update on public.jobs for each row execute function public.touch_updated_at();

alter table public.service_orders add column job_id uuid unique references public.jobs(id);
alter table public.subscription_skips add constraint subscription_skips_job_fk foreign key (job_id) references public.jobs(id);

create table public.job_status_events (
  id bigint generated always as identity primary key,
  job_id uuid not null references public.jobs(id),
  from_status public.job_status,
  to_status public.job_status not null,
  actor_id uuid,
  reason text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index job_status_events_job_idx on public.job_status_events (job_id, created_at);

create table public.route_stops (
  id uuid primary key default gen_random_uuid(),
  route_id uuid not null references public.routes(id) on delete cascade,
  job_id uuid not null unique references public.jobs(id) on delete cascade,
  position integer not null check (position >= 1),
  manually_positioned boolean not null default false,
  created_at timestamptz not null default now(),
  constraint route_stops_position_unique unique (route_id, position) deferrable initially deferred
);

create table public.route_assignments (
  id uuid primary key default gen_random_uuid(),
  route_id uuid not null references public.routes(id) on delete cascade,
  operator_id uuid references public.operator_profiles(user_id),
  previous_operator_id uuid references public.operator_profiles(user_id),
  assigned_by uuid references public.profiles(id),
  reason text,
  created_at timestamptz not null default now()
);

create table public.job_proof_photos (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.jobs(id),
  storage_path text not null unique,
  sha256 text,
  taken_at timestamptz not null,
  lat double precision,
  lng double precision,
  uploaded_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now()
);
create index job_proof_photos_job_idx on public.job_proof_photos (job_id);

-- QR stickers are attached to physical bins (subscription items).
create table public.job_qr_tokens (
  id uuid primary key default gen_random_uuid(),
  subscription_item_id uuid not null references public.subscription_items(id) on delete cascade,
  token text not null unique default encode(gen_random_bytes(16), 'hex'),
  issued_at timestamptz not null default now(),
  revoked_at timestamptz
);
create unique index job_qr_tokens_one_active on public.job_qr_tokens (subscription_item_id) where revoked_at is null;

-- ---------------------------------------------------------------------------
-- Financial records (append-only where marked)
-- ---------------------------------------------------------------------------
create table public.payment_transactions (
  id uuid primary key default gen_random_uuid(),
  provider public.payment_provider not null,
  provider_payment_id text not null,
  customer_id uuid references public.customer_profiles(user_id),
  subscription_id uuid references public.subscriptions(id),
  service_order_id uuid references public.service_orders(id),
  amount_pence bigint not null check (amount_pence > 0),
  currency char(3) not null default 'GBP' check (currency = 'GBP'),
  status public.payment_status not null default 'pending',
  charge_date date,
  description text,
  failure_reason text,
  confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (provider, provider_payment_id)
);
create index payment_transactions_customer_idx on public.payment_transactions (customer_id, created_at desc);
create index payment_transactions_subscription_idx on public.payment_transactions (subscription_id, charge_date);
create trigger payment_transactions_touch before update on public.payment_transactions for each row execute function public.touch_updated_at();

create table public.marketplace_transfers (
  id uuid primary key default gen_random_uuid(),
  operator_id uuid not null references public.operator_profiles(user_id),
  amount_pence bigint not null check (amount_pence > 0),
  status public.transfer_status not null default 'pending',
  idempotency_key text not null unique,
  stripe_transfer_id text unique,
  period_end date not null,
  failure_reason text,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger transfers_touch before update on public.marketplace_transfers for each row execute function public.touch_updated_at();

create table public.operator_earnings (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null unique references public.jobs(id),  -- one entitlement per job, ever
  operator_id uuid not null references public.operator_profiles(user_id),
  gross_pence bigint not null check (gross_pence >= 0),
  commission_bps integer not null check (commission_bps between 0 and 10000),
  operator_share_pence bigint not null check (operator_share_pence >= 0),
  platform_share_pence bigint not null check (platform_share_pence >= 0),
  status public.earning_status not null default 'pending',
  available_at timestamptz,
  transfer_id uuid references public.marketplace_transfers(id),
  reversed_at timestamptz,
  reversal_reason text,
  created_at timestamptz not null default now(),
  check (operator_share_pence + platform_share_pence = gross_pence),
  check ((status in ('transferring', 'transferred')) = (transfer_id is not null))
);
create index operator_earnings_operator_idx on public.operator_earnings (operator_id, status);

create table public.operator_payouts (
  id uuid primary key default gen_random_uuid(),
  operator_id uuid not null references public.operator_profiles(user_id),
  stripe_payout_id text not null unique,
  amount_pence bigint not null,
  status public.payout_status not null,
  arrival_date date,
  bank_last4 text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index operator_payouts_operator_idx on public.operator_payouts (operator_id, arrival_date desc);
create trigger payouts_touch before update on public.operator_payouts for each row execute function public.touch_updated_at();

create table public.refunds (
  id uuid primary key default gen_random_uuid(),
  payment_transaction_id uuid not null references public.payment_transactions(id),
  job_id uuid references public.jobs(id),
  provider_refund_id text unique,
  amount_pence bigint not null check (amount_pence > 0),
  reason text not null,
  status public.refund_status not null default 'pending',
  operator_reversal_done boolean not null default false,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger refunds_touch before update on public.refunds for each row execute function public.touch_updated_at();

-- Manual corrections: clawbacks from operators, goodwill credits, etc. Immutable.
create table public.payment_adjustments (
  id uuid primary key default gen_random_uuid(),
  operator_id uuid references public.operator_profiles(user_id),
  customer_id uuid references public.customer_profiles(user_id),
  amount_pence bigint not null check (amount_pence <> 0),
  reason text not null,
  refund_id uuid references public.refunds(id),
  applied_transfer_id uuid references public.marketplace_transfers(id),
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  check (operator_id is not null or customer_id is not null)
);

-- Double-entry ledger. Every posting group sums to zero. Immutable.
-- Debits positive, credits negative.
create table public.ledger_entries (
  id bigint generated always as identity primary key,
  entry_group uuid not null,
  account text not null check (account in (
    'provider_clearing_gocardless', 'provider_clearing_stripe', 'customer_revenue',
    'operator_payable', 'platform_service_cost', 'stripe_balance', 'refunds_issued')),
  amount_pence bigint not null check (amount_pence <> 0),
  operator_id uuid references public.operator_profiles(user_id),
  customer_id uuid references public.customer_profiles(user_id),
  job_id uuid references public.jobs(id),
  payment_transaction_id uuid references public.payment_transactions(id),
  earning_id uuid references public.operator_earnings(id),
  transfer_id uuid references public.marketplace_transfers(id),
  refund_id uuid references public.refunds(id),
  adjustment_id uuid references public.payment_adjustments(id),
  memo text,
  created_at timestamptz not null default now()
);
create index ledger_group_idx on public.ledger_entries (entry_group);
create index ledger_account_idx on public.ledger_entries (account, created_at);
create index ledger_operator_idx on public.ledger_entries (operator_id) where operator_id is not null;
-- Exactly-once postings for each source event.
create unique index ledger_once_payment on public.ledger_entries (payment_transaction_id, account) where memo = 'payment_confirmed';
create unique index ledger_once_earning on public.ledger_entries (earning_id, account) where memo = 'earning_accrued';

-- ---------------------------------------------------------------------------
-- Notifications
-- ---------------------------------------------------------------------------
create table public.notification_templates (
  id uuid primary key default gen_random_uuid(),
  key text not null,
  channel public.notification_channel not null,
  category public.notification_category not null,
  subject text,
  body text not null,
  active boolean not null default true,
  updated_at timestamptz not null default now(),
  unique (key, channel)
);

create table public.notification_preferences (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  transactional_sms boolean not null default true,
  transactional_email boolean not null default true,
  whatsapp_opt_in boolean not null default false,
  marketing_email boolean not null default false,
  marketing_sms boolean not null default false,
  marketing_consent_at timestamptz,
  marketing_consent_source text,
  unsubscribed_at timestamptz,
  unsubscribe_token text not null unique default encode(gen_random_bytes(18), 'hex'),
  updated_at timestamptz not null default now(),
  check ((marketing_email or marketing_sms) = false or marketing_consent_at is not null)
);
create trigger notification_prefs_touch before update on public.notification_preferences for each row execute function public.touch_updated_at();

create table public.notification_events (
  id uuid primary key default gen_random_uuid(),
  template_key text not null,
  channel public.notification_channel not null,
  category public.notification_category not null,
  recipient_profile_id uuid references public.profiles(id),
  recipient_address text not null,
  subject text,
  body text not null,
  status public.notification_status not null default 'queued',
  suppression_reason text,
  dedupe_key text unique,
  campaign_id uuid,
  related_job_id uuid references public.jobs(id),
  attempts integer not null default 0,
  scheduled_for timestamptz not null default now(),
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index notification_events_recipient_idx on public.notification_events (recipient_profile_id, created_at desc);
create index notification_events_queue_idx on public.notification_events (status, scheduled_for) where status = 'queued';
create trigger notification_events_touch before update on public.notification_events for each row execute function public.touch_updated_at();

create table public.notification_delivery_logs (
  id bigint generated always as identity primary key,
  notification_event_id uuid not null references public.notification_events(id),
  provider text not null,
  provider_message_id text,
  status text not null,
  error text,
  created_at timestamptz not null default now()
);
create index delivery_logs_event_idx on public.notification_delivery_logs (notification_event_id);
create index delivery_logs_provider_msg_idx on public.notification_delivery_logs (provider_message_id);

-- ---------------------------------------------------------------------------
-- Marketing
-- ---------------------------------------------------------------------------
create table public.campaigns (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  offer_product_id uuid references public.service_products(id),
  offer_price_pence bigint check (offer_price_pence is null or offer_price_pence > 0),
  channel public.notification_channel not null default 'email',
  subject text,
  body text not null,
  status public.campaign_status not null default 'draft',
  filters jsonb not null default '{}'::jsonb,
  scheduled_at timestamptz,
  sent_at timestamptz,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger campaigns_touch before update on public.campaigns for each row execute function public.touch_updated_at();
alter table public.service_orders add constraint service_orders_campaign_fk foreign key (campaign_id) references public.campaigns(id);
alter table public.notification_events add constraint notification_events_campaign_fk foreign key (campaign_id) references public.campaigns(id);

create table public.campaign_audiences (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  profile_id uuid not null references public.profiles(id),
  property_id uuid references public.properties(id),
  excluded_reason text,
  created_at timestamptz not null default now(),
  unique (campaign_id, profile_id)
);

create table public.campaign_messages (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  audience_id uuid not null unique references public.campaign_audiences(id) on delete cascade,
  notification_event_id uuid references public.notification_events(id),
  opened_at timestamptz,
  clicked_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.campaign_conversions (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns(id),
  profile_id uuid not null references public.profiles(id),
  service_order_id uuid unique references public.service_orders(id),
  subscription_id uuid references public.subscriptions(id),
  revenue_pence bigint not null default 0 check (revenue_pence >= 0),
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Rescheduling batches (bank holidays, council delays)
-- ---------------------------------------------------------------------------
create table public.reschedule_batches (
  id uuid primary key default gen_random_uuid(),
  reason text not null,
  affected_date date not null,
  shift_days integer not null check (shift_days between -14 and 14 and shift_days <> 0),
  route_template_ids uuid[] not null default '{}',
  status public.reschedule_status not null default 'previewed',
  customer_message text,
  operator_message text,
  created_by uuid not null references public.profiles(id),
  applied_by uuid references public.profiles(id),
  applied_at timestamptz,
  undone_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.reschedule_batch_items (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references public.reschedule_batches(id) on delete cascade,
  job_id uuid not null references public.jobs(id),
  original_date date not null,
  proposed_date date not null,
  conflict text check (conflict in ('operator_unavailable', 'over_capacity', 'skip_booked', 'already_moved', 'not_schedulable')),
  include boolean not null default true,
  applied boolean not null default false,
  unique (batch_id, job_id)
);

-- ---------------------------------------------------------------------------
-- Audit and integration
-- ---------------------------------------------------------------------------
create table public.audit_logs (
  id bigint generated always as identity primary key,
  actor_id uuid,
  action text not null,
  entity_type text not null,
  entity_id text,
  before jsonb,
  after jsonb,
  reason text,
  created_at timestamptz not null default now()
);
create index audit_logs_entity_idx on public.audit_logs (entity_type, entity_id, created_at desc);

create table public.webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider in ('gocardless', 'stripe', 'stripe_connect', 'twilio')),
  event_id text not null,
  event_type text not null,
  resource_id text,
  payload jsonb not null,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  attempts integer not null default 0,
  last_error text,
  unique (provider, event_id)
);
create index webhook_events_unprocessed on public.webhook_events (received_at) where processed_at is null;

create table public.background_tasks (
  id uuid primary key default gen_random_uuid(),
  task_type text not null,
  payload jsonb not null default '{}'::jsonb,
  status public.task_status not null default 'pending',
  dedupe_key text unique,
  run_at timestamptz not null default now(),
  attempts integer not null default 0,
  max_attempts integer not null default 5,
  locked_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index background_tasks_queue_idx on public.background_tasks (status, run_at) where status in ('pending', 'failed');
create trigger background_tasks_touch before update on public.background_tasks for each row execute function public.touch_updated_at();
