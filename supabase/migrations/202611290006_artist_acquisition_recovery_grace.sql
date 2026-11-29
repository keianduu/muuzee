-- Order 343 Phase C.2: prevent a newly started worker from being mistaken for a stale run
-- before it has acquired its first lease.

create or replace function public.recover_stale_artist_initial_acquisition_run(
  p_run_id uuid,
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  effective_now timestamptz := coalesce(p_now, now());
  target_run public.import_runs%rowtype;
  released_count bigint := 0;
begin
  select * into target_run
  from public.import_runs run
  where run.id = p_run_id
  for update;

  if not found
    or target_run.operation_type <> 'wikidata_artist_initial_acquisition'
    or target_run.status <> 'running' then
    raise exception 'Artist acquisition run is not recoverable';
  end if;

  if target_run.started_at + interval '5 minutes' > effective_now then
    raise exception 'Artist acquisition run is inside the active recovery grace period';
  end if;

  if exists (
    select 1
    from public.artist_discovery_inventory inventory
    where inventory.state = 'processing'
      and inventory.claimed_run_id = p_run_id
      and inventory.lease_expires_at > effective_now
  ) then
    raise exception 'Artist acquisition run still owns an active lease';
  end if;

  released_count := public.release_artist_discovery_inventory_claims(
    p_run_id,
    'Recovered expired Artist acquisition lease before controlled resume',
    effective_now
  );

  update public.import_runs run
  set
    status = 'failed',
    error_count = greatest(coalesce(run.error_count, 0), 1),
    errors = coalesce(run.errors, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
      'message', 'Recovered expired Artist acquisition run before controlled resume',
      'recoveredAt', effective_now,
      'releasedClaims', released_count
    )),
    metrics = coalesce(run.metrics, '{}'::jsonb) || jsonb_build_object(
      'staleRunRecovered', true,
      'staleRunRecoveredAt', effective_now,
      'releasedClaims', released_count
    ),
    finished_at = effective_now
  where run.id = p_run_id;

  return jsonb_build_object(
    'runId', p_run_id,
    'releasedClaims', released_count,
    'recoveredAt', effective_now
  );
end;
$$;

revoke all on function public.recover_stale_artist_initial_acquisition_run(uuid, timestamptz)
  from public, anon, authenticated;
grant execute on function public.recover_stale_artist_initial_acquisition_run(uuid, timestamptz)
  to service_role;

comment on function public.recover_stale_artist_initial_acquisition_run(uuid, timestamptz) is
  'Fails an interrupted Artist acquisition only after its startup grace and every claim lease have expired.';
