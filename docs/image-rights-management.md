# Image Management / Rights / Publication Safety

Status: Order 344.5 Phase C rollout contract.

## Decision boundaries

Image Candidate relevance, Rights approval, Media registration, Primary selection, and Master Publication are independent decisions.

- Candidate relevance answers whether the image depicts the intended Master.
- Rights approval is an explicit Human decision backed by attributable evidence.
- Media registration copies an approved Candidate or a reviewed manual upload into managed Storage and `media_assets`.
- Primary selection chooses one registered Media asset for presentation. It does not reject sibling Candidates.
- Venue / Artist / Works Publication follows the existing entity requirements and does not require an image. Works still require a title, Artist relation, and Holding Venue.
- Public delivery uses only Primary Media whose `rights_status` is `approved` and whose `valid_until` has not passed. Losing image eligibility stops image delivery without unpublishing the Master.

Exhibition Publication retains its separately approved publication requirements.

Rejected or inactive Candidates cannot be approved, registered, or selected. An existing Human-selected Primary is never replaced by automatic maintenance. Automatic Primary selection remains limited to: no existing Primary, exactly one usable Candidate, Rights already approved, and no image-identity contradiction.

## Operator registration workflow

The Admin keeps Candidate relevance, Rights approval, Media registration, and Primary selection as separate persisted decisions and audit events, but does not require separate buttons for the normal Candidate registration flow.

- A Candidate whose Rights are not yet approved requires an explicit Human confirmation checkbox.
- One `画像を登録` action then requests Rights approval when needed, registers or reuses the managed Media asset, and promotes that asset to Primary.
- A Candidate whose Rights are already approved skips the confirmation checkbox and is not approved a second time.
- Choosing `画像を登録` is the explicit Human intent to replace the current Primary. The former Primary remains registered as an alternative image, and sibling Candidates remain unchanged.
- The Secondary Drawer closes after the registration response succeeds and the returned signed Primary asset has been applied to the loaded detail/list state. Authoritative Detail and list-row reconciliation continue in the background; they must not delay the successful operator feedback. A persistence failure leaves the Drawer open with a retryable error. A background reconciliation failure is surfaced without repeating the Human Rights decision or registration.
- The registration boundary remains idempotent. A retry after an ambiguous response reuses the existing owner/source Media row and preserves the single-Primary invariant.

Manual image registration and later Primary changes between registered Media remain available as separate workflows. This UI simplification does not combine Master Publication with image registration and does not allow unapproved Media into public delivery.

## Registration performance contract

Candidate registration returns the signed Primary `media_assets` row in the successful response. The Admin applies that row immediately to the open Detail cache and the stable list row, closes the Secondary Drawer, and then reconciles the authoritative Detail/list-row in the background. Background reconciliation preserves the current list order, filters, loaded page depth, and scroll position.

The registration response exposes only safe duration metadata through `Server-Timing`: `candidate`, `rights`, `existing-media`, `download`, `storage`, `media-primary`, `asset`, `signed-url`, and `total`. No URL, credential, header, Candidate metadata, or Provider exception is included. These timings separate external transfer/Storage persistence from post-save UI reconciliation when investigating latency.

## Public attribution contract

The existing `media_assets` schema is sufficient for the shared public-image attribution contract. Candidate registration preserves:

- `credit` for the display-ready credit line;
- `reported_author` for the reported creator/photographer;
- `source_url` for the attributable source page;
- `reported_license` and `reported_license_url` for the license label and link;
- `reported_usage_terms` for the original reported terms;
- `usage_note` for the composed operational conditions, including attribution requirement, commercial-use status, modification/crop status, expiry, and reviewer notes;
- `valid_until` for time-bounded permission.

The Candidate's `attribution_requirement` is currently serialized into `usage_note` together with the other reviewed conditions. No new database column is required for the current contract. A future shared User Front image component must accept the full attribution DTO and render the fields required by the approved terms: credit, author, source link, license label/link, and any required transformation or usage disclosure. It must not infer missing attribution text.

The current public Exhibition detail is only a partial implementation: it selects approved, unexpired Primary Media but exposes and renders only `credit`. Before the shared component is adopted across Exhibition / Venue / Artist / Works, the public DTO must include the remaining attribution metadata. Even when `rights_status = approved`, an image whose mandatory attribution cannot be composed from stored evidence is not eligible for public delivery. This is a User Front implementation requirement, not authorization to broaden the current Admin/Production rollout.

## Atomic transition contract

Migration `202612070001_image_management_safety.sql` owns the transactional transitions for Venue / Artist / Works:

- Candidate Rights review;
- Candidate-to-Media registration;
- registered Media Rights review or revocation;
- Primary demotion and promotion;
- append-only audit event creation.

