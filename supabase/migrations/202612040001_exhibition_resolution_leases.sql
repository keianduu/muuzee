-- Exhibition-driven targeted Master resolution safety boundary.
-- The existing mention ledgers remain the queue and audit trail. Short leases
-- make claims resumable while preventing concurrent workers from settling the
-- same mention.

alter table public.exhibition_venue_mentions
  add column if not exists resolution_claimed_by text,
  add column if not exists resolution_claim_expires_at timestamptz;

alter table public.exhibition_artist_mentions
  add column if not exists resolution_claimed_by text,
  add column if not exists resolution_claim_expires_at timestamptz;

alter table public.exhibition_venue_mentions
  drop constraint if exists exhibition_venue_mentions_resolution_claim_pair;
alter table public.exhibition_venue_mentions
  add constraint exhibition_venue_mentions_resolution_claim_pair check (
    (resolution_claimed_by is null and resolution_claim_expires_at is null)
    or (resolution_claimed_by is not null and resolution_claim_expires_at is not null)
  );

alter table public.exhibition_artist_mentions
  drop constraint if exists exhibition_artist_mentions_resolution_claim_pair;
alter table public.exhibition_artist_mentions
  add constraint exhibition_artist_mentions_resolution_claim_pair check (
    (resolution_claimed_by is null and resolution_claim_expires_at is null)
    or (resolution_claimed_by is not null and resolution_claim_expires_at is not null)
  );

create index if not exists exhibition_venue_mentions_resolution_claim_idx
  on public.exhibition_venue_mentions (resolution_status, resolution_claim_expires_at, created_at, id)
  where is_active = true and resolution_status in ('pending', 'failed');

create index if not exists exhibition_artist_mentions_resolution_claim_idx
  on public.exhibition_artist_mentions (resolution_status, resolution_claim_expires_at, created_at, id)
  where is_active = true and resolution_status in ('pending', 'failed');

create or replace function public.claim_exhibition_resolution_mentions(
  p_worker_id text,
  p_limit integer default 10,
  p_entity_type text default 'all',
  p_mention_ids uuid[] default null,
  p_lease_seconds integer default 300
) returns table(entity_type text, mention_id uuid)
language plpgsql security definer set search_path = public as $$
declare
  bounded_limit integer := greatest(1, least(coalesce(p_limit, 10), 50));
  lease_until timestamptz := now() + make_interval(secs => greatest(30, least(coalesce(p_lease_seconds, 300), 900)));
  venue_count integer := 0;
begin
  if nullif(btrim(p_worker_id), '') is null then raise exception 'worker id is required'; end if;
  if p_entity_type not in ('all', 'venue', 'artist') then raise exception 'invalid entity type'; end if;

  if p_entity_type in ('all', 'venue') then
    return query
    with candidates as (
      select mention.id
      from public.exhibition_venue_mentions mention
      where mention.is_active = true
        and mention.resolution_status in ('pending', 'failed')
        and (mention.resolution_claim_expires_at is null or mention.resolution_claim_expires_at <= now())
        and (p_mention_ids is null or mention.id = any(p_mention_ids))
      order by mention.created_at, mention.id
      for update skip locked
      limit bounded_limit
    ), claimed as (
      update public.exhibition_venue_mentions mention
      set resolution_claimed_by = p_worker_id, resolution_claim_expires_at = lease_until
      from candidates
      where mention.id = candidates.id
      returning mention.id
    )
    select 'venue'::text, claimed.id from claimed;
    get diagnostics venue_count = row_count;
  end if;

  if p_entity_type in ('all', 'artist') and venue_count < bounded_limit then
    return query
    with candidates as (
      select mention.id
      from public.exhibition_artist_mentions mention
      where mention.is_active = true
        and mention.resolution_status in ('pending', 'failed')
        and (mention.resolution_claim_expires_at is null or mention.resolution_claim_expires_at <= now())
        and (p_mention_ids is null or mention.id = any(p_mention_ids))
      order by mention.created_at, mention.id
      for update skip locked
      limit (bounded_limit - venue_count)
    ), claimed as (
      update public.exhibition_artist_mentions mention
      set resolution_claimed_by = p_worker_id, resolution_claim_expires_at = lease_until
      from candidates
      where mention.id = candidates.id
      returning mention.id
    )
    select 'artist'::text, claimed.id from claimed;
  end if;
