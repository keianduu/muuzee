-- Order 343 Phase C.2 LOCAL-only transactional validation.
-- The entire fixture is rolled back; do not run this snippet against STG/Production.

begin;

do $$
declare
  source_id uuid;
  v_generation_id uuid;
  v_replay_generation_id uuid;
  v_acquisition_run_id uuid;
  v_recovery_run_id uuid;
  v_manifest_id uuid;
  v_first_inventory_id uuid;
  v_second_inventory_id uuid;
  result jsonb;
  first_item jsonb := '{"rank":1,"qid":"Q990000001","name":"Readiness Artist One","identityStatus":"qid_confirmed","primarySelectionCategory":"exhibition","verifiedExhibitionCount":2}'::jsonb;
  second_item jsonb := '{"rank":2,"qid":"Q990000002","name":"Readiness Artist Two","identityStatus":"qid_confirmed","primarySelectionCategory":"discovery","verifiedExhibitionCount":1}'::jsonb;
begin
  select id into strict source_id from public.data_sources where key = 'wikidata';

  insert into public.import_runs (data_source_id, operation_type, status, requested_count, metrics)
  values (source_id, 'artist_seed_manifest_generation', 'running', 2,
    '{"scope":"order343-readiness-fixture","version":"1","checksum":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}'::jsonb)
  returning id into v_generation_id;

  perform public.stage_artist_seed_manifest_items(v_generation_id, jsonb_build_array(first_item));
  perform public.stage_artist_seed_manifest_items(v_generation_id, jsonb_build_array(first_item));
  if (select count(*) from public.artist_seed_manifest_staging_items where generation_id = v_generation_id) <> 1 then
    raise exception 'Exact staging replay was not idempotent';
  end if;
  begin
    perform public.stage_artist_seed_manifest_items(
      v_generation_id,
      jsonb_build_array(first_item || '{"name":"Conflicting Artist"}'::jsonb)
    );
    raise exception 'Conflicting staging replay did not fail closed';
  exception when others then
    if sqlerrm not like '%conflicts with existing staged evidence%' then raise; end if;
  end;
  perform public.stage_artist_seed_manifest_items(v_generation_id, jsonb_build_array(second_item));
  result := public.finalize_artist_seed_manifest(v_generation_id, '{"fixture":true}'::jsonb);
  v_manifest_id := (result ->> 'manifestId')::uuid;
  if result ->> 'reused' <> 'false' or (result ->> 'itemCount')::integer <> 2 then
    raise exception 'Initial staged manifest finalization failed';
  end if;
  if exists (select 1 from public.artist_seed_manifest_staging_items where generation_id = v_generation_id) then
    raise exception 'Successful finalization did not clean staging rows';
  end if;

  insert into public.import_runs (data_source_id, operation_type, status, requested_count, metrics)
  values (source_id, 'artist_seed_manifest_generation', 'running', 2,
    '{"scope":"order343-readiness-fixture","version":"1","checksum":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}'::jsonb)
  returning id into v_replay_generation_id;
  perform public.stage_artist_seed_manifest_items(v_replay_generation_id, jsonb_build_array(first_item, second_item));
  result := public.finalize_artist_seed_manifest(v_replay_generation_id, '{"fixture":true}'::jsonb);
  if result ->> 'reused' <> 'true' or (result ->> 'manifestId')::uuid <> v_manifest_id then
    raise exception 'Exact manifest replay was not an immutable no-op';
  end if;

  select inventory_id into v_first_inventory_id from public.artist_seed_manifest_items
  where manifest_id = v_manifest_id and rank = 1;
  select inventory_id into v_second_inventory_id from public.artist_seed_manifest_items
  where manifest_id = v_manifest_id and rank = 2;

  insert into public.import_runs (data_source_id, operation_type, status, requested_count, metrics)
  values (source_id, 'wikidata_artist_initial_acquisition', 'running', 1, jsonb_build_object(
    'manifestId', v_manifest_id, 'manifestVersion', '1',
    'manifestChecksum', repeat('a', 64), 'manifestRankMin', 2, 'manifestRankMax', 2
  )) returning id into v_acquisition_run_id;
  perform public.claim_artist_seed_manifest_inventory(
    v_manifest_id, '1', repeat('a', 64), v_acquisition_run_id, 50, 300, now()
  );
  if (select state from public.artist_discovery_inventory where id = v_first_inventory_id) <> 'pending'
    or (select attempt_count from public.artist_discovery_inventory where id = v_first_inventory_id) <> 0 then
    raise exception 'Rank-window claim changed the lower sentinel';
  end if;
  if (select state from public.artist_discovery_inventory where id = v_second_inventory_id) <> 'processing'
    or (select attempt_count from public.artist_discovery_inventory where id = v_second_inventory_id) <> 1 then
    raise exception 'Rank-window claim did not claim the approved item';
  end if;
  perform public.settle_wikidata_artist_manifest_batch(
    v_manifest_id, '1', repeat('a', 64), v_acquisition_run_id, '[]'::jsonb,
    jsonb_build_array(jsonb_build_object(
      'inventoryId', v_second_inventory_id,
      'externalId', 'Q990000002',
      'reason', 'LOCAL transactional fixture'
    )), now()
  );
  update public.import_runs set status = 'completed', finished_at = now() where id = v_acquisition_run_id;

  insert into public.import_runs (data_source_id, operation_type, status, requested_count, metrics)
  values (source_id, 'wikidata_artist_initial_acquisition', 'running', 1, jsonb_build_object(
    'manifestId', v_manifest_id, 'manifestVersion', '1',
    'manifestChecksum', repeat('a', 64), 'manifestRankMin', 1, 'manifestRankMax', 1
  )) returning id into v_recovery_run_id;
  perform public.claim_artist_seed_manifest_inventory(
    v_manifest_id, '1', repeat('a', 64), v_recovery_run_id, 50, 1, now()
  );
  begin
    perform public.recover_stale_artist_initial_acquisition_run(v_recovery_run_id, now());
    raise exception 'Fresh Artist acquisition recovery did not fail closed';
  exception when others then
    if sqlerrm not like '%inside the active recovery grace period%' then raise; end if;
  end;
  result := public.recover_stale_artist_initial_acquisition_run(v_recovery_run_id, now() + interval '6 minutes');
  if (result ->> 'releasedClaims')::integer <> 1
    or (select status from public.import_runs where id = v_recovery_run_id) <> 'failed'
    or (select state from public.artist_discovery_inventory where id = v_first_inventory_id) <> 'pending' then
    raise exception 'Expired Artist acquisition recovery failed';
  end if;
end;
$$;

rollback;
