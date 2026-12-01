begin;

insert into public.venues (id, slug, name, normalized_name, venue_type, publication_status, created_at)
select gen_random_uuid(), 'eligibility-benchmark-' || value, 'Eligibility Benchmark ' || value,
  'eligibilitybenchmark' || value, 'museum', 'draft', now() - make_interval(secs => value)
from generate_series(1, 4946) value;

insert into public.venue_eligibility_decisions (
  venue_id, source_key, external_id, identity_key, decision, reason_code, evidence,
  policy_version, manifest_checksum, decision_origin, event_key
)
select id, 'canonical', id::text, 'venue:' || id::text,
  case when row_number() over (order by id) <= 1462 then 'keep'
    when row_number() over (order by id) <= 4276 then 'review' else 'exclude' end,
  'benchmark', '{}'::jsonb, 'benchmark', repeat('b', 64), 'manifest_backfill', 'benchmark:' || id::text
from public.venues where slug like 'eligibility-benchmark-%';

insert into public.venue_eligibility_policy_activations (
  policy_version, manifest_checksum, expected_total, expected_keep, expected_review, expected_exclude, is_active, activated_at
) values ('benchmark', repeat('b', 64), 4946, 1462, 2814, 670, true, now());

\echo 'BASELINE admin_list_master_ids venues'
explain (analyze, buffers, format text)
select public.admin_list_master_ids('venues', '{"status":"unpublished"}'::jsonb, 1, 50);

\echo 'ELIGIBILITY admin_list_venue_ids keep'
explain (analyze, buffers, format text)
select public.admin_list_venue_ids('{"status":"unpublished","eligibility":"keep"}'::jsonb, 1, 50);

rollback;
