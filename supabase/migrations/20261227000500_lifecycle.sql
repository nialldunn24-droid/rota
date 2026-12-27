-- Extends the job, subscription and payment lifecycle to marketplace bookings.
-- Bin rounds keep behaving exactly as before.

-- Marketplace jobs belong to the partner who accepted them, not to a round.
create or replace function public.assign_job_to_route(p_job uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare j public.jobs; tmpl uuid; r public.routes; old_route uuid;
begin
  select * into j from public.jobs where id = p_job for update;
  if j.request_id is not null then return null; end if;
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

-- First day on or after p_date the partner works (within a week), else the date itself.
create or replace function public.partner_day_on_or_after(p_operator uuid, p_date date) returns date
language sql stable security definer set search_path = public as $$
  select coalesce((select min(p_date + i) from generate_series(0, 6) i where public.partner_works_on(p_operator, p_date + i)), p_date)
$$;

create or replace function public.generate_subscription_jobs(p_sub uuid, p_horizon_days integer default 63)
returns integer
language plpgsql security definer set search_path = public as $$
declare s public.subscriptions; i integer := 0; d date; new_job uuid; created integer := 0; bps integer;
begin
  select * into s from public.subscriptions where id = p_sub for update;
  if s.status not in ('active', 'paused') or s.anchor_date is null then return 0; end if;
  if s.status = 'paused' and s.paused_until is null then return 0; end if;
  bps := coalesce(s.commission_bps, public.commission_for(s.product_id, s.operator_id));
  loop
    d := s.anchor_date + i * s.service_interval_days;
    exit when d > public.uk_today() + p_horizon_days;
    if d >= public.uk_today() and (s.paused_until is null or d > s.paused_until) then
      insert into public.jobs (job_type, subscription_id, cycle_index, customer_id, property_id, product_id,
        service_date, original_service_date, bin_count, gross_value_pence, commission_bps, operator_id, request_id)
      values ('subscription_clean', s.id, s.cycle_base + i, s.customer_id, s.property_id, s.product_id,
        case when s.request_id is null then d else public.partner_day_on_or_after(s.operator_id, d) end, d,
        s.bin_count, case when s.billing_mode = 'per_visit' then s.visit_price_pence else s.monthly_price_pence end, bps, s.operator_id, s.request_id)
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

-- Starts an accepted marketplace plan once a Direct Debit mandate exists.
create or replace function public.start_subscription(p_sub uuid, p_mandate_id text) returns public.subscriptions
language plpgsql security definer set search_path = public as $$
declare s public.subscriptions; first_d date; svc text;
begin
  select * into s from public.subscriptions where id = p_sub for update;
  if s.status = 'active' then return s; end if;
  if s.status <> 'pending_mandate' or s.request_id is null then raise exception 'subscription is not ready to start' using errcode = 'P0001'; end if;
  -- Keep the agreed date. If setting up the Direct Debit took too long, use the partner's next free day.
  first_d := s.proposed_first_date;
  if first_d <= public.uk_today() then
    select min(d::date) into first_d from generate_series(public.uk_today() + (public.settings()).booking_lead_days, public.uk_today() + 42, interval '1 day') d
     where public.partner_free_on(s.operator_id, d::date);
  end if;
  if first_d is null then raise exception 'no capacity to schedule the first visit' using errcode = 'P0001'; end if;
  update public.subscriptions set status = 'active', anchor_date = first_d, activated_at = now(), gocardless_mandate_id = p_mandate_id
   where id = p_sub returning * into s;
  update public.booking_requests set pay_by = null where id = s.request_id;
  insert into public.subscription_events (subscription_id, event_type, payload)
  values (p_sub, 'activated', jsonb_build_object('anchor_date', first_d, 'mandate', p_mandate_id));
  perform public.generate_subscription_jobs(p_sub);
  select name into svc from public.service_products where id = s.product_id;
  perform public.notify('plan_started', s.customer_id, jsonb_build_object('service', svc, 'date', first_d, 'price_pence', s.visit_price_pence,
    'partner', (select partner_snapshot->>'business_name' from public.booking_requests where id = s.request_id),
    'link', '/account/bookings/' || s.request_id), 'plan_started:' || p_sub);
  perform public.notify('partner_booking_confirmed', s.operator_id, jsonb_build_object('service', svc, 'date', first_d), 'partner_confirmed:' || s.request_id || ':' || s.operator_id);
  return s;
end $$;

-- Called from a verified GoCardless event once the mandate exists.
create or replace function public.activate_subscription(p_sub uuid, p_mandate_id text) returns public.subscriptions
language plpgsql security definer set search_path = public as $$
declare s public.subscriptions; av record; first_d date; p record;
begin
  if not public.is_service_role() then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into s from public.subscriptions where id = p_sub for update;
  if not found then raise exception 'subscription not found' using errcode = 'P0002'; end if;
  if p_mandate_id is not null then
    insert into public.customer_mandates (customer_id, gocardless_mandate_id) values (s.customer_id, p_mandate_id) on conflict do nothing;
  end if;
  if s.status = 'active' then return s; end if;               -- idempotent replay
  -- Set up after the booking lapsed: keep the mandate for next time, start nothing.
  if s.status = 'cancelled' and s.request_id is not null then return s; end if;
  if s.status = 'cancelled' then raise exception 'subscription cancelled' using errcode = 'P0001'; end if;
  if s.request_id is not null then return public.start_subscription(p_sub, p_mandate_id); end if;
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

-- The customer already has a Direct Debit from another service and chooses to use it for this plan.
create or replace function public.use_existing_mandate(p_sub uuid) returns void
language plpgsql security definer set search_path = public as $$
declare s public.subscriptions; m text := public.active_mandate(auth.uid());
begin
  select * into s from public.subscriptions where id = p_sub and customer_id = auth.uid();
  if not found or s.request_id is null then raise exception 'subscription not found' using errcode = 'P0002'; end if;
  if m is null then raise exception 'no active Direct Debit' using errcode = 'P0001'; end if;
  perform public.start_subscription(p_sub, m);
end $$;

-- A mandate ended at the bank or GoCardless: every plan using it needs attention.
create or replace function public.deactivate_mandate(p_mandate_id text, p_event text, p_cause text) returns integer
language plpgsql security definer set search_path = public as $$
declare s record; n integer := 0; c uuid;
begin
  if not public.is_service_role() then raise exception 'forbidden' using errcode = '42501'; end if;
  update public.customer_mandates set status = 'inactive' where gocardless_mandate_id = p_mandate_id returning customer_id into c;
  for s in update public.subscriptions set status = 'past_due' where gocardless_mandate_id = p_mandate_id and status in ('active', 'paused', 'past_due') returning id, customer_id loop
    insert into public.subscription_events (subscription_id, event_type, payload)
    values (s.id, 'mandate_' || p_event, jsonb_build_object('mandate', p_mandate_id, 'cause', p_cause));
    n := n + 1; c := s.customer_id;
  end loop;
  if n > 0 then
    perform public.notify('payment_failed', c, jsonb_build_object('amount_pence', 0), 'mandate_' || p_event || ':' || p_mandate_id);
  end if;
  return n;
end $$;

-- ---------------------------------------------------------------------------
-- One-off orders
-- ---------------------------------------------------------------------------
create or replace function public.schedule_service_order(p_order uuid) returns public.service_orders
language plpgsql security definer set search_path = public as $$
declare o public.service_orders; r public.booking_requests; jid uuid; svc text;
begin
  select * into o from public.service_orders where id = p_order for update;
  if o.job_id is not null then return o; end if;
  if o.status not in ('approved', 'awaiting_payment') then raise exception 'order not schedulable' using errcode = 'P0001'; end if;
  if o.request_id is not null then
    select * into r from public.booking_requests where id = o.request_id;
    if r.status <> 'accepted' then raise exception 'no partner has accepted this booking' using errcode = 'P0001'; end if;
  end if;
  insert into public.jobs (job_type, service_order_id, customer_id, property_id, product_id, service_date,
    original_service_date, bin_count, gross_value_pence, commission_bps, operator_id, request_id)
  values ('one_off', o.id, o.customer_id, o.property_id, o.product_id, o.scheduled_date, o.scheduled_date, 0,
    o.price_pence, coalesce(r.commission_bps, public.commission_for(o.product_id, null)), r.operator_id, r.id)
  returning id into jid;
  insert into public.job_status_events (job_id, to_status, reason) values (jid, 'scheduled', 'one-off approved');
  perform public.assign_job_to_route(jid);
  update public.service_orders set job_id = jid, status = 'scheduled' where id = p_order returning * into o;
  if o.campaign_id is not null then
    insert into public.campaign_conversions (campaign_id, profile_id, service_order_id, revenue_pence)
    values (o.campaign_id, o.customer_id, o.id, o.price_pence) on conflict do nothing;
  end if;
  if r.id is null then
    perform public.notify('one_off_confirmed', o.customer_id,
      jsonb_build_object('date', o.scheduled_date, 'price_pence', o.price_pence), 'one_off_confirmed:' || o.id);
  else
    update public.booking_requests set pay_by = null where id = r.id;
    select name into svc from public.service_products where id = o.product_id;
    perform public.notify('booking_confirmed', o.customer_id, jsonb_build_object('service', svc, 'date', o.scheduled_date, 'price_pence', o.price_pence,
      'partner', r.partner_snapshot->>'business_name', 'link', '/account/bookings/' || r.id), 'booking_confirmed:' || r.id);
    perform public.notify('partner_booking_confirmed', r.operator_id, jsonb_build_object('service', svc, 'date', o.scheduled_date), 'partner_confirmed:' || r.id || ':' || r.operator_id);
  end if;
  return o;
end $$;

create or replace function public.cancel_service_order(p_order uuid) returns public.service_orders
language plpgsql security definer set search_path = public as $$
declare o public.service_orders; cutoff timestamptz; r public.booking_requests; hrs integer;
begin
  select * into o from public.service_orders where id = p_order for update;
  if not found or (o.customer_id <> auth.uid() and not public.is_admin() and not public.is_service_role()) then
    raise exception 'order not found' using errcode = 'P0002';
  end if;
  if o.status in ('completed', 'cancelled') then raise exception 'order cannot be cancelled' using errcode = 'P0001'; end if;
  if exists (select 1 from public.jobs where id = o.job_id and status = 'in_progress') then raise exception 'cancel_cutoff_passed' using errcode = 'P0001'; end if;
  select coalesce(cancel_cutoff_hours, (public.settings()).one_off_cancel_cutoff_hours) into hrs from public.service_products where id = o.product_id;
  cutoff := ((o.scheduled_date + time '08:00') at time zone 'Europe/London') - make_interval(hours => hrs);
  -- Before a partner has it and money has moved, there is nothing to be too late for.
  if now() >= cutoff and o.status not in ('requested', 'awaiting_payment') and not public.is_admin() and not public.is_service_role() then
    raise exception 'cancel_cutoff_passed' using errcode = 'P0001';
  end if;
  update public.service_orders set status = 'cancelled', cancelled_at = now() where id = p_order returning * into o;
  if o.job_id is not null then
    update public.jobs set status = 'cancelled' where id = o.job_id and status = 'scheduled';
    if found then insert into public.job_status_events (job_id, from_status, to_status, actor_id, reason) values (o.job_id, 'scheduled', 'cancelled', auth.uid(), 'order cancelled'); end if;
  end if;
  if o.request_id is not null then
    select * into r from public.booking_requests where id = o.request_id for update;
    update public.booking_requests set status = case when status = 'unfilled' then 'unfilled' else 'cancelled' end, pay_by = null where id = r.id;
    update public.booking_offers set status = 'withdrawn', responded_at = now() where request_id = r.id and status = 'offered';
    if r.operator_id is not null then
      perform public.notify('partner_booking_cancelled', r.operator_id, jsonb_build_object('service', (select name from public.service_products where id = r.product_id),
        'date', o.scheduled_date), 'partner_cancelled:' || r.id);
    end if;
  end if;
  -- Money already taken goes back through the provider; the refund is recorded only when they confirm it.
  if exists (select 1 from public.payment_transactions where service_order_id = o.id and status in ('confirmed', 'paid_out')) then
    perform public.enqueue_task('refund_order', jsonb_build_object('service_order_id', o.id), 'refund_order:' || o.id);
  end if;
  return o;
end $$;

-- Extras on a bin round: only where that round's partner is approved for the extra service too.
create or replace function public.round_offers(p_area uuid, p_product uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.service_areas a join public.route_templates t on t.id = a.route_template_id
    join public.partner_services s on s.operator_id = t.default_operator_id and s.product_id = p_product
    where a.id = p_area and s.status = 'approved' and s.active and public.partner_missing_checks(s.operator_id, p_product) = '{}')
$$;

create or replace function public.approve_service_order(p_property uuid, p_product uuid, p_approval_text text,
  p_campaign uuid default null) returns public.service_orders
language plpgsql security definer set search_path = public as $$
declare pr public.properties; prod public.service_products; price bigint; o public.service_orders;
  has_mandate boolean; tmpl public.route_templates; d date;
begin
  select * into pr from public.properties where id = p_property and deleted_at is null;
  if not found or pr.customer_id <> auth.uid() then raise exception 'property not found' using errcode = 'P0002'; end if;
  select * into prod from public.service_products where id = p_product and active and kind = 'one_off' and pricing_source = 'platform';
  if not found or not public.round_offers(pr.service_area_id, p_product) then raise exception 'service not available' using errcode = 'P0002'; end if;
  if coalesce(length(trim(p_approval_text)), 0) < 10 then
    raise exception 'explicit approval text required' using errcode = 'P0001';
  end if;
  price := public.one_off_price(pr.service_area_id, p_product);
  has_mandate := public.active_mandate(pr.customer_id) is not null;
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

create or replace function public.one_off_quote(p_property uuid, p_product uuid)
returns table (price_pence bigint, scheduled_date date, payment_method public.order_payment_method,
  slots_left integer, product_name text)
language plpgsql stable security definer set search_path = public as $$
declare pr public.properties; prod public.service_products; tmpl public.route_templates; d date; has_mandate boolean;
begin
  select * into pr from public.properties where id = p_property and deleted_at is null;
  if not found or pr.customer_id <> auth.uid() then raise exception 'property not found' using errcode = 'P0002'; end if;
  select * into prod from public.service_products where id = p_product and active and kind = 'one_off' and pricing_source = 'platform';
  if not found or not public.round_offers(pr.service_area_id, p_product) then raise exception 'service not available' using errcode = 'P0002'; end if;
  select rt.* into tmpl from public.service_areas sa join public.route_templates rt on rt.id = sa.route_template_id
   where sa.id = pr.service_area_id;
  d := public.next_weekday_on_or_after(public.uk_today() + (public.settings()).booking_lead_days, tmpl.service_weekday);
  has_mandate := public.active_mandate(pr.customer_id) is not null;
  return query select public.one_off_price(pr.service_area_id, p_product), d,
    case when has_mandate then 'gocardless_mandate'::public.order_payment_method else 'stripe_card'::public.order_payment_method end,
    greatest(public.route_bookable_capacity(tmpl.id, d) - public.route_booked_jobs(tmpl.id, d), 0),
    prod.name;
end $$;

-- ---------------------------------------------------------------------------
-- Managing a plan
-- ---------------------------------------------------------------------------
create or replace function public.own_subscription(p_sub uuid) returns public.subscriptions
language plpgsql security definer set search_path = public as $$
declare s public.subscriptions;
begin
  select * into s from public.subscriptions where id = p_sub for update;
  if not found or (s.customer_id is distinct from auth.uid() and not public.is_service_role() and not public.is_admin()) then
    raise exception 'subscription not found' using errcode = 'P0002';
  end if;
  return s;
end $$;

-- Puts back visits that were held for a pause or missed payments, if there is still time to do them.
create or replace function public.release_held_jobs(p_sub uuid, p_hold text) returns integer
language plpgsql security definer set search_path = public as $$
declare n integer := 0; j record;
begin
  for j in update public.jobs set status = 'scheduled', hold = null where subscription_id = p_sub and hold = p_hold and status in ('skipped', 'cancelled')
      and service_date >= public.uk_today() + (public.settings()).booking_lead_days returning id, route_id loop
    insert into public.job_status_events (job_id, to_status, actor_id, reason) values (j.id, 'scheduled', auth.uid(), p_hold || ' ended');
    if j.route_id is not null then perform public.recalculate_route(j.route_id); end if;
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function public.pause_subscription(p_sub uuid, p_until date) returns public.subscriptions
language plpgsql security definer set search_path = public as $$
declare s public.subscriptions := public.own_subscription(p_sub); j record; cutoff integer;
begin
  if s.status not in ('active', 'paused') then raise exception 'subscription is not active' using errcode = 'P0001'; end if;
  if p_until <= public.uk_today() or p_until > public.uk_today() + 183 then
    raise exception 'pause_range: pause for up to six months' using errcode = '22023';
  end if;
  if s.status = 'paused' then perform public.release_held_jobs(p_sub, 'paused'); end if;
  select coalesce(cancel_cutoff_hours, (public.settings()).skip_cutoff_hours) into cutoff from public.service_products where id = s.product_id;
  update public.subscriptions set status = 'paused', paused_until = p_until where id = p_sub returning * into s;
  -- A visit inside the cut-off still goes ahead: the partner has already planned for it.
  for j in update public.jobs set status = 'skipped', hold = 'paused' where subscription_id = p_sub and status = 'scheduled' and service_date <= p_until
      and ((service_date + time '08:00') at time zone 'Europe/London') - make_interval(hours => cutoff) > now() returning id, route_id loop
    insert into public.job_status_events (job_id, from_status, to_status, actor_id, reason) values (j.id, 'scheduled', 'skipped', auth.uid(), 'plan paused');
    if j.route_id is not null then perform public.recalculate_route(j.route_id); end if;
  end loop;
  insert into public.subscription_events (subscription_id, event_type, payload, actor_id) values (p_sub, 'paused', jsonb_build_object('until', p_until), auth.uid());
  perform public.generate_subscription_jobs(p_sub);
  if s.billing_mode = 'monthly' then
    perform public.enqueue_task('gocardless_pause_subscription', jsonb_build_object('subscription_id', p_sub), 'gc_pause:' || p_sub || ':' || extract(epoch from now())::bigint);
  end if;
  if s.operator_id is not null then
    perform public.notify('partner_plan_changed', s.operator_id, jsonb_build_object('service', (select name from public.service_products where id = s.product_id),
      'change', 'paused until ' || to_char(p_until, 'DD Mon YYYY')), 'plan_paused:' || p_sub || ':' || p_until);
  end if;
  return s;
end $$;

create or replace function public.resume_subscription(p_sub uuid) returns public.subscriptions
language plpgsql security definer set search_path = public as $$
declare s public.subscriptions := public.own_subscription(p_sub);
begin
  if s.status <> 'paused' then raise exception 'subscription is not paused' using errcode = 'P0001'; end if;
  update public.subscriptions set status = 'active', paused_until = null where id = p_sub returning * into s;
  perform public.release_held_jobs(p_sub, 'paused');
  perform public.generate_subscription_jobs(p_sub);
  insert into public.subscription_events (subscription_id, event_type, actor_id) values (p_sub, 'resumed', auth.uid());
  if s.billing_mode = 'monthly' then
    perform public.enqueue_task('gocardless_resume_subscription', jsonb_build_object('subscription_id', p_sub), 'gc_resume:' || p_sub || ':' || extract(epoch from now())::bigint);
  end if;
  if s.operator_id is not null then
    perform public.notify('partner_plan_changed', s.operator_id, jsonb_build_object('service', (select name from public.service_products where id = s.product_id),
      'change', 'resumed'), 'plan_resumed:' || p_sub || ':' || extract(epoch from now())::bigint);
  end if;
  return s;
end $$;

-- What a new frequency would cost per visit. Keeps the price the customer agreed, adjusted by the two frequency rates.
create or replace function public.frequency_price(p_sub uuid, p_frequency uuid) returns bigint
language plpgsql stable security definer set search_path = public as $$
declare s public.subscriptions; f_new integer; f_old integer;
begin
  select * into s from public.subscriptions where id = p_sub and (customer_id = auth.uid() or public.is_admin());
  if not found then raise exception 'subscription not found' using errcode = 'P0002'; end if;
  select price_bps into f_new from public.service_frequencies where id = p_frequency and product_id = s.product_id and active;
  select price_bps into f_old from public.service_frequencies where id = s.frequency_id;
  if f_new is null or s.billing_mode <> 'per_visit' then raise exception 'frequency not available' using errcode = '22023'; end if;
  return round(s.visit_price_pence::numeric * f_new / coalesce(f_old, 10000))::bigint;
end $$;

create or replace function public.change_subscription_frequency(p_sub uuid, p_frequency uuid, p_expected_price bigint) returns public.subscriptions
language plpgsql security definer set search_path = public as $$
declare s public.subscriptions := public.own_subscription(p_sub); f public.service_frequencies; price bigint; nxt public.jobs; base integer; prev_days integer;
begin
  if s.status <> 'active' then raise exception 'subscription is not active' using errcode = 'P0001'; end if;
  price := public.frequency_price(p_sub, p_frequency);
  if price <> p_expected_price then raise exception 'price_changed: the price is now %', price using errcode = 'P0001'; end if;
  select * into f from public.service_frequencies where id = p_frequency;
  if f.id = s.frequency_id then return s; end if;
  prev_days := s.service_interval_days;
  -- The next visit stays where it is; everything after it moves to the new rhythm.
  select * into nxt from public.jobs where subscription_id = p_sub and status = 'scheduled' and service_date >= public.uk_today() order by service_date limit 1;
  select coalesce(max(cycle_index), -1) + 1 into base from public.jobs where subscription_id = p_sub;
  update public.jobs set status = 'cancelled' where subscription_id = p_sub and status = 'scheduled' and id is distinct from nxt.id;
  update public.subscriptions set frequency_id = f.id, service_interval_days = f.interval_days, visit_price_pence = price,
    monthly_price_pence = greatest(round(price * 365.0 / 12 / f.interval_days), 1), cycle_base = base,
    anchor_date = coalesce(nxt.service_date, public.uk_today() + (public.settings()).booking_lead_days - f.interval_days) + f.interval_days
  where id = p_sub returning * into s;
  insert into public.subscription_events (subscription_id, event_type, payload, actor_id)
  values (p_sub, 'frequency_changed', jsonb_build_object('from_days', prev_days, 'to_days', f.interval_days, 'visit_price_pence', price, 'from_visit_after', nxt.service_date), auth.uid());
  perform public.generate_subscription_jobs(p_sub);
  perform public.notify('partner_plan_changed', s.operator_id, jsonb_build_object('service', (select name from public.service_products where id = s.product_id),
    'change', 'now ' || lower(f.label)), 'plan_frequency:' || p_sub || ':' || base);
  return s;
end $$;

-- Moves one marketplace visit. Customers up to the cut-off; the partner any time before starting.
create or replace function public.reschedule_visit(p_job uuid, p_date date, p_reason text default null) returns public.jobs
language plpgsql security definer set search_path = public as $$
declare j public.jobs; before_date date; by_partner boolean; cutoff integer; svc text;
begin
  select * into j from public.jobs where id = p_job for update;
  if not found or j.request_id is null or (j.customer_id is distinct from auth.uid() and j.operator_id is distinct from auth.uid()) then
    raise exception 'visit not found' using errcode = 'P0002';
  end if;
  by_partner := j.operator_id = auth.uid();
  if j.status <> 'scheduled' then raise exception 'only upcoming visits can be moved' using errcode = 'P0001'; end if;
  if p_date = j.service_date then return j; end if;
  if p_date <= public.uk_today() or p_date > public.uk_today() + 60 then raise exception 'date_unavailable: choose another date' using errcode = 'P0001'; end if;
  select name, coalesce(cancel_cutoff_hours, (public.settings()).skip_cutoff_hours) into svc, cutoff from public.service_products where id = j.product_id;
  if not by_partner then
    if now() >= ((j.service_date + time '08:00') at time zone 'Europe/London') - make_interval(hours => cutoff) then
      raise exception 'reschedule_cutoff_passed: visits can be moved up to % hours before', cutoff using errcode = 'P0001';
    end if;
    if not public.partner_free_on(j.operator_id, p_date) then raise exception 'date_unavailable: your partner is not free that day' using errcode = 'P0001'; end if;
  elsif coalesce(length(trim(p_reason)), 0) = 0 then raise exception 'reason required' using errcode = '22023';
  end if;
  before_date := j.service_date;
  update public.jobs set service_date = p_date where id = p_job returning * into j;
  if j.service_order_id is not null then update public.service_orders set scheduled_date = p_date where id = j.service_order_id; end if;
  insert into public.job_status_events (job_id, from_status, to_status, actor_id, reason, metadata)
  values (p_job, 'scheduled', 'scheduled', auth.uid(), coalesce(nullif(trim(p_reason), ''), 'moved by customer'), jsonb_build_object('from', before_date, 'to', p_date));
  perform public.notify(case when by_partner then 'visit_moved' else 'partner_visit_moved' end, case when by_partner then j.customer_id else j.operator_id end,
    jsonb_build_object('service', svc, 'from', before_date, 'to', p_date, 'reason', coalesce(trim(p_reason), ''), 'link', '/account/bookings/' || j.request_id),
    'visit_moved:' || p_job || ':' || p_date || ':' || extract(epoch from now())::bigint);
  return j;
end $$;

create or replace function public.skip_job(p_job uuid, p_reason text default null) returns public.jobs
language plpgsql security definer set search_path = public as $$
declare j public.jobs; cfg public.platform_settings := public.settings(); used integer; cutoff timestamptz; per_visit boolean; hrs integer;
begin
  select * into j from public.jobs where id = p_job for update;
  if not found or (j.customer_id is distinct from auth.uid() and not public.is_service_role()) then
    raise exception 'job not found' using errcode = 'P0002';
  end if;
  if j.job_type <> 'subscription_clean' or j.status <> 'scheduled' then
    raise exception 'skip_not_allowed: this clean cannot be skipped' using errcode = 'P0001';
  end if;
  per_visit := (select billing_mode = 'per_visit' from public.subscriptions where id = j.subscription_id);
  hrs := case when per_visit then coalesce((select cancel_cutoff_hours from public.service_products where id = j.product_id), cfg.skip_cutoff_hours) else cfg.skip_cutoff_hours end;
  cutoff := ((j.service_date + time '08:00') at time zone 'Europe/London') - make_interval(hours => hrs);
  if now() >= cutoff then
    raise exception 'skip_cutoff_passed: skips close % hours before the clean', hrs using errcode = 'P0001';
  end if;
  -- The yearly limit exists because monthly plans average out their price; pay-per-visit plans don't need it.
  if not per_visit then
    select count(*) into used from public.subscription_skips
     where subscription_id = j.subscription_id and created_at > now() - interval '365 days';
    if used >= cfg.max_skips_per_year then
      raise exception 'skip_limit_reached: % skips used in the last 12 months', used using errcode = 'P0001';
    end if;
  end if;
  update public.jobs set status = 'skipped' where id = p_job returning * into j;
  insert into public.subscription_skips (subscription_id, job_id, skipped_by, reason)
  values (j.subscription_id, p_job, coalesce(auth.uid(), j.customer_id), p_reason);
  insert into public.job_status_events (job_id, from_status, to_status, actor_id, reason)
  values (p_job, 'scheduled', 'skipped', auth.uid(), coalesce(p_reason, 'customer skip'));
  insert into public.subscription_events (subscription_id, event_type, payload, actor_id)
  values (j.subscription_id, 'skipped', jsonb_build_object('job_id', p_job, 'date', j.service_date), auth.uid());
  if j.route_id is not null then perform public.recalculate_route(j.route_id); end if;
  if j.request_id is not null then
    perform public.notify('partner_plan_changed', j.operator_id, jsonb_build_object('service', (select name from public.service_products where id = j.product_id),
      'change', 'the visit on ' || to_char(j.service_date, 'DD Mon') || ' is skipped'), 'visit_skipped:' || p_job);
  end if;
  return j;
end $$;

create or replace function public.cancel_subscription(p_sub uuid, p_reason text) returns public.subscriptions
language plpgsql security definer set search_path = public as $$
declare s public.subscriptions := public.own_subscription(p_sub); r uuid;
begin
  if s.status = 'cancelled' then return s; end if;
  update public.subscriptions set status = 'cancelled', cancelled_at = now(), cancel_requested_at = now(),
    cancel_reason = p_reason where id = p_sub returning * into s;
  for r in select distinct route_id from public.jobs where subscription_id = p_sub and status = 'scheduled' and route_id is not null loop
    update public.jobs set status = 'cancelled' where subscription_id = p_sub and status = 'scheduled' and route_id = r;
    perform public.recalculate_route(r);
  end loop;
  update public.jobs set status = 'cancelled' where subscription_id = p_sub and status = 'scheduled';
  update public.jobs set hold = null where subscription_id = p_sub and hold is not null;
  insert into public.subscription_events (subscription_id, event_type, payload, actor_id)
  values (p_sub, 'cancelled', jsonb_build_object('reason', p_reason), auth.uid());
  if s.billing_mode = 'monthly' then
    perform public.enqueue_task('gocardless_cancel_subscription', jsonb_build_object('subscription_id', p_sub), 'gc_cancel:' || p_sub);
  end if;
  if s.request_id is not null then
    update public.booking_requests set status = case when status = 'unfilled' then 'unfilled' else 'cancelled' end, pay_by = null where id = s.request_id;
    update public.booking_offers set status = 'withdrawn', responded_at = now() where request_id = s.request_id and status = 'offered';
    if s.operator_id is not null then
      perform public.notify('partner_booking_cancelled', s.operator_id, jsonb_build_object('service', (select name from public.service_products where id = s.product_id),
        'date', public.uk_today()), 'partner_cancelled:' || s.request_id);
    end if;
    perform public.notify('plan_cancelled', s.customer_id, jsonb_build_object('service', (select name from public.service_products where id = s.product_id)), 'subscription_cancelled:' || p_sub);
  else
    perform public.notify('subscription_cancelled', s.customer_id, '{}'::jsonb, 'subscription_cancelled:' || p_sub);
  end if;
  return s;
end $$;

-- Cancels whatever a request has become.
create or replace function public.cancel_booking(p_request uuid, p_reason text default null) returns void
language plpgsql security definer set search_path = public as $$
declare r public.booking_requests; x uuid;
begin
  select * into r from public.booking_requests where id = p_request;
  if not found or (r.customer_id is distinct from auth.uid() and not public.is_admin()) then raise exception 'booking not found' using errcode = 'P0002'; end if;
  if r.kind = 'one_off' then
    select id into x from public.service_orders where request_id = r.id;
    perform public.cancel_service_order(x);
  else
    select id into x from public.subscriptions where request_id = r.id;
    perform public.cancel_subscription(x, coalesce(nullif(trim(p_reason), ''), 'Cancelled by customer'));
  end if;
  if public.is_admin() then perform public.audit('booking.cancel', 'booking_request', r.id::text, to_jsonb(r), null, p_reason); end if;
end $$;

-- ---------------------------------------------------------------------------
-- Completing work
-- ---------------------------------------------------------------------------
create or replace function public.complete_job(
  p_job uuid, p_method public.completion_method, p_submission_id uuid,
  p_photo_path text default null, p_qr_tokens text[] default null,
  p_lat double precision default null, p_lng double precision default null,
  p_captured_at timestamptz default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  j public.jobs; op uuid := auth.uid(); share bigint; earning uuid; prev public.job_status;
  required integer; matched integer; done_at timestamptz; prod public.service_products;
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
  select * into prod from public.service_products where id = j.product_id;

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
    if j.job_type <> 'subscription_clean' or j.request_id is not null then raise exception 'QR proof only for bin cleans' using errcode = '22023'; end if;
    select count(*) into required from public.subscription_items where subscription_id = j.subscription_id and removed_at is null;
    select count(distinct q.subscription_item_id) into matched
      from public.job_qr_tokens q join public.subscription_items si on si.id = q.subscription_item_id
     where q.token = any(coalesce(p_qr_tokens, '{}')) and q.revoked_at is null
       and si.subscription_id = j.subscription_id and si.removed_at is null;
    if matched = 0 or matched < required then
      raise exception 'qr_mismatch: scanned % of % bins for this property', matched, required using errcode = 'P0001';
    end if;
  elsif p_method = 'partner_confirmed' then
    -- Photos inside someone's home aren't always appropriate, so each service says whether one is needed.
    if prod.requires_photo then raise exception 'photo_required: this service needs a completion photo' using errcode = 'P0001'; end if;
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
  elsif (select billing_mode from public.subscriptions where id = j.subscription_id) = 'per_visit' then
    perform public.enqueue_task('charge_visit', jsonb_build_object('job_id', j.id), 'charge_visit:' || j.id);
  end if;

  if j.route_id is not null and not exists (select 1 from public.jobs where route_id = j.route_id and status in ('scheduled', 'in_progress')) then
    update public.routes set status = 'completed' where id = j.route_id;
  end if;

  -- Notification is queued, not sent here, so a messaging failure can never
  -- roll back a completed job.
  if j.request_id is null and j.job_type = 'subscription_clean' then
    perform public.notify('job_completed', j.customer_id,
      jsonb_build_object('job_id', j.id, 'time', to_char(done_at at time zone 'Europe/London', 'HH24:MI')),
      'job_completed:' || j.id);
  else
    perform public.notify('visit_completed', j.customer_id,
      jsonb_build_object('job_id', j.id, 'service', prod.name, 'time', to_char(done_at at time zone 'Europe/London', 'HH24:MI'),
        'link', case when j.request_id is null then '/account/history' else '/account/bookings/' || j.request_id end), 'job_completed:' || j.id);
  end if;

  return jsonb_build_object('job_id', j.id, 'status', j.status, 'replayed', false, 'earning_pence', share);
end $$;

create or replace function public.fail_job(p_job uuid, p_reason text, p_submission_id uuid default null) returns public.jobs
language plpgsql security definer set search_path = public as $$
declare j public.jobs; prev public.job_status;
begin
  select * into j from public.jobs where id = p_job for update;
  if not found or (j.operator_id is distinct from auth.uid() and not public.is_admin()) then
    raise exception 'job not found' using errcode = 'P0002';
  end if;
  if j.status = 'failed' then return j; end if;
  if j.status not in ('scheduled', 'in_progress') then raise exception 'job cannot fail from %', j.status using errcode = 'P0001'; end if;
  if coalesce(length(trim(p_reason)), 0) = 0 then raise exception 'reason required' using errcode = '22023'; end if;
  if j.service_date > public.uk_today() and not public.is_admin() then raise exception 'job is not due yet' using errcode = 'P0001'; end if;
  prev := j.status;
  update public.jobs set status = 'failed', failure_reason = p_reason where id = p_job returning * into j;
  insert into public.job_status_events (job_id, from_status, to_status, actor_id, reason, metadata)
  values (p_job, prev, 'failed', auth.uid(), p_reason, jsonb_build_object('submission_id', p_submission_id));
  if j.request_id is null and j.job_type = 'subscription_clean' then
    perform public.notify('job_failed_access', j.customer_id, jsonb_build_object('reason', p_reason), 'job_failed:' || p_job);
  else
    perform public.notify('visit_failed', j.customer_id, jsonb_build_object('reason', p_reason, 'service', (select name from public.service_products where id = j.product_id),
      'link', case when j.request_id is null then '/account/history' else '/account/bookings/' || j.request_id end), 'job_failed:' || p_job);
  end if;
  return j;
end $$;

-- ---------------------------------------------------------------------------
-- Payments (verified webhooks and the task worker only)
-- ---------------------------------------------------------------------------
drop function public.record_payment(public.payment_provider, text, public.payment_status, bigint, uuid, uuid, uuid, date, text, text);
create function public.record_payment(
  p_provider public.payment_provider, p_provider_id text, p_status public.payment_status,
  p_amount bigint, p_customer uuid, p_subscription uuid, p_order uuid, p_charge_date date,
  p_failure_reason text default null, p_description text default null, p_job uuid default null)
returns public.payment_transactions
language plpgsql security definer set search_path = public as $$
declare t public.payment_transactions; prev public.payment_status; cfg public.platform_settings := public.settings();
  clearing text := case p_provider when 'gocardless' then 'provider_clearing_gocardless' else 'provider_clearing_stripe' end;
  s public.subscriptions; ord_status public.order_status;
begin
  if not public.is_service_role() then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into t from public.payment_transactions where provider = p_provider and provider_payment_id = p_provider_id for update;
  if not found then
    insert into public.payment_transactions (provider, provider_payment_id, customer_id, subscription_id, service_order_id,
      amount_pence, status, charge_date, description, failure_reason, job_id)
    values (p_provider, p_provider_id, p_customer, p_subscription, p_order, p_amount, p_status, p_charge_date,
      p_description, p_failure_reason, p_job)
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
      where id = t.subscription_id returning * into s;
      if s.status = 'active' then perform public.release_held_jobs(s.id, 'arrears'); end if;
    end if;
    if t.service_order_id is not null then
      select status into ord_status from public.service_orders where id = t.service_order_id and job_id is null;
      if ord_status = 'awaiting_payment' then
        perform public.schedule_service_order(t.service_order_id);
      elsif ord_status = 'cancelled' then
        -- Paid in the moments after the booking lapsed: send the money straight back.
        perform public.enqueue_task('refund_order', jsonb_build_object('service_order_id', t.service_order_id), 'refund_order:' || t.service_order_id);
      end if;
    end if;
  end if;

  if t.status in ('failed', 'charged_back') and prev is distinct from t.status and t.subscription_id is not null then
    update public.subscriptions set consecutive_payment_failures = consecutive_payment_failures + 1,
      status = case when status = 'active' then 'past_due' else status end
    where id = t.subscription_id returning * into s;
    perform public.notify('payment_failed', t.customer_id, jsonb_build_object('amount_pence', t.amount_pence),
      'payment_failed:' || t.id);
    -- After N consecutive failures, future visits are held (and put back once a payment clears).
    if s.consecutive_payment_failures >= cfg.payment_failures_before_pause then
      update public.jobs set status = 'cancelled', hold = 'arrears' where subscription_id = s.id and status = 'scheduled';
      insert into public.subscription_events (subscription_id, event_type, payload)
      values (s.id, 'jobs_paused_for_arrears', jsonb_build_object('failures', s.consecutive_payment_failures));
    end if;
  elsif t.status in ('failed', 'charged_back') and prev is distinct from t.status and t.service_order_id is not null then
    perform public.notify('payment_failed', t.customer_id, jsonb_build_object('amount_pence', t.amount_pence), 'payment_failed:' || t.id);
  end if;
  return t;
end $$;

create or replace function public.release_available_earnings() returns integer
language plpgsql security definer set search_path = public as $$
declare n integer; cfg public.platform_settings := public.settings();
begin
  if not public.is_service_role() then raise exception 'forbidden' using errcode = '42501'; end if;
  update public.operator_earnings e set status = 'available', available_at = now()
  from public.jobs j left join public.subscriptions s on s.id = j.subscription_id
  where e.job_id = j.id and e.status = 'pending'
    and j.completed_at <= now() - make_interval(days => cfg.earning_release_days)
    -- An open complaint about the visit keeps the money where it is until it is settled.
    and not exists (select 1 from public.support_tickets k where k.job_id = j.id and k.opened_as = 'customer' and k.status <> 'resolved')
    and (
      (j.job_type = 'one_off' and exists (select 1 from public.payment_transactions pt
         where pt.service_order_id = j.service_order_id and pt.status in ('confirmed', 'paid_out')))
      or (s.billing_mode = 'per_visit' and exists (select 1 from public.payment_transactions pt
         where pt.job_id = j.id and pt.status in ('confirmed', 'paid_out')))
      or (s.billing_mode = 'monthly' and exists (select 1 from public.payment_transactions pt
         where pt.subscription_id = j.subscription_id and pt.status in ('confirmed', 'paid_out')
           and pt.charge_date between j.service_date - 31 and j.service_date + 31))
    );
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------------------------------------------------------------------------
-- Scheduled housekeeping
-- ---------------------------------------------------------------------------
-- Runs every few minutes with the task worker: expires offers, moves requests on, frees unpaid slots.
create or replace function public.sweep_bookings() returns jsonb
language plpgsql security definer set search_path = public as $$
declare r record; expired integer := 0; unfilled integer := 0; lapsed integer := 0;
begin
  if not public.is_service_role() then raise exception 'forbidden' using errcode = '42501'; end if;
  for r in select id from public.booking_requests q where status = 'open'
      and exists (select 1 from public.booking_offers o where o.request_id = q.id and o.status = 'offered' and o.expires_at <= now()) for update skip locked loop
    update public.booking_offers set status = 'expired', responded_at = now() where request_id = r.id and status = 'offered' and expires_at <= now();
    perform public.advance_request(r.id);
    expired := expired + 1;
  end loop;
  -- The ROTA team has a day to place it by hand before the customer is released.
  for r in select id from public.booking_requests where status = 'unmatched'
      and (unmatched_at <= now() - interval '24 hours' or requested_date <= public.uk_today()) for update skip locked loop
    perform public.close_unfilled(r.id);
    unfilled := unfilled + 1;
  end loop;
  for r in select id, kind, customer_id, product_id from public.booking_requests where status = 'accepted' and pay_by <= now() for update skip locked loop
    if r.kind = 'one_off' then
      perform public.cancel_service_order(o.id) from public.service_orders o where o.request_id = r.id and o.status = 'awaiting_payment';
    else
      perform public.cancel_subscription(s.id, 'Direct Debit not set up in time') from public.subscriptions s where s.request_id = r.id and s.status = 'pending_mandate';
    end if;
    update public.booking_requests set pay_by = null where id = r.id;
    lapsed := lapsed + 1;
  end loop;
  return jsonb_build_object('offers_expired', expired, 'unfilled', unfilled, 'lapsed', lapsed);
end $$;

create or replace function public.run_daily_maintenance(p_today date default public.uk_today()) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  s record; j record; generated integer := 0; reminders integer := 0; released integer; campaigns_done integer;
begin
  if not public.is_service_role() then raise exception 'forbidden' using errcode = '42501'; end if;

  -- 1. Pauses that have run their course.
  for s in select id from public.subscriptions where status = 'paused' and paused_until < p_today loop
    perform public.resume_subscription(s.id);
  end loop;

  -- 2. Keep every live plan's rhythm booked ahead (rolling horizon).
  for s in select id from public.subscriptions where status in ('active', 'paused') loop
    generated := generated + public.generate_subscription_jobs(s.id);
  end loop;

  -- 3. Day-before reminders (transactional; consent rules applied at send).
  for j in select x.id, x.customer_id, x.service_date, x.request_id, x.job_type, x.product_id, p.name from public.jobs x
           join public.service_products p on p.id = x.product_id
           where x.service_date = p_today + 1 and x.status = 'scheduled' loop
    perform public.enqueue_task('send_notification',
      jsonb_build_object('template', case when j.request_id is null and j.job_type = 'subscription_clean' then 'clean_reminder' else 'visit_reminder' end,
        'profile_id', j.customer_id, 'category', 'transactional',
        'vars', jsonb_build_object('date', j.service_date, 'service', j.name,
          'link', case when j.request_id is null then '/account' else '/account/bookings/' || j.request_id end)),
      'reminder:' || j.id || ':' || j.service_date);
    reminders := reminders + 1;
  end loop;

  -- 4. Earnings whose customer money has cleared become payable.
  released := public.release_available_earnings();

  -- 5. Operator performance for the month to date.
  perform public.refresh_operator_performance(date_trunc('month', p_today)::date, p_today);

  -- 6. Campaign lifecycle: scheduled -> sending at send time; sending -> sent once its queue is drained.
  update public.campaigns set status = 'sending' where status = 'scheduled' and sent_at <= now();
  with done as (
    update public.campaigns c set status = 'sent'
    where c.status = 'sending' and not exists (
      select 1 from public.background_tasks t
      where t.dedupe_key like 'campaign:' || c.id || ':%'
        and (t.status in ('pending', 'running') or (t.status = 'failed' and t.attempts < t.max_attempts)))
    returning 1)
  select count(*) into campaigns_done from done;

  -- 7. Partner documents expiring within 30 days (offers stop by themselves on expiry).
  for j in select c.operator_id, c.requirement_key, c.expires_on, v.label from public.partner_checks c
      join public.verification_requirements v on v.key = c.requirement_key join public.operator_profiles o on o.user_id = c.operator_id
      where c.status = 'verified' and o.status = 'approved' and c.expires_on between p_today and p_today + 30 loop
    perform public.notify('partner_document_expiring', j.operator_id, jsonb_build_object('document', j.label, 'date', j.expires_on),
      'doc_expiring:' || j.operator_id || ':' || j.requirement_key || ':' || j.expires_on);
  end loop;

  return jsonb_build_object('jobs_generated', generated, 'reminders_queued', reminders,
    'earnings_released', released, 'campaigns_completed', campaigns_done);
end $$;

-- ---------------------------------------------------------------------------
-- What each side can see and say
-- ---------------------------------------------------------------------------
-- A partner's view of requests and bookings. Until a booking is confirmed they get the
-- postcode district, never the address, name, phone or email.
create or replace function public.partner_requests()
returns table (request_id uuid, offer_id uuid, stage text, reference text, product_id uuid, service text, kind text, interval_days integer,
  requested_date date, district text, town text, price_pence bigint, commission_bps integer, earning_pence bigint, answers jsonb,
  photo_paths text[], expires_at timestamptz, offered_at timestamptz, subscription_id uuid, next_date date)
language sql stable security definer set search_path = public as $$
  select r.id, o.id,
    case when o.status = 'offered' and r.status = 'open' then 'new'
      when r.operator_id = auth.uid() and r.status = 'accepted' then
        case when so.status = 'awaiting_payment' or s.status = 'pending_mandate' then 'awaiting_customer'
          when so.status = 'completed' then 'completed' when s.status = 'cancelled' or so.status = 'cancelled' then 'cancelled' else 'confirmed' end
      when r.operator_id = auth.uid() and r.status = 'cancelled' then 'cancelled'
      else 'closed' end,
    r.reference, r.product_id, p.name, r.kind, coalesce(s.service_interval_days, r.interval_days), r.requested_date,
    split_part(pr.postcode, ' ', 1), pr.town, coalesce(s.visit_price_pence, r.price_pence), c.bps,
    coalesce(s.visit_price_pence, r.price_pence) - public.platform_share(coalesce(s.visit_price_pence, r.price_pence), c.bps),
    r.answers, r.photo_paths, o.expires_at, o.offered_at, s.id,
    (select min(j.service_date) from public.jobs j where j.request_id = r.id and j.status in ('scheduled', 'in_progress'))
  from public.booking_offers o join public.booking_requests r on r.id = o.request_id
  join public.service_products p on p.id = r.product_id join public.properties pr on pr.id = r.property_id
  left join public.service_orders so on so.request_id = r.id left join public.subscriptions s on s.request_id = r.id
  cross join lateral (select coalesce(case when r.operator_id = auth.uid() then r.commission_bps end, public.commission_for(r.product_id, auth.uid())) as bps) c
  where o.operator_id = auth.uid() and (r.operator_id is null or r.operator_id = auth.uid() or o.status in ('declined', 'expired', 'withdrawn'))
$$;

-- Job list without addresses for visits further out than the address window.
create or replace function public.partner_jobs(p_from date, p_to date)
returns table (job_id uuid, request_id uuid, service_date date, status public.job_status, service text, district text, town text,
  gross_pence bigint, commission_bps integer, earning_pence bigint, recurring boolean, requires_photo boolean)
language sql stable security definer set search_path = public as $$
  select j.id, j.request_id, j.service_date, j.status, p.name, split_part(pr.postcode, ' ', 1), pr.town, j.gross_value_pence, j.commission_bps,
    j.gross_value_pence - public.platform_share(j.gross_value_pence, j.commission_bps), j.job_type = 'subscription_clean', p.requires_photo
  from public.jobs j join public.service_products p on p.id = j.product_id join public.properties pr on pr.id = j.property_id
  where j.operator_id = auth.uid() and j.service_date between p_from and p_to
$$;

-- First name only, and only for the partner doing the visit.
create or replace function public.partner_customer_names(p_jobs uuid[]) returns table (job_id uuid, first_name text)
language sql stable security definer set search_path = public as $$
  select j.id, split_part(trim(p.full_name), ' ', 1) from public.jobs j join public.profiles p on p.id = j.customer_id
  where j.id = any(p_jobs) and j.operator_id = auth.uid()
$$;

-- The businesses behind a customer's own bookings.
create or replace function public.my_booking_partners()
returns table (operator_id uuid, business_name text, legal_form text, company_number text, description text, rating numeric, reviews bigint, checks text[])
language sql stable security definer set search_path = public as $$
  select o.user_id, coalesce(o.business_name, o.display_name), o.legal_form, o.company_number, o.description,
    (select round(avg(r.rating), 1) from public.reviews r where r.operator_id = o.user_id and r.status = 'published'),
    (select count(*) from public.reviews r where r.operator_id = o.user_id and r.status = 'published'),
    (select coalesce(array_agg(v.label order by v.sort_order), '{}') from public.partner_checks c join public.verification_requirements v on v.key = c.requirement_key
      where c.operator_id = o.user_id and c.status = 'verified' and (c.expires_on is null or c.expires_on >= public.uk_today()))
  from public.operator_profiles o
  where o.user_id in (select r.operator_id from public.booking_requests r where r.customer_id = auth.uid()
    union select r.chosen_operator_id from public.booking_requests r where r.customer_id = auth.uid()
    union select j.operator_id from public.jobs j where j.customer_id = auth.uid())
$$;

create or replace function public.send_booking_message(p_request uuid, p_body text) returns uuid
language plpgsql security definer set search_path = public as $$
declare r public.booking_requests; who text := public.booking_role(p_request); m uuid; svc text;
begin
  if who is null then raise exception 'booking not found' using errcode = 'P0002'; end if;
  select * into r from public.booking_requests where id = p_request;
  if r.operator_id is null then raise exception 'messages open once a partner accepts' using errcode = 'P0001'; end if;
  if (select count(*) from public.booking_messages where sender_id = auth.uid() and created_at > now() - interval '1 hour') >= 30 then
    raise exception 'too many messages, please wait a little' using errcode = 'P0001';
  end if;
  insert into public.booking_messages (request_id, sender_id, sender_role, body) values (p_request, auth.uid(), who, trim(p_body)) returning id into m;
  select name into svc from public.service_products where id = r.product_id;
  if who <> 'customer' then
    perform public.notify('booking_message', r.customer_id, jsonb_build_object('service', svc, 'link', '/account/bookings/' || r.id), 'message:' || m || ':c');
  end if;
  if who <> 'partner' then
    perform public.notify('booking_message', r.operator_id, jsonb_build_object('service', svc, 'link', '/operator/requests/' || r.id), 'message:' || m || ':p');
  end if;
  return m;
end $$;

create or replace function public.open_ticket(p_request uuid, p_job uuid, p_kind text, p_body text) returns public.support_tickets
language plpgsql security definer set search_path = public as $$
declare j public.jobs; r public.booking_requests; t public.support_tickets; as_partner boolean; cust uuid; op uuid; a uuid;
begin
  if auth.uid() is null then raise exception 'sign in required' using errcode = '42501'; end if;
  if p_job is not null then
    select * into j from public.jobs where id = p_job;
    if not found or (j.customer_id is distinct from auth.uid() and j.operator_id is distinct from auth.uid()) then raise exception 'visit not found' using errcode = 'P0002'; end if;
    cust := j.customer_id; op := j.operator_id; p_request := j.request_id;
  elsif p_request is not null then
    select * into r from public.booking_requests where id = p_request;
    if public.booking_role(p_request) is null or public.booking_role(p_request) = 'rota' then raise exception 'booking not found' using errcode = 'P0002'; end if;
    cust := r.customer_id; op := r.operator_id;
  end if;
  as_partner := coalesce(op = auth.uid(), exists (select 1 from public.operator_profiles where user_id = auth.uid()) and cust is null);
  if (select count(*) from public.support_tickets where opened_by = auth.uid() and created_at > now() - interval '1 day') >= 10 then
    raise exception 'too many reports today, please email us' using errcode = 'P0001';
  end if;
  if cust is null and not as_partner then perform public.ensure_customer(); cust := auth.uid(); end if;
  insert into public.support_tickets (opened_by, opened_as, customer_id, operator_id, request_id, job_id, kind, body)
  values (auth.uid(), case when as_partner then 'partner' else 'customer' end, cust, op, p_request, p_job, p_kind, trim(p_body)) returning * into t;
  for a in select user_id from public.user_roles where role = 'admin' loop
    perform public.notify('admin_new_ticket', a, jsonb_build_object('reference', t.reference, 'kind', replace(p_kind, '_', ' ')), 'ticket:' || t.id || ':' || a);
  end loop;
  return t;
end $$;

create or replace function public.reply_ticket(p_ticket uuid, p_body text) returns void
language plpgsql security definer set search_path = public as $$
declare t public.support_tickets;
begin
  select * into t from public.support_tickets where id = p_ticket and opened_by = auth.uid() for update;
  if not found then raise exception 'ticket not found' using errcode = 'P0002'; end if;
  insert into public.support_ticket_messages (ticket_id, author_id, from_staff, body) values (p_ticket, auth.uid(), false, trim(p_body));
  if t.status = 'resolved' then update public.support_tickets set status = 'open', resolved_at = null where id = p_ticket; end if;
end $$;

create or replace function public.leave_review(p_job uuid, p_rating integer, p_comment text) returns void
language plpgsql security definer set search_path = public as $$
declare j public.jobs;
begin
  select * into j from public.jobs where id = p_job and customer_id = auth.uid();
  if not found or j.status <> 'completed' then raise exception 'you can review a visit once it is completed' using errcode = 'P0001'; end if;
  insert into public.reviews (job_id, customer_id, operator_id, product_id, rating, comment)
  values (j.id, j.customer_id, j.operator_id, j.product_id, p_rating, nullif(trim(p_comment), ''));
exception when unique_violation then raise exception 'you have already reviewed this visit' using errcode = 'P0001';
end $$;

-- Reviews for public pages: first name and district-free text only.
create or replace function public.public_reviews(p_product uuid default null, p_limit integer default 6)
returns table (rating smallint, comment text, first_name text, service text, partner text, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select r.rating, r.comment, split_part(trim(c.full_name), ' ', 1), p.name, coalesce(o.business_name, o.display_name), r.created_at
  from public.reviews r join public.profiles c on c.id = r.customer_id join public.service_products p on p.id = r.product_id
  join public.operator_profiles o on o.user_id = r.operator_id
  where r.status = 'published' and r.comment is not null and (p_product is null or r.product_id = p_product)
  order by r.created_at desc limit least(p_limit, 20)
$$;

grant execute on function public.services_for_postcode(text, double precision, double precision),
  public.service_dates(uuid, text, double precision, double precision, boolean, uuid),
  public.quote_service(uuid, text, double precision, double precision, jsonb, uuid, date), public.public_reviews(uuid, integer) to anon, authenticated;
grant execute on function public.ensure_customer(), public.save_property(uuid, jsonb), public.remove_property(uuid),
  public.create_booking(uuid, uuid, uuid, date, jsonb, uuid, bigint, text), public.respond_to_offer(uuid, boolean, text),
  public.use_existing_mandate(uuid), public.pause_subscription(uuid, date), public.resume_subscription(uuid),
  public.frequency_price(uuid, uuid), public.change_subscription_frequency(uuid, uuid, bigint), public.reschedule_visit(uuid, date, text),
  public.cancel_booking(uuid, text), public.partner_requests(), public.partner_jobs(date, date), public.partner_customer_names(uuid[]),
  public.my_booking_partners(), public.send_booking_message(uuid, text), public.open_ticket(uuid, uuid, text, text),
  public.reply_ticket(uuid, text), public.leave_review(uuid, integer, text) to authenticated;
grant execute on all functions in schema public to service_role;
