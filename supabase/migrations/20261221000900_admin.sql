-- Admin console operations. Each one checks the caller's role in the database
-- (require_admin / is_staff), runs as the caller so the audit trail records the
-- real actor, and writes an audit_logs row.

-- Operator vetting: record or clear a check.
create or replace function public.admin_set_operator_check(p_operator uuid, p_check text, p_verified boolean)
returns public.operator_profiles
language plpgsql security definer set search_path = public as $$
declare before_row public.operator_profiles; o public.operator_profiles; stamp timestamptz := case when p_verified then now() end;
begin
  perform public.require_admin();
  if p_check not in ('insurance', 'identity', 'right_to_work', 'waste') then raise exception 'unknown check' using errcode = '22023'; end if;
  select * into before_row from public.operator_profiles where user_id = p_operator for update;
  if not found then raise exception 'operator not found' using errcode = 'P0002'; end if;
  if before_row.status = 'approved' and not p_verified and p_check <> 'waste' then
    raise exception 'suspend the operator before removing a required check' using errcode = 'P0001';
  end if;
  update public.operator_profiles set
    insurance_verified_at = case when p_check = 'insurance' then stamp else insurance_verified_at end,
    identity_verified_at = case when p_check = 'identity' then stamp else identity_verified_at end,
    right_to_work_verified_at = case when p_check = 'right_to_work' then stamp else right_to_work_verified_at end,
    waste_compliance_confirmed_at = case when p_check = 'waste' then stamp else waste_compliance_confirmed_at end
  where user_id = p_operator returning * into o;
  perform public.audit('operator.check', 'operator', p_operator::text, to_jsonb(before_row), to_jsonb(o), p_check);
  return o;
end $$;

-- Approve, suspend or offboard. Approval still requires the vetting checks (table constraint).
create or replace function public.admin_set_operator_status(p_operator uuid, p_status public.operator_status, p_reason text default null)
returns public.operator_profiles
language plpgsql security definer set search_path = public as $$
declare before_row public.operator_profiles; o public.operator_profiles; future_routes integer;
begin
  perform public.require_admin();
  select * into before_row from public.operator_profiles where user_id = p_operator for update;
  if not found then raise exception 'operator not found' using errcode = 'P0002'; end if;
  if p_status <> 'approved' and coalesce(length(trim(p_reason)), 0) = 0 then raise exception 'reason required' using errcode = '22023'; end if;
  begin
    update public.operator_profiles set status = p_status,
      approved_at = case when p_status = 'approved' then coalesce(approved_at, now()) else approved_at end,
      approved_by = case when p_status = 'approved' then coalesce(approved_by, auth.uid()) else approved_by end
    where user_id = p_operator returning * into o;
  exception when check_violation then
    raise exception 'vetting_incomplete: insurance, identity and right to work must be verified first' using errcode = 'P0001';
  end;
  select count(*) into future_routes from public.routes where operator_id = p_operator and service_date >= public.uk_today() and status = 'planned';
  perform public.audit('operator.status', 'operator', p_operator::text, to_jsonb(before_row), to_jsonb(o) || jsonb_build_object('future_routes', future_routes), p_reason);
  return o;
end $$;

-- Move one job (including reopening a failed one) to another day.
create or replace function public.admin_move_job(p_job uuid, p_date date, p_reason text)
returns public.jobs
language plpgsql security definer set search_path = public as $$
declare before_row public.jobs; j public.jobs;
begin
  perform public.require_admin();
  if coalesce(length(trim(p_reason)), 0) = 0 then raise exception 'reason required' using errcode = '22023'; end if;
  if p_date < public.uk_today() then raise exception 'date is in the past' using errcode = '22023'; end if;
  select * into before_row from public.jobs where id = p_job for update;
  if not found then raise exception 'job not found' using errcode = 'P0002'; end if;
  if before_row.status not in ('scheduled', 'failed') then
    raise exception 'only scheduled or failed jobs can be moved (job is %)', before_row.status using errcode = 'P0001';
  end if;
  update public.jobs set service_date = p_date, status = 'scheduled', failure_reason = null, arrived_at = null
   where id = p_job returning * into j;
  insert into public.job_status_events (job_id, from_status, to_status, actor_id, reason)
  values (p_job, before_row.status, 'scheduled', auth.uid(), 'moved: ' || p_reason);
  perform public.assign_job_to_route(p_job);
  select * into j from public.jobs where id = p_job;
  perform public.notify('job_rescheduled', j.customer_id,
    jsonb_build_object('from', before_row.service_date, 'to', p_date, 'message', ''),
    'job_moved:' || p_job || ':' || p_date);
  perform public.audit('job.move', 'job', p_job::text, to_jsonb(before_row), to_jsonb(j), p_reason);
  return j;
end $$;

