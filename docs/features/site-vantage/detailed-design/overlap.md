<!-- detailed-design.md のパーツ(§74 重なりの整理(統合の手順 4d))。節番号(§)は通し番号。50 KB を越えそうなら overlap-2.md へ分け、節番号は変えない。目次: ../detailed-design.md -->

## 74. 重なりの整理

段 4d(統合の手順 4。設計 `docs/integration-step4-design.md` §5.12)。bundle を開いた SiteVantage で、複数のデータセットの点群が重なる所を升ごとに 1 つのデータセットに決め、ほかのデータセットの点を描かない(表示だけ。書き出しに効かない)。決まりと値は bundle-editor のアプリ(手順 5 で消した)の重なりの整理から変えずに移し、この章(§74.1・§74.4)を正とする。

### 74.1. 数える本体(bundle-editor から移したもの)

数える本体は bundle-editor のアプリから移した。移した先(`packages/app`)を正にし、bundle-editor のアプリの写しは手順 5 でアプリごと消した。中身は写しで、違うのは置き場と次の 3 つ。

1. 勝者の表(`WinnerTable`・`WinnerTableWire`)と、番号の開番地の表の探し方(`slotOf`・`shiftOf`・`findSlot`・`newKeys`・`insertKey`)を `overlap-counts.ts` から `shared/overlap-table.ts` へ切り出した。読み取り側(作る)とレンダラ(引く)の両方が使い、レンダラは `main/` を読めないため。探し方は `overlap-counts.ts` が `shared/overlap-table.ts` から読み、写しを持たない。
2. `plainWinnerWire` を足した(§74.1.2)。
3. IPC と読み取りプロセスの通信の型を `shared/overlap-api.ts` に置いた(§74.1.2)。

| ファイル(`packages/app/src/`) | 持つもの | 移した元(bundle-editor のアプリの `src/`。手順 5 で消した) |
|---|---|---|
| `shared/overlap-grid.ts` | 格子・升の番号・高さの区間・広げ方・印の値・上限(§74.1.1)。型は `shared/node-box.ts` の `Box3`・`Vec3` | `shared/overlap-grid.ts` |
| `shared/overlap-table.ts` | `WinnerTable`・`WinnerTableWire`・`plainWinnerWire` と探し方(§74.1.2) | `reader/overlap-counts.ts` の一部 |
| `shared/overlap-api.ts` | `OverlapState`・`OverlapTableView`・`OverlapEvent`・`ReaderOverlapMessage`・`OVERLAP_TABLE_MAX_SLOTS`(§74.1.2)。形の確かめと知らせの名前は §74.3.2・§74.3.1 | (新規) |
| `main/bundle/reader/overlap-counts.ts` | `SparseCounts`・`countsCapacity`・`OverlapSource`・`decideWinners`・`LevelCoverage` と値の定数(§74.1.3) | `reader/overlap-counts.ts` の残り |
| `main/bundle/reader/overlap-engine.ts` | `OverlapEngine`・`OverlapDataset`・`OverlapUpdate`・`siteBoxOf`・送る間隔の定数(§74.1.4) | `reader/overlap-engine.ts` |
| `main/bundle/reader/overlap-cache.ts` | `.overlap.bin`(版 4)の符号化と復号・名前(§74.1.5) | `reader/overlap-cache.ts` |

どのファイルも Worker・DOM・Electron に依らない。`overlap-cache.ts` だけが `node:zlib` を読む(読み取りプロセスの側)。移したファイルの頭のコメントは §74.1 の節を指し、移した元を 1 行で書く。試験も同じ名前で移し、番号を SiteVantage の帯(UT-9706〜)に振り直した(`test-unit/overlap.yml` の各ケースの `note` に bundle-editor の元の番号)。

#### 74.1.1. 格子(`shared/overlap-grid.ts`)

- `OverlapGrid`: `{ floors?, origin: Vec3, interval, dims: [nx, ny, nz] }`。格子の番号は x + y × nx + z × nx × ny。`OVERLAP_MAX_CELLS` = 2^32 − 2(番号 + 1 が uint32 に収まる)。
- `planOverlapGrid(boxes, base = OVERLAP_BASE_INTERVAL_M, floors?)`: 外接箱を `dims` = 各軸 floor(辺 ÷ 間隔) + 1 で覆う。`OVERLAP_BASE_INTERVAL_M` = 0.05 m。積が `OVERLAP_MAX_CELLS` を超える間は間隔を 2 倍にする。箱が無ければ null。`floors` を渡すと xy だけを格子に分け、`dims[2]` を階の数にした階ごとの四角柱にする(空の配列なら全体で 1 段)。
- `overlapCell(grid, x, y, z)`: 各軸 floor((v − origin) ÷ interval)。四角柱の格子では z の代わりに点の入る階(`zMin` ≤ z < `zMax` で多角形の中。偶奇則。空の多角形はどこでも中)の位置を使う。範囲の外・どの階にも入らない点は −1。
- `widenOverlapGrid(grid)`: 原点は同じで間隔 2 倍、`dims` は各軸 ceil(n ÷ 2)(四角柱の格子は階の数を保つ)。`widenedCell(grid, cell)` は番号を広げた格子の番号へ写す(2^31 を超える番号でも桁を落とさない)。`sameOverlapGrid` は間隔・原点・大きさを比べる。
- 高さの区間: `OVERLAP_HEIGHT_SLOT_M` = 0.25 m の区間を 32 区間のビットで持ち、8 m で折り返す。`overlapHeightSlot(grid, z)` は区間の番号、`overlapNearMask(slot)` は前後 `OVERLAP_HEIGHT_REACH` = 2 区間(約 ±0.5 m)のビット。`OVERLAP_HEIGHTS_ALL` は全部の区間。
- `OVERLAP_MAX_DATASETS` = 254(勝者の値 1〜255 に入る数)。点の印 `OVERLAP_MARK` = `{ none: 0, winner: 1, drop: 2 }`。

#### 74.1.2. 勝者の表と通信の型(`shared/overlap-table.ts`・`shared/overlap-api.ts`)

