-- Row-level security. Default deny: every table has RLS enabled, and access is
-- only granted by the policies below. Writes that carry business rules go
-- through SECURITY DEFINER functions, which check auth.uid() themselves.

do $$ declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

-- Functions: revoke the default PUBLIC execute, then grant only what clients need.
revoke execute on all functions in schema public from public, anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
grant execute on function
  public.has_role(public.app_role), public.is_admin(), public.is_staff(), public.is_service_role(),
  public.uk_today(), public.normalise_postcode(text), public.postcode_sector(text), public.platform_share(bigint, integer),
  public.settings(), public.require_admin()
  to anon, authenticated;
grant execute on function public.check_availability(text), public.price_table(text) to anon, authenticated;
grant execute on function
  public.skip_job(uuid, text), public.change_bin_count(uuid, integer), public.cancel_subscription(uuid, text),
  public.approve_service_order(uuid, uuid, text, uuid), public.cancel_service_order(uuid),
  public.start_job(uuid), public.fail_job(uuid, text, uuid),
  public.complete_job(uuid, public.completion_method, uuid, text, text[], double precision, double precision, timestamptz),
  public.set_area_status(uuid, public.coverage_status, text), public.set_route_capacity(uuid, integer),
  public.assign_area_operator(uuid, uuid), public.reassign_route(uuid, uuid, text), public.move_route_stop(uuid, integer),
  public.preview_reschedule(text, date, integer, uuid[]), public.set_reschedule_item(uuid, boolean),
  public.apply_reschedule(uuid, text, text), public.undo_reschedule(uuid),
  public.admin_metrics(integer)
  to authenticated;
-- Money movement (refunds, transfers) is never callable from a browser session,
-- even an admin's: server code checks the admin role, calls the provider, then
-- records the result with the service role.
grant execute on all functions in schema public to service_role;

-- ---------------------------------------------------------------------------
-- Reference data readable by everyone (no personal data)
-- ---------------------------------------------------------------------------
grant select on public.service_categories, public.service_products, public.pricing_rules,
  public.service_area_pricing to anon, authenticated;
create policy "catalogue readable" on public.service_categories for select using (true);
create policy "products readable" on public.service_products for select using (true);
create policy "pricing readable" on public.pricing_rules for select using (true);
create policy "area pricing readable" on public.service_area_pricing for select using (true);

grant select (id, sector, district, name, status) on public.service_areas to anon, authenticated;
create policy "areas readable" on public.service_areas for select using (true);

grant select on public.platform_settings to authenticated;
create policy "settings readable by signed-in users" on public.platform_settings for select using (auth.uid() is not null);
grant update on public.platform_settings to authenticated;
create policy "settings admin update" on public.platform_settings for update using (public.is_admin()) with check (public.is_admin());

-- ---------------------------------------------------------------------------
-- Profiles and roles
-- ---------------------------------------------------------------------------
grant select on public.profiles to authenticated;
grant update (full_name, phone) on public.profiles to authenticated;
create policy "own profile" on public.profiles for select using (id = auth.uid() or public.is_staff());
create policy "operator sees assigned customers' names" on public.profiles for select using (
  exists (select 1 from public.jobs j where j.customer_id = profiles.id and j.operator_id = auth.uid()
          and j.service_date between public.uk_today() - 7 and public.uk_today() + 14));
create policy "update own profile" on public.profiles for update using (id = auth.uid()) with check (id = auth.uid());

grant select on public.user_roles to authenticated;
create policy "own roles" on public.user_roles for select using (user_id = auth.uid() or public.is_admin());
-- No insert/update/delete grants: roles are assigned server-side only.

grant select on public.customer_profiles to authenticated;
create policy "own customer profile" on public.customer_profiles for select using (user_id = auth.uid() or public.is_staff());

grant select on public.operator_profiles to authenticated;
create policy "own operator profile" on public.operator_profiles for select using (user_id = auth.uid() or public.is_staff());

grant select on public.admin_profiles to authenticated;
create policy "admin profiles" on public.admin_profiles for select using (public.is_admin());

-- ---------------------------------------------------------------------------
-- Coverage and routes (staff; operators see their own)
-- ---------------------------------------------------------------------------
grant select on public.postcodes, public.streets, public.operator_coverage, public.route_templates,
  public.route_capacity, public.waitlist_entries to authenticated;
