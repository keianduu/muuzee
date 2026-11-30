# Wikidata Artist Acquisition

Status: Draft. Artist MasterのCurrent MVP acquisition contractと旧検証履歴を記録する。

## Current contract (Order 343 Phase C.2, 2026-11-29)

Production候補はManifest v3を直接使わず、全5,000 QIDのbounded eligibility auditを通過し、MetのCreator roleとTate authority mappingを修正した**Manifest v4**を使う。

Current Source of Truth:

- Production candidate: `data/artist-acquisition/mvp-artist-seed-manifest.v4.json`
- Eligibility audit: `data/artist-acquisition/artist-eligibility-audit.v3.json`
- Eligible allowlist / exclusions: `data/artist-acquisition/artist-eligibility-allowed-qids.v4.json`, `artist-eligibility-exclusions.v4.json`
- Corrected official collection aggregate: `data/artist-acquisition/museum-collection-evidence.v4.json`
- Independent evaluation benchmark: `data/artist-acquisition/artist-independent-prominence-benchmark.v1.json`
- Quality / size artifacts: `artist-quality-benchmark.v4.json`, `artist-selection-size-comparison.v4.json`
- Generator / incremental CLI: `scripts/build-artist-seed-manifest-v3.mjs`
- Manifest immutability: `supabase/migrations/202611290003_artist_seed_manifest_immutability.sql`

### Eligibility and identity result

v3の5,000件は50 QIDずつWikidata Entity APIで存在、redirect、P31 / P106 / P101を確認し、pinned official source snapshotのCreator roleとauthority identifierを照合した。結果はeligible 4,750、Review 158、ineligible 92、redirect 0。補助authority ID collisionは759 Artistにあり、うち749はexact source QID + 公式Creator roleが別に成立するため、衝突IDをIdentity根拠に使わずeligibleとした。補助IDだけではIdentityを確定できない場合はReviewとする。

Metでは`Artist Role`を必須にし、Sitter / Subject / Publisher / Retailer等をCollection creator evidenceから除外した。George Washington等の被写体混入を含む92件をineligibleへ分類した。作家集団・工房10件、その他non-human 112件、Artist根拠不足26件はpolicyを推測せずReviewへ隔離した。Tate external ID `2222` / `13198`は各2 QIDへ対応するためlast-write-winsを廃止し、mapping自体を曖昧として採用しない。

Manifest v4は4,715 unique QIDs、version `2026-11-29.4`、checksum `bc96a9c0a4991fda19ca5152980e696eed97a6dbc2d86f6f592013fc78a59688`。v3から4,715維持、追加0、除外285。監査Review/ineligible 250件に加え、Met role correctionで選定Evidenceがなくなった35件を補充せず除外した。primary categoryはMust-have 1,752 / Exhibition 1,639 / Discovery 1,324。重要Artist 16名は16/16を維持する。

Must-haveのうち、official collection evidenceだけで成立し、展覧会 / significance evidenceを持たないArtistは761人。これは所蔵breadthの指標であり、美術史上の重要性と同義ではない。従来の250人評価は`collectionBreadth` proxyへ改称した。selectorへ入力しない24人のcross-era prominence benchmarkは、日本/海外 × classical/modern/contemporaryの6区分各4人で、v4 coverageは24/24。小規模なsanity benchmarkであり、世界的な重要Artist母集団の完全性は主張しない。

Source coverageはMet 3,013 / NGA 1,956 / MoMA 1,819 / Tate 983 / APJ 689 / AIC 358で、North America系Collectionへの偏りが残る。展示地域EvidenceはJapan 689 / North America 1,993 / Europe unmeasured。SIKART v2 snapshotは権利監査履歴として保持するがv3/v4の入力・benchmarkへ使わない。APJは帰属可能なQID-resolved派生Evidenceのみを保持し、DB全体を再配布しない。Europe拡張は後続課題でありPhase C.0ではSourceを増やしていない。

### Incremental CLI

追加Manifestは既存正式fileを上書きせず、取得済みCanonicalとhistorical membershipを分離する。

```bash
node scripts/build-artist-seed-manifest-v3.mjs --incremental \
  --version 2026-11-29.5 \
  --output /explicit/new-manifest.json \
  --additional 1000 \
  --acquired-qids /path/acquired-qids.json \
  --exclude-qids /path/excluded-qids.json \
  --cumulative-coverage /path/cumulative-coverage.json
```

`--output`が存在する場合は拒否する。1 Manifestの上限は5,000で、Master全体の上限ではない。監査済みrevision生成時だけ`--allowed-qids`を使い、未監査replacementを混入させない。

### Production persistence and acquisition readiness

Phase C.1はSTGでManifest v4 4,715件を永続化し、rank 1–50のCanaryで49 Draft Canonical / Review 0 / Invalid 0 / ownership mismatch 0 / out-of-bound mutation 0を確認した。取得は22.786秒（2.15 records/sec）、provider responseは約26.8MB / 49 QIDだった。追加200件のSTG Scale Validationは行わず、次のscale validationをProductionの段階取得と兼ねる。STG dataをProductionへコピーしない。

