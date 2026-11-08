<!-- detailed-design.md のパーツ(§65 3D モデルの簡易物理)。節番号(§)は通し番号。目次: ../detailed-design.md -->

## 65. 3D モデルの簡易物理

機能設計は functional-design.md §65(functional-design/model-physics.md)、要件は REQ-1024〜REQ-1032。物理エンジンを持たず、クロップの箱の中の点群の占有の索引と、モデルごとのメッシュの BVH への静的な問い合わせだけで「落として置く」「当たったら止まる」を行う。単体試験は `test-unit/model-physics.yml`(UT-7000〜UT-7099)の `design_ref` が本章の § を指す。

### 65.1. ファイル構成

置き場 `src/renderer/physics/` を新しく起こす。three を知るのは `model-shape.ts` だけで、他の `physics/` の中身は three も Angular も知らない(位置は `Vec3` と `Float32Array`)。

| ファイル | 区分 | 中身 |
|---|---|---|
| `src/shared/model-physics.ts` | 新規 | 設定の型・既定値・範囲・受け方、サイトごとの v の行、キャッシュの鍵の形と検証(§65.2・§65.5・§65.12.4)。main と renderer で共有する |
| `src/renderer/physics/physics-constants.ts` | 新規 | 内部の値(§65.2.2) |
| `src/renderer/physics/occupancy-index.ts` | 新規 | 占有の索引の形と問い合わせ(§65.3) |
| `src/renderer/physics/index-build.ts` | 新規 | worker の中の構築(§65.4.2) |
| `src/renderer/physics/physics-protocol.ts`・`physics.worker.ts` | 新規 | worker との受け渡しと 1 通の処理 `handlePhysicsMessage` |
| `src/renderer/physics/index-run.ts` | 新規 | 1 回の構築の実行(§65.4.1) |
| `src/renderer/physics/index-cache.ts` | 新規 | 索引とバイト列の変換・鍵・main の口の呼び出し(§65.5)。置き場を知らない |
| `src/renderer/physics/model-shape.ts` | 新規 | `ShapePort` の BVH による実装(§65.6) |
| `src/renderer/physics/height-map.ts` | 新規 | 底面の高さマップとそのキャッシュ(§65.7) |
| `src/renderer/physics/surface-normal.ts` | 新規 | クリックした面の法線の向きの分類(§65.8) |
| `src/renderer/physics/contact.ts` | 新規 | 1 つの姿勢の当たりの判定(点群・モデル・索引の範囲の縁)(§65.9) |
| `src/renderer/physics/drop.ts` | 新規 | 落とす(§65.10) |
| `src/renderer/physics/sweep.ts` | 新規 | ドラッグの 1 回の移動の拘束(§65.11) |
| `src/renderer/services/model-physics.service.ts` | 新規 | 入切・設定・索引の状態・形の持ち主・判定の結果・契機(§65.12) |
| `src/renderer/view/model3d/physics-marks.ts` | 新規 | 接触点と色の上掛けの three のオブジェクト(§65.13) |
| `src/renderer/view/model3d/model3d-layer.ts` | 変更 | 当たり・判定なしの上掛け、接触点の差し替え、形の版(§65.13) |
| `src/renderer/view/model3d/model3d-controller.ts` | 変更 | ギズモのドラッグ・再配置・置いた直後・変形の確定へ簡易物理を挟む(§65.15) |
| `src/renderer/services/crop.service.ts` | 変更 | 確定した箱の signal `settled`(§65.12.3) |
| `src/renderer/app/model3d/model-physics-panel.ts` | 新規 | 区画の「簡易物理」の節(§65.14) |
| `src/renderer/app/model3d/model3d-panel.ts` | 変更 | 区画の最下部に節を置く(モデルに依らないので操作パネルの宿でない) |
| `src/renderer/app/viewport.ts`・`app/model3d/place-dialog.ts` | 変更 | 配置のクリックの当たりを落とす手がかりとして運ぶ(§65.15.1) |
| `test/renderer/physics/physics-fakes.ts` | 新規 | 試験の偽物の共通(§65.19) |
| `src/renderer/services/site.service.ts` | 変更 | `physicsClouds()`: 補助の指紋の元(§65.5.1) |
| `src/main/site-session.ts` | 変更 | `datasetVersionOf()`: 鍵に足す点群の版(§65.5.1) |
| `src/main/safe-log.ts` | 変更 | キャッシュの失敗の事象名 2 つ(§65.5.3) |
| `src/main/physics-index-store.ts` | 新規 | 索引のキャッシュのファイル(§65.5)。点群もトークンも見ない |
| `src/main/ipc.ts`・`src/main/main.ts`・`src/preload/**`・`src/shared/bridge-api.ts` | 変更 | 口 `physics:index-*` 3 つと、ストアの生成。インスタンスの削除で `removeInstance` を呼ぶ |
| `src/main/cache/cache-service.ts` | 変更 | キャッシュの削除(§35)で索引も消す |
| `src/shared/bridge-api.ts`・`src/main/settings-store.ts`・`src/renderer/services/settings.service.ts` | 変更 | 設定のキー `modelPhysics`・`physicsVoxels` と patch のキー `modelPhysics`・`physicsVoxel`(§65.12.4) |
| `src/renderer/mesh/mesh-voxel.ts` | 変更 | `VoxelAccumulator.finish` に点の数の下限を足す(既定 1) |
| `src/renderer/app.config.ts` | 変更 | サービスと worker の生成、変化を渡す effect |
| `src/renderer/i18n/{ja,en}.json` | 変更 | 名前空間 `modelPhysics`(§65.14) |
| `package.json` | 変更 | 依存 `three-mesh-bvh` を `0.9.18` で固定 |
| `vitest.config.ts` | 変更 | 数えない対象に `physics.worker.ts`・`physics-marks.ts` |
| `e2e/model-physics.spec.ts` | 新規 | 正常系の E2E(偽 IVION) |

点は既存の `cloud:read-hierarchy`・`cloud:read-node` で読み、IVION へ新しく問い合わせる口は足さない。

### 65.2. 定数と設定の既定値

#### 65.2.1. 設定(`shared/model-physics.ts`)

既定・範囲・意味の正は機能設計 §65.9.1。読み込みでは範囲の外の値をその項目の既定にし、patch では範囲の外を `invalidArgument` で拒む(区画は範囲の中の値だけを渡す)。