- `WinnerTableWire`: `{ keys: Uint32Array; values: Uint8Array; heights: Uint32Array; size; survivors: { position; keys: Uint32Array; size }[] }`。開番地の表で、キーは格子の番号 + 1、値は勝者のデータセットの位置 + 1、同じ位置に勝者の点のある高さの区間のビット。枠の数は 2 のべき乗で件数の 2 倍以上(`newKeys`。下限 16)。`survivors` はデータセットごとの「勝者でなくても残す格子」(同じ作りのキーだけの表)。載せるのは点を消すデータセットがある格子だけで、載っていない格子は 0(勝者なし)。
- 番号の散らし方は Fibonacci hashing(`slotOf` = `Math.imul(cell, 0x9e3779b1) >>> shiftOf(容量)`)。`findSlot` は無ければ −1、`insertKey` は同じ番号を入れない前提で入れる。`SparseCounts` と `decideWinners` の作業の表も同じ `slotOf`・`shiftOf` を使う。
- `WinnerTable`: `new WinnerTable(wire)`・`static build(entries, survivors?)`・`get(cell)`・`heightsAt(cell)`・`keeps(position, cell)`・`forEach`・`wire`・`equals(other)`(件数・組・高さのビット・残す格子が同じか)・`size`。作った後は書き換えない。
- `build` と `newKeys` は `SharedArrayBuffer` を作る(worker と読み取りプロセスの本体が複製せずに同じものを読む)。レンダラは cross-origin isolated でなく `SharedArrayBuffer` を作れないので、`build` を呼ばず、届いた wire から `new WinnerTable(wire)` を作るだけにする。表が無いことは判定を null にして表し、`build([])` を使わない。
- `plainWinnerWire(wire)`: どの配列も普通の `ArrayBuffer` の写し(`new Uint32Array(a)` など)にした wire を返す。プロセスの間は `SharedArrayBuffer` を渡せないので、読み取りプロセスは送る前にこれを通す。写しから作った表は元と `equals`。
- `shared/overlap-api.ts`(型と上限だけ):
  - `OverlapState = 'preparing' | 'counting' | 'done' | 'stopped' | 'tooMany'`。
  - `OverlapTableView { generation; grid: OverlapGrid; table: WinnerTableWire }`(table は `plainWinnerWire` を通したもの)。
  - `OverlapEvent { handle: number; generation; state; percent; levelsDone; levelsTotal }`(main → レンダラ。表を添えない)。
  - `ReaderOverlapMessage = { t: 'overlap'; generation; state; percent; levelsDone; levelsTotal; table: OverlapTableView | null }`(読み取りプロセス → main。表は変わったときだけ添える)。
  - `OVERLAP_TABLE_MAX_SLOTS` = 2^26(1 つの配列の枠の数の上限。越える表は main が捨てる)。

#### 74.1.3. 点数と勝者(`main/bundle/reader/overlap-counts.ts`)

- `SparseCounts`: 格子の番号 → 点数と点のある高さの区間のビットの開番地の表(`add` で点数は足し、ビットは OR でまとまる)。詰まりが 0.7 を超えたら 2 倍にする。`bytes` は表のメモリ、`probes` は番号が先の位置へずれた回数の累計。`addAll(other)` は先に `countsCapacity(entries)`(詰まりが 0.7 を超えない最小の 2 のべき乗。下限 1024)まで広げてから足す(同じ散らし方の順の表を小さい表へ足しながら育てると番号が先頭に固まり探索が 2 乗になる)。
- `OverlapSource`: 候補のデータセットごとの `{ position, size, forEach(cb), get(cell), heights(cell) }`(`size` は `forEach` が渡す格子の数の上限)。
- `decideWinners(grid, sources, keepPoints = OVERLAP_KEEP_POINTS, stats?)`: 作業の表は `size` の和の `countsCapacity` を先に確保して育てない。`stats` を渡すと票を入れる間の `probes` を `voteProbes` に書く。
  1. 候補を順に見て、点数が今の最多より多ければ勝者を替え、等しければ勝者なし。2 つ目の候補が来た格子に「競る」印を付ける。
  2. 最多が `OVERLAP_MIN_POINTS` = 3 未満の格子を勝者なしにする。
  3. 四角柱の格子では、競る四角柱の勝者を `OVERLAP_DENSITY_CELL_M` = 0.25 m の区画の周り `OVERLAP_DENSITY_REACH` = 2 区画の点数の合計で決め直す(その四角柱に点がある候補だけ。同点の四角柱もここで決まる)。
  4. 近所の多数決を 1 回: 競る格子ごとに周りの勝者の票を数え(自分に 1 票。四角柱の格子は同じ階の周囲 8 本、ほかは 26 近傍)、最多の票が 1 つに決まり、そのデータセットに点があれば替える。票は替える前の値で数える。勝者なしは埋めない。
  5. 四角柱の格子では、同じ勝者の塊のうち `OVERLAP_MERGE_M2` = 1 m² 未満のものを小さい順に外周の最多の勝者へ替える(同数は位置の小さい方。その勝者の点がある競る四角柱だけ)。
  6. 勝者でない候補のうち点数が `keepPoints` 以上のものを残す。既定の `OVERLAP_KEEP_POINTS` は無限大(勝者だけを出す)。
  7. 競り、勝者があり、残す候補の数が 候補の数 − 1 より少ない格子を `WinnerTable` に載せ、勝者の高さのビットと残す格子の組を持たせる。
- `LevelCoverage`: `OVERLAP_BLOCK_CELLS` = 16 格子ごとの区画に、今の段のノードの箱(サイト座標)が触れる数を持つ(四角柱の格子は xy だけ)。`stamp(box, ±1)`・`eligible(cell)`(その区画が 0 か)・`mortonKey(x, y, z)`(区画の Morton 順の鍵)。

#### 74.1.4. 段ごとの数え(`main/bundle/reader/overlap-engine.ts`)

- `OverlapDataset { position; rotation(行優先 3 × 3); translation; box(根の箱。データセット座標); nodes: { name; points }[]; readPositions(name) }`。`siteBoxOf(box, rotation, translation)` は 8 隅を変換した外接箱。
- `OverlapEngine(options)`: `grid`・`source: OverlapSourceId`・`datasets`・`cachePath`(null は読まない)・`send(update)`・`readFile`・`writeFile`(一時ファイルを経て置き換える)と、試験で差し替える `now`・`sendIntervalMs`・`winnerIntervalMs`・`maxCountBytes`。
- `run()`: キャッシュを読み(合えば続きの段から。全段済みなら数えない)、段の昇順に数える。同じ段の中は箱の中心の区画の Morton 順。段の終わりに今の段の表を前の段までの表へ足し(`addAll`)、勝者を決めて送る。段の途中は、前に決めてから max(`OVERLAP_WINNER_INTERVAL_MS` = 30,000 ms, 前に決めるのにかかった時間 × `OVERLAP_WINNER_COST_RATIO` = 10)経ったら勝者を決めて送り、それまでは `OVERLAP_SEND_INTERVAL_MS` = 5,000 ms おきに進み具合だけ送る。段の途中の比べる値は `eligible` な格子だけ「前の段まで + 今の段」、ほかは「前の段まで」。
- 点はデータセット座標 → サイト座標(`rotation`・`translation`)→ `overlapCell` で数え、サイトの z の区間のビットを立てる。範囲の外の点は数えない。点 0 のノードは読まない。
- 読めないノードが出たデータセットは候補から外し、残りのノードを読まず、保存にも含めない。`stop()` の後は次のノードへ進まず、終わりの通知を出さない。`setHidden(positions)` は数え直さずに残りの候補で勝者を決め直して送る。
- 勝者の表が前と同じ(`WinnerTable.equals`)なら `winners: null` で送る。`OverlapUpdate { grid; winners; levelsDone; levelsTotal; percent; counting }`。`percent` は数え終えたノードの点数の割合(キャッシュの段を含む。点が無ければ 100)。
- 点数の表の `bytes` の合計が `OVERLAP_MAX_COUNT_BYTES` = 2 GiB を超えたら、間隔を 2 倍にして全部の表をまとめ直し、残りのノードで `LevelCoverage` を作り直す。全軸が 1 格子になったらやめる。通知は今の格子を添える。
- `save(projectPath)`: 数え終えた段までの表を `overlapCachePath(projectPath)` へ書く(今の段の点数を含めない)。

