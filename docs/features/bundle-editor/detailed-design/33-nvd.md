<!-- detailed-design.md の分割パーツ(NVD。1. ファイル構成 1.36. / 2. データ 2.34. / 3. I/F 3.21. / 4. プログラム 4.75. / 5. 処理フロー 5.58.)。入力の形式・書き出し・地図の代わりが 1 つの機能なので、機能設計 §2.34 と同じく 1 つにまとめる。 -->

### 1.36. NVD で変えるファイル

機能設計 §2.34 と REQ-48〜REQ-51 を受け持つ。§2.2・§3.3・§3.5・§3.6・§4.3・§4.18・§4.24・§5.16 などと違う所は本節に従う。

設計の芯は 2 つある。NVD は「`Bundle.open` が定義のファイルの代わりの値を入れる入力」で、開いた後の経路(計画・worker・書き出し・閲覧)を分岐させない。上面図は「作るのに時間がかかる占有図の素材」で、素材を受け取った後の経路(`mapPlacement`・`MapModel.addImage`・`MapRenderer`)を分岐させない。

| 層 | ファイル | 役割 |
|---|---|---|
| core | `bundle/bundle.ts` | 入力の種類の判定と保持、NVD の写像、型の名前の正規化 |
| core | `errors.ts` | 警告コード `NVD_TOP_IMAGES_COPIED` |
| core | `pipeline/pipeline.ts` | `runExport` がレポートの `warnings` へ注記を足す |
| core | `mask/report.ts`・`project/mask-project.ts` | `reportPathFor`・`defaultProjectPath` が `.nvd` も除く |
| core | `index.ts` | 型 `BundleKind` を出す |
| cli | `commands/export.ts`・`i18n/ja.json` | `renderExport` の末尾の注記、注記と引数の説明の文言 |
| shared | `summary.ts` | `SummaryBundleInfo.kind`、`SummaryDataset.mapFloor` の意味 |
| shared | `protocol.ts` | op `topViewMap`・型 `TopViewAssets`、アプリの警告 `TOP_VIEW_UNAVAILABLE` |
| shared・preload・main | `bridge-api.ts`・`preload/preload.ts`・`main/ipc.ts`・`main/main.ts`・`main/dialogs.ts` | 開くダイアログのフィルタ、`exportOutputDialog` の入力の種類 |
| reader | `summary-builder.ts` | `kind` と `mapFloor` |
| reader | `top-view.ts`(新規) | 段の選択・床の高さ・座標の変換・ノードの順次読み・画素・PNG の純関数 |
| reader | `top-view-host.ts`(新規) | worker を 1 つずつ起こし、止める |
| reader | `top-view-worker.ts`(新規) | worker の入口(配線だけ) |
| reader | `reader-service.ts` | op `topViewMap` の受け口と後片付け |
| renderer | `edit/export-form.ts`・`app/export-dialog.ts` | 既定の出力先と保存のダイアログの種類 |
| renderer | `services/export-session.service.ts`・`app/status-panel.ts` | 書き出した入力の種類、注記とボタンの文言 |
| renderer | `services/cloud-settings.service.ts`・`view/view-controller.ts` | データセットごとの点群の準備の結果 |
| renderer | `map/map-model.ts`・`app/map-panel.ts` | 上面図の対象の決定、要求、表示中の文言、白黒と実物の色の切り替え |
| renderer | `services/top-view-color.service.ts`(新規)・`app.config.ts` | 上面図の色の選択を覚える |
| renderer | `i18n/ja.json` | 文言(§2.34.3) |
| scripts | `scripts/build.ts`・`scripts/package/verify.ts` | `dist/reader/top-view-worker.mjs` の作成と配布物の検査 |

変えないもの:

