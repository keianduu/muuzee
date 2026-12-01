# Venue Master Eligibility Policy

Status: Order 344.2 Phase A audit contract. Production cleanup is not authorized by this document.

## Purpose

MuuzeeのVenue Masterは、美術作品・展覧会・Artistを理解するためのMuseum / Gallery / Art Spaceを対象とする。Wikidata上の広義`museum`分類だけを根拠にCanonical Venueを作成しない。

このPolicyは、既存Venueのread-only監査と、将来の自動取得をfail closedにするための共通判定を定義する。判定は`Keep`、`Exclude`、`Review`の3値で、`Review`を自動削除・invalid化・公開可として扱わない。

## Current Production audit

Audit target: Supabase Production `lqinmolonctddovltujy`。実行日: 2026-12-01。対象4,946 Canonical Venueを一意にpartitionした。

| Decision | Count | Meaning |
| --- | ---: | --- |
| Keep | 1,342 | 明示的なart museum / gallery系classを保存済みpayloadで確認 |
| Exclude | 565 | 明確な非美術class、または公式情報による非美術判定。既存relationは0 |
| Review | 3,039 | 広義museumだけ、歴史・閉館Policy依存、証拠不足、またはrelation保護が必要 |

Manifest checksum: `47f056611f428e35a28a98f9015b2fe8c87810cc473a22533ab8073b4baafd7b`。checksumは生成時刻を含まず、Policy versionとCanonical順に整列したrecordsだけから決定する。明示confidenceはhigh 1,907 / medium 62 / low 2,977。

公開可能な集計は`data/venue-eligibility/venue-eligibility-summary.v1.json`、全個票はGit-ignoredの`artifacts/order3442/venue-eligibility-manifest.v1.json`に保存する。個票はCanonical UUID、QID、name、保存済みclass、判定根拠、relation countを持つ。

Integrity result:

- duplicate Canonical ID: 0
- missing decision: 0
- `Keep + Exclude + Review = 4,946`
- `Exclude`かつdependent relationあり: 0
- Production mutation / migration / image acquisition: 0

## Root cause

既存Discoveryは日本国内の`Q33506 (museum)`または`Q1007870 (art gallery)`の`P31/P279*`を候補母集団とする。保存済みInventoryではmuseum root 4,865件、gallery root 96件であり、museum rootが支配的である。

ImporterはDiscovery rootを`museum`へ変換し、既存QID matchがない候補をDraft Canonicalとして作成できる。一方、art eligibilityの独立Gateはなかった。このため、science / natural-history / railway / military / maritime / mining / sports / automobile / aviation等のmuseum subclassもCanonicalへ入った。

`IPCわんわん動物園 (Q11224217)`は保存済みWikidata payloadが`Q33506`を示すが、[公式サイト](https://wwzoo.jp/whats-wwzoo/)と[岡崎市公式観光情報](https://okazaki-kanko.jp/point/433)は犬とのふれあい・散歩・ショーを提供する動物園として説明している。これはWikidata broad classを優先してはならない事例として、versioned official-evidence overrideで`Exclude`とする。

## Decision contract

### Keep

保存済みdirect classが、`art museum`、`art gallery`、または監査済みのart-specific subclassである場合。混合classではart-specific evidenceを優先する。例: archaeological museumが同時にart museum subclassである場合はKeep。

### Exclude

次をすべて満たす場合だけ自動Exclude候補とする。

1. 明確な非美術class、またはversioned official-evidence overrideがある。
2. collection holding、work presentation/candidate、exhibition occurrence、media、personal actionが0。
3. Publishedではない。

Phase AのManifestはcleanup proposalであり、Productionからの削除・Archive・source unlinkを実行しない。

### Review

以下はいずれもReviewとする。

- broad `museum`だけでart eligibilityを証明できない。
- defunct / historical / closed scopeをOrder 344.7のHuman policyで判断する必要がある。
- 保存済みQID/class evidenceがない。
- 非美術classでもdependent relationを持つ。
- official sourceとWikidata classificationが衝突する。

Reviewは安全な隔離であり、取得全体のsystem failureではない。

## Independent benchmark

`data/venue-eligibility/venue-quality-benchmark.v1.json`は、監査Policyと独立した公式サイト根拠を持つ。

- expected Keep 15件: 13件を自動Keep、21_21 DESIGN SIGHTと東京国立博物館の2件はReview、誤Exclude 0。
- major commercial gallery 5件: Canonical exact-name coverage 0。これはcleanupの誤判定ではなく、museum-root中心Discoveryによるacquisition coverage gapである。

Reviewに倒した2件はfalse exclusionではない。次Phaseでofficial evidenceを追加し、Keepへ昇格できる。

## Relation and FK impact

Production schemaにはVenueを参照するFKが23本ある。`collection_holdings`、`exhibition_occurrences`、`work_presentations`、User personal actions等は`RESTRICT`、`source_records`、Inventory、unresolved mentions、Work candidates等は`SET NULL`、provenance / media / search keys等は`CASCADE`を含む。

監査時点でrelationを持つVenueはKeep 113件、Review 7件、Exclude 0件。Review 7件には東京国立博物館、滋賀県立美術館、東京芸術大学大学美術館等が含まれ、cleanup対象へ自動移動しない。

Work importの要確認Candidateは98件、全件`matched_venue_id = null`。現行Canonical name / name_enとの同一normalization exact matchは0件であり、本監査だけで安全に再matchできる候補は0。Works rematchは別のHuman-reviewed resolution taskで行う。

## Cleanup proposal

Human approval後の別Phaseで、次の順序を守る。

1. checksumとexact Production targetを再確認する。
2. Keep / Exclude / Reviewの件数とrelation countsがManifestから変化していないことを確認する。
3. Excludeを先に非表示・acquisition不対象として可逆的に隔離する。即時hard deleteを既定にしない。
4. source / provenance / Inventory ledgerを保持し、理由、Policy version、Manifest checksumを記録する。
5. FK / ownership mismatch、Works / Exhibition / User relationのpostconditionをtransaction内で確認する。
6. Reviewは変更しない。

現在のschemaにはeligibility decision ledgerがない。`venue_discovery_inventory.state`へ意味を流用せず、次Phaseでdedicated eligibility state/reason/version/checksumを設計してからProductionへ適用する。

## Reacquisition prevention

`src/lib/wikidata/venue-eligibility.ts`が判定の共通contractである。`canAutoAcquireVenue()`はKeepだけを許可し、Review / Excludeをfail closedにする。

Phase Aでは既存consumerへ接続しない。理由は、Reviewを永続化する専用stateがなく、既存の`processed` / `invalid`へ押し込むと証拠・再審査abilityを失うためである。次Phaseは次を同じ変更に含める。

- dedicated eligibility ledger / reason / Policy version / checksum
- claim後、Canonical mutation前のGate
- Reviewをprocessed-unlinked相当で安全に隔離し、後続候補を継続
- ExcludeをCanonical作成せずsettle
- existing Exact QID / ownership / provenance rulesの維持
- official-evidence overrideのversioned review

## Image acquisition handoff

監査時点のVenue image candidate / media assetは0。画像取得はKeep確定後にのみ行い、Review / Excludeへは開始しない。Keep 1,342件を優先順位付けする前に、Reviewからofficial evidenceでKeepへ昇格する施設を確定する。

画像探索は既存Primary保護、Rights `needs_review`、自動Publish禁止を維持する。本PolicyはRights判断を変更しない。
