-- Immutable, eligibility-bound Venue image Candidate discovery.
-- This workflow persists reference metadata only. It never downloads image
-- binaries, writes Storage/media_assets, changes Primary, approves Rights, or
-- publishes a Venue.

create table public.venue_image_discovery_scopes (
  id uuid primary key default gen_random_uuid(),
  scope_version text not null unique,
  eligibility_policy_version text not null,
  eligibility_manifest_checksum text not null check (eligibility_manifest_checksum ~ '^[0-9a-f]{64}$'),
  scope_checksum text not null unique check (scope_checksum ~ '^[0-9a-f]{64}$'),
  item_count integer not null check (item_count > 0),
  candidate_limit integer not null default 3 check (candidate_limit between 1 and 3),
  expected_target text not null check (expected_target in ('local', 'steibqgeoqcsfsafaqcv', 'lqinmolonctddovltujy')),
  created_at timestamptz not null default now()
);

create table public.venue_image_discovery_scope_items (
  scope_id uuid not null references public.venue_image_discovery_scopes(id) on delete restrict,
  ordinal integer not null check (ordinal > 0),
  venue_id uuid not null references public.venues(id) on delete restrict,
  wikidata_qids text[] not null default '{}'::text[],
  primary key (scope_id, ordinal),
  unique (scope_id, venue_id),
  check (array_position(wikidata_qids, null) is null)
);

create table public.venue_image_discovery_inventory (
  id uuid primary key default gen_random_uuid(),
  scope_id uuid not null references public.venue_image_discovery_scopes(id) on delete restrict,
  ordinal integer not null,
  venue_id uuid not null references public.venues(id) on delete restrict,
  state text not null default 'pending' check (state in (
    'pending', 'processing', 'retry', 'completed', 'no_candidate',
    'official_research', 'permanent_failure'
  )),
  claimed_run_id uuid references public.import_runs(id) on delete set null,
  lease_expires_at timestamptz,
  attempt_count integer not null default 0 check (attempt_count >= 0),
  next_attempt_at timestamptz,
  last_attempt_at timestamptz,
  last_error text,
  candidate_count integer not null default 0 check (candidate_count between 0 and 3),
  provider_request_count integer not null default 0 check (provider_request_count >= 0),
  provider_request_count_kind text not null default 'estimated' check (provider_request_count_kind in ('measured', 'estimated', 'not_measured')),
  provider_response_bytes bigint check (provider_response_bytes is null or provider_response_bytes >= 0),
  provider_failure_count integer not null default 0 check (provider_failure_count >= 0),
  discovery_trace jsonb not null default '[]'::jsonb check (jsonb_typeof(discovery_trace) = 'array'),
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (scope_id, ordinal),
  unique (scope_id, venue_id),
  foreign key (scope_id, ordinal)
    references public.venue_image_discovery_scope_items(scope_id, ordinal) on delete restrict,
  check (
    (state = 'processing' and claimed_run_id is not null and lease_expires_at is not null)
    or (state <> 'processing' and claimed_run_id is null and lease_expires_at is null)
  ),
  check (
    (state in ('completed', 'no_candidate', 'official_research', 'permanent_failure') and completed_at is not null)
    or (state not in ('completed', 'no_candidate', 'official_research', 'permanent_failure') and completed_at is null)
  )
);

create index venue_image_discovery_inventory_claim_idx
  on public.venue_image_discovery_inventory(scope_id, state, next_attempt_at, lease_expires_at, ordinal);

create unique index import_runs_single_running_venue_image_discovery_uq
  on public.import_runs ((operation_type))
  where operation_type = 'wikimedia_venue_image_discovery' and status = 'running';

create trigger venue_image_discovery_inventory_updated_at
before update on public.venue_image_discovery_inventory
for each row execute function public.set_updated_at();

alter table public.venue_image_discovery_scopes enable row level security;
alter table public.venue_image_discovery_scope_items enable row level security;
alter table public.venue_image_discovery_inventory enable row level security;