Production Manifest永続化は`202611290004_artist_production_readiness.sql`のstaging tableへ最大50件ずつ投入し、scope/version advisory transaction lock下の`finalize_artist_seed_manifest`で一度だけ原子的にManifest、Inventory、membershipへ反映する。これにより約23MBの単一SQL API requestと通常8秒statement timeoutへの依存を避ける。exact staging replayと同一Manifest replayはidempotent、異なるevidence / membership / metadataはfail closed。active claim、既存Inventory、既存Canonicalは保持する。LOCAL v4実測は95 staging batches、staging 5.832秒、finalize 0.091秒、合計5.983秒で、global role timeout変更は不要だった。

Production consumerは`run-artist-production-acquisition.ts --prod --phase D1|D2|D3`を使う認証済みresumable workerとし、Hosted synchronous full syncは使わない。exact Production ref `lqinmolonctddovltujy`、Manifest v4のscope/version/count/checksum、phase rank windowをhard-bindする。D1はrank 1–50、D2は51–250、D3は251–4,715。1 claimは最大50、settlementは最大5で、前phaseのterminal状態と境界外sentinel不変を毎phaseで確認する。retryは同一rank window内だけ、completed QIDは再claimしない。通常失敗はclaimをreleaseし、プロセス中断でrunだけが残った場合も、開始後5分のgraceと全leaseの両方が失効した場合に限り`202611290005` / `202611290006`がrunをfailedへ閉じてclaimを解放する。fresh runまたはactive leaseがあれば再開を拒否する。

STG実測を単純外挿したprovider/DB処理時間は約36.6分だが、Productionのrate limit、retry、phase reconciliationを含む計画範囲は45〜90分とする。通信量の単純外挿は約2.6GBであり、source evidenceを削らずbatch 50で順次処理する。実測と推定は区別し、各phaseでduration、throughput、created/exact-source/review/invalid、retry、running run、ownership mismatchを記録する。

Phase C.2のProduction read-only baselineはArtist / Artist source / Artist provenance / running Artist import / duplicate QID ownership / multi-QID Artistがすべて0で、Artist Inventory / Manifest tableは未適用。Production remote migrationは`202611020002`までで、`202611280001`、`202611280002`、`202611290001`〜`202611290006`が順序どおりpending。最新確認時のbackupはWAL-G有効、PITR無効、最新daily backup completed。Vercel `muuzee-prod`はmain SHAのstaged READY buildを持つがlive domainはなく、Promoteされていない。

次の単一Approval Envelopeは、上記8 migrations、Manifest membership最大4,715、D1〜D3の最大4,715 unique QIDs、D4 read-only reconciliation、exact Production target、batch/settlement上限、retry/resume/cleanupを対象にする。各phaseのintegrity validationがPASSならD4まで連続実行し、target mismatch、unexpected migration、active lease、out-of-bound mutation、ownership mismatch、Security incidentでは停止する。Phase C.2自身はProduction/STG data mutation、remote migration、deploy/promote、画像取得、Rights承認、Publishを行わない。

### Image candidate acquisition readiness (Order 343 Phase E.1, 2026-11-30)

ProductionのManifest v4 processed集合は4,548 Artistで、Wikidata source / QID / linked Artist ownership mismatchは0。保存済み`imageDiscoveryHints`とnormalized payloadは4,548 / 4,548で一致する。P18は2,528（55.6%）、Wikipedia sitelinkは4,007（88.1%）、Commons categoryは3,302（72.6%）、いずれのhintもないArtistは209（4.6%）。既存Artist画像Candidate、Primary、Media、Storage objectはいずれも0である。

Current image discoveryは候補を**最大1件**だけ、P18 → Wikipedia lead → Commons categoryの順で解決する。P18のmetadataとsource pageが有効ならWikipedia / Commonsへ進まない。P18が不成立の場合だけ次へ進み、人物関連性をfilenameで保守的にfilterする。filename classificationは本人同定やRights判定ではない。Candidateは`source_records`と`source_image_candidates`へ`unreviewed / needs_review`として冪等保存し、Author、Credit、reported license、license URL、usage terms、Commons source page、discovery routeを保持する。

`artist_image_discovery_inventory`はexact Manifest ID / version / checksum / processed membership、rank、QID、Artist、Wikidata source ownershipを永続化する。stateは`pending / processing / retry / completed / no_candidate / permanent_failure`を区別し、lease、attempt、finite retry、next attempt、trace、request countを保持する。claimはrank window、batch最大50、lease最大900秒でboundedに行い、completed / no-candidateを再claimしない。Candidate settlementは同一transaction内でsource / candidate / checkpointを更新し、既存review / rights状態を上書きしない。

Candidate persistenceからPrimary評価を切り離す。Phase Eのbatch workerは`media_assets`やStorage binaryへ書き込まず、Primary変更、Rights承認、Publishを行わない。現行のshared Primary登録はRightsが明示的に`approved`の単一usable Candidateだけを対象にし、binary download、Storage upload、`media_assets`作成を伴うため、画像候補取得とは別Approval boundaryである。旧LOCAL検証の`needs_review` CandidateをPrimary化した記述はhistorical evidenceであり、Current runtime contractではない。

