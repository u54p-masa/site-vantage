<!-- detailed-design.md の分割パーツ(点群の重なりの整理。1. ファイル構成 1.34. / 2. データ 2.32. / 4. プログラム 4.73. / 5. 処理フロー 5.56.)。04-05-app.md が上限に近いため分ける。 -->

### 1.34. 点群の重なりの整理で変えるファイル

機能設計 §2.32 を受け持つ。

| 層 | ファイル | 役割 |
|---|---|---|
| shared | `overlap-grid.ts`(新規) | 格子の決め方・格子の番号の求め方 |
| shared | `protocol.ts` | op `overlapStart`・`overlapHidden`・`overlapSave`、通知 `overlap`、警告 `OVERLAP_TOO_MANY_DATASETS` |
| reader | `overlap-counts.ts`(新規) | 疎な点数(`SparseCounts`)・勝者の決定(`decideWinners`)・段の途中の区画(`LevelCoverage`) |
| reader | `overlap-cache.ts`(新規) | `.overlap.bin` の符号化と復号・名前 |
| reader | `overlap-engine.ts`(新規) | 段の順に数え、結果を送る本体(Worker に依らない) |
| reader | `overlap-worker.ts`(新規) | worker スレッドの入口(配線だけ) |
| reader | `overlap-host.ts`(新規) | 準備を待って worker を起こし、要求を中継する |
| reader | `cloud-store.ts` | `source`(worker へ渡す材料) |
| reader | `reader-service.ts` | op の中継・`shutdown` で止める |
| renderer | `view/cloud-overlap.ts`(新規) | 格子の引き方(CPU)・テクスチャ・GLSL |
| renderer | `view/cloud-material.ts` | 頂点シェーダで引く・共有の uniform・材質ごとの自分の番号 |
| renderer | `view/cloud-view.ts` | `setOverlapEnabled`・`setOverlapData`・`pickNodes` の判定 |
| renderer | `view/point-pick.ts` | 消している点を飛ばす |
| renderer | `view/view-controller.ts` | 通知を受ける・`overlapStart`・`overlapHidden` |
| renderer | `services/cloud-overlap.service.ts`(新規) | ON / OFF の値と localStorage・進み具合 |
| renderer | `services/project-store.service.ts` | `onSaved`・知らせ `overlapSaveFailed` |
| renderer | `services/bundle-session.service.ts` | 保存の後に `overlapSave` を送る |
| renderer | `app/viewport.ts`・`app/status-panel.ts` | チェックボックスと進み具合・知らせの文言 |
| scripts | `build.ts`・`package/verify.ts` | `dist/reader/overlap-worker.mjs` を組み、配布物にあるかを見る |

### 2.32. 重なりの整理のデータ

- `OverlapGrid`: `{ origin: Vec3, interval: number, dims: [nx, ny, nz] }`。格子の番号は x + y × nx + z × nx × ny(最大 64,000,000 なので uint32 に収まる)。
- `.overlap.bin`: 先頭の 8 バイトの印 `BEOVLAP\n`、uint32 LE のヘッダの長さ、JSON のヘッダ、データセットごとの本体を順に。
  - ヘッダ: `{ version: 1, source: { fileName, size, serial }, grid, level, totalLevels, datasets: [{ position, entries, bytes, crc32 }] }`。`level` は数え終えた段(無ければ −1)、`totalLevels` はその bundle の段の数(数え終えたかの判定に使う)。
  - 本体: 格子の番号の昇順に「番号の差分」「点数」を LEB128 で並べたものを deflate で圧縮する。
- 通知 `overlap`: `{ t, grid, winners, levelsDone, levelsTotal, counting }`。`winners` は nx × ny × nz の `Uint8Array`(0 = 勝者なし、それ以外 = 位置 + 1)で、前と同じなら null。

### 4.73. 数えると勝者

