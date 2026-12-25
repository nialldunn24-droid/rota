-- LOCAL DEVELOPMENT SEED ONLY (run by `supabase db reset`; never in production).
-- Sample Durham launch cluster from the approved design. All people, addresses
-- and numbers are sample data. Sign in locally with the emails below
-- (magic links: Inbucket with `supabase start`, or tmp/mail/ with scripts/local-stack.mjs).

-- Users ----------------------------------------------------------------------
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-4000-a000-000000000001', 'ops@rota.test', '{"full_name":"Alex Ops"}'),
  ('00000000-0000-4000-a000-000000000011', 'dan@rota.test', '{"full_name":"Dan Whitfield"}'),
  ('00000000-0000-4000-a000-000000000012', 'priya@rota.test', '{"full_name":"Priya Nair"}'),
  ('00000000-0000-4000-a000-000000000013', 'sean@rota.test', '{"full_name":"Sean Callaghan"}'),
  ('00000000-0000-4000-a000-000000000014', 'lucy@rota.test', '{"full_name":"Lucy Barnes"}'),
  ('00000000-0000-4000-a000-000000000015', 'mo@rota.test', '{"full_name":"Mo Rahman"}'),
  ('00000000-0000-4000-a000-000000000101', 'sarah@rota.test', '{"full_name":"Sarah Mitchell"}'),
  ('00000000-0000-4000-a000-000000000102', 'arjun@rota.test', '{"full_name":"Arjun Patel"}'),
  ('00000000-0000-4000-a000-000000000103', 'margaret@rota.test', '{"full_name":"Margaret Hughes"}'),
  ('00000000-0000-4000-a000-000000000104', 'tom@rota.test', '{"full_name":"Tom Wright"}')
on conflict (id) do nothing;
-- Fields Supabase Auth needs to find a user for a magic link.
update auth.users set instance_id = '00000000-0000-0000-0000-000000000000', aud = 'authenticated',
  role = 'authenticated', email_confirmed_at = coalesce(email_confirmed_at, now())
where email like '%@rota.test';
-- Supabase Auth reads these token columns as non-null strings.
do $$ declare c text; begin
  foreach c in array array['confirmation_token', 'recovery_token', 'email_change_token_new', 'email_change',
    'email_change_token_current', 'phone_change', 'phone_change_token', 'reauthentication_token'] loop
    if exists (select 1 from information_schema.columns where table_schema = 'auth' and table_name = 'users' and column_name = c) then
      execute format('update auth.users set %I = coalesce(%I, '''') where email like ''%%@rota.test''', c, c);
    end if;
  end loop;
  foreach c in array array['created_at', 'updated_at'] loop
    if exists (select 1 from information_schema.columns where table_schema = 'auth' and table_name = 'users' and column_name = c) then
      execute format('update auth.users set %I = coalesce(%I, now()) where email like ''%%@rota.test''', c, c);
    end if;
  end loop;
end $$;

update public.profiles set phone = '07700 900123' where id = '00000000-0000-4000-a000-000000000101';

insert into public.user_roles (user_id, role) values
  ('00000000-0000-4000-a000-000000000001', 'admin'),
  ('00000000-0000-4000-a000-000000000011', 'operator'),
  ('00000000-0000-4000-a000-000000000012', 'operator'),
  ('00000000-0000-4000-a000-000000000013', 'operator'),
  ('00000000-0000-4000-a000-000000000014', 'operator'),
  ('00000000-0000-4000-a000-000000000015', 'operator')
on conflict do nothing;
insert into public.admin_profiles (user_id, job_title) values ('00000000-0000-4000-a000-000000000001', 'Operations lead') on conflict do nothing;

insert into public.operator_profiles (user_id, display_name, status, home_postcode, insurance_verified_at,
  identity_verified_at, right_to_work_verified_at, waste_compliance_confirmed_at, approved_at) values
  ('00000000-0000-4000-a000-000000000011', 'Dan W.', 'approved', 'DH1 4EL', now(), now(), now(), now(), now()),
  ('00000000-0000-4000-a000-000000000012', 'Priya N.', 'approved', 'DH1 3AA', now(), now(), now(), now(), now()),
  ('00000000-0000-4000-a000-000000000013', 'Sean C.', 'approved', 'DH7 8QA', now(), now(), now(), now(), now()),
  ('00000000-0000-4000-a000-000000000014', 'Lucy B.', 'approved', 'DH1 1QH', now(), now(), now(), now(), now()),
  ('00000000-0000-4000-a000-000000000015', 'Mo R.', 'applicant', 'DH6 1AA', now(), null, null, null, null)
on conflict do nothing;

-- Coverage -------------------------------------------------------------------
insert into public.route_templates (id, name, service_weekday, default_operator_id, backup_operator_id) values
  ('00000000-0000-4000-b000-000000000001', 'DH1 north', 2, '00000000-0000-4000-a000-000000000011', '00000000-0000-4000-a000-000000000014'),
  ('00000000-0000-4000-b000-000000000002', 'DH1 south', 2, '00000000-0000-4000-a000-000000000012', null),
  ('00000000-0000-4000-b000-000000000003', 'DH7 route 3', 2, '00000000-0000-4000-a000-000000000013', null),
  ('00000000-0000-4000-b000-000000000004', 'DH1 east', 4, '00000000-0000-4000-a000-000000000014', '00000000-0000-4000-a000-000000000011')
