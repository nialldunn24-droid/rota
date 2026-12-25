-- Rota marketplace: business logic in transaction-safe functions.
-- Functions called with a user's JWT check authorisation themselves using
-- auth.uid(); role information always comes from public.user_roles, never from
-- client-supplied claims or metadata.

-- ---------------------------------------------------------------------------
-- Authorisation helpers
-- ---------------------------------------------------------------------------
create or replace function public.has_role(p_role public.app_role) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.user_roles where user_id = auth.uid() and role = p_role)
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select public.has_role('admin')
$$;

create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select public.has_role('admin') or public.has_role('finance')
$$;

-- True for the server's service-role key, or for a direct database session
-- (migrations, seed, SQL editor) that carries no API JWT at all. Never looks at
-- current_user: inside SECURITY DEFINER functions that is always the owner.
create or replace function public.is_service_role() returns boolean
language sql stable as $$
  select coalesce(auth.role(), '') = 'service_role'
      or (auth.role() is null and auth.uid() is null and session_user not in ('authenticator', 'anon', 'authenticated'))
$$;

create or replace function public.require_admin() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.is_service_role() or public.is_admin()) then
    raise exception 'forbidden: admin only' using errcode = '42501';
  end if;
end $$;

create or replace function public.settings() returns public.platform_settings
language sql stable security definer set search_path = public as $$
  select * from public.platform_settings where id
$$;

create or replace function public.uk_today() returns date
language sql stable as $$ select (now() at time zone 'Europe/London')::date $$;

-- ---------------------------------------------------------------------------
-- Pure helpers (mirrored and unit-tested in src/lib/domain)
-- ---------------------------------------------------------------------------
create or replace function public.normalise_postcode(p text) returns text
language plpgsql immutable as $$
declare s text := upper(regexp_replace(coalesce(p, ''), '\s+', '', 'g'));
begin
  if s !~ '^[A-Z]{1,2}[0-9][0-9A-Z]?[0-9][A-Z]{2}$' then
    return null;
  end if;
  return substr(s, 1, length(s) - 3) || ' ' || right(s, 3);
end $$;

create or replace function public.postcode_sector(p text) returns text
language sql immutable as $$
  select case when public.normalise_postcode(p) is null then null
    else left(public.normalise_postcode(p), length(public.normalise_postcode(p)) - 2) end
$$;

-- Platform share rounds half up; the operator receives the remainder, so the
-- two shares always add up to the gross value exactly.
create or replace function public.platform_share(p_gross bigint, p_bps integer) returns bigint
language sql immutable as $$ select (p_gross * p_bps + 5000) / 10000 $$;

create or replace function public.audit(p_action text, p_entity text, p_entity_id text,
  p_before jsonb, p_after jsonb, p_reason text default null) returns void
language sql security definer set search_path = public as $$
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, before, after, reason)
  values (auth.uid(), p_action, p_entity, p_entity_id, p_before, p_after, p_reason)
$$;

create or replace function public.enqueue_task(p_type text, p_payload jsonb, p_dedupe text default null,
  p_run_at timestamptz default now()) returns void
language sql security definer set search_path = public as $$
  insert into public.background_tasks (task_type, payload, dedupe_key, run_at)
  values (p_type, p_payload, p_dedupe, p_run_at)
  on conflict (dedupe_key) do nothing
$$;

create or replace function public.notify(p_template text, p_profile uuid, p_vars jsonb,
  p_dedupe text, p_run_at timestamptz default now()) returns void
language sql security definer set search_path = public as $$
  select public.enqueue_task('send_notification',
    jsonb_build_object('template', p_template, 'profile_id', p_profile, 'vars', p_vars, 'category', 'transactional'),
    p_dedupe, p_run_at)
$$;

-- ---------------------------------------------------------------------------
-- Append-only enforcement for financial and audit records
-- ---------------------------------------------------------------------------
create or replace function public.forbid_mutation() returns trigger
language plpgsql as $$
begin
  raise exception '% is append-only', tg_table_name using errcode = '42501';
end $$;

create trigger ledger_immutable before update or delete on public.ledger_entries
  for each row execute function public.forbid_mutation();
create trigger audit_immutable before update or delete on public.audit_logs
  for each row execute function public.forbid_mutation();
create trigger job_events_immutable before update or delete on public.job_status_events
  for each row execute function public.forbid_mutation();
create trigger subscription_events_immutable before update or delete on public.subscription_events
  for each row execute function public.forbid_mutation();
create trigger adjustments_immutable before update or delete on public.payment_adjustments
  for each row execute function public.forbid_mutation();
-- TRUNCATE bypasses row triggers, so block it explicitly too.
create trigger ledger_no_truncate before truncate on public.ledger_entries
  for each statement execute function public.forbid_mutation();
create trigger audit_no_truncate before truncate on public.audit_logs
  for each statement execute function public.forbid_mutation();
create trigger adjustments_no_truncate before truncate on public.payment_adjustments
  for each statement execute function public.forbid_mutation();

-- Earnings: amounts and job link can never change after creation.
create or replace function public.guard_earning_update() returns trigger
language plpgsql as $$
begin
  if new.job_id <> old.job_id or new.operator_id <> old.operator_id
     or new.gross_pence <> old.gross_pence or new.commission_bps <> old.commission_bps
     or new.operator_share_pence <> old.operator_share_pence
     or new.platform_share_pence <> old.platform_share_pence then
    raise exception 'earning amounts are immutable' using errcode = '42501';
  end if;
  if old.status in ('transferred', 'reversed') and new.status <> old.status then
    raise exception 'earning in final state %', old.status using errcode = '42501';
  end if;
  return new;
end $$;
create trigger earnings_guard before update on public.operator_earnings
  for each row execute function public.guard_earning_update();
create trigger earnings_no_delete before delete on public.operator_earnings
  for each row execute function public.forbid_mutation();

-- Jobs: once completed, the financial snapshot and completion are frozen.
create or replace function public.guard_job_update() returns trigger
language plpgsql as $$
begin
  if old.status = 'completed' and (new.status <> 'completed'
      or new.gross_value_pence <> old.gross_value_pence
      or new.commission_bps <> old.commission_bps
      or new.operator_id is distinct from old.operator_id
      or new.completed_at is distinct from old.completed_at) then
    raise exception 'completed jobs cannot be changed' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger jobs_guard before update on public.jobs for each row execute function public.guard_job_update();

-- Ledger groups must balance. Checked at commit.
create or replace function public.check_ledger_balance() returns trigger
language plpgsql as $$
declare total bigint;
begin
  select coalesce(sum(amount_pence), 0) into total from public.ledger_entries where entry_group = new.entry_group;
  if total <> 0 then
    raise exception 'ledger group % does not balance (%)', new.entry_group, total;
  end if;
  return null;
end $$;
create constraint trigger ledger_balanced after insert on public.ledger_entries
  deferrable initially deferred for each row execute function public.check_ledger_balance();

create or replace function public.post_ledger(p_memo text, p_entries jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare g uuid := gen_random_uuid(); e jsonb;
begin
  for e in select * from jsonb_array_elements(p_entries) loop
    insert into public.ledger_entries (entry_group, account, amount_pence, operator_id, customer_id, job_id,
      payment_transaction_id, earning_id, transfer_id, refund_id, adjustment_id, memo)
    values (g, e->>'account', (e->>'amount')::bigint, (e->>'operator_id')::uuid, (e->>'customer_id')::uuid,
      (e->>'job_id')::uuid, (e->>'payment_transaction_id')::uuid, (e->>'earning_id')::uuid,
      (e->>'transfer_id')::uuid, (e->>'refund_id')::uuid, (e->>'adjustment_id')::uuid, p_memo);
  end loop;
  return g;
end $$;

-- ---------------------------------------------------------------------------
-- New auth users get a profile and default notification preferences.
-- Roles are NEVER derived from user metadata.
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, new.email, coalesce(new.raw_user_meta_data->>'full_name', ''))
  on conflict (id) do nothing;
  insert into public.notification_preferences (profile_id) values (new.id) on conflict do nothing;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Pricing
-- ---------------------------------------------------------------------------
create or replace function public.recurring_price(p_area uuid, p_product uuid, p_bins integer,
  p_on date default null) returns bigint
language plpgsql stable security definer set search_path = public as $$
declare d date := coalesce(p_on, public.uk_today()); r record;
begin
  if p_bins is null or p_bins < 1 or p_bins > 10 then
    raise exception 'invalid bin count' using errcode = '22023';
  end if;
  -- Area-specific pricing wins over the global default.
  select min_bins, monthly_price_pence, extra_bin_pence into r from public.service_area_pricing
   where service_area_id = p_area and product_id = p_product and min_bins is not null and min_bins <= p_bins
     and effective_from <= d and (effective_to is null or effective_to > d)
   order by min_bins desc, effective_from desc limit 1;
  if not found then
    select min_bins, monthly_price_pence, extra_bin_pence into r from public.pricing_rules
     where product_id = p_product and min_bins is not null and min_bins <= p_bins
       and effective_from <= d and (effective_to is null or effective_to > d)
     order by min_bins desc, effective_from desc limit 1;
  end if;
  if not found then
    raise exception 'no pricing configured' using errcode = 'P0002';
  end if;
  return r.monthly_price_pence + (p_bins - r.min_bins) * r.extra_bin_pence;