| キー | 既定 | 範囲 | 置き場 |
|---|---|---|---|
| `enabled` | false | 真偽 | 全体 |
| `voxel` | 0.01 m | 0.01〜0.20 m、0.01 m 刻み | サイトごと(`physicsVoxels` の行) |
| `occupancyMin` | 1 | 整数 1〜100 | 全体 |
| `clearance` | 0.02 m | 0〜0.20 m | 全体 |
| `stepHeight` | 0.03 m | 0〜0.50 m | 全体 |
| `bottomSpacing` | 0.01 m | 0.01〜0.20 m | 全体 |
| `supportRatio` | 0.01 | 0.01〜1(画面は 1〜100 %) | 全体 |
| `fallback` | `boxBottom` | `boxBottom`・`floorZ` | 全体 |
| `slide` | true | 真偽 | 全体 |
| `stack` | true | 真偽 | 全体 |
| `targets` | `{cloud: true, models: true}` | 真偽 × 2 | 全体 |
| `direction` | `down` | 型は `down`・`up`・`face` の 3 値、受ける値は `down` だけ | 全体 |
| `outside` | `stop` | `stop`・`free` | 全体 |

- `direction` の型は 3 値を持つ(§65.10 の口が受ける)。patch は `down` だけを受け、`up`・`face` は `invalidArgument` で拒む。読み込みでは `down` 以外を `down` に寄せ、区画も `down` だけを出す。実装していない値で判定が走らないためである。
- `targets` に点群・モデル以外の層(メッシュ)は持たない。足すときはキーを足す(既定は偽)。

#### 65.2.2. 内部の値(`physics-constants.ts`)

| 名前 | 値 | 意味 |
|---|---|---|
| `PHYSICS_INDEX_MARGIN_M` | 0.2 | 索引の範囲を箱の各面から外へ広げる幅。`clearance` の上限と同じにして、クリアランスを変えても作り直さない |
| `PHYSICS_CELL_M` | 0.25 | 粗いセルの一辺 |
| `PHYSICS_CELLS_MAX` | 2²⁴ | セルの数の上限。超えるときはセルの一辺を倍にしていく |
| `PHYSICS_POINTS_MAX` | 4,194,304 | 代表点の数の上限(メッシュ化の間引きと同じ。超えたら `tooMany`) |
| `PHYSICS_VOXEL_TABLE_LIMIT_BYTES` | 1 GiB | 間引きの表の上限(超えたら `memory`) |
| `PHYSICS_BISECT_STEPS` | 8 | 二分探索の回数 |
| `PHYSICS_SUBSTEP_M` | 0.05 | 1 回の移動を刻む長さの上限 |
| `PHYSICS_SUBSTEPS_MAX` | 64 | 刻みの数の上限(超える移動は刻みを長くする) |
| `PHYSICS_SLIDE_MIN_ADVANCE_M` | `PHYSICS_SUBSTEP_M` / 4 | 壁ずりの接線の線分が「ほとんど進めない」とみなす進んだ距離の閾(§65.11) |
| `PHYSICS_SLIDE_PUSH_DIVS` | 4 | 壁ずりの接線の押し出しの段数 |
| `PHYSICS_SLIDE_LINE_RATIO_MAX` | 0.25 | 壁ずりで点を直線とみなす固有値の比の上限 |
| `PHYSICS_SLIDE_PROBE_STEP_DEG` | 15 | 壁ずりの向きの探索の角の刻み(°) |
| `PHYSICS_SLIDE_PROBE_MAX_DEG` | 90 | 壁ずりの向きの探索の範囲(±°。この角は含めない) |
| `PHYSICS_DROP_ITER_MAX` | 16 | 支持でないとした面を飛ばして探し直す回数の上限 |
| `PHYSICS_FOOTPRINT_CELLS_MAX` | 4096 | 高さマップの格子の数の上限。超えるときはそのモデルだけ間隔を広げる |
| `PHYSICS_FACE_COS` | 0.7 | 法線の z がこれ以上で上向き、−これ以下で下向き、他は横向き |
| `PHYSICS_CONTACTS_MAX` | 64 | 示す接触点の数の上限(近い順) |
| `PHYSICS_HIT_COLOR`・`PHYSICS_HIT_OPACITY` | `#ff0000`・0.35 | 当たっているモデルの上掛け |
| `PHYSICS_OUTSIDE_COLOR`・`PHYSICS_OUTSIDE_OPACITY` | `#808080`・0.35 | 判定なしのモデルの上掛け |
| `PHYSICS_CONTACT_COLOR`・`PHYSICS_CONTACT_SIZE_PX` | `#ff8c00`・6 | 接触点(§61.7 の赤い点と見分ける) |
| `PHYSICS_CACHE_LIMIT_BYTES` | 2 GiB | main のキャッシュの全体の上限の既定(超えたら古く書いたものから消す。置き場は `physics-index-store.ts`。ストアの生成の引数 `limitBytes` で差し替える) |
| `PHYSICS_INDEX_MAX_BYTES` | 128 MiB | 口が受ける 1 つの索引のバイト列の上限(置き場は `shared/model-physics.ts`) |

色と大きさの値の正は機能設計 §65.8。

### 65.3. データ(占有の索引)

#### 65.3.1. 座標と形

- 索引の座標 I: 原点 o = クロップの箱の中心(サイト座標)、軸はサイトの軸のまま(重力がサイトの z なので、箱の角 yaw で回さない)。代表点は o からの相対の単精度で持つ。モデルの姿勢も問い合わせの前に o を引いて I へ移す。
- 範囲: 箱の各面を `PHYSICS_INDEX_MARGIN_M` だけ外へ広げた有向の箱。粗いセルはその I での外接箱を一辺 `PHYSICS_CELL_M` の格子で切った nx × ny × nz 個。
- 中身: セルの番号順に並べた代表点 `positions`(3 × 点の数の `Float32Array`)と、セルごとの始まり `cellStart`(セルの数 + 1 の `Uint32Array`。セル c の点は `cellStart[c]` から `cellStart[c+1]` の手前まで)。ほかに格子の原点(I)・セルの一辺・nx・ny・nz・o・箱・読めないノードの数を持つ。
- 不変条件: 代表点はどれも範囲の中にあり、入っているスペースクリアの立体のどれの中にも無い。1 つのボクセルに代表点は 1 つで、その点の数が `occupancyMin` 以上のボクセルだけが載る。

#### 65.3.2. 問い合わせ(`occupancy-index.ts`)

- 箱の中の点の走査: I の軸に沿った箱に重なるセルを辿り、点ごとに受け手を呼ぶ。受け手が偽を返したら止める(当たりの判定の早い打ち切り)。
- 柱の最も高い点: xy の矩形と上限 H を受け、その柱の中で z < H の最も高い代表点の z を返す(無ければ null)。z の上から順にセルを辿り、見つかった段で止める。
- 境の比べ: 代表点は単精度なので、走査の箱と柱の矩形・H の境は `Math.fround` で丸めた値と比べる(境に載る点の内外が丸めで揺れないため)。