end $$;

create or replace function public.settle_exhibition_resolution_outcome(
  p_entity_type text,
  p_mention_id uuid,
  p_worker_id text,
  p_resolution_status text,
  p_match_status text,
  p_reason text,
  p_diagnostics jsonb
) returns boolean
language plpgsql security definer set search_path = public as $$
declare changed integer;
begin
  if p_resolution_status not in ('ambiguous', 'no_candidate', 'failed') then
    raise exception 'invalid non-resolved outcome';
  end if;
  if p_entity_type = 'venue' then
    update public.exhibition_venue_mentions set
      resolution_status = p_resolution_status,
      match_status = p_match_status,
      match_reason = p_reason,
      resolution_diagnostics = coalesce(p_diagnostics, '{}'::jsonb),
      resolution_attempts = resolution_attempts + 1,
      last_attempted_at = now(),
      resolution_claimed_by = null,
      resolution_claim_expires_at = null
    where id = p_mention_id
      and resolution_claimed_by = p_worker_id
      and resolution_claim_expires_at > now();
  elsif p_entity_type = 'artist' then
    update public.exhibition_artist_mentions set
      resolution_status = p_resolution_status,
      match_status = p_match_status,
      match_reason = p_reason,
      resolution_diagnostics = coalesce(p_diagnostics, '{}'::jsonb),
      resolution_attempts = resolution_attempts + 1,
      last_attempted_at = now(),
      resolution_claimed_by = null,
      resolution_claim_expires_at = null
    where id = p_mention_id
      and resolution_claimed_by = p_worker_id
      and resolution_claim_expires_at > now();
  else
    raise exception 'invalid entity type';
  end if;
  get diagnostics changed = row_count;
  if changed <> 1 then raise exception 'resolution claim is missing, expired, or owned by another worker'; end if;
  return true;
end $$;

create or replace function public.settle_exhibition_venue_mention(
  p_mention_id uuid, p_worker_id text, p_venue_id uuid, p_method text, p_confidence numeric,
  p_reason text, p_diagnostics jsonb, p_start_date date, p_end_date date,
  p_opening_hours_text text, p_closed_days_text text, p_ticket_url text
) returns jsonb language plpgsql security definer set search_path = public as $$
declare m public.exhibition_venue_mentions%rowtype; o public.exhibition_occurrences%rowtype; created boolean := false;
begin
  select * into m from public.exhibition_venue_mentions where id = p_mention_id for update;
  if not found then raise exception 'Venue mention not found'; end if;
  if m.resolution_status = 'resolved' then return jsonb_build_object('status','skipped','relationCreated',false); end if;
  if m.resolution_claimed_by is distinct from p_worker_id or m.resolution_claim_expires_at <= now() then raise exception 'resolution claim is missing, expired, or owned by another worker'; end if;
  select * into o from public.exhibition_occurrences where exhibition_id = m.exhibition_id order by created_at limit 1 for update;
  if found and o.venue_id <> p_venue_id then raise exception 'Existing canonical Venue relation conflict'; end if;
  if found then
    update public.exhibition_occurrences set source_record_id=m.source_record_id, source_venue_name=m.source_venue_name,
      match_method=p_method, match_confidence=p_confidence, relation_status='active', last_seen_at=now() where id=o.id;
  else
    insert into public.exhibition_occurrences(exhibition_id,venue_id,start_date,end_date,opening_hours_text,closed_days_text,ticket_url,source_record_id,source_venue_name,match_method,match_confidence,relation_status,last_seen_at)
      values(m.exhibition_id,p_venue_id,p_start_date,p_end_date,p_opening_hours_text,p_closed_days_text,p_ticket_url,m.source_record_id,m.source_venue_name,p_method,p_confidence,'active',now());
    created := true;
  end if;
  update public.exhibition_venue_mentions set matched_venue_id=p_venue_id,candidate_venue_ids=array[p_venue_id],match_method=p_method,
    match_confidence=p_confidence,match_status='resolved',resolution_status='resolved',match_reason=p_reason,
    resolution_diagnostics=coalesce(p_diagnostics,'{}'::jsonb),resolution_attempts=resolution_attempts+1,last_attempted_at=now(),resolved_at=now(),
    resolution_claimed_by=null,resolution_claim_expires_at=null where id=p_mention_id;
  return jsonb_build_object('status','resolved','relationCreated',created);
