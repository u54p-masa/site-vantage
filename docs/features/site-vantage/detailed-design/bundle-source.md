<!-- detailed-design.md のパーツ(§72 手元の bundle を開く)。節番号(§)は通し番号。目次: ../detailed-design.md -->

## 72. 手元の bundle を開く

上位は統合の手順 3 の設計(`docs/integration-step3-design.md`)の §5。今のサイトは IVION のサーバからしか読めない。手元の bundle(bundle-editor の zip)を開く入口を足し、サイトを開いた後の層(`Backend` の受け口・`ViewerService` など)は、出所が IVION のサイトか bundle かを知らずに、同じ口 `SiteSource` で読む。

### 72.1. サイトの読み込みの口 `SiteSource`

#### 72.1.1. ファイル構成

| ファイル | 中身 |
|---|---|
| `src/main/site-source.ts`(新規) | 型 `SiteSource`(実行時の値を持たない) |
| `src/shared/bridge-api.ts` | 型 `SiteCapabilities` と値 `IVION_CAPABILITIES`・`BUNDLE_CAPABILITIES` |
| `src/main/site-session.ts` | `SiteSession` が `SiteSource` を満たす(`implements PinSource, SiteSource`)。`capabilities = IVION_CAPABILITIES` のほかは変えない |
| `src/main/ipc.ts` | `Backend` が開いているサイトを `SiteSource` で持つ(§72.1.4) |

`site-source.ts` と `site-session.ts` は互いを型だけで読む(`import type`)。

#### 72.1.2. `SiteSource` の関数

`SiteSession` の公開の関数のうち、出所に依らず使うものだけを入れる。

| 名前 | 使う所 |
|---|---|
| `handle`・`siteId` | 取り回し番号の照合(`#open`)・PIN の行の名前・計測の口 |
| `capabilities` | 出所で使える機能(§72.1.3) |
| `listDatasets()`・`datasetViews()` | `site:open` の一覧・パノラマの一覧の読み手(`PanoSourcePort`) |
| `openDataset(datasetId)` | `dataset:open` |
| `readHierarchy(request)`・`readNode(request)`・`cancel(requestIds)` | `cloud:read-hierarchy`・`cloud:read-node`・`cloud:cancel` |
| `datasetVersionOf(datasetId)` | 簡易物理の索引の鍵の版(§65.5) |
| `gridmapPath(datasetId)` | 2D フロアマップの読み手(`GridmapSource`) |
| `readSiteModel()`・`readGeoRef()` | `site:model`・`site:geo-ref`、メッシュ・BIM の階の読み直し |
| `listPois()`・`readPoiIcon(iconId)` | `pois:list`・`poi:icon` |
| `readApi`・`probe`・`fetchTo`・`close` | `PinSource` から取る。パノラマ・地図の読み手と、サイトを閉じるとき |

`listDatasets` は引数を取らない形で入れる。`SiteSession.listDatasets(oldVersion, preserve)` の引数は IVION の版の判定のためのもので、省けば今と同じ値になる。

#### 72.1.3. 機能の有無 `SiteCapabilities`

| 項目 | 意味 | `IVION_CAPABILITIES` | `BUNDLE_CAPABILITIES` |
|---|---|---|---|
| `poi` | POI の表示と書き込み | true | false |
| `geoRef` | 地理座標 | true | false |
| `cache` | キャッシュ・PIN・オフライン | true | false |
| `aiLabel` | AI ラベル | true | true |
| `mesh` | メッシュ化とタイル化メッシュ | true | true |
| `bim` | BIM(オブジェクト化) | true | true |
| `plate` | プレート | true | true |
| `model3d` | 3D モデルの配置・ライブラリ・簡易物理 | true | true |
| `mask` | マスクの編集と書き出し(bundle-editor のプロジェクト。§73.3) | false | true |
| `overlap` | 重なりの整理(§74.3.3) | false | true |

2 つの値は凍らせた(`Object.freeze`)ものを共有する。bundle で偽なのは `poi`・`geoRef`・`cache` だけ(§72.7.6)。`aiLabel`・`mesh`・`bim`・`plate`・`model3d` は統合の手順 6 で真にした(§72.10)。

#### 72.1.4. `Backend` の持ち方と、IVION にしか無い操作

- `#session: SiteSource | null` が開いているサイトの口で、`#ivion: SiteSession | null` は IVION のサイトのときだけ、`#bundle: BundleSession | null` は bundle のときだけ同じものを指す(§72.6.4)。サイトを開くと `#session` と出所の方に入れ、閉じると全部を null にする。
- `#open(handle): SiteSource` は今までどおり、開いているサイトの番号でなければ `aborted`。
- IVION にしか無い操作は `#ivion` から呼ぶ。手で番号を受ける操作は `#openIvion(handle): SiteSession` を通し、開いているサイトの番号でなければ `aborted`、サイトは開いているが `#ivion` が null なら `unsupported` で断る。

| 操作 | 通る口 |
|---|---|
| `pois:create`・`pois:update`・`pois:delete`・`pois:groups` | `#openIvion` |
| `cache:pin` | 番号の照合(`invalidArgument`)の後に `#openIvion` |
| オフラインの切り替え(`#evaluate` の `goOffline`・`goOnline`・`offline`) | 選択中の入口がそのインスタンスのときだけ `#ivion` を使う。オフラインへ移るとき `#ivion` が null(サイトを開いていない)か PIN の無いサイトならサイトを閉じる。bundle を選んでいる間は選択中の ID が bundle の行の ID なので、IVION のインスタンスの状態が変わっても bundle は閉じない(UT-9328) |
| PIN が無くなったときの閉じ(`#closeIfOfflinePinGone`) | `#ivion`(null なら何もしない) |
| AI ラベル・プレート・メッシュ・タイル化メッシュ・BIM への `siteOpened` | `#session`(出所に依らない。bundle は `BundleSession`。§72.10.3) |
| ビューア(`ViewerService`)への `siteOpened` | `#session`(出所に依らない) |

### 72.2. core を読む口

bundle の読み取りプロセスが bundle-editor の core から使うものは、`src/main/bundle/reader/be-read.ts` の 1 ファイルを通して import する(ほかのファイルは core のパスを書かない)。

- 読むのは core の読むだけの入口 `packages/core/src/read.ts` だけ。この入口は sharp を辿らないので、SiteVantage の束に native の依存が入らない。
- 別名(alias)ではなく相対パスで読む(§15.13 の `shared/be-core.ts` と同じ理由: ビルドのスクリプトと E2E は src を Node でそのまま読むので、別名は解決できない)。`@bundle-editor/core` を `packages/app` の依存に足さない。
- 中身は値の再 export と型の再 export だけで、読み取りプロセスと試験が使うものだけを出す: 値は `Bundle`・`BundleEditorError`・`ERROR_CODES`・`ZipReader`・`mapEntries`・`readSiteMaps`・`readSiteModel`、型は `MapEntries`・`SiteTransformJson`・`ZipEntry`。core の側の決まりは bundle-editor の詳細設計 §1.37。core の読み方を変えるときは、このファイルだけを直す。

### 72.3. 読み取りプロセスと、main との間の型

bundle の zip を読むのは、main が Electron の `utilityProcess` で起こす別のプロセス(読み取りプロセス)。bundle を開くたびに起こし、閉じたら止める。core(§72.2)で読み、main へは復号した値ではなくバイト列を返す。

#### 72.3.1. ファイル構成

| ファイル | 中身 |
|---|---|
| `src/main/bundle/reader-protocol.ts` | main との間の型(実行時の値を持たない) |
| `src/main/bundle/reader/bundle-reader.ts` | `BundleReader`(Electron に依らない中身)と `NVR_KEEP`・`EXTRACT_NOTIFY_MS` |
| `src/main/bundle/reader/work-store.ts` | 作業フォルダ(§72.4) |
| `src/main/bundle/reader/reader-entry.ts` | 入口。`process.parentPort` と `BundleReader` をつなぐだけ(カバレッジに数えない) |
| `scripts/build.ts` | `reader-entry.ts` を `dist/main/bundle-reader.mjs` へ束ねる(`platform: 'node'`・`format: 'esm'`、external は electron だけ)。core の依存(yauzl・fast-png など)は直下の `node_modules` から解決し、sharp は辿らない(UT-9280) |

`MessagePort` は受け渡さず、`parentPort.postMessage` だけを使う。入口は `parentPort` に聞き手を置いた直後に起動の合図 `ready` を 1 度だけ送り(UT-9339)、`closed` を送ったらプロセスを終える。

#### 72.3.2. 要求と応答

