-- Marketing consent evidence (UK GDPR Art. 7(1) / PECR reg. 22): every grant or
-- withdrawal is recorded, append-only, with its source and wording.
create table public.consent_events (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  channel text not null check (channel in ('email', 'sms', 'whatsapp')),
  granted boolean not null,
  source text not null,              -- booking_checkbox, account_settings, unsubscribe_link, sms_stop, admin
  wording text,                      -- the consent text shown, when granted
  actor_id uuid references public.profiles(id),
  created_at timestamptz not null default now()
);
create index consent_events_profile on public.consent_events (profile_id, created_at desc);
create trigger consent_events_immutable before update or delete on public.consent_events
  for each row execute function public.forbid_mutation();

alter table public.consent_events enable row level security;
alter table public.consent_events force row level security;
revoke all on public.consent_events from anon, authenticated;
grant select on public.consent_events to authenticated;
create policy "own consent history" on public.consent_events for select using (profile_id = auth.uid() or public.is_admin());

-- Sets marketing consent per channel. Customers change their own; the service
-- role acts for checkout and inbound STOP messages. Only changes are logged.
-- Internal: no execute grant; called only by the two functions below.
create or replace function public.apply_marketing_consent(p_profile uuid, p_email boolean, p_sms boolean,
  p_source text, p_wording text) returns public.notification_preferences
language plpgsql security definer set search_path = public as $$
declare prev public.notification_preferences; cur public.notification_preferences;
begin
  if coalesce(length(trim(p_source)), 0) = 0 then raise exception 'consent source required' using errcode = 'P0001'; end if;
  insert into public.notification_preferences (profile_id) values (p_profile) on conflict do nothing;
  select * into prev from public.notification_preferences where profile_id = p_profile for update;
  update public.notification_preferences set
    marketing_email = coalesce(p_email, marketing_email),
    marketing_sms = coalesce(p_sms, marketing_sms),
    marketing_consent_at = case when coalesce(p_email, false) or coalesce(p_sms, false) then now()
                                when coalesce(p_email, marketing_email) or coalesce(p_sms, marketing_sms) then marketing_consent_at
                                else null end,
    marketing_consent_source = case when coalesce(p_email, false) or coalesce(p_sms, false) then p_source else marketing_consent_source end,
    unsubscribed_at = case when coalesce(p_email, marketing_email) or coalesce(p_sms, marketing_sms) then null else now() end
  where profile_id = p_profile returning * into cur;
  if p_email is not null and p_email is distinct from prev.marketing_email then
    insert into public.consent_events (profile_id, channel, granted, source, wording, actor_id)
    values (p_profile, 'email', p_email, p_source, case when p_email then p_wording end, auth.uid());
  end if;
  if p_sms is not null and p_sms is distinct from prev.marketing_sms then
    insert into public.consent_events (profile_id, channel, granted, source, wording, actor_id)
    values (p_profile, 'sms', p_sms, p_source, case when p_sms then p_wording end, auth.uid());
  end if;
  return cur;
end $$;

create or replace function public.set_marketing_consent(p_profile uuid, p_email boolean, p_sms boolean,
  p_source text, p_wording text default null) returns public.notification_preferences
language plpgsql security definer set search_path = public as $$
begin
  if not (public.is_service_role() or p_profile = auth.uid()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return public.apply_marketing_consent(p_profile, p_email, p_sms, p_source, p_wording);
end $$;

-- One-click unsubscribe from a marketing link. The token is the credential;
-- it withdraws marketing consent only and never touches service messages.
create or replace function public.unsubscribe_by_token(p_token text) returns boolean
language plpgsql security definer set search_path = public as $$
declare pid uuid;
begin
  if p_token is null or length(p_token) < 20 then return false; end if;
  select profile_id into pid from public.notification_preferences where unsubscribe_token = p_token;
  if not found then return false; end if;
  perform public.apply_marketing_consent(pid, false, false, 'unsubscribe_link', null);
  return true;
end $$;

revoke execute on function public.apply_marketing_consent(uuid, boolean, boolean, text, text), public.set_marketing_consent(uuid, boolean, boolean, text, text), public.unsubscribe_by_token(text) from public, anon, authenticated;
grant execute on function public.set_marketing_consent(uuid, boolean, boolean, text, text) to authenticated, service_role;
grant execute on function public.unsubscribe_by_token(text) to anon, authenticated, service_role;
