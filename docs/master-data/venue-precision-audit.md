# Venue Precision Audit — Phase C.3 Final Correction

Status: Order 344.2 Phase C.3 non-active rollout proposal. Production active policy remains Manifest v2 (`2026-12-01.2`). Manifest v8 is on HOLD pending independent precision validation. No Production or STG mutation is authorized by this document.

## Outcome

Production Supabase `lqinmolonctddovltujy` was audited read-only on 2026-12-01. Phase C.3 corrects the v7 evaluator contract and produces Manifest v8 without changing Production. v3–v7 remain immutable policy-development history.

| Decision | v8 proposal | Active v2 |
| --- | ---: | ---: |
| Keep | 611 | 1,462 |
| Review | 3,736 | 2,814 |
| Exclude | 599 | 670 |

Proposal checksum: `0e9533a2b1fe00a0802cfa0e29e51f23377dd35078ea9749e2c44c144ba4cca6`.

The complete UUID-bearing proposal is stored only in Git-ignored `artifacts/order3442/venue-eligibility-manifest.v8.json`. Public aggregate evidence is in:

- `data/venue-eligibility/venue-eligibility-summary.v7.json`
- `data/venue-eligibility/venue-precision-holdout-plan.v7.json`
- `data/venue-eligibility/venue-precision-audit.v7.json`
- `data/venue-eligibility/venue-eligibility-summary.v8.json`
- `data/venue-eligibility/venue-precision-audit.v8.json`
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

## Corrected frozen v7 holdout

After freezing Manifest v7, the audit selected 150 records from the remaining 276-record frame. Selection is deterministic and without replacement. The previous report incorrectly treated URL reachability as positive semantic adjudication and treated all 334 excluded policy-development records as known correct. In fact, only 40 records in `venue-semantic-review.v4.json` have explicit positive semantic adjudication. Prior sample selection or policy use is not a positive label.

The evaluator now requires the plan, evidence, and adjudication sample-ID sets to match exactly and rejects duplicates, missing IDs, QID mismatch, and stratum mismatch. A reachable URL or generic rationale cannot produce `verified_correct`. An unadjudicated record is explicitly `Uncertain`.

| Evidence outcome | Unweighted count | Weighted population estimate |
| --- | ---: | ---: |
| Verified correct Keep | 3 | 2.06% |
| Verified false Keep | 2 | 1.38% |
| Identity mismatch | 0 | 0.00% |
| Uncertain | 145 | 96.56% |

Only 7/150 records have explicit semantic adjudication; 143 remain unevaluated and are counted as incorrect. The resulting diagnostic weighted estimate is **2.06%** with a 95% interval of **0.47%–3.66%**. This is not an estimate of real-world precision; it is the fail-closed consequence of missing adjudication. The former 97.25% / 98.76% claims are withdrawn. Because the known outcomes also informed v8 corrections, this frozen sample is not an independent v8 holdout. Production precision ≥95% is therefore **not proven**.

Confirmed false Keep cases were 高尾山トリックアート美術館 (official 2026-11-30 closure notice) and 安曇野アートヒルズミュージアム (operator notice records 2020-12-31 closure). 小野忠重版画館 and 蓑虫美術館 remain uncertain because current operation/reopening could not be confirmed. A bounded renovation closure with a stated reopening date, as for 上原美術館, is institutional continuity and is not treated as permanent closure.

## Coverage / false-exclusion benchmark

Precision and coverage are evaluated separately. The v3 benchmark contains 63 official Japanese targets across regions, national/prefectural/municipal/private museums, contemporary art, craft, photography, design, commercial galleries, and nonprofit/independent art spaces.

- Present Canonical: 56
- v7 Keep: 51
- v7 Review despite benchmark eligibility: 5
- v7 Exclude: 0
- Missing: 7
- Missing set: SCAI THE BATHHOUSE, Taka Ishii Gallery, Ota Fine Arts, Gallery Koyanagi, ShugoArts, BankART KAIKO, Art Center Ongoing

The five observed false exclusions were 国立工芸館, 東京都現代美術館, 森美術館, 金沢21世紀美術館, and 地中美術館. Manifest v8 restores all five through a general rule: an exact-QID match to the curated official-facility benchmark with a retained official Evidence URL is eligible for Keep unless a later explicit semantic correction requires Review. The rule is not a five-name allowlist and does not reopen gallery/craft classes generally.

Manifest v8 coverage is 56/56 Keep for benchmark facilities already present in the Canonical set. The seven missing facilities remain separate acquisition scope.

## Geographic evidence

The original v7 classification left 143/150 sample records as `unknown` because P131 locality labels had intentionally not been split into prefecture/city. Phase C.3 maps only unambiguous municipality names and retains generic neighborhood/ward labels as unknown. The diagnostic distribution now has 54/150 unknown. Production addresses and coordinates were not changed. Nationwide representativeness is not claimed.

## Production UUID handling

The current-tree public v7/v8 audit and summary JSON contain no Production `venueId` UUID. UUID-bearing manifests remain Git-ignored. Commit `c461b73` previously introduced UUIDs in the public v7 audit, so Git history still contains those internal identifiers. They are database identifiers, not credentials or authorization tokens. History rewrite and force-push are explicitly out of scope; a separate repository-history decision is required if removal from historical objects is desired.

Exact QID or a unique normalized institutional name is required to attach benchmark eligibility evidence. Domain-only matching is prohibited because government or museum-group domains can host multiple distinct facilities. A benchmark match confirms eligibility evidence for an existing record; it never authorizes identity linking or acquisition.

## Relation and historical safety

The v3 audit dynamically found 24 current Venue foreign keys. The 24th FK, added after the v2 audit, is `venue_eligibility_decisions.venue_id`; the original 23 application/data relations remain present. Missing or malformed FK evidence fails closed.

- Exclude with service-protection relations: 0
- v3 Keep with service-protection relations: 92
- v3 Review with service-protection relations: 28

Review/Exclude is reversible isolation only. No physical delete, archive, unlink, Works rematch, relation rewrite, media operation, publication change, or historical/closed decision is authorized. Historical/closed facility policy remains owned by Order 344.7.

## Rollout judgment and approval envelope proposal

**Rollout judgment: HOLD.** Manifest v8 fixes the five benchmark misses and isolates the two confirmed false Keep plus two operation-unconfirmed facilities. Its exact contract is rollout-ready, but the corrected evaluation does not prove ≥95% independent precision. The active v2 policy must remain unchanged until an independently adjudicated sample passes the gate.

A later approval must be explicit and should include, in one guarded envelope:

1. Independently adjudicate a frozen sample that was not used to tune v8 and require its conservative 95% lower bound to meet the approved gate.
2. Reconfirm exact v8 version, checksum, `4,946` identity set, counts, transition matrix, and current 24+ FK inventory.
3. Apply migration `202612030001` and run the v8 live preflight before any activation.
4. Preserve explicit Human overrides, historical/closed holds, publication, source/provenance, Inventory, media, and all service relations.
5. Use `rollback_venue_eligibility_policy_transition` to restore v2 decisions and activation. Global deactivation is a distinct emergency action, not normal rollback.
6. Separately approve acquisition of the seven Japanese coverage gaps or overseas seed.

Until that approval, Production remains on v2 and future automatic acquisition must not be switched to v3–v7.