- `pipeline/plan.ts`・`roundtrip` の経路: エントリをデータセットのフォルダ名で仕分けて残りを写すので、定義のファイルが無いことに影響されない。エントリの名前と順番は今の書き出しのループが保つ。
- `reader/site-model.ts`: `bundle_<serial>/site_model.json` が無ければ階なしで警告なし、という今の動きが NVD の 1 階の扱いになる。
- `reader/project-ops.ts`・`overlap-host.ts`・`overlap-cache.ts`・`thumbs-cache.ts`: 名前はすべて `defaultProjectPath` から派生するので、そこを直せば揃う。
- 識別子の `bundle`(`CommittedEvent.kind`・`OverwriteTargets.bundle`・`summary.bundle` など): 機能の入力全般を指す名前として残す。

### 2.34. NVD のデータ

#### 2.34.1. 入力の種類

- `BundleKind`: `'bundle' | 'nvd'`。持ち主は `SiteInfo.kind` で、`Bundle.kind` はその読み出し。`SummaryBundleInfo.kind` へ写してレンダラへ渡す。
- `Bundle` のサブクラスにしない。違いは開くときの値の写像だけで、開いた後に種類で振る舞いを変えるのは注記と既定の名前だけだから。

#### 2.34.2. サイトの値

写像の表は機能設計 §2.34.2 のとおり。コードの側の取り決め:

- `SiteInfo.entry`: NVD では `<フォルダ>/dataset.json` のエントリ。進捗の段 `open` の `entry` に出る。
- `SiteInfo.serial`: `dataset.dataset_uuid` が空でない文字列のときだけ採り、それ以外はフォルダ名。`serial` はプロジェクトの照合の鍵なので空にしない。
- `DatasetInfo.siteTransform`: 単位行列と並進 0 の `SiteTransformJson` を `siteTransformOf` に通した値。
- `DatasetInfo.panoramaFormatRaw` は元の値、`panoramaFormat` は `equirectangular` を `equirect` にした値。正規化は入力の種類を見ない。

#### 2.34.3. 文言のキー

| 辞書 | キー | 文言 |
|---|---|---|
| CLI | `warning.NVD_TOP_IMAGES_COPIED` | 機能設計 §2.34.5 の文言(接頭の「警告:」を付けない) |
| CLI | `cli.argBundle`・`cli.argExportBundle`・`cli.optExportOutput` | 「bundle か NVD」を指す説明へ直す |
| アプリ | `app.openFilter` | NavVis bundle / NVD |
| アプリ | `app.nvdFilter` | NVD |
| アプリ | `export.nvdNote` | 機能設計 §2.34.5 の文言 |
| アプリ | `export.openExportedNvd` | 書き出した NVD を開く |
| アプリ | `map.topViewBuilding` | 上面図を作っています… |
| アプリ | `map.topViewColorGray` | 上面図: 白黒(押すと実物の色に切り替え) |
| アプリ | `map.topViewColorReal` | 上面図: 実物の色(押すと白黒に切り替え) |
| アプリ | `appWarning.TOP_VIEW_UNAVAILABLE` | 上面図を作れませんでした: {dataset} |

`app.bundleFilter`(NavVis bundle)は bundle の保存のダイアログに残す。

#### 2.34.4. 要約の `mapFloor`

`mapFloor` は「地図を置く階」のまま、求める条件を `hasMap` か「点群と地点を持つ」へ広げる。`hasMap` は素材の有無のままで、上面図の有無を入れない。上面図の対象は `hasMap`・`points`・地点・階から求まるので、要約にフラグを足さない。

#### 2.34.5. 上面図の素材

