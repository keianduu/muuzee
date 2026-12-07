# Venue Image Candidate Acquisition

Status: Order 344.3 Phase B execution contract.

## Approved boundary

The acquisition target is the exact active Venue Eligibility `Keep` set. `Review` and `Exclude` never enter the discovery Scope. Discovery persists source and Candidate metadata only; it does not download binaries, write Storage or `media_assets`, select or replace Primary, approve Rights, change Publication, or publish a Venue. Candidate-to-Primary / Rights / public-delivery decisions remain owned by Order 344.5.

## Production read-only baseline (2026-12-06)

- Active Eligibility policy: `2026-12-03.10`
- Eligibility manifest checksum: `a2ccf2b315504a0ca392ea142eebb2124f8ced100aa835eae49ab3b6bd31083a`
- Keep Venues: 599
- Scope checksum: `4f470acb71e4093a81c4427e40fe23aa0c38fde481cb301e101668b093ea2251`
- Current image Candidate / reviewable Candidate / Primary / approved Rights: 0 / 0 / 0 / 0
- Keep Venues without Candidate: 599
- Geography: Japan 580; outside Japan or unknown 19
- Venue type: museum 587; gallery 11; art space 1
- Confirmed Wikidata identity: 571; no confirmed QID: 28; multiple QIDs: 1
- Saved discovery hints: P18 450; Commons-category-only 15; no saved P18/Commons hint 134

The saved-hint lower bound is 465 / 599 (77.6%). This is not a final usable-image coverage forecast: Commons/Wikipedia results still require relevance filtering and per-file metadata review, while the 134 venues without saved hints may yield additional candidates. Provider failures and normal empty results must remain separate.

## Runtime contract

1. Read the active policy and exact current Keep identities.
2. Canonicalize `{policyVersion, manifestChecksum, venues:[{venueId,qids}]}` and calculate SHA-256.
3. Persist that exact content into immutable Scope / Scope Item rows only after the DB compares it with the live Keep ledger.
4. Create a single running `wikimedia_venue_image_discovery` import run with explicit no-side-effect metrics.
5. Claim up to 20 inventory rows with a five-minute lease and concurrency 3.
6. Revalidate every claimed QID against its current live `matched` ownership and the provider entity before image lookup. A Human/person identity, clear location/domain contradiction, or identity without a Canonical name/alias/domain/location signal fails closed for Identity Review.
7. Search P18, Commons category, and Wikipedia article, deduplicate by Commons File Title, and keep at most three facility-relevant candidates.
8. Persist source URL, author, credit, reported license, license URL, usage terms, discovery source, and raw provider evidence.
9. Set new Candidate state to `unreviewed / needs_review`; preserve all existing Human, Rights, active/inactive, and Primary decisions.
10. Mark no-QID items `official_research`, normal empty results `no_candidate`, transient failures `retry`, and exhausted/non-transient failures `permanent_failure`.
11. Reconcile terminal counts and verify Primary / Storage / Rights / Publication mutation remain zero.

Claims are resumable. A stale running job can be recovered only after its grace period and after every lease expires. A changed Scope, Eligibility decision, ownership, or run contract fails closed.

The Production runner additionally hard-binds the approved policy version, eligibility checksum, exact 599-Venue identity checksum, count, and Scope version. The current approved successor is `2026-12-03.10.venue-images.v2` with checksum `6f8450aa3325be404e1dcab1d410079fea0a020640e06f61ee998b324070ed87`: its Canonical Venue set is unchanged from Phase A, while 16 Order 344.25 Human-approved Wikidata identities are now included. `--execution-limit=20` restricts every claim and reconciliation query to ordinals 1–20; retry or resume cannot spill into ordinal 21 or later. The continuation run reuses the same immutable Scope and settles only non-terminal rows.

The Phase A checksum above remains historical evidence for the original preflight and is never overwritten. Scope v2 is the separately approved immutable execution contract: 599 Keep Venues, 587 with at least one confirmed QID, 12 without a confirmed QID, and 588 matched QIDs total. The 16 added QIDs are each owned by exactly one Canonical Venue as a `matched` Order 344.25 Human-approved identity; current Eligibility decisions, Human overrides, and Keep membership are unchanged.

### Phase B.2 identity correction

The completed v2 execution Scope remains immutable historical evidence. Its Whitney Museum item used `Q1065207`, which the provider identifies as a Human, because the Order 344.25 acquisition manifest supplied that QID and the bounded creation script copied the Human-approved manifest value into a `matched` row without a fresh provider-entity check. The corrected facility item is `Q639791`; the exact correction is recorded in `data/venue-coverage/venue-identity-corrections.v1.json` and does not rewrite v1/v2 history.

Image discovery no longer treats a saved or `matched` QID as sufficient on its own. Before Commons/Wikipedia calls it rejects direct Human identities and clear Canonical/provider contradictions, requires at least one independent name/alias, official-domain, or location alignment signal, and verifies the immutable Scope QIDs still exactly match live `matched` ownership. The old full-scope v2 runner checksum therefore fails closed after the correction and must not be used to repeat the 599-Venue exploration.

Whitney correction uses an exact-ID, single-transaction repair artifact. It retains the Canonical UUID and official-site field provenance, preserves the incorrect QID and image rows as rejected/inactive audit history, attaches the correct QID source ownership, and writes only up to three `unreviewed / needs_review` Candidate metadata rows. It does not mutate `media_assets`, Storage, Primary, Rights approval, Publication, Eligibility, or protected relations.

Provider failures are classified separately from valid empty results. Transient failures retry with bounded backoff and a maximum of three attempts; permanent or exhausted failures remain reviewable terminal failures. A Venue with at least one valid Candidate may complete as partial success while retaining the provider-failure count. Operational output and persisted errors are allowlisted summaries only: provider response bodies, request headers, environment values, tokens, and raw exception messages are never emitted.

Provider request counts are currently estimates derived from invoked discovery stages. Provider response bytes are not measured and remain `null`; neither value may be reported as a measured metric. Existing Human-reviewed, Rights-approved/rejected, or inactive Candidates are immutable in this phase. Only an active `unreviewed / needs_review` Candidate may receive refreshed provider metadata, while Human-touched rows receive `last_seen_at` only.

## Request budget and rollout proposal

- Candidate limit: 3 / Venue
- Claim size: 20 Venue
- Concurrency: 3
- Attempts: 3 maximum
- Initial remote canary: 20 Keep Venues
- Scale gate: reconcile canary Candidate count, no-candidate vs provider-failure classification, dedupe, Rights state, Primary/Storage zero, and runtime/request metrics before continuing
- Full immutable Scope upper bound: 599 Venue
- Approximate provider request range: minimum 571 Wikidata entity requests; additional Commons/Wikipedia and up to three Commons metadata requests per QID-bearing Venue. Current runtime request counts are explicitly `estimated`; use the canary as an operational estimate and do not describe it as provider-measured telemetry.

## Next Approval Envelope

The next phase should explicitly authorize only:

- applying migration `202612060001` to STG, then Production after STG validation;
- creating the exact immutable Scope whose active-policy count/checksum still match;
- a 20-Venue STG/Production canary followed by bounded continuation inside the same immutable 599-Venue Scope;
- Candidate/source metadata mutation only;
- safe retry/resume/cleanup and read-only reconciliation.

It must continue to forbid Review/Exclude discovery, remote reset/TRUNCATE/reseed, Primary or Rights changes, Storage/media writes, Publication/Publish, credential changes, and Order 344.5 execution.