| main → 読み取り(`ToReader`) | 読み取り → main(`FromReader`) |
|---|---|
| `open`(`id`・`path`・`workRoot`・`workLimitBytes`) | `opened`(要約 `BundleSummary`)か `failed` |
| `read`(`id`・`file: BundleFileRef`・`offset`・`length`) | `bytes` か `failed` |
| `cancel`(`id`) | その番号へ `failed`(`aborted`)。後から出た結果は捨てる。取り消された `open` は、開き終えた bundle を閉じて状態を残さず、解凍を始めない(次の `open` で開ける。UT-9324) |
| `close` | 解凍を止め、待っている要求を全部 `failed`(`aborted`)にしてから `closed` |
| — | `extract`(解凍の進み具合。§72.4) |
| — | `ready`(起動の合図。入口が送る。§72.5.1) |
| `projectLoad`(`id`) | `project`(`path`・`state: ReaderProjectState`)か `failed`。開いている bundle の隣のプロジェクトのファイルを読む(§73.2) |
| `projectSave`(`id`・`volumes`) | `saved` か `failed`。読んだプロジェクトの `volumes` だけを替えて書く(§73.2) |
| `projectReset`(`id`) | `saved` か `failed`。空のプロジェクトで置き換えて書く(§73.2) |
| `checkOutput`(`id`・`output`) | `outputChecked`(`check: ReaderOutputCheck`)か `failed`。書き出しの出力先の確かめ(§73.2) |

- `BundleFileRef` の位置: `dataset` は `summary.datasets`、`pano` は `datasets[dataset].panoramas`、`map` は `summary.tiledMaps` の位置。
- 要約: 中身の種類 `kind`(`'bundle' | 'nvd'`。§75.1.1)。データセットの行は `dataset.json` の name(空ならフォルダ名)、`site_transform`(r11…tz)、点群の metadata のバイト列と `hierarchy.bin`・`octree.bin` の解凍後の大きさと解凍済みか(`ready`)、パノラマ(`info.list` の番号・`.nvr` の大きさ・core の `sitePosition`・`siteQuaternion`・`siteFootprint`・hidden。不明は false)、グリッドマップの 2 ファイルの大きさ、上面図を作るか(`topView`。上面図は §76.2)。階は core の `readSiteModel`(`building` は `buildingName`)、カラーの地図は `readSiteMaps` で階と対応したものだけ(`floor` は階の位置、`size` は `maps-<floor_id>.nvr` の解凍後の大きさ)。
- 警告は文字列で返す: core の警告は `<code> <params の JSON>`、読めない `site_model.json` は `SITE_MODEL_UNREADABLE {"entry":…}`、読めない `info.xml` は `SITE_MAP_INFO_UNREADABLE {"entry":…}`(bundle-editor のアプリと同じ名前)。先頭の語がコードで、main は件数とコードだけを記録に出す(§72.6.4)。
- 要約は bundle の名前(`bundle_<serial>.json` の `name`)を持たない(main の誰も使わない。入口の行の名前はファイル名。§72.6.2)。

#### 72.3.3. `BundleReader` の動き

- 要求は待ち行列に並べず、来た順にそれぞれ非同期に処理する。点群のノードの読みが、パノラマの読みや解凍の後ろに並ばない(UT-9279)。`handle` は応答を送り終えてから返る(入口は返りを待たない)。
- **開く**: `Bundle.open`(NVD も同じ道で開く。§75.1)→ serial が空(前後の空白を除いて空)なら `invalid`(`code: 'SERIAL'`。記録の鍵が全部同じになるため。§72.6.1。作業フォルダは作らない。UT-9351)→ `readSiteModel`・`readSiteMaps`・`mapEntries` → `WorkStore` の `sweepParts`・`prepare`・`evict`(§72.4)→ 空きの確かめ(足りなければ古い作業フォルダを消して確かめ直す。§72.4)→ `opened` を送る → 点群を持つデータセットを位置の順に 1 つずつ解凍する。1 つの読み手が同時に開く bundle は 1 つで、開いている(開いている途中の)ときの `open` は `invalid`。開いている途中に `close` が来たら、開いた bundle を閉じて `aborted` を返す。
- **範囲を読む**: `cloud` はそのデータセットの解凍が済むのを待ち、開いたままのファイル(データセットとファイルごとに 1 つ)から範囲で読む。`pano`・`tiledMap` はエントリを丸ごと解凍して、最近使ったものから `NVR_KEEP`(4)本まで持つ(読み込み中の Promise を共有し、失敗は控えない)。`gridmap` はエントリを丸ごと読む。返すバイト列は範囲だけを写したもの(`postMessage` は元の大きな `ArrayBuffer` ごと写すため)。範囲がファイルの外・負・整数でない・知らない位置・`cloud` の `file` が `hierarchy`・`octree` でない・`gridmap` の `file` が `png`・`yaml` でない(UT-9352)・開いていないときは `invalid`。解凍に失敗したデータセットの `cloud` の読みは、その解凍の誤りで返る。
- **閉じる**: bundle を閉じる(解凍のストリームが壊れて解凍が止まる)→ 解凍が終わるのを待つ → 開いたファイルを閉じ、作業フォルダの**自分の名前の** `.part`(§72.4)を消す → `closed`。同じ作業フォルダで解凍しているほかの読み手(同じ bundle を選び直したときの新しい読み取りプロセス)の書きかけは消さない(UT-9348)。製品の解凍の道(`extractToFile`)のまま途中で閉じても、`closed` が来て `.part` は残らない(UT-9349)。
- **誤り**: core の `BundleEditorError` は `INPUT_NOT_FOUND` を `notFound`、ほかを `invalid` にし、`code` に core のコードを入れる。プロジェクトの口の `denied`(書けない)と `PROJECT_NOT_LOADED` は §73.2。知らない例外は `internal`。`handle` は例外を外へ投げない(読み取りプロセスを落とさない)。`send` が投げても握りつぶす。
- **差し込み口**(`BundleReaderDeps`): `store` は作業フォルダを作る関数(試験が空きを偽物にする。UT-9274)。`extract` は 1 エントリを `.part` へ解凍する関数で、既定は `ZipReader.extractToFile`。試験が解凍を途中で止めるため(閉じたときの後始末 UT-9273、取り消し UT-9278、読みの順 UT-9279)だけに差し替える。製品の入口(`reader-entry.ts`)はどちらも渡さない。

### 72.4. 作業フォルダ

`hierarchy.bin`・`octree.bin` を解凍して置く所。`workRoot`(main が決める。アプリのデータの置き場の下)の下に、bundle ごとのフォルダ `<workRoot>/<workKey>/` を作る。**閉じても消さず**、次に同じ bundle を開いたら使い回す。

- `workKey`: `sha256("<path>\n<size>\n<mtimeMs>")` の 16 進の先頭 32 字。パス・大きさ・更新時刻が同じなら同じ bundle とみなし、どれかが違えば別のフォルダで解凍し直す(古いフォルダは上限で消える)。
- フォルダの中: `meta.json`(`lastUsed`・パス・大きさ・更新時刻)と `d<データセットの位置>-hierarchy.bin`・`d<…>-octree.bin`(`workFileName`)。名前は `workFileName` だけで決め、zip のエントリの名前を使わない(§72.8)。
- 解凍は `<名前>.<tag>.part`(`partFileName`)へ書き、済んだら名前を替える。`tag` は読み手(`BundleReader`)ごとに生成のときに 1 つ決める値(`<pid>-<乱数 8 桁の 16 進>`)。同じ bundle は同じフォルダ・同じ名前を使うので、読み手ごとの値を入れて、前の読み手の後始末(閉じるときと解凍の `finally` の削除)が新しい読み手の書きかけを消さないようにする。読み手が消すのは自分の `tag` の `.part` だけ。済んだかどうかは、名前が在って大きさが解凍後の大きさと一致するか(`has`)で見る。
- 置き場: `workRoot` は `userData/bundle-work`(§72.6.6)。
- アプリの起動のとき: main が `WorkStore.sweepParts` を 1 回呼び、根の下の全部の `*.part`(前の起動で途中で止まった解凍の残り)を消す。待たずに流し、失敗は握りつぶす(§72.6.6)。
- 開くとき: `sweepParts`(根の下の全部のフォルダの `*.part` を消す。名前の `tag` に依らず全部。起動の後に止まった解凍の残り)→ `prepare`(フォルダを作り、`lastUsed` を今にする)→ `evict`(合計が `workLimitBytes` を越えていたら、`lastUsed` の古いフォルダから消す。開くフォルダは越えていても消さない。`meta.json` の無いフォルダは一番古いものとして扱う)。
- 上限は `BUNDLE_WORK_LIMIT_BYTES`(20 GiB)。main が `open` の `workLimitBytes` で渡す。
- 空きの確かめ: まだ解凍していないファイルの解凍後の大きさの合計を `need` とし、`need > 0` のとき `need + WORK_FREE_MARGIN_BYTES`(512 MiB)を空き(`statfs` の `bavail × bsize`)と比べる(`WorkStore.reclaim`)。足りなければ、開くフォルダ以外の作業フォルダを `lastUsed` の古い順に 1 つずつ消し(`meta.json` の無いフォルダは一番古い)、そのたびに空きを確かめ直す。足りた所で止める。全部消しても足りなければ、bundle を開かずに `noSpace` を返す(`needBytes` は `need + 512 MiB`、`freeBytes` は最後に確かめた空き)。断るときは、`prepare` が作った開くフォルダも、`meta.json` のほかに何も無ければ消す(`WorkStore.removeIfEmpty`。UT-9350)。全部が解凍済みなら確かめない。作業フォルダの合計が上限(`evict`)未満でディスクが詰まっていても、使い回し用の古い解凍物を消して開けるようにするため(作業フォルダを画面から見る・消す手段は無い)。
- 進み具合: データセットの解凍を始めるときに `extract`(`running`)を 1 つ送り、その後は `EXTRACT_NOTIFY_MS`(200 ms)ごとに `.part` の大きさを見て送る。`done` は書いたバイト数(済んでいるファイルの分を含む)、`total` はそのデータセットの 2 ファイルの解凍後の大きさの合計。済めば `done`、失敗すれば `failed`(`error` つき)。閉じて止まったときは送らない。全部が解凍済みのデータセットは何も送らない(要約の `ready` が真)。

