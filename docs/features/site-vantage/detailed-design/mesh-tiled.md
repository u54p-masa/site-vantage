<!-- detailed-design.md の分割パーツ(19. 広い範囲のタイル化メッシュのうち 19〜19.4。構成・データ・口・main)。§19.5〜§19.13(renderer・処理の流れ・推論の部品の側・合成の大きな部屋と継ぎ目の数え方・定数・構造の理由・単体試験・対応関係・既知の制約)は mesh-tiled-2.md。目次: ../detailed-design.md -->

## 19. 広い範囲のタイル化メッシュ

上位は機能設計 §18([`functional-design/mesh-tiled.md`](../functional-design/mesh-tiled.md)・[`mesh-tiled-run.md`](../functional-design/mesh-tiled-run.md))で、方式の選択と理由・値・画面・状態・失敗の振る舞いはそちらが正。ここには §17 の部品の上に何を足し、どこで §17 の契約を広げるかを書く。単体試験は `test-unit/mesh-tiled*.yml`(UT-2400〜2599・UT-W1300〜W1399)の `design_ref` が本章の § を指す。

本パーツは構成・データ・口・main(§19.1〜§19.4)を、[mesh-tiled-2.md](mesh-tiled-2.md) は renderer・処理の流れ・推論の部品の側・合成の大きな部屋と継ぎ目の数え方・定数・構造の理由・単体試験の分け方・対応関係・既知の制約(§19.5〜§19.13)を持つ。

1 つのタイルの準備と面張りは §17 の部品(`MeshRun`・`mesh.worker.ts`・`mesh-pano.ts`・`mesh-input.ts`・`mesh-output.ts`・推論の部品の `build.py`)をそのまま呼ぶ。本章が持つのは、タイルの格子・計画・待ち行列と並行・途中の結果の置き場と目録・粗さの段・タイル化したモデルの層と段の入れ替え・保存と登録と PLY である。

§17 冒頭の表のものに加えて、他の機能の部品を次の名前で使う。足すものは §19.1.5・§19.3.4。

| 参照する名前 | 置き場 | 使い方 |
|---|---|---|
| `StorageProvider` の `prepare`・`prepareCopy`・`putItem`・`readFile`・`status().maxFileBytes`、§17.2.4 の結果の置き場、`LibraryItem`・`PlacementInput`、回収の参照 `itemFileNames`・`recordFileNames`(`local-catalog.ts`)と `LocalStaging.recover`(詳細設計 §14.2・§14.3.5) | 3D モデル(詳細設計 §14) | 結果の置き場の目録、1 アイテム = 目録 + 複数のファイル、位置を固定した配置(§19.3.4) |
| `ModelLoader`(`model-loader.ts`)と `file-types.ts`(§14.5.1)、`ModelLoadService`・`ModelBuilder`(§14.8.1)、`Model3dLayer`(§14.6.1)、ギズモ・数値入力・再配置の対象の判定(`model3d-scene.service.ts` の `transformBlocked`)、ライブラリから置く `placement-catalog.service.ts` の `place` | 3D モデル(詳細設計 §14) | `.svtiles` のローダと位置を固定した配置(§19.3.4) |
| 通り道 `laneOf(request)`・`Capabilities.lanes`・`sv_inference/lanes.py` の通り道ごとの同時の数(形はプレートの読み取りの詳細設計 §16.4.1・§16.4.2。席の数を通り道ごとに持つのは §17.1.6) | §16・§17 | `cpu` の通り道に `meshBuild`・`meshLod` を N まで載せる(§19.7.4) |

### 19.1. ファイル構成

#### 19.1.1. main `src/main/mesh-tiled/`

| ファイル | 責務(持たないもの) |
|---|---|
| `tiled-service.ts` | `TiledService`。`mesh-tiled:*` の窓口。計画の控え・実行の状態と世代・作業(作業 ID → 途中の結果の置き場)・錠を持ち、`TileScheduler` の決めたことを推論の口・`MeshService`・置き場への操作に移す(§19.4.1)。幾何・目録の形・GLB の中身を持たない |
| `tiled-plan.ts` | 計画の純関数。範囲の解決(箱の検証・階の区画)、タイルごとの使うパノラマ、飛ばす判定、N とスレッドの数、時間・ディスク・メモリの見積もり、拒否の理由(§19.4.2) |
| `tile-scheduler.ts` | `TileScheduler`。タイルの状態・蛇行の順の待ち・面張りの空き・N の減らし・失敗の数え・実行を止める判定の状態機械(§19.4.3〜§19.4.5)。時計・IO・推論の口を知らず、出来事を受けて「次に行うこと」を返す |
| `pano-pool.ts` | 実行の中のパノラマの格子の置き場と、残りのタイルの数による消去(§19.4.3) |
| `tiled-store.ts` | 途中の結果の置き場 `<userData>/mesh-tiled/` の作成・目録の原子的な書き込み・タイルのファイルの読み書き・削った面の列・消去・起動のときの片付け・大きさの合計(§19.2.5) |
| `tiled-finish.ts` | タイルの結果(枠の形)を、範囲の局所の座標の GLB 3 つと印のファイルへ移し、1 ファイルの上限を当て、目録のタイルの項目を作る(§19.4.6) |
| `tiled-rebuild.ts` | 削った面のあるタイルの作り直し(`compactMesh` → `meshLod` → 世代を進める)。保存・登録・PLY が共有する(§19.4.7) |
| `tiled-repository.ts` | 保存・開き直し・登録の準備。記録とファイルの写し方を決め、保存先の口だけに依る(§19.4.7) |
| `tiled-ply.ts` | タイルの PLY と全体の PLY の書き出し(全体をメモリに持たない)(§19.4.7) |

#### 19.1.2. shared

| ファイル | 責務(持たないもの) |
|---|---|
| `shared/mesh-tiled-api.ts` | チャネル名、DTO、理由のコード、タイル化の条件の範囲と検証 `checkTiledConditions`、目録の検証 `parseTiledManifest`、タイルの状態の値。main と renderer が同じ関数を使う |
| `shared/tile-grid.ts` | 範囲の局所の座標 R とサイト座標の行き来、格子(列と行・芯・広げた範囲)、名前の付け方と読み、蛇行の順、点の属するタイル `tileAt`、出力の原点 `outputOrigin`(§19.2.1)。main・renderer・試験ベクトルで Python と共有する |

#### 19.1.3. renderer

