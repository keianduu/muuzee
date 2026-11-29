-- Production-safe Artist manifest persistence and exact rank-window acquisition.
-- Large manifests are staged in bounded requests, then finalized atomically.

create table public.artist_seed_manifest_staging_items (
  generation_id uuid not null references public.import_runs(id) on delete cascade,
  rank integer not null check (rank between 1 and 5000),
  external_id text,
  identity_status text not null check (identity_status in ('qid_confirmed', 'review')),
  artist_name text not null check (btrim(artist_name) <> ''),
  evidence jsonb not null,
  created_at timestamptz not null default now(),
  primary key (generation_id, rank),
  unique (generation_id, external_id),
  check (external_id is null or external_id ~ '^Q[0-9]+$')
);

alter table public.artist_seed_manifest_staging_items enable row level security;
revoke all on table public.artist_seed_manifest_staging_items from public, anon, authenticated, service_role;
grant select, insert, delete on table public.artist_seed_manifest_staging_items to service_role;

create unique index import_runs_single_running_artist_initial_acquisition_uq
  on public.import_runs (operation_type)
  where operation_type = 'wikidata_artist_initial_acquisition' and status = 'running';

create or replace function public.stage_artist_seed_manifest_items(
  p_generation_id uuid,
  p_items jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  run public.import_runs%rowtype;
  item jsonb;
  expected_count integer;
  staged_count integer;
begin
  select * into run
  from public.import_runs candidate
  where candidate.id = p_generation_id
    and candidate.operation_type = 'artist_seed_manifest_generation'
    and candidate.status = 'running'
  for update;
  if run.id is null then
    raise exception 'Artist seed manifest generation is not active';
  end if;

  expected_count := run.requested_count;
  if expected_count is null or expected_count not between 1 and 5000
    or run.metrics ->> 'scope' is null
    or run.metrics ->> 'version' is null
    or run.metrics ->> 'checksum' !~ '^[0-9a-f]{64}$' then
    raise exception 'Artist seed manifest generation contract is invalid';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array'
    or jsonb_array_length(p_items) < 1
    or jsonb_array_length(p_items) > 50 then
    raise exception 'Artist seed manifest staging batch must contain 1 to 50 items';
  end if;

  for item in select value from jsonb_array_elements(p_items)
  loop
    if coalesce((item ->> 'rank')::integer, 0) not between 1 and expected_count
      or nullif(btrim(item ->> 'name'), '') is null
      or item ->> 'identityStatus' not in ('qid_confirmed', 'review')
      or (item ->> 'identityStatus' = 'qid_confirmed' and item ->> 'qid' !~ '^Q[0-9]+$')
      or (case
        when item ? 'primarySelectionCategory' is false then coalesce((item ->> 'verifiedExhibitionCount')::integer, 0) < 2
        when item ->> 'primarySelectionCategory' = 'exhibition' then coalesce((item ->> 'verifiedExhibitionCount')::integer, 0) < 2
        when item ->> 'primarySelectionCategory' = 'must_have' then
          jsonb_array_length(coalesce(item -> 'collectionEvidence', '[]'::jsonb)) = 0
          and jsonb_array_length(coalesce(item -> 'significanceEvidence', '[]'::jsonb)) = 0
        when item ->> 'primarySelectionCategory' = 'discovery' then
          coalesce((item ->> 'verifiedExhibitionCount')::integer, 0) < 1
          and jsonb_array_length(coalesce(item -> 'collectionEvidence', '[]'::jsonb)) = 0
          and jsonb_array_length(coalesce(item -> 'significanceEvidence', '[]'::jsonb)) = 0
        else true
      end) then
      raise exception 'Artist seed manifest staging item is invalid';
    end if;

    if exists (
      select 1
      from public.artist_seed_manifest_staging_items staged
      where staged.generation_id = p_generation_id
        and (staged.rank = (item ->> 'rank')::integer
          or (item ->> 'qid' is not null and staged.external_id = item ->> 'qid'))
        and (staged.rank is distinct from (item ->> 'rank')::integer
          or staged.external_id is distinct from item ->> 'qid'
          or staged.identity_status is distinct from item ->> 'identityStatus'
          or staged.artist_name is distinct from item ->> 'name'
          or staged.evidence is distinct from item)
    ) then
      raise exception 'Artist seed manifest staging item conflicts with existing staged evidence';
    end if;

    insert into public.artist_seed_manifest_staging_items (
      generation_id, rank, external_id, identity_status, artist_name, evidence
    ) values (
      p_generation_id, (item ->> 'rank')::integer, item ->> 'qid',
      item ->> 'identityStatus', item ->> 'name', item
    ) on conflict do nothing;
  end loop;

  select count(*) into staged_count
  from public.artist_seed_manifest_staging_items
  where generation_id = p_generation_id;
  return jsonb_build_object('generationId', p_generation_id, 'stagedCount', staged_count, 'expectedCount', expected_count);
end;
$$;

create or replace function public.finalize_artist_seed_manifest(
  p_generation_id uuid,
  p_metadata jsonb default '{}'::jsonb,
  p_seen_at timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  run public.import_runs%rowtype;
  v_manifest_id uuid;
  v_existing_manifest_id uuid;
  v_existing_checksum text;
  v_existing_data_source_id uuid;
  v_existing_metadata jsonb;
  v_scope text;
  v_version text;
  v_checksum text;
  item_count integer;
  resolved_count integer;
  review_count integer;
begin
  select * into run
  from public.import_runs candidate
  where candidate.id = p_generation_id
    and candidate.operation_type = 'artist_seed_manifest_generation'
    and candidate.status = 'running'
  for update;
  if run.id is null then
    raise exception 'Artist seed manifest generation is not active';
  end if;

  v_scope := run.metrics ->> 'scope';
  v_version := run.metrics ->> 'version';
  v_checksum := run.metrics ->> 'checksum';
  item_count := run.requested_count;
  if nullif(btrim(v_scope), '') is null or nullif(btrim(v_version), '') is null
    or v_checksum !~ '^[0-9a-f]{64}$' or item_count not between 1 and 5000 then
    raise exception 'Artist seed manifest generation contract is invalid';
  end if;

  if (select count(*) from public.artist_seed_manifest_staging_items where generation_id = p_generation_id) <> item_count
    or (select count(distinct rank) from public.artist_seed_manifest_staging_items where generation_id = p_generation_id) <> item_count
    or (select min(rank) from public.artist_seed_manifest_staging_items where generation_id = p_generation_id) <> 1
    or (select max(rank) from public.artist_seed_manifest_staging_items where generation_id = p_generation_id) <> item_count then
    raise exception 'Artist seed manifest staging membership is incomplete';
  end if;

  perform pg_advisory_xact_lock(hashtext(v_scope), hashtext(v_version));

  select id, checksum, data_source_id, metadata
  into v_existing_manifest_id, v_existing_checksum, v_existing_data_source_id, v_existing_metadata
  from public.artist_seed_manifests
  where scope = v_scope and version = v_version
  for update;

  select count(*) filter (where identity_status = 'qid_confirmed'),
         count(*) filter (where identity_status = 'review')
  into resolved_count, review_count
  from public.artist_seed_manifest_staging_items
  where generation_id = p_generation_id;

  if v_existing_manifest_id is not null then
    if v_existing_checksum is distinct from v_checksum then
      raise exception 'Artist seed manifest version already exists with a different checksum';
    end if;
    if v_existing_data_source_id is distinct from run.data_source_id then
      raise exception 'Artist seed manifest version belongs to a different data source';
    end if;
    if v_existing_metadata is distinct from coalesce(p_metadata, '{}'::jsonb) then
      raise exception 'Artist seed manifest version metadata is immutable';
    end if;
    if exists (
      select 1
      from public.artist_seed_manifest_staging_items staged
      full join public.artist_seed_manifest_items existing
        on existing.manifest_id = v_existing_manifest_id and existing.rank = staged.rank
      where staged.generation_id = p_generation_id
        and (existing.rank is null
          or staged.external_id is distinct from existing.external_id
          or staged.identity_status is distinct from existing.identity_status
          or staged.artist_name is distinct from existing.artist_name
          or staged.evidence is distinct from existing.evidence)
    ) or (select count(*) from public.artist_seed_manifest_items where manifest_id = v_existing_manifest_id) <> item_count then
      raise exception 'Artist seed manifest checksum cannot be reused with different membership';
    end if;

    update public.import_runs
    set status = 'completed', finished_at = now(), metrics = coalesce(metrics, '{}'::jsonb) || jsonb_build_object(
      'manifestScope', v_scope, 'manifestVersion', v_version,
      'manifestChecksum', v_checksum, 'manifestCount', item_count,
      'identityConfirmed', resolved_count, 'identityReview', review_count,
      'inventoryComplete', true, 'manifestReused', true,
      'unrelatedInventoryInactivated', 0
    ) where id = p_generation_id;
    delete from public.artist_seed_manifest_staging_items where generation_id = p_generation_id;
    return jsonb_build_object(
      'manifestId', v_existing_manifest_id, 'itemCount', item_count,
      'resolvedCount', resolved_count, 'reviewCount', review_count, 'reused', true
    );
  end if;

  insert into public.artist_seed_manifests (
    data_source_id, generation_run_id, scope, version, checksum,
    item_count, resolved_count, review_count, metadata
  ) values (
    run.data_source_id, p_generation_id, v_scope, v_version, v_checksum,
    item_count, resolved_count, review_count, coalesce(p_metadata, '{}'::jsonb)
  ) returning id into v_manifest_id;

  insert into public.artist_discovery_inventory (
    data_source_id, external_id, state, is_active, first_discovered_at,
    last_seen_at, last_seen_generation_id
  )
  select run.data_source_id, staged.external_id, 'pending', true,
    coalesce(p_seen_at, now()), coalesce(p_seen_at, now()), p_generation_id
  from public.artist_seed_manifest_staging_items staged
  where staged.generation_id = p_generation_id
    and staged.identity_status = 'qid_confirmed'
  on conflict (data_source_id, external_id) do update set
    is_active = true,
    last_seen_at = greatest(public.artist_discovery_inventory.last_seen_at, excluded.last_seen_at),
    last_seen_generation_id = excluded.last_seen_generation_id;

  insert into public.artist_seed_manifest_items (
    manifest_id, rank, external_id, identity_status, artist_name, evidence, inventory_id
  )
  select v_manifest_id, staged.rank, staged.external_id, staged.identity_status,
    staged.artist_name, staged.evidence, inventory.id
  from public.artist_seed_manifest_staging_items staged
  left join public.artist_discovery_inventory inventory
    on inventory.data_source_id = run.data_source_id
   and inventory.external_id = staged.external_id
  where staged.generation_id = p_generation_id
  order by staged.rank;

  update public.import_runs
  set status = 'completed', finished_at = now(), metrics = coalesce(metrics, '{}'::jsonb) || jsonb_build_object(
    'manifestScope', v_scope, 'manifestVersion', v_version,
    'manifestChecksum', v_checksum, 'manifestCount', item_count,
    'identityConfirmed', resolved_count, 'identityReview', review_count,
    'inventoryComplete', true, 'manifestReused', false,
    'unrelatedInventoryInactivated', 0
  ) where id = p_generation_id;
  delete from public.artist_seed_manifest_staging_items where generation_id = p_generation_id;

  return jsonb_build_object(
    'manifestId', v_manifest_id, 'itemCount', item_count,
    'resolvedCount', resolved_count, 'reviewCount', review_count, 'reused', false
  );
end;
$$;

-- Tighten the existing exact-manifest consumer to one approved rank window.
create or replace function public.claim_artist_seed_manifest_inventory(
  p_manifest_id uuid,
  p_manifest_version text,
  p_manifest_checksum text,
  p_run_id uuid,
  p_limit integer default 50,
  p_lease_seconds integer default 300,
  p_now timestamptz default now()
)
returns setof public.artist_discovery_inventory
language plpgsql
security definer
set search_path = public
as $$
declare
  effective_now timestamptz := coalesce(p_now, now());
  manifest public.artist_seed_manifests%rowtype;
  manifest_min_rank integer;
  manifest_max_rank integer;
begin
  select * into manifest from public.artist_seed_manifests candidate
  where candidate.id = p_manifest_id and candidate.version = p_manifest_version and candidate.checksum = p_manifest_checksum;
  if manifest.id is null then raise exception 'Artist seed manifest identity mismatch'; end if;

  select coalesce(nullif(run.metrics ->> 'manifestRankMin', '')::integer, 1),
         nullif(run.metrics ->> 'manifestRankMax', '')::integer
  into manifest_min_rank, manifest_max_rank
  from public.import_runs run
  where run.id = p_run_id
    and run.data_source_id = manifest.data_source_id
    and run.operation_type = 'wikidata_artist_initial_acquisition'
    and run.status = 'running'
    and run.metrics ->> 'manifestId' = p_manifest_id::text
    and run.metrics ->> 'manifestVersion' = p_manifest_version
    and run.metrics ->> 'manifestChecksum' = p_manifest_checksum;
  if not found then raise exception 'Artist manifest claim run contract mismatch'; end if;
  if manifest_max_rank is null or manifest_min_rank < 1 or manifest_min_rank > manifest_max_rank
    or manifest_max_rank > manifest.item_count then
    raise exception 'Artist manifest rank window is invalid';
  end if;

  return query
  with eligible as materialized (
    select inventory.id
    from public.artist_seed_manifest_items manifest_item
    join public.artist_discovery_inventory inventory on inventory.id = manifest_item.inventory_id
    where manifest_item.manifest_id = p_manifest_id
      and manifest_item.identity_status = 'qid_confirmed'
      and manifest_item.rank between manifest_min_rank and manifest_max_rank
      and inventory.data_source_id = manifest.data_source_id
      and inventory.is_active = true
      and ((inventory.state = 'pending' and (inventory.next_attempt_at is null or inventory.next_attempt_at <= effective_now))
        or (inventory.state = 'processing' and inventory.lease_expires_at <= effective_now))
    order by manifest_item.rank, inventory.id
    for update of inventory skip locked
    limit least(greatest(coalesce(p_limit, 50), 1), 50)
  ), claimed as (
    update public.artist_discovery_inventory inventory
    set state = 'processing', claimed_run_id = p_run_id,
      lease_expires_at = effective_now + make_interval(secs => least(greatest(coalesce(p_lease_seconds, 300), 1), 3600)),
      attempt_count = inventory.attempt_count + 1, last_attempt_at = effective_now,
      next_attempt_at = null, last_error = null
    from eligible where inventory.id = eligible.id returning inventory.*
  )
  select claimed.* from claimed
  join public.artist_seed_manifest_items manifest_item
    on manifest_item.manifest_id = p_manifest_id and manifest_item.inventory_id = claimed.id
  order by manifest_item.rank, claimed.id;
end;
$$;

create or replace function public.settle_wikidata_artist_manifest_batch(
  p_manifest_id uuid,
  p_manifest_version text,
  p_manifest_checksum text,
  p_run_id uuid,
  p_items jsonb default '[]'::jsonb,
  p_invalid jsonb default '[]'::jsonb,
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  item jsonb;
  manifest public.artist_seed_manifests%rowtype;
  manifest_min_rank integer;
  manifest_max_rank integer;
begin
  select * into manifest from public.artist_seed_manifests candidate
  where candidate.id = p_manifest_id and candidate.version = p_manifest_version and candidate.checksum = p_manifest_checksum;
  if manifest.id is null then raise exception 'Artist seed manifest identity mismatch'; end if;

  select coalesce(nullif(run.metrics ->> 'manifestRankMin', '')::integer, 1),
         nullif(run.metrics ->> 'manifestRankMax', '')::integer
  into manifest_min_rank, manifest_max_rank
  from public.import_runs run
  where run.id = p_run_id
    and run.data_source_id = manifest.data_source_id
    and run.operation_type = 'wikidata_artist_initial_acquisition'
    and run.status = 'running'
    and run.metrics ->> 'manifestId' = p_manifest_id::text
    and run.metrics ->> 'manifestVersion' = p_manifest_version
    and run.metrics ->> 'manifestChecksum' = p_manifest_checksum;
  if not found then raise exception 'Artist manifest settlement run contract mismatch'; end if;
  if manifest_max_rank is null or manifest_min_rank < 1 or manifest_min_rank > manifest_max_rank
    or manifest_max_rank > manifest.item_count then
    raise exception 'Artist manifest rank window is invalid';
  end if;

  if jsonb_typeof(coalesce(p_items, '[]'::jsonb)) is distinct from 'array'
    or jsonb_typeof(coalesce(p_invalid, '[]'::jsonb)) is distinct from 'array'
    or jsonb_array_length(coalesce(p_items, '[]'::jsonb)) + jsonb_array_length(coalesce(p_invalid, '[]'::jsonb)) < 1
    or jsonb_array_length(coalesce(p_items, '[]'::jsonb)) + jsonb_array_length(coalesce(p_invalid, '[]'::jsonb)) > 5 then
    raise exception 'Artist manifest settlement must contain 1 to 5 items';
  end if;

  for item in
    select value from jsonb_array_elements(coalesce(p_items, '[]'::jsonb))
    union all select value from jsonb_array_elements(coalesce(p_invalid, '[]'::jsonb))
  loop
    if not exists (
      select 1 from public.artist_seed_manifest_items manifest_item
      where manifest_item.manifest_id = p_manifest_id
        and manifest_item.inventory_id = (item ->> 'inventoryId')::uuid
        and manifest_item.external_id = item ->> 'externalId'
        and manifest_item.identity_status = 'qid_confirmed'
        and manifest_item.rank between manifest_min_rank and manifest_max_rank
    ) then
      raise exception 'Artist settlement item is outside the exact manifest run boundary';
    end if;
  end loop;
  return public.settle_wikidata_artist_inventory_batch(p_run_id, p_items, p_invalid, p_now);
end;
$$;

revoke all on function public.stage_artist_seed_manifest_items(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.finalize_artist_seed_manifest(uuid, jsonb, timestamptz) from public, anon, authenticated;
revoke all on function public.claim_artist_seed_manifest_inventory(uuid, text, text, uuid, integer, integer, timestamptz) from public, anon, authenticated;
revoke all on function public.settle_wikidata_artist_manifest_batch(uuid, text, text, uuid, jsonb, jsonb, timestamptz) from public, anon, authenticated;
grant execute on function public.stage_artist_seed_manifest_items(uuid, jsonb) to service_role;
grant execute on function public.finalize_artist_seed_manifest(uuid, jsonb, timestamptz) to service_role;
grant execute on function public.claim_artist_seed_manifest_inventory(uuid, text, text, uuid, integer, integer, timestamptz) to service_role;
grant execute on function public.settle_wikidata_artist_manifest_batch(uuid, text, text, uuid, jsonb, jsonb, timestamptz) to service_role;

comment on table public.artist_seed_manifest_staging_items is
  'Bounded, resumable staging for immutable Artist manifests; finalized membership is committed atomically.';
comment on function public.stage_artist_seed_manifest_items(uuid, jsonb) is
  'Stages up to 50 immutable Artist manifest items for one active generation run.';
comment on function public.finalize_artist_seed_manifest(uuid, jsonb, timestamptz) is
  'Atomically finalizes a complete staged Artist manifest while preserving existing Inventory and active claims.';
comment on function public.claim_artist_seed_manifest_inventory(uuid, text, text, uuid, integer, integer, timestamptz) is
  'Claims at most 50 Artist Inventory rows inside the run-bound exact Manifest rank window.';
comment on function public.settle_wikidata_artist_manifest_batch(uuid, text, text, uuid, jsonb, jsonb, timestamptz) is
  'Settles at most five Artist rows inside the run-bound exact Manifest rank window.';
