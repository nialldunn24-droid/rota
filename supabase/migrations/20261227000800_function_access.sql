-- Postgres lets everyone execute a new function unless told otherwise, and
-- "alter default privileges in schema ... revoke" cannot remove that default.
-- From here on nothing in this schema is callable just by existing: only the
-- explicit grants to anon, authenticated and service_role count.
-- tests/integration/security-rls.test.ts fails if a later migration forgets this.

-- A partner's own rates. commission_for() itself is internal: it would reveal other partners' agreements.
create or replace function public.my_commissions() returns table (product_id uuid, commission_bps integer)
language sql stable security definer set search_path = public as $$
  select p.id, public.commission_for(p.id, auth.uid()) from public.service_products p
  where p.active and exists (select 1 from public.operator_profiles where user_id = auth.uid())
$$;

-- A cancelled visit no longer gives a partner a reason to see the address.
create or replace function public.operator_can_see_property(p_property uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.jobs j where j.property_id = p_property and j.operator_id = auth.uid() and j.status <> 'cancelled'
                 and j.service_date between public.uk_today() - 7 and public.uk_today() + 14)
$$;

revoke execute on all functions in schema public from public;
grant execute on function public.my_commissions() to authenticated;
-- Helpers used by indexes and column defaults run with the caller's rights, so signed-in users need them.
grant execute on function public.e164_uk(text) to authenticated;
do $$ begin
  -- pgcrypto is in "extensions" on Supabase and in "public" on a plain Postgres.
  if to_regprocedure('public.gen_random_bytes(integer)') is not null then
    grant execute on function public.gen_random_bytes(integer) to authenticated;
  end if;
end $$;
grant execute on all functions in schema public to service_role;
