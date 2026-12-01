begin;

do $$
declare
  v_total integer;
  v_first uuid;
  v_second uuid;
  v_snapshot jsonb;
  v_result jsonb;
  v_allowed uuid[];
  v_history integer;
begin
  if (select count(*) from public.venues where merged_into_venue_id is null) < 2 then
    insert into public.venues (slug, name, normalized_name, venue_type, publication_status)
    values
      ('eligibility-local-a', 'Eligibility Local A', 'eligibilitylocala', 'museum', 'draft'),
      ('eligibility-local-b', 'Eligibility Local B', 'eligibilitylocalb', 'museum', 'draft')
    on conflict (slug) do nothing;
  end if;
  select count(*) into v_total from public.venues where merged_into_venue_id is null;
  if v_total < 2 then raise exception 'Venue eligibility test requires at least two LOCAL Venue fixtures'; end if;
  select id into v_first from public.venues where merged_into_venue_id is null order by id limit 1;
  select id into v_second from public.venues where merged_into_venue_id is null and id <> v_first order by id limit 1;
  v_snapshot := public.venue_eligibility_foreign_key_snapshot();

  perform public.record_venue_eligibility_decision(
    venue.id, 'canonical', venue.id::text,
    case when venue.id = v_first then 'review' else 'keep' end,
    'local_contract_fixture', '{}'::jsonb, 'local-test', repeat('a', 64),
    'manifest_backfill', 'local-test:' || venue.id::text
  )
  from public.venues venue where venue.merged_into_venue_id is null;

  insert into public.venue_eligibility_policy_activations(
    policy_version, manifest_checksum, expected_total, expected_keep, expected_review, expected_exclude, is_active, activated_at
  ) values ('local-test', repeat('a', 64), v_total, v_total - 1, 1, 0, true, now());

  if not public.venue_eligibility_isolation_active() then raise exception 'Complete ledger did not activate isolation'; end if;
  v_allowed := public.filter_venue_resolution_ids(array[v_first, v_second]);
  if v_allowed <> array[v_second] then raise exception 'Resolver filter did not isolate Review Venue: %', v_allowed; end if;

  perform public.record_venue_eligibility_decision(
    v_first, 'manual', v_first::text, 'keep', 'human_reevaluation', '{"note":"LOCAL test"}'::jsonb,
    'local-test', repeat('a', 64), 'human_override', 'local-human:' || v_first::text
  );
  v_allowed := public.filter_venue_resolution_ids(array[v_first, v_second]);
  if cardinality(v_allowed) <> 2 or not (v_allowed @> array[v_first, v_second]) then raise exception 'Human Keep override did not restore Venue: %', v_allowed; end if;
  select count(*) into v_history from public.venue_eligibility_decisions where venue_id = v_first;
  if v_history <> 2 then raise exception 'Ledger history was not preserved'; end if;

  perform public.record_venue_eligibility_decision(
    v_first, 'manual', v_first::text, 'keep', 'human_reevaluation', '{"note":"LOCAL test"}'::jsonb,
    'local-test', repeat('a', 64), 'human_override', 'local-human:' || v_first::text
  );
  select count(*) into v_history from public.venue_eligibility_decisions where venue_id = v_first;
  if v_history <> 2 then raise exception 'Idempotent replay created duplicate ledger history'; end if;

  if v_snapshot is distinct from public.venue_eligibility_foreign_key_snapshot() then
    raise exception 'Eligibility decisions changed Venue relations';
  end if;

  v_result := public.admin_list_venue_ids('{"status":"unpublished","eligibility":"review"}'::jsonb, 1, 100);
  if not ((v_result ->> 'eligibilityActive')::boolean) then raise exception 'Admin Venue list did not use eligibility boundary'; end if;

  if has_function_privilege('anon', 'public.record_venue_eligibility_decision(uuid,text,text,text,text,jsonb,text,text,text,text,timestamptz,uuid)', 'execute')
    or has_function_privilege('authenticated', 'public.record_venue_eligibility_decision(uuid,text,text,text,text,jsonb,text,text,text,text,timestamptz,uuid)', 'execute')
    or has_function_privilege('anon', 'public.admin_list_venue_ids(jsonb,integer,integer)', 'execute') then
    raise exception 'Venue eligibility service functions are exposed to client roles';
  end if;
  if not has_function_privilege('service_role', 'public.admin_list_venue_ids(jsonb,integer,integer)', 'execute') then
    raise exception 'Venue eligibility Admin list is unavailable to service_role';
  end if;
end;
$$;

rollback;