Production read-onlyの決定的35件sampleはP18 12、P18なし+Wikipedia 12、Commons-only 6、hintなし5。Candidateは19 / 35（54.3%）、no-candidate 16、transient failure 0。P18は12 / 12、Wikipedia fallbackは3 / 12、Commons-only fallbackは4 / 6で、P18なし集合への追加coverageは7件だった。Provider requestは41（1.17 / sample Artist）、metadata response約105KB、3並列時の個別duration合計24.8秒。Candidate 19件はsource URL / Author / reported license名が19 / 19、license URLは6 / 19であり、外部metadataがあってもRights承認は別途必要である。

population strataへ単純外挿すると候補は約3,085 / 4,548（約67.8%）、Provider requestは約5,416（約1.19 / Artist）。sampleの個別duration合計をconcurrency 3へ単純換算したProvider処理は約18分で、DB settlement、rate limit、retry、reconciliationを含む運用計画値は25〜45分とする。実測と推定は区別し、fallback gainは旧35件sampleの0件から今回7件へ変わったため、P18-firstを維持しつつsingle fallbackを残す。

Rollout案はE.2でexact Production target、Manifest v4 processed集合、rank 1〜50、batch 20、concurrency 3、retry最大3のcandidate-metadata-only runを実施し、Primary / Storage / Rights / Publish 0をreconcileする。PASS後のE.3は同じManifest-bound checkpointで残りrank windowをresumeし、E.4でterminal counts、ownership、Candidate idempotency、no Primary/Storage/Rights side effectをread-only確認する。E.1ではProduction/STG mutationとremote migrationを行っていない。

### Image acquisition pre-integration safety contract (Phase E.2, 2026-11-30)

Remote未適用の`202611300001`は、Production適用前にrun contractを強化した。claim引数はrun metricsのManifest / rank window / candidate-only flagsとDB側で完全一致し、settlement、retry、claim releaseも同じrank window内だけを扱う。bootstrap repeatは件数だけでなくManifest rank / QID / Artist Inventory / Wikidata Source ownershipを再検証する。Candidate payloadとcheckpointは1 Artist最大1件で、異なる既存Candidateがあればfail closedする。

同時running image-discovery runはpartial unique indexで拒否する。中断runは開始5分のgraceと全lease失効の両方が成立する場合だけfailedへ閉じてclaimを有限retryへ戻す。fresh runまたはactive leaseは回収しない。workerは最初のownership / settlement failure後に新しい処理を開始せず、すでにin-flightの処理終了を待ってから残claimをreleaseする。Providerのtimeout、network、429、5xxだけを有限retryし、不明・不正responseは`no_candidate`へ変換せずpermanent failureとして区別する。失敗attempt中のProvider request / bytesは完全計測できないため、run metricsは`providerFailureAttempts`と`providerMetricsComplete`を明示する。

## Historical contract (Order 343 Phase B.2, superseded by Phase C.0)

Phase B.2は初期Artist Masterを**最大5,000 exact QIDs**へ拡張する。人数は品質条件を緩和するquotaではなく、今後のExhibition / Works関係解決と手動登録を減らす共通基盤の上限である。選定は次の3つのprimary categoryを持ち、複数条件を満たすEvidenceはすべて保持する。Selection categoryは既存の運用品質Tier A / B / Cとは別概念である。

- `must_have`: 主要美術館の複数Collection Source、20件以上の所蔵、複数の権威あるArtist record、またはHuman承認済みreference + 独立した公式Evidence。
- `exhibition`: 異なる適格な美術館展覧会企画2件以上。国籍ではなく実際のVenue地域を使い、巡回・重複企画と上映のみを除外する。
- `discovery`: 適格展覧会1件以上、または公式美術館Collection / Artist record。所蔵Evidenceを展覧会実績として数えない。

Current Source of Truth:

- Selection / ranking / incremental selection: `scripts/lib/artist-seed-manifest-v3.mjs`
- Reproducible generator: `scripts/build-artist-seed-manifest-v3.mjs`
- Manifest: `data/artist-acquisition/mvp-artist-seed-manifest.v3.json`
- Official collection aggregate: `data/artist-acquisition/museum-collection-evidence.v3.json`
- MoMA exhibition aggregate: `data/artist-acquisition/moma-exhibition-evidence.v3.json`
- Quality benchmarks: `data/artist-acquisition/artist-quality-benchmark.v3.json`
- Size comparison: `data/artist-acquisition/artist-selection-size-comparison.v3.json`
- 5,000-item / immutable-version migration: `supabase/migrations/202611290002_artist_seed_manifest_v3.sql`
- Exact Manifest isolation: `supabase/migrations/202611290001_artist_manifest_inventory_isolation.sql`

### v3 Source and rights boundary

採用Sourceは、権利とIdentity境界を確認できた公式Sourceだけである。