end $$;

create or replace function public.one_off_price(p_area uuid, p_product uuid, p_on date default null) returns bigint
language plpgsql stable security definer set search_path = public as $$
declare d date := coalesce(p_on, public.uk_today()); v bigint;
begin
  select one_off_price_pence into v from public.service_area_pricing
   where service_area_id = p_area and product_id = p_product and one_off_price_pence is not null
     and effective_from <= d and (effective_to is null or effective_to > d)
   order by effective_from desc limit 1;
  if v is null then
    select one_off_price_pence into v from public.pricing_rules
     where product_id = p_product and one_off_price_pence is not null
       and effective_from <= d and (effective_to is null or effective_to > d)
     order by effective_from desc limit 1;
  end if;
  if v is null then raise exception 'no pricing configured' using errcode = 'P0002'; end if;
  return v;
end $$;

-- Public price table for a sector (used by the funnel and pricing page).
create or replace function public.price_table(p_sector text) returns table (bins integer, monthly_price_pence bigint)
language sql stable security definer set search_path = public as $$
  select b, public.recurring_price(
           (select id from public.service_areas where sector = p_sector),
           (select id from public.service_products where slug = 'wheelie-bin-clean'), b)
  from generate_series(1, 10) b
$$;

-- ---------------------------------------------------------------------------
-- Capacity and availability
-- ---------------------------------------------------------------------------
create or replace function public.route_daily_capacity(p_template uuid, p_date date) returns integer
language sql stable security definer set search_path = public as $$
  select coalesce((select daily_capacity from public.route_capacity
    where route_template_id = p_template and effective_from <= p_date
    order by effective_from desc limit 1), 0)
$$;

create or replace function public.route_booked_jobs(p_template uuid, p_date date) returns integer
language sql stable security definer set search_path = public as $$
  select count(*)::integer from public.jobs j join public.routes r on r.id = j.route_id
  where r.route_template_id = p_template and j.service_date = p_date
    and j.status not in ('cancelled', 'skipped')
$$;

-- Effective bookable capacity keeps a buffer for re-cleans and reschedules.
create or replace function public.route_bookable_capacity(p_template uuid, p_date date) returns integer
language sql stable security definer set search_path = public as $$
  select (public.route_daily_capacity(p_template, p_date) * (10000 - (public.settings()).capacity_buffer_bps)) / 10000
$$;

create or replace function public.next_weekday_on_or_after(p_date date, p_isodow integer) returns date
language sql immutable as $$
  select p_date + ((p_isodow - extract(isodow from p_date)::integer + 7) % 7)
$$;

create or replace function public.area_has_confirmed_operator(p_area uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.operator_coverage oc join public.operator_profiles op on op.user_id = oc.operator_id
    where oc.service_area_id = p_area and oc.active and oc.confirmed_at is not null and op.status = 'approved')
$$;

-- Returns whether a sector can take a new subscription and the first date.
create or replace function public.check_availability(p_postcode text)
returns table (postcode text, sector text, area_id uuid, area_name text, available boolean,
  reason text, first_date date, route_template_id uuid, waitlist_count integer)
language plpgsql stable security definer set search_path = public as $$
declare
  pc text := public.normalise_postcode(p_postcode);
  sec text := public.postcode_sector(p_postcode);
  a public.service_areas; t public.route_templates; d date; i integer;
  lead integer := (public.settings()).booking_lead_days;
begin
  postcode := pc; sector := sec;
  select count(*)::integer into waitlist_count from public.waitlist_entries w where w.sector = sec;
  if pc is null then
    available := false; reason := 'invalid_postcode'; return next; return;
  end if;
  select * into a from public.service_areas s where s.sector = sec;
  if not found or a.status <> 'active' then
    available := false; reason := 'not_covered'; return next; return;
  end if;
  area_id := a.id; area_name := a.name;
  if a.signups_paused then
    available := false; reason := 'signups_paused'; return next; return;
  end if;
  select * into t from public.route_templates rt where rt.id = a.route_template_id and rt.active;
  if not found or not public.area_has_confirmed_operator(a.id) then
    available := false; reason := 'no_operator'; return next; return;
  end if;
  route_template_id := t.id;
  -- Try the next 4 weekly slots; a 28-day cycle means each slot is a distinct
  -- recurring position on the route.
  d := public.next_weekday_on_or_after(public.uk_today() + lead, t.service_weekday);
  for i in 0..3 loop
    if public.route_booked_jobs(t.id, d + i * 7) < public.route_bookable_capacity(t.id, d + i * 7) then
      available := true; reason := null; first_date := d + i * 7; return next; return;
    end if;
  end loop;
  available := false; reason := 'at_capacity'; return next;
end $$;

-- Coverage guard: an area cannot become bookable without confirmed operator
-- coverage and a route with capacity.
create or replace function public.guard_area_activation() returns trigger
language plpgsql as $$
begin
  if new.status = 'active' and (tg_op = 'INSERT' or old.status is distinct from 'active') then
    if new.route_template_id is null
       or not exists (select 1 from public.route_templates where id = new.route_template_id and active)
       or public.route_daily_capacity(new.route_template_id, public.uk_today()) <= 0 then
      raise exception 'coverage_not_confirmed: % needs an active route with capacity', new.sector using errcode = 'P0001';
    end if;
    if not public.area_has_confirmed_operator(new.id) then
      raise exception 'coverage_not_confirmed: % has no approved operator with confirmed coverage', new.sector using errcode = 'P0001';
    end if;
    new.activated_at := now();
  end if;
  return new;
end $$;
create trigger service_areas_activation before insert or update on public.service_areas
  for each row execute function public.guard_area_activation();

create or replace function public.set_area_status(p_area uuid, p_status public.coverage_status, p_reason text default null)
returns public.service_areas
language plpgsql security definer set search_path = public as $$
declare before_row public.service_areas; after_row public.service_areas;
begin
  perform public.require_admin();
  select * into before_row from public.service_areas where id = p_area for update;
  if not found then raise exception 'area not found' using errcode = 'P0002'; end if;
  update public.service_areas set status = p_status,
    activated_by = case when p_status = 'active' then auth.uid() else activated_by end
  where id = p_area returning * into after_row;
  perform public.audit('coverage.status', 'service_area', p_area::text, to_jsonb(before_row), to_jsonb(after_row), p_reason);
  return after_row;
end $$;

create or replace function public.set_route_capacity(p_template uuid, p_capacity integer) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_admin();
  insert into public.route_capacity (route_template_id, effective_from, daily_capacity, created_by)
  values (p_template, public.uk_today(), p_capacity, auth.uid())
  on conflict (route_template_id, effective_from) do update set daily_capacity = excluded.daily_capacity;
  perform public.audit('route.capacity', 'route_template', p_template::text, null,
    jsonb_build_object('daily_capacity', p_capacity), null);
end $$;

create or replace function public.assign_area_operator(p_area uuid, p_operator uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_admin();
  if not exists (select 1 from public.operator_profiles where user_id = p_operator and status = 'approved') then
    raise exception 'operator is not approved' using errcode = 'P0001';
  end if;
  insert into public.operator_coverage (operator_id, service_area_id, confirmed_at, confirmed_by, active)
  values (p_operator, p_area, now(), auth.uid(), true)
  on conflict (operator_id, service_area_id) do update set confirmed_at = now(), confirmed_by = auth.uid(), active = true;
  perform public.audit('coverage.assign_operator', 'service_area', p_area::text, null,
    jsonb_build_object('operator_id', p_operator), null);
end $$;

-- ---------------------------------------------------------------------------
-- Routes
-- ---------------------------------------------------------------------------
create or replace function public.operator_available_on(p_operator uuid, p_date date) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.operator_profiles where user_id = p_operator and status = 'approved')
     and not exists (select 1 from public.operator_availability
                     where operator_id = p_operator and date = p_date and not is_available)
$$;

create or replace function public.ensure_route(p_template uuid, p_date date) returns public.routes
language plpgsql security definer set search_path = public as $$
declare r public.routes; t public.route_templates; op uuid;
begin
  select * into r from public.routes where route_template_id = p_template and service_date = p_date;
  if found then return r; end if;
  select * into t from public.route_templates where id = p_template;
  op := case
    when t.default_operator_id is not null and public.operator_available_on(t.default_operator_id, p_date) then t.default_operator_id
    when t.backup_operator_id is not null and public.operator_available_on(t.backup_operator_id, p_date) then t.backup_operator_id
    else null end;
  insert into public.routes (route_template_id, service_date, operator_id)
  values (p_template, p_date, op)
  on conflict (route_template_id, service_date) do nothing
  returning * into r;
  if found then
    if op is not null then
      insert into public.route_assignments (route_id, operator_id, reason) values (r.id, op, 'auto');
    end if;
    return r;
  end if;
  select * into r from public.routes where route_template_id = p_template and service_date = p_date;
  return r;
end $$;

