export type VenueImageCorrectionCandidate = {
  qid: string;
  fileTitle: string;
  imageUrl: string;
  thumbnailUrl: string | null;
  sourceUrl: string;
  author: string | null;
  credit: string | null;
  licenseShortName: string | null;
  licenseUrl: string | null;
  usageTerms: string | null;
  venueName: string;
  discoverySource: "wikidata_p18" | "commons_category" | "wikipedia_article";
  raw: Record<string, unknown>;
  checksum: string;
};

export type VenueImageIdentityCorrectionInput = {
  venueId: string;
  venueName: string;
  venueOfficialUrl: string;
  wrongQid: string;
  correctQid: string;
  wrongMatchCandidateId: string;
  wrongImageCandidateId: string;
  wrongImageFileTitle: string;
  correctEntity: Record<string, unknown>;
  correctLabelJa: string | null;
  correctLabelEn: string | null;
  correctOfficialUrl: string | null;
  correctLatitude: number | null;
  correctLongitude: number | null;
  correctImageFileTitle: string | null;
  candidates: VenueImageCorrectionCandidate[];
  expectedVenueCount: number;
  expectedKeepCount: number;
  policyVersion: string;
  eligibilityChecksum: string;
};

function sqlText(value: string | null) {
  return value == null ? "null" : `'${value.replaceAll("'", "''")}'`;
}

function sqlJson(value: unknown) {
  return `${sqlText(JSON.stringify(value))}::jsonb`;
}

function candidateStatements(input: VenueImageIdentityCorrectionInput) {
  return input.candidates.map((candidate) => {
    const externalId = `venue-image:${input.venueId}:${candidate.fileTitle}`;
    return `
    if exists (
      select 1 from public.source_records source
      join public.data_sources data_source on data_source.id = source.data_source_id
      where data_source.key = 'wikimedia_commons' and source.external_id = ${sqlText(externalId)}
        and (source.venue_id is distinct from v_venue_id
          or num_nonnulls(source.exhibition_id, source.artist_id, source.work_id) > 0)
    ) then raise exception 'Correct image source ownership conflict'; end if;

    insert into public.source_records(
      data_source_id, external_id, venue_id, source_url, raw_payload, checksum, fetched_at
    ) values (
      v_commons_source_id, ${sqlText(externalId)}, v_venue_id, ${sqlText(candidate.sourceUrl)},
      ${sqlJson(candidate.raw)}, ${sqlText(candidate.checksum)}, now()
    ) on conflict (data_source_id, external_id) do update set
      source_url = excluded.source_url, raw_payload = excluded.raw_payload,
      checksum = excluded.checksum, fetched_at = excluded.fetched_at;

    select id into v_source_id from public.source_records
    where data_source_id = v_commons_source_id and external_id = ${sqlText(externalId)};

    if exists (
      select 1 from public.source_image_candidates candidate
      where candidate.source_record_id = v_source_id
        and candidate.provider = 'wikimedia_commons'
        and candidate.stable_identifier = ${sqlText(candidate.fileTitle)}
        and (candidate.review_status <> 'unreviewed'
          or candidate.rights_status <> 'needs_review'
          or not candidate.is_active)
    ) then raise exception 'Correct image Candidate carries a Human or Rights decision'; end if;

    insert into public.source_image_candidates(
      source_record_id, image_url, thumbnail_url, provider, stable_identifier,
      source_url, author, credit, license_short_name, license_url, usage_terms,
      candidate_entity_id, candidate_entity_label, candidate_match_confidence,
      candidate_match_threshold, candidate_kind, discovery_source,
      contents_rights_type, contents_access, review_status, rights_status,
      is_active, last_seen_at
    ) values (
      v_source_id, ${sqlText(candidate.imageUrl)}, ${sqlText(candidate.thumbnailUrl)},
      'wikimedia_commons', ${sqlText(candidate.fileTitle)}, ${sqlText(candidate.sourceUrl)},
      ${sqlText(candidate.author)}, ${sqlText(candidate.credit)}, ${sqlText(candidate.licenseShortName)},
      ${sqlText(candidate.licenseUrl)}, ${sqlText(candidate.usageTerms)}, ${sqlText(candidate.qid)},
      ${sqlText(candidate.venueName)}, 1, 1, 'probable', ${sqlText(candidate.discoverySource)},
      ${sqlText(candidate.licenseShortName)}, ${sqlText(candidate.usageTerms)},
      'unreviewed', 'needs_review', true, now()
    ) on conflict (source_record_id, provider, stable_identifier) do update set
      image_url = excluded.image_url, thumbnail_url = excluded.thumbnail_url,
      source_url = excluded.source_url, author = excluded.author, credit = excluded.credit,
      license_short_name = excluded.license_short_name, license_url = excluded.license_url,
      usage_terms = excluded.usage_terms, candidate_entity_id = excluded.candidate_entity_id,
      candidate_entity_label = excluded.candidate_entity_label,
      discovery_source = excluded.discovery_source,
      contents_rights_type = excluded.contents_rights_type,
      contents_access = excluded.contents_access, last_seen_at = excluded.last_seen_at;
`;
  }).join("\n");
}

