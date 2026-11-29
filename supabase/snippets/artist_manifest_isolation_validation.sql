-- LOCAL-only transactional validation for Order 343 Phase B.1.
-- Requires v1 and v2 manifests to be persisted. Every mutation is rolled back.
begin;

create temp table _artist_manifest_contract as
select
  old_manifest.id as v1_id,
  new_manifest.id as v2_id,
  new_manifest.data_source_id,
  new_manifest.version as v2_version,
  new_manifest.checksum as v2_checksum,
  gen_random_uuid() as run_id
from public.artist_seed_manifests old_manifest
cross join public.artist_seed_manifests new_manifest
where old_manifest.version = '2026-11-28.1'
  and new_manifest.version = '2026-11-29.2';

do $$
declare
  shared_count integer;
  v1_only_count integer;
  v2_only_count integer;
begin
  if (select count(*) from _artist_manifest_contract) <> 1 then
    raise exception 'Expected exact v1 and v2 manifests';
  end if;
  select count(*) into shared_count
  from public.artist_seed_manifest_items v1
  join public.artist_seed_manifest_items v2 on v2.external_id = v1.external_id
  where v1.manifest_id = (select v1_id from _artist_manifest_contract)
    and v2.manifest_id = (select v2_id from _artist_manifest_contract);
  select count(*) into v1_only_count
  from public.artist_seed_manifest_items v1
  where v1.manifest_id = (select v1_id from _artist_manifest_contract)
    and not exists (
      select 1 from public.artist_seed_manifest_items v2
      where v2.manifest_id = (select v2_id from _artist_manifest_contract)
        and v2.external_id = v1.external_id
    );
  select count(*) into v2_only_count
  from public.artist_seed_manifest_items v2
  where v2.manifest_id = (select v2_id from _artist_manifest_contract)
    and not exists (
      select 1 from public.artist_seed_manifest_items v1
      where v1.manifest_id = (select v1_id from _artist_manifest_contract)
        and v1.external_id = v2.external_id
    );
  if shared_count = 0 or v1_only_count = 0 or v2_only_count = 0 then
    raise exception 'Fixture must contain overlapping and non-overlapping v1/v2 rows';
  end if;
end;
$$;

insert into public.import_runs (id, data_source_id, operation_type, status, requested_count, metrics)
select run_id, data_source_id, 'wikidata_artist_initial_acquisition', 'running', 100,
  jsonb_build_object(
    'mode', 'manifest_inventory',
    'manifestId', v2_id,
    'manifestVersion', v2_version,
    'manifestChecksum', v2_checksum
  )
from _artist_manifest_contract;

create temp table _artist_manifest_claimed as
select claimed.*
from _artist_manifest_contract contract
cross join lateral public.claim_artist_seed_manifest_inventory(
  contract.v2_id,
  contract.v2_version,
  contract.v2_checksum,
  contract.run_id,
  100,
  300,
  now()
) claimed;

do $$
begin
  if (select count(*) from _artist_manifest_claimed) = 0 then
    raise exception 'Expected at least one v2 claim';
  end if;
  if exists (
    select 1 from _artist_manifest_claimed claimed
    where not exists (
      select 1 from public.artist_seed_manifest_items item
      where item.manifest_id = (select v2_id from _artist_manifest_contract)
        and item.inventory_id = claimed.id
    )
  ) then
    raise exception 'v2 claim escaped exact manifest membership';
  end if;
  if exists (
    select 1 from _artist_manifest_claimed claimed
    join public.artist_seed_manifest_items v1 on v1.inventory_id = claimed.id
    where v1.manifest_id = (select v1_id from _artist_manifest_contract)
      and not exists (
        select 1 from public.artist_seed_manifest_items v2
        where v2.manifest_id = (select v2_id from _artist_manifest_contract)
          and v2.inventory_id = claimed.id
      )
  ) then
    raise exception 'v1-only Inventory was claimed by v2';
  end if;
end;
$$;

do $$
begin
  begin
    perform public.claim_artist_seed_manifest_inventory(
      (select v2_id from _artist_manifest_contract),
      (select v2_version from _artist_manifest_contract),
      repeat('0', 64),
      (select run_id from _artist_manifest_contract),
      1,
      300,
      now()
    );
    raise exception 'Stale manifest checksum was accepted';
  exception when others then
    if sqlerrm = 'Stale manifest checksum was accepted' then raise; end if;
  end;
end;
$$;

do $$
declare
  outside_item record;
begin
  select v1.inventory_id, v1.external_id into outside_item
  from public.artist_seed_manifest_items v1
  where v1.manifest_id = (select v1_id from _artist_manifest_contract)
    and not exists (
      select 1 from public.artist_seed_manifest_items v2
      where v2.manifest_id = (select v2_id from _artist_manifest_contract)
        and v2.inventory_id = v1.inventory_id
    )
  limit 1;
  begin
    perform public.settle_wikidata_artist_manifest_batch(
      (select v2_id from _artist_manifest_contract),
      (select v2_version from _artist_manifest_contract),
      (select v2_checksum from _artist_manifest_contract),
      (select run_id from _artist_manifest_contract),
      jsonb_build_array(jsonb_build_object(
        'inventoryId', outside_item.inventory_id,
        'externalId', outside_item.external_id
      )),
      '[]'::jsonb,
      now()
    );
    raise exception 'Outside-manifest settlement was accepted';
  exception when others then
    if sqlerrm = 'Outside-manifest settlement was accepted' then raise; end if;
  end;
end;
$$;

select
  (select count(*) from _artist_manifest_claimed) as exact_v2_claims,
  (select count(*) from public.artist_seed_manifest_items v1
    join public.artist_seed_manifest_items v2 on v2.external_id = v1.external_id
    where v1.manifest_id = (select v1_id from _artist_manifest_contract)
      and v2.manifest_id = (select v2_id from _artist_manifest_contract)) as shared_qids,
  (select count(*) from public.artist_seed_manifest_items v1
    where v1.manifest_id = (select v1_id from _artist_manifest_contract)
      and not exists (select 1 from public.artist_seed_manifest_items v2
        where v2.manifest_id = (select v2_id from _artist_manifest_contract)
          and v2.external_id = v1.external_id)) as v1_only_qids,
  (select count(*) from public.artist_seed_manifest_items v2
    where v2.manifest_id = (select v2_id from _artist_manifest_contract)
      and not exists (select 1 from public.artist_seed_manifest_items v1
        where v1.manifest_id = (select v1_id from _artist_manifest_contract)
          and v1.external_id = v2.external_id)) as v2_only_qids;

rollback;
