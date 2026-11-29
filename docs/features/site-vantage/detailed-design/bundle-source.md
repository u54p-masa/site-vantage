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
| `aiLabel` | AI ラベル | true | false |
| `mesh` | メッシュ化とタイル化メッシュ | true | false |
| `bim` | BIM(オブジェクト化) | true | false |
| `plate` | プレート | true | false |
| `model3d` | 3D モデルの配置・ライブラリ・簡易物理 | true | false |

2 つの値は凍らせた(`Object.freeze`)ものを共有する。

#### 72.1.4. `Backend` の持ち方と、IVION にしか無い操作

- `#session: SiteSource | null` が開いているサイトの口で、`#ivion: SiteSession | null` は IVION のサイトのときだけ同じものを指す。サイトを開くと両方に入れ、閉じると両方を null にする。今は IVION のサイトしか開けないので、2 つはいつも同じものを指す。
- `#open(handle): SiteSource` は今までどおり、開いているサイトの番号でなければ `aborted`。
- IVION にしか無い操作は `#ivion` から呼ぶ。手で番号を受ける操作は `#openIvion(handle): SiteSession` を通し、開いているサイトの番号でなければ `aborted`、サイトは開いているが `#ivion` が null なら `unsupported` で断る。

| 操作 | 通る口 |
|---|---|
| `pois:create`・`pois:update`・`pois:delete`・`pois:groups` | `#openIvion` |
| `cache:pin` | 番号の照合(`invalidArgument`)の後に `#openIvion` |
| オフラインの切り替え(`#evaluate` の `goOffline`・`goOnline`・`offline`)・PIN が無くなったときの閉じ(`#closeIfOfflinePinGone`) | `#ivion`(null なら何もしない) |
| AI ラベル・プレート・メッシュ・タイル化メッシュ・BIM への `siteOpened` | `#ivion` が null なら知らせない |
| ビューア(`ViewerService`)への `siteOpened` | `#session`(出所に依らない) |

### 72.2. core を読む口

bundle の読み取りプロセスが bundle-editor の core から使うものは、`src/main/bundle/reader/be-read.ts` の 1 ファイルを通して import する(ほかのファイルは core のパスを書かない)。

- 読むのは core の読むだけの入口 `packages/core/src/read.ts` だけ。この入口は sharp を辿らないので、SiteVantage の束に native の依存が入らない。
- 別名(alias)ではなく相対パスで読む(§15.13 の `shared/be-core.ts` と同じ理由: ビルドのスクリプトと E2E は src を Node でそのまま読むので、別名は解決できない)。`@bundle-editor/core` を `packages/app` の依存に足さない。
- 中身は値の再 export と型の再 export だけ。出すものと core の側の決まりは bundle-editor の詳細設計 §1.37。core の読み方を変えるときは、このファイルだけを直す。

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

`MessagePort` は受け渡さず、`parentPort.postMessage` だけを使う。入口は `closed` を送ったらプロセスを終える。

#### 72.3.2. 要求と応答

| main → 読み取り(`ToReader`) | 読み取り → main(`FromReader`) |
|---|---|
| `open`(`id`・`path`・`workRoot`・`workLimitBytes`) | `opened`(要約 `BundleSummary`)か `failed` |
| `read`(`id`・`file: BundleFileRef`・`offset`・`length`) | `bytes` か `failed` |
| `cancel`(`id`) | その番号へ `failed`(`aborted`)。後から出た結果は捨てる。取り消された `open` は、開き終えた bundle を閉じて状態を残さず、解凍を始めない(次の `open` で開ける。UT-9324) |
| `close` | 解凍を止め、待っている要求を全部 `failed`(`aborted`)にしてから `closed` |
| — | `extract`(解凍の進み具合。§72.4) |

- `BundleFileRef` の位置: `dataset` は `summary.datasets`、`pano` は `datasets[dataset].panoramas`、`map` は `summary.tiledMaps` の位置。
- 要約: データセットの行は `dataset.json` の name(空ならフォルダ名)、`site_transform`(r11…tz)、点群の metadata のバイト列と `hierarchy.bin`・`octree.bin` の解凍後の大きさと解凍済みか(`ready`)、パノラマ(`info.list` の番号・`.nvr` の大きさ・core の `sitePosition`・`siteQuaternion`・`siteFootprint`・hidden。不明は false)、グリッドマップの 2 ファイルの大きさ。階は core の `readSiteModel`(`building` は `buildingName`)、カラーの地図は `readSiteMaps` で階と対応したものだけ(`floor` は階の位置、`size` は `maps-<floor_id>.nvr` の解凍後の大きさ)。
- 警告は文字列で返す: core の警告は `<code> <params の JSON>`、読めない `site_model.json` は `SITE_MODEL_UNREADABLE {"entry":…}`、読めない `info.xml` は `SITE_MAP_INFO_UNREADABLE {"entry":…}`(bundle-editor のアプリと同じ名前)。

#### 72.3.3. `BundleReader` の動き