export function buildVenueImageIdentityCorrectionSql(input: VenueImageIdentityCorrectionInput) {
  if (!input.candidates.length || input.candidates.length > 3) {
    throw new Error("Venue image identity correction requires 1 to 3 bounded Candidates");
  }
  if (input.candidates.some((candidate) => candidate.qid !== input.correctQid)) {
    throw new Error("Venue image identity correction Candidate QID mismatch");
  }

  const correctionEvidence = {
    order: "344.3",
    phase: "B.2",
    reason: "provider_identity_mismatch",
    wrongQid: input.wrongQid,
    correctQid: input.correctQid,
    evidenceUrls: [
      `https://www.wikidata.org/wiki/${input.wrongQid}`,
      `https://www.wikidata.org/wiki/${input.correctQid}`,
      input.venueOfficialUrl,
    ],
  };
  const correctIdentityPayload = {
    qid: input.correctQid,
    correction: correctionEvidence,
    raw: input.correctEntity,
  };

  return `begin;
do $order3443$
declare
  v_venue_id uuid := ${sqlText(input.venueId)}::uuid;
  v_wikidata_source_id uuid;
  v_commons_source_id uuid;
  v_wikidata_record_id uuid;
  v_source_id uuid;
  v_venue_count integer;
  v_keep_count integer;
  v_occurrences_before integer;
  v_holdings_before integer;
  v_presentations_before integer;
  v_media_before integer;
  v_primary_before integer;
  v_approved_rights_before integer;
  v_published_before integer;
begin
  select count(*) into v_venue_count from public.venues;
  select count(*) into v_keep_count from public.venue_eligibility_decisions
    where is_current and decision = 'keep';
  if v_venue_count <> ${input.expectedVenueCount} or v_keep_count <> ${input.expectedKeepCount} then
    raise exception 'Venue identity correction global baseline mismatch';
  end if;
  if not exists (
    select 1 from public.venue_eligibility_policy_activations
    where is_active and activated_at is not null
      and policy_version = ${sqlText(input.policyVersion)}
      and manifest_checksum = ${sqlText(input.eligibilityChecksum)}
      and expected_keep = ${input.expectedKeepCount}
  ) then raise exception 'Venue identity correction active policy mismatch'; end if;
  if not exists (
    select 1 from public.venues venue
    where venue.id = v_venue_id and venue.name = ${sqlText(input.venueName)}
      and venue.official_url = ${sqlText(input.venueOfficialUrl)}
      and venue.publication_status = 'draft' and venue.is_active
  ) then raise exception 'Whitney Canonical precondition mismatch'; end if;
  if not exists (
    select 1 from public.venue_eligibility_decisions
    where venue_id = v_venue_id and is_current and decision = 'keep'
      and policy_version = ${sqlText(input.policyVersion)}
      and manifest_checksum = ${sqlText(input.eligibilityChecksum)}
  ) then raise exception 'Whitney eligibility precondition mismatch'; end if;

  if not exists (
    select 1 from public.venue_external_match_candidates
    where id = ${sqlText(input.wrongMatchCandidateId)}::uuid and venue_id = v_venue_id
      and provider = 'wikidata' and external_id = ${sqlText(input.wrongQid)}
      and status in ('matched', 'rejected')
  ) then raise exception 'Incorrect QID precondition mismatch'; end if;
  if exists (
    select 1 from public.venue_external_match_candidates
    where provider = 'wikidata' and external_id = ${sqlText(input.correctQid)}
      and venue_id <> v_venue_id and status <> 'rejected'
  ) then raise exception 'Correct QID is owned by another Canonical'; end if;
  if exists (
    select 1 from public.source_records source
    join public.data_sources data_source on data_source.id = source.data_source_id
    where data_source.key = 'wikidata' and source.external_id = ${sqlText(input.correctQid)}
      and (source.venue_id is distinct from v_venue_id
        or num_nonnulls(source.exhibition_id, source.artist_id, source.work_id) > 0)
  ) then raise exception 'Correct QID source ownership conflict'; end if;
  if not exists (
    select 1 from public.source_image_candidates candidate
    join public.source_records source on source.id = candidate.source_record_id
    where candidate.id = ${sqlText(input.wrongImageCandidateId)}::uuid
      and source.venue_id = v_venue_id
      and candidate.stable_identifier = ${sqlText(input.wrongImageFileTitle)}
      and candidate.candidate_entity_id = ${sqlText(input.wrongQid)}
      and ((candidate.review_status = 'unreviewed' and candidate.is_active)
        or (candidate.review_status = 'rejected' and not candidate.is_active))
      and candidate.rights_status = 'needs_review'
  ) then raise exception 'Incorrect image Candidate precondition mismatch'; end if;

  select count(*) into v_occurrences_before from public.exhibition_occurrences where venue_id = v_venue_id;
  select count(*) into v_holdings_before from public.collection_holdings where venue_id = v_venue_id;
  select count(*) into v_presentations_before from public.work_presentations where venue_id = v_venue_id;
  select count(*) into v_media_before from public.media_assets where venue_id = v_venue_id;
  select count(*) into v_primary_before from public.media_assets where venue_id = v_venue_id and is_primary;
  select count(*) into v_approved_rights_before from public.source_image_candidates where rights_status = 'approved';
  select count(*) into v_published_before from public.venues where publication_status = 'published';

  select id into strict v_wikidata_source_id from public.data_sources where key = 'wikidata';
  select id into strict v_commons_source_id from public.data_sources where key = 'wikimedia_commons';

  insert into public.source_records(
    data_source_id, external_id, venue_id, source_url, raw_payload, fetched_at
  ) values (
    v_wikidata_source_id, ${sqlText(input.correctQid)}, v_venue_id,
    ${sqlText(`https://www.wikidata.org/wiki/${input.correctQid}`)}, ${sqlJson(correctIdentityPayload)}, now()
  ) on conflict (data_source_id, external_id) do update set
    source_url = excluded.source_url, raw_payload = excluded.raw_payload,
    fetched_at = excluded.fetched_at;
  select id into v_wikidata_record_id from public.source_records
    where data_source_id = v_wikidata_source_id and external_id = ${sqlText(input.correctQid)};

  insert into public.venue_external_match_candidates(
    venue_id, provider, external_id, label_ja, label_en, official_url,
    latitude, longitude, image_file_title, confidence, match_reasons,
    status, raw_payload, last_seen_at
  ) values (
    v_venue_id, 'wikidata', ${sqlText(input.correctQid)}, ${sqlText(input.correctLabelJa)},
    ${sqlText(input.correctLabelEn)}, ${sqlText(input.correctOfficialUrl)},
    ${input.correctLatitude ?? "null"}, ${input.correctLongitude ?? "null"},
    ${sqlText(input.correctImageFileTitle)}, 1,
    '["human_approved_order3443_identity_correction","provider_entity_and_official_site_aligned"]'::jsonb,
    'matched', ${sqlJson(correctIdentityPayload)}, now()
  ) on conflict (venue_id, provider, external_id) do update set
    label_ja = excluded.label_ja, label_en = excluded.label_en,
    official_url = excluded.official_url, latitude = excluded.latitude,
    longitude = excluded.longitude, image_file_title = excluded.image_file_title,
    confidence = excluded.confidence, match_reasons = excluded.match_reasons,
    status = 'matched', raw_payload = excluded.raw_payload, last_seen_at = excluded.last_seen_at;

  update public.venue_external_match_candidates set
    status = 'rejected',
    raw_payload = coalesce(raw_payload, '{}'::jsonb) || jsonb_build_object(
      'identityCorrection', ${sqlJson(correctionEvidence)}, 'rejectedAt', now()
    ),
    last_seen_at = now()
  where id = ${sqlText(input.wrongMatchCandidateId)}::uuid and venue_id = v_venue_id
    and provider = 'wikidata' and external_id = ${sqlText(input.wrongQid)};

  update public.source_image_candidates set
    review_status = 'rejected', is_active = false,
    notes = case when coalesce(notes, '') like '%Order 344.3 Phase B.2 identity mismatch%'
      then notes else concat_ws(E'\\n', nullif(notes, ''),
        'Order 344.3 Phase B.2 identity mismatch: source entity is a Human, not the Venue. Rights status was not changed.') end,
    last_seen_at = now()
  where id = ${sqlText(input.wrongImageCandidateId)}::uuid;

