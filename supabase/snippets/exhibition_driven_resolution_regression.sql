-- LOCAL-only regression fixture for Order 344.26.
-- Runs inside a transaction and leaves all application data unchanged.
begin;

do $$
declare
  exhibition_id uuid;
  venue_mention_id uuid;
  artist_mention_id uuid;
  claimed integer;
begin
  insert into public.exhibitions(slug, title)
  values ('order-34426-lease-fixture', 'Order 344.26 Lease Fixture')
  returning id into exhibition_id;

  insert into public.exhibition_venue_mentions(
    exhibition_id, source_venue_name, normalized_name, match_status, resolution_status
  ) values (
    exhibition_id, 'Fixture Venue', 'fixturevenue', 'unresolved', 'pending'
  ) returning id into venue_mention_id;

  insert into public.exhibition_artist_mentions(
    exhibition_id, source_artist_name, normalized_name, extraction_method, match_status, resolution_status
  ) values (
    exhibition_id, 'Fixture Artist', 'fixtureartist', 'structured_source', 'unmatched', 'pending'
  ) returning id into artist_mention_id;

  select count(*) into claimed
  from public.claim_exhibition_resolution_mentions(
    'worker-a', 2, 'all', array[venue_mention_id, artist_mention_id], 300
  );
  if claimed <> 2 then raise exception 'expected two bounded claims, got %', claimed; end if;

  select count(*) into claimed
  from public.claim_exhibition_resolution_mentions(
    'worker-b', 2, 'all', array[venue_mention_id, artist_mention_id], 300
  );
  if claimed <> 0 then raise exception 'concurrent worker claimed leased mentions'; end if;

  begin
    perform public.settle_exhibition_resolution_outcome(
      'venue', venue_mention_id, 'worker-b', 'failed', 'failed',
      'wrong owner must fail', '{}'::jsonb
    );
    raise exception 'wrong worker settlement unexpectedly succeeded';
  exception when others then
    if sqlerrm = 'wrong worker settlement unexpectedly succeeded' then raise; end if;
  end;

  perform public.settle_exhibition_resolution_outcome(
    'venue', venue_mention_id, 'worker-a', 'no_candidate', 'unresolved',
    'fixture no candidate', '{"fixture":true}'::jsonb
  );
  perform public.settle_exhibition_resolution_outcome(
    'artist', artist_mention_id, 'worker-a', 'ambiguous', 'candidate',
    'fixture same-name ambiguity', '{"fixture":true}'::jsonb
  );

  if exists (
    select 1 from public.exhibition_venue_mentions
    where id = venue_mention_id
      and (resolution_status <> 'no_candidate' or resolution_claimed_by is not null)
  ) then raise exception 'Venue settlement postcondition failed'; end if;

  if exists (
    select 1 from public.exhibition_artist_mentions
    where id = artist_mention_id
      and (resolution_status <> 'ambiguous' or resolution_claimed_by is not null)
  ) then raise exception 'Artist settlement postcondition failed'; end if;
end $$;

rollback;
