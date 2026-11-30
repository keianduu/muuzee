-- Order 344 Phase B.1: immutable APJ Work acquisition scope, resumable
-- per-Artist Inventory, and atomic Candidate/Canonical settlement.

alter table public.work_import_candidates
  add column accession_number text,
  add column source_identity jsonb not null default '{}'::jsonb;

create table public.work_acquisition_scopes (
  id uuid primary key default gen_random_uuid(),
  data_source_id uuid not null references public.data_sources(id) on delete restrict,
  scope_name text not null,
  version text not null,
  checksum text not null check (checksum ~ '^[0-9a-f]{64}$'),
  parent_manifest_scope text not null,
  parent_manifest_version text not null,
  parent_manifest_checksum text not null check (parent_manifest_checksum ~ '^[0-9a-f]{64}$'),
  candidate_cap integer not null check (candidate_cap between 1 and 50),
  item_count integer not null check (item_count between 1 and 1000),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (scope_name, version),
  unique (data_source_id, checksum)
);

create table public.work_acquisition_inventory (
  id uuid primary key default gen_random_uuid(),
  scope_id uuid not null references public.work_acquisition_scopes(id) on delete restrict,
  rank integer not null check (rank > 0),
  parent_manifest_rank integer not null check (parent_manifest_rank > 0),
  artist_id uuid not null references public.artists(id) on delete restrict,
  artist_qid text not null check (artist_qid ~ '^Q[0-9]+$'),
  apj_artist_id text not null check (apj_artist_id ~ '^A[0-9]+$'),
  state text not null default 'pending'
    check (state in ('pending', 'processing', 'processed', 'review', 'invalid')),
  claimed_run_id uuid references public.import_runs(id) on delete set null,
  lease_expires_at timestamptz,
  attempt_count integer not null default 0 check (attempt_count >= 0),
  last_attempt_at timestamptz,
  next_attempt_at timestamptz,
  last_error text,
  candidate_count integer not null default 0 check (candidate_count >= 0),
  adopted_count integer not null default 0 check (adopted_count >= 0),
  review_count integer not null default 0 check (review_count >= 0),
  result_status text,
  processed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (scope_id, rank),
  unique (scope_id, artist_id),
  unique (scope_id, apj_artist_id),
  check (
    (state = 'processing' and claimed_run_id is not null and lease_expires_at is not null)
    or
    (state <> 'processing' and claimed_run_id is null and lease_expires_at is null)
  ),
  check (candidate_count <= 5),
  check (adopted_count + review_count <= candidate_count)
);

create index work_acquisition_inventory_claim_idx
  on public.work_acquisition_inventory
    (scope_id, state, next_attempt_at, lease_expires_at, rank);

create unique index work_initial_acquisition_single_running_uq
  on public.import_runs (operation_type)
  where operation_type = 'apj_work_initial_acquisition' and status = 'running';

create trigger work_acquisition_inventory_updated_at
before update on public.work_acquisition_inventory
for each row execute function public.set_updated_at();

alter table public.work_acquisition_scopes enable row level security;
alter table public.work_acquisition_inventory enable row level security;
revoke all on table public.work_acquisition_scopes from public, anon, authenticated, service_role;
revoke all on table public.work_acquisition_inventory from public, anon, authenticated, service_role;
grant select, insert, update on table public.work_acquisition_scopes to service_role;
grant select, insert, update on table public.work_acquisition_inventory to service_role;

