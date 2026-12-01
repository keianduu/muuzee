create table public.venue_eligibility_policy_activations (
  policy_version text primary key,
  manifest_checksum text not null unique check (manifest_checksum ~ '^[0-9a-f]{64}$'),
  expected_total integer not null check (expected_total > 0),
  expected_keep integer not null check (expected_keep >= 0),
  expected_review integer not null check (expected_review >= 0),
  expected_exclude integer not null check (expected_exclude >= 0),
  is_active boolean not null default false,
  activated_at timestamptz,
  created_at timestamptz not null default now(),
  check (expected_keep + expected_review + expected_exclude = expected_total),
  check ((is_active and activated_at is not null) or (not is_active and activated_at is null))
);

create unique index venue_eligibility_one_active_policy_idx
  on public.venue_eligibility_policy_activations (is_active)
  where is_active;

create table public.venue_eligibility_decisions (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid references public.venues(id) on delete restrict,
  source_key text not null,
  external_id text not null,
  identity_key text not null,
  decision text not null check (decision in ('keep', 'review', 'exclude')),
  reason_code text not null,
  evidence jsonb not null default '{}'::jsonb check (jsonb_typeof(evidence) = 'object'),
  policy_version text not null,
  manifest_checksum text not null check (manifest_checksum ~ '^[0-9a-f]{64}$'),
  decision_origin text not null check (decision_origin in ('manifest_backfill', 'automatic_gate', 'human_override', 'override_release', 'manual_admin_creation')),
  event_key text not null unique,
  supersedes_decision_id uuid references public.venue_eligibility_decisions(id) on delete restrict,
  effective_at timestamptz not null default now(),
  is_current boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  check (venue_id is not null or (source_key <> '' and external_id <> '')),
  check (
    (venue_id is not null and identity_key = 'venue:' || venue_id::text)
    or (venue_id is null and identity_key = 'source:' || source_key || ':' || external_id)
  )
);

create unique index venue_eligibility_current_identity_idx
  on public.venue_eligibility_decisions (identity_key)
  where is_current;

create index venue_eligibility_current_venue_decision_idx
  on public.venue_eligibility_decisions (venue_id, decision)
  where is_current and venue_id is not null;

create index venue_eligibility_current_source_decision_idx
  on public.venue_eligibility_decisions (source_key, external_id, decision)
  where is_current;

alter table public.venue_eligibility_policy_activations enable row level security;
alter table public.venue_eligibility_decisions enable row level security;

revoke all on table public.venue_eligibility_policy_activations from public, anon, authenticated, service_role;
revoke all on table public.venue_eligibility_decisions from public, anon, authenticated, service_role;
grant select, insert, update on table public.venue_eligibility_policy_activations to service_role;
grant select, insert, update on table public.venue_eligibility_decisions to service_role;

create or replace function public.venue_eligibility_isolation_active()
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select exists (
    select 1
    from public.venue_eligibility_policy_activations activation
    where activation.is_active
      and activation.activated_at is not null
  );
$$;

create or replace function public.record_venue_eligibility_decision(
  p_venue_id uuid,
  p_source_key text,
  p_external_id text,
  p_decision text,
  p_reason_code text,
  p_evidence jsonb,
  p_policy_version text,
  p_manifest_checksum text,
  p_decision_origin text,
  p_event_key text,
  p_effective_at timestamptz default now(),
  p_created_by uuid default null
)
returns public.venue_eligibility_decisions
language plpgsql
security definer
set search_path = public
as $$
declare
  v_identity_key text;
  v_previous public.venue_eligibility_decisions%rowtype;
  v_saved public.venue_eligibility_decisions%rowtype;