#### 65.3.3. メモリの見積り

索引は 1 点 12 バイトとセルの始まり 4 バイト × セルの数で、点の数は箱の中の表面積 ÷ v²(機能設計 §65.1)。10 m × 10 m × 3 m の部屋で v = 1 cm なら約 400 万点・約 48 MB。構築の途中は間引きの表(1 項目 36 バイト)が最も大きく、数百 MB に達する。表が `PHYSICS_VOXEL_TABLE_LIMIT_BYTES` を超えたら `memory`、代表点が `PHYSICS_POINTS_MAX` を超えたら `tooMany` で構築を止める。

### 65.4. 索引の構築

#### 65.4.1. 実行(`index-run.ts`)

- `FullResReader` を、ノードの箱が範囲(有向の箱)と交わるかの `NodeFilter`(§61.4 の `boxFilter` と同じ判定を、角 yaw の箱で行う)で作る。表示の写し(`retained`)は使わず、共有の予算も持たない(§61.5 と同じ)。可視性で隠した点は読み取りの口のマスクで落ちる。クロップのフロア・奥行きのモードとドールハウスは読み取りに効かないので、その点は索引に入る。範囲はモードによらず矩形の箱(`CropService.settled`)から作る。
- 受け手 `sink(node)`: ノードの位置・`nodeMin`・データセットの番号を worker へ `node` として送り(位置のバッファは移す)、送った時点で真を返す。
- 読めないノードは §61.5 と同じく点 0 のノードとして流し、数を結果に添える(失敗にしない)。
- 進み具合: 読み取りの進捗と、`finish` の後の「間引く」の段階を返す。
- 取り消し: `AbortSignal` で読み取りを止め、worker へ `cancel` を送る。worker は世代の違う通をすべて捨てる。
- 結果: 成功は索引と統計(読んだノード・点・代表点・読めないノード・処理の時間)、失敗は `hierarchy`(proxy の読み込みの失敗)・`invalid`・`tooMany`・`memory`(表の上限か worker の異常終了)・`aborted`。

#### 65.4.2. worker の中(`index-build.ts`)

- `begin`(世代・o・箱・v・`occupancyMin`・データセットごとの行列・入っているスペースクリアの立体の形)で `VoxelAccumulator` を、ボクセルの原点 = 範囲の外接箱の最小の角(I)、上限 `PHYSICS_VOXEL_TABLE_LIMIT_BYTES` で作る。
- `node`: 点ごとに l → サイト(行列 S と `nodeMin` を倍精度で合わせる)とし、範囲の外の点と、立体のどれかの中の点(`view/hide-volume.ts` の `hiddenByShapes`。§62.6 の拾わない判定と同じ順と式)を捨て、残りを I へ移して `add` する(色は 0)。`voxelMemory` が返ったら以後の `node` を捨て、`finish` に `memory` を返す。
- `finish`: `finish(塊の大きさ, occupancyMin)` で代表点を得る。並べるのは下限を満たして書き出された分だけで、表の空きの番地(点の数 0)は並べない。数が `PHYSICS_POINTS_MAX` を超えれば `tooMany`。セルの番号で数え上げの並べ替えをして `positions`・`cellStart` を作り、両方のバッファを移して返す。
- 1 つの世代の間に別の世代の `begin` が来たら前を捨てる。

### 65.5. キャッシュ(`index-cache.ts`・`physics-index-store.ts`)

#### 65.5.1. 鍵

- renderer が組む鍵: 形式の版・箱(中心・3 辺・yaw)・v・`occupancyMin`・`PHYSICS_INDEX_MARGIN_M`・セルの一辺・索引に使ったデータセットの ID の列・入っているスペースクリアの立体の形の列・点群の補助の指紋。
- 補助の指紋: データセットごとの `metadata` の `points`・`boundingBox`・`firstChunkSize`・サイトへの行列・可視性の `firstChunkSize`(無ければ null)。手元の値だけで作る。
- main が足す値: 鍵のデータセットの ID ごとに、開いているサイトのセッションが持つ点群の版(§7.3。`dataset:open` で求めた値)。renderer は版を見ない。版が求まっていない(null)データセットが 1 つでもあれば、読むときは「無い」、書くときは書かない。
- 鍵の形は `shared/model-physics.ts` の 1 つの検証で、main の口が形と大きさを確かめる。一致は鍵の全項目と版の全部が等しいこと。

#### 65.5.2. 口(main の IPC)

- `physics:index-get(handle, key)`: 一致するファイルがあれば本体のバイト列(`ArrayBuffer`)、無い・鍵が違う・壊れていれば null。値は `Result`。壊れたファイルは消す。
- `physics:index-put(handle, key, bytes)`: 本体を書く(一時のファイルに書いて名前を替える)。前のファイルを置き換える。`bytes` が `PHYSICS_INDEX_MAX_BYTES` を超える・鍵の形が違えば `invalidArgument`。値は書けたか。
- `physics:index-delete(handle)`: そのサイトの索引を消す(「作り直す」で使う)。
- `handle` は開いているサイトの番号で、main がインスタンスとサイトの ID を引く(§11.9 と同じ)。バイト列は `ArrayBuffer` のまま渡す。

#### 65.5.3. 置き場(`physics-index-store.ts`)

- `<userData>/model-physics/<インスタンス ID>/<サイトの鍵>.bin`。サイトの鍵はサイト ID のハッシュ(`volume-store.ts` と同じ)。インスタンス ID とサイト ID の組ごとに 1 ファイルで、最後に書いた索引だけを持つ。
- パスに入れるインスタンス ID は `volume-store.ts` と同じ検査(英数字と `-` の 1〜64 字)を通し、通らなければ読み書きせず null・偽を返す。
- ファイル: 識別の 4 バイト `SVPI`・版・鍵の長さ・鍵の JSON(UTF-8。main が版を足したもの)・4 バイト境界まで詰める・本体。本体の中身(格子の値・`cellStart`・`positions`)の並びは `index-cache.ts` が決め、main は解かない。
- 消す: `removeInstance(instanceId)`(インスタンスの削除)、`removeSite`(キャッシュの削除 §35 のサイト単位。インスタンス単位は `removeInstance`)。書いた後に全体が上限を超えていれば、書いた時刻の古いファイルから消す。上限は §65.2.2。
- 読み書きの失敗は `safeLog` に事象名だけを残し、null・偽を返す。簡易物理は止めず知らせない(機能設計 §65.9.2)。

#### 65.5.4. 使う順