create or replace function public.record_work_acquisition_scope(
  p_generation_run_id uuid,
  p_data_source_id uuid,
  p_scope_name text,
  p_version text,
  p_checksum text,
  p_parent_manifest_scope text,
  p_parent_manifest_version text,
  p_parent_manifest_checksum text,
  p_candidate_cap integer,
  p_items jsonb,
  p_metadata jsonb default '{}'::jsonb,
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_scope_id uuid;
  v_existing work_acquisition_scopes%rowtype;
  v_manifest_id uuid;
  v_item_count integer := jsonb_array_length(coalesce(p_items, '[]'::jsonb));
begin
  perform pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'work-scope', p_scope_name, p_version), 0));

  if not exists (
    select 1 from public.import_runs run
    where run.id = p_generation_run_id
      and run.data_source_id = p_data_source_id
      and run.operation_type = 'apj_work_scope_generation'
      and run.status = 'running'
      and run.metrics ->> 'scopeName' = p_scope_name
      and run.metrics ->> 'version' = p_version
      and run.metrics ->> 'checksum' = p_checksum
  ) then
    raise exception 'Work acquisition scope generation run contract mismatch';
  end if;
  if not exists (select 1 from public.data_sources where id = p_data_source_id and key = 'apj_shuzo') then
    raise exception 'Work acquisition scope requires the approved APJ SHUZO source';
  end if;
  if p_scope_name <> 'production-apj-work-foundation'
     or p_candidate_cap <> 5
     or p_checksum !~ '^[0-9a-f]{64}$'
     or p_parent_manifest_checksum !~ '^[0-9a-f]{64}$'
     or v_item_count < 1 or v_item_count > 1000 then
    raise exception 'Work acquisition scope identity or cap is invalid';
  end if;

  select manifest.id into v_manifest_id
  from public.artist_seed_manifests manifest
  where manifest.scope = p_parent_manifest_scope
    and manifest.version = p_parent_manifest_version
    and manifest.checksum = p_parent_manifest_checksum;
  if v_manifest_id is null then raise exception 'Parent Artist manifest identity mismatch'; end if;

  if exists (
    select 1
    from jsonb_array_elements(p_items) item
    where coalesce(item ->> 'artistId', '') !~ '^[0-9a-f-]{36}$'
       or coalesce(item ->> 'artistQid', '') !~ '^Q[0-9]+$'
       or coalesce(item ->> 'apjArtistId', '') !~ '^A[0-9]+$'
       or coalesce((item ->> 'rank')::integer, 0) < 1
       or coalesce((item ->> 'parentManifestRank')::integer, 0) < 1
  ) then
    raise exception 'Work acquisition scope item is invalid';
  end if;
  if (select count(distinct (item ->> 'rank')::integer) from jsonb_array_elements(p_items) item) <> v_item_count
     or (select min((item ->> 'rank')::integer) from jsonb_array_elements(p_items) item) <> 1
     or (select max((item ->> 'rank')::integer) from jsonb_array_elements(p_items) item) <> v_item_count
     or (select count(distinct item ->> 'artistId') from jsonb_array_elements(p_items) item) <> v_item_count
     or (select count(distinct item ->> 'artistQid') from jsonb_array_elements(p_items) item) <> v_item_count
     or (select count(distinct item ->> 'apjArtistId') from jsonb_array_elements(p_items) item) <> v_item_count then
    raise exception 'Work acquisition scope membership must be contiguous and unique';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(p_items) item
    where not exists (
      select 1
      from public.artist_seed_manifest_items manifest_item
      join public.artist_discovery_inventory inventory on inventory.id = manifest_item.inventory_id
      where manifest_item.manifest_id = v_manifest_id
        and manifest_item.rank = (item ->> 'parentManifestRank')::integer
        and manifest_item.external_id = item ->> 'artistQid'
        and manifest_item.evidence #>> '{identifiers,apj}' = item ->> 'apjArtistId'
        and inventory.state = 'processed'
        and inventory.linked_artist_id = (item ->> 'artistId')::uuid
    )
  ) then
    raise exception 'Work acquisition scope item is not an exact processed parent-manifest Artist/APJ identity';
  end if;

  select * into v_existing from public.work_acquisition_scopes
  where scope_name = p_scope_name and version = p_version;
  if v_existing.id is not null then
    if v_existing.checksum <> p_checksum
       or v_existing.data_source_id <> p_data_source_id
       or v_existing.parent_manifest_scope <> p_parent_manifest_scope
       or v_existing.parent_manifest_version <> p_parent_manifest_version
       or v_existing.parent_manifest_checksum <> p_parent_manifest_checksum
       or v_existing.candidate_cap <> p_candidate_cap
       or v_existing.item_count <> v_item_count then
      raise exception 'Work acquisition scope version is immutable';
    end if;
    if exists (
      select 1
      from jsonb_array_elements(p_items) item
      left join public.work_acquisition_inventory inventory
        on inventory.scope_id = v_existing.id
       and inventory.rank = (item ->> 'rank')::integer
       and inventory.parent_manifest_rank = (item ->> 'parentManifestRank')::integer
       and inventory.artist_id = (item ->> 'artistId')::uuid
       and inventory.artist_qid = item ->> 'artistQid'
       and inventory.apj_artist_id = item ->> 'apjArtistId'
      where inventory.id is null
    ) then raise exception 'Work acquisition scope checksum cannot be reused with different membership'; end if;
    update public.import_runs set
      status = 'completed', fetched_count = v_item_count, skipped_count = v_item_count,
      finished_at = p_now,
      metrics = metrics || jsonb_build_object('scopeId', v_existing.id, 'itemCount', v_item_count, 'scopeReused', true)
    where id = p_generation_run_id;
    return jsonb_build_object('scopeId', v_existing.id, 'itemCount', v_item_count, 'scopeReused', true);
  end if;

  insert into public.work_acquisition_scopes (
    data_source_id, scope_name, version, checksum,
    parent_manifest_scope, parent_manifest_version, parent_manifest_checksum,
    candidate_cap, item_count, metadata, created_at
  ) values (
    p_data_source_id, p_scope_name, p_version, p_checksum,
    p_parent_manifest_scope, p_parent_manifest_version, p_parent_manifest_checksum,
    p_candidate_cap, v_item_count, coalesce(p_metadata, '{}'::jsonb), p_now
  ) returning id into v_scope_id;

  insert into public.work_acquisition_inventory (
    scope_id, rank, parent_manifest_rank, artist_id, artist_qid, apj_artist_id
  )
  select v_scope_id, (item ->> 'rank')::integer, (item ->> 'parentManifestRank')::integer,
    (item ->> 'artistId')::uuid, item ->> 'artistQid', item ->> 'apjArtistId'
  from jsonb_array_elements(p_items) item
  order by (item ->> 'rank')::integer;

  update public.import_runs set
    status = 'completed', fetched_count = v_item_count, created_count = v_item_count,
    finished_at = p_now,
    metrics = metrics || jsonb_build_object('scopeId', v_scope_id, 'itemCount', v_item_count, 'scopeReused', false)
  where id = p_generation_run_id;

  return jsonb_build_object('scopeId', v_scope_id, 'itemCount', v_item_count, 'scopeReused', false);
