\set ON_ERROR_STOP on

begin;

select set_config('request.headers', '{"host":"127.0.0.1:54321"}', true);

insert into public.data_sources(key, name, base_url)
values
  ('wikidata', 'Wikidata', 'https://www.wikidata.org'),
  ('wikimedia_commons', 'Wikimedia Commons', 'https://commons.wikimedia.org')
on conflict (key) do nothing;

insert into public.venues(id, slug, name, normalized_name, venue_type, publication_status)
values
  ('60000000-0000-4000-8000-000000000011', 'venue-image-keep', 'Venue Image Keep', 'venueimagekeep', 'museum', 'draft'),
  ('60000000-0000-4000-8000-000000000012', 'venue-image-no-qid', 'Venue Image Official Research', 'venueimageofficialresearch', 'museum', 'draft'),
  ('60000000-0000-4000-8000-000000000013', 'venue-image-review', 'Venue Image Review', 'venueimagereview', 'museum', 'draft');

insert into public.venue_eligibility_policy_activations(
  policy_version, manifest_checksum, expected_total, expected_keep, expected_review,
  expected_exclude, is_active, activated_at
) values ('venue-image-test.v1', repeat('a', 64), 3, 2, 1, 0, true, now());

insert into public.venue_eligibility_decisions(
  venue_id, source_key, external_id, identity_key, decision, reason_code,
  evidence, policy_version, manifest_checksum, decision_origin, event_key
) values
  ('60000000-0000-4000-8000-000000000011', 'wikidata', 'Q6000011', 'venue:60000000-0000-4000-8000-000000000011', 'keep', 'fixture', '{}', 'venue-image-test.v1', repeat('a', 64), 'manifest_backfill', 'venue-image-test:keep'),
  ('60000000-0000-4000-8000-000000000012', 'canonical', '60000000-0000-4000-8000-000000000012', 'venue:60000000-0000-4000-8000-000000000012', 'keep', 'fixture', '{}', 'venue-image-test.v1', repeat('a', 64), 'manifest_backfill', 'venue-image-test:no-qid'),
  ('60000000-0000-4000-8000-000000000013', 'wikidata', 'Q6000013', 'venue:60000000-0000-4000-8000-000000000013', 'review', 'fixture', '{}', 'venue-image-test.v1', repeat('a', 64), 'manifest_backfill', 'venue-image-test:review');

insert into public.venue_external_match_candidates(
  venue_id, provider, external_id, label_en, confidence, status, raw_payload
) values
  ('60000000-0000-4000-8000-000000000011', 'wikidata', 'Q6000011', 'Venue Image Keep', 1, 'matched', '{}'),
  ('60000000-0000-4000-8000-000000000013', 'wikidata', 'Q6000013', 'Venue Image Review', 1, 'matched', '{}');

insert into public.media_assets(
  id, venue_id, storage_path, rights_status, is_primary
) values ('60000000-0000-4000-8000-000000000021', '60000000-0000-4000-8000-000000000011', 'fixture/existing-primary.jpg', 'approved', true);

insert into public.source_records(
  id, data_source_id, external_id, venue_id, source_url, raw_payload
) values (
  '60000000-0000-4000-8000-000000000022', (select id from public.data_sources where key = 'wikimedia_commons'),
  'legacy:venue-image-keep', '60000000-0000-4000-8000-000000000011',
  'https://commons.wikimedia.org/wiki/File:Venue_Image_Keep.jpg', '{}'
);

insert into public.source_image_candidates(
  source_record_id, image_url, provider, stable_identifier, source_url,
  review_status, rights_status, is_active
) values (
  '60000000-0000-4000-8000-000000000022', 'https://upload.wikimedia.org/old.jpg',
  'wikimedia_commons', 'File:Venue Image Keep.jpg',
  'https://commons.wikimedia.org/wiki/File:Venue_Image_Keep.jpg',
  'accepted', 'approved', true
);

create temporary table venue_image_fixture(scope_content text, scope_checksum text, scope_id uuid, run_id uuid) on commit drop;

insert into venue_image_fixture(scope_content, scope_checksum)
select content, encode(extensions.digest(convert_to(content, 'UTF8'), 'sha256'), 'hex')
from (values (
  '{"policyVersion":"venue-image-test.v1","manifestChecksum":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","venues":[{"venueId":"60000000-0000-4000-8000-000000000011","qids":["Q6000011"]},{"venueId":"60000000-0000-4000-8000-000000000012","qids":[]}]}'
)) value(content);