- Met Open Access: pinned commit `529e5730e811439e1900429da21d8ea6486688f0`。Object / constituent dataはCC0。exact `Artist Wikidata URL`を使う。
- National Gallery of Art Open Data: pinned commit `343e6d65fc7d3e8f7ab6465af6e1a93ea30d8f38`。CC0。`constituents.wikidataid`とArtist-role object relationを使う。
- Tate Collection: pinned commit `a51d8afc988ed083557e2950f4d0b644e7719f4a`。metadataはCC0。Tate Artist IDとWikidata `P2741`のexact mappingを使う。
- Art Platform Japan: 利用規約に従い、帰属可能なQID-resolved派生Evidenceだけを保持する。サイト/DB全体の複製は行わない。
- Art Institute of Chicago: official CC0 APIの展覧会Evidence。
- MoMA Exhibition History: pinned commit `5e1ce97416613068832255bdc4ddccc0fec7c508`の公式historical exhibition dataset。
- Tokyo National Museum / National Museum of Art collection search / Bristol Museums: 重要referenceのうちCollection snapshotにない3 QIDへ、URL単位の公式Artist significance Evidenceだけを保持する。本文や画像は再配布しない。

SIKARTの既存v2 snapshotは監査履歴として保持するが、展覧会DB componentの保存・再配布条件がv3のGit保存/選定用途に十分でないため、**v3選定入力とEurope benchmarkから除外**した。Git履歴の書き換えや既存snapshot削除は行わない。これによりEurope展示CoverageはPhase B.2では`unmeasured`であり、0%と解釈しない。

### Manifest v3 result

Committed v3は5,000 unique QIDs、checksum `8c507031d0dbcf0d7cda9e9aafea8a73c1c4057b8f28434ea17647cc03b3dac3`。同じ固定snapshotから2回生成し同一checksumを確認した。候補Universe / eligibleは26,824、primary categoryはMust-have 1,815 / Exhibition 1,685 / Discovery 1,500。500 / 3,000 / 1,500は目安であり、Evidenceが成立するcategoryを無理に入れ替えていない。

Source別eligible candidateはMet 20,139 / NGA 8,751 / Tate 3,128 / MoMA 2,084 / APJ 730 / AIC 438。選定5,000のSource coverageはMet 3,266 / NGA 1,969 / MoMA 1,842 / Tate 987 / APJ 699 / AIC 377。v2比は追加4,334、維持666、除外334で、v2の存在だけを取得済みとは扱わない。

Human承認済み重要16 QIDsは16/16。黒田清輝・岸田劉生・Banksyは、Collection snapshotに存在しなかったため、それぞれ東京国立博物館・独立行政法人国立美術館・Bristol Museumsの公式recordを汎用`significanceEvidence`入力として補完した。名称一致やWikipedia存在だけでは選定しない。

### Quality benchmark and size comparison

Independent famous benchmarkは、selectorへ入力しないofficial Collection breadth上位250 QIDsをManifest生成前に固定する。5,000 prefixは250/250、3,000は144/250、1,000は60/250。重要referenceは5,000 / 3,000で16/16、1,000で15/16。

2018年以降をselection inputから外したheld-out QID-resolved exhibition benchmarkでは、次の結果だった。snapshotにQID未解決participantが含まれないため、全participant母集団のQID解決率やambiguous件数は`unavailable`と明記し、Coverage達成を過大主張しない。

| Prefix | Japan unique / occurrence | North America unique / occurrence | Europe |
| ---: | ---: | ---: | --- |
| 1,000 | 71.91% / 79.80% | 23.24% / 25.17% | unmeasured |
| 3,000 | 93.62% / 95.62% | 54.93% / 55.24% | unmeasured |
| 5,000 | 94.04% / 96.13% | 78.52% / 76.46% | unmeasured |

Japanは3,000→5,000で限界改善が小さい。一方、independent benchmarkとNorth America Coverageは5,000で大きく改善する。Europeの独立評価Source不足とgenre classificationの粗さが残るため、5,000をProduction確定値ではなくPhase C canary候補とする。詳細と5/10/15分の未登録Artist対応感度分析はsize comparison artifactを参照する。

held-out Japan + North Americaの未収録unique Artistは1,000 / 3,000 / 5,000で284 / 143 / 75。1人5 / 10 / 15分の手動対応なら、5,000 prefixは375 / 750 / 1,125分、3,000 prefixは715 / 1,430 / 2,145分の将来作業モデルとなる。一方、Phase A synthetic review率6.7%をそのまま用いた初期Review推定は67 / 201 / 335人、Phase B.1の50件LOCAL batch実測からの取得時間モデルは12.6 / 37.7 / 62.8分である。これはremote実測ではなく、Phase C STG canaryで再補正する。

### Incremental and persistence contract

- Selectorは`maxArtists`、category targets、累計category / region coverage、`acquiredQids`をparameterとして受け取る。既存Canonical / processed QIDだけを取得済み除外とし、historical Manifestに選定された未取得QIDは一律除外しない。
- 通常の`npm run db:manifest:artist:build`はcommit済みの派生snapshotだけを読み、networkなしで同一checksumを再生成する。公式raw datasetを更新する場合だけ`--refresh-collection-sources` / `--refresh-moma`を明示し、pinned commitと入力checksumを更新する。Wikidata metadata refreshも`--refresh-wikidata`を明示した時だけ行う。
- QIDはcategory横断で一意。primary categoryは1つ、全適格categoryとEvidenceは保持する。
- Manifest v1 / v2は同じvalidatorで後方互換を維持する。v3はMust-have / DiscoveryのCollection / significance適格性を明示的に検証する。
- 同一scope / versionの異なるchecksumはDB functionがfail closedで拒否する。
- LOCALで5,000件persistenceは0.66〜1.01秒、50件claimは14ms、5件rollback settlementは9ms。v1 / v2 / v3 membershipとprocessed stateを共有し、旧Manifestのpending Inventoryはexact membership外ならclaimしない。
- application claim上限50、atomic settlement chunk 5、lease / retry / ownership / out-of-manifest guardは変更しない。

