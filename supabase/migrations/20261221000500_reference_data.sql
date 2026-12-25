-- Reference configuration required in every environment. Prices are defaults
-- and are edited in Admin > Settings (or per area in service_area_pricing).
insert into public.platform_settings (id) values (true) on conflict do nothing;

insert into public.service_categories (slug, name, kind) values
  ('bin-cleaning', 'Wheelie bin cleaning', 'recurring'),
  ('gutters', 'Gutter clearing', 'one_off'),
  ('driveways', 'Driveway cleaning', 'one_off')
on conflict (slug) do nothing;

insert into public.service_products (category_id, slug, name, description, kind, season)
select c.id, v.slug, v.name, v.description, v.kind::public.product_kind, v.season
from (values
  ('bin-cleaning', 'wheelie-bin-clean', 'Wheelie bin clean', 'Inside and out clean, every 4 weeks, with a photo after every clean.', 'recurring', null),
  ('gutters', 'gutter-clearing', 'Gutter clearing', 'We clear leaves and debris from front and rear gutters and check downpipes.', 'one_off', 'autumn'),
  ('driveways', 'driveway-cleaning', 'Driveway cleaning', 'Pressure wash of driveway and path, with before and after photos.', 'one_off', 'spring')
) v(cat, slug, name, description, kind, season)
join public.service_categories c on c.slug = v.cat
on conflict (slug) do nothing;

-- Default price book (design: 1 bin £12, 2 bins £20, 3 bins £27, extra bins £8).
insert into public.pricing_rules (product_id, min_bins, monthly_price_pence, extra_bin_pence, effective_from)
select p.id, v.min_bins, v.price, v.extra, date '2026-01-01'
from (values (1, 1200, 0), (2, 2000, 0), (3, 2700, 800)) v(min_bins, price, extra)
cross join public.service_products p where p.slug = 'wheelie-bin-clean'
on conflict do nothing;
insert into public.pricing_rules (product_id, one_off_price_pence, effective_from)
select p.id, 9500, date '2026-01-01' from public.service_products p where p.slug in ('gutter-clearing', 'driveway-cleaning')
on conflict do nothing;

-- Message templates. {{name}} placeholders are filled by the notification service.
insert into public.notification_templates (key, channel, category, subject, body) values
  ('booking_confirmation', 'email', 'transactional', 'You''re all set: your first Rota clean is {{first_date_long}}',
   'Hi {{first_name}},\n\nThanks for joining Rota. Your plan: {{bins}} bin(s) for {{price}} a month, cleaned every 4 weeks.\nFirst clean: {{first_date_long}}. Please leave your bins accessible by 8am.\n\nManage everything here: {{portal_url}}\n\nRota'),
  ('booking_confirmation', 'sms', 'transactional', null,
   'Rota: you''re all set, {{first_name}}. First clean {{first_date}}. Leave bins out by 8am. Manage: {{portal_url}}'),
  ('clean_reminder', 'sms', 'transactional', null,
   'Rota: your bins are being cleaned tomorrow ({{date}}). Please leave them accessible by 8am. Skip: {{portal_url}}'),
  ('job_completed', 'sms', 'transactional', null,
   'Rota: cleaned today at {{time}}. Photo added to your account: {{portal_url}}'),
  ('job_completed', 'email', 'transactional', 'Cleaned today at {{time}}',
   'Hi {{first_name}},\n\nYour bins were cleaned today at {{time}}. The photo is in your account: {{portal_url}}\n\nNot happy? We re-clean free within 48 hours.\n\nRota'),
  ('job_failed_access', 'sms', 'transactional', null,
   'Rota: we couldn''t reach your bins today ({{reason}}). We''ll be in touch to rearrange. Reply HELP for help.'),
  ('payment_failed', 'email', 'transactional', 'Payment failed: please check your Direct Debit',
   'Hi {{first_name}},\n\nYour Direct Debit payment of {{amount}} didn''t go through. Update your bank details to keep cleans on track: {{portal_url}}\n\nRota'),
  ('payment_failed', 'sms', 'transactional', null,
   'Rota: your payment of {{amount}} failed. Please update your bank details: {{portal_url}}'),
  ('job_rescheduled', 'sms', 'transactional', null,
   'Hi {{first_name}}, {{message}} Your Rota clean moves from {{from_date}} to {{to_date}}. Nothing to do. Reply HELP if that doesn''t work. Rota'),
  ('operator_route_changed', 'sms', 'transactional', null,
   'Route change: {{count}} jobs on {{from_date}} have moved to {{to_date}}. {{message}} Your updated route is in the app.'),
  ('subscription_cancelled', 'email', 'transactional', 'Your Rota subscription is cancelled',
   'Hi {{first_name}},\n\nYour subscription has been cancelled and no further cleans are booked. Your Direct Debit will be cancelled with GoCardless.\n\nRota'),
  ('one_off_confirmed', 'email', 'transactional', 'Booked: {{date_long}}',
   'Hi {{first_name}},\n\nYour one-off service is booked for {{date_long}} at {{price}}. You can cancel free until 24 hours before: {{portal_url}}\n\nRota'),
  ('magic_link_hint', 'email', 'transactional', 'Your Rota account',
   'Hi {{first_name}}, use the sign-in link we sent to manage your cleans: {{portal_url}}'),
  ('campaign', 'email', 'marketing', '{{subject}}',
   '{{body}}\n\nYou are receiving this because you opted in to Rota offers. Unsubscribe: {{unsubscribe_url}}'),
  ('campaign', 'sms', 'marketing', null,
   '{{body}} Opt out: {{unsubscribe_url}}')
on conflict (key, channel) do nothing;
