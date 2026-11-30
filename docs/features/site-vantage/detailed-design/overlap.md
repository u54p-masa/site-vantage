<!-- detailed-design.md のパーツ(§74 重なりの整理(統合の手順 4d))。節番号(§)は通し番号。50 KB を越えそうなら overlap-2.md へ分け、節番号は変えない。目次: ../detailed-design.md -->

## 74. 重なりの整理

段 4d(統合の手順 4。設計 `docs/integration-step4-design.md` §5.12)。bundle を開いた SiteVantage で、複数のデータセットの点群が重なる所を升ごとに 1 つのデータセットに決め、ほかのデータセットの点を描かない(表示だけ。書き出しに効かない)。決まりと値は bundle-editor のまま(bundle-editor の機能設計 §2.32・詳細設計 §4.73。`docs/features/bundle-editor/functional-design/20-cloud-overlap-winner.md`・`detailed-design/31-cloud-overlap-winner.md`)。

### 74.1. 数える本体(bundle-editor から移したもの)

数える本体は bundle-editor のアプリから移した。移した先(`packages/app`)を正にし、bundle-editor のアプリの写しは手順 5 でアプリごと消す(それまで bundle-editor のアプリは今のまま動く)。中身は写しで、違うのは置き場と次の 3 つ。

1. 勝者の表(`WinnerTable`・`WinnerTableWire`)と、番号の開番地の表の探し方(`slotOf`・`shiftOf`・`findSlot`・`newKeys`・`insertKey`)を `overlap-counts.ts` から `shared/overlap-table.ts` へ切り出した。読み取り側(作る)とレンダラ(引く)の両方が使い、レンダラは `main/` を読めないため。探し方は `overlap-counts.ts` が `shared/overlap-table.ts` から読み、写しを持たない。
2. `plainWinnerWire` を足した(§74.1.2)。
3. IPC と読み取りプロセスの通信の型を `shared/overlap-api.ts` に置いた(§74.1.2)。

| ファイル(`packages/app/src/`) | 持つもの | 移した元(`packages/bundle-editor-app/src/`) |
|---|---|---|
| `shared/overlap-grid.ts` | 格子・升の番号・高さの区間・広げ方・印の値・上限(§74.1.1)。型は `shared/node-box.ts` の `Box3`・`Vec3` | `shared/overlap-grid.ts` |
| `shared/overlap-table.ts` | `WinnerTable`・`WinnerTableWire`・`plainWinnerWire` と探し方(§74.1.2) | `reader/overlap-counts.ts` の一部 |
| `shared/overlap-api.ts` | `OverlapState`・`OverlapTableView`・`OverlapEvent`・`ReaderOverlapMessage`・`OVERLAP_TABLE_MAX_SLOTS`(§74.1.2)。形の確かめと知らせの名前は IPC の段で足す | (新規) |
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
