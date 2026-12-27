-- Admin operations for the marketplace. Same pattern as the original admin
-- functions: role checked in the database, every change audited.

create or replace function public.admin_save_category(p_id uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare b public.service_categories; cid uuid;
begin
  perform public.require_admin();
  if p_id is null then
    insert into public.service_categories (slug, name, description, icon, sort_order, active)
    values (p->>'slug', trim(p->>'name'), nullif(trim(p->>'description'), ''), coalesce(nullif(p->>'icon', ''), 'home'), coalesce((p->>'sort_order')::integer, 100), coalesce((p->>'active')::boolean, true))
    returning id into cid;
  else
    select * into b from public.service_categories where id = p_id for update;
    if not found then raise exception 'category not found' using errcode = 'P0002'; end if;
    update public.service_categories set name = trim(p->>'name'), description = nullif(trim(p->>'description'), ''),
      icon = coalesce(nullif(p->>'icon', ''), icon), sort_order = coalesce((p->>'sort_order')::integer, sort_order), active = coalesce((p->>'active')::boolean, active) where id = p_id;
    cid := p_id;
  end if;
  perform public.audit('category.save', 'service_category', cid::text, to_jsonb(b), p, null);
  return cid;
end $$;

create or replace function public.admin_save_product(p_id uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare b public.service_products; pid uuid := p_id;
begin
  perform public.require_admin();
  if p_id is null then
    insert into public.service_products (category_id, slug, name, kind, booking_type, active)
    values ((p->>'category_id')::uuid, p->>'slug', trim(p->>'name'), 'one_off', coalesce(p->>'booking_type', 'one_off'), false) returning id into pid;
  end if;
  select * into b from public.service_products where id = pid for update;
  if not found then raise exception 'service not found' using errcode = 'P0002'; end if;
  update public.service_products set category_id = (p->>'category_id')::uuid, name = trim(p->>'name'),
    short_description = nullif(trim(p->>'short_description'), ''), description = nullif(trim(p->>'description'), ''),
    image_url = nullif(trim(p->>'image_url'), ''), booking_type = p->>'booking_type', pricing_source = p->>'pricing_source',
    unit_label = nullif(trim(p->>'unit_label'), ''), included_units = (p->>'included_units')::integer, distribution = p->>'distribution',
    offer_expiry_hours = (p->>'offer_expiry_hours')::integer, lead_days = nullif(p->>'lead_days', '')::integer,
    cancel_cutoff_hours = nullif(p->>'cancel_cutoff_hours', '')::integer, requires_photo = (p->>'requires_photo')::boolean,
    includes = array(select jsonb_array_elements_text(coalesce(p->'includes', '[]'))), excludes = array(select jsonb_array_elements_text(coalesce(p->'excludes', '[]'))),
    featured = (p->>'featured')::boolean, sort_order = (p->>'sort_order')::integer
  where id = pid;
  perform public.audit(case when p_id is null then 'service.create' else 'service.update' end, 'service_product', pid::text, to_jsonb(b), p, null);
  return pid;
end $$;

-- A service can only go live when it can actually be priced and scheduled.
create or replace function public.admin_set_product_active(p_id uuid, p_active boolean) returns void
language plpgsql security definer set search_path = public as $$
declare b public.service_products;
begin
  perform public.require_admin();
  select * into b from public.service_products where id = p_id for update;
  if not found then raise exception 'service not found' using errcode = 'P0002'; end if;
  if p_active and b.pricing_source = 'platform' and not exists (select 1 from public.pricing_rules where product_id = p_id and one_off_price_pence is not null
      and effective_from <= public.uk_today() and (effective_to is null or effective_to > public.uk_today())) then
    raise exception 'service_not_ready: set a price first' using errcode = 'P0001';
  end if;
  if p_active and b.booking_type <> 'one_off' and not exists (select 1 from public.service_frequencies where product_id = p_id and active) then
    raise exception 'service_not_ready: add at least one frequency first' using errcode = 'P0001';
  end if;
  update public.service_products set active = p_active where id = p_id;
  perform public.audit('service.active', 'service_product', p_id::text, jsonb_build_object('active', b.active), jsonb_build_object('active', p_active), null);
end $$;

create or replace function public.admin_set_service_price(p_product uuid, p_base bigint, p_unit bigint) returns void
language plpgsql security definer set search_path = public as $$
declare prev public.pricing_rules; today date := public.uk_today();
begin
  perform public.require_admin();
  select * into prev from public.pricing_rules where product_id = p_product and one_off_price_pence is not null and min_bins is null
    and effective_from <= today and (effective_to is null or effective_to > today) order by effective_from desc limit 1 for update;
  if prev.effective_from = today then
    update public.pricing_rules set one_off_price_pence = p_base, unit_price_pence = coalesce(p_unit, 0) where id = prev.id;
  else
    update public.pricing_rules set effective_to = today where id = prev.id;
    insert into public.pricing_rules (product_id, one_off_price_pence, unit_price_pence, effective_from) values (p_product, p_base, coalesce(p_unit, 0), today);
  end if;
  perform public.audit('pricing.set', 'service_product', p_product::text, to_jsonb(prev), jsonb_build_object('base', p_base, 'unit', p_unit), null);
end $$;

create or replace function public.admin_save_frequency(p_product uuid, p_interval integer, p_label text, p_price_bps integer, p_active boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_admin();
  insert into public.service_frequencies (product_id, interval_days, label, price_bps, active, sort_order) values (p_product, p_interval, trim(p_label), p_price_bps, p_active, p_interval)
  on conflict (product_id, interval_days) do update set label = excluded.label, price_bps = excluded.price_bps, active = excluded.active;
  perform public.audit('service.frequency', 'service_product', p_product::text, null, jsonb_build_object('interval_days', p_interval, 'label', p_label, 'price_bps', p_price_bps, 'active', p_active), null);
end $$;

create or replace function public.admin_save_question(p_id uuid, p_product uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare b public.service_questions; qid uuid := p_id;
begin
  perform public.require_admin();
  if p_id is null then
    insert into public.service_questions (product_id, key, label, help, kind, options, required, min_value, max_value, price_role, sort_order)
    values (p_product, p->>'key', trim(p->>'label'), nullif(trim(p->>'help'), ''), p->>'kind', coalesce(p->'options', '[]'), (p->>'required')::boolean,
      nullif(p->>'min_value', '')::integer, nullif(p->>'max_value', '')::integer, coalesce(p->>'price_role', 'none'), coalesce((p->>'sort_order')::integer, 100)) returning id into qid;
  else
    select * into b from public.service_questions where id = p_id and product_id = p_product for update;
    if not found then raise exception 'question not found' using errcode = 'P0002'; end if;
    update public.service_questions set label = trim(p->>'label'), help = nullif(trim(p->>'help'), ''), kind = p->>'kind', options = coalesce(p->'options', '[]'),
      required = (p->>'required')::boolean, min_value = nullif(p->>'min_value', '')::integer, max_value = nullif(p->>'max_value', '')::integer,
      price_role = coalesce(p->>'price_role', 'none'), sort_order = coalesce((p->>'sort_order')::integer, sort_order), active = coalesce((p->>'active')::boolean, active) where id = p_id;
  end if;
  perform public.audit('service.question', 'service_product', p_product::text, to_jsonb(b), p, null);
  return qid;
end $$;

create or replace function public.admin_set_requirements(p_category uuid, p_product uuid, p_keys text[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_admin();
  if p_product is not null then
    delete from public.product_requirements where product_id = p_product and not (requirement_key = any(p_keys));
    insert into public.product_requirements select p_product, k from unnest(p_keys) k on conflict do nothing;
  else
    delete from public.category_requirements where category_id = p_category and not (requirement_key = any(p_keys));
    insert into public.category_requirements select p_category, k from unnest(p_keys) k on conflict do nothing;
  end if;
  perform public.audit('service.requirements', case when p_product is null then 'service_category' else 'service_product' end, coalesce(p_product, p_category)::text, null, to_jsonb(p_keys), null);
end $$;

create or replace function public.admin_save_region(p_id uuid, p_slug text, p_name text, p_districts text[], p_status text) returns void
language plpgsql security definer set search_path = public as $$
declare d text; clean text[] := '{}';
begin
  perform public.require_admin();
  foreach d in array p_districts loop
    d := upper(trim(d)); continue when d = '';
    if d !~ '^[A-Z]{1,2}[0-9][0-9A-Z]?$' then raise exception 'invalid_area: %', d using errcode = '22023'; end if;
    clean := clean || d;
  end loop;
  if p_id is null then insert into public.regions (slug, name, districts, status) values (p_slug, trim(p_name), clean, p_status);
  else update public.regions set name = trim(p_name), districts = clean, status = p_status where id = p_id; end if;
  perform public.audit('region.save', 'region', coalesce(p_id::text, p_slug), null, jsonb_build_object('name', p_name, 'districts', clean, 'status', p_status), null);
end $$;

-- ---------------------------------------------------------------------------
-- Bookings
-- ---------------------------------------------------------------------------
-- Partners who could take a request, for manual assignment.
create or replace function public.admin_booking_candidates(p_request uuid)
returns table (operator_id uuid, name text, free_on_day boolean, week_load integer)
language plpgsql stable security definer set search_path = public as $$
declare r public.booking_requests; pr public.properties; d date;
begin
  perform public.require_admin();
  select * into r from public.booking_requests where id = p_request;
  select * into pr from public.properties where id = r.property_id;
  d := greatest(r.requested_date, public.uk_today());
  return query select e.operator_id, coalesce(o.business_name, o.display_name), public.partner_free_on(e.operator_id, d),
      public.partner_load(e.operator_id, date_trunc('week', d)::date, date_trunc('week', d)::date + 6)
    from public.eligible_partners(r.product_id, pr.postcode, pr.lat, pr.lng, r.kind = 'recurring') e
    join public.operator_profiles o on o.user_id = e.operator_id where e.operator_id is distinct from r.operator_id order by 3 desc, 4;
end $$;

-- Staff place a booking with a partner by agreement: unmatched requests, or taking over an accepted one.
create or replace function public.admin_assign_booking(p_request uuid, p_operator uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare r public.booking_requests; pr public.properties; bps integer; svc text;
begin
  perform public.require_admin();
  if coalesce(length(trim(p_reason)), 0) = 0 then raise exception 'reason required' using errcode = '22023'; end if;
  select * into r from public.booking_requests where id = p_request for update;
  if not found then raise exception 'booking not found' using errcode = 'P0002'; end if;
  if r.status not in ('open', 'unmatched', 'accepted') then raise exception 'booking is %', r.status using errcode = 'P0001'; end if;
  if p_operator = r.operator_id then raise exception 'already with this partner' using errcode = 'P0001'; end if;
  select * into pr from public.properties where id = r.property_id;
  if not exists (select 1 from public.eligible_partners(r.product_id, pr.postcode, pr.lat, pr.lng, r.kind = 'recurring') e where e.operator_id = p_operator) then
    raise exception 'not_eligible: this partner is not approved, covered or cleared for this service' using errcode = 'P0001';
  end if;
  update public.booking_offers set status = 'withdrawn', responded_at = now() where request_id = r.id and status in ('offered', 'accepted');
  insert into public.booking_offers (request_id, operator_id, status, expires_at, responded_at) values (r.id, p_operator, 'accepted', now(), now())
  on conflict (request_id, operator_id) do update set status = 'accepted', responded_at = now();
  if r.status <> 'accepted' then
    perform public.confirm_partner(r.id, p_operator);
  else
    -- Handover. The customer's price never changes; the new partner's own commission terms apply from here.
    bps := public.commission_for(r.product_id, p_operator);
    update public.booking_requests set operator_id = p_operator, accepted_at = now(), commission_bps = bps,
      partner_snapshot = (select jsonb_build_object('business_name', coalesce(business_name, display_name), 'legal_form', legal_form, 'company_number', company_number, 'terms_version', terms_version)
        from public.operator_profiles where user_id = p_operator) where id = r.id;
    update public.subscriptions set operator_id = p_operator, commission_bps = bps where request_id = r.id;
    update public.jobs set operator_id = p_operator, commission_bps = bps where request_id = r.id and status = 'scheduled';
    select name into svc from public.service_products where id = r.product_id;
    perform public.notify('partner_booking_cancelled', r.operator_id, jsonb_build_object('service', svc, 'date', r.requested_date), 'reassigned_from:' || r.id || ':' || r.operator_id);
    perform public.notify('partner_booking_confirmed', p_operator, jsonb_build_object('service', svc, 'date', coalesce((select min(service_date) from public.jobs where request_id = r.id and status = 'scheduled'), r.requested_date)),
      'reassigned_to:' || r.id || ':' || p_operator);
    perform public.notify('booking_confirmed', r.customer_id, jsonb_build_object('service', svc, 'price_pence', r.price_pence,
      'date', coalesce((select min(service_date) from public.jobs where request_id = r.id and status = 'scheduled'), r.requested_date),
      'partner', (select coalesce(business_name, display_name) from public.operator_profiles where user_id = p_operator), 'link', '/account/bookings/' || r.id), 'reassigned_customer:' || r.id || ':' || p_operator);
  end if;
  perform public.audit('booking.assign', 'booking_request', r.id::text, jsonb_build_object('operator_id', r.operator_id, 'status', r.status), jsonb_build_object('operator_id', p_operator), p_reason);
end $$;

create or replace function public.admin_update_ticket(p_ticket uuid, p_status text, p_message text, p_internal boolean) returns void
language plpgsql security definer set search_path = public as $$
declare t public.support_tickets;
begin
  perform public.require_admin();
  select * into t from public.support_tickets where id = p_ticket for update;
  if not found then raise exception 'ticket not found' using errcode = 'P0002'; end if;
  if p_status = 'resolved' and t.status <> 'resolved' and coalesce(length(trim(p_message)), 0) = 0 then raise exception 'explain the outcome before resolving' using errcode = '22023'; end if;
  if coalesce(length(trim(p_message)), 0) > 0 then
    insert into public.support_ticket_messages (ticket_id, author_id, from_staff, internal, body) values (t.id, auth.uid(), true, p_internal and p_status <> 'resolved', trim(p_message));
    if not p_internal or p_status = 'resolved' then
      perform public.notify('ticket_reply', t.opened_by, jsonb_build_object('reference', t.reference, 'message', trim(p_message),
        'link', case when t.opened_as = 'partner' then '/operator/help' else '/account/help' end), 'ticket_reply:' || t.id || ':' || extract(epoch from clock_timestamp())::bigint);
    end if;
  end if;
  update public.support_tickets set status = p_status, resolution = case when p_status = 'resolved' then coalesce(nullif(trim(p_message), ''), resolution) else resolution end,
    resolved_at = case when p_status = 'resolved' then coalesce(resolved_at, now()) end where id = t.id;
  perform public.audit('ticket.update', 'support_ticket', t.id::text, jsonb_build_object('status', t.status), jsonb_build_object('status', p_status), null);
end $$;

create or replace function public.admin_set_review_status(p_review uuid, p_status text, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_admin();
  if coalesce(length(trim(p_reason)), 0) = 0 then raise exception 'reason required' using errcode = '22023'; end if;
  update public.reviews set status = p_status where id = p_review;
  perform public.audit('review.status', 'review', p_review::text, null, jsonb_build_object('status', p_status), p_reason);
end $$;

-- ---------------------------------------------------------------------------
-- Reporting
-- ---------------------------------------------------------------------------
-- GMV counts completed work at the price the customer agreed; revenue is ROTA's share of it.
create or replace function public.marketplace_metrics(p_days integer default 30) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare since timestamptz := now() - make_interval(days => p_days);
begin
  if not (public.is_service_role() or public.is_staff()) then raise exception 'forbidden' using errcode = '42501'; end if;
  return jsonb_build_object(
    'customers_total', (select count(*) from public.customer_profiles c join public.profiles p on p.id = c.user_id where p.deleted_at is null),
    'customers_active', (select count(distinct x.customer_id) from (select customer_id from public.subscriptions where status in ('active', 'paused', 'past_due')
       union select customer_id from public.jobs where service_date >= (since at time zone 'Europe/London')::date and status <> 'cancelled') x),
    'partners_approved', (select count(*) from public.operator_profiles where status = 'approved'),
    'applications_pending', (select count(*) from public.operator_profiles where status = 'applicant' and submitted_at is not null),
    'subscriptions_active', (select count(*) from public.subscriptions where status in ('active', 'past_due')),
    'bookings_new', (select count(*) from public.booking_requests where created_at >= since) + (select count(*) from public.subscriptions where request_id is null and activated_at >= since)
       + (select count(*) from public.service_orders where request_id is null and created_at >= since),
    'requests_open', (select count(*) from public.booking_requests where status = 'open'),
    'requests_unmatched', (select count(*) from public.booking_requests where status = 'unmatched'),
    'visits_completed', (select count(*) from public.jobs where status = 'completed' and completed_at >= since),
    'bookings_cancelled', (select count(*) from public.booking_requests where status in ('cancelled', 'unfilled') and updated_at >= since) + (select count(*) from public.subscriptions where request_id is null and cancelled_at >= since),
    'gmv_pence', (select coalesce(sum(gross_pence), 0) from public.operator_earnings where created_at >= since and status <> 'reversed'),
    'revenue_pence', (select coalesce(sum(platform_share_pence), 0) from public.operator_earnings where created_at >= since and status <> 'reversed'),
    'collected_pence', (select coalesce(sum(amount_pence), 0) from public.payment_transactions where confirmed_at >= since),
    'refunded_pence', (select coalesce(sum(amount_pence), 0) from public.refunds where created_at >= since and status = 'succeeded'),
    'tickets_open', (select count(*) from public.support_tickets where status <> 'resolved'));
end $$;

create or replace function public.revenue_by_service(p_days integer default 30)
returns table (product_id uuid, service text, category text, visits bigint, gmv_pence bigint, revenue_pence bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.is_service_role() or public.is_staff()) then raise exception 'forbidden' using errcode = '42501'; end if;
  return query select p.id, p.name, c.name, count(*), sum(e.gross_pence)::bigint, sum(e.platform_share_pence)::bigint
    from public.operator_earnings e join public.jobs j on j.id = e.job_id join public.service_products p on p.id = j.product_id join public.service_categories c on c.id = p.category_id
    where e.created_at >= now() - make_interval(days => p_days) and e.status <> 'reversed' group by 1, 2, 3 order by 5 desc;
end $$;

-- Demand against supply per postcode district.
create or replace function public.geography_report(p_days integer default 90)
returns table (district text, region text, searches bigint, uncovered bigint, waitlist bigint, partners bigint, services_covered bigint, bookings bigint, gmv_pence bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.is_service_role() or public.is_staff()) then raise exception 'forbidden' using errcode = '42501'; end if;
  return query
  with live as (select o.user_id from public.operator_profiles o where o.status = 'approved' and o.accepting_work),
  ds as (
    select unnest(r.districts) as d from public.regions r union select s.district from public.demand_searches s
    union select w.district from public.waitlist_entries w union select split_part(p.postcode, ' ', 1) from public.properties p where p.deleted_at is null
    union select split_part(a.code, ' ', 1) from public.partner_areas a where a.code ~ '[0-9]')
  select ds.d, (select r.name from public.regions r where ds.d = any(r.districts) order by r.sort_order limit 1),
    (select coalesce(sum(s.searches), 0)::bigint from public.demand_searches s where s.district = ds.d and s.search_date >= public.uk_today() - p_days),
    (select coalesce(sum(s.uncovered), 0)::bigint from public.demand_searches s where s.district = ds.d and s.search_date >= public.uk_today() - p_days),
    (select count(*) from public.waitlist_entries w where w.district = ds.d and not w.wants_to_operate),
    cov.partners, cov.services,
    (select count(*) from public.booking_requests b join public.properties p on p.id = b.property_id where split_part(p.postcode, ' ', 1) = ds.d and b.created_at >= now() - make_interval(days => p_days)),
    (select coalesce(sum(e.gross_pence), 0)::bigint from public.operator_earnings e join public.jobs j on j.id = e.job_id join public.properties p on p.id = j.property_id
      where split_part(p.postcode, ' ', 1) = ds.d and e.status <> 'reversed' and e.created_at >= now() - make_interval(days => p_days))
  from ds cross join lateral (
    select count(distinct ps.operator_id) as partners, count(distinct ps.product_id) as services from public.partner_services ps join live on live.user_id = ps.operator_id
    where ps.status = 'approved' and ps.active and exists (select 1 from public.partner_areas a where a.operator_id = ps.operator_id
      and (split_part(a.code, ' ', 1) = ds.d or a.code = substring(ds.d from '^[A-Z]+')))
      -- Partners who work by radius count where they reach an address we know in the district.
      or ps.status = 'approved' and ps.active and exists (select 1 from public.properties p where split_part(p.postcode, ' ', 1) = ds.d and p.deleted_at is null
        and public.partner_covers(ps.operator_id, p.postcode, p.lat, p.lng))) cov;
end $$;

grant execute on function public.admin_save_category(uuid, jsonb), public.admin_save_product(uuid, jsonb), public.admin_set_product_active(uuid, boolean),
  public.admin_set_service_price(uuid, bigint, bigint), public.admin_save_frequency(uuid, integer, text, integer, boolean),
  public.admin_save_question(uuid, uuid, jsonb), public.admin_set_requirements(uuid, uuid, text[]), public.admin_save_region(uuid, text, text, text[], text),
  public.admin_booking_candidates(uuid), public.admin_assign_booking(uuid, uuid, text), public.admin_update_ticket(uuid, text, text, boolean),
  public.admin_set_review_status(uuid, text, text), public.marketplace_metrics(integer), public.revenue_by_service(integer), public.geography_report(integer) to authenticated;
grant execute on all functions in schema public to service_role;
