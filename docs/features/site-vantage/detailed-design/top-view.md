<!-- detailed-design.md のパーツ(§76 上面図(統合の手順 4f))。節番号(§)は通し番号。目次: ../detailed-design.md -->

## 76. 上面図(統合の手順 4f)

段 4f(統合の手順 4。設計 `docs/integration-step4-design.md` §5.14)。占有地図の無いデータセット(NVD のほとんど、地図の無い bundle のデータセット)で、点群を真上から描いた上面図を読み取りプロセスで作り、占有地図と同じ道(`gridmap` の PNG と YAML)で地図のペインに出す。決まりと値は bundle-editor のアプリ(手順 5 で消した)の上面図から変えずに移し、この章(§76.1)を正とする。白黒の 1 枚だけで、色の上面図は持ち込まない(設計 §9)。

### 76.1. 計算と worker(bundle-editor から移したもの)

| ファイル(`packages/app/src/main/bundle/reader/`) | 持つもの | 移した元(bundle-editor のアプリの `src/`。手順 5 で消した) |
|---|---|---|
| `top-view.ts` | 値 `TOP_VIEW_*`・`pickTopViewNodes`・`topViewFloorZ`・`TopViewCanvas`・`encodeRgbaPng`・`scalePositions`・`cloudSpacing`・`topViewYaml`・`buildTopView`・`TopViewOutcome`・`TopViewSource` | `reader/top-view.ts`(色の配列・`colorImage`・`colorPng`・`colorDivisor` を消した)、`reader/cloud-store.ts` の `readCloudExtras` の `spacing` の所 |
| `top-view-host.ts` | `TopViewHost`・`spawnTopViewWorker`・`TopViewWorkerData`・worker との通信の型・`TOP_VIEW_STOP_TIMEOUT_MS` | `reader/top-view-host.ts` |
| `top-view-worker.ts` | worker スレッドの入口(配線だけ。計算は `buildTopView`) | `reader/top-view-worker.ts`(色の属性を読まない) |

`top-view.ts` は外部に触れない純な関数(点群の読み口は受け取る)で、worker と試験が同じものを使う。`sharp` を読まない(UT-9817・UT-9834)。

#### 76.1.1. 点の選び方と画素(`top-view.ts`)

| 値 | 中身 |
|---|---|
| `TOP_VIEW_MAX_POINTS` | `5_000_000`。使う点の数の上限 |
| `TOP_VIEW_BELOW_M`・`TOP_VIEW_ABOVE_M` | `0.2`・`2.0`。使う高さは床の高さから `−0.2`〜`+2.0` m(両端を含む) |
| `TOP_VIEW_HEAD_HEIGHT_M` | `1.7`。足元(`footprint`)の無い地点の、カメラの高さから床までの目安 |
| `TOP_VIEW_SPACING_FACTOR` | `1.5`。点の間隔に掛ける倍率 |
| `TOP_VIEW_MIN_RESOLUTION` | `0.02`。1 画素の大きさの下限(m) |
| `TOP_VIEW_MAX_SIDE` | `4096`。図の一辺の上限(画素) |
| `TOP_VIEW_SPACING_DIVISOR` | `128`。`spacing` の無い metadata.json の割り(§76.1.2) |