### 72.5. main の側: `BundleSession`

読み取りプロセス(§72.3)への要求を、サイトの読み込みの口 `SiteSource`(§72.1)へ当てはめる。`Backend` への配線は §72.6。

| ファイル | 中身 |
|---|---|
| `src/main/bundle/reader-client.ts` | `BundleReaderClient`(読み取りプロセスとの話し口)・`ReaderChild`・`ExtractEvent`・`READER_START_TIMEOUT_MS`・`READER_CLOSE_TIMEOUT_MS`・`readerFailure` |
| `src/main/bundle/bundle-rows.ts` | 要約 → IVION の応答と同じ形の本文(`buildBundleRows`)・`BUNDLE_SITE_ID`・`IMAGE_ID_STRIDE`・`datasetIdOf` |
| `src/main/bundle/bundle-session.ts` | `BundleSession`(`SiteSource` を満たす)・`GRIDMAP_PATH` |

#### 72.5.1. 読み取りプロセスとの話し口 `BundleReaderClient`

- `ReaderChild` は読み取りプロセスを包んだもの(`postMessage`・`message` と `exit` の聞き手・`kill`)。製品では `utilityProcess` を包み(§72.6)、試験は偽物(`test/main/bundle/reader-harness.ts`。値を `structuredClone` で写して次のマイクロタスクで届ける)を渡す。
- `open`・`read` は番号を付けて送り、同じ番号の `opened`・`bytes`・`failed` で終える。応答が送った呼び出しの中で返っても受けられるよう、控えてから送る。`extract` は `onExtract` へ渡す(閉じた後は渡さない)。
- `read` の `signal` で切ると `cancel` を送り、その場で `aborted` で終える(後から来た応答は捨てる)。切ってある `signal` では送らない。
- 子が `exit` したら、待っている要求を全部 `invalid` で終え、その後の要求も `invalid`(アプリは落とさない)。コンストラクタの 3 つ目の引数 `onExit` を 1 度だけ呼ぶ(`close` の後の `exit` でも)。呼び手は `BundleSession.noteReaderExit` へつなぐ(§72.5.3)。
- 起動の合図: 作った時から `READER_START_TIMEOUT_MS`(10 秒)の間に `ready` も `exit` も来なければ、`kill` して `exit` と同じに終える(待っている要求とその後の要求は `invalid`、`onExit` を 1 度。UT-9338)。要求は合図の前でも送る(子は聞き手を置くまで届いたものを溜める)。`ready` の後は時間切れが無い(`open` そのものには時間を限らない。大きい bundle やネットワークのドライブで遅いことがあるため)。入口が読み込みで落ちる(例外・束の不具合・ファイルが無い)ときは `exit` が数十ミリ秒で来るのでそちらで終わり、落ちずに聞き手を置けない子(中身の無い入口など)だけがこの時間切れで終わる(タスク 6 の手での確かめで、空の入口は `exit` も `error` も来ないまま残ることを見た)。`close()` を呼べば時間切れは止める。
- `close()`: 待っている要求を `aborted` で終え、`close` を送る(合図の前でも)。`closed` か `exit` が来るか、`READER_CLOSE_TIMEOUT_MS`(3 秒)が過ぎるまで待ち、時間切れのときだけ `kill` する。読み取りプロセスの入口は `closed` を送った直後に終わるので、`closed` が届かずに `exit` だけが来ることがある。`exit` の後は `kill` を呼ばない。2 度目からは何もしない。閉じた後の要求は `aborted`。
- `ReaderError` → `IvionError`(`readerFailure`): `notFound`・`invalid`・`aborted` は同じ種類、`internal` は `invalid`(NVD を断る `unsupported` は §75.1.1 で消した)。`noSpace` は `needBytes`・`freeBytes` を `stats`(`{ needBytes, freeBytes }`)に載せる(画面が要る大きさと空きを出すため。数が無ければ `stats` を置かない)。`IvionError` は `stats` を持ち、`toResultError()` がそのまま載せる。

#### 72.5.2. IVION と同じ形の本文 `bundle-rows.ts`

今の読み手(`pano-source.ts` の `parseImageRow`・`listPanoramas`、`tiled-map.ts` の `parseTiledMaps`、`site-model.ts` の `parseSiteModel`)は IVION の JSON を解く。`buildBundleRows(summary)` が、要約からそれと同じ形の本文を作る。

| 作るもの | 値 |
|---|---|
| データセットの行 | `id` は `datasetIdOf(位置)`(位置 + 1)、`label` は `name`。`cloud` があれば `streamable: true`、無ければ `streamable: false`・`reason: 'notPotree2'` |
| `images` の行 | `id` は `datasetIdOf(位置) × IMAGE_ID_STRIDE(1,000,000) + index`、`dataset_id`、`storage_file_path` は `d<位置>/pano/<index>.nvr`、`hidden`、`scs_location` は `position`、`scs_orientation` は `quaternion`、`scs_floor_location` は `floor`(null なら項目を置かない)。`.nvr` の無い(`size` が null)パノラマ、`index` が `IMAGE_ID_STRIDE` 以上のパノラマ(ID が隣のデータセットと重なる)、同じデータセットで同じ `index` の 2 つ目は行にしない |
| `tiled_maps` の行 | `id` は地図の位置 + 1、`floor_id` は `floors[map.floor].id`、`type: 'TILED_PYRAMID'`、`outdoor: false`、`storage_file_path` は `<BUNDLE_SITE_ID>/maps/b/<地図の位置>.nvr`、`map_size_m` は `tileSize`、`tile_size_px` は `tileSizePx`、`max_depth` は `depth`、`quadtree`、`scs_location` は `[offset[0], offset[1], floors[map.floor].zMin]`、`scs_orientation` は `[cos(orientation / 2), 0, 0, sin(orientation / 2)]`(読み手の `yaw = 2 atan2(qz, qw)` で `orientation` に戻る)。階の `id` が空の地図は行にしない |
| `site_model` | 建物の名前(`building`)ごとに `{ name, children: [階…] }` にまとめる(最初に出た順)。`building` が null の階は最上位に置く。階は `{ id, name, scs_z_min: zMin, scs_z_max: zMax, scs_polygon: polygon }` |

- パスは zip のエントリの名前ではなく、位置から作る(今の読み手の `isPanoPath` と `tiledMapPrefix(path, BUNDLE_SITE_ID)` を通る形)。`panoByPath`・`mapByPath` がパスから要約の位置を引く。
- **組み直しを 1 ファイルに閉じる理由**: 型付きの行を返す口を作ると、IVION の側と PIN の側の読み手も作り直すことになる。IVION と同じ形の本文にして今の読み手を通せば、IVION と bundle で同じ解き方・同じ検査になり、bundle の要約の形を知るのはこのファイルだけで済む。
- `tiled_maps` の `scs_location` の z: bundle の `info.xml` は地図の高さを持たないので、階の床の範囲の下端(`zMin`)を置く。偽の IVION の地図棟は部屋の床(0)を置くので、見本の bundle では z だけが違う(`zMin` は −0.5)。今の読み手と画面は地図の中心の xy だけを使う(`floor-map-tiles.ts`)ので、表示は同じになる(UT-9282)。