| ファイル | 責務(持たないもの) |
|---|---|
| `mesh-tiled/tiled-run.ts` | `TiledRun`。`mesh-tiled:next` で受けたタイルを 1 つずつ `MeshRun` に渡し、`buildPort` を `mesh-tiled:build`・`tile-abort` へ差し替える段取りと、指摘の待ち行列(§19.5.2)。Angular を知らない |
| `mesh-tiled/tile-estimate.ts` | 階層のノードの列から、タイルごとの広げた範囲と芯の点の数の見積もりを求める純関数(`boxFraction` を使う) |
| `view/mesh-tiled/tile-lod.ts` | 段の選び方の純関数。距離の比・ヒステリシス・視野・予算・面の選択の間の固定(§19.5.3) |
| `view/mesh-tiled/tile-loader.ts` | タイルの GLB の取り寄せの待ち行列・worker での解析・GPU へ送る量の 1 フレームの上限・入れ替え・外した段の配列の保持(§19.5.4) |
| `view/mesh-tiled/tile-glb.worker.ts`・`tile-glb-parse.ts` | worker の入口と、自分が書いた GLB を配列に解いて頂点の法線を求める純関数 |
| `view/mesh-tiled/tiled-layer.ts` | three のオブジェクト。タイルごとのメッシュ・印の層・タイルの枠・拾う口(§19.5.3) |
| `services/mesh-tiled.service.ts` | 節の状態・計画・進捗・作業 ID と目録の写し・タイルの選択・削った面と元に戻す履歴・`TiledRun` の生成と取り消し。状態は signal(§19.5.1) |
| `app/mesh-tiled/tiled-range.ts`・`tiled-confirm.ts`・`tile-map.ts`・`tile-map-geom.ts`・`tiled-progress.ts` | 範囲の選択と条件、見積もりの確認、タイルの地図(canvas)と、その座標・当たり・矩形の選択の純関数、進捗の行。辞書の名前空間は `meshTiled` |

#### 19.1.4. 推論の部品

`sv_inference/mesh/lod.py`(粗さの段・色の付け直し・芯へ寄せる)を足し、`stages.py` の入口に `decimate_lod` を、`build.py` に段 `lod` を、`schema.py` に見出しの `tile` と `meshLod` の見出しを、`input_job.py` に種類 `meshLod` を足す。試験は `tests/fixtures/mesh-room-tiled.json`・`tests/tile_grid.py`・`mesh_score.py` の継ぎ目の数え(§19.8)。

#### 19.1.5. 既存のファイルの変更

| ファイル | 関数・型 | 変更 |
|---|---|---|
| `main/mesh/mesh-service.ts`・`shared/mesh-api.ts` | 実行の控え・`MeshCompareRequest` | 実行の控えを実行 ID の表で持ち、`TiledService` がタイルの実行の控えを開いて閉じる口(`openTileRun`・`closeTileRun`)と、届いた塊と点の数・使うパノラマの状態を返す `tileInputs` を足す。`mesh:pano`・`mesh:pano-depth`・`mesh:points` はこの表で引く。`mesh:compare-pano` は任意の `tile`、`mesh:pano-image` は 3 つ目の引数のタイルの名前を受け、そのときは `runId`・`workId` を作業 ID として `TiledService` が置く引き方(`setTiledResolver`)でタイルの使うパノラマを引く。錠と状態の遷移はタイルの実行の控えでは扱わない(§19.4.1) |
| `main/mesh/mesh-pano.ts` | 格子のファイルの場所・`forget` | 格子と写真のファイルを控えが指す置き場に書く。タイルの実行では `pano-pool.ts` の置き場を指す。`forget(imageId)` は画像の答えを捨てる(`pano-pool.ts` が格子を消した後に作り直すため) |
| `main/mesh/mesh-input.ts`・`mesh-output.ts` | 見出し・結果の検証 | 見出しの `tile`、結果の粗さの段の塊の検証(§19.3.3) |
| `main/mesh/mesh-glb.ts` | GLB の原点 | 頂点から引く原点を引数で受ける(§16 は箱の底面の中心、タイルは R の原点) |
| `main/mesh/mesh-repository.ts` | 一覧 | `format` が `sv-mesh-tiled` の記録も行にし、行に種類とタイルの数を足す。`mesh:delete` は両方の種類を消せる |
| `main/site-model.ts`・`shared/bridge-api.ts` | `parseSiteModel`・`FloorView` | 階の `id` と区画 `region`(詳細設計 §12.2.1) |
| `main/main.ts`・`main/ipc.ts`・`preload/preload.ts` | `start`・`Backend` | `TiledService` の配線と口(`mesh-tiled/tiled-ipc.ts` の `registerTiledIpc` を `registerMeshIpc` と並べて呼ぶ)。サイト・インスタンス・ログインの変化を伝える。起動のときに途中の結果の置き場を片付ける |
| `main/settings-store.ts`・`shared/bridge-api.ts` | `AppSettings` | `meshTiled`(§19.2.2) |
| `main/ai/run-lock.ts` | 持ち主 | `meshTiled` を足す |
| `main/ai/provider/inference-provider.ts`・`local-provider.ts`・`inference-client.ts`・`inference-process.ts`・`ai-judge.ts` | `REQUEST_KINDS`・`ProviderLimits`・`laneOf`・`InputOpenRequest`・`ProbeResult` | `meshLod`、`meshLod` の上限、`cpu` の通り道の同時の数、HTTP の口の種類、調べの答えの `meshLod`(§19.3.3) |
| `shared/model3d-api.ts`・`main/model3d/local-catalog.ts`・`local-staging.ts`・`memory-storage.ts` | `LibraryItem`・`PlacementInput`・`itemFileNames`・`recordFileNames` | アイテムと配置の記録の `files`、配置の記録の `pinned`(§19.3.4) |
| `renderer/view/model3d/model-loader.ts`・`file-types.ts`、`renderer/services/model-load.service.ts`・`model3d-scene.service.ts`・`placement-catalog.service.ts`、`app/viewport.ts` の `Model3dBuilder`、`app/model3d/place-dialog.ts` | `loadTiledModel`・`TILED_MODEL_EXTENSION`・`ModelBuilder.buildTiled`・`transformBlocked`・`inputOf`・`place` | `.svtiles` の読み込み、`pinned` の配置を動かす対象から外す、ライブラリから置くときの `files` の写し(§19.3.4) |
| `renderer/mesh/mesh-run.ts`・`mesh-protocol.ts`・`mesh-voxel.ts` | 実行の目標・`begin`・`buildPort` | 目標と `begin` の `voxel.outputOrigin`(出力の原点 o_t。§19.2.1)。目標の使うパノラマの `depthReady`(`mesh-tiled:next` の値)が真なら点群の奥行きを作らない。`buildPort` が値 null を返したら結果を待たずに worker を閉じ、終わり方 `submitted` で終える |
| `renderer/view/site-view-controller.ts`・`app/viewport.ts`・`app/app-shell.ts`・`i18n/{ja,en}.json` | | 層・地図・節・文言 |
| `main/test-hooks.ts`・`shared/test-probe.ts` | | `meshTiledRun()`(`{state, counts, n, running}`。状態・目録のタイルの状態ごとの数・N・実行中のタイルの名前。作業を開いていないときは途中の結果の要約の状態と数か、`idle` と 0。null にしない)と `meshTiledLayer()`(`{tiles: {name, level, faces}[], faces, gpuBytes}`)。`meshRun()` と同じく renderer の `__siteVantageTestRenderer` を読む |
| `scripts/build.ts`・`angular.json`・`vitest.config.ts` | | `tile-glb.worker.ts` の入口と数えない対象(§19.11) |