- `planOverlapGrid(boxes, base)`: 外接箱から `dims` = 各軸 max(1, floor(辺 ÷ 間隔) + 1)。1 軸が 1024 を超える、または積が 64,000,000 を超える間は間隔を 2 倍にする。箱が無ければ null。
- `overlapCell(grid, x, y, z)`: 各軸 floor((v − origin) ÷ interval)。範囲の外は −1。シェーダの GLSL は同じ式を写す。
- `SparseCounts`: 開番地の表(`Uint32Array` のキー + 1 と値)。詰まりが 0.7 を超えたら 2 倍にする。
- `decideWinners(grid, sources)`: `sources` は候補のデータセットごとの `{ position, forEach(cb), get(cell) }`。
  1. 候補を順に見て、点数が今の最多より多ければ勝者を替え、等しければ勝者なしにする。
  2. 最多が 3(`OVERLAP_MIN_POINTS`)未満の格子を勝者なしにする。
  3. 勝者のある格子ごとに 26 近傍の勝者の票を数え(自分に 1 票)、最多の票が 1 つに決まり、そのデータセットが勝者と違い、`get(cell)` > 0 なら替える。票は替える前の格子で数える。
- `LevelCoverage`: 格子 16 個ごとの区画に、今の段のノードの箱(サイト座標の外接箱)が触れる数を持つ。ノードを数え終えると減らし、`eligible(cell)` はその区画が 0 か。段の途中の比べる値は `eligible` な格子だけ `前の段まで + 今の段`、ほかは `前の段まで`。
- `OverlapEngine`: 数える順は段の昇順、同じ段の中は箱の中心の区画の Morton 順(同じ場所のノードが続けて終わるように)。`clock` と送る間隔 5,000 ms は差し替えられる。段の終わりに今の段の表を前の段までの表へ足す。読めないノードが出たデータセットは候補から外し、残りのノードは読まずに減らす。`setHidden` は数えずに送り直す。`stop` の後は次のノードへ進まない。
- 数える段の上限は置かない。実測(32 コア。8 データセット 2,605 万点の kke-ns-test と 1 データセット 2,290 万点の level-scan)は全段 3.0〜3.7 秒、読み取りプロセスのピーク RSS 0.29〜0.40 GB、キャッシュ 41〜65 KB、3D テクスチャ 9.2〜26.5 MB。
- `save(path)`: 前の段までの表だけを書く(一時ファイルに書いて rename)。
- `overlapCachePath(projectPath)`: `.mask.json` を `.overlap.bin` に替える。ほかの名前は全体に足す。
- `decodeOverlapCache(bytes, expected)`: 印・版・`source`・`grid`・データセットの位置の並びが合わない、長さや crc32 が合わない、番号が範囲の外・昇順でない、点数が 0 なら null。読めないときも投げない。
- `OverlapHost.start`: データセットが 254 を超えれば警告だけ出す。点群を持つデータセットごとに `prepareQueue` で `CloudStore.source` を求め(失敗は外す)、残りの箱で格子を決めて worker を起こす。`save` は起動を待ってから中継し、worker が無いときは何もしない。worker が落ちたら `counting: false` を送り、以後の要求は何もしない。
- シェーダ(`OVERLAP_GLSL`): `uOverlapOn` が真のとき `texelFetch` で読み、0 でなく `uOverlapSelf`(材質の位置 + 1)と違えば `outside`。範囲の外は引かない。テクスチャは `RedFormat`・`UnsignedByteType`・`NearestFilter`・mipmap なし・`unpackAlignment` 1。
- `CloudView.setOverlapData`: 大きさが同じならテクスチャの中身だけ差し替え、違えば作り直す。`pickNodes` は ON で勝者があるときだけ `PickNode.keep` を添える。
- 点の配列には触らない(材質と uniform だけ)ので、強調・プレビューの属性とは独立に当たる。

### 5.56. 数えの流れ

1. `ViewController.#startBackground` が通知を受け始め、`overlapStart` を送る。
2. 読み取りプロセスの `OverlapHost` が準備を待って worker を起こす。worker はキャッシュを読み、合えば結果をすぐ送り、続きの段から数える。
3. worker の結果は `overlap` の通知でレンダラへ届き、`ViewController` がテクスチャと進み具合を更新して描き直す。
4. 点群を消すと `refreshCloudVisibility` が `overlapHidden` を送り、worker が今の点数から選び直して送る。
5. プロジェクトを保存すると `ProjectStore.onSaved` の受け手(`BundleSession`)が `overlapSave` を送る。失敗は `overlapSaveFailed` の知らせにして保存は成功のまま。
6. `ReaderService.shutdown` が worker を止める。
