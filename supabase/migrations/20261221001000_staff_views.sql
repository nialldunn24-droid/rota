-- Staff-only view of service areas. The base table is readable by anyone for
-- the public coverage checker, but only through a column grant that hides
-- internal routing fields. Postgres column grants cannot depend on role, so
-- staff read the full row through this view, which filters on is_staff().
create or replace view public.staff_service_areas with (security_barrier = true) as
  select id, sector, district, name, status, route_template_id, signups_paused, activated_at, activated_by, created_at, updated_at
  from public.service_areas
  where public.is_staff();

revoke all on public.staff_service_areas from public, anon;
grant select on public.staff_service_areas to authenticated, service_role;
