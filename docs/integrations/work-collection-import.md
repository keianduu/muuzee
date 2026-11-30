# Work / Collection Acquisition

Status: Draft. LOCAL safety foundation complete; Production acquisition requires a separate approval envelope.

## Purpose

Work Masterは網羅的な作品DBではない。Artist Detailの代表作品とVenue Detailの主要所蔵作品を支える、小さく明示的な関係データを扱う。

Work Core Qualityは次の3項目だけである。

1. Title
2. Artist Relation (`work_artists`)
3. Holding Venue (`collection_holdings`)

Yearは任意。Image、description、dimensions、medium、展示状態は公開必須条件に含めない。

## Multilingual title policy

Work titleは用途を分けて保存する。

- `title_ja`: 日本語表示名。日本語UIでは最優先する。
- `title_en`: 英語表示名。英語UIでは最優先する。
- `title_original`: 原題。翻訳名から推測しない。
- `original_language`: 原題の言語コード。Sourceが明示した場合だけ保存する。
- `title`: 既存実装との互換用Legacy field。新しい表示・公開判定の唯一の根拠にはしない。

日本語表示は`title_ja → title_original → title_en → title`、英語表示は`title_en → title_original → title_ja → title`の順でfallbackする。どれか1つのタイトルがあればTitle Coreは成立する。Sourceが日本語・英語・原題を区別して返した場合は各fieldへ保存し、同一文字列や文字種から言語を推測しない。

## Source adapters

- SHŪZŌ: reviewed APJ Artist IDがある場合はexact `artistID` queryを優先する。IDがないTargeted LOCAL操作だけArtist名の完全一致へfallbackし、Source横断で最大5候補を取得する。
- ToMuCo: 公開APIのArtist名検索を使用する。ただしLOCALから403等で利用できない場合は失敗を記録し、SHŪZŌだけで続行する。

結果順だけでは代表作と確定できないため、両Sourceとも`work_import_candidates`へ候補を保存する。Source PolicyがAuto Applyで、Title / canonical Artist / canonical Holding VenueのCore 3/3がdeterministically解決した候補は、Draft Work + Artist relation + Holding relationまで自動反映する。曖昧・未解決・review-requiredな候補はAdminに残し、人の判断なしには反映しない。全件同期やcronは実装しない。

## Relation rules

```text
Tier A Artist
  → source search
  → exact Artist identity
  → Work candidate (max 5 / Artist)
  → exact Venue Master match
  → Source assertion policy
  → deterministic Core 3/3: Work + work_artists + collection_holdings
  → ambiguous / unresolved: Candidate remains for review
```

- ArtistとVenueは既存Muuzee UUIDへ結ぶ。VenueはDB-side Shared Venue Resolverで照合し、Master全件をApplicationへ取得しない。曖昧な候補からMasterを新規作成しない。
- 所蔵がSourceに明記された場合だけ`collection_holdings`へ保存する。
- `collection_holdings`は所有・寄託等を表し、現在展示中を意味しない。
- 常設・企画・現在展示中等が明記された場合だけ`work_presentations`へ保存する。
- Year不明はNULLのままにし、推測しない。
- Source external IDを第一の重複判定とし、補助的に正規化Title + Artist UUID + Venue UUID + Yearを使う。曖昧な複数一致は自動統合しない。
- Supporting duplicate判定は全Artist relation / 全Holding relationと、`title_ja` / `title_en` / `title_original` / legacy `title`を評価する。先頭relationだけを使わない。
- Title + Artist + Venueが一致してもCandidateまたは既存WorkのYearが不足する場合は自動作成・自動統合せず`ambiguous`へ隔離する。明示Yearが異なる同名作品は別Workを許容する。
- 同一Source external IDを複数Artist経由で取得した場合は、Source recordが所有するWorkを再利用する。Sourceが明示したcollaborating Artist relationは追加できるが、別Workへ所有権を付け替えない。

## Candidate adoption

- Core 3/3（Title / canonical Artist / canonical Holding Venue）の候補だけ採用できる。
- 自動 / 手動採用はDB function内の単一Transactionで`works`、`work_artists`、`collection_holdings`、`source_records`、`work_field_sources`を更新する。
- Workは必ず`draft`で作成し、採用とPublishを分離する。
- Presentation候補情報はCandidateへ保持するが、自動 / 通常採用では作成しない。`work_presentations`はreview-requiredな別Assertionであり、Holdingから展示中を推測しない。
- 同じCandidateを再採用しても同じWorkを返し、Relationを重複作成しない。
- Candidate再取得時も`matched_work_id`を保持し、Relationのsource URL / verified time / holding typeを更新する。Admin visibility overrideは変更しない。
- `verified_at`はSource relationをdeterministically解決・適用した日時であり、Human Review完了日時ではない。
- Relationのschema defaultはHidden。Manual追加はApplicationが明示的にPublicを設定し、external sourceはSource × Assertion Policyからvisibilityを決定する。
- 未照合Candidateの再照合はVenue relation情報だけを更新し、Workを自動採用しない。候補ID、match method、reasonを監査用に保持する。
- `work_artists.sort_order`はArtistごとのAdmin表示順を保持する補助値で、代表性の自動判定には使わない。

