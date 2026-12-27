-- Booking requests: a customer asks for a service, approved partners are
-- offered it, one accepts. The accepted request then drives the existing
-- service_orders / subscriptions / jobs / earnings pipeline.

create table public.booking_requests (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique default 'R' || upper(substr(encode(gen_random_bytes(5), 'hex'), 1, 8)),
  customer_id uuid not null references public.customer_profiles(user_id),
  property_id uuid not null references public.properties(id),
  product_id uuid not null references public.service_products(id),
  kind text not null check (kind in ('one_off', 'recurring')),
  frequency_id uuid references public.service_frequencies(id),
  interval_days integer,
  requested_date date not null,
  answers jsonb not null default '[]'::jsonb,        -- [{key,label,value,display}] as answered, labels included
  photo_paths text[] not null default '{}',
  -- Terms snapshot. Later catalogue, price or commission changes never rewrite these.
  price_pence bigint not null check (price_pence > 0),   -- per visit
  pricing_source text not null,
  distribution text not null,
  approval_text text not null,
  payment_method text not null check (payment_method in ('stripe_card', 'gocardless_mandate', 'new_mandate')),
  chosen_operator_id uuid references public.operator_profiles(user_id),
  status text not null default 'open' check (status in ('open', 'accepted', 'unmatched', 'unfilled', 'cancelled')),
  operator_id uuid references public.operator_profiles(user_id),
  accepted_at timestamptz,
  commission_bps integer check (commission_bps between 0 and 10000),
  partner_snapshot jsonb,
  pay_by timestamptz,
  unmatched_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((kind = 'recurring') = (interval_days is not null)),
  check ((status = 'accepted') <= (operator_id is not null and accepted_at is not null and commission_bps is not null))
);
create index booking_requests_customer_idx on public.booking_requests (customer_id, created_at desc);
create index booking_requests_status_idx on public.booking_requests (status, created_at);
create index booking_requests_operator_idx on public.booking_requests (operator_id) where operator_id is not null;
create trigger booking_requests_touch before update on public.booking_requests for each row execute function public.touch_updated_at();

create table public.booking_offers (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.booking_requests(id) on delete cascade,
  operator_id uuid not null references public.operator_profiles(user_id),
  status text not null default 'offered' check (status in ('offered', 'accepted', 'declined', 'withdrawn', 'expired')),
  decline_reason text check (char_length(decline_reason) <= 300),
  offered_at timestamptz not null default now(),
  expires_at timestamptz not null,
  responded_at timestamptz,
  unique (request_id, operator_id)
);
create index booking_offers_operator_idx on public.booking_offers (operator_id, status);
create index booking_offers_expiry_idx on public.booking_offers (expires_at) where status = 'offered';
-- The database, not the app, guarantees that only one partner can hold a booking.
create unique index booking_offers_one_accepted on public.booking_offers (request_id) where status = 'accepted';

