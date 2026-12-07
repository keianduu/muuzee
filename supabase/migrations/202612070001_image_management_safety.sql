create table public.media_management_events (
  id uuid primary key default gen_random_uuid(),
  exhibition_id uuid references public.exhibitions(id) on delete cascade,
  venue_id uuid references public.venues(id) on delete cascade,
  artist_id uuid references public.artists(id) on delete cascade,
  work_id uuid references public.works(id) on delete cascade,
  media_asset_id uuid references public.media_assets(id) on delete set null,
  source_image_candidate_id uuid references public.source_image_candidates(id) on delete set null,
  event_type text not null check (event_type in (
    'media_registered', 'primary_changed', 'rights_approved',
    'rights_revoked', 'candidate_registered', 'candidate_rejected'
  )),
  actor_id uuid,
  policy_version text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint media_management_events_exactly_one_owner_chk
    check (num_nonnulls(exhibition_id, venue_id, artist_id, work_id) = 1)
);

create index media_management_events_venue_idx on public.media_management_events (venue_id, created_at desc) where venue_id is not null;
create index media_management_events_artist_idx on public.media_management_events (artist_id, created_at desc) where artist_id is not null;
create index media_management_events_work_idx on public.media_management_events (work_id, created_at desc) where work_id is not null;
create index media_management_events_exhibition_idx on public.media_management_events (exhibition_id, created_at desc) where exhibition_id is not null;
create index media_management_events_candidate_idx on public.media_management_events (source_image_candidate_id, created_at desc) where source_image_candidate_id is not null;

alter table public.media_management_events enable row level security;

revoke all on table public.media_management_events from public, anon, authenticated;
grant select, insert on table public.media_management_events to service_role;

comment on table public.media_management_events is
  'Append-only audit history for Admin Media registration, Rights judgments, Candidate decisions, and Primary changes. Rights pre-assessment remains advisory and never writes approved status.';

create or replace function public.admin_image_owner_object(p_entity text, p_owner_id uuid)
returns jsonb
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case p_entity
    when 'venues' then jsonb_build_object('exhibition_id', null, 'venue_id', p_owner_id, 'artist_id', null, 'work_id', null)
    when 'artists' then jsonb_build_object('exhibition_id', null, 'venue_id', null, 'artist_id', p_owner_id, 'work_id', null)
    when 'works' then jsonb_build_object('exhibition_id', null, 'venue_id', null, 'artist_id', null, 'work_id', p_owner_id)
    when 'exhibitions' then jsonb_build_object('exhibition_id', p_owner_id, 'venue_id', null, 'artist_id', null, 'work_id', null)
    else null
  end;
$$;

