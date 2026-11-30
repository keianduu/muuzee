-- Resumable Artist image-candidate discovery for the immutable Artist seed
-- manifest. This stage persists reference metadata only: it never downloads an
-- image binary, creates media_assets, changes Primary, approves Rights, or
-- publishes an Artist.

create table public.artist_image_discovery_inventory (
  id uuid primary key default gen_random_uuid(),
  manifest_id uuid not null references public.artist_seed_manifests(id) on delete restrict,
  manifest_rank integer not null check (manifest_rank > 0),
  artist_inventory_id uuid not null references public.artist_discovery_inventory(id) on delete restrict,
  artist_id uuid not null references public.artists(id) on delete cascade,
  wikidata_source_record_id uuid not null references public.source_records(id) on delete restrict,
  external_id text not null check (external_id ~ '^Q[0-9]+$'),
  state text not null default 'pending'
    check (state in ('pending', 'processing', 'retry', 'completed', 'no_candidate', 'permanent_failure')),
  claimed_run_id uuid references public.import_runs(id) on delete set null,
  lease_expires_at timestamptz,
  attempt_count integer not null default 0 check (attempt_count >= 0),
  next_attempt_at timestamptz,
  last_attempt_at timestamptz,
  last_error text,
  candidate_count integer not null default 0 check (candidate_count between 0 and 1),
  discovery_source text check (discovery_source is null or discovery_source in (
    'wikidata_p18', 'wikipedia_article', 'commons_category'
  )),
  provider_request_count integer not null default 0 check (provider_request_count >= 0),
  provider_response_bytes bigint not null default 0 check (provider_response_bytes >= 0),
  discovery_trace jsonb not null default '[]'::jsonb,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (manifest_id, manifest_rank),
  unique (manifest_id, external_id),
  unique (manifest_id, artist_id),
  check (
    (state = 'processing' and claimed_run_id is not null and lease_expires_at is not null)
    or
    (state <> 'processing' and claimed_run_id is null and lease_expires_at is null)
  ),
  check (
    (state in ('completed', 'no_candidate', 'permanent_failure') and completed_at is not null)
    or
    (state not in ('completed', 'no_candidate', 'permanent_failure') and completed_at is null)
  )
);

create index artist_image_discovery_inventory_claim_idx
  on public.artist_image_discovery_inventory (
    manifest_id, state, next_attempt_at, lease_expires_at, manifest_rank
  );

create index artist_image_discovery_inventory_artist_idx
  on public.artist_image_discovery_inventory (artist_id);

create unique index import_runs_single_running_artist_image_discovery_uq
  on public.import_runs ((operation_type))
  where operation_type = 'wikidata_artist_image_discovery' and status = 'running';

create trigger artist_image_discovery_inventory_updated_at
before update on public.artist_image_discovery_inventory
for each row execute function public.set_updated_at();

alter table public.artist_image_discovery_inventory enable row level security;
revoke all on table public.artist_image_discovery_inventory from public, anon, authenticated, service_role;
grant select, insert, update, delete on table public.artist_image_discovery_inventory to service_role;