#### 72.5.3. `BundleSession` の当てはめ

`new BundleSession({ handle, summary, reader, gate, onDecompressed?, versionSeed? })`。`reader` は `BundleReaderClient` の `read`・`close`・`topView`(上面図。§76.2.5)、`gate` は IVION のサイトと同じ読みの門(`ReadGate`)。ディスクのキャッシュは通さない(手元のファイルを二重に持たない)。`versionSeed` は bundle の種(`string | null`。無しは null)で、点群の版(`datasetVersionOf`)と点群のファイルの `etag` の元になる。

- **bundle の種** `bundleVersionSeed(kind, serial, stat)`: `Backend.#openBundle`(§72.6.4)が、開いたファイルの `stat` の大きさ・`mtimeMs` と要約の serial から作る文字列(`JSON.stringify([size, mtimeMs, serial])`)。NVD(`kind` が `nvd`)と `stat` の失敗(null)は null(版を持たず、今までどおり開くたびに作り直す。統合の手順 6 の残りの直しの設計 §3.1)。同じ中身のファイルを開き直せば同じ種、置き換えれば(大きさか時刻が変われば)違う種になる。パスの違う写しは時刻が違えば別の種になる(作り直すだけで正しさは変わらない)(UT-9910・UT-9914)。

| 口 | 動き |
|---|---|
| `siteId`・`capabilities` | `BUNDLE_SITE_ID`(1)・`BUNDLE_CAPABILITIES` |
| `listDatasets`・`datasetViews` | `rows.datasets` |
| `openDataset(id)` | そのデータセットの解凍が済むのを待つ(要約の `ready` が真か、`noteExtract` の `done`。`failed` ならその誤りを `IvionError` にして投げる)。`metadata` は `parseCloudMetadata`(IVION と同じ関数)、`matrix` は `parseSiteTransform({ site_transform })`、`contentBox` は `metadata.boundingBox`、`visibility` は null。知らない ID・点群の無いデータセットは `invalidArgument` |
| `readHierarchy`・`readNode` | `gate.run` の中で `reader.read({ kind: 'cloud', … })`。`readNode` は読んだ後に `decompressNode(bytes, expectedBytes)`(IVION と同じ関数)を通し、`onDecompressed` を呼ぶ。`layer` が `visibility`・点群の無いデータセットは `invalidArgument`。`requestId` ごとに `AbortController` を持ち(重なれば `invalidArgument`)、`cancel` で切る |
| `probe(datasetId, ref)` | `ref` を `BundleFileRef` に引き、`{ size, etag }` を返す。引けなければ `notFound`。`etag` は点群のファイル(`hierarchy`・`octree`・`cloud/metadata.json`)ならそのデータセットの版から `"bv-" + 版`(版が null なら null)、ほか(占有地図・上面図・パノラマ・カラーの地図)は null(UT-9912) |
| `fetchTo(datasetId, ref, offset, size, sink, signal)` | `sink.reset()` → `reader.read` → `sink.write`。`{ length, sha256, etag, total: ファイルの大きさ }` を返す(`etag` は `probe` と同じ)。門は通さない |
| `ref` の引き方 | `{ layer: 'cloud', file }` → `cloud`(`datasetId` のデータセット)。`{ storagePath }` → `rows.panoByPath`(行のデータセットと `datasetId` が違えば `notFound`)。`{ prefixPath }` → `cloud/metadata.json` なら要約の `cloud.metadata` の中身をそのまま返す(読み取りプロセスに頼まない。点群の版の求めが読む。点群の無いデータセットは `notFound`、範囲の外は `invalid`。§72.10.5。UT-9874)、`GRIDMAP_PATH`(`maps/map.2cm.png`)なら `gridmap` の `png`、`gridmapYamlPath(GRIDMAP_PATH)` なら `yaml`。`{ sitePath }` → `rows.mapByPath` |
| `gridmapPath(id)` | グリッドマップを持つデータセットは `GRIDMAP_PATH`、ほかは null。要約の `topView` のデータセットも `GRIDMAP_PATH` で、`probe`・`fetchTo` は上面図で答える(上面図は §76.2) |
| `readApi(kind)` | `images`・`tiled_maps`・`site_model` は `rows` の本文。`pois`・`poi_types`・`poi_type_groups` は `[]` の本文 |
| `readSiteModel` | `rows.siteModelBody` を、IVION と同じ `parseSiteModel` で解く |
| `readGeoRef` | null |
| `listPois` | 行も種類も無い `PoiList` |
| `readPoiIcon` | `notFound` |
| `datasetVersionOf(id)` | 点群の版。種が null・知らない ID・点群の無いデータセットは null。あれば SHA-256(`JSON.stringify([種, データセットの位置, hierarchySize, octreeSize, metadata の SHA-256 の 16 進])`)の 16 進 64 桁(データセットごとに控える)。main の簡易物理の索引の照合(§65.5)と点群の版の覚え(§15.8.3)が使う(UT-9911。§72.10.5) |
| `close` | 待っている読みと `openDataset` を `aborted` で終わらせ(門の待ちも外れる)、`reader.close()` を呼ぶ。2 度目からは何もしない。閉じた後の非同期の口は全部 `aborted` |

- `noteExtract(event)`: 読み取りプロセスの解凍の通知(`Backend` が `BundleReaderClient` の `onExtract` から渡す)。`done` で待ちを解き、`failed` は以後の `openDataset` をその誤りで失敗させる。ほかの口(パノラマ・地図・グリッドマップ)は使える。
- `opened` から `BundleSession` を作るまでの間に届く `extract` の通知は、呼び手(`Backend`)が控えて、作った後に `noteExtract` へ渡す(`done` を落とすと `openDataset` が閉じるまで返らない)。子の終了(`onExit`)も同じく控え、届いた順に `noteReaderExit` へ渡す(UT-9327)。
- `noteReaderExit()`: 読み取りプロセスが終わった(`BundleReaderClient` の `onExit` から渡す)。解凍の済んでいないデータセットの待っている `openDataset` と、その後の `openDataset` を `invalid` で終える(読みの口も client が `invalid` を返す)。
- 読みの失敗は、切られていれば `aborted`、`IvionError` はそのまま、ほかは `invalid`。

### 72.6. 入口の一覧と `Backend` の分岐

bundle を IVION のインスタンスと同じ入口の一覧に並べ、`Backend`(`src/main/ipc.ts`)のサイトを開く道を入口の種類で分ける。IVION のサイトを開く動きは変えない。

| ファイル | 中身 |
|---|---|
| `src/main/bundle/bundle-store.ts` | `BundleStore`(行の一覧)・`MAX_BUNDLE_ROWS`・`BUNDLE_KEY_PREFIX`・`bundleRecordKey`・`isBundleRecordKey`・`bundleScopeUrl`(置き場所の範囲の URL。§72.10.2)・`bundleView`(行の `InstanceView`)・`bundleFileExists`・`isRegularFile`・`BUNDLE_STAT_TIMEOUT_MS` |
| `src/main/settings-store.ts` | `BundleRecord`・`SettingsStore.bundles`・`setBundles`(§72.6.2) |
| `src/main/ipc.ts` | `BackendDeps` の bundle の口と、`Backend` の分岐(§72.6.4)。`Backend` の状態に依らない処理は `bundle-store.ts` に置き、ここには分岐と配線だけを置く |
| `src/shared/bridge-api.ts` | `EntryKind`・`InstanceView.kind`・`path`・`missing`・`SiteOpened.recordKey`・`capabilities`・`BundleProgress`・`isBundleProgress`・`CHANNELS.bundlesAdd`・`BUNDLE_PROGRESS_EVENT` |
| `src/preload/preload.ts` | `bundlesAdd`・`onBundleProgress`(§72.6.5) |
| `src/main/main.ts` | ダイアログ・読み取りプロセスの起こし方・作業フォルダの根(§72.6.6) |

#### 72.6.1. 入口の ID と記録の鍵

