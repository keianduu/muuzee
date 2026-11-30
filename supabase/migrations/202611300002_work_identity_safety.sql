-- Work identity safety for Production acquisition readiness (Order 344).
--
-- Exact source external identity remains authoritative. Cross-source matching
-- is supporting evidence only and evaluates every Artist/Holding relation and
-- every explicit title field. A title collision without sufficient year
-- evidence is isolated for review instead of creating or merging a Work.

create or replace function public.work_candidate_supporting_identity_matches(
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
      else
        public.normalize_work_identity(w.year_text) = public.normalize_work_identity(c.year_text)
    end as exact_year,
    w.created_year_from is null
      and w.created_year_to is null
      and nullif(trim(w.year_text), '') is null
      as existing_year_missing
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

revoke all on function public.work_candidate_supporting_identity_matches(uuid) from public, anon, authenticated;
grant execute on function public.work_candidate_supporting_identity_matches(uuid) to service_role;

create or replace function public.adopt_work_candidate(p_candidate_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.work_import_candidates%rowtype;
  v_source public.data_sources%rowtype;
  v_source_record_id uuid;
  v_work_id uuid;
  v_supporting_ids uuid[];
  v_exact_year_ids uuid[];
  v_unknown_year_ids uuid[];
  v_has_year boolean;
  v_created boolean := false;
  v_artist_created integer := 0;
  v_holding_created integer := 0;
  v_artist_visibility text := 'hidden';
  v_holding_visibility text := 'hidden';
  v_identity_lock_key text;
begin
  select * into c from public.work_import_candidates where id = p_candidate_id for update;
  if not found then raise exception 'Work candidate not found'; end if;
  if c.match_status = 'ambiguous' then
    return jsonb_build_object(
      'candidateId', c.id,
      'applied', false,
      'blocked', true,
      'reason', 'ambiguous_identity'
    );
  end if;
  if nullif(trim(c.title), '') is null or c.artist_id is null or c.matched_venue_id is null then
    raise exception 'Core 3/3 is required: title, canonical artist, canonical holding venue';
  end if;
  if c.match_status = 'imported' and c.matched_work_id is not null then
    return jsonb_build_object('candidateId', c.id, 'workId', c.matched_work_id, 'created', false, 'idempotent', true);
  end if;

  select * into v_source from public.data_sources where id = c.data_source_id;
  if not found then raise exception 'Work candidate data source not found'; end if;

  select id, work_id into v_source_record_id, v_work_id
  from public.source_records
  where data_source_id = c.data_source_id and external_id = c.external_id
  for update;
  if v_source_record_id is null then raise exception 'Work candidate source record not found'; end if;

  v_artist_visibility := public.relation_default_visibility(v_source.key, 'work_artist');
  v_holding_visibility := public.relation_default_visibility(v_source.key, 'collection_holding');
  v_has_year := c.created_year_from is not null
    or c.created_year_to is not null
    or nullif(trim(c.year_text), '') is not null;

  -- Different Sources can surface the same Work at the same time. Source-row
  -- locks are independent in that case, so serialize adoption for every
  -- explicit normalized title + Artist + Holding tuple before inspecting the
  -- supporting identity set. Year is intentionally excluded: unknown-year and
  -- explicit-year Candidates must not race past the ambiguity guard.
  for v_identity_lock_key in
    select distinct concat_ws(
      '|',
      c.artist_id::text,
      c.matched_venue_id::text,
      public.normalize_work_identity(candidate_title)
    )
    from unnest(array[c.title, c.title_ja, c.title_en, c.title_original]) candidate_title
    where nullif(public.normalize_work_identity(candidate_title), '') is not null
    order by 1
  loop
    perform pg_advisory_xact_lock(hashtextextended(v_identity_lock_key, 0));
  end loop;

  if v_work_id is null then
    select
      coalesce(array_agg(m.work_id), '{}'::uuid[]),
      coalesce(array_agg(m.work_id) filter (where m.exact_year), '{}'::uuid[]),
      coalesce(array_agg(m.work_id) filter (where m.existing_year_missing), '{}'::uuid[])
    into v_supporting_ids, v_exact_year_ids, v_unknown_year_ids
    from public.work_candidate_supporting_identity_matches(c.id) m;

    if not v_has_year and cardinality(v_supporting_ids) > 0 then
      update public.work_import_candidates
      set match_status = 'ambiguous', matched_work_id = null
      where id = c.id;
      return jsonb_build_object(
        'candidateId', c.id,
        'applied', false,
        'blocked', true,
        'reason', 'title_artist_venue_requires_year',
        'supportingMatchCount', cardinality(v_supporting_ids)
      );
    elsif v_has_year and cardinality(v_exact_year_ids) > 1 then
      update public.work_import_candidates
      set match_status = 'ambiguous', matched_work_id = null
      where id = c.id;
      return jsonb_build_object(
        'candidateId', c.id,
        'applied', false,
        'blocked', true,
        'reason', 'multiple_exact_supporting_matches',
        'supportingMatchCount', cardinality(v_exact_year_ids)
      );
    elsif v_has_year and cardinality(v_exact_year_ids) = 1 then
      v_work_id := v_exact_year_ids[1];
    elsif v_has_year and cardinality(v_unknown_year_ids) > 0 then
      update public.work_import_candidates
      set match_status = 'ambiguous', matched_work_id = null
      where id = c.id;
      return jsonb_build_object(
        'candidateId', c.id,
        'applied', false,
        'blocked', true,
        'reason', 'existing_work_year_unknown',
        'supportingMatchCount', cardinality(v_unknown_year_ids)
      );
    end if;
  end if;

  if v_work_id is null then
    insert into public.works
      (slug, title, title_ja, title_en, title_original, original_language, year_text, created_year_from, created_year_to, publication_status)
    values
      ('work-' || replace(c.id::text, '-', ''), c.title, c.title_ja, c.title_en, c.title_original,
       c.original_language, c.year_text, c.created_year_from, c.created_year_to, 'draft')
    returning id into v_work_id;
    v_created := true;
  end if;

  update public.source_records set work_id = v_work_id where id = v_source_record_id and work_id is null;

  insert into public.work_artists
    (work_id, artist_id, role, sort_order, source, source_url, source_record_id, verified_at,
     visibility_status, visibility_overridden, hidden_reason, visibility_updated_at)
  values
    (v_work_id, c.artist_id, 'artist',
     coalesce((select max(sort_order) + 1 from public.work_artists where artist_id = c.artist_id), 1),
     v_source.key, c.source_url, v_source_record_id, now(),
     v_artist_visibility, false, null, now())
  on conflict (work_id, artist_id) do update set
    role = excluded.role,
    source = excluded.source,
    source_url = excluded.source_url,
    source_record_id = excluded.source_record_id,
    verified_at = excluded.verified_at,
    visibility_status = case when work_artists.visibility_overridden then work_artists.visibility_status else excluded.visibility_status end,
    hidden_reason = case when work_artists.visibility_overridden then work_artists.hidden_reason else null end,
    visibility_updated_at = case when work_artists.visibility_overridden then work_artists.visibility_updated_at else now() end;
  get diagnostics v_artist_created = row_count;

  insert into public.collection_holdings
    (venue_id, work_id, holding_type, source_url, source, source_record_id, verified_at,
     visibility_status, visibility_overridden, hidden_reason, visibility_updated_at)
  values
    (c.matched_venue_id, v_work_id, coalesce(c.holding_type, 'collection'), c.source_url,
     v_source.key, v_source_record_id, now(), v_holding_visibility, false, null, now())
  on conflict (venue_id, work_id) where inventory_number is null do update set
    holding_type = excluded.holding_type,
    source_url = excluded.source_url,
    source = excluded.source,
    source_record_id = excluded.source_record_id,
    verified_at = excluded.verified_at,
    visibility_status = case when collection_holdings.visibility_overridden then collection_holdings.visibility_status else excluded.visibility_status end,
    hidden_reason = case when collection_holdings.visibility_overridden then collection_holdings.hidden_reason else null end,
    visibility_updated_at = case when collection_holdings.visibility_overridden then collection_holdings.visibility_updated_at else now() end;
  get diagnostics v_holding_created = row_count;

  insert into public.work_field_sources
    (work_id, field_name, source, source_url, source_record_id, value_snapshot, review_status, is_current)
  select v_work_id, x.field_name, v_source.key, c.source_url, v_source_record_id, x.value_snapshot, 'applied', true
  from (values
    ('title', to_jsonb(c.title)), ('title_ja', to_jsonb(c.title_ja)), ('title_en', to_jsonb(c.title_en)),
    ('title_original', to_jsonb(c.title_original)), ('original_language', to_jsonb(c.original_language)),
    ('year_text', to_jsonb(c.year_text)), ('created_year_from', to_jsonb(c.created_year_from)),
    ('created_year_to', to_jsonb(c.created_year_to))
  ) x(field_name, value_snapshot)
  where x.value_snapshot <> 'null'::jsonb
    and not exists (
      select 1 from public.work_field_sources s
      where s.work_id = v_work_id and s.field_name = x.field_name and s.is_current
    );

  update public.work_import_candidates set match_status = 'imported', matched_work_id = v_work_id where id = c.id;
  return jsonb_build_object(
    'candidateId', c.id, 'workId', v_work_id, 'created', v_created, 'idempotent', false,
    'artistRelationCreated', v_artist_created > 0, 'holdingCreated', v_holding_created > 0,
    'presentationCreated', false
  );
end;
$$;

create or replace function public.auto_apply_work_candidate(p_candidate_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.work_import_candidates%rowtype;
  v_artist_policy boolean;
  v_holding_policy boolean;
  v_result jsonb;
begin
  select * into c from public.work_import_candidates where id = p_candidate_id;
  if not found then raise exception 'Work candidate not found'; end if;
  if c.match_status = 'ambiguous' or nullif(trim(c.title), '') is null
     or c.artist_id is null or c.matched_venue_id is null then
    return jsonb_build_object('candidateId', c.id, 'applied', false, 'reason', 'not_deterministically_resolved');
  end if;

  select enabled and auto_apply and not review_required into v_artist_policy
  from public.data_source_assertion_policies
  where data_source_id = c.data_source_id and assertion_type = 'work_artist';
  select enabled and auto_apply and not review_required into v_holding_policy
  from public.data_source_assertion_policies
  where data_source_id = c.data_source_id and assertion_type = 'collection_holding';

  if not coalesce(v_artist_policy, false) or not coalesce(v_holding_policy, false) then
    return jsonb_build_object('candidateId', c.id, 'applied', false, 'reason', 'source_policy_requires_review');
  end if;

  if c.match_status = 'imported' and c.matched_work_id is not null then
    update public.work_import_candidates set match_status = 'candidate' where id = c.id;
  end if;

  v_result := public.adopt_work_candidate(c.id);
  if coalesce((v_result->>'blocked')::boolean, false) then
    return v_result || jsonb_build_object('applied', false);
  end if;
  return v_result || jsonb_build_object('applied', true);
end;
$$;

revoke all on function public.adopt_work_candidate(uuid) from public, anon, authenticated;
grant execute on function public.adopt_work_candidate(uuid) to service_role;
revoke all on function public.auto_apply_work_candidate(uuid) from public, anon, authenticated;
grant execute on function public.auto_apply_work_candidate(uuid) to service_role;