## Admin and CSV

`/admin/works`は候補の日本語Title / English Title / Original Title / Artist / Holding Venue / Year / Source / HoldingとDisplayの区別 / Status、Auto Applied / Needs Review集計を表示する。採用できないCandidateには、作品名がない、アーティスト情報と紐づいていない、所蔵先情報がない、所蔵先と会場情報を紐づけられていない、一致する会場候補が複数ある、採用済みの該当理由をテーブル上で表示する。Work Relation UIはSource / Provenance / Public ON/OFF / Manual override / Removeを分離する。Master一覧はUI localeに応じたfallback Title / Artist / Holding Venue / Year / Publication / Core Qualityを表示する。Artist/Holding不足とPresentationでFilterできる。Work CSVは`title_ja` / `title_en` / `title_original` / `original_language`、Artist、Holding Venue、任意のPresentation列を含み、Import後もfield / relation source URLを保持する。

Publishはサーバー側でCore 3/3を再検証する。候補、Year、Display、Imageがなくても、Core 3/3なら公開可能である。

## Production readiness boundary (Order 344 Phase A)

現行Tier A queryはProduction Artist全件でtierがNULLのため対象0件であり、Production scope contractとして使用しない。最初の推奨scopeはManifest v4にexact APJ Artist IDを持つ現行Canonical Artist 687件、cap 5、SHŪZŌのみである。scopeはArtist UUID / APJ Artist ID / rank / checksumを永続化し、50件Canaryから同じscopeをresumeする。

Phase Aで追加したforward migrationはWork identity判定だけを安全化し、Source Policy、Auto Apply条件、Candidate上限、Presentation、Publishを変更しない。LOCAL transactional fixtureはrollbackし、STG / Productionへmigrationやdata mutationを行っていない。

Met / MoMA / NGA / AIC / Tateは新規Work metadata Source候補である。現行Production Venueは日本国内のみなので、海外Holding Venueを持つCandidateはCore 3/3を満たさない。Source採用、field別license、海外Venue scope、Candidate選定根拠をHuman approvalするまではProduction取得へ追加しない。

Sourceの検索順を「代表作」と断定しない。Production全量取得をHosted synchronous requestで実行しない。

## Phase A.2 reviewed direction

Work Master coverage and representative display are separate states. A Work may be a safely identified Draft Master without being a representative Work. Representative display requires one auditable evidence type: official source-curated membership, attributable exhibition/display evidence, or an explicit Human selection. Collection ownership, provider result order, image availability, year completeness, and institution fame are not representative evidence.

The current `max 5 / Artist` acquisition cap remains the executable Phase A boundary, but is not a permanent global product limit. Cap 10 / 20 / 30 / 50 and category-based limits are research comparisons only until separately approved. Source adapters and immutable inventory should therefore carry a versioned scope/checksum and explicit cap policy without embedding `5` as a product truth.

Cross-Source adoption must serialize candidates that share normalized explicit title + Artist UUID + Holding Venue UUID before supporting-identity evaluation. Exact Source identity remains authoritative. The lock excludes year so unknown-year and explicit-year candidates cannot concurrently create separate Works; after serialization the existing year-range ambiguity rules decide reuse, review isolation, or safe creation. LOCAL concurrent-session validation is required for any change to this contract.

New official bulk Sources must use a checksummed snapshot or bounded batch, exact external Work/Artist identity, resumable checkpoint, finite retry/backoff, bounded claim/settlement, and atomic Canonical + Source + relation + provenance settlement. A failed or unknown provider response is not an empty success. Full snapshots are reused for candidate generation; per-object APIs are not used for bulk enumeration when the provider publishes a dataset.

Foreign holding identity remains unresolved. Do not collapse organization, facility, branch, and collection owner into one Venue solely to satisfy Core 3/3. Until a separate organization/facility decision exists, foreign-source Candidates without an explicit approved Venue remain review-only and no foreign Venue is auto-created.

## Phase B.1 acquisition foundation (2026-11-30)

