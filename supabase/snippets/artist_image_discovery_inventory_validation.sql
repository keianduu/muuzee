\set ON_ERROR_STOP on

begin;

do $$
declare
  v_manifest public.artist_seed_manifests%rowtype;
  v_bootstrap jsonb;
  v_run_id uuid := gen_random_uuid();
  v_first public.artist_image_discovery_inventory%rowtype;
  v_second public.artist_image_discovery_inventory%rowtype;
  v_result jsonb;
  v_retry public.artist_image_discovery_inventory%rowtype;
  v_media_before integer;
  v_primary_before integer;
  v_expected integer;
begin
  select * into strict v_manifest
  from public.artist_seed_manifests
  where scope = 'mvp-museum-artist-foundation'
    and version = '2026-11-29.4'
    and checksum = 'bc96a9c0a4991fda19ca5152980e696eed97a6dbc2d86f6f592013fc78a59688';

  select count(*) into v_expected
  from public.artist_seed_manifest_items item
  join public.artist_discovery_inventory inventory on inventory.id = item.inventory_id
  where item.manifest_id = v_manifest.id and inventory.state = 'processed';
  if v_expected < 2 then raise exception 'LOCAL fixture needs two processed Manifest members'; end if;

  select count(*) into v_media_before from public.media_assets;
  select count(*) into v_primary_before from public.media_assets where is_primary;

  v_bootstrap := public.bootstrap_artist_image_discovery_inventory(
    v_manifest.id, v_manifest.version, v_manifest.checksum, '2026-11-30T00:00:00Z'
  );
  if (v_bootstrap ->> 'eligibleCount')::integer <> v_expected
    or (select count(*) from public.artist_image_discovery_inventory where manifest_id = v_manifest.id) <> v_expected then
    raise exception 'Artist image discovery bootstrap mismatch';
  end if;
  v_bootstrap := public.bootstrap_artist_image_discovery_inventory(
    v_manifest.id, v_manifest.version, v_manifest.checksum, '2026-11-30T00:00:01Z'
  );
  if (v_bootstrap ->> 'insertedCount')::integer <> 0
    or (v_bootstrap ->> 'existingCount')::integer <> v_expected then
    raise exception 'Artist image discovery bootstrap is not idempotent';
  end if;

  insert into public.import_runs (
    id, data_source_id, status, operation_type, started_at, metrics
  ) values (
    v_run_id, v_manifest.data_source_id, 'running', 'wikidata_artist_image_discovery',
    '2026-11-30T00:00:02Z', jsonb_build_object(
      'manifestId', v_manifest.id,
      'manifestVersion', v_manifest.version,
      'manifestChecksum', v_manifest.checksum,
      'manifestRankMin', 1,
      'manifestRankMax', v_manifest.item_count,
      'candidatePersistenceOnly', true,
      'primaryMutation', false,
      'storageMutation', false,
      'rightsApproval', false
    )
  );

  begin
    perform public.recover_stale_artist_image_discovery_run(
      v_run_id, '2026-11-30T00:01:00Z'
    );
    raise exception 'Expected active recovery grace rejection';
  exception when others then
    if sqlerrm not like '%active recovery grace period%' then raise; end if;
  end;

  begin
    insert into public.import_runs (
      id, data_source_id, status, operation_type, started_at, metrics
    ) values (
      gen_random_uuid(), v_manifest.data_source_id, 'running', 'wikidata_artist_image_discovery',
      '2026-11-30T00:00:02Z', '{}'::jsonb
    );
    raise exception 'Expected single-running-run rejection';
  exception when unique_violation then null;
  end;

  select * into strict v_first
  from public.claim_artist_image_discovery_inventory(
    v_manifest.id, v_manifest.version, v_manifest.checksum, v_run_id,
    1, v_manifest.item_count, 1, 300, '2026-11-30T00:00:03Z'
  );

  begin
    perform *
    from public.claim_artist_image_discovery_inventory(
      v_manifest.id, v_manifest.version, v_manifest.checksum, v_run_id,
      2, v_manifest.item_count, 1, 300, '2026-11-30T00:00:03Z'
    );
    raise exception 'Expected claim rank/run contract mismatch';
  exception when others then
    if sqlerrm not like '%run contract mismatch%' then raise; end if;
  end;
  v_result := public.settle_artist_image_discovery_inventory(
    v_run_id, v_first.id, 'completed',
    jsonb_build_array(jsonb_build_object(
      'fileTitle', format('File:LOCAL validation %s.jpg', v_first.external_id),
      'imageUrl', 'https://upload.wikimedia.org/local-validation.jpg',
      'thumbnailUrl', 'https://upload.wikimedia.org/local-validation-thumb.jpg',
      'sourceUrl', 'https://commons.wikimedia.org/wiki/File:LOCAL_validation.jpg',
      'author', 'LOCAL validation',
      'credit', 'LOCAL validation',
      'licenseShortName', 'CC BY 4.0',
      'licenseUrl', 'https://creativecommons.org/licenses/by/4.0/',
      'usageTerms', 'CC BY 4.0',
      'artistName', 'LOCAL validation',
      'discoverySource', 'wikidata_p18',
      'subjectType', 'portrait_photo',
      'raw', '{}'::jsonb,
      'checksum', repeat('a', 64)
    )),
    jsonb_build_array(jsonb_build_object('source', 'wikidata_p18', 'result', 'candidate')),
    1, 128, '2026-11-30T00:00:04Z'
  );
  if (v_result ->> 'primaryChanged')::boolean
    or (v_result ->> 'storageObjectsWritten')::integer <> 0
    or (v_result ->> 'rightsApproved')::integer <> 0 then
    raise exception 'Artist image discovery crossed the candidate-only boundary';
  end if;
  if not exists (
    select 1 from public.source_image_candidates candidate
    join public.source_records source on source.id = candidate.source_record_id
    where source.artist_id = v_first.artist_id
      and candidate.review_status = 'unreviewed'
      and candidate.rights_status = 'needs_review'
  ) then
    raise exception 'Artist image candidate did not remain review-gated and non-Primary';
  end if;

  select * into strict v_second
  from public.claim_artist_image_discovery_inventory(
    v_manifest.id, v_manifest.version, v_manifest.checksum, v_run_id,
    1, v_manifest.item_count, 1, 300, '2026-11-30T00:00:05Z'
  );
  v_retry := public.retry_artist_image_discovery_inventory(
    v_second.id, v_run_id, 'synthetic transient failure', 60, 3, false,
    '2026-11-30T00:00:06Z'
  );
  if v_retry.state <> 'retry' or v_retry.next_attempt_at is null then
    raise exception 'Artist image discovery retry was not durably checkpointed';
  end if;
  select * into strict v_second
  from public.claim_artist_image_discovery_inventory(
    v_manifest.id, v_manifest.version, v_manifest.checksum, v_run_id,
    1, v_manifest.item_count, 1, 300, '2026-11-30T00:01:07Z'
  );
  v_result := public.settle_artist_image_discovery_inventory(
    v_run_id, v_second.id, 'no_candidate', '[]'::jsonb,
    jsonb_build_array(jsonb_build_object('result', 'no_candidate')),
    0, 0, '2026-11-30T00:01:08Z'
  );

  if (select count(*) from public.media_assets) <> v_media_before
    or (select count(*) from public.media_assets where is_primary) <> v_primary_before then
    raise exception 'Artist image discovery mutated media_assets or Primary';
  end if;

  if exists (
    select 1
    from public.artist_image_discovery_inventory target
    where target.manifest_id = v_manifest.id
      and target.candidate_count > 1
  ) then
    raise exception 'Artist image discovery exceeded one Candidate per Artist';
  end if;

  v_result := public.recover_stale_artist_image_discovery_run(
    v_run_id, '2026-11-30T00:06:00Z'
  );
  if (v_result ->> 'releasedClaims')::integer <> 0
    or (select status from public.import_runs where id = v_run_id) <> 'failed' then
    raise exception 'Artist image discovery stale-run recovery mismatch';
  end if;
end;
$$;

rollback;