create policy "staff postcodes" on public.postcodes for select using (public.is_staff());
create policy "staff streets" on public.streets for select using (public.is_staff());
create policy "coverage visible" on public.operator_coverage for select using (operator_id = auth.uid() or public.is_staff());
create policy "templates visible" on public.route_templates for select using (
  public.is_staff() or default_operator_id = auth.uid() or backup_operator_id = auth.uid());
create policy "capacity staff" on public.route_capacity for select using (public.is_staff());
create policy "waitlist staff" on public.waitlist_entries for select using (public.is_staff());

grant select on public.routes, public.route_stops, public.route_assignments to authenticated;
create policy "routes visible" on public.routes for select using (operator_id = auth.uid() or public.is_staff());
create policy "stops visible" on public.route_stops for select using (
  public.is_staff() or exists (select 1 from public.routes r where r.id = route_stops.route_id and r.operator_id = auth.uid()));
create policy "assignments staff" on public.route_assignments for select using (public.is_staff() or operator_id = auth.uid());

-- ---------------------------------------------------------------------------
-- Properties: customers own; operators see properties of their assigned jobs
-- ---------------------------------------------------------------------------
grant select on public.properties, public.property_access_instructions, public.property_collection_schedules to authenticated;
grant update (instructions, gate_code, hazards, photo_path) on public.property_access_instructions to authenticated;
grant insert on public.property_collection_schedules to authenticated;
grant update (collection_weekday, bin_type, source) on public.property_collection_schedules to authenticated;

create or replace function public.operator_can_see_property(p_property uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.jobs j where j.property_id = p_property and j.operator_id = auth.uid()
                 and j.service_date between public.uk_today() - 7 and public.uk_today() + 14)
$$;
grant execute on function public.operator_can_see_property(uuid) to authenticated;

create policy "property owner" on public.properties for select using (customer_id = auth.uid() or public.is_staff());
create policy "property for assigned operator" on public.properties for select using (public.operator_can_see_property(id));

create policy "access owner read" on public.property_access_instructions for select using (
  public.is_staff() or public.operator_can_see_property(property_id)
  or exists (select 1 from public.properties p where p.id = property_id and p.customer_id = auth.uid()));
create policy "access owner update" on public.property_access_instructions for update
  using (exists (select 1 from public.properties p where p.id = property_id and p.customer_id = auth.uid()))
  with check (exists (select 1 from public.properties p where p.id = property_id and p.customer_id = auth.uid()));

create policy "collection owner read" on public.property_collection_schedules for select using (
  public.is_staff() or exists (select 1 from public.properties p where p.id = property_id and p.customer_id = auth.uid()));
create policy "collection owner insert" on public.property_collection_schedules for insert
  with check (source = 'customer_confirmed' and exists (select 1 from public.properties p where p.id = property_id and p.customer_id = auth.uid()));
create policy "collection owner update" on public.property_collection_schedules for update
  using (exists (select 1 from public.properties p where p.id = property_id and p.customer_id = auth.uid()))
  with check (source = 'customer_confirmed');

-- ---------------------------------------------------------------------------
-- Subscriptions (read-only for customers; changes go through functions)
-- ---------------------------------------------------------------------------
grant select on public.subscriptions, public.subscription_items, public.subscription_events, public.subscription_skips to authenticated;
create policy "own subscriptions" on public.subscriptions for select using (customer_id = auth.uid() or public.is_staff());
create policy "own subscription items" on public.subscription_items for select using (
  public.is_staff() or exists (select 1 from public.subscriptions s where s.id = subscription_id and s.customer_id = auth.uid()));
create policy "own subscription events" on public.subscription_events for select using (
  public.is_staff() or exists (select 1 from public.subscriptions s where s.id = subscription_id and s.customer_id = auth.uid()));
create policy "own skips" on public.subscription_skips for select using (
  public.is_staff() or exists (select 1 from public.subscriptions s where s.id = subscription_id and s.customer_id = auth.uid()));

grant select on public.service_orders to authenticated;
create policy "own orders" on public.service_orders for select using (customer_id = auth.uid() or public.is_staff());

-- ---------------------------------------------------------------------------
-- Jobs
-- ---------------------------------------------------------------------------
grant select on public.jobs, public.job_status_events, public.job_proof_photos to authenticated;
create policy "jobs visible" on public.jobs for select using (
  customer_id = auth.uid() or operator_id = auth.uid() or public.is_staff());
create policy "job events visible" on public.job_status_events for select using (
  public.is_staff() or exists (select 1 from public.jobs j where j.id = job_id and (j.customer_id = auth.uid() or j.operator_id = auth.uid())));
