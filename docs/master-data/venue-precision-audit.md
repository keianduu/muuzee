# Venue Precision Audit — Phase C.2 Semantic Validation

Status: Order 344.2 Phase C.2 final non-active proposal. Production active policy remains Manifest v2 (`2026-12-01.2`). No Production or STG mutation is authorized by this document.

## Outcome

Production Supabase `lqinmolonctddovltujy` was audited read-only on 2026-12-01. Phase C.2 replaced keyword adjudication with facility-level identity, relevance, and activity review. The resulting evaluated proposal is Manifest v7; v3–v6 remain immutable policy-development history.

| Decision | v7 proposal | Active v2 | v2 → v7 |
| --- | ---: | ---: | ---: |
| Keep | 610 | 1,462 | 601 Keep→Keep / 9 Review→Keep |
| Review | 3,737 | 2,814 | 860 Keep→Review / 2,730 Review→Review / 147 Exclude→Review |
| Exclude | 599 | 670 | 1 Keep→Exclude / 75 Review→Exclude / 523 Exclude→Exclude |

Proposal checksum: `553dab70a070a53c28c09a73e564bb8bdfa52bf76e51ad957e7c34dd46e210ab`.

The complete UUID-bearing proposal is stored only in Git-ignored `artifacts/order3442/venue-eligibility-manifest.v7.json`. Public aggregate evidence is in:

- `data/venue-eligibility/venue-eligibility-summary.v7.json`
- `data/venue-eligibility/venue-precision-holdout-plan.v7.json`
- `data/venue-eligibility/venue-precision-audit.v7.json`
- `data/venue-eligibility/venue-precision-audit.v3.json`
- `data/venue-eligibility/venue-quality-benchmark.v3.json`
- `data/venue-eligibility/venue-coverage-gaps.v3.json`

Manifest v1 and v2 files are immutable history. The Production activation row, ledger decisions, Canonical records, relations, media, publication, and inventory were not changed.

## Root cause

The active v2 automatic policy treats `Q3329412 (archaeological museum)` and `Q133269026 (treasure hall)` as unconditional art classes and evaluates an art match before non-art or historical risk. Current Keep records also contain mixed direct classes such as restaurant, ryokan, shop, business, theme park, library, and science museum. One art class can therefore mask stronger contradictory evidence.

The v3 proposal:

- removes archaeological museum and treasure hall from automatic Keep;
- sends archaeology/history, treasure/religious, historical/closed, broad museum, biographical museum, manga/anime, architecture, university/corporate museum, and other boundary classes to Review unless independent official art evidence exists;
- sends art + non-art mixed classifications to Review;
- expands clear non-art detection to restaurant, hospitality, retail, and other observed non-art classes;
- fails closed when geographic or relation evidence is missing;
- preserves explicit Human overrides as a separate, evidence-bearing origin;
- never converts a Venue with service-protection relations directly to Exclude.

## 竹葉亭 investigation

Production contains one Canonical `竹葉亭`, QID `Q18337304`. Its source record, Inventory link, matched candidate, and Canonical all refer to the same QID; this is not a cross-Canonical identity mismatch.