- 読む: 簡易物理が入っていて確定した箱があり、メモリに一致する索引が無いときに `index-get` を引く。一致すれば構築しない。「作り直す」は `index-delete` の後に構築する。
- 書く: 構築に成功したら本体をバイト列にして `index-put` を呼ぶ(待たない)。

### 65.6. モデルの形(`model-shape.ts`)

- 構築: 層の `collectRootLocalMeshes(outer, 補助の表示)` で外側の局所(補正の後)の頂点を集め、尺度まで当てて(位置と姿勢は外す)1 本の `MeshBVH` にする。
- 契機: 簡易物理が入っている間、層にモデルが載ったとき(入れた時点で載っている分も)・補正か尺度が替わったとき(尺度はドラッグを離した時点)に作る。鍵は層の形の版(§65.13)と尺度。外したら捨てる。位置と姿勢では作り直さない。
- 姿勢: 問い合わせは位置とクォータニオン(I)を受け、形の座標へ逆に移して問い、I へ戻す。尺度が形に入っているので距離は m のまま。
- `ShapePort`: 表面への最短の点(上限 = クリアランス)・真下のレイ(積み重ねの支持面)・底面の上向きのレイ(§65.7)・他のモデルとの交差・I での外接箱・`support(pose, dir)`(姿勢を当てた局所の箱の 8 隅の dir 成分の最大。位置からの相対)。横向きの面の始点(§65.10)は、回したモデルで軸に平行な外接箱だと面が最大 2 倍離れるので `support` を使う。

### 65.7. 底面の高さマップ(`height-map.ts`)

- 形: 今の姿勢と尺度の外接箱の xy を `bottomSpacing` の格子に切り、格子の中心から上向きのレイで最初に当たる高さを位置からの相対の z で持つ(当たらない格子は足元に入れない)。格子が `PHYSICS_FOOTPRINT_CELLS_MAX` を超えれば間隔を広げる。
- `edgeDrop` = 標本の最も低い高さ `lowest` − 今の姿勢の外接箱の底(0 以上)。格子の中心の標本では、傾けたモデルの最も低い角が標本の間に落ちるため。
- 足元の下面: 最も低い高さから `stepHeight` 以内の格子(脚だけが接地するモデルでは脚)。
- キャッシュ: モデルごとに 1 つ。鍵は形の鍵・クォータニオン・間隔で、移動では作り直さない。

### 65.8. 法線と面の向き(`surface-normal.ts`)

- 配置のクリックの手がかり(§65.15.1)は当たった点・源(点群かメッシュ)・法線(求まらなければ null)・視線の向きを持つ。作るのは `viewport.ts` と `Model3dController` で、`surface-normal.ts` は分類するだけ。
- 法線: メッシュは当たった三角形の法線(カメラの側。§14.6.3)、点群は `plane-fit.ts` の `fitPlaneAt`(§14.6.3)で求めて視線と逆を向ける。
- 分類: 法線の z が `PHYSICS_FACE_COS` 以上で上向き、−`PHYSICS_FACE_COS` 以下で下向き、他は横向き(xy の成分を単位にした向きを持つ)。法線が null なら上向きと同じに扱う。

### 65.9. 当たりの判定(`contact.ts`)

1 つの姿勢について、当たりの有無・種類(`cloud`・`model`・`edge`)・接触点(近い順に `PHYSICS_CONTACTS_MAX` まで)・当たった相手のモデルの ID を返す。ドラッグの探索(`collect` 偽)では、点群は最短を取ってから、縁・モデルは最初の当たりで返し、採った位置の表示のときだけ接触点を集める。

- 範囲の縁: `outside` が `stop` のとき、モデルの I での外接箱の 8 隅のどれかが索引の範囲の外なら `edge`。接触点は持たない。
- 点群(`targets.cloud`): 外接箱をクリアランスだけ広げた箱に重なるセルの代表点について、表面への最短の距離 < クリアランス − 1e-9 なら当たり。内外は見ない(機能設計 §65.1)。接地した位置では底 = 支持 + クリアランス(§65.10)なので支持の点はちょうどクリアランスの距離にあり、1e-9 の余地で単精度の丸めでも当たりにしない。
- モデル(`targets.models`): 相手は、表示中で読み込み済みで、I での外接箱が索引の範囲と交わる他のモデル。動かしているモデルと、同時変形でいっしょに動くモデルは相手にしない。外接箱が重なる相手にだけ `intersectsGeometry` を問う(クリアランスは当てない)。接触点は 2 つの外接箱の重なりの中心とする。
- 判定は縁 → 点群 → モデルの順。縁ならそこで返し、当たりは調べない。
- 最短距離 `nearest`: 当たった代表点・相手のうち最も近い距離(モデル同士の交差は 0)。`collect` が偽でも点群の走査は最後まで回して求める。当たらなければ null。§65.11 の当たったまま始まる移動が使う。
- 当たりの法線 `normal`(壁ずりは §65.11 の当てはめた直線の法線を使う): I の水平(z を 0)の単位ベクトルで、動かしているモデルから当たった相手(壁)へ向く。`collect` が真のときだけ求め、偽のとき・当たらないときは null。水平の長さが取れない(天井だけに当たった等)ときも null。
  - `edge`: 範囲の有向の箱(`index.box` の yaw、半幅に `index.margin` を足す)の局所座標で、外接箱の隅が出ている側面ごとの外向きの法線を I へ回して平均し、正規化する。補助は `occupancy-index.ts` の `rangeOutwardNormal`。上下の面だけから出ているときは null。
  - `cloud`: 当たった代表点ごとに `closestPoint` の最近点(形が局所で返すなら I へ戻す)も控え、代表点 − 最近点の水平成分を平均して正規化する。
  - `model` だけ: null(交差の向きを求める口を持たないため。§65.11 の向きの探索に任せる)。点群とモデルの両方に当たれば点群の法線を使う。

### 65.10. 落とす(`drop.ts`)

入力は手がかり(無ければ今の位置)・面の向き・高さマップ・索引・相手の形・設定・落下先の高さ、出力は位置と、結果の種類(`support`(支持面に接地)・`fallback`(落下先へ)・`outside`(範囲の外なので落とさない)・`unsupported`(`direction` が `down` でない))と、置いた位置の当たり(§65.9。接触点つき)。

落とし直しは「支持の規則」を引数で受ける。ふだんは `ratio`(手順 3・4 の支持に要る割合の規則)で、段差の乗り越え(§65.11)だけが `any` を渡す。`any` は割合を使わず、足元の格子のどれか 1 つでも接する支持のうち最も高いものを採り、下限(呼び手が渡す。p0 の底)より下は探さない。下限までに支持が無ければ乗り越えは失敗とし、`fallback` へ落とさない。

