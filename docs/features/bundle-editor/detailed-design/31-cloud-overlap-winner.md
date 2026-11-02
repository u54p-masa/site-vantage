<!-- detailed-design.md の分割パーツ(点群の重なりの整理。1. ファイル構成 1.34. / 2. データ 2.32. / 4. プログラム 4.73. / 5. 処理フロー 5.56.)。04-05-app.md が上限に近いため分ける。 -->

### 1.34. 点群の重なりの整理で変えるファイル

機能設計 §2.32 を受け持つ。

| 層 | ファイル | 役割 |
|---|---|---|
| shared | `overlap-grid.ts`(新規) | 格子の決め方・広げ方・格子の番号の求め方・点の印の値 |
| shared | `protocol.ts` | op `overlapStart`・`overlapHidden`・`overlapSave`・`overlapMarks`、`cloudNode` の印、通知 `overlap`、警告 `OVERLAP_TOO_MANY_DATASETS` |
| reader | `overlap-counts.ts`(新規) | 疎な点数(`SparseCounts`)・勝者の疎な表(`WinnerTable`)・勝者の決定(`decideWinners`)・段の途中の区画(`LevelCoverage`) |
| reader | `overlap-marks.ts`(新規) | ノードの点の印(`overlapNodeMarks`)・判定の窓口(`OverlapJudge`) |
| reader | `overlap-cache.ts`(新規) | `.overlap.bin` の符号化と復号・名前 |
| reader | `overlap-engine.ts`(新規) | 段の順に数え、結果を送る本体(Worker に依らない) |
| reader | `overlap-worker.ts`(新規) | worker スレッドの入口(配線だけ) |
| reader | `overlap-host.ts`(新規) | 準備を待って worker を起こし、要求を中継し、届いた勝者の表で点を判定する |
| reader | `cloud-store.ts` | `source`(worker へ渡す材料)・`node` の印・`overlapMarks` |
| reader | `reader-service.ts` | op の中継・`shutdown` で止める |
| renderer | `view/cloud-overlap.ts`(新規) | 印の属性(`applyOverlapMarks`)・GLSL・勝者の点の倍率 |
| renderer | `view/cloud-material.ts` | 頂点シェーダで印を見る・共有の uniform |
| renderer | `view/cloud-view.ts` | `setOverlapEnabled`・`setOverlapGeneration`(印の問い直し)・`pickNodes` の印・ON の間の重みの上限 |
| renderer | `view/lod-selector.ts` | `datasetWeights` の上限・`OVERLAP_DATASET_WEIGHT_MAX` |
| renderer | `view/point-pick.ts` | 印が消すの点を飛ばす |
| renderer | `view/constants.ts` | `MAX_OVERLAP_REFRESHES` |
| renderer | `view/view-controller.ts` | 通知を受ける・`overlapStart`・`overlapHidden` |
| renderer | `services/cloud-overlap.service.ts`(新規) | ON / OFF の値と localStorage・進み具合 |
| renderer | `services/project-store.service.ts` | `onSaved`・知らせ `overlapSaveFailed` |
| renderer | `services/bundle-session.service.ts` | 保存の後に `overlapSave` を送る |
| renderer | `app/viewport.ts`・`app/status-panel.ts` | チェックボックスと進み具合・知らせの文言 |
| scripts | `build.ts`・`package/verify.ts` | `dist/reader/overlap-worker.mjs` を組み、配布物にあるかを見る |

### 2.32. 重なりの整理のデータ

- `OverlapGrid`: `{ origin: Vec3, interval: number, dims: [nx, ny, nz] }`。格子の番号は x + y × nx + z × nx × ny(`OVERLAP_MAX_CELLS` = 2^32 − 2 までなので、番号 + 1 が uint32 に収まる)。
- `.overlap.bin`: 先頭の 8 バイトの印 `BEOVLAP\n`、uint32 LE のヘッダの長さ、JSON のヘッダ、データセットごとの本体を順に。
  - ヘッダ: `{ version: 4, source: { fileName, size, serial }, grid, level, totalLevels, datasets: [{ position, entries, bytes, crc32 }] }`。`grid` はメモリが足りず広げた後の格子。`level` は数え終えた段(無ければ −1)、`totalLevels` はその bundle の段の数(数え終えたかの判定に使う)。
  - 本体: 格子の番号の昇順に「番号の差分」「点数」「高さの区間のビット」を LEB128 で並べたものを deflate で圧縮する。