begin
  if p_decision not in ('keep', 'review', 'exclude') then raise exception 'Invalid Venue eligibility decision'; end if;
  if p_decision_origin not in ('manifest_backfill', 'automatic_gate', 'human_override', 'override_release', 'manual_admin_creation') then raise exception 'Invalid Venue eligibility origin'; end if;
  if coalesce(p_source_key, '') = '' or coalesce(p_external_id, '') = '' then raise exception 'Venue eligibility source identity is required'; end if;
  if p_manifest_checksum !~ '^[0-9a-f]{64}$' then raise exception 'Invalid Venue eligibility checksum'; end if;
  if p_evidence is null or jsonb_typeof(p_evidence) <> 'object' then raise exception 'Venue eligibility evidence must be an object'; end if;
  if p_venue_id is not null and not exists (select 1 from public.venues where id = p_venue_id) then raise exception 'Venue eligibility Canonical does not exist'; end if;

  v_identity_key := case when p_venue_id is not null then 'venue:' || p_venue_id::text else 'source:' || p_source_key || ':' || p_external_id end;

  select * into v_previous
  from public.venue_eligibility_decisions
  where identity_key = v_identity_key and is_current
  for update;

  if exists (select 1 from public.venue_eligibility_decisions where event_key = p_event_key) then
    select * into v_saved from public.venue_eligibility_decisions where event_key = p_event_key;
    return v_saved;
  end if;

  update public.venue_eligibility_decisions set is_current = false
  where identity_key = v_identity_key and is_current;

  insert into public.venue_eligibility_decisions (
    venue_id, source_key, external_id, identity_key, decision, reason_code, evidence,
    policy_version, manifest_checksum, decision_origin, event_key,
    supersedes_decision_id, effective_at, is_current, created_by
  ) values (
    p_venue_id, p_source_key, p_external_id, v_identity_key, p_decision, p_reason_code, p_evidence,
    p_policy_version, p_manifest_checksum, p_decision_origin, p_event_key,
    v_previous.id, coalesce(p_effective_at, now()), true, p_created_by
  ) returning * into v_saved;

  return v_saved;
end;
$$;

create or replace function public.enforce_venue_eligibility_mutation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.venue_eligibility_isolation_active() then return new; end if;

  if tg_op = 'INSERT' then
    if coalesce(current_setting('muuzee.venue_eligibility_insert', true), '') <> 'allowed' then
      raise exception 'Active Venue eligibility policy requires atomic classified creation';
    end if;
    return new;
  end if;

  if not exists (
    select 1
    from public.venue_eligibility_decisions decision
    where decision.venue_id = old.id
      and decision.is_current
      and decision.decision = 'keep'
  ) then
    raise exception 'Active Venue eligibility policy blocks mutation of a non-Keep Venue';
  end if;
  return new;
end;
$$;

create trigger enforce_venue_eligibility_mutation_trigger
before insert or update on public.venues
for each row execute function public.enforce_venue_eligibility_mutation();