`mesh:pano` の戻りに足す `depthReady` は、格子が奥行きのタイルか点群の奥行きを既に持つときに真で、2 つ目以降のタイルが同じパノラマの点群の奥行きを作り直さないためのものである(§17.4.2 の使い回し)。

### 19.2. データ

#### 19.2.1. 座標の約束

- 範囲の局所の座標 R: サイト座標から、鉛直の軸の周りに −yaw 回して範囲の底面の中心 c を引いたもの(Z が鉛直、単位 m)。階の範囲は yaw = 0。格子・芯・目録の値・タイルの GLB はすべて R で表す。
- 格子(`tile-grid.ts`): 範囲の底面の角 (−W/2, −D/2) から s で区切る。列 i の芯は X ∈ [−W/2 + i·s, min(−W/2 + (i+1)·s, W/2))、行も同じ。最後の列と行だけ上の端を含む。芯の Z は [0, H]。広げた範囲は芯を水平へ重なりの幅 w、上下へ 1 m 広げた箱。
- `tileAt(p)`: R の点が属する芯を ⌊(x + W/2) ÷ s⌋ を列の数 − 1 で頭打ちにして求める。境の上の点は大きい側に入る。浮動小数の境の判定はこの式だけで行い、比べを別に書かない(main の見比べの対象と renderer の地図の当たりが食い違わないため)。
- 名前: 列は 0 → A、25 → Z、26 → AA の 26 進(0 を持たない形)、行は 1 から。`parseTileName` は大文字の列と 1 以上の行だけを受ける。タイルは 400 までなので、見出しの `tile.name` は推論の部品の検証(列 3 字・行 5 桁まで)に収まる。
- 蛇行の順: 行 1 は列の小さい順、行 2 は大きい順、と交互にする。
- 推論の部品へ送るタイルのフレーム L: R から出力の原点 o_t を引いたもの。o_t は芯の中心を 0.1 mm の格子へ丸めた R の点(`outputOrigin`)。
- ボクセル: worker は §17.5.3 の間引きを R で行い(フレームの原点は c、ボクセルの原点は R の 0)、代表の点を出すときだけ o_t を 0.1 mm の整数で引く。見出しの `voxel.origin` は −o_t。こうするとボクセルの境と代表の点の位置が全タイルで同じになり、重なりの中の代表の点はどのタイルでも同じ値になる。
- 結果の頂点は L の単精度で受け、main が o_t を倍精度で足して R の単精度にする。R の範囲は最大で数百 m で、0.1 mm より細かく表せる。

#### 19.2.2. 条件と設定

`settings.json` に `meshTiled: {threshold, tileSize, overlap, concurrency}` を足す(長さは m、`concurrency` は `'auto'` か整数)。範囲と刻みは機能設計 §18.2.4 で、`checkTiledConditions` が当てる。タイルの大きさが閾値を超える組は `tileSize` の誤りとし、読んだ値が範囲の外なら項目ごとに既定へ戻す。`concurrency` の整数は 1〜32 を受ける(上限は論理コアの数ではなく固定の値。`checkTiledConditions` は main と renderer で同じ結果を返す純関数で、PC の論理コアの数を引数に取らないため)。論理コアの数を超える値は保存したまま、計画で論理コアの数 − 1(1 以上)に抑える(§19.4.2。1 つ残すのは main と renderer の分)。

- 計画は §16.6 の条件とタイル化の条件の両方を受けて控え、実行の間に設定が変わっても控えで流す。再開とやり直しは目録の値で流す(やり直しの §16.6 の条件だけは今の値)。

#### 19.2.3. 計画

計画は main のメモリにだけあり、`TiledService` が 1 つだけ持つ。新しい計画・`start`・サイトの切り替え・10 分の経過で捨てる。

| 項目 | 中身 |
|---|---|
| `planId` | UUID |
| 範囲 | 種類(`box`・`floor`)、階の ID と名前、c(サイト座標・倍精度)、yaw、W・D・H |
| 格子 | s・w・閾値・列と行の数 |
| タイルの列 | 蛇行の順の、名前・芯・計画の状態(`wait`・`skipped`)と理由・見込み(`fewPoints`)・広げた範囲と芯の点の見積もり・使うパノラマの番号の列 |
| 使うパノラマ | 範囲全体の列(画像 ID・データセット・位置)。タイルはこの列の番号で指す |
| 条件 | §16.6 の値、段階の予定(範囲全体で 1 つ)、N(計画した値と減らした理由)、スレッドの数 |
| 見積もり | 時間・ディスク(要る量と空き、ドライブごと)・1 つの面張りの PC のメモリの最大 |

#### 19.2.4. 目録 `tiles.json`

途中の結果の置き場・保存した記録の中身・ライブラリの `.svtiles` は同じ形で、`parseTiledManifest` が検証する。未知のキーは読むときに捨てる(保存し直すと消える)。

| キー | 中身 |
|---|---|
| `format`・`version` | `"sv-mesh-tiled"`・形式の版(今は 1) |
| `range` | `{kind, floorId?, floorName?, center: [x, y, z], yaw, size: [W, D, H]}`。`center` は R の原点のサイト座標 |
| `grid` | `{tileSize, overlap, threshold, cols, rows}` |
| `conditions` | §17.2.2 の値、段階の予定、`concurrency`(計画した N)、`threads` |
| `datasets`・`panoramas` | §17.2.4 と同じ形。`panoramas` の `uses` はタイルの名前 → 使い道の表 |
| `inference`・`ranAt` | §17.2.4 と同じ |
| `stats` | 範囲全体の §17.2.3 の項目、状態ごとの数、飛ばした・失敗した理由ごとの数、所要時間の合計と実時間 |
| `pointed` | 指摘の列 `{id, tile, imageId, face, box, text}` |
| `tiles` | 下表の項目の列(格子の行優先の順) |
| `work` | 途中の結果だけ。`{state: 'running' \| 'paused' \| 'done', base?: {resultId, version}, dirty}` |
| `name`・`savedAt` | 保存した結果と `.svtiles` だけ |

タイルの項目:

