-- LOCAL-only regression fixture for Order 344.26.
-- Runs inside a transaction and leaves all application data unchanged.
begin;

do $$
declare
  exhibition_id uuid;
  venue_mention_id uuid;
  artist_mention_id uuid;
  claimed integer;
  released integer;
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

  begin
    perform public.claim_exhibition_resolution_mentions('', 2, 'all', null, 300);
    raise exception 'empty worker claim unexpectedly succeeded';
  exception when others then
    if sqlerrm = 'empty worker claim unexpectedly succeeded' then raise; end if;
  end;

  select count(*) into claimed
  from public.claim_exhibition_resolution_mentions(
    'worker-empty-scope', 2, 'all', '{}'::uuid[], 300
  );
  if claimed <> 0 then raise exception 'explicit empty scope claimed rows'; end if;

  select count(*) into claimed
  from public.claim_exhibition_resolution_mentions(
    'worker-a', 2, 'all', array[venue_mention_id, artist_mention_id], 300
  );
  if claimed <> 2 then raise exception 'expected two bounded claims, got %', claimed; end if;

  if exists (
    select 1 from public.exhibition_venue_mentions
    where id = venue_mention_id
      and (resolution_claimed_by <> 'worker-a' or resolution_claimed_at is null or resolution_claim_expires_at is null)
  ) then raise exception 'Venue claim did not persist a complete lease'; end if;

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
      and (resolution_status <> 'no_candidate' or resolution_claimed_by is not null or resolution_claimed_at is not null)
  ) then raise exception 'Venue settlement postcondition failed'; end if;

  if exists (
    select 1 from public.exhibition_artist_mentions
    where id = artist_mention_id
      and (resolution_status <> 'ambiguous' or resolution_claimed_by is not null or resolution_claimed_at is not null)
  ) then raise exception 'Artist settlement postcondition failed'; end if;

  update public.exhibition_venue_mentions
  set resolution_status='failed', resolution_attempts=0
  where id=venue_mention_id;
  perform public.claim_exhibition_resolution_mentions('worker-expired', 1, 'venue', array[venue_mention_id], 300);
  update public.exhibition_venue_mentions
  set resolution_claimed_at=clock_timestamp()-interval '2 minutes',
      resolution_claim_expires_at=clock_timestamp()-interval '1 minute'
  where id=venue_mention_id;
  begin
    perform public.settle_exhibition_resolution_outcome(
      'venue', venue_mention_id, 'worker-expired', 'failed', 'failed',
      'expired lease must fail', '{}'::jsonb
    );
    raise exception 'expired lease settlement unexpectedly succeeded';
  exception when others then
    if sqlerrm = 'expired lease settlement unexpectedly succeeded' then raise; end if;
  end;

  select count(*) into claimed
  from public.claim_exhibition_resolution_mentions('worker-recovery', 1, 'venue', array[venue_mention_id], 300);
  if claimed <> 1 then raise exception 'expired claim was not resumable'; end if;
  select public.release_exhibition_resolution_claims('worker-recovery') into released;
  if released <> 1 then raise exception 'worker claim release failed'; end if;
end $$;

do $$
declare
  exhibition_id uuid;
  keep_venue_id uuid;
  other_keep_venue_id uuid;
  review_venue_id uuid;
  mention_id uuid;
  wikidata_source_id uuid;
  checksum text := repeat('a', 64);
