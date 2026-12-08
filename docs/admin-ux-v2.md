# Muuzee Master Admin UX v2

Status: Draft. LOCAL / STG Adminの探索中UX / Information Architectureを記録する。Order 325 Phase Aの実画面をHuman Reviewした結果により更新してよい。

## Source of Truth responsibility

このDocumentはAdminのInformation Architecture、Navigation behavior、Drawer階層、URL state、focus / Escape / Browser Back、各Workflowを所有する。色、Typography、Spacing、Radius、Shadow、Icon、Control / Tab / Status / Drawerのvisual languageはNotion `09 Admin Style Guide`と、そのimplementation-facing referenceである`docs/admin-style-guide.md`をCanonical Source of Truthとする。Phase Aに記録されたvisual値がCanonical Guideと競合する場合は、Phase B以降はAdmin Style Guideを優先する。

## Admin Shell / Navigation (Order 325 Phase A)

Desktopは約288pxの左固定SidebarとquietなMain Content Surfaceを共通Shellにする。Sidebarはlight neutral、現在地はquietなsurface差と強めのtext weightで示し、未選択はquiet textとする。Navigationへstrong marker、装飾的なCard、強いShadowを加えない。主要Labelは`Dashboard / Exhibitions / Venue / Artist / Works / Users / データ取り込み`を基準にし、Entity名は単数形の`Venue / Artist / Works`で統一する。UsersはOrder 329まで`準備中`の非操作表示とする。

`Imports`と`Sources`の既存Routeは維持し、Sidebarでは`データ取り込み`Groupの`取り込み実行`と`外部Source設定`として見せる。内容統合と全面的なAction label変更はOrder 327の責務であり、Order 325では既存Route・API・操作を変更しない。Action labelは名詞だけでなく、何が起こるか分かる動詞表現を優先する。

760px以下はSidebarを上部の横スクロールNavigationへ切り替える。これはNavigation itemを省略するためではなく、Main ContentとDrawerを安全に全幅表示するためのfallbackである。Page全体の横overflowは作らず、Navigation内部だけ横スクロールを許可する。

## Japanese labels

Detail Fieldは日本語名をPrimary、実際のDB columnまたはstable form keyをSecondaryの別行で表示する。`Publication Status（公開状態）`や`Name（名称）`のような併記形式は使わない。Action Button / Menuは日本語の動詞表現とし、技術Entity名・Source名・CSV / API等の略称は必要に応じて維持する。共通Field / Status表現は`src/lib/admin/master-labels.ts`にまとめ、画面ごとの独自訳や文字列splitを増やさない。

## List + Stacked Detail Drawer

Venue / Artist / Work一覧の行全体を選択すると、右側からDetail Drawerを開く。Checkbox等の操作は行選択を発火しない。Drawer内部のみScrollし、背景はScrimとScroll lockで誤操作を防ぐ。Close Button、Escape、focus trap、dialog aria属性を持つ。

以前はDesktop 40〜55%の単一Drawerだけを前提としていた。Order 325 Phase Aでは、一覧の文脈をより多く残しながら関連情報を確認できるよう、第一Drawerと第二Drawerを横に積める構造へ探索的に変更した。第一Drawerは`clamp(460px, 36vw, 600px)`、第二Drawerは`clamp(420px, 32vw, 520px)`を基準にし、1100px以下では最上位Drawerを全画面表示する。固定30%を仕様化せず、Human Reviewで情報密度とMain Tableの残量を調整する。

Phase Aの代表workflowは`Venue list → Venue Drawer → Image Candidate Drawer`。第二Drawerを閉じても第一Drawerを維持し、第一Drawerを閉じると子Panelも同時にclearする。Escapeは最上位だけを閉じ、Tab focusは最上位Drawer内に留める。第二Drawerを閉じた後は第一DrawerのCloseへfocusを戻す。各Drawerは独立してScrollする。Phase DではDesktopの第一Drawerを右端に固定し、第二Drawerをその左側へ開く。1100px以下は最上位Drawerの全幅fallbackを使う。

## URL deep link and compatibility

