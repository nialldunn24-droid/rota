-- Partners: independent businesses that fulfil bookings. `operator` is the
-- original internal name for the same thing and is kept for table and role names.

alter table public.operator_profiles
  add column business_name text check (char_length(business_name) between 2 and 120),
  add column legal_form text check (legal_form in ('sole_trader', 'partnership', 'limited_company', 'llp', 'other')),
  add column company_number text check (company_number ~ '^[A-Z0-9]{6,10}$'),
  add column vat_number text check (char_length(vat_number) <= 20),
  add column contact_name text check (char_length(contact_name) <= 120),
  add column contact_email text check (contact_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  add column contact_phone text check (contact_phone ~ '^\+?[0-9 ]{7,20}$'),
  add column address_line1 text check (char_length(address_line1) <= 200),
  add column address_line2 text check (char_length(address_line2) <= 200),
  add column town text check (char_length(town) <= 100),
  add column description text check (char_length(description) <= 1000),
  add column years_experience integer check (years_experience between 0 and 80),
  add column website text check (website ~ '^https?://'),
  add column radius_miles integer check (radius_miles between 1 and 100),
  add column working_days smallint[] not null default '{1,2,3,4,5}' check (working_days <@ '{1,2,3,4,5,6,7}'::smallint[]),
  add column start_time time not null default '08:00',
  add column end_time time not null default '17:00',
  add column max_jobs_per_day integer not null default 6 check (max_jobs_per_day between 1 and 100),
  add column max_jobs_per_week integer not null default 30 check (max_jobs_per_week between 1 and 500),
  add column accepting_work boolean not null default true,
  add column submitted_at timestamptz,
  add column review_note text check (char_length(review_note) <= 1000),
  add column terms_version text,
  add column terms_accepted_at timestamptz,
  add constraint operator_hours_order check (end_time > start_time);

create table public.partner_services (
  id uuid primary key default gen_random_uuid(),
  operator_id uuid not null references public.operator_profiles(user_id) on delete cascade,
  product_id uuid not null references public.service_products(id),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  active boolean not null default true,          -- the partner's own pause switch
  base_price_pence bigint check (base_price_pence between 100 and 1000000),
  unit_price_pence bigint not null default 0 check (unit_price_pence between 0 and 1000000),
  accepts_one_off boolean not null default true,
  accepts_recurring boolean not null default true,
  reviewed_by uuid references public.profiles(id),
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (operator_id, product_id)
);
create index partner_services_product_idx on public.partner_services (product_id) where status = 'approved' and active;
create trigger partner_services_touch before update on public.partner_services for each row execute function public.touch_updated_at();

-- Postcode area (NE), district (NE1) or sector (NE1 4) a partner works in.
create table public.partner_areas (
  operator_id uuid not null references public.operator_profiles(user_id) on delete cascade,
  code text not null check (code ~ '^[A-Z]{1,2}([0-9][0-9A-Z]?( [0-9])?)?$'),
  created_at timestamptz not null default now(),
  primary key (operator_id, code)
);
create index partner_areas_code_idx on public.partner_areas (code);

alter table public.operator_documents add column requirement_key text references public.verification_requirements(key);

-- One row per check per partner. Expiry is enforced live by matching, so a
-- lapsed insurance certificate stops new offers without anyone acting.
create table public.partner_checks (
  operator_id uuid not null references public.operator_profiles(user_id) on delete cascade,
  requirement_key text not null references public.verification_requirements(key),
  status text not null default 'pending' check (status in ('pending', 'verified', 'rejected')),
  expires_on date,
  document_id uuid references public.operator_documents(id),
  verified_by uuid references public.profiles(id),
  verified_at timestamptz,
  note text check (char_length(note) <= 500),
  updated_at timestamptz not null default now(),
  primary key (operator_id, requirement_key),
  check (status <> 'verified' or verified_at is not null)
);

insert into public.verification_requirements (key, label, description, doc_type, expires, applies_to_all, sort_order) values
  ('identity', 'Identity', 'Photo ID of the business owner or a director.', 'identity', false, true, 10),
  ('right_to_work', 'Right to work', 'Proof of the right to work in the UK.', 'right_to_work', false, true, 20),
  ('public_liability', 'Public liability insurance', 'Current certificate showing the insured business, cover level and expiry date.', 'insurance', true, false, 30),
  ('waste_carrier', 'Waste carrier registration', 'Environment Agency registration, needed to carry away waste.', 'waste_carrier', true, false, 40),
  ('dbs_basic', 'Basic DBS check', 'Basic disclosure for people working inside customers'' homes.', 'other', false, false, 50),
  ('trade_qualification', 'Trade qualification', 'Certificate or evidence of competence for this work.', 'other', false, false, 60);

-- The four original vetting timestamps stay in step for the bin-round console.
create or replace function public.sync_partner_check() returns trigger
language plpgsql security definer set search_path = public as $$
declare stamp timestamptz := case when new.status = 'verified' then new.verified_at end;
begin
  update public.operator_profiles set
    insurance_verified_at = case when new.requirement_key = 'public_liability' then stamp else insurance_verified_at end,
    identity_verified_at = case when new.requirement_key = 'identity' then stamp else identity_verified_at end,
    right_to_work_verified_at = case when new.requirement_key = 'right_to_work' then stamp else right_to_work_verified_at end,
    waste_compliance_confirmed_at = case when new.requirement_key = 'waste_carrier' then stamp else waste_compliance_confirmed_at end
  where user_id = new.operator_id;
  return new;
end $$;

insert into public.partner_checks (operator_id, requirement_key, status, verified_at)
select o.user_id, v.key, 'verified', v.at from public.operator_profiles o
cross join lateral (values ('public_liability', o.insurance_verified_at), ('identity', o.identity_verified_at),
  ('right_to_work', o.right_to_work_verified_at), ('waste_carrier', o.waste_compliance_confirmed_at)) v(key, at)
where v.at is not null on conflict do nothing;

create trigger partner_checks_sync after insert or update on public.partner_checks
  for each row execute function public.sync_partner_check();
create trigger partner_checks_touch before update on public.partner_checks for each row execute function public.touch_updated_at();

-- Insurance is not needed for every category, so it is no longer a condition of
-- being a partner. It is still a condition of running a bin round, and of any
-- service whose requirements include it.
alter table public.operator_profiles drop constraint operator_approval_requires_vetting;
alter table public.operator_profiles add constraint operator_approval_requires_baseline check (
  status <> 'approved' or (identity_verified_at is not null and right_to_work_verified_at is not null));

create or replace function public.guard_round_insurance() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.operator_id is not null and (tg_op = 'INSERT' or new.operator_id is distinct from old.operator_id)
     and not exists (select 1 from public.operator_profiles where user_id = new.operator_id and insurance_verified_at is not null) then
    raise exception 'vetting_incomplete: bin rounds need verified public liability insurance' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger operator_coverage_insured before insert or update on public.operator_coverage
  for each row execute function public.guard_round_insurance();
create trigger routes_insured before insert or update on public.routes
  for each row execute function public.guard_round_insurance();

-- ---------------------------------------------------------------------------
-- Matching building blocks
-- ---------------------------------------------------------------------------
create or replace function public.miles_between(lat1 double precision, lng1 double precision, lat2 double precision, lng2 double precision)
returns double precision language sql immutable as $$
  select 3958.8 * 2 * asin(least(1, sqrt(power(sin(radians(lat2 - lat1) / 2), 2)
    + cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2))))
