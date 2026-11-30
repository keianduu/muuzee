-- LOCAL-only supporting-identity query benchmark for Order 344 Phase A.2.
-- Temporary tables mirror the relevant Work/Artist/Holding shape and indexes.
-- No canonical data is changed.

\timing on

create temp table benchmark_works (
  id uuid primary key,
  sequence_number integer not null,
  title text not null,
  title_ja text,
  title_en text,
  title_original text,
  year_text text,
  created_year_from integer,
  created_year_to integer
);
create temp table benchmark_work_artists (
  work_id uuid not null,
  artist_id uuid not null,
  primary key (work_id, artist_id)
);
create index benchmark_work_artists_artist_idx on benchmark_work_artists (artist_id);
create temp table benchmark_holdings (
  work_id uuid not null,
  venue_id uuid not null,
  primary key (work_id, venue_id)
);
create index benchmark_holdings_venue_idx on benchmark_holdings (venue_id);

create or replace function pg_temp.insert_work_benchmark_rows(p_start integer, p_end integer)
returns void
language plpgsql
as $$
begin
  insert into benchmark_works
    (id, sequence_number, title, title_ja, title_en, year_text, created_year_from, created_year_to)
  select
    md5('benchmark-work-' || i)::uuid,
    i,
    'Benchmark Work ' || i,
    '作品 ' || i,
    'Benchmark Work ' || i,
    (1800 + i % 225)::text,
    1800 + i % 225,
    1800 + i % 225
  from generate_series(p_start, p_end) i;

  insert into benchmark_work_artists (work_id, artist_id)
  select
    md5('benchmark-work-' || i)::uuid,
    md5('benchmark-artist-' || (i % 5000))::uuid
  from generate_series(p_start, p_end) i;

  insert into benchmark_holdings (work_id, venue_id)
  select
    md5('benchmark-work-' || i)::uuid,
    md5('benchmark-venue-' || (i % 100))::uuid
  from generate_series(p_start, p_end) i;
end;
$$;

select pg_temp.insert_work_benchmark_rows(1, 50000);
analyze benchmark_works;
analyze benchmark_work_artists;
analyze benchmark_holdings;

\echo 'WORK_IDENTITY_BENCHMARK_50000'
explain (analyze, buffers, timing)
select distinct w.id
from benchmark_works w
join benchmark_work_artists wa
  on wa.work_id = w.id
 and wa.artist_id = md5('benchmark-artist-1')::uuid
join benchmark_holdings ch
  on ch.work_id = w.id
 and ch.venue_id = md5('benchmark-venue-1')::uuid
where exists (
  select 1
  from unnest(array['Benchmark Work 1', '作品 1', 'Benchmark Work 1', null::text]) candidate_title
  cross join unnest(array[w.title, w.title_ja, w.title_en, w.title_original]) work_title
  where nullif(public.normalize_work_identity(candidate_title), '') is not null
    and public.normalize_work_identity(candidate_title) = public.normalize_work_identity(work_title)
);

select pg_temp.insert_work_benchmark_rows(50001, 100000);
analyze benchmark_works;
analyze benchmark_work_artists;
analyze benchmark_holdings;

\echo 'WORK_IDENTITY_BENCHMARK_100000'
explain (analyze, buffers, timing)
select distinct w.id
from benchmark_works w
join benchmark_work_artists wa
  on wa.work_id = w.id
 and wa.artist_id = md5('benchmark-artist-1')::uuid
join benchmark_holdings ch
  on ch.work_id = w.id
 and ch.venue_id = md5('benchmark-venue-1')::uuid
where exists (
  select 1
  from unnest(array['Benchmark Work 1', '作品 1', 'Benchmark Work 1', null::text]) candidate_title
  cross join unnest(array[w.title, w.title_ja, w.title_en, w.title_original]) work_title
  where nullif(public.normalize_work_identity(candidate_title), '') is not null
    and public.normalize_work_identity(candidate_title) = public.normalize_work_identity(work_title)
);
