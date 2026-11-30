-- 0027_covered_months.sql
--
-- Adds covered_months (0-based month indices a file has activity in) to
-- data_files so the Data tab can mark redundant duplicate uploads "safe to
-- delete" and protect the files actually in use with "Cannot delete", WITHOUT
-- re-downloading every file's rows_json (the file list is metadata-only).
-- uploadFile() fills it on upload going forward; this migration backfills the
-- existing invoice + customer files from their stored rows. Idempotent.

alter table public.data_files
  add column if not exists covered_months smallint[];

-- Invoice / Stock-Detail: months come from each line's ISO date ("YYYY-MM-DD").
update public.data_files d
set covered_months = sub.months
from (
  select id, array_agg(distinct m order by m) filter (where m between 0 and 11) as months
  from (
    select f.id,
           (substring(r->>'date' from 6 for 2))::int - 1 as m
    from public.data_files f
    cross join lateral jsonb_array_elements(f.rows_json) r
    where f.kind = 'invoice'
      and jsonb_typeof(f.rows_json) = 'array'
      and r->>'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
  ) x
  group by id
) sub
where d.id = sub.id;

-- Customer: a month is covered if any customer row has a non-zero figure in it.
update public.data_files d
set covered_months = sub.months
from (
  select id, array_agg(distinct idx order by idx) as months
  from (
    select f.id, g.idx
    from public.data_files f
    cross join lateral jsonb_array_elements(f.rows_json) r
    cross join lateral generate_series(0, 11) g(idx)
    where f.kind = 'customer'
      and jsonb_typeof(f.rows_json) = 'array'
      and jsonb_typeof(r->'months') = 'array'
      and coalesce((r->'months'->g.idx)::text::numeric, 0) <> 0
  ) x
  group by id
) sub
where d.id = sub.id;
