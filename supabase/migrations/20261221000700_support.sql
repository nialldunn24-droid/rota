-- Contact-form enquiries. Written by the server only; read by staff.
create table public.support_requests (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 120),
  email text not null check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  postcode text,
  topic text not null check (topic in ('booking', 'my_cleans', 'payments', 'operator', 'other')),
  message text not null check (char_length(message) between 5 and 4000),
  profile_id uuid references public.profiles(id) on delete set null,
  status text not null default 'open' check (status in ('open', 'resolved')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);
create index support_requests_open on public.support_requests (created_at desc) where status = 'open';
alter table public.support_requests enable row level security;
alter table public.support_requests force row level security;
revoke all on public.support_requests from anon, authenticated;
grant select, update (status, resolved_at) on public.support_requests to authenticated;
create policy "staff read" on public.support_requests for select using (public.is_staff());
create policy "staff resolve" on public.support_requests for update using (public.is_staff()) with check (public.is_staff());

insert into public.notification_templates (key, channel, category, subject, body, active)
values ('support_request', 'email', 'transactional', 'New enquiry: {{topic}}',
  'From {{name}} <{{email}}> ({{postcode}})\n\n{{message}}', true)
on conflict do nothing;
