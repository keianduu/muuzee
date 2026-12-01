# Venue Eligibility Ledger

## Current contract

Venue Eligibility is an independent, reversible operating decision. It does not change `publication_status`, `is_active`, priority, completeness, discovery inventory state, media, or any relation to Venue.

- `Keep`: visible to normal service resolution, recurring refresh, and the default Admin Venue list.
- `Review`: preserved as Canonical evidence but isolated from new automatic resolution and refresh.
- `Exclude`: preserved for audit but isolated from new automatic resolution and refresh.

The approved manifest is policy `2026-12-01.2`, checksum `8703a05c6fe768ff343191fa78bf401f2386838a256b969ec0650414fda64416`, with `4,946 = 1,462 Keep + 2,814 Review + 670 Exclude`.

Order 344.2 Phase C.1 produced a non-active v3 proposal (`2026-12-01.3-proposal`, checksum `3768b57162574d9e8fd960dcf726b610e3427f7b6a7ea6dd86dd5d47bb441f5d`, `866 Keep + 3,481 Review + 599 Exclude`). It is audit evidence only. No v3 ledger backfill or activation is authorized, and the runtime v2 gate/checksum remains unchanged until a later guarded rollout approval.

## Activation and rollback

Migration `202612010003_venue_eligibility_ledger.sql` creates the append-oriented decision ledger and a separate policy activation record. Before complete backfill activation, all existing Venue behavior remains visible. The initial activation requires the exact audited Canonical set and a current decision for all `4,946` records. After activation, isolation remains explicitly active until an approved deactivation; a later unclassified Venue cannot silently disable the global boundary and instead fails closed as `Review`.

The Production apply function fails closed on exact project confirmation, policy/checksum/count/partition, Canonical identity set, publication state, Wikidata ownership, and a dynamic snapshot of every Venue foreign-key relation. The runner derives the SHA-256 checksum from a single canonical serializer; the database independently hashes the same canonical payload and checks its semantic equality with the supplied records. Dry-run invokes the live database preflight rather than validating only a local file. Apply locks the audited Canonical, ownership, ledger, activation, and Venue-relation surfaces, then performs backfill and activation in one transaction while preserving Human overrides. A repeated event key is idempotent.

Rollback deactivates the policy boundary without deleting Venue, ledger history, or relations:

```bash
npm run db:apply:venue-eligibility:prod -- --deactivate --apply
```

This command is a rollout artifact only. Production execution requires a separate Human approval.

## Rollout sequence

1. Deploy the compatibility-aware application. Before the migration exists, only exact missing-schema errors use the legacy list/create path; other eligibility errors fail closed.
2. Apply migration `202612010003` to the exact approved environment. The migration adds a database trigger that prevents an older application from directly inserting a Venue while isolation is active or updating a non-Keep Venue.
3. Re-run the read-only eligibility audit and verify the manifest checksum plus every dynamically discovered Venue foreign key. The v2 audit found `23`; after this ledger migration, Phase C.1 correctly finds `24`, including `venue_eligibility_decisions.venue_id`.
4. Run `npm run db:apply:venue-eligibility:prod` without `--apply`; this executes the live database preflight and returns only non-secret verification metadata.
5. Under the approved Production boundary, run with `--apply` using process-only credentials.
6. Verify current ledger counts, policy activation, relation snapshot equality, publication state, and ownership mismatch `0`.
7. Smoke the Admin default Keep list plus Review/Exclude evidence views. Do not publish or mutate Master content during verification.

## Security and operation

Tables use RLS with no anon/authenticated policies. Mutation, gating, list, apply, snapshot, and deactivate functions are revoked from client roles and executable only by `service_role`. The Admin reevaluation route is LOCAL-only; Production decisions require an approved guarded operation.

New automatic paths use the shared gate. Existing relation IDs remain protected, while new resolver candidates, importer updates/creation, periodic refresh, and Exhibition-created Venue reuse are limited to Keep or explicit Manual creation. New Canonical creation uses the service-role-only `create_venue_with_eligibility` RPC so the Venue and its Keep decision commit atomically. When isolation is active, the database trigger also blocks direct inserts from an older application and blocks updates to Review, Exclude, or unclassified Venue rows. Unknown candidates become Review evidence rather than invalid records, and one Review candidate does not stop later acquisition work.
