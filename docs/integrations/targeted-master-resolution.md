# Exhibition-driven Targeted Master Resolution

Status: Draft

## Purpose

```text
Exhibition Daily Sync
  → Resolution Handoff
  → Targeted Master Resolution Worker
  → Canonical Venue / Artist Relation
  → Priority Tier refresh
```

The worker consumes the existing `exhibition_venue_mentions` and `exhibition_artist_mentions` ledgers. It does not introduce a second queue and does not run global Venue, Artist, or Work synchronization. Default batch size is 10 and the hard maximum is 50. Daily Sync returns only the mention IDs created or reactivated by that import; the Admin client then starts separate bounded resolution requests for that exact scope. A scope over 50 IDs is continued without truncation, while an explicit empty/invalid scope remains empty and can never expand into unrelated backlog. Production scheduling/background execution remains owned by Orders 120 / 130.

## Resolution policy

Existing canonical Venue masters are searched first through the DB-side Shared Venue Resolver using indexed exact name, English name, alias, official URL, and prior external-ID mapping. The worker does not load the full Venue Master. A single exact match is linked; multiple exact matches stop as `ambiguous`. Only when no existing master matches does the worker perform a targeted Wikidata search.

Venue candidates must satisfy the existing safe confidence threshold and be separated from the runner-up. A primary-label exact candidate below that generic threshold can proceed only when the Exhibition record independently establishes exact facility identity, art relevance, current operation, and at least two attributable HTTP evidence URLs. A plausible identity without complete facility evidence is isolated as `eligibility_review`; a weak or competing result is never auto-selected. Before linking or creating a Venue, the active eligibility ledger is authoritative both during acquisition and atomic relation settlement: `Keep` can resolve, while `Review` and `Exclude` are isolated and are never automatically restored. An exact-name canonical that is currently `Review` or `Exclude` is therefore an unresolved Eligibility Human Gate, even if a legacy or generic diagnostic is stored as `ambiguous`; it must not be interpreted as an identity-safe relation candidate. Artist candidates require one explicit structured source mention and one exact Wikidata label/alias match; the worker does not infer people from title/description text, `common.contributor` / organizer metadata, partial names, or an LLM. Existing Artist candidates are found through the indexed `artist_search_keys` table rather than a full Master read.

Diagnostics distinguish `identityStatus=confirmed` plus one `externalId` from unconfirmed `candidateExternalIds`. Only a confirmed identity can be reused on retry. An ambiguous candidate or legacy `targeted_import_qid` is never promoted to a confirmed Artist identity merely because it was ranked first. Source-record ownership conflicts stop settlement.

Operator outcomes are `resolved_existing`, `resolved_new_master`, `eligibility_review`, `ambiguous`, `no_candidate`, and `failed`. The existing DB status vocabulary remains compatible; `eligibility_review` is stored as an `ambiguous` Human Gate with the precise outcome in diagnostics. `no_candidate` is a valid research outcome, while `failed` means a retryable API/parse failure. Original source value, Exhibition, candidate, external ID, method, reason, resolved master, attempts, and timestamps remain in the mention ledger and diagnostics.

## Apply and safety

Apply first claims the mention with a five-minute bounded lease using `FOR UPDATE SKIP LOCKED`. The lease stores owner, claimed-at time, and expiry as one constrained tuple. Every resolved and non-resolved settlement verifies the active mention state, owner, claimed-at version boundary, and unexpired lease. Final relation apply uses database functions that recheck Venue Eligibility and external-ID ownership, protect an existing canonical relation, upsert without duplicates, clear the lease, and change the mention to `resolved` in the same transaction. Expired or explicitly released claims are safely resumable; concurrent workers cannot settle the same mention. The legacy unleased resolve RPCs are not executable by `service_role`.

Existing publication status, manual/official fields, Primary image, and rights state are not changed. New targeted Wikidata masters begin as Draft with Source / field provenance. Image discovery is deliberately excluded from the Exhibition import path; stored Wikidata hints are handed to the later resumable image/enrichment processes. Existing source and field provenance remain authoritative.

Resolved items are skipped on later runs. Unique relation indexes plus atomic apply prevent duplicate occurrences and Artist relations. Retry is finite: pending/failed mentions are claimable for at most three attempts, and the failure reason remains in the ledger. The worker releases its remaining claims in `finally`, closes every `import_runs` record as completed/partial/failed, and reports exact remaining scope for continuation. A 240-second application budget stops work before the hosted 300-second limit. Tier refresh uses DB-side aggregate results and runs only when a relation was resolved; no full Venue/Artist tier snapshot is loaded. It never publishes an Exhibition or master.

## Operations

Admin Imports exposes one normal operator action: **展示会データを更新する**. The Daily Sync route completes and returns its exact resolution handoff; only after that success does the client invoke the separate bounded resolution endpoint. Resolution failure therefore cannot convert a completed Exhibition import into a failed import. This is one operator workflow, not one HTTP request, database transaction, or technical job. Existing unresolved backlog appears only as an exception retry action, with remaining work and retry guidance visible in the result. Dry Run performs no database writes. Apply writes an `import_runs` entry with `operation_type=targeted_master_resolution`; targeted Wikidata imports retain their own child audit runs.

Ambiguous and eligibility-review items remain for human candidate selection; no-candidate items remain available for Manual, Official, or Editorial resolution. Scheduler configuration and alerting are not implemented here.
