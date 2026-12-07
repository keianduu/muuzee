# Muuzee Master Data Architecture

Status: Draft. This document is the technical Source of Truth for the current master-data schema.

## Venue Source A

Venue Master Source AはWikidata。Japanのmuseum / art gallery系QIDをDiscoveryし、QIDをstable external IDとして差分同期する。新規QIDを既存Venueへ自動linkするにはprimary label exactを含む高い照合根拠が必要で、既に別QIDがmatchedなCanonicalは明示的なsame-entity確認までSource Candidate Selectionへ送る。新規VenueはDraftから開始する。初期Master構築後のcoverage追加は、広範囲Discoveryの常時運転ではなく、具体的なProduct/Operator需要で判明したgapをcurrent official evidenceとimmutable successor manifestで追加する。Source membershipや名称一致だけでは作成・linkしない。Order 344.25のbounded acquisition contractは[`docs/venue-coverage-expansion.md`](./venue-coverage-expansion.md)を参照。詳細は[`docs/integrations/wikidata-venue-import.md`](./integrations/wikidata-venue-import.md)と[`docs/master-data/source-application-policy.md`](./master-data/source-application-policy.md)を参照。

## Artist Source A

Artist Master初回取得はOrder 343のHuman Decisionにより、737,777件のWikidata occupation tree全量Discoveryを廃止した。Current Phase C.2は、公式美術館の展覧会・Collection・Artist significance Evidenceを分離して評価し、Must-have / Exhibition / Discoveryの3 primary categoryから監査済み4,715 exact QIDsのversioned / checksummed Seed Manifest v4を使う。Manifest v1〜v3は履歴として保持する。活動地域は国籍ではなく展覧会Venueに基づき、所蔵を展示実績へ変換しない。`artist_seed_manifests` / itemsがscope、version、ranking、category、Evidenceを保持し、同一versionの異なるchecksumを拒否する。Production永続化は50件単位のstagingと原子的finalize、取得はD1 rank 1–50 / D2 51–250 / D3 251–4,715のclosed rank windowへ固定する。Manifest生成は無関係なInventoryを無効化せず、claim / settlementはManifest ID / version / checksum / rank windowのexact contractに固定する。既存Canonical / processed QIDとhistorical Manifest membershipを区別し、将来のincremental selectionは取得済みQIDだけを除外する。lease / retry / stale-run recovery / indexed collision search / atomic settlementを再利用し、name / alias一致や別QID collisionはReviewへ隔離する。画像探索はCanonical構築経路から分離し、P18 / Commons / Wikipedia hintのみraw source payloadへ保持する。詳細は[`docs/integrations/wikidata-artist-import.md`](./integrations/wikidata-artist-import.md)を参照。

## 1. Core masters

Muuzee has four independent canonical masters. Their internal UUIDs are the only canonical relation keys.

| Master | Purpose | Update character |
| --- | --- | --- |
| `venues` | Museums, galleries, art spaces, and other venues | Low frequency, quality-first enrichment |
| `artists` | Artist identity and profile | Low frequency, quality-first enrichment |
| `works` | Artwork identity and metadata | Low frequency, quality-first enrichment |
| `exhibitions` | Exhibition identity and editorial publication state | Daily external-source sync |

External IDs, names, or URLs must never replace a Muuzee UUID primary key. A source venue or artist name is matched during import; it is not repeatedly matched at display time.

Venueのcanonical照合はShared Venue Resolverへ集約する。Application側でVenue全件を取得せず、DBの`venue_search_keys`をexact index searchし、`resolved / ambiguous / unresolved`と候補ID・method・reasonを返す。詳細は[`docs/master-data/venue-resolution.md`](./master-data/venue-resolution.md)を参照。

## 2. Relations