- 入口の ID: IVION の行はインスタンスの ID、bundle の行は `BundleStore` が振る ID(UUID)。`InstanceView.kind` が `ivion` か `bundle`。選択中の ID(`Backend` の `#selectedId`)はどちらの行の ID も取る。
- bundle の行の `InstanceView`: `kind: 'bundle'`・`url: ''`・`auth: 'loggedIn'`・`connectivity: 'online'`・`reason: null`・`lastOnlineAt: null`・`path`・`missing`(ファイルが無い)。今の画面の「ログイン済みならサイトの一覧を読む」流れをそのまま通すための値で、画面は `kind` を見てログインとオンラインの表示を出さない。IVION の行は `path`・`missing` を持たない。
- 記録の鍵(`SiteOpened.recordKey`): IVION はインスタンスの ID、bundle は `bundleRecordKey(serial)`(`bundle-` + serial の SHA-256 の 16 進の先頭 32 字。頭は `BUNDLE_KEY_PREFIX` の 1 か所で持ち、`isBundleRecordKey` の形もそこから作る)。serial が空の bundle は読み取りプロセスが開かない(§72.3.3。全部が同じ鍵になり別の現場の記録が混ざるため)。serial に記号や日本語があっても保存先のフォルダ名の決まり(`/^[0-9A-Za-z-]{1,64}$/`)を満たす(UT-9299)。鍵は bundle を開くたびに要約の serial から求めるので、覚えたパスのファイルが別の serial の bundle に替わっても前の記録を取り違えない(UT-9310)。同じ serial の bundle は、パスが違っても記録を共有する(UT-9305)。
- 計測・体積・プロジェクト・ビュープリセット・サイトごとの設定(クロップなど)は、この鍵とサイトの ID で引く。`Backend` は開いているサイトの鍵を `#recordKey` に持ち、計測の口(`#measureSite`)・`localSite`・体積の対象(`#volumeTarget`)はこれを返す。閉じると null にし、閉じた番号の口は今までどおり `aborted`。
- `selectedInstanceId()`(プロジェクトの `peek`): IVION の行を選んでいれば今までどおりその ID、bundle の行を選んでいれば開いている bundle の鍵(開いていなければ null で、呼び手は `aborted`)。

#### 72.6.2. 行の持ち方

- `settings.json` の `bundles` に `BundleRecord`(`id`・`path`・`name`)の列で持つ。行が無ければ項目を書かない。読むときは、`id` が空でない文字列、`path` が絶対パスの文字列、`name` が文字列の行だけを残し、`id` の重なりは後のものを捨てる(UT-9300)。
- `BundleStore.add(path)`: 同じパスの行があればそれを返す(書き込まない)。`name` は拡張子を除いたファイル名。`MAX_BUNDLE_ROWS`(50)を越えたら一番古い行(先頭)を落とす。`remove(id)` は行だけを消す(UT-9298)。
- 行を消しても記録(計測などのファイル、サイトごとの設定の行)と作業フォルダは消さない。そのため `SettingsStore.setInstances` が一覧に無いインスタンスの行を落とすときも、読み込みのときも、`isBundleRecordKey` を満たす鍵の行は残す(UT-9301)。

#### 72.6.3. `BackendDeps` の口

どれも省ける。無ければ bundle の入口は使えない(`bundlesAdd` と bundle の `siteOpen` は `unsupported`)。

| 口 | 中身 |
|---|---|
| `bundles` | `BundleStore` |
| `pickBundle()` | ファイルを選ぶダイアログ。取り消しは null |
| `openReader({ onExtract, onExit })` | 読み取りプロセスを起こし、`BundleReaderClient` を返す |
| `bundleWorkRoot` | 作業フォルダの根(§72.4) |
| `fileExists(path)` | 普通のファイルとしてあるかを返す非同期の関数(`Promise<boolean>`)。既定は `isRegularFile`(`fs.promises.stat` の `isFile()`)。`Backend` は直に呼ばず、`bundleFileExists(path, fileExists)` が `BUNDLE_STAT_TIMEOUT_MS`(2 秒)の時間切れを付けて流す。時間切れ・例外(権限が無いなど)・偽は「無い」とし、例外を投げない(`instancesList` が IVION の行ごと失敗しないため。UT-9330)。届かないネットワークの置き場(切れた NAS・応答しない NFS・SMB)でも、同期の `stat` で main を止めない(UT-9347) |
| `sendBundleProgress(event)` | `bundle:progress` を送る |

#### 72.6.4. `Backend` の分岐

| 口 | bundle の行のとき |
|---|---|
| `bundlesAdd()` | `pickBundle()` → null なら null → `bundles.add(path)` → その行の `InstanceView`(`missing` は `bundleFileExists` の時間切れ付きの確かめ)。中身は確かめない(確かめは開くとき) |
| `instancesList()` | 非同期(`Promise<InstanceList>`)。IVION の行の後に bundle の行を並べる。IVION の行・選択・bundle の行の一覧は、bundle の行の確かめを待った**後**のその時点の値で組む(待つ間のログインと通信の変化を古い写しで上書きしない。待つ間に消えた行は入れず、足された行は確かめていないので `missing` を偽にする。UT-9356)。`missing` はその場でファイルを見る: 行ごとの `bundleFileExists` を並べて(`Promise.all`)流し、読めないパス・時間切れ(`BUNDLE_STAT_TIMEOUT_MS`)も `missing`(UT-9330・UT-9347)。行は最大 50 本なので、待つのは長くても時間切れの 1 回分 |
| `instancesSelect(id)` | 開いているサイトを閉じ、選んで、`{ state: 'loggedIn' }` を返す。通信をしない |
| `instancesRemove(id)` | 選んでいれば閉じて選択を外し、行だけを消す。IVION の行の後始末(キャッシュ・トークン・計測・体積・プロジェクト・ビュープリセット・簡易物理の索引・AI・プレート)は呼ばない |
| `sitesList()` | `{ sites: [{ id: BUNDLE_SITE_ID, name: 行の name, description: '' }] }` |
| `siteOpen(siteId)` | `BUNDLE_SITE_ID` でなければ `invalidArgument`。下の「bundle を開く」 |
| `authStart` など | 今のまま `invalidArgument`(接続が無いので) |
| `siteClose()` | セッションの `close`(読み取りプロセスも止まる)。開いている途中の読み取りプロセスも閉じる |
| `settingsUpdate` | サイトごとの設定(`crop`・`paneCrop`・`hideVolume`・`physicsVoxel`・`dollhouse`・`poiFilter`)の `instanceId` は、登録済みの IVION のインスタンスか、今開いている bundle の鍵なら受ける(UT-9308) |
| `cachePin` | bundle の行を選んでいれば、開いている番号は `unsupported`、ほかは `aborted` |
| `cacheDownload`・`cacheDeleteScope` | `instanceId` が bundle の行の ID なら `unsupported` |
| `placementScope(handle)` | `#scope`(`{ instanceUrl: bundleScopeUrl(記録の鍵), siteId: BUNDLE_SITE_ID }`。§72.10.2)。閉じた番号は `aborted` |
| `poisCreate` など IVION にしか無い口 | `#openIvion` が `unsupported`(§72.1.4)。`poisList` は空、`siteGeoRef` は null(`BundleSession` の値) |

**bundle を開く**(`#openBundle`):

1. `siteClose()` で前のサイトと開いている途中の読み取りプロセスを閉じ、`site:open` の世代を進める。
2. ファイルがあるかを `bundleFileExists`(時間切れ付き。§72.6.3)で確かめる。待つ間に別の `siteOpen`・選択が走っていれば(世代と選択が違えば。IVION の `siteOpen` と同じ条件)`aborted`。無ければ(時間切れを含む)`notFound`。どちらも読み取りプロセスを起こさない(UT-9347)。
3. `openReader` で読み取りプロセスを起こし、`#pendingReader` に置いて `open(path, bundleWorkRoot, BUNDLE_WORK_LIMIT_BYTES)` を送る。確かめの後は、ここまで同期で進める(待たない)。同時にファイルの `stat`(大きさと `mtimeMs`)を読み、`open` と一緒に待つ(`stat` の失敗は null。bundle の種に使う。§72.5.3・§72.10.5)。
4. 開けなければ読み取りプロセスを閉じ、誤りをそのまま返す(`noSpace` の `stats` も IPC の戻りに載る。UT-9329)。読み取りプロセスが起動の合図を返さなければ、`open` は `READER_START_TIMEOUT_MS` の後に `invalid` で返り、子は `kill` されている(§72.5.1)。選び直した別の bundle は開ける(UT-9340)。
5. 待っている間に別の `siteOpen`・選択・行の削除・`siteClose` が走っていれば(`siteClose` が `#pendingReader` を閉じるので `open` は `aborted` で返る。届いた後でも世代と選択が違えば)読み取りプロセスを閉じて `aborted`(UT-9311)。
6. 要約から `BundleSession` を作り(門は IVION の表示と同じ `#gate`。`versionSeed` は `bundleVersionSeed(summary.kind, summary.serial, stat)`。§72.5.3)、控えた通知を渡す(§72.5.3)。要約に警告があれば、件数と種類(警告の先頭の語のコード。重なりは 1 つ)だけを `safeLog('bundleWarnings', { count, codes })` で 1 行出す(パス・エントリ名を含む params は出さない。§5.8。UT-9353)。`#session`・`#bundle`・`#recordKey`・体積の対象を置く。
7. `#scope` に `{ instanceUrl: bundleScopeUrl(記録の鍵), siteId: BUNDLE_SITE_ID }` を置き(§72.10.2)、IVION のサイトと同じく `#emitSite({ handle, scope })` で、ビューア・AI ラベル・プレート・メッシュ・タイル化メッシュ・BIM と `onSiteChanged` の聞き手(3D モデル)に知らせる(§72.10.3)。ビューアへの知らせは 1 回で、`{ handle, siteId: BUNDLE_SITE_ID, source: session, pinned: null, offline: false, disk: null }`。閉じた知らせは今と同じに全部へ送る。
8. `{ handle, datasets, recordKey, capabilities: BUNDLE_CAPABILITIES }` を返す。IVION の `siteOpen`(キャッシュから開くときも)は `recordKey` にインスタンスの ID、`capabilities` に `IVION_CAPABILITIES` を足して返す(UT-9313)。

