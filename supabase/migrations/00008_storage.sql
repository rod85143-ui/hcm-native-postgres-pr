-- =============================================================================
-- HCM-T1: Private employee-documents storage bucket + Storage RLS.
--
-- Bucket is NOT public (public = false): reads happen only through signed
-- URLs issued by Supabase Storage. Storage policies below additionally
-- restrict object access to the file owner (first folder = employee_id) and
-- hr_admin, so even an authenticated non-owner cannot read a peer's file.
-- =============================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'employee-documents',
  'employee-documents',
  false,
  52428800,  -- 50 MB
  array['application/pdf', 'image/png', 'image/jpeg']
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Storage object names are relative to the employee-documents bucket.
-- Read: owner (<own employee_id>/...) or hr_admin.
drop policy if exists "storage_employee_docs_select_owner_or_hr" on storage.objects;
create policy "storage_employee_docs_select_owner_or_hr"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'employee-documents'
    and (
      public.is_hr_admin()
      or (storage.foldername(name))[1] = (auth.jwt() ->> 'employee_id')
    )
  );

-- Upload: owner path or hr_admin.
drop policy if exists "storage_employee_docs_insert_owner_or_hr" on storage.objects;
create policy "storage_employee_docs_insert_owner_or_hr"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'employee-documents'
    and (
      public.is_hr_admin()
      or (storage.foldername(name))[1] = (auth.jwt() ->> 'employee_id')
    )
  );

-- Update / delete: hr_admin only.
drop policy if exists "storage_employee_docs_update_hr" on storage.objects;
create policy "storage_employee_docs_update_hr"
  on storage.objects for update
  to authenticated
  using (bucket_id = 'employee-documents' and public.is_hr_admin());

drop policy if exists "storage_employee_docs_delete_hr" on storage.objects;
create policy "storage_employee_docs_delete_hr"
  on storage.objects for delete
  to authenticated
  using (bucket_id = 'employee-documents' and public.is_hr_admin());