create or replace function public.admin_register_media_asset(
  p_entity text,
  p_owner_id uuid,
  p_asset jsonb,
  p_candidate_id uuid default null,
  p_make_primary boolean default false,
  p_replace_primary boolean default false,
  p_actor_id uuid default null,
  p_policy_version text default '2026-12-07.1'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner jsonb := public.admin_image_owner_object(p_entity, p_owner_id);
  v_asset public.media_assets%rowtype;
  v_candidate public.source_image_candidates%rowtype;
  v_existing uuid;
  v_now timestamptz := now();
  v_primary_changed boolean := false;
begin
  if v_owner is null then raise exception 'Unknown image owner entity'; end if;
  if nullif(p_asset ->> 'storage_path', '') is null then raise exception 'Storage path is required'; end if;
  if coalesce(p_asset ->> 'rights_status', '') <> 'approved' then raise exception 'Only Human-approved Media can be registered'; end if;

  perform pg_advisory_xact_lock(hashtextextended(p_entity || ':' || p_owner_id::text, 0));

  if p_candidate_id is not null then
    select candidate.* into v_candidate
    from public.source_image_candidates candidate
    join public.source_records source on source.id = candidate.source_record_id
    where candidate.id = p_candidate_id
      and case p_entity
        when 'venues' then source.venue_id = p_owner_id
        when 'artists' then source.artist_id = p_owner_id
        when 'works' then source.work_id = p_owner_id
        when 'exhibitions' then source.exhibition_id = p_owner_id
        else false
      end;
    if not found then raise exception 'Candidate does not belong to the requested owner'; end if;
    if v_candidate.is_active is not true or v_candidate.review_status = 'rejected' or v_candidate.rights_status <> 'approved' then
      raise exception 'Candidate is inactive, rejected, or lacks Human Rights approval';
    end if;
  end if;

  if nullif(p_asset ->> 'source_url', '') is not null then
    select id into v_existing from public.media_assets
    where source_url = p_asset ->> 'source_url'
      and case p_entity
        when 'venues' then venue_id = p_owner_id
        when 'artists' then artist_id = p_owner_id
        when 'works' then work_id = p_owner_id
        when 'exhibitions' then exhibition_id = p_owner_id
        else false
      end
    limit 1;
  end if;
  if v_existing is not null then
    return jsonb_build_object('id', v_existing, 'inserted', false, 'primaryChanged', false);
  end if;

  insert into public.media_assets (
    exhibition_id, venue_id, artist_id, work_id, kind, storage_path,
    original_filename, source_type, source_url, credit, usage_note,
    reported_license, reported_license_url, reported_author,
    reported_usage_terms, rights_status, rights_checked_at, valid_until, is_primary
  ) values (
    (v_owner ->> 'exhibition_id')::uuid,
    (v_owner ->> 'venue_id')::uuid,
    (v_owner ->> 'artist_id')::uuid,
    (v_owner ->> 'work_id')::uuid,
    coalesce(nullif(p_asset ->> 'kind', ''), 'image'),
    p_asset ->> 'storage_path',
    nullif(p_asset ->> 'original_filename', ''),
    nullif(p_asset ->> 'source_type', ''),
    nullif(p_asset ->> 'source_url', ''),
    nullif(p_asset ->> 'credit', ''),
    nullif(p_asset ->> 'usage_note', ''),
    nullif(p_asset ->> 'reported_license', ''),
    nullif(p_asset ->> 'reported_license_url', ''),
    nullif(p_asset ->> 'reported_author', ''),
    nullif(p_asset ->> 'reported_usage_terms', ''),
    'approved',
    v_now,
    nullif(p_asset ->> 'valid_until', '')::date,
    false
  ) returning * into v_asset;

  if p_candidate_id is not null then
    update public.source_image_candidates
    set review_status = 'accepted', is_active = true, last_seen_at = greatest(coalesce(last_seen_at, v_now), v_now)
    where id = p_candidate_id;
  end if;

  if p_make_primary and (
    p_replace_primary or not exists (
      select 1 from public.media_assets media
      where media.is_primary and case p_entity
        when 'venues' then media.venue_id = p_owner_id
        when 'artists' then media.artist_id = p_owner_id
        when 'works' then media.work_id = p_owner_id
        when 'exhibitions' then media.exhibition_id = p_owner_id
        else false
      end
    )
  ) then
    update public.media_assets set is_primary = false
    where id <> v_asset.id and is_primary
      and case p_entity
        when 'venues' then venue_id = p_owner_id
        when 'artists' then artist_id = p_owner_id
        when 'works' then work_id = p_owner_id
        when 'exhibitions' then exhibition_id = p_owner_id
        else false
      end;
    update public.media_assets set is_primary = true where id = v_asset.id;
    v_primary_changed := true;
  end if;

  insert into public.media_management_events (
    exhibition_id, venue_id, artist_id, work_id, media_asset_id,
    source_image_candidate_id, event_type, actor_id, policy_version, details
  ) values (
    (v_owner ->> 'exhibition_id')::uuid, (v_owner ->> 'venue_id')::uuid,
    (v_owner ->> 'artist_id')::uuid, (v_owner ->> 'work_id')::uuid,
    v_asset.id, p_candidate_id, case when p_candidate_id is null then 'media_registered' else 'candidate_registered' end,
    p_actor_id, p_policy_version, jsonb_build_object('storage_path', v_asset.storage_path, 'made_primary', v_primary_changed)
  );
  if v_primary_changed then
    insert into public.media_management_events (
      exhibition_id, venue_id, artist_id, work_id, media_asset_id,
      source_image_candidate_id, event_type, actor_id, policy_version, details
    ) values (
      (v_owner ->> 'exhibition_id')::uuid, (v_owner ->> 'venue_id')::uuid,
      (v_owner ->> 'artist_id')::uuid, (v_owner ->> 'work_id')::uuid,
      v_asset.id, p_candidate_id, 'primary_changed', p_actor_id, p_policy_version,
      jsonb_build_object('source', case when p_candidate_id is null then 'manual_registration' else 'candidate_registration' end)
    );
  end if;

  return jsonb_build_object('id', v_asset.id, 'inserted', true, 'primaryChanged', v_primary_changed);
end;
$$;

create or replace function public.admin_set_media_primary(
  p_entity text,
  p_owner_id uuid,
  p_media_asset_id uuid,
  p_candidate_id uuid default null,
  p_actor_id uuid default null,
  p_policy_version text default '2026-12-07.1'
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner jsonb := public.admin_image_owner_object(p_entity, p_owner_id);
  v_asset public.media_assets%rowtype;
begin
  if v_owner is null then raise exception 'Unknown image owner entity'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_entity || ':' || p_owner_id::text, 0));
  select * into v_asset from public.media_assets
  where id = p_media_asset_id
    and case p_entity
      when 'venues' then venue_id = p_owner_id
      when 'artists' then artist_id = p_owner_id
      when 'works' then work_id = p_owner_id
      when 'exhibitions' then exhibition_id = p_owner_id
      else false
    end
  for update;
  if not found then raise exception 'Media does not belong to the requested owner'; end if;
  if v_asset.rights_status <> 'approved' or (v_asset.valid_until is not null and v_asset.valid_until < current_date) then
    raise exception 'Only currently Rights-approved Media can become Primary';
  end if;

  update public.media_assets set is_primary = false
  where id <> p_media_asset_id and is_primary
    and case p_entity
      when 'venues' then venue_id = p_owner_id
      when 'artists' then artist_id = p_owner_id
      when 'works' then work_id = p_owner_id
      when 'exhibitions' then exhibition_id = p_owner_id
      else false
    end;
  update public.media_assets set is_primary = true where id = p_media_asset_id;
  if p_candidate_id is not null then
    update public.source_image_candidates set review_status = 'accepted', is_active = true
    where id = p_candidate_id and rights_status = 'approved' and is_active and review_status <> 'rejected';
    if not found then raise exception 'Candidate is not eligible for Primary selection'; end if;
  end if;
  insert into public.media_management_events (
    exhibition_id, venue_id, artist_id, work_id, media_asset_id,
    source_image_candidate_id, event_type, actor_id, policy_version, details
  ) values (
    (v_owner ->> 'exhibition_id')::uuid, (v_owner ->> 'venue_id')::uuid,
    (v_owner ->> 'artist_id')::uuid, (v_owner ->> 'work_id')::uuid,
    p_media_asset_id, p_candidate_id, 'primary_changed', p_actor_id, p_policy_version, '{}'::jsonb
  );
  return p_media_asset_id;