`202611300003_work_acquisition_foundation.sql` implements the Production-readiness contract without executing a remote acquisition. It adds an immutable, checksummed `work_acquisition_scopes` record and a per-Artist `work_acquisition_inventory` checkpoint. The only approved initial contract is:

- exact Production project `lqinmolonctddovltujy`;
- `production-apj-work-foundation` scope built from the 687 processed Manifest v4 Artists that have a reviewed exact APJ Artist ID;
- APJ SHŪZŌ only; ToMuCo is excluded from this first execution;
- at most five Candidate rows per Artist;
- fixed rank windows and checksum on every claim and settlement.

The CLI worker never uses Artist-name fallback. It queries the exact APJ `artistID`, validates the returned creator against the Canonical Artist name/aliases, records stable Work ID, source URL, title/language fields, year, explicit holding, accession number when available, and raw provenance, and records page-1/cap/truncation metrics. A recognized empty result is stored as `no_candidate`; an unknown response shape or provider failure is not converted into an empty success.

One running Work acquisition is allowed. Claims use `FOR UPDATE SKIP LOCKED`, bounded leases, maximum 50 Artists per claim, maximum three transient attempts with backoff, completed-row skip, and stale-run recovery only after the startup grace and every lease have expired. When a bounded retry is scheduled, the executable waits only until the next eligible attempt within its finite runtime budget; claim zero never becomes false completion. Active leases, an eligible-but-unclaimed row, or an exhausted runtime budget fail closed, and the same immutable scope/rank window remains safely resumable.

Candidate, Source owner, auto-apply result, Work relations/provenance, and Inventory settlement share one DB transaction. Exact `(data_source_id, external_id)` ownership is the sole automatic Work reuse boundary. Supporting title + Artist + Holding + Year identity is diagnostic: a cross-Source or source-less/manual potential match becomes `ambiguous` for review. Two explicit APJ Work IDs remain distinct even when their descriptive fields match. Any Candidate/Source owner conflict fails closed.

Existing Manual relation provenance and sticky Public/Hide overrides are preserved during source refresh. The initial worker creates Draft Works only, does not create `work_presentations`, does not acquire images, does not select representative Works, and never publishes. `representative_score` remains NULL and `representative_reason` remains `unknown`; collection coverage and representative display remain separate states.

LOCAL validation covers immutable scope reuse, exact rank/cap enforcement, single-running, lease claim, successful/no-candidate settlement, provider retry exhaustion, stale recovery, malformed/cap rollback, Source ownership, Manual relation protection, cross-Source concurrent review isolation, and idempotency. Phase B.1 itself applies no STG/Production migration and performs no remote mutation.

### Proposed next Production approval envelope

After this branch is reviewed and integrated, use one bounded approval envelope:

1. Confirm exact Production target, backup/provider health, zero running Work imports, and the baseline below.
2. Apply only the expected forward migration `202611300003`.
3. Persist the exact 687-member scope and record its version/checksum; Canonical creation at this step must be zero.
4. Process rank 1–50 with batch 20, reconcile Source/Candidate/Work/relation/provenance ownership and confirm Publish/Image/Presentation remain zero.
5. If the gate passes, resume the same immutable scope for ranks 51–250, then 251–687; do not regenerate membership between phases.
6. Finish with read-only counts, out-of-bound sentinel checks, no running/leased rows, retry/review reasons, idempotency, and storage growth.

Stop on target/migration drift, owner mismatch, unexpected cross-rank mutation, active non-stale run, integrity anomaly, or security incident. Ordinary review isolation and bounded transient retry do not stop unrelated Artists.

### Production capacity baseline

The exact Production read-only check observed database size `528,627,379` bytes, 4,548 Artists, 4,946 Venues, 12,787 Source records, zero Works/Candidates/Work relations, and zero running Work imports. The largest relevant current relation was `source_records` at about 380 MB total; `artists` and `venues` were about 2.3 MB and 4.3 MB. The approved Production baseline is Supabase Pro; current [official Supabase disk documentation](https://supabase.com/docs/guides/platform/manage-your-usage/disk-size) lists an 8 GB included gp3 disk with autoscaling above the included size. Database size therefore uses about 6.2% of the included disk before WAL/system overhead.

The hard upper bound is 3,435 Candidate attempts. The prior bounded live sample supports a planning range of roughly 1,800–3,100 Candidate and 1,700–3,000 Core-eligible Draft Works. Allowing a conservative 250 MB for Candidate/Source/raw payload, Canonical, relation, provenance, Inventory, and indexes would keep the database below about 0.8 GB. This is a planning allowance, not a measured post-run value; the next approval must measure actual growth after the rank 1–50 canary before continuing.
