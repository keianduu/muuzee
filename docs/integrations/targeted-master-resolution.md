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

The worker consumes the existing `exhibition_venue_mentions` and `exhibition_artist_mentions` ledgers. It does not introduce a second queue and does not run global Venue, Artist, or Work synchronization. Default batch size is 10 and the hard maximum is 50. Daily Sync passes only the mention IDs created or reactivated by that import, so retry/resume cannot expand into unrelated backlog. Production scheduling/background execution remains owned by Orders 120 / 130.

## Resolution policy

Existing canonical Venue masters are searched first through the DB-side Shared Venue Resolver using indexed exact name, English name, alias, official URL, and prior external-ID mapping. The worker does not load the full Venue Master. A single exact match is linked; multiple exact matches stop as `ambiguous`. Only when no existing master matches does the worker perform a targeted Wikidata search.

Venue candidates must satisfy the existing safe confidence threshold and be separated from the runner-up. A weak top result is not auto-selected. Before linking or creating a Venue, the active eligibility ledger is authoritative: `Keep` can resolve, while `Review` and `Exclude` are isolated as `eligibility_review` diagnostics and are never automatically restored. Artist candidates require one explicit structured source mention and one exact Wikidata label/alias match; the worker does not infer people from title/description text, partial names, or an LLM. Existing Artist candidates are found through the indexed `artist_search_keys` table rather than a full Master read.

Operator outcomes are `resolved_existing`, `resolved_new_master`, `eligibility_review`, `ambiguous`, `no_candidate`, and `failed`. The existing DB status vocabulary remains compatible; `eligibility_review` is stored as an `ambiguous` Human Gate with the precise outcome in diagnostics. `no_candidate` is a valid research outcome, while `failed` means a retryable API/parse failure. Original source value, Exhibition, candidate, external ID, method, reason, resolved master, attempts, and timestamps remain in the mention ledger and diagnostics.

## Apply and safety

Apply first claims the mention with a five-minute bounded lease using `FOR UPDATE SKIP LOCKED`. Every resolved and non-resolved settlement verifies the claim owner and expiry. Final relation apply uses database functions that protect an existing canonical relation, upsert without duplicates, clear the lease, and change the mention to `resolved` in the same transaction. Expired claims are safely resumable; concurrent workers cannot settle the same mention.

Existing publication status, manual/official fields, Primary image, and rights state are not changed. New targeted Wikidata masters begin as Draft with Source / field provenance. Image discovery is deliberately excluded from the Exhibition import path; stored Wikidata hints are handed to the later resumable image/enrichment processes. Existing source and field provenance remain authoritative.

Resolved items are skipped on later runs. Unique relation indexes plus atomic apply prevent duplicate occurrences and Artist relations. The worker refreshes existing Venue and Artist Tier calculations, preserving manual overrides. It never publishes an Exhibition or master.

## Operations

Admin Imports exposes one normal operator action: **展示会データを更新する**. The route first completes Daily Sync and then invokes this separate bounded service job with the current import's mention IDs. This is one operator workflow, not one database transaction or one technical job. Existing unresolved backlog appears only as an exception retry action. Dry Run performs no database writes. Apply writes an `import_runs` entry with `operation_type=targeted_master_resolution`; targeted Wikidata imports retain their own child audit runs.

Ambiguous and eligibility-review items remain for human candidate selection; no-candidate items remain available for Manual, Official, or Editorial resolution. Scheduler configuration and alerting are not implemented here.