create or replace function public.create_venue_with_eligibility(
  p_values jsonb,
  p_source_key text,
  p_external_id text,
  p_reason_code text,
  p_evidence jsonb,
  p_policy_version text,
  p_manifest_checksum text,
  p_decision_origin text,
  p_event_key text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_columns text;
  v_created jsonb;
  v_venue_id uuid;
  v_active_policy public.venue_eligibility_policy_activations%rowtype;
  v_existing public.venue_eligibility_decisions%rowtype;
begin
  if p_values is null or jsonb_typeof(p_values) <> 'object' or p_values = '{}'::jsonb then
    raise exception 'Venue creation values must be a non-empty object';
  end if;
  if p_values ? 'id' then raise exception 'Venue creation cannot supply an id'; end if;
  if coalesce(p_source_key, '') = '' or coalesce(p_external_id, '') = '' then
    raise exception 'Venue creation source identity is required';
  end if;
  if p_decision_origin not in ('automatic_gate', 'manual_admin_creation') then
    raise exception 'Venue creation origin is not allowed';
  end if;
  if p_manifest_checksum !~ '^[0-9a-f]{64}$' then raise exception 'Invalid Venue eligibility checksum'; end if;
  if p_evidence is null or jsonb_typeof(p_evidence) <> 'object' then
    raise exception 'Venue eligibility evidence must be an object';
  end if;

  select * into v_existing
  from public.venue_eligibility_decisions
  where event_key = p_event_key;
  if v_existing.id is not null then
    if v_existing.venue_id is null
      or v_existing.source_key is distinct from p_source_key
      or v_existing.external_id is distinct from p_external_id
      or v_existing.decision is distinct from 'keep'
      or v_existing.policy_version is distinct from p_policy_version
      or v_existing.manifest_checksum is distinct from p_manifest_checksum
      or v_existing.decision_origin is distinct from p_decision_origin
    then raise exception 'Venue creation event key conflicts with an existing decision'; end if;
    select to_jsonb(venue.*) into v_created from public.venues venue where venue.id = v_existing.venue_id;
    if v_created is null then raise exception 'Venue creation event references a missing Canonical'; end if;
    return v_created;
  end if;

  select * into v_active_policy
  from public.venue_eligibility_policy_activations
  where is_active and activated_at is not null;
  if v_active_policy.policy_version is not null
    and (v_active_policy.policy_version is distinct from p_policy_version
      or v_active_policy.manifest_checksum is distinct from p_manifest_checksum)
  then raise exception 'Venue creation policy does not match the active policy'; end if;

  if exists (
    select 1
    from jsonb_object_keys(p_values) supplied(column_name)
    left join pg_attribute attribute
      on attribute.attrelid = 'public.venues'::regclass
     and attribute.attname = supplied.column_name
     and attribute.attnum > 0
     and not attribute.attisdropped
     and attribute.attgenerated = ''
     and attribute.attidentity = ''
    where attribute.attname is null
  ) then raise exception 'Venue creation contains an unsupported column'; end if;

  select string_agg(format('%I', attribute.attname), ', ' order by attribute.attnum)
  into v_columns
  from pg_attribute attribute
  where attribute.attrelid = 'public.venues'::regclass
    and attribute.attnum > 0
    and not attribute.attisdropped
    and attribute.attgenerated = ''
    and attribute.attidentity = ''
    and p_values ? attribute.attname;
  if coalesce(v_columns, '') = '' then raise exception 'Venue creation has no supported values'; end if;

  perform set_config('muuzee.venue_eligibility_insert', 'allowed', true);
  execute format(
    'insert into public.venues as inserted (%1$s) select %1$s from jsonb_populate_record(null::public.venues, $1) populated returning to_jsonb(inserted.*)',
    v_columns
  ) using p_values into v_created;
  perform set_config('muuzee.venue_eligibility_insert', '', true);
  v_venue_id := (v_created ->> 'id')::uuid;

  perform public.record_venue_eligibility_decision(
    v_venue_id, p_source_key, p_external_id, 'keep', p_reason_code, p_evidence,
    p_policy_version, p_manifest_checksum, p_decision_origin, p_event_key, now(), null
  );
  return v_created;
exception when others then
  perform set_config('muuzee.venue_eligibility_insert', '', true);
  raise;
end;
$$;

create or replace function public.venue_eligibility_gate(
  p_venue_id uuid default null,
  p_source_key text default 'wikidata',
  p_external_id text default ''
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_active boolean := public.venue_eligibility_isolation_active();
  v_decision public.venue_eligibility_decisions%rowtype;
begin
  if not v_active then return jsonb_build_object('active', false, 'decision', null, 'reasonCode', 'activation_pending'); end if;
  if p_venue_id is not null then
    select * into v_decision from public.venue_eligibility_decisions where venue_id = p_venue_id and is_current;
  end if;
  if v_decision.id is null and coalesce(p_source_key, '') <> '' and coalesce(p_external_id, '') <> '' then
    select * into v_decision
    from public.venue_eligibility_decisions
    where source_key = p_source_key and external_id = p_external_id and is_current
    order by (venue_id is not null) desc, effective_at desc, created_at desc
    limit 1;
  end if;
  if v_decision.id is null then return jsonb_build_object('active', true, 'decision', 'review', 'reasonCode', 'unclassified'); end if;
  return jsonb_build_object(
    'active', true,
    'decision', v_decision.decision,
    'reasonCode', v_decision.reason_code,
    'decisionId', v_decision.id,
    'policyVersion', v_decision.policy_version,
    'manifestChecksum', v_decision.manifest_checksum,
    'origin', v_decision.decision_origin
  );
end;
$$;

create or replace function public.filter_venue_resolution_ids(p_ids uuid[])
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when not public.venue_eligibility_isolation_active() then coalesce(p_ids, '{}'::uuid[])
    else coalesce(array(
      select candidate_id
      from unnest(coalesce(p_ids, '{}'::uuid[])) candidate(candidate_id)
      join public.venue_eligibility_decisions decision
        on decision.venue_id = candidate.candidate_id
       and decision.is_current
       and decision.decision = 'keep'
    ), '{}'::uuid[])
  end;
$$;

create or replace function public.venue_eligibility_foreign_key_snapshot()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_fk record;
  v_rows jsonb;
  v_result jsonb := '{}'::jsonb;
begin
  for v_fk in
    select child_ns.nspname as schema_name, child.relname as table_name, child_col.attname as column_name
    from pg_constraint constraint_row
    join pg_class child on child.oid = constraint_row.conrelid
    join pg_namespace child_ns on child_ns.oid = child.relnamespace
    join pg_class parent on parent.oid = constraint_row.confrelid
    join unnest(constraint_row.conkey) with ordinality child_key(attnum, ord) on true
    join unnest(constraint_row.confkey) with ordinality parent_key(attnum, ord) on parent_key.ord = child_key.ord
    join pg_attribute child_col on child_col.attrelid = child.oid and child_col.attnum = child_key.attnum
    join pg_attribute parent_col on parent_col.attrelid = parent.oid and parent_col.attnum = parent_key.attnum
    where constraint_row.contype = 'f'
      and child_ns.nspname = 'public'
      and parent.relname = 'venues'
      and parent_col.attname = 'id'
      and child.relname <> 'venue_eligibility_decisions'
    order by child.relname, child_col.attname
  loop
    execute format(
      'select coalesce(jsonb_object_agg(venue_id, relation_count order by venue_id), ''{}''::jsonb) from (select %1$I::text venue_id, count(*) relation_count from %2$I.%3$I where %1$I is not null group by %1$I) counted',
      v_fk.column_name, v_fk.schema_name, v_fk.table_name
    ) into v_rows;
    v_result := v_result || jsonb_build_object(v_fk.table_name || '.' || v_fk.column_name, v_rows);
  end loop;
  return v_result;
end;
$$;

create or replace function public.preflight_venue_eligibility_manifest_v2(
  p_policy_version text,
  p_manifest_checksum text,
  p_manifest_content text,
  p_records jsonb,
  p_relation_snapshot jsonb,
  p_expected_target text
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_live_relation_snapshot jsonb;
  v_live_total integer;
  v_manual_overrides integer;
begin
  if p_expected_target <> 'lqinmolonctddovltujy' then raise exception 'Wrong Venue eligibility target'; end if;
  if p_policy_version <> '2026-12-01.2'
    or p_manifest_checksum <> '8703a05c6fe768ff343191fa78bf401f2386838a256b969ec0650414fda64416'
  then raise exception 'Venue eligibility manifest contract mismatch'; end if;
  if encode(extensions.digest(convert_to(p_manifest_content, 'UTF8'), 'sha256'), 'hex') <> p_manifest_checksum then
    raise exception 'Venue eligibility manifest content checksum mismatch';
  end if;
  if p_manifest_content::jsonb is distinct from jsonb_build_object('policyVersion', p_policy_version, 'records', p_records) then
    raise exception 'Venue eligibility manifest payload mismatch';
  end if;
  if jsonb_typeof(p_records) <> 'array' or jsonb_array_length(p_records) <> 4946 then raise exception 'Venue eligibility manifest count mismatch'; end if;
  if jsonb_typeof(p_relation_snapshot) <> 'object'
    or (select count(*) from jsonb_object_keys(p_relation_snapshot)) <> 23
  then raise exception 'Venue relation snapshot is incomplete'; end if;
  v_live_relation_snapshot := public.venue_eligibility_foreign_key_snapshot();
  if (select count(*) from jsonb_object_keys(v_live_relation_snapshot)) <> 23 then raise exception 'Live Venue relation metadata is incomplete'; end if;
  if p_relation_snapshot is distinct from v_live_relation_snapshot then raise exception 'Venue relation state changed after audit'; end if;
  if (select count(*) from jsonb_array_elements(p_records)) <> (select count(distinct item ->> 'venueId') from jsonb_array_elements(p_records) item) then raise exception 'Duplicate Venue eligibility Canonical'; end if;
  select count(*) into v_live_total from public.venues where merged_into_venue_id is null;
  if v_live_total <> 4946 then raise exception 'Venue Canonical set changed after audit'; end if;
  if exists (
    (select id::text from public.venues where merged_into_venue_id is null except select item ->> 'venueId' from jsonb_array_elements(p_records) item)
    union all
    (select item ->> 'venueId' from jsonb_array_elements(p_records) item except select id::text from public.venues where merged_into_venue_id is null)
  ) then raise exception 'Venue eligibility identity set mismatch'; end if;
  if (select count(*) from jsonb_array_elements(p_records) item where item ->> 'decision' = 'keep') <> 1462
    or (select count(*) from jsonb_array_elements(p_records) item where item ->> 'decision' = 'review') <> 2814
    or (select count(*) from jsonb_array_elements(p_records) item where item ->> 'decision' = 'exclude') <> 670
  then raise exception 'Venue eligibility partition mismatch'; end if;
  if exists (
    select 1
    from jsonb_array_elements(p_records) item
    cross join lateral jsonb_each_text(coalesce(item #> '{relationCounts,serviceProtection}', '{}'::jsonb)) relation_count
    where item ->> 'decision' = 'exclude' and relation_count.value::integer > 0
  ) then raise exception 'Excluded Venue has a service-protection relation'; end if;
  if exists (
    select 1 from jsonb_array_elements(p_records) item
    join public.venues venue on venue.id = (item ->> 'venueId')::uuid
    where coalesce(venue.publication_status, '') is distinct from coalesce(item ->> 'publicationStatus', '')
  ) then raise exception 'Venue publication state changed after audit'; end if;
  if exists (
    select 1
    from jsonb_array_elements(p_records) item
    cross join lateral jsonb_array_elements_text(coalesce(item -> 'qids', '[]'::jsonb)) qid(value)
    join public.data_sources source on source.key = 'wikidata'
    left join public.source_records record on record.data_source_id = source.id and record.external_id = qid.value
    where record.id is null or record.venue_id is distinct from (item ->> 'venueId')::uuid
  ) then raise exception 'Venue source identity ownership changed after audit'; end if;
  select count(*) into v_manual_overrides
  from public.venue_eligibility_decisions
  where is_current and decision_origin = 'human_override';
  return jsonb_build_object(
    'target', p_expected_target,
    'policyVersion', p_policy_version,
    'manifestChecksum', p_manifest_checksum,
    'canonicalTotal', v_live_total,
    'foreignKeyCount', 23,
    'manualOverrides', v_manual_overrides,
    'relationSnapshotMatches', true,
    'publicationMatches', true,
    'ownershipMatches', true,
    'excludeWithServiceProtection', 0
  );
end;
$$;

create or replace function public.apply_venue_eligibility_manifest_v2(
  p_policy_version text,
  p_manifest_checksum text,
  p_manifest_content text,
  p_records jsonb,
  p_relation_snapshot jsonb,
  p_expected_target text,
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
    where constraint_row.contype = 'f'
      and child_ns.nspname = 'public'
      and parent.relname = 'venues'
      and child.relname <> 'venue_eligibility_decisions'
    order by child.relname
  loop
    execute format('lock table %I.%I in share mode', v_fk.schema_name, v_fk.table_name);
  end loop;

  v_preflight := public.preflight_venue_eligibility_manifest_v2(
    p_policy_version, p_manifest_checksum, p_manifest_content, p_records,
    p_relation_snapshot, p_expected_target
  );

  select count(*) into v_overrides
  from public.venue_eligibility_decisions decision
  join jsonb_array_elements(p_records) item
    on decision.venue_id = (item ->> 'venueId')::uuid
  where decision.is_current
    and decision.decision_origin = 'human_override';

  with manifest_rows as materialized (
    select
      (item ->> 'venueId')::uuid as venue_id,
      item ->> 'decision' as decision,
      coalesce(item ->> 'reasonCode', 'manifest_v2') as reason_code,
      coalesce(item -> 'qids', '[]'::jsonb) as qids,
      coalesce(item -> 'evidenceUrls', '[]'::jsonb) as evidence_urls,
      item ->> 'confidence' as confidence,
      (select min(qid.value) from jsonb_array_elements_text(coalesce(item -> 'qids', '[]'::jsonb)) qid(value)) as first_qid,
      'manifest:' || p_manifest_checksum || ':' || (item ->> 'venueId') as event_key
    from jsonb_array_elements(p_records) item
  ),
  eligible as materialized (
    select manifest.*, current_decision.id as supersedes_decision_id
    from manifest_rows manifest
    left join public.venue_eligibility_decisions current_decision
      on current_decision.venue_id = manifest.venue_id
      and current_decision.is_current
    where coalesce(current_decision.decision_origin, '') <> 'human_override'
      and not exists (
        select 1
        from public.venue_eligibility_decisions prior_event
        where prior_event.event_key = manifest.event_key
      )
  ),
  retired as (
    update public.venue_eligibility_decisions decision
    set is_current = false
    from eligible
    where decision.id = eligible.supersedes_decision_id
    returning decision.id
  )
  insert into public.venue_eligibility_decisions (
    venue_id, source_key, external_id, identity_key, decision, reason_code, evidence,
    policy_version, manifest_checksum, decision_origin, event_key,
    supersedes_decision_id, effective_at, is_current, created_by
  )
  select
    eligible.venue_id,
    case when eligible.first_qid is null then 'canonical' else 'wikidata' end,
    coalesce(eligible.first_qid, eligible.venue_id::text),
    'venue:' || eligible.venue_id::text,
    eligible.decision,
    eligible.reason_code,
    jsonb_build_object(
      'qids', eligible.qids,
      'evidenceUrls', eligible.evidence_urls,
      'confidence', eligible.confidence
    ),
    p_policy_version,
    p_manifest_checksum,
    'manifest_backfill',
    eligible.event_key,
    eligible.supersedes_decision_id,
    coalesce(p_effective_at, now()),
    true,
    null
  from eligible;
  get diagnostics v_inserted = row_count;

  select jsonb_build_object(
    'total', count(*),
    'keep', count(*) filter (where decision = 'keep'),
    'review', count(*) filter (where decision = 'review'),
    'exclude', count(*) filter (where decision = 'exclude')
  ) into v_current_counts
  from public.venue_eligibility_decisions where is_current and venue_id is not null;

  if (v_current_counts ->> 'total')::integer <> 4946 then raise exception 'Venue eligibility effective decision count mismatch'; end if;
  if p_relation_snapshot is distinct from public.venue_eligibility_foreign_key_snapshot() then
    raise exception 'Venue relation state changed during eligibility activation';
  end if;

  update public.venue_eligibility_policy_activations set is_active = false, activated_at = null where is_active;
  insert into public.venue_eligibility_policy_activations (
    policy_version, manifest_checksum, expected_total, expected_keep, expected_review, expected_exclude, is_active, activated_at
  ) values (p_policy_version, p_manifest_checksum, 4946, 1462, 2814, 670, true, coalesce(p_effective_at, now()))
  on conflict (policy_version) do update set
    manifest_checksum = excluded.manifest_checksum,
    expected_total = excluded.expected_total,
    expected_keep = excluded.expected_keep,
    expected_review = excluded.expected_review,
    expected_exclude = excluded.expected_exclude,
    is_active = true,
    activated_at = excluded.activated_at;

  return jsonb_build_object(
    'inserted', v_inserted,
    'preservedHumanOverrides', v_overrides,
    'effective', v_current_counts,
    'active', true,
    'preflight', v_preflight
  );
end;
$$;

create or replace function public.deactivate_venue_eligibility_policy(p_policy_version text, p_manifest_checksum text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.venue_eligibility_policy_activations
  set is_active = false, activated_at = null
  where policy_version = p_policy_version and manifest_checksum = p_manifest_checksum and is_active;
  return found;
end;
$$;

create or replace function public.reactivate_venue_eligibility_policy(p_policy_version text, p_manifest_checksum text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  lock table public.venues in share mode;
  lock table public.venue_eligibility_decisions, public.venue_eligibility_policy_activations in share row exclusive mode;
  if not exists (
    select 1 from public.venue_eligibility_policy_activations
    where policy_version = p_policy_version and manifest_checksum = p_manifest_checksum
  ) then raise exception 'Venue eligibility policy is not registered'; end if;
  if exists (
    select 1 from public.venues venue
    where venue.merged_into_venue_id is null
      and not exists (
        select 1 from public.venue_eligibility_decisions decision
        where decision.venue_id = venue.id and decision.is_current
      )
  ) then raise exception 'Venue eligibility policy cannot reactivate with unclassified Venue'; end if;
  update public.venue_eligibility_policy_activations set is_active = false, activated_at = null where is_active;
  update public.venue_eligibility_policy_activations
  set is_active = true, activated_at = now()
  where policy_version = p_policy_version and manifest_checksum = p_manifest_checksum;
  return found;
end;
$$;

revoke all on function public.venue_eligibility_isolation_active() from public, anon, authenticated;
revoke all on function public.record_venue_eligibility_decision(uuid, text, text, text, text, jsonb, text, text, text, text, timestamptz, uuid) from public, anon, authenticated;
revoke all on function public.enforce_venue_eligibility_mutation() from public, anon, authenticated, service_role;
revoke all on function public.create_venue_with_eligibility(jsonb, text, text, text, jsonb, text, text, text, text) from public, anon, authenticated;
revoke all on function public.venue_eligibility_gate(uuid, text, text) from public, anon, authenticated;
revoke all on function public.filter_venue_resolution_ids(uuid[]) from public, anon, authenticated;
revoke all on function public.venue_eligibility_foreign_key_snapshot() from public, anon, authenticated;
revoke all on function public.preflight_venue_eligibility_manifest_v2(text, text, text, jsonb, jsonb, text) from public, anon, authenticated;
revoke all on function public.apply_venue_eligibility_manifest_v2(text, text, text, jsonb, jsonb, text, timestamptz) from public, anon, authenticated;
revoke all on function public.deactivate_venue_eligibility_policy(text, text) from public, anon, authenticated;
revoke all on function public.reactivate_venue_eligibility_policy(text, text) from public, anon, authenticated;

grant execute on function public.venue_eligibility_isolation_active() to service_role;
grant execute on function public.record_venue_eligibility_decision(uuid, text, text, text, text, jsonb, text, text, text, text, timestamptz, uuid) to service_role;
grant execute on function public.create_venue_with_eligibility(jsonb, text, text, text, jsonb, text, text, text, text) to service_role;
grant execute on function public.venue_eligibility_gate(uuid, text, text) to service_role;
grant execute on function public.filter_venue_resolution_ids(uuid[]) to service_role;
grant execute on function public.venue_eligibility_foreign_key_snapshot() to service_role;
grant execute on function public.preflight_venue_eligibility_manifest_v2(text, text, text, jsonb, jsonb, text) to service_role;
grant execute on function public.apply_venue_eligibility_manifest_v2(text, text, text, jsonb, jsonb, text, timestamptz) to service_role;
grant execute on function public.deactivate_venue_eligibility_policy(text, text) to service_role;
grant execute on function public.reactivate_venue_eligibility_policy(text, text) to service_role;

create or replace function public.admin_list_venue_ids(
  p_options jsonb default '{}'::jsonb,
  p_page integer default 1,
  p_page_size integer default 50
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_page integer := greatest(coalesce(p_page, 1), 1);
  v_page_size integer := case when p_page_size in (20, 50, 100) then p_page_size else 20 end;
  v_offset integer;
  v_status text := case when p_options ->> 'status' in ('published', 'archived') then p_options ->> 'status' else 'unpublished' end;
  v_eligibility text := case when p_options ->> 'eligibility' in ('keep', 'review', 'exclude', 'all') then p_options ->> 'eligibility' else 'keep' end;
  v_isolation_active boolean := public.venue_eligibility_isolation_active();
  v_q text := nullif(btrim(p_options ->> 'q'), '');
  v_q_pattern text;
  v_ids uuid[] := '{}'::uuid[];
  v_rows jsonb := '[]'::jsonb;
  v_total integer := 0;
  v_all_total integer := 0;
begin
  v_offset := (v_page - 1) * v_page_size;
  v_q_pattern := case when v_q is null then null else '%' || replace(replace(replace(lower(v_q), '\', '\\'), '%', '\%'), '_', '\_') || '%' end;

  with filtered as (
    select venue.id, venue.created_at
    from public.venues venue
    left join public.venue_eligibility_decisions eligibility
      on eligibility.venue_id = venue.id and eligibility.is_current
    where venue.merged_into_venue_id is null
      and (
        (v_status = 'published' and venue.publication_status = 'published')
        or (v_status = 'archived' and venue.publication_status = 'archived')
        or (v_status = 'unpublished' and coalesce(venue.publication_status, '') not in ('published', 'archived'))
      )
      and (
        not v_isolation_active
        or v_eligibility = 'all'
        or eligibility.decision = v_eligibility
      )
      and (v_q is null or public.admin_master_search_text(venue.name, venue.name_en, venue.address, venue.city, venue.aliases) like v_q_pattern escape '\')
      and (nullif(p_options ->> 'type', '') is null or venue.venue_type = any(string_to_array(p_options ->> 'type', ',')))
      and (nullif(p_options ->> 'active', '') is null or venue.is_active = ((p_options ->> 'active') = 'true'))
      and (
        nullif(p_options ->> 'coordinates', '') is null
        or ((p_options ->> 'coordinates') = 'present' and venue.latitude is not null and venue.longitude is not null)
        or ((p_options ->> 'coordinates') = 'missing' and (venue.latitude is null or venue.longitude is null))
      )
      and (
        nullif(p_options ->> 'tier', '') is null
        or coalesce(venue.manual_priority_tier, venue.effective_priority_tier, venue.auto_priority_tier) = any(
          case p_options ->> 'tier'
            when 'A-B' then array['A', 'B']
            when 'A-C' then array['A', 'B', 'C']
            else array[p_options ->> 'tier']
          end
        )
      )
      and (
        nullif(p_options ->> 'source', '') is null
        or exists(select 1 from public.venue_field_sources source where source.venue_id = venue.id and source.source = p_options ->> 'source' and source.is_current)
      )
      and (
        nullif(p_options ->> 'match', '') is null
        or (
          (p_options ->> 'match') = 'unmatched'
          and not exists(select 1 from public.source_records source_record join public.data_sources source on source.id = source_record.data_source_id where source_record.venue_id = venue.id and source.key = 'wikidata')
          and not exists(select 1 from public.venue_external_match_candidates candidate where candidate.venue_id = venue.id and candidate.provider = 'wikidata' and candidate.status <> 'rejected')
        )
        or (
          (p_options ->> 'match') = 'selection'
          and not exists(select 1 from public.source_records source_record join public.data_sources source on source.id = source_record.data_source_id where source_record.venue_id = venue.id and source.key = 'wikidata')
          and 1 < (select count(*) from public.venue_external_match_candidates candidate where candidate.venue_id = venue.id and candidate.provider = 'wikidata' and candidate.status = 'candidate')
        )
        or (
          (p_options ->> 'match') not in ('unmatched', 'selection')
          and exists(select 1 from public.venue_external_match_candidates candidate where candidate.venue_id = venue.id and candidate.provider = 'wikidata' and candidate.status = p_options ->> 'match')
        )
      )
      and (
        nullif(p_options ->> 'image', '') is null
        or ((p_options ->> 'image') = 'present' and exists(select 1 from public.media_assets media where media.venue_id = venue.id and media.is_primary))
        or ((p_options ->> 'image') = 'missing' and not exists(select 1 from public.media_assets media where media.venue_id = venue.id and media.is_primary))
      )
      and (
        nullif(p_options ->> 'completeness', '') is null
        or round((
          (nullif(btrim(venue.name), '') is not null)::integer
          + (nullif(btrim(venue.address), '') is not null)::integer
          + (venue.latitude is not null and venue.longitude is not null)::integer
          + (nullif(btrim(venue.description), '') is not null)::integer
          + exists(select 1 from public.media_assets media where media.venue_id = venue.id and media.is_primary)::integer
          + (nullif(btrim(venue.opening_hours_text), '') is not null)::integer
        ) * 100.0 / 6)::integer < (p_options ->> 'completeness')::integer
      )
  ), counted as (
    select count(*)::integer total from filtered
  ), paged as (
    select id from filtered order by created_at desc, id desc limit v_page_size offset v_offset
  )
  select coalesce(array(select id from paged), '{}'::uuid[]), (select total from counted)
  into v_ids, v_total;

  select count(*)::integer into v_all_total from public.venues where merged_into_venue_id is null;

  select coalesce(jsonb_agg(
    row_item || jsonb_build_object(
      'venue_eligibility', case when eligibility.id is null then null else jsonb_build_object(
        'id', eligibility.id,
        'decision', eligibility.decision,
        'reason_code', eligibility.reason_code,
        'evidence', eligibility.evidence,
        'policy_version', eligibility.policy_version,
        'manifest_checksum', eligibility.manifest_checksum,
        'decision_origin', eligibility.decision_origin,
        'effective_at', eligibility.effective_at
      ) end
    ) order by ordinal
  ), '[]'::jsonb)
  into v_rows
  from jsonb_array_elements(public.admin_master_list_rows('venues', v_ids)) with ordinality item(row_item, ordinal)
  left join public.venue_eligibility_decisions eligibility
    on eligibility.venue_id = (row_item ->> 'id')::uuid and eligibility.is_current;

  return jsonb_build_object(
    'ids', to_jsonb(v_ids),
    'rows', v_rows,
    'total', v_total,
    'allTotal', v_all_total,
    'eligibilityActive', v_isolation_active
  );
end;
$$;

revoke all on function public.admin_list_venue_ids(jsonb, integer, integer) from public, anon, authenticated;
grant execute on function public.admin_list_venue_ids(jsonb, integer, integer) to service_role;

comment on function public.admin_list_venue_ids(jsonb, integer, integer) is
  'Returns exact, indexed, eligibility-aware Venue Admin list rows while retaining stable created_at DESC/id DESC ordering and one-RPC fetch.';

comment on table public.venue_eligibility_decisions is
  'Append-oriented Venue eligibility evidence and decision history. Publication, activity, priority, completeness, and inventory processing remain independent.';
comment on table public.venue_eligibility_policy_activations is
  'Activation boundary. Isolation becomes effective only after a complete guarded manifest backfill.';