### Rollout boundary

Phase B.2はLOCALのみ。STG / Production migration、Artist acquisition、画像取得、Rights承認、Publishは行っていない。Phase Cは5,000件を一括承認せず、exact v3 checksumでSTG canary、provider/DB時間、Review率、Europe/genre残課題を再評価してからProduction件数を決定する。

## Historical contract (Order 343 Phase B.1, superseded by Phase B.2)

MVP初回取得は、737,777件のWikidata Visual Artist occupation tree全量Discoveryを行わない。美術館の展覧会参加記録を起点に、出展者Role、異なる展覧会2件以上、再現可能なranking、exact QID Identityを満たす最大1,000人のversioned Seed Manifestを作り、Manifestから`artist_discovery_inventory`へ投入する。Wikidataは選定Sourceではなく、選定後のIdentity確認とCanonical基本情報取得に使う。

Current Source of Truth:

- Selection / ranking: `scripts/lib/artist-seed-manifest-v2.mjs`
- Reproducible generator: `scripts/build-artist-seed-manifest-v2.mjs`
- Manifest: `data/artist-acquisition/mvp-artist-seed-manifest.v2.json`
- Source evidence snapshots: `data/artist-acquisition/*-exhibition-evidence.v2.json`
- Manifest persistence / mixed settlement: `supabase/migrations/202611280002_artist_seed_manifest.sql`
- Exact Manifest claim / settlement isolation: `supabase/migrations/202611290001_artist_manifest_inventory_isolation.sql`
- Target-guarded persistence: `scripts/apply-artist-seed-manifest.mjs`
- Bounded consumer / hosted route: `src/lib/wikidata/artist-discovery-inventory.ts`, `src/app/api/admin/artists/import/wikidata/route.ts`

### Selection sources and evidence boundary

v2は、日本・欧州・北米の展覧会から独立した候補母集団を作る。Artist IdentityはSource側authority IDとWikidata external-ID propertyのexact一致に限定し、name / alias matchを候補生成に使わない。

- Art Platform Japan: 10,852展覧会、APJ authority `wikiID` exactの日本所在展覧会。732 Artistが異なる企画2件以上。
- SIKART Art Exhibitions 1945–2020: 49,249展覧会、SIKART Artist IDとWikidata `P781` exact。4,505 Artistが異なる企画2件以上。
- Art Institute of Chicago: official CC0 APIの6,263展覧会、AIC `artist_ids`とWikidata `P6295` exact。493 Artistが異なる企画2件以上。
- MoMA Exhibition History: official GitHub固定commit `5e1ce97416613068832255bdc4ddccc0fec7c508`、CC0、`ExhibitionRole=Artist`。北米の唯一の候補生成元ではなくhistorical補完Sourceとして使う。
- Wikidata Entity API: 展覧会Evidenceで選定した後のQID label / occupation / field-of-work補足だけ。

Art Commons / Japan Searchは現行MapperにArtist participant relationがなく、所蔵Worksを展覧会参加の代用にしないためv2にも含めない。国籍は活動地域のproxyに使わず、展覧会Venueの地域だけをCoverageに数える。APJの明示tour rootを優先し、それがない場合はnormalized title + yearを保守的な企画KeyとしてSource横断で重複排除する。個展は、Sourceが返す全出展者数1名または明示的metadataがある場合だけ認める。`screening` / `film program` / `film series` / 映画上映 / 上映会 / 映画祭として明示されたEvidenceは除外し、curator / organizerをArtist参加として数えない。

### Manifest v2 result

Committed Manifestは1,000人、checksum `0168cb4ac81e9690e6a60f75a610289bd0e9882fe2a91a8c0c155fa459fbd607`。全件QID確認済み、Identity Review 0、各Artistは異なる展覧会企画を2件以上持つ。展示Evidenceは日本400、欧州401、北米306で、地域間重複は日本+欧州1、日本+北米42、欧州+北米64。Source coverageはAPJ 400 / SIKART 401 / AIC 137 / MoMA 294。v1比は追加727、維持273、除外727。

代表上位には東松照明、草間彌生、横尾忠則、荒川修作、靉嘔、菅井汲、池田満寿夫、河原温、篠原有司男、田中敦子、イサム・ノグチ、杉本博司が含まれる。Wikidata classification上位は画家635、芸術家493、彫刻家315、写真家233、挿画家219、版画家186、グラフィック・アーティスト182、美術家167。年代Coverageは1920sから2020sまであり、2000s 822 / 2010s 862 / 2020s 202 ArtistのEvidenceを含む。このCoverageは取得Source由来のFactであり、世界全体のArtist分布推定ではない。400は厳密quotaではなく品質条件を緩和しないtargetで、北米306は300–500の目安内で無理に水増ししていない。

