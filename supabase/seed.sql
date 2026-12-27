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

-- Marketplace partners ---------------------------------------------------------
-- All seeded accounts share the local-only password "rota-local-demo".
do $$ begin
  if exists (select 1 from information_schema.columns where table_schema = 'auth' and table_name = 'users' and column_name = 'encrypted_password') then
    execute $q$update auth.users set encrypted_password = crypt('rota-local-demo', gen_salt('bf')) where email like '%@rota.test'$q$;
  end if;
end $$;
insert into public.partner_checks (operator_id, requirement_key, status, verified_at, expires_on)
select o.user_id, k.key, 'verified', now(), case when k.expires then current_date + 300 end
from public.operator_profiles o cross join public.verification_requirements k
where o.status = 'approved' and k.key in ('identity', 'right_to_work', 'public_liability', 'waste_carrier')
on conflict do nothing;
insert into public.partner_checks (operator_id, requirement_key, status, verified_at) values
  ('00000000-0000-4000-a000-000000000012', 'dbs_basic', 'verified', now()),
  ('00000000-0000-4000-a000-000000000015', 'public_liability', 'pending', null),
  ('00000000-0000-4000-a000-000000000015', 'identity', 'pending', null),
  ('00000000-0000-4000-a000-000000000015', 'right_to_work', 'pending', null)
on conflict do nothing;
update public.operator_profiles o set business_name = v.name, legal_form = v.form, company_number = v.num, contact_name = v.contact, contact_email = v.email,
  contact_phone = '07700 900200', address_line1 = v.line1, town = 'Durham', description = v.descr, years_experience = v.yrs, home_lat = 54.7782, home_lng = -1.5686,
  working_days = '{1,2,3,4,5,6}', submitted_at = now(), terms_version = 'seed', terms_accepted_at = now()
from (values
  ('00000000-0000-4000-a000-000000000011'::uuid, 'Whitfield Exterior Cleaning', 'sole_trader', null, 'Dan Whitfield', 'dan@rota.test', '4 Claypath', 'Exterior cleaning around Durham: bins, gutters, windows and driveways.', 9),
  ('00000000-0000-4000-a000-000000000012', 'Bright House Cleaning', 'limited_company', '12345678', 'Priya Nair', 'priya@rota.test', '8 Elvet Bridge', 'A small team cleaning homes across Durham and Newcastle.', 6),
  ('00000000-0000-4000-a000-000000000013', 'Callaghan Gardens', 'sole_trader', null, 'Sean Callaghan', 'sean@rota.test', '2 Front Street', 'Lawns, hedges and borders, all year round.', 14),
  ('00000000-0000-4000-a000-000000000014', 'Barnes Home and Garden', 'sole_trader', null, 'Lucy Barnes', 'lucy@rota.test', '41 Gilesgate', 'Windows, gutters and grass in Durham and Sunderland.', 4),
  ('00000000-0000-4000-a000-000000000015', 'Rahman Repairs', 'sole_trader', null, 'Mo Rahman', 'mo@rota.test', '6 Station Road', 'Handyman and furniture assembly.', 11)
) v(id, name, form, num, contact, email, line1, descr, yrs) where o.user_id = v.id;
insert into public.partner_services (operator_id, product_id, status, base_price_pence, unit_price_pence)
select v.op::uuid, p.id, v.st, v.base, v.unit from (values
  ('00000000-0000-4000-a000-000000000011', 'gutter-clearing', 'approved', null, 0), ('00000000-0000-4000-a000-000000000011', 'driveway-cleaning', 'approved', null, 0),
  ('00000000-0000-4000-a000-000000000011', 'window-cleaning', 'approved', 1800, 0), ('00000000-0000-4000-a000-000000000011', 'patio-cleaning', 'approved', 8500, 0),
  ('00000000-0000-4000-a000-000000000012', 'domestic-cleaning', 'approved', 3600, 1700), ('00000000-0000-4000-a000-000000000012', 'oven-cleaning', 'approved', 6000, 0),
  ('00000000-0000-4000-a000-000000000012', 'deep-cleaning', 'approved', 8000, 1900),
  ('00000000-0000-4000-a000-000000000013', 'lawn-mowing', 'approved', null, 0), ('00000000-0000-4000-a000-000000000013', 'hedge-trimming', 'approved', 4500, 0),
  ('00000000-0000-4000-a000-000000000013', 'garden-tidy-up', 'approved', 7000, 3000),
  ('00000000-0000-4000-a000-000000000014', 'window-cleaning', 'approved', 1600, 0), ('00000000-0000-4000-a000-000000000014', 'gutter-clearing', 'approved', null, 0),
  ('00000000-0000-4000-a000-000000000014', 'lawn-mowing', 'approved', null, 0), ('00000000-0000-4000-a000-000000000014', 'wheelie-bin-clean', 'approved', 900, 400),
  ('00000000-0000-4000-a000-000000000015', 'handyman', 'pending', 3500, 3000), ('00000000-0000-4000-a000-000000000015', 'furniture-assembly', 'pending', 3000, 2000)
) v(op, slug, st, base, unit) join public.service_products p on p.slug = v.slug on conflict do nothing;
insert into public.partner_areas (operator_id, code) values
  ('00000000-0000-4000-a000-000000000011', 'DH1'), ('00000000-0000-4000-a000-000000000011', 'DH7'),
  ('00000000-0000-4000-a000-000000000012', 'DH1'), ('00000000-0000-4000-a000-000000000012', 'NE1'), ('00000000-0000-4000-a000-000000000012', 'NE2'),
  ('00000000-0000-4000-a000-000000000013', 'DH1'), ('00000000-0000-4000-a000-000000000013', 'DH7'),
  ('00000000-0000-4000-a000-000000000014', 'DH1'), ('00000000-0000-4000-a000-000000000014', 'SR1'), ('00000000-0000-4000-a000-000000000014', 'SR2'),
  ('00000000-0000-4000-a000-000000000015', 'DH6')
on conflict do nothing;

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