-- One Direct Debit mandate per customer can back many services.
create table public.customer_mandates (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customer_profiles(user_id),
  gocardless_mandate_id text not null unique,
  status text not null default 'active' check (status in ('active', 'inactive')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index customer_mandates_customer_idx on public.customer_mandates (customer_id) where status = 'active';
create trigger customer_mandates_touch before update on public.customer_mandates for each row execute function public.touch_updated_at();
insert into public.customer_mandates (customer_id, gocardless_mandate_id)
  select customer_id, gocardless_mandate_id from public.subscriptions
  where gocardless_mandate_id is not null and status in ('active', 'paused') on conflict do nothing;

alter table public.service_orders add column request_id uuid unique references public.booking_requests(id);
alter table public.subscriptions
  add column request_id uuid unique references public.booking_requests(id),
  add column operator_id uuid references public.operator_profiles(user_id),
  add column commission_bps integer check (commission_bps between 0 and 10000),
  -- monthly: fixed monthly Direct Debit (bin rounds). per_visit: charged after each completed visit.
  add column billing_mode text not null default 'monthly' check (billing_mode in ('monthly', 'per_visit')),
  add column visit_price_pence bigint check (visit_price_pence > 0),
  add column frequency_id uuid references public.service_frequencies(id),
  add column cycle_base integer not null default 0,
  add constraint subscriptions_visit_price check (billing_mode = 'monthly' or visit_price_pence is not null);
alter table public.subscriptions drop constraint subscriptions_bin_count_check;
alter table public.subscriptions add constraint subscriptions_bin_count_check check (bin_count between 0 and 10);
-- Many services per home; the same service only once per home.
drop index public.subscriptions_one_live_per_property;
create unique index subscriptions_one_live_per_service on public.subscriptions (property_id, product_id) where status <> 'cancelled';
-- A mandate now backs several subscriptions, so it is no longer unique here.
alter table public.subscriptions drop constraint subscriptions_gocardless_mandate_id_key;
create index subscriptions_mandate_idx on public.subscriptions (gocardless_mandate_id);

alter table public.jobs
  add column request_id uuid references public.booking_requests(id),
  add column hold text check (hold in ('paused', 'arrears'));
create index jobs_request_idx on public.jobs (request_id) where request_id is not null;
alter table public.payment_transactions add column job_id uuid references public.jobs(id);
create index payment_transactions_job_idx on public.payment_transactions (job_id) where job_id is not null;

alter table public.properties
  add column label text check (char_length(label) <= 60),
  add column property_type text check (property_type in ('terraced', 'semi_detached', 'detached', 'flat', 'bungalow', 'other')),
  add column bedrooms integer check (bedrooms between 0 and 20),
  add column notes text check (char_length(notes) <= 1000);

-- Messages between customer and partner stay on ROTA, so neither side needs the other's contact details.
create table public.booking_messages (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.booking_requests(id),
  sender_id uuid not null references public.profiles(id),
  sender_role text not null check (sender_role in ('customer', 'partner', 'rota')),
  body text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index booking_messages_request_idx on public.booking_messages (request_id, created_at);
create trigger booking_messages_immutable before update or delete on public.booking_messages for each row execute function public.forbid_mutation();

create table public.support_tickets (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique default 'T' || upper(substr(encode(gen_random_bytes(5), 'hex'), 1, 8)),
  opened_by uuid not null references public.profiles(id),
  opened_as text not null check (opened_as in ('customer', 'partner')),
  customer_id uuid references public.customer_profiles(user_id),
  operator_id uuid references public.operator_profiles(user_id),
  request_id uuid references public.booking_requests(id),
  job_id uuid references public.jobs(id),
  kind text not null check (kind in ('quality', 'no_show', 'damage', 'payment', 'cannot_attend', 'access', 'cancellation', 'other')),
  body text not null check (char_length(body) between 10 and 4000),
  status text not null default 'open' check (status in ('open', 'in_progress', 'resolved')),
  resolution text check (char_length(resolution) <= 2000),
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index support_tickets_status_idx on public.support_tickets (status, created_at);
create trigger support_tickets_touch before update on public.support_tickets for each row execute function public.touch_updated_at();
create table public.support_ticket_messages (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.support_tickets(id) on delete cascade,
  author_id uuid not null references public.profiles(id),
  from_staff boolean not null,
  internal boolean not null default false,   -- staff-only note
  body text not null check (char_length(body) between 1 and 4000),
  created_at timestamptz not null default now()
);

-- Only a customer whose visit was completed can review it, once.
create table public.reviews (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null unique references public.jobs(id),
  customer_id uuid not null references public.customer_profiles(user_id),
  operator_id uuid not null references public.operator_profiles(user_id),
  product_id uuid not null references public.service_products(id),
  rating smallint not null check (rating between 1 and 5),
  comment text check (char_length(comment) <= 1000),
  status text not null default 'published' check (status in ('published', 'hidden')),
  created_at timestamptz not null default now()
);
create index reviews_operator_idx on public.reviews (operator_id) where status = 'published';

do $$ declare t text; begin
  foreach t in array array['booking_requests', 'booking_offers', 'customer_mandates', 'booking_messages', 'support_tickets',
    'support_ticket_messages', 'reviews'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;
create policy "own requests" on public.booking_requests for select using (customer_id = auth.uid() or public.is_staff());
-- Partners never read booking_requests directly: partner_requests() returns only what their stage allows.
create policy "own offers" on public.booking_offers for select using (operator_id = auth.uid() or public.is_staff());
create policy "own mandates" on public.customer_mandates for select using (customer_id = auth.uid() or public.is_staff());
create policy "ticket parties" on public.support_tickets for select using (opened_by = auth.uid() or public.is_staff());
create policy "ticket messages" on public.support_ticket_messages for select using (public.is_staff() or (not internal and exists (
  select 1 from public.support_tickets t where t.id = ticket_id and t.opened_by = auth.uid())));
create policy "own reviews" on public.reviews for select using (customer_id = auth.uid() or operator_id = auth.uid() or public.is_staff());

-- Partners needed only a first name (partner_customer_names); this policy also exposed email and phone.
drop policy "operator sees assigned customers' names" on public.profiles;

create or replace function public.booking_role(p_request uuid) returns text
language sql stable security definer set search_path = public as $$
  select case when customer_id = auth.uid() then 'customer'
    when operator_id = auth.uid() and status = 'accepted' then 'partner'
    when public.is_admin() then 'rota' end
  from public.booking_requests where id = p_request
$$;
grant execute on function public.booking_role(uuid) to authenticated;
create policy "message parties" on public.booking_messages for select using (public.booking_role(request_id) is not null);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('booking-photos', 'booking-photos', false, 8 * 1024 * 1024, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;
-- booking-photos/<customer_id>/<file>. Partners see them through signed links made after an access check.
create policy "booking photo upload" on storage.objects for insert to authenticated
with check (bucket_id = 'booking-photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "booking photo read" on storage.objects for select to authenticated
using (bucket_id = 'booking-photos' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_staff()));

-- ---------------------------------------------------------------------------
-- Customers and homes
-- ---------------------------------------------------------------------------
-- Any signed-in person can become a customer. Grants only the customer role, only to the caller.
create or replace function public.ensure_customer() returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'sign in required' using errcode = '42501'; end if;
  insert into public.customer_profiles (user_id) values (auth.uid()) on conflict do nothing;
  insert into public.user_roles (user_id, role) values (auth.uid(), 'customer') on conflict do nothing;
end $$;

create or replace function public.save_property(p_id uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare pr public.properties; pc text := public.normalise_postcode(p->>'postcode'); area uuid; pid uuid; old_pc text;
begin
  perform public.ensure_customer();
  if pc is null then raise exception 'invalid postcode' using errcode = '22023'; end if;
  select id into area from public.service_areas where sector = public.postcode_sector(pc);
  if p_id is null then
    if (select count(*) from public.properties where customer_id = auth.uid() and deleted_at is null) >= 20 then
      raise exception 'too many properties' using errcode = 'P0001';
    end if;
    insert into public.properties (customer_id, address_line1, address_line2, town, postcode, service_area_id, house_number,
      lat, lng, address_source, label, property_type, bedrooms, notes)
    values (auth.uid(), trim(p->>'address_line1'), nullif(trim(p->>'address_line2'), ''), trim(p->>'town'), pc, area,
      nullif(substring(p->>'address_line1' from '^\s*(\d{1,6})'), '')::integer, (p->>'lat')::double precision, (p->>'lng')::double precision,
      'manual', nullif(trim(p->>'label'), ''), nullif(p->>'property_type', ''), nullif(p->>'bedrooms', '')::integer, nullif(trim(p->>'notes'), ''))
    returning id into pid;
  else
    select * into pr from public.properties where id = p_id and customer_id = auth.uid() and deleted_at is null for update;
    if not found then raise exception 'property not found' using errcode = 'P0002'; end if;
    -- An address with live bookings can be described differently but not moved: partners and prices depend on it.
    if (pr.postcode, lower(pr.address_line1)) is distinct from (pc, lower(trim(p->>'address_line1'))) and (
      exists (select 1 from public.subscriptions where property_id = p_id and status <> 'cancelled')
      or exists (select 1 from public.booking_requests where property_id = p_id and status in ('open', 'unmatched'))
      or exists (select 1 from public.jobs where property_id = p_id and status in ('scheduled', 'in_progress'))) then
      raise exception 'property_in_use: this home has live bookings, so add the new address as another home' using errcode = 'P0001';
    end if;
    update public.properties set address_line1 = trim(p->>'address_line1'), address_line2 = nullif(trim(p->>'address_line2'), ''),
      town = trim(p->>'town'), postcode = pc, service_area_id = area, lat = coalesce((p->>'lat')::double precision, lat), lng = coalesce((p->>'lng')::double precision, lng),
      label = nullif(trim(p->>'label'), ''), property_type = nullif(p->>'property_type', ''), bedrooms = nullif(p->>'bedrooms', '')::integer,
      notes = nullif(trim(p->>'notes'), '') where id = p_id;
    pid := p_id;
  end if;
  insert into public.property_access_instructions (property_id, instructions, gate_code, hazards, updated_by)
  values (pid, nullif(trim(p->>'instructions'), ''), nullif(trim(p->>'gate_code'), ''), nullif(trim(p->>'hazards'), ''), auth.uid())
  on conflict (property_id) do update set instructions = excluded.instructions, gate_code = excluded.gate_code,
    hazards = excluded.hazards, updated_by = excluded.updated_by;
  return pid;
end $$;

create or replace function public.remove_property(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform 1 from public.properties where id = p_id and customer_id = auth.uid() and deleted_at is null for update;
  if not found then raise exception 'property not found' using errcode = 'P0002'; end if;
  if exists (select 1 from public.subscriptions where property_id = p_id and status <> 'cancelled')
     or exists (select 1 from public.booking_requests where property_id = p_id and status in ('open', 'unmatched'))
     or exists (select 1 from public.service_orders where property_id = p_id and status not in ('completed', 'cancelled')) then
    raise exception 'property_in_use: cancel this home''s bookings first' using errcode = 'P0001';
  end if;
  update public.properties set deleted_at = now() where id = p_id;
end $$;

create or replace function public.active_mandate(p_customer uuid) returns text
language sql stable security definer set search_path = public as $$
  select gocardless_mandate_id from public.customer_mandates where customer_id = p_customer and status = 'active' order by created_at desc limit 1
$$;

-- ---------------------------------------------------------------------------
-- Matching
-- ---------------------------------------------------------------------------
create or replace function public.partner_load(p_operator uuid, p_from date, p_to date) returns integer
language sql stable security definer set search_path = public as $$
  select (select count(*) from public.jobs where operator_id = p_operator and service_date between p_from and p_to
            and status not in ('cancelled', 'skipped'))::integer
    -- Accepted work not yet turned into a job (waiting for the customer to pay or set up a Direct Debit) still holds its place.
    + (select count(*) from public.booking_requests r where r.operator_id = p_operator and r.status = 'accepted'
            and r.requested_date between p_from and p_to and not exists (select 1 from public.jobs j where j.request_id = r.id)
            and (exists (select 1 from public.service_orders o where o.request_id = r.id and o.status <> 'cancelled')
              or exists (select 1 from public.subscriptions s where s.request_id = r.id and s.status <> 'cancelled')))::integer
$$;

create or replace function public.partner_works_on(p_operator uuid, p_date date) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.operator_profiles o where o.user_id = p_operator
      and extract(isodow from p_date)::smallint = any(o.working_days))
    and not exists (select 1 from public.operator_availability a where a.operator_id = p_operator and a.date = p_date and not a.is_available)
$$;

create or replace function public.partner_free_on(p_operator uuid, p_date date) returns boolean
language sql stable security definer set search_path = public as $$
  select public.partner_works_on(p_operator, p_date)
    and exists (select 1 from public.operator_profiles o where o.user_id = p_operator
      and public.partner_load(p_operator, p_date, p_date) < o.max_jobs_per_day
      and public.partner_load(p_operator, date_trunc('week', p_date)::date, date_trunc('week', p_date)::date + 6) < o.max_jobs_per_week)
$$;

-- Approved partners who can really do this service at this postcode.
create or replace function public.eligible_partners(p_product uuid, p_postcode text, p_lat double precision, p_lng double precision,
  p_recurring boolean default null, p_date date default null)
returns table (operator_id uuid, base_price_pence bigint, unit_price_pence bigint)
language sql stable security definer set search_path = public as $$
  select ps.operator_id, ps.base_price_pence, ps.unit_price_pence
  from public.partner_services ps join public.operator_profiles o on o.user_id = ps.operator_id
  where ps.product_id = p_product and ps.status = 'approved' and ps.active and o.status = 'approved' and o.accepting_work
    and (p_recurring is null or (p_recurring and ps.accepts_recurring) or (not p_recurring and ps.accepts_one_off))
    and public.partner_covers(ps.operator_id, p_postcode, p_lat, p_lng)
    and public.partner_missing_checks(ps.operator_id, p_product) = '{}'
    and (p_date is null or public.partner_free_on(ps.operator_id, p_date))
$$;

create or replace function public.platform_price(p_product uuid, p_postcode text, out base bigint, out unit bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  select one_off_price_pence, p.unit_price_pence into base, unit from public.service_area_pricing p
    join public.service_areas a on a.id = p.service_area_id
   where a.sector = public.postcode_sector(p_postcode) and product_id = p_product and one_off_price_pence is not null
     and effective_from <= public.uk_today() and (effective_to is null or effective_to > public.uk_today())
   order by effective_from desc limit 1;
  if base is null then
    select one_off_price_pence, unit_price_pence into base, unit from public.pricing_rules
     where product_id = p_product and one_off_price_pence is not null
       and effective_from <= public.uk_today() and (effective_to is null or effective_to > public.uk_today())
     order by effective_from desc limit 1;
  end if;
end $$;

-- Which services can really be booked at a postcode. Drives every "available" label on the site.
create or replace function public.services_for_postcode(p_postcode text, p_lat double precision default null, p_lng double precision default null)
returns table (product_id uuid, mode text, partners integer, from_price_pence bigint, price_period text)
language plpgsql stable security definer set search_path = public as $$
declare p record; av record; has_round boolean;
begin
  if public.normalise_postcode(p_postcode) is null then return; end if;
  select * into av from public.check_availability(p_postcode);
  for p in select sp.* from public.service_products sp join public.service_categories c on c.id = sp.category_id where sp.active and c.active loop
    product_id := p.id; mode := null; partners := 0; from_price_pence := null; price_period := 'visit';
    has_round := p.fulfilment = 'route' and av.available;
    if has_round then
      mode := 'route'; partners := 1; price_period := 'month';
      from_price_pence := public.recurring_price(av.area_id, p.id, 1);
    else
      select count(*)::integer, min(e.base_price_pence) into partners, from_price_pence
        from public.eligible_partners(p.id, p_postcode, p_lat, p_lng) e;
      if p.pricing_source = 'platform' then select base into from_price_pence from public.platform_price(p.id, p_postcode); end if;
      if partners > 0 and from_price_pence is not null then mode := 'partner'; else partners := 0; from_price_pence := null; end if;
    end if;
    return next;
  end loop;
end $$;

-- Dates in the next six weeks when at least one eligible partner is free.
create or replace function public.service_dates(p_product uuid, p_postcode text, p_lat double precision, p_lng double precision,
  p_recurring boolean, p_operator uuid default null)
returns table (service_date date)
language sql stable security definer set search_path = public as $$
  with elig as materialized (
    select operator_id from public.eligible_partners(p_product, p_postcode, p_lat, p_lng, p_recurring)
    where p_operator is null or operator_id = p_operator)
  select d::date from generate_series(
      public.uk_today() + coalesce((select lead_days from public.service_products where id = p_product), (public.settings()).booking_lead_days),
      public.uk_today() + 42, interval '1 day') d
  where exists (select 1 from elig e where public.partner_free_on(e.operator_id, d::date))
$$;

-- Validates questionnaire answers and works out how they change the price.
-- p_strict = false gives a live quote before every answer is in.
create or replace function public.read_answers(p_product uuid, p_answers jsonb, p_strict boolean, p_customer uuid,
  out multiplier numeric, out units integer, out normalised jsonb, out photos text[])
language plpgsql stable security definer set search_path = public as $$
declare q public.service_questions; v jsonb; opt jsonb; n integer; item jsonb; shown text; labels text[]; ph text;
begin
  multiplier := 1; units := null; normalised := '[]'::jsonb; photos := '{}';
  for q in select * from public.service_questions where product_id = p_product and active order by sort_order, key loop
    v := p_answers->q.key;
    if v is null or v = 'null'::jsonb or v = '""'::jsonb or v = '[]'::jsonb then
      if q.required and p_strict then raise exception 'answer_required: %', q.label using errcode = '22023'; end if;
      continue;
    end if;
    shown := null;
    case q.kind
      when 'number' then
        if (v #>> '{}') !~ '^\d{1,6}$' then raise exception 'answer_invalid: %', q.label using errcode = '22023'; end if;
        n := (v #>> '{}')::integer;
        if n < coalesce(q.min_value, 0) or n > coalesce(q.max_value, 100000) then
          raise exception 'answer_invalid: % must be between % and %', q.label, coalesce(q.min_value, 0), coalesce(q.max_value, 100000) using errcode = '22023';
        end if;
        if q.price_role = 'quantity' then units := n; end if;
        shown := n::text;
      when 'select' then
        select o into opt from jsonb_array_elements(q.options) o where o->>'value' = v #>> '{}';
        if opt is null then raise exception 'answer_invalid: %', q.label using errcode = '22023'; end if;
        if q.price_role = 'multiplier' then multiplier := multiplier * coalesce((opt->>'price_bps')::numeric, 10000) / 10000; end if;
        shown := opt->>'label';
      when 'multiselect' then
        if jsonb_typeof(v) <> 'array' then raise exception 'answer_invalid: %', q.label using errcode = '22023'; end if;
        select array_agg(o->>'label') into labels from jsonb_array_elements(q.options) o where v ? (o->>'value');
        if coalesce(array_length(labels, 1), 0) <> jsonb_array_length(v) then raise exception 'answer_invalid: %', q.label using errcode = '22023'; end if;
        shown := array_to_string(labels, ', ');
      when 'boolean' then
        if jsonb_typeof(v) <> 'boolean' then raise exception 'answer_invalid: %', q.label using errcode = '22023'; end if;
        shown := case when v = 'true'::jsonb then 'Yes' else 'No' end;
      when 'photo' then
        if jsonb_typeof(v) <> 'array' or jsonb_array_length(v) > 6 then raise exception 'answer_invalid: %', q.label using errcode = '22023'; end if;
        for item in select * from jsonb_array_elements(v) loop
          ph := item #>> '{}';
          if p_strict and (p_customer is null or ph not like p_customer::text || '/%'
             or not exists (select 1 from storage.objects where bucket_id = 'booking-photos' and name = ph)) then
            raise exception 'answer_invalid: %', q.label using errcode = '22023';
          end if;
          photos := photos || ph;
        end loop;
        shown := jsonb_array_length(v) || ' photo' || case when jsonb_array_length(v) = 1 then '' else 's' end;
      else
        shown := trim(v #>> '{}');
        if char_length(shown) > (case q.kind when 'textarea' then 2000 else 200 end) then raise exception 'answer_invalid: % is too long', q.label using errcode = '22023'; end if;
    end case;
    normalised := normalised || jsonb_build_object('key', q.key, 'label', q.label, 'value', v, 'display', shown);
  end loop;
end $$;

create or replace function public.visit_price(p_base bigint, p_unit bigint, p_included integer, p_units integer, p_multiplier numeric, p_freq_bps integer)
returns bigint language sql immutable as $$
  select round((p_base + coalesce(p_unit, 0) * greatest(coalesce(p_units, p_included) - p_included, 0)) * p_multiplier * p_freq_bps / 10000)::bigint
$$;

-- Prices for one booking: a single ROTA price, or one option per partner.
create or replace function public.quote_service(p_product uuid, p_postcode text, p_lat double precision, p_lng double precision,
  p_answers jsonb, p_frequency uuid default null, p_date date default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare prod public.service_products; a record; freq integer := 10000; pp record; n integer; opts jsonb; price bigint;
begin
  select * into prod from public.service_products where id = p_product and active;
  if not found or public.normalise_postcode(p_postcode) is null then return jsonb_build_object('partners', 0, 'options', '[]'::jsonb); end if;
  if p_frequency is not null then
    select price_bps into freq from public.service_frequencies where id = p_frequency and product_id = p_product and active;
    if not found then raise exception 'frequency not available' using errcode = '22023'; end if;
  end if;
  select * into a from public.read_answers(p_product, coalesce(p_answers, '{}'), false, null);
  if prod.pricing_source = 'platform' then
    select * into pp from public.platform_price(p_product, p_postcode);
    select count(*)::integer into n from public.eligible_partners(p_product, p_postcode, p_lat, p_lng, p_frequency is not null, p_date);
    price := public.visit_price(pp.base, pp.unit, prod.included_units, a.units, a.multiplier, freq);
    return jsonb_build_object('source', 'platform', 'partners', case when price is null then 0 else n end, 'options',
      case when n > 0 and price is not null then jsonb_build_array(jsonb_build_object('operator_id', null, 'price_pence', price)) else '[]'::jsonb end);
  end if;
  select count(*)::integer, coalesce(jsonb_agg(jsonb_build_object('operator_id', x.operator_id, 'name', x.name, 'description', x.description,
      'years', x.years_experience, 'price_pence', x.price, 'rating', x.rating, 'reviews', x.reviews, 'checks', x.checks) order by x.price, x.operator_id), '[]'::jsonb)
    into n, opts
  from (select e.operator_id, coalesce(o.business_name, o.display_name) as name, o.description, o.years_experience,
      public.visit_price(e.base_price_pence, e.unit_price_pence, prod.included_units, a.units, a.multiplier, freq) as price,
      (select round(avg(r.rating), 1) from public.reviews r where r.operator_id = e.operator_id and r.status = 'published') as rating,
      (select count(*) from public.reviews r where r.operator_id = e.operator_id and r.status = 'published') as reviews,
      (select coalesce(jsonb_agg(vr.label order by vr.sort_order), '[]'::jsonb) from public.partner_checks c join public.verification_requirements vr on vr.key = c.requirement_key
        where c.operator_id = e.operator_id and c.status = 'verified' and (c.expires_on is null or c.expires_on >= public.uk_today())) as checks
    from public.eligible_partners(p_product, p_postcode, p_lat, p_lng, p_frequency is not null, p_date) e
    join public.operator_profiles o on o.user_id = e.operator_id where e.base_price_pence is not null) x;
  return jsonb_build_object('source', 'partner', 'partners', n, 'options', opts);
end $$;

create or replace function public.record_demand(p_postcode text, p_product_slug text, p_covered boolean) returns void
language sql security definer set search_path = public as $$
  insert into public.demand_searches (search_date, sector, district, product_slug, searches, uncovered)
  select public.uk_today(), public.postcode_sector(p_postcode), split_part(public.normalise_postcode(p_postcode), ' ', 1),
    coalesce(p_product_slug, ''), 1, case when p_covered then 0 else 1 end
  where public.normalise_postcode(p_postcode) is not null
  on conflict (search_date, sector, product_slug) do update set searches = demand_searches.searches + 1,
    uncovered = demand_searches.uncovered + excluded.uncovered
$$;

-- ---------------------------------------------------------------------------
-- Requesting and offering
-- ---------------------------------------------------------------------------
-- Offers a request to the next partner(s). Returns the number of new offers.
create or replace function public.send_offers(p_request uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare r public.booking_requests; prod public.service_products; pr public.properties; o record; n integer := 0; deadline timestamptz;
begin
  select * into r from public.booking_requests where id = p_request for update;
  if r.status not in ('open', 'unmatched') then return 0; end if;
  select * into prod from public.service_products where id = r.product_id;
  select * into pr from public.properties where id = r.property_id;
  -- Never leave an offer open past the start of the visit.
  deadline := least(now() + make_interval(hours => prod.offer_expiry_hours), (r.requested_date::timestamp at time zone 'Europe/London'));
  if deadline <= now() then return 0; end if;
  for o in
    select e.operator_id from public.eligible_partners(r.product_id, pr.postcode, pr.lat, pr.lng, r.kind = 'recurring', r.requested_date) e
    where (r.chosen_operator_id is null or e.operator_id = r.chosen_operator_id) and e.operator_id <> r.customer_id
      and not exists (select 1 from public.booking_offers x where x.request_id = r.id and x.operator_id = e.operator_id)
    -- Fair, explainable order for sequential offers: lightest week first, then best reviewed.
    order by public.partner_load(e.operator_id, date_trunc('week', r.requested_date)::date, date_trunc('week', r.requested_date)::date + 6),
      (select avg(rating) from public.reviews v where v.operator_id = e.operator_id and v.status = 'published') desc nulls last, e.operator_id
    limit case when r.distribution = 'sequential' and r.chosen_operator_id is null then 1 else 50 end
  loop
    insert into public.booking_offers (request_id, operator_id, expires_at) values (r.id, o.operator_id, deadline);
    perform public.notify('partner_new_request', o.operator_id, jsonb_build_object('service', prod.name, 'date', r.requested_date,
      'district', split_part(pr.postcode, ' ', 1)), 'offer:' || r.id || ':' || o.operator_id);
    n := n + 1;
  end loop;
  if n > 0 and r.status = 'unmatched' then update public.booking_requests set status = 'open', unmatched_at = null where id = r.id; end if;
  return n;
end $$;

-- Ends a request nobody can take. No payment has ever been collected at this stage.
create or replace function public.close_unfilled(p_request uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r public.booking_requests;
begin
  update public.booking_requests set status = 'unfilled' where id = p_request and status in ('open', 'unmatched') returning * into r;
  if not found then return; end if;
  update public.booking_offers set status = 'withdrawn', responded_at = now() where request_id = r.id and status = 'offered';
  update public.service_orders set status = 'cancelled', cancelled_at = now() where request_id = r.id and status = 'requested';
  update public.subscriptions set status = 'cancelled', cancelled_at = now(), cancel_reason = 'No partner available' where request_id = r.id and status = 'requested';
  perform public.notify('booking_unfilled', r.customer_id, jsonb_build_object('service', (select name from public.service_products where id = r.product_id),
    'reference', r.reference, 'link', '/account/bookings/' || r.id), 'booking_unfilled:' || r.id);
end $$;

-- Called when an offer is declined or expires: next partner, or hand to the ROTA team.
create or replace function public.advance_request(p_request uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r public.booking_requests;
begin
  select * into r from public.booking_requests where id = p_request for update;
  if r.status <> 'open' or exists (select 1 from public.booking_offers where request_id = r.id and status = 'offered') then return; end if;
  if r.distribution <> 'manual' and public.send_offers(r.id) > 0 then return; end if;
  if r.chosen_operator_id is not null then
    perform public.close_unfilled(r.id);          -- the customer picked this partner and price, so they choose again
  else
    update public.booking_requests set status = 'unmatched', unmatched_at = now() where id = r.id;
  end if;
end $$;

create or replace function public.create_booking(p_property uuid, p_product uuid, p_frequency uuid, p_date date, p_answers jsonb,
  p_operator uuid, p_expected_price bigint, p_approval_text text) returns public.booking_requests
language plpgsql security definer set search_path = public as $$
declare
  pr public.properties; prod public.service_products; f public.service_frequencies; a record; q jsonb; price bigint; r public.booking_requests;
  has_mandate boolean;
begin
  select * into pr from public.properties where id = p_property and customer_id = auth.uid() and deleted_at is null;
  if not found then raise exception 'property not found' using errcode = 'P0002'; end if;
  select sp.* into prod from public.service_products sp join public.service_categories c on c.id = sp.category_id where sp.id = p_product and sp.active and c.active;
  if not found then raise exception 'service not available' using errcode = 'P0002'; end if;
  if (p_frequency is null and prod.booking_type = 'recurring') or (p_frequency is not null and prod.booking_type = 'one_off') then
    raise exception 'frequency not available' using errcode = '22023';
  end if;
  if p_frequency is not null then
    select * into f from public.service_frequencies where id = p_frequency and product_id = p_product and active;
    if not found then raise exception 'frequency not available' using errcode = '22023'; end if;
    if exists (select 1 from public.subscriptions where property_id = p_property and product_id = p_product and status <> 'cancelled') then
      raise exception 'already_subscribed: this home already has a plan for this service' using errcode = 'P0001';
    end if;
  end if;
  if (select count(*) from public.booking_requests where customer_id = auth.uid() and status in ('open', 'unmatched')) >= 20 then
    raise exception 'too many open requests' using errcode = 'P0001';
  end if;
  if coalesce(length(trim(p_approval_text)), 0) < 10 then raise exception 'explicit approval text required' using errcode = 'P0001'; end if;
  if p_date < public.uk_today() + coalesce(prod.lead_days, (public.settings()).booking_lead_days) or p_date > public.uk_today() + 42 then
    raise exception 'date_unavailable: choose another date' using errcode = 'P0001';
  end if;
  select * into a from public.read_answers(p_product, coalesce(p_answers, '{}'), true, auth.uid());

  -- The price is always worked out here. The browser's figure is only used to check the customer saw the same one.
  q := public.quote_service(p_product, pr.postcode, pr.lat, pr.lng, p_answers, p_frequency, p_date);
  if prod.pricing_source = 'partner' then
    if p_operator is null then raise exception 'choose a partner' using errcode = '22023'; end if;
    select (o->>'price_pence')::bigint into price from jsonb_array_elements(q->'options') o where o->>'operator_id' = p_operator::text;
  else
    price := (q->'options'->0->>'price_pence')::bigint;
  end if;
  if price is null then raise exception 'not_available: no partner is free for this' using errcode = 'P0001'; end if;
  if price <> p_expected_price then raise exception 'price_changed: the price is now %', price using errcode = 'P0001'; end if;

  has_mandate := public.active_mandate(auth.uid()) is not null;
  insert into public.booking_requests (customer_id, property_id, product_id, kind, frequency_id, interval_days, requested_date, answers, photo_paths,
    price_pence, pricing_source, distribution, approval_text, payment_method, chosen_operator_id)
  values (auth.uid(), p_property, p_product, case when p_frequency is null then 'one_off' else 'recurring' end, p_frequency, f.interval_days, p_date,
    a.normalised, a.photos, price, prod.pricing_source, prod.distribution, trim(p_approval_text),
    case when has_mandate then 'gocardless_mandate' when p_frequency is null then 'stripe_card' else 'new_mandate' end,
    case when prod.pricing_source = 'partner' then p_operator end)
  returning * into r;

  if r.kind = 'one_off' then
    insert into public.service_orders (customer_id, property_id, product_id, price_pence, status, payment_method, scheduled_date, approved_at, approval_text, request_id)
    values (r.customer_id, r.property_id, r.product_id, price, 'requested',
      case when has_mandate then 'gocardless_mandate' else 'stripe_card' end::public.order_payment_method, p_date, now(), r.approval_text, r.id);
  else
    insert into public.subscriptions (customer_id, property_id, product_id, status, bin_count, monthly_price_pence, visit_price_pence, billing_mode,
      service_interval_days, proposed_first_date, frequency_id, request_id)
    values (r.customer_id, r.property_id, r.product_id, 'requested', 0, greatest(round(price * 365.0 / 12 / f.interval_days), 1), price, 'per_visit',
      f.interval_days, p_date, f.id, r.id);
  end if;
  perform public.notify('booking_requested', r.customer_id, jsonb_build_object('service', prod.name, 'date', p_date, 'price_pence', price,
    'reference', r.reference, 'link', '/account/bookings/' || r.id), 'booking_requested:' || r.id);
  if prod.distribution = 'manual' and r.chosen_operator_id is null then
    update public.booking_requests set status = 'unmatched', unmatched_at = now() where id = r.id returning * into r;
  elsif public.send_offers(r.id) = 0 then
    raise exception 'not_available: no partner is free for this' using errcode = 'P0001';
  end if;
  return r;
end $$;

-- Books a request to a partner and snapshots the terms. Caller holds the row lock.
create or replace function public.confirm_partner(p_request uuid, p_operator uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r public.booking_requests; o public.operator_profiles; svc text; ord public.service_orders; sub public.subscriptions; mandate text;
begin
  select * into r from public.booking_requests where id = p_request;
  select * into o from public.operator_profiles where user_id = p_operator;
  select name into svc from public.service_products where id = r.product_id;
  mandate := case when r.payment_method = 'gocardless_mandate' then public.active_mandate(r.customer_id) end;
  update public.booking_requests set status = 'accepted', operator_id = p_operator, accepted_at = now(), unmatched_at = null,
    commission_bps = public.commission_for(r.product_id, p_operator),
    partner_snapshot = jsonb_build_object('business_name', coalesce(o.business_name, o.display_name), 'legal_form', o.legal_form,
      'company_number', o.company_number, 'terms_version', o.terms_version),
    pay_by = case when mandate is null then least(now() + interval '48 hours', greatest((r.requested_date::timestamp at time zone 'Europe/London') - interval '12 hours', now() + interval '2 hours')) end
  where id = r.id returning * into r;
  if r.kind = 'one_off' then
    update public.service_orders set status = case when mandate is null then 'awaiting_payment' else 'approved' end::public.order_status,
      payment_method = case when mandate is null then 'stripe_card' else 'gocardless_mandate' end::public.order_payment_method
    where request_id = r.id and status = 'requested' returning * into ord;
    if ord.id is null then raise exception 'booking is no longer open' using errcode = 'P0001'; end if;
    if mandate is not null then perform public.schedule_service_order(ord.id); end if;
  else
    update public.subscriptions set status = 'pending_mandate', operator_id = p_operator, commission_bps = r.commission_bps
    where request_id = r.id and status = 'requested' returning * into sub;
    if sub.id is null then raise exception 'booking is no longer open' using errcode = 'P0001'; end if;
    if mandate is not null then perform public.start_subscription(sub.id, mandate); end if;
  end if;
  if mandate is null then
    perform public.notify('booking_accepted_pay', r.customer_id, jsonb_build_object('service', svc, 'partner', r.partner_snapshot->>'business_name',
      'date', r.requested_date, 'price_pence', r.price_pence, 'link', '/account/bookings/' || r.id), 'booking_accepted:' || r.id || ':' || p_operator);
  end if;
end $$;

create or replace function public.respond_to_offer(p_offer uuid, p_accept boolean, p_reason text default null) returns text
language plpgsql security definer set search_path = public as $$
declare o public.booking_offers; r public.booking_requests; pr public.properties; rid uuid;
begin
  select request_id into rid from public.booking_offers where id = p_offer and operator_id = auth.uid();
  if not found then raise exception 'request not found' using errcode = 'P0002'; end if;
  -- Lock the request first, so two partners accepting at once are served strictly one after the other.
  select * into r from public.booking_requests where id = rid for update;
  select * into o from public.booking_offers where id = p_offer for update;
  if o.status = 'accepted' and p_accept then return 'accepted'; end if;
  if o.status <> 'offered' or r.status <> 'open' then raise exception 'offer_closed: this job is no longer available' using errcode = 'P0001'; end if;
  if not p_accept then
    update public.booking_offers set status = 'declined', responded_at = now(), decline_reason = nullif(trim(p_reason), '') where id = o.id;
    perform public.advance_request(r.id);
    return 'declined';
  end if;
  if o.expires_at <= now() then raise exception 'offer_closed: this request has expired' using errcode = 'P0001'; end if;
  select * into pr from public.properties where id = r.property_id;
  -- Serialise this partner's own acceptances so capacity can't be oversold by two quick taps.
  perform 1 from public.operator_profiles where user_id = o.operator_id for update;
  if not exists (select 1 from public.eligible_partners(r.product_id, pr.postcode, pr.lat, pr.lng, r.kind = 'recurring', r.requested_date) e where e.operator_id = o.operator_id) then
    raise exception 'not_eligible: check your availability, capacity and documents, then try again' using errcode = 'P0001';
  end if;
  update public.booking_offers set status = 'accepted', responded_at = now() where id = o.id;
  update public.booking_offers set status = 'withdrawn', responded_at = now() where request_id = r.id and status = 'offered';
  perform public.confirm_partner(r.id, o.operator_id);
  return 'accepted';
end $$;