-- Re-orders a route. Finished stops (completed/failed/skipped/cancelled) are
-- preserved at the front in their existing order. If an admin has manually
-- positioned any stop, the remaining order is kept and only new stops are
-- appended; otherwise remaining stops are sorted by street then house number.
create or replace function public.recalculate_route(p_route uuid) returns void
language plpgsql security definer set search_path = public as $$
declare has_manual boolean;
begin
  select exists (select 1 from public.route_stops where route_id = p_route and manually_positioned) into has_manual;
  with ordered as (
    select s.id, row_number() over (order by
      case when j.status in ('completed', 'failed', 'skipped', 'cancelled') then 0 else 1 end,
      case when j.status in ('completed', 'failed', 'skipped', 'cancelled') or has_manual then s.position end,
      coalesce(st.route_order, 0), coalesce(st.name, p.address_line1), coalesce(p.house_number, 0), p.address_line1, s.created_at
    ) as pos
    from public.route_stops s
    join public.jobs j on j.id = s.job_id
    join public.properties p on p.id = j.property_id
    left join public.streets st on st.id = p.street_id
    where s.route_id = p_route
  )
  update public.route_stops s set position = o.pos from ordered o where s.id = o.id and s.position <> o.pos;
  update public.routes set last_recalculated_at = now(),
    estimated_duration_minutes = (select count(*) * 9 from public.route_stops rs join public.jobs j on j.id = rs.job_id
                                  where rs.route_id = p_route and j.status in ('scheduled', 'in_progress'))
  where id = p_route;
end $$;