update venue_image_fixture fixture
set scope_id = (result ->> 'scopeId')::uuid
from venue_image_fixture source,
lateral public.prepare_venue_image_discovery_scope(
  'venue-image-test.v1', source.scope_content, source.scope_checksum, 2, 3, 'local', now()
) result;

-- Preparing the same exact Scope is idempotent and does not duplicate rows.
select public.prepare_venue_image_discovery_scope(
  'venue-image-test.v1', scope_content, scope_checksum, 2, 3, 'local', now()
) from venue_image_fixture;

update venue_image_fixture set run_id = gen_random_uuid();
insert into public.import_runs(id, data_source_id, operation_type, status, metrics)
select run_id, (select id from public.data_sources where key = 'wikimedia_commons'), 'wikimedia_venue_image_discovery', 'running',
  jsonb_build_object(
    'scopeId', scope_id, 'scopeVersion', 'venue-image-test.v1', 'scopeChecksum', scope_checksum,
    'candidatePersistenceOnly', true, 'primaryMutation', false, 'storageMutation', false,
    'rightsApproval', false, 'publicationMutation', false
  )
from venue_image_fixture;

create temporary table venue_image_claimed as
select claim.* from venue_image_fixture fixture,
lateral public.claim_venue_image_discovery_inventory(
  fixture.scope_id, 'venue-image-test.v1', fixture.scope_checksum, fixture.run_id, 20, 20, 300, now()
) claim;

select public.settle_venue_image_discovery_inventory(
  fixture.run_id, claimed.id, 'completed',
  jsonb_build_array(jsonb_build_object(
    'qid', 'Q6000011', 'fileTitle', 'File:Venue Image Keep.jpg',
    'imageUrl', 'https://upload.wikimedia.org/current.jpg',
    'thumbnailUrl', 'https://upload.wikimedia.org/thumb.jpg',
    'sourceUrl', 'https://commons.wikimedia.org/wiki/File:Venue_Image_Keep.jpg',
    'author', 'Fixture Author', 'credit', 'Fixture Credit',
    'licenseShortName', 'CC BY 4.0', 'licenseUrl', 'https://creativecommons.org/licenses/by/4.0/',
    'usageTerms', 'Attribution', 'venueName', 'Venue Image Keep',
    'discoverySource', 'wikidata_p18', 'raw', '{}'::jsonb, 'checksum', repeat('b', 64)
  )), '[]', 2, 'estimated', null, 0, now()
) from venue_image_fixture fixture
join venue_image_claimed claimed on claimed.venue_id = '60000000-0000-4000-8000-000000000011';

select public.settle_venue_image_discovery_inventory(
  fixture.run_id, claimed.id, 'official_research', '[]',
  '[{"source":"official_research","result":"wikidata_identity_missing"}]', 0, 'estimated', null, 0, now()
) from venue_image_fixture fixture
join venue_image_claimed claimed on claimed.venue_id = '60000000-0000-4000-8000-000000000012';

do $$
begin
  if (select count(*) from public.venue_image_discovery_scope_items) <> 2 then
    raise exception 'Review isolation or idempotent Scope validation failed';
  end if;
  if (select count(*) from public.venue_image_discovery_inventory where state = 'completed') <> 1
    or (select count(*) from public.venue_image_discovery_inventory where state = 'official_research') <> 1 then
    raise exception 'Venue image terminal state validation failed';
  end if;
  if (select count(*) from public.media_assets where venue_id = '60000000-0000-4000-8000-000000000011' and is_primary) <> 1 then
    raise exception 'Existing Primary was changed';
  end if;
  if (select count(*) from public.source_image_candidates candidate
      join public.source_records source on source.id = candidate.source_record_id
      where source.venue_id = '60000000-0000-4000-8000-000000000011'
        and candidate.provider = 'wikimedia_commons'
        and candidate.stable_identifier = 'File:Venue Image Keep.jpg') <> 1 then
    raise exception 'Commons Candidate deduplication failed';
  end if;
  if not exists (
    select 1 from public.source_image_candidates candidate
    join public.source_records source on source.id = candidate.source_record_id
    where source.venue_id = '60000000-0000-4000-8000-000000000011'
      and candidate.review_status = 'accepted' and candidate.rights_status = 'approved'
  ) then
    raise exception 'Existing review/Rights decision was changed';
  end if;
end;
$$;

rollback;