#### 74.1.5. キャッシュ(`main/bundle/reader/overlap-cache.ts`)

- `.overlap.bin`: 先頭の 8 バイトの印 `BEOVLAP\n`、uint32 LE のヘッダの長さ、JSON のヘッダ、データセットごとの本体を順に。bundle-editor と同じ形の版 4(`OVERLAP_CACHE_VERSION`)で、互いに書いたキャッシュを読める(UT-9742 は bundle-editor の符号化で作った固定のバイト列を読む)。
  - ヘッダ: `{ version: 4, source: { fileName, size, serial }, grid: { origin, interval, dims }, level, totalLevels, datasets: [{ position, entries, bytes, crc32 }] }`。`grid` は広げた後の格子(`floors` は書かない)、`level` は数え終えた段(無ければ −1)。
  - 本体: 格子の番号の昇順に「番号の差分」「点数」「高さの区間のビット」を LEB128 で並べ、deflate で圧縮する。
- `OverlapSourceId { fileName; size; serial }`: bundle の識別(プロジェクトファイルの `source` と同じ 3 つ)。
- `overlapCachePath(projectPath)`: `.mask.json` を `.overlap.bin` に替え、ほかの名前には `.overlap.bin` を足す。
- `decodeOverlapCache(bytes, expected)`: `expected.grid`(計画した格子)をファイルの間隔に届くまで `widenOverlapGrid` で広げて比べ、広げた格子を返す。印・版・識別・格子・段の数と範囲・データセットの位置の並びが合わない、長さや crc32 が合わない、番号が範囲の外・昇順でない、点数や高さが 0、余りがあるなら null。読めないときも投げない(呼び手は最初から数える)。

### 74.2. 読み取りプロセスの数え(worker・キャッシュの書き時・閉じ方)

数えは bundle の読み取りプロセス(§72.3)の中の worker スレッドで行う。読み取りプロセスの要求(パノラマ・点群の読み)を数えで止めない。main・レンダラは数えに触れず、読み取りプロセスの知らせ(`ReaderOverlapMessage`)を受けるだけ。

| ファイル(`packages/app/src/main/bundle/reader/`) | 持つもの | 移した元(bundle-editor のアプリの `src/`。手順 5 で消した) |
|---|---|---|
| `overlap-host.ts` | `OverlapHost`・`spawnOverlapWorker`・`readOverlapMaterial`・worker との通信の型・`OVERLAP_CLOSE_MS` | `reader/overlap-host.ts`(印 `marks`・`warn`・`save` の口は持たない) |
| `overlap-worker.ts` | worker スレッドの入口(配線だけ。処理は `OverlapEngine`) | `reader/overlap-worker.ts` |
| `bundle-reader.ts` | `overlapStart`・`overlapHidden` の口と、`#close` の呼び出しだけ | (`reader/reader-service.ts` の該当の所) |
| `be-read.ts` | core の `PotreeCloud`(`read.ts`)と `decodeNode`(`potree/node-codec.ts` を直に)を足した | — |

#### 74.2.1. 通信

- ToReader `{ t: 'overlapStart' }`・`{ t: 'overlapHidden'; datasets: readonly number[] }`(`datasets` は要約の位置)。どちらも `id` を持たず、返事を返さない(`extract` と同じ頼まれない知らせの組)。開いていなければ何もしない。何度送ってもよい。
- FromReader `ReaderOverlapMessage`(§74.1.2)= `{ t: 'overlap'; generation; state; percent; levelsDone; levelsTotal; table: OverlapTableView | null }`。`table` は表が変わったときだけ添え、どの配列も `plainWinnerWire` で普通の `ArrayBuffer` に写す(§74.1.2)。
- `BundleReader` は `overlapStart`・`overlapHidden` のどちらかを初めて受けたときに `OverlapHost` を作る(開いた bundle に 1 つ)。`overlapStart` で `start()`(2 度目は何もしない。解凍を待つので待たずに返る)、`overlapHidden` で `setHidden()`。**隠すだけでは始めない**(bundle-editor の `setHidden` は始めていた)。試験は `BundleReaderDeps.overlapSpawn` で worker を作り物にする(既定は `spawnOverlapWorker`)。
- worker との通信は bundle-editor のまま。`OverlapToWorker` = `hidden`・`save { id; path }`・`stop`、`OverlapFromWorker` = `update { update: OverlapWorkerUpdate }`・`saved { id; error }`。`OverlapWorkerData { grid; source; cachePath; datasets: OverlapDatasetInit[] }`。

#### 74.2.2. 始め方と状態

`OverlapHost(options)`: `bundlePath`・`floors`(要約の `floors` の `zMin`・`zMax`・`polygon`)・`source`(`ProjectFile` と同じ 3 つ: ファイル名・開いたときの大きさ・serial)・`datasetCount`(点群の無いものも数える)・`clouds`(点群を持つデータセットの位置と、core の `siteTransform` の行優先の回転・平行移動。要約の `r11`〜`tz` から作り直さない)・`prepare(position)`・`send`・`spawn`・`closeMs?`。

`start()` の順:

1. `datasetCount` > `OVERLAP_MAX_DATASETS`(254)なら起こさず `tooMany` を送って終わる。
2. 点群が 2 つ未満なら、解凍を待たずに `done`(100 %、表なし)を 1 度送って終わる。
3. `preparing`(0 %)を送り、点群を位置の順に `prepare` する。`prepare` は `CloudState.ready`(解凍の済み)を待ち、`readOverlapMaterial` で材料を作る: 箱は要約の点群の `metadata`(utf8)の `boundingBox`(min・max が 3 つの有限の数でなければ失敗)、`hierarchy` は作業フォルダの `d<位置>-hierarchy.bin` を読み、`octree` は作業フォルダのパスを渡す(worker が開く)。失敗したデータセット(解凍の失敗・閉じた・metadata が読めない)は候補から外す。全部の `prepare` が決まるのを待ってから次へ。
4. **準備の後**の候補が 2 つ未満なら、worker を起こさず `done`(100 %、表なし)。キャッシュも書かない(候補が 1 つでは勝ちの表が空。bundle-editor と同じ結果で、全部の点を読む無駄を省く)。
5. 候補の箱(`siteBoxOf`)と階で `planOverlapGrid` し、`spawn({ grid, source, cachePath: overlapCachePath(defaultProjectPath(bundlePath)), datasets })`。起こせなければ `stopped`。起こしたら、それまでに覚えた隠し方があれば `hidden` を渡す。

途中で閉じ始めたら(§74.2.5)、どの段でも先へ進まず、起こさず、知らせない。

