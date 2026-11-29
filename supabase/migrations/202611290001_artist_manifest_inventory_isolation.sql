-- Bind Artist Inventory consumption to one exact versioned/checksummed seed
-- manifest. This prevents a hosted v2 run from claiming unrelated pending v1
-- Inventory rows that share the Wikidata data source.

create index artist_seed_manifest_items_inventory_idx
  on public.artist_seed_manifest_items (manifest_id, inventory_id, rank)
  where inventory_id is not null;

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
  manifest_max_rank integer;
begin
  select * into manifest
  from public.artist_seed_manifests candidate
  where candidate.id = p_manifest_id
    and candidate.version = p_manifest_version
    and candidate.checksum = p_manifest_checksum;
  if manifest.id is null then
    raise exception 'Artist seed manifest identity mismatch';
  end if;

  select nullif(run.metrics ->> 'manifestRankMax', '')::integer
  into manifest_max_rank
  from public.import_runs run
  where run.id = p_run_id
      and run.data_source_id = manifest.data_source_id
      and run.operation_type = 'wikidata_artist_initial_acquisition'
      and run.status = 'running'
      and run.metrics ->> 'manifestId' = p_manifest_id::text
      and run.metrics ->> 'manifestVersion' = p_manifest_version
      and run.metrics ->> 'manifestChecksum' = p_manifest_checksum
  ;
  if not found then
    raise exception 'Artist manifest claim run contract mismatch';
  end if;
  if manifest_max_rank is not null
    and (manifest_max_rank < 1 or manifest_max_rank > manifest.item_count) then
    raise exception 'Artist manifest rank boundary is invalid';
  end if;

  return query
  with eligible as materialized (
    select inventory.id
    from public.artist_seed_manifest_items manifest_item
    join public.artist_discovery_inventory inventory
      on inventory.id = manifest_item.inventory_id
    where manifest_item.manifest_id = p_manifest_id
      and manifest_item.identity_status = 'qid_confirmed'
      and (manifest_max_rank is null or manifest_item.rank <= manifest_max_rank)
      and inventory.data_source_id = manifest.data_source_id
      and inventory.is_active = true
      and (
        (
          inventory.state = 'pending'
          and (inventory.next_attempt_at is null or inventory.next_attempt_at <= effective_now)
        )
        or
        (
          inventory.state = 'processing'
          and inventory.lease_expires_at <= effective_now
        )
      )
    order by manifest_item.rank, inventory.id
    for update of inventory skip locked
    limit least(greatest(coalesce(p_limit, 50), 1), 100)
  ), claimed as (
    update public.artist_discovery_inventory inventory
    set
      state = 'processing',
      claimed_run_id = p_run_id,
      lease_expires_at = effective_now + make_interval(secs => least(greatest(coalesce(p_lease_seconds, 300), 1), 3600)),
      attempt_count = inventory.attempt_count + 1,
      last_attempt_at = effective_now,
      next_attempt_at = null,
      last_error = null
    from eligible
    where inventory.id = eligible.id
    returning inventory.*
  )
  select claimed.*
  from claimed
  join public.artist_seed_manifest_items manifest_item
    on manifest_item.manifest_id = p_manifest_id
   and manifest_item.inventory_id = claimed.id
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
  manifest_max_rank integer;
begin
  select * into manifest
  from public.artist_seed_manifests candidate
  where candidate.id = p_manifest_id
    and candidate.version = p_manifest_version
    and candidate.checksum = p_manifest_checksum;
  if manifest.id is null then
    raise exception 'Artist seed manifest identity mismatch';
  end if;

  select nullif(run.metrics ->> 'manifestRankMax', '')::integer
  into manifest_max_rank
  from public.import_runs run
    where run.id = p_run_id
      and run.data_source_id = manifest.data_source_id
      and run.operation_type = 'wikidata_artist_initial_acquisition'
      and run.status = 'running'
      and run.metrics ->> 'manifestId' = p_manifest_id::text
      and run.metrics ->> 'manifestVersion' = p_manifest_version
      and run.metrics ->> 'manifestChecksum' = p_manifest_checksum
  ;
  if not found then
    raise exception 'Artist manifest settlement run contract mismatch';
  end if;
  if manifest_max_rank is not null
    and (manifest_max_rank < 1 or manifest_max_rank > manifest.item_count) then
    raise exception 'Artist manifest rank boundary is invalid';
  end if;

  if jsonb_typeof(coalesce(p_items, '[]'::jsonb)) is distinct from 'array'
    or jsonb_typeof(coalesce(p_invalid, '[]'::jsonb)) is distinct from 'array'
    or jsonb_array_length(coalesce(p_items, '[]'::jsonb)) + jsonb_array_length(coalesce(p_invalid, '[]'::jsonb)) < 1
    or jsonb_array_length(coalesce(p_items, '[]'::jsonb)) + jsonb_array_length(coalesce(p_invalid, '[]'::jsonb)) > 100 then
    raise exception 'Artist manifest settlement must contain 1 to 100 items';
  end if;

  for item in
    select value from jsonb_array_elements(coalesce(p_items, '[]'::jsonb))
    union all
    select value from jsonb_array_elements(coalesce(p_invalid, '[]'::jsonb))
  loop
    if not exists (
      select 1 from public.artist_seed_manifest_items manifest_item
      where manifest_item.manifest_id = p_manifest_id
        and manifest_item.inventory_id = (item ->> 'inventoryId')::uuid
        and manifest_item.external_id = item ->> 'externalId'
        and manifest_item.identity_status = 'qid_confirmed'
        and (manifest_max_rank is null or manifest_item.rank <= manifest_max_rank)
    ) then
      raise exception 'Artist settlement item is outside the exact manifest run boundary';
    end if;
  end loop;

  return public.settle_wikidata_artist_inventory_batch(p_run_id, p_items, p_invalid, p_now);
end;
$$;

revoke all on function public.claim_artist_seed_manifest_inventory(uuid, text, text, uuid, integer, integer, timestamptz) from public, anon, authenticated;
revoke all on function public.settle_wikidata_artist_manifest_batch(uuid, text, text, uuid, jsonb, jsonb, timestamptz) from public, anon, authenticated;
grant execute on function public.claim_artist_seed_manifest_inventory(uuid, text, text, uuid, integer, integer, timestamptz) to service_role;
grant execute on function public.settle_wikidata_artist_manifest_batch(uuid, text, text, uuid, jsonb, jsonb, timestamptz) to service_role;

comment on function public.claim_artist_seed_manifest_inventory(uuid, text, text, uuid, integer, integer, timestamptz) is
  'Claims only pending or expired Artist Inventory rows belonging to one exact manifest ID/version/checksum and optional run-bound maximum rank.';
comment on function public.settle_wikidata_artist_manifest_batch(uuid, text, text, uuid, jsonb, jsonb, timestamptz) is
  'Settles an Artist batch only when every claimed Inventory row belongs to the exact manifest contract and optional run-bound maximum rank.';
