-- Private storage buckets. Objects are only ever shown through short-lived
-- signed URLs created on the server.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('job-proofs', 'job-proofs', false, 8 * 1024 * 1024, array['image/jpeg', 'image/png', 'image/webp']),
  ('operator-documents', 'operator-documents', false, 10 * 1024 * 1024, array['image/jpeg', 'image/png', 'application/pdf']),
  ('property-photos', 'property-photos', false, 8 * 1024 * 1024, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

-- job-proofs/<job_id>/<file>: the assigned operator may upload; the assigned
-- operator, the job's customer and staff may read.
create policy "proof upload by assigned operator" on storage.objects for insert to authenticated
with check (
  bucket_id = 'job-proofs' and exists (
    select 1 from public.jobs j
    where j.id::text = (storage.foldername(name))[1] and j.operator_id = auth.uid()
      and j.status in ('scheduled', 'in_progress')));

create policy "proof read" on storage.objects for select to authenticated
using (
  bucket_id = 'job-proofs' and (public.is_staff() or exists (
    select 1 from public.jobs j where j.id::text = (storage.foldername(name))[1]
      and (j.operator_id = auth.uid() or j.customer_id = auth.uid()))));

-- operator-documents/<operator_id>/<file>
create policy "operator doc upload" on storage.objects for insert to authenticated
with check (bucket_id = 'operator-documents' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "operator doc read" on storage.objects for select to authenticated
using (bucket_id = 'operator-documents' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));

-- property-photos/<property_id>/<file>
create policy "property photo upload" on storage.objects for insert to authenticated
with check (bucket_id = 'property-photos' and exists (
  select 1 from public.properties p where p.id::text = (storage.foldername(name))[1] and p.customer_id = auth.uid()));
create policy "property photo read" on storage.objects for select to authenticated
using (bucket_id = 'property-photos' and (public.is_staff()
  or public.operator_can_see_property(((storage.foldername(name))[1])::uuid)
  or exists (select 1 from public.properties p where p.id::text = (storage.foldername(name))[1] and p.customer_id = auth.uid())));
