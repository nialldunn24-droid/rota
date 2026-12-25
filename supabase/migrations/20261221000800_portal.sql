-- Customer portal helpers. Each is SECURITY DEFINER but scoped to auth.uid().

-- First names only of the cleaners assigned to the caller's own jobs.
create or replace function public.my_cleaner_names()
returns table (operator_id uuid, first_name text)
language sql stable security definer set search_path = public as $$
  select distinct p.id, split_part(trim(p.full_name), ' ', 1)
  from public.jobs j join public.profiles p on p.id = j.operator_id
  where j.customer_id = auth.uid() and j.operator_id is not null
$$;

-- What approving a one-off would mean, computed exactly as approve_service_order does.
create or replace function public.one_off_quote(p_property uuid, p_product uuid)
returns table (price_pence bigint, scheduled_date date, payment_method public.order_payment_method,
  slots_left integer, product_name text)
language plpgsql stable security definer set search_path = public as $$
declare pr public.properties; prod public.service_products; tmpl public.route_templates; d date; has_mandate boolean;
begin
  select * into pr from public.properties where id = p_property and deleted_at is null;
  if not found or pr.customer_id <> auth.uid() then raise exception 'property not found' using errcode = 'P0002'; end if;
  select * into prod from public.service_products where id = p_product and active and kind = 'one_off';
  if not found then raise exception 'service not available' using errcode = 'P0002'; end if;
  select rt.* into tmpl from public.service_areas sa join public.route_templates rt on rt.id = sa.route_template_id
   where sa.id = pr.service_area_id;
  d := public.next_weekday_on_or_after(public.uk_today() + (public.settings()).booking_lead_days, tmpl.service_weekday);
  select exists (select 1 from public.subscriptions where property_id = p_property and status = 'active'
                 and gocardless_mandate_id is not null) into has_mandate;
  return query select public.one_off_price(pr.service_area_id, p_product), d,
    case when has_mandate then 'gocardless_mandate'::public.order_payment_method else 'stripe_card'::public.order_payment_method end,
    greatest(public.route_bookable_capacity(tmpl.id, d) - public.route_booked_jobs(tmpl.id, d), 0),
    prod.name;
end $$;

revoke execute on function public.my_cleaner_names(), public.one_off_quote(uuid, uuid) from public, anon;
grant execute on function public.my_cleaner_names(), public.one_off_quote(uuid, uuid) to authenticated, service_role;
