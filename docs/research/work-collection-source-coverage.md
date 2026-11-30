# Work / Collection Source Coverage

Status: Draft research. Revalidated 2026-11-30 for Order 344 Phase A.2.

## Phase B.1 implementation and capacity update (2026-11-30)

The initial executable contract is now implemented locally as an immutable APJ-only scope: 687 processed Canonical Artists with a reviewed exact APJ Artist ID, cap 5, maximum 3,435 Candidate attempts, and closed rank windows. `work_acquisition_inventory` adds per-Artist lease/retry/resume state; the worker is CLI-authenticated and finite rather than a hosted synchronous full run. APJ exact `artistID` is mandatory on this path. Name fallback and ToMuCo are excluded.

The Source-order result is collection coverage, not representative evidence. Every imported Work remains Draft with representative state unknown. No image discovery, rights decision, Presentation inference, representative selection, or Publish occurs in this path.

The exact Production read-only baseline is 528,627,379 database bytes, including 12,787 Source records, 4,548 Artists, 4,946 Venues, and zero Works/Candidates/Work relations/running Work imports. Relevant current total relation sizes were approximately 380.0 MB for `source_records`, 4.3 MB for `venues`, and 2.3 MB for `artists`; empty Work tables currently occupy only their initial indexes. The approved Production plan is Pro. Supabase's current [official disk documentation](https://supabase.com/docs/guides/platform/manage-your-usage/disk-size) lists 8 GB included gp3 disk and paid-plan autoscaling, so the measured database occupies about 6.2% of included disk before WAL/system overhead.

The earlier APJ sample projects roughly 1,800–3,100 Candidate and 1,700–3,000 Core-eligible Draft Works. A deliberately conservative planning allowance of 250 MB for raw/source payload, Candidate, Canonical, relations, provenance, Inventory, and indexes keeps the expected database under about 0.8 GB. This estimate is not a guarantee; rank 1–50 must measure actual bytes/record and index growth before the remaining scope is approved to continue.

## Phase A.2 representative-selection review (2026-11-30)

### Decision boundary

Human direction is to hold comparatively many text-only Works while selecting a useful representative set rather than attempting a worldwide exhaustive catalog. Two concepts must stay separate:

- **Master coverage**: which Work identities Muuzee can safely create with exact Artist and Holding evidence.
- **Representative display**: which of those Works are intentionally selected for Artist / Venue presentation.

The current cap of 5 remains the executable Production-readiness boundary from Phase A. It is not a permanent global product limit. This review does **not** approve a larger cap, a new Source, a foreign Venue, or a Production run. `50,000` and `100,000` are comparison points only.

Representative evidence is classified as follows:

1. `source_curated`: an official Source explicitly marks or publishes a Work as a highlight / must-see / essential.
2. `exhibition_evidence`: attributable exhibition or display evidence, distinct from collection ownership.
3. `human_selected`: a Muuzee operator selects the Work with an auditable reason.
4. `unknown`: collection evidence exists, but no representative claim is supported.

Result order, image availability, year completeness, a famous holding institution, or collection ownership alone never become representative evidence.

### Quantity comparison

Manifest v4 has 4,715 Artists: `must_have` 1,752, `exhibition` 1,639, and `discovery` 1,324. Uniform caps are theoretical maxima and ignore Source coverage, cross-Source duplication, Core 3/3 failures, and review isolation.

| Cap | Uniform theoretical maximum |
| ---: | ---: |
| 5 | 23,575 |
| 10 | 47,150 |
| 20 | 94,300 |
| 30 | 141,450 |
| 50 | 235,750 |

Existing Manifest collection evidence gives the following gross, non-deduplicated planning values. These are collection-evidence counts, not representative counts.

| Source | Artists | Documented objects | cap 5 | cap 10 | cap 20 | cap 30 | cap 50 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Met Open Access | 3,013 | 145,811 | 13,122 | 23,324 | 35,017 | 42,875 | 55,788 |
| NGA Open Data | 1,956 | 89,653 | 8,063 | 13,977 | 21,899 | 27,236 | 35,012 |
| Tate Collection | 983 | 56,599 | 3,496 | 5,627 | 8,084 | 9,636 | 11,685 |
| Gross total | — | 292,063 | 24,681 | 42,928 | 65,000 | 79,747 | 102,485 |

Category-based comparison is more controllable than one global cap, but is still unapproved:

| Scenario | Must-have | Exhibition | Discovery | Theoretical maximum |
| --- | ---: | ---: | ---: | ---: |
| lower expansion reference | 20 | 10 | 5 | 58,050 |
| upper expansion reference | 30 | 20 | 10 | 98,580 |

The bounded APJ live sample parsed at most 50 candidates from each of 12 exact Artist-ID responses. Ten Artists had results. Counts were cap 5 = 48, cap 10 = 91, cap 20 = 161, cap 30 = 215, cap 50 = 296. Two Artists returned zero. Four responses reached the parser ceiling of 50, so 296 is a bounded lower limit rather than full collection cardinality. All 12 HTTP requests succeeded; response volume was 3,291,051 bytes and latency p50 / p95 was 949 / 2,504 ms. ToMuCo remained HTTP 403 and was not bypassed.

### Source and representative-evidence matrix

| Source | Exact identity / ownership contract | Representative evidence | Terms / bulk / update boundary | Assessment |
| --- | --- | --- | --- | --- |
| [APJ SHŪZŌ](https://artplatform.go.jp/about/user-guide) | exact APJ `artistID`; Work detail/source catalog identity; holding institution is explicit | no representative flag in collection search; collection and exhibition-history fields are evidence only | NCAR aggregates museum-provided catalog data and records source/update; current adapter uses bounded HTML requests | approved current source; keep result order non-representative |
| [ToMuCo API v2](https://museumcollection.tokyo/developer/) | ToMuCo Work ID plus holding collection/organization and source accession number | no representative flag in standard JSON-LD; special content is not an automatic bulk ranking | all metadata is open data; API supports museum filter, limit 0–1,000, offset, JSON-LD and IIIF; current runtime probe is 403 | approved but unavailable from current runtime; do not bypass |
| [Met Collection API / Open Access](https://metmuseum.github.io/) | `objectID`, constituent identity and repository metadata | `isHighlight=true` is explicit: the Met documents highlights as selected permanent-collection Works | Open Access CSV is preferred for full enumeration; metadata is CC0, images/third-party rights remain separate; v1.1 search is paginated and limited to first 10,000 matches | strongest machine-readable representative evidence; new Source approval and Holding decision required |
| [MoMA Collection](https://github.com/MuseumofModernArt/collection) | `ObjectID` and `ConstituentID`; collection dataset holds accessioned objects | official [Collection Highlights](https://press.moma.org/exhibition/collection-highlights/) is curated evidence, but the bulk dataset has no equivalent representative flag and includes records not curator-approved | 160,699-record research dataset, CC0, images excluded, regular refresh requested, attribution requested | use bulk snapshot for identity only; a separately checksummed highlight membership would be needed |
| [NGA Open Data](https://github.com/NationalGalleryOfArt/opendata) | core `objectID` and `constituentID` with relational CSVs | official [Must-Sees](https://www.nga.gov/visit/must-sees) is curated evidence, but the bulk dataset has no highlight field | 130,000+ records, CC0 metadata, usually daily update, images excluded / separately governed | strong bulk identity source; representative membership must be a separate official-page snapshot |
| [AIC API](https://api.artic.edu/docs/) | numeric artwork ID, artist/creator relations and collection record | `is_boosted` / essentials search boosting is source-curated discovery evidence, but is not automatically equivalent to a permanent Muuzee representative decision | API 60 requests/min anonymously; weekly JSON dumps recommended for >10,000; metadata CC0 except description CC BY 4.0; images separate | promising source-curated signal; field-level terms and exact Artist/Holding mapping required |
| [Tate Collection](https://github.com/tategallery/collection) | artwork/accession identity and Tate artist ID | no verified representative flag in the open metadata reviewed | metadata CC0, attribution requested, metadata may change daily; snapshot repository available | bulk identity candidate only until an official curated membership is mapped |

No new Source is adopted by this review. Full snapshots should be downloaded once, checksummed, and reused for filtering / candidate generation; per-object APIs are reserved for bounded verification and incremental refresh. This avoids tens of thousands of provider requests and preserves a reproducible input.

### Foreign Holding Venue identity

The current Production Venue Master is Japan-only, so a foreign collection cannot satisfy Core 3/3 until holding identity is approved. Official evidence shows that the providers do not share one simple facility shape:

- The Met operates Fifth Avenue and [The Met Cloisters](https://www.metmuseum.org/plan-your-visit/met-cloisters) as distinct visitor locations.
- [MoMA operates Midtown and MoMA PS1](https://www.moma.org/visit/?location=ps1); its [mission statement](https://www.moma.org/about/mission-statement) says PS1 retains artistic and corporate independence within the affiliation.
- [NGA describes one campus](https://www.nga.gov/about-us/our-campus) containing West Building, East Building, and Sculpture Garden.
- AIC's [official visitor map](https://www.artic.edu/files/7cf5b966-dbf2-4b7c-b444-836806306f64/VisitorGuide_Fall2025_Winter2026.pdf) shows Michigan Avenue and Modern Wing entrances connected within one museum.
- [Tate describes a family of four galleries](https://privateevents.tate.org.uk/venues/): Tate Britain, Tate Modern, Tate Liverpool, and Tate St Ives.

| Option | Model | Benefit | Risk / conclusion |
| --- | --- | --- | --- |
| A | one Canonical Venue per provider organization | simplest import and ownership link | wrongly collapses branch/facility identity for Met/Tate and can misstate where a Work belongs |
| B | one Canonical Venue per physical gallery/campus | aligns with visitor-facing Venue semantics | many bulk records identify only collection owner, not exact branch; those rows must remain unresolved |
| C | collection-owner organization plus related physical Venue(s) | preserves ownership and visitor location separately | semantically strongest, but requires a new organization/facility relation decision and schema/product scope |

Recommendation: keep Core 3/3 strict and create no foreign Venue now. A future approval should choose C if organization ownership must be represented; otherwise choose B and auto-apply only records whose Source explicitly identifies the facility. Never infer a branch from provider name.

### Identity-safety review

`202611300002_work_identity_safety.sql` correctly prioritizes exact `(data_source_id, external_id)` and checks every explicit title, Artist relation, Holding relation, and year range. Manual provenance remains untouched and adoption is idempotent. Review found one concurrent edge: two different Sources have independent source-record locks and could simultaneously see no supporting Work, then create duplicates.

The migration now acquires transaction advisory locks for each normalized `Artist UUID + Holding Venue UUID + explicit title` tuple before supporting-identity lookup. Year is intentionally excluded from the lock key so an unknown-year Candidate and an explicit-year Candidate cannot race past the ambiguity guard. A LOCAL two-session fixture proved two different Sources settle to one Work and two imported Candidates (`distinct_work=1`, `work_rows=1`). Existing title/year ambiguity behavior remains unchanged.

A LOCAL indexed query benchmark used 5,000 Artists, 100 Venues and the same normalized-title join shape. Supporting-identity execution was 0.540 ms at 50,000 Works and 0.804 ms at 100,000 Works. This is synthetic evidence, not a Production SLA; per-Artist skew and relation multiplicity must be rechecked in a future canary.

### Text-data storage estimate

A LOCAL temporary-table sample modeled one Work, one Candidate, one Source record with a 512-byte raw payload, one Artist relation, one Holding relation, and four current field-provenance rows. Indexes are included. It measured 45,981,696 bytes for 10,000 Works, or 4,598 bytes / Work. Image binaries and full provider snapshots are excluded.

| Works | Estimated DB text/index footprint |
| ---: | ---: |
| 5,000 | 23.0 MB |
| 10,000 | 46.0 MB |
| 30,000 | 137.9 MB |
| 50,000 | 229.9 MB |
| 100,000 | 459.8 MB |

This linear estimate includes Canonical, Candidate, Source, two relation rows, provenance and indexes. Actual raw payloads, multiple Artists/Holdings, history rows, JSONB compression and index bloat can materially change it. Initial bulk Sources should use one checksummed snapshot per Source rather than 50,000–100,000 object requests. Incremental refresh should use provider update markers or a new snapshot diff. Snapshot artifact size, egress and retention are separate from the database estimate and require measurement before adoption.

### Rollout alternatives

**Option 1 — APJ-only conservative acquisition.** Keep exact 687 APJ Artists, cap 5, immutable scope, 50-Artist canary, then bounded Production resume. Expected scale remains roughly 1,800–3,100 Candidate from Phase A. Lowest identity / Venue / provider risk, but narrow Master coverage and no explicit representative signal.

**Option 2 — source-extensible tiered acquisition.** Add approved official bulk snapshots, keep an immutable Source+snapshot+Artist scope, and compare category limits such as 20/10/5 (58,050 theoretical). Store all safe Master coverage as Draft; derive representative display only from source-curated, exhibition, or human-selected evidence. Better coverage and fewer API calls, but requires Source Policy, foreign Holding identity, license-per-field and cross-Source canary decisions.

**Option 3 — curated-first hybrid.** Import only official highlight / must-see / boosted memberships first, then fill uncovered Artists with the conservative cap-5 collection path. Best alignment with representative display, but official curated membership is uneven across Sources and must not be interpreted as a complete Master scope.

Recommendation for the next approval: retain Option 1 as the first Production-safe acquisition; develop Option 3 as a separate representative-display layer; prepare Option 2 only after Source and foreign Venue decisions. STG should be limited to migration/function verification and a small exact-scope canary, while the real immutable inventory and resumable worker remain Production-first after approval.

### Proposed next approval envelope

1. Approve merging the concurrency guard and apply the same forward migration to STG before any acquisition.
2. Approve a checksummed APJ-only Work scope for the exact 687 Artist/APJ-ID pairs, cap 5, with 50-Artist STG canary and out-of-scope claim = 0.
3. Keep Met / MoMA / NGA / AIC / Tate at read-only snapshot design status; do not create foreign Venues.
4. Create a separate decision for collection-owner organization vs physical Venue identity before any foreign Holding auto-apply.
5. Define representative membership independently from Work Master coverage and require an explicit evidence type for every representative selection.
6. Defer cap expansion until APJ Production results provide duplicate/review/storage measurements; compare those results against the 5/10/20/30/50 tables above.

Human decisions still required: initial APJ Production acquisition approval; whether to model foreign collection owners; which new official Sources to adopt; whether source-curated highlights can directly enter representative display or only a review queue; and any cap/category expansion.

## Phase A conclusion (2026-11-30)

Productionの現行Venue Masterは4,946件すべて日本国内であり、Artistは4,548件、Work / Work Candidate / Work relationは0件である。Artistの`effective_priority_tier`は全件NULLなので、Tier Aだけを読む現行Targeted ImportをそのままProductionへ接続しても対象は0件になる。

初回Production acquisitionは、既存承認済みSourceのうちexact APJ Artist IDを持つ現行Canonical Artist 687件を固定scopeとし、SHŪZŌから1 Artist最大5 Candidateを取得する段階実行を推奨する。Met / NGA / Tate / AIC / MoMAは作品metadata Source候補として有力だが、主なHolding Venueが現行の日本Venue Masterに存在せずCore 3/3を成立させられない。新規Source採用と海外Venue scopeを別々にHuman approvalするまで、Production auto apply対象には含めない。

### Current Production scope

| Metric | Result |
| --- | ---: |
| Canonical Artists | 4,548 |
| Manifest v4-linked Artists | 4,548 |
| Exact APJ Artist ID | 687 |
| Exact AIC Artist ID | 351 |
| Exact Met constituent ID | 2,734 |
| Exact NGA constituent ID | 1,864 |
| Exact Tate Artist ID | 955 |
| Any reviewed collection-source identifier | 3,956 |
| Canonical Venues | 4,946 (JP 4,946) |
| Works / Candidates / relations | 0 / 0 / 0 |
| Running Work imports | 0 |

The Production counts above were obtained through read-only aggregate queries against exact project `lqinmolonctddovltujy`. No row or provider configuration was changed.

## Bounded live validation

Manifest v4のAPJ ID保持Artistをrank順に並べ、全域から等間隔で12件を選んだ。対象は日本展示evidenceを持つArtistに偏り、`exhibition` 11件 / `must_have` 1件、`discovery` 0件である。APJ ID保持集合自体が`exhibition` 660 / `must_have` 29であるため、このsampleは海外Source coverageを代表しない。

SHŪZŌは名前検索ではなく保存済みexact `artistID`を使用した。Production Venue照合は公開Venue名をShared Venue Resolverと同じ正規化済み検索キーへread-only照合した。

| Metric | Result |
| --- | ---: |
| Sample Artists | 12 |
| SHŪZŌ HTTP success | 12 / 12 |
| Artist / Work found | 10 / 12 |
| Candidate | 48 (cap 5) |
| Holding Venue explicit | 48 / 48 |
| Unique Venue names exact / ambiguous / unresolved | 17 / 0 / 1 (18 total) |
| Candidate-level exact Venue | 46 / 48 |
| Core 3/3 / current Auto Apply eligible | 46 / 48 |
| Japanese title | 48 / 48 |
| English title | 23 / 48 |
| Year | 47 / 48 |
| Response bytes | 3,288,609 bytes / 12 requests |
| Latency p50 / p95 | 394 ms / 862 ms |
| ToMuCo availability probe | HTTP 403, 103 bytes, 144 ms |

No duplicate rate can be inferred from this first-load sample because Production currently has zero Works. The LOCAL transactional fixture covers exact-source reuse, multi-Artist / multi-Holding Works, localized titles, same-title collisions, and yearless ambiguity.

### Quantity comparison

| Scope / cap | Maximum | Evidence-based planning value | Notes |
| --- | ---: | ---: | --- |
| APJ exact 687 × cap 3 | 2,061 | 1,800–2,100 Candidate | bounded sample would retain 30 / 48 rows at cap 3 |
| APJ exact 687 × cap 5 | 3,435 | about 2,748 Candidate; about 2,634 Core 3/3 | recommended initial full scope after canary; small-sample directional estimate |
| APJ exact 687 × cap 10 | 6,870 | not measured | outside current approved cap; do not implement |
| All reviewed source IDs 3,956 × cap 5 | 19,780 | not auto-applicable under current Venue scope | multiple Source overlap and foreign Venue gaps make this an upper bound only |

The cap-5 point estimate is `687 × (48 / 12)`. Its Core estimate applies the observed `46 / 48` exact Venue rate. Because the sample is only 12 APJ Artists, use a conservative planning range of approximately 1,800–3,100 Candidate and 1,700–3,000 Core-eligible Works rather than treating the point estimate as a forecast guarantee.

## Source comparison and terms boundary

Metadata terms and image terms are separate. The table records a technical / licensing candidate assessment, not approval to add a new Production Source.

| Source | Current evidence / access | Metadata terms | Work acquisition assessment |
| --- | --- | --- | --- |
| [Art Platform Japan SHŪZŌ](https://artplatform.go.jp/ja/about/user-guide) | exact APJ Artist IDs for 687 Production Artists; bounded live access 12 / 12 | [APJ terms](https://artplatform.go.jp/ja/terms-of-use): attribution and modification notice; third-party rights remain separate; whole-site/database reproduction is not implied | already approved; recommended Phase B source, bounded HTML requests only |
| [ToMuCo](https://museumcollection.tokyo/developer/) | API v2 documentation exists; current environment probe is HTTP 403 | [terms](https://museumcollection.tokyo/terms/): metadata is PDL 1.0 by default, third-party/external API rights remain separate | already approved but currently unavailable; record provider failure, do not bypass |
| [Met Open Access](https://github.com/metmuseum/openaccess) | 2,734 Production Artists have exact constituent IDs; existing evidence records 145,811 objects for 3,013 Manifest Artists | dataset metadata is CC0; object images and third-party marks/rights are separate | strong official bulk candidate; needs Source adoption approval and foreign Venue decision |
| [MoMA Collection](https://github.com/MuseumofModernArt/collection) | CC0 snapshot has 160,699 Work records; current Manifest stores exhibition evidence but no MoMA collection identifier | metadata dataset is CC0; images are excluded; attribution requested | defer until exact Artist mapping is generated and reviewed; no name-only bulk match |
| [National Gallery of Art Open Data](https://github.com/NationalGalleryOfArt/opendata) | 1,864 Production Artists have exact constituent IDs; existing evidence records 89,653 objects | official metadata is CC0; image rights are separate | strong official bulk candidate; needs Source adoption approval and foreign Venue decision |
| [Art Institute of Chicago API](https://api.artic.edu/docs/) | 351 Production Artists have exact IDs; anonymous API limit 60 requests/min; official dumps recommended for bulk | artwork metadata is CC0 except description (CC BY 4.0); images and descriptions have separate conditions | viable official bulk/dump candidate; store license per field; needs approval |
| [Tate Collection](https://github.com/tategallery/collection) | 955 Production Artists have exact IDs; existing evidence records 56,599 objects | collection metadata is CC0; attribution is requested; snapshot freshness must be monitored | viable snapshot candidate; needs Source adoption approval and foreign Venue decision |

Artist selection evidence is not permission to ingest Works. The new candidates above must receive Source × Assertion Policy records before Production use. SIKART remains excluded.

## Recommended execution contract

1. Persist one checksummed Work acquisition scope containing the exact 687 Production Artist UUID + APJ Artist ID pairs; do not derive it from mutable priority tiers.
2. Canary ranks 1–50, then resume the same immutable scope to 687 after review.
3. Use an authenticated resumable worker, source checkpoint, bounded claim, finite retry/backoff, and candidate settlement chunks no larger than 20. Do not perform the full run in one hosted request.
4. Keep the existing 5-Candidate total cap. Source ordering is not representative ranking; retain `representative_reason` as unproven and create every eligible Work as Draft.
5. Exact `(data_source_id, external_id)` owns Work identity. Cross-source title matching is supporting evidence only and must examine every explicit title, Artist relation, Holding relation, and year.
6. A same-title / same-Artist / same-Venue collision without sufficient year evidence is `ambiguous`, not a new Work and not an auto-merge.
7. Preserve Manual provenance, no Publish, no image acquisition, and no `work_presentations` inference from Holding.

At one request per Artist, SHŪZŌ full scope is 687 provider requests. The measured payload projects to roughly 188 MB. Provider-only sequential time is roughly 5–10 minutes from measured latency; a respectful bounded worker with pacing, database settlement, retry, and reconciliation should budget 15–30 minutes. Marginal provider/license cost is expected to be USD 0 on current public endpoints; existing Supabase/Vercel plan usage remains the only infrastructure cost. These are estimates, not billing guarantees.

### Proposed next approval envelope

- Merge the Phase A branch after review and deploy the identity-safety forward migration to STG only.
- Add a checksummed APJ Work scope / inventory and bounded authenticated worker without changing Source Policy.
- Persist the exact 687-Artist scope but execute only ranks 1–50 in the first STG canary.
- Validate out-of-scope claims 0, Candidate cap 5, Core 3/3, ownership, idempotency, retry/resume, and existing Artist/Venue preservation.
- Do not yet approve Production acquisition, new Source adoption, overseas Venue creation, images, Rights, Publish, or cap 10.
- After STG canary Human Review, request a separate Production envelope for the exact APJ scope. Met / NGA / Tate / AIC / MoMA adoption remains a later decision.

## Sources reviewed

### Art Platform Japan — SHŪZŌ

全国の美術館収蔵品を横断検索でき、作品名、作家、制作年、所蔵館等を取得できる。Web検索結果はTargeted Artist候補抽出に利用できるが、検索結果順が代表性を保証するとは確認できない。このためv1では候補保存までとする。

### Tokyo Museum Collection (ToMuCo)

公開API v2.0は作品検索、Artist名、Museum、制作年、limit/offsetを提供し、JSON-LDで取得できる。メタデータ利用条件と画像権利は分離されている。LOCAL CLIから403となる環境があるため、adapterは失敗を可視化し、Source全体を成功扱いしない。

## Coverage test design

- 対象: 現在のTier A Artistから最大20件
- 構成: 日本/海外、近現代/現代/歴史系を含む現行Tier A順
- 上限: 1 ArtistあたりSource横断で3〜5候補
- 計測: Artist found、Work found、Candidate数、Holding Venue、Venue Master match、Year、Permanent、Currently displayed
- 保存: Coverage Dry RunではDB変更なし。候補保存でもWork Masterは変更しない。

## Current assessment

SHŪZŌはTargeted candidate sourceとして利用可能。ToMuCoは仕様上有望だが、実行環境からのアクセス可否を別途確認する必要がある。どちらも単独では「代表作品」の安全な自動ランキング根拠にならないため、Source結果順は診断値としてのみ残し、人による選択を維持する。

### LOCAL result (2026-09-06)

| Metric | Result |
| --- | ---: |
| Sample Tier A Artists | 20 |
| Artist found / Work found | 12 / 20 |
| Representative candidates | 50 |
| Average candidates / found Artist | 4.17 |
| Holding explicitly present | 50 / 50 |
| Venue Master exact match | 25 / 50 |
| Year present | 48 / 50 |
| Permanent display explicitly present | 0 / 50 |
| Currently displayed explicitly present | 0 / 50 |
| Candidates saved locally | 50 |
| Work Masters auto-created | 0 |

SHŪZŌは12 Artistで候補を返した。ToMuCoは20/20リクエストがHTTP 403となったため、今回の数値は実質SHŪZŌ coverageである。展示状態0件は欠陥ではなく、HoldingからDisplayを推測しない設計結果である。

## Decision boundary

Coverageが十分でもGlobal Full Syncへは進まない。代表作品用途ではTargeted importを推奨し、Artist/Venueの画面で必要になった範囲だけ候補化する。