- `pickTopViewNodes(nodes)`: 名前の長さ − 1 を段とし、根から段ごとの点の数の累計が `TOP_VIEW_MAX_POINTS` を超えない最も深い段を選ぶ(根の段だけで超えても根の段は使う)。その段までの、点の数が 0 でないノードの名前を返す(`{ level, names }`)。八分木の段を丸ごと取る。
- `topViewFloorZ(panoramas)`: 各地点の足元の z(`footprint` が無ければ `position` の z − 1.7)の中央値(偶数個は中の 2 つの平均)。地点が無ければ `null`。座標はデータセット座標(点群と同じ。core の `Panorama.position`・`footprint`)。
- `TopViewCanvas(capacity, floorZ)`: `add(positions)` はデータセット座標の点(x, y, z の並び)のうち高さの範囲のものの xy だけを溜める(溜める量の上限は選んだノードの点の数の和)。`finish(spacing, level)` は点が無ければ `null`。あれば:
  - 外接矩形(xy の最小・最大)を求め、1 画素の大きさ `resolution = max(spacing / 2^level × 1.5, 0.02, 外接矩形の長い辺 / 4096)`。
  - 辺の画素数は `min(4096, max(1, ceil(辺 / resolution)))`。点の画素は `i = min(幅 − 1, floor((x − xMin) / resolution))`、`j = max(0, 高さ − 1 − floor((y − yMin) / resolution))`(上の行ほど y が大きい。ROS の占有地図と同じ向き。丸めの分は端へ寄せる)。
  - 画素ごとに点を数え、点の入った画素の数の 95 パーセンタイル(nearest-rank)を `p95` として、α = `max(1, round(min(1, sqrt(数 / p95)) × 255))`、点の無い画素は 0。**RGB は黒(0, 0, 0)**。SiteVantage の墨の式(`gridmapInk`。§21.4.6)は黒の不透明度を墨にするので、点の入った画素の墨は 0 より大きく、無い画素は 0(UT-9825・UT-9826)。bundle-editor は RGB を白にしていた。
  - 戻りは `TopViewImage { width, height, rgba, resolution, origin: [xMin, yMin, 0] }`。`origin` は画像の左下の画素の角(占有地図の YAML の `origin` と同じ意味。回転 0)。
- `scalePositions(ints, scale, offset)`: 整数の座標に軸ごとに `scale` と `offset` を当てたデータセット座標(`Float64Array`)。

#### 76.1.2. PNG・YAML・点の間隔と、図を作る道(`top-view.ts`)

- `encodeRgbaPng(width, height, rgba)`: 8 ビット RGBA・インターレース無しの PNG(各行のフィルタは 0、IDAT は `node:zlib` の `deflateSync`、CRC は `crc32`)。`sharp` を読み取りプロセスへ持ち込まないため自前で書く。戻りは PNG だけの `ArrayBuffer` を持つ `Uint8Array`(worker から所有権を移せる)。バイト列は IHDR・IDAT 1 つ・IEND の 3 つのチャンクで、白黒の図の値を試験で留める(圧縮の出力は zlib の作りで替わりうるので、IDAT は復号した値で留める。UT-9973)。
- `topViewYaml(resolution, origin)`: `resolution: <数>\norigin: [<x>, <y>, <z>]\n`。数は `String(n)` のまま(負の数・`1e-7` のような指数の形も)。`parseGridmapYaml`(§21.3.2)が読む 2 行だけで、読み戻すと同じ値になる(UT-9827)。
- `cloudSpacing(metadataText)`: metadata.json の `spacing` が正の有限の数ならそれ、でなければ `boundingBox` の最も長い辺 ÷ `TOP_VIEW_SPACING_DIVISOR`(PotreeConverter 2.0 の決まり)。`boundingBox` の `min`・`max` が 3 つの有限の数でなければ、`spacing` によらず投げる(bundle-editor の `readCloudExtras` と同じ。結果は `failed`)。JSON として読めなくても投げる(UT-9828)。
- `buildTopView(source: TopViewSource): Promise<TopViewOutcome | null>`: `TopViewSource` は `nodes`(名前と点の数)・`spacing`・`scale`・`offset`・`floorZ`・`readNode(name, pointCount): Promise<ArrayLike<number>>`(ノードの整数の座標)・`stopping()`。`pickTopViewNodes` で選んだノードを順に読み(ノードの間と、`finish`・PNG の符号化の前に `stopping()` を見て、真なら `null` を返し以後を読まない)、`TopViewCanvas` に足して `finish` する。
  - `TopViewOutcome` = `{ t: 'done'; png; resolution; origin }` | `{ t: 'empty' }`(高さの範囲に点が無い) | `{ t: 'failed' }`(1 ノードでも読めない・どこかで投げた。欠けた図を出さない)。

#### 76.1.3. worker と束(`top-view-host.ts`・`top-view-worker.ts`)