- `WinnerTable`: 勝者の疎な表(開番地。キーは uint32 の番号 + 1、値は uint8 の位置 + 1、同じ位置に勝者の高さの区間の uint32)と、データセットごとの残す格子の集合(同じ作りのキーだけの表。`keeps(position, cell)`)。載せるのは点を消すデータセットがある格子だけ。中身は `SharedArrayBuffer` で、作った後は書き換えない。worker と読み取りの本体が複製せずに同じものを読む。
- 点の印 `OVERLAP_MARK`: 0 = none(表に無い格子・範囲の外・残す格子の勝者以外・勝者の点が近い高さに無い点)、1 = winner(自分が勝者)、2 = drop(消す)。
- `CloudNodeData` に `overlapGeneration`(印を求めた表の世代)と `overlapMarks`(点数の長さの `Uint8Array`。全部 none なら null)を足す。op `overlapMarks`: `{ dataset, node }` → `{ generation, marks }`。
- 通知 `overlap`: `{ t, generation, levelsDone, levelsTotal, percent, counting }`。`generation` は勝者の表が届くたびに 1 進む。表そのものはレンダラへ送らない。

### 4.73. 数えると勝者

- `planOverlapGrid(boxes, base)`: 外接箱から `dims` = 各軸 max(1, floor(辺 ÷ 間隔) + 1)。積が `OVERLAP_MAX_CELLS` を超える間は間隔を 2 倍にする。箱が無ければ null。
- `widenOverlapGrid(grid)`: 原点は同じで間隔 2 倍、`dims` は各軸 ceil(n ÷ 2)。`widenedCell(grid, cell)` は番号を広げた格子の番号へ写す(各軸 floor(c ÷ 2))。
- `overlapCell(grid, x, y, z)`: 各軸 floor((v − origin) ÷ interval)。範囲の外は −1。
- `SparseCounts`: 開番地の表(`Uint32Array` のキー + 1 と値と高さの区間のビット。足すと OR でまとまる)。詰まりが 0.7 を超えたら 2 倍にする。番号は Fibonacci hashing(× 0x9e3779b1 の上位ビット)で散らす。`bytes` は表のメモリ。`addAll(other)` は別の表の点数を足す。表の列挙は散らし方の順なので、同じ散らし方の小さい表へ足しながら育てると番号が先頭に固まって探索が 2 乗になる。先に `countsCapacity(entries)`(詰まりが 0.7 を超えない最小の 2 のべき乗。下限 1024)まで広げる。`probes` は番号が先の位置へずれた回数の累計。
- `planOverlapGrid(boxes, base, floors)`: floors を渡すと `dims[2]` を階の数にし、`overlapCell` は z の代わりに点の入る階の位置を使う(階の多角形は偶奇則)。多数決は同じ階の周囲 8 本で行い、`LevelCoverage` の区画は xy だけにする。キャッシュの版は 4 で(古い版は無視して数え直す)、`floors` はヘッダに書かない。
- `applyDensityWinners(grid, work, sources)`: 最多の点数で仮の勝者を置いた後(3 点未満の勝者なしを除く)に、競る四角柱の勝者を区画の合計で決め直す。続けて多数決・併合を行う。
- `mergeSmallPatches(grid, work, byMark)`: 多数決の後に、`OVERLAP_MERGE_M2` = 1 未満の塊を小さい順に外周の最多の勝者へ替える(同数は位置の小さい方)。
- `decideWinners(grid, sources, keepPoints)`: `keepPoints` の既定は `OVERLAP_KEEP_POINTS` = 無限大(勝者だけを出す)。`sources` は候補のデータセットごとの `{ position, size, forEach(cb), get(cell), heights(cell) }`(`size` は `forEach` が渡す格子の数の上限)。作業の表(`WinnerWork`)は `SparseCounts` と同じ散らし方で、候補の列挙の順に票を入れるので、`size` の和の `countsCapacity` を先に確保して育てない。`stats` を渡すと票を入れる間の `probes` を `voteProbes` に書く。
  1. 候補を順に見て、点数が今の最多より多ければ勝者を替え、等しければ勝者なしにする。2 つ目の候補が来た格子に印を付ける。作業は疎な表で行い、格子の総数ぶんの配列を作らない。
  2. 最多が 3(`OVERLAP_MIN_POINTS`)未満の格子を勝者なしにする。
  3. 候補が 2 つ以上で勝者のある格子ごとに 26 近傍の勝者の票を数え(自分に 1 票。候補が 1 つの近傍も票に数える)、最多の票が 1 つに決まり、そのデータセットが勝者と違い、`get(cell)` > 0 なら替える。票は替える前の格子で数える。
  4. 多数決の後の勝者で、勝者でない候補のうち点数が `keepPoints` 以上のものを残す候補として数える。
  5. 候補が 2 つ以上で勝者があり、残す候補の数が 候補の数 − 1 より少ない格子を `WinnerTable` に載せ、その格子の残す候補を組で持つ。候補が 1 つの格子と全部の候補が残る格子は消す点が無いので載せない。
