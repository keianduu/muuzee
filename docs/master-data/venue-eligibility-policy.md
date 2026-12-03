# Venue Master Eligibility Policy

Status: Order 344.2 Phase B.2 approved reversible-isolation contract. Physical cleanup is not authorized by this document.

> Phase C.5 note: Production still runs Manifest v2. Immutable successor Manifest v9 (`2026-12-03.9-proposal`, checksum `e3d3f2da37e93288e9e335eddae0d51bcd63b0a84c81a813e3656a312ad501f5`) completes facility-level identity/relevance/activity evidence for all 611 v8 Keep records. It retains 570 verified Keep and moves 41 false or uncertain records to reversible Review, resulting in `570 Keep + 3,777 Review + 599 Exclude`. Present-facility benchmark coverage remains 56/56 Keep. Rollout requires separate Human approval; nothing in v3–v9 changes the active ledger by itself.

## Purpose

MuuzeeのVenue Masterは、美術作品・展覧会・Artistを理解するためのMuseum / Gallery / Art Spaceを対象とする。Wikidata上の広義`museum`分類だけを根拠にCanonical Venueを作成しない。

このPolicyは、既存Venueのread-only監査と、将来の自動取得をfail closedにするための共通判定を定義する。判定は`Keep`、`Exclude`、`Review`の3値で、`Review`を自動削除・invalid化・公開可として扱わない。

## Current Production audit — Manifest v2

Audit target: Supabase Production `lqinmolonctddovltujy`。実行日: 2026-12-01。対象4,946 Canonical Venueを一意にpartitionした。

| Decision | v2 | v1 | Change |
| --- | ---: | ---: | ---: |
| Keep | 1,462 | 1,342 | +120 |
| Exclude | 670 | 565 | +105 |
| Review | 2,814 | 3,039 | -225 |

Manifest v2 checksum: `8703a05c6fe768ff343191fa78bf401f2386838a256b969ec0650414fda64416`。v1 checksumは履歴として保持する。v1→v2 transitionはKeep→Keep 1,342、Exclude→Keep 1、Exclude→Exclude 563、Exclude→Review 1、Review→Keep 119、Review→Exclude 107、Review→Review 2,813。判定変更は228件で、既存Keepからの降格は0。

v2は保存済みWikidata direct classを、検証済みのdesign / university art / craft / textile / calligraphy / picture-book / photography / architecture museumへ拡張した。明確なnaval / sake / agriculture / astronomy / medical / transport / pharmaceutical / tsunami / geology museum classも追加した。広義museumの子孫という理由だけではKeepにしない。

公開可能な集計は`data/venue-eligibility/venue-eligibility-summary.v2.json`、全個票はGit-ignoredの`artifacts/order3442/venue-eligibility-manifest.v2.json`に保存する。v1成果物は削除・上書きしない。外部Evidenceの選定・利用境界は[Venue Eligibility Evidence Sources](./venue-eligibility-evidence.md)を参照する。

Integrity result:

- duplicate Canonical ID / missing decision / incomplete relation state: 0
- `Keep + Exclude + Review = 4,946`
- `Exclude`かつservice protection relationあり: 0
- Production mutation / migration / image acquisition: 0

## Historical Production audit — Manifest v1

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

### Keep — active v2 historical contract

保存済みdirect classが、`art museum`、`art gallery`、または監査済みのart-specific subclassである場合。v2では混合classのart-specific evidenceを優先し、archaeological museum / treasure hallもart classとして扱う。この挙動はPhase C.1で精度問題と判定され、v3 proposalでは廃止する。Production active v2の説明としてのみ残す。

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
- permanent closureと、公式な再開予定を伴う改修休館を区別する。再開日・institutional continuity・collection/operationの継続が公式に確認できる一時休館は、それだけでclosed扱いにしない。
- 保存済みQID/class evidenceがない。
- 非美術classでもdependent relationを持つ。
- official sourceとWikidata classificationが衝突する。
- umbrella brand / multi-facility complexで、単一Canonical Venue施設を一意に示さない。
- tourism attraction、retail、industrial-tourism等で、美術施設としての独立した収蔵・企画展示主体を確認できない。
- permanent closureまたは当該施設名での活動終了が確認された。
- 施設Identity、現在の運営、または期限付き再開を一次情報で確定できない。

Reviewは安全な隔離であり、取得全体のsystem failureではない。

Manifest v9では、上記のgeneric guardを`src/lib/wikidata/venue-eligibility-v3.ts`へ追加した。完全なIdentity / relevance / activity evidenceを伴うactiveまたはbounded temporary closureだけがofficial evidence経路を通れる。既存Human overrideの優先順位は変更しない。

## Independent benchmark

`data/venue-eligibility/venue-quality-benchmark.v2.json`は、監査Policyと独立した公式サイト根拠を持つ。v1も履歴として保持する。