begin
  insert into public.venues(slug,name,normalized_name,venue_type)
  values ('order-34426-keep','Order 344.26 Keep','order 344.26 keep','museum') returning id into keep_venue_id;
  insert into public.venues(slug,name,normalized_name,venue_type)
  values ('order-34426-other-keep','Order 344.26 Other Keep','order 344.26 other keep','museum') returning id into other_keep_venue_id;
  insert into public.venues(slug,name,normalized_name,venue_type)
  values ('order-34426-review','Order 344.26 Review','order 344.26 review','museum') returning id into review_venue_id;

  perform public.record_venue_eligibility_decision(keep_venue_id,'wikidata','Q990344261','keep','fixture','{}','order-34426-fixture',checksum,'manifest_backfill','order-34426-keep');
  perform public.record_venue_eligibility_decision(other_keep_venue_id,'wikidata','Q990344262','keep','fixture','{}','order-34426-fixture',checksum,'manifest_backfill','order-34426-other-keep');
  perform public.record_venue_eligibility_decision(review_venue_id,'wikidata','Q990344263','review','fixture','{}','order-34426-fixture',checksum,'manifest_backfill','order-34426-review');
  insert into public.venue_eligibility_policy_activations(
    policy_version,manifest_checksum,expected_total,expected_keep,expected_review,expected_exclude,is_active,activated_at
  ) values ('order-34426-fixture',checksum,3,2,1,0,true,now());

  insert into public.exhibitions(slug,title)
  values ('order-34426-settlement-fixture','Order 344.26 Settlement Fixture') returning id into exhibition_id;
  insert into public.exhibition_venue_mentions(exhibition_id,source_venue_name,normalized_name,match_status,resolution_status)
  values(exhibition_id,'Order 344.26 Review','order34426review','unresolved','pending') returning id into mention_id;
  perform public.claim_exhibition_resolution_mentions('worker-review',1,'venue',array[mention_id],300);
  begin
    perform public.settle_exhibition_venue_mention(
      mention_id,'worker-review',review_venue_id,'fixture',1,'review must fail','{"identityStatus":"confirmed","externalId":"Q990344263"}',null,null,null,null,null
    );
    raise exception 'Review Venue settlement unexpectedly succeeded';
  exception when others then
    if sqlerrm = 'Review Venue settlement unexpectedly succeeded' then raise; end if;
  end;
  perform public.release_exhibition_resolution_claims('worker-review');

  select id into wikidata_source_id from public.data_sources where key='wikidata';
  insert into public.source_records(data_source_id,external_id,venue_id,raw_payload)
  values(wikidata_source_id,'Q990344262',other_keep_venue_id,'{}');
  update public.exhibition_venue_mentions set source_venue_name='Order 344.26 Keep',normalized_name='order34426keep' where id=mention_id;
  perform public.claim_exhibition_resolution_mentions('worker-conflict',1,'venue',array[mention_id],300);
  begin
    perform public.settle_exhibition_venue_mention(
      mention_id,'worker-conflict',keep_venue_id,'fixture',1,'ownership conflict','{"identityStatus":"confirmed","externalId":"Q990344262"}',null,null,null,null,null
    );
    raise exception 'source ownership conflict unexpectedly succeeded';
  exception when others then
    if sqlerrm = 'source ownership conflict unexpectedly succeeded' then raise; end if;
  end;
  perform public.release_exhibition_resolution_claims('worker-conflict');

  perform public.claim_exhibition_resolution_mentions('worker-stale',1,'venue',array[mention_id],300);
  alter table public.exhibition_venue_mentions disable trigger exhibition_venue_mentions_updated_at;
  update public.exhibition_venue_mentions set updated_at=clock_timestamp()+interval '1 second' where id=mention_id;
  alter table public.exhibition_venue_mentions enable trigger exhibition_venue_mentions_updated_at;
  begin
    perform public.settle_exhibition_resolution_outcome('venue',mention_id,'worker-stale','failed','failed','stale mutation','{}');
    raise exception 'stale reimport settlement unexpectedly succeeded';
  exception when others then
    if sqlerrm = 'stale reimport settlement unexpectedly succeeded' then raise; end if;
  end;

  if has_function_privilege('service_role','public.resolve_exhibition_venue_mention(uuid,uuid,text,numeric,text,jsonb,date,date,text,text,text)','EXECUTE') then
    raise exception 'legacy Venue resolver remains executable by service_role';
  end if;
  if has_function_privilege('service_role','public.resolve_exhibition_artist_mention(uuid,uuid,text,text,jsonb)','EXECUTE') then
    raise exception 'legacy Artist resolver remains executable by service_role';
  end if;
  if not has_function_privilege('service_role','public.claim_exhibition_resolution_mentions(text,integer,text,uuid[],integer)','EXECUTE') then
    raise exception 'service_role cannot execute claim RPC';
  end if;
end $$;

rollback;