revoke all on table public.venue_image_discovery_scopes from public, anon, authenticated, service_role;
revoke all on table public.venue_image_discovery_scope_items from public, anon, authenticated, service_role;
revoke all on table public.venue_image_discovery_inventory from public, anon, authenticated, service_role;
grant select, insert on table public.venue_image_discovery_scopes to service_role;
grant select, insert on table public.venue_image_discovery_scope_items to service_role;
grant select, insert, update on table public.venue_image_discovery_inventory to service_role;

create or replace function public.prepare_venue_image_discovery_scope(
  p_scope_version text,
  p_scope_content text,
  p_scope_checksum text,
  p_expected_count integer,
  p_candidate_limit integer,
  p_expected_target text,
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_request_host text;
  v_payload jsonb;
  v_policy public.venue_eligibility_policy_activations%rowtype;
  v_scope public.venue_image_discovery_scopes%rowtype;
  v_inserted integer := 0;
begin
  if p_expected_target not in ('local', 'steibqgeoqcsfsafaqcv', 'lqinmolonctddovltujy') then
    raise exception 'Wrong Venue image discovery target';
  end if;
  v_request_host := split_part(coalesce(current_setting('request.headers', true)::jsonb ->> 'host', ''), ':', 1);
  if (p_expected_target = 'local' and v_request_host not in ('127.0.0.1', 'localhost'))
    or (p_expected_target <> 'local' and v_request_host <> p_expected_target || '.supabase.co') then
    raise exception 'Venue image discovery host does not match target';
  end if;
  if coalesce(p_scope_version, '') = ''
    or p_scope_checksum !~ '^[0-9a-f]{64}$'
    or p_expected_count < 1
    or p_candidate_limit not between 1 and 3 then
    raise exception 'Venue image discovery Scope contract is invalid';
  end if;
  if encode(extensions.digest(convert_to(p_scope_content, 'UTF8'), 'sha256'), 'hex') <> p_scope_checksum then
    raise exception 'Venue image discovery Scope checksum mismatch';
  end if;
  begin
    v_payload := p_scope_content::jsonb;
  exception when others then
    raise exception 'Venue image discovery Scope content is invalid';
  end;
  if jsonb_typeof(v_payload) <> 'object'
    or jsonb_typeof(v_payload -> 'venues') <> 'array'
    or jsonb_array_length(v_payload -> 'venues') <> p_expected_count
    or coalesce(v_payload ->> 'policyVersion', '') = ''
    or coalesce(v_payload ->> 'manifestChecksum', '') !~ '^[0-9a-f]{64}$' then
    raise exception 'Venue image discovery Scope payload is invalid';
  end if;

  select * into v_policy
  from public.venue_eligibility_policy_activations
  where is_active and activated_at is not null;
  if v_policy.policy_version is distinct from v_payload ->> 'policyVersion'
    or v_policy.manifest_checksum is distinct from v_payload ->> 'manifestChecksum' then
    raise exception 'Venue image discovery active Eligibility contract mismatch';
  end if;

  if (
    select count(*)
    from public.venue_eligibility_decisions decision
    where decision.is_current and decision.decision = 'keep' and decision.venue_id is not null
  ) <> p_expected_count then
    raise exception 'Venue image discovery effective Keep count mismatch';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(v_payload -> 'venues') item
    where coalesce(item ->> 'venueId', '') !~ '^[0-9a-f-]{36}$'
      or jsonb_typeof(item -> 'qids') <> 'array'
      or exists (
        select 1 from jsonb_array_elements_text(item -> 'qids') qid(value)
        where qid.value !~ '^Q[0-9]+$'
      )
  ) or (
    select count(distinct item ->> 'venueId') from jsonb_array_elements(v_payload -> 'venues') item
  ) <> p_expected_count then
    raise exception 'Venue image discovery Scope membership is invalid';
  end if;

  -- Compare exact Venue membership and every confirmed Wikidata identity to
  -- the active Keep ledger. Review and Exclude can never enter this Scope.
  if exists (
    with supplied as (
      select (item ->> 'venueId')::uuid venue_id,
        array(select qid.value from jsonb_array_elements_text(item -> 'qids') qid(value) order by qid.value) qids
      from jsonb_array_elements(v_payload -> 'venues') item
    ), live as (
      select decision.venue_id,
        coalesce(array_agg(candidate.external_id order by candidate.external_id)
          filter (where candidate.external_id is not null), '{}'::text[]) qids
      from public.venue_eligibility_decisions decision
      left join public.venue_external_match_candidates candidate
        on candidate.venue_id = decision.venue_id
       and candidate.provider = 'wikidata'
       and candidate.status = 'matched'
      where decision.is_current and decision.decision = 'keep' and decision.venue_id is not null
      group by decision.venue_id
    )
    (select * from supplied except select * from live)
    union all
    (select * from live except select * from supplied)
  ) then
    raise exception 'Venue image discovery Scope differs from active Keep membership';
  end if;

  select * into v_scope
  from public.venue_image_discovery_scopes
  where scope_version = p_scope_version or scope_checksum = p_scope_checksum
  for share;
  if v_scope.id is not null then
    if v_scope.scope_version is distinct from p_scope_version
      or v_scope.scope_checksum is distinct from p_scope_checksum
      or v_scope.eligibility_policy_version is distinct from v_policy.policy_version
      or v_scope.eligibility_manifest_checksum is distinct from v_policy.manifest_checksum
      or v_scope.item_count is distinct from p_expected_count
      or v_scope.candidate_limit is distinct from p_candidate_limit
      or v_scope.expected_target is distinct from p_expected_target then
      raise exception 'Venue image discovery existing Scope contract mismatch';
    end if;
  else
    insert into public.venue_image_discovery_scopes (
      scope_version, eligibility_policy_version, eligibility_manifest_checksum,
      scope_checksum, item_count, candidate_limit, expected_target, created_at
    ) values (
      p_scope_version, v_policy.policy_version, v_policy.manifest_checksum,
      p_scope_checksum, p_expected_count, p_candidate_limit, p_expected_target, coalesce(p_now, now())
    ) returning * into v_scope;

    insert into public.venue_image_discovery_scope_items(scope_id, ordinal, venue_id, wikidata_qids)
    select v_scope.id, row_number() over (order by item ->> 'venueId')::integer,
      (item ->> 'venueId')::uuid,
      array(select qid.value from jsonb_array_elements_text(item -> 'qids') qid(value) order by qid.value)
    from jsonb_array_elements(v_payload -> 'venues') item;

    insert into public.venue_image_discovery_inventory(scope_id, ordinal, venue_id, created_at, updated_at)
    select scope_id, ordinal, venue_id, coalesce(p_now, now()), coalesce(p_now, now())
    from public.venue_image_discovery_scope_items where scope_id = v_scope.id;
    get diagnostics v_inserted = row_count;
  end if;

  if (select count(*) from public.venue_image_discovery_scope_items where scope_id = v_scope.id) <> p_expected_count
    or (select count(*) from public.venue_image_discovery_inventory where scope_id = v_scope.id) <> p_expected_count then
    raise exception 'Venue image discovery Scope persistence count mismatch';
  end if;
  return jsonb_build_object('scopeId', v_scope.id, 'scopeVersion', v_scope.scope_version,
    'scopeChecksum', v_scope.scope_checksum, 'eligibleCount', p_expected_count,
    'insertedCount', v_inserted, 'existingCount', p_expected_count - v_inserted);