### Runtime and safety contract

- Manifestはscope / version / checksum / count / ranked evidenceをDBへ保存する。v1 Manifest / Inventoryは履歴として保持する。
- Manifest generationは無関係なInventoryをinactivateしない。
- hosted claim / settlementはManifest ID / version / checksumをrun metricsと照合し、`artist_seed_manifest_items` membershipがあるInventoryだけを対象にする。v1 / v2の重複はprocessed stateを共有でき、非重複の古いpending Inventoryはv2 runからclaimされない。
- exact QID/sourceだけを自動Identity authorityとし、name / alias collisionはReviewへ隔離する。
- validとterminal-invalidを同一transactionでsettleし、1件のlabel欠落でbatch全体を無限retryしない。
- provider omission / unknown responseはtransientとしてbatchをreleaseし、fail closedする。
- cross-entity Source ownershipは最初のwrite前に検証する。
- hosted実行はfeature flagとSupabase project refのexact一致が必要。claim / provider fetchのbatch上限は50。STG Nanoでidentity collision量に左右されずstatement timeoutを避けるため、DB settlementは5件ずつのatomic chunkに分け、未settle claimだけをrelease / resumeする。
- reference cacheは500 entityに上限を設け、Artist本体はbatch後にcacheから除外する。
- CanonicalはDraft。画像hintはSource payloadへ保存するだけで、画像探索・Rights承認・Publishは別process。

### Rollout boundary

Phase B.1はManifest v2生成、LOCAL migration / isolation fixture / validationまで。STG追加mutationとProduction `lqinmolonctddovltujy`へのmigration / mutationは対象外。次のremote rolloutではexact Manifest ID / version / checksumを明示し、古いpending Inventoryを混在claimしないことを確認する。

Phase BのLOCAL実測では20件batchが約24.1秒、50件batchが約37.7秒で、いずれもReview / invalid 0、Draft Canonical作成とsource / provenance / Inventory settlementが完了した。50件batchは1件あたり約0.75秒で、1,000件はprovider待ち・retry余裕を含めて約13〜25分を初期計画範囲とする。Production値はremote canary実測で再補正する。

## Historical Manifest v1 (superseded for selection by Phase B.1)

`data/artist-acquisition/mvp-artist-seed-manifest.v1.json`と旧generatorは再現・監査のため保持する。v1はMoMA 1929–1989を母集団とし、APJは既存MoMA候補のaugmentationだった。1,000人、checksum `8db8f383d02fab2386fe489b6da0bbd68605e2a28ed67afa74bc5820a6b80317`、北米展示接点1,000 / 日本27 / 欧州15で、Phase B.1の独立地域母集団要件を満たさないためCurrent selectionではない。

## Historical contract (Order 343 Phase A, superseded by Phase B)

Phase Aは737,777件のGlobal scopeを実測し、永続Inventory / lease / atomic settlementを構築した履歴である。Global Discovery方針と全量時間推定はPhase B Human Decisionにより廃止されたが、安全基盤はManifest consumerへ再利用する。

Source of Truth:

- Schema / atomic settlement: `supabase/migrations/202611280001_artist_discovery_inventory.sql`
- Bounded LOCAL generator: `scripts/generate-artist-discovery-inventory.mjs`
- Consumer: `src/lib/wikidata/artist-discovery-inventory.ts`
- Transactional validation: `supabase/snippets/artist_discovery_inventory_validation.sql`
- Benchmark: `scripts/benchmark-artist-acquisition-foundation.mjs`

### Discovery scope evidence

2026-11-28のWDQS実測では、現在の`P106/P279* Q3391743`条件は **737,777件**、COUNT応答は約16.0秒。Occupation別上位は画家247,098、映画監督103,064、写真家97,175、美術家68,517、彫刻家66,933、イラストレーター48,789。複数Occupationを持つItemがあるため合計は全体件数と一致しない。映画監督等も含む広いontologyだが、Phase Aで無断に対象条件を絞らない。

ORDER BYなしの100件bounded sampleは、日本語ラベル67/100、英語ラベル94/100、国籍statement 96/100、日本国籍27/100。これは無作為標本ではなく、全体比率に一般化しない。日本人と海外Artistの両方が対象であることは確認できた。

`ORDER BY STR(?item)`のQID cursor pageは35秒上限内に完了しない試行があった。Production inventory generationをこのWDQS pageだけに依存させず、公式Wikidata dumpのstreaming / partitioned extractionまたは同等のresumable workerをrollout前に確定する。

### Identity and atomic settlement

`source_records(data_source_id, external_id)`のexact QID一致だけが自動linkのIdentity authorityである。`artist_search_keys`は全Artist読み込みを排除するindexed collision searchであり、name / name_en / alias一致は自動linkの証拠には使わない。

- exact QID/source link: 既存CanonicalのIdentityを維持
- indexed name / alias collision: `review`へ隔離、Sourceはunlinkedのまま
- 既存QIDを持つCanonicalへの別QID auto-link: 禁止
- 生没年矛盾: Review evidenceとして保存
- collisionなし: Draft Canonical / Source / Provenance / Inventoryを同一DB transactionでsettle
- unknown schema / ownership mismatch / partial failure: 全batch rollback