選択状態は`/admin/{entity}?selected={id}`で保持する。Venueの第二階層は`panel=image / wikidata-fields / official-fields / coordinates`を使い、画像候補は`candidate={id}`、公式取得結果は`run={import-run-id}`を追加する。例は`/admin/venues?selected={venue-id}&panel=image&candidate={candidate-id}`。再読み込みと直接共有で同じ階層を復元する。Close時は対象階層のQueryだけを削除し、Search / Filterは保持する。一覧からOpenした場合はBrowser Backで一覧へ、第二DrawerをOpenした場合はBrowser Backで第一Drawerへ一段ずつ戻る。従来の`/admin/{entity}/[id]`は削除せず、List + `selected`へRedirectする。

## Shared list Search / Filter (Order 325.6)

Venue / Artist / Works / Exhibitions一覧は、上部のPublication Tabsと右下のFloating Search / Filter CTAを共有する。PublicationのCanonical URLは`status=published | unpublished | archived`。既定は`unpublished`で、DB上の`draft`、`ready`、その他のnon-published / non-archived互換状態を同じ非公開Queueへ束ねる。Human-facing tabへ`draft`や`ready`を露出しない。

Search / Filter Drawerのopen stateは一時UI stateでありURLへ保存しない。適用された値だけをURLへ保存し、Apply時はpageとDetail階層をclear、Reset時は現在のPublication tabを維持してvisible filterと旧hidden filter parameterを除去する。Detail open / close、Browser Back、reload、infinite scrollでも`q / status`とEntity固有filterを維持する。Worksの`採用済み / 作品候補`は`view=candidates`だけを明示する別のdata-kind stateであり、Publication Tabsは採用済み側だけに表示する。

Venueのvisible filterはKeyword、Venue Type複数選択、Image、Coordinatesのみ。ArtistはKeywordとImageのみ。Works採用済みはKeyword、Image、Artist relation、Holding relation、Presentation。ExhibitionsはKeyword、Image、Scheduleを使い、Schedule既定は`current_upcoming`。PublicationはDrawer内のselectへ重複させない。

Utility DrawerはEntity Detail Drawerと別責務だが同時にstackしない。Detailが選択された場合はUtility Drawerを閉じ、Floating CTAも隠す。Utility DrawerはBackdrop close、Escape、focus trap、triggerへのfocus return、body scroll lock、760px以下の全幅fallbackを持つ。TableとNavigationの意図的なcontainer以外にpage-wide horizontal overflowを作らない。

## Priority Tier and Data Quality

Venue一覧は実効Tier Badgeを表示し、Tier Filterを`?tier=A` / `?tier=A-C`として保存し、Drawer開閉後も維持する。上部Dashboardで各Tierの件数・平均Completeness・Draft Target達成/未達、A〜Cの不足FieldとImage状態を表示する。Data Quality QueueはA→B→C、Completeness低い順。通常のMaster一覧順序はTier / Priority / Completenessとは分離し、Human Decisionにより新着順をCanonicalとする。

## Infinite Scroll

初回50件、以後50件ずつAPIから追加取得する。Venue / Artist / Worksの通常一覧は`created_at DESC, id DESC`を共通の安定順序とし、`updated_at`、Priority、CompletenessをデフォルトSort Keyにしない。Client側でもID重複を除外する。上部にFilter後のTotalと全件数、現在の表示数を示し、下端にLoading / 完了 / Error + Retryを表示する。Filter変更時は一覧とpageをresetする。基本情報、Priority、Source / Relation、画像等の通常Mutationでは、取得済み行・順序・Scroll・Pagination・Selection・Drawerを維持し、対象rowだけを同じ位置で置換する。Mutationによって現在のFilter条件から外れる場合に限り、対象rowを除外して件数を更新し、その理由を画面上で明示する。

一覧の`関連`はoperatorが次に確認する候補件数を表示する。Venue / Artistは`work_import_candidates`に紐づく作品候補と、activeかつreviewで却下されていない画像候補を表示し、展覧会関連件数は表示しない。Exhibitionは現行Data ModelにdurableなWorks候補Relationがないため画像候補だけを表示し、Artist relation件数は表示しない。将来Works候補Relationを追加する場合も、この一覧変更だけを理由に新規Relationを作らない。画像アイコン・件数は新しいsurfaceを増やさず、現在のFilterを保持したまま既存Detail Drawerの`編集 > 画像登録`へ直接遷移する。一覧取得は現在のpageに限定したboundedな集計を使い、stable ordering、pagination、局所row更新の契約を維持する。

## Status / Edit / Data IA