end;
$$;

create or replace function public.claim_work_acquisition_inventory(
  p_scope_id uuid,
  p_scope_version text,
  p_scope_checksum text,
  p_run_id uuid,
  p_limit integer default 20,
  p_lease_seconds integer default 300,
  p_now timestamptz default now()
)
returns table (
  id uuid,
  rank integer,
  parent_manifest_rank integer,
  artist_id uuid,
  artist_qid text,
  apj_artist_id text,
  attempt_count integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_scope work_acquisition_scopes%rowtype;
  v_rank_min integer;
  v_rank_max integer;
begin
  select * into v_scope from public.work_acquisition_scopes scope
  where scope.id = p_scope_id and scope.version = p_scope_version and scope.checksum = p_scope_checksum;
  if v_scope.id is null then raise exception 'Work acquisition scope identity mismatch'; end if;

  select (run.metrics ->> 'rankMin')::integer, (run.metrics ->> 'rankMax')::integer
  into v_rank_min, v_rank_max
  from public.import_runs run
  where run.id = p_run_id and run.data_source_id = v_scope.data_source_id
    and run.operation_type = 'apj_work_initial_acquisition' and run.status = 'running'
    and run.metrics ->> 'scopeId' = p_scope_id::text
    and run.metrics ->> 'scopeVersion' = p_scope_version
    and run.metrics ->> 'scopeChecksum' = p_scope_checksum
    and (run.metrics ->> 'candidateCap')::integer = v_scope.candidate_cap;
  if not found or v_rank_min < 1 or v_rank_max < v_rank_min or v_rank_max > v_scope.item_count then
    raise exception 'Work acquisition claim run rank/cap contract mismatch';
  end if;

  return query
  with selected as (
    select inventory.id
    from public.work_acquisition_inventory inventory
    where inventory.scope_id = v_scope.id
      and inventory.rank between v_rank_min and v_rank_max
      and (
        (inventory.state = 'pending' and coalesce(inventory.next_attempt_at, p_now) <= p_now)
        or (inventory.state = 'processing' and inventory.lease_expires_at <= p_now)
      )
    order by inventory.rank
    for update skip locked
    limit least(greatest(coalesce(p_limit, 20), 1), 50)
  ), claimed as (
    update public.work_acquisition_inventory inventory set
      state = 'processing', claimed_run_id = p_run_id,
      lease_expires_at = p_now + make_interval(secs => least(greatest(coalesce(p_lease_seconds, 300), 30), 3600)),
      attempt_count = inventory.attempt_count + 1, last_attempt_at = p_now,
      next_attempt_at = null, last_error = null
    from selected where inventory.id = selected.id
    returning inventory.*
  )
  select claimed.id, claimed.rank, claimed.parent_manifest_rank, claimed.artist_id,
    claimed.artist_qid, claimed.apj_artist_id, claimed.attempt_count
  from claimed order by claimed.rank;
end;
$$;

create or replace function public.preserve_human_work_relation()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  -- The worker may refresh source-backed relations, but it must not replace a
  -- Manual relation. A Human edit that deliberately keeps source=manual is
  -- still permitted; only a provenance downgrade is rejected here.
  if old.source = 'manual' and new.source is distinct from 'manual' then
    if tg_table_name = 'work_artists' then
      new.role := old.role;
    elsif tg_table_name = 'collection_holdings' then
      new.holding_type := old.holding_type;
    end if;
    new.source := old.source;
    new.source_url := old.source_url;
    new.source_record_id := old.source_record_id;
    new.verified_at := old.verified_at;
  end if;
  -- Manual Hide/Public remains sticky independently of source provenance.
  if old.visibility_overridden then
    new.visibility_status := old.visibility_status;
    new.visibility_overridden := true;
    new.hidden_reason := old.hidden_reason;
    new.visibility_updated_at := old.visibility_updated_at;
  end if;
  return new;
end;
$$;

create trigger preserve_human_work_artist_relation
before update on public.work_artists
for each row execute function public.preserve_human_work_relation();

create trigger preserve_human_collection_holding_relation
before update on public.collection_holdings
for each row execute function public.preserve_human_work_relation();

-- Retain the Phase A implementation under a private name. The public wrapper
-- adds Source-owner and cross-Source identity checks before invoking it.
alter function public.adopt_work_candidate(uuid) rename to adopt_work_candidate_phase_a_impl;
revoke all on function public.adopt_work_candidate_phase_a_impl(uuid) from public, anon, authenticated, service_role;

create or replace function public.work_candidate_potential_identity_matches(
  p_candidate_id uuid
)
returns table (
  work_id uuid,
  exact_year boolean,
  existing_year_missing boolean
)
language sql
stable
security definer
set search_path = public
as $$
  select distinct
    w.id,
    case
      when c.created_year_from is not null or c.created_year_to is not null then
        w.created_year_from is not distinct from c.created_year_from
        and w.created_year_to is not distinct from c.created_year_to
      else public.normalize_work_identity(w.year_text) = public.normalize_work_identity(c.year_text)
    end,
    w.created_year_from is null and w.created_year_to is null and nullif(trim(w.year_text), '') is null
  from public.work_import_candidates c
  join public.works w on true
  join public.work_artists wa on wa.work_id = w.id and wa.artist_id = c.artist_id
  join public.collection_holdings ch on ch.work_id = w.id and ch.venue_id = c.matched_venue_id
  where c.id = p_candidate_id
    and exists (
      select 1
      from unnest(array[c.title, c.title_ja, c.title_en, c.title_original]) candidate_title
      cross join unnest(array[w.title, w.title_ja, w.title_en, w.title_original]) work_title
      where nullif(public.normalize_work_identity(candidate_title), '') is not null
        and public.normalize_work_identity(candidate_title) = public.normalize_work_identity(work_title)
    );
$$;

-- Supporting title/year identity is diagnostic only in the Production worker.
-- Exact Source ownership is the sole automatic reuse boundary. Same-Source
-- different external IDs create distinct Works; cross-Source/manual potential
-- matches are intercepted by the public wrapper and isolated for review.
create or replace function public.work_candidate_supporting_identity_matches(
  p_candidate_id uuid
)
returns table (work_id uuid, exact_year boolean, existing_year_missing boolean)
language sql
stable
security definer
set search_path = public
as $$
  select match.work_id, match.exact_year, match.existing_year_missing
  from public.work_candidate_potential_identity_matches(p_candidate_id) match
  where false;
$$;

revoke all on function public.work_candidate_potential_identity_matches(uuid) from public, anon, authenticated;
grant execute on function public.work_candidate_potential_identity_matches(uuid) to service_role;

create or replace function public.adopt_work_candidate(p_candidate_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.work_import_candidates%rowtype;
  v_source_work_id uuid;
  v_lock_key text;
  v_potential_count integer := 0;
  v_cross_source_count integer := 0;
  v_manual_count integer := 0;
begin
  select * into c from public.work_import_candidates where id = p_candidate_id for update;
  if not found then raise exception 'Work candidate not found'; end if;

  select work_id into v_source_work_id from public.source_records
  where data_source_id = c.data_source_id and external_id = c.external_id for update;
  if not found then raise exception 'Work candidate source record not found'; end if;

  if c.match_status = 'imported' and c.matched_work_id is not null then
    if v_source_work_id is distinct from c.matched_work_id then
      raise exception 'Imported Work Candidate and Source owner mismatch';
    end if;
    return jsonb_build_object('candidateId', c.id, 'workId', c.matched_work_id, 'created', false, 'idempotent', true);
  end if;
  if v_source_work_id is not null and c.matched_work_id is not null
     and v_source_work_id is distinct from c.matched_work_id then
    raise exception 'Work Candidate matched Work conflicts with Source owner';
  end if;

  for v_lock_key in
    select distinct concat_ws('|', c.artist_id::text, c.matched_venue_id::text, public.normalize_work_identity(candidate_title))
    from unnest(array[c.title, c.title_ja, c.title_en, c.title_original]) candidate_title
    where nullif(public.normalize_work_identity(candidate_title), '') is not null order by 1
  loop
    perform pg_advisory_xact_lock(hashtextextended(v_lock_key, 0));
  end loop;

  if v_source_work_id is null then
    with potential as (
      select distinct match.work_id
      from public.work_candidate_potential_identity_matches(c.id) match
    )
    select count(*),
      count(*) filter (where exists (
        select 1 from public.source_records source_record
        where source_record.work_id = potential.work_id and source_record.data_source_id <> c.data_source_id
      )),
      count(*) filter (where not exists (
        select 1 from public.source_records source_record where source_record.work_id = potential.work_id
      ))
    into v_potential_count, v_cross_source_count, v_manual_count
    from potential;

    if v_cross_source_count > 0 or v_manual_count > 0 then
      update public.work_import_candidates set match_status = 'ambiguous', matched_work_id = null where id = c.id;
      return jsonb_build_object(
        'candidateId', c.id, 'applied', false, 'blocked', true,
        'reason', 'cross_source_identity_requires_review', 'supportingMatchCount', v_potential_count
      );
    end if;
  end if;

  return public.adopt_work_candidate_phase_a_impl(p_candidate_id);
end;
$$;

revoke all on function public.adopt_work_candidate(uuid) from public, anon, authenticated;
grant execute on function public.adopt_work_candidate(uuid) to service_role;

create or replace function public.settle_apj_work_acquisition_artist(
  p_scope_id uuid,
  p_scope_version text,
  p_scope_checksum text,
  p_run_id uuid,
  p_inventory_id uuid,
  p_candidates jsonb,
  p_provider_status text,
  p_provider_metrics jsonb default '{}'::jsonb,
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_scope work_acquisition_scopes%rowtype;
  v_inventory work_acquisition_inventory%rowtype;
  v_candidate jsonb;
  v_source_record work_import_candidates%rowtype;
  v_candidate_id uuid;
  v_application jsonb;
  v_count integer := jsonb_array_length(coalesce(p_candidates, '[]'::jsonb));
  v_adopted integer := 0;
  v_review integer := 0;
  v_result_state text := 'processed';
begin
  select * into v_scope from public.work_acquisition_scopes scope
  where scope.id = p_scope_id and scope.version = p_scope_version and scope.checksum = p_scope_checksum;
  if v_scope.id is null then raise exception 'Work acquisition scope identity mismatch'; end if;
  if v_scope.candidate_cap <> 5 or v_count > v_scope.candidate_cap then
    raise exception 'Work acquisition Candidate cap exceeded';
  end if;
  if p_provider_status not in ('success', 'no_candidate') then
    raise exception 'Provider failure cannot be settled as a successful Work acquisition';
  end if;

  select * into v_inventory from public.work_acquisition_inventory inventory
  where inventory.id = p_inventory_id and inventory.scope_id = v_scope.id for update;
  if v_inventory.id is null or v_inventory.state <> 'processing' or v_inventory.claimed_run_id <> p_run_id then
    raise exception 'Work acquisition settlement does not own the Inventory lease';
  end if;
  if not exists (
    select 1 from public.import_runs run
    where run.id = p_run_id and run.status = 'running'
      and run.operation_type = 'apj_work_initial_acquisition'
      and run.metrics ->> 'scopeId' = p_scope_id::text
      and run.metrics ->> 'scopeVersion' = p_scope_version
      and run.metrics ->> 'scopeChecksum' = p_scope_checksum
      and v_inventory.rank between (run.metrics ->> 'rankMin')::integer and (run.metrics ->> 'rankMax')::integer
  ) then raise exception 'Work acquisition settlement is outside the exact run boundary'; end if;
  if v_count > 0 and p_provider_status <> 'success' then raise exception 'Candidate rows require provider success'; end if;
  if exists (
    select 1 from jsonb_array_elements(coalesce(p_candidates, '[]'::jsonb)) candidate
    where coalesce((candidate ->> 'creatorVerified')::boolean, false) is not true
       or nullif(candidate ->> 'externalId', '') is null
       or nullif(candidate ->> 'title', '') is null
       or nullif(candidate ->> 'sourceArtistName', '') is null
       or coalesce(candidate ->> 'sourceKey', '') <> 'apj_shuzo'
  ) then raise exception 'Work acquisition Candidate lacks exact creator or Source identity'; end if;
  if (select count(distinct candidate ->> 'externalId') from jsonb_array_elements(coalesce(p_candidates, '[]'::jsonb)) candidate) <> v_count then
    raise exception 'Work acquisition Candidate external IDs must be unique per Artist settlement';
  end if;

  for v_candidate in select value from jsonb_array_elements(coalesce(p_candidates, '[]'::jsonb))
  loop
    insert into public.source_records (data_source_id, external_id, source_url, raw_payload, checksum, fetched_at)
    values (v_scope.data_source_id, v_candidate ->> 'externalId', v_candidate ->> 'sourceUrl',
      coalesce(v_candidate -> 'rawPayload', '{}'::jsonb), v_candidate ->> 'checksum', p_now)
    on conflict (data_source_id, external_id) do update set
      source_url = excluded.source_url,
      raw_payload = excluded.raw_payload,
      checksum = excluded.checksum,
      fetched_at = excluded.fetched_at;

    select * into v_source_record from public.work_import_candidates existing
    where existing.artist_id = v_inventory.artist_id
      and existing.data_source_id = v_scope.data_source_id
      and existing.external_id = v_candidate ->> 'externalId'
    for update;
    if v_source_record.id is not null and v_source_record.match_status = 'imported'
       and v_source_record.matched_work_id is distinct from (
         select source_row.work_id from public.source_records source_row
         where source_row.data_source_id = v_scope.data_source_id and source_row.external_id = v_candidate ->> 'externalId'
       ) then raise exception 'Imported Candidate and Source owner mismatch during settlement'; end if;

    insert into public.work_import_candidates (
      artist_id, data_source_id, external_id, source_url, title, title_ja, title_en,
      title_original, original_language, year_text, created_year_from, created_year_to,
      source_artist_name, source_venue_name, matched_venue_id, venue_candidate_ids,
      venue_match_method, venue_match_reason, holding_type, presentation_type,
      presentation_status, representative_score, representative_reason,
      accession_number, source_identity, match_status, matched_work_id, raw_payload
    ) values (
      v_inventory.artist_id, v_scope.data_source_id, v_candidate ->> 'externalId', v_candidate ->> 'sourceUrl',
      v_candidate ->> 'title', v_candidate ->> 'titleJa', v_candidate ->> 'titleEn',
      v_candidate ->> 'titleOriginal', v_candidate ->> 'originalLanguage', v_candidate ->> 'yearText',
      nullif(v_candidate ->> 'createdYearFrom', '')::integer, nullif(v_candidate ->> 'createdYearTo', '')::integer,
      v_candidate ->> 'sourceArtistName', v_candidate ->> 'sourceVenueName',
      nullif(v_candidate ->> 'matchedVenueId', '')::uuid,
      coalesce((select array_agg(value::text::uuid) from jsonb_array_elements_text(coalesce(v_candidate -> 'venueCandidateIds', '[]'::jsonb))), '{}'::uuid[]),
      v_candidate ->> 'venueMatchMethod', v_candidate ->> 'venueMatchReason',
      nullif(v_candidate ->> 'holdingType', ''), nullif(v_candidate ->> 'presentationType', ''),
      nullif(v_candidate ->> 'presentationStatus', ''), null,
      'unknown', nullif(v_candidate ->> 'accessionNumber', ''),
      coalesce(v_candidate -> 'sourceIdentity', '{}'::jsonb),
      case when jsonb_array_length(coalesce(v_candidate -> 'venueCandidateIds', '[]'::jsonb)) > 1 then 'ambiguous' else 'candidate' end,
      null, coalesce(v_candidate -> 'rawPayload', '{}'::jsonb)
    )
    on conflict (data_source_id, external_id, artist_id) do update set
      source_url = excluded.source_url, title = excluded.title, title_ja = excluded.title_ja,
      title_en = excluded.title_en, title_original = excluded.title_original,
      original_language = excluded.original_language, year_text = excluded.year_text,
      created_year_from = excluded.created_year_from, created_year_to = excluded.created_year_to,
      source_artist_name = excluded.source_artist_name, source_venue_name = excluded.source_venue_name,
      matched_venue_id = excluded.matched_venue_id, venue_candidate_ids = excluded.venue_candidate_ids,
      venue_match_method = excluded.venue_match_method, venue_match_reason = excluded.venue_match_reason,
      holding_type = excluded.holding_type, presentation_type = excluded.presentation_type,
      presentation_status = excluded.presentation_status, accession_number = excluded.accession_number,
      source_identity = excluded.source_identity, raw_payload = excluded.raw_payload,
      match_status = case when work_import_candidates.match_status = 'imported' then work_import_candidates.match_status else excluded.match_status end,
      matched_work_id = case when work_import_candidates.match_status = 'imported' then work_import_candidates.matched_work_id else null end
    returning id into v_candidate_id;

    select public.auto_apply_work_candidate(v_candidate_id) into v_application;
    if coalesce((v_application ->> 'applied')::boolean, false) then
      v_adopted := v_adopted + 1;
    else
      v_review := v_review + 1;
    end if;
  end loop;

  if v_review > 0 then v_result_state := 'review'; end if;
  update public.work_acquisition_inventory set
    state = v_result_state, claimed_run_id = null, lease_expires_at = null,
    candidate_count = v_count, adopted_count = v_adopted, review_count = v_review,
    result_status = case when v_count = 0 then 'no_candidate' when v_review > 0 then 'candidate_review' else 'applied' end,
    processed_at = p_now, next_attempt_at = null, last_error = null
  where id = v_inventory.id;

  return jsonb_build_object('inventoryId', v_inventory.id, 'candidates', v_count,
    'adopted', v_adopted, 'review', v_review, 'state', v_result_state,
    'providerStatus', p_provider_status, 'providerMetrics', coalesce(p_provider_metrics, '{}'::jsonb));
end;
$$;

create or replace function public.retry_work_acquisition_inventory(
  p_inventory_id uuid,
  p_run_id uuid,
  p_error text,
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_inventory work_acquisition_inventory%rowtype;
  v_terminal boolean;
begin
  select * into v_inventory from public.work_acquisition_inventory
  where id = p_inventory_id for update;
  if v_inventory.id is null or v_inventory.state <> 'processing' or v_inventory.claimed_run_id <> p_run_id then
    raise exception 'Work acquisition retry does not own the Inventory lease';
  end if;
  v_terminal := v_inventory.attempt_count >= 3;
  update public.work_acquisition_inventory set
    state = case when v_terminal then 'review' else 'pending' end,
    claimed_run_id = null, lease_expires_at = null,
    next_attempt_at = case when v_terminal then null else p_now + make_interval(secs => 30 * v_inventory.attempt_count) end,
    last_error = left(regexp_replace(coalesce(p_error, 'Provider failure'), E'[\\r\\n\\t]+', ' ', 'g'), 500),
    result_status = case when v_terminal then 'provider_failure_exhausted' else 'provider_retry' end,
    processed_at = case when v_terminal then p_now else null end
  where id = v_inventory.id;
  return jsonb_build_object('inventoryId', v_inventory.id, 'retryScheduled', not v_terminal, 'terminalReview', v_terminal);
end;
$$;

create or replace function public.recover_stale_work_acquisition_run(
  p_run_id uuid,
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_run import_runs%rowtype;
  v_released integer := 0;
begin
  select * into v_run from public.import_runs where id = p_run_id for update;
  if v_run.id is null or v_run.operation_type <> 'apj_work_initial_acquisition' or v_run.status <> 'running' then
    raise exception 'Work acquisition stale recovery target is not a running Work import';
  end if;
  if v_run.started_at > p_now - interval '5 minutes' then
    raise exception 'Work acquisition run is still inside startup grace';
  end if;
  if exists (select 1 from public.work_acquisition_inventory where claimed_run_id = p_run_id and lease_expires_at > p_now) then
    raise exception 'Work acquisition run still owns an active lease';
  end if;
  update public.work_acquisition_inventory set
    state = 'pending', claimed_run_id = null, lease_expires_at = null,
    next_attempt_at = p_now, last_error = 'Recovered expired Work acquisition lease'
  where claimed_run_id = p_run_id and lease_expires_at <= p_now;
  get diagnostics v_released = row_count;
  update public.import_runs set status = 'failed', error_count = error_count + 1,
    errors = errors || jsonb_build_array(jsonb_build_object('message', 'Recovered stale Work acquisition run')),
    finished_at = p_now,
    metrics = metrics || jsonb_build_object('staleRunRecovered', true, 'releasedClaims', v_released)
  where id = p_run_id;
  return jsonb_build_object('runId', p_run_id, 'recovered', true, 'releasedClaims', v_released);
end;
$$;

revoke all on function public.record_work_acquisition_scope(uuid, uuid, text, text, text, text, text, text, integer, jsonb, jsonb, timestamptz) from public, anon, authenticated;
revoke all on function public.claim_work_acquisition_inventory(uuid, text, text, uuid, integer, integer, timestamptz) from public, anon, authenticated;
revoke all on function public.settle_apj_work_acquisition_artist(uuid, text, text, uuid, uuid, jsonb, text, jsonb, timestamptz) from public, anon, authenticated;
revoke all on function public.retry_work_acquisition_inventory(uuid, uuid, text, timestamptz) from public, anon, authenticated;
revoke all on function public.recover_stale_work_acquisition_run(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.record_work_acquisition_scope(uuid, uuid, text, text, text, text, text, text, integer, jsonb, jsonb, timestamptz) to service_role;
grant execute on function public.claim_work_acquisition_inventory(uuid, text, text, uuid, integer, integer, timestamptz) to service_role;
grant execute on function public.settle_apj_work_acquisition_artist(uuid, text, text, uuid, uuid, jsonb, text, jsonb, timestamptz) to service_role;
grant execute on function public.retry_work_acquisition_inventory(uuid, uuid, text, timestamptz) to service_role;
grant execute on function public.recover_stale_work_acquisition_run(uuid, timestamptz) to service_role;

comment on table public.work_acquisition_scopes is
  'Immutable checksummed Work acquisition contracts. Production UUID membership is persisted only in its target environment.';
comment on table public.work_acquisition_inventory is
  'Resumable per-Artist APJ Work acquisition checkpoint, bounded by one immutable scope and rank window.';
comment on function public.settle_apj_work_acquisition_artist(uuid, text, text, uuid, uuid, jsonb, text, jsonb, timestamptz) is
  'Atomically persists at most five exact-creator APJ Candidates, applies safe Draft Works, and settles one claimed Artist Inventory row.';