1. 始点: 手がかりの点が索引の範囲の外なら `outside`。上向きの面は xy = 当たった点、H = 当たった点の z + `stepHeight`。下向きの面は xy = 当たった点、H = 当たった点の z − モデルの高さ − クリアランス。横向きの面は、横向きの法線 n について xy = 当たった点 + n·(`support(pose, −n)` + クリアランス)(壁に向く面がクリアランスだけ離れる位置)、H = 当たった点の z。手がかりの無い落とし直し(ドラッグ・離した時点)は今の xy、H = 今の底 + `stepHeight`。
   - 今の xy を保つ指定 `keepXY`(再配置。§65.15.1)では H は上と同じで、xy は今のまま。ただし横向きの面は、s = (位置 − 当たった点)·n − `support(pose, −n)` とし、n の向きへ max(0, クリアランス − s) だけずらす。
2. 格子ごとの支持: 足元の格子 1 つ分の矩形(中心 ± 間隔/2)の柱で(幅 0 の柱では離散の代表点に当たらない)、H より下の最も高い代表点(`targets.cloud` のとき。§65.3.2)と、`stack` かつ `targets.models` なら相手のモデルへの真下のレイの当たりの、高いほう。
3. 落差: 支持のある格子のうち「底 − 支持」の最小で下げ、底が支持から v/2 以内に入る格子を接している格子とする。接している格子の数 ÷ 足元の下面の格子の数が `supportRatio` 以上なら、底 = 支持 + クリアランス + `edgeDrop`(最も低い角が支持 + クリアランスに来る)となる z にして `support`。
4. 割合が足りなければ、H をそのとき最も高かった支持のすぐ下へ下げて 2 へ戻る(壁の一列・ノイズ・細いダクトを飛ばす)。`PHYSICS_DROP_ITER_MAX` 回で決まらないか、支持のある格子が無ければ `fallback`。
5. 落下先: `fallback` が `boxBottom` なら箱の底面の z、`floorZ` なら site model の階(`DollhouseService.floors`)の、床が H 以下で最も高い階の床(区画のある階は xy が区画の中のものに限る)。階が無ければ箱の底面。底の最も低い格子をその高さに置く。
6. 確かめ: 置いた位置で §65.9 を回す。当たれば置いた高さから `stepHeight` までを `voxel` の刻みで上へ探し、当たらない最も低い刻みとその 1 つ下の間を `PHYSICS_BISECT_STEPS` 回の二分で詰めて持ち上げる(高さいっぱいだけを試すと、上や横に物があるとき床の浅い当たりが残る)。どの刻みでも当たれば、その位置に置いたまま当たりを返す(天井にぶつかる。赤で示すだけで戻さない)。

### 65.11. 止まる・滑る(`sweep.ts`)

ドラッグの 1 回の移動は、最後に通れた姿勢 from(位置 p0 と四元数)と、ギズモが求めた姿勢 to(位置 p1 と四元数)と、水平の移動か(X・Y の軸と XY の面のハンドル)を受け、通れる位置・四元数と当たりを返す。

- 当たったまま始まる移動: 始める前に from の姿勢の当たりの `nearest` を d0 として控え、以後の試す姿勢は `nearest` < d0 − ε のときだけ当たりとみなす(悪くならない向きへは動ける)。from で当たっていなければ d0 は無く当たりをそのまま使う。
- 水平でない移動(回転・Z の軸だけ・自由移動): to の姿勢の当たりを上の規則で見て、当たれば from を `stopped`、当たらなければ to を `free` で返す。刻み・二分・壁ずり・落とし直しは無い(1 回のポインタ移動の変化は小さい)。尺度は形を離した時にしか作り直さないので、呼び手が渡さず止めない。

水平の移動の試す位置 q の可否は次の順で決める(底は高さマップの最も低い格子の高さ)。

1. ふだんの移動: q の xy・p0 の底の高さで §65.9 を回す。当たらなければ §65.10 の落とし直し(規則 `ratio`、H = p0 の底 + `stepHeight`)で z を決めて通す。
2. 段差の乗り越え: 1 で当たれば、q の xy で底を p0 の底 + `stepHeight` に上げて §65.9 を回す。当たらなければ、そこから §65.10 の落とし直し(規則 `any`、下限 = p0 の底)で下げ、落ちた位置で §65.9 が当たらなければ通す。
3. どちらも当たれば q は通れない。

- 壁の身は `stepHeight` より高いので 2 でも当たり、登らない。`stepHeight` より低い段・敷居・ケーブルは 2 で乗り越え、その上に乗る。1 で前の面が段の縁にクリアランスまで近づいた時点で当たりになっても、足元が支持に要る割合だけ段にかかるのを待たずに登れる(要件 AC-1451)。
- 刻み: p0 → p1 を `PHYSICS_SUBSTEP_M` 以下の刻み(数は `PHYSICS_SUBSTEPS_MAX` まで)で順に試し、通れた刻みごとに p0 を進める。p1 だけを試すと、1 回の大きな移動で途中の壁をすり抜けるためである。
- 刻みの間の通り抜け(`crossed`): 点群の壁は厚みが無いので、刻みがクリアランスより長いと、壁を抜けた位置でも表面までの距離がクリアランス以上になり当たりにならない。刻みの両端が通れても、刻みの中点の姿勢で「クリアランス + 刻みの長さの半分」より近い代表点があれば、刻みを半分に割って両方を確かめ直す(割った刻みがクリアランス以下になるまで)。中点の姿勢の底は両端の底の高いほうにし、段を上り下りする刻みで段の縦の面を壁として拾わない。
- 二分探索: 通れない刻みに当たったら、最後に通れた位置と通れない刻みの間を `PHYSICS_BISECT_STEPS` 回の二分で詰め、通れる最後の点(止めた位置 s)を採る。壁ずりの各線分も同じく詰める。
- 壁ずり(`slide` が真): s から残りの移動 d = p1 − s(水平)を、壁に沿う向きへ曲げて 1〜2 と同じ規則・同じ刻みの線分で試す。止めた当たりは通れない刻みの位置で §65.9 を `collect` 真で回したもの。
  - 法線 n: 止めた当たりが点群なら、通れない刻みの位置で半径をクリアランス + v に広げて点群の当たりを集め、モデルの底より上の代表点の xy に当てはめた直線(主成分)の垂線を、止めた当たりの `normal` の側へ向けたもの。点群でない・`normal` が無い・点が直線に並ばない(小さい固有値 ÷ 大きい固有値 > `PHYSICS_SLIDE_LINE_RATIO_MAX`)ときは `normal`。`normal` は最近点の向きなので、箱の角が斜めの壁の離散の点に当たると箱の面の法線になり壁から外れる。
  1. 接線: n が取れて d·n > 0(壁へ押し込む向き)なら d′ = d − (d·n) n について、始点を s から −n へ e = クリアランス × k ÷ `PHYSICS_SLIDE_PUSH_DIVS`(k = 0…`PHYSICS_SLIDE_PUSH_DIVS`。離す途中で当たればそこまで)離してから d′ の 1 本を試し、最後まで通れた最初の候補を採る。無ければ接線の向きへ `PHYSICS_SLIDE_MIN_ADVANCE_M` 以上進んだうち最も進んだものを採る。|d′| が `PHYSICS_SLIDE_MIN_ADVANCE_M` 未満なら k = 0 だけ(真っすぐ押したとき壁から離れない)。d·n ≤ 0 なら投影せず 2 へ進む。
     - 押し出すのは、代表点の間に角が入ると壁の線までの垂線がクリアランスより短く、接線へ動くと隣の点に当たるためである。
  2. 向きの探索: n が取れない(モデル同士)か 1 で進めなければ、d を ±`PHYSICS_SLIDE_PROBE_STEP_DEG` 刻みで ±`PHYSICS_SLIDE_PROBE_MAX_DEG` の手前まで回した向き(長さ |d| cos θ。±90° は cos θ が 0 で試さない)を近い角から順に試し、進めた候補のうち d の向きへの射影が最大のものを採る。1 本でも `PHYSICS_SUBSTEP_M` 以上進めたら、それより外側の角は試さない。
  3. どれも進めなければ s で `stopped`。
  - 2 の進めた: `PHYSICS_SLIDE_MIN_ADVANCE_M` 以上進んだか、短い線分を最後まで通れた(1e-9 m より長く進んだ)こと。s は境から二分の 1 段しか離れず、壁へ向く候補も僅かに進めるので、採ると真っすぐ押したとき横へずれる。
  - 長さ |d| cos θ は、ポインタの壁沿いの成分だけ動かすためである。
  - 滑ったときの `slid` の当たりは、滑った先で止めた相手か、最後まで通れたなら初めに止めた相手。
