begin;

do $$
declare
  venue_literal uuid := '34410000-0000-4000-8000-000000000001';
  venue_wildcard uuid := '34410000-0000-4000-8000-000000000002';
  artist_alias uuid := '34410000-0000-4000-8000-000000000003';
  artist_plain uuid := '34410000-0000-4000-8000-000000000004';
  work_literal uuid := '34410000-0000-4000-8000-000000000005';
  work_relation uuid := '34410000-0000-4000-8000-000000000006';
  venue_sort_empty uuid := '34410000-0000-4000-8000-000000000007';
  venue_sort_complete uuid := '34410000-0000-4000-8000-000000000008';
  artist_sort_empty uuid := '34410000-0000-4000-8000-000000000009';
  artist_sort_complete uuid := '34410000-0000-4000-8000-000000000010';
  page jsonb;
begin
  insert into public.venues (
    id, slug, name, normalized_name, aliases, publication_status,
    manual_priority_tier, address, latitude, longitude, description, opening_hours_text, created_at
  ) values
    (venue_literal, 'order-3441-literal', '100%_Museum', '100%_museum', array['百%_館'], 'draft', 'A', 'Tokyo', 35, 139, 'complete', '10-18', '2026-01-01 00:00:00+00'),
    (venue_wildcard, 'order-3441-wildcard', '100xxMuseum', '100xxmuseum', '{}'::text[], 'draft', 'A', null, null, null, null, null, '2026-01-01 00:00:00+00'),
    (venue_sort_empty, 'order-3441-sort-empty', 'Order3441Sort Empty', 'order3441sort empty', '{}'::text[], 'draft', 'A', '', null, null, '', '', '2026-01-02 00:00:00+00'),
    (venue_sort_complete, 'order-3441-sort-complete', 'Order3441Sort Complete', 'order3441sort complete', '{}'::text[], 'draft', 'C', 'Tokyo', 35, 139, 'complete', '10-18', '2026-01-02 00:00:00+00');

  insert into public.artists (
    id, slug, name, name_en, aliases, nationality_country_code, publication_status,
    manual_priority_tier, created_at
  ) values
    (artist_alias, 'order-3441-artist-alias', '山田テスト', 'Alias Test', array['Alias%_Literal'], 'JP', 'draft', 'A', '2026-01-01 00:00:00+00'),
    (artist_plain, 'order-3441-artist-plain', 'AliasXXLiteral', 'Plain Test', '{}'::text[], null, 'draft', 'A', '2026-01-01 00:00:00+00'),
    (artist_sort_empty, 'order-3441-artist-sort-empty', 'Order3441ArtistSort Empty', '', '{}'::text[], null, 'draft', 'A', '2026-01-02 00:00:00+00'),
    (artist_sort_complete, 'order-3441-artist-sort-complete', 'Order3441ArtistSort Complete', 'Complete', '{}'::text[], 'JP', 'draft', 'C', '2026-01-02 00:00:00+00');

  insert into public.works (id, slug, title, title_ja, publication_status)
  values
    (work_literal, 'order-3441-work-literal', 'Work%_Literal', '作品%_Literal', 'draft'),
    (work_relation, 'order-3441-work-relation', 'Relation Work', '関連作品', 'draft');

  insert into public.work_artists (work_id, artist_id)
  values
    (work_relation, artist_alias),
    (work_relation, artist_plain);

  insert into public.collection_holdings (work_id, venue_id, holding_type)
  values (work_relation, venue_literal, 'collection');

  page := public.admin_list_master_ids('venues', '{"q":"100%_"}'::jsonb, 1, 20);
  if page ->> 'total' <> '1' or page -> 'ids' <> jsonb_build_array(venue_literal) then
    raise exception 'Venue special-character search is not literal: %', page;
  end if;

  page := public.admin_list_master_ids('artists', '{"q":"Alias%_Literal"}'::jsonb, 1, 20);
  if page ->> 'total' <> '1' or page -> 'ids' <> jsonb_build_array(artist_alias) then
    raise exception 'Artist alias search is not literal: %', page;
  end if;

  page := public.admin_list_master_ids('works', '{"q":"作品%_Literal"}'::jsonb, 1, 20);
  if page ->> 'total' <> '1' or page -> 'ids' <> jsonb_build_array(work_literal) then
    raise exception 'Work special-character search is not literal: %', page;
  end if;

  page := public.admin_list_master_ids('works', '{"q":"Alias%_Literal"}'::jsonb, 1, 20);
  if page ->> 'total' <> '1' or page -> 'ids' <> jsonb_build_array(work_relation) then
    raise exception 'Work Artist relation search is not literal or deduplicated: %', page;
  end if;

  page := public.admin_list_master_ids('venues', '{"q":"Order3441Sort"}'::jsonb, 1, 20);
  if page -> 'ids' <> jsonb_build_array(venue_sort_complete, venue_sort_empty) then
    raise exception 'Venue created_at/id ordering is not deterministic: %', page;
  end if;

  update public.venues set updated_at = clock_timestamp(), manual_priority_tier = 'A', address = null, description = null where id = venue_sort_complete;
  page := public.admin_list_master_ids('venues', '{"q":"Order3441Sort"}'::jsonb, 1, 20);
  if page -> 'ids' <> jsonb_build_array(venue_sort_complete, venue_sort_empty) then
    raise exception 'Venue mutable fields changed stable ordering: %', page;
  end if;

  page := public.admin_list_master_ids('artists', '{"q":"Order3441ArtistSort"}'::jsonb, 1, 20);
  if page -> 'ids' <> jsonb_build_array(artist_sort_complete, artist_sort_empty) then
    raise exception 'Artist created_at/id ordering is not deterministic: %', page;
  end if;

  update public.artists set updated_at = clock_timestamp(), manual_priority_tier = 'A', name_en = '', nationality_country_code = null where id = artist_sort_complete;
  page := public.admin_list_master_ids('artists', '{"q":"Order3441ArtistSort"}'::jsonb, 1, 20);
  if page -> 'ids' <> jsonb_build_array(artist_sort_complete, artist_sort_empty) then
    raise exception 'Artist mutable fields changed stable ordering: %', page;
  end if;

  page := public.admin_list_master_ids(
    'works',
    '{"artistRelation":"present","holdingRelation":"present"}'::jsonb,
    1,
    20
  );
  if not (page -> 'ids') @> jsonb_build_array(work_relation) then
    raise exception 'Work relation filters omitted the eligible Work: %', page;
  end if;

  page := public.admin_list_master_ids('venues', '{}'::jsonb, 999999, 20);
  if jsonb_array_length(page -> 'ids') <> 0 or (page ->> 'total')::integer < 2 then
    raise exception 'Out-of-range page did not preserve the exact count: %', page;
  end if;

  page := public.admin_list_master_ids('works', '{"q":"関連作品"}'::jsonb, 1, 20);
  if jsonb_array_length(page -> 'rows') <> 1
    or jsonb_array_length(page -> 'rows' -> 0 -> 'work_artists') <> 2
    or jsonb_array_length(page -> 'rows' -> 0 -> 'collection_holdings') <> 1 then
    raise exception 'Minimal Work row counts are inaccurate: %', page;
  end if;

  if has_function_privilege('anon', 'public.admin_list_master_ids(text,jsonb,integer,integer)', 'execute')
    or has_function_privilege('authenticated', 'public.admin_list_master_ids(text,jsonb,integer,integer)', 'execute') then
    raise exception 'Admin list RPC execute permission escaped the service-role boundary';
  end if;

  if not has_function_privilege('service_role', 'public.admin_list_master_ids(text,jsonb,integer,integer)', 'execute') then
    raise exception 'Service role cannot execute the Admin list RPC';
  end if;

  if has_function_privilege('anon', 'public.admin_master_list_rows(text,uuid[])', 'execute')
    or has_function_privilege('authenticated', 'public.admin_master_list_rows(text,uuid[])', 'execute') then
    raise exception 'Admin row helper execute permission escaped the service-role boundary';
  end if;

  if to_regcollation('pg_catalog."ja-x-icu"') is null then
    raise exception 'Required ja-x-icu collation is unavailable';
  end if;

  if not exists(select 1 from pg_extension where extname = 'pg_trgm') then
    raise exception 'Required pg_trgm extension is unavailable';
  end if;
end;
$$;

rollback;