end $$;

create or replace function public.settle_exhibition_artist_mention(
  p_mention_id uuid, p_worker_id text, p_artist_id uuid, p_method text, p_reason text, p_diagnostics jsonb
) returns jsonb language plpgsql security definer set search_path = public as $$
declare m public.exhibition_artist_mentions%rowtype; existing_id uuid; created boolean := false;
begin
  select * into m from public.exhibition_artist_mentions where id=p_mention_id for update;
  if not found then raise exception 'Artist mention not found'; end if;
  if m.resolution_status='resolved' then return jsonb_build_object('status','skipped','relationCreated',false); end if;
  if m.resolution_claimed_by is distinct from p_worker_id or m.resolution_claim_expires_at <= now() then raise exception 'resolution claim is missing, expired, or owned by another worker'; end if;
  if m.matched_artist_id is not null and m.matched_artist_id<>p_artist_id then raise exception 'Existing canonical Artist relation conflict'; end if;
  select id into existing_id from public.exhibition_artists where exhibition_id=m.exhibition_id and artist_id=p_artist_id for update;
  if existing_id is null then
    insert into public.exhibition_artists(exhibition_id,artist_id,role,source_artist_name,match_status,source_record_id,relation_status,last_seen_at)
      values(m.exhibition_id,p_artist_id,m.role,m.source_artist_name,'matched',m.source_record_id,'active',now()); created:=true;
  else
    update public.exhibition_artists set role=coalesce(m.role,role),source_artist_name=m.source_artist_name,source_record_id=coalesce(m.source_record_id,source_record_id),relation_status='active',last_seen_at=now() where id=existing_id;
  end if;
  update public.exhibition_artist_mentions set matched_artist_id=p_artist_id,candidate_artist_ids=array[p_artist_id],targeted_import_qid=coalesce(p_diagnostics->>'externalId',targeted_import_qid),
    match_status='matched',resolution_status='resolved',match_reason=p_reason,resolution_diagnostics=coalesce(p_diagnostics,'{}'::jsonb),resolution_attempts=resolution_attempts+1,last_attempted_at=now(),resolved_at=now(),
    resolution_claimed_by=null,resolution_claim_expires_at=null where id=p_mention_id;
  return jsonb_build_object('status','resolved','relationCreated',created);
end $$;

revoke all on function public.claim_exhibition_resolution_mentions(text,integer,text,uuid[],integer) from public, anon, authenticated;
revoke all on function public.settle_exhibition_resolution_outcome(text,uuid,text,text,text,text,jsonb) from public, anon, authenticated;
revoke all on function public.settle_exhibition_venue_mention(uuid,text,uuid,text,numeric,text,jsonb,date,date,text,text,text) from public, anon, authenticated;
revoke all on function public.settle_exhibition_artist_mention(uuid,text,uuid,text,text,jsonb) from public, anon, authenticated;
revoke all on function public.resolve_exhibition_venue_mention(uuid,uuid,text,numeric,text,jsonb,date,date,text,text,text) from public, anon, authenticated;
revoke all on function public.resolve_exhibition_artist_mention(uuid,uuid,text,text,jsonb) from public, anon, authenticated;

grant execute on function public.claim_exhibition_resolution_mentions(text,integer,text,uuid[],integer) to service_role;
grant execute on function public.settle_exhibition_resolution_outcome(text,uuid,text,text,text,text,jsonb) to service_role;
grant execute on function public.settle_exhibition_venue_mention(uuid,text,uuid,text,numeric,text,jsonb,date,date,text,text,text) to service_role;
grant execute on function public.settle_exhibition_artist_mention(uuid,text,uuid,text,text,jsonb) to service_role;

comment on function public.claim_exhibition_resolution_mentions is 'Bounded SKIP LOCKED lease claim over the existing Exhibition mention ledgers.';
comment on function public.settle_exhibition_resolution_outcome is 'Settle a claimed non-resolved mention and clear its lease atomically.';
comment on function public.settle_exhibition_venue_mention is 'Settle a claimed Venue mention without replacing an existing canonical relation.';
comment on function public.settle_exhibition_artist_mention is 'Settle a claimed Artist mention idempotently without replacing a different canonical relation.';
