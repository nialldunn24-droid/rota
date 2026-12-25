-- Daily maintenance, run by the /api/cron/daily job with the service role.
-- Every step is idempotent, so a retried or doubled cron run is harmless.
create or replace function public.run_daily_maintenance(p_today date default public.uk_today()) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  s record; j record; generated integer := 0; reminders integer := 0; released integer; campaigns_done integer;
begin
  if not public.is_service_role() then raise exception 'forbidden' using errcode = '42501'; end if;

  -- 1. Keep every live plan's 28-day cadence booked ahead (rolling horizon).
  for s in select id from public.subscriptions where status in ('active', 'paused') loop
    generated := generated + public.generate_subscription_jobs(s.id);
  end loop;

  -- 2. Day-before reminders (transactional; consent rules applied at send).
  for j in select id, customer_id, service_date from public.jobs
           where service_date = p_today + 1 and status = 'scheduled' loop
    perform public.enqueue_task('send_notification',
      jsonb_build_object('template', 'clean_reminder', 'profile_id', j.customer_id, 'category', 'transactional',
                         'vars', jsonb_build_object('date', j.service_date)),
      'reminder:' || j.id || ':' || j.service_date);
    reminders := reminders + 1;
  end loop;

  -- 3. Earnings whose customer money has cleared become payable.
  released := public.release_available_earnings();

  -- 4. Operator performance for the month to date.
  perform public.refresh_operator_performance(date_trunc('month', p_today)::date, p_today);

  -- 5. Campaign lifecycle: scheduled -> sending at send time; sending -> sent once its queue is drained.
  update public.campaigns set status = 'sending' where status = 'scheduled' and sent_at <= now();
  with done as (
    update public.campaigns c set status = 'sent'
    where c.status = 'sending' and not exists (
      select 1 from public.background_tasks t
      where t.dedupe_key like 'campaign:' || c.id || ':%'
        and (t.status in ('pending', 'running') or (t.status = 'failed' and t.attempts < t.max_attempts)))
    returning 1)
  select count(*) into campaigns_done from done;

  return jsonb_build_object('jobs_generated', generated, 'reminders_queued', reminders,
    'earnings_released', released, 'campaigns_completed', campaigns_done);
end $$;

revoke all on function public.run_daily_maintenance(date) from public, anon, authenticated;
grant execute on function public.run_daily_maintenance(date) to service_role;