The saved Wikidata payload has three direct types: `Q1007870 (art gallery)`, `Q18534542 (restaurant chain)`, and `Q61906224 (Japanese restaurant)`. The first type caused v2 Keep. [竹葉亭公式](https://chikuyoutei.co.jp/) and [東京竹葉亭公式](https://www.chikuyotei.com/index.html) identify the business as an eel/Japanese restaurant. The v3 proposal therefore records `keep → exclude`, `official_non_art_evidence`, with no service-protection relation. Audit/history rows remain preserved; no Production decision or Canonical was changed.

This case demonstrates a Wikidata classification conflict plus policy precedence defect, not an importer identity-match defect. The generic mixed-class rule prevents the correction from depending only on a QID-specific override.

## Current Keep category audit

The 1,462 active v2 Keep records were reclassified by the v3 facility categories:

| Category | Current Keep |
| --- | ---: |
| Art museum | 660 |
| Mixed cultural | 248 |
| Archaeology / history | 156 |
| Craft / design | 121 |
| Gallery | 92 |
| Treasure hall | 79 |
| Historical / closed | 72 |
| Contemporary art | 15 |
| Sculpture | 9 |
| Photography | 7 |
| Religious | 2 |
| Restaurant / commercial | 1 |

The category is a policy triage label, not a claim that every record in that category is correct. Facility-level official evidence remains necessary for Review promotion.

## Geographic scope

### Japan

Japan remains the broad Discovery scope. Core art museum, contemporary art, gallery, photography, sculpture, and art-specific craft/design classes may be automatic Keep only when no contradictory boundary/non-art class exists. Boundary facilities need exact facility evidence for identity, art relevance, and current activity.

### Overseas

Overseas broad Discovery is not part of the MVP. A versioned seed proposal contains 11 internationally significant institutions: Louvre, Musée d'Orsay, MoMA, Metropolitan Museum of Art, British Museum, National Gallery London, Tate Modern, Prado, Uffizi, Rijksmuseum, and Van Gogh Museum. This proposal is not an acquisition request.

Existing overseas holding identity and discovery eligibility are separate. A legitimate Work holding relation must be retained even if the Venue is outside the overseas Discovery seed.

## Semantic evidence review

The original 120-record keyword sample remains historical evidence, not the final estimator. All 48 records that the v3 proposal classified as Keep were re-adjudicated semantically:

| Outcome | Count |
| --- | ---: |
| Verified correct | 40 |
| Verified false | 6 |
| Identity mismatch | 1 |
| Uncertain | 1 |

The prior 27 Uncertain records were therefore resolved to 19 verified correct, 6 verified false, 1 identity mismatch, and 1 genuinely uncertain case. Policy-development cases were used to refine v4–v7 and are explicitly excluded from the final holdout. Keyword presence is only triage; it is never the final label.

## Final independent holdout

After freezing Manifest v7, the audit selected 150 records from the remaining 276 unaudited v7 Keep records. The other 334 v7 Keep survivors had already been reviewed during existing-sample adjudication or v4/v5/v6 policy development and are excluded from random inference. Selection is deterministic, stratified without replacement by facility category, Japanese macro-region, and evidence strength. Seed: `order3442-phase-c2-final-independent-holdout-v7-2026-12-01`.

Every non-empty stratum is represented. Selection probability and sampling weight are retained per record. Evidence review uses exact facility identity, art relevance, and current institutional activity. Stored official URLs, replacement official facility pages, municipality pages, and official collection/exhibition evidence are allowed; keyword-only inference is not.

| Evidence outcome | Unweighted count | Weighted population estimate |
| --- | ---: | ---: |
| Verified correct Keep | 146 | 97.25% |
| Verified false Keep | 2 | 1.38% |
| Identity mismatch | 0 | 0.00% |
| Uncertain | 2 | 1.38% |

Evidence coverage is 100%; conclusive evidence coverage is 98.62%. Uncertain is counted as incorrect in the primary estimate. For the residual 276-record frame, conservative stratum-weighted precision is **97.25%**. Its design-based 95% interval, using stratified sampling variance and finite-population correction, is **95.41%–99.08%**. Combining that residual estimate with the 334 previously adjudicated v7 Keep survivors gives a conservative v7 projection of **98.76%**, with a propagated interval of **97.92%–99.59%**. Both the residual lower bound and combined lower bound meet 95%, but the audit does not guarantee every record.

Confirmed false Keep cases were 高尾山トリックアート美術館 (official 2026-11-30 closure notice) and 安曇野アートヒルズミュージアム (operator notice records 2020-12-31 closure). 小野忠重版画館 and 蓑虫美術館 remain uncertain because current operation/reopening could not be confirmed. A bounded renovation closure with a stated reopening date, as for 上原美術館, is institutional continuity and is not treated as permanent closure.

## Coverage / false-exclusion benchmark

Precision and coverage are evaluated separately. The v3 benchmark contains 63 official Japanese targets across regions, national/prefectural/municipal/private museums, contemporary art, craft, photography, design, commercial galleries, and nonprofit/independent art spaces.

- Present Canonical: 56
- v7 Keep: 51
- v7 Review despite benchmark eligibility: 5
- v7 Exclude: 0
- Missing: 7
- Missing set: SCAI THE BATHHOUSE, Taka Ishii Gallery, Ota Fine Arts, Gallery Koyanagi, ShugoArts, BankART KAIKO, Art Center Ongoing

The five observed false exclusions are 国立工芸館, 東京都現代美術館, 森美術館, 金沢21世紀美術館, and 地中美術館. Their official evidence is already present, but the generic gallery/craft fail-closed rule moved them to Review. This benchmark is intentionally independent of Keep precision and prevents a high-precision result from hiding excessive exclusion.

Exact QID or a unique normalized institutional name is required to attach benchmark eligibility evidence. Domain-only matching is prohibited because government or museum-group domains can host multiple distinct facilities. A benchmark match confirms eligibility evidence for an existing record; it never authorizes identity linking or acquisition.

## Relation and historical safety

The v3 audit dynamically found 24 current Venue foreign keys. The 24th FK, added after the v2 audit, is `venue_eligibility_decisions.venue_id`; the original 23 application/data relations remain present. Missing or malformed FK evidence fails closed.

- Exclude with service-protection relations: 0
- v3 Keep with service-protection relations: 92
- v3 Review with service-protection relations: 28

Review/Exclude is reversible isolation only. No physical delete, archive, unlink, Works rematch, relation rewrite, media operation, publication change, or historical/closed decision is authorized. Historical/closed facility policy remains owned by Order 344.7.

## Rollout judgment and approval envelope proposal

**Rollout judgment: HOLD.** Manifest v7 meets the precision target, but it is not eligible for activation because the independent coverage benchmark detects five known eligible facilities in Review and seven acquisition gaps remain. The active v2 policy must remain unchanged. Manifest v7 is the final evaluated Phase C.2 proposal, not an approved Production policy.

A later approval must be explicit and should include, in one guarded envelope:

1. A versioned refinement that restores the five official-evidence benchmark facilities without reopening generic gallery/craft eligibility, and documents treatment of the two false and two uncertain holdout cases.
2. Exact final policy version, checksum, `4,946` identity set, counts, and transition matrix; v7 must not be silently edited.
3. A forward-only ledger activation artifact; no edit of past migrations or v1/v2 decisions.
4. Dynamic snapshot equality for all current Venue FKs, including the eligibility ledger FK.
5. Preservation of explicit Human overrides, historical/closed holds, publication, source/provenance, Inventory, media, and all service relations.
6. Dry-run, transaction guards, postconditions, idempotency, and rollback by policy deactivation.
7. Separate approval for acquiring any of the seven Japanese coverage gaps or any overseas seed; those gaps are not a reason to weaken identity controls.

Until that approval, Production remains on v2 and future automatic acquisition must not be switched to v3–v7.
