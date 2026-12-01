create index if not exists venues_admin_created_order_idx
  on public.venues (created_at desc, id desc)
  where merged_into_venue_id is null;

create index if not exists artists_admin_created_order_idx
  on public.artists (created_at desc, id desc);

create index if not exists works_admin_created_order_idx
  on public.works (created_at desc, id desc);

create or replace function public.admin_master_list_rows(
  p_entity text,
  p_ids uuid[]
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_rows jsonb;
begin
  if p_entity not in ('venues', 'artists', 'works') then
    raise exception 'Unknown master entity: %', p_entity using errcode = '22023';
  end if;

  if coalesce(array_length(p_ids, 1), 0) = 0 then
    return '[]'::jsonb;
  end if;

  if p_entity = 'venues' then
    select coalesce(jsonb_agg(
      jsonb_build_object(
        'id', v.id,
        'slug', v.slug,
        'name', v.name,
        'name_en', v.name_en,
        'aliases', v.aliases,
        'venue_type', v.venue_type,
        'address', v.address,
        'city', v.city,
        'latitude', v.latitude,
        'longitude', v.longitude,
        'is_active', v.is_active,
        'publication_status', v.publication_status,
        'auto_priority_tier', v.auto_priority_tier,
        'manual_priority_tier', v.manual_priority_tier,
        'effective_priority_tier', v.effective_priority_tier,
        'created_at', v.created_at,
        'updated_at', v.updated_at,
        'media_assets', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', m.id,
            'is_primary', m.is_primary,
            'rights_status', m.rights_status,
            'storage_path', m.storage_path
          ) order by m.id)
          from public.media_assets m
          where m.venue_id = v.id and m.is_primary = true
        ), '[]'::jsonb),
        'exhibition_count', (select count(*) from public.exhibition_occurrences eo where eo.venue_id = v.id),
        'work_count', (select count(*) from public.collection_holdings ch where ch.venue_id = v.id)
      ) order by array_position(p_ids, v.id)
    ), '[]'::jsonb)
    into v_rows
    from public.venues v
    where v.id = any(p_ids);
  elsif p_entity = 'artists' then
    select coalesce(jsonb_agg(
      jsonb_build_object(
        'id', a.id,
        'slug', a.slug,
        'name', a.name,
        'name_en', a.name_en,
        'name_native', a.name_native,
        'name_kana', a.name_kana,
        'aliases', a.aliases,
        'birth_date', a.birth_date,
        'birth_year', a.birth_year,
        'death_date', a.death_date,
        'death_year', a.death_year,
        'nationality_country_code', a.nationality_country_code,
        'publication_status', a.publication_status,
        'auto_priority_tier', a.auto_priority_tier,
        'manual_priority_tier', a.manual_priority_tier,
        'effective_priority_tier', a.effective_priority_tier,
        'created_at', a.created_at,
        'updated_at', a.updated_at,
        'media_assets', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', m.id,
            'is_primary', m.is_primary,
            'rights_status', m.rights_status,
            'storage_path', m.storage_path
          ) order by m.id)
          from public.media_assets m
          where m.artist_id = a.id and m.is_primary = true
        ), '[]'::jsonb),
        'exhibition_count', (select count(*) from public.exhibition_artists ea where ea.artist_id = a.id),
        'work_count', (select count(*) from public.work_artists wa where wa.artist_id = a.id)
      ) order by array_position(p_ids, a.id)
    ), '[]'::jsonb)
    into v_rows
    from public.artists a
    where a.id = any(p_ids);
  else
    select coalesce(jsonb_agg(
      jsonb_build_object(
        'id', w.id,
        'slug', w.slug,
        'title', w.title,
        'title_ja', w.title_ja,
        'title_en', w.title_en,
        'title_original', w.title_original,
        'original_language', w.original_language,
        'year_text', w.year_text,
        'created_year_from', w.created_year_from,
        'publication_status', w.publication_status,
        'created_at', w.created_at,
        'updated_at', w.updated_at,
        'media_assets', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', m.id,
            'is_primary', m.is_primary,
            'rights_status', m.rights_status,
            'storage_path', m.storage_path
          ) order by m.id)
          from public.media_assets m
          where m.work_id = w.id and m.is_primary = true
        ), '[]'::jsonb),
        'work_artists', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', wa.id,
            'artist_id', wa.artist_id,
            'artists', jsonb_build_object('id', a.id, 'name', a.name)
          ) order by wa.id)
          from public.work_artists wa
          join public.artists a on a.id = wa.artist_id
          where wa.work_id = w.id
        ), '[]'::jsonb),
        'collection_holdings', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', ch.id,
            'venue_id', ch.venue_id,
            'venues', jsonb_build_object('id', v.id, 'name', v.name)
          ) order by ch.id)
          from public.collection_holdings ch
          join public.venues v on v.id = ch.venue_id
          where ch.work_id = w.id
        ), '[]'::jsonb),
        'work_presentations', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', wp.id,
            'venue_id', wp.venue_id,
            'presentation_type', wp.presentation_type,
            'status', wp.status
          ) order by wp.id)
          from public.work_presentations wp
          where wp.work_id = w.id
        ), '[]'::jsonb)
      ) order by array_position(p_ids, w.id)
    ), '[]'::jsonb)
    into v_rows
    from public.works w
    where w.id = any(p_ids);
  end if;

  return v_rows;