Transitions lock one owner with a transaction-scoped advisory lock. Primary promotion validates the new asset before demoting the current Primary, so a failed transition leaves the previous Primary intact. Candidate registration never auto-rejects sibling Candidates and is idempotent by owner/source URL.

Storage and PostgreSQL cannot share a transaction. Upload follows this sequence: validate metadata, upload a unique object, call the atomic DB registration function, then remove the uploaded object if DB registration fails or resolves to an existing Media row. The synthetic canary verifies compensation and absence of orphan Media/Storage objects.

If the DB commit result is ambiguous, the caller re-reads `media_assets` by exact owner and `storage_path` before compensation. A referenced object is retained. If DB state cannot be confirmed, the object is retained for reconciliation rather than deleted. Only an object proven unreferenced is removed.

## Rights pre-assessment

The Admin may display deterministic advisory classes, but the advisory never writes `rights_status`:

- **A** — recognized, clearly permissive license evidence; still requires explicit Human approval.
- **B** — recognized license with attribution, share-alike, or another condition requiring review.
- **C** — unknown, incomplete, or ambiguous terms requiring research.
- **D** — inactive/rejected Candidate, expired permission, forbidden commercial use, or explicit unavailability.

The evidence summary carries the original source, license identifier/version and URL, author, credit, attribution, commercial-use, modification, share-alike, expiration, additional restrictions, evidence URL, and assessment reason. AI or heuristic output is advisory only and cannot approve Rights.

## Bounded Human approval proposal

Policy-based batch approval is limited to an explicit set of at most 100 Candidate IDs. Each request records the authenticated Human actor, timestamp, policy version, reason, evidence summary, exact entity, and exact owner. The server revalidates ownership and rejects mixed-owner, inactive, rejected, expired, or identity-mismatched rows.

The first eligible policy proposal is a reviewed subset of class A only. It excludes unknown licenses, conditional licenses, expiring/expired evidence, inactive or rejected Candidates, identity mismatch, and any Candidate whose source evidence has changed. Class B/C/D remain individual exceptions. Revocation moves affected Media/Candidates out of approved delivery without changing Master Publication; audit history remains append-only.

Bulk approval is server constrained to one exact owner and at most 100 explicit Candidate IDs. The current server Policy version and a per-Candidate Evidence fingerprint must match the state shown to the operator. Client-provided Policy/Evidence cannot override the server snapshot. Candidate Rights revocation propagates to registered Media linked through the append-only registration audit; existing Primary selection and Master Publication remain unchanged while new public delivery stops.

This phase validates the mechanism in STG. It does not authorize Production batch Rights approval.

## Exception filters

Existing Venue / Artist / Works lists expose server-side filters for:

- no image;
- Rights needs review;
- multiple Candidates;
- Primary missing;
- Rights expired or changed;
- identity mismatch.

The database function applies the existing filters before stable ordering and pagination, and returns only the requested page. No separate Queue table or full-Master client load is introduced.

## Works source feasibility

The bounded LOCAL sample uses only Art Platform Japan (APJ) official collection pages and at most 20 Works. On the 2026-12-07 run, 20/20 pages provided strong identity evidence through the exact source ID, title, Artist, and Holding Venue. After excluding APJ's generic OGP artwork, 0/20 exposed a Work image and 0/20 exposed explicit image-license metadata. Provider failures were 0 and automatic Rights approvals were 0.

APJ therefore remains useful as the identity anchor, but the sample does not support a general APJ image importer. A later approved phase should inspect the exact Holding Venue's official collection API/page, then explicit Open Access/Public Domain sources, and finally exact-work Commons matches. Artwork copyright and reproduction-image rights must remain separate.

## Rollout

Phase B applies migration `202612070001` to STG only. The STG database canary runs Venue / Artist / Works transitions inside one rollback-only transaction and verifies two Candidates, two registered Media, one Primary, sibling preservation, failed-transition Primary preservation, Publish → Unpublish, and eight audit events per entity. A separate exact-path Storage lifecycle uploads and removes one synthetic object and verifies that the prefix is empty afterward. Existing STG rows are therefore preserved.

The 2026-12-07 Production preflight was read-only. It confirmed 4,974 Venues, 599 current Keep decisions, 1,162 active Venue Candidates across 495 Venues plus one isolated Candidate, 4,548 Artists, 3,213 Artist Candidates, three approved Artist Media/Primary rows, 2,840 Works, 30 Exhibitions, and zero Published Masters. `202612070001` is absent from Production as required. A later explicit Production approval must recheck migration history, deploy the exact reviewed SHA, apply only the approved migration, and perform a bounded canary before any Human Rights decisions.

Forward migration `202612070002_image_management_rollout_safety.sql` adds the final rollout guard without editing the STG-applied Phase B migration. The Storage bucket is private. Public DTOs issue a signed URL only for approved, unexpired Primary Media; newly revoked Media no longer receives a URL, and an already-issued URL has a bounded 60-second expiry.