end;
$$;

create or replace function public.claim_venue_image_discovery_inventory(
  p_scope_id uuid,
  p_scope_version text,
  p_scope_checksum text,
  p_run_id uuid,
  p_limit integer default 20,
  p_ordinal_limit integer default null,
  p_lease_seconds integer default 300,
  p_now timestamptz default now()
)
returns setof public.venue_image_discovery_inventory
language plpgsql
security definer
set search_path = public
as $$
declare
  v_scope public.venue_image_discovery_scopes%rowtype;
begin
  if p_limit not between 1 and 50
    or (p_ordinal_limit is not null and p_ordinal_limit < 1)
    or p_lease_seconds not between 30 and 900 then
    raise exception 'Venue image discovery claim boundary is invalid';
  end if;
  select * into v_scope from public.venue_image_discovery_scopes
  where id = p_scope_id and scope_version = p_scope_version and scope_checksum = p_scope_checksum;
  if v_scope.id is null then raise exception 'Venue image discovery Scope contract mismatch'; end if;
  if not exists (
    select 1 from public.import_runs run
    where run.id = p_run_id and run.status = 'running'
      and run.operation_type = 'wikimedia_venue_image_discovery'
      and run.metrics ->> 'scopeId' = p_scope_id::text
      and run.metrics ->> 'scopeVersion' = p_scope_version
      and run.metrics ->> 'scopeChecksum' = p_scope_checksum
      and run.metrics ->> 'candidatePersistenceOnly' = 'true'
      and run.metrics ->> 'primaryMutation' = 'false'
      and run.metrics ->> 'storageMutation' = 'false'
      and run.metrics ->> 'rightsApproval' = 'false'
      and run.metrics ->> 'publicationMutation' = 'false'
  ) then raise exception 'Venue image discovery run contract mismatch'; end if;

  return query
  with candidates as (
    select target.id from public.venue_image_discovery_inventory target
    where target.scope_id = p_scope_id and (
      (target.state in ('pending', 'retry') and (target.next_attempt_at is null or target.next_attempt_at <= coalesce(p_now, now())))
      or (target.state = 'processing' and target.lease_expires_at < coalesce(p_now, now()))
    ) and target.attempt_count < 3
      and (p_ordinal_limit is null or target.ordinal <= p_ordinal_limit)
    order by target.ordinal for update skip locked limit p_limit
  )
  update public.venue_image_discovery_inventory target
  set state = 'processing', claimed_run_id = p_run_id,
    lease_expires_at = coalesce(p_now, now()) + make_interval(secs => p_lease_seconds),
    attempt_count = target.attempt_count + 1, last_attempt_at = coalesce(p_now, now()),
    next_attempt_at = null, last_error = null
  from candidates where target.id = candidates.id returning target.*;