end;
$$;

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
begin
  if p_entity not in ('venues', 'artists', 'works', 'exhibitions') then raise exception 'Unknown image owner entity'; end if;
  if v_expected = 0 or v_expected > 100 then raise exception 'Candidate scope must contain 1 to 100 explicit IDs'; end if;
  if p_rights_status not in ('approved', 'needs_review', 'rejected') then raise exception 'Invalid Rights status'; end if;
  if nullif(p_policy_version, '') is null then raise exception 'Policy version is required'; end if;
  if p_actor_id is null then raise exception 'Human approver is required'; end if;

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
  return jsonb_build_object('reviewed', v_reviewed, 'candidateIds', to_jsonb(p_candidate_ids));
end;
$$;

create or replace function public.admin_review_media_rights(
  p_entity text,
  p_owner_id uuid,
  p_media_asset_id uuid,
  p_rights_status text,
  p_actor_id uuid,
  p_policy_version text,
  p_reason text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner jsonb := public.admin_image_owner_object(p_entity, p_owner_id);
begin
  if v_owner is null then raise exception 'Unknown image owner entity'; end if;
  if p_rights_status not in ('approved', 'needs_review', 'rejected') then raise exception 'Invalid Rights status'; end if;
  if p_actor_id is null then raise exception 'Human approver is required'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_entity || ':' || p_owner_id::text, 0));
  update public.media_assets
  set rights_status = p_rights_status, rights_checked_at = now()
  where id = p_media_asset_id
    and case p_entity
      when 'venues' then venue_id = p_owner_id
      when 'artists' then artist_id = p_owner_id
      when 'works' then work_id = p_owner_id
      when 'exhibitions' then exhibition_id = p_owner_id
      else false
    end;
  if not found then raise exception 'Media does not belong to the requested owner'; end if;
  insert into public.media_management_events (
    exhibition_id, venue_id, artist_id, work_id, media_asset_id,
    event_type, actor_id, policy_version, details
  ) values (
    (v_owner ->> 'exhibition_id')::uuid, (v_owner ->> 'venue_id')::uuid,
    (v_owner ->> 'artist_id')::uuid, (v_owner ->> 'work_id')::uuid,
    p_media_asset_id, case when p_rights_status = 'approved' then 'rights_approved' else 'rights_revoked' end,
    p_actor_id, p_policy_version, jsonb_build_object('rights_status', p_rights_status, 'reason', p_reason)
  );
  return p_media_asset_id;