- `LevelCoverage`: 格子 16 個ごとの区画に、今の段のノードの箱(サイト座標の外接箱)が触れる数を持つ。ノードを数え終えると減らし、`eligible(cell)` はその区画が 0 か。段の途中の比べる値は `eligible` な格子だけ `前の段まで + 今の段`、ほかは `前の段まで`(高さの区間も同じ)。
- `OverlapEngine`: 数える順は段の昇順、同じ段の中は箱の中心の区画の Morton 順(同じ場所のノードが続けて終わるように)。`now`・進み具合を送る間隔 `OVERLAP_SEND_INTERVAL_MS` = 5,000 ms・勝者を決め直す間隔の下限 `OVERLAP_WINNER_INTERVAL_MS` = 30,000 ms は差し替えられる。段の途中では、前に決めてから max(下限, 前に決めるのにかかった時間 × `OVERLAP_WINNER_COST_RATIO` = 10) が経ったら勝者を決めて送り、それまでは勝者を決めずに進み具合だけ送る。段の終わりと `setHidden` と最初の通知(キャッシュの結果)は間隔を見ずに決める。段の終わりに今の段の表を前の段までの表へ足す(`addAll`。候補から外したデータセットは飛ばす)。読めないノードが出たデータセットは候補から外し、残りのノードは読まずに減らす。`setHidden` は数えずに勝者を決め直す。勝者の表が前と同じ(`WinnerTable.equals`)なら `winners: null` で進み具合だけ送る。`stop` の後は次のノードへ進まない。
- 間隔を広げる: 点数の表の `bytes` の合計が上限(`OVERLAP_MAX_COUNT_BYTES` = 2 GiB。試験で差し替える)を超えたら、ノードを 1 つ数えるたびの確かめで間隔を 2 倍にし、全部の表をまとめ直し、残りのノードで `LevelCoverage` を作り直す。全軸が 1 格子になったらやめる。通知は今の `grid` を添える。
- 数える段の上限は置かない。区画のストレージとの出し入れは作らない。実測(32 コア。間隔 0.1 m): 8 データセット 2,505 万点の kke-ns-test は格子 977 × 931 × 646(5.9 億)、勝者の表 97,013 件、数え終わるまで 3.1 秒、読み取りプロセスのピーク RSS 0.33 GB、キャッシュ 610 KB。1 データセット 2,290 万点の level-scan は格子 595 × 595 × 595(2.1 億)、勝者の表 0 件、3.7 秒、ピーク RSS 0.35 GB、キャッシュ 132 KB。
- 印の判定は 1 ノード平均 3.5 ms(3.6 万点。読み出しと復号を含む)、選び直しの勝者の決定は kke-ns-test で 0.15 秒。
- `save(path)`: 前の段までの表だけを書く(一時ファイルに書いて rename)。
- `overlapCachePath(projectPath)`: `.mask.json` を `.overlap.bin` に替える。ほかの名前は全体に足す。
- `decodeOverlapCache(bytes, expected)`: `expected.grid` は計画した格子で、ファイルの間隔に届くまで `widenOverlapGrid` で広げて比べ、広げた格子を返す。印・版・`source`・`grid`・データセットの位置の並びが合わない、長さや crc32 が合わない、番号が範囲の外・昇順でない、点数が 0 なら null。読めないときも投げない。
- `OverlapHost.start`: データセットが 254 を超えれば警告だけ出す。点群を持つデータセットごとに `prepareQueue` で `CloudStore.source` を求め(失敗は外す)、残りの箱で格子を決めて worker を起こす。`save` は起動を待ってから中継し、worker が無いときは何もしない。worker が落ちたら `counting: false` を送り、以後の要求は何もしない。勝者の表が届いたら今の格子と組で持ち、世代を進める。`OverlapJudge` として `generation`・`empty`(載せた格子が無い)・`marks` を持つ。
- `overlapNodeMarks(table, grid, position, rotation, translation, ints, scale, offset)`: 整数の座標 → 倍精度のデータセット座標 → サイト座標 → `overlapCell` で表を引く(数えと同じ式)。勝者が自分なら winner、`keeps` なら none、勝者の高さの区間(`heightsAt`)が点の区間の前後 `OVERLAP_HEIGHT_REACH` に無ければ none、ほかは drop。区間は `overlapHeightSlot`(`OVERLAP_HEIGHT_SLOT_M` = 0.25 m、8 m で折り返す)。全部 none なら null。
- `CloudStore.node(dataset, name, judge)` は `judge` の世代と印を添える。`CloudStore.overlapMarks(dataset, name, judge)` は `empty` なら点を読まずに答え、そうでなければノードを読み直して判定する。`ReaderService` は `OverlapHost` が無ければ `NO_OVERLAP_JUDGE` を渡す。
- シェーダ(`OVERLAP_GLSL`): 属性 `aOverlap`(`Uint8` 1 成分。無いノードは `defaultAttributeValues` で 0)。`overlapDrops()` は `uOverlapOn` かつ印が drop、`overlapPointScale()` は `uOverlapOn` かつ印が none でなければ `OVERLAP_WINNER_POINT_SCALE`、それ以外は 1。drop は `outside`、大きさは `gl_PointSize = px * overlapPointScale() * uPixelRatio`。印が winner なのは点を消した格子の勝者の点だけなので、消して隙間が出る場所だけ大きくなる。
- 実測(otozawa。13 データセット・8.5 億点・間隔 0.05 m): 勝者の表 859,616 件、全段 136 秒(勝者を決めるのは 1 回 3〜4 秒で、段の途中の決め直しは 2 回)、数え終えたキャッシュからの最初の結果は 2.6 秒。
- 高さの持ち方と近さ: otozawa の 8.5 億点で消える点は、高さを見ないと 1 億 5,460 万点。Z の範囲 ± 0.5 m は 1 億 4,481 万点、32 区間(0.25 m)の前後 2 区間は 1 億 4,381 万点、基準の 128 区間(0.125 m)の 0.5 m は 1 億 4,215 万点で、区間(4 バイト)は範囲(8 バイト)より少ないメモリで基準に近い。表は 1 スロット 8 → 12 バイトになり、全段を数えたピーク RSS は 0.94 GB、キャッシュは 6.4 → 11.9 MB、全段 136 秒。`OVERLAP_HEIGHT_REACH` は 3 視点の撮影で決めた: 1 と 2 は 0/00028 の手前の壁が戻り背景の割合が 52.6% → 0%、4 は 28.2% で屋外が残る。kke-ns-test は 2 でも見た目の差がほとんど無い(消す点は 2 地点で 1〜2% 減)。
- `OVERLAP_KEEP_POINTS` = 無限大。実物の確認で、2 番目以降のデータセットを出すと見た目が汚くなるとして勝者だけを出す形に決めた。
- `OVERLAP_WINNER_POINT_SCALE` = 1.5。kke-ns-test の同じ視点で撮影して決めた。N = 100 で背景色の画素は 1 倍で 69〜1,737、1.5 倍で 0〜94(操作の欄を除く。OFF は 0〜33)。
- `applyOverlapMarks(geometry, marks)`: null は属性を外す。同じ長さの属性があれば配列へ書いて `needsUpdate`(GPU のバッファを作り直さない)、無ければ作る。
- `CloudView.setOverlapEnabled`: `uOverlapOn` を替え、値が変わったらデータセットの重みの控えを捨てる(`refreshOverlap` が続けて選び直す)。
- `datasetWeights(eye, spots, datasets, radius, maxRaw)`: 割る前の重みを `maxRaw` で抑えてから全データセットの和で割る(既定は無限大で抑えない)。`CloudView` は ON のとき `OVERLAP_DATASET_WEIGHT_MAX`、OFF のとき無限大を渡す。`OVERLAP_DATASET_WEIGHT_MAX` = 4(遠いデータセットの重み 1 に対する倍率)。otozawa の 3 視点・上限 800 万点の撮影で決めた。穴の割合(0.3 m の箱で、ON で消した点の周囲に残した点が無い箱の割合。視点から 25 m 以内。高さの判定を入れる前の値)は上限なしで 2.62%・3.99%・1.86%、4 で 1.95%・0.70%・1.03%、2 で 1.49%・0.70%・0.32% だが、2 は床に干渉縞が出る。8 以上は 0/00028 の穴が 3.99% のまま減らない。
- `CloudView.setOverlapGeneration(generation)`: 世代が変わったら、当てた世代の違うノードを描いているものから列に入れ、`MAX_OVERLAP_REFRESHES`(4)まで `overlapMarks` を頼む。応答ごとに当て(問い合わせの間に捨てたノードには当てない)、当てた世代が今と違えば列に入れ直す。失敗は飛ばして次を頼み、そのノードを控えて次の `update` で列へ戻す(すぐ頼み直すと失敗が続く間まわり続けるため。新しい世代が来たら控えは捨てて世代の問い直しに一本化する)。読み込みの応答の世代が今と違うノードも列に入れる。`reset` で世代を 0 に戻し列を捨てる。
- `CloudView.pickNodes` は ON のとき、描いているものと同じ属性の配列を `PickNode.marks` に添える。`pickFloorPoint` は drop の点を飛ばす。
- 点の位置と色の配列には触らないので、強調・プレビューの属性とは独立に当たる。

### 5.56. 数えの流れ

1. `ViewController.#startBackground` が通知を受け始め、`overlapStart` を送る。
2. 読み取りプロセスの `OverlapHost` が準備を待って worker を起こす。worker はキャッシュを読み、合えば結果をすぐ送り、続きの段から数える。
3. worker の勝者の表は読み取りの本体の `OverlapHost` が持ち、世代を進めて `overlap` の通知を送る。`ViewController` が進み具合を更新し、`CloudView.setOverlapGeneration` が読み込み済みのノードの印を分けて問い直す。
4. ノードを新しく読むときは、`cloudNode` の応答に今の表の印が添えられる。
5. 点群を消すと `refreshCloudVisibility` が `overlapHidden` を送り、worker が今の点数から選び直して送る(3. と同じ経路)。
6. プロジェクトを保存すると `ProjectStore.onSaved` の受け手(`BundleSession`)が `overlapSave` を送る。失敗は `overlapSaveFailed` の知らせにして保存は成功のまま。
7. `ReaderService.shutdown` が worker を止める。
8. ON / OFF が変わると `ViewController.refreshOverlap` が `CloudView.setOverlapEnabled` を呼んで選び直す(重みの上限が替わる)。
