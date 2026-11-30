-- LOCAL-only transactional verification for Order 344 Work identity safety.
-- The entire fixture rolls back; it must never be used as Production seed data.

begin;

do $$
declare
  v_source_id uuid;
  v_artist_a uuid := gen_random_uuid();
  v_artist_b uuid := gen_random_uuid();
  v_venue_a uuid := gen_random_uuid();
  v_venue_b uuid := gen_random_uuid();
  v_work_id uuid := gen_random_uuid();
  v_candidate_exact uuid := gen_random_uuid();
  v_candidate_no_year uuid := gen_random_uuid();
  v_candidate_collaborator uuid := gen_random_uuid();
  v_result jsonb;
  v_count integer;
begin
  select id into v_source_id from public.data_sources where key = 'apj_shuzo';
  if v_source_id is null then raise exception 'Fixture requires apj_shuzo data source'; end if;

  insert into public.artists (id, slug, name) values
    (v_artist_a, 'order344-fixture-artist-a', 'Order 344 Fixture Artist A'),
    (v_artist_b, 'order344-fixture-artist-b', 'Order 344 Fixture Artist B');
  insert into public.venues (id, slug, name, normalized_name) values
    (v_venue_a, 'order344-fixture-venue-a', 'Order 344 Fixture Venue A', 'order344fixturevenuea'),
    (v_venue_b, 'order344-fixture-venue-b', 'Order 344 Fixture Venue B', 'order344fixturevenueb');

  -- The matching Artist and Venue are intentionally not the first relations.
  insert into public.works
    (id, slug, title, title_ja, title_en, year_text, created_year_from, created_year_to)
  values
    (v_work_id, 'order344-fixture-existing-work', 'Fixture legacy title', '作品一', 'Work One', '1950', 1950, 1950);
  insert into public.work_artists (work_id, artist_id, role, sort_order) values
    (v_work_id, v_artist_b, 'artist', 1),
    (v_work_id, v_artist_a, 'artist', 2);
  insert into public.collection_holdings (work_id, venue_id, holding_type) values
    (v_work_id, v_venue_b, 'collection'),
    (v_work_id, v_venue_a, 'collection');

  insert into public.source_records
    (data_source_id, external_id, source_url, raw_payload, checksum)
  values
    (v_source_id, 'order344-fixture-exact-year', 'https://example.invalid/exact-year', '{}'::jsonb, 'fixture'),
    (v_source_id, 'order344-fixture-no-year', 'https://example.invalid/no-year', '{}'::jsonb, 'fixture'),
    (v_source_id, 'order344-fixture-collaborator', 'https://example.invalid/collaborator', '{}'::jsonb, 'fixture');

  insert into public.work_import_candidates
    (id, artist_id, data_source_id, external_id, source_url, title, title_en,
     year_text, created_year_from, created_year_to, matched_venue_id, holding_type, raw_payload)
  values
    (v_candidate_exact, v_artist_a, v_source_id, 'order344-fixture-exact-year',
     'https://example.invalid/exact-year', 'Work One', 'Work One', '1950年', 1950, 1950,
     v_venue_a, 'collection', '{}'::jsonb),
    (v_candidate_no_year, v_artist_a, v_source_id, 'order344-fixture-no-year',
     'https://example.invalid/no-year', 'Work One', 'Work One', null, null, null,
     v_venue_a, 'collection', '{}'::jsonb),
    (v_candidate_collaborator, v_artist_b, v_source_id, 'order344-fixture-collaborator',
     'https://example.invalid/collaborator', 'Work One', 'Work One', '1950', 1950, 1950,
     v_venue_a, 'collection', '{}'::jsonb);

  v_result := public.adopt_work_candidate(v_candidate_exact);
  if coalesce((v_result->>'blocked')::boolean, false) is not true
     or v_result->>'reason' <> 'cross_source_identity_requires_review' then
    raise exception 'Supporting identity was auto-merged without exact Source ownership: %', v_result;
  end if;

  v_result := public.adopt_work_candidate(v_candidate_no_year);
  if coalesce((v_result->>'blocked')::boolean, false) is not true
     or v_result->>'reason' <> 'cross_source_identity_requires_review' then
    raise exception 'Yearless supporting identity was not isolated: %', v_result;
  end if;
  if (select match_status from public.work_import_candidates where id = v_candidate_no_year) <> 'ambiguous' then
    raise exception 'Blocked Candidate did not retain ambiguous state';
  end if;

  -- Exact source ownership is authoritative and may safely preserve a
  -- multi-Artist Work when the source explicitly attributes both Artists.
  update public.source_records
  set work_id = v_work_id
  where data_source_id = v_source_id and external_id = 'order344-fixture-collaborator';
  v_result := public.adopt_work_candidate(v_candidate_collaborator);
  if (v_result->>'workId')::uuid is distinct from v_work_id or (v_result->>'created')::boolean then
    raise exception 'Exact source identity did not reuse its owned Work: %', v_result;
  end if;

  select count(*) into v_count
  from public.works
  where slug like 'order344-fixture-%';
  if v_count <> 1 then raise exception 'Fixture created an unintended duplicate Work: %', v_count; end if;

  raise notice 'Order 344 Work identity fixture PASS';
end;
$$;

rollback;
