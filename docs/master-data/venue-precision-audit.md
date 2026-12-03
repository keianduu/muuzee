# Venue Precision Audit — Phase C.5 Complete Census

Status: Order 344.2 Phase C.5 completed a facility-level evidence census of every Manifest v8 Keep record and produced immutable Manifest v9. Production active policy remains Manifest v2 (`2026-12-01.2`). Manifest v9 requires Human review before any rollout. No Production or STG mutation is authorized by this document.

## Outcome

Production Supabase `lqinmolonctddovltujy` was audited read-only on 2026-12-01. Phase C.3 corrected the v7 evaluator contract and produced Manifest v8 without changing Production. Phase C.4 froze that exact v8 proposal and completed a new independent verification without changing the proposal or any remote data. v3–v7 remain immutable policy-development history.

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
- `data/venue-eligibility/venue-precision-holdout-plan.v8.json`
- `data/venue-eligibility/venue-development-census.v8.json`
- `data/venue-eligibility/venue-independent-verification.v8.json`
- `data/venue-eligibility/venue-precision-audit.v8.json`
- `data/venue-eligibility/venue-precision-audit.v3.json`
- `data/venue-eligibility/venue-quality-benchmark.v3.json`
- `data/venue-eligibility/venue-coverage-gaps.v3.json`

Manifest v1 and v2 files are immutable history. The Production activation row, ledger decisions, Canonical records, relations, media, publication, and inventory were not changed.

## Phase C.5 complete facility census

Manifest v8 was kept immutable. Phase C.5 evaluated all `611` v8 Keep records using explicit facility identity, art-facility relevance, and current-operation evidence. It reused the valid `150`-record independent review, revalidated the `58` policy-development/coverage records, and researched the remaining `403` records. A reachable URL, matching name, Wikidata class, or generic institution description alone was never accepted as positive evidence.

| Facility-level outcome | Count |
| --- | ---: |
| Verified correct | 570 |
| Verified false | 20 |
| Identity mismatch | 0 |
| Uncertain | 21 |
| Total | 611 |

Manifest v9 is policy `2026-12-03.9-proposal`, checksum `e3d3f2da37e93288e9e335eddae0d51bcd63b0a84c81a813e3656a312ad501f5`, with `570 Keep + 3,777 Review + 599 Exclude = 4,946`. The `41` false or uncertain v8 Keep records move only to reversible Review; this proposal introduces no new Exclude decision. The full UUID-bearing manifest remains Git-ignored. The public census and aggregate evidence are:

- `data/venue-eligibility/venue-complete-census.v9.json`
- `data/venue-eligibility/venue-eligibility-summary.v9.json`
- `data/venue-eligibility/venue-precision-audit.v9.json`

The final Keep evidence coverage is `570 / 570 = 100%` under the complete-census method. This is not a statistical guarantee of permanent real-world correctness: operations can change, first-party evidence can become stale or incorrect, and identity can drift. The Phase C.4 independent result of `94.00%` with conservative 95% Wilson interval `88.99%–96.81%` remains historical evidence of the pre-correction v8 proposal and is not rewritten as a v9 holdout.

The generic successor guard sends umbrella/non-facility identities, tourism attractions or other ineligible facilities, permanent closures, ended activities, unresolved identities, and unconfirmed current operation to Review. A bounded temporary closure can remain Keep only with confirmed identity/relevance and explicit continuity evidence. Existing Human overrides remain higher priority.

Coverage and safety remain separate gates: all `56` benchmark facilities present in Canonical remain Keep, the `7` missing facilities remain acquisition gaps, and the `11` overseas institutions remain a separate seed proposal. The manifest preserves the dynamic `24` Venue foreign keys (`23` protected application/data relations plus the eligibility-ledger FK), excludes no protected relation, and makes no Canonical, relation, source, provenance, media, publication, or Inventory mutation.

Migration `202612030001_venue_eligibility_policy_transition.sql` and the v9 runner were reviewed as rollout/rollback artifacts only. The runner guards the exact Production target, policy, checksum, partition, identity set, dynamic FK inventory, previous v2 policy, and explicit `--apply`; normal rollback uses `rollback_venue_eligibility_policy_transition` to restore v2. Neither migration nor runner was executed remotely in Phase C.5.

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

## Phase C.4 independent verification

Manifest v8 was frozen at policy version `2026-12-03.8-proposal`, checksum `0e9533a2b1fe00a0802cfa0e29e51f23377dd35078ea9749e2c44c144ba4cca6`, and 611 Keep decisions before sampling. The 58 Keep cases that had informed policy development or the official coverage correction were removed from the independent sampling frame and retained as a separately evidenced census domain. A deterministic simple random sample without replacement selected 150 of the remaining 553 Keep records with equal inclusion probability `150 / 553`. The random seed and complete sample-ID contract are recorded in the public holdout plan; UUID-bearing source records remain in the ignored private packet.