| Relation | Meaning |
| --- | --- |
| `exhibition_occurrences` | Exhibition × Venue, including dates and occurrence-specific ticket/opening information |
| `exhibition_artists` | Exhibition × Artist, including source name and match review state |
| `work_artists` | Work × Artist; supports collaboration and multiple creators |
| `collection_holdings` | Venue × Work; collection inventory and verification metadata |
| `work_presentations` | Work × Venueの明示的な展示状態。所蔵とは独立 |

“Artists held by a venue” is derived through `collection_holdings` plus `work_artists`; it is not stored as another direct relation. Canonical venue names, addresses, coordinates, and artist names are not copied into exhibitions or occurrences.

## 3. External sources and raw values

`data_sources` describes providers and their terms. `source_records` is the raw-payload and external-record ledger, unique by `(data_source_id, external_id)`. It has explicit nullable owner foreign keys for the four masters. At most one owner may be set, while zero owners are allowed for an audit record that could not be normalized or matched.

Deleting a master sets the source owner to null instead of deleting the raw audit record. Provider values such as the original venue or artist string remain in the raw payload and matching tables for audit and rematching. They are not canonical display values.

Venue Wikidata identity candidates and match diagnostics remain in `venue_external_match_candidates`. `candidate` means identity selection is unresolved; `needs_review` is no longer an application gate. The duplicated `venues.wikidata_id` shortcut was removed.

## 4. Master ID rule

```text
External record
  → retain raw payload and external ID
  → normalize source value
  → match a Muuzee master once during import
  → save Muuzee UUID in an explicit relation
  → render by joining the master
```

For example, a source venue name resolves to `exhibition_occurrences.venue_id`; an artist name resolves to `exhibition_artists.artist_id`. For Venue Source A, an exact QID/source link or an already-confirmed matched candidate remains authoritative. A new QID may auto-link only when a single high-confidence candidate has a primary-label exact match and that Canonical does not already carry another matched Wikidata identity. A different-QID candidate is isolated for explicit same-entity confirmation; generating that review candidate is a normal processed outcome and does not stop the remaining Inventory. Multiple QIDs on one Canonical are valid only after evidence-based confirmation and are not an integrity anomaly by themselves.

## 5. Field-level enrichment

The provenance tables are deliberately separate to preserve foreign-key integrity:

- `venue_field_sources`
- `artist_field_sources`
- `work_field_sources`
- `exhibition_field_sources`

Each records `field_name`, human-readable `source`, optional `source_url` and `source_record_id`, a JSON `value_snapshot`, `generated_by_ai`, optional AI confidence / transformation notes, `review_status`, `is_current`, and timestamps. A partial unique index allows at most one current provenance row for each master field. AIはSourceではなく、公式サイト等のSourceを構造化するTransformationとして記録する。

These tables record where a value came from. Reliable source values become current at an explicit import boundary according to system priority; they do not require a separate field-level accept/reject action. `review_status` remains compatibility/history metadata and does not control product use. Manual values remain protected. Multiple identity candidates stay unresolved for human selection.

## 6. AI and CSV fallback

Master Admin v1 implements CSV export, Preview, conflict detection, explicit Confirm, and field-level provenance. AI API enrichment remains unimplemented. The supported sequence is:

```text
Detect missing fields
  → export/research using CSV or AI
  → Preview and classify New / Update / Unchanged / Invalid
  → stop higher-priority and ambiguous conflicts for explicit human confirmation
  → apply reliable fields using source priority
  → mark generated_by_ai when applicable
  → update master and current provenance
```

AI-generated values must never be presented as verified facts merely because they exist in a provenance table.

## 7. Source priority, ambiguity, and publication

The default field priority is `Manual > Official Website > Trusted API > Wikidata`. Venue Address has a documented fallback exception: `Manual > Official Website > Wikipedia > Wikidata` while retaining Trusted API's existing authority. CSV is a transport rather than a source rank; an attributable CSV must declare its real source, while an undeclared generic CSV does not override sourced values automatically. Field-level accept/reject review is not the normal workflow. Human judgment is required when multiple candidates cannot be uniquely resolved, or when an operator explicitly chooses to override a higher-priority value. Re-enrichment must preserve manual decisions. Publication status remains the final content-wide control using `draft → ready → published → archived`.