end;
$$;

revoke all on function public.admin_image_owner_object(text, uuid) from public, anon, authenticated;
revoke all on function public.admin_register_media_asset(text, uuid, jsonb, uuid, boolean, boolean, uuid, text) from public, anon, authenticated;
revoke all on function public.admin_set_media_primary(text, uuid, uuid, uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.admin_review_image_candidates(text, uuid[], text, uuid, text, jsonb) from public, anon, authenticated;
revoke all on function public.admin_review_media_rights(text, uuid, uuid, text, uuid, text, text) from public, anon, authenticated;

grant execute on function public.admin_image_owner_object(text, uuid) to service_role;
grant execute on function public.admin_register_media_asset(text, uuid, jsonb, uuid, boolean, boolean, uuid, text) to service_role;
grant execute on function public.admin_set_media_primary(text, uuid, uuid, uuid, uuid, text) to service_role;
grant execute on function public.admin_review_image_candidates(text, uuid[], text, uuid, text, jsonb) to service_role;
grant execute on function public.admin_review_media_rights(text, uuid, uuid, text, uuid, text, text) to service_role;

comment on function public.admin_register_media_asset(text, uuid, jsonb, uuid, boolean, boolean, uuid, text) is
  'Atomically registers approved Media, records Candidate acceptance without rejecting siblings, optionally changes Primary, and appends audit events. Storage compensation remains the caller responsibility.';
comment on function public.admin_set_media_primary(text, uuid, uuid, uuid, uuid, text) is
  'Atomically changes one owner Primary after current Rights and expiry checks. The prior Primary remains intact on failure.';
comment on function public.admin_review_image_candidates(text, uuid[], text, uuid, text, jsonb) is
  'Applies an explicit, bounded Human Rights judgment to at most 100 Candidate IDs with approver, policy version, and evidence audit.';

create or replace function public.admin_master_has_image_issue(
  p_entity text,
  p_owner_id uuid,
  p_issue text
)
returns boolean
language sql
stable
set search_path = ''
as $$
  with media as (
    select asset.* from public.media_assets asset
    where case p_entity
      when 'venues' then asset.venue_id = p_owner_id
      when 'artists' then asset.artist_id = p_owner_id
      when 'works' then asset.work_id = p_owner_id
      when 'exhibitions' then asset.exhibition_id = p_owner_id
      else false
    end
  ), candidates as (
    select candidate.* from public.source_image_candidates candidate
    join public.source_records source on source.id = candidate.source_record_id
    where case p_entity
      when 'venues' then source.venue_id = p_owner_id
      when 'artists' then source.artist_id = p_owner_id
      when 'works' then source.work_id = p_owner_id
      when 'exhibitions' then source.exhibition_id = p_owner_id
      else false
    end
  )
  select case p_issue
    when 'no_image' then not exists(select 1 from media)
      and not exists(select 1 from candidates where is_active and review_status <> 'rejected' and rights_status <> 'rejected')
    when 'rights_needs_review' then exists(select 1 from media where rights_status = 'needs_review')
      or exists(select 1 from candidates where is_active and review_status <> 'rejected' and rights_status = 'needs_review')
    when 'multiple_candidates' then 1 < (select count(*) from candidates where is_active and review_status <> 'rejected' and rights_status <> 'rejected')
    when 'primary_missing' then not exists(select 1 from media where is_primary)
    when 'rights_expired_changed' then exists(select 1 from media where is_primary and (rights_status <> 'approved' or (valid_until is not null and valid_until < current_date)))
    when 'identity_mismatch' then exists(select 1 from candidates where notes ilike '%identity_mismatch%')
      or exists(
        select 1 from public.media_management_events event
        where event.source_image_candidate_id in (select id from candidates)
          and event.details ->> 'reason' = 'identity_mismatch'
      )
    else true
  end;
$$;

create or replace function public.admin_list_image_exception_ids(
  p_entity text,
  p_options jsonb default '{}'::jsonb,
  p_page integer default 1,
  p_page_size integer default 50
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_page integer := greatest(coalesce(p_page, 1), 1);
  v_page_size integer := case when p_page_size in (20, 50, 100) then p_page_size else 20 end;
  v_offset integer;
  v_status text := case when p_options ->> 'status' in ('published', 'archived') then p_options ->> 'status' else 'unpublished' end;
  v_issue text := nullif(p_options ->> 'imageIssue', '');
  v_q text := nullif(btrim(p_options ->> 'q'), '');
  v_q_pattern text;
  v_ids uuid[] := '{}'::uuid[];
  v_total integer := 0;
  v_all_total integer := 0;
begin
  if p_entity not in ('venues', 'artists', 'works') then raise exception 'Unknown master entity'; end if;
  if v_issue not in ('no_image', 'rights_needs_review', 'multiple_candidates', 'primary_missing', 'rights_expired_changed', 'identity_mismatch') then
    raise exception 'Unknown image exception';
  end if;
  v_offset := (v_page - 1) * v_page_size;
  v_q_pattern := case when v_q is null then null else '%' || replace(replace(replace(lower(v_q), '\', '\\'), '%', '\%'), '_', '\_') || '%' end;

  if p_entity = 'venues' then
    with filtered as (
      select venue.id, venue.created_at
      from public.venues venue
      left join public.venue_eligibility_decisions eligibility on eligibility.venue_id = venue.id and eligibility.is_current
      where venue.merged_into_venue_id is null
        and ((v_status = 'published' and venue.publication_status = 'published') or (v_status = 'archived' and venue.publication_status = 'archived') or (v_status = 'unpublished' and coalesce(venue.publication_status, '') not in ('published', 'archived')))
        and (not public.venue_eligibility_isolation_active() or coalesce(nullif(p_options ->> 'eligibility', ''), 'keep') = 'all' or eligibility.decision = coalesce(nullif(p_options ->> 'eligibility', ''), 'keep'))
        and (v_q is null or public.admin_master_search_text(venue.name, venue.name_en, venue.address, venue.city, venue.aliases) like v_q_pattern escape '\')
        and (nullif(p_options ->> 'type', '') is null or venue.venue_type = any(string_to_array(p_options ->> 'type', ',')))
        and (nullif(p_options ->> 'coordinates', '') is null or ((p_options ->> 'coordinates') = 'present' and venue.latitude is not null and venue.longitude is not null) or ((p_options ->> 'coordinates') = 'missing' and (venue.latitude is null or venue.longitude is null)))
        and (nullif(p_options ->> 'image', '') is null or ((p_options ->> 'image') = 'present' and exists(select 1 from public.media_assets media where media.venue_id = venue.id and media.is_primary)) or ((p_options ->> 'image') = 'missing' and not exists(select 1 from public.media_assets media where media.venue_id = venue.id and media.is_primary)))
        and public.admin_master_has_image_issue('venues', venue.id, v_issue)
    ), counted as (select count(*)::integer total from filtered), paged as (select id from filtered order by created_at desc, id desc limit v_page_size offset v_offset)
    select coalesce(array(select id from paged), '{}'::uuid[]), (select total from counted) into v_ids, v_total;
    select count(*)::integer into v_all_total from public.venues where merged_into_venue_id is null;
  elsif p_entity = 'artists' then
    with filtered as (
      select artist.id, artist.created_at
      from public.artists artist
      where ((v_status = 'published' and artist.publication_status = 'published') or (v_status = 'archived' and artist.publication_status = 'archived') or (v_status = 'unpublished' and coalesce(artist.publication_status, '') not in ('published', 'archived')))
        and (v_q is null or public.admin_master_search_text(artist.name, artist.name_en, artist.name_native, artist.name_kana, artist.aliases) like v_q_pattern escape '\')
        and (nullif(p_options ->> 'image', '') is null or ((p_options ->> 'image') = 'present' and exists(select 1 from public.media_assets media where media.artist_id = artist.id and media.is_primary)) or ((p_options ->> 'image') = 'missing' and not exists(select 1 from public.media_assets media where media.artist_id = artist.id and media.is_primary)))
        and public.admin_master_has_image_issue('artists', artist.id, v_issue)
    ), counted as (select count(*)::integer total from filtered), paged as (select id from filtered order by created_at desc, id desc limit v_page_size offset v_offset)
    select coalesce(array(select id from paged), '{}'::uuid[]), (select total from counted) into v_ids, v_total;
    select count(*)::integer into v_all_total from public.artists;
  else
    with filtered as (
      select work.id, work.created_at
      from public.works work
      where ((v_status = 'published' and work.publication_status = 'published') or (v_status = 'archived' and work.publication_status = 'archived') or (v_status = 'unpublished' and coalesce(work.publication_status, '') not in ('published', 'archived')))
        and (v_q is null or public.admin_master_search_text(work.title, work.title_ja, work.title_en, work.title_original, '{}'::text[]) like v_q_pattern escape '\')
        and (nullif(p_options ->> 'artistRelation', '') is null or ((p_options ->> 'artistRelation') = 'present' and exists(select 1 from public.work_artists relation where relation.work_id = work.id)) or ((p_options ->> 'artistRelation') = 'missing' and not exists(select 1 from public.work_artists relation where relation.work_id = work.id)))
        and (nullif(p_options ->> 'holdingRelation', '') is null or ((p_options ->> 'holdingRelation') = 'present' and exists(select 1 from public.collection_holdings relation where relation.work_id = work.id)) or ((p_options ->> 'holdingRelation') = 'missing' and not exists(select 1 from public.collection_holdings relation where relation.work_id = work.id)))
        and (nullif(p_options ->> 'presentation', '') is null or exists(select 1 from public.work_presentations presentation where presentation.work_id = work.id and ((p_options ->> 'presentation') <> 'currently_displayed' or presentation.status = 'currently_displayed') and ((p_options ->> 'presentation') <> 'permanent' or presentation.presentation_type = 'permanent')))
        and (nullif(p_options ->> 'image', '') is null or ((p_options ->> 'image') = 'present' and exists(select 1 from public.media_assets media where media.work_id = work.id and media.is_primary)) or ((p_options ->> 'image') = 'missing' and not exists(select 1 from public.media_assets media where media.work_id = work.id and media.is_primary)))
        and public.admin_master_has_image_issue('works', work.id, v_issue)
    ), counted as (select count(*)::integer total from filtered), paged as (select id from filtered order by created_at desc, id desc limit v_page_size offset v_offset)
    select coalesce(array(select id from paged), '{}'::uuid[]), (select total from counted) into v_ids, v_total;
    select count(*)::integer into v_all_total from public.works;
  end if;
  return jsonb_build_object('ids', to_jsonb(v_ids), 'total', v_total, 'allTotal', v_all_total);
end;
$$;

revoke all on function public.admin_master_has_image_issue(text, uuid, text) from public, anon, authenticated;
revoke all on function public.admin_list_image_exception_ids(text, jsonb, integer, integer) from public, anon, authenticated;
grant execute on function public.admin_master_has_image_issue(text, uuid, text) to service_role;
grant execute on function public.admin_list_image_exception_ids(text, jsonb, integer, integer) to service_role;

comment on function public.admin_list_image_exception_ids(text, jsonb, integer, integer) is
  'Returns a bounded, stably ordered Admin Master page for one explicit image exception without loading the full Master table into the application.';
