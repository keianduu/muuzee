-- LOCAL-only verification for Order 344 Phase B.1.
-- The complete fixture runs inside one transaction and always rolls back.

begin;

do $$
declare
  v_wikidata_source uuid;
  v_apj_source uuid;
  v_parent_run uuid := gen_random_uuid();
  v_scope_run uuid := gen_random_uuid();
  v_run uuid := gen_random_uuid();
  v_manifest uuid := gen_random_uuid();
  v_scope uuid;
  v_artist_ids uuid[] := array[gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid()];
  v_inventory_ids uuid[] := array[gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid()];
  v_venue uuid := gen_random_uuid();
  v_claim record;
  v_result jsonb;
  v_work uuid;
  v_count integer;
  v_failed boolean := false;
  v_now timestamptz := clock_timestamp();
begin
  select id into v_wikidata_source from public.data_sources where key = 'wikidata';
  select id into v_apj_source from public.data_sources where key = 'apj_shuzo';
  if v_wikidata_source is null or v_apj_source is null then
    raise exception 'Fixture requires Wikidata and APJ SHUZO sources';
  end if;

  insert into public.artists (id, slug, name)
  select v_artist_ids[index], 'order344-b1-artist-' || index, 'Order 344 B1 Artist ' || index
  from generate_series(1, 4) index;
  insert into public.venues (id, slug, name, normalized_name)
  values (v_venue, 'order344-b1-venue', 'Order 344 B1 Venue', 'order344b1venue');

  insert into public.import_runs (id, data_source_id, operation_type, status, requested_count, metrics, finished_at)
  values (v_parent_run, v_wikidata_source, 'artist_seed_manifest_generation', 'completed', 4, '{}'::jsonb, v_now);
  insert into public.artist_discovery_inventory
    (id, data_source_id, external_id, state, linked_artist_id, processed_at)
  select v_inventory_ids[index], v_wikidata_source, 'Q344100' || index, 'processed', v_artist_ids[index], v_now
  from generate_series(1, 4) index;
  insert into public.artist_seed_manifests
    (id, data_source_id, generation_run_id, scope, version, checksum, item_count, resolved_count)
  values (v_manifest, v_wikidata_source, v_parent_run, 'order344-b1-parent', 'fixture.1', repeat('b', 64), 4, 4);
  insert into public.artist_seed_manifest_items
    (manifest_id, rank, external_id, identity_status, artist_name, evidence, inventory_id)
  select v_manifest, index, 'Q344100' || index, 'qid_confirmed', 'Order 344 B1 Artist ' || index,
    jsonb_build_object('identifiers', jsonb_build_object('apj', 'A34410' || index)), v_inventory_ids[index]
  from generate_series(1, 4) index;

  insert into public.import_runs (id, data_source_id, operation_type, status, requested_count, metrics)
  values (v_scope_run, v_apj_source, 'apj_work_scope_generation', 'running', 4,
    jsonb_build_object('scopeName', 'production-apj-work-foundation', 'version', 'fixture.1', 'checksum', repeat('c', 64)));
  v_result := public.record_work_acquisition_scope(
    v_scope_run, v_apj_source, 'production-apj-work-foundation', 'fixture.1', repeat('c', 64),
    'order344-b1-parent', 'fixture.1', repeat('b', 64), 5,
    (select jsonb_agg(jsonb_build_object(
      'rank', index, 'parentManifestRank', index, 'artistId', v_artist_ids[index],
      'artistQid', 'Q344100' || index, 'apjArtistId', 'A34410' || index
    ) order by index) from generate_series(1, 4) index)
  );
  v_scope := (v_result ->> 'scopeId')::uuid;
  if (select status from public.import_runs where id = v_scope_run) <> 'completed' then
    raise exception 'Scope generation run was not completed atomically';
  end if;

  -- The same immutable scope is idempotent and must also finalize its second run.
  v_scope_run := gen_random_uuid();
  insert into public.import_runs (id, data_source_id, operation_type, status, requested_count, metrics)
  values (v_scope_run, v_apj_source, 'apj_work_scope_generation', 'running', 4,
    jsonb_build_object('scopeName', 'production-apj-work-foundation', 'version', 'fixture.1', 'checksum', repeat('c', 64)));
  v_result := public.record_work_acquisition_scope(
    v_scope_run, v_apj_source, 'production-apj-work-foundation', 'fixture.1', repeat('c', 64),
    'order344-b1-parent', 'fixture.1', repeat('b', 64), 5,
    (select jsonb_agg(jsonb_build_object(
      'rank', index, 'parentManifestRank', index, 'artistId', v_artist_ids[index],
      'artistQid', 'Q344100' || index, 'apjArtistId', 'A34410' || index
    ) order by index) from generate_series(1, 4) index)
  );
  if coalesce((v_result ->> 'scopeReused')::boolean, false) is not true
     or (select status from public.import_runs where id = v_scope_run) <> 'completed' then
    raise exception 'Immutable scope reuse did not finalize idempotently';
  end if;

  insert into public.import_runs
    (id, data_source_id, operation_type, status, requested_count, metrics, started_at)
  values (v_run, v_apj_source, 'apj_work_initial_acquisition', 'running', 4,
    jsonb_build_object('scopeId', v_scope, 'scopeVersion', 'fixture.1', 'scopeChecksum', repeat('c', 64),
      'rankMin', 1, 'rankMax', 4, 'candidateCap', 5), v_now - interval '10 minutes');

  -- A second running Work acquisition is forbidden.
  begin
    insert into public.import_runs (data_source_id, operation_type, status, metrics)
    values (v_apj_source, 'apj_work_initial_acquisition', 'running', '{}'::jsonb);
  exception when unique_violation then
    v_failed := true;
  end;
  if not v_failed then raise exception 'Single-running invariant was not enforced'; end if;

  select * into v_claim from public.claim_work_acquisition_inventory(
    v_scope, 'fixture.1', repeat('c', 64), v_run, 1, 300, v_now
  );
  v_result := public.settle_apj_work_acquisition_artist(
    v_scope, 'fixture.1', repeat('c', 64), v_run, v_claim.id,
    jsonb_build_array(jsonb_build_object(
      'sourceKey', 'apj_shuzo', 'externalId', 'W344-B1-1', 'sourceUrl', 'https://artplatform.go.jp/ja/collections/W344-B1-1',
      'title', 'Order 344 B1 Work', 'titleJa', '作品', 'sourceArtistName', 'Order 344 B1 Artist 1',
      'sourceVenueName', 'Order 344 B1 Venue', 'matchedVenueId', v_venue, 'venueCandidateIds', jsonb_build_array(v_venue),
      'venueMatchMethod', 'exact_fixture', 'venueMatchReason', 'fixture', 'holdingType', 'collection',
      'accessionNumber', 'ACC-344-1', 'sourceIdentity', jsonb_build_object('accessionNumber', 'ACC-344-1'),
      'creatorVerified', true, 'rawPayload', jsonb_build_object('fixture', true), 'checksum', repeat('d', 64)
    )), 'success', jsonb_build_object('page', 1, 'resultCeiling', 5, 'truncated', false), v_now
  );
  if (v_result ->> 'state') <> 'processed' or (v_result ->> 'adopted')::integer <> 1 then
    raise exception 'Atomic success settlement failed: %', v_result;
  end if;
  select matched_work_id into v_work from public.work_import_candidates
  where data_source_id = v_apj_source and external_id = 'W344-B1-1';
  if v_work is null
     or (select accession_number from public.work_import_candidates where data_source_id = v_apj_source and external_id = 'W344-B1-1') <> 'ACC-344-1'
     or exists (select 1 from public.work_presentations where work_id = v_work) then
    raise exception 'Work identity/accession/presentation boundary failed';
  end if;

  -- Manual provenance and Manual Hide remain sticky during a source refresh.
  update public.work_artists set source = 'manual', role = 'creator', visibility_status = 'hidden',
    visibility_overridden = true, hidden_reason = 'fixture' where work_id = v_work and artist_id = v_artist_ids[1];
  update public.work_artists set source = 'apj_shuzo', role = 'artist', visibility_status = 'public',
    visibility_overridden = false, hidden_reason = null where work_id = v_work and artist_id = v_artist_ids[1];
  if not exists (select 1 from public.work_artists where work_id = v_work and artist_id = v_artist_ids[1]
      and source = 'manual' and role = 'creator' and visibility_status = 'hidden' and visibility_overridden) then
    raise exception 'Human Work relation decision was overwritten';
  end if;

  -- Rank 2: malformed/provider-failure settlements roll back, then bounded
  -- retries reach a terminal Review state on attempt three.
  select * into v_claim from public.claim_work_acquisition_inventory(
    v_scope, 'fixture.1', repeat('c', 64), v_run, 1, 300, v_now
  );
  v_failed := false;
  begin
    perform public.settle_apj_work_acquisition_artist(
      v_scope, 'fixture.1', repeat('c', 64), v_run, v_claim.id,
      jsonb_build_array(jsonb_build_object(
        'sourceKey', 'apj_shuzo', 'externalId', 'W344-B1-ROLLBACK', 'sourceUrl', 'https://example.invalid/rollback',
        'title', 'Rollback', 'sourceArtistName', 'Wrong creator', 'creatorVerified', false,
        'rawPayload', '{}'::jsonb, 'checksum', repeat('e', 64)
      )), 'success', '{}'::jsonb, v_now
    );
  exception when others then v_failed := true;
  end;
  if not v_failed or exists (select 1 from public.source_records where data_source_id = v_apj_source and external_id = 'W344-B1-ROLLBACK') then
    raise exception 'Malformed Candidate did not fail atomically';
  end if;
  perform public.retry_work_acquisition_inventory(v_claim.id, v_run, 'provider 503', v_now);
  select * into v_claim from public.claim_work_acquisition_inventory(v_scope, 'fixture.1', repeat('c', 64), v_run, 1, 300, v_now + interval '31 seconds');
  perform public.retry_work_acquisition_inventory(v_claim.id, v_run, 'provider 503', v_now + interval '31 seconds');
  select * into v_claim from public.claim_work_acquisition_inventory(v_scope, 'fixture.1', repeat('c', 64), v_run, 1, 300, v_now + interval '92 seconds');
  perform public.retry_work_acquisition_inventory(v_claim.id, v_run, 'provider 503', v_now + interval '92 seconds');
  if (select state from public.work_acquisition_inventory where id = v_claim.id) <> 'review' then
    raise exception 'Retry exhaustion did not settle to Review';
  end if;

  -- Rank 3: a known empty provider response is distinct from provider failure.
  select * into v_claim from public.claim_work_acquisition_inventory(v_scope, 'fixture.1', repeat('c', 64), v_run, 1, 300, v_now + interval '93 seconds');
  perform public.settle_apj_work_acquisition_artist(
    v_scope, 'fixture.1', repeat('c', 64), v_run, v_claim.id, '[]'::jsonb,
    'no_candidate', jsonb_build_object('knownEmpty', true), v_now + interval '93 seconds'
  );
  if (select result_status from public.work_acquisition_inventory where id = v_claim.id) <> 'no_candidate' then
    raise exception 'Known empty result was not settled separately';
  end if;

  -- Rank 4: cap violations roll back. An expired lease is then safely recovered.
  select * into v_claim from public.claim_work_acquisition_inventory(v_scope, 'fixture.1', repeat('c', 64), v_run, 1, 30, v_now + interval '94 seconds');
  v_failed := false;
  begin
    perform public.settle_apj_work_acquisition_artist(
      v_scope, 'fixture.1', repeat('c', 64), v_run, v_claim.id,
      (select jsonb_agg(jsonb_build_object('sourceKey', 'apj_shuzo', 'externalId', 'CAP-' || index,
        'title', 'Cap', 'sourceArtistName', 'Order 344 B1 Artist 4', 'creatorVerified', true))
       from generate_series(1, 6) index), 'success', '{}'::jsonb, v_now
    );
  exception when others then v_failed := true;
  end;
  if not v_failed then raise exception 'Candidate cap was not enforced'; end if;
  update public.work_acquisition_inventory set lease_expires_at = v_now - interval '1 second' where id = v_claim.id;
  v_result := public.recover_stale_work_acquisition_run(v_run, v_now);
  if coalesce((v_result ->> 'releasedClaims')::integer, 0) <> 1
     or (select status from public.import_runs where id = v_run) <> 'failed'
     or (select state from public.work_acquisition_inventory where id = v_claim.id) <> 'pending' then
    raise exception 'Stale run recovery failed: %', v_result;
  end if;

  select count(*) into v_count from public.works where slug like 'work-%' and id = v_work;
  if v_count <> 1 then raise exception 'Canonical Work settlement was not durable inside the transaction'; end if;
  raise notice 'Order 344 B.1 Work acquisition foundation fixture PASS';
end;
$$;

rollback;