- `TopViewWorkerData { metadataText; hierarchyBytes; octreePath; floorZ }`: 点群の metadata.json の文字、作業フォルダの `hierarchy.bin` の中身、解凍した `octree.bin` のパス(worker が開く)、床の高さ。
- 通信: `TopViewToWorker = { t: 'stop' }`、`TopViewFromWorker = TopViewOutcome`(`done` の `png` は所有権を移す)。`TopViewWorkerLike = Pick<Worker, 'postMessage' | 'on' | 'terminate'>`、`TopViewSpawn = (data) => TopViewWorkerLike`(試験は同じスレッドの代役を渡す)。
- `spawnTopViewWorker(data)`: `new Worker(new URL('./top-view-worker.mjs', import.meta.url), { workerData: data })`(束ねた `bundle-reader.mjs` の隣)。
- `TopViewHost(spawn)`:
  - `build(data)`: worker を 1 つ起こし、最初に届いた結果を返す。起こせない・結果より先に `exit` か `error` が来たら `{ t: 'failed' }`(例外にしない)。結果の後の `exit` は見ない。`shutdown` の後は起こさず `failed`。
  - `shutdown()`: 止めた印(`stopped`)を立て、走っている worker があれば `stop` を送って `exit` を待ち、`TOP_VIEW_STOP_TIMEOUT_MS` = 2,000 ms で返らなければ `terminate` する。2 度呼んでも同じ終わりを待つ。走っていなければ何も送らない。
  - `stopped`: 止めた後か(止めたことによる `failed` を記録にしないために呼び手が見る)。
- `top-view-worker.ts`: `workerData` で core の `PotreeCloud.open`(`be-read.ts` から。§72.2)を開き、`buildTopView` に `spacing: cloudSpacing(metadataText)`、`scale`・`offset`(metadata)、ノードを `decodeNode` で復号した `positions` を渡す。`stop` を受けたら `stopping` を真にする(ノードの間で止まる)。点群を閉じてから結果を送り(止めた `null` は送らない)、`parentPort` を閉じて終わる。座標の計算とノードの選び方は持たない(UT-9823)。
- 束: `scripts/build.ts` が重なりの整理の worker と同じ設定(`ESM_REQUIRE_BANNER`)で `dist/main/top-view-worker.mjs` を作る。`scripts/package/verify.ts` の `APP_FILES` に入れる(UT-9835)。束は `potree-cloud.ts`・`node-codec.ts` を辿り、`sharp` を辿らない(UT-9834)。束ねた実物の worker を見本の NVD の点群で流すと、黒の画素の `done` を返す(UT-9833)。

作る順・結果の持ち方・読み取りプロセスの要求・main の出し方は §76.2、E2E は §76.3。

### 76.2. 作る順と出し方

読み取りプロセスが、開いた後に印のあるデータセットの上面図を 1 つずつ作ってメモリに持ち(ファイルに残さない。作業フォルダにも書かない)、main の要求 `topView` に PNG と YAML のバイト列で答える。main の `BundleSession` はそれを占有地図の口(§72.5.3 の `gridmapPath`・`probe`・`fetchTo`)で返すので、レンダラ・`viewer-service`・`gridmap.ts` は変えない。

| ファイル | 持つもの |
|---|---|
| `src/main/bundle/reader/top-view-queue.ts` | `TopViewQueue`(作る順と結果の持ち方)・`TopViewQueueOptions`・`TopViewFailure` |
| `src/main/bundle/reader-protocol.ts` | `BundleSummaryDataset.topView`・`TopViewFiles`・要求と知らせの型 |
| `src/main/bundle/reader/bundle-reader.ts` | 要約の印、列を作る(`#topViewQueue`)・`start`、要求 `topView`、`#close` で止める、差し込み口 `BundleReaderDeps.topViewSpawn` |
| `src/main/bundle/reader-client.ts` | `BundleReaderClient.topView`、`topViewFailed` を記録へ |
| `src/main/bundle/bundle-session.ts` | `gridmapPath`・`probe`・`fetchTo` を上面図で答える |
| `src/main/safe-log.ts` | 記録の事象 `topViewFailed` |