end;
$$;

revoke all on function public.admin_master_list_rows(text, uuid[]) from public;
revoke all on function public.admin_master_list_rows(text, uuid[]) from anon;
revoke all on function public.admin_master_list_rows(text, uuid[]) from authenticated;
grant execute on function public.admin_master_list_rows(text, uuid[]) to service_role;

comment on function public.admin_master_list_rows(text, uuid[]) is
  'Returns the minimal Admin Master list row contract, including relation counts and Primary thumbnail metadata, in requested ID order.';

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
  v_ids uuid[] := '{}'::uuid[];
  v_total integer := 0;
  v_all_total integer := 0;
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
    with filtered as (
      select v.id, v.created_at
      from public.venues v
      where v.merged_into_venue_id is null
        and (
          (v_status = 'published' and v.publication_status = 'published')
          or (v_status = 'archived' and v.publication_status = 'archived')
          or (v_status = 'unpublished' and coalesce(v.publication_status, '') not in ('published', 'archived'))
        )
        and (v_q is null or public.admin_master_search_text(v.name, v.name_en, v.address, v.city, v.aliases) like v_q_pattern escape '\')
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
          or exists(select 1 from public.venue_field_sources fs where fs.venue_id = v.id and fs.source = p_options ->> 'source' and fs.is_current = true)
        )
        and (
          nullif(p_options ->> 'match', '') is null
          or (
            (p_options ->> 'match') = 'unmatched'
            and not exists(select 1 from public.source_records sr join public.data_sources ds on ds.id = sr.data_source_id where sr.venue_id = v.id and ds.key = 'wikidata')
            and not exists(select 1 from public.venue_external_match_candidates mc where mc.venue_id = v.id and mc.provider = 'wikidata' and mc.status <> 'rejected')
          )
          or (
            (p_options ->> 'match') = 'selection'
            and not exists(select 1 from public.source_records sr join public.data_sources ds on ds.id = sr.data_source_id where sr.venue_id = v.id and ds.key = 'wikidata')
            and 1 < (select count(*) from public.venue_external_match_candidates mc where mc.venue_id = v.id and mc.provider = 'wikidata' and mc.status = 'candidate')
          )
          or (
            (p_options ->> 'match') not in ('unmatched', 'selection')
            and exists(select 1 from public.venue_external_match_candidates mc where mc.venue_id = v.id and mc.provider = 'wikidata' and mc.status = p_options ->> 'match')
          )
        )
        and (
          nullif(p_options ->> 'image', '') is null
          or ((p_options ->> 'image') = 'present' and exists(select 1 from public.media_assets m where m.venue_id = v.id and m.is_primary = true))
          or ((p_options ->> 'image') = 'missing' and not exists(select 1 from public.media_assets m where m.venue_id = v.id and m.is_primary = true))
        )
        and (
          nullif(p_options ->> 'completeness', '') is null
          or round((
            (nullif(btrim(v.name), '') is not null)::integer
            + (nullif(btrim(v.address), '') is not null)::integer
            + (v.latitude is not null and v.longitude is not null)::integer
            + (nullif(btrim(v.description), '') is not null)::integer
            + exists(select 1 from public.media_assets m where m.venue_id = v.id and m.is_primary = true)::integer
            + (nullif(btrim(v.opening_hours_text), '') is not null)::integer
          ) * 100.0 / 6)::integer < (p_options ->> 'completeness')::integer
        )
    ), counted as (
      select count(*)::integer as total from filtered
    ), paged as (
      select id from filtered order by created_at desc, id desc limit v_page_size offset v_offset
    )
    select coalesce(array(select id from paged), '{}'::uuid[]), (select total from counted)
    into v_ids, v_total;
    select count(*)::integer into v_all_total from public.venues where merged_into_venue_id is null;
  elsif p_entity = 'artists' then
    with filtered as (
      select a.id, a.created_at
      from public.artists a
      where (
          (v_status = 'published' and a.publication_status = 'published')
          or (v_status = 'archived' and a.publication_status = 'archived')
          or (v_status = 'unpublished' and coalesce(a.publication_status, '') not in ('published', 'archived'))
        )
        and (v_q is null or public.admin_master_search_text(a.name, a.name_en, a.name_native, a.name_kana, a.aliases) like v_q_pattern escape '\')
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
          or exists(select 1 from public.artist_field_sources fs where fs.artist_id = a.id and fs.source = p_options ->> 'source' and fs.is_current = true)
        )
        and (
          nullif(p_options ->> 'image', '') is null
          or ((p_options ->> 'image') = 'present' and exists(select 1 from public.media_assets m where m.artist_id = a.id and m.is_primary = true))
          or ((p_options ->> 'image') = 'missing' and not exists(select 1 from public.media_assets m where m.artist_id = a.id and m.is_primary = true))
        )
        and (
          nullif(p_options ->> 'completeness', '') is null
          or round((
            (nullif(btrim(a.name), '') is not null)::integer
            + (nullif(btrim(a.name_en), '') is not null)::integer
            + (nullif(btrim(a.nationality_country_code), '') is not null)::integer
            + exists(select 1 from public.media_assets m where m.artist_id = a.id and m.is_primary = true)::integer
          ) * 100.0 / 4)::integer < (p_options ->> 'completeness')::integer
        )
    ), counted as (
      select count(*)::integer as total from filtered
    ), paged as (
      select id from filtered order by created_at desc, id desc limit v_page_size offset v_offset
    )
    select coalesce(array(select id from paged), '{}'::uuid[]), (select total from counted)
    into v_ids, v_total;
    select count(*)::integer into v_all_total from public.artists;
  else
    with filtered as (
      select w.id, w.created_at
      from public.works w
      where (
          (v_status = 'published' and w.publication_status = 'published')
          or (v_status = 'archived' and w.publication_status = 'archived')
          or (v_status = 'unpublished' and coalesce(w.publication_status, '') not in ('published', 'archived'))
        )
        and (
          v_q is null
          or public.admin_master_search_text(w.title, w.title_ja, w.title_en, w.title_original, '{}'::text[]) like v_q_pattern escape '\'
          or exists(
            select 1 from public.work_artists wa join public.artists a on a.id = wa.artist_id
            where wa.work_id = w.id and public.admin_master_search_text(a.name, a.name_en, a.name_native, a.name_kana, a.aliases) like v_q_pattern escape '\'
          )
        )
        and (
          nullif(p_options ->> 'source', '') is null
          or exists(select 1 from public.work_field_sources fs where fs.work_id = w.id and fs.source = p_options ->> 'source' and fs.is_current = true)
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
        and (
          nullif(p_options ->> 'image', '') is null
          or ((p_options ->> 'image') = 'present' and exists(select 1 from public.media_assets m where m.work_id = w.id and m.is_primary = true))
          or ((p_options ->> 'image') = 'missing' and not exists(select 1 from public.media_assets m where m.work_id = w.id and m.is_primary = true))
        )
        and (
          nullif(p_options ->> 'completeness', '') is null
          or round((
            (nullif(btrim(coalesce(w.title_ja, w.title_original, w.title_en, w.title)), '') is not null)::integer
            + exists(select 1 from public.work_artists wa where wa.work_id = w.id)::integer
            + exists(select 1 from public.collection_holdings ch where ch.work_id = w.id)::integer
          ) * 100.0 / 3)::integer < (p_options ->> 'completeness')::integer
        )
    ), counted as (
      select count(*)::integer as total from filtered
    ), paged as (
      select id from filtered order by created_at desc, id desc limit v_page_size offset v_offset
    )
    select coalesce(array(select id from paged), '{}'::uuid[]), (select total from counted)
    into v_ids, v_total;
    select count(*)::integer into v_all_total from public.works;
  end if;

  return jsonb_build_object(
    'ids', to_jsonb(v_ids),
    'rows', public.admin_master_list_rows(p_entity, v_ids),
    'total', v_total,
    'allTotal', v_all_total
  );
end;
$$;

revoke all on function public.admin_list_master_ids(text, jsonb, integer, integer) from public;
revoke all on function public.admin_list_master_ids(text, jsonb, integer, integer) from anon;
revoke all on function public.admin_list_master_ids(text, jsonb, integer, integer) from authenticated;
grant execute on function public.admin_list_master_ids(text, jsonb, integer, integer) to service_role;

comment on function public.admin_list_master_ids(text, jsonb, integer, integer) is
  'Returns exact counts and minimal Admin Master rows ordered by immutable created_at DESC and deterministic id DESC. Completeness is calculated only when explicitly filtered.';
