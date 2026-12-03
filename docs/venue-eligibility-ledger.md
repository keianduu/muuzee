# Venue Eligibility Ledger

## Current contract

Venue Eligibility is an independent, reversible operating decision. It does not change `publication_status`, `is_active`, priority, completeness, discovery inventory state, media, or any relation to Venue.

- `Keep`: visible to normal service resolution, recurring refresh, and the default Admin Venue list.
- `Review`: preserved as Canonical evidence but isolated from new automatic resolution and refresh.
- `Exclude`: preserved for audit but isolated from new automatic resolution and refresh.

The rollback baseline is policy `2026-12-01.2`, checksum `8703a05c6fe768ff343191fa78bf401f2386838a256b969ec0650414fda64416`, with `4,946 = 1,462 Keep + 2,814 Review + 670 Exclude`.

Order 344.2 Phase C.5 produced non-active v9 proposal `2026-12-03.9-proposal`, checksum `e3d3f2da37e93288e9e335eddae0d51bcd63b0a84c81a813e3656a312ad501f5`, with `570 Keep + 3,777 Review + 599 Exclude`. It is an immutable successor to v8 and completes facility-level evidence for every prior v8 Keep: 570 verified correct, 20 verified false, 21 uncertain, and zero identity mismatch. All 41 non-positive results move to reversible Review rather than new Exclude. Coverage remains 56/56 Keep for benchmark facilities present in Canonical. v3–v8 remain immutable development history. No proposal ledger backfill or activation is authorized without separate Human approval.

Phase D.2 preserves v9 and creates approved immutable successor `2026-12-03.10`, checksum `a2ccf2b315504a0ca392ea142eebb2124f8ced100aa835eae49ab3b6bd31083a`, with `569 Keep + 3,778 Review + 599 Exclude`. The only v9 delta is `Q48750098` / FAN美術館 from Keep to reversible Review because current operation cannot be confirmed after an unbounded closure and the former official domain is no longer facility evidence. Canonical identity, source/provenance, Inventory, relations, Publication, and media remain unchanged.

## Activation and rollback

Migration `202612010003_venue_eligibility_ledger.sql` creates the append-oriented decision ledger and a separate policy activation record. Before complete backfill activation, all existing Venue behavior remains visible. The initial activation requires the exact audited Canonical set and a current decision for all `4,946` records. After activation, isolation remains explicitly active until an approved deactivation; a later unclassified Venue cannot silently disable the global boundary and instead fails closed as `Review`.

The Production apply function fails closed on exact project confirmation, policy/checksum/count/partition, Canonical identity set, publication state, Wikidata ownership, and a dynamic snapshot of every Venue foreign-key relation. The runner derives the SHA-256 checksum from a single canonical serializer; the database independently hashes the same canonical payload and checks its semantic equality with the supplied records. Dry-run invokes the live database preflight rather than validating only a local file. Apply locks the audited Canonical, ownership, ledger, activation, and Venue-relation surfaces, then performs backfill and activation in one transaction while preserving Human overrides. A repeated event key is idempotent.

The original v2 emergency artifact can globally deactivate eligibility isolation without deleting Venue, ledger history, or relations:

```bash
npm run db:apply:venue-eligibility:prod -- --deactivate --apply
```

This command is a rollout artifact only. Production execution requires a separate Human approval.

Migration `202612030001_venue_eligibility_policy_transition.sql` prepares a generic atomic policy transition. It compares the protected relation snapshot dynamically, preserves current Human overrides, and records the new manifest decisions before switching the active policy. The runner identifies the ledger's own FK separately from protected application/data relations.

Normal v8 rollback uses `rollback_venue_eligibility_policy_transition` to restore the previously registered v2 decision set and v2 activation while retaining later current Human overrides. Global deactivation remains an emergency artifact and is not the default rollback for a version upgrade.

The v9 runner applies the same transition contract with exact v9 policy/checksum/count guards and a dynamic 24-or-more-FK inventory check. Its default mode is live preflight; mutation and rollback both require explicit `--apply`. Normal v9 rollback also restores the registered v2 policy/checksum through `rollback_venue_eligibility_policy_transition`. Phase C.5 created and validated this artifact locally but did not invoke any remote migration, preflight, apply, or rollback.

The v10 runner independently hard-codes the approved policy, checksum, and `4,946 / 569 / 3,778 / 599` partition; a jointly edited manifest and summary cannot expand the approved set. The transition migration binds `p_expected_target` to the incoming Supabase request host for the exact STG or Production project. Relation snapshots reject null, missing, negative, or non-integer values. Normal rollback remains the exact registered v2 policy and preserves later current Human overrides.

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

New automatic paths use the shared gate. Existing relation IDs remain protected, while new resolver candidates, importer updates/creation, periodic refresh, and Exhibition-created Venue reuse are limited to Keep or explicit Manual creation. The importer uses the v10 generic facility classifier: archaeology/history, treasure hall, mixed cultural, unresolved identity, attraction/non-art, ended/permanently closed, and current-operation-unconfirmed candidates require facility-level evidence and otherwise remain Review. The old v2 unconditional art-class path is not used by acquisition. New Canonical creation uses the service-role-only `create_venue_with_eligibility` RPC so the Venue and its Keep decision commit atomically. When isolation is active, the database trigger also blocks direct inserts from an older application and blocks updates to Review, Exclude, or unclassified Venue rows. Unknown candidates become Review evidence rather than invalid records, and one Review candidate does not stop later acquisition work.