- 形は `TopViewAssets`: `MapAssets`(`png`・`resolution`・`origin`)に実物の色の PNG `colorPng`(色の属性が無い点群は `null`)を足した型。`png` は白黒で、`origin` の回転は 0。
- PNG は 8 ビット RGBA・インターレース無し。画素の置き方は `mapPlacement` の式に従う。`(x, y)` の点は `i = floor((x − xmin) ÷ res)`、`j = H − 1 − floor((y − ymin) ÷ res)` に入れる。
- `W`・`H` は外接矩形の辺 ÷ `res` の切り上げ(最小 1)。上限の 4096 は `res` を広げて守り、丸めの分は添字を端へ寄せる。
- 不透明度は機能設計 §2.34.9 の式で、点の入った画素の α は 1 以上にする(濃淡の下限で点が消えないように)。95 パーセンタイルは、点の入った画素を点の数の順に並べて 95% 目を含む画素の値(nearest-rank)とする。
- 実物の色の画素: RGB は点の 8 ビットの色(`min(255, floor(元の値 ÷ colorDivisor))`。`CloudStore.node` と同じ式で、`colorDivisor` は `readCloudExtras` の値)の画素ごとの平均の四捨五入。点の入った画素の α は 255。点の入らない画素は RGBA すべて 0(白黒の空の画素の RGB は 255 のまま)。
- 上面図の色の選択: `TopViewColorMode` は `'gray' | 'color'`。localStorage のキー `TOP_VIEW_COLOR_STORAGE_KEY`(`bundle-editor:top-view-color`)へ、`color` のときだけ文字列 `color` を書き、`gray` ではキーを消す。読めない値は `gray`。

### 3.21. NVD の I/F

#### 3.21.1. core と CLI

- `Bundle.kind` と `BundleKind` を足す。`inspect`・`roundtrip`・`export`・`init` の引数と `--json` の形は変えない。レポートの `version` も変えない。
- 警告 `NVD_TOP_IMAGES_COPIED` の `params` は空。レポートの `warnings` にだけ載せ、`onWarning` へは渡さない(§4.75.3)。したがって標準エラーの警告の行にも `--progress-json` の `warning` の行にも出ない。

#### 3.21.2. 読み取りプロセスの op

| op | 引数 | 値 | 誤り |
|---|---|---|---|
| `topViewMap` | `dataset`(データセットの位置) | `TopViewAssets`、作れなければ `null` | 開いていなければ `NOT_OPEN`。範囲外の位置と点群の無いデータセットは呼び手の誤りで `INTERNAL` |

- 要求の優先度は `map` を付けて送るが、読み取りプロセスは `Scheduler` に入れない(§4.75.7)。
- 作れないときの応答は `null` で、警告の有無は §5.58.3 のとおり。

`APP_WARNING_CODES.TOP_VIEW_UNAVAILABLE` の `params` は `dataset`(フォルダ名)。

#### 3.21.3. 読み取りプロセスと worker

- `TopViewWorkerData`: `metadataText`・`hierarchyBytes`・`octreePath`・`floorZ`。材料は `CloudStore.source` がそのまま出す。
- worker へ: `{ t: 'stop' }`。
- worker から: `done`(`png`・`colorPng`・`resolution`・`origin`。2 つの PNG は所有権を移す)、`empty`(範囲に点が無い)、`failed`。`exit`・`error` が先に来たら `failed` と同じに扱う。

#### 3.21.4. ダイアログの口

`exportOutputDialog` に入力の種類を足す(`bridge-api.ts`・`preload/preload.ts`・`main/ipc.ts`・`main/main.ts`・`main/dialogs.ts`)。`ipc.ts` は今の口と同じく、`kind` が `bundle`・`nvd` でなければ「引数が不正」で拒む。フィルタは `nvd` なら `app.nvdFilter` と `nvd`、`bundle` なら今のまま。どちらも「すべてのファイル」を残す。

保存のダイアログの種類を既定のパスの拡張子から決めない。利用者が欄を書き換えると種類がずれるため。

### 4.75. NVD のプログラム

#### 4.75.1. 判定(`StructureReader.readSite`)

`SITE_JSON_RE` の候補が 2 つ以上なら今の誤り、1 つなら今の読み。0 件のときに、`#topFolders` がちょうど 1 つで `<フォルダ>/dataset.json` が `#byName` にあれば NVD の `SiteInfo` を返し、そうでなければ今の `bundle_<serial>.json` の欠落の誤りを投げる。

