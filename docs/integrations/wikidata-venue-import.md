# Wikidata Venue Importer v1

## Purpose and scope

WikidataをVenue MasterのSource Aとして利用し、展覧会開催状況とは独立して、日本国内のMuseum / GalleryをMuuzeeへ作成・同期する。既存Venueから候補を探すVenue Enrichmentとは逆向きのImportである。

v1はJapanのみ。主対象はMaster discovery、名称、英語名、alias、分類、国、行政区、住所、郵便番号、座標、公式URL、opening / inception year、P18 image candidate。Opening Hoursは明示値がある場合だけ取得する。Closed Days、Access、Descriptionの完成はSource B/Cへ委ね、推測しない。

## Discovery logic and target classes

> **Eligibility boundary (Order 344.2):** `P31/P279*`によるmuseum / gallery Discoveryは候補母集団であり、Canonical作成資格ではない。Keep / Exclude / Reviewの判定、Production監査結果、再取得防止Gateは[`venue-eligibility-policy.md`](../master-data/venue-eligibility-policy.md)をSource of Truthとする。既存ImporterはこのGateへ未接続であり、dedicated eligibility ledgerを追加する次Phaseまで追加全量取得を行わない。

Wikidata Query ServiceでQIDを列挙し、Action API `wbgetentities`で50件ずつ詳細を取得する。

```text
WDQS discovery → QID list → Action API batch detail → Normalize
→ QID / checksum diff → Match existing or create Draft
```

| Role | QID | Reason |
| --- | --- | --- |
| Japan | Q17 | v1地域境界 |
| museum root | Q33506 | WikiProject Museumsでmuseum discoveryに使われるroot |
| art museum | Q207694 | museum subclass系統に含まれる代表的art museum class |
| art gallery root | Q1007870 | museum系統だけでは落ちるgalleryを安全に補完 |

Discoveryは`P31/P279*`とQ17で絞り、P576があるEntityを除外する。library、theater、historical building、general cultural centerはrootへ追加しない。件数指定Importは直前runのoffsetの続きから取得し、末尾に達したら0へ戻る。

### Discovery Inventory generator targets

`scripts/generate-venue-discovery-inventory.mjs`は、Hosted consumerの前段となるQID Inventoryをoperator端末からbounded生成する。targetは`--local`、`--stg`、`--prod`のいずれか1つを必須とし、全targetで`--apply --max-pages <1..100>`を明示する。任意project refの指定は受け付けない。

- STGは`steibqgeoqcsfsafaqcv`へhard-bindする。
- Productionは`lqinmolonctddovltujy`へhard-bindする。
- remote read/mutationは認証済みSupabase CLIを利用し、すべてのcallで対応するexact `--remote=<project-ref>`を渡す。
- remote mutationは対応targetと`--apply`が一致する場合だけ許可する。
- Vercel runtimeまたは`NODE_ENV=production`からのgenerator実行は拒否する。
- target/auth preflightをWikidata provider request、`import_runs`作成、Inventory mutationより前に完了する。
- remote `data_sources.key=wikidata`が一意に存在しない場合はfail closedとし、generator自身では作成・修正しない。

Production Inventory生成はOrder 341 Phase Bの明示承認後にのみ行う。Phase Aはtarget supportとLOCAL testまでであり、Production/STGのInventoryや`import_runs`を変更しない。

## Field mapping

| Wikidata | Muuzee | Rule |
| --- | --- | --- |
| QID | `source_records.external_id` | Stable external ID。Muuzee PKはUUID |
| ja/en label | `name` / `name_en` | 日本語優先、なければ英語 |
| aliases | `aliases` | ja/en aliasを重複除去 |
| P31 + discovery root | `venue_type` | 共通mapperで変換 |
| P17 | `country_code` | v1はJP |
| P131 | `region` | labelを保存。cityは推測しない |
| P6375 | `address` | 明示値のみ |
| P281 | `postal_code` | 明示値のみ |
| P625 | coordinates | Newまたは空欄Existingだけ。source=wikidata |
| P856 | `official_url` | 空欄だけ補完 |
| P18 | representative image candidate | Commons metadataとrights情報を保存。既存Primaryがなくusable候補がちょうど1件なら共通Policyで自動Primary化する。複数候補ではP18を優先せずHumanが1件を選ぶ。Rights承認は別操作 |
| P373 | raw payload | Commons category。canonical列は増やさない |
| P1619 / P571 | `inception_year` | official opening優先、なければinception |
| P3025 | `opening_hours_text` | string明示時のみ |

