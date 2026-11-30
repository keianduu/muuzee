-- LOCAL-only text-data storage estimate for Order 344 Phase A.2.
-- Uses temporary tables and synthetic rows; no canonical data is changed.
-- Run with psql. Override sample_size with: -v sample_size=20000

\if :{?sample_size}
\else
\set sample_size 10000
\endif

create temp table estimate_works (like public.works including all);
create temp table estimate_candidates (like public.work_import_candidates including all);
create temp table estimate_sources (like public.source_records including all);
create temp table estimate_artists (like public.work_artists including all);
create temp table estimate_holdings (like public.collection_holdings including all);
create temp table estimate_provenance (like public.work_field_sources including all);

insert into estimate_works
  (id, slug, title, title_ja, title_en, year_text, created_year_from, created_year_to, medium, dimensions)
select
  md5('work-' || i)::uuid,
  'estimate-work-' || i,
  'Synthetic Work ' || i,
  '作品 ' || i,
  'Synthetic Work ' || i,
  (1900 + i % 125)::text,
  1900 + i % 125,
  1900 + i % 125,
  'oil on canvas',
  '100 × 80 cm'
from generate_series(1, :sample_size) i;

insert into estimate_sources
  (id, data_source_id, external_id, source_url, raw_payload, checksum, work_id)
select
  md5('source-' || i)::uuid,
  '00000000-0000-4000-8000-000000000001'::uuid,
  'source-work-' || i,
  'https://example.invalid/works/' || i,
  jsonb_build_object(
    'title', 'Synthetic Work ' || i,
    'artist', 'Synthetic Artist ' || (i % 5000),
    'venue', 'Synthetic Museum',
    'year', 1900 + i % 125,
    'medium', 'oil on canvas',
    'sourceNote', repeat('x', 512)
  ),
  md5(i::text),
  md5('work-' || i)::uuid
from generate_series(1, :sample_size) i;

insert into estimate_candidates
  (id, artist_id, data_source_id, external_id, source_url, title, title_ja, title_en,
   year_text, created_year_from, created_year_to, source_artist_name, source_venue_name,
   matched_venue_id, holding_type, representative_reason, match_status, matched_work_id, raw_payload)
select
  md5('candidate-' || i)::uuid,
  md5('artist-' || (i % 5000))::uuid,
  '00000000-0000-4000-8000-000000000001'::uuid,
  'source-work-' || i,
  'https://example.invalid/works/' || i,
  'Synthetic Work ' || i,
  '作品 ' || i,
  'Synthetic Work ' || i,
  (1900 + i % 125)::text,
  1900 + i % 125,
  1900 + i % 125,
  'Synthetic Artist ' || (i % 5000),
  'Synthetic Museum',
  '00000000-0000-4000-8000-000000000002'::uuid,
  'collection',
  'Collection evidence only; representative status unknown',
  'imported',
  md5('work-' || i)::uuid,
  jsonb_build_object('externalId', 'source-work-' || i, 'padding', repeat('x', 512))
from generate_series(1, :sample_size) i;

insert into estimate_artists
  (id, work_id, artist_id, role, sort_order, source, source_url, source_record_id, verified_at)
select
  md5('relation-artist-' || i)::uuid,
  md5('work-' || i)::uuid,
  md5('artist-' || (i % 5000))::uuid,
  'artist', 1, 'synthetic', 'https://example.invalid/works/' || i,
  md5('source-' || i)::uuid, now()
from generate_series(1, :sample_size) i;

insert into estimate_holdings
  (id, venue_id, work_id, holding_type, source_url, verified_at, source, source_record_id)
select
  md5('relation-holding-' || i)::uuid,
  '00000000-0000-4000-8000-000000000002'::uuid,
  md5('work-' || i)::uuid,
  'collection', 'https://example.invalid/works/' || i, now(), 'synthetic',
  md5('source-' || i)::uuid
from generate_series(1, :sample_size) i;

insert into estimate_provenance
  (id, work_id, field_name, source, source_url, source_record_id, value_snapshot, review_status, is_current)
select
  md5('provenance-' || i || '-' || field_name)::uuid,
  md5('work-' || i)::uuid,
  field_name,
  'synthetic',
  'https://example.invalid/works/' || i,
  md5('source-' || i)::uuid,
  to_jsonb(value),
  'applied',
  true
from generate_series(1, :sample_size) i
cross join lateral (values
  ('title_ja', '作品 ' || i),
  ('title_en', 'Synthetic Work ' || i),
  ('year_text', (1900 + i % 125)::text),
  ('medium', 'oil on canvas')
) fields(field_name, value);

with sizes as (
  select 'works' as component, pg_total_relation_size('pg_temp.estimate_works') as bytes
  union all select 'candidates', pg_total_relation_size('pg_temp.estimate_candidates')
  union all select 'source_records', pg_total_relation_size('pg_temp.estimate_sources')
  union all select 'work_artists', pg_total_relation_size('pg_temp.estimate_artists')
  union all select 'collection_holdings', pg_total_relation_size('pg_temp.estimate_holdings')
  union all select 'field_provenance_x4', pg_total_relation_size('pg_temp.estimate_provenance')
), totals as (
  select sum(bytes) as bytes from sizes
)
select component, bytes, round(bytes::numeric / :sample_size, 2) as bytes_per_work
from sizes
union all
select 'total', bytes, round(bytes::numeric / :sample_size, 2)
from totals
order by component;