- 最上位の直下のファイルは判定に数えない(機能設計の条件はフォルダの数と `dataset.json` だけ)。
- `dataset.json` が JSON として読めなければ `#readJson` の今の誤り(`STRUCTURE_MISSING`)で止める。NVD と判定した後の誤りなので bundle の欠落に言い換えない。

#### 4.75.2. データセットの読み(`StructureReader.readDataset` 以下)

`readSite` が決めた種類を `StructureReader` が持ち、次の 2 か所だけが見る。

- `#readSiteTransform`: NVD なら `alignment.json` を読まず単位変換を返す。エントリがあっても読まない。
- `#readVisibility`: NVD でファイルが無ければ警告を出さず `null` を返す。ファイルがあれば今のとおり読み、番号が無い地点の警告も今のとおり出す。

型の名前は `readDataset` の `panoramaFormat` の 1 か所で直す。`NvrArchive`・`MaskServiceHost` の `panos`・`buildSummary` はこの値を読むだけで変えない。

#### 4.75.3. 注記(`runExport`・`renderExport`)

`runExport` は `maskWarnings` を流した後、`buildReport` の前に、`bundle.kind` が `nvd` なら `warnings` の配列の末尾へ `NVD_TOP_IMAGES_COPIED` を直接足す。マスクの有無で分けない。

`warn`(`onWarning` を呼ぶ口)を通さない。通すと CLI は標準エラーの警告の行と完了の表示の末尾の 2 か所に同じ文言を出し、`--progress-json` を読むアプリにも警告が流れて、機能設計が決めた「完了の表示に添える」と別の場所に出るため。

`renderExport` は `report.warnings` にこのコードがあれば、最大メモリの行の後に `warning.NVD_TOP_IMAGES_COPIED` の 1 行を足す。入力の種類を引数に増やさず、レポートの値だけで決める。

#### 4.75.4. 既定の名前

| 関数 | 変更 | 決め方 |
|---|---|---|
| `reportPathFor` | `BUNDLE_SUFFIX` を `.bundle`・`.nvd`(大文字小文字を問わない)に広げる | 出力の名前 |
| `defaultProjectPath` | 除く末尾に `.nvd` を足す | 入力の名前 |
| `defaultOutputPath`(`export-form.ts`) | 引数に種類を足し(省略時 `bundle`)、付ける拡張子を種類で替える | 入力の種類 |

- `reportPathFor` は `core/geometry` からレンダラも使うので、書き出しの実行とダイアログの表示が同じ結果になる。`output-guard.ts` の検査も同じ関数を通る。
- `defaultProjectPath` は `.overlap.bin`・`.thumbs.bin` の名前の元でもある。
- 拡張子を変えた NVD(`a.zip`)は `a_masked.nvd` と `a.zip.mask.json` になる。出力は種類で、隣のファイルは名前で決まり、機能設計 §2.34.1・§2.34.4 のとおり。

#### 4.75.5. ダイアログと状態の欄

- `openBundleDialog`: 最初のフィルタを `app.openFilter` と `bundle`・`nvd` にする。
- `ExportDialog`: `output` の初期値と `exportOutputDialog` の呼び出しに `summary.bundle.kind` を渡す。
- `ExportSession.exportKind`: `submit` が書き出しを始めたときに `summary.bundle.kind` を写す signal。`ExportRow` の形を変えない。
- `StatusPanel.exportRow`: `done` の行で `exportKind` が `nvd` なら注記(`export.nvdNote`)を出し、ボタンの文言を `export.openExportedNvd` にする。

種類を描画のときの要約から引かない。書き出した後に別の入力を開くと、行の残りと今の要約の種類が食い違うため。

#### 4.75.6. 上面図の計算(`reader/top-view.ts`)

いずれも純関数か、外部に触れないクラスで、worker と試験が同じものを使う。