$$;

create or replace function public.partner_covers(p_operator uuid, p_postcode text, p_lat double precision, p_lng double precision)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.partner_areas a where a.operator_id = p_operator and a.code in (
      public.postcode_sector(p_postcode), split_part(public.normalise_postcode(p_postcode), ' ', 1),
      substring(public.normalise_postcode(p_postcode) from '^[A-Z]+')))
    or exists (select 1 from public.operator_profiles o where o.user_id = p_operator and o.radius_miles is not null
      and o.home_lat is not null and p_lat is not null
      and public.miles_between(o.home_lat, o.home_lng, p_lat, p_lng) <= o.radius_miles)
$$;

-- Checks still missing or out of date for a service. Empty = eligible.
create or replace function public.partner_missing_checks(p_operator uuid, p_product uuid) returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(r.key), '{}') from (select public.required_checks(p_product) as key) r
  where not exists (select 1 from public.partner_checks c where c.operator_id = p_operator and c.requirement_key = r.key
    and c.status = 'verified' and (c.expires_on is null or c.expires_on >= public.uk_today()))
$$;

-- ---------------------------------------------------------------------------
-- Access: partners read their own rows, staff read all, writes go through functions.
-- ---------------------------------------------------------------------------
do $$ declare t text; begin
  foreach t in array array['partner_services', 'partner_areas', 'partner_checks'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy "own or staff" on public.%I for select using (operator_id = auth.uid() or public.is_staff())', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Partner self-service
-- ---------------------------------------------------------------------------
create or replace function public.my_partner() returns public.operator_profiles
language plpgsql stable security definer set search_path = public as $$
declare o public.operator_profiles;
begin
  select * into o from public.operator_profiles where user_id = auth.uid();
  if not found or o.status = 'offboarded' then raise exception 'partner not found' using errcode = '42501'; end if;
  return o;
end $$;

-- Starts or edits an application. Legal identity is locked once approved.
create or replace function public.partner_save_business(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare o public.operator_profiles; uid uuid := auth.uid();
begin
  if uid is null then raise exception 'sign in required' using errcode = '42501'; end if;
  select * into o from public.operator_profiles where user_id = uid for update;
  if o.status = 'offboarded' then raise exception 'partner not found' using errcode = '42501'; end if;
  if o.user_id is null then
    insert into public.operator_profiles (user_id, display_name, status) values (uid, trim(p->>'business_name'), 'applicant');
    insert into public.user_roles (user_id, role) values (uid, 'operator') on conflict do nothing;
    perform public.audit('partner.apply', 'operator', uid::text, null, null, null);
  end if;
  if o.status in ('approved', 'suspended') then
    update public.operator_profiles set
      contact_name = nullif(trim(p->>'contact_name'), ''), contact_email = lower(nullif(trim(p->>'contact_email'), '')),
      contact_phone = nullif(trim(p->>'contact_phone'), ''), address_line1 = nullif(trim(p->>'address_line1'), ''),
      address_line2 = nullif(trim(p->>'address_line2'), ''), town = nullif(trim(p->>'town'), ''),
      description = nullif(trim(p->>'description'), ''), years_experience = nullif(p->>'years_experience', '')::integer,
      website = nullif(trim(p->>'website'), '') where user_id = uid;
  else
    update public.operator_profiles set
      business_name = trim(p->>'business_name'), display_name = trim(p->>'business_name'), trading_name = trim(p->>'business_name'),
      legal_form = p->>'legal_form', company_number = upper(nullif(replace(p->>'company_number', ' ', ''), '')),
      vat_number = nullif(trim(p->>'vat_number'), ''),
      contact_name = nullif(trim(p->>'contact_name'), ''), contact_email = lower(nullif(trim(p->>'contact_email'), '')),
      contact_phone = nullif(trim(p->>'contact_phone'), ''), address_line1 = nullif(trim(p->>'address_line1'), ''),
      address_line2 = nullif(trim(p->>'address_line2'), ''), town = nullif(trim(p->>'town'), ''),
      description = nullif(trim(p->>'description'), ''), years_experience = nullif(p->>'years_experience', '')::integer,
      website = nullif(trim(p->>'website'), '') where user_id = uid;
  end if;
end $$;

create or replace function public.partner_save_service(p_product uuid, p_base bigint, p_unit bigint, p_active boolean,
  p_one_off boolean, p_recurring boolean) returns public.partner_services
language plpgsql security definer set search_path = public as $$
declare o public.operator_profiles := public.my_partner(); prod public.service_products; s public.partner_services;
begin
  select * into prod from public.service_products where id = p_product and active;
  if not found then raise exception 'service not available' using errcode = 'P0002'; end if;
  if prod.pricing_source = 'partner' and p_base is null then raise exception 'price required' using errcode = '22023'; end if;
  insert into public.partner_services (operator_id, product_id, base_price_pence, unit_price_pence, active, accepts_one_off, accepts_recurring)
  values (o.user_id, p_product, case when prod.pricing_source = 'partner' then p_base end,
    case when prod.pricing_source = 'partner' and prod.unit_label is not null then coalesce(p_unit, 0) else 0 end,
    p_active, p_one_off, p_recurring)
  on conflict (operator_id, product_id) do update set base_price_pence = excluded.base_price_pence,
    unit_price_pence = excluded.unit_price_pence, active = excluded.active, accepts_one_off = excluded.accepts_one_off,
    accepts_recurring = excluded.accepts_recurring,
    status = case when partner_services.status = 'rejected' then 'pending' else partner_services.status end
  returning * into s;
  return s;
end $$;

create or replace function public.partner_remove_service(p_product uuid) returns void
language plpgsql security definer set search_path = public as $$
declare o public.operator_profiles := public.my_partner();
begin
  delete from public.partner_services where operator_id = o.user_id and product_id = p_product;
end $$;

create or replace function public.partner_save_coverage(p_codes text[], p_radius integer, p_base_postcode text,
  p_lat double precision, p_lng double precision) returns void
language plpgsql security definer set search_path = public as $$
declare o public.operator_profiles := public.my_partner(); c text; clean text[] := '{}'; base text := public.normalise_postcode(p_base_postcode);
begin
  foreach c in array coalesce(p_codes, '{}') loop
    c := upper(regexp_replace(trim(c), '\s+', ' ', 'g'));
    continue when c = '';
    if c !~ '^[A-Z]{1,2}([0-9][0-9A-Z]?( [0-9])?)?$' then
      raise exception 'invalid_area: %', c using errcode = '22023';
    end if;
    clean := clean || c;
  end loop;
  if array_length(clean, 1) > 200 then raise exception 'too many areas' using errcode = '22023'; end if;
  if p_radius is not null and (base is null or p_lat is null) then
    raise exception 'base_postcode_needed: a radius needs a postcode we can place on the map' using errcode = '22023';
  end if;
  update public.operator_profiles set home_postcode = base, home_lat = p_lat, home_lng = p_lng, radius_miles = p_radius where user_id = o.user_id;
  delete from public.partner_areas where operator_id = o.user_id and not (code = any(clean));
  insert into public.partner_areas (operator_id, code) select distinct o.user_id, x from unnest(clean) x on conflict do nothing;
end $$;

create or replace function public.partner_save_availability(p_days smallint[], p_start time, p_end time,
  p_max_day integer, p_max_week integer, p_accepting boolean) returns void
language plpgsql security definer set search_path = public as $$
declare o public.operator_profiles := public.my_partner();
begin
  if coalesce(array_length(p_days, 1), 0) = 0 then raise exception 'choose at least one working day' using errcode = '22023'; end if;
  update public.operator_profiles set working_days = p_days, start_time = p_start, end_time = p_end,
    max_jobs_per_day = p_max_day, max_jobs_per_week = p_max_week, accepting_work = p_accepting where user_id = o.user_id;
end $$;

create or replace function public.partner_add_document(p_requirement text, p_path text, p_expires date) returns uuid
language plpgsql security definer set search_path = public as $$
declare o public.operator_profiles := public.my_partner(); r public.verification_requirements; d uuid;
begin
  select * into r from public.verification_requirements where key = p_requirement;
  if not found then raise exception 'unknown requirement' using errcode = '22023'; end if;
  if p_path not like o.user_id::text || '/%' or not exists (select 1 from storage.objects where bucket_id = 'operator-documents' and name = p_path) then
    raise exception 'document not uploaded' using errcode = '22023';
  end if;
  if r.expires and p_expires is null then raise exception 'expiry date required' using errcode = '22023'; end if;
  if p_expires < public.uk_today() then raise exception 'this document has already expired' using errcode = '22023'; end if;
  insert into public.operator_documents (operator_id, doc_type, requirement_key, storage_path, expires_on)
  values (o.user_id, r.doc_type, p_requirement, p_path, p_expires) returning id into d;
  -- A renewal never downgrades a check that is still valid; staff review the new document.
  insert into public.partner_checks (operator_id, requirement_key, status, document_id) values (o.user_id, p_requirement, 'pending', d)
  on conflict (operator_id, requirement_key) do update set document_id = excluded.document_id, status = 'pending', note = null, verified_at = null
    where partner_checks.status = 'rejected' or partner_checks.expires_on < public.uk_today() or partner_checks.status = 'pending';
  return d;
end $$;

-- What still blocks submission. Drives the onboarding checklist and the server-side gate.
create or replace function public.partner_application_gaps(p_operator uuid) returns text[]
language plpgsql stable security definer set search_path = public as $$
declare o public.operator_profiles; g text[] := '{}'; k text;
begin
  if p_operator is distinct from auth.uid() and not public.is_staff() and not public.is_service_role() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into o from public.operator_profiles where user_id = p_operator;
  if not found or o.business_name is null or o.legal_form is null or o.contact_name is null or o.contact_email is null
     or o.contact_phone is null or o.address_line1 is null or o.town is null or o.description is null then g := g || 'business'::text; end if;
  if o.legal_form in ('limited_company', 'llp') and o.company_number is null then g := g || 'company_number'::text; end if;
  if not exists (select 1 from public.partner_services where operator_id = p_operator) then g := g || 'services'::text; end if;
  if o.radius_miles is null and not exists (select 1 from public.partner_areas where operator_id = p_operator) then g := g || 'coverage'::text; end if;
  for k in select distinct x from (
      select key x from public.verification_requirements where applies_to_all
      union select public.required_checks(s.product_id) from public.partner_services s where s.operator_id = p_operator) r
      where not exists (select 1 from public.partner_checks c where c.operator_id = p_operator and c.requirement_key = r.x
        and c.status <> 'rejected' and (c.status = 'pending' or c.expires_on is null or c.expires_on >= public.uk_today())) loop
    g := g || ('document:' || k);
  end loop;
  return g;
end $$;

create or replace function public.partner_submit_application(p_terms_version text) returns void
language plpgsql security definer set search_path = public as $$
declare o public.operator_profiles := public.my_partner(); g text[]; a uuid;
begin
  if o.status <> 'applicant' then raise exception 'application already decided' using errcode = 'P0001'; end if;
  if coalesce(p_terms_version, '') = '' then raise exception 'partner terms must be accepted' using errcode = '22023'; end if;
  g := public.partner_application_gaps(o.user_id);
  if array_length(g, 1) > 0 then raise exception 'application_incomplete: %', array_to_string(g, ', ') using errcode = 'P0001'; end if;
  update public.operator_profiles set submitted_at = now(), review_note = null, terms_version = p_terms_version, terms_accepted_at = now()
   where user_id = o.user_id;
  perform public.audit('partner.submit', 'operator', o.user_id::text, null, jsonb_build_object('terms_version', p_terms_version), null);
  for a in select user_id from public.user_roles where role = 'admin' loop
    perform public.notify('admin_partner_application', a, jsonb_build_object('business', o.business_name),
      'partner_application:' || o.user_id || ':' || a || ':' || extract(epoch from now())::bigint);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Staff decisions
-- ---------------------------------------------------------------------------
create or replace function public.admin_set_partner_check(p_operator uuid, p_requirement text, p_status text, p_expires date, p_note text)
returns void
language plpgsql security definer set search_path = public as $$
declare before_row public.partner_checks; after_row public.partner_checks; r public.verification_requirements; st public.operator_status;
begin
  perform public.require_admin();
  select * into r from public.verification_requirements where key = p_requirement;
  if not found then raise exception 'unknown check' using errcode = '22023'; end if;
  if p_status = 'verified' and r.expires and p_expires is null then raise exception 'expiry date required' using errcode = '22023'; end if;
  if p_status = 'verified' and p_expires < public.uk_today() then raise exception 'this document has already expired' using errcode = '22023'; end if;
  if p_status = 'rejected' and coalesce(length(trim(p_note)), 0) = 0 then raise exception 'reason required' using errcode = '22023'; end if;
  select status into st from public.operator_profiles where user_id = p_operator for update;
  if not found then raise exception 'operator not found' using errcode = 'P0002'; end if;
  if st = 'approved' and p_status <> 'verified' and r.applies_to_all then
    raise exception 'suspend the operator before removing a required check' using errcode = 'P0001';
  end if;
  select * into before_row from public.partner_checks where operator_id = p_operator and requirement_key = p_requirement;
  insert into public.partner_checks (operator_id, requirement_key, status, expires_on, verified_by, verified_at, note)
  values (p_operator, p_requirement, p_status, p_expires, auth.uid(), case when p_status = 'verified' then now() end, nullif(trim(p_note), ''))
  on conflict (operator_id, requirement_key) do update set status = excluded.status, expires_on = excluded.expires_on,
    verified_by = excluded.verified_by, verified_at = excluded.verified_at, note = excluded.note
  returning * into after_row;
  update public.operator_documents set status = case p_status when 'verified' then 'verified' when 'rejected' then 'rejected' else 'pending' end::public.document_status,
    verified_by = auth.uid(), verified_at = case when p_status = 'verified' then now() end, notes = nullif(trim(p_note), '')
  where id = (select id from public.operator_documents where operator_id = p_operator and requirement_key = p_requirement order by created_at desc limit 1);
  perform public.audit('partner.check', 'operator', p_operator::text, to_jsonb(before_row), to_jsonb(after_row), p_note);
end $$;

create or replace function public.admin_set_partner_service(p_operator uuid, p_product uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
declare b public.partner_services; missing text[];
begin
  perform public.require_admin();
  select * into b from public.partner_services where operator_id = p_operator and product_id = p_product for update;
  if not found then raise exception 'service not found' using errcode = 'P0002'; end if;
  missing := public.partner_missing_checks(p_operator, p_product);
  if p_status = 'approved' and array_length(missing, 1) > 0 then
    raise exception 'vetting_incomplete: this service still needs %', array_to_string(missing, ', ') using errcode = 'P0001';
  end if;
  update public.partner_services set status = p_status, reviewed_by = auth.uid(), reviewed_at = now() where id = b.id;
  perform public.audit('partner.service', 'operator', p_operator::text, to_jsonb(b), jsonb_build_object('product_id', p_product, 'status', p_status), null);
end $$;

-- Asks an applicant for changes; they can edit and resubmit.
create or replace function public.admin_return_application(p_operator uuid, p_note text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_admin();
  if coalesce(length(trim(p_note)), 0) = 0 then raise exception 'reason required' using errcode = '22023'; end if;
  update public.operator_profiles set submitted_at = null, review_note = trim(p_note) where user_id = p_operator and status = 'applicant';
  if not found then raise exception 'operator not found' using errcode = 'P0002'; end if;
  perform public.audit('partner.returned', 'operator', p_operator::text, null, null, p_note);
  perform public.notify('partner_changes_needed', p_operator, jsonb_build_object('note', trim(p_note)),
    'partner_returned:' || p_operator || ':' || extract(epoch from now())::bigint);
end $$;

-- Original vetting toggle, now backed by partner_checks.
create or replace function public.admin_set_operator_check(p_operator uuid, p_check text, p_verified boolean)
returns public.operator_profiles
language plpgsql security definer set search_path = public as $$
declare before_row public.operator_profiles; o public.operator_profiles; k text;
begin
  perform public.require_admin();
  k := case p_check when 'insurance' then 'public_liability' when 'waste' then 'waste_carrier' when 'identity' then 'identity' when 'right_to_work' then 'right_to_work' end;
  if k is null then raise exception 'unknown check' using errcode = '22023'; end if;
  select * into before_row from public.operator_profiles where user_id = p_operator for update;
  if not found then raise exception 'operator not found' using errcode = 'P0002'; end if;
  if before_row.status = 'approved' and not p_verified and p_check <> 'waste' then
    raise exception 'suspend the operator before removing a required check' using errcode = 'P0001';
  end if;
  insert into public.partner_checks (operator_id, requirement_key, status, verified_by, verified_at)
  values (p_operator, k, case when p_verified then 'verified' else 'pending' end, auth.uid(), case when p_verified then now() end)
  on conflict (operator_id, requirement_key) do update set status = excluded.status, verified_by = excluded.verified_by, verified_at = excluded.verified_at;
  select * into o from public.operator_profiles where user_id = p_operator;
  perform public.audit('operator.check', 'operator', p_operator::text, to_jsonb(before_row), to_jsonb(o), p_check);
  return o;
end $$;

create or replace function public.admin_set_operator_status(p_operator uuid, p_status public.operator_status, p_reason text default null)
returns public.operator_profiles
language plpgsql security definer set search_path = public as $$
declare before_row public.operator_profiles; o public.operator_profiles; future_jobs integer; n integer := 0;
begin
  perform public.require_admin();
  select * into before_row from public.operator_profiles where user_id = p_operator for update;
  if not found then raise exception 'operator not found' using errcode = 'P0002'; end if;
  if p_status <> 'approved' and coalesce(length(trim(p_reason)), 0) = 0 then raise exception 'reason required' using errcode = '22023'; end if;
  begin
    update public.operator_profiles set status = p_status,
      approved_at = case when p_status = 'approved' then coalesce(approved_at, now()) else approved_at end,
      approved_by = case when p_status = 'approved' then coalesce(approved_by, auth.uid()) else approved_by end
    where user_id = p_operator returning * into o;
  exception when check_violation then
    raise exception 'vetting_incomplete: identity and right to work must be verified first' using errcode = 'P0001';
  end;
  if p_status = 'approved' and before_row.status = 'applicant' then
    -- Requested services whose own checks are complete go live with the partner; the rest stay pending.
    update public.partner_services set status = 'approved', reviewed_by = auth.uid(), reviewed_at = now()
     where operator_id = p_operator and status = 'pending' and public.partner_missing_checks(p_operator, product_id) = '{}';
    get diagnostics n = row_count;
    perform public.notify('partner_approved', p_operator, '{}'::jsonb, 'partner_approved:' || p_operator);
  end if;
  select count(*) into future_jobs from public.jobs where operator_id = p_operator and service_date >= public.uk_today() and status = 'scheduled';
  perform public.audit('operator.status', 'operator', p_operator::text, to_jsonb(before_row),
    to_jsonb(o) || jsonb_build_object('future_jobs', future_jobs, 'services_approved', n), p_reason);
  return o;
end $$;

create or replace function public.admin_set_commission(p_product uuid, p_operator uuid, p_bps integer, p_effective_from date, p_note text)
returns void
language plpgsql security definer set search_path = public as $$
declare prev public.commission_rules;
begin
  perform public.require_admin();
  if p_product is null and p_operator is null then raise exception 'change the default rate in Settings' using errcode = '22023'; end if;
  if p_effective_from < public.uk_today() then raise exception 'commission cannot change retrospectively' using errcode = '22023'; end if;
  select * into prev from public.commission_rules where product_id is not distinct from p_product and operator_id is not distinct from p_operator
     and (effective_to is null or effective_to > p_effective_from) order by effective_from desc limit 1 for update;
  -- p_bps null removes the rule from that date, falling back to the next most specific one.
  if prev.id is not null and prev.effective_from >= p_effective_from then
    if p_bps is null then delete from public.commission_rules where id = prev.id;
    else update public.commission_rules set commission_bps = p_bps, note = p_note, created_by = auth.uid(), effective_from = p_effective_from where id = prev.id; end if;
  else
    update public.commission_rules set effective_to = p_effective_from where id = prev.id;
    if p_bps is not null then
      insert into public.commission_rules (product_id, operator_id, commission_bps, effective_from, note, created_by)
      values (p_product, p_operator, p_bps, p_effective_from, p_note, auth.uid());
    end if;
  end if;
  perform public.audit('commission.set', 'commission_rule', coalesce(p_operator::text, '*') || ':' || coalesce(p_product::text, '*'), to_jsonb(prev),
    jsonb_build_object('commission_bps', p_bps, 'effective_from', p_effective_from), p_note);
end $$;

grant execute on function public.required_checks(uuid) to anon, authenticated;
grant execute on function public.partner_save_business(jsonb), public.partner_save_service(uuid, bigint, bigint, boolean, boolean, boolean),
  public.partner_remove_service(uuid), public.partner_save_coverage(text[], integer, text, double precision, double precision),
  public.partner_save_availability(smallint[], time, time, integer, integer, boolean), public.partner_add_document(text, text, date),
  public.partner_application_gaps(uuid), public.partner_submit_application(text),
  public.admin_set_partner_check(uuid, text, text, date, text), public.admin_set_partner_service(uuid, uuid, text),
  public.admin_return_application(uuid, text), public.admin_set_commission(uuid, uuid, integer, date, text) to authenticated;
grant execute on all functions in schema public to service_role;
