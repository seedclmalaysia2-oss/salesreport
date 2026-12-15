-- 0028_contracts_rep_access.sql
--
-- Let each salesperson work the contracts for THEIR OWN customers, while admins
-- and uploaders keep full control. Chosen by the owner (2026-12-15):
--   * a rep may create and edit DRAFT contracts for their own customers;
--   * only admins/uploaders may mark a contract FINAL (and edit a final one);
--   * a rep never sees or touches another rep's customers' contracts.
--
-- Ownership is a new sp column on sales_contracts, scoped with the same
-- current_user_visible_sps() helper (own sp + managed_sps) that gates the rest
-- of the dashboard. UI hiding is not the control - these policies are. 0024's
-- single uploader-only policy is replaced below.
--
-- Paste into Supabase Studio -> SQL editor -> Run. Idempotent; safe to run twice.

-- ============================================================
-- 1. Owner column + index
-- ============================================================
alter table public.sales_contracts
  add column if not exists sp text;

create index if not exists sales_contracts_sp_idx on public.sales_contracts (sp);

-- Backfill the owner for existing rows from the customer master: the most recent,
-- highest-spend salesperson for a customer whose name matches the contract title.
-- Groups, prospects and unmatched titles stay NULL = admin/uploader-only until a
-- privileged user re-saves them (the app then stamps the owning rep).
update public.sales_contracts c
set sp = sub.sp
from (
  select distinct on (customer) customer, sp
  from public.customers_data
  where sp is not null and btrim(sp) <> '' and sp not in ('All', '_TEAM')
  order by customer, year desc, total desc
) sub
where c.sp is null
  and lower(btrim(c.title)) = lower(btrim(sub.customer));

-- ============================================================
-- 2. sales_contracts: per-rep policies (replace the uploader-only one)
-- ============================================================
drop policy if exists sales_contracts_uploaders on public.sales_contracts;
drop policy if exists sales_contracts_read   on public.sales_contracts;
drop policy if exists sales_contracts_insert on public.sales_contracts;
drop policy if exists sales_contracts_update on public.sales_contracts;
drop policy if exists sales_contracts_delete on public.sales_contracts;

-- Read: uploaders see everything; a rep sees only contracts owned by one of
-- their visible sps. A NULL owner is visible to uploaders only.
create policy sales_contracts_read on public.sales_contracts
  for select to authenticated
  using (
    public.current_user_can_upload()
    or (sp is not null and sp = any(public.current_user_visible_sps()))
  );

-- Insert: uploaders anything; a rep only a row stamped with one of their own sps.
create policy sales_contracts_insert on public.sales_contracts
  for insert to authenticated
  with check (
    public.current_user_can_upload()
    or (sp is not null and sp = any(public.current_user_visible_sps()))
  );

-- Update: uploaders anything; a rep only their OWN rows that are still DRAFT, and
-- the result must stay a draft of theirs. This is what blocks a rep from marking
-- a contract final, and from editing one an admin has finalised.
create policy sales_contracts_update on public.sales_contracts
  for update to authenticated
  using (
    public.current_user_can_upload()
    or (sp is not null and sp = any(public.current_user_visible_sps()) and status = 'draft')
  )
  with check (
    public.current_user_can_upload()
    or (sp is not null and sp = any(public.current_user_visible_sps()) and status = 'draft')
  );

-- Delete: uploaders anything; a rep only their own DRAFT rows (a finalised
-- contract can only be removed by an admin/uploader).
create policy sales_contracts_delete on public.sales_contracts
  for delete to authenticated
  using (
    public.current_user_can_upload()
    or (sp is not null and sp = any(public.current_user_visible_sps()) and status = 'draft')
  );

-- ============================================================
-- 3. contract_templates: every signed-in user may READ the clause wording
--    (needed to build and print a contract); only uploaders may change it.
-- ============================================================
drop policy if exists contract_templates_uploaders on public.contract_templates;
drop policy if exists contract_templates_read  on public.contract_templates;
drop policy if exists contract_templates_write on public.contract_templates;

create policy contract_templates_read on public.contract_templates
  for select to authenticated
  using (auth.uid() is not null);

create policy contract_templates_write on public.contract_templates
  for all to authenticated
  using (public.current_user_can_upload())
  with check (public.current_user_can_upload());

-- Grants are unchanged from 0024 (authenticated already has table-level
-- select/insert/update/delete; these policies do the real filtering).
