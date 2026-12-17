-- 0029_master_list_readable.sql
--
-- Let the sales team open the Customer Analysis tab, not just admins/uploaders.
--
-- Customer Analysis reads the customer master list ("Customer Data <year>.xlsx")
-- straight from data_files where kind = 'master' (CustomerAnalysisTab.jsx).
-- data_files is otherwise admin/uploader-only (0008, 0022), so every salesperson
-- got no rows and saw "The customer list isn't loaded yet" even though the list
-- was uploaded on 2026-11-22. 0026 said to "set it to Everyone on the Data tab",
-- but no such switch exists: the visibility column is not read by any policy.
--
-- Same pattern as 0016 (the Product Group file): an additive SELECT policy for
-- the parsed rows only. The storage-bucket bytes stay admin/uploader-only, so a
-- rep can read the parsed list but cannot download the workbook itself.
--
-- Unlike 0016 this follows can_view_all: the list names every account with its
-- salesman, so a rep an admin set to "Own only" keeps seeing the empty state.
--
-- Run once in Supabase Studio → SQL editor. Idempotent.

drop policy if exists data_files_master_read on public.data_files;
create policy data_files_master_read on public.data_files
  for select
  to authenticated
  using (
    auth.uid() is not null
    and kind = 'master'
    and deleted_at is null
    and public.current_user_can_view_all()
  );

-- Check: should list data_files_master_read next to data_files_group_read.
select policyname, cmd, roles from pg_policies
 where schemaname = 'public' and tablename = 'data_files'
 order by policyname;