- expected Keep 20件: 20件Keep、誤Exclude 0。東京国立博物館は公式美術展示Evidence、21_21 DESIGN SIGHT、滋賀県立美術館、東京藝術大学大学美術館はart-specific classと公式情報でKeep。
- expected Exclude 5件: 5件Exclude、誤Keep 0。
- commercial gallery 5件、nonprofit / independent art space 2件: QID、normalized name、official domainのいずれでもCanonical coverage 0。これはcleanupの誤判定ではなく、museum-root中心Discoveryによるacquisition coverage gapである。

京菓子資料館は食品史に加え工芸菓子、画家の図案、現代作家作品を公式に展示しているため、v1 Excludeからv2 Reviewへ戻した。Evidence不足をExclude理由にしない。

## Relation and FK impact

v2監査時点のProduction schemaにはVenueを参照するFKが23本あった。Phase C.1の再監査では、Eligibility Ledger自身の`venue_eligibility_decisions.venue_id`が加わり24本となった。いずれもsystem catalogから動的列挙し、取得失敗、欠損、不正値を0件へ変換しない。

Service protectionはcollection holding、Work candidate/presentation、Exhibition occurrence、User personal action、mediaを対象とし、relationを持つVenueはKeep 116 / Review 4 / Exclude 0。Audit/historyはsource records、Inventory、field source、search key、external/merge/coordinate candidate等を別集計し、全Venueに履歴があるためEligibility判定と物理削除影響を混同しない。

Work importの要確認Candidateは98件、全件`matched_venue_id = null`。現行Canonical name / name_enとの同一normalization exact matchは0件であり、本監査だけで安全に再matchできる候補は0。Works rematchは別のHuman-reviewed resolution taskで行う。

## Reversible isolation rollout

Phase B.2 approvalにより、Manifest v2をdedicated ledgerへ反映し、可逆的な通常取得対象の境界を有効化する。次の順序を守る。

1. checksumとexact Production targetを再確認する。
2. Keep / Exclude / Reviewの件数とrelation countsがManifestから変化していないことを確認する。
3. Excludeを先に非表示・acquisition不対象として可逆的に隔離する。即時hard deleteを既定にしない。
4. source / provenance / Inventory ledgerを保持し、理由、Policy version、Manifest checksumを記録する。
5. FK / ownership mismatch、Works / Exhibition / User relationのpostconditionをtransaction内で確認する。
6. Reviewは変更しない。

Migration `202612010003_venue_eligibility_ledger.sql`がdedicated eligibility ledger、activation、resolver/list gate、atomic classified creation、旧Application迂回防止を所有する。`venue_discovery_inventory.state`へEligibilityの意味を流用しない。Ledgerはvenue ID、decision、reason、Policy version、Manifest checksum、Evidence、review history、Human override、effective timeを持つappend-oriented履歴である。

Excludeは物理削除せず、通常一覧・検索・画像取得・将来自動取得から可逆的に外す。Publication / `is_active` / completenessとは独立させる。Human overrideは元Evidenceを破棄せず新しいdecision eventとして記録する。再取得時はQID/source identityでledgerを確認し、KeepだけCanonical mutationへ進め、Reviewは隔離、Excludeは再作成せずsettleする。

## Reacquisition prevention

`src/lib/wikidata/venue-eligibility.ts`が判定の共通contractである。`canAutoAcquireVenue()`はKeepだけを許可し、Review / Excludeをfail closedにする。

Phase Bでは既存consumer / resolverへ共通Gateを接続する。Reviewを`processed` / `invalid`へ押し込まず、専用ledgerで証拠と再審査abilityを保持する。実装は次を同じ変更に含める。

- dedicated eligibility ledger / reason / Policy version / checksum
- claim後、Canonical mutation前のGate
- Reviewをprocessed-unlinked相当で安全に隔離し、後続候補を継続
- ExcludeをCanonical作成せずsettle
- existing Exact QID / ownership / provenance rulesの維持
- official-evidence overrideのversioned review

## Phase B.2 approved boundary

Manifest v2を変更せず、次の範囲に限定する。

1. dedicated eligibility ledger migrationとread/write contractをLOCAL/STGで検証する。
2. exact policy version / checksumをguardし、4,946件のv2 decisionをledgerへidempotent backfillする。
3. current decision viewを通常一覧、検索、画像対象、future acquisition Gateへ接続する。
4. ReviewはCanonicalを保持して通常取得対象から隔離し、Excludeはreversibleな非対象stateとする。
5. Production apply前後で全23 FK、Publication、ownership、source/provenance、Inventoryを照合する。
6. physical delete、hard archive、Works rematch、画像取得、Publishは対象外とする。

Physical delete、Archive、source unlink、Works rematch、画像取得、Rights、Publishはこの境界に含めない。

## Image acquisition handoff

監査時点のVenue image candidate / media assetは0。Phase C.1のHuman feedbackにより、Manifest v2 Keep 1,462件を画像取得集合として使う判断は保留する。Order 344.3へは、承認済みのeligibility manifestだけを引き渡し、非Activeのv3–v7 proposalまたはCoverage gapを先行して画像対象にしない。

画像探索は既存Primary保護、Rights `needs_review`、自動Publish禁止を維持する。本PolicyはRights判断を変更しない。
