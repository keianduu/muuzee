#!/bin/sh
set -eu

container="${MUUZEE_DB_CONTAINER:-supabase_db_muuzee}"
case "$container" in
  *muuzee*) ;;
  *)
    echo "Refusing non-LOCAL database container: $container" >&2
    exit 1
    ;;
esac

tmp_dir="$(mktemp -d)"
cleanup_fixture() {
  docker exec -i "$container" psql -v ON_ERROR_STOP=1 -U postgres -d postgres >/dev/null <<'SQL'
begin;
delete from public.work_import_candidates where id in (
  '344a2000-0000-4000-8000-000000000001',
  '344a2000-0000-4000-8000-000000000002'
);
delete from public.work_field_sources where work_id in (
  select id from public.works where title = 'Order 344 A2 Concurrency Fixture'
);
delete from public.collection_holdings where work_id in (
  select id from public.works where title = 'Order 344 A2 Concurrency Fixture'
);
delete from public.work_artists where work_id in (
  select id from public.works where title = 'Order 344 A2 Concurrency Fixture'
);
delete from public.source_records where external_id in (
  'order344-a2-concurrency-apj',
  'order344-a2-concurrency-tomuco'
);
delete from public.works where title = 'Order 344 A2 Concurrency Fixture';
delete from public.artists where id = '344a2000-0000-4000-8000-000000000003';
delete from public.venues where id = '344a2000-0000-4000-8000-000000000004';
commit;
SQL
}
cleanup() {
  cleanup_fixture
  rm -rf "$tmp_dir"
}
trap cleanup EXIT INT TERM

cleanup_fixture

docker exec -i "$container" psql -v ON_ERROR_STOP=1 -U postgres -d postgres >/dev/null <<'SQL'
begin;
insert into public.artists (id, slug, name)
values ('344a2000-0000-4000-8000-000000000003', 'order344-a2-concurrency-artist', 'Order 344 A2 Concurrency Artist');
insert into public.venues (id, slug, name, normalized_name)
values ('344a2000-0000-4000-8000-000000000004', 'order344-a2-concurrency-venue', 'Order 344 A2 Concurrency Venue', 'order344a2concurrencyvenue');

insert into public.source_records (data_source_id, external_id, source_url, raw_payload, checksum)
select id, 'order344-a2-concurrency-apj', 'https://example.invalid/apj', '{}'::jsonb, 'fixture'
from public.data_sources where key = 'apj_shuzo';
insert into public.source_records (data_source_id, external_id, source_url, raw_payload, checksum)
select id, 'order344-a2-concurrency-tomuco', 'https://example.invalid/tomuco', '{}'::jsonb, 'fixture'
from public.data_sources where key = 'tomuco';

insert into public.work_import_candidates
  (id, artist_id, data_source_id, external_id, source_url, title, title_en,
   year_text, created_year_from, created_year_to, matched_venue_id, holding_type, raw_payload)
select
  '344a2000-0000-4000-8000-000000000001',
  '344a2000-0000-4000-8000-000000000003',
  id,
  'order344-a2-concurrency-apj',
  'https://example.invalid/apj',
  'Order 344 A2 Concurrency Fixture',
  'Order 344 A2 Concurrency Fixture',
  '1950', 1950, 1950,
  '344a2000-0000-4000-8000-000000000004',
  'collection',
  '{}'::jsonb
from public.data_sources where key = 'apj_shuzo';
insert into public.work_import_candidates
  (id, artist_id, data_source_id, external_id, source_url, title, title_en,
   year_text, created_year_from, created_year_to, matched_venue_id, holding_type, raw_payload)
select
  '344a2000-0000-4000-8000-000000000002',
  '344a2000-0000-4000-8000-000000000003',
  id,
  'order344-a2-concurrency-tomuco',
  'https://example.invalid/tomuco',
  'Order 344 A2 Concurrency Fixture',
  'Order 344 A2 Concurrency Fixture',
  '1950', 1950, 1950,
  '344a2000-0000-4000-8000-000000000004',
  'collection',
  '{}'::jsonb
from public.data_sources where key = 'tomuco';
commit;
SQL

docker exec "$container" psql -v ON_ERROR_STOP=1 -U postgres -d postgres -Atc \
  "select public.adopt_work_candidate('344a2000-0000-4000-8000-000000000001');" \
  >"$tmp_dir/first.out" 2>"$tmp_dir/first.err" &
first_pid=$!
docker exec "$container" psql -v ON_ERROR_STOP=1 -U postgres -d postgres -Atc \
  "select public.adopt_work_candidate('344a2000-0000-4000-8000-000000000002');" \
  >"$tmp_dir/second.out" 2>"$tmp_dir/second.err" &
second_pid=$!

wait "$first_pid"
wait "$second_pid"

result="$(docker exec "$container" psql -v ON_ERROR_STOP=1 -U postgres -d postgres -Atc "
select concat_ws('|',
  count(distinct matched_work_id),
  count(*) filter (where match_status = 'imported'),
  (select count(*) from public.works where title = 'Order 344 A2 Concurrency Fixture')
)
from public.work_import_candidates
where id in (
  '344a2000-0000-4000-8000-000000000001',
  '344a2000-0000-4000-8000-000000000002'
);")"

if [ "$result" != "1|1|1" ]; then
  echo "Work identity concurrency fixture failed: $result" >&2
  exit 1
fi

ambiguous="$(docker exec "$container" psql -v ON_ERROR_STOP=1 -U postgres -d postgres -Atc "
select count(*) from public.work_import_candidates
where id in (
  '344a2000-0000-4000-8000-000000000001',
  '344a2000-0000-4000-8000-000000000002'
) and match_status = 'ambiguous';")"
if [ "$ambiguous" != "1" ]; then
  echo "Work cross-source review isolation failed: ambiguous=$ambiguous" >&2
  exit 1
fi

echo "Order 344 Work identity concurrency fixture PASS (distinct_work=1 imported=1 ambiguous=1 work_rows=1)"