各データセットの上面図の PNG は、読み取りプロセス(`TopViewQueue` の控え)・main(`BundleSession` の控え)・レンダラ側の地図(`viewer-service` の `site.maps`)の 3 か所に、bundle を閉じるまで持たれる。画像は小さいので、読み取りプロセスの控えを手渡しで空けるような手間は掛けない(受け入れたトレードオフ)。

#### 76.2.1. 作る条件・材料と順(`TopViewQueue`)

- **作る条件**: 要約の `BundleSummaryDataset.topView` = 占有地図が無い(`gridmap === null`)・点群がある・パノラマが 1 枚以上。階・サイトの地図(カラーの地図)では決めない(設計 §9 の 25)。見本の NVD は真、占有地図のある NVD・見本の bundle・パノラマの無いデータセットは偽(UT-9839)。
- **列を作る時と始める時**: `BundleReader` は開いた状態(`OpenState`)を組むときに、印のある位置の列で `TopViewQueue` を作る(無ければ作らない。`OpenState.topView` は null)。`opened` を送って解凍を始めた直後に `start()` する。取り消された `open` は始めない。列を先に作るので、`opened` の直後に届いた `topView` の要求も列で待てる。
- **材料**(`prepare(position)`): 床の高さは core のデータセットの全パノラマ(`bundle.datasets[位置].panoramas` の `position`・`footprint`。**データセット座標**で、点群と同じ座標)の `topViewFloorZ`。要約の `panoramas` はサイト座標(`sitePosition`・`siteFootprint`)なので使わない(UT-9844 は `tz` を 7 に動かした bundle で、床の高さが core のデータセット座標の中央値のままなのを確かめる)。床の高さが `null` なら `null`(記録しない)。そのデータセットの解凍(`cloud.ready`)を待ち、要約の `cloud.metadata` の文字、作業フォルダの `workFileName(位置, 'hierarchy')` の中身、`workFileName(位置, 'octree')` のパスで `TopViewWorkerData` を作る。
- **`new TopViewQueue({ positions, prepare, host, failed })`**: `host` は `TopViewHost(topViewSpawn)`(§76.1.3)の `build`・`shutdown`・`stopped`。
  - `start()`: 位置の順に 1 つずつ: `prepare` → `host.build` → 結果をその位置の答えにする。前の位置が終わるまで次の `prepare`・`build` を呼ばない。2 度目からは何もしない(UT-9836)。
  - 結果: `done` は `{ png, yaml }`(`yaml` は `topViewYaml(resolution, origin)` の UTF-8)。`empty`・`failed` は `null` で `failed(位置, 'empty' | 'failed')`。`prepare` が投げた(解凍の失敗)は `null` で `failed(位置, 'cloud')`、次の位置へ進む。`prepare` の `null` は記録せず `null`(UT-9837)。`failed` の知らせが投げても捕まえて捨て、処理されない拒否にせずに次の位置へ進む(UT-9972)。
  - `get(position)`: その位置の答えの `Promise`(作り終えるまで待つ。`start` の前に頼んでもよい)。同じ位置は何度頼んでも同じ答え(作り直さない)。列に無い位置は `null`。
  - `shutdown()`: 止めた印を立て、待っている `get` を全部 `null` で終え、`host.shutdown()` だけを待つ。解凍を待っている `prepare` は待たない(閉じるときに解凍の拒否は bundle を閉じた後に来るので、待つと閉じが止まる)。止めた後は残りを作らず、止めたことによる失敗(後から投げた `prepare`・止めた worker の `failed`)は `failed` に渡さない(UT-9838)。

#### 76.2.2. 読み取りプロセスの要求と知らせ

| main → 読み取り(`ToReader`) | 読み取り → main(`FromReader`) |
|---|---|
| `topView`(`id`・`dataset`: 要約の位置) | `topView`(`id`・`files: TopViewFiles \| null`)か `failed` |
| — | `topViewFailed`(`dataset`・`reason: 'empty' \| 'failed' \| 'cloud'`)。作れなかったときに 1 度だけ、答えより先に送る頼まれない知らせ |

