# Exhibition Daily Sync / Master Resolution v1

Status: Draft

## Purpose and boundary

Exhibitionは日付とSource更新に追従するDaily Sync対象である。Venue / Artist / Workの低頻度Full Enrichmentとは別Jobとして扱う。LOCAL AdminのHTTP実行は検証用であり、Productionでは同じservice runnerをbackground worker / schedulerから呼ぶ。

```text
Japan Search / Art Commons scan
  → normalize
  → external ID + checksum diff
  → changed fields only apply
  → canonical Venue / Artist resolution
  → scoped unresolved mention handoff
  → bounded targeted Master resolution
  → Venue / Artist Tier refresh
```

既定windowはAsia/Tokyoの今日から過去45日〜1年後。最近終了した展示を含めて遅延訂正を拾う。失敗または部分scanでSource recordやRelationをstaleにしない。終了展示は削除せず、`upcoming / ongoing / ended`を開催日から動的に判定する。これは`publication_status`とは独立する。

## Scan / Diff / Apply

- Scanは既存Scroll API、`f-db=exhib`、年boundary、詳細取得後のexact date overlapを再利用する。
- `source_records(data_source_id, external_id)`がIdentity。`raw_payload`、`checksum`、`last_seen_at`、`last_changed_at`を保持する。
- 同一checksumはMaster fieldを更新しないが、Relation resolutionと`last_seen_at`は再確認できる。
- Changedは`Manual > Official Website > Trusted API / Art Commons > Wikipedia > Wikidata`を守り、適用Fieldを`exhibition_field_sources`へ記録する。
- Publication、Primary Image、Rights判断は更新しない。Source画像はCandidateに留める。

## Canonical relations

Venueは既存Occurrenceを最優先で保護し、その次にShared Venue ResolverでDB側のindexed exact searchを行う。Daily Syncのscan batch内で入力名をdeduplicateし、Venue Master全件をApplicationへ読み込まない。文字列だけからVenueを作らない。0件または複数候補は`exhibition_venue_mentions`へ候補ID・method・reasonと`pending / ambiguous`を保存し、Targeted Venue workerへ渡す。

Artistは構造化Artist fieldだけをTargeted Resolution対象として扱う。Title / Description推測、fuzzy/partial nameによるRelation作成、Global Artist Syncは行わない。Art Commons / Japan Searchの`common.contributor`および主催者表記は主催・提供機関のmetadataであり、参加Artistとして扱わない。Source detailに構造化Artist fieldがない場合、Artist mentionが0件でも正常なSource制約として保持する。`exhibition_artist_mentions`が監査とTargeted Artist handoffを保持する。既存`exhibition_artists`はdelete/recreateせず、追加またはlast-seen更新のみ行う。

SourceからMentionが一時的に消えてもRelationを即削除しない。`last_seen_at`と`relation_status`を使い、stale化は完全で成功したsource snapshotに対する別の明示Jobでのみ行う。

## Operation and failure isolation

AdminのDry RunはDB変更なしでNew / Changed / UnchangedとRelation予定を返す。Applyは`operation_type=exhibition_daily_sync`の`import_runs.metrics`へ集計を残し、今回upsertした未解決mention IDだけをresponseのhandoffとして返す。Daily Sync HTTP request内ではTargeted Resolutionを実行しない。Admin clientはImport成功後にexact scopeを最大50件ずつ別requestで渡し、残余があれば継続する。したがってResolutionの失敗は成功済みImportを失敗へ戻さない。1 recordまたは1 mentionの失敗は他recordを止めない。Japan Searchのtimeout、429、5xxはbounded exponential backoffで最大3回試行する。

Workerはexisting mention ledger上のlease、bounded batch、claim owner検証、atomic settlementを利用する。Scheduler / alert / notificationの実運用設定はOrders 120 / 130が所有する。

Targeted resolutionは[`targeted-master-resolution.md`](./targeted-master-resolution.md)を参照する。Operatorには同じExhibition更新フローとして見せるが、Daily Sync本体とは別Jobであり、既存mention ledgerをhandoffとして直接消費する。

## Publish rule

既存Ruleを維持する。Title、canonical Venue occurrence、Date、Primary Image、approved Rightsが必要。Artist Relationは必須ではない。