- `状態`: 取得過程ではなく、現在利用できる情報を示す。Master共通はPublication、画像の可用性、実際に紐づく外部Source名、Requirementsを表示し、Venueだけ位置情報を追加する。Completeness percentage、独立したRights、不足Field text、API照合、crawl診断は表示しない。
- `編集`: Masterの実データ、既存Tag Catalogからの付与・解除、Relation、画像Upload / Candidate判断、座標Candidate採否。Tagの作成・rename・merge・deleteはDetail外のTag管理機能が所有する。
- `データ`: Current field provenance、linked external source、既に取得済みの未解決candidateを検査するsurface。Shared Data Reviewは`項目の出典 → 外部データ → 要確認（存在時のみ）`のlayout、spacing、source list、review queue、feedback、empty stateを所有する。raw payload、provenance history、検索trace、crawl status dashboardはDB / auditへ残す。
- `データ取り込み`: Wikidata / Wikipedia / APJ DAJ / Getty ULAN / 公式サイト等のBatch / Import / Targeted Resolutionを所有する。通常Detailからroutine取得・再取得を行わず、Batchで取得できなかったFieldは`編集`でManual correctionする。

Human-facing画像状態は`未取得 / 画像なし / 候補あり / 利用不可 / 利用可能`の5状態とする。approved Media AssetがあればPrimary指定にかかわらず`利用可能`、active non-rejected Candidateまたは`needs_review` Assetは`候補あり`、rejected-only evidenceは`利用不可`、完了した探索のno-result evidenceがあれば`画像なし`、判断可能な探索証拠がなければ`未取得`とする。raw `image_search_status`はDB / auditへ残し、通常DetailのDataには表示しない。

`状態 > 外部データ`はlinked `source_records.data_sources`と必要なcurrent provenanceからdistinct Source名を表示し、Manual / CSVは通常除外する。Sourceが無ければ`なし`。Data tabではlinked Source recordのSource名、external ID、根拠URLを表示し、存在しないProviderを`未取得`checklistとして並べない。Venueの`位置情報`はcurrent latitude/longitudeがあればSource種別を問わず`確認済み`、currentなしでusable candidateがあれば`候補あり`、それ以外は`取得不可`とする。ExhibitionはVenue relationを参照するため位置情報Statusを持たない。

Publication-requiredはVenue=`name`、Artist=`name`、Works=`Title + Artist Relation + Holding Venue Relation`、Exhibition=`Title + Venue + Start or End date + Primary image + approved rights`であり、Completeness item全体を公開必須として扱わない。ArtistのTierは運用情報として残せるが、別のQuality cardでCompleteness、画像、Requirementsを重複表示しない。

Drawer Open時にだけDetail APIを呼び、一覧取得時に全DetailやDiagnosticを取得しない。

Exhibitionも`/admin/exhibitions?selected={id}`をCanonicalなDetail stateとし、`q / status / image / schedule`を保持したまま右Drawerを開く。一覧からのOpenはpush semantics、Closeは`selected`だけを除去し、Browser Back / Escape / focus trap / focus return / background scroll lock / deep-link reloadはMaster Drawerと同じ契約に従う。従来の`/admin/exhibitions/[id]`はbookmark互換のため残し、List + `selected`へRedirectする。

Order 325.5 Phase Aでは、Detailの共通責務を`Drawer shell / 状態・編集・データtabs / Edit sub-tabs / Image Manager / Candidate Picker / immediate media state / Data Review presentation`として分離する。Entity固有責務は各Editorへ残し、Venueの住所・座標、ArtistのField・Source・展覧会/作品Relation、WorksのTitle/Relation、ExhibitionのOccurrence/日付/公開条件を巨大なconfig-driven formへ統合しない。Artistの`編集`はVenueと同じEdit tab visualを使う`基本情報 / 画像登録 / 関連情報`とし、基本情報はArtist schemaのFieldだけを1-columnで表示する。Edit sub-tabは下marginを持たず、Artist / Venue共通の親surfaceが20pxの単一gapを所有する。Artist Relationは展覧会・作品を一件一行へ分け、長い名称とtagをDrawer幅内でwrapする。Artistの複数画像候補はVenueと同じ`panel=image`第二Drawer、即時Media state、focus / Back / Escape契約を使う。Artist / Venueのroutine外部取得ActionはData Import / Targeted Resolutionへ移し、Detailはlinked Sourceとcurrent provenance、unresolved candidateだけを表示する。Works / ExhibitionのHuman-facing IA展開はArtist Human Review後のPhase Bに留保する。