-- Platform settings: only whitelisted keys; every change audited.
create or replace function public.admin_update_settings(p_changes jsonb, p_reason text default null)
returns public.platform_settings
language plpgsql security definer set search_path = public as $$
declare before_row public.platform_settings; s public.platform_settings; k text;
begin
  perform public.require_admin();
  for k in select jsonb_object_keys(p_changes) loop
    if k not in ('commission_bps', 'skip_cutoff_hours', 'max_skips_per_year', 'booking_lead_days', 'capacity_buffer_bps',
                 'payment_failures_before_pause', 'reschedule_undo_minutes', 'one_off_cancel_cutoff_hours',
                 'earning_release_days', 'support_email', 'support_phone') then
      raise exception 'setting % cannot be changed here', k using errcode = '22023';
    end if;
  end loop;
  select * into before_row from public.platform_settings for update;
  update public.platform_settings set
    commission_bps = coalesce((p_changes->>'commission_bps')::integer, commission_bps),
    skip_cutoff_hours = coalesce((p_changes->>'skip_cutoff_hours')::integer, skip_cutoff_hours),
    max_skips_per_year = coalesce((p_changes->>'max_skips_per_year')::integer, max_skips_per_year),
    booking_lead_days = coalesce((p_changes->>'booking_lead_days')::integer, booking_lead_days),
    capacity_buffer_bps = coalesce((p_changes->>'capacity_buffer_bps')::integer, capacity_buffer_bps),
    payment_failures_before_pause = coalesce((p_changes->>'payment_failures_before_pause')::integer, payment_failures_before_pause),
    reschedule_undo_minutes = coalesce((p_changes->>'reschedule_undo_minutes')::integer, reschedule_undo_minutes),
    one_off_cancel_cutoff_hours = coalesce((p_changes->>'one_off_cancel_cutoff_hours')::integer, one_off_cancel_cutoff_hours),
    earning_release_days = coalesce((p_changes->>'earning_release_days')::integer, earning_release_days),
    support_email = coalesce(nullif(trim(p_changes->>'support_email'), ''), support_email),
    support_phone = coalesce(nullif(trim(p_changes->>'support_phone'), ''), support_phone),
    updated_by = auth.uid()
  returning * into s;
  perform public.audit('settings.update', 'platform_settings', 'singleton', to_jsonb(before_row), to_jsonb(s), p_reason);
  return s;
end $$;