worker の `update` を受けると、`winners` が null でなければ世代を 1 進め、`{ generation, grid, table: plainWinnerWire(winners) }` を添える。状態は `counting` が真なら `counting`、偽なら `done`。worker の `error`・`exit`(閉じる途中でないとき)は、最後の世代・進み具合のまま `stopped` を 1 度送り、以後は何もしない(最後の表のまま描く)。待っている保存は解く。

#### 74.2.3. キャッシュの書き時

- 読んだ段: worker の最初の結果の `levelsDone`(キャッシュを読んだ後に送る。無ければ 0)。worker は最初の結果を送るまで `hidden` を控え、その後に当てる(キャッシュを読む前に隠し方で結果を送ると、読んだ段を 0 と取り違えるため)。
- 書くのは、数え終えたとき(`counting` が偽の結果)と閉じるとき(§74.2.5)で、どちらも「数え終えた段 > max(読んだ段, 前に書かせた段)」のときだけ。`save { id, path: defaultProjectPath(bundlePath) }` を送る(worker の `OverlapEngine.save` が `overlapCachePath` へ一時ファイル `<名前>.overlap.bin.tmp`(`overlapTempPath`。§74.2.5 の消す側と同じ 1 か所で作る)を経て置き換え、失敗なら一時ファイルを消す)。数え終えた後の隠し方の替えで来る `done` の結果では書き直さない。
- 書かせた段は送ったときに覚える。書けない(読むだけのフォルダなど。`saved` の `error`)ときも黙って続け(記録・知らせを出さない)、同じ段を書き直さない。

#### 74.2.4. worker と束

- `overlap-worker.ts`: `workerData` の材料で core の `PotreeCloud.open`(`be-read.ts` から)を開き、ノードを `decodeNode` で復号してデータセット座標(`scale`・`offset` を当てた倍精度)を `OverlapEngine` へ渡す。開けないデータセットは候補から外す。`stop` で `engine.stop()`、点群を閉じて `process.exit(0)`。
- 束: `scripts/build.ts` が読み取りプロセスと同じ設定(`ESM_REQUIRE_BANNER`)で `dist/main/overlap-worker.mjs` を作る。`spawnOverlapWorker` は `new Worker(new URL('./overlap-worker.mjs', import.meta.url), { workerData })`(束ねた `bundle-reader.mjs` の隣)。配布物は `asar: false` なので隣のファイルを読める。`scripts/package/verify.ts` の `APP_FILES` に入れ、`dist/main/*.mjs` の全部に効く「Electron の束が書き出しの道具を読まない」の確かめも受ける。
- `node-codec.ts` は `node:zlib`・誤りの型・`morton.ts`(import なし)だけを読み、`sharp` を辿らない(UT-9756)。

#### 74.2.5. 閉じ方

- 読み取りプロセスの `close`(§72.3)は、待っている要求を `aborted` にした後、bundle を閉じる前に `OverlapHost.shutdown()` を待つ。
- `shutdown()`(2 度目は同じ終わりを待つ): 閉じ始めの印を立てる。**起動の途中(解凍を待つ `prepare`)は待たない**(`#close` が bundle を閉じた後で `ready` が拒否され、起動は印を見て起こさずに終わる。待つと解凍が済むまで閉じられず、main の `READER_CLOSE_TIMEOUT_MS` = 3,000 ms を越える)。worker があれば、返事を待っている保存と、要るときの閉じるときの保存(§74.2.3)の返事を待ってから `stop` を送り、`exit` を待つ。
- 全部で `OVERLAP_CLOSE_MS` = 2,000 ms を越えたら `terminate` し、`<bundle の名前>.overlap.bin.tmp`(`overlapTempPath`)を消す(打ち切った worker は自分の一時ファイルを消せない)。打ち切った後に保存の待ちが解けても、止めた worker へ `stop` を送らない。閉じた後は知らせを送らない。
- 打ち切った worker の書き込みがファイルの操作の途中(libuv の糸の上)に残っていると、消した後に `.tmp` ができうる(Node は `terminate` で途中のファイルの操作を取り消さない)。残った `.tmp` は次の保存が上書きし、読むのは `.overlap.bin` だけなので、直さない。

### 74.3. main の中継・IPC・設定・機能の口

main は数えに触れず、読み取りプロセスの知らせを受けて **handle ごとに最後の勝ちの表だけ**を持ち、レンダラへは進み具合の知らせだけを送る(表を添えない)。レンダラは知らせの世代が持っている世代より新しければ `overlap:table` で最後の表を引く(途中の表は飛ぶ)。30 秒ごとの決め直しで大きな表を溜めず、レンダラが後から始まっても最後の表を引ける。`.overlap.bin` のパスは扱わない(読み取りプロセスの中だけで求める。§74.2.3)。

| ファイル(`packages/app/src/`) | 持つもの |
|---|---|
| `main/bundle/overlap-backend.ts` | `OverlapBundle`・`OverlapBackendDeps`・`OverlapBackend`(最後の表・始めた handle)・`registerOverlapIpc` |
| `main/bundle/reader-client.ts` | `overlapStart()`・`overlapHidden(positions)`(番号なしで送る)と、作り口の 4 つ目 `onOverlap`(既定は何もしない) |
| `main/ipc.ts` | `BackendDeps.openReader` の hooks の `onOverlap`、`BackendDeps.overlapReceived`、`Backend.overlapBundle()` |
| `main/main.ts` | `OverlapBackend` を作り、`bundleClosed` の束に足し、`registerOverlapIpc` を登録する |
| `shared/overlap-api.ts` | `OVERLAP_EVENT`・`isOverlapState`・`isOverlapEvent`・`isReaderOverlapProgress`・`parseOverlapTableView` |
| `shared/bridge-api.ts`・`preload/preload.ts` | `CHANNELS.overlapStart`・`overlapHidden`・`overlapTable`、`OVERLAP_EVENT` の再 export、ブリッジの 4 つの口、`SiteCapabilities.overlap`、`AppSettings.cloudOverlap`・`CLOUD_OVERLAP_DEFAULT` |

#### 74.3.1. 中継と IPC