Work titleは日本語、英語、原題、原言語を`title_ja` / `title_en` / `title_original` / `original_language`として独立管理し、Legacy `title`は移行互換のため残す。表示はlocale別fallbackを用い、Title Core / Publicationは4つのtitle fieldのうち1つ以上で成立する。Sourceが明示しない言語や原題は推測せずNULLのまま保持する。Localized titleごとに`work_field_sources`のcurrent provenanceを持ち、Source Priorityにより高優先度値を保護する。

`media_assets` serves all four masters through explicit `exhibition_id`, `venue_id`, `artist_id`, and `work_id` foreign keys. Exactly one owner is required, preventing orphan or ambiguous assets. Raw reported license, license URL, author, and usage terms are stored separately from Muuzee’s three-way rights classification:

- `approved`: 明確に利用可能
- `rejected`: 明確に不可
- `needs_review`: 記載なし・不明

An external image candidate keeps its reported rights and begins without an automatic Muuzee approval. Venue and Artist use one shared Primary policy: preserve an existing Primary; otherwise auto-select only when exactly one usable candidate exists; leave every multiple-candidate set to human single selection without preferring P18. Inactive or rejected candidates are excluded. Copying to Storage and selecting Primary never changes `rights_status` or approves rights. An explicit winner becomes accepted/active and the other active candidates become rejected/inactive while remaining available as audit rows.

Venueの初回Image Candidate取得は、active Eligibility Keep集合を`venue_image_discovery_scopes` / `venue_image_discovery_scope_items`へimmutableに固定し、`venue_image_discovery_inventory`でlease / retry / resumeを管理する。Scope作成時と各settlement時にactive policy / manifest checksum / Keep decisionを再検証する。Candidate metadata settlementは`media_assets`、Storage、Primary、Rights approval、Publicationを変更せず、後続のHuman review / Order 344.5へ引き渡す。

画像取得時は保存済み`matched` QIDだけをidentity proofとして扱わない。claim時にimmutable Scopeとlive `matched` ownershipの一致を確認し、Provider entityがHumanでないこと、Canonicalとの名称・Alias・公式domain・座標の少なくとも1つに独立した整合signalがあることを再確認する。明確な矛盾は画像を保存せずIdentity Reviewへfail closedし、過去の誤QID・Candidateは物理削除せずrejected/inactive監査履歴として保持する。

実行手順とProduction read-only baselineは[`docs/integrations/venue-image-acquisition.md`](./integrations/venue-image-acquisition.md)を参照する。

Venue Priority Tier uses `auto_priority_tier`, optional `manual_priority_tier`, and generated `effective_priority_tier = coalesce(manual, auto)`. The Draft calculation is centralized in `refresh_venue_priority_tiers`; Tier and data completeness never publish content by themselves.

## 8. Master update frequency

Venue, Artist, and Work use a low-frequency, multi-source enrichment process:

```text
Wikidata Source A
  → Wikipedia Address fallback
  → fill remaining fields from Official Website Source B
  → fill remaining fields from Source C
  → AI / CSV candidates
  → manual review and final approval
```

Wikipedia Address fallback is documented in [`docs/integrations/wikipedia-venue-enrichment.md`](./integrations/wikipedia-venue-enrichment.md). Source B is the bounded Official Website Crawler documented in [`docs/integrations/official-venue-crawler.md`](./integrations/official-venue-crawler.md). Address is an MVP completeness field; Postal Code is optional. Description remains `Official Website → AI` and Wikipedia article prose is not copied. Manual overrides must not be overwritten by enrichment.

## 9. Difference from daily exhibition sync

Exhibition ingestion is a separate, lightweight pipeline:

```text
Daily sync
  → stable external ID / checksum comparison
  → changed records only
  → normalize source values
  → match Venue and Artist masters during import
  → update relations
```