PublicationはMaster / Exhibitionとも共有Toggleによる2-state UIとする。ONは`published`、OFFは`draft`であり、新しい`ready`を生成しない。legacy `ready`は非公開として表示する。ExhibitionのON操作は既存公開条件を満たす場合だけ許可し、不足理由をToggle付近へ表示する。

Layer順は`Base < Sidebar < Popover / Tooltip < Drawer / Dialog`を共有tokenで固定する。Action menuはSidebarより前面、Drawerは通常Popoverより前面に表示し、狭幅ではPopoverをViewport内へ収める。

Order 340 handoff: Production初回migration前にcanonical codeが`ready`を書かないことを再確認し、DB constraint/typeからの除去要否とLOCAL / STG legacy値のnormalize要否を決める。Production initial dataへ`ready`を持ち込まない。

## Coordinate map

Venueの現行座標または座標CandidateからGoogle Maps URLを生成して新しいTabで開く。座標Candidateを優先して確認対象にする。Inline Mapは現時点で未実装。既存Production appにMap Libraryがなく、地図確認だけのためにDependencyと外部Tile利用条件を増やさないためである。

## Venue edit workflow (Order 325 Phase C)

Venueの`編集`は`基本情報 / 画像登録 / 関連情報`のsub-tabを持ち、URL queryの`venueEdit`で現在位置を保持する。基本情報は`名称 → 英語名 → 施設種別 → 国 → 国別住所 → 座標 → URL → 開館年 → 説明 → アクセス → 開館時間 → 休館日 → 開館補足`の1-column flowとする。関連情報は`所蔵作品 → 関連展覧会 → タグ`の順で既存relation操作を維持する。

Venueは国内・海外の両方を対象にする。curated country catalogはPrototypeで明示されている`JP / FR / US / GB / ES / NL`を初期範囲とし、DBにはISO-like codeを保存する。日本は`郵便番号 → 住所 → 都道府県 → 市区町村`、海外は`住所 → Region / State / Country / Autonomous Community / Province → City`を国別に表示する。未知codeとcatalog外の既存Subdivisionはfallback optionとして保持し、country切替で非表示になった既存DB値を暗黙に消去しない。

日本の郵便番号検索は`POST /api/admin/venues/postal-preview`をserver boundaryとし、日本郵便の公式API credentialとURL templateがserver environmentにある場合だけ利用する。郵便番号は全角、7桁、hyphen付き入力をnormalizeし、都道府県・市区町村・町域prefixを返す。詳細住所が既に入力済みなら上書きしない。credential未設定時は明確なunavailable responseを返し、client、Git、Notion、logへsecretを出さない。住所から座標を得る既存Geolonia Previewとは別操作であり、海外住所のautomatic geocodingは未実装のdependencyとして残す。座標を直接変更した場合はmanual、Geolonia Previewを未変更で採用した場合はgeoloniaをsourceとする。

所蔵作品は既存`collection_holdings`のvisibility semanticsを共有する。関連展覧会は`exhibition_occurrences`に独立したvisibilityを持たせ、relation freshnessを示す`relation_status`とは混同しない。非表示occurrenceはPublic projectionから除外し、公開中Exhibitionが唯一の公開occurrenceを失う削除はserverで拒否する。このPhysical migrationはOrder 340のProduction初回migration計画へ引き渡す。

画像は`登録画像 → 画像候補 → 画像登録`の順に置く。Venue / Artist / Works / Exhibition共通で、登録Media Assetが存在しても残Candidateと追加登録Formを表示し、0件なら`No Image`も表示する。最後のAssetを削除した場合はDrawerを閉じず即時に0件状態へ戻す。0件状態からの手動登録はserverがPrimaryを自動決定し、HumanへPrimary checkboxを出さない。Upload / Delete / Candidate選択は返却Assetを局所stateへ先に反映し、その後のcanonical refreshを待たず登録画像と取得UIを切り替える。一覧は対象rowを現在位置で置換し、page 1 resetを行わない。新規Previewはlocal fileまたは有効なHTTPS URLを選択するまで表示せず、URL Preview失敗時は空の固定frameを残さずErrorへ置き換える。明示的な登録操作だけがprivate Storageへ保存し、server-side URL取得はHTTPS、redirect先、private/local address、MIME、20MB上限、timeoutを検証する。usable候補0件はEmpty、1件かつPrimaryなしは自動選択、2件以上はHumanが1件を選択する。複数候補からP18だけを自動優先しない。CandidateのRights / Media / Primaryは内部状態と監査上分離するが、通常UIはRights未承認時の明示checkboxと単一の`画像を登録`Actionにまとめる。このActionは必要なRights承認、Media登録または再利用、選択MediaのPrimary設定を順に完了し、旧Primaryを代替登録画像として保持する。他Candidateをreject / inactive化しない。すべて成功した場合だけSecondary Drawerを閉じ、失敗時はDrawerと既存Primaryを維持して原因と再試行を示す。Secondary Drawer openerはblack Primary + panel icon、Drawer内の登録Actionは通常のblack Primaryとする。成功後は第一Drawerの局所state、一覧thumbnail、関連件数、Publication requirementsを即時更新してTriggerへfocusを戻す。候補取り込みruntimeはVenue / Artist / Exhibitionに接続済みで、Worksは共通選択・永続化境界に対応する一方、候補を生成するingestionは未実装である。