- 判定なし: `outside` が `free` で q の外接箱が索引の範囲から出ているときは、落とし直しも判定もせずに q を通し、結果を `outside` にする。範囲へ戻れば判定を戻す。
- 返す当たり: 採った位置での §65.9 の結果(止まったときは止めた相手を接触点つきで)。

### 65.12. 状態のサービス(`model-physics.service.ts`)

#### 65.12.1. 持つもの

| signal | 中身 |
|---|---|
| `settings` | 全体の設定と、開いているサイトの v を合わせた値(`SettingsService` の写しから) |
| `indexState` | `off`(未構築)・`noCrop`・`loading`(キャッシュを読む)・`building`・`ready`・`stale`(箱が変わった)・`failed` |
| `progress`・`failure`・`stats` | 構築の段階と進み具合・失敗の理由(`hierarchy`・`invalid`・`tooMany`・`memory`)・統計(代表点・v・読めないノード) |
| `judgement` | 最後の判定の結果(対象のモデル・種類 `hit`・`edge`・`outside`・null・接触点の数) |

- 索引の本体・モデルの形・高さマップはサービスの中に持ち、signal にしない(大きく、画面が読まないため)。
- 判定を効かせる条件 `active()`: 簡易物理が入っていて、使える索引を持っていること。`building`(作り直しの間)・`stale`・`failed` でも古い索引があれば古い索引で判定を続ける。`off`・`noCrop`・索引の無い `loading`・`building`・`failed` では効かせない(ふだんの配置と移動になる)。

#### 65.12.2. 口

- `setEnabled(on)`: 入れるときに確定した箱が無ければ入れずに案内を出す(設定は切のまま)。入れたら設定を保存し、キャッシュ → 構築の順に索引を用意し、載っているモデルの形を作る。切ったら索引・形・高さマップ・判定の結果を捨て、層の上掛けと接触点を消す。
- `setSetting(patch)`・`setVoxel(v)`: 受けた値だけを保存する。v・`occupancyMin` が替われば索引を作り直す。`bottomSpacing` が替われば高さマップを捨てる。他は索引を作り直さない(クリアランスは索引の範囲の幅の中で効く)。
- `rebuild()`: キャッシュを消してから作り直す。`cancel()`: 構築を止め、失敗にはせず、古い索引があれば `stale`、無ければ `off` の表示へ戻す(入のまま)。
- Model3dController への口(`physics` 依存): `active()`、`dragBegin(id, 軸)`・`dragMove(id, from, to)`(位置と四元数の姿勢を受け、通れる位置と四元数(`PhysicsOutcome.quaternion`)を返す)・`dragEnd(id, cancelled)`、`settle(id)`(水平でない移動・尺度を離した後の落とし直し)、`judge(id)`(数値の入力・± のボタン・同時変形の後に当たりだけを求める。`outside` が `free` で範囲の外なら `outside`。`#drop` と同じ)、`dropAt(id, hint)`(再配置と置いた直後)、`queueDrop(id, hint)`・`takeQueued(id)`(置いた直後の待ち。`queueDrop` は手がかりを必ず受け、`takeQueued` は待ちが無ければ null を返す)。どれも位置と判定を計算して返すだけで、層と場面への書き込みはコントローラが行う。

#### 65.12.3. 契機

- 箱: `CropService.settled`(確定した矩形の箱。クロップのモードによらない。取っ手を離した時・サイトの切り替えで替わり、ドラッグ中は替わらない)と `CropService.box` を見る。`box` が `settled` と違う間は `stale`(古い箱の索引で判定を続ける)。`settled` が索引の箱と違えば作り直す。`settled` が null になったら索引を捨てて `noCrop`(全体の設定の入切は書き換えない。判定を止める)。箱が戻れば索引を用意し直す。
- サイト: サイトが替わったら構築を止め、索引・形・判定の結果を捨て、新しいサイトの v と箱でキャッシュから用意し直す。
- 点群: 表示しているデータセットの集まりか補助の指紋が替わったら作り直す(版は鍵の照合で main が見る)。
- スペースクリア: 入っている立体の集まりか形が替わったら作り直す(立体のドラッグの間は替わるたびでなく、保存した時点の形で)。
- 場面: 行が消えたらその形と高さマップを捨てる。行の読み込みが `ready` になったら形を作り、`queueDrop` の待ちがあればコントローラが `takeQueued` で受けて落とす。
- 新しい契機が来たら走っている構築を中止して始め直す。作り終えたら新しい索引へ一度に入れ替える。

#### 65.12.4. 設定の保存