Master enrichment and daily exhibition sync must not be combined into one job. They have different frequency, failure, load, and review characteristics.

Daily Sync v1は`source_records.last_seen_at / last_changed_at`、`exhibition_venue_mentions`、Artist/Venue relationのlast-seen監査を追加した。Venue文字列からMasterを新規作成せず、単一exact canonical matchだけを接続する。unresolved / ambiguousはTargeted Enrichment handoffとして保持する。詳細は[`docs/integrations/exhibition-daily-sync.md`](./integrations/exhibition-daily-sync.md)。

Venue exact matchはDaily Sync、Work Candidate、Targeted Resolution、Work CSV relation importで同じDB-side Shared Resolverを利用する。これによりMaster件数が1,000件を超えてもApplicationの返却上限で候補を取りこぼさない。

Exhibition-driven Targeted Master Resolutionはこのhandoffを別Jobとしてbounded batchで消費する。Daily Syncが渡したmention IDだけをexisting ledger上でlease claimし、既存Masterを先にindexed exact searchする。Venueはactive EligibilityのKeepだけを自動接続し、Review / Excludeを復活させない。Artistは構造化mentionとexact authority identityだけを使う。安全な単一候補だけをDraft MasterへTargeted Importし、画像探索は後続へ分離したうえで、claim ownerを検証するDB functionがRelationとresolution statusをatomicに確定する。詳細は[`docs/integrations/targeted-master-resolution.md`](./integrations/targeted-master-resolution.md)。

## 10. Current and future scope

Current scope includes schema, validation SQL, the existing Art Commons / Exhibition / Venue workflows, and Master Admin v1 shared CRUD / CSV / publication / deletion-safety interfaces.

Artist has a persisted Manifest-led Discovery Inventory foundation, indexed collision search, atomic mixed settlement, explicit Wikipedia Infobox fallback, Exhibition Artist mention audit, and A/B/C priority tiers. The legacy direct importer and Global occupation crawl remain historical bounded validation paths and are not the MVP full-acquisition contract. APJ Exhibition evidence is used only with exact authority-QID confirmation; Getty ULAN / APJ DAJ enrichment remains targeted research. WorkはSHŪZŌ / ToMuCoのLOCAL Targeted Candidate adapterに加え、exact APJ Artist IDを持つ687 Canonical Artist専用のimmutable scope / resumable Inventory基盤を持つ。Production initial pathはSHŪZŌだけを使用し、1 Artist最大5 Candidateをlease付きbounded workerで処理する。Candidate / Source owner / Draft Work / Artist relation / Holding / provenance / Inventoryはatomicにsettleし、異Source supporting identityはReviewへ隔離する。Manual relation、visibility override、既存Source ownerは上書きしない。Presentation、画像、代表作選定、Publishは別工程である。Work / Collectionの境界と運用は[`docs/integrations/work-collection-import.md`](./integrations/work-collection-import.md)を参照。AI-assisted research, authenticated remote environments, deployment, scheduling, Source C, and remote-environment Full Sync remain future scope. Venue currently has Wikidata Source A and Official Website Source B. Source B is local-only and always stops at a CSV artifact before explicit Preview / Confirm. Artist Source Aは[`docs/integrations/wikidata-artist-import.md`](./integrations/wikidata-artist-import.md)、Artist品質運用は[`docs/master-data/artist-data-quality-operations.md`](./master-data/artist-data-quality-operations.md)、Venue品質運用は[`docs/master-data/venue-data-quality-operations.md`](./master-data/venue-data-quality-operations.md)を参照。

## Validation and reproducibility

Migration files under `supabase/migrations/` are the database Source of Truth. `supabase/snippets/master_data_validation.sql` checks relation orphans, duplicate relations and external IDs, duplicate holdings, invalid media owners, and provenance orphans. A clean local database must reach the same schema through `supabase db reset`.