- `pickTopViewNodes(nodes)`: `HierarchyNode` の名前の長さ − 1 を段とし、機能設計 §2.34.8 の累計で最も深い段を決めて、段とノード名(点の数 0 を除く)を返す。読む前に決まる。
- `topViewFloorZ(panoramas)`: `PanoramaInfo.footprint` の z、無ければ `position` の z − 1.7 の中央値(偶数個は中の 2 つの平均)。空なら `null`。どちらもデータセット座標で、八分木の点と同じ座標系。
- `TopViewCanvas`: 選んだノードの点の数の和で xy の `Float64Array` を確保し、`add(positions, colors)` が高さの範囲(両端を含む)の点だけ溜める。コンストラクタの `colorDivisor` が数のときだけ、同じ容量の 8 ビットの色の `Uint8Array` も確保して溜める。`finish(spacing, level)` が外接矩形・`res`・画素の数え・不透明度を求めて白黒の `rgba` と実物の色の `colorRgba`(色を溜めないなら `null`)を返す。点が無ければ `null`。
- `encodeRgbaPng(width, height, rgba)`: `node:zlib` の `deflateSync` と `crc32` で書く。
- `scalePositions(ints, scale, offset)`: 整数の座標に `scale`・`offset` を当てたデータセット座標を返す。
- `buildTopView(source)`: 選んだノードを順に読み(読む口 `readNode` は `source` で受け、位置と色を返す)、`TopViewCanvas` へ渡して worker の応答の形(`done`・`empty`・`failed`)で返す。`source.colorDivisor` が `null` なら色を溜めず `colorPng` は `null`。1 ノードでも例外なら `failed`。ノードの間で `stopping` を見て、止めるなら `null`。

`res` は外接矩形の後でしか上限を判定できず、外接矩形は高さで絞った後でしか決まらないので、点を溜めてから画素を数える 2 段にする。溜める量は機能設計 §2.34.8 の点の数が上限で、画素の配列も上限の辺で頭打ちになる。

色の増分を抑えるため、色は 16 ビットのまま溜めず 8 ビットで 1 点 3 バイトにする。平均は `Uint32Array` 1 本(1 画素 4 バイト)を R・G・B の 3 回使い回して求め、3 チャネル分を同時に持たない。点の色の和は 8 ビットなので、1 画素に 1,600 万点入っても桁あふれしない。

読み取りプロセスでは sharp を読み込まない(ネイティブのライブラリを持ち込むのはマスクのヘルパーと書き出しの worker だけに留める)。PNG の書き出しに要る機能はこれだけなので自前で書く。

#### 4.75.7. worker と読み取りプロセス(`top-view-host.ts`・`top-view-worker.ts`・`reader-service.ts`)

- `top-view-worker.ts`: 配線だけ。`PotreeCloud.open` で開き、`readCloudExtras` で `spacing`・`colorDivisor` を得て、`readDecompressed`・`decodeNode` を読む口と `stop` の印を `buildTopView` へ渡す。`metadata.attributes` に `rgb` が無ければ `colorDivisor` を `null` で渡す。開けないときは `failed`。
- `TopViewHost`: `OverlapHost` と同じく起こす口を差し替えられる(`ReaderServiceOptions.topViewSpawn`)。`build` は worker を 1 つ起こして結果を返し、`shutdown` は走っている worker に `stop` を送って待ち、返らなければ打ち切る。
- `ReaderService`: `topViewMap` は `#dispatch` で受け、`#topViewQueue`(`SerialQueue`)で 1 つずつ走らせる。`shutdown` は `#overlap` の後、`clouds.close` と作業領域の削除の前に `TopViewHost.shutdown` を呼ぶ(Windows で開いたままのファイルを消さないため)。
- 床の高さの対象: `summary.panoramas` の `floor` が `mapFloor` と同じ地点。`mapFloor` が `null` か、同じ階の地点が無いとき(`datasetMapFloor` は階に入る地点が無くても 0 を返す)は全地点。

