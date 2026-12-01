create extension if not exists pg_trgm with schema extensions;

create or replace function public.admin_master_search_text(
  p_first text,
  p_second text,
  p_third text,
  p_fourth text,
  p_aliases text[] default '{}'::text[]
)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select lower(
    coalesce(p_first, '') || ' ' || coalesce(p_second, '') || ' '
    || coalesce(p_third, '') || ' ' || coalesce(p_fourth, '') || ' '
    || coalesce(array_to_string(p_aliases, ' '), '')
  );
$$;

create index if not exists venues_admin_search_trgm_idx
  on public.venues using gin (
    public.admin_master_search_text(name, name_en, address, city, aliases) extensions.gin_trgm_ops
  )
  where merged_into_venue_id is null;

create index if not exists artists_admin_search_trgm_idx
  on public.artists using gin (
    public.admin_master_search_text(name, name_en, name_native, name_kana, aliases) extensions.gin_trgm_ops
  );

create index if not exists works_admin_search_trgm_idx
  on public.works using gin (
    public.admin_master_search_text(title, title_ja, title_en, title_original, '{}'::text[]) extensions.gin_trgm_ops
  );

create index if not exists media_assets_primary_venue_idx
  on public.media_assets (venue_id)
  where is_primary = true and venue_id is not null;

create index if not exists media_assets_primary_artist_idx
  on public.media_assets (artist_id)
  where is_primary = true and artist_id is not null;

create index if not exists media_assets_primary_work_idx
  on public.media_assets (work_id)
  where is_primary = true and work_id is not null;

create index if not exists venue_field_sources_admin_filter_idx
  on public.venue_field_sources (source, venue_id)
  where is_current = true;

create index if not exists artist_field_sources_admin_filter_idx
  on public.artist_field_sources (source, artist_id)
  where is_current = true;

create index if not exists work_field_sources_admin_filter_idx
  on public.work_field_sources (source, work_id)
  where is_current = true;

create index if not exists venue_external_match_candidates_admin_filter_idx
  on public.venue_external_match_candidates (provider, status, venue_id);