Raw claims、raw class、discovery rootは`source_records.raw_payload`へ保持する。

## Venue type mapping

- Q1007870 / art gallery root → `gallery`
- Q207694またはQ33506 / museum root → `museum`
- 確実に分類できない → `other`

Mappingは`src/lib/wikidata/venue-type-mapper.ts`へ集約する。

## External ID, matching, and creation

Wikidata sourceの`external_id = QID`を一意キーとし、raw + discovery classificationのchecksumを保存する。

- QID link済み + checksum同一 → Unchanged。Venue更新をskip
- QID link済み + checksum変更 → Changed。空欄だけ補完
- Existing Venueにprimary-label exactを含む単一high-confidence候補があり、別のmatched Wikidata QIDを持たない → Source Aとして自動適用
- Existing Venueが既に別のmatched Wikidata QIDを持つ → 同一名称・同一domainだけで自動linkせずSource Candidate Selection。Wikidata redirect/duplicate、公式の同一施設履歴、所在地・親子関係・外部識別子等を組み合わせてsame entityを明示確認する
- Confirmed same entityとして複数QIDを同一Canonicalへ紐づけること自体は許容する。distinct entity / unresolved identity / actual data corruptionを区別する
- Review candidateはInventoryを`processed`かつunlinkedで安全に隔離する正常系であり、Canonical field/provenanceを更新せず後続候補の処理を継続する
- Existing Venueに候補が複数 → Duplicateを作らずSource Candidate Selection
- 候補なし → Existing Venueは変更しない
- Source A discoveryで既存候補がない独立Entity → New VenueをDraft作成

Admin詳細でName / Name EN / Address / Official URL / Coordinates / P18 / Confidence / Reasonsを診断できる。人の操作は複数identity候補からCanonical Sourceを1件選ぶ場合だけで、Field単位の採用操作はない。

## Field priority and provenance

Source Priorityは`Manual > Official Website > Trusted API > Wikidata`。空欄、またはcurrent provenanceがWikidataのFieldはSource Aで保存・更新する。Manual / Official Website / Trusted APIは上書きしない。反映値は`venue_field_sources.source=wikidata`、`is_current=true`として追跡し、低優先度の異なる値はHistoryに残す。`review_status`は互換・履歴metadataでありData適用Gateではない。

単一Source CandidateのWikidata座標は、より上位Sourceの座標がなければ`coordinate_source=wikidata`で自動保存する。

## P18 image and rights

既存Commons clientで画像URL、thumbnail、Commons page、Reported License、Author、Credit、Usage Terms、License URLを取得する。候補は`rights_status=needs_review`、`review_status=unreviewed`から開始し、Primary / Approved / Publishedへ自動昇格しない。Reported Licenseの日本語展開は既存`interpretCommonsLicense`を再利用する。

## Full sync, change detection, and deletion safety

`API Import → Wikidata`から件数指定Importまたは全件同期を実行する。Full Syncは事前COUNTを成功条件にせず、museum rootとart gallery rootを別々にQID文字列順で巡回する。各rootで直前QIDをcursorとして次の100件を取得し、100件未満のpageを終端とする。root間の重複QIDは同じrun内で除外する。この方式は総件数不明のまま開始でき、大量OFFSETと集約Queryを避けられる。

各Discovery pageは取得直後に詳細取得・正規化・保存まで完了させてから次へ進む。Adminは最新の`import_runs.metrics`をpollingし、Processed / Fetched / New / Linked Existing / Updated / Unchanged / Source Selection / Image Candidate Added / Errors、page数、retry数、現在root / cursorを表示する。正確なpercentageや事前総件数は表示しない。

Full Syncは全QIDをscanし、New / Changed / Unchanged / Source Selectionを集計する。同じQID、source record、image candidateはupsertされる。Sourceから見えなくなったVenueを自動Delete、Archive、Unpublishしない。

`import_runs.operation_type=wikidata_venue_import`へ標準件数と、linked / source selection / image candidate / completeness before-afterを`metrics`で保存する。Venue本体・Source link・Provenance等のCore処理の途中失敗は`partial`または`failed`であり`completed`にしない。

Commons / Wikipedia画像探索はCore取り込み後のOptional処理として分離する。候補は1件ずつ保存し、後続候補のmetadata取得や保存が失敗しても、すでに保存した候補数を`imageCandidatesAdded`へ保持する。Optional失敗は`metrics.imageDiscoveryErrors`へ技術診断として記録するが、Core Venue取り込みを失敗扱いにせず、Coreが全件成功していればrunは`completed`とする。画像Rightsの初期値、既存Primary保護、Human Gateは変更しない。