- 開いている bundle は `Backend.overlapBundle()` が渡す `OverlapBundle { handle; reader: Pick<BundleReaderClient, 'overlapStart' | 'overlapHidden'>; datasetCount }`(`datasetCount` は要約のデータセットの数)。`#maskBundle` と同時に置き、同時に消す。マスクの区画を変えないよう `MaskBundle` は広げない。IVION のサイト・開いている途中・閉じている間は null。
- 読み取りプロセスの知らせ: `BundleReaderClient` は `overlap` を `onOverlap` へ渡す(`extract` と同じく close の後は渡さない)。`Backend.#openBundle` は `onOverlap` に handle を付けて `overlapReceived` へ渡す。opened からセッションを作るまでに届いたものは解凍の通知と同じ `early` に控え、作った後に届いた順に渡す(§72.5.3)。
- `OverlapBackend.received(handle, message)`: handle が開いている bundle の handle でなければ捨てる。状態・数(`isReaderOverlapProgress`)が合わなければ捨てる。`table` があれば `parseOverlapTableView`(§74.3.2)で確かめて最後の表を替え、合わなければ捨てて前の表のまま、記録 `overlapTableRejected` を 1 行出す。知らせ `OverlapEvent { handle; generation; state; percent; levelsDone; levelsTotal }` はどれも送り、`generation` は **main が持っている表の世代**(無ければ 0)。読み取りプロセスの世代をそのまま渡すと、捨てた表の世代でレンダラが引き、前の表を新しいと取り違える。
- `start(handle)`: handle ごとに 1 度だけ `reader.overlapStart()` を送る(読み取りプロセスも 2 度目は何もしない。§74.2.1)。切にしても止めない。
- `hidden(handle, datasetIds)`: id は 1〜`datasetCount` の整数でなければ `invalidArgument`。同じ id は 1 つにし、`id − 1`(要約の位置)の列を `reader.overlapHidden` で送る。隠すだけでは始めない。
- `table(handle)`: 最後の表(まだ無ければ null)。
- `bundleClosed()`: 最後の表と始めた handle を忘れる。`Backend` の `bundleClosed`(サイトを閉じるたび)から呼ぶ。数えは読み取りプロセスの close で止まる(§74.2.5)。
- どの口も handle が開いている bundle の handle でなければ `aborted`(4b の `mask:` の口と同じ作り。表を引くのが閉じるのと競っても、レンダラは引かずに捨てるだけ)。

| チャネル | 引数 | 戻り |
|---|---|---|
| `overlap:start` | `handle` | `Result<null>` |
| `overlap:hidden` | `handle`, `datasetIds: readonly number[]` | `Result<null>` |
| `overlap:table` | `handle` | `Result<OverlapTableView \| null>` |
| 知らせ `overlap:event`(`OVERLAP_EVENT`) | `OverlapEvent` | — |

`registerOverlapIpc` は handle が `isIntId` でなければ、`datasetIds` が整数の配列でなければ `invalidArgument`。preload は handle と id の列だけを渡し、知らせは `isOverlapEvent`(5 つの状態・0〜100 の `percent`・0 以上の整数)を通ったものだけを聞き手へ渡す。

#### 74.3.2. 表の確かめ(`parseOverlapTableView`)

読み取りプロセスの壊れた値で main とレンダラを落とさないため、届いた表を main が確かめる。合わなければ null(表を捨てる)。

- 表のほかの値(`isReaderOverlapProgress`)は、届いた値を `unknown` で受け、記録で、`generation`・`levelsDone`・`levelsTotal` が 0 以上の整数、`state` が 5 つの状態、`percent` が 0〜100 の有限の数。
- `generation` は 0 以上の整数。
- 格子: `origin` は 3 つの有限の数、`interval` は有限で正、`dims` は 3 つの 1 以上の整数で積が `OVERLAP_MAX_CELLS` 以下。`floors` は無いか、`dims[2]` と同じ数の階(四角柱の格子の z の番号は階の位置)で、各階が NaN でない `zMin`・`zMax`(階の無い bundle の格子は −∞〜+∞ の 1 段。§74.1.1。統合の残りで直す前は有限でないとして表を全部捨て、サイトのモデル・階の無い bundle では重なりの整理が当たらなかった。直した後はそれらの bundle でも当たる、見える変化)と、2 つの有限の数の組の列 `polygon`。
- 表: `keys`・`heights` は `Uint32Array`、`values` は `Uint8Array` で、3 つの長さが同じ。`keys` の長さは 16 以上の 2 のべき乗で `OVERLAP_TABLE_MAX_SLOTS`(2^26)以下(越えれば中を見ない)。`size` は `keys.length / 2` 以下で、`keys` の 0 でない枠の数と同じ(空きの無い表は引く探索が終わらないので、`size` の値だけを信じない)。`survivors` は配列で、各組は 0 以上の整数の `position` と、同じ決まりの `keys`・`size`。
- 返すのは知らない項目を落とした写し(配列は写さない)。

#### 74.3.3. 設定と機能の口

- `AppSettings.cloudOverlap: boolean`(アプリ全体で 1 つ。`PaneDisplay` に入れない)。既定 `CLOUD_OVERLAP_DEFAULT = true`。ファイルの値が真偽値でなければ既定で読み、書き戻さない。`settings:update` の `cloudOverlap` は真偽値でなければ断る(`invalidArgument`)。レンダラの写し(`mergeSettings`)も同じに当てる。
- `SiteCapabilities.overlap`: `BUNDLE_CAPABILITIES` は真、`IVION_CAPABILITIES` は偽。偽のサイトでは、レンダラは `overlap:` の IPC を 1 つも出さない(IVION は読み取りプロセスを持たない)。

### 74.4. 点の印・描き方・拾い方(レンダラ)

勝ちの表から点ごとの印を求めるのはレンダラ(設計 §5.12)。bundle-editor は読み取り側(`reader/overlap-marks.ts` の `overlapNodeMarks`)で印を作ってノードと一緒に送り、表が替わるたびに読み取り側へ問い直していたが、SiteVantage はレンダラが引いた最後の表(§74.3.1)でノードの位置から印を作る。読み取り側へは問い直さない。

| ファイル(`packages/app/src/renderer/view/`) | 持つもの | 移した元(bundle-editor のアプリの `src/`。手順 5 で消した) |
|---|---|---|
| `cloud-overlap.ts` | `OverlapJudge`・`overlapPointMarks`・`OVERLAP_ATTRIBUTE`・`OVERLAP_WINNER_POINT_SCALE`・`OVERLAP_SYNC_POINTS_PER_FRAME`・`OVERLAP_GLSL`・`syncNodeOverlap`・`syncOverlapNodes`・`detachNodeOverlap`・`disposeNodeOverlap`・`nodeOverlapDrops`・`countOverlapMarks`・`OverlapMarker`(§74.4.1〜§74.4.3) | `renderer/view/cloud-overlap.ts`(GLSL・倍率。属性の名前を `aOverlap` から `svOverlap` へ)と `reader/overlap-marks.ts`(`overlapNodeMarks` の式) |
| `cloud-mask-preview.ts` | 印の付け外しと描画ごとの区切りを属性の名前と鍵の引数にした `NodeMarkKeys`・`syncMarkedNodes`・`setNodeMarks`・`detachNodeMarks`・`disposeNodeMarks` と、`siteTransform` の export(マスクの口 `syncMaskNodes`・`syncNodeMask`・`detachNodeMask`・`disposeNodeMask` はこれを使う薄い口。動きは §73.16.4 のまま) | — |
| `cloud-material.ts` | 共有の uniform `uOverlapOn`、頂点のシェーダの描き分け、属性の既定 `svOverlap = [0]`(§74.4.2) | — |
| `cloud-view.ts` | `setOverlapJudge`・`setOverlapOn`・`overlapStats` の口と呼び出し(§74.4.3) | — |
| `cloud-view-nodes.ts` | `drawnNodes`・`cullNodes`・`drawnNodeEntries` の組み立て(`shownNodes`・`drawnNode`・`cullNode`・`drawnNodeEntry`)。`cloud-view.ts` を 1,000 行に収めるため出した(動きは §13.5.2・§12.12.2・§18.5.5 のまま) | — |
| `pick.ts` | `DrawnNode.drops`、`pickCloudPoint`・平行投影の拾いで負けの点を飛ばす(§74.4.4) | `renderer/view/point-pick.ts` の `pickFloorPoint` の `marks` |