- `TopViewFiles { png: Uint8Array; yaml: Uint8Array }`(占有地図の 2 つのファイルと同じ形)。1 回の往復で両方を返す(`probe` が大きさを知るため)。
- 答えは作り終えるまで待つ(解凍の後に作るので、点群の大きいデータセットは遅い)。待っている間も、ほかの要求(点群の `read` など)は今までどおり来た順に答える(要求は待ち行列に並べない。§72.3.3。UT-9840)。
- 開いていない・位置が整数でない・印の無い位置は `failed` の `invalid`(UT-9841)。
- 作れなかったデータセット(`files: null`)は、地図の無いデータセットと同じ扱い(`noMap`)になり、記録に残すだけで画面の知らせは出さない(UT-9843)。

#### 76.2.3. 閉じる

- `#close` は、重なりの整理(§74.2.5)と上面図の列の `shutdown` を **並べて**(`Promise.all`)待ってから bundle を閉じる。それぞれ止まるのを待つのは `OVERLAP_CLOSE_MS`・`TOP_VIEW_STOP_TIMEOUT_MS`(どちらも 2,000 ms)までなので、両方が止まらなくても main の `READER_CLOSE_TIMEOUT_MS`(3 秒)の内に `closed` を送る(1 つずつ待つと 4 秒になる。UT-9845)。
- 作っている途中の worker には `stop` が届き、待っている `topView` の要求は今の `#pending` の作りで `failed` の `aborted` になり、止めたことによる `topViewFailed` は送らない(UT-9842)。

#### 76.2.4. main の話し口(`BundleReaderClient`)

- `topView(dataset, signal): Promise<TopViewFiles | null>`: 番号を付けて `topView` を送り、同じ番号の `topView` の `files` を返す。`failed` は `readerFailure` で投げる。`signal` で切ると `cancel` を送り `aborted`(`read` と同じ。UT-9846)。
- `topViewFailed` は記録に出す: `safeLog('topViewFailed', { datasetId: dataset + 1, codes: [理由の大文字] })`(`[site-vantage] topViewFailed dataset=<ID> codes=EMPTY|FAILED|CLOUD`)。ログの出口は `safeLog` だけ(§5.8)。`close` の後は出さない(`extract`・`overlap` と同じ。UT-9847)。

#### 76.2.5. main の出し方(`BundleSession`)

- `reader` は `BundleReaderClient` の `read`・`close`・`topView`。
- `gridmapPath(id)`: 占有地図か `topView` のあるデータセットは `GRIDMAP_PATH`、ほかは `null`。
- `probe`・`fetchTo` の `{ prefixPath }` が `topView` のデータセットのとき: `GRIDMAP_PATH` は上面図の PNG、`gridmapYamlPath(GRIDMAP_PATH)` は YAML で答える(ほかのパスは `notFound`)。
  - 読み取りプロセスへはデータセットごとに **1 度だけ** `topView` を頼んで `Promise` を控え、閉じるまで使い回す。頼むときの `signal` はセッションの(閉じると切れる)もので、最初の呼び手のものではない(呼び手が切っても控えを壊さない)。頼みが失敗(拒否。読み取りプロセスの `invalid` など)したら控えを捨て、次の読みで頼み直す(`null` の答えは控えたまま。UT-9970)。
  - `probe` は答えが来るまで待ち(地図は全部を読み終えてから出る)、大きさは控えのバイト列の長さ。`fetchTo` は控えのバイト列の範囲を `sink` へ書く(範囲の検査は読み取りプロセスの `read` と同じで、外・負・整数でないは `invalid`)。パスと範囲を確かめてから `sink.reset()` を呼ぶ(`cloud/metadata.json` の枝と同じ。UT-9971)。待ちは呼び手の `signal` で切れる(`aborted`)。
  - 答えが `null` なら `notFound`(地図の無いデータセットと同じ。UT-9848・UT-9849)。閉じた後は今までどおり `aborted`。