Review発生は後続Inventoryを停止しない。実際のownership mismatchやatomic apply failureはfail closedでretryへ戻す。

### Image discovery separation

P18 / Commons category / Wikipedia sitelinkはSource payloadの`imageDiscoveryHints`へ保持する。Canonical構築中は画像APIやStorageを呼ばず、batch resultは`imageDiscoveryExecuted=false`を返す。画像候補取得は後続のresumable processとし、Order 343の画像Acceptanceは削除しない。Rights自動承認とPublishは行わない。

### Architecture comparison and recommendation

| Option | Throughput / timeout | Retry / operations | Phase A assessment |
| --- | --- | --- | --- |
| A. Venue同等Hosted consumer | 5件batchは安全だが737k件にはoverheadが大きい | lease / resume可能 | 全量の第一候補にしない |
| B. 最適化Hosted consumer | 50件、reference cache、2 DB RPC / batch | lease / backoff / checkpoint | persisted Inventory consumeの第一候補 |
| C. 認証済みCLI resumable worker | dump / partitionと長時間workerに適合 | target verificationが必須 | Inventory generationで有力 |

Phase A推奨は **CでDiscovery Inventoryを安定生成し、Bでbounded consumeするhybrid**。Production実行方式はrollout前reviewに残す。Phase A generatorは`--local --apply --max-pages`を必須とし、remote targetを受け付けない。

### LOCAL benchmark and estimate

Deterministic synthetic dataset（existing 5,000 / incoming 1,000）で、旧全件走査は513.3 records/sec、batch p50 39.144 ms / p95 41.341 ms。Indexed resolverのindex初期化は6.921 msで、identity CPUは全batch sizeでボトルネックではなく、RSS差分29.45 MiB、synthetic review rate 6.7%、retry/failure 0%だった。DB / provider request数は実装topologyからのmodel値。sub-millisecond区間は実行環境のnoiseを受けるため、batch選定ではCPU値単独ではなくprovider burst、DB round trip、memory、rollback範囲を優先する。

| Batch | DB round trips / record | Provider requests / record (modeled) | CPU batch p95 |
| ---: | ---: | ---: | ---: |
| 5 | 0.400 | 0.600 | 0.009 ms |
| 20 | 0.100 | 0.150 | 0.013 ms |
| 50 | 0.040 | 0.100 | 3.124 ms |
| 100 | 0.020 | 0.080 | 0.036 ms |

Batch 100はprovider burst、memory、failure時rollback範囲が大きいため、**Phase A推奨batch sizeは50**。理論上は約14,756 batches、29,512 DB RPCs、reference cacheなしの保守的provider modelは約73,780 requests。

100 QIDのbounded provider sampleはQID query + 50件ずつのentity fetchで約21秒（約4.8 records/sec、reference fetch・DB apply未含）。全量の初期見積もりは約43時間が下限で、retry / references / DB applyを含む計画範囲は **43〜140時間**。STG実測でrollout前に補正する。

### Rollout plan

1. Phase A migration / consumer / LOCAL generatorをHuman review。
2. main統合後もSTG / Production migrationは別承認。
3. STGで小規模Inventoryとbatch 20/50/100を再計測。
4. Official dump / partitioned generatorのgeneration completenessとtarget verificationを確定。
5. Production Inventory完了証跡後にbounded consumerをresume可能に実行。
6. Canonical構築後に画像候補を別processで取得。

## Purpose and boundary

Artist Masterは、展覧会と作品を作家へ結び、Favoriteや将来の発見体験に使うCanonical identityである。長い作家略歴を自動生成する機能ではない。Source AはWikidataとし、Importerが作るレコードは常にDraftにする。Global Full Sync、定期実行、STG / Production同期はv1の対象外。

## Discovery

対象は、Wikidata上でOccupation (`P106`) がVisual artist (`Q3391743`) またはその下位クラスであるItemである。

```sparql
?item wdt:P106/wdt:P279* wd:Q3391743.
```

国籍による制限は行わない。一般的なArtist (`Q483501`) 全体を起点にせず、作曲家・俳優等の混入を抑える。Count modeは検証用の有限取得、Full SyncはQID cursorと100件pageで全件を走査する。Full SyncはAdminから明示操作した場合だけ実行し、LOCALでは今回実行していない。

## Canonical mapping

- `name`, `name_en`, `name_native`, `aliases`
- `birth_date` / `birth_year`, `death_date` / `death_year`
- `nationality_country_code`, `birth_country_code`, `birth_place`
- `official_url`
- Occupation (`P106`), Field of work (`P101`), Movement (`P135`) はraw classificationとしてSource recordへ保存
- Image (`P18`), Commons category (`P373`), Japanese / English Wikipedia sitelink

複数国籍はWikidata QID配列をraw payloadへ保持し、単一国籍に確定できる場合だけCanonicalなISO country codeへ反映する。分類値からTagを自動生成しない。事実として取得できない地域・国籍・分類は推測しない。

## Identity, priority, and provenance

`source_records(data_source_id, external_id)`の`external_id`にQIDを使い、checksumが同一なら再取込をskipする。既存Artistは完全一致する名前・英語名・Aliasを候補にし、生年一致でconfidenceを補強する。複数候補が同点の場合だけ`artist_external_match_candidates`へ保存し、人が選択する。

