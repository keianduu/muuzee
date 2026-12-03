-- Generic, fail-closed Venue eligibility policy transition after the v2 bootstrap.
-- This migration prepares rollout only; it does not activate a policy by itself.

create or replace function public.preflight_venue_eligibility_manifest_transition(
  p_policy_version text,
  p_manifest_checksum text,
  p_manifest_content text,
  p_records jsonb,
  p_expected_counts jsonb,
  p_relation_snapshot jsonb,
  p_expected_target text,
  p_previous_policy_version text,
  p_previous_manifest_checksum text
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_request_host text;
  v_live_relation_snapshot jsonb;
  v_live_total integer;
  v_manual_overrides integer;
  v_active public.venue_eligibility_policy_activations%rowtype;
begin
  if p_expected_target not in ('steibqgeoqcsfsafaqcv', 'lqinmolonctddovltujy') then raise exception 'Wrong Venue eligibility target'; end if;
  v_request_host := split_part(coalesce(current_setting('request.headers', true)::jsonb ->> 'host', ''), ':', 1);
  if v_request_host <> p_expected_target || '.supabase.co' then raise exception 'Venue eligibility request host does not match target'; end if;
  if coalesce(p_policy_version, '') = '' or p_policy_version = p_previous_policy_version then raise exception 'Venue eligibility transition policy is invalid'; end if;
  if p_manifest_checksum !~ '^[0-9a-f]{64}$' or p_previous_manifest_checksum !~ '^[0-9a-f]{64}$' then raise exception 'Invalid Venue eligibility checksum'; end if;
  if encode(extensions.digest(convert_to(p_manifest_content, 'UTF8'), 'sha256'), 'hex') <> p_manifest_checksum then raise exception 'Venue eligibility manifest content checksum mismatch'; end if;
  if p_manifest_content::jsonb is distinct from jsonb_build_object('policyVersion', p_policy_version, 'records', p_records) then raise exception 'Venue eligibility manifest payload mismatch'; end if;
  if jsonb_typeof(p_records) <> 'array' or jsonb_array_length(p_records) <> 4946 then raise exception 'Venue eligibility manifest count mismatch'; end if;
  if jsonb_typeof(p_expected_counts) <> 'object'
    or (p_expected_counts ->> 'total')::integer <> 4946
    or (p_expected_counts ->> 'keep')::integer + (p_expected_counts ->> 'review')::integer + (p_expected_counts ->> 'exclude')::integer <> 4946
  then raise exception 'Venue eligibility expected partition is invalid'; end if;
  if (select count(*) from jsonb_array_elements(p_records) item where item ->> 'decision' = 'keep') <> (p_expected_counts ->> 'keep')::integer
    or (select count(*) from jsonb_array_elements(p_records) item where item ->> 'decision' = 'review') <> (p_expected_counts ->> 'review')::integer
    or (select count(*) from jsonb_array_elements(p_records) item where item ->> 'decision' = 'exclude') <> (p_expected_counts ->> 'exclude')::integer
  then raise exception 'Venue eligibility partition mismatch'; end if;
  if (select count(*) from jsonb_array_elements(p_records)) <> (select count(distinct item ->> 'venueId') from jsonb_array_elements(p_records) item) then raise exception 'Duplicate Venue eligibility Canonical'; end if;

  select * into v_active from public.venue_eligibility_policy_activations where is_active and activated_at is not null;
  if v_active.policy_version is distinct from p_previous_policy_version or v_active.manifest_checksum is distinct from p_previous_manifest_checksum then raise exception 'Active Venue eligibility policy changed before transition'; end if;

  if jsonb_typeof(p_relation_snapshot) <> 'object' then raise exception 'Venue relation snapshot is invalid'; end if;
  v_live_relation_snapshot := public.venue_eligibility_foreign_key_snapshot();
  if p_relation_snapshot is distinct from v_live_relation_snapshot then raise exception 'Venue relation state changed after audit'; end if;

  select count(*) into v_live_total from public.venues where merged_into_venue_id is null;
  if v_live_total <> 4946 then raise exception 'Venue Canonical set changed after audit'; end if;
  if exists (
    (select id::text from public.venues where merged_into_venue_id is null except select item ->> 'venueId' from jsonb_array_elements(p_records) item)
    union all
    (select item ->> 'venueId' from jsonb_array_elements(p_records) item except select id::text from public.venues where merged_into_venue_id is null)
  ) then raise exception 'Venue eligibility identity set mismatch'; end if;
  if exists (
    select 1 from jsonb_array_elements(p_records) item
    cross join lateral jsonb_each_text(coalesce(item #> '{relationCounts,serviceProtection}', '{}'::jsonb)) relation_count
    where item ->> 'decision' = 'exclude' and relation_count.value::integer > 0
  ) then raise exception 'Excluded Venue has a service-protection relation'; end if;
  if exists (
    select 1 from jsonb_array_elements(p_records) item
    join public.venues venue on venue.id = (item ->> 'venueId')::uuid
    where coalesce(venue.publication_status, '') is distinct from coalesce(item ->> 'publicationStatus', '')
  ) then raise exception 'Venue publication state changed after audit'; end if;
  if exists (
    select 1 from jsonb_array_elements(p_records) item
    cross join lateral jsonb_array_elements_text(coalesce(item -> 'qids', '[]'::jsonb)) qid(value)
    join public.data_sources source on source.key = 'wikidata'
    left join public.source_records record on record.data_source_id = source.id and record.external_id = qid.value
    where record.id is null or record.venue_id is distinct from (item ->> 'venueId')::uuid
  ) then raise exception 'Venue source identity ownership changed after audit'; end if;
  select count(*) into v_manual_overrides from public.venue_eligibility_decisions where is_current and decision_origin = 'human_override';
  return jsonb_build_object(
    'target', p_expected_target,
    'policyVersion', p_policy_version,
    'manifestChecksum', p_manifest_checksum,
    'previousPolicyVersion', p_previous_policy_version,
    'canonicalTotal', v_live_total,
    'protectedForeignKeyCount', (select count(*) from jsonb_object_keys(v_live_relation_snapshot)),
    'manualOverrides', v_manual_overrides,
    'relationSnapshotMatches', true,
    'publicationMatches', true,
    'ownershipMatches', true,
    'excludeWithServiceProtection', 0
  );
end;
$$;

create or replace function public.apply_venue_eligibility_manifest_transition(
  p_policy_version text,
  p_manifest_checksum text,
  p_manifest_content text,
  p_records jsonb,
  p_expected_counts jsonb,
  p_relation_snapshot jsonb,
  p_expected_target text,
  p_previous_policy_version text,
  p_previous_manifest_checksum text,
  p_effective_at timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_inserted integer := 0;
  v_overrides integer := 0;
  v_current_counts jsonb;
  v_fk record;
  v_preflight jsonb;
begin
  lock table public.venues in share mode;
  lock table public.data_sources, public.source_records in share mode;
  lock table public.venue_eligibility_decisions, public.venue_eligibility_policy_activations in share row exclusive mode;
  for v_fk in
    select distinct child_ns.nspname schema_name, child.relname table_name
    from pg_constraint constraint_row
    join pg_class child on child.oid = constraint_row.conrelid
    join pg_namespace child_ns on child_ns.oid = child.relnamespace
    join pg_class parent on parent.oid = constraint_row.confrelid
    where constraint_row.contype = 'f' and child_ns.nspname = 'public' and parent.relname = 'venues' and child.relname <> 'venue_eligibility_decisions'
    order by child.relname
  loop
    execute format('lock table %I.%I in share mode', v_fk.schema_name, v_fk.table_name);
  end loop;

  v_preflight := public.preflight_venue_eligibility_manifest_transition(
    p_policy_version, p_manifest_checksum, p_manifest_content, p_records, p_expected_counts,
    p_relation_snapshot, p_expected_target, p_previous_policy_version, p_previous_manifest_checksum
  );
  select count(*) into v_overrides from public.venue_eligibility_decisions where is_current and decision_origin = 'human_override';

  with manifest_rows as materialized (
    select (item ->> 'venueId')::uuid venue_id, item ->> 'decision' decision,
      'manifest:' || p_manifest_checksum || ':' || (item ->> 'venueId') event_key
    from jsonb_array_elements(p_records) item
  )
  update public.venue_eligibility_decisions decision set is_current = false
  from manifest_rows manifest
  where decision.venue_id = manifest.venue_id
    and decision.is_current
    and decision.decision_origin <> 'human_override'
    and not exists (
      select 1 from public.venue_eligibility_decisions prior_event
      where prior_event.event_key = manifest.event_key
    );

  with manifest_rows as materialized (
    select (item ->> 'venueId')::uuid venue_id, item ->> 'decision' decision,
      coalesce(item ->> 'reasonCode', 'manifest_transition') reason_code,
      coalesce(item -> 'qids', '[]'::jsonb) qids,
      coalesce(item -> 'evidenceUrls', '[]'::jsonb) evidence_urls,
      item ->> 'confidence' confidence,
      (select min(qid.value) from jsonb_array_elements_text(coalesce(item -> 'qids', '[]'::jsonb)) qid(value)) first_qid,
      'manifest:' || p_manifest_checksum || ':' || (item ->> 'venueId') event_key
    from jsonb_array_elements(p_records) item
  ), eligible as materialized (
    select manifest.*, (
      select prior.id
      from public.venue_eligibility_decisions prior
      where prior.venue_id = manifest.venue_id
        and not prior.is_current
        and prior.decision_origin <> 'human_override'
      order by prior.effective_at desc, prior.created_at desc, prior.id desc
      limit 1
    ) supersedes_decision_id
    from manifest_rows manifest
    where not exists (
        select 1 from public.venue_eligibility_decisions current_override
        where current_override.venue_id = manifest.venue_id
          and current_override.is_current
          and current_override.decision_origin = 'human_override'
      )
      and not exists (
        select 1 from public.venue_eligibility_decisions prior_event
        where prior_event.event_key = manifest.event_key
      )
  )
  insert into public.venue_eligibility_decisions (
    venue_id, source_key, external_id, identity_key, decision, reason_code, evidence,
    policy_version, manifest_checksum, decision_origin, event_key, supersedes_decision_id,
    effective_at, is_current, created_by
  )
  select eligible.venue_id, case when eligible.first_qid is null then 'canonical' else 'wikidata' end,
    coalesce(eligible.first_qid, eligible.venue_id::text), 'venue:' || eligible.venue_id::text,
    eligible.decision, eligible.reason_code,
    jsonb_build_object('qids', eligible.qids, 'evidenceUrls', eligible.evidence_urls, 'confidence', eligible.confidence),
    p_policy_version, p_manifest_checksum, 'manifest_backfill', eligible.event_key,
    eligible.supersedes_decision_id, coalesce(p_effective_at, now()), true, null
  from eligible;
  get diagnostics v_inserted = row_count;

  if (select count(*) from public.venue_eligibility_decisions where is_current and venue_id is not null) <> 4946 then raise exception 'Venue eligibility effective decision count mismatch'; end if;
  if p_relation_snapshot is distinct from public.venue_eligibility_foreign_key_snapshot() then raise exception 'Venue relation state changed during eligibility activation'; end if;
  select jsonb_build_object('total', count(*), 'keep', count(*) filter (where decision = 'keep'), 'review', count(*) filter (where decision = 'review'), 'exclude', count(*) filter (where decision = 'exclude'))
  into v_current_counts from public.venue_eligibility_decisions where is_current and venue_id is not null;

  update public.venue_eligibility_policy_activations set is_active = false, activated_at = null where is_active;
  insert into public.venue_eligibility_policy_activations (
    policy_version, manifest_checksum, expected_total, expected_keep, expected_review, expected_exclude, is_active, activated_at
  ) values (
    p_policy_version, p_manifest_checksum, 4946, (p_expected_counts ->> 'keep')::integer,
    (p_expected_counts ->> 'review')::integer, (p_expected_counts ->> 'exclude')::integer, true, coalesce(p_effective_at, now())
  ) on conflict (policy_version) do update set manifest_checksum = excluded.manifest_checksum,
    expected_total = excluded.expected_total, expected_keep = excluded.expected_keep,
    expected_review = excluded.expected_review, expected_exclude = excluded.expected_exclude,
    is_active = true, activated_at = excluded.activated_at;
  return jsonb_build_object('inserted', v_inserted, 'preservedHumanOverrides', v_overrides, 'effective', v_current_counts, 'active', true, 'preflight', v_preflight);
end;
$$;

create or replace function public.rollback_venue_eligibility_policy_transition(
  p_policy_version text,
  p_manifest_checksum text,
  p_expected_target text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_request_host text;
  v_restored integer := 0;
  v_overrides integer := 0;
  v_counts jsonb;
begin
  if p_expected_target not in ('steibqgeoqcsfsafaqcv', 'lqinmolonctddovltujy') then raise exception 'Wrong Venue eligibility target'; end if;
  v_request_host := split_part(coalesce(current_setting('request.headers', true)::jsonb ->> 'host', ''), ':', 1);
  if v_request_host <> p_expected_target || '.supabase.co' then raise exception 'Venue eligibility rollback host does not match target'; end if;
  lock table public.venues in share mode;
  lock table public.venue_eligibility_decisions, public.venue_eligibility_policy_activations in share row exclusive mode;
  if not exists (select 1 from public.venue_eligibility_policy_activations where policy_version = p_policy_version and manifest_checksum = p_manifest_checksum) then raise exception 'Rollback policy is not registered'; end if;
  if exists (
    select 1 from public.venues venue
    left join public.venue_eligibility_decisions current_decision on current_decision.venue_id = venue.id and current_decision.is_current
    where venue.merged_into_venue_id is null
      and coalesce(current_decision.decision_origin, '') <> 'human_override'
      and not exists (
        select 1 from public.venue_eligibility_decisions prior
        where prior.venue_id = venue.id and prior.policy_version = p_policy_version and prior.manifest_checksum = p_manifest_checksum
      )
  ) then raise exception 'Rollback policy does not cover every non-overridden Venue'; end if;
  select count(*) into v_overrides from public.venue_eligibility_decisions where is_current and decision_origin = 'human_override';
  update public.venue_eligibility_decisions set is_current = false where is_current and decision_origin <> 'human_override';
  with target as (
    select distinct on (venue_id) id
    from public.venue_eligibility_decisions
    where policy_version = p_policy_version and manifest_checksum = p_manifest_checksum
      and decision_origin = 'manifest_backfill'
      and venue_id is not null
      and not exists (
        select 1 from public.venue_eligibility_decisions human
        where human.venue_id = venue_eligibility_decisions.venue_id and human.is_current and human.decision_origin = 'human_override'
      )
    order by venue_id, effective_at desc, created_at desc
  )
  update public.venue_eligibility_decisions decision set is_current = true from target where decision.id = target.id;
  get diagnostics v_restored = row_count;
  if (select count(*) from public.venue_eligibility_decisions where is_current and venue_id is not null) <> 4946 then raise exception 'Rollback effective decision count mismatch'; end if;
  update public.venue_eligibility_policy_activations set is_active = false, activated_at = null where is_active;
  update public.venue_eligibility_policy_activations set is_active = true, activated_at = now() where policy_version = p_policy_version and manifest_checksum = p_manifest_checksum;
  select jsonb_build_object('total', count(*), 'keep', count(*) filter (where decision = 'keep'), 'review', count(*) filter (where decision = 'review'), 'exclude', count(*) filter (where decision = 'exclude'))
  into v_counts from public.venue_eligibility_decisions where is_current and venue_id is not null;
  return jsonb_build_object('policyVersion', p_policy_version, 'manifestChecksum', p_manifest_checksum, 'restored', v_restored, 'preservedHumanOverrides', v_overrides, 'effective', v_counts, 'active', true);
end;
$$;

revoke all on function public.preflight_venue_eligibility_manifest_transition(text, text, text, jsonb, jsonb, jsonb, text, text, text) from public, anon, authenticated;
revoke all on function public.apply_venue_eligibility_manifest_transition(text, text, text, jsonb, jsonb, jsonb, text, text, text, timestamptz) from public, anon, authenticated;
revoke all on function public.rollback_venue_eligibility_policy_transition(text, text, text) from public, anon, authenticated;
grant execute on function public.preflight_venue_eligibility_manifest_transition(text, text, text, jsonb, jsonb, jsonb, text, text, text) to service_role;
grant execute on function public.apply_venue_eligibility_manifest_transition(text, text, text, jsonb, jsonb, jsonb, text, text, text, timestamptz) to service_role;
grant execute on function public.rollback_venue_eligibility_policy_transition(text, text, text) to service_role;

comment on function public.apply_venue_eligibility_manifest_transition is 'Atomically activates an exact audited Venue eligibility manifest while preserving current Human overrides.';
comment on function public.rollback_venue_eligibility_policy_transition is 'Atomically restores a previously registered policy decision set; this is distinct from global eligibility deactivation.';
