\set ON_ERROR_STOP on

begin;

\if :setup_policy
update public.venue_eligibility_policy_activations
set is_active = false, activated_at = null
where is_active;

insert into public.venue_eligibility_policy_activations (
  policy_version, manifest_checksum, expected_total, expected_keep,
  expected_review, expected_exclude, is_active, activated_at
) values (
  '2026-12-03.10', 'a2ccf2b315504a0ca392ea142eebb2124f8ced100aa835eae49ab3b6bd31083a',
  4946, 569, 3778, 599, true, now()
)
on conflict (policy_version) do update set
  manifest_checksum = excluded.manifest_checksum,
  expected_total = excluded.expected_total,
  expected_keep = excluded.expected_keep,
  expected_review = excluded.expected_review,
  expected_exclude = excluded.expected_exclude,
  is_active = true,
  activated_at = now();
\endif

do $$
declare
  v_source_id uuid;
  v_new jsonb;
  v_review jsonb;
  v_new_id uuid;
  v_review_id uuid;
  v_policy constant text := '2026-12-03.10';
  v_checksum constant text := 'a2ccf2b315504a0ca392ea142eebb2124f8ced100aa835eae49ab3b6bd31083a';
begin
  if (select count(*) from public.venue_eligibility_policy_activations
      where is_active and activated_at is not null
        and policy_version = v_policy and manifest_checksum = v_checksum) <> 1 then
    raise exception 'Order 344.25 canary requires exact active Venue v10 policy';
  end if;

  select id into strict v_source_id from public.data_sources where key = 'official_website';

  v_new := public.create_venue_with_eligibility(
    jsonb_build_object(
      'slug', 'order34425-canary-new-draft',
      'name', 'Order 344.25 Canary New Draft',
      'name_en', 'Order 344.25 Canary New Draft',
      'venue_type', 'gallery',
      'country_code', 'JP',
      'region', '東京都',
      'prefecture', '東京都',
      'city', 'テスト区',
      'postal_code', '000-0000',
      'address', '東京都テスト区1-1-1',
      'normalized_name', 'order 344.25 canary new draft',
      'normalized_address', '東京都テスト区1-1-1',
      'official_url', 'https://example.invalid/order34425/canary/new',
      'publication_status', 'draft',
      'is_active', true
    ),
    'official_website', 'order34425:canary:new',
    'human_approved_basic_acquisition',
    jsonb_build_object('order', '344.25', 'canary', true),
    v_policy, v_checksum, 'manual_admin_creation',
    'order34425:canary:create:new'
  );
  v_new_id := (v_new ->> 'id')::uuid;

  insert into public.source_records (
    data_source_id, external_id, venue_id, source_url, raw_payload, checksum
  ) values (
    v_source_id, 'order34425:canary:new', v_new_id,
    'https://example.invalid/order34425/canary/new',
    jsonb_build_object('order', '344.25', 'canary', true),
    encode(digest('order34425-canary-new', 'sha256'), 'hex')
  );

  insert into public.venue_field_sources (
    venue_id, field_name, source, source_url, source_record_id,
    value_snapshot, generated_by_ai, review_status, is_current
  ) select
    v_new_id, 'name', 'official_website', source_url, id,
    to_jsonb('Order 344.25 Canary New Draft'::text), false, 'applied', true
  from public.source_records
  where data_source_id = v_source_id and external_id = 'order34425:canary:new';

  if not exists (select 1 from public.venues where id = v_new_id and publication_status = 'draft')
    or not exists (select 1 from public.venue_eligibility_decisions where venue_id = v_new_id and is_current and decision = 'keep')
    or not exists (select 1 from public.source_records where venue_id = v_new_id and external_id = 'order34425:canary:new')
    or not exists (select 1 from public.venue_field_sources where venue_id = v_new_id and field_name = 'name' and is_current)
  then raise exception 'New Draft canary postcondition failed'; end if;

  v_review := public.create_venue_with_eligibility(
    jsonb_build_object(
      'slug', 'order34425-canary-review-promotion',
      'name', 'Order 344.25 Canary Review Promotion',
      'name_en', 'Order 344.25 Canary Review Promotion',
      'venue_type', 'museum',
      'country_code', 'JP',
      'region', '東京都',
      'prefecture', '東京都',
      'city', 'テスト区',
      'postal_code', '000-0000',
      'address', '東京都テスト区2-2-2',
      'normalized_name', 'order 344.25 canary review promotion',
      'normalized_address', '東京都テスト区2-2-2',
      'official_url', 'https://example.invalid/order34425/canary/review',
      'publication_status', 'draft',
      'is_active', true
    ),
    'official_website', 'order34425:canary:review',
    'human_approved_basic_acquisition',
    jsonb_build_object('order', '344.25', 'canary', true),
    v_policy, v_checksum, 'manual_admin_creation',
    'order34425:canary:create:review'
  );
  v_review_id := (v_review ->> 'id')::uuid;

  perform public.record_venue_eligibility_decision(
    v_review_id, 'official_website', 'order34425:canary:review',
    'review', 'canary_review_boundary', jsonb_build_object('order', '344.25', 'canary', true),
    v_policy, v_checksum, 'automatic_gate', 'order34425:canary:review:state'
  );
  if not exists (select 1 from public.venue_eligibility_decisions where venue_id = v_review_id and is_current and decision = 'review')
  then raise exception 'Review canary setup failed'; end if;

  perform public.record_venue_eligibility_decision(
    v_review_id, 'official_website', 'order34425:canary:review',
    'keep', 'human_verified_active_art_museum', jsonb_build_object('order', '344.25', 'canary', true),
    v_policy, v_checksum, 'human_override', 'order34425:canary:promote:review'
  );
  if not exists (select 1 from public.venue_eligibility_decisions where venue_id = v_review_id and is_current and decision = 'keep'
    and decision_origin = 'human_override')
  then raise exception 'Review promotion canary postcondition failed'; end if;

  raise notice 'Order 344.25 canary PASS: new Draft %, Review promotion %, transaction will roll back', v_new_id, v_review_id;
end;
$$;

rollback;