`syncOverlapNodes`・`syncNodeOverlap` は `cloud-mask-preview.ts` の `syncMarkedNodes`・`setNodeMarks` に属性の名前 `svOverlap` と userData の鍵(`svOverlapGeneration`・`svOverlap`)を渡す薄い口で、マスクと同じ処理の写しを持たない。

#### 74.4.1. 点の印(`overlapPointMarks`)

- `OverlapJudge { generation; grid: OverlapGrid; table: WinnerTable }`。`table` は `overlap:table` で引いた `OverlapTableView` の wire から `new WinnerTable(wire)` で作る(§74.1.2。レンダラは `build` を呼ばず `SharedArrayBuffer` を作らない)。表が無いときは判定を null にする。
- `overlapPointMarks(judge, datasetId, matrix, positions, nodeMin)`: 点 i のサイト座標 = `matrix` ×(`positions[i]` + `nodeMin`)。`matrix` は行優先 3×4 の `AffineMatrix12`(データセット → サイト。`siteTransform` で回転と平行移動にする)、`positions` はノードの箱の最小の角からの float32、`nodeMin` はその角(データセットの座標)。足し算と行列は倍精度で求める(サイトが原点から遠くても升を取り違えない)。マスクの点群のプレビュー(§73.16.4)と同じ材料。
- 判定は bundle-editor の `overlapNodeMarks` と同じ。升が格子の外(−1)・表の勝ちが 0 なら「なし」。勝ちの値(データセットの位置 + 1)が `datasetId` と同じなら「勝ち」。別のデータセットが勝つ升で、`table.keeps(datasetId − 1, 升)`(残す格子)なら「なし」、勝ちの点のある高さの区間(`heightsAt`)と点の区間の近く(`overlapNearMask(overlapHeightSlot(grid, サイトの z))`。約 ±0.5 m、8 m で折り返す)が重ならなければ「なし」、ほかは「負け」。
- 結果は `Uint8Array`(1 点 1 バイト。`OVERLAP_MARK` の 0 なし・1 勝ち・2 負け)。表が空(`size` 0)・点が無い・全部なしなら null。

#### 74.4.2. 属性と描き分け

- 点の属性 `svOverlap`(`OVERLAP_ATTRIBUTE`。`Uint8Array` × 点の数、項目 1、正規化しない)。属性の無いノードは材質の既定 `[0]`(なし)。`svMask` と並べる。
- 共有の uniform `uOverlapOn`(`createSharedUniforms`。既定は偽)。入切は `CloudView.setOverlapOn` がこの値を書くだけで、点も属性も作り直さない。切の間の描き方は 4d の前と同じ。
- 頂点のシェーダ(`OVERLAP_GLSL` を `svMask` の宣言の後に置く):
  - `overlapDrops()` = `uOverlapOn && svOverlap > 1.5`。マスクの切り取り(`svMask.a < 0.25`)の後・マスクの塗りの前で、真なら切り取りの空間の外へ置いて描かない(描かない点の判定の並びはドールハウス → 奥行き → クロップ → スペースクリア → マスク → 重なりの整理)。
  - `overlapPointScale()` = `uOverlapOn && svOverlap > 0.5 && svOverlap < 1.5` なら `OVERLAP_WINNER_POINT_SCALE`(1.5)、ほかは 1。点の大きさ(固定 px・減衰)を決めた後に `gl_PointSize` へ掛ける。

#### 74.4.3. 当て方(`CloudView`)

`CloudView` は口と呼び出しだけを持ち、表・入切・当て直しの区切りは `OverlapMarker`(`cloud-overlap.ts`)が持つ。印はノードの `userData` に世代(`svOverlapGeneration`)を押し、世代ごとに 1 回だけ求める。属性はノードごとに 1 つを使い直す(長さが同じなら書き直すだけ。`deleteAttribute` は GPU の写しを捨てないため)。

- `setOverlapJudge(judge)`: 表を替える。**前の印は外さない**(当て直すまで前の印で描く。30 秒ごとの決め直しでちらつかない)。null は全ノードの印を外して世代を忘れる(handle が替わったとき)。ノードの列は null のときだけ作る(`OverlapMarker.setJudge` へ列を求める関数で渡す)。描き直しを求める。マスクの `setMaskJudge` は判定を替えると前の印を外すが、重なりの整理は外さない(ここだけが違う)。
- `setOverlapOn(on)`: `uOverlapOn` を書き、描き直しを求める。**切の間は印を作らない**。入にすると、今の世代でない見えているノードを次の描画から当てる。切にしても付いている印は外さない(入に戻したとき同じ世代なら求め直さない)。
- 当てる量: 入で表があるとき、描画の前(`flushUploads`)に、見えているノード(載っている順)のうち今の世代でないものを点の数の和が `OVERLAP_SYNC_POINTS_PER_FRAME`(1,000,000)に届くまで当てる(1 つ目は越えても当てる)。残れば描き直しを求める。マスクの区切りとは別に数える。載せて見せる前のノードは上限によらず必ず当てる(入で表があるかは `OverlapMarker.sync` の中だけで見て、置き場は当てるときだけ求める)。選び直し(`updateViews`)で新しく見えたノードも次の描画の前から当てる。表が来る前に見せていたノードも、来た後の描画で当たる。
- ノードの置き場はデータセットの id(`datasetOf` = 表の勝ちの値と同じ「位置 + 1」)・ノードの隅・データセットの `AffineMatrix12`(`addPrepared` の `matrix`)。データセットの木が無ければ印を外す。
- ノードを捨てる(`#disposePoints`)前に `disposeNodeOverlap` で外してある属性を形に戻し、`geometry.dispose()` で GPU の写しも一緒に捨てる。
- `overlapStats`(試験の口): `applied` は入で表があるか。`marked` は見えているノード(`drawnNodes` と同じ。隠したデータセット・見えていない Group のノードは数えない)の今付いている印のうち勝ちと負けの点の数、`dropped` は負けの点の数。`applied` が偽なら 0。

#### 74.4.4. 拾い方