create or replace function public.admin_list_master_ids(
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
  v_q text := nullif(btrim(p_options ->> 'q'), '');
  v_q_pattern text;
  v_result jsonb;
begin
  if p_entity not in ('venues', 'artists', 'works') then
    raise exception 'Unknown master entity: %', p_entity using errcode = '22023';
  end if;
  v_offset := (v_page - 1) * v_page_size;
  v_q_pattern := case
    when v_q is null then null
    else '%' || replace(replace(replace(lower(v_q), '\', '\\'), '%', '\%'), '_', '\_') || '%'
  end;

  if p_entity = 'venues' then
    with base as (
      select
        v.id,
        v.name,
        coalesce(v.manual_priority_tier, v.effective_priority_tier, v.auto_priority_tier) as tier,
        case coalesce(v.manual_priority_tier, v.effective_priority_tier, v.auto_priority_tier)
          when 'A' then 0 when 'B' then 1 when 'C' then 2 when 'D' then 3 when 'E' then 4 else 5
        end as tier_rank,
        case coalesce(v.manual_priority_tier, v.effective_priority_tier, v.auto_priority_tier)
          when 'A' then 100 when 'B' then 83 when 'C' then 67 when 'D' then 50 when 'E' then 17 else 101
        end as tier_target,
        (
          (nullif(btrim(v.name), '') is not null)::integer
          + (nullif(btrim(v.address), '') is not null)::integer
          + (v.latitude is not null and v.longitude is not null)::integer
          + (nullif(btrim(v.description), '') is not null)::integer
          + exists(select 1 from public.media_assets m where m.venue_id = v.id and m.is_primary = true)::integer
          + (nullif(btrim(v.opening_hours_text), '') is not null)::integer
        ) as completeness_met,
        exists(select 1 from public.media_assets m where m.venue_id = v.id and m.is_primary = true) as has_primary_image,
        nullif(btrim(v.opening_hours_text), '') is null as missing_opening_hours,
        nullif(btrim(v.closed_days_text), '') is null as missing_closed_days,
        nullif(btrim(v.access_text), '') is null as missing_access,
        nullif(btrim(v.description), '') is null as missing_description,
        nullif(btrim(v.address), '') is null as missing_address
      from public.venues v
      where v.merged_into_venue_id is null
        and (
          (v_status = 'published' and v.publication_status = 'published')
          or (v_status = 'archived' and v.publication_status = 'archived')
          or (v_status = 'unpublished' and coalesce(v.publication_status, '') not in ('published', 'archived'))
        )
        and (
          v_q is null
          or public.admin_master_search_text(v.name, v.name_en, v.address, v.city, v.aliases)
            like v_q_pattern escape '\'
        )
        and (nullif(p_options ->> 'type', '') is null or v.venue_type = any(string_to_array(p_options ->> 'type', ',')))
        and (nullif(p_options ->> 'active', '') is null or v.is_active = ((p_options ->> 'active') = 'true'))
        and (
          nullif(p_options ->> 'coordinates', '') is null
          or ((p_options ->> 'coordinates') = 'present' and v.latitude is not null and v.longitude is not null)
          or ((p_options ->> 'coordinates') = 'missing' and (v.latitude is null or v.longitude is null))
        )
        and (
          nullif(p_options ->> 'tier', '') is null
          or coalesce(v.manual_priority_tier, v.effective_priority_tier, v.auto_priority_tier) = any(
            case p_options ->> 'tier'
              when 'A-B' then array['A', 'B']
              when 'A-C' then array['A', 'B', 'C']
              else array[p_options ->> 'tier']
            end
          )
        )
        and (
          nullif(p_options ->> 'source', '') is null
          or exists(
            select 1 from public.venue_field_sources fs
            where fs.venue_id = v.id and fs.source = p_options ->> 'source' and fs.is_current = true
          )
        )
        and (
          nullif(p_options ->> 'match', '') is null
          or (
            (p_options ->> 'match') = 'unmatched'
            and not exists(
              select 1 from public.source_records sr join public.data_sources ds on ds.id = sr.data_source_id
              where sr.venue_id = v.id and ds.key = 'wikidata'
            )
            and not exists(
              select 1 from public.venue_external_match_candidates mc
              where mc.venue_id = v.id and mc.provider = 'wikidata' and mc.status <> 'rejected'
            )
          )
          or (
            (p_options ->> 'match') = 'selection'
            and not exists(
              select 1 from public.source_records sr join public.data_sources ds on ds.id = sr.data_source_id
              where sr.venue_id = v.id and ds.key = 'wikidata'
            )
            and 1 < (
              select count(*) from public.venue_external_match_candidates mc
              where mc.venue_id = v.id and mc.provider = 'wikidata' and mc.status = 'candidate'
            )
          )
          or (
            (p_options ->> 'match') not in ('unmatched', 'selection')
            and exists(
              select 1 from public.venue_external_match_candidates mc
              where mc.venue_id = v.id and mc.provider = 'wikidata' and mc.status = p_options ->> 'match'
            )
          )
        )
    ), filtered as (
      select *, round(completeness_met * 100.0 / 6)::integer as completeness_percent
      from base
      where (
          nullif(p_options ->> 'image', '') is null
          or ((p_options ->> 'image') = 'present' and has_primary_image)
          or ((p_options ->> 'image') = 'missing' and not has_primary_image)
        )
        and (
          nullif(p_options ->> 'completeness', '') is null
          or round(completeness_met * 100.0 / 6)::integer < (p_options ->> 'completeness')::integer
        )
    ), counts as (
      select count(*)::integer as filtered_total from filtered
    ), paged as (
      select id
      from filtered
      order by
        tier_rank,
        (completeness_percent < tier_target) desc,
        missing_opening_hours desc,
        missing_closed_days desc,
        missing_access desc,
        missing_description desc,
        missing_address desc,
        completeness_percent,
        name collate "ja-x-icu",
        id
      limit v_page_size offset v_offset
    )
    select jsonb_build_object(
      'ids', to_jsonb(array(select id from paged)),
      'total', (select filtered_total from counts),
      'allTotal', (select count(*) from public.venues where merged_into_venue_id is null)
    ) into v_result;
  elsif p_entity = 'artists' then
    with base as (
      select
        a.id,
        a.name,
        case coalesce(a.manual_priority_tier, a.effective_priority_tier, a.auto_priority_tier)
          when 'A' then 0 when 'B' then 1 when 'C' then 2 else 3
        end as tier_rank,
        (
          (nullif(btrim(a.name), '') is not null)::integer
          + (nullif(btrim(a.name_en), '') is not null)::integer
          + (nullif(btrim(a.nationality_country_code), '') is not null)::integer
          + exists(select 1 from public.media_assets m where m.artist_id = a.id and m.is_primary = true)::integer
        ) as completeness_met,
        exists(select 1 from public.media_assets m where m.artist_id = a.id and m.is_primary = true) as has_primary_image
      from public.artists a
      where (
          (v_status = 'published' and a.publication_status = 'published')
          or (v_status = 'archived' and a.publication_status = 'archived')
          or (v_status = 'unpublished' and coalesce(a.publication_status, '') not in ('published', 'archived'))
        )
        and (
          v_q is null
          or public.admin_master_search_text(a.name, a.name_en, a.name_native, a.name_kana, a.aliases)
            like v_q_pattern escape '\'
        )
        and (
          nullif(p_options ->> 'tier', '') is null
          or coalesce(a.manual_priority_tier, a.effective_priority_tier, a.auto_priority_tier) = any(
            case p_options ->> 'tier'
              when 'A-B' then array['A', 'B']
              when 'A-C' then array['A', 'B', 'C']
              else array[p_options ->> 'tier']
            end
          )
        )
        and (nullif(p_options ->> 'nationality', '') is null or (p_options ->> 'nationality') <> 'missing' or a.nationality_country_code is null)
        and (
          nullif(p_options ->> 'source', '') is null
          or exists(
            select 1 from public.artist_field_sources fs
            where fs.artist_id = a.id and fs.source = p_options ->> 'source' and fs.is_current = true
          )
        )
    ), filtered as (
      select *, round(completeness_met * 100.0 / 4)::integer as completeness_percent
      from base
      where (
          nullif(p_options ->> 'image', '') is null
          or ((p_options ->> 'image') = 'present' and has_primary_image)
          or ((p_options ->> 'image') = 'missing' and not has_primary_image)
        )
        and (
          nullif(p_options ->> 'completeness', '') is null
          or round(completeness_met * 100.0 / 4)::integer < (p_options ->> 'completeness')::integer
        )
    ), counts as (
      select count(*)::integer as filtered_total from filtered
    ), paged as (
      select id
      from filtered
      order by tier_rank, completeness_percent, name collate "ja-x-icu", id
      limit v_page_size offset v_offset
    )
    select jsonb_build_object(
      'ids', to_jsonb(array(select id from paged)),
      'total', (select filtered_total from counts),
      'allTotal', (select count(*) from public.artists)
    ) into v_result;
  else
    with base as (
      select
        w.id,
        w.title,
        (
          (nullif(btrim(coalesce(w.title_ja, w.title_original, w.title_en, w.title)), '') is not null)::integer
          + exists(select 1 from public.work_artists wa where wa.work_id = w.id)::integer
          + exists(select 1 from public.collection_holdings ch where ch.work_id = w.id)::integer
        ) as completeness_met,
        exists(select 1 from public.media_assets m where m.work_id = w.id and m.is_primary = true) as has_primary_image
      from public.works w
      where (
          (v_status = 'published' and w.publication_status = 'published')
          or (v_status = 'archived' and w.publication_status = 'archived')
          or (v_status = 'unpublished' and coalesce(w.publication_status, '') not in ('published', 'archived'))
        )
        and (
          v_q is null
          or public.admin_master_search_text(w.title, w.title_ja, w.title_en, w.title_original, '{}'::text[])
            like v_q_pattern escape '\'
          or exists(
            select 1
            from public.work_artists wa
            join public.artists a on a.id = wa.artist_id
            where wa.work_id = w.id
              and public.admin_master_search_text(a.name, a.name_en, a.name_native, a.name_kana, a.aliases)
                like v_q_pattern escape '\'
          )
        )
        and (
          nullif(p_options ->> 'source', '') is null
          or exists(
            select 1 from public.work_field_sources fs
            where fs.work_id = w.id and fs.source = p_options ->> 'source' and fs.is_current = true
          )
        )
        and (
          nullif(p_options ->> 'artistRelation', '') is null
          or ((p_options ->> 'artistRelation') = 'present' and exists(select 1 from public.work_artists wa where wa.work_id = w.id))
          or ((p_options ->> 'artistRelation') = 'missing' and not exists(select 1 from public.work_artists wa where wa.work_id = w.id))
        )
        and (
          nullif(p_options ->> 'holdingRelation', '') is null
          or ((p_options ->> 'holdingRelation') = 'present' and exists(select 1 from public.collection_holdings ch where ch.work_id = w.id))
          or ((p_options ->> 'holdingRelation') = 'missing' and not exists(select 1 from public.collection_holdings ch where ch.work_id = w.id))
        )
        and (
          nullif(p_options ->> 'presentation', '') is null
          or exists(
            select 1 from public.work_presentations wp
            where wp.work_id = w.id
              and ((p_options ->> 'presentation') <> 'currently_displayed' or wp.status = 'currently_displayed')
              and ((p_options ->> 'presentation') <> 'permanent' or wp.presentation_type = 'permanent')
          )
        )
    ), filtered as (
      select *, round(completeness_met * 100.0 / 3)::integer as completeness_percent
      from base
      where (
          nullif(p_options ->> 'image', '') is null
          or ((p_options ->> 'image') = 'present' and has_primary_image)
          or ((p_options ->> 'image') = 'missing' and not has_primary_image)
        )
        and (
          nullif(p_options ->> 'completeness', '') is null
          or round(completeness_met * 100.0 / 3)::integer < (p_options ->> 'completeness')::integer
        )
    ), counts as (
      select count(*)::integer as filtered_total from filtered
    ), paged as (
      select id
      from filtered order by title collate "ja-x-icu", id limit v_page_size offset v_offset
    )
    select jsonb_build_object(
      'ids', to_jsonb(array(select id from paged)),
      'total', (select filtered_total from counts),
      'allTotal', (select count(*) from public.works)
    ) into v_result;
  end if;

  return v_result;
end;
$$;

revoke all on function public.admin_list_master_ids(text, jsonb, integer, integer) from public;
revoke all on function public.admin_list_master_ids(text, jsonb, integer, integer) from anon;
revoke all on function public.admin_list_master_ids(text, jsonb, integer, integer) from authenticated;
grant execute on function public.admin_list_master_ids(text, jsonb, integer, integer) to service_role;

comment on function public.admin_list_master_ids(text, jsonb, integer, integer) is
  'Returns an ordered page of Admin Master IDs and exact counts without transferring the full Master table to the application runtime.';