on conflict do nothing;
insert into public.route_capacity (route_template_id, effective_from, daily_capacity) values
  ('00000000-0000-4000-b000-000000000001', date '2026-01-01', 22),
  ('00000000-0000-4000-b000-000000000002', date '2026-01-01', 22),
  ('00000000-0000-4000-b000-000000000003', date '2026-01-01', 16),
  ('00000000-0000-4000-b000-000000000004', date '2026-01-01', 20)
on conflict do nothing;

insert into public.service_areas (id, sector, district, name, status, route_template_id) values
  ('00000000-0000-4000-c000-000000000001', 'DH1 4', 'DH1', 'Durham: Claypath and Nevilledale', 'inactive', '00000000-0000-4000-b000-000000000001'),
  ('00000000-0000-4000-c000-000000000002', 'DH1 1', 'DH1', 'Durham: Gilesgate', 'inactive', '00000000-0000-4000-b000-000000000004'),
  ('00000000-0000-4000-c000-000000000003', 'DH1 3', 'DH1', 'Durham: City south', 'inactive', '00000000-0000-4000-b000-000000000002'),
  ('00000000-0000-4000-c000-000000000004', 'DH7 8', 'DH7', 'Langley Moor', 'inactive', '00000000-0000-4000-b000-000000000003'),
  ('00000000-0000-4000-c000-000000000005', 'DH6 1', 'DH6', 'Shotton Colliery', 'waitlist', null),
  ('00000000-0000-4000-c000-000000000006', 'DH5 0', 'DH5', 'Houghton-le-Spring', 'inactive', null)
on conflict do nothing;

insert into public.streets (service_area_id, name, town, route_order) values
  ('00000000-0000-4000-c000-000000000001', 'Claypath', 'Durham', 1),
  ('00000000-0000-4000-c000-000000000001', 'Nevilledale Terrace', 'Durham', 2),
  ('00000000-0000-4000-c000-000000000001', 'Framwellgate Moor', 'Durham', 3),
  ('00000000-0000-4000-c000-000000000002', 'Gilesgate', 'Durham', 1),
  ('00000000-0000-4000-c000-000000000004', 'Front Street', 'Langley Moor', 1)
on conflict do nothing;

insert into public.operator_coverage (operator_id, service_area_id, confirmed_at, active) values
  ('00000000-0000-4000-a000-000000000011', '00000000-0000-4000-c000-000000000001', now(), true),
  ('00000000-0000-4000-a000-000000000014', '00000000-0000-4000-c000-000000000002', now(), true),
  ('00000000-0000-4000-a000-000000000012', '00000000-0000-4000-c000-000000000003', now(), true),
  ('00000000-0000-4000-a000-000000000013', '00000000-0000-4000-c000-000000000004', now(), true)
on conflict do nothing;

update public.service_areas set status = 'active'
 where id in ('00000000-0000-4000-c000-000000000001', '00000000-0000-4000-c000-000000000002',
              '00000000-0000-4000-c000-000000000003', '00000000-0000-4000-c000-000000000004');

insert into public.waitlist_entries (email, postcode, sector, district) select
  'waiting' || g || '@example.com', 'DH6 1AB', 'DH6 1', 'DH6' from generate_series(1, 38) g on conflict do nothing;
insert into public.waitlist_entries (email, postcode, sector, district) select
  'demand' || g || '@example.com', 'DH5 0AB', 'DH5 0', 'DH5' from generate_series(1, 52) g on conflict do nothing;

-- Sample subscriptions, created through the same functions as real bookings.
do $$
declare r record; s record;
begin
  for r in select * from (values
    ('00000000-0000-4000-a000-000000000101'::uuid, 'DH1 4EL', '14 Claypath', 2, 'Bins are down the side passage, green gate. Black bin left of recycling. No gate code.'),
    ('00000000-0000-4000-a000-000000000102'::uuid, 'DH1 4EL', '24 Claypath', 3, null),
    ('00000000-0000-4000-a000-000000000103'::uuid, 'DH1 4QB', '3 Nevilledale Terrace', 1, 'Dog in garden'),
    ('00000000-0000-4000-a000-000000000104'::uuid, 'DH1 1QH', '41 Gilesgate', 2, null)
  ) v(customer, postcode, line1, bins, notes) loop
    select * into s from public.create_pending_subscription(r.customer, r.postcode, r.line1, null, 'Durham', null,
      54.7782, -1.5686, 'manual', r.bins, r.notes, 2::smallint, 'customer_confirmed');
    perform public.activate_subscription(s.subscription_id, 'MD_SEED_' || left(r.customer::text, 8) || right(r.customer::text, 4));
    -- In production the GoCardless subscription step records the billing day; seed a sandbox-looking one.
    update public.subscriptions set billing_day_of_month = 1, gocardless_subscription_id = 'SB_SEED_' || right(r.customer::text, 4)
      where id = s.subscription_id;
  end loop;
end $$;