create or replace function public.bootstrap_artist_image_discovery_inventory(
  p_manifest_id uuid,
  p_manifest_version text,
  p_manifest_checksum text,
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_manifest public.artist_seed_manifests%rowtype;
  v_expected integer;
  v_inserted integer;
begin
  select * into v_manifest
  from public.artist_seed_manifests manifest
  where manifest.id = p_manifest_id
    and manifest.version = p_manifest_version
    and manifest.checksum = p_manifest_checksum
  for share;

  if v_manifest.id is null then
    raise exception 'Artist image discovery Manifest contract mismatch';
  end if;

  -- Fail closed before inserting if any processed Manifest member lacks exact
  -- Artist/QID/source ownership. Review and invalid members are intentionally
  -- excluded from image discovery.
  if exists (
    select 1
    from public.artist_seed_manifest_items item
    join public.artist_discovery_inventory inventory on inventory.id = item.inventory_id
    left join public.source_records source
      on source.data_source_id = v_manifest.data_source_id
     and source.external_id = item.external_id
    where item.manifest_id = v_manifest.id
      and inventory.state = 'processed'
      and (
        inventory.linked_artist_id is null
        or source.id is null
        or source.artist_id is distinct from inventory.linked_artist_id
        or source.external_id is distinct from inventory.external_id
        or num_nonnulls(source.exhibition_id, source.venue_id, source.work_id) > 0
      )
  ) then
    raise exception 'Artist image discovery source ownership mismatch';
  end if;

  select count(*) into v_expected
  from public.artist_seed_manifest_items item
  join public.artist_discovery_inventory inventory on inventory.id = item.inventory_id
  where item.manifest_id = v_manifest.id
    and inventory.state = 'processed';

  insert into public.artist_image_discovery_inventory (
    manifest_id, manifest_rank, artist_inventory_id, artist_id,
    wikidata_source_record_id, external_id, state, created_at, updated_at
  )
  select
    v_manifest.id, item.rank, inventory.id, inventory.linked_artist_id,
    source.id, item.external_id, 'pending', coalesce(p_now, now()), coalesce(p_now, now())
  from public.artist_seed_manifest_items item
  join public.artist_discovery_inventory inventory on inventory.id = item.inventory_id
  join public.source_records source
    on source.data_source_id = v_manifest.data_source_id
   and source.external_id = item.external_id
   and source.artist_id = inventory.linked_artist_id
  where item.manifest_id = v_manifest.id
    and inventory.state = 'processed'
  on conflict (manifest_id, external_id) do nothing;

  get diagnostics v_inserted = row_count;

  if (
    select count(*)
    from public.artist_image_discovery_inventory target
    where target.manifest_id = v_manifest.id
  ) <> v_expected then
    raise exception 'Artist image discovery bootstrap count mismatch';
  end if;

  if exists (
    select 1
    from public.artist_image_discovery_inventory target
    left join public.artist_seed_manifest_items item
      on item.manifest_id = target.manifest_id
     and item.rank = target.manifest_rank
     and item.external_id = target.external_id
    left join public.artist_discovery_inventory inventory
      on inventory.id = item.inventory_id
    left join public.source_records source
      on source.id = target.wikidata_source_record_id
    where target.manifest_id = v_manifest.id
      and (
        item.inventory_id is null
        or target.artist_inventory_id is distinct from inventory.id
        or target.artist_id is distinct from inventory.linked_artist_id
        or source.data_source_id is distinct from v_manifest.data_source_id
        or source.external_id is distinct from target.external_id
        or source.artist_id is distinct from target.artist_id
        or num_nonnulls(source.exhibition_id, source.venue_id, source.work_id) > 0
      )
  ) then
    raise exception 'Artist image discovery existing Inventory ownership mismatch';
  end if;

  return jsonb_build_object(
    'manifestId', v_manifest.id,
    'eligibleCount', v_expected,
    'insertedCount', v_inserted,
    'existingCount', v_expected - v_inserted
  );
end;
$$;

create or replace function public.claim_artist_image_discovery_inventory(
  p_manifest_id uuid,
  p_manifest_version text,
  p_manifest_checksum text,
  p_run_id uuid,
  p_rank_min integer default 1,
  p_rank_max integer default 4715,
  p_limit integer default 20,
  p_lease_seconds integer default 300,
  p_now timestamptz default now()
)
returns setof public.artist_image_discovery_inventory
language plpgsql
security definer
set search_path = public
as $$
declare
  v_manifest public.artist_seed_manifests%rowtype;
begin
  if p_limit not between 1 and 50
    or p_lease_seconds not between 30 and 900
    or p_rank_min < 1
    or p_rank_max < p_rank_min then
    raise exception 'Artist image discovery claim boundary is invalid';
  end if;

  select * into v_manifest
  from public.artist_seed_manifests manifest
  where manifest.id = p_manifest_id
    and manifest.version = p_manifest_version
    and manifest.checksum = p_manifest_checksum;
  if v_manifest.id is null then
    raise exception 'Artist image discovery Manifest contract mismatch';
  end if;
  if p_rank_max > v_manifest.item_count then
    raise exception 'Artist image discovery rank boundary is invalid';
  end if;

  if not exists (
    select 1 from public.import_runs run
    where run.id = p_run_id
      and run.status = 'running'
      and run.operation_type = 'wikidata_artist_image_discovery'
      and run.metrics ->> 'manifestId' = p_manifest_id::text
      and run.metrics ->> 'manifestVersion' = p_manifest_version
      and run.metrics ->> 'manifestChecksum' = p_manifest_checksum
      and (run.metrics ->> 'manifestRankMin')::integer = p_rank_min
      and (run.metrics ->> 'manifestRankMax')::integer = p_rank_max
      and run.metrics ->> 'candidatePersistenceOnly' = 'true'
      and run.metrics ->> 'primaryMutation' = 'false'
      and run.metrics ->> 'storageMutation' = 'false'
      and run.metrics ->> 'rightsApproval' = 'false'
  ) then
    raise exception 'Artist image discovery run contract mismatch';
  end if;

  return query
  with candidates as (
    select target.id
    from public.artist_image_discovery_inventory target
    where target.manifest_id = p_manifest_id
      and target.manifest_rank between p_rank_min and p_rank_max
      and (
        (target.state in ('pending', 'retry') and (target.next_attempt_at is null or target.next_attempt_at <= coalesce(p_now, now())))
        or
        (target.state = 'processing' and target.lease_expires_at < coalesce(p_now, now()))
      )
    order by target.manifest_rank
    for update skip locked
    limit p_limit
  )
  update public.artist_image_discovery_inventory target
  set state = 'processing',
      claimed_run_id = p_run_id,
      lease_expires_at = coalesce(p_now, now()) + make_interval(secs => p_lease_seconds),
      attempt_count = target.attempt_count + 1,
      last_attempt_at = coalesce(p_now, now()),
      next_attempt_at = null,
      last_error = null
  from candidates
  where target.id = candidates.id
  returning target.*;
end;
$$;

create or replace function public.settle_artist_image_discovery_inventory(
  p_run_id uuid,
  p_inventory_id uuid,
  p_outcome text,
  p_candidates jsonb default '[]'::jsonb,
  p_trace jsonb default '[]'::jsonb,
  p_provider_request_count integer default 0,
  p_provider_response_bytes bigint default 0,
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_inventory public.artist_image_discovery_inventory%rowtype;
  v_candidate jsonb;
  v_source public.source_records%rowtype;
  v_commons_source_id uuid;
  v_saved integer := 0;
  v_added integer := 0;
  v_existing_candidate_id uuid;
  v_primary_count integer;
begin
  if p_outcome not in ('completed', 'no_candidate')
    or jsonb_typeof(coalesce(p_candidates, '[]'::jsonb)) is distinct from 'array'
    or jsonb_array_length(coalesce(p_candidates, '[]'::jsonb)) > 1
    or jsonb_typeof(coalesce(p_trace, '[]'::jsonb)) is distinct from 'array'
    or coalesce(p_provider_request_count, -1) < 0
    or coalesce(p_provider_response_bytes, -1) < 0 then
    raise exception 'Artist image discovery settlement payload is invalid';
  end if;
  if (p_outcome = 'completed' and jsonb_array_length(p_candidates) < 1)
    or (p_outcome = 'no_candidate' and jsonb_array_length(p_candidates) <> 0) then
    raise exception 'Artist image discovery outcome does not match candidates';
  end if;

  select * into v_inventory
  from public.artist_image_discovery_inventory target
  where target.id = p_inventory_id
  for update;
  if v_inventory.id is null
    or v_inventory.state <> 'processing'
    or v_inventory.claimed_run_id is distinct from p_run_id
    or v_inventory.lease_expires_at < coalesce(p_now, now()) then
    raise exception 'Artist image discovery claim ownership mismatch';
  end if;

  if not exists (
    select 1 from public.import_runs run
    join public.artist_seed_manifests manifest on manifest.id = v_inventory.manifest_id
    where run.id = p_run_id
      and run.status = 'running'
      and run.operation_type = 'wikidata_artist_image_discovery'
      and run.metrics ->> 'manifestId' = manifest.id::text
      and run.metrics ->> 'manifestVersion' = manifest.version
      and run.metrics ->> 'manifestChecksum' = manifest.checksum
      and v_inventory.manifest_rank between
        (run.metrics ->> 'manifestRankMin')::integer and
        (run.metrics ->> 'manifestRankMax')::integer
      and run.metrics ->> 'candidatePersistenceOnly' = 'true'
      and run.metrics ->> 'primaryMutation' = 'false'
      and run.metrics ->> 'storageMutation' = 'false'
      and run.metrics ->> 'rightsApproval' = 'false'
  ) then
    raise exception 'Artist image discovery run contract mismatch';
  end if;

  if not exists (
    select 1 from public.source_records source
    where source.id = v_inventory.wikidata_source_record_id
      and source.artist_id = v_inventory.artist_id
      and source.external_id = v_inventory.external_id
      and num_nonnulls(source.exhibition_id, source.venue_id, source.work_id) = 0
  ) then
    raise exception 'Artist image discovery source ownership mismatch';
  end if;

  select count(*) into v_primary_count
  from public.media_assets asset
  where asset.artist_id = v_inventory.artist_id and asset.is_primary;

  select id into v_commons_source_id
  from public.data_sources where key = 'wikimedia_commons';
  if v_commons_source_id is null then
    raise exception 'Wikimedia Commons data source is missing';
  end if;

  for v_candidate in select value from jsonb_array_elements(p_candidates) loop
    if nullif(v_candidate ->> 'fileTitle', '') is null
      or nullif(v_candidate ->> 'imageUrl', '') is null
      or nullif(v_candidate ->> 'sourceUrl', '') is null
      or v_candidate ->> 'discoverySource' not in ('wikidata_p18', 'wikipedia_article', 'commons_category')
      or v_candidate ->> 'subjectType' not in ('portrait_photo', 'artist_at_work', 'self_portrait', 'portrait_artwork', 'other') then
      raise exception 'Artist image candidate payload is invalid';
    end if;

    -- Serialize this settlement against another image-discovery settlement for
    -- the same Artist, then fail closed if a different Candidate already
    -- exists. The acquisition contract permits at most one Candidate per
    -- Artist and idempotent refresh of that same Commons file only.
    perform 1 from public.artists artist
    where artist.id = v_inventory.artist_id
    for update;

    if exists (
      select 1
      from public.source_image_candidates existing
      join public.source_records existing_source on existing_source.id = existing.source_record_id
      where existing_source.artist_id = v_inventory.artist_id
        and not (
          existing.provider = 'wikimedia_commons'
          and existing.stable_identifier = v_candidate ->> 'fileTitle'
          and existing_source.data_source_id = v_commons_source_id
          and existing_source.external_id = format(
            'artist:%s:%s:%s', v_inventory.artist_id, v_inventory.external_id, v_candidate ->> 'fileTitle'
          )
        )
    ) then
      raise exception 'Artist image discovery one-Candidate contract mismatch';
    end if;

    select * into v_source
    from public.source_records source
    where source.data_source_id = v_commons_source_id
      and source.external_id = format(
        'artist:%s:%s:%s', v_inventory.artist_id, v_inventory.external_id, v_candidate ->> 'fileTitle'
      )
    for update;

    if v_source.id is not null and (
      v_source.artist_id is distinct from v_inventory.artist_id
      or num_nonnulls(v_source.exhibition_id, v_source.venue_id, v_source.work_id) > 0
    ) then
      raise exception 'Artist image candidate source ownership mismatch';
    end if;

    insert into public.source_records (
      data_source_id, external_id, artist_id, source_url, raw_payload, checksum, fetched_at
    ) values (
      v_commons_source_id,
      format('artist:%s:%s:%s', v_inventory.artist_id, v_inventory.external_id, v_candidate ->> 'fileTitle'),
      v_inventory.artist_id,
      v_candidate ->> 'sourceUrl',
      coalesce(v_candidate -> 'raw', '{}'::jsonb),
      v_candidate ->> 'checksum',
      coalesce(p_now, now())
    )
    on conflict (data_source_id, external_id) do update set
      source_url = excluded.source_url,
      raw_payload = excluded.raw_payload,
      checksum = excluded.checksum,
      fetched_at = excluded.fetched_at
    returning * into v_source;

    select candidate.id into v_existing_candidate_id
    from public.source_image_candidates candidate
    where candidate.source_record_id = v_source.id
      and candidate.provider = 'wikimedia_commons'
      and candidate.stable_identifier = v_candidate ->> 'fileTitle';

    insert into public.source_image_candidates (
      source_record_id, image_url, thumbnail_url, provider, stable_identifier,
      source_url, author, credit, license_short_name, license_url, usage_terms,
      candidate_entity_id, candidate_entity_label, candidate_match_confidence,
      candidate_match_threshold, candidate_kind, image_subject_type,
      discovery_source, contents_rights_type, contents_access,
      review_status, rights_status, is_active, last_seen_at
    ) values (
      v_source.id, v_candidate ->> 'imageUrl', v_candidate ->> 'thumbnailUrl',
      'wikimedia_commons', v_candidate ->> 'fileTitle', v_candidate ->> 'sourceUrl',
      v_candidate ->> 'author', v_candidate ->> 'credit',
      v_candidate ->> 'licenseShortName', v_candidate ->> 'licenseUrl',
      v_candidate ->> 'usageTerms', v_inventory.external_id,
      v_candidate ->> 'artistName', 1, 1, 'probable',
      v_candidate ->> 'subjectType', v_candidate ->> 'discoverySource',
      v_candidate ->> 'licenseShortName', v_candidate ->> 'usageTerms',
      'unreviewed', 'needs_review', true, coalesce(p_now, now())
    )
    on conflict (source_record_id, provider, stable_identifier) do update set
      image_url = excluded.image_url,
      thumbnail_url = excluded.thumbnail_url,
      source_url = excluded.source_url,
      author = excluded.author,
      credit = excluded.credit,
      license_short_name = excluded.license_short_name,
      license_url = excluded.license_url,
      usage_terms = excluded.usage_terms,
      candidate_entity_id = excluded.candidate_entity_id,
      candidate_entity_label = excluded.candidate_entity_label,
      candidate_match_confidence = excluded.candidate_match_confidence,
      candidate_match_threshold = excluded.candidate_match_threshold,
      candidate_kind = excluded.candidate_kind,
      image_subject_type = excluded.image_subject_type,
      discovery_source = excluded.discovery_source,
      contents_rights_type = excluded.contents_rights_type,
      contents_access = excluded.contents_access,
      last_seen_at = excluded.last_seen_at;

    v_saved := v_saved + 1;
    if v_existing_candidate_id is null then v_added := v_added + 1; end if;
  end loop;

  -- Candidate persistence intentionally does not call the shared Primary
  -- registration path. That path downloads a binary, writes Storage/media_assets,
  -- and requires a separate explicit Rights decision.
  update public.artist_image_discovery_inventory target
  set state = p_outcome,
      claimed_run_id = null,
      lease_expires_at = null,
      next_attempt_at = null,
      last_error = null,
      candidate_count = jsonb_array_length(p_candidates),
      discovery_source = case when jsonb_array_length(p_candidates) > 0 then p_candidates -> 0 ->> 'discoverySource' else null end,
      provider_request_count = p_provider_request_count,
      provider_response_bytes = p_provider_response_bytes,
      discovery_trace = p_trace,
      completed_at = coalesce(p_now, now())
  where target.id = v_inventory.id;

  return jsonb_build_object(
    'outcome', p_outcome,
    'saved', v_saved,
    'added', v_added,
    'primaryBefore', v_primary_count,
    'primaryChanged', false,
    'storageObjectsWritten', 0,
    'rightsApproved', 0
  );
end;
$$;

create or replace function public.retry_artist_image_discovery_inventory(
  p_inventory_id uuid,
  p_run_id uuid,
  p_error text,
  p_retry_after_seconds integer default 60,
  p_max_attempts integer default 3,
  p_permanent boolean default false,
  p_now timestamptz default now()
)
returns public.artist_image_discovery_inventory
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result public.artist_image_discovery_inventory%rowtype;
begin
  if p_retry_after_seconds not between 1 and 86400 or p_max_attempts not between 1 and 10 then
    raise exception 'Artist image discovery retry boundary is invalid';
  end if;
  if not exists (
    select 1
    from public.artist_image_discovery_inventory inventory
    join public.import_runs run on run.id = p_run_id
    join public.artist_seed_manifests manifest on manifest.id = inventory.manifest_id
    where inventory.id = p_inventory_id
      and run.status = 'running'
      and run.operation_type = 'wikidata_artist_image_discovery'
      and run.metrics ->> 'manifestId' = manifest.id::text
      and run.metrics ->> 'manifestVersion' = manifest.version
      and run.metrics ->> 'manifestChecksum' = manifest.checksum
      and inventory.manifest_rank between
        (run.metrics ->> 'manifestRankMin')::integer and
        (run.metrics ->> 'manifestRankMax')::integer
  ) then
    raise exception 'Artist image discovery retry run contract mismatch';
  end if;

  update public.artist_image_discovery_inventory target
  set state = case when p_permanent or target.attempt_count >= p_max_attempts then 'permanent_failure' else 'retry' end,
      claimed_run_id = null,
      lease_expires_at = null,
      next_attempt_at = case when p_permanent or target.attempt_count >= p_max_attempts then null else coalesce(p_now, now()) + make_interval(secs => p_retry_after_seconds) end,
      last_error = left(coalesce(nullif(regexp_replace(p_error, '[\r\n\t]+', ' ', 'g'), ''), 'Artist image discovery failed'), 500),
      completed_at = case when p_permanent or target.attempt_count >= p_max_attempts then coalesce(p_now, now()) else null end
  where target.id = p_inventory_id
    and target.state = 'processing'
    and target.claimed_run_id = p_run_id
  returning target.* into v_result;
  if v_result.id is null then
    raise exception 'Artist image discovery retry ownership mismatch';
  end if;
  return v_result;
end;
$$;

create or replace function public.release_artist_image_discovery_claims(
  p_run_id uuid,
  p_error text,
  p_now timestamptz default now()
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
  v_run public.import_runs%rowtype;
begin
  select * into v_run
  from public.import_runs run
  where run.id = p_run_id
    and run.status = 'running'
    and run.operation_type = 'wikidata_artist_image_discovery'
  for update;
  if v_run.id is null then
    raise exception 'Artist image discovery release run contract mismatch';
  end if;

  if nullif(v_run.metrics ->> 'manifestId', '') is null
    or (v_run.metrics ->> 'manifestRankMin')::integer is null
    or (v_run.metrics ->> 'manifestRankMax')::integer is null
    or v_run.metrics ->> 'candidatePersistenceOnly' <> 'true'
    or v_run.metrics ->> 'primaryMutation' <> 'false'
    or v_run.metrics ->> 'storageMutation' <> 'false'
    or v_run.metrics ->> 'rightsApproval' <> 'false' then
    raise exception 'Artist image discovery release run metrics mismatch';
  end if;

  if exists (
    select 1
    from public.artist_image_discovery_inventory target
    where target.state = 'processing'
      and target.claimed_run_id = p_run_id
      and (
        target.manifest_id::text is distinct from (v_run.metrics ->> 'manifestId')
        or target.manifest_rank not between
          (v_run.metrics ->> 'manifestRankMin')::integer and
          (v_run.metrics ->> 'manifestRankMax')::integer
      )
  ) then
    raise exception 'Artist image discovery release rank contract mismatch';
  end if;

  update public.artist_image_discovery_inventory target
  set state = case when target.attempt_count >= 3 then 'permanent_failure' else 'retry' end,
      claimed_run_id = null,
      lease_expires_at = null,
      next_attempt_at = case when target.attempt_count >= 3 then null else coalesce(p_now, now()) + interval '60 seconds' end,
      last_error = left(coalesce(nullif(regexp_replace(p_error, '[\r\n\t]+', ' ', 'g'), ''), 'Artist image discovery run interrupted'), 500),
      completed_at = case when target.attempt_count >= 3 then coalesce(p_now, now()) else null end
  where target.state = 'processing'
    and target.claimed_run_id = p_run_id;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

create or replace function public.recover_stale_artist_image_discovery_run(
  p_run_id uuid,
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  effective_now timestamptz := coalesce(p_now, now());
  target_run public.import_runs%rowtype;
  released_count integer := 0;
begin
  select * into target_run
  from public.import_runs run
  where run.id = p_run_id
  for update;

  if not found
    or target_run.operation_type <> 'wikidata_artist_image_discovery'
    or target_run.status <> 'running' then
    raise exception 'Artist image discovery run is not recoverable';
  end if;

  if target_run.started_at + interval '5 minutes' > effective_now then
    raise exception 'Artist image discovery run is inside the active recovery grace period';
  end if;

  if exists (
    select 1
    from public.artist_image_discovery_inventory inventory
    where inventory.state = 'processing'
      and inventory.claimed_run_id = p_run_id
      and inventory.lease_expires_at > effective_now
  ) then
    raise exception 'Artist image discovery run still owns an active lease';
  end if;

  released_count := public.release_artist_image_discovery_claims(
    p_run_id,
    'Recovered expired Artist image discovery lease before controlled resume',
    effective_now
  );

  update public.import_runs run
  set status = 'failed',
      error_count = greatest(coalesce(run.error_count, 0), 1),
      errors = coalesce(run.errors, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
        'message', 'Recovered expired Artist image discovery run before controlled resume',
        'recoveredAt', effective_now,
        'releasedClaims', released_count
      )),
      metrics = coalesce(run.metrics, '{}'::jsonb) || jsonb_build_object(
        'staleRunRecovered', true,
        'staleRunRecoveredAt', effective_now,
        'releasedClaims', released_count
      ),
      finished_at = effective_now
  where run.id = p_run_id;

  return jsonb_build_object(
    'runId', p_run_id,
    'releasedClaims', released_count,
    'recoveredAt', effective_now
  );
end;
$$;

revoke all on function public.bootstrap_artist_image_discovery_inventory(uuid, text, text, timestamptz) from public, anon, authenticated;
revoke all on function public.claim_artist_image_discovery_inventory(uuid, text, text, uuid, integer, integer, integer, integer, timestamptz) from public, anon, authenticated;
revoke all on function public.settle_artist_image_discovery_inventory(uuid, uuid, text, jsonb, jsonb, integer, bigint, timestamptz) from public, anon, authenticated;
revoke all on function public.retry_artist_image_discovery_inventory(uuid, uuid, text, integer, integer, boolean, timestamptz) from public, anon, authenticated;
revoke all on function public.release_artist_image_discovery_claims(uuid, text, timestamptz) from public, anon, authenticated;
revoke all on function public.recover_stale_artist_image_discovery_run(uuid, timestamptz) from public, anon, authenticated;

grant execute on function public.bootstrap_artist_image_discovery_inventory(uuid, text, text, timestamptz) to service_role;
grant execute on function public.claim_artist_image_discovery_inventory(uuid, text, text, uuid, integer, integer, integer, integer, timestamptz) to service_role;
grant execute on function public.settle_artist_image_discovery_inventory(uuid, uuid, text, jsonb, jsonb, integer, bigint, timestamptz) to service_role;
grant execute on function public.retry_artist_image_discovery_inventory(uuid, uuid, text, integer, integer, boolean, timestamptz) to service_role;
grant execute on function public.release_artist_image_discovery_claims(uuid, text, timestamptz) to service_role;
grant execute on function public.recover_stale_artist_image_discovery_run(uuid, timestamptz) to service_role;

comment on table public.artist_image_discovery_inventory is
  'Manifest-bound, resumable Artist image candidate discovery. Candidate metadata only; no Storage, Primary, Rights approval, or publication side effects.';