create policy "proof photos visible" on public.job_proof_photos for select using (
  public.is_staff() or exists (select 1 from public.jobs j where j.id = job_id and (j.customer_id = auth.uid() or j.operator_id = auth.uid())));

-- QR tokens: never readable by customers (they are physical stickers); operators
-- submit tokens and the server validates them.
grant select on public.job_qr_tokens to authenticated;
create policy "qr staff" on public.job_qr_tokens for select using (public.is_admin());

-- ---------------------------------------------------------------------------
-- Operators
-- ---------------------------------------------------------------------------
grant select on public.operator_availability, public.operator_documents, public.operator_payout_accounts,
  public.operator_performance to authenticated;
grant insert, delete on public.operator_availability to authenticated;
create policy "own availability" on public.operator_availability for select using (operator_id = auth.uid() or public.is_staff());
create policy "own availability insert" on public.operator_availability for insert with check (operator_id = auth.uid() and date > public.uk_today());
create policy "own availability delete" on public.operator_availability for delete using (operator_id = auth.uid() and date > public.uk_today());
create policy "own documents" on public.operator_documents for select using (operator_id = auth.uid() or public.is_staff());
create policy "own payout account" on public.operator_payout_accounts for select using (operator_id = auth.uid() or public.is_staff());
create policy "own performance" on public.operator_performance for select using (operator_id = auth.uid() or public.is_staff());

-- ---------------------------------------------------------------------------
-- Finance
-- ---------------------------------------------------------------------------
grant select on public.payment_transactions, public.operator_earnings, public.operator_payouts,
  public.marketplace_transfers, public.refunds, public.payment_adjustments, public.ledger_entries to authenticated;
create policy "own payments" on public.payment_transactions for select using (customer_id = auth.uid() or public.is_staff());
create policy "own earnings" on public.operator_earnings for select using (operator_id = auth.uid() or public.is_staff());
create policy "own payouts" on public.operator_payouts for select using (operator_id = auth.uid() or public.is_staff());
create policy "own transfers" on public.marketplace_transfers for select using (operator_id = auth.uid() or public.is_staff());
create policy "refunds" on public.refunds for select using (public.is_staff() or exists (
  select 1 from public.payment_transactions t where t.id = payment_transaction_id and t.customer_id = auth.uid()));
create policy "adjustments" on public.payment_adjustments for select using (public.is_staff() or operator_id = auth.uid() or customer_id = auth.uid());
create policy "ledger staff" on public.ledger_entries for select using (public.is_staff());

-- ---------------------------------------------------------------------------
-- Notifications
-- ---------------------------------------------------------------------------
grant select on public.notification_preferences to authenticated;
-- Service-message channel choices are edited directly. Marketing consent is only
-- changed through set_marketing_consent(), which timestamps it server-side and
-- writes the consent_events evidence log.
grant update (transactional_sms, transactional_email, whatsapp_opt_in) on public.notification_preferences to authenticated;
create policy "own prefs" on public.notification_preferences for select using (profile_id = auth.uid() or public.is_admin());
create policy "own prefs update" on public.notification_preferences for update using (profile_id = auth.uid()) with check (profile_id = auth.uid());

grant select on public.notification_events, public.notification_templates, public.notification_delivery_logs to authenticated;
create policy "own messages" on public.notification_events for select using (recipient_profile_id = auth.uid() or public.is_staff());
create policy "templates staff" on public.notification_templates for select using (public.is_staff());
create policy "delivery staff" on public.notification_delivery_logs for select using (public.is_staff());

-- ---------------------------------------------------------------------------
-- Marketing, reschedule, audit, integration: staff only
-- ---------------------------------------------------------------------------
grant select on public.campaigns, public.campaign_audiences, public.campaign_messages, public.campaign_conversions,
  public.reschedule_batches, public.reschedule_batch_items, public.audit_logs to authenticated;
create policy "campaigns staff" on public.campaigns for select using (public.is_staff());
create policy "audiences staff" on public.campaign_audiences for select using (public.is_staff());
create policy "campaign msgs staff" on public.campaign_messages for select using (public.is_staff());
create policy "conversions staff" on public.campaign_conversions for select using (public.is_staff());
create policy "reschedule staff" on public.reschedule_batches for select using (public.is_admin());
create policy "reschedule items staff" on public.reschedule_batch_items for select using (public.is_admin());
create policy "audit staff" on public.audit_logs for select using (public.is_admin());
-- webhook_events and background_tasks: no client grants at all (service role only).

-- Service role has full access for server-side code.
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