| キー | 中身 |
|---|---|
| `name`・`col`・`row`・`core` | 名前、列と行(0 から)、芯(R の最小と最大) |
| `state`・`reason` | `wait`・`done`・`failed`・`skipped` と理由のコード。`done` で `reason` があるのは、やり直しが失敗して前の世代を残したとき |
| `gen`・`depth`・`stats` | 世代(1 から)、選んだ深さと自動か、§17.2.3 の項目 |
| `levels` | 段ごとの `{file, bytes, faces, vertices, bbox}`(`l0`・`l1`・`l2`)。ファイルを持つタイルだけ |
| `marks` | `{file, bytes}`。`.svtiles` では持たない |
| `src` | 途中の結果だけ。ファイルの在りか(`work` か `base`) |
| `deleted` | 途中の結果だけ。削った面の数(列は §19.2.5 の別のファイル) |

- 不変条件: `levels` を持つのは `done` か、やり直しの途中で前の世代を出している `wait`。`failed`・`skipped` はファイルを持たない。実行中の中の段は書かず、書くときは `wait` にする。
- 読めない目録: §17.2.4 と同じに `corrupt`・`newerFormat`。加えて、`tiles` の数が列 × 行と合わない、名前と列・行が合わない、芯が格子から求めた値と 1e-6 m を超えて違う、`levels`・`marks` のファイルの名前がそのタイルの名前と段の形(`<名前>-g<世代>-l<段>.glb`・`<名前>-g<世代>-marks.bin`)でない(このため 2 つのタイルが同じファイルを指すことも無い)、上の不変条件に反する(`levels` を持つ `failed`・`skipped`、`marks` を持つ `failed`・`skipped`)、は `corrupt`。
- ファイルの大きさが `bytes` と違う・GLB を読めないタイルは、そのタイルだけを読めないとして表示から外す(目録は読める)。

#### 19.2.5. 途中の結果の置き場と作業の置き場

`tiled-store.ts` が持つ。インスタンスの鍵は §14.3.4 の作り方で、サイト ID は 0 以上の安全な整数だけを受ける。

| 場所 | 中身 |
|---|---|
| `<userData>/mesh-tiled/<鍵>/<サイト ID>/tiles.json` | 目録。`.tmp/` に書いて `fsync` し `rename` する。状態が変わるたびに書く |
| 同 `files/` | タイルのファイル `<名前>-g<世代>-l<段>.glb`・`<名前>-g<世代>-marks.bin` |
| 同 `deleted/<名前>-g<世代>.u32` | 削った面の番号の昇順の列(u32、little-endian)。空なら置かない |
| 同 `.tmp/` | 書きかけ。起動のときに消す |
| `<userData>/mesh-tiled/.trash-<UUID>/` | 消す途中の置き場。捨てるときはまず `rename` で移し、続けて再帰で消す。起動のときに残りを消す |
| `<userData>/mesh-work/<実行 ID>/panos/` | `pano-pool.ts` の格子と写真(§17.2.5 の `pano-<n>.*` の形。n は計画の使うパノラマの番号) |
| `<userData>/mesh-work/<実行 ID>/tiles/<タイルの実行 ID>/` | 1 タイルの `points.f32`・`colors.u8`・`result.svf` |

- 1 サイト 1 つ: 置き場はサイトごとに 1 つで、作業 ID は今の置き場を指す名前にすぎない(置き場のパスを作業 ID から作らない)。
- 起動のときの片付け: `.trash-*` と `mesh-work/` を消し、`work.state` が `running` の目録を `paused` に書き換え、`base` があり `dirty` が偽の置き場を消す(保存した結果を開いて変えずに終わったもの)。
- 書く前に置き場のドライブの空きを見て、書くファイルの大きさ + 64 MiB に満たなければ `disk`(実行を止める失敗。§19.4.5)。
- ファイルの名前を目録から読むときは `<名前>-g<数>-(l0|l1|l2|marks)` の形だけを受け、`files/` の外を指せない。
- 大きさの合計は置き場を開いたとき・タイルを書いたとき・捨てたときに求め直し、`mesh-tiled:work` の要約に載せる。

#### 19.2.6. 粗さの段とファイルの世代

- 粗さの段の GLB は細かい段と同じ形(§17.4.4)で、印のファイルを持たない。面の順は細かい段と結び付かない。
- 世代を進めるのは、やり直しのタイルが済んだとき・削った面のあるタイルを作り直したとき。新しい世代のファイルを書き終えてから目録を書き、その後に前の世代の `work` のファイルを消す(順を逆にすると、終わったときに目録が無いファイルを指す)。
- `base` のファイル(保存した結果のもの)は途中の結果からは消さない。保存し直しで参照されなくなったものは保存先の口の更新の公開が消す(§14.3.5)。

### 19.3. I/F

#### 19.3.1. IPC

口の一覧と役割の正は機能設計 §18.7。送り手の検査・`Result`・取り回し番号と UUID の扱いは §17.3.1 と同じ。作業 ID は今のサイトの途中の結果を指すもの、実行 ID は今の実行、タイルの実行 ID は今そのタイルを準備しているもの、でなければ `aborted`。

| チャネル | 引数の検証 | 成功の値 |
|---|---|---|
| `mesh-tiled:plan` | 取り回し番号、`range`(`{kind: 'box', box}` の `box` は `CropBox`、`{kind: 'floor', floorId}`)、`datasets`、`conditions`(`checkMeshConditions`)、`tiled`(`checkTiledConditions`)、`estimates`(行優先の列 × 行の長さの `{range, core}`。0 以上の安全な整数。400 件まで) | `{planId, range, grid, tiles, panoramas, plan, mask, concurrency: {n, reduced?}, threads, estimate}` か `meshTiled` の拒否の理由 |
| `mesh-tiled:start` | `planId`、`discard`(真偽) | `{runId}` |
| `mesh-tiled:next` | `runId` | `{tile: {name, frame, core, range, tileRunId, outputOrigin, voxelSize, plan, panoramas: {imageId, position, depthReady}[]}}` か `{end: true}` |
| `mesh-tiled:build` | `tileRunId`、`representatives`、`chunks`、`rangePoints`・`boxPoints` | `{accepted: true}` |
| `mesh-tiled:tile-abort` | `tileRunId`、`state`(`skipped`・`failed`)、`reason`(§19.3.2 のタイルの理由に限る)、任意の `cause`(`cloudUnreadable` の §2.10 の種別) | なし |
| `mesh-tiled:pointed` | `workId`、`tile`、`items`(指摘 ID → 面の番号の列。面の数の内) | なし |
| `mesh-tiled:changed`(M→R) | | `{workId, state, reason?, tiles: {name, state, reason?, gen, stats?, levels?}[], stats, running: {name, step, stage, ratio}[], remainingSec, concurrency}`。`state` は実行の状態、`reason` は実行を止めた理由 |
| `mesh-tiled:cancel` | `runId` | なし |
| `mesh-tiled:work` | 取り回し番号 | `{state, counts, bytes, base?, resumable, reason?}` か null(置き場が無いときと、保存した結果を開いて変えていない置き場(`base` があり `dirty` が偽)のとき) |
| `mesh-tiled:resume` | 取り回し番号 | `{runId}` か拒否の理由 |
| `mesh-tiled:open-work`・`mesh-tiled:load` | 取り回し番号(`load` は `resultId` と `discard`) | `{workId, manifest}` |
| `mesh-tiled:redo` | `workId`、`tiles`(名前の列、1 件以上、重複なし)、`conditions`、`discardEdits` | `{runId}` か拒否の理由 |
| `mesh-tiled:tile-glb` | `workId`、`tile`、`level`(0〜2) | `{glb}`、`level` が 0 なら `{glb, marks, distances, deleted}` |
| `mesh-tiled:delete-faces` | `workId`、`tile`、`deleted`(昇順・重複なし・細かい段の面の数の内) | なし |
| `mesh-tiled:save` | `workId`、`name`、`overwrite` | `{state: 'saved', resultId, version, manifest}` か `{state: 'nameTaken'}` か `{state: 'tooLarge', tile}` |
| `mesh-tiled:library-prepare` | `workId`、`opId` | `{fileName, files, bytes}` |
| `mesh-tiled:export-ply` | `workId`、`tile`(名前か null = 全体)、`warned` | `{written}` か `{warn: {faces}}` |
| `mesh-tiled:discard` | `workId` | なし |