`Scheduler` に入れない理由: `map` は `cloudNode`・`prefetch` と同じ低い枠で同時に 1 つなので、時間のかかる仕事が枠を持つと点群のノードもサイト地図のタイルも止まる。機能設計 §2.34.10 の「他の要求を止めない」を優先し、「地図の素材の優先度」は `client.request` の値として残す。順番は専用の列で守る。

`OverlapHost` の worker に相乗りしない。あちらは全ノードを段ごとに数え続ける常駐で、止める時機も結果の形も違い、上面図は 1 枚作れば終わるため。`mapAssets` を延ばして上面図を返す案も、同じ枠の問題と「素材を読むだけで短い」という前提が崩れるので採らない。

#### 4.75.8. 準備の結果の通知(`CloudSettings`・`ViewController`)

`CloudSettings.cloudStates`: `{ summary, states }`(`states` はデータセットの位置 → `ready` か `failed`)か `null`。`#startBackground` の `then` の 2 つの枝が更新し、`prepared` を `null` へ戻す所で `null` に戻す。今の `prepared` は数だけで、どのデータセットが終わったかを持たないので足す。

値に `summary` を含めるのは、`MapPanel` の effect と `ViewController` の effect の順序によらず、前の入力の結果を新しい要約へ当てないため。`MapPanel` は `summary` が今の要約と同じ値だけを読む。

#### 4.75.9. 対象と要求(`map-model.ts`・`MapPanel`)

- `initialTopView(summary)`: `hasMap` でなく、`points` が `null` でなく、地点を持ち、`initialOccupancy` と同じく地図の階がサイト地図を使える階でないデータセット。
- `topViewOnGiveUp(summary, floor)`: `occupancyOnGiveUp` と同じ関係で、同じ前提のうち `mapFloor` がその階のもの。
- `mapSource` は変えない(呼び手が見るのは `site` かどうかだけ)。`MapRenderer` も変えない。

`MapPanel` の状態:

- `#topViewWanted`: 求めるが結果が出ていないデータセットの集合。`#onSummary` で空にして `initialTopView` を入れ、`#onGiveUp` で `topViewOnGiveUp` を足す。
- `#syncTopViews`: `cloudStates` と `#topViewWanted` を突き合わせ、`ready` なら要求し、`failed` なら集合から外す。`cloudStates` の effect・`#onSummary`・`#onGiveUp` から呼ぶ。諦めた階の対象がすでに `ready` なら、その場で要求する。
- `topViewBuilding`: 集合が空でない間だけ真の signal で、`map.topViewBuilding` を出す。文言の要素は `pointer-events: none`。
- `#loadOccupancy` の復号から `addImage`・`fit`・`ensureVisible`・`#redraw` までを `#placeMap` に切り出し、占有図と上面図で共用する。違いは復号の失敗の警告コードだけ。
- 不変条件: 同じデータセットを占有図と上面図の両方で求めない(`hasMap` で排他)。`#bitmaps` の鍵はデータセットの位置のまま。応答は `#loadToken` で古いものを捨てる。
- `#topViews`: データセットの位置 → 上面図の版の状態(2 つの PNG・今 `#bitmaps` にある版 `shown`・復号に失敗した版・復号中の印)。応答が届いた所で入れ、`#onSummary` で空にする。占有図は入らないので切り替えの対象にならない。
- `#settleTopView`: 今の選択と状態から出すべき版を決め、`shown` と違う間だけ復号する。最初の 1 枚は `#placeMap` を通し(`addImage`・`fit`・`ensureVisible`)、以後は `#swapTopView` が `#bitmaps` の画像を差し替えて前の画像を閉じ、`#redraw` だけを呼ぶ。1 データセットにつき同時に 1 つで、復号の間に選択が変わったら終わった後に決め直す。実物の色の復号に失敗した版は `TOP_VIEW_UNAVAILABLE` を足して以後選ばない。
- `TopViewColorService.mode` の effect が全データセットへ `#settleTopView` を呼ぶ。`#placeMap` は復号の成否を真偽で返す。
- `topViewColorShown`: `MapModel.images` のうち、`#topViews` にあって実物の色を使え(`colorPng` があり復号に失敗していない)、`MapModel.isImageShown` が真のものがあるかを持つ signal。表示中の階が変わる `#applyFloors` と `#settleTopView` の後に更新する(`#updateTopViewColorShown`)。
- ボタン `map-top-view-color`: `be-background-color-button` の右に置き、歯車(`cloud-display-toggle`)と同じ作り(半透明の地・`on` でアクセントの色)のアイコンのボタンにする。`data-mode`(`gray`・`color`)と `aria-pressed`(実物の色のとき真)を持ち、押すと `TopViewColorService.toggle`。

