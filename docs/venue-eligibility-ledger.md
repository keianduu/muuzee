# Venue Eligibility Ledger

## Current contract

Venue Eligibility is an independent, reversible operating decision. It does not change `publication_status`, `is_active`, priority, completeness, discovery inventory state, media, or any relation to Venue.

- `Keep`: visible to normal service resolution, recurring refresh, and the default Admin Venue list.
- `Review`: preserved as Canonical evidence but isolated from new automatic resolution and refresh.
- `Exclude`: preserved for audit but isolated from new automatic resolution and refresh.

The approved manifest is policy `2026-12-01.2`, checksum `8703a05c6fe768ff343191fa78bf401f2386838a256b969ec0650414fda64416`, with `4,946 = 1,462 Keep + 2,814 Review + 670 Exclude`.

## Activation and rollback

Migration `202612010003_venue_eligibility_ledger.sql` creates the append-oriented decision ledger and a separate policy activation record. Before complete backfill activation, all existing Venue behavior remains visible. Isolation activates only when the expected Canonical count has a current decision.

The Production apply function fails closed on exact project confirmation, policy/checksum/count/partition, Canonical identity set, publication state, Wikidata ownership, and a dynamic snapshot of every Venue foreign-key relation. It performs the ledger backfill and activation in one transaction and preserves existing Human overrides. A repeated event key is idempotent.

Rollback deactivates the policy boundary without deleting Venue, ledger history, or relations:

```bash
npm run db:apply:venue-eligibility:prod -- --deactivate --apply
```

This command is a rollout artifact only. Production execution requires a separate Human approval.

## Rollout sequence

1. Apply migration `202612010003` to the exact approved environment.
2. Re-run the read-only eligibility audit and verify the manifest checksum and `23` Venue foreign keys.
3. Run `npm run db:apply:venue-eligibility:prod` without `--apply` and review its metadata-only result.
4. Under a separate Production approval, run with `--apply` using process-only credentials.
5. Verify current ledger counts, policy activation, relation snapshot equality, publication state, and ownership mismatch `0`.
6. Smoke the Admin default Keep list plus Review/Exclude evidence views. Do not publish or mutate Master content during verification.

## Security and operation

Tables use RLS with no anon/authenticated policies. Mutation, gating, list, apply, snapshot, and deactivate functions are revoked from client roles and executable only by `service_role`. The Admin reevaluation route is LOCAL-only; Production decisions require an approved guarded operation.

New automatic paths use the shared gate. Existing relation IDs remain protected, while new resolver candidates, importer updates/creation, periodic refresh, and Exhibition-created Venue reuse are limited to Keep or explicit Manual creation. Unknown candidates become Review evidence rather than invalid records, and one Review candidate does not stop later acquisition work.
