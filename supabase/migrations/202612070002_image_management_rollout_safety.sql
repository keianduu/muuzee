create or replace function public.admin_review_image_candidates(
  p_entity text,
  p_candidate_ids uuid[],
  p_rights_status text,
  p_actor_id uuid,
  p_policy_version text,
  p_evidence jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_expected integer := coalesce(array_length(p_candidate_ids, 1), 0);
  v_eligible integer;
  v_reviewed integer;
  v_candidate record;
  v_media record;
  v_fingerprint_count integer;
begin
  if p_entity not in ('venues', 'artists', 'works', 'exhibitions') then raise exception 'Unknown image owner entity'; end if;
  if v_expected = 0 or v_expected > 100 then raise exception 'Candidate scope must contain 1 to 100 explicit IDs'; end if;
  if p_rights_status not in ('approved', 'needs_review', 'rejected') then raise exception 'Invalid Rights status'; end if;
  if p_policy_version <> '2026-12-07.1' then raise exception 'Current Rights Policy version is required'; end if;
  if p_actor_id is null then raise exception 'Human approver is required'; end if;

  if p_rights_status = 'approved' and p_evidence ->> 'reason' = 'explicit_scoped_bulk_review' then
    if p_evidence ->> 'assessmentClass' <> 'A' then raise exception 'Bulk approval is limited to class A'; end if;
    if nullif(p_evidence ->> 'ownerId', '') is null then raise exception 'Bulk approval requires one exact owner'; end if;
    if jsonb_typeof(p_evidence -> 'evidenceFingerprints') <> 'object' then raise exception 'Bulk approval requires current Evidence fingerprints'; end if;
    select count(*) into v_fingerprint_count from jsonb_object_keys(p_evidence -> 'evidenceFingerprints');
    if v_fingerprint_count <> v_expected then raise exception 'Bulk approval Evidence scope mismatch'; end if;
    if exists (
      select 1 from unnest(p_candidate_ids) candidate_id
      where nullif(p_evidence -> 'evidenceFingerprints' ->> candidate_id::text, '') is null
    ) then raise exception 'Bulk approval Evidence fingerprint missing'; end if;
  end if;

  select count(*) into v_eligible
  from public.source_image_candidates candidate
  join public.source_records source on source.id = candidate.source_record_id
  where candidate.id = any(p_candidate_ids)
    and case p_entity
      when 'venues' then source.venue_id is not null
      when 'artists' then source.artist_id is not null
      when 'works' then source.work_id is not null
      when 'exhibitions' then source.exhibition_id is not null
      else false
    end
    and (
      nullif(p_evidence ->> 'ownerId', '') is null
      or case p_entity
        when 'venues' then source.venue_id = (p_evidence ->> 'ownerId')::uuid
        when 'artists' then source.artist_id = (p_evidence ->> 'ownerId')::uuid
        when 'works' then source.work_id = (p_evidence ->> 'ownerId')::uuid
        when 'exhibitions' then source.exhibition_id = (p_evidence ->> 'ownerId')::uuid
        else false
      end
    )
    and (p_rights_status <> 'approved' or (candidate.is_active and candidate.review_status <> 'rejected'));
  if v_eligible <> v_expected then raise exception 'Candidate scope contains missing or ineligible rows'; end if;

  update public.source_image_candidates
  set rights_status = p_rights_status
  where id = any(p_candidate_ids);
  get diagnostics v_reviewed = row_count;

  for v_candidate in
    select candidate.id, source.exhibition_id, source.venue_id, source.artist_id, source.work_id
    from public.source_image_candidates candidate
    join public.source_records source on source.id = candidate.source_record_id
    where candidate.id = any(p_candidate_ids)
  loop
    insert into public.media_management_events (
      exhibition_id, venue_id, artist_id, work_id, source_image_candidate_id,
      event_type, actor_id, policy_version, details
    ) values (
      v_candidate.exhibition_id, v_candidate.venue_id, v_candidate.artist_id, v_candidate.work_id,
      v_candidate.id, case when p_rights_status = 'approved' then 'rights_approved' else 'rights_revoked' end,
      p_actor_id, p_policy_version, p_evidence || jsonb_build_object('rights_status', p_rights_status, 'scope_size', v_expected)
    );
  end loop;

  if p_rights_status <> 'approved' then
    for v_media in
      select distinct asset.id, asset.exhibition_id, asset.venue_id, asset.artist_id, asset.work_id
      from public.media_assets asset
      join public.media_management_events registered on registered.media_asset_id = asset.id
      where registered.source_image_candidate_id = any(p_candidate_ids)
        and registered.event_type in ('candidate_registered', 'primary_changed')
    loop
      update public.media_assets
      set rights_status = p_rights_status, rights_checked_at = now()
      where id = v_media.id;
      insert into public.media_management_events (
        exhibition_id, venue_id, artist_id, work_id, media_asset_id,
        event_type, actor_id, policy_version, details
      ) values (
        v_media.exhibition_id, v_media.venue_id, v_media.artist_id, v_media.work_id,
        v_media.id, 'rights_revoked', p_actor_id, p_policy_version,
        jsonb_build_object('rights_status', p_rights_status, 'reason', 'candidate_rights_revoked')
      );
    end loop;
  end if;

  return jsonb_build_object('reviewed', v_reviewed, 'candidateIds', to_jsonb(p_candidate_ids));
end;
$$;

revoke all on function public.admin_review_image_candidates(text, uuid[], text, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.admin_review_image_candidates(text, uuid[], text, uuid, text, jsonb) to service_role;

comment on function public.admin_review_image_candidates(text, uuid[], text, uuid, text, jsonb) is
  'Applies bounded Human Candidate Rights judgments under the exact current policy. Bulk approval is class-A, single-owner, Evidence-snapshot guarded. Revocation propagates to registered Media without changing Master Publication.';