- `mesh-tiled:next` は、面張りの空きを待つタイルが既にあるとき、空くか取り消すまで解決しない。準備中のタイルがあるうちに呼ばれたら `invalidArgument`(renderer は 1 タイルずつ準備する)。
- `next` のタイルに `frame`(c と yaw)・`voxelSize`・`plan`(段階の予定)を載せるのは、再開とやり直しでも renderer が目録を持たずにタイルを準備できるようにするためである。
- タイルの数が 400 を超える計画は `estimates` の長さを見る前に `tooManyTiles` にする(renderer はそのとき空の列を送ってよい)。
- `estimates` を renderer から受けるのは、点の階層の読み込みが renderer の経路にあるためで、main は長さと形だけを確かめ、格子は `tile-grid.ts` で自分で求める。
- 階の範囲は ID だけを受け、main が計画のときに `SiteSession.readSiteModel` を呼び直して区画と床と上端を引く(renderer の幾何を信じない。オフラインでは PIN の記録から読む)。`floorId` がサイトのモデルの階に無い・区画の無い階・上端が床 + 0.5 m より高くない階は `floorUnusable`(`id` が null の階は選べないので、この場合も無い階として扱う)。
- `mesh-tiled:tile-glb` が返すのは表示・見比べ・指摘・面の選択のためだけで、保存・登録・PLY は main が置き場から読む。
- 不変条件: どの戻りにも、置き場のパス・ファイルの名前(目録の `levels[].file` を除く)・鍵・推論の部品の中のパスを載せない。

#### 19.3.2. 理由のコード

`Result` の種別 `mesh` の `reason` に、`shared/mesh-tiled-api.ts` の次のコードを足す(§17.3.2 のコードも使う)。文言は辞書の `meshTiled` に置く。

| 区分 | コード |
|---|---|
| 計画の拒否 | `belowThreshold`(閾値を超えない。§16 で流す)・`floorUnusable`・`noFloors`・`tooManyTiles`・`noTilesToRun`・`noPanoramas`・`disk`・`memory`(要る量を添える)・`busy` |
| 飛ばした | `noPanoramas`・`tooFewPoints` |
| タイルの失敗 | `cloudUnreadable`(§2.10 の種別を添える)・`tooManyPoints`・`voxelMemory`・`noDepth`・`timeout`・`buildFailed`・`emptyMesh`・`inferenceResponse`・`tooLarge`・`redoFailed`(やり直しの失敗の理由を添える) |
| 実行を止める | `networkRepeated`(同じ通信の種別の失敗が続いた)・`memory`・`disk`・`inferenceDown`・`workWrite` |
| 再開できない | `datasetMissing`・`cloudVersion`・`inferenceUnavailable`・`noTilesToRun`(計画の拒否と同じコード) |

#### 19.3.3. 推論の口と見出しに足すもの

| 足すもの | 中身 |
|---|---|
| `MeshHeader.tile` | `{name, origin: [x, y, z], lod?: {ratios: [0.25, 0.0625]}}`。`origin` は o_t(R)。`name` は `[A-Z]{1,3}[1-9][0-9]{0,4}`、`ratios` は 0 < r < 1 の狭義の減少の 2 つ。`lod` が無ければ段 `lod` を流さない。`tile` が無ければ §16 の 1 つの箱 |
| 結果の塊 | `lod` があるとき、`l1-vertices`(float32 × 3、L)・`l1-colors`(u8 × 3)・`l1-faces`(u32 × 3)・`l2-…` を §17.3.4 の結果の並びの後に足し、見出しの `counts` に `l1: {vertices, faces}`・`l2: {…}` と `lod: {snapped, retargeted, outOfTolerance}`(2 段の合計)を足す |
| `REQUEST_KINDS` | `meshLod`(`laneOf(request)` は `cpu`)。`submit` を使わず入力の操作で送る |
| `meshLod` の見出し | `{version, box, lod: {ratios}, threads, blobs}`。塊は `vertices`(float32 × 3、L)・`colors`(u8 × 3、4 の倍数へ 0 で詰める)・`faces`(u32 × 3)の順で、頂点と面の数は塊の長さから決める(頂点 3 以上・面 1 以上 `facesMax` 以下)。面の頂点の番号の範囲は閉じるときに確かめる。結果は見出し `{status: 'ok', counts: {l1, l2, lod}, libs}` と `l1-vertices`〜`l2-faces` の塊 |
| `Capabilities` | 判定のメッシュ化を満たし `meshLod` を受ける版のとき `requestKinds` に `meshLod`。`ProviderLimits.meshLod: {inputBytesMax, facesMax} \| null`。受ける版かは調べ(`probe`)の答えの `meshLod: {inputBytesMax, facesMax}` で決め(受けない版は省くか null)、値は §19.9 の上限で抑える。`ProviderLimits.meshBuild.concurrentMax` と `Capabilities.lanes.cpu` は `meshLod` の有無に依らず PC の論理コアの数にする(推論の部品の `cpu` の席も `os.cpu_count()`。§19.7.4) |
| HTTP | `POST /v1/mesh-lod-open`・`mesh-lod-part`・`mesh-lod-close`・`GET /v1/mesh-lod-result/<requestId>/<seq>`。本文の形と時間の上限は §17.3.4 の対の口と同じで、`mesh-lod-close` の後の上限は 10 分。口が種類を固定し、`mesh-lod-open` の `kind` は `meshLod`・`mesh-open` は `meshBuild` だけを受け、違う種類のジョブの塊・閉じる・結果は 400 |