- `DrawnNode.drops?: Uint8Array | null`: `drawnNodes()` は入で表があり印の付いたノードにだけ、そのノードの `svOverlap` の配列(写さず参照)を添える。切・表なし・印なしのノードには添えない。
- `pickCloudPoint`・平行投影の拾い(`pickCloudPointOrtho`)は `drops[i] === OVERLAP_MARK.drop` の点を飛ばす(なし・勝ちの点は拾う)。描いている印と同じ配列を見るので、当て直しの途中でも描いた通りに拾う。
- 「拾う所」は点を拾う所(計測の点・クリックで当てる所。`cloudPickable` を通るもの)だけ。`drawnNodes()` を読むほかの所(断面の `SectionScan`、面の当てはめ `fitPlaneAt`、見通し `sightLine`)は負けの点を外さない。マスクの切り取りの点(§73.16.4)もこれらから外していないのと同じ扱い。`volumeDrawnNodes`・`cullNodes`・`drawnNodeEntries` には `drops` を添えない。AI のラベル付け・メッシュ化・タイル化メッシュ・BIM・プレート・簡易物理の索引が全解像度の読みで受け取る点は、拾う所と同じく負けの点を除く(`withoutOverlapLosers`。統合の手順 6。§72.10.5。簡易物理は索引の鍵に判定の要約を入れ、入で数え終えるまで(`CloudOverlapService.pending`。§74.5.1)索引を作らず待つ。§65.5.1)。

### 74.5. レンダラのサービス・吹き出しの行・試験の口

入切・始める・隠したデータセット・表を引く・進み具合と知らせ・吹き出しの行・試験の口を、レンダラのサービス `CloudOverlapService` が持つ。bundle-editor の `renderer/services/cloud-overlap.service.ts` は入切を localStorage に覚えていたが、SiteVantage は設定 `cloudOverlap`(§74.3.3。アプリ全体で 1 つ)に替えた。

| ファイル(`packages/app/src/`) | 持つもの |
|---|---|
| `renderer/services/cloud-overlap.service.ts` | `OverlapRow`・`CloudOverlapDeps`・`CloudOverlapService`(§74.5.1・§74.5.2・§74.5.4)・`OverlapJudgeLink`(§74.5.3) |
| `renderer/app.config.ts` | `CloudOverlapService` を作り、`bridge.onOverlap` を `event` へ、`effect(() => overlap.sync())` をつなぎ、起動の初めに作る(`MaskPreviewService` の後) |
| `renderer/app/display-panel.ts`・`display-popover.ts` | 入力 `overlap: OverlapRow \| null` と出力 `overlapChange`(§74.5.2) |
| `renderer/app/viewport.ts`・`view-toolbar.ts` | 吹き出しへ `[overlap]="overlap.row()"`・`(overlapChange)="overlap.setEnabled($event)"`。viewport は判定と入切を点群へ渡し(§74.5.3)、試験の口 `overlap()` を置く(§74.5.4) |
| `shared/test-probe.ts`・`main/test-hooks.ts`・`main/main.ts` | `CloudOverlapProbe`・`parseOverlapProbe`・`RENDERER_OVERLAP_EXPRESSION`、main の口 `overlap()` と `readRendererOverlap` の配線(§74.5.4) |

#### 74.5.1. 始める・隠す・表を引く

`CloudOverlapService` は Angular の effect を持たない素の部品で、`app.config` の工場が `sync()` を effect から、`event()` を `onOverlap` から呼ぶ。サイトは `{ handle: openHandle, overlap: capabilities().overlap, datasets }` で受ける(`SiteService.handle` は signal でないので使わない)。

- 追う handle は、`overlap()` が真なら `handle()`、偽なら null。**偽のサイト(IVION)では `overlap:` の IPC を 1 つも出さない**(知らせも捨てる)。
- 追う handle が替わる・閉じる(null)と、判定・状態・進み具合・始めた印・送った隠した列・引いている表を捨てる。引いている途中の表の応えは、追い直すたびに進める番号で見分けて捨てる。
- 隠す: `datasets()` の `visible` が偽の行の id(昇順)が、この handle で最後に送った列と違えば `overlapHidden(handle, ids)` を送る。**入切によらず**送り、隠すだけでは始めない(main・読み取りプロセスも始めない。§74.3.1)。読み取りプロセスは開くたびに何も隠さずに始まるので、送った列の初めは空(何も隠していなければ送らない)。送りが失敗(`Result` の誤り・例外)し、その後に列が替わっていなければ、送った列を忘れ、次の `sync()`(入切・隠し方の替わり)で今の列を送り直す。
- 始める: **入のときだけ**、handle ごとに 1 度 `overlapStart(handle)` を送る。開いたときに入なら開いてすぐ、切で開いたなら入にしたときに送る。切にしても止めず、入 → 切 → 入でも送り直さない(設計 §5.12「入のときだけ数える」)。ただし `overlapStart` が失敗(`Result` の誤り・例外)したら、知らせが来ないので行に「止まった」を出し(§74.5.2)、送った印を下ろして次の `sync()`(切 → 入などの入切・隠し方の替わり)で送り直す。送り直すと「止まった」を消す。追い直した後に返った前の handle の失敗は捨てる。
- 知らせ `event(e)`: 追う handle でなければ捨てる。`state`・`percent` を写し、知らせで見た最も新しい世代を覚える。それが持っている判定の世代(無ければ 0)より新しければ `overlapTable(handle)` で引く。
  - 引いている間に新しい世代が来たら、引き終えた後に**もう 1 度だけ**引く(途中の表は飛ぶ)。引いた表が待っている世代まで届いていれば引き直さない。
  - 応えが失敗(閉じるのと競った `aborted` など)なら捨てる。知らせを出さず、引き直さない(次の知らせで引く)。
  - 応えの表が持っている判定より新しければ、`{ generation, grid, table: new WinnerTable(view.table) }` を判定にする(wire から作るだけ。`build` を呼ばない。§74.1.2)。表が無い(null)なら判定は null のまま。
- `setEnabled(on)`: 今と違えば設定へ `{ cloudOverlap: on }` を書く(`SettingsService.patch`)。`enabled` は設定の `cloudOverlap` の computed。
- `pending`(computed。簡易物理の索引が待つ。§65.5.1): 判定がまだ決まっていないか。`overlap()` が偽(IVION)・閉じている・切なら偽。それ以外で、追っている handle が開いている handle と違う(まだ `sync()` で追い直していない)、表を引いている途中、または `overlapStart` が失敗しておらず状態が `done`・`stopped`・`tooMany` のどれでもない(知らせが無い・`preparing`・`counting`)なら真。偽のときの `judge()` が描画と同じ最後の判定(null もある)。`overlapStart` の失敗(`Result` の誤り・例外)は知らせが来ないので、送り直すまで待たせない。

#### 74.5.2. 吹き出しの行

- `OverlapRow { on; status }`。`row()` は `overlap()` が偽なら null(行を出さない)。`status` は状態から決め、入切によらない(数えている間は切でも数えが進むため)。

| 状態 | `status` | 出す文 |
|---|---|---|
| `preparing`・`counting` | `{ kind: 'counting', percent }` | `settings.cloudOverlapCounting`「数え中 {percent} %」(英語は「Counting {percent}%」。英語のほかの進み具合の文に合わせ、% の前に空白を置かない) |
| `tooMany` | `{ kind: 'tooMany' }` | `settings.cloudOverlapTooMany` |
| `stopped`・`overlapStart` の失敗(§74.5.1) | `{ kind: 'stopped' }` | `settings.cloudOverlapStopped` |

