-- Inbound SMS keywords (STOP/START), called from the verified Twilio webhook.
-- Twilio itself blocks every message to a number that texted STOP, so we
-- mirror that here: marketing consent is withdrawn and service SMS is
-- switched off (email is untouched). START turns service SMS back on but never
-- restores marketing consent, which needs a fresh, explicit opt-in.
create or replace function public.e164_uk(p text) returns text
language sql immutable as $$
  select case
    when s ~ '^\+44[0-9]{9,10}$' then s
    when s ~ '^0[0-9]{9,10}$' then '+44' || substr(s, 2)
    when s ~ '^44[0-9]{9,10}$' then '+' || s
  end
  from (select regexp_replace(coalesce(p, ''), '[\s()-]', '', 'g') as s) x
$$;

create or replace function public.apply_sms_keyword(p_from text, p_keyword text) returns integer
language plpgsql security definer set search_path = public as $$
declare pr record; n integer := 0; num text := public.e164_uk(regexp_replace(p_from, '^whatsapp:', ''));
begin
  if not public.is_service_role() then raise exception 'forbidden' using errcode = '42501'; end if;
  if num is null or p_keyword not in ('stop', 'start') then return 0; end if;
  for pr in select p.id from public.profiles p
            where public.e164_uk(p.phone) = num and p.deleted_at is null loop
    if p_keyword = 'stop' then
      perform public.apply_marketing_consent(pr.id, null, false, 'sms_stop', null);
      update public.notification_preferences set transactional_sms = false where profile_id = pr.id;
    else
      update public.notification_preferences set transactional_sms = true where profile_id = pr.id;
    end if;
    insert into public.audit_logs (actor_id, action, entity_type, entity_id, after, reason)
    values (null, 'consent.sms_' || p_keyword, 'profile', pr.id::text, jsonb_build_object('channel', 'sms'), 'Inbound SMS keyword');
    n := n + 1;
  end loop;
  return n;
end $$;

create index if not exists profiles_phone_e164_idx on public.profiles (public.e164_uk(phone)) where phone is not null;

revoke all on function public.apply_sms_keyword(text, text) from public, anon, authenticated;
grant execute on function public.apply_sms_keyword(text, text) to service_role;