A final read-only Production check on 2026-12-03 confirmed 4,946 Canonical Venue records, 4,946 current eligibility decisions, zero current Human overrides, active policy v2 with its unchanged checksum and 1,462 / 2,814 / 670 expected Keep / Review / Exclude counts, and 24 Venue foreign keys (23 protected application/data relations plus the eligibility ledger FK).

Every selected facility received facility-level identity, relevance, and current-activity review. A reachable URL or generic description was not accepted as positive evidence. Uncertain results count as incorrect for the gate.

| Outcome | Count |
| --- | ---: |
| Verified correct | 141 |
| Verified false Keep | 4 |
| Identity mismatch | 0 |
| Uncertain | 5 |

The independent point estimate is **94.00%**. The conservative two-sided 95% Wilson interval is **88.99%–96.81%**. It intentionally omits the finite-population correction, making it conservative for this fixed-size sample without replacement. Projecting the separately evidenced 58-record development census and the independent frame produces a full-v8 point estimate of **94.57%** with a conservative **90.04%–97.11%** interval. Development cases are not counted as independent holdout observations.

Confirmed false Keep records:

- `Q11337011` ベネッセアートサイト直島 — an umbrella brand spanning multiple facilities rather than one Canonical Venue.
- `Q24868410` 熱海トリックアート迷宮館 — an interactive tourism attraction outside the normal museum scope.
- `Q11273192` とちぎ蔵の街美術館 — officially closed on 2021-03-31.
- `Q1053582` CCGA現代グラフィックアートセンター — exhibition and education activity officially ended on 2022-12-18.

Five facilities remain uncertain because current operation or a bounded reopening could not be established from sufficient first-party evidence: ホキ美術館, 清里フォトアートミュージアム, 茂原市立美術館・郷土資料館, 風の沢ミュージアム, and 俵美術館. They are not treated as correct.

The common failure modes are therefore broader than a single QID exception: umbrella/non-facility identity, attraction-like edge cases, permanent closure/activity termination, and an unbounded or unverified current-operation state. A minimal future proposal should route those generic conditions to Review. Because this sample disclosed those conditions, it cannot be reused as an independent validation sample after any v9 adjustment.

The independent lower bound does not meet 95%, the projected full-population lower bound does not meet 95%, and four clear false Keep records remain. The 56/56 present-facility coverage benchmark and relation-safety checks pass, but they do not override the precision failure.

## Rollout judgment and approval envelope proposal

**Rollout judgment: HOLD.** Manifest v8 does not satisfy the approved independent precision gate and is not a final rollout candidate. The active v2 policy must remain unchanged. Phase C.4 made no STG or Production mutation, did not apply the rollout migration, did not activate the eligibility ledger, and did not alter the frozen v8 proposal.

A later approval must be explicit and should include, in one guarded envelope:

1. Create a minimal immutable successor proposal that routes the observed generic false/uncertain conditions to Review without editing v8 or retroactively relabeling this sample.
2. Freeze that successor and validate it with a newly selected independent sample; require its conservative 95% lower bound to meet the approved gate.
3. Reconfirm the exact proposal version, checksum, `4,946` identity set, counts, transition matrix, and current 24+ FK inventory.
4. Apply migration `202612030001` and run the corresponding live preflight only after a proposal passes the gate.
5. Preserve explicit Human overrides, historical/closed holds, publication, source/provenance, Inventory, media, and all service relations.
6. Use `rollback_venue_eligibility_policy_transition` to restore v2 decisions and activation. Global deactivation is a distinct emergency action, not normal rollback.
7. Separately approve acquisition of the seven Japanese coverage gaps or overseas seed.

Until that approval, Production remains on v2 and future automatic acquisition must not be switched to v3–v7.

## Phase D.2 bounded correction and final acceptance

Phase D's deterministic 20-record spot check is retained; no replacement sample was drawn. Nineteen records reused their completed facility-level recheck without a newly discovered defect. `Q48750098` / FAN美術館 failed current-operation verification: the former official domain serves unrelated content, independent current museum references report an indefinite hiatus since 2023-09-10, and no reliable reopening evidence was found. The facility remains a legitimate art-museum identity, so the correction is Keep to reversible Review with reason `current_operation_unconfirmed`, not Exclude or deletion.

Manifest v9 is not edited. Immutable successor `2026-12-03.10` contains the same 4,946 Canonical identities and changes exactly one decision:

| Decision | v10 | v9 | Delta |
| --- | ---: | ---: | ---: |
| Keep | 569 | 570 | -1 |
| Review | 3,778 | 3,777 | +1 |
| Exclude | 599 | 599 | 0 |

Checksum: `a2ccf2b315504a0ca392ea142eebb2124f8ced100aa835eae49ab3b6bd31083a`.

The complete 611-record evidence census remains the practical initial-selection acceptance method. Every retained Keep has dated facility-level Evidence, the present benchmark remains 56/56 Keep, Exclude with service-protection relations remains zero, and the correction is within the approved 1-of-10 Keep-to-Review envelope. This is not a statistical claim that real-world precision is 100% or that a 95% confidence lower bound was achieved. Current operation and source ownership can change and remain continuous quality risks.