- 要求は待ち行列に並べず、来た順にそれぞれ非同期に処理する。点群のノードの読みが、パノラマの読みや解凍の後ろに並ばない(UT-9279)。`handle` は応答を送り終えてから返る(入口は返りを待たない)。
- **開く**: `Bundle.open` → NVD(`bundle.kind === 'nvd'`)は `unsupported`(`code: 'NVD'`)→ `readSiteModel`・`readSiteMaps`・`mapEntries` → `WorkStore` の `sweepParts`・`prepare`・`evict`(§72.4)→ 空きの確かめ(§72.4)→ `opened` を送る → 点群を持つデータセットを位置の順に 1 つずつ解凍する。1 つの読み手が同時に開く bundle は 1 つで、開いている(開いている途中の)ときの `open` は `invalid`。開いている途中に `close` が来たら、開いた bundle を閉じて `aborted` を返す。
- **範囲を読む**: `cloud` はそのデータセットの解凍が済むのを待ち、開いたままのファイル(データセットとファイルごとに 1 つ)から範囲で読む。`pano`・`tiledMap` はエントリを丸ごと解凍して、最近使ったものから `NVR_KEEP`(4)本まで持つ(読み込み中の Promise を共有し、失敗は控えない)。`gridmap` はエントリを丸ごと読む。返すバイト列は範囲だけを写したもの(`postMessage` は元の大きな `ArrayBuffer` ごと写すため)。範囲がファイルの外・負・整数でない・知らない位置・開いていないときは `invalid`。解凍に失敗したデータセットの `cloud` の読みは、その解凍の誤りで返る。
- **閉じる**: bundle を閉じる(解凍のストリームが壊れて解凍が止まる)→ 解凍が終わるのを待つ → 開いたファイルを閉じ、作業フォルダの `*.part` を消す → `closed`。
- **誤り**: core の `BundleEditorError` は `INPUT_NOT_FOUND` を `notFound`、ほかを `invalid` にし、`code` に core のコードを入れる。知らない例外は `internal`。`handle` は例外を外へ投げない(読み取りプロセスを落とさない)。`send` が投げても握りつぶす。
- **差し込み口**(`BundleReaderDeps`): `store` は作業フォルダを作る関数(試験が空きを偽物にする。UT-9274)。`extract` は 1 エントリを `.part` へ解凍する関数で、既定は `ZipReader.extractToFile`。試験が解凍を途中で止めるため(閉じたときの後始末 UT-9273、取り消し UT-9278、読みの順 UT-9279)だけに差し替える。製品の入口(`reader-entry.ts`)はどちらも渡さない。

### 72.4. 作業フォルダ

`hierarchy.bin`・`octree.bin` を解凍して置く所。`workRoot`(main が決める。アプリのデータの置き場の下)の下に、bundle ごとのフォルダ `<workRoot>/<workKey>/` を作る。**閉じても消さず**、次に同じ bundle を開いたら使い回す。

- `workKey`: `sha256("<path>\n<size>\n<mtimeMs>")` の 16 進の先頭 32 字。パス・大きさ・更新時刻が同じなら同じ bundle とみなし、どれかが違えば別のフォルダで解凍し直す(古いフォルダは上限で消える)。
- フォルダの中: `meta.json`(`lastUsed`・パス・大きさ・更新時刻)と `d<データセットの位置>-hierarchy.bin`・`d<…>-octree.bin`(`workFileName`)。名前は `workFileName` だけで決め、zip のエントリの名前を使わない(§72.8)。
- 解凍は `<名前>.part` へ書き、済んだら名前を替える。済んだかどうかは、名前が在って大きさが解凍後の大きさと一致するか(`has`)で見る。
- 開くとき: `sweepParts`(根の下の全部のフォルダの `*.part` を消す。前に途中で止まった解凍の残り)→ `prepare`(フォルダを作り、`lastUsed` を今にする)→ `evict`(合計が `workLimitBytes` を越えていたら、`lastUsed` の古いフォルダから消す。開くフォルダは越えていても消さない。`meta.json` の無いフォルダは一番古いものとして扱う)。
- 上限は `BUNDLE_WORK_LIMIT_BYTES`(20 GiB)。main が `open` の `workLimitBytes` で渡す。
- 空きの確かめ: まだ解凍していないファイルの解凍後の大きさの合計を `need` とし、`need > 0` で `need + WORK_FREE_MARGIN_BYTES`(512 MiB)が空き(`statfs` の `bavail × bsize`)より大きければ、bundle を開かずに `noSpace` を返す(`needBytes` は `need + 512 MiB`、`freeBytes` は空き)。全部が解凍済みなら確かめない。
- 進み具合: データセットの解凍を始めるときに `extract`(`running`)を 1 つ送り、その後は `EXTRACT_NOTIFY_MS`(200 ms)ごとに `.part` の大きさを見て送る。`done` は書いたバイト数(済んでいるファイルの分を含む)、`total` はそのデータセットの 2 ファイルの解凍後の大きさの合計。済めば `done`、失敗すれば `failed`(`error` つき)。閉じて止まったときは送らない。全部が解凍済みのデータセットは何も送らない(要約の `ready` が真)。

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
- `nvd: true` は `bundle_<serial>.json` と `bundle_<serial>/` の下を入れない(NVD の形になる)。`omit` は名前の一致するエントリを入れない。戻りの `files` は zip に入れた名前 → 解凍後の中身。
