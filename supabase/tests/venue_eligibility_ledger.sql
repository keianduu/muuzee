begin;

do $$
declare
  v_total integer;
  v_first uuid;
  v_second uuid;
  v_new uuid;
  v_unclassified uuid;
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
  begin
    update public.venues set name = name || ' blocked' where id = v_first;
    raise exception 'Old Application update unexpectedly mutated a non-Keep Venue';
  exception when others then
    if sqlerrm = 'Old Application update unexpectedly mutated a non-Keep Venue' then raise; end if;
  end;

  begin
    insert into public.venues (slug, name, normalized_name, venue_type, publication_status)
    values ('eligibility-local-old-app', 'Eligibility Local Old App', 'eligibilitylocaloldapp', 'museum', 'draft');
    raise exception 'Old Application direct insert unexpectedly bypassed active eligibility';
  exception when others then
    if sqlerrm = 'Old Application direct insert unexpectedly bypassed active eligibility' then raise; end if;
  end;
  v_new := (public.create_venue_with_eligibility(
    '{"slug":"eligibility-local-new","name":"Eligibility Local New","normalized_name":"eligibilitylocalnew","venue_type":"museum","publication_status":"draft"}'::jsonb,
    'manual', 'eligibility-local-new', 'manual_admin_creation', '{"operatorBoundary":"LOCAL regression"}'::jsonb,
    'local-test', repeat('a', 64), 'manual_admin_creation', 'local-new-atomic'
  ) ->> 'id')::uuid;
  if not public.venue_eligibility_isolation_active() then raise exception 'New Venue disabled the active eligibility policy'; end if;
  if public.venue_eligibility_gate(v_new, 'manual', 'eligibility-local-new') ->> 'decision' <> 'keep' then
    raise exception 'Atomic manual Venue creation did not record Keep';
  end if;
  if (public.create_venue_with_eligibility(
    '{"slug":"eligibility-local-new","name":"Eligibility Local New","normalized_name":"eligibilitylocalnew","venue_type":"museum","publication_status":"draft"}'::jsonb,
    'manual', 'eligibility-local-new', 'manual_admin_creation', '{"operatorBoundary":"LOCAL regression"}'::jsonb,
    'local-test', repeat('a', 64), 'manual_admin_creation', 'local-new-atomic'
  ) ->> 'id')::uuid is distinct from v_new then
    raise exception 'Atomic Venue creation retry was not idempotent';
  end if;
  v_allowed := public.filter_venue_resolution_ids(array[v_first, v_second, v_new]);
  if cardinality(v_allowed) <> 2 or not (v_allowed @> array[v_second, v_new]) then
    raise exception 'Manual Venue Keep did not preserve active isolation: %', v_allowed;
  end if;

  perform public.record_venue_eligibility_decision(
    null, 'wikidata', 'Q999999999', 'review', 'broad_museum_review', '{}'::jsonb,
    'local-test', repeat('a', 64), 'automatic_gate', 'local-source-review'
  );
  if public.venue_eligibility_gate(null, 'wikidata', 'Q999999999') ->> 'decision' <> 'review' then
    raise exception 'New Review source candidate was not isolated';
  end if;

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

  update public.venues set name = name where id = v_new;

  update public.venue_eligibility_decisions set is_current = false where venue_id = v_second and is_current;
  if not public.venue_eligibility_isolation_active() then raise exception 'Ledger inconsistency disabled isolation globally'; end if;
  if public.venue_eligibility_gate(v_second, 'wikidata', 'QSECONDARY') ->> 'decision' <> 'review' then
    raise exception 'Missing current decision did not fail closed';
  end if;
  v_allowed := public.filter_venue_resolution_ids(array[v_first, v_second, v_new]);
  if v_allowed @> array[v_second] then raise exception 'Ledger inconsistency allowed an unclassified Venue'; end if;
  perform public.record_venue_eligibility_decision(
    v_second, 'wikidata', 'QSECONDARY', 'keep', 'ledger_repair', '{}'::jsonb,
    'local-test', repeat('a', 64), 'human_override', 'local-ledger-repair:' || v_second::text
  );

  if not public.deactivate_venue_eligibility_policy('local-test', repeat('a', 64)) then raise exception 'Explicit deactivation failed'; end if;
  if public.venue_eligibility_isolation_active() then raise exception 'Explicit deactivation left isolation active'; end if;
  insert into public.venues (slug, name, normalized_name, venue_type, publication_status)
  values ('eligibility-local-unclassified', 'Eligibility Local Unclassified', 'eligibilitylocalunclassified', 'museum', 'draft')
  returning id into v_unclassified;
  v_snapshot := public.venue_eligibility_foreign_key_snapshot();
  begin
    perform public.reactivate_venue_eligibility_policy('local-test', repeat('a', 64));
    raise exception 'Reactivation unexpectedly allowed an unclassified Venue';
  exception when others then
    if sqlerrm = 'Reactivation unexpectedly allowed an unclassified Venue' then raise; end if;
  end;
  perform public.record_venue_eligibility_decision(
    v_unclassified, 'manual', v_unclassified::text, 'keep', 'manual_admin_creation', '{}'::jsonb,
    'local-test', repeat('a', 64), 'manual_admin_creation', 'local-unclassified:' || v_unclassified::text
  );
  if not public.reactivate_venue_eligibility_policy('local-test', repeat('a', 64)) then raise exception 'Explicit reactivation failed'; end if;
  if not public.venue_eligibility_isolation_active() then raise exception 'Reactivated policy is not active'; end if;

  if v_snapshot is distinct from public.venue_eligibility_foreign_key_snapshot() then
    raise exception 'Eligibility decisions changed Venue relations';
  end if;

  v_result := public.admin_list_venue_ids('{"status":"unpublished","eligibility":"review"}'::jsonb, 1, 100);
  if not ((v_result ->> 'eligibilityActive')::boolean) then raise exception 'Admin Venue list did not use eligibility boundary'; end if;

  if has_function_privilege('anon', 'public.record_venue_eligibility_decision(uuid,text,text,text,text,jsonb,text,text,text,text,timestamptz,uuid)', 'execute')
    or has_function_privilege('authenticated', 'public.record_venue_eligibility_decision(uuid,text,text,text,text,jsonb,text,text,text,text,timestamptz,uuid)', 'execute')
    or has_function_privilege('anon', 'public.admin_list_venue_ids(jsonb,integer,integer)', 'execute')
    or has_function_privilege('authenticated', 'public.create_venue_with_eligibility(jsonb,text,text,text,jsonb,text,text,text,text)', 'execute')
    or has_function_privilege('authenticated', 'public.preflight_venue_eligibility_manifest_v2(text,text,text,jsonb,jsonb,text)', 'execute')
    or has_function_privilege('authenticated', 'public.reactivate_venue_eligibility_policy(text,text)', 'execute') then
    raise exception 'Venue eligibility service functions are exposed to client roles';
  end if;
  if not has_function_privilege('service_role', 'public.admin_list_venue_ids(jsonb,integer,integer)', 'execute') then
    raise exception 'Venue eligibility Admin list is unavailable to service_role';
  end if;
end;
$$;

rollback;