## Rate-limit protection

- WDQS Full Sync: root別に1 page最大100 QID、page間1,000ms
- Entity API: 最大50 QID/batch、batch間500ms
- Discovery timeout: 45秒
- Discoveryは最大4回retryし、1.5秒から最大20秒まで指数backoff。retryのたびに`import_runs.metrics.retryCount`を更新する
- Entity batch失敗はErrorへ記録し、後続batchを継続
- Discoveryが最終的に失敗した場合、処理済みデータがあればrunは`partial`、なければ`failed`。`completed`とは記録しない
- Full Syncは明示操作のみ。Cronはv1対象外

## Local validation (2026-09-05)

| Run | Offset | Fetched | New | Linked | Updated | Unchanged | Review | Images | Errors |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 5 | 0 | 5 | 4 | 0 | 0 | 0 | 1 | 1 | 0 |
| 20 | 5 | 20 | 20 | 0 | 0 | 0 | 0 | 12 | 0 |
| 100 | 25 | 100 | 99 | 0 | 0 | 0 | 1 | 37 | 0 |
| Repeat 5 | 25 | 5 | 0 | 0 | 0 | 5 | 0 | 0 | 0 |

Venue totalは178→301、平均Completenessは17%→29%。QID source record 125件中123件がVenueへLinkされ、QID重複は0件。この表はFull Sync前の段階的検証記録であり、全件結果は下記へ追記する。

## Source A operational report

全件同期後の再現可能な診断は`supabase/snippets/wikidata_venue_source_a_report.sql`を使用する。Venue総数、type、全field coverage、現行6項目のCompleteness、P18 / Commons候補 / rights / approved image、reported license、Source Candidate理由、Source-A-created Venueと既存VenueのPotential Duplicateを読み取り専用で出力する。Duplicateは自動Mergeしない。

### Full Sync result — 2026-09-05 LOCAL

| Metric | Result |
| --- | ---: |
| Discovered | 4,970 |
| Fetched / Processed | 4,963 |
| Discovery pages | 50 |
| New Venue | 4,679 |
| Linked Existing | 3 |
| Updated | 5 |
| Unchanged | 123 |
| Legacy unresolved candidates | 156 Venues / 178 candidate rows |
| Image Candidate Added in this run | 3,119 |
| Retry / Error | 0 / 0 |
| Elapsed | 51m 30s |

Venueは301→4,980（Published 1 / Draft 4,979）、現行Completenessは29%→38%。Discovery 4,970件と処理4,963件の差7件は、詳細取得後にVenueへ正規化できなかったEntityであり、API Errorではない。

Source-A-created Venueと既存Venueの間で、exact name / name_en / official domain / address / approximately 500m coordinatesを使った事後診断による新規重複pairは0件。この旧runで未適用だった候補は今回のSource Application Policyで再分類する。1 Venueへ複数QIDがlinkされた対象はSource Candidate Selectionが必要で、自動Mergeしない。

P18は3,171 Venue source recordsあり、Commons candidate 3,171件を3,170 Venueへ保存した（1 Venueは複数QID由来）。全candidateがRights未確認で、Approved Imageは0。画像権利は自動承認しない。

Source Aの全件投入機構は、安定したJapan museum / gallery seed sourceとして一旦完了扱いにできる。ただしSource A単独で運営用Venue Masterが完成した意味ではない。複数QIDだけを選択し、Source Bで営業時間、休館日、アクセス、住所階層、説明、rights-cleared imageを補う必要がある。

## Known limitations

- P131一段のlabelをregionとして保持し、行政階層からcityを推測しない。
- Address / postal code / opening hoursはWikidata coverageに依存する。
- Safe rootのためmuseum / art gallery系統に分類されないArt Spaceは落ちる。
- Admin request内の長時間同期。大規模運用ではJob Queue / progress UIが必要。
- Sourceから消えたQIDの`not seen`表示は未実装。自動削除禁止は維持する。
- 旧Discoveryは広義`museum` subclassをart eligibilityなしにCanonical化した。Order 344.2 Phase A.2監査では4,946件をKeep 1,462 / Exclude 670 / Review 2,814へpartitionした。Production cleanupは未実施。v1（1,342 / 565 / 3,039）は履歴として保持する。