- 全体の値は `settings.json` のキー `modelPhysics`(§65.2.1 の v 以外)。patch `modelPhysics` は部分の値で、main の `SettingsStore.patch` と renderer の `mergeSettings` が同じ合わせ方をする。
- v はキー `physicsVoxels` の行 `{instanceId, siteId, voxel}`(`shared/site-rows.ts` の書き方。500 行まで・末尾ほど新しい・インスタンスを消したら同じ書き込みで消す)。patch `physicsVoxel` は 1 組だけを運ぶ。行が無いサイトは既定の 1 cm。

### 65.13. 層への表示(`model3d-layer.ts`・`physics-marks.ts`)

- `setPhysicsTint(id, tint)`: `hit` は `PHYSICS_HIT_COLOR`、`outside` は `PHYSICS_OUTSIDE_COLOR` の半透明の上掛け、null で外す。上掛けはモデルの中身のメッシュと同じジオメトリを参照する別のメッシュ(共有の材質。`transparent` 真・`depthWrite` 偽・polygon offset)をそのモデルの補助の表示に置き、毎フレーム外側の行列を写す(§14.6.1)。モデルの材質は書き換えないので、選択の枠・透過・エッジと同時に出せる。モデル同士の当たりは相手にも `hit` を当てる。`edge` では上掛けを出さない(当たりではない)。`clear()`・`remove(id)` で外す。
- `setPhysicsContacts(origin, positions)`: 接触点の組を差し替える。null か空なら置かない。組は層の根の直下(`models` の外)に置く(§61.7 の干渉した点の組と同じ扱い)。`physicsContactCount()` は区画の `data-contacts` と単体試験が読む。
- `physics-marks.ts`: 接触点は名前 `sv-model3d-physics-contacts`、`PHYSICS_CONTACT_COLOR`・`PHYSICS_CONTACT_SIZE_PX`、`sizeAttenuation` 偽、`depthTest` 偽、描く順は干渉した点の組と同じ 1100。上掛けの材質もここで作る。どちらも拾う源と選択の走査に入れない。
- 消す契機: 当たりが解けた時、ドラッグを始め直した時、簡易物理を切った時(機能設計 §65.8)。
- `shapeRevision(id)`: 載せたとき・補正を替えたときに増やす版。サービスが形の作り直しを判断する。

### 65.14. 区画(`model-physics-panel.ts`)

- 部品 `sv-model-physics-panel`。入力は無く、`ModelPhysicsService`・`CropService`・`I18nService` を読む。`model3d-panel.ts` が区画の最下部に置き、サイトを開いている間はモデルを選んでいなくても出す。見た目は操作パネルの `.op-block` に揃える。
- テスト ID(機能設計 §65.4・§65.9.1): `model-physics`(枠)・`model-physics-toggle`・`model-physics-status`(`data-state` に `indexState`、`data-points` に代表点の数)・`model-physics-rebuild`・`model-physics-cancel`・`model-physics-settings`(折りたたみ。開閉は保存しない)・`model-physics-voxel`・`model-physics-occupancy`・`model-physics-clearance`・`model-physics-step`・`model-physics-grid`・`model-physics-support`・`model-physics-fallback`・`model-physics-slide`・`model-physics-stack`・`model-physics-target-cloud`・`model-physics-target-models`・`model-physics-direction`・`model-physics-outside`。判定の結果は状態に `model-physics-judgement`(`data-kind`・`data-contacts`)で添える。
- 数値の欄は打った都度、受けられる値だけをサービスへ渡し、受けない値では欄の文字を残す(§61.8 と同じ)。v・クリアランス・段差・格子は cm、割合は % で見せ、保存は m と 0〜1。
- 辞書 `modelPhysics` のキー: `title`・`toggle`・`needCrop`・`status.off`・`status.building`(`{percent}`)・`stage.hierarchy`・`stage.points`・`stage.voxel`・`status.ready`(`{count}`・`{v}`)・`unreadable`(`{n}`)・`status.stale`・`status.noCrop`・`rebuild`・`cancel`・`settings`・`voxel`・`occupancy`・`clearance`・`step`・`grid`・`support`・`fallback.boxBottom`・`fallback.floorZ`・`slide`・`stack`・`targetCloud`・`targetModels`・`direction.down`・`outside.stop`・`outside.free`・`judgement.hit`・`judgement.edge`・`judgement.outside`・`failed.hierarchy`・`failed.invalid`・`failed.tooMany`・`failed.memory`。`fallback.*`・`direction.down`・`outside.*`・`targetCloud`・`targetModels` の値は見出しを含む文(例「支持面が無いときの落下先: 箱の底面」)で、見出しだけのキーは持たない。文言の正は機能設計 §65.4・§65.10。ja と en の両方に足す。

### 65.15. 処理の流れ

#### 65.15.1. 配置のクリック

- 置く: 3D 表示のメニューの「3D モデルを追加」「3D モデルライブラリから追加」と、ライブラリのドロップで配置ダイアログを開くとき、`viewport.ts` は当たり(点・源・法線・視線の向き)を手がかりとして要求に添える。「原点を合わせて 3D モデル読込」は手がかりを添えない(落とさない)。ダイアログは置いた行の ID が返ったら、手がかりがあれば `queueDrop` に渡す(位置の欄を変えていれば法線を外して上向きとして扱う)。表示の読み込みが済んで層に載ったら、コントローラが `takeQueued` → `dropAt` → 位置を当てて `#commit` する(未保存の変形になる。機能設計 §65.6.1)。
- 再配置(`#relocateAt`): 移動制限が「垂直のみ」なら落とさず、位置を当てた後に `judge` で当たりだけを示す。それ以外で対象が 1 件なら、再配置の計画(移動制限・基準点・姿勢補正)で xy と姿勢を決めた後、当たりを手がかりにして `dropAt` を `keepXY` で呼び、返った位置を当てて `#commit` する。xy は §13.19 の計画のままで、横向きの面だけ壁に最も近い面がクリアランスだけ離れるまでずらす(§65.10 の 1)。基準点が面で壁に付けたモデルが半分の幅ぶん浮かず、原点が中心に無いモデルもずれないためである。
- `dropAt` が `outside` を返したら位置を変えず、判定なしの上掛けにする。

#### 65.15.2. ドラッグと変形の確定

