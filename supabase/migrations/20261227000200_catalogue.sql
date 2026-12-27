-- Marketplace catalogue: everything that makes one service different from
-- another is data, edited in Admin > Services. No service rules live in code.

-- ---------------------------------------------------------------------------
-- Categories and services
-- ---------------------------------------------------------------------------
alter table public.service_categories alter column kind drop not null;
alter table public.service_categories
  add column description text check (char_length(description) <= 600),
  add column icon text not null default 'home' check (icon ~ '^[a-z-]+$'),
  add column sort_order integer not null default 100;

alter table public.service_products
  add column short_description text check (char_length(short_description) <= 160),
  add column image_url text check (image_url is null or image_url ~ '^(/|https://)'),
  -- one_off: single visits. recurring: subscription only. both: customer chooses.
  add column booking_type text not null default 'one_off' check (booking_type in ('one_off', 'recurring', 'both')),
  -- route: served by a scheduled round where one covers the postcode, otherwise by partner matching.
  add column fulfilment text not null default 'partner' check (fulfilment in ('partner', 'route')),
  -- platform: ROTA sets one price. partner: each partner sets their own and the customer chooses.
  add column pricing_source text not null default 'partner' check (pricing_source in ('platform', 'partner')),
  add column unit_label text check (char_length(unit_label) <= 40),   -- null = fixed price
  add column included_units integer not null default 1 check (included_units between 0 and 1000),
  add column distribution text not null default 'first_to_accept' check (distribution in ('first_to_accept', 'sequential', 'manual')),
  add column offer_expiry_hours integer not null default 24 check (offer_expiry_hours between 1 and 168),
  add column lead_days integer check (lead_days between 0 and 60),              -- null = platform default
  add column cancel_cutoff_hours integer check (cancel_cutoff_hours between 0 and 336), -- null = platform default
  add column requires_photo boolean not null default true,
  add column includes text[] not null default '{}',
  add column excludes text[] not null default '{}',
  add column featured boolean not null default false,
  add column sort_order integer not null default 100,
  add column updated_at timestamptz not null default now();
create trigger service_products_touch before update on public.service_products
  for each row execute function public.touch_updated_at();

-- `kind` predates booking_type and is still read by bin rounds and campaigns.
create or replace function public.sync_product_kind() returns trigger language plpgsql as $$
begin
  new.kind := case when new.booking_type = 'recurring' then 'recurring' else 'one_off' end::public.product_kind;
  return new;
end $$;
update public.service_products set booking_type = 'recurring' where kind = 'recurring';
create trigger service_products_kind before insert or update of booking_type on public.service_products
  for each row execute function public.sync_product_kind();

alter table public.pricing_rules add column unit_price_pence bigint not null default 0 check (unit_price_pence >= 0);
alter table public.service_area_pricing add column unit_price_pence bigint not null default 0 check (unit_price_pence >= 0);

create table public.service_frequencies (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.service_products(id) on delete cascade,
  label text not null check (char_length(label) between 2 and 40),
  interval_days integer not null check (interval_days between 7 and 366),
  price_bps integer not null default 10000 check (price_bps between 1000 and 30000), -- per-visit price vs the standard price
  sort_order integer not null default 100,
  active boolean not null default true,
  unique (product_id, interval_days)
);

-- Booking questionnaire. price_role lets an answer change the price:
--   quantity:   a number multiplied by the unit price beyond included_units
--   multiplier: a choice whose option carries price_bps (12500 = 25% more)
create table public.service_questions (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.service_products(id) on delete cascade,
  key text not null check (key ~ '^[a-z][a-z0-9_]{0,39}$'),
  label text not null check (char_length(label) between 2 and 160),
  help text check (char_length(help) <= 300),
  kind text not null check (kind in ('text', 'textarea', 'number', 'select', 'multiselect', 'boolean', 'photo')),
  options jsonb not null default '[]'::jsonb check (jsonb_typeof(options) = 'array'),
  required boolean not null default false,
  min_value integer,
  max_value integer,
  price_role text not null default 'none' check (price_role in ('none', 'quantity', 'multiplier')),
  sort_order integer not null default 100,
  active boolean not null default true,
  unique (product_id, key),
  check (price_role <> 'quantity' or kind = 'number'),
  check (price_role <> 'multiplier' or kind = 'select'),
  check (kind not in ('select', 'multiselect') or jsonb_array_length(options) > 0)
);