create or replace function public.assign_job_to_route(p_job uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare j public.jobs; tmpl uuid; r public.routes; old_route uuid;
begin
  select * into j from public.jobs where id = p_job for update;
  select sa.route_template_id into tmpl from public.properties p
    join public.service_areas sa on sa.id = p.service_area_id where p.id = j.property_id;
  if tmpl is null then raise exception 'property has no route' using errcode = 'P0001'; end if;
  r := public.ensure_route(tmpl, j.service_date);
  -- Serialise stop changes per route (positions are max+1; concurrent bookings
  -- and webhooks must not interleave on the same route).
  select * into r from public.routes where id = r.id for update;
  old_route := j.route_id;
  if old_route is distinct from r.id then
    delete from public.route_stops where job_id = p_job;
    insert into public.route_stops (route_id, job_id, position)
    values (r.id, p_job, coalesce((select max(position) from public.route_stops where route_id = r.id), 0) + 1);
    update public.jobs set route_id = r.id, operator_id = r.operator_id where id = p_job;
    if old_route is not null then perform public.recalculate_route(old_route); end if;
  end if;
  perform public.recalculate_route(r.id);
  return r.id;
end $$;

create or replace function public.reassign_route(p_route uuid, p_operator uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare r public.routes;
begin
  perform public.require_admin();
  select * into r from public.routes where id = p_route for update;
  if p_operator is not null and not exists (select 1 from public.operator_profiles where user_id = p_operator and status = 'approved') then
    raise exception 'operator is not approved' using errcode = 'P0001';
  end if;
  update public.routes set operator_id = p_operator where id = p_route;
  -- Completed jobs keep the operator who did them.
  update public.jobs set operator_id = p_operator where route_id = p_route and status in ('scheduled', 'in_progress');
  insert into public.route_assignments (route_id, operator_id, previous_operator_id, assigned_by, reason)
  values (p_route, p_operator, r.operator_id, auth.uid(), p_reason);
  perform public.audit('route.reassign', 'route', p_route::text, jsonb_build_object('operator_id', r.operator_id),
    jsonb_build_object('operator_id', p_operator), p_reason);
end $$;

create or replace function public.move_route_stop(p_stop uuid, p_new_position integer) returns void
language plpgsql security definer set search_path = public as $$
declare s public.route_stops; n integer; js public.job_status;
begin
  perform public.require_admin();
  select * into s from public.route_stops where id = p_stop for update;
  select status into js from public.jobs where id = s.job_id;
  if js not in ('scheduled', 'in_progress') then raise exception 'finished stops cannot be moved' using errcode = 'P0001'; end if;
  select count(*) into n from public.route_stops where route_id = s.route_id;
  p_new_position := greatest(1, least(p_new_position, n));
  if p_new_position < s.position then
    update public.route_stops set position = position + 1 where route_id = s.route_id and position >= p_new_position and position < s.position;
  elsif p_new_position > s.position then
    update public.route_stops set position = position - 1 where route_id = s.route_id and position <= p_new_position and position > s.position;
  end if;
  update public.route_stops set position = p_new_position, manually_positioned = true where id = p_stop;
  perform public.audit('route.move_stop', 'route_stop', p_stop::text, jsonb_build_object('position', s.position),
    jsonb_build_object('position', p_new_position), null);
end $$;

-- ---------------------------------------------------------------------------
-- Subscriptions and scheduling
-- ---------------------------------------------------------------------------
create or replace function public.create_pending_subscription(
  p_customer uuid, p_postcode text, p_address_line1 text, p_address_line2 text, p_town text,
  p_uprn text, p_lat double precision, p_lng double precision, p_address_source public.address_source,
  p_bins integer, p_access_notes text, p_collection_weekday smallint, p_collection_source public.collection_source)
returns table (subscription_id uuid, property_id uuid, monthly_price_pence bigint, proposed_first_date date)
language plpgsql security definer set search_path = public as $$
declare
  av record; prod uuid; prop uuid; sub uuid; price bigint; street uuid; hn integer; i integer;
  pc_id uuid;
begin
  if not public.is_service_role() then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into av from public.check_availability(p_postcode);
  if not av.available then
    raise exception 'not_available: %', av.reason using errcode = 'P0001';
  end if;
  select id into prod from public.service_products where slug = 'wheelie-bin-clean' and active;
  price := public.recurring_price(av.area_id, prod, p_bins);

  insert into public.postcodes (postcode, sector, district, service_area_id, lat, lng)
  values (av.postcode, av.sector, split_part(av.postcode, ' ', 1), av.area_id, p_lat, p_lng)
  on conflict (postcode) do update set service_area_id = excluded.service_area_id
  returning id into pc_id;

  hn := nullif(substring(p_address_line1 from '^\s*(\d+)'), '')::integer;
  select s.id into street from public.streets s
   where s.service_area_id = av.area_id
     and lower(p_address_line1 || ' ' || coalesce(p_address_line2, '')) like '%' || lower(s.name) || '%'
   order by length(s.name) desc limit 1;

  insert into public.customer_profiles (user_id) values (p_customer) on conflict do nothing;
  insert into public.user_roles (user_id, role) values (p_customer, 'customer') on conflict do nothing;

  insert into public.properties (customer_id, address_line1, address_line2, town, postcode, postcode_id,
    service_area_id, street_id, house_number, uprn, lat, lng, address_source)
  values (p_customer, p_address_line1, p_address_line2, p_town, av.postcode, pc_id, av.area_id, street, hn,
    nullif(p_uprn, ''), p_lat, p_lng, p_address_source)
  returning id into prop;

  insert into public.property_access_instructions (property_id, instructions, updated_by)
  values (prop, nullif(p_access_notes, ''), p_customer);
  if p_collection_weekday is not null or p_collection_source <> 'unknown' then
    insert into public.property_collection_schedules (property_id, bin_type, collection_weekday, source)
    values (prop, 'general', p_collection_weekday, p_collection_source);
  end if;

  insert into public.subscriptions (customer_id, property_id, product_id, status, bin_count,
    monthly_price_pence, service_interval_days, proposed_first_date)
  values (p_customer, prop, prod, 'pending_mandate', p_bins, price, (public.settings()).service_interval_days, av.first_date)
  returning id into sub;

  for i in 1..p_bins loop
    insert into public.subscription_items (subscription_id, position, bin_type, label)
    values (sub, i, case i when 1 then 'general' when 2 then 'recycling' else 'other' end::public.bin_type, 'Bin ' || i);
  end loop;
  insert into public.subscription_events (subscription_id, event_type, payload, actor_id)
  values (sub, 'created', jsonb_build_object('bins', p_bins, 'price_pence', price, 'proposed_first_date', av.first_date), p_customer);

  subscription_id := sub; property_id := prop; monthly_price_pence := price; proposed_first_date := av.first_date;
  return next;
end $$;

-- Creates subscription jobs up to the horizon, each on the 28-day cycle.
create or replace function public.generate_subscription_jobs(p_sub uuid, p_horizon_days integer default 63)
returns integer
language plpgsql security definer set search_path = public as $$
declare s public.subscriptions; i integer := 0; d date; new_job uuid; created integer := 0;
  bps integer := (public.settings()).commission_bps;
begin
  select * into s from public.subscriptions where id = p_sub;
  if s.status not in ('active', 'paused') or s.anchor_date is null then return 0; end if;
  loop
    d := s.anchor_date + i * s.service_interval_days;
    exit when d > public.uk_today() + p_horizon_days;
    if d >= public.uk_today() and (s.paused_until is null or d > s.paused_until) then
      insert into public.jobs (job_type, subscription_id, cycle_index, customer_id, property_id, product_id,
        service_date, original_service_date, bin_count, gross_value_pence, commission_bps)
      values ('subscription_clean', s.id, i, s.customer_id, s.property_id, s.product_id, d, d,
        s.bin_count, s.monthly_price_pence, bps)
      on conflict (subscription_id, cycle_index) where subscription_id is not null do nothing
      returning id into new_job;
      if new_job is not null then
        perform public.assign_job_to_route(new_job);
        insert into public.job_status_events (job_id, to_status, reason) values (new_job, 'scheduled', 'generated');
        created := created + 1;
        new_job := null;
      end if;
    end if;
    i := i + 1;
  end loop;
  return created;
end $$;

-- Called from a verified GoCardless event once the mandate exists.
create or replace function public.activate_subscription(p_sub uuid, p_mandate_id text) returns public.subscriptions
language plpgsql security definer set search_path = public as $$
declare s public.subscriptions; av record; first_d date; p record;
begin
  if not public.is_service_role() then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into s from public.subscriptions where id = p_sub for update;
  if not found then raise exception 'subscription not found' using errcode = 'P0002'; end if;
  if s.status = 'active' then return s; end if;               -- idempotent replay
  if s.status = 'cancelled' then raise exception 'subscription cancelled' using errcode = 'P0001'; end if;
  select pr.postcode into p from public.properties pr where pr.id = s.property_id;
  select * into av from public.check_availability(p.postcode);
  -- Keep the date the customer was shown if it still has room, otherwise the next free slot.
  if s.proposed_first_date is not null and s.proposed_first_date >= public.uk_today()
     and av.route_template_id is not null
     and public.route_booked_jobs(av.route_template_id, s.proposed_first_date)
         < public.route_daily_capacity(av.route_template_id, s.proposed_first_date) then
    first_d := s.proposed_first_date;
  else
    first_d := coalesce(av.first_date, s.proposed_first_date);
  end if;
  if first_d is null then raise exception 'no capacity to schedule first clean' using errcode = 'P0001'; end if;
  update public.subscriptions set status = 'active', anchor_date = first_d, activated_at = now(),
    gocardless_mandate_id = coalesce(p_mandate_id, gocardless_mandate_id)
  where id = p_sub returning * into s;
  insert into public.subscription_events (subscription_id, event_type, payload)
  values (p_sub, 'activated', jsonb_build_object('anchor_date', first_d, 'mandate', p_mandate_id));
  perform public.generate_subscription_jobs(p_sub);
  -- Issue QR stickers for each bin.
  insert into public.job_qr_tokens (subscription_item_id)
  select si.id from public.subscription_items si where si.subscription_id = p_sub and si.removed_at is null
  on conflict do nothing;
  perform public.notify('booking_confirmation', s.customer_id,
    jsonb_build_object('first_date', first_d, 'bins', s.bin_count, 'price_pence', s.monthly_price_pence),
    'booking_confirmation:' || p_sub);
  return s;
end $$;

create or replace function public.skip_job(p_job uuid, p_reason text default null) returns public.jobs
language plpgsql security definer set search_path = public as $$
declare j public.jobs; cfg public.platform_settings := public.settings(); used integer; cutoff timestamptz;
begin
  select * into j from public.jobs where id = p_job for update;
  if not found or (j.customer_id <> auth.uid() and not public.is_service_role()) then
    raise exception 'job not found' using errcode = 'P0002';
  end if;
  if j.job_type <> 'subscription_clean' or j.status <> 'scheduled' then
    raise exception 'skip_not_allowed: this clean cannot be skipped' using errcode = 'P0001';
  end if;
  cutoff := ((j.service_date + time '08:00') at time zone 'Europe/London') - make_interval(hours => cfg.skip_cutoff_hours);
  if now() >= cutoff then
    raise exception 'skip_cutoff_passed: skips close % hours before the clean', cfg.skip_cutoff_hours using errcode = 'P0001';
  end if;
  select count(*) into used from public.subscription_skips
   where subscription_id = j.subscription_id and created_at > now() - interval '365 days';
  if used >= cfg.max_skips_per_year then
    raise exception 'skip_limit_reached: % skips used in the last 12 months', used using errcode = 'P0001';
  end if;
  update public.jobs set status = 'skipped' where id = p_job returning * into j;
  insert into public.subscription_skips (subscription_id, job_id, skipped_by, reason)
  values (j.subscription_id, p_job, coalesce(auth.uid(), j.customer_id), p_reason);
  insert into public.job_status_events (job_id, from_status, to_status, actor_id, reason)
  values (p_job, 'scheduled', 'skipped', auth.uid(), coalesce(p_reason, 'customer skip'));
  insert into public.subscription_events (subscription_id, event_type, payload, actor_id)
  values (j.subscription_id, 'skipped', jsonb_build_object('job_id', p_job, 'date', j.service_date), auth.uid());
  if j.route_id is not null then perform public.recalculate_route(j.route_id); end if;
  return j;
end $$;

create or replace function public.change_bin_count(p_sub uuid, p_bins integer) returns public.subscriptions
language plpgsql security definer set search_path = public as $$
declare s public.subscriptions; area uuid; price bigint; i integer; old_bins integer;
begin
  select * into s from public.subscriptions where id = p_sub for update;
  if not found or (s.customer_id <> auth.uid() and not public.is_service_role() and not public.is_admin()) then
    raise exception 'subscription not found' using errcode = 'P0002';
  end if;
  if s.status not in ('active', 'paused') then raise exception 'subscription is not active' using errcode = 'P0001'; end if;
  if p_bins = s.bin_count then return s; end if;
  old_bins := s.bin_count;
  select service_area_id into area from public.properties where id = s.property_id;
  price := public.recurring_price(area, s.product_id, p_bins);   -- server-side price, never the client's
  update public.subscriptions set bin_count = p_bins, monthly_price_pence = price where id = p_sub returning * into s;
  update public.subscription_items set removed_at = now() where subscription_id = p_sub and position > p_bins and removed_at is null;
  for i in 1..p_bins loop
    insert into public.subscription_items (subscription_id, position, bin_type, label)
    values (p_sub, i, case i when 1 then 'general' when 2 then 'recycling' else 'other' end::public.bin_type, 'Bin ' || i)
    on conflict (subscription_id, position) do update set removed_at = null;
  end loop;
  insert into public.job_qr_tokens (subscription_item_id)
  select si.id from public.subscription_items si where si.subscription_id = p_sub and si.removed_at is null
    and not exists (select 1 from public.job_qr_tokens q where q.subscription_item_id = si.id and q.revoked_at is null);
  -- Future, not-yet-started jobs pick up the new plan. Completed jobs are untouched.
  update public.jobs set bin_count = p_bins, gross_value_pence = price
   where subscription_id = p_sub and status = 'scheduled' and service_date > public.uk_today();
  insert into public.subscription_events (subscription_id, event_type, payload, actor_id)
  values (p_sub, 'bins_changed', jsonb_build_object('from', old_bins, 'to', p_bins, 'price_pence', price), auth.uid());
  perform public.enqueue_task('gocardless_update_amount', jsonb_build_object('subscription_id', p_sub),
    'gc_amount:' || p_sub || ':' || p_bins || ':' || extract(epoch from now())::bigint);
  return s;
end $$;

create or replace function public.cancel_subscription(p_sub uuid, p_reason text) returns public.subscriptions
language plpgsql security definer set search_path = public as $$
declare s public.subscriptions; r uuid;
begin
  select * into s from public.subscriptions where id = p_sub for update;
  if not found or (s.customer_id <> auth.uid() and not public.is_service_role() and not public.is_admin()) then
    raise exception 'subscription not found' using errcode = 'P0002';
  end if;
  if s.status = 'cancelled' then return s; end if;
  update public.subscriptions set status = 'cancelled', cancelled_at = now(), cancel_requested_at = now(),
    cancel_reason = p_reason where id = p_sub returning * into s;
  for r in select distinct route_id from public.jobs where subscription_id = p_sub and status = 'scheduled' and route_id is not null loop
    update public.jobs set status = 'cancelled' where subscription_id = p_sub and status = 'scheduled' and route_id = r;
    perform public.recalculate_route(r);
  end loop;
  update public.jobs set status = 'cancelled' where subscription_id = p_sub and status = 'scheduled';
  insert into public.subscription_events (subscription_id, event_type, payload, actor_id)
  values (p_sub, 'cancelled', jsonb_build_object('reason', p_reason), auth.uid());
  perform public.enqueue_task('gocardless_cancel_subscription', jsonb_build_object('subscription_id', p_sub), 'gc_cancel:' || p_sub);
  perform public.notify('subscription_cancelled', s.customer_id, '{}'::jsonb, 'subscription_cancelled:' || p_sub);
  return s;
end $$;

-- ---------------------------------------------------------------------------
-- One-off orders (seasonal extras). Explicit approval required.
-- ---------------------------------------------------------------------------
create or replace function public.approve_service_order(p_property uuid, p_product uuid, p_approval_text text,
  p_campaign uuid default null) returns public.service_orders
language plpgsql security definer set search_path = public as $$
declare pr public.properties; prod public.service_products; price bigint; o public.service_orders;
  has_mandate boolean; tmpl public.route_templates; d date;
begin
  select * into pr from public.properties where id = p_property and deleted_at is null;
  if not found or pr.customer_id <> auth.uid() then raise exception 'property not found' using errcode = 'P0002'; end if;
  select * into prod from public.service_products where id = p_product and active and kind = 'one_off';
  if not found then raise exception 'service not available' using errcode = 'P0002'; end if;
  if coalesce(length(trim(p_approval_text)), 0) < 10 then
    raise exception 'explicit approval text required' using errcode = 'P0001';
  end if;
  price := public.one_off_price(pr.service_area_id, p_product);
  select exists (select 1 from public.subscriptions where property_id = p_property and status = 'active'
                 and gocardless_mandate_id is not null) into has_mandate;
  select rt.* into tmpl from public.service_areas sa join public.route_templates rt on rt.id = sa.route_template_id
   where sa.id = pr.service_area_id;
  d := public.next_weekday_on_or_after(public.uk_today() + (public.settings()).booking_lead_days, tmpl.service_weekday);
  insert into public.service_orders (customer_id, property_id, product_id, price_pence, status, payment_method,
    scheduled_date, approved_at, approval_text, campaign_id)
  values (pr.customer_id, p_property, p_product, price,
    case when has_mandate then 'approved'::public.order_status else 'awaiting_payment'::public.order_status end,
    case when has_mandate then 'gocardless_mandate'::public.order_payment_method else 'stripe_card'::public.order_payment_method end,
    d, now(), p_approval_text, p_campaign)
  returning * into o;
  if has_mandate then
    o := public.schedule_service_order(o.id);
  end if;
  return o;
end $$;

create or replace function public.schedule_service_order(p_order uuid) returns public.service_orders
language plpgsql security definer set search_path = public as $$
declare o public.service_orders; jid uuid;
begin
  select * into o from public.service_orders where id = p_order for update;
  if o.job_id is not null then return o; end if;
  if o.status not in ('approved', 'awaiting_payment') then raise exception 'order not schedulable' using errcode = 'P0001'; end if;
  insert into public.jobs (job_type, service_order_id, customer_id, property_id, product_id, service_date,
    original_service_date, bin_count, gross_value_pence, commission_bps)
  values ('one_off', o.id, o.customer_id, o.property_id, o.product_id, o.scheduled_date, o.scheduled_date, 0,
    o.price_pence, (public.settings()).commission_bps)
  returning id into jid;
  insert into public.job_status_events (job_id, to_status, reason) values (jid, 'scheduled', 'one-off approved');
  perform public.assign_job_to_route(jid);
  update public.service_orders set job_id = jid, status = 'scheduled' where id = p_order returning * into o;
  if o.campaign_id is not null then
    insert into public.campaign_conversions (campaign_id, profile_id, service_order_id, revenue_pence)
    values (o.campaign_id, o.customer_id, o.id, o.price_pence) on conflict do nothing;
  end if;
  perform public.notify('one_off_confirmed', o.customer_id,
    jsonb_build_object('date', o.scheduled_date, 'price_pence', o.price_pence), 'one_off_confirmed:' || o.id);
  return o;
end $$;

create or replace function public.cancel_service_order(p_order uuid) returns public.service_orders
language plpgsql security definer set search_path = public as $$
declare o public.service_orders; cutoff timestamptz;
begin
  select * into o from public.service_orders where id = p_order for update;
  if not found or (o.customer_id <> auth.uid() and not public.is_admin() and not public.is_service_role()) then
    raise exception 'order not found' using errcode = 'P0002';
  end if;
  if o.status in ('completed', 'cancelled') then raise exception 'order cannot be cancelled' using errcode = 'P0001'; end if;
  cutoff := ((o.scheduled_date + time '08:00') at time zone 'Europe/London')
            - make_interval(hours => (public.settings()).one_off_cancel_cutoff_hours);
  if now() >= cutoff and not public.is_admin() then
    raise exception 'cancel_cutoff_passed' using errcode = 'P0001';
  end if;
  update public.service_orders set status = 'cancelled', cancelled_at = now() where id = p_order returning * into o;
  if o.job_id is not null then
    update public.jobs set status = 'cancelled' where id = o.job_id and status = 'scheduled';
  end if;
  return o;
end $$;

-- ---------------------------------------------------------------------------
-- Job lifecycle (operator)
-- ---------------------------------------------------------------------------
create or replace function public.start_job(p_job uuid) returns public.jobs
language plpgsql security definer set search_path = public as $$
declare j public.jobs;
begin
  select * into j from public.jobs where id = p_job for update;
  if not found or j.operator_id is distinct from auth.uid() then raise exception 'job not found' using errcode = 'P0002'; end if;
  if j.status = 'in_progress' then return j; end if;
  if j.status <> 'scheduled' then raise exception 'job cannot be started from %', j.status using errcode = 'P0001'; end if;
  if j.service_date > public.uk_today() then raise exception 'job is not due yet' using errcode = 'P0001'; end if;
  update public.jobs set status = 'in_progress', arrived_at = now() where id = p_job returning * into j;
  insert into public.job_status_events (job_id, from_status, to_status, actor_id, reason)
  values (p_job, 'scheduled', 'in_progress', auth.uid(), 'arrived');
  update public.routes set status = 'in_progress' where id = j.route_id and status = 'planned';
  return j;
end $$;

-- Completes a job with proof and creates exactly one financial entitlement.
-- Safe to call repeatedly with the same submission id (offline replay).
create or replace function public.complete_job(
  p_job uuid, p_method public.completion_method, p_submission_id uuid,
  p_photo_path text default null, p_qr_tokens text[] default null,
  p_lat double precision default null, p_lng double precision default null,
  p_captured_at timestamptz default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  j public.jobs; op uuid := auth.uid(); share bigint; earning uuid; prev public.job_status;
  required integer; matched integer; done_at timestamptz;
begin
  if p_submission_id is null then raise exception 'submission id required' using errcode = '22023'; end if;
  select * into j from public.jobs where id = p_job for update;
  if not found or j.operator_id is distinct from op then
    raise exception 'job not found' using errcode = 'P0002';
  end if;
  if j.status = 'completed' then
    if j.completion_submission_id = p_submission_id then
      return jsonb_build_object('job_id', j.id, 'status', j.status, 'replayed', true,
        'earning_pence', (select operator_share_pence from public.operator_earnings where job_id = j.id));
    end if;
    raise exception 'already_completed' using errcode = 'P0001';
  end if;
  if j.status not in ('scheduled', 'in_progress') then
    raise exception 'job cannot be completed from %', j.status using errcode = 'P0001';
  end if;
  if j.service_date > public.uk_today() then raise exception 'job is not due yet' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.operator_profiles where user_id = op and status = 'approved') then
    raise exception 'operator not approved' using errcode = '42501';
  end if;

  -- Proof of service.
  if p_method = 'photo' then
    if p_photo_path is null or p_photo_path not like p_job::text || '/%' then
      raise exception 'invalid photo path' using errcode = '22023';
    end if;
    if not exists (select 1 from storage.objects where bucket_id = 'job-proofs' and name = p_photo_path) then
      raise exception 'proof photo not uploaded' using errcode = 'P0001';
    end if;
    insert into public.job_proof_photos (job_id, storage_path, taken_at, lat, lng, uploaded_by)
    values (p_job, p_photo_path, least(coalesce(p_captured_at, now()), now()), p_lat, p_lng, op)
    on conflict (storage_path) do nothing;
  elsif p_method = 'qr' then
    if j.job_type <> 'subscription_clean' then raise exception 'QR proof only for bin cleans' using errcode = '22023'; end if;
    select count(*) into required from public.subscription_items where subscription_id = j.subscription_id and removed_at is null;
    select count(distinct q.subscription_item_id) into matched
      from public.job_qr_tokens q join public.subscription_items si on si.id = q.subscription_item_id
     where q.token = any(coalesce(p_qr_tokens, '{}')) and q.revoked_at is null
       and si.subscription_id = j.subscription_id and si.removed_at is null;
    if matched = 0 or matched < required then
      raise exception 'qr_mismatch: scanned % of % bins for this property', matched, required using errcode = 'P0001';
    end if;
  end if;

  prev := j.status;
  done_at := greatest(least(coalesce(p_captured_at, now()), now()), coalesce(j.arrived_at, '-infinity'::timestamptz));
  update public.jobs set status = 'completed', completed_at = done_at, completion_method = p_method,
    completion_lat = p_lat, completion_lng = p_lng, completion_submission_id = p_submission_id,
    arrived_at = coalesce(arrived_at, done_at)
  where id = p_job returning * into j;
  insert into public.job_status_events (job_id, from_status, to_status, actor_id, reason, metadata)
  values (p_job, prev, 'completed', op, 'completed', jsonb_build_object('method', p_method, 'submission_id', p_submission_id,
    'qr_count', coalesce(array_length(p_qr_tokens, 1), 0), 'lat', p_lat, 'lng', p_lng));

  -- Financial entitlement: unique per job (enforced by unique index too).
  share := j.gross_value_pence - public.platform_share(j.gross_value_pence, j.commission_bps);
  insert into public.operator_earnings (job_id, operator_id, gross_pence, commission_bps, operator_share_pence, platform_share_pence)
  values (j.id, op, j.gross_value_pence, j.commission_bps, share, j.gross_value_pence - share)
  returning id into earning;
  if share > 0 then
    perform public.post_ledger('earning_accrued', jsonb_build_array(
      jsonb_build_object('account', 'platform_service_cost', 'amount', share, 'operator_id', op, 'job_id', j.id, 'earning_id', earning),
      jsonb_build_object('account', 'operator_payable', 'amount', -share, 'operator_id', op, 'job_id', j.id, 'earning_id', earning)));
  end if;

  if j.job_type = 'one_off' then
    update public.service_orders set status = 'completed' where id = j.service_order_id;
    if (select payment_method from public.service_orders where id = j.service_order_id) = 'gocardless_mandate' then
      perform public.enqueue_task('charge_one_off', jsonb_build_object('service_order_id', j.service_order_id),
        'charge_one_off:' || j.service_order_id);
    end if;
  end if;

  if not exists (select 1 from public.jobs where route_id = j.route_id and status in ('scheduled', 'in_progress')) then
    update public.routes set status = 'completed' where id = j.route_id;
  end if;

  -- Notification is queued, not sent here, so a messaging failure can never
  -- roll back a completed job.
  perform public.notify('job_completed', j.customer_id,
    jsonb_build_object('job_id', j.id, 'time', to_char(done_at at time zone 'Europe/London', 'HH24:MI')),
    'job_completed:' || j.id);

  return jsonb_build_object('job_id', j.id, 'status', j.status, 'replayed', false, 'earning_pence', share);
end $$;

create or replace function public.fail_job(p_job uuid, p_reason text, p_submission_id uuid default null) returns public.jobs
language plpgsql security definer set search_path = public as $$
declare j public.jobs;
begin
  select * into j from public.jobs where id = p_job for update;
  if not found or (j.operator_id is distinct from auth.uid() and not public.is_admin()) then
    raise exception 'job not found' using errcode = 'P0002';
  end if;
  if j.status = 'failed' then return j; end if;
  if j.status not in ('scheduled', 'in_progress') then raise exception 'job cannot fail from %', j.status using errcode = 'P0001'; end if;
  if coalesce(length(trim(p_reason)), 0) = 0 then raise exception 'reason required' using errcode = '22023'; end if;
  update public.jobs set status = 'failed', failure_reason = p_reason where id = p_job returning * into j;
  insert into public.job_status_events (job_id, from_status, to_status, actor_id, reason, metadata)
  values (p_job, 'in_progress', 'failed', auth.uid(), p_reason, jsonb_build_object('submission_id', p_submission_id));
  perform public.notify('job_failed_access', j.customer_id, jsonb_build_object('reason', p_reason), 'job_failed:' || p_job);
  return j;
end $$;

-- ---------------------------------------------------------------------------
-- Payments (called only by verified webhook processing with the service role)
-- ---------------------------------------------------------------------------
create or replace function public.record_payment(
  p_provider public.payment_provider, p_provider_id text, p_status public.payment_status,
  p_amount bigint, p_customer uuid, p_subscription uuid, p_order uuid, p_charge_date date,
  p_failure_reason text default null, p_description text default null)
returns public.payment_transactions
language plpgsql security definer set search_path = public as $$
declare t public.payment_transactions; prev public.payment_status; cfg public.platform_settings := public.settings();
  clearing text := case p_provider when 'gocardless' then 'provider_clearing_gocardless' else 'provider_clearing_stripe' end;
  s public.subscriptions;
begin
  if not public.is_service_role() then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into t from public.payment_transactions where provider = p_provider and provider_payment_id = p_provider_id for update;
  if not found then
    insert into public.payment_transactions (provider, provider_payment_id, customer_id, subscription_id, service_order_id,
      amount_pence, status, charge_date, description, failure_reason)
    values (p_provider, p_provider_id, p_customer, p_subscription, p_order, p_amount, p_status, p_charge_date,
      p_description, p_failure_reason)
    returning * into t;
    prev := null;
  else
    prev := t.status;
    -- Ignore out-of-order regressions (e.g. "submitted" arriving after "confirmed").
    if not (prev in ('confirmed', 'paid_out') and p_status in ('pending', 'submitted')) and prev <> p_status then
      update public.payment_transactions set status = p_status, failure_reason = coalesce(p_failure_reason, failure_reason),
        charge_date = coalesce(p_charge_date, charge_date)
      where id = t.id returning * into t;
    end if;
  end if;

  if t.status in ('confirmed', 'paid_out') and t.confirmed_at is null then
    update public.payment_transactions set confirmed_at = now() where id = t.id returning * into t;
    perform public.post_ledger('payment_confirmed', jsonb_build_array(
      jsonb_build_object('account', clearing, 'amount', t.amount_pence, 'customer_id', t.customer_id, 'payment_transaction_id', t.id),
      jsonb_build_object('account', 'customer_revenue', 'amount', -t.amount_pence, 'customer_id', t.customer_id, 'payment_transaction_id', t.id)));
    if t.subscription_id is not null then
      update public.subscriptions set consecutive_payment_failures = 0,
        status = case when status = 'past_due' then 'active' else status end
      where id = t.subscription_id;
    end if;
    if t.service_order_id is not null then
      perform public.schedule_service_order(t.service_order_id)
      from public.service_orders where id = t.service_order_id and job_id is null and status = 'awaiting_payment';
    end if;
  end if;

  if t.status in ('failed', 'charged_back') and prev is distinct from t.status and t.subscription_id is not null then
    update public.subscriptions set consecutive_payment_failures = consecutive_payment_failures + 1,
      status = case when status = 'active' then 'past_due' else status end
    where id = t.subscription_id returning * into s;
    perform public.notify('payment_failed', t.customer_id, jsonb_build_object('amount_pence', t.amount_pence),
      'payment_failed:' || t.id);
    -- After N consecutive failures, future cleans are paused (not cancelled).
    if s.consecutive_payment_failures >= cfg.payment_failures_before_pause then
      update public.jobs set status = 'cancelled' where subscription_id = s.id and status = 'scheduled';
      insert into public.subscription_events (subscription_id, event_type, payload)
      values (s.id, 'jobs_paused_for_arrears', jsonb_build_object('failures', s.consecutive_payment_failures));
    end if;
  end if;
  return t;
end $$;

-- Marks pending earnings as available once the customer money behind the job
-- has been confirmed by the payment provider.
create or replace function public.release_available_earnings() returns integer
language plpgsql security definer set search_path = public as $$
declare n integer; cfg public.platform_settings := public.settings();
begin
  if not public.is_service_role() then raise exception 'forbidden' using errcode = '42501'; end if;
  update public.operator_earnings e set status = 'available', available_at = now()
  from public.jobs j
  where e.job_id = j.id and e.status = 'pending'
    and j.completed_at <= now() - make_interval(days => cfg.earning_release_days)
    and (
      (j.job_type = 'one_off' and exists (select 1 from public.payment_transactions pt
         where pt.service_order_id = j.service_order_id and pt.status in ('confirmed', 'paid_out')))
      or
      (j.job_type = 'subscription_clean' and exists (select 1 from public.payment_transactions pt
         where pt.subscription_id = j.subscription_id and pt.status in ('confirmed', 'paid_out')
           and pt.charge_date between j.service_date - 31 and j.service_date + 31))
    );
  get diagnostics n = row_count;
  return n;
end $$;

-- Claims all available earnings for one operator into a transfer, atomically.
-- The idempotency key makes repeated payout runs harmless.
create or replace function public.claim_earnings_for_transfer(p_operator uuid, p_period_end date)
returns public.marketplace_transfers
language plpgsql security definer set search_path = public as $$
declare tr public.marketplace_transfers; total bigint; adj bigint; failed_count integer;
  key text := 'payout:' || p_operator || ':' || p_period_end;
begin
  if not (public.is_service_role() or public.is_admin()) then raise exception 'forbidden' using errcode = '42501'; end if;
  -- One live transfer per operator and period; a retry after a failure gets a
  -- new deterministic key (Stripe replays errors for a reused key).
  perform pg_advisory_xact_lock(hashtext(key));
  select * into tr from public.marketplace_transfers
   where operator_id = p_operator and period_end = p_period_end and status <> 'failed'
   order by created_at desc limit 1;
  if found then return tr; end if;
  select count(*) into failed_count from public.marketplace_transfers
   where operator_id = p_operator and period_end = p_period_end and status = 'failed';
  if failed_count > 0 then key := key || ':retry' || failed_count; end if;
  perform 1 from public.operator_earnings where operator_id = p_operator and status = 'available'
    and transfer_id is null for update;
  select coalesce(sum(operator_share_pence), 0) into total from public.operator_earnings
   where operator_id = p_operator and status = 'available' and transfer_id is null
     and (select completed_at from public.jobs where id = job_id)::date <= p_period_end;
  select coalesce(sum(amount_pence), 0) into adj from public.payment_adjustments
   where operator_id = p_operator and applied_transfer_id is null;
  if total + adj <= 0 then return null; end if;
  insert into public.marketplace_transfers (operator_id, amount_pence, idempotency_key, period_end, created_by)
  values (p_operator, total + adj, key, p_period_end, auth.uid()) returning * into tr;
  update public.operator_earnings set status = 'transferring', transfer_id = tr.id
   where operator_id = p_operator and status = 'available' and transfer_id is null
     and (select completed_at from public.jobs where id = job_id)::date <= p_period_end;
  update public.payment_adjustments set applied_transfer_id = tr.id
   where operator_id = p_operator and applied_transfer_id is null;
  return tr;
end $$;
-- payment_adjustments.applied_transfer_id is set once by claim; allow only that.
drop trigger adjustments_immutable on public.payment_adjustments;
create or replace function public.guard_adjustment_update() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'payment_adjustments is append-only' using errcode = '42501'; end if;
  if (to_jsonb(new) - 'applied_transfer_id') <> (to_jsonb(old) - 'applied_transfer_id')
     or old.applied_transfer_id is not null then
    raise exception 'payment_adjustments is append-only' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger adjustments_guard before update or delete on public.payment_adjustments
  for each row execute function public.guard_adjustment_update();

create or replace function public.finalize_transfer(p_transfer uuid, p_stripe_transfer_id text) returns public.marketplace_transfers
language plpgsql security definer set search_path = public as $$
declare tr public.marketplace_transfers;
begin
  if not (public.is_service_role() or public.is_admin()) then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into tr from public.marketplace_transfers where id = p_transfer for update;
  if tr.status in ('created', 'paid') then return tr; end if;
  if tr.status <> 'pending' then raise exception 'transfer in state %', tr.status using errcode = 'P0001'; end if;
  update public.marketplace_transfers set status = 'created', stripe_transfer_id = p_stripe_transfer_id
   where id = p_transfer returning * into tr;
  update public.operator_earnings set status = 'transferred' where transfer_id = p_transfer and status = 'transferring';
  perform public.post_ledger('transfer_created', jsonb_build_array(
    jsonb_build_object('account', 'operator_payable', 'amount', tr.amount_pence, 'operator_id', tr.operator_id, 'transfer_id', tr.id),
    jsonb_build_object('account', 'stripe_balance', 'amount', -tr.amount_pence, 'operator_id', tr.operator_id, 'transfer_id', tr.id)));
  return tr;
end $$;

create or replace function public.fail_transfer(p_transfer uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (public.is_service_role() or public.is_admin()) then raise exception 'forbidden' using errcode = '42501'; end if;
  update public.marketplace_transfers set status = 'failed', failure_reason = p_reason
   where id = p_transfer and status = 'pending';
  if found then
    update public.operator_earnings set status = 'available', transfer_id = null where transfer_id = p_transfer and status = 'transferring';
    update public.payment_adjustments set applied_transfer_id = null where applied_transfer_id = p_transfer;
  end if;
end $$;
-- fail_transfer must be able to release adjustments: allow clearing from a failed transfer.
create or replace function public.guard_adjustment_update() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'payment_adjustments is append-only' using errcode = '42501'; end if;
  if (to_jsonb(new) - 'applied_transfer_id') <> (to_jsonb(old) - 'applied_transfer_id') then
    raise exception 'payment_adjustments is append-only' using errcode = '42501';
  end if;
  if old.applied_transfer_id is not null and new.applied_transfer_id is null
     and not exists (select 1 from public.marketplace_transfers where id = old.applied_transfer_id and status = 'failed') then
    raise exception 'adjustment already applied' using errcode = '42501';
  end if;
  return new;
end $$;

-- Refunds reverse the marketplace split: if the operator has not been paid,
-- the earning is reversed; otherwise a clawback adjustment is recorded.
create or replace function public.record_refund(p_payment uuid, p_job uuid, p_amount bigint, p_reason text,
  p_provider_refund_id text default null) returns public.refunds
language plpgsql security definer set search_path = public as $$
declare rf public.refunds; t public.payment_transactions; e public.operator_earnings; adj uuid;
  clearing text; op_part bigint;
begin
  if not (public.is_service_role() or public.is_admin()) then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into t from public.payment_transactions where id = p_payment for update;
  if not found then raise exception 'payment not found' using errcode = 'P0002'; end if;
  if p_provider_refund_id is not null then
    select * into rf from public.refunds where provider_refund_id = p_provider_refund_id;
    if found then return rf; end if;
  end if;
  if p_amount > t.amount_pence - coalesce((select sum(amount_pence) from public.refunds where payment_transaction_id = p_payment and status <> 'failed'), 0) then
    raise exception 'refund exceeds amount paid' using errcode = 'P0001';
  end if;
  insert into public.refunds (payment_transaction_id, job_id, provider_refund_id, amount_pence, reason, status, created_by)
  values (p_payment, p_job, p_provider_refund_id, p_amount, p_reason, 'succeeded', auth.uid()) returning * into rf;
  clearing := case t.provider when 'gocardless' then 'provider_clearing_gocardless' else 'provider_clearing_stripe' end;
  perform public.post_ledger('refund', jsonb_build_array(
    jsonb_build_object('account', 'refunds_issued', 'amount', p_amount, 'customer_id', t.customer_id, 'refund_id', rf.id, 'payment_transaction_id', t.id),
    jsonb_build_object('account', clearing, 'amount', -p_amount, 'customer_id', t.customer_id, 'refund_id', rf.id, 'payment_transaction_id', t.id)));
  if p_job is not null then
    select * into e from public.operator_earnings where job_id = p_job for update;
    if found then
      op_part := least(e.operator_share_pence, p_amount - public.platform_share(p_amount, e.commission_bps));
      if e.status in ('pending', 'available') and op_part >= e.operator_share_pence then
        update public.operator_earnings set status = 'reversed', reversed_at = now(), reversal_reason = p_reason where id = e.id;
        perform public.post_ledger('earning_reversed', jsonb_build_array(
          jsonb_build_object('account', 'operator_payable', 'amount', e.operator_share_pence, 'operator_id', e.operator_id, 'earning_id', e.id, 'refund_id', rf.id),
          jsonb_build_object('account', 'platform_service_cost', 'amount', -e.operator_share_pence, 'operator_id', e.operator_id, 'earning_id', e.id, 'refund_id', rf.id)));
        update public.refunds set operator_reversal_done = true where id = rf.id returning * into rf;
      elsif op_part > 0 then
        insert into public.payment_adjustments (operator_id, amount_pence, reason, refund_id, created_by)
        values (e.operator_id, -op_part, 'Refund clawback: ' || p_reason, rf.id, auth.uid()) returning id into adj;
        perform public.post_ledger('refund_clawback', jsonb_build_array(
          jsonb_build_object('account', 'operator_payable', 'amount', op_part, 'operator_id', e.operator_id, 'adjustment_id', adj, 'refund_id', rf.id),
          jsonb_build_object('account', 'platform_service_cost', 'amount', -op_part, 'operator_id', e.operator_id, 'adjustment_id', adj, 'refund_id', rf.id)));
        update public.refunds set operator_reversal_done = true where id = rf.id returning * into rf;
      end if;
    end if;
  end if;
  perform public.audit('finance.refund', 'refund', rf.id::text, null, to_jsonb(rf), p_reason);
  return rf;
end $$;

-- ---------------------------------------------------------------------------
-- Bulk rescheduling (bank holidays, council delays)
-- ---------------------------------------------------------------------------
create or replace function public.preview_reschedule(p_reason text, p_date date, p_shift_days integer,
  p_route_templates uuid[]) returns uuid
language plpgsql security definer set search_path = public as $$
declare b uuid; tmpl uuid; cap integer; existing integer; proposed date := p_date + p_shift_days;
begin
  perform public.require_admin();
  if p_route_templates is null or array_length(p_route_templates, 1) is null then
    select array_agg(distinct r.route_template_id) into p_route_templates from public.routes r where r.service_date = p_date;
  end if;
  insert into public.reschedule_batches (reason, affected_date, shift_days, route_template_ids, created_by)
  values (p_reason, p_date, p_shift_days, coalesce(p_route_templates, '{}'), auth.uid()) returning id into b;

  insert into public.reschedule_batch_items (batch_id, job_id, original_date, proposed_date, conflict)
  select b, j.id, j.service_date, proposed,
    case
      when proposed < public.uk_today() then 'not_schedulable'
      when j.job_type = 'subscription_clean' and exists (
        select 1 from public.subscription_skips sk join public.jobs j2 on j2.id = sk.job_id
        where sk.subscription_id = j.subscription_id and j2.service_date = proposed) then 'skip_booked'
      when r.operator_id is null or not public.operator_available_on(r.operator_id, proposed) then 'operator_unavailable'
    end
  from public.jobs j join public.routes r on r.id = j.route_id
  join public.route_stops s on s.job_id = j.id
  where j.service_date = p_date and j.status = 'scheduled' and r.route_template_id = any(p_route_templates);

  -- Capacity on the target date: jobs beyond the route's capacity are held back,
  -- taking the last stops on the route first.
  foreach tmpl in array coalesce(p_route_templates, '{}') loop
    cap := public.route_daily_capacity(tmpl, proposed);
    existing := public.route_booked_jobs(tmpl, proposed);
    update public.reschedule_batch_items i set conflict = 'over_capacity'
    from (
      select bi.id, row_number() over (order by s.position) rn
      from public.reschedule_batch_items bi join public.jobs j on j.id = bi.job_id
      join public.routes r on r.id = j.route_id join public.route_stops s on s.job_id = j.id
      where bi.batch_id = b and bi.conflict is null and r.route_template_id = tmpl
    ) ranked
    where i.id = ranked.id and existing + ranked.rn > cap;
  end loop;
  update public.reschedule_batch_items set include = (conflict is null) where batch_id = b;
  return b;
end $$;

create or replace function public.set_reschedule_item(p_item uuid, p_include boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_admin();
  update public.reschedule_batch_items i set include = p_include and i.conflict is null
  from public.reschedule_batches b where b.id = i.batch_id and i.id = p_item and b.status = 'previewed';
end $$;

create or replace function public.apply_reschedule(p_batch uuid, p_customer_message text, p_operator_message text)
returns integer
language plpgsql security definer set search_path = public as $$
declare b public.reschedule_batches; it record; n integer := 0; cfg public.platform_settings := public.settings();
  send_at timestamptz := now() + make_interval(mins => cfg.reschedule_undo_minutes); op uuid;
begin
  perform public.require_admin();
  select * into b from public.reschedule_batches where id = p_batch for update;
  if b.status <> 'previewed' then raise exception 'batch already %', b.status using errcode = 'P0001'; end if;
  for it in select i.*, j.customer_id from public.reschedule_batch_items i join public.jobs j on j.id = i.job_id
            where i.batch_id = p_batch and i.include and i.conflict is null for update of i loop
    -- Only move jobs still in the state we previewed.
    update public.jobs set service_date = it.proposed_date
     where id = it.job_id and status = 'scheduled' and service_date = it.original_date;
    if found then
      perform public.assign_job_to_route(it.job_id);
      insert into public.job_status_events (job_id, from_status, to_status, actor_id, reason, metadata)
      values (it.job_id, 'scheduled', 'scheduled', auth.uid(), b.reason,
        jsonb_build_object('batch_id', p_batch, 'from', it.original_date, 'to', it.proposed_date));
      update public.reschedule_batch_items set applied = true where id = it.id;
      -- Messages wait for the undo window to pass before sending.
      perform public.enqueue_task('send_notification', jsonb_build_object('template', 'job_rescheduled',
        'profile_id', it.customer_id, 'category', 'transactional', 'batch_id', p_batch,
        'vars', jsonb_build_object('from', it.original_date, 'to', it.proposed_date, 'reason', b.reason, 'message', p_customer_message)),
        'reschedule:' || p_batch || ':' || it.job_id, send_at);
      n := n + 1;
    end if;
  end loop;
  for op in select distinct r.operator_id from public.reschedule_batch_items i join public.jobs j on j.id = i.job_id
            join public.routes r on r.id = j.route_id where i.batch_id = p_batch and i.applied and r.operator_id is not null loop
    perform public.enqueue_task('send_notification', jsonb_build_object('template', 'operator_route_changed',
      'profile_id', op, 'category', 'transactional', 'batch_id', p_batch,
      'vars', jsonb_build_object('from', b.affected_date, 'to', b.affected_date + b.shift_days, 'count', n, 'message', p_operator_message)),
      'reschedule:' || p_batch || ':op:' || op, send_at);
  end loop;
  update public.reschedule_batches set status = 'applied', applied_by = auth.uid(), applied_at = now(),
    customer_message = p_customer_message, operator_message = p_operator_message where id = p_batch;
  perform public.audit('reschedule.apply', 'reschedule_batch', p_batch::text, null,
    jsonb_build_object('jobs_moved', n, 'date', b.affected_date, 'shift_days', b.shift_days), b.reason);
  return n;
end $$;

create or replace function public.undo_reschedule(p_batch uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare b public.reschedule_batches; it record; n integer := 0;
begin
  perform public.require_admin();
  select * into b from public.reschedule_batches where id = p_batch for update;
  if b.status <> 'applied' then raise exception 'batch is not applied' using errcode = 'P0001'; end if;
  if now() > b.applied_at + make_interval(mins => (public.settings()).reschedule_undo_minutes) then
    raise exception 'undo window has passed' using errcode = 'P0001';
  end if;
  for it in select * from public.reschedule_batch_items where batch_id = p_batch and applied loop
    update public.jobs set service_date = it.original_date
     where id = it.job_id and status = 'scheduled' and service_date = it.proposed_date;
    if found then
      perform public.assign_job_to_route(it.job_id);
      insert into public.job_status_events (job_id, from_status, to_status, actor_id, reason, metadata)
      values (it.job_id, 'scheduled', 'scheduled', auth.uid(), 'reschedule undone', jsonb_build_object('batch_id', p_batch));
      n := n + 1;
    end if;
  end loop;
  -- Cancel the messages that were waiting for the undo window.
  update public.background_tasks set status = 'done', last_error = 'cancelled: reschedule undone'
   where status = 'pending' and dedupe_key like 'reschedule:' || p_batch || ':%';
  update public.reschedule_batches set status = 'undone', undone_at = now() where id = p_batch;
  perform public.audit('reschedule.undo', 'reschedule_batch', p_batch::text, null, jsonb_build_object('jobs_restored', n), null);
  return n;
end $$;

-- ---------------------------------------------------------------------------
-- Background task claiming (used by the cron worker)
-- ---------------------------------------------------------------------------
create or replace function public.claim_tasks(p_limit integer default 20) returns setof public.background_tasks
language sql security definer set search_path = public as $$
  update public.background_tasks t set status = 'running', locked_at = now(), attempts = attempts + 1
  where t.id in (
    select id from public.background_tasks
    where (status = 'pending' or (status = 'failed' and attempts < max_attempts)
           or (status = 'running' and locked_at < now() - interval '10 minutes'))
      and run_at <= now()
    order by run_at limit p_limit for update skip locked)
  returning t.*
$$;

create or replace function public.refresh_operator_performance(p_start date, p_end date) returns void
language sql security definer set search_path = public as $$
  insert into public.operator_performance (operator_id, period_start, period_end, jobs_scheduled, jobs_completed,
    jobs_failed, photo_proofs, qr_proofs, earnings_pence, computed_at)
  select op.user_id, p_start, p_end,
    count(j.id) filter (where j.status <> 'cancelled'),
    count(j.id) filter (where j.status = 'completed'),
    count(j.id) filter (where j.status = 'failed'),
    count(j.id) filter (where j.completion_method = 'photo'),
    count(j.id) filter (where j.completion_method = 'qr'),
    coalesce(sum(e.operator_share_pence), 0), now()
  from public.operator_profiles op
  left join public.jobs j on j.operator_id = op.user_id and j.service_date between p_start and p_end
  left join public.operator_earnings e on e.job_id = j.id
  group by op.user_id
  on conflict (operator_id, period_start) do update set period_end = excluded.period_end,
    jobs_scheduled = excluded.jobs_scheduled, jobs_completed = excluded.jobs_completed,
    jobs_failed = excluded.jobs_failed, photo_proofs = excluded.photo_proofs, qr_proofs = excluded.qr_proofs,
    earnings_pence = excluded.earnings_pence, computed_at = now()
$$;

-- ---------------------------------------------------------------------------
-- Admin dashboard metrics (computed from real data)
-- ---------------------------------------------------------------------------
create or replace function public.admin_metrics(p_days integer default 30) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare today date := public.uk_today(); res jsonb; active_now integer; active_start integer; cancelled_period integer;
begin
  if not (public.is_service_role() or public.is_staff()) then raise exception 'forbidden' using errcode = '42501'; end if;
  select count(*) into active_now from public.subscriptions where status in ('active', 'past_due');
  select count(*) into active_start from public.subscriptions
   where activated_at < now() - make_interval(days => p_days) and (cancelled_at is null or cancelled_at >= now() - make_interval(days => p_days));
  select count(*) into cancelled_period from public.subscriptions where cancelled_at >= now() - make_interval(days => p_days);
  res := jsonb_build_object(
    'mrr_pence', (select coalesce(sum(monthly_price_pence), 0) from public.subscriptions where status in ('active', 'past_due')),
    'subscribers', active_now,
    'net_new', (select count(*) from public.subscriptions where activated_at >= now() - make_interval(days => p_days)) - cancelled_period,
    'churn_bps', case when active_start > 0 then (cancelled_period * 10000) / active_start else 0 end,
    'operators_active', (select count(*) from public.operator_profiles where status = 'approved'),
    'operators_pending', (select count(*) from public.operator_profiles where status = 'applicant'),
    'jobs_today', (select count(*) from public.jobs where service_date = today and status <> 'cancelled'),
    'jobs_week', (select count(*) from public.jobs where service_date between today - (extract(isodow from today)::int - 1) and today - (extract(isodow from today)::int - 1) + 6 and status <> 'cancelled'),
    'completed_today', (select count(*) from public.jobs where service_date = today and status = 'completed'),
    'failed_today', (select count(*) from public.jobs where service_date = today and status = 'failed'),
    'areas_active', (select count(*) from public.service_areas where status = 'active'),
    'areas_total', (select count(*) from public.service_areas),
    'outstanding_payouts_pence', (select coalesce(sum(operator_share_pence), 0) from public.operator_earnings where status in ('pending', 'available', 'transferring'))
      + (select coalesce(sum(amount_pence), 0) from public.payment_adjustments where operator_id is not null and applied_transfer_id is null),
    'seasonal_revenue_pence', (select coalesce(sum(price_pence), 0) from public.service_orders
       where status in ('approved', 'scheduled', 'completed') and approved_at >= now() - make_interval(days => p_days)),
    'seasonal_orders', (select count(*) from public.service_orders
       where status in ('approved', 'scheduled', 'completed') and approved_at >= now() - make_interval(days => p_days))
  );
  return res;
end $$;