Image Candidate UIのLOCAL QAには`npm run db:seed:admin-image-candidate-local`で決定的なsynthetic fixtureを作成し、`npm run db:cleanup:admin-image-candidate-local`で明示的に削除できる。scriptはLOCAL Supabase URL以外を拒否し、STG / Production dataへ適用しない。

## Venue data review workflow (Order 325 Phase D, acquisition history)

以下はOrder 325 Phase Dで検証した取得・適用capabilityの履歴であり、Order 325.5以降の通常Detail UIからはroutine acquisition actionを外している。API / batch capabilityはData Import / Targeted Resolutionのため保持する。

Venue DataのWikidata flowは`Entity候補取得 → QID採用 / 非採用 → Field preview → Human選択 → Apply → current provenance更新`である。候補取得とQID採用はMaster fieldを変更しない。Wikidata field applyは確定QIDをserverで再取得し、許可fieldとSource priorityを再検証する。`name_native`と`aliases`はHuman review対象に含めない。

Field review capabilityは現在値、取得値、current Source、candidate Sourceと根拠URLを比較し、全対象Fieldを`取得済み / 取得なし / 変更なし / 保護`として扱う。通常Detailではこの取得Actionを開始せず、Data Import / Targeted Resolution側から得た結果を適用する境界として保持する。Data本体の`項目の出典`はBasic form順のcurrent source summaryだけを表示し、history件数が増えてもField rowを重複させない。値があるのにprovenanceがないlegacy値は`不明`、空Fieldは`—`とする。

座標候補は`venue_coordinate_candidates`にSourceごとのjudgmentを保存し、Wikidata identityと独立して採用 / 非採用する。current座標がなくeligible候補が1件なら自動選択し、複数ならHuman判断まで自動選択しない。採用時はcurrent latitude / longitude、coordinate metadata、緯度・経度のprovenanceを更新し、選択候補をaccepted、同Venueの他候補を監査用rowを残したままrejectedへ収束させる。個別の非採用は対象候補だけを更新し、current座標、他候補、Wikidata identityを変更しない。Data内には全候補をinline表示し、`第二Drawerで確認`を置かない。Basicの座標領域だけが同じcomponentを使う`panel=coordinates`第二Drawerへ移動できる。採用成功後はVenue ID付きの`muuzee:venue-coordinate-selected`でマウント中Basic formの緯度・経度と座標Source / Precision hintだけを即時同期し、dirtyな他Fieldは保持する。その後に第二Drawerを閉じ、第一Drawerを再取得してTriggerへfocusを戻す。

公式サイト取得capabilityは既存LOCAL-only crawlerの`selected` modeを含めて保持するが、通常Detailからは起動しない。Batchの`Crawl → CSV → Preview → Confirm`または将来のTargeted Resolution workflowが取得を所有し、Masterへ反映する場合は`official_website` provenanceとfield-level source URLを保持する。

Image Candidateは画像登録sub-tabと`panel=image`で取得経路、探索深度 / 確定QID、一致度、rights、license、source linkを候補単位で示す。Venue Dataから画像・座標search traceやfull threshold tableは除外する。

## Existing feature preservation

Manual Add、CSV Export / Import、API Import、Wikidata Full Sync、Publication、Bulk Publish、Delete Safety、Completeness、Provenance、Venue Enrichment、Coordinate / Image Candidate、Rights、Work Relationは既存APIと操作を維持する。
