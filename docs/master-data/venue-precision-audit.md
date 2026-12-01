# Venue Precision Audit — Manifest v3 Proposal

Status: Order 344.2 Phase C.1 proposal. Production active policy remains Manifest v2 (`2026-12-01.2`). No Production or STG mutation is authorized by this document.

## Outcome

Production Supabase `lqinmolonctddovltujy` was audited read-only on 2026-12-01. All 4,946 Canonical Venue records are partitioned once by the v3 proposal.

| Decision | v3 proposal | Active v2 | Transition from v2 Keep |
| --- | ---: | ---: | ---: |
| Keep | 866 | 1,462 | 855 remain Keep |
| Review | 3,481 | 2,814 | 606 Keep → Review |
| Exclude | 599 | 670 | 1 Keep → Exclude |

Proposal checksum: `3768b57162574d9e8fd960dcf726b610e3427f7b6a7ea6dd86dd5d47bb441f5d`.

The complete UUID-bearing proposal is stored only in Git-ignored `artifacts/order3442/venue-eligibility-manifest.v3.json`. Public aggregate evidence is in:

- `data/venue-eligibility/venue-eligibility-summary.v3.json`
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

## Independent holdout audit

The audit uses a deterministic, stratified 120-record sample from active v2 Keep. Policy-development examples, including 竹葉亭, are excluded from the holdout. The strata cover facility category and risk; selection is SHA-256 ordered with seed `order3442-phase-c1-independent-holdout-2026-12-01`.

Each selected record attempts one bounded request to its stored official URL. Page bodies are not persisted. Only HTTP status and allowlisted art/non-art signals are retained. Missing URL, unavailable/timeout/HTTP error, or conflicting/insufficient page evidence is `Uncertain`; Uncertain is conservatively counted as incorrect rather than discarded.

| Evidence outcome | Count |
| --- | ---: |
| Official page checked | 82 |
| Official URL missing | 25 |
| HTTP error | 6 |
| Unavailable | 6 |
| Timeout | 1 |
| Eligible signal | 39 |
| Ineligible signal | 8 |
| Uncertain | 73 |
| Identity mismatch detected | 0 |

Eight clear active-v2 False Keep examples were found in the sample: five archaeology/history facilities and three temple/shrine treasure halls. No clear v3 Keep False Keep was found in the sampled evidence, but 27 of the 48 sampled v3 Keep records remain Uncertain.

Conservative stratified estimates are:

- active v2 Keep: `0.3965`, approximate 95% interval `0.2928–0.5002`;
- v3 Keep: `0.4820`, approximate 95% interval `0.3204–0.6435`.

These deliberately conservative estimates are dominated by unresolved official evidence. They do **not** demonstrate the 95% MVP precision target. The result supports the direction of v3 but does not authorize rollout. Before activation, a Human must adjudicate the v3 Keep Uncertain holdout and either reach a defensible weighted estimate at or above 95%, or revise the policy and regenerate the proposal. The public audit artifact records the methodology and limitations; it is not a guarantee for every Canonical.

## Coverage benchmark

Precision and coverage are evaluated separately. The v3 benchmark contains 63 official Japanese targets across regions, national/prefectural/municipal/private museums, contemporary art, craft, photography, design, commercial galleries, and nonprofit/independent art spaces.

- Present Canonical: 56
- Official-evidence Keep proposal: 56
- Missing: 7
- Missing set: SCAI THE BATHHOUSE, Taka Ishii Gallery, Ota Fine Arts, Gallery Koyanagi, ShugoArts, BankART KAIKO, Art Center Ongoing

Exact QID or a unique normalized institutional name is required to attach benchmark eligibility evidence. Domain-only matching is prohibited because government or museum-group domains can host multiple distinct facilities. A benchmark match confirms eligibility evidence for an existing record; it never authorizes identity linking or acquisition.

## Relation and historical safety

The v3 audit dynamically found 24 current Venue foreign keys. The 24th FK, added after the v2 audit, is `venue_eligibility_decisions.venue_id`; the original 23 application/data relations remain present. Missing or malformed FK evidence fails closed.

- Exclude with service-protection relations: 0
- v3 Keep with service-protection relations: 92
- v3 Review with service-protection relations: 28

Review/Exclude is reversible isolation only. No physical delete, archive, unlink, Works rematch, relation rewrite, media operation, publication change, or historical/closed decision is authorized. Historical/closed facility policy remains owned by Order 344.7.

## Rollout approval envelope proposal

A later approval must be explicit and should include, in one guarded envelope:

1. Human adjudication of v3 Keep Uncertain holdout and a precision result that meets the approved threshold, or a documented policy revision.
2. Exact v3 policy version, checksum, `4,946` identity set, counts, and transition matrix.
3. A forward-only ledger activation artifact; no edit of past migrations or v1/v2 decisions.
4. Dynamic snapshot equality for all current Venue FKs, including the eligibility ledger FK.
5. Preservation of explicit Human overrides, historical/closed holds, publication, source/provenance, Inventory, media, and all service relations.
6. Dry-run, transaction guards, postconditions, idempotency, and rollback by policy deactivation.
7. Separate approval for acquiring any of the seven Japanese coverage gaps or any overseas seed.

Until that approval, Production remains on v2 and future automatic acquisition must not be switched to the v3 proposal.
