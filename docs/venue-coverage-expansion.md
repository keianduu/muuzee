# Venue Coverage Expansion

## Phase A boundary

Order 344.25 Phase A is a read-only coverage audit and acquisition proposal. It does not create a Venue, change the active eligibility policy, resolve a Work candidate, or mutate STG/Production data.

Production baseline observed on 2026-12-03:

- Project: `lqinmolonctddovltujy`
- Active eligibility policy: `2026-12-03.10`
- Active checksum: `a2ccf2b315504a0ca392ea142eebb2124f8ced100aa835eae49ab3b6bd31083a`
- Physical Venue: 4,946
- Keep / Review / Exclude: 569 / 3,778 / 599

The existing Keep set is Japan-only. It contains 517 `art_museum`, 18 `contemporary_art`, and 6 `gallery` records, so gallery/art-space and overseas coverage are materially underrepresented even though the domestic museum base is substantial.

## Trusted-source coverage

The audit uses bounded, art-specific sources rather than broad Wikidata subclass discovery:

- [Art Platform Japan museum list](https://artplatform.go.jp/ja/museums): 223 cooperating institutions. Exact normalized-name reconciliation found 137 Keep, 57 Review, and 29 absent records. This is a coverage signal only; name equality never authorizes a link.
- [Japanese Council of Art Museums](https://www.zenbi.jp/link.php): the official organization reports 425 member museums. The provider blocked bounded automated list retrieval, so this phase records the denominator without inventing a match rate.
- [Art Platform Japan gallery research](https://artplatform.go.jp/ja/about): used to establish gallery identity/history together with each operator's current official site.
- [ART FAIR TOKYO exhibitors](https://www.artfairtokyo.com/exhibitors): used as a discovery signal, not as sole eligibility evidence.
- Current official facility pages: required for address, activity, and facility-level identity adjudication.

The seven previously known domestic gaps were rechecked. Four are ready as future Draft acquisition proposals (`SCAI THE BATHHOUSE`, `Gallery Koyanagi`, `ShugoArts`, `Art Center Ongoing`); Taka Ishii Gallery and Ota Fine Arts require branch selection; BankART KAIKO is not proposed because its operator records that the facility ended activity in March 2025.

The overseas proposal retains the original 11-museum seed and adds nine facility-level candidates across Europe, North America, and Asia. Multi-site organizations such as the Met, Uffizi, MMCA, and National Palace Museum remain branch-aware rather than being collapsed into umbrella Venue records.

## Proposed manifest

- Version: `2026-12-03.1-proposal`
- Checksum: `c10441fdafcc343f75a5e7b72c757fe9a7e3006037138530824d09756a2981f3`
- Candidate records: 37 (domestic 17 / overseas 20)
- Future Draft acquisition proposals: 23
- Review before acquisition: 7
- Existing Keep/Review reconciliation: 5
- Historical or non-facility no-acquisition decisions: 2

Tracked artifacts:

- `data/venue-coverage/venue-expansion-candidates.v1.json`: reviewed evidence input
- `data/venue-coverage/venue-acquisition-manifest.v1.json`: immutable, checksummed proposal
- `data/venue-coverage/venue-acquisition-summary.v1.json`: source/region/action KPI

Production Venue UUID reconciliation is written only to the Git-ignored `artifacts/order34425/production-reconciliation.v1.json`. The tracked manifest uses public source identities and contains no Production UUID.

## Work-candidate relationship

Production read-only inspection found 98 unresolved Work candidates across nine source Venue labels. The proposal accounts for all 98 without mutation:

- 64 candidates point to three absent APJ museums and can benefit directly after a future guarded Venue acquisition.
- Existing Keep records already cover Kyoto, Saku, and Niigata Modern Museum labels.
- Existing Review records cover Kodaira Hirakushi Denchu Art Museum and Niigata Bandaijima Museum.
- The combined Niigata label refers to two distinct facilities and must not be auto-linked.
- `松戸市教育委員会` is an organization, not a facility-level Venue.
- Contemporary Sculpture Museum needs current-operation evidence before acquisition.

No Work candidate was matched, adopted, or updated in Phase A.

## Acquisition safety

The existing eligibility runtime boundary remains sufficient and unchanged:

- `create_venue_with_eligibility` provides atomic classified creation.
- `venue_eligibility_gate` treats an unclassified source as Review.
- `filter_venue_resolution_ids` exposes only current Keep records to automatic resolution.
- Direct Venue mutation remains blocked while eligibility isolation is active.

Any future rollout must add an exact approved manifest/checksum boundary, resolve multi-branch identities, preserve existing relations and provenance, and keep new Canonical records Draft. This Phase does not approve that rollout.

## Phase B execution manifest

Phase B converts the immutable 37-record proposal into a bounded execution manifest without reopening Discovery:

- Version: `2026-12-03.2-execution`
- Checksum: `d70ad36e62f8ecabfac852ddd70b96fbe0637b5c7ef8a5104887a2dba78bac78`
- New Draft acquisition: 28
- Existing Review → Keep: 2
- Existing Keep reuse: 4
- Deferred / ambiguous: 1
- No acquisition: 2

The execution boundary is additive and demand-driven. New facilities are added only when a product or operator need identifies a concrete coverage gap and current facility-level evidence is available. Muuzee does not use a recurring broad crawl to keep expanding the Venue denominator, and it does not treat source membership, normalized-name equality, or an umbrella organization as authorization to create or link a Canonical Venue. Production preflight found that the Phase A reconciliation had missed the existing Keep `Tamashin Art Museum`; its exact official URL established the same facility, so Phase B reclassified it from New Draft to Existing Keep reuse instead of creating a duplicate.

New records use `create_venue_with_eligibility`, start as Draft, and receive a Keep ledger decision under the active v10 policy. Official Website source records and field provenance are settled idempotently after the atomic Canonical/eligibility commit. The runner is fixed to the exact Production/STG project identities, exact manifest checksum, exact active v10 policy, and bounded 30-record mutation window. Existing Human override and protected Venue relations fail closed on drift. Partial failure resumes from checksum-bound ledger/source events instead of deleting or rebuilding records.

The Production postcondition for this manifest is 4,974 physical Venues with `599 Keep / 3,776 Review / 599 Exclude`. This changes only the eligibility ledger and the 28 approved new Draft Venue/source/provenance identities. It does not publish a Venue, obtain images, mutate Works, adopt Work candidates, replace the active eligibility policy, or restore Exclude records.

The 98 unresolved Work candidates remain a read-only downstream handoff. Venue coverage can make facility identities available, but Work matching/adoption remains owned by the Work workflow and must independently pass its identity policy.

Future Venue additions use a new immutable successor manifest for the newly evidenced gap. Order 344.26 is a future operating boundary, not authorization for continuous discovery or automatic acquisition.

## Admin icon correction

The Admin repository/count mapping was correct: `work_count` is derived from Work relations and is not an image-candidate count. The confusion came from the Works glyph using a landscape-image symbol. The shared relation-count component now uses an artwork palette glyph while preserving number, order, tooltip, and accessible label semantics.