end;
$$;

create or replace function public.settle_venue_image_discovery_inventory(
  p_run_id uuid,
  p_inventory_id uuid,
  p_outcome text,
  p_candidates jsonb default '[]'::jsonb,
  p_trace jsonb default '[]'::jsonb,
  p_provider_request_count integer default 0,
  p_provider_request_count_kind text default 'estimated',
  p_provider_response_bytes bigint default null,
  p_provider_failure_count integer default 0,
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_inventory public.venue_image_discovery_inventory%rowtype;
  v_scope public.venue_image_discovery_scopes%rowtype;
  v_item public.venue_image_discovery_scope_items%rowtype;
  v_candidate jsonb;
  v_commons_source_id uuid;
  v_source public.source_records%rowtype;
  v_existing_candidate public.source_image_candidates%rowtype;
  v_saved integer := 0;
  v_added integer := 0;
  v_primary_before integer;
  v_primary_after integer;
  v_approved_before integer;
  v_approved_after integer;
begin
  if p_outcome not in ('completed', 'no_candidate', 'official_research')
    or jsonb_typeof(coalesce(p_candidates, '[]'::jsonb)) <> 'array'
    or jsonb_array_length(coalesce(p_candidates, '[]'::jsonb)) > 3
    or jsonb_typeof(coalesce(p_trace, '[]'::jsonb)) <> 'array'
    or coalesce(p_provider_request_count, -1) < 0
    or p_provider_request_count_kind not in ('measured', 'estimated', 'not_measured')
    or (p_provider_response_bytes is not null and p_provider_response_bytes < 0)
    or coalesce(p_provider_failure_count, -1) < 0 then
    raise exception 'Venue image discovery settlement payload is invalid';
  end if;
  if (p_outcome = 'completed' and jsonb_array_length(p_candidates) < 1)
    or (p_outcome <> 'completed' and jsonb_array_length(p_candidates) <> 0) then
    raise exception 'Venue image discovery outcome does not match candidates';
  end if;

  select * into v_inventory from public.venue_image_discovery_inventory
  where id = p_inventory_id for update;
  if v_inventory.id is null or v_inventory.state <> 'processing'
    or v_inventory.claimed_run_id is distinct from p_run_id
    or v_inventory.lease_expires_at < coalesce(p_now, now()) then
    raise exception 'Venue image discovery claim ownership mismatch';
  end if;
  select * into v_scope from public.venue_image_discovery_scopes where id = v_inventory.scope_id;
  select * into v_item from public.venue_image_discovery_scope_items
  where scope_id = v_inventory.scope_id and ordinal = v_inventory.ordinal;
  if v_item.venue_id is distinct from v_inventory.venue_id then
    raise exception 'Venue image discovery Scope ownership mismatch';
  end if;
  if not exists (
    select 1 from public.import_runs run where run.id = p_run_id and run.status = 'running'
      and run.operation_type = 'wikimedia_venue_image_discovery'
      and run.metrics ->> 'scopeId' = v_scope.id::text
      and run.metrics ->> 'scopeVersion' = v_scope.scope_version
      and run.metrics ->> 'scopeChecksum' = v_scope.scope_checksum
      and run.metrics ->> 'candidatePersistenceOnly' = 'true'
      and run.metrics ->> 'primaryMutation' = 'false'
      and run.metrics ->> 'storageMutation' = 'false'
      and run.metrics ->> 'rightsApproval' = 'false'
      and run.metrics ->> 'publicationMutation' = 'false'
  ) then raise exception 'Venue image discovery run contract mismatch'; end if;
  if not exists (
    select 1 from public.venue_eligibility_decisions decision
    join public.venue_eligibility_policy_activations activation
      on activation.policy_version = decision.policy_version
     and activation.manifest_checksum = decision.manifest_checksum
     and activation.is_active and activation.activated_at is not null
    where decision.venue_id = v_inventory.venue_id and decision.is_current and decision.decision = 'keep'
      and activation.policy_version = v_scope.eligibility_policy_version
      and activation.manifest_checksum = v_scope.eligibility_manifest_checksum
  ) then raise exception 'Venue image discovery eligibility changed after Scope creation'; end if;
  if p_outcome = 'official_research' and cardinality(v_item.wikidata_qids) <> 0 then
    raise exception 'Venue image discovery official research outcome requires missing Wikidata identity';
  end if;

  select count(*) into v_primary_before from public.media_assets
  where venue_id = v_inventory.venue_id and is_primary;
  select count(*) into v_approved_before
  from public.source_image_candidates candidate
  join public.source_records source on source.id = candidate.source_record_id
  where source.venue_id = v_inventory.venue_id and candidate.rights_status = 'approved';
  select id into v_commons_source_id from public.data_sources where key = 'wikimedia_commons';
  if v_commons_source_id is null then raise exception 'Wikimedia Commons data source is missing'; end if;

  for v_candidate in select value from jsonb_array_elements(p_candidates) loop
    if nullif(v_candidate ->> 'fileTitle', '') is null
      or nullif(v_candidate ->> 'imageUrl', '') is null
      or nullif(v_candidate ->> 'sourceUrl', '') is null
      or v_candidate ->> 'discoverySource' not in ('wikidata_p18', 'wikipedia_article', 'commons_category') then
      raise exception 'Venue image Candidate payload is invalid';
    end if;
    if nullif(v_candidate ->> 'qid', '') is not null
      and not ((v_candidate ->> 'qid') = any(v_item.wikidata_qids)) then
      raise exception 'Venue image Candidate identity is outside immutable Scope';
    end if;

    -- Reuse an existing Candidate for the same Venue/Commons file even when it
    -- was created by the legacy per-QID workflow. This avoids duplicate review
    -- work while preserving its review/Rights state.
    select candidate.* into v_existing_candidate
    from public.source_image_candidates candidate
    join public.source_records source on source.id = candidate.source_record_id
    where source.venue_id = v_inventory.venue_id
      and candidate.provider = 'wikimedia_commons'
      and candidate.stable_identifier = v_candidate ->> 'fileTitle'
    order by candidate.first_seen_at, candidate.id limit 1 for update of candidate;

    if v_existing_candidate.id is not null then
      -- Never carry a Human relevance/Rights decision onto changed image or
      -- license metadata. Human-touched, approved, rejected, or inactive rows
      -- are immutable in this discovery phase; only last-seen is refreshed.
      if v_existing_candidate.review_status = 'unreviewed'
        and v_existing_candidate.rights_status = 'needs_review'
        and v_existing_candidate.is_active then
        update public.source_image_candidates candidate set
          image_url = v_candidate ->> 'imageUrl', thumbnail_url = v_candidate ->> 'thumbnailUrl',
          source_url = v_candidate ->> 'sourceUrl', author = v_candidate ->> 'author',
          credit = v_candidate ->> 'credit', license_short_name = v_candidate ->> 'licenseShortName',
          license_url = v_candidate ->> 'licenseUrl', usage_terms = v_candidate ->> 'usageTerms',
          contents_rights_type = v_candidate ->> 'licenseShortName',
          contents_access = v_candidate ->> 'usageTerms', last_seen_at = coalesce(p_now, now())
        where candidate.id = v_existing_candidate.id;
      else
        update public.source_image_candidates candidate
        set last_seen_at = coalesce(p_now, now())
        where candidate.id = v_existing_candidate.id;
      end if;
    else
      insert into public.source_records(
        data_source_id, external_id, venue_id, source_url, raw_payload, checksum, fetched_at
      ) values (
        v_commons_source_id,
        format('venue-image:%s:%s', v_inventory.venue_id, v_candidate ->> 'fileTitle'),
        v_inventory.venue_id, v_candidate ->> 'sourceUrl',
        coalesce(v_candidate -> 'raw', '{}'::jsonb), v_candidate ->> 'checksum', coalesce(p_now, now())
      ) on conflict (data_source_id, external_id) do update set
        source_url = excluded.source_url, raw_payload = excluded.raw_payload,
        checksum = excluded.checksum, fetched_at = excluded.fetched_at
      returning * into v_source;
      if v_source.venue_id is distinct from v_inventory.venue_id
        or num_nonnulls(v_source.exhibition_id, v_source.artist_id, v_source.work_id) > 0 then
        raise exception 'Venue image Candidate source ownership mismatch';
      end if;
      insert into public.source_image_candidates(
        source_record_id, image_url, thumbnail_url, provider, stable_identifier,
        source_url, author, credit, license_short_name, license_url, usage_terms,
        candidate_entity_id, candidate_entity_label, candidate_match_confidence,
        candidate_match_threshold, candidate_kind, discovery_source,
        contents_rights_type, contents_access, review_status, rights_status,
        is_active, last_seen_at
      ) values (
        v_source.id, v_candidate ->> 'imageUrl', v_candidate ->> 'thumbnailUrl',
        'wikimedia_commons', v_candidate ->> 'fileTitle', v_candidate ->> 'sourceUrl',
        v_candidate ->> 'author', v_candidate ->> 'credit',
        v_candidate ->> 'licenseShortName', v_candidate ->> 'licenseUrl',
        v_candidate ->> 'usageTerms', coalesce(v_candidate ->> 'qid', v_inventory.venue_id::text),
        v_candidate ->> 'venueName', 1, 1, 'probable', v_candidate ->> 'discoverySource',
        v_candidate ->> 'licenseShortName', v_candidate ->> 'usageTerms',
        'unreviewed', 'needs_review', true, coalesce(p_now, now())
      );
      v_added := v_added + 1;
    end if;
    v_saved := v_saved + 1;
  end loop;

  select count(*) into v_primary_after from public.media_assets
  where venue_id = v_inventory.venue_id and is_primary;
  select count(*) into v_approved_after
  from public.source_image_candidates candidate
  join public.source_records source on source.id = candidate.source_record_id
  where source.venue_id = v_inventory.venue_id and candidate.rights_status = 'approved';
  if v_primary_after <> v_primary_before or v_approved_after <> v_approved_before then
    raise exception 'Venue image discovery mutated Primary or Rights state';
  end if;

  update public.venue_image_discovery_inventory set
    state = p_outcome, claimed_run_id = null, lease_expires_at = null,
    next_attempt_at = null, last_error = null,
    candidate_count = jsonb_array_length(p_candidates),
    provider_request_count = p_provider_request_count,
    provider_request_count_kind = p_provider_request_count_kind,
    provider_response_bytes = p_provider_response_bytes,
    provider_failure_count = p_provider_failure_count,
    discovery_trace = p_trace, completed_at = coalesce(p_now, now())
  where id = v_inventory.id;

  return jsonb_build_object('outcome', p_outcome, 'saved', v_saved, 'added', v_added,
    'primaryBefore', v_primary_before, 'primaryChanged', false,
    'storageObjectsWritten', 0, 'rightsApproved', 0, 'publicationChanged', false);
end;
$$;

create or replace function public.retry_venue_image_discovery_inventory(
  p_inventory_id uuid,
  p_run_id uuid,
  p_error text,
  p_retry_after_seconds integer default 60,
  p_max_attempts integer default 3,
  p_permanent boolean default false,
  p_now timestamptz default now()
)
returns public.venue_image_discovery_inventory
language plpgsql
security definer
set search_path = public
as $$
declare v_result public.venue_image_discovery_inventory%rowtype;
begin
  if p_retry_after_seconds not between 1 and 86400 or p_max_attempts not between 1 and 10 then
    raise exception 'Venue image discovery retry boundary is invalid';
  end if;
  if not exists (
    select 1 from public.venue_image_discovery_inventory inventory
    join public.import_runs run on run.id = p_run_id
    where inventory.id = p_inventory_id and inventory.claimed_run_id = p_run_id
      and run.status = 'running' and run.operation_type = 'wikimedia_venue_image_discovery'
      and run.metrics ->> 'scopeId' = inventory.scope_id::text
  ) then raise exception 'Venue image discovery retry run contract mismatch'; end if;
  update public.venue_image_discovery_inventory target set
    state = case when p_permanent or target.attempt_count >= p_max_attempts then 'permanent_failure' else 'retry' end,
    claimed_run_id = null, lease_expires_at = null,
    next_attempt_at = case when p_permanent or target.attempt_count >= p_max_attempts then null
      else coalesce(p_now, now()) + make_interval(secs => p_retry_after_seconds) end,
    last_error = left(coalesce(nullif(regexp_replace(p_error, '[\r\n\t]+', ' ', 'g'), ''), 'Venue image discovery failed'), 500),
    completed_at = case when p_permanent or target.attempt_count >= p_max_attempts then coalesce(p_now, now()) else null end
  where target.id = p_inventory_id and target.state = 'processing' and target.claimed_run_id = p_run_id
  returning target.* into v_result;
  if v_result.id is null then raise exception 'Venue image discovery retry ownership mismatch'; end if;
  return v_result;
end;
$$;

create or replace function public.release_venue_image_discovery_claims(
  p_run_id uuid,
  p_error text,
  p_now timestamptz default now()
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare v_count integer; v_run public.import_runs%rowtype;
begin
  select * into v_run from public.import_runs
  where id = p_run_id and status = 'running' and operation_type = 'wikimedia_venue_image_discovery' for update;
  if v_run.id is null
    or v_run.metrics ->> 'candidatePersistenceOnly' <> 'true'
    or v_run.metrics ->> 'primaryMutation' <> 'false'
    or v_run.metrics ->> 'storageMutation' <> 'false'
    or v_run.metrics ->> 'rightsApproval' <> 'false'
    or v_run.metrics ->> 'publicationMutation' <> 'false' then
    raise exception 'Venue image discovery release run contract mismatch';
  end if;
  update public.venue_image_discovery_inventory target set
    state = case when target.attempt_count >= 3 then 'permanent_failure' else 'retry' end,
    claimed_run_id = null, lease_expires_at = null,
    next_attempt_at = case when target.attempt_count >= 3 then null else coalesce(p_now, now()) + interval '60 seconds' end,
    last_error = left(coalesce(nullif(regexp_replace(p_error, '[\r\n\t]+', ' ', 'g'), ''), 'Venue image discovery run interrupted'), 500),
    completed_at = case when target.attempt_count >= 3 then coalesce(p_now, now()) else null end
  where target.state = 'processing' and target.claimed_run_id = p_run_id;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

create or replace function public.recover_stale_venue_image_discovery_run(
  p_run_id uuid,
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := coalesce(p_now, now());
  v_run public.import_runs%rowtype;
  v_released integer := 0;
begin
  select * into v_run from public.import_runs where id = p_run_id for update;
  if v_run.id is null or v_run.operation_type <> 'wikimedia_venue_image_discovery' or v_run.status <> 'running' then
    raise exception 'Venue image discovery run is not recoverable';
  end if;
  if v_run.started_at + interval '5 minutes' > v_now then
    raise exception 'Venue image discovery run is inside the active recovery grace period';
  end if;
  if exists (
    select 1 from public.venue_image_discovery_inventory inventory
    where inventory.state = 'processing' and inventory.claimed_run_id = p_run_id
      and inventory.lease_expires_at > v_now
  ) then raise exception 'Venue image discovery run still owns an active lease'; end if;
  v_released := public.release_venue_image_discovery_claims(
    p_run_id, 'Recovered expired Venue image discovery lease before controlled resume', v_now
  );
  update public.import_runs set status = 'failed', error_count = greatest(coalesce(error_count, 0), 1),
    errors = coalesce(errors, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
      'message', 'Recovered expired Venue image discovery run before controlled resume',
      'recoveredAt', v_now, 'releasedClaims', v_released
    )),
    metrics = coalesce(metrics, '{}'::jsonb) || jsonb_build_object(
      'staleRunRecovered', true, 'staleRunRecoveredAt', v_now, 'releasedClaims', v_released
    ), finished_at = v_now
  where id = p_run_id;
  return jsonb_build_object('runId', p_run_id, 'releasedClaims', v_released, 'recoveredAt', v_now);
end;
$$;

revoke all on function public.prepare_venue_image_discovery_scope(text, text, text, integer, integer, text, timestamptz) from public, anon, authenticated;
revoke all on function public.claim_venue_image_discovery_inventory(uuid, text, text, uuid, integer, integer, integer, timestamptz) from public, anon, authenticated;
revoke all on function public.settle_venue_image_discovery_inventory(uuid, uuid, text, jsonb, jsonb, integer, text, bigint, integer, timestamptz) from public, anon, authenticated;
revoke all on function public.retry_venue_image_discovery_inventory(uuid, uuid, text, integer, integer, boolean, timestamptz) from public, anon, authenticated;
revoke all on function public.release_venue_image_discovery_claims(uuid, text, timestamptz) from public, anon, authenticated;
revoke all on function public.recover_stale_venue_image_discovery_run(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.prepare_venue_image_discovery_scope(text, text, text, integer, integer, text, timestamptz) to service_role;
grant execute on function public.claim_venue_image_discovery_inventory(uuid, text, text, uuid, integer, integer, integer, timestamptz) to service_role;
grant execute on function public.settle_venue_image_discovery_inventory(uuid, uuid, text, jsonb, jsonb, integer, text, bigint, integer, timestamptz) to service_role;
grant execute on function public.retry_venue_image_discovery_inventory(uuid, uuid, text, integer, integer, boolean, timestamptz) to service_role;
grant execute on function public.release_venue_image_discovery_claims(uuid, text, timestamptz) to service_role;
grant execute on function public.recover_stale_venue_image_discovery_run(uuid, timestamptz) to service_role;

comment on table public.venue_image_discovery_scopes is
  'Immutable active-Keep Venue image discovery scopes. Exact content is externally checksummed and revalidated against the live eligibility ledger.';
comment on table public.venue_image_discovery_inventory is
  'Resumable Venue image Candidate discovery. Candidate metadata only; no Storage, Primary, Rights approval, or publication side effects.';