-- New price from a future (or today's) date. Existing subscriptions keep the
-- price they signed up at; only new bookings and quotes use the new rule.
create or replace function public.admin_set_price(p_product uuid, p_min_bins integer, p_monthly bigint,
  p_extra_bin bigint, p_one_off bigint, p_effective_from date)
returns public.pricing_rules
language plpgsql security definer set search_path = public as $$
declare prev public.pricing_rules; r public.pricing_rules;
begin
  perform public.require_admin();
  if p_effective_from < public.uk_today() then raise exception 'prices cannot change retrospectively' using errcode = '22023'; end if;
  select * into prev from public.pricing_rules
   where product_id = p_product and coalesce(min_bins, 0) = coalesce(p_min_bins, 0)
     and effective_from <= p_effective_from and (effective_to is null or effective_to > p_effective_from)
   order by effective_from desc limit 1 for update;
  if found then
    if prev.effective_from = p_effective_from then
      raise exception 'a price already starts on that date' using errcode = 'P0001';
    end if;
    update public.pricing_rules set effective_to = p_effective_from where id = prev.id;
  end if;
  insert into public.pricing_rules (product_id, min_bins, monthly_price_pence, extra_bin_pence, one_off_price_pence, effective_from)
  values (p_product, p_min_bins, p_monthly, coalesce(p_extra_bin, 0), p_one_off, p_effective_from) returning * into r;
  perform public.audit('pricing.set', 'pricing_rule', r.id::text, to_jsonb(prev), to_jsonb(r), null);
  return r;
end $$;

-- Campaign drafts. Sending happens server-side (consent checks per recipient).
create or replace function public.admin_save_campaign(p_id uuid, p_name text, p_product uuid, p_offer_price bigint,
  p_channel public.notification_channel, p_subject text, p_body text, p_filters jsonb, p_scheduled_at timestamptz)
returns uuid
language plpgsql security definer set search_path = public as $$
declare c public.campaigns; cid uuid;
begin
  perform public.require_admin();
  if coalesce(length(trim(p_name)), 0) = 0 or coalesce(length(trim(p_body)), 0) = 0 then
    raise exception 'name and message are required' using errcode = '22023';
  end if;
  if p_scheduled_at is not null and p_scheduled_at < now() then raise exception 'schedule time is in the past' using errcode = '22023'; end if;
  if p_id is null then
    insert into public.campaigns (name, offer_product_id, offer_price_pence, channel, subject, body, filters, scheduled_at, created_by, status)
    values (trim(p_name), p_product, p_offer_price, p_channel, p_subject, p_body, coalesce(p_filters, '{}'), p_scheduled_at, auth.uid(), 'draft')
    returning id into cid;
    perform public.audit('campaign.create', 'campaign', cid::text, null, jsonb_build_object('name', p_name, 'filters', p_filters), null);
  else
    select * into c from public.campaigns where id = p_id for update;
    if not found then raise exception 'campaign not found' using errcode = 'P0002'; end if;
    if c.status <> 'draft' then raise exception 'only drafts can be edited' using errcode = 'P0001'; end if;
    update public.campaigns set name = trim(p_name), offer_product_id = p_product, offer_price_pence = p_offer_price, channel = p_channel,
      subject = p_subject, body = p_body, filters = coalesce(p_filters, '{}'), scheduled_at = p_scheduled_at where id = p_id;
    cid := p_id;
    perform public.audit('campaign.update', 'campaign', cid::text, to_jsonb(c), null, null);
  end if;
  return cid;
end $$;

-- Staff notes on a customer (complaints, call logs). Append-only.
create table if not exists public.customer_notes (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.profiles(id) on delete cascade,
  author_id uuid not null references public.profiles(id),
  body text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);
alter table public.customer_notes enable row level security;
revoke all on public.customer_notes from anon, authenticated;
grant select on public.customer_notes to authenticated;
create policy "notes staff read" on public.customer_notes for select using (public.is_staff());
create trigger customer_notes_immutable before update or delete on public.customer_notes for each row execute function public.forbid_mutation();

create or replace function public.admin_add_customer_note(p_customer uuid, p_body text) returns uuid
language plpgsql security definer set search_path = public as $$
declare nid uuid;
begin
  if not public.is_staff() then raise exception 'forbidden' using errcode = '42501'; end if;
  insert into public.customer_notes (customer_id, author_id, body) values (p_customer, auth.uid(), trim(p_body)) returning id into nid;
  return nid;
end $$;

revoke execute on function public.admin_set_operator_check(uuid, text, boolean), public.admin_set_operator_status(uuid, public.operator_status, text),
  public.admin_move_job(uuid, date, text), public.admin_update_settings(jsonb, text),
  public.admin_set_price(uuid, integer, bigint, bigint, bigint, date),
  public.admin_save_campaign(uuid, text, uuid, bigint, public.notification_channel, text, text, jsonb, timestamptz),
  public.admin_add_customer_note(uuid, text) from public, anon;
grant execute on function public.admin_set_operator_check(uuid, text, boolean), public.admin_set_operator_status(uuid, public.operator_status, text),
  public.admin_move_job(uuid, date, text), public.admin_update_settings(jsonb, text),
  public.admin_set_price(uuid, integer, bigint, bigint, bigint, date),
  public.admin_save_campaign(uuid, text, uuid, bigint, public.notification_channel, text, text, jsonb, timestamptz),
  public.admin_add_customer_note(uuid, text) to authenticated, service_role;

-- Expansion: new route templates and service areas. Areas always start
-- inactive; opening them still goes through set_area_status and its checks.
create or replace function public.admin_create_route_template(p_name text, p_weekday smallint, p_operator uuid, p_backup uuid, p_daily_capacity integer)
returns uuid
language plpgsql security definer set search_path = public as $$
declare tid uuid;
begin
  perform public.require_admin();
  insert into public.route_templates (name, service_weekday, default_operator_id, backup_operator_id)
  values (trim(p_name), p_weekday, p_operator, p_backup) returning id into tid;
  insert into public.route_capacity (route_template_id, effective_from, daily_capacity, created_by) values (tid, public.uk_today(), p_daily_capacity, auth.uid());
  perform public.audit('route_template.create', 'route_template', tid::text, null,
    jsonb_build_object('name', p_name, 'weekday', p_weekday, 'operator', p_operator, 'capacity', p_daily_capacity), null);
  return tid;
end $$;

create or replace function public.admin_create_area(p_sector text, p_name text, p_route_template uuid)
returns uuid
language plpgsql security definer set search_path = public as $$
declare aid uuid; s text := upper(trim(p_sector));
begin
  perform public.require_admin();
  insert into public.service_areas (sector, district, name, status, route_template_id)
  values (s, split_part(s, ' ', 1), trim(p_name), case when exists (select 1 from public.waitlist_entries w where w.sector = s) then 'waitlist' else 'inactive' end::public.coverage_status, p_route_template)
  returning id into aid;
  perform public.audit('coverage.create', 'service_area', aid::text, null, jsonb_build_object('sector', s, 'name', p_name, 'route_template', p_route_template), null);
  return aid;
end $$;

create or replace function public.admin_set_area_route(p_area uuid, p_route_template uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare before_row public.service_areas;
begin
  perform public.require_admin();
  select * into before_row from public.service_areas where id = p_area for update;
  if not found then raise exception 'area not found' using errcode = 'P0002'; end if;
  update public.service_areas set route_template_id = p_route_template where id = p_area;
  perform public.audit('coverage.route', 'service_area', p_area::text, to_jsonb(before_row), jsonb_build_object('route_template_id', p_route_template), null);
end $$;

revoke execute on function public.admin_create_route_template(text, smallint, uuid, uuid, integer), public.admin_create_area(text, text, uuid),
  public.admin_set_area_route(uuid, uuid) from public, anon;
grant execute on function public.admin_create_route_template(text, smallint, uuid, uuid, integer), public.admin_create_area(text, text, uuid),
  public.admin_set_area_route(uuid, uuid) to authenticated, service_role;
