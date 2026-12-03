begin;

do $$
declare
  v_previous_policy constant text := '2026-12-01.2';
  v_previous_checksum constant text := '8703a05c6fe768ff343191fa78bf401f2386838a256b969ec0650414fda64416';
  v_next_policy constant text := 'synthetic-venue-transition-v10';
  v_records jsonb;
  v_manifest_content text;
  v_manifest_checksum text;
  v_relation_snapshot jsonb;
  v_result jsonb;
  v_human_venue uuid := '00000000-0000-4000-8000-000000000001'::uuid;
begin
  if exists (select 1 from public.venues) then raise exception 'Synthetic transition test requires an empty LOCAL Venue table'; end if;
  perform set_config('request.headers', jsonb_build_object('host', 'steibqgeoqcsfsafaqcv.supabase.co')::text, true);

  insert into public.venues (id, slug, name, normalized_name, country_code, publication_status)
  select ('00000000-0000-4000-8000-' || lpad(sequence::text, 12, '0'))::uuid,
    'synthetic-venue-' || sequence,
    'Synthetic Venue ' || sequence,
    'syntheticvenue' || sequence,
    'JP',
    'draft'
  from generate_series(1, 4946) sequence;

  insert into public.venue_eligibility_decisions (
    venue_id, source_key, external_id, identity_key, decision, reason_code, evidence,
    policy_version, manifest_checksum, decision_origin, event_key, is_current
  )
  select venue.id, 'canonical', venue.id::text, 'venue:' || venue.id::text,
    case when venue.id = v_human_venue then 'keep' else 'review' end,
    case when venue.id = v_human_venue then 'explicit_human_override' else 'synthetic_v2' end,
    '{}'::jsonb, v_previous_policy, v_previous_checksum,
    case when venue.id = v_human_venue then 'human_override' else 'manifest_backfill' end,
    'synthetic:v2:' || venue.id::text,
    true
  from public.venues venue;

  insert into public.venue_eligibility_policy_activations (
    policy_version, manifest_checksum, expected_total, expected_keep, expected_review, expected_exclude, is_active, activated_at
  ) values (v_previous_policy, v_previous_checksum, 4946, 1, 4945, 0, true, now());

  select jsonb_agg(jsonb_build_object(
    'venueId', venue.id::text,
    'decision', case when venue.id = '00000000-0000-4000-8000-000000004946'::uuid then 'keep' else 'review' end,
    'reasonCode', 'synthetic_transition',
    'qids', '[]'::jsonb,
    'evidenceUrls', '[]'::jsonb,
    'confidence', 'high',
    'publicationStatus', venue.publication_status,
    'relationCounts', jsonb_build_object('serviceProtection', '{}'::jsonb)
  ) order by venue.id)
  into v_records
  from public.venues venue;
  v_manifest_content := jsonb_build_object('policyVersion', v_next_policy, 'records', v_records)::text;
  v_manifest_checksum := encode(extensions.digest(convert_to(v_manifest_content, 'UTF8'), 'sha256'), 'hex');
  v_relation_snapshot := public.venue_eligibility_foreign_key_snapshot();

  begin
    perform public.preflight_venue_eligibility_manifest_transition(
      v_next_policy, v_manifest_checksum, v_manifest_content, v_records,
      jsonb_build_object('total', 4946, 'keep', 1, 'review', 4945, 'exclude', 0),
      v_relation_snapshot, 'lqinmolonctddovltujy', v_previous_policy, v_previous_checksum
    );
    raise exception 'Wrong target host unexpectedly passed';
  exception when others then
    if sqlerrm not like '%request host does not match target%' then raise; end if;
  end;

  v_result := public.preflight_venue_eligibility_manifest_transition(
    v_next_policy, v_manifest_checksum, v_manifest_content, v_records,
    jsonb_build_object('total', 4946, 'keep', 1, 'review', 4945, 'exclude', 0),
    v_relation_snapshot, 'steibqgeoqcsfsafaqcv', v_previous_policy, v_previous_checksum
  );
  if (v_result ->> 'relationSnapshotMatches')::boolean is not true then raise exception 'Synthetic preflight relation guard failed'; end if;

  v_result := public.apply_venue_eligibility_manifest_transition(
    v_next_policy, v_manifest_checksum, v_manifest_content, v_records,
    jsonb_build_object('total', 4946, 'keep', 1, 'review', 4945, 'exclude', 0),
    v_relation_snapshot, 'steibqgeoqcsfsafaqcv', v_previous_policy, v_previous_checksum
  );
  if (v_result ->> 'inserted')::integer <> 4945 then raise exception 'Synthetic transition insertion count mismatch'; end if;
  if (v_result ->> 'preservedHumanOverrides')::integer <> 1 then raise exception 'Synthetic transition did not preserve Human override'; end if;
  if not exists (
    select 1 from public.venue_eligibility_decisions
    where venue_id = v_human_venue and is_current and decision_origin = 'human_override' and decision = 'keep'
  ) then raise exception 'Synthetic transition replaced Human override'; end if;
  if not exists (
    select 1 from public.venue_eligibility_policy_activations
    where policy_version = v_next_policy and manifest_checksum = v_manifest_checksum and is_active
  ) then raise exception 'Synthetic transition did not activate successor'; end if;

  v_result := public.rollback_venue_eligibility_policy_transition(
    v_previous_policy, v_previous_checksum, 'steibqgeoqcsfsafaqcv'
  );
  if (v_result ->> 'restored')::integer <> 4945 then raise exception 'Synthetic rollback restoration count mismatch'; end if;
  if (v_result ->> 'preservedHumanOverrides')::integer <> 1 then raise exception 'Synthetic rollback did not preserve Human override'; end if;
  if not exists (
    select 1 from public.venue_eligibility_policy_activations
    where policy_version = v_previous_policy and manifest_checksum = v_previous_checksum and is_active
  ) then raise exception 'Synthetic rollback did not reactivate v2'; end if;
  if (select count(*) from public.venue_eligibility_decisions where is_current) <> 4946 then raise exception 'Synthetic rollback current decision count mismatch'; end if;
end;
$$;

rollback;