-- ---------------------------------------------------------------------------
-- What a partner must prove before doing a service. Differs by category and service.
-- ---------------------------------------------------------------------------
create table public.verification_requirements (
  key text primary key check (key ~ '^[a-z_]+$'),
  label text not null,
  description text,
  doc_type public.document_type not null default 'other',
  expires boolean not null default false,
  applies_to_all boolean not null default false,
  sort_order integer not null default 100
);
create table public.category_requirements (
  category_id uuid not null references public.service_categories(id) on delete cascade,
  requirement_key text not null references public.verification_requirements(key),
  primary key (category_id, requirement_key)
);
create table public.product_requirements (
  product_id uuid not null references public.service_products(id) on delete cascade,
  requirement_key text not null references public.verification_requirements(key),
  primary key (product_id, requirement_key)
);

create or replace function public.required_checks(p_product uuid) returns setof text
language sql stable security definer set search_path = public as $$
  select key from public.verification_requirements where applies_to_all
  union
  select cr.requirement_key from public.category_requirements cr
    join public.service_products p on p.category_id = cr.category_id where p.id = p_product
  union
  select requirement_key from public.product_requirements where product_id = p_product
$$;

-- ---------------------------------------------------------------------------
-- Commission. The most specific rule in force wins:
--   partner + service > partner > service > platform_settings.commission_bps
-- ---------------------------------------------------------------------------
create table public.commission_rules (
  id uuid primary key default gen_random_uuid(),
  product_id uuid references public.service_products(id),
  operator_id uuid references public.operator_profiles(user_id) on delete cascade,
  commission_bps integer not null check (commission_bps between 0 and 10000),
  effective_from date not null default current_date,
  effective_to date,
  note text check (char_length(note) <= 300),
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  check (product_id is not null or operator_id is not null),
  check (effective_to is null or effective_to > effective_from)
);
create unique index commission_rules_unique on public.commission_rules (
  coalesce(product_id, '00000000-0000-0000-0000-000000000000'::uuid),
  coalesce(operator_id, '00000000-0000-0000-0000-000000000000'::uuid), effective_from);

create or replace function public.commission_for(p_product uuid, p_operator uuid, p_on date default null) returns integer
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select commission_bps from public.commission_rules
      where (product_id is null or product_id = p_product) and (operator_id is null or operator_id = p_operator)
        and effective_from <= coalesce(p_on, public.uk_today())
        and (effective_to is null or effective_to > coalesce(p_on, public.uk_today()))
      order by (operator_id is not null) desc, (product_id is not null) desc, effective_from desc limit 1),
    (select commission_bps from public.platform_settings where id))
$$;

-- ---------------------------------------------------------------------------
-- Geography. Regions group postcode districts for launch planning and
-- reporting only: availability always comes from partner coverage.
-- ---------------------------------------------------------------------------
create table public.regions (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9-]+$'),
  name text not null,
  districts text[] not null default '{}',
  status text not null default 'planned' check (status in ('live', 'planned', 'paused')),
  sort_order integer not null default 100,
  created_at timestamptz not null default now()
);

-- Anonymous, aggregated demand. Holds no personal data.
create table public.demand_searches (
  search_date date not null default current_date,
  sector text not null,
  district text not null,
  product_slug text not null default '',
  searches integer not null default 0,
  uncovered integer not null default 0,
  primary key (search_date, sector, product_slug)
);

alter table public.waitlist_entries add column product_id uuid references public.service_products(id);
alter table public.waitlist_entries drop constraint waitlist_entries_email_postcode_key;
create unique index waitlist_unique_interest on public.waitlist_entries (email, postcode, product_id) nulls not distinct;

-- ---------------------------------------------------------------------------
-- Access
-- ---------------------------------------------------------------------------
do $$ declare t text; begin
  foreach t in array array['service_frequencies', 'service_questions', 'verification_requirements', 'category_requirements',
    'product_requirements', 'commission_rules', 'regions', 'demand_searches'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;
grant select on public.service_frequencies, public.service_questions, public.verification_requirements,
  public.category_requirements, public.product_requirements, public.regions to anon, authenticated;
create policy "frequencies readable" on public.service_frequencies for select using (true);
create policy "questions readable" on public.service_questions for select using (true);
create policy "requirements readable" on public.verification_requirements for select using (true);
create policy "category requirements readable" on public.category_requirements for select using (true);
create policy "product requirements readable" on public.product_requirements for select using (true);
create policy "regions readable" on public.regions for select using (true);
-- Partners may see the rules that apply to them; only admins change them (through functions).
grant select on public.commission_rules, public.demand_searches to authenticated;
create policy "commission staff or own" on public.commission_rules for select using (public.is_staff() or operator_id = auth.uid());
create policy "demand staff" on public.demand_searches for select using (public.is_staff());
