-- Harden Artist manifest version and membership immutability under concurrent application.

create or replace function public.record_artist_seed_manifest(
  p_data_source_id uuid,
  p_generation_id uuid,
  p_scope text,
  p_version text,
  p_checksum text,
  p_items jsonb,
  p_metadata jsonb default '{}'::jsonb,
  p_seen_at timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_manifest_id uuid;
  v_existing_manifest_id uuid;
  v_existing_checksum text;
  v_existing_data_source_id uuid;
  v_existing_metadata jsonb;
  v_existing_items jsonb;
  resolved_count integer;
  review_count integer;
  item_count integer;
begin
  if not exists (
    select 1 from public.import_runs run
    where run.id = p_generation_id
      and run.data_source_id = p_data_source_id
      and run.operation_type = 'artist_seed_manifest_generation'
      and run.status = 'running'
  ) then
    raise exception 'Artist seed manifest generation is not active';
  end if;
  if nullif(btrim(p_scope), '') is null or nullif(btrim(p_version), '') is null
    or p_checksum !~ '^[0-9a-f]{64}$' then
    raise exception 'Artist seed manifest identity is invalid';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array'
    or jsonb_array_length(p_items) < 1
    or jsonb_array_length(p_items) > 5000 then
    raise exception 'Artist seed manifest must contain 1 to 5000 items';
  end if;

  item_count := jsonb_array_length(p_items);
  if exists (
    select 1 from jsonb_array_elements(p_items) item
    where coalesce((item ->> 'rank')::integer, 0) not between 1 and item_count
      or nullif(btrim(item ->> 'name'), '') is null
      or item ->> 'identityStatus' not in ('qid_confirmed', 'review')
      or (item ->> 'identityStatus' = 'qid_confirmed' and item ->> 'qid' !~ '^Q[0-9]+$')
      or case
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
      end
  ) then
    raise exception 'Artist seed manifest item is invalid';
  end if;
  if (select count(distinct (item ->> 'rank')::integer) from jsonb_array_elements(p_items) item) <> item_count
    or (select min((item ->> 'rank')::integer) from jsonb_array_elements(p_items) item) <> 1
    or (select max((item ->> 'rank')::integer) from jsonb_array_elements(p_items) item) <> item_count then
    raise exception 'Artist seed manifest ranks must be contiguous and unique';
  end if;
  if (select count(distinct item ->> 'qid') from jsonb_array_elements(p_items) item where item ->> 'qid' is not null)
    <> (select count(*) from jsonb_array_elements(p_items) item where item ->> 'qid' is not null) then
    raise exception 'Artist seed manifest QIDs must be unique';
  end if;

  -- Serialize first writers even when the version row does not exist yet.
  perform pg_advisory_xact_lock(hashtext(p_scope), hashtext(p_version));

  select id, checksum, data_source_id, metadata
  into v_existing_manifest_id, v_existing_checksum, v_existing_data_source_id, v_existing_metadata
  from public.artist_seed_manifests
  where scope = p_scope and version = p_version
  for update;

  select count(*) filter (where item ->> 'identityStatus' = 'qid_confirmed'),
         count(*) filter (where item ->> 'identityStatus' = 'review')
  into resolved_count, review_count
  from jsonb_array_elements(p_items) item;

  if v_existing_manifest_id is not null then
    if v_existing_checksum is distinct from p_checksum then
      raise exception 'Artist seed manifest version already exists with a different checksum';
    end if;
    if v_existing_data_source_id is distinct from p_data_source_id then
      raise exception 'Artist seed manifest version belongs to a different data source';
    end if;
    select coalesce(jsonb_agg(manifest_item.evidence order by manifest_item.rank), '[]'::jsonb)
    into v_existing_items
    from public.artist_seed_manifest_items manifest_item
    where manifest_item.manifest_id = v_existing_manifest_id;
    if v_existing_items is distinct from p_items then
      raise exception 'Artist seed manifest checksum cannot be reused with different membership';
    end if;
    if v_existing_metadata is distinct from coalesce(p_metadata, '{}'::jsonb) then
      raise exception 'Artist seed manifest version metadata is immutable';
    end if;

    update public.import_runs
    set status = 'completed', finished_at = now(), metrics = coalesce(metrics, '{}'::jsonb) || jsonb_build_object(
      'manifestScope', p_scope, 'manifestVersion', p_version,
      'manifestChecksum', p_checksum, 'manifestCount', item_count,
      'identityConfirmed', resolved_count, 'identityReview', review_count,
      'inventoryComplete', true, 'manifestReused', true,
      'unrelatedInventoryInactivated', 0
    )
    where id = p_generation_id;

    return jsonb_build_object(
      'manifestId', v_existing_manifest_id, 'itemCount', item_count,
      'resolvedCount', resolved_count, 'reviewCount', review_count, 'reused', true
    );
  end if;

  insert into public.artist_seed_manifests (
    data_source_id, generation_run_id, scope, version, checksum,
    item_count, resolved_count, review_count, metadata
  ) values (
    p_data_source_id, p_generation_id, p_scope, p_version, p_checksum,
    item_count, resolved_count, review_count, coalesce(p_metadata, '{}'::jsonb)
  ) returning id into v_manifest_id;

  insert into public.artist_discovery_inventory (
    data_source_id, external_id, state, is_active, first_discovered_at,
    last_seen_at, last_seen_generation_id
  )
  select distinct p_data_source_id, item ->> 'qid', 'pending', true,
    coalesce(p_seen_at, now()), coalesce(p_seen_at, now()), p_generation_id
  from jsonb_array_elements(p_items) item
  where item ->> 'identityStatus' = 'qid_confirmed'
  on conflict (data_source_id, external_id) do update set
    is_active = true,
    last_seen_at = greatest(public.artist_discovery_inventory.last_seen_at, excluded.last_seen_at),
    last_seen_generation_id = excluded.last_seen_generation_id;

  insert into public.artist_seed_manifest_items (
    manifest_id, rank, external_id, identity_status, artist_name, evidence, inventory_id
  )
  select v_manifest_id, (item ->> 'rank')::integer, item ->> 'qid',
    item ->> 'identityStatus', item ->> 'name', item, inventory.id
  from jsonb_array_elements(p_items) item
  left join public.artist_discovery_inventory inventory
    on inventory.data_source_id = p_data_source_id
   and inventory.external_id = item ->> 'qid';

  update public.import_runs
  set status = 'completed', finished_at = now(), metrics = coalesce(metrics, '{}'::jsonb) || jsonb_build_object(
    'manifestScope', p_scope, 'manifestVersion', p_version,
    'manifestChecksum', p_checksum, 'manifestCount', item_count,
    'identityConfirmed', resolved_count, 'identityReview', review_count,
    'inventoryComplete', true, 'unrelatedInventoryInactivated', 0
  )
  where id = p_generation_id;

  return jsonb_build_object(
    'manifestId', v_manifest_id, 'itemCount', item_count,
    'resolvedCount', resolved_count, 'reviewCount', review_count, 'reused', false
  );
end;
$$;

comment on function public.record_artist_seed_manifest(uuid, uuid, text, text, text, jsonb, jsonb, timestamptz) is
  'Persists immutable Artist manifests with advisory-lock serialization; exact reapply is a no-op and checksum/membership/version conflicts fail closed.';