- 解凍の通知: `openReader` に渡す `onExtract` で、セッションの `noteExtract` を呼び、`sendBundleProgress({ handle, datasetId: datasetIdOf(event.dataset), done, total, state })` を送る(UT-9312)。セッションを作る前に届いた分は、作った後に同じ順で渡す。
- IVION のインスタンスの接続とログインの状態が変わっても、選択中の入口が bundle の行なら bundle を閉じない(§72.1.4。UT-9328)。

#### 72.6.5. IPC と preload

- `bundles:add`(`CHANNELS.bundlesAdd`): 引数を取らない。受け口はレンダラの引数を見ずに `bundlesAdd()` を呼ぶ。preload の `bundlesAdd()` も引数を渡さない(UT-9314)。パスを決めるのは main(ダイアログと覚えた行)だけで、レンダラからパスを受け取る口は無い。
- `bundle:progress`(`BUNDLE_PROGRESS_EVENT`): main → レンダラの知らせ。preload の `onBundleProgress` は `isBundleProgress`(`handle`・`datasetId`・`done`・`total` が 0 以上の整数、`state` が `running`・`done`・`failed`)を満たす値だけを渡し、`event`(sender)は渡さない。

#### 72.6.6. `main.ts` の配線

- `pickBundle`: `dialog.showOpenDialog`(`properties: ['openFile']`、絞り込みは `bundle` と `zip`)。試験用のビルドで試験の口が有効なとき、環境変数 `SITE_VANTAGE_TEST_BUNDLE_PICK`(`test-hooks.ts` の `TEST_BUNDLE_PICK_ENV`)があれば、ダイアログを出さずにその値を返す(ほかの試験の口と同じ分岐の中)。
- `openReader`: `utilityProcess.fork(join(APP_ROOT, 'dist', 'main', 'bundle-reader.mjs'), [], { serviceName: 'site-vantage-bundle-reader' })` を `ReaderChild`(§72.5.1)に合わせて包む(`postMessage`、`message` はメッセージそのもの、`exit` は終了の符号を捨てる、`kill`)。`utilityProcess` の `error`(致命的な失敗)も `exit` の聞き手へ渡す(client は 2 度目の終わりを無視する)。`utilityProcess` は既定で Node の通信を使えるので、通信を断つ設定はしていない。読み取りプロセスが通信に出ないのは、束ねる読み取りの側のコード(`reader-entry.ts` から辿れる core の読むだけの入口)に通信の口が無いから(§72.8。E2E の FT-5043 が束の中身で見る)。
- `bundleWorkRoot`: `join(userData, 'bundle-work')`。起動のとき(`Backend` を作る前)に `new WorkStore(bundleWorkRoot).sweepParts()` を待たずに流し、失敗は握りつぶす(§72.4。前の起動で途中で止まった解凍の `.part` を、bundle を開かなくても消す)。`work-store.ts` は読み取りプロセスの側のフォルダにあるが、Electron に依らない Node のコードなので main から読む。`bundles` は `new BundleStore(settings)`。`sendBundleProgress` はほかの知らせと同じ `send`(試験の口の記録を通る)。
- アプリを終えるとき(`before-quit`): `Backend.closeBundle()` が、bundle を開いている(開いている途中の)ときだけ `siteClose()` を呼び、読み取りプロセスを止める。IVION のサイトは今までどおり触らない。
- `main.ts` は単体試験の対象外。包みは小さく保ち、起動できることは手での確かめと E2E で見る。
- 束ね方: `scripts/build.ts` は読み取りプロセスを ESM(`dist/main/bundle-reader.mjs`)に束ねる。core の依存の yauzl は CommonJS で `fs` などを `require` するので、ESM の束のままでは読み込みの時点で「Dynamic require of "fs" is not supported」で落ちる(タスク 6 の手での確かめで見つけた)。読み取りプロセスの束の先頭にだけ `createRequire` で `require` を置く(`scripts/esm-require.ts` の `ESM_REQUIRE_BANNER`。UT-9336・UT-9337)。
- 配布物: 配布物は asar にまとめない(`scripts/package/builder-config.ts` の `asar: false`)。`stage.ts` は `dist/main` を丸ごと `resources/app/dist/main` へ写し、`APP_ROOT` は `main.mjs` の位置から求めるので、`utilityProcess.fork` に渡すパスは配布物の中の普通のファイルを指す。配布物の確かめ(`scripts/package/verify.ts` の `APP_FILES`)に `dist/main/bundle-reader.mjs` を入れ、無ければ「app の置き場」の問題にする(UT-9343)。

### 72.7. 画面: 「bundle を開く」と bundle の行

左パネルの入口の一覧に「bundle を開く」と bundle の行を足し、bundle の行を選んだらサイトの選択を飛ばして開く。IVION の入口の画面の動き(ログインの節・サイトの一覧・サイトを 1 件でも自動で開かないこと・設定の鍵)は変えない。画面の図(`docs/features/site-vantage/ui/`)はまだ足していない(この節の文章と表が画面の説明)。

| ファイル | 中身 |
|---|---|
| `src/renderer/services/bundle-entry.ts` | 画面の判断の純関数: `isBundleEntry`・`entryHasCache`・`shouldAutoOpen`・`settingsKey`・`extractPercent`・`extractingRows`・`shortenPath`・`BUNDLE_ERROR_KINDS`・`bundleErrorParams`・`openFailureText`・`physicsSite`(§72.7.4) |
| `src/renderer/services/instance.service.ts` | `addBundle()`・`bundleError` |
| `src/renderer/services/site.service.ts` | `recordKey`・`isBundle`・`settingsKey`・`bundleProgress(event)`・`DatasetRow.extract`・自動で開く(`loadSites`)・空きの不足の数字を知らせに添える(`openSite`) |
| `src/renderer/app.config.ts`・`services/project-ports.ts` | 設定とプロジェクトの鍵を `site.settingsKey()` へ替える。`onBundleProgress` を `site.bundleProgress` へつなぐ |
| `src/renderer/app/instance-panel.ts`・`info-rows.ts`・`confirm-dialog.ts`・`left-panel.ts`・`dataset-list.ts`・`top-bar.ts`・`site-info.ts` | 表示と配線だけ(判断は上の純関数とサービス) |
| `src/renderer/i18n/ja.json`・`en.json` | `bundle.*` |
| `src/renderer/app/right-toolbar-layout.ts`・`left-toolbar-layout.ts`・`src/shared/project-tree.ts` | bundle で使えない区画・節・プロジェクトの枝の純関数(§72.7.6) |
| `src/renderer/app/right-toolbar.ts`・`right-panel.ts`・`left-toolbar.ts`・`left-panel.ts`・`measure-panel.ts`・`project-add-dialog.ts`・`viewport.ts`、`services/project.service.ts`・`project-ports.ts` | §72.7.6 の配線と表示 |

画面の部品(`src/renderer/app/*.ts`)はカバレッジの対象外なので、判断は `bundle-entry.ts` とサービスに置いて単体試験で見る(UT-9315〜UT-9318・UT-9331〜UT-9335・UT-9341・UT-9342。§72.7.6 は UT-9319〜UT-9323・UT-9344〜UT-9346、簡易物理のサイトは UT-9355)。

#### 72.7.1. 入口の一覧