- `overlapStart` が失敗したときは、次の `sync()` で送り直すまで行に「止まった」を出す(統合の残りで足した見える変化。前は何も出さなかった)。このとき試験の口の `state`(§74.5.4)は知らせが無いので `'off'` のままで、口と行の文はわざと違う。失敗と応えても今の handle の知らせが来れば(main の側で始まった後に IPC が誤ったなど)「止まった」を消し、知らせの状態で出す。
| `done`・まだ知らせが無い | null | 出さない |

- 置き場は点群の表示の吹き出し(`sv-display-panel`)の、ドールハウス表示の行の後・「エッジの強調」の前。`@if (overlap(); as o)` の中の `div.field.check`(エッジの強調のチェックと同じ class。新しい色・大きさを足さない。ツールチップ `settings.cloudOverlapTitle`)に、`label.check-label`(`data-testid="cloud-overlap"` のチェック(`checked` は `o.on`)と名前 `settings.cloudOverlap` だけ)と、`status` があるときだけその横に `data-testid="cloud-overlap-status"` の文を置く。文は `<label>` の外に置き、押しても入切が替わらない。右パネルの「表示」の区画は行を渡さないので出さない。
- 主の画面(`viewport.ts`)とペインの帯(`view-toolbar.ts`)の吹き出しの両方に、同じ `overlap.row()` を渡し、`overlapChange` を `overlap.setEnabled` へつなぐ。設定はアプリ全体で 1 つなので、帯は `CloudOverlapService` を inject し、ペインの状態(`ViewToolbarState`)・操作(`ViewToolbarAction`)に項目を足さない。

#### 74.5.3. 点群へ渡す

CloudView は 1 つ(主の controller の `view`。ペインも同じ CloudView を描く)。viewport の 2 つの effect で渡し、controller の作り直しでも当て直す。

- 判定: `controller()`・`site.openHandle()`・`overlap.judge()` を読み、`OverlapJudgeLink.apply(view, handle, judge)` を呼んで描き直しを求める。`OverlapJudgeLink` は handle が前と違えば(替わった・閉じた)先に `setOverlapJudge(null)` を渡して全ノードの印と世代を外し、それから `setOverlapJudge(judge)` を渡す。新しい handle の最初の表の世代(1 から)が、ノードに押した前の handle の世代と重なって古い印が残らないため(§74.4.3)。サービスも handle が替われば判定を null にするが、知らせと表の応えは非同期なので、effect が null を見ずに次の判定だけを見る場合に備える。
- 入切: `controller()`・`overlap.enabled()` を読み、`view.setOverlapOn(on)`(uniform を書くだけ。§74.4.2)を呼んで描き直しを求める。

#### 74.5.4. 試験の口

- レンダラ `overlap(): CloudOverlapProbe | null`(3D 表示が無ければ null)= `{ ...CloudOverlapService.probe(), ...CloudView.overlapStats }`。
- `CloudOverlapProbe { on; state: OverlapState | 'off'; percent; generation; resumedLevels: number | null; levelsTotal; applied; marked; dropped }`。
  - `on` は設定の入切。`state` は今の handle の最後の知らせの状態(まだ無ければ `'off'`)、`percent`・`levelsTotal` も最後の知らせの値(無ければ 0)。
  - `generation` は当てている判定の世代(無ければ 0)。`resumedLevels` は今の handle の最初の `counting`・`done` の知らせの `levelsDone`(キャッシュから読み直した段の数。まだ無ければ null)。
  - `applied`・`marked`・`dropped` は `CloudView.overlapStats`(§74.4.3)。
- main は `RENDERER_OVERLAP_EXPRESSION`(`globalThis.__siteVantageTestRenderer?.overlap?.() ?? null`)を `executeJavaScript` で読み(`main.ts` の `readRendererOverlap`)、`parseOverlapProbe` を通して返す(`mask()` と同じ作り)。`parseOverlapProbe` は鍵の過不足・知らない状態・0〜100 の整数でない `percent`・0 以上の整数でない数・真偽でない値で null。

### 74.6. 試験の見本と E2E

- 見本: `makeSampleBundle({ overlap: true })`(`e2e/fake-ivion/sample-bundle.ts`。§72.9)は、今の見本に 2 つ目のデータセット `map-room-b`(`SAMPLE_OVERLAP_FOLDER`)を足す。点群だけで、パノラマ・地図は無い(`panorama_visibility.json` は空の配列。無いと core が `VISIBILITY_MISSING` を知らせる)。`site_transform` は 1 つ目と同じ。今の見本(データセット 1 つ)は変えない。
- 2 つ目の点群は `overlapRoomCloud()`(`e2e/fake-ivion/pano-map-site.ts`)。同じ部屋を横 0.1 m おきに撮り、壁の点だけを `OVERLAP_ROOM_WALL`(縦 0.3 m おき・0.05 m から・白)にする。床は 1 つ目と同じ点。
  - 壁の四角柱 1 本の点は 1 つ目が 31、2 つ目が 10 で 1 つ目が勝つ。床の内側は四角柱 1 本に 1 点で、3 点に届かず勝ちが無い。
  - 2 つ目の壁の点は 1 つ目の点と同じ所に重ならず、白で塗るので、負けの点が描かれないことを 3D 表示の白の画素の数で見られる。
  - 格子は箱の外接箱の上の端を含まない(bundle-editor と同じ)ので、+x(x = 12)・+y(y = 8)の壁は格子の外で印が付かない。負けるのは −x・−y の壁の四角柱の点(壁の点と、その下の床の点)。
  - 部屋の点は `roomPoints(step, partitionX?, wall?)` が作る。`wall`(縦の間隔・始めの高さ・色)を省けば今の点と同じ。
- 単体試験 UT-9794(`test/main/bundle/sample-bundle.test.ts`)が、見本を core で開き、読み取りプロセスと同じ材料(点群の 3 つのファイル・平行移動・要約の階)で `OverlapEngine` に数えさせ、wire から作り直した表で `overlapPointMarks` を当てて、負けの点の集まりが上の −x・−y の壁の四角柱の点と同じことを確かめる。
- E2E(`e2e/overlap.spec.ts`。FT-5072〜FT-5078)は、main の試験の口 `overlap()`(§74.5.4)と口 IPC(`ipcLog`)と 3D 表示の画素で見る。
  - 試験の口の `state` の `'off'` は「今の handle の知らせがまだ無い」で、設定は `on` で見る。`generation` は当てている判定の世代で、知らせより遅れることがあるので待つときは繰り返し読む。
  - 白の画素は、3D 表示の上の帯(ボタン)と下の帯(「表示 N 点」の白地)を除いて数える。切で入の 1.25 倍を越えて増え、入に戻すと切の 1 / 1.25 を下回って減るのを待つ(シェーダが Electron で動き、読み直さずに描き分けることの確かめ)。
  - 閉じるのは入口の行の削除(`instance-remove`)。閉じた後 4 秒の間に `overlap:` の IPC が無く、bundle のフォルダに `.tmp` が無く、`.overlap.bin` が書き直されない(数えた段が増えていない。§74.2.3)ことを見る。
