begin;

create temporary table image_management_canary_result (
  entity text primary key,
  candidates integer not null,
  media integer not null,
  primary_count integer not null,
  audit_events integer not null,
  publication_after_unpublish text not null,
  sibling_candidates_preserved boolean not null,
  failed_transition_preserved_primary boolean not null
) on commit drop;

do $$
declare
  v_source constant uuid := '34450000-0000-4445-8445-000000000010';
  v_actor constant uuid := '34450000-0000-4445-8445-000000000001';
  v_entity text;
  v_owner uuid;
  v_candidate_one uuid;
  v_candidate_two uuid;
  v_asset_one uuid;
  v_asset_two uuid;
  v_transition jsonb;
  v_created jsonb;
  v_venue_id uuid;
  v_policy_version text;
  v_manifest_checksum text;
  v_publication text;
  v_count integer;
begin
  insert into public.data_sources (id, key, name, base_url, terms_url, metadata_license)
  values (
    v_source,
    'order3445-stg-db-canary',
    'Order 344.5 STG DB canary',
    'https://commons.wikimedia.org',
    'https://commons.wikimedia.org/wiki/Commons:Reusing_content_outside_Wikimedia',
    'Synthetic transaction fixture only'
  );

  select policy_version, manifest_checksum
  into v_policy_version, v_manifest_checksum
  from public.venue_eligibility_policy_activations
  where is_active and activated_at is not null;
  if v_policy_version is null then
    insert into public.venues (id, slug, name, normalized_name, venue_type, publication_status)
    values ('34450000-0000-4445-8445-000000000011', 'order3445-stg-db-venue', 'Order 344.5 STG DB Venue', 'order3445stgdbvenue', 'museum', 'draft');
    v_venue_id := '34450000-0000-4445-8445-000000000011'::uuid;
  else
    if v_manifest_checksum is null then
      raise exception 'Active Venue eligibility policy is incomplete';
    end if;
    v_created := public.create_venue_with_eligibility(
      jsonb_build_object(
        'slug', 'order3445-stg-db-venue',
        'name', 'Order 344.5 STG DB Venue',
        'normalized_name', 'order3445stgdbvenue',
        'venue_type', 'museum',
        'publication_status', 'draft'
      ),
      'order3445-stg-db-canary',
      'order3445-stg-db-venues',
      'synthetic_image_management_canary',
      jsonb_build_object('fixture', true, 'order', '344.5'),
      v_policy_version,
      v_manifest_checksum,
      'manual_admin_creation',
      'order3445:image-management:venue'
    );
    v_venue_id := (v_created ->> 'id')::uuid;
  end if;
  insert into public.artists (id, slug, name, publication_status)
  values ('34450000-0000-4445-8445-000000000012', 'order3445-stg-db-artist', 'Order 344.5 STG DB Artist', 'draft');
  insert into public.works (id, slug, title, publication_status)
  values ('34450000-0000-4445-8445-000000000013', 'order3445-stg-db-work', 'Order 344.5 STG DB Work', 'draft');

  insert into public.work_artists (work_id, artist_id, role, source, visibility_status)
  values ('34450000-0000-4445-8445-000000000013', '34450000-0000-4445-8445-000000000012', 'artist', 'manual', 'public');
  insert into public.collection_holdings (work_id, venue_id, holding_type, source, visibility_status)
  values ('34450000-0000-4445-8445-000000000013', v_venue_id, 'collection', 'manual', 'public');

  insert into public.source_records (id, data_source_id, external_id, venue_id, source_url, raw_payload, checksum)
  values ('34450000-0000-4445-8445-000000000021', v_source, 'order3445-stg-db-venues', v_venue_id, 'https://commons.wikimedia.org/wiki/Category:Order3445Venue', '{"fixture":true}'::jsonb, 'order3445-stg-db-venues');
  insert into public.source_records (id, data_source_id, external_id, artist_id, source_url, raw_payload, checksum)
  values ('34450000-0000-4445-8445-000000000022', v_source, 'order3445-stg-db-artists', '34450000-0000-4445-8445-000000000012', 'https://commons.wikimedia.org/wiki/Category:Order3445Artist', '{"fixture":true}'::jsonb, 'order3445-stg-db-artists');
  insert into public.source_records (id, data_source_id, external_id, work_id, source_url, raw_payload, checksum)
  values ('34450000-0000-4445-8445-000000000023', v_source, 'order3445-stg-db-works', '34450000-0000-4445-8445-000000000013', 'https://commons.wikimedia.org/wiki/Category:Order3445Work', '{"fixture":true}'::jsonb, 'order3445-stg-db-works');

  insert into public.source_image_candidates (
    id, source_record_id, image_url, provider, stable_identifier, source_url,
    license_short_name, license_url, author, credit, usage_terms,
    rights_status, review_status, is_active
  ) values
    ('34450000-0000-4445-8445-000000000031', '34450000-0000-4445-8445-000000000021', 'https://upload.wikimedia.org/order3445-stg-db-venue-1.png', 'wikimedia_commons', 'File:order3445-stg-db-venue-1.png', 'https://commons.wikimedia.org/wiki/File:order3445-stg-db-venue-1.png', 'CC0', 'https://creativecommons.org/publicdomain/zero/1.0/', 'Synthetic', 'Synthetic', 'Synthetic only', 'needs_review', 'unreviewed', true),
    ('34450000-0000-4445-8445-000000000032', '34450000-0000-4445-8445-000000000021', 'https://upload.wikimedia.org/order3445-stg-db-venue-2.png', 'wikimedia_commons', 'File:order3445-stg-db-venue-2.png', 'https://commons.wikimedia.org/wiki/File:order3445-stg-db-venue-2.png', 'CC0', 'https://creativecommons.org/publicdomain/zero/1.0/', 'Synthetic', 'Synthetic', 'Synthetic only', 'needs_review', 'unreviewed', true),
    ('34450000-0000-4445-8445-000000000033', '34450000-0000-4445-8445-000000000022', 'https://upload.wikimedia.org/order3445-stg-db-artist-1.png', 'wikimedia_commons', 'File:order3445-stg-db-artist-1.png', 'https://commons.wikimedia.org/wiki/File:order3445-stg-db-artist-1.png', 'CC0', 'https://creativecommons.org/publicdomain/zero/1.0/', 'Synthetic', 'Synthetic', 'Synthetic only', 'needs_review', 'unreviewed', true),
    ('34450000-0000-4445-8445-000000000034', '34450000-0000-4445-8445-000000000022', 'https://upload.wikimedia.org/order3445-stg-db-artist-2.png', 'wikimedia_commons', 'File:order3445-stg-db-artist-2.png', 'https://commons.wikimedia.org/wiki/File:order3445-stg-db-artist-2.png', 'CC0', 'https://creativecommons.org/publicdomain/zero/1.0/', 'Synthetic', 'Synthetic', 'Synthetic only', 'needs_review', 'unreviewed', true),
    ('34450000-0000-4445-8445-000000000035', '34450000-0000-4445-8445-000000000023', 'https://upload.wikimedia.org/order3445-stg-db-work-1.png', 'wikimedia_commons', 'File:order3445-stg-db-work-1.png', 'https://commons.wikimedia.org/wiki/File:order3445-stg-db-work-1.png', 'CC0', 'https://creativecommons.org/publicdomain/zero/1.0/', 'Synthetic', 'Synthetic', 'Synthetic only', 'needs_review', 'unreviewed', true),
    ('34450000-0000-4445-8445-000000000036', '34450000-0000-4445-8445-000000000023', 'https://upload.wikimedia.org/order3445-stg-db-work-2.png', 'wikimedia_commons', 'File:order3445-stg-db-work-2.png', 'https://commons.wikimedia.org/wiki/File:order3445-stg-db-work-2.png', 'CC0', 'https://creativecommons.org/publicdomain/zero/1.0/', 'Synthetic', 'Synthetic', 'Synthetic only', 'needs_review', 'unreviewed', true);

  foreach v_entity in array array['venues', 'artists', 'works'] loop
    v_owner := case v_entity
      when 'venues' then v_venue_id
      when 'artists' then '34450000-0000-4445-8445-000000000012'::uuid
      else '34450000-0000-4445-8445-000000000013'::uuid
    end;
    v_candidate_one := case v_entity
      when 'venues' then '34450000-0000-4445-8445-000000000031'::uuid
      when 'artists' then '34450000-0000-4445-8445-000000000033'::uuid
      else '34450000-0000-4445-8445-000000000035'::uuid
    end;
    v_candidate_two := case v_entity
      when 'venues' then '34450000-0000-4445-8445-000000000032'::uuid
      when 'artists' then '34450000-0000-4445-8445-000000000034'::uuid
      else '34450000-0000-4445-8445-000000000036'::uuid
    end;

    v_transition := public.admin_review_image_candidates(
      v_entity,
      array[v_candidate_one, v_candidate_two],
      'approved',
      v_actor,
      '2026-12-07.1',
      jsonb_build_object(
        'fixture', true,
        'ownerId', v_owner,
        'reason', 'explicit_scoped_bulk_review',
        'assessmentClass', 'A',
        'evidenceFingerprints', jsonb_build_object(v_candidate_one::text, 'synthetic-one', v_candidate_two::text, 'synthetic-two'),
        'exactScope', array[v_candidate_one, v_candidate_two]
      )
    );
    if (v_transition ->> 'reviewed')::integer <> 2 then raise exception 'STG Rights scope mismatch'; end if;

    v_transition := public.admin_register_media_asset(
      v_entity, v_owner,
      jsonb_build_object('kind', 'image', 'storage_path', 'order3445-stg-storage-canary/' || v_entity || '-1.png', 'source_type', 'wikimedia', 'source_url', 'https://commons.wikimedia.org/wiki/File:order3445-stg-db-' || v_entity || '-1.png', 'credit', 'Synthetic', 'rights_status', 'approved'),
      v_candidate_one, true, false, v_actor, '2026-12-07.1'
    );
    v_asset_one := (v_transition ->> 'id')::uuid;
    v_transition := public.admin_register_media_asset(
      v_entity, v_owner,
      jsonb_build_object('kind', 'image', 'storage_path', 'order3445-stg-storage-canary/' || v_entity || '-2.png', 'source_type', 'wikimedia', 'source_url', 'https://commons.wikimedia.org/wiki/File:order3445-stg-db-' || v_entity || '-2.png', 'credit', 'Synthetic', 'rights_status', 'approved'),
      v_candidate_two, false, false, v_actor, '2026-12-07.1'
    );
    v_asset_two := (v_transition ->> 'id')::uuid;

    perform public.admin_set_media_primary(v_entity, v_owner, v_asset_two, v_candidate_two, v_actor, '2026-12-07.1');
    perform public.admin_review_media_rights(v_entity, v_owner, v_asset_one, 'needs_review', v_actor, '2026-12-07.1', 'failed_transition_probe');
    begin
      perform public.admin_set_media_primary(v_entity, v_owner, v_asset_one, v_candidate_one, v_actor, '2026-12-07.1');
      raise exception 'ineligible Primary transition unexpectedly succeeded';
    exception when others then
      null;
    end;
    if not exists (select 1 from public.media_assets where id = v_asset_two and is_primary) then
      raise exception 'failed Primary transition removed the existing Primary';
    end if;

    execute format('update public.%I set publication_status = ''published'' where id = $1', v_entity) using v_owner;
    perform public.admin_review_image_candidates(
      v_entity,
      array[v_candidate_two],
      'needs_review',
      v_actor,
      '2026-12-07.1',
      jsonb_build_object('fixture', true, 'ownerId', v_owner, 'reason', 'source_withdrawal_probe')
    );
    if not exists (select 1 from public.media_assets where id = v_asset_two and rights_status = 'needs_review') then
      raise exception 'Candidate Rights revocation did not stop registered Media delivery';
    end if;
    execute format('select publication_status from public.%I where id = $1', v_entity) into v_publication using v_owner;
    if v_publication <> 'published' then raise exception 'Master Publication changed with image Rights'; end if;
    execute format('update public.%I set publication_status = ''draft'' where id = $1', v_entity) using v_owner;

    select count(*) into v_count
    from public.source_image_candidates
    where id in (v_candidate_one, v_candidate_two)
      and is_active
      and review_status <> 'rejected';
    if v_count <> 2 then raise exception 'Sibling Candidate was rejected or deactivated'; end if;

    insert into image_management_canary_result
    select
      v_entity,
      2,
      count(*)::integer,
      count(*) filter (where is_primary)::integer,
      (select count(*)::integer from public.media_management_events event
       where case v_entity
         when 'venues' then event.venue_id = v_owner
         when 'artists' then event.artist_id = v_owner
         else event.work_id = v_owner
       end),
      'draft',
      true,
      exists (select 1 from public.media_assets where id = v_asset_two and is_primary)
    from public.media_assets media
    where case v_entity
      when 'venues' then media.venue_id = v_owner
      when 'artists' then media.artist_id = v_owner
      else media.work_id = v_owner
    end;
  end loop;

  if exists (
    select 1 from image_management_canary_result
    where candidates <> 2 or media <> 2 or primary_count <> 1 or audit_events < 8
      or not sibling_candidates_preserved or not failed_transition_preserved_primary
  ) then
    raise exception 'STG image management postcondition failed';
  end if;
end;
$$;

select * from image_management_canary_result order by entity;

rollback;