- `mesh-output.ts` は粗さの段の頂点にも芯(L)の各辺の半分 + 0.1 mm の内を当て、外れたら `inferenceResponse`。境は単精度へ丸めた値で比べる(単精度で書いたちょうど境の頂点を受ける。§17 の細かい段も同じ)。
- HTTP の口の種類は `inference-client.ts` の `meshOpen` が本文の `kind` で、`meshPart`・`meshClose`・`meshResult` が引数の種類で選び、照会は §17 と同じ `POST /v1/job-progress` を使う。
- `meshBuild` を N まで同時に投入するのは `TiledService` だけで、`LocalProvider` の `cpu` の待ち行列は `meshBuild`・`meshLod` を合わせて `concurrentMax` まで同時に送る(§19.7.4)。

#### 19.3.4. 保存先の口・ライブラリ・`.svtiles`

| 対象 | 形 |
|---|---|
| 結果の置き場の記録(§17.2.4) | 中身は目録(`work` と `src`・`deleted` を除く)。`files` はタイルの `levels` と `marks` の名前の列で、準備の役割は GLB と目録が `model`、印が `marks` |
| ライブラリのアイテム | `fileName` は `<結果の名前>.svtiles`(中身は目録から `marks`・`pointed`・タイルの `stats` を除いたもの)。タイルの GLB を同じアイテムの置き場に並べ、`LibraryItem` に任意の `files`(並べたファイルの名前の列)を足す |
| 配置の記録(描画モデル。§69.3) | 属性 `mmviewCadFilename` が `draw.svdraw`、`mmviewSourceType` が `draw`。`files` と `pinned` は持たない(1 つのファイルで足り、移動・回転できる) |
| 配置の記録(ライブラリから置く) | 属性 `RvcPoiModel` が `.svtiles` を指し、`PlacementInput` に任意の `files`(アイテムから写したファイルの名前の列)と `pinned: true` を足す。位置と姿勢は目録の `center` と `yaw` |

