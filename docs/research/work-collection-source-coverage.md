# Work / Collection Source Coverage

Status: Draft research. Revalidated 2026-11-30 for Order 344 Phase A.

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