Field priorityは既存Master Policyを再利用する。

```text
Manual > Official Website > Trusted API > Wikidata
```

Manualや高優先Sourceの値は上書きしない。適用した値と採用しなかった値の双方を`artist_field_sources` / raw source recordで追跡できる。

## Image discovery and rights

画像候補は次の順で探索し、人物・肖像候補を最大3件保存する。

1. Wikidata P18
2. Wikipedia article lead image (`pageimages`)
3. Wikimedia Commons category

作品のみ、ポスター、書籍表紙、署名、ロゴ、地図、図表と判断できるFile titleは除外する。人物候補は`portrait_photo > artist_at_work > self_portrait > portrait_artwork > other`として保守的に分類する。分類は適合性の証明ではなく、人による確認の補助情報である。Source URL、作者、Credit、Reported license、License URL、利用条件と探索経路を保存する。外部Licenseが存在してもMuuzeeのRightsを自動でApprovedにはせず、原則`needs_review`とする。PrimaryがなくActive Candidateが1件だけの場合はPrimaryへ自動設定できるが、Rights状態は保持する。複数候補はAdminで人が選択する。

QIDが確定済みでWikidata checksumが同一の場合も画像探索だけは再実行する。これにより、以前の`no image`結果やWikimedia側の追加画像を固定化しない。CandidateはSource record + provider + Commons file titleで冪等に保存する。

## Admin and completeness

Artist一覧はTier、Name、Image Status、Name EN、Nationality、Core Quality、Publicationを表示する。TierはA / B / C / A+B、PublicationはAll / Published / Unpublishedを含み、Nationality missing、Image、Completeness、Sourceと併用できる。Detail DrawerはStatus / Edit / Dataを維持し、Artist Core QualityはName / Name EN / Nationality / Primary Imageの4軸。DataにはQID、raw classification、Wikipedia、画像探索診断とGetty / APJがCoverage Testのみであることを表示する。

Completenessの主要指標はName / Nationality / Primary Image。補助指標はName EN / Aliases / Birth or Death / Classificationである。Descriptionや推測的なStyle summaryはSource Aの完了条件に含めない。

## LOCAL validation (2026-09-06)

Count modeを5件、その後offsetを進めて20件で実行した。全件同期は実行していない。

| Metric | 5件 | 追加20件 |
| --- | ---: | ---: |
| Name | 100% | 100% |
| Name EN | 100% | 100% |
| Nationality | 80% | 85% |
| P18 | 40% | 15% |
| Image Candidate | 40% | 15% |
| Primary Image | 20% | 0% |
| Aliases | 40% | 40% |
| Birth | 100% | 50% |
| Death | 60% | 25% |
| Birth place | 100% | 40% |
| Occupation | 100% | 100% |
| Field of work | 0% | 0% |
| Movement | 0% | 0% |
| Wikipedia sitelink | 20% | 20% |
| Average completeness | 63% | 54% |
| Name + Nationality + Primary complete | 1/5 | 0/20 |

同じ20件を再実行し、New 0 / Updated 0 / Unchanged 20 / Candidate added 0を確認した。つまりQID + checksumのIdempotencyは成立している。SampleはQID順の有限sliceなので、著名作家・日本作家・時代区分の代表性を保証するCoverage調査ではない。画像・Field of work・MovementのCoverageが低いため、Source AだけをArtist情報の完成条件にはしない。

25件全体の保存済みCandidateはP18由来5 Artist、Commons Category由来4 Artist、Wikipedia Article由来0 Artistだった。CommonsはP18を持つArtistへ候補を追加したが、今回のSampleでは「P18なし」のArtist Coverage改善は0件だった。Wikipedia fallbackも0件であり、探索経路は実装済みだが改善効果は未確認である。Candidateは12件、Muuzee Rightsの自動Approvedは0件。

## Production follow-up

本番導入前に、remote環境で取得量・SPARQL負荷・Import duration・retry・error率を測定する。Full Syncは運用承認後に実行する。Exhibition Artist matchingはSource表記を監査テーブルに残し、構造化Fieldを優先し、構造化Fieldがない場合は既存Artistの明示的なタイトル完全一致だけを扱う。曖昧候補は自動Relationにせず、画面表示時の再Matchも行わない。

Wikipedia Artist EnrichmentはWikidata QIDのsitelinkからInfoboxを取得し、明示的な単一NationalityだけをSource Priorityに従って不足Fieldへ適用する。Birth Placeからの国籍推測とWikipedia本文のDescription転記は禁止。Getty ULAN / APJ DAJの結果は[`docs/research/artist-source-coverage.md`](../research/artist-source-coverage.md)、品質運用は[`docs/master-data/artist-data-quality-operations.md`](../master-data/artist-data-quality-operations.md)を参照。

展覧会起点のPriority / Image Coverage調査は[`../research/artist-priority-image-coverage.md`](../research/artist-priority-image-coverage.md)を参照する。APIは検証用に`names`（安全な一意完全一致のみ）または既知の`qids`によるTargeted Importを受け付ける。名前が曖昧な場合は自動選択しない。
