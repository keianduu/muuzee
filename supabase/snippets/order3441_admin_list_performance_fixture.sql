-- LOCAL-only synthetic fixture for Order 344.1 list performance benchmarks.
-- This deliberately contains no copied Production data.
begin;

insert into public.venues (
  id, slug, name, normalized_name, aliases, venue_type, publication_status,
  manual_priority_tier, address, latitude, longitude, description, opening_hours_text,
  created_at, updated_at
)
select
  overlay(overlay(md5('order3441-perf-venue-' || item) placing '4' from 13 for 1) placing '8' from 17 for 1)::uuid,
  'order3441-perf-venue-' || item,
  'Order 344.1 Performance Venue ' || item,
  'order 344.1 performance venue ' || item,
  '{}'::text[],
  case item % 3 when 0 then 'museum' when 1 then 'gallery' else 'art_space' end,
  'draft',
  case item % 4 when 0 then 'A' when 1 then 'B' when 2 then 'C' else null end,
  case when item % 5 = 0 then null else 'Synthetic address ' || item end,
  case when item % 4 = 0 then null else 35 + item::numeric / 100000 end,
  case when item % 4 = 0 then null else 139 + item::numeric / 100000 end,
  case when item % 3 = 0 then null else 'Synthetic description' end,
  case when item % 2 = 0 then null else '10:00-18:00' end,
  '2026-01-01 00:00:00+00'::timestamptz + item * interval '1 second',
  '2026-01-01 00:00:00+00'::timestamptz + item * interval '1 second'
from generate_series(1, 5000) as item
on conflict (id) do nothing;

insert into public.artists (
  id, slug, name, name_en, aliases, nationality_country_code, publication_status,
  manual_priority_tier, created_at, updated_at
)
select
  overlay(overlay(md5('order3441-perf-artist-' || item) placing '4' from 13 for 1) placing '8' from 17 for 1)::uuid,
  'order3441-perf-artist-' || item,
  'Order 344.1 Performance Artist ' || item,
  case when item % 3 = 0 then null else 'Performance Artist ' || item end,
  '{}'::text[],
  case when item % 4 = 0 then null when item % 4 = 1 then 'JP' when item % 4 = 2 then 'US' else 'FR' end,
  'draft',
  case item % 4 when 0 then 'A' when 1 then 'B' when 2 then 'C' else null end,
  '2026-01-01 00:00:00+00'::timestamptz + item * interval '1 second',
  '2026-01-01 00:00:00+00'::timestamptz + item * interval '1 second'
from generate_series(1, 5000) as item
on conflict (id) do nothing;

insert into public.works (
  id, slug, title, title_ja, publication_status, created_at, updated_at
)
select
  overlay(overlay(md5('order3441-perf-work-' || item) placing '4' from 13 for 1) placing '8' from 17 for 1)::uuid,
  'order3441-perf-work-' || item,
  'Order 344.1 Performance Work ' || item,
  'Order 344.1 Performance Work ' || item,
  'draft',
  '2026-01-01 00:00:00+00'::timestamptz + item * interval '1 second',
  '2026-01-01 00:00:00+00'::timestamptz + item * interval '1 second'
from generate_series(1, 3000) as item
on conflict (id) do nothing;

commit;

analyze public.venues;
analyze public.artists;
analyze public.works;