- 結果の名前から `.svtiles` のファイル名を作るときは §14.3.4 の規則で拒まれる文字(区切り `/`・`\`・`:` と制御文字)を `_` に替え、拒まれる文字しか無ければ `tiles` とする。
- 回収・削除・写しが参照とみなすファイル: `local-catalog.ts` の `itemFileNames` がアイテムの `files` を、`recordFileNames` が配置の記録の `files` を足して返す(足さないとタイルの GLB が回収で消える)。`prepareCopy` でライブラリから配置へ写すのは `fileName` と `files` の全部。
- `pinned` の記録は、ギズモ・数値入力・再配置・位置の編集の対象から外す(`model3d-scene.service.ts` の `transformBlocked` が `pinned` の行を動かせない行にし、ギズモ・数値入力・再配置が同じ判定を通る)。`inputOf` は書き戻しで `files` と `pinned` を落とさない。表示と削除は他の配置と同じ。IPC の検証は `files` を `model3d-api.ts` のファイル名の規則で、`pinned` を真偽値で見る。
- ライブラリから置くときは `placement-catalog.service.ts` の `place` が `fileName` と `files` の全部を `prepareCopy` で写し、配置の記録に `files` と `pinned: true` を付ける(`place-dialog.ts` がアイテムの `files` を渡す)。
- `.svtiles` の読み込み: `file-types.ts` の `TILED_MODEL_EXTENSION`(`isTiledModelFile`)で見分け、ファイルの選択で受ける 13 の拡張子(`ACCEPTED_MODEL_EXTENSIONS`)には入れない(目録だけでは読めず、登録はメッシュ化の結果から行うため)。`ModelLoadService` は `.svtiles` の配置を、目録と、同じ置き場の兄弟のファイルを名前で読む関数とともに `ModelBuilder.buildTiled` へ渡し、`model-loader.ts` の `loadTiledModel` が全タイルの 1 つの段の面を 1 つの `Group` にして返す(置いた配置は段 1、プレビューは段 2)。GLB の原点は R の原点なので、`Group` を配置の位置と姿勢(目録の `center`・`yaw`)に置けばサイト座標に重なる。
- 1 ファイルの上限は目録と各ファイルに当て、保存・登録の準備の前に `status().maxFileBytes` と比べる。超えれば `tiled-repository.ts` は `{state: 'tooLarge', tile}`(目録なら `tile` は null)を返し、`mesh-tiled:save` はそのまま、`mesh-tiled:library-prepare` は `mesh` の `tooLarge` で返す。

### 19.4. main

#### 19.4.1. `TiledService`

実行の状態は `idle`・`planning`・`running`・`cancelling`・`paused`・`done` とし、遷移は機能設計 §18.9.1 の図に従う。錠(持ち主 `meshTiled`)を持つのは `running` と `cancelling` だけで、`MeshService` の錠と同じ錠を取り合う(どちらかの実行の間は他方を `busy` で拒む)。

- 世代: 実行ごとに世代を持ち、取り消し・サイトの切り替え・実行を止める失敗で進める。遅れて届いた `onJob`・結果の塊・renderer の口は世代とタイルの実行 ID で捨てる。
- タイルの実行の控え: `next` でタイルを渡すときに `MeshService.openTileRun` で控え(計画の使うパノラマとタイルの使う番号・実行で 1 つのパノラマの準備・作業の置き場)を開き、`mesh-tiled:build` で届いた数を `tileInputs` で受けたとき、`tile-abort`・取り消し・待ちに戻したときに閉じる。控えが開いている間だけ `mesh:pano`・`mesh:points` がそのタイルの実行 ID を受ける。パノラマの数を減らす(`pano-pool.ts`)のは入力を送り終えたとき・飛ばした・失敗したとき。
- 見比べの写真: `mesh:compare-pano`・`mesh:pano-image` を作業 ID とタイルの名前で指すと、実行中の作業は実行のパノラマの準備を、済んだ作業は色だけの準備(`mesh-work/` の別の置き場)を使い、写真が消えていれば作り直す。受けた指摘の項目は作業に控え、`mesh-tiled:pointed` が ID で引いて目録の `pointed` に足す。
- 途中の結果の許可: `start` は途中の結果があり `discard` が偽なら、`load` は `discard` が偽なら `conflict`。保存した結果を開いて変えていない置き場(`base` があり `dirty` が偽。保存が成り立った後の置き場もこれになる)は途中の結果に数えず、確かめずに捨てる(機能設計 §18.9.5 の「保存が成立した後」に消すもの)。`redo` は削った面のあるタイルを選び `discardEdits` が偽なら `conflict` で、真なら削った面の列を消してから流す。
- `mesh-tiled:build`: `checkBuildInputs` で確かめ、`boxPoints` が下限に満たなければタイルを飛ばした(`tooFewPoints`)にする(renderer の `tile-abort` を待たない)。通れば `TileScheduler` に「準備済み」を渡す。
- 作業: 実行の作業 ID は実行 ID と同じ値で、終わった後もその置き場を指す。`open-work`・`load` は新しい作業 ID を振る。作業は 1 サイトに 1 つで、別の作業を開くと前の作業 ID は `aborted` になる。
- 破棄: サイト・インスタンスの切り替え、ログイン状態の喪失、更新の拒否、アプリの終了で、確かめずに取り消して `paused` にし、目録を書く。表示の作業は閉じる(置き場は残す)。

#### 19.4.2. 計画(`tiled-plan.ts`)

`mesh-tiled:plan` の順: 可否(`mesh-judge.ts`)→ 錠が空いているか(取らない)→ 範囲の解決 → 閾値(どちらの辺も閾値以下なら `belowThreshold`)→ 格子とタイルの数(400 を超えれば `tooManyTiles`)→ データセット → 範囲全体の使うパノラマ(範囲を水平に w、上下に 1 m 広げた箱。1 枚も無ければ `noPanoramas`)→ タイルごとの使うパノラマと飛ばす判定 → 段階の予定 → N とスレッドの数 → ディスク → 計画を控える。

- 範囲の解決: 箱は `findCrop` と §17.4.1 と同じに照合する。階は §19.3.1 のとおり main が読み直し、`FloorView.region` を X・Y にそろえた矩形、床 `floor` から `top` までを高さとし、c をその底面の中心(z は床)、yaw を 0 とする。
- タイルごとの使うパノラマ: 範囲全体の列から撮影位置がそのタイルの広げた範囲の中にあるものを、芯の中心に近い順に 200 枚まで。0 枚のタイルは `skipped`(`noPanoramas`)。芯の点の見積もりが §4.16.3 の下限に満たないタイルは見込み `fewPoints` を付けて `wait` に置く。
- 流すタイル: 飛ばす判定の後に `wait` のタイルが 1 つも無ければ `noTilesToRun`。タイルの広げた範囲の和は範囲全体の使うパノラマの箱と同じなので、範囲全体の判定を通れば普通は起きないが、判定の順や飛ばす理由が増えても空の実行を始めないための守りとして置く。
- 広げた範囲の点の見積もりが 5,000 万を超えるタイルは計画では弾かず、準備の中で失敗にする(見積もりは上限であり、ノードの交わりの割合で多めに出るため)。
- N: 設定の値(`auto` は ⌊論理コアの数 ÷ 2⌋、1 以上)を max(1, 論理コアの数 − 1) で抑え、さらに ⌊(`os.freemem()` − 4 GiB) ÷ M⌋ で抑える。M は流すタイルのうち §17.4.1 の PC のメモリの見積もりの最大。⌊…⌋ が 0 なら `memory`。スレッドの数は max(1, ⌊論理コアの数 ÷ N⌋) で、目録に固めて再開・N を減らした後も変えない。
- 時間: タイルごとに準備の時間 a·点 + b·パノラマと、面張りの時間 c·代表の点の見積もり + d·4^深さ + e·パノラマを求め、max(Σ準備, Σ面張り ÷ N) とする。係数は §19.9 の仮置き。実行の間は、済んだタイルの実際の時間 ÷ その見積もりの比の中央値を係数全体に掛けて残りを出し直す。
- ディスク: 途中の結果の置き場のドライブに結果の量(150 MB × 流すタイルの数)+ 2 GiB、推論の部品の導入先のドライブに一時の量((N + 1) × min(§16.5.1 の 1 タイルの見積もりの最大, 10 GiB))。同じドライブなら足して比べる。`disk` の拒否は足りないドライブの要る量を添え、計画の関数はドライブごとの要る量と空きの列も返す(`Result` の種別はこの列を運べないので、IPC の戻りは要る量だけになる)。
- 再開とやり直しは、目録から計画を組み立て直して同じ確かめ(ディスク・メモリ・データセット・点群の版・推論の部品)だけを行う。格子と使うパノラマは目録の値を使い、作り直さない。流すタイル(`failed` と `wait`)が 1 つも無ければ `noTilesToRun` とし、`mesh-tiled:work` の `resumable` は偽で同じ理由を返す。目録は点の見積もりを持たないので、組み立て直しのメモリ・一時ディスク・時間の見積もりは、タイルの広げた範囲の表面積から求めた代表の点の上限(§17.4.1 の式)で出す。流さないタイルは計画の状態を `skipped` にする(目録の状態は変えない)。

#### 19.4.3. 待ち行列と並行(`tile-scheduler.ts`・`pano-pool.ts`)

`TileScheduler` は出来事を受けて行いの列を返す。出来事は `next`・準備済み・結果・仕上げ済み・飛ばした・失敗・資源の不足(`memory`・`disk`)・実行を止める失敗・取り消し・空きのメモリの値(どの出来事にも添えられる)。行いは「タイルを渡す」「`next` を待たせる」「`next` に終わりを返す」「投入する」「待ちに戻す」「状態が決まった(目録を書く)」「N を減らす」「実行を止める」「終わり」。

- `next` は、流すタイルが無く準備・待ち・面張り・仕上げのどれかが残るときも待たせる(面張りの `memory`・`disk` で待ちに戻ったタイルを渡すため)。全部が終わったときに「`next` に終わりを返す」で答える。

- 不変条件: 準備中は 0 か 1、面張りの待ちは 0 か 1、面張り中は N 以下。準備中のタイルが無く、面張りの待ちも無いときだけ `next` に次のタイルを渡す。
- 次のタイル: `wait` のタイルを蛇行の順で先頭から取る。待ちに戻したタイルは順の元の位置に戻るので、次に先頭から取られる。
- 投入: 面張りの待ちがあり、面張り中が N 未満で、そのタイルの PC のメモリの見積もりが今の空き − 4 GiB 以内なら投入する。収まらず面張り中が 0 なら `memory` で実行を止める。収まらず面張り中があれば、どれかが終わるまで待つ。
- 終わり: `wait` のタイルが無く、準備中・待ち・面張り中・仕上げ中が 0 になったとき。

パノラマの格子の使い回し(`pano-pool.ts`):

- 格子は計画の使うパノラマの番号で `panos/` に 1 つずつ置き、最初に使うタイルの `mesh:pano` で作る(§17.4.2 の 2 回目の使い回しの規則がそのまま当たる)。
- パノラマごとに、それを使うタイルのうち入力を送り終えていない数を持つ。タイルの `closeInput` が済んだとき・飛ばした・失敗したときに 1 つ減らし、0 になったら格子と写真を消す。見比べの写真は `mesh:pano-image` が要るときに作り直す(§17.2.5)。
- 入力を送り終えた後に面張りの `memory`・`disk` で待ちに戻したタイルは数え直し、0 になって消した格子はそのタイルの `mesh:pano` で作り直す(MeshService はその画像の答えを捨てる)。
- 取り消し・実行を止める失敗では `mesh-work/<実行 ID>/` ごと消す。再開では作り直す。

#### 19.4.4. タイルの状態遷移

| 今の状態 | 出来事 | 次の状態 | 目録 |
|---|---|---|---|
| `wait` | `next` で渡した | 準備 | 書かない |
| 準備 | 準備済み | 面張りの待ち | 書かない |
| 準備 | `tile-abort`・`boxPoints` が下限未満 | `skipped`・`failed` | 書く |
| 面張りの待ち | 投入した | 面張り | 書かない |
| 面張り | 結果を受けた | 仕上げ | 書かない |
| 面張り | タイルの失敗(§19.4.5) | `failed`(やり直しで前の世代があれば `done` と `redoFailed`) | 書く |
| 仕上げ | ファイルを書いた | `done`(指摘を行うなら renderer が続ける) | 書く |
| 準備・待ち・面張り | 取り消し・実行を止める失敗・メモリの不足で戻した | `wait` | 書く |
| `failed` | 再開 | `wait` | 書く |
| `done`・`failed`・`skipped` | やり直しで選ばれた | `wait`(`done` は `levels` を残す) | 書く |

- 仕上げ中のタイルは取り消しでも書き終えてから `done` にする(機能設計 §18.9.4)。取り消しの 10 秒は仕上げを待つ時間を含む。
- 指摘は `done` の後に renderer が行い、`mesh-tiled:pointed` で印のファイルと目録の `pointed` に足す。指摘の途中で取り消すと、そのタイルは指摘の無い `done` のまま残り、再開でも指摘をやり直さない(§19.13)。

#### 19.4.5. 失敗の数え方

| 出来事 | 扱い |
|---|---|
| タイルの点・階層を読めない(`cloudUnreadable` と §2.10 の種別) | タイルの失敗。種別が通信の種別(`network`・`offline`・`authRequired`・`forbidden`)なら連続の数に足す(前の失敗と種別が違えば 1 から数え直す) |
| `meshBuild` の `timeout`・`modelFailed`・`empty`・応答の形の不正、`tooLarge` | タイルの失敗。連続の数を 0 にする |
| タイルが `done` になった | 連続の数を 0 にする |
| 連続の数が 3 に達した | その 3 つを `wait` に戻して実行を止める(`networkRepeated`) |
| `meshBuild` の `resource` の `memory`・`disk` | N ≥ 2 なら N を 1 減らし、そのタイルを `wait` に戻す。N が 1 なら実行を止める。減らした N は実行の終わりまで戻さない |
| `unavailable`・`badResponse`・HMAC の不一致・推論の部品の停止 | 実行を止める(`inferenceDown`)。面張り中のタイルを `wait` に戻す |
| 置き場への書き込みの失敗・空きの不足 | 実行を止める(`workWrite`・`disk`) |
| パノラマ・`gpu` の要求・GPU の要る段階の失敗 | §17.4.1 のとおり飛ばして続け、タイルを失敗にしない |

- 連続は出来事が届いた順で数える(並行の面張りの終わる順は決まらないが、通信の失敗は準備の中でしか起きず、準備は 1 つずつなので順が決まる)。
- 実行を止めるときは §19.4.6 の取り消しと同じ止め方で止め、`paused` にして理由を目録の `work` に残す。

#### 19.4.6. 取り消し・再開・仕上げ

- 取り消し: 世代を進め、`MeshService` の開いたタイルの実行の控えを取り消し(§17.4.1 の取り消しを控えごとに)、面張り中の全部のジョブに `cancel` を並べて送り、送り途中の入力を止める。仕上げ中のタイルを待ち、準備・待ち・面張りのタイルを `wait` にして目録を書き、`mesh-work/<実行 ID>/` を消し、錠を返して `paused` にする。
- 再開: `mesh-tiled:resume` は置き場の目録を読み、§19.4.2 の確かめを行ってから、`failed` を `wait` に戻し、新しい実行 ID で流す。`done` で `levels` を持つ `wait`(やり直しの途中で止めたもの)も流す。
- 仕上げ(`tiled-finish.ts`): 結果を `result.svf` で受けて §17.4.3 の検証を通し、段ごとに頂点へ o_t を足して R にし、`mesh-glb.ts` で R の原点の GLB を書き、細かい段の印と距離で印のファイルを書く。細かい段の GLB が実行を始めた時点の `maxFileBytes` を超えれば、書いたファイルを消して `failed`(`tooLarge`)にする。目録の項目(段ごとの面と頂点の数・外接の箱・ファイルの名前と大きさ・統計・深さ)を作って目録を書き、`result.svf` とタイルの作業の置き場を消す。
- 範囲全体の統計は目録のタイルの項目から毎回足し直す(差分で足さない。やり直しと削った面で値が入れ替わるため)。

#### 19.4.7. 保存・開き直し・登録・PLY

- 作り直し(`tiled-rebuild.ts`): 削った面のあるタイルごとに、細かい段の GLB と印を `readMeshGlb` で読み、`compactMesh` で除き、`meshLod` を投入して粗さの段を受け、新しい世代で 4 つのファイルを書き、削った面の列を消す。`meshLod` が使えないときは保存・登録・PLY(全体)を `inferenceUnavailable` で拒む(機能設計 §18.8.7)。
- 保存: 作り直し → 上限の確かめ → 名前の照合(`nameTaken`)→ 操作 ID で、`src` が `work` のファイルを `prepare` で書き、`base` のファイルは上書きなら何もせず(記録が同じ名前を参照し続ける)、別の名前なら `prepareCopy` で写す → 目録を記録の中身にして `putResult`(`files` はタイルのファイルの名前の列)。成立したら、途中の結果を「`base` = 今の結果・`dirty` 偽・全ファイルが `base`」に置き換えて `work` のファイルを消す。
- 開き直し: `getResult` → `parseTiledManifest` → 新しい途中の結果を `base` 付きで作る(ファイルは写さない)。記録の `name`・`savedAt` は置き場の目録に書かず、`mesh-tiled:load` の戻りにだけ載せる(名前の行に使う)。`tile-glb` は `src` が `base` のファイルを保存先の口から 16 MiB ずつ読む。
- 登録の準備: 作り直し → `.svtiles` の目録を作り、操作 ID で `library` の区画へ目録と全タイルの GLB(印を除く)を `prepare`・`prepareCopy` し、進みを `model3d:progress` で送る。上限を超えるファイルがあればそのタイルの名前を添えて `tooLarge`。
- PLY(`tiled-ply.ts`): 細かい段の削った面を除いた頂点と面を、R → サイト座標(c と yaw、倍精度)で書く。全体は、削った面の無いタイルの数を目録から、あるタイルの数を 1 回読んで数えてから見出しを書き、タイルを 1 つずつ読んで書く。全体の面の数が 2,000 万を超え `warned` が偽なら書かずに `{warn}` を返す。