`TopViewColorService`(`services/top-view-color.service.ts`)は `ViewBackgroundService` と同じく `app.config.ts` で localStorage を渡して作る。読むのは作るときの 1 回で、`getItem` が投げたら `gray` で始め、`setItem`・`removeItem` が投げたら無視する。`ProjectStore`・`EditHistory`・書き出しへ渡さない。

図を読み取りプロセスに残さない。レンダラの `ImageBitmap` だけが持ち、`#onSummary` で閉じる。プロジェクト・編集の状態に触らないので未保存の印と書き出しに関わらない。

### 5.58. NVD の処理フロー

#### 5.58.1. 開く

1. `Bundle.open` が `readSite` で種類を決め(§4.75.1)、データセットを読む(§4.75.2)。
2. アプリは今の順で `readSiteModel`(階なし)・`readSiteMaps`(階なしなので空)・`readMapYaml` を流し、`buildSummary` が `kind` と `mapFloor` を入れる。
3. CLI は `Bundle` を受けて今の表示をする。

#### 5.58.2. 書き出す

1. CLI の `export` またはアプリの `ExportSession.submit` が今の手順で流す。出力とレポートの名前は §4.75.4。
2. `planEntries` と `writeMaskEntries` は元の順で書き、計画に無いエントリは `copyEntry` で写す。定義のファイルを足す処理はそもそも無い。
3. `runExport` が注記を足してレポートを書く(§4.75.3)。CLI は `renderExport`、アプリは完了の行で知らせる。

#### 5.58.3. 上面図

機能設計 §2.34.10 のシーケンス図の実装の順は次のとおり。

1. `MapPanel.#onSummary` が `#topViewWanted` を作る。
2. `ViewController.#startBackground` が点群を準備し、結果を `cloudStates` へ書く。
3. `#syncTopViews` が `ready` の対象へ `topViewMap` を送る。
4. `ReaderService` が列の順番で `CloudStore.source` と床の高さを取り、`TopViewHost.build` を呼ぶ。
5. 応答を `#placeMap` が置き、対象を集合から外す。

| 場合 | 読み取りプロセス | レンダラ |
|---|---|---|
| 点群か地点が無い | 呼ばれない | 対象に入らない |
| 準備に失敗した | 呼ばれない(`CloudStore` が警告済み) | `failed` で外す |
| `source` が要求の時点で失敗した | `null`、追加の警告なし | 外す |
| 床の高さが決まらない | `null`、警告なし | 外す |
| 範囲に点が無い・`failed`・worker の異常終了 | `TOP_VIEW_UNAVAILABLE` を送って `null` | 外す |
| PNG の復号に失敗した | — | `TOP_VIEW_UNAVAILABLE` を足して外す |
| 実物の色の PNG の復号に失敗した | — | `TOP_VIEW_UNAVAILABLE` を足し、白黒を出す(出ていればそのまま残す) |
| 要求そのものが拒否された(読み取りプロセスの終了など) | — | 外す。警告は今の読み取りプロセスの終了の知らせに任せる |

作り直しは行わない。外した対象は同じ入力の間に再び求めない。