- `#gizmoBegin`: `active()` で対象が 1 件なら `dragBegin`(高さマップと相手の候補を用意し、p0 = 押した時の位置)。同時変形では呼ばない。
- `#gizmoChanged`: 尺度でなければ、ギズモが外側へ書いた姿勢を to として `dragMove` を呼び、返った位置と四元数を外側へ書き戻して from を更新する。尺度は姿勢を変えずに当たりだけを求める。どちらも返った判定で上掛けと接触点を当てる。
- `#gizmoEnd`: 取り消しなら上掛けと接触点を消して今までどおり押した時へ戻す。確定なら、自由移動・Z の軸だけ・回転・尺度の後は `settle` で落とし直した位置を当て(尺度なら先に形を作り直す)、判定を当ててから `#commit` する。
- 数値の入力・± のボタン・同時変形の後: 位置は変えず、`judge` の結果を上掛けと接触点に当てる。同時変形ではいっしょに動かしたモデル全部(`[drag.id, ...drag.others]`)をそれぞれ塗る。

```mermaid
sequenceDiagram
    participant G as TransformGizmo
    participant C as Model3dController
    participant S as ModelPhysicsService
    participant W as sweep
    participant L as Model3dLayer
    G->>C: onChange(外側の姿勢 = to)
    C->>S: dragMove(id, from, to)
    S->>W: 刻みごとに 落とし直し + 当たり
    W->>W: 当たれば 二分探索 → 壁ずり(接線 → 向きの探索)
    W-->>S: 通れる姿勢・当たり
    S-->>C: 位置・判定
    C->>L: 外側の姿勢を書き戻す・上掛け・接触点
    C->>C: from = 返った姿勢
```

### 65.16. なぜその構造か

- 判定を three に依らない純関数にし、BVH を `ShapePort` で包んだ: 分岐の境界(段差・割合ちょうど・範囲の縁)を WebGL も CAD も無しに解析式の形で試せる。
- 計算をレンダラに置き、構築だけを worker に出した: 読み取り・復号はレンダラにあり(§61.9)、数百 MB の間引きの表だけを表示のスレッドから外す。ドラッグ中の問い合わせは数 ms で、worker の往復のほうが遅い。
- 粗いセルの配列(並べた点と始まりの列)にした: 構築が数え上げの並べ替え 1 回で済み、そのままバイト列にできる。ボクセルの表は 1 項目 36 バイトと重く、箱の中の走査が鍵の総当たりになる。
- キャッシュを main のファイルにした: この機能群はレンダラの IndexedDB・OPFS を永続の置き場に採らない(機能設計 §7.1・§10・§13.1)。削除(§35)と同じ所で消せ、点群の版(§7.3)も main が持つ。
- 当たりの色を上掛けにした: モデルの材質を書き換えると、透過・選択の枠・干渉チェックの隠しの覚えと絡む。
- 壁ずりを当たりの法線による接線への投影にした: サイトの x・y への分解は、軸に平行でない壁で両方とも壁へ近づき進めない。
- サービスが位置を返すだけにし、書き込みをコントローラに残した: 外側の変形を書く口と `#commit`(未保存の印・遠平面の求め直し)を 1 か所に保つ。

### 65.17. 既知の制約

- 置いた直後に落とした位置は、未保存の変形として残る(配置の記録はダイアログの位置で先に保存される)。保存の操作で確定する。
- 同時変形の間は止めず、落とし直さない(当たりの表示だけ)。
- モデルの形の構築は表示のスレッドで行うので、三角形の多い CAD では入れた時・読み込みの直後・尺度を変えた後に一瞬止まる。worker での構築は後の拡張とする。
- 刻みの間の通り抜けは中点の確かめ(§65.11 の `crossed`)で防ぐが、代表点の間がクリアランスの 2 倍より空いた粗い壁(v が大きい・点の少ない壁)は、代表点の隙間を通り抜けうる(機能設計 §65.13)。
- `stepHeight` より低い物はドラッグで乗り越える(§65.11)。避けたいときは段差の高さを下げる。
- 点群の版が求まっていないデータセットを含むサイトでは、キャッシュを使わずに毎回作る。
- ポインタを細かく動かすと、凹みにはまった状態は残りの移動が `PHYSICS_SLIDE_MIN_ADVANCE_M` を超えるまで止まり、1.25 cm 刻みのカクつきに見えうる。
- 内角(2 枚の壁の角)へ押し込むと、接線は一方の壁に当たり、探索の向きもどちらかの壁へ近づくので、角で止まる(`stopped`)。角から抜けるには壁から離れる向きへ動かす。

### 65.18. 対応関係

単体試験の欄は `test-unit/model-physics.yml` の区分。

| 機能設計 | 本章 | 単体試験 |
|---|---|---|
| §65.1 方式の選択 | §65.16 | — |
| §65.2 構成 | §65.1 | — |
| §65.3 UI イメージ・§65.4 区画の「簡易物理」の節 | §65.12.2・§65.14 | (区画・サービス) |
| §65.5 占有の索引 | §65.3・§65.4・§65.12.3 | (索引・構築) |
| §65.6 落として置く | §65.7・§65.8・§65.10・§65.15.1 | (高さマップ・法線・落とす) |
| §65.7 ドラッグで止まる・滑る | §65.6・§65.9・§65.11・§65.15.2 | (当たり・滑る) |
| §65.8 表示 | §65.2.2・§65.13 | (層) |
| §65.9 設定と保存 | §65.2.1・§65.5・§65.12.4 | (設定・キャッシュ) |
| §65.10 失敗と中止 | §65.4.1・§65.12.1・§65.12.2 | (サービス) |
| §65.11 他の機能との関係 | §65.12.3 | (サービス) |
| §65.13 既知の制約と後の拡張 | §65.17 | — |

### 65.19. 単体試験の分け方

- `shared/model-physics.ts`・`occupancy-index.ts`・`index-build.ts`・`physics-protocol.ts`・`surface-normal.ts`: 値を直接渡す。
- `height-map.ts`・`drop.ts`・`contact.ts`・`sweep.ts`: 偽の `ShapePort`(箱・平面・脚つきの机の解析式)と、手で並べた代表点の索引で試す。
- `index-run.ts`: 偽の読み取りの口と偽の worker の口(§61.11 の `collision-run` と同じ作り)。
- `index-cache.ts`: 本体とバイト列の往復と鍵の組み立てを値で、main の口は偽の bridge で試す。
- `physics-index-store.ts`: 実際の一時フォルダで、鍵の一致・版の不一致・壊れたファイル・置き換え・全体の上限・`removeInstance`・`removeSite` を試す。IPC の口の検証は `ipc.ts` の既存の試験の作りに足す。
- `model-shape.ts`・`model3d-layer.ts` の追加分: WebGL を持たない three の `Scene`(単体試験仕様の `meta.framework` の 6)。
- `model-physics.service.ts`: 偽の箱・場面・層・構築・キャッシュの口で状態と契機を見る。
- 区画: テンプレートの原文と辞書の照合。見た目と一連の流れは E2E(`e2e/model-physics.spec.ts`)で見る。
