<!-- detailed-design.md のパーツ(§76 上面図(統合の手順 4f))。節番号(§)は通し番号。目次: ../detailed-design.md -->

## 76. 上面図(統合の手順 4f)

段 4f(統合の手順 4。設計 `docs/integration-step4-design.md` §5.14)。占有地図の無いデータセット(NVD のほとんど、地図の無い bundle のデータセット)で、点群を真上から描いた上面図を読み取りプロセスで作り、占有地図と同じ道(`gridmap` の PNG と YAML)で地図のペインに出す。決まりと値は bundle-editor のまま(bundle-editor の機能設計 §2.34.7〜§2.34.13・詳細設計 §4.75.6〜§4.75.9。`docs/features/bundle-editor/detailed-design/33-nvd.md`)。白黒の 1 枚だけで、色の上面図は持ち込まない(設計 §9)。

### 76.1. 計算と worker(bundle-editor から移したもの)

| ファイル(`packages/app/src/main/bundle/reader/`) | 持つもの | 移した元(`packages/bundle-editor-app/src/`) |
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

- `encodeRgbaPng(width, height, rgba)`: 8 ビット RGBA・インターレース無しの PNG(各行のフィルタは 0、IDAT は `node:zlib` の `deflateSync`、CRC は `crc32`)。`sharp` を読み取りプロセスへ持ち込まないため自前で書く。戻りは PNG だけの `ArrayBuffer` を持つ `Uint8Array`(worker から所有権を移せる)。
- `topViewYaml(resolution, origin)`: `resolution: <数>\norigin: [<x>, <y>, <z>]\n`。数は `String(n)` のまま(負の数・`1e-7` のような指数の形も)。`parseGridmapYaml`(§21.3.2)が読む 2 行だけで、読み戻すと同じ値になる(UT-9827)。
- `cloudSpacing(metadataText)`: metadata.json の `spacing` が正の有限の数ならそれ、でなければ `boundingBox` の最も長い辺 ÷ `TOP_VIEW_SPACING_DIVISOR`(PotreeConverter 2.0 の決まり)。`boundingBox` の `min`・`max` が 3 つの有限の数でなければ、`spacing` によらず投げる(bundle-editor の `readCloudExtras` と同じ。結果は `failed`)。JSON として読めなくても投げる(UT-9828)。
- `buildTopView(source: TopViewSource): Promise<TopViewOutcome | null>`: `TopViewSource` は `nodes`(名前と点の数)・`spacing`・`scale`・`offset`・`floorZ`・`readNode(name, pointCount): Promise<ArrayLike<number>>`(ノードの整数の座標)・`stopping()`。`pickTopViewNodes` で選んだノードを順に読み(ノードの間で `stopping()` を見て、真なら `null` を返し以後を読まない)、`TopViewCanvas` に足して `finish` する。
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