| 場所 | 出すもの | 文言の鍵 |
|---|---|---|
| 入口の一覧の見出し(「+」の左) | 「bundle を開く」のボタン(`data-testid="bundle-open"`)。押すと `InstanceService.addBundle()` | `bundle.open` |
| 見出しの下 | 「bundle を開く」の失敗(`bundleError`。次の `addBundle` で消す) | `bundle.addFailed`(`{reason}` は `errors.<kind>`) |
| bundle の行(`data-kind="bundle"`) | 1 行目に名前、2 行目にパス(40 字を越えれば先頭を「…」にして末尾を残す。全体はツールチップ。`data-testid="bundle-path"`)。`missing` なら 3 行目に「ファイルが見つかりません」(`bundle-missing`) | `bundle.missing` |
| 行のメニューの「削除」 | 今と同じ確認(`dialog`)。題は「「{name}」を一覧から外す」、本文は「一覧から外します。bundle のファイルと、計測などの記録は消えません。」、ボタンは「外す」。押すと今の `instancesRemove(id)` | `bundle.removeTitle`・`bundle.removeBody`・`bundle.remove` |
| 入口の情報のサブパネル | 表示名・ファイル(パスの全体)・ファイルの状態(あり / ファイルが見つかりません)。URL・接続・ログイン・ユーザー名・通信・キャッシュは出さない(`instanceInfoRows`。UT-9342) | `bundle.info.path`・`bundle.info.file`・`bundle.info.fileFound`・`bundle.missing` |
| サイトの情報のサブパネル | 今と同じ行から、ダウンロードとキャッシュの行を除く(`entryHasCache` が偽。UT-9342) | 今と同じ |

- `addBundle()`: `bundlesAdd()` → 取り消し(null)なら何もしない。行が返れば一覧に足し(同じ ID の行があれば置き換え)、`select(id)` で接続する(未保存の確認を含めて今の接続と同じ道。UT-9315)。失敗は種別を `bundleError` に置く(`aborted` は置かない)。パスはレンダラから渡さない(ファイルは main がダイアログで選ぶ。§72.6.5)。
- bundle の行はログインの状態を持たない(main が `auth: 'loggedIn'`・`connectivity: 'online'` を返す。§72.6.1)。上端のオフラインの印は出ない。上端の帯は、bundle の行を選んでいる間はユーザーメニュー(「ログイン中」)でなく、未ログインのときと同じ言語とテーマのボタンを出す(`top-bar.ts` の `loggedIn` が bundle の行では偽)。行のキャッシュの大きさは 0 なので出ない。
- `missing` の行も選べて接続できる。接続すると自動で開こうとし、main が `notFound` を返すので「ファイルが見つかりません」を出す(ファイルを置き直せば「再試行」で開く。`missing` は一覧を読んだ時点の値なので、開けるかは開くときに決める)。

#### 72.7.2. bundle の行を選んだとき

- ログインの節を出さない(bundle の行は main が `auth: 'loggedIn'` を返す(§72.6.1)ので、`leftPanelParts` の `loggedIn` は真になる)。
- サイトの一覧の節(`sv-site-list`)を出さない。代わりに同じ場所へ bundle の状態(`data-testid="bundle-status"`)を置く: 開いている途中(`datasetsState` が `loading`)は「bundle を開いています…」(`bundle.opening`)、解凍中のデータセットごとに「{label} — 解凍中 42%」(`bundle-extracting`)、開けなかったら理由と「再試行」(`bundle-open-error`・`bundle-retry`。§72.7.5)。サイトの情報のサブパネルは今と同じに出す。データセットの節は今と同じ。
- 自動で開く: `SiteService.loadSites()` が一覧を読み終えたとき、`shouldAutoOpen(入口, 一覧)`(入口が bundle で、サイトが 1 件)が真で、開いている(開いている途中の)サイトが無ければ、そのサイトを `openSite` する(UT-9316)。IVION の入口では 1 件でも開かない。一覧を読み直しても開いているサイトを開き直さない。

#### 72.7.3. 解凍の進み具合

- `app.config.ts` が `onBundleProgress` を `SiteService.bundleProgress(event)` へつなぐ。
- `bundleProgress`: 開いているサイトの `handle` と合い、そのデータセットの行があるときだけ、行の `extract` に `running` なら `{ done, total }`、`done`・`failed` なら null を入れる(UT-9318)。閉じた後の通知は捨てる。`DatasetRow.extract` は省ける(省いたものと null は解凍していない)。今の行の値(`toEqual` で見る試験)を変えないため、行を作るときは置かない。
- 行が準備を抜けた(`ready`・`failed` など)ときは、`done`・`failed` の知らせが無くても `extract` を null に戻す(`#patchRow`。読み取りプロセスが落ちると main は `failed` の知らせを送らず、`dataset:open` が `invalid` で返るだけなので。解凍を知らない行には項目を足さない。UT-9341)。左パネルとデータセットの行は、準備中で `extract` のある行だけに「解凍中」を出す(`extractingRows`)。
- 割合は `extractPercent`(`done / total` の切り捨ての百分率、0〜100、`total` が 0 なら 0)。データセットの行は、`extract` があれば「準備中…」の代わりに「解凍中 42%」(`dataset-extracting`。`bundle.extracting`)。

#### 72.7.4. 設定とプロジェクトの鍵

- `SiteService.recordKey`: `site:open` の戻りの `recordKey`。開く前・開いている途中・閉じた後は null(UT-9317)。
- `SiteService.settingsKey`(computed): 開いている(開いている途中を含む)サイトが無ければ null、あれば `settingsKey(recordKey, 入口)`。`settingsKey` は `recordKey` があればそれ、無ければ IVION の入口はインスタンスの ID、bundle の入口は null(UT-9331)。
- 今の IVION の画面は、サイトを選んだ時点(`site:open` の戻りの前)にインスタンスの ID とサイトの ID で設定を引いていた。`recordKey` だけを見ると、引く時機が `site:open` の戻りの後へずれるので、IVION の入口では開き終える前もインスタンスの ID を返す(開き終えた後の `recordKey` も同じ値なので、computed の値は変わらず、追従の effect は走り直さない)。bundle の鍵は serial から求めるので開き終えるまで決まらず、その間は null(設定を引かない)。
- `app.config.ts` の `filter.follow`・`crop.follow`・`hide.follow`・`dollhouse.follow` の `instanceId` と、簡易物理の `site()` の `instanceId` は `site.settingsKey()`。簡易物理の `site()` は `physicsSite(openHandle, settingsKey, selectedSite, capabilities)`(`bundle-entry.ts`)で、`capabilities.model3d` が偽なら null にして索引を作らない(3D モデルを置けず区画も押せないので使い道が無く、止める手段も無い)。bundle は統合の手順 6 から `model3d` が真なので、IVION と同じく `{ handle, instanceId: 記録の鍵, siteId }` を返す(索引はディスクに残らない。§72.10.5。UT-9355)。`project-ports.ts` の `instanceId()`(関連の行の鍵)も `site.settingsKey()`。関連の行を押してサイトを開く口(`openSite`)は今のまま選択中の入口の ID と比べる(bundle の関連の行からは開かない)。

#### 72.7.5. 開けなかった理由の文言

- `openSite` の失敗は今と同じく `NOTICE_DATASETS` に種別で知らせる。`noSpace` で `stats` に `needBytes`・`freeBytes` があれば、`bundleErrorParams` が GB(10^9 バイト、小数 1 桁)の文字列 `{ need, free }` にして知らせに添える。数字の無い失敗は今までどおり添えない。
- 文言は `openFailureText(知らせ, bundle か)`: IVION の入口は今までどおり `datasets.failed` と `errors.<kind>`。bundle の入口は外の文が `bundle.openFailed`、理由が下の表(`BUNDLE_ERROR_KINDS`)、ほかは `errors.<kind>`。数字の無い `noSpace` は `errors.noSpace`(UT-9334)。データセットの節と bundle の状態の両方がこれを使う。

| 種別 | 文言の鍵 | 日本語 |
|---|---|---|
| `noSpace` | `bundle.errors.noSpace` | 空きが足りません(必要 {need} GB、空き {free} GB) |
| `invalid` | `bundle.errors.invalid` | bundle として読めません |
| `notFound` | `bundle.errors.notFound` | ファイルが見つかりません |

#### 72.7.6. bundle で使えない機能を押せなくする