${candidateStatements(input)}

  update public.venues set image_search_status = case
    when exists (
      select 1 from public.source_image_candidates candidate
      join public.source_records source on source.id = candidate.source_record_id
      where source.venue_id = v_venue_id and candidate.is_active
        and candidate.review_status <> 'rejected' and candidate.discovery_source = 'wikidata_p18'
    ) then 'p18_found'
    when exists (
      select 1 from public.source_image_candidates candidate
      join public.source_records source on source.id = candidate.source_record_id
      where source.venue_id = v_venue_id and candidate.is_active
        and candidate.review_status <> 'rejected' and candidate.discovery_source = 'commons_category'
    ) then 'commons_candidate_found'
    when exists (
      select 1 from public.source_image_candidates candidate
      join public.source_records source on source.id = candidate.source_record_id
      where source.venue_id = v_venue_id and candidate.is_active
        and candidate.review_status <> 'rejected' and candidate.discovery_source = 'wikipedia_article'
    ) then 'wikipedia_candidate_found'
    else 'no_image_found' end
  where id = v_venue_id;

  if (select count(*) from public.venue_external_match_candidates
      where venue_id = v_venue_id and provider = 'wikidata'
        and external_id = ${sqlText(input.correctQid)} and status = 'matched') <> 1
    or exists (select 1 from public.venue_external_match_candidates
      where venue_id = v_venue_id and provider = 'wikidata'
        and external_id = ${sqlText(input.wrongQid)} and status = 'matched') then
    raise exception 'Venue identity correction postcondition failed';
  end if;
  if (select count(*) from public.source_image_candidates candidate
      join public.source_records source on source.id = candidate.source_record_id
      where source.venue_id = v_venue_id and candidate.candidate_entity_id = ${sqlText(input.correctQid)}
        and candidate.is_active and candidate.review_status = 'unreviewed'
        and candidate.rights_status = 'needs_review') <> ${input.candidates.length} then
    raise exception 'Correct image Candidate postcondition failed';
  end if;
  if exists (
    select 1 from public.source_image_candidates candidate
    join public.source_records source on source.id = candidate.source_record_id
    where source.venue_id = v_venue_id and candidate.candidate_entity_id = ${sqlText(input.wrongQid)}
      and candidate.is_active
  ) then raise exception 'Incorrect active image Candidate remains'; end if;
  if (select count(*) from public.exhibition_occurrences where venue_id = v_venue_id) <> v_occurrences_before
    or (select count(*) from public.collection_holdings where venue_id = v_venue_id) <> v_holdings_before
    or (select count(*) from public.work_presentations where venue_id = v_venue_id) <> v_presentations_before
    or (select count(*) from public.media_assets where venue_id = v_venue_id) <> v_media_before
    or (select count(*) from public.media_assets where venue_id = v_venue_id and is_primary) <> v_primary_before
    or (select count(*) from public.source_image_candidates where rights_status = 'approved') <> v_approved_rights_before
    or (select count(*) from public.venues where publication_status = 'published') <> v_published_before then
    raise exception 'Venue identity correction crossed the approved mutation boundary';
  end if;
end
$order3443$;
commit;`;
}