### 76.3. E2E(`e2e/top-view.spec.ts`)

見本の NVD(`makeSampleNvd`。§75.1.7)と、占有地図・カラーの地図を外した見本の bundle(`makeSampleBundle({ omit })`)を「bundle を開く」で開いて見る。上面図は解凍の後にできるので、地図は `expect.poll` で `floorMap()` の `drawn.maps` が 1 になるのを待つ(地図は全部を読み終えてから出る。§76.2.5)。地図の口 `FloorMapProbe` は地図の画像の範囲と解像度を持たず、レンダラは変えないので、上面図の置き場所は画素の濃さで、占有地図であることは main の口 `viewerStats()` の地図のバイト数で見る。

| ID | 見ること | 判定 |
|---|---|---|
| FT-5084 | 占有地図の無い NVD の上面図 | `floorMap()` が `state: 'ready'`・`reason: null`・`drawn.maps` が 1・`drawn.tiles` が 0、パノラマの印が `MAP_PANOS.length`(3)件。地図の canvas の、部屋の中で印から離した所(データセット座標 (4.5, 6.5))の画素が、点群の外(−3, 4)の画素より暗い(明るさの和で 60 以上。`e2e/support/floor-map.ts` の `mapColorAt`。bundle-open.spec.ts と共に使う)。`viewerStats().map.bytes` が 0 より大きい。コンソールに `error` の行が無く、main の記録に `topViewFailed` が無い。地図を `shot` で残す |
| FT-5085 | 占有地図のある NVD(`gridmap: true`) | `drawn.maps` が 1・`reason` が null、3 秒置いても `drawn.maps` は 1(上面図と同時に出ない)。`viewerStats().map.bytes` が見本の `map.2cm.png` と `map.2cm.yaml` のバイト数の和(NVD はカラーの地図を持たないので、地図のバイトは占有地図だけ。地図の置き方の解像度は `map.2cm.yaml` のもの) |
| FT-5086 | 占有地図を外した bundle | `map-room/maps/` の 2 つを外した bundle では、カラーの地図のタイルが出そろい、8 秒置いても `drawn.maps` は 0・`drawn.tiles` が 1 以上(カラーの地図のある階では上面図を描かない。§37.4.1 の `#needGrid`)。カラーの地図(`bundle_<serial>/maps/building_1/` の 2 つ)も外して開き直すと `drawn.maps` が 1・`drawn.tiles` が 0 で、部屋の中(サイト座標。`MAP_SHIFT` を足す)が点群の外より暗い。コンソールに `error` の行が無く、`topViewFailed` が無い |
| FT-5087 | 待っている間に閉じる | NVD の行が開いた直後(地図は `idle` で `drawn.maps` が 0)に入口の行を消して閉じ、同じパスに占有地図のある NVD を書いて開くと、`drawn.maps` が 1・`reason` が null。開き直した後の `viewerStats().map.bytes` の増え方が見本の占有地図の 2 つのファイルのバイト数の和に等しい(前の上面図が混じらない)。コンソールに `error` の行が無く、main の記録に `topViewFailed`(止めたことによる打ち切りの誤り)が無い |

- 共通の補助: 地図の口と画素の色は `e2e/support/floor-map.ts` の `mapProbe`・`mapColorAt`(canvas の外は null)、入口の行を消して閉じるのは `e2e/support/bundle.ts` の `removeBundle`。コンソールの `error` の行と捕まえられなかった例外は `AppHandle.consoleErrors`(起こしている途中から、起動をまたいで覚える。FT-5086 の起こし直しの前後もまとめて見る)。統合の残りで、spec ごとの写し(`recordErrors`・`mapColorAt`・`removeBundle`)をここへ移した。
- NVD の E2E の FT-5079(§75.3.2)は、地図のペインの判定を `noMap` から上面図(`reason: null`・`drawn.maps` が 1)に書き直した。ほかの判定は変えない。
- 守り: `bundle-open`・`mask`・`overlap`・`pano-map`・`cloud-settings` の E2E が今のまま通る(IVION と占有地図のある bundle の地図の見え方は変わらない)。