bundle には IVION にしか無い情報・機能(POI、地理座標、キャッシュ)が無い。AI のラベル付け・メッシュ・BIM・プレート・3D モデルの配置は、手順 3 では押せなくしていたが、統合の手順 6 で bundle でも使えるようにした(旗が真。§72.10)。bundle を開いている間は、その入口のボタンを `disabled` にして理由をツールチップに出し、プロジェクトエクスプローラーの木からその枝を外す。IVION のサイトを開いているときと、サイトを開いていないときの画面は変えない(`IVION_CAPABILITIES` は `mask`・`overlap` のほか全部真で、どの関数も今と同じ値を返す。`mask`・`overlap` は bundle だけの機能で §73.3・§74)。main の側は、IVION にしか無い操作を `unsupported` で断る(§72.1.4・§72.6.4)ので、画面の守りが漏れても書き込みは起きない。

- `SiteService.capabilities`(`Signal<SiteCapabilities>`): `siteCapabilities(開いたときの値, 入口, サイトを選んでいるか)`(`bundle-entry.ts`)。`site:open` の戻りの `capabilities` があればそれ。無い間(開く前・開いている途中・閉じた後)は、bundle の入口でサイトを開いている途中なら `BUNDLE_CAPABILITIES`(開き終える前に押せない区画が一瞬押せるようにならないため)、ほかは `IVION_CAPABILITIES`(UT-9344)。

下の表は旗が偽のときに押せなくするもの。bundle で偽なのは `poi`・`cache`・`geoRef` だけ(§72.1.3)で、ほかの行は旗が偽のサイトのための決まりとして残す。

| できること | 偽のときに押せなくするもの |
|---|---|
| `poi` | 右の区画 `poi`、左の節 `poi` |
| `cache` | 左の節 `cache` |
| `model3d` | 右の区画 `models`・`library`、3D 表示の右クリックのメニューの 3D モデルの項目とライブラリからのドロップ(`viewport.ts` の `canPlace`) |
| `aiLabel` | 右の区画 `aiLabel` |
| `plate` | 右の区画 `plate` |
| `mesh` | 右の区画 `mesh` |
| `bim` | 右の区画 `bim` |
| `geoRef` | 計測の区画の、地理座標への切り替え |

- 右: `disabledRightSections(c)`(UT-9319。bundle では `poi` だけ)。押せない区画のボタン(「⋯」のメニューの項目も)は `disabled`。区画は出したまま(`hiddenSections` のように除かない)。
- 左: `disabledLeftSections(parts, siteOpen, c)` が今の決まりに `unsupportedLeftSections(c)`(`poi`・`cache`)を足す(UT-9320)。ツールチップに理由を出すのは `unsupportedLeftSections` の節だけ(サイトを開いていないことで押せない節には出さない)。
- ツールチップ: 押せないボタンの `title`(と `aria-label`)は `unsupportedTitle(t, 名前, 押せないか)` で「{name} — bundle では使えません」(辞書の鍵 `bundle.unsupported`。`name` は今の `title` の文言)。押せるボタンは今の文言(UT-9345)。
- 出す区画・節: 覚えた区画・節(設定の `panels.right.section`・`panels.left.section`)は書き換えない。押せないものなら、出すときだけ寄せる。右は `shownSection(覚えた区画, hidden, disabled)`: 覚えた区画が出せなければ既定の `poi`、それも押せなければ右ツールバーの並びで最初の押せる区画(bundle では `measure`。UT-9321)。左は今の `shownLeftSection`(既定の `site`)。bundle を閉じて IVION のサイトを開けば、覚えた区画に戻る。
- 計測の座標系: bundle の地理基準は null(`BundleSession.readGeoRef`)なので、今の条件(地理基準が無ければ「地理座標」の選択肢を押せず、設定が `geo` でもサイト座標で出し、書き出しに地理座標の列を持たない。§13.22.4。UT-9323)をそのまま通る。選択のツールチップは `geoCoordsState(c, 地理基準)` が `unsupported` のとき「地理座標(WGS 84) — bundle では使えません」、`unavailable` のとき今の案内(UT-9345)。
- プロジェクトの木: `refKindsFor(c)` は実体の種類(`REF_ITEM_KINDS`)から、`poi` が偽なら POI、`model3d` が偽なら 3D モデルを除く(bundle では 3D モデル・スペースクリア・ビュープリセット・計測・体積)。`treeRows(doc, projectId, c)` はその種類のアイテムだけを出し(文書には残す)、フォルダの「子がある」もそれで数える。視点と関連プロジェクトは機能の一覧ではないので出す(UT-9322)。`ProjectService.rows` と `candidateKinds`(アイテムを足すダイアログの種類のタブ)は `ProjectSources.capabilities`(`project-ports.ts` が `SiteService.capabilities` をつなぐ。無ければ `IVION_CAPABILITIES`)で絞る(UT-9346)。ダイアログの初めのタブは先頭の種類(IVION は今と同じ `poi`)。

ほかの入口(上端の帯・ビューのツールバー・ペインのメニュー・ショートカット・表示の設定・データセットの一覧とサイトの情報)は、IVION にしか無い機能へ入る道を持たないか、§72.7.1・§72.7.2 で bundle では出さない(サイトの一覧の PIN、サイトの情報のダウンロードとキャッシュ)。

### 72.8. 守り

- 読み取りプロセスが開くのは、main が `open` で渡したパスだけ(パスを決めるのは main。レンダラからは受け取らない)。
- 作業フォルダの外へ書かない。書くのは `<workRoot>/<workKey>/` の `meta.json` と `workFileName` の名前(と、その `.part`)だけで、zip のエントリの名前をパスに使わない。core の `ZipReader` は名前を検査しない(yauzl を `decodeStrings: false` で開く)ので、`../` を含む名前のエントリがある bundle も開けるが、そのエントリは読まれず、外にファイルはできない(UT-9277)。
- 通信に出ない(core の読むだけの入口は通信の口を持たない)。
- native の依存(sharp)を束に入れない(§72.2。UT-9280)。

### 72.9. 試験用の見本の bundle

`e2e/fake-ivion/sample-bundle.ts` の `makeSampleBundle(opts)` が、偽の IVION の地図棟(`panoMapSite()`。§21.7)と同じ部屋を bundle の zip(`fflate` の `zipSync`・deflate)にする。点群(`hierarchy.bin`・`octree.bin`・metadata)・パノラマの `.nvr`・グリッドマップ・カラーの地図の `.nvr` は、偽の IVION が配るのと同じバイト列。`panoMapSite()` は `.nvr` の符号化に数秒かかるので、プロセスの中で 1 度だけ作る。

| エントリ | 中身 |
|---|---|
| `bundle_<serial>.json` | `name`(`SAMPLE_NAME`)・`serial`(既定 `SAMPLE_SERIAL`)・`datasets`(`["map-room"]`) |
| `map-room/dataset.json` | `dataset.dataset_id`・`name`、`artifacts.panorama_format`(`equirectangular`) |
| `map-room/alignment.json` | `site_transform`(`MAP_SHIFT` の平行移動) |
| `map-room/pano/info.list`・`pano/<n>.nvr` | 3 枚。名前は 5 桁(`00001`) |
| `map-room/info/<n>-info.json` | `cam_head.position`・`quaternion`、`footprint.position`。**データセット座標**(偽の IVION の `scs_location`・`scs_orientation`・`scs_floor_location` に `site_transform` の逆を当てた値)。core が `site_transform` を当てた `sitePosition`・`siteQuaternion` は偽の IVION の値と一致する(UT-9262) |
| `map-room/panorama_visibility.json` | 3 枚とも hidden が false |
| `map-room/cloud/metadata.json`・`hierarchy.bin`・`octree.bin` | 偽の IVION の点群のファイルを全部読んだもの |
| `map-room/maps/map.2cm.png`・`map.2cm.yaml` | グリッドマップ |
| `bundle_<serial>/site_model.json` | `BUILDING` の下に `FLOOR` が 1 つ(1F。`scs_polygon.coordinates` は部屋の外周のサイト座標、`geometry_hash` は `SAMPLE_GEOMETRY_HASH`) |
| `bundle_<serial>/maps/building_1/info.xml`・`maps-1.nvr` | `offset` は根のタイルの中心(偽の IVION の `MAP_TILED` の中心)、`tile_size` は根の一辺(16 m)、`tile_size_px`・`depth`・`quadtree` は `MAP_TILED` と同じ、`geometry_hash` で 1F と対応する |

- 見本の `site_transform` は平行移動だけを扱う(回しがあれば作るときに例外)。
- `overlap: true` は 2 つ目のデータセット `map-room-b`(点群だけ。重なりの整理の見本)を足し、`datasets` に並べる(§74.6)。
- `omit` は名前の一致するエントリを入れない。NVD の見本は `makeSampleNvd`(§75.1.7)。戻りの `files` は zip に入れた名前 → 解凍後の中身。
