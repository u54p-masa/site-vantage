<!-- detailed-design.md のパーツ(§65 3D モデルの簡易物理)。節番号(§)は通し番号。目次: ../detailed-design.md -->

## 65. 3D モデルの簡易物理

機能設計は functional-design.md §65(functional-design/model-physics.md)、要件は REQ-1024〜REQ-1032。物理エンジンを持たず、クロップの箱の中の点群の占有の索引と、モデルごとのメッシュの BVH への静的な問い合わせだけで「落として置く」「当たったら止まる」を行う。単体試験は `test-unit/model-physics.yml`(UT-7000〜UT-7099)の `design_ref` が本章の § を指す。

### 65.1. ファイル構成

置き場 `src/renderer/physics/` を新しく起こす。three を知るのは `model-shape.ts` だけで、他の `physics/` の中身は three も Angular も知らない(位置は `Vec3` と `Float32Array`)。

| ファイル | 区分 | 中身 |
|---|---|---|
| `src/shared/model-physics.ts` | 新規 | 設定の型・既定値・範囲、受け方(patch の検証と読み込みの正規化)、サイトごとの v の行の読み書き、索引のキャッシュの鍵の形と検証(§65.2・§65.5・§65.12.4)。main と renderer で共有する |
| `src/renderer/physics/physics-constants.ts` | 新規 | 内部の値(§65.2.2) |
| `src/renderer/physics/occupancy-index.ts` | 新規 | 占有の索引の形と問い合わせ(箱の中の点の走査・柱の最も高い点)(§65.3) |
| `src/renderer/physics/index-build.ts` | 新規 | worker の中の構築: 範囲で切る・スペースクリアの立体を除く・v で間引く・粗いセルへ並べる(§65.4.2) |
| `src/renderer/physics/physics-protocol.ts`・`physics.worker.ts` | 新規 | worker との受け渡しと 1 通の処理 `handlePhysicsMessage`。入口は処理を呼ぶだけ(mesh の worker と同じ作法) |
| `src/renderer/physics/index-run.ts` | 新規 | 1 回の構築の実行。`FullResReader` を範囲の交わりで走らせ、ノードを worker へ流す(§65.4.1) |
| `src/renderer/physics/index-cache.ts` | 新規 | 索引の本体とバイト列の相互の変換、鍵の組み立て、main の口の呼び出し(§65.5)。置き場を知らない |
| `src/renderer/physics/model-shape.ts` | 新規 | モデルの BVH の構築と、姿勢つきの問い合わせの薄い口 `ShapePort` の実装(§65.6) |
| `src/renderer/physics/height-map.ts` | 新規 | 底面の高さマップとそのキャッシュ(§65.7) |
| `src/renderer/physics/surface-normal.ts` | 新規 | クリックした面の法線の向きの分類(§65.8) |
| `src/renderer/physics/contact.ts` | 新規 | 1 つの姿勢の当たりの判定(点群・モデル・索引の範囲の縁)(§65.9) |
| `src/renderer/physics/drop.ts` | 新規 | 落とす(§65.10) |
| `src/renderer/physics/sweep.ts` | 新規 | ドラッグの 1 回の移動の拘束(刻み・二分探索・壁ずり・落とし直し)(§65.11) |
| `src/renderer/services/model-physics.service.ts` | 新規 | 入切・設定・索引の状態・形の持ち主・判定の結果・契機(§65.12) |
| `src/renderer/view/model3d/physics-marks.ts` | 新規 | 接触点と色の上掛けの three のオブジェクト(§65.13) |
| `src/renderer/view/model3d/model3d-layer.ts` | 変更 | 当たり・判定なしの上掛け、接触点の差し替え、形の版(§65.13) |
| `src/renderer/view/model3d/model3d-controller.ts` | 変更 | ギズモのドラッグ・再配置・置いた直後・変形の確定へ簡易物理を挟む(§65.15)。依存に任意の `physics` を足す(`bim` と同じ形) |
| `src/renderer/services/crop.service.ts` | 変更 | 確定した箱の signal `settled`(§65.12.3) |
| `src/renderer/app/model3d/model-physics-panel.ts` | 新規 | 区画の「簡易物理」の節(§65.14) |
| `src/renderer/app/model3d/model3d-panel.ts` | 変更 | 区画の最下部に節を置く(選んだモデルに依らない節なので操作パネルの宿には置かない) |
| `src/renderer/app/viewport.ts`・`app/model3d/place-dialog.ts` | 変更 | 配置のクリックの当たりを落とす手がかりとして運ぶ(§65.15.1) |
| `test/renderer/physics/physics-fakes.ts` | 新規 | 試験の偽物の共通(偽の `ShapePort`・手で並べた索引・偽の読み取りと worker の口)(§65.19) |
| `src/renderer/services/site.service.ts` | 変更 | `physicsClouds()`: 補助の指紋の元になる、表示しているデータセットの metadata と可視性を返す(§65.5.1) |
| `src/main/site-session.ts` | 変更 | `datasetVersionOf()`: main が鍵に点群の版を足すために引く(§65.5.1) |
| `src/main/safe-log.ts` | 変更 | 索引のキャッシュの読み書きの失敗の事象名 2 つ(§65.5.3) |
| `src/main/physics-index-store.ts` | 新規 | 索引のキャッシュのファイルの読み書き・削除(§65.5)。点群もトークンも見ない |
| `src/main/ipc.ts`・`src/main/main.ts`・`src/preload/**`・`src/shared/bridge-api.ts` | 変更 | 口 `physics:index-get`・`physics:index-put`・`physics:index-delete` と、ストアの生成。インスタンスの削除で `removeInstance` を呼ぶ |
| `src/main/cache/cache-service.ts` | 変更 | サイト・インスタンス単位のキャッシュの削除(§35)で、そのサイトの索引も消す |
| `src/shared/bridge-api.ts`・`src/main/settings-store.ts`・`src/renderer/services/settings.service.ts` | 変更 | 設定のキー `modelPhysics`・`physicsVoxels` と patch のキー `modelPhysics`・`physicsVoxel`(§65.12.4) |
| `src/renderer/mesh/mesh-voxel.ts` | 変更 | `VoxelAccumulator.finish` に点の数の下限を足す(既定 1 で今の呼び手は変わらない) |
| `src/renderer/app.config.ts` | 変更 | サービスと worker の生成、場面・サイト・箱・スペースクリア・設定の変化を渡す effect |
| `src/renderer/i18n/{ja,en}.json` | 変更 | 名前空間 `modelPhysics`(§65.14) |
| `package.json` | 変更 | 依存 `three-mesh-bvh` を `0.9.18` で固定(peer は three 0.159 以上。今の three 0.186.1 を満たす) |
| `vitest.config.ts` | 変更 | 数えない対象に `physics.worker.ts`・`physics-marks.ts` を足す |
| `e2e/model-physics.spec.ts` | 新規 | 正常系の E2E(偽 IVION) |

点は既存の `cloud:read-hierarchy`・`cloud:read-node` で読み、IVION へ新しく問い合わせる口は足さない。

### 65.2. 定数と設定の既定値

#### 65.2.1. 設定(`shared/model-physics.ts`)

既定・範囲・意味の正は機能設計 §65.9.1。読み込みでは範囲の外の値をその項目の既定にし、patch では範囲の外を `invalidArgument` で拒む(区画は範囲の中の値だけを渡す)。

| キー | 既定 | 範囲 | 置き場 |
|---|---|---|---|
| `enabled` | false | 真偽 | 全体 |
| `voxel` | 0.05 m | 0.01〜0.20 m、0.01 m 刻み | サイトごと(`physicsVoxels` の行) |
| `occupancyMin` | 1 | 整数 1〜100 | 全体 |
| `clearance` | 0.02 m | 0〜0.20 m | 全体 |
| `stepHeight` | 0.10 m | 0〜0.50 m | 全体 |
| `bottomSpacing` | 0.05 m | 0.01〜0.20 m | 全体 |
| `supportRatio` | 0.30 | 0.01〜1(画面は 1〜100 %) | 全体 |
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
- 中身: セルの番号順に並べた代表点 `positions`(3 × 点の数の `Float32Array`)と、セルごとの始まり `cellStart`(セルの数 + 1 の `Uint32Array`。セル c の点は `cellStart[c]` から `cellStart[c+1]` の手前まで)。セルの番号は x が最も速く回る。ほかに格子の原点(I)・セルの一辺・nx・ny・nz・o・箱・読めないノードの数を持つ。
- 不変条件: 代表点はどれも範囲の中にあり、入っているスペースクリアの立体のどれの中にも無い。1 つのボクセルに代表点は 1 つで、その点の数が `occupancyMin` 以上のボクセルだけが載る。

#### 65.3.2. 問い合わせ(`occupancy-index.ts`)

- 箱の中の点の走査: I の軸に沿った箱に重なるセルを辿り、点ごとに受け手を呼ぶ。受け手が偽を返したら止める(当たりの判定の早い打ち切り)。
- 柱の最も高い点: xy の矩形と上限 H を受け、その柱の中で z < H の最も高い代表点の z を返す(無ければ null)。z の上から順にセルを辿り、見つかった段で止める。
- 境の比べ: 代表点は単精度なので、走査の箱と柱の矩形・H の境は `Math.fround` で丸めた値と比べる(倍精度の境と比べると、境にちょうど載る点の内外が丸めで揺れる)。

#### 65.3.3. メモリの見積り

索引は 1 点 12 バイトとセルの始まり 4 バイト × セルの数で、点の数は箱の中の表面積 ÷ v²(機能設計 §65.1)。10 m × 10 m × 3 m の部屋で v = 1 cm なら約 400 万点で約 48 MB と、セルの約 2 万個分。構築の途中は間引きの表(1 項目 36 バイト、負荷率 0.9 で倍に広げる)が最も大きく、同じ部屋の v = 1 cm で数百 MB に達する。表が `PHYSICS_VOXEL_TABLE_LIMIT_BYTES` を超えたら `memory`、代表点が `PHYSICS_POINTS_MAX` を超えたら `tooMany` で構築を止める。

### 65.4. 索引の構築

#### 65.4.1. 実行(`index-run.ts`)

- `FullResReader` を、ノードの箱が範囲(有向の箱)と交わるかの `NodeFilter`(§61.4 の `boxFilter` と同じ判定を、角 yaw の箱で行う)で作る。表示の写し(`retained`)は使わず、共有の予算も持たない(§61.5 と同じ)。可視性で隠した点は読み取りの口のマスクで落ちる。クロップのフロア・奥行きのモードとドールハウスは読み取りに効かないので、その点は索引に入る。範囲はモードによらず矩形の箱(`CropService.settled`)から作る(2026-11-07 までは、廃止した階の切り取りも同じ扱いだった)。
- 受け手 `sink(node)`: ノードの位置・`nodeMin`・データセットの番号を worker へ `node` として送り(位置のバッファは移す)、送った時点で真を返す。
- 読めないノードは §61.5 と同じく点 0 のノードとして流し、数を結果に添える(失敗にしない)。
- 進み具合: 読み取りの進捗(階層の段階は塊の数、点の段階は送った点の数と見積もり)と、`finish` の後の「間引く」の段階を返す。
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
- `handle` は開いているサイトの取り回し番号で、main がインスタンスの ID とサイトの ID を引く(体積の記録の保存 §11.9 と同じ)。バイト列は IPC の `ArrayBuffer` をそのまま渡し、base64 などに替えない。

#### 65.5.3. 置き場(`physics-index-store.ts`)

- `<userData>/model-physics/<インスタンス ID>/<サイトの鍵>.bin`。サイトの鍵は IVION から届くサイト ID のハッシュ(体積の記録 `volume-store.ts` と同じ作り)。インスタンス ID とサイト ID の組ごとに 1 ファイルで、最後に書いた索引だけを持つ。
- パスに入れるインスタンス ID は `volume-store.ts` と同じ検査(英数字と `-` の 1〜64 字)を通したものだけとし、通らなければ読み書きせず、読むときは null・書くときは偽を返す。
- ファイル: 識別の 4 バイト `SVPI`・版・鍵の長さ・鍵の JSON(UTF-8。main が版を足したもの)・4 バイト境界まで詰める・本体。本体の中身(格子の値・`cellStart`・`positions`)の並びは `index-cache.ts` が決め、main は解かない。
- 消す: `removeInstance(instanceId)`(インスタンスの削除)、`removeSite`(キャッシュの削除 §35 のサイト単位。インスタンス単位は `removeInstance`)。書いた後に全体が上限を超えていれば、書いた時刻の古いファイルから消す。上限はストアの生成の引数 `limitBytes`(既定 `PHYSICS_CACHE_LIMIT_BYTES`)で、試験では小さくして渡す。
- 読み書きの失敗は `safeLog` に事象名だけを残し、renderer には null・偽を返す。簡易物理は止めず、知らせない(機能設計 §65.9.2)。

#### 65.5.4. 使う順

- 読む: 簡易物理が入っていて確定した箱があり、メモリに一致する索引が無いときに `index-get` を引く。一致すれば構築しない。「作り直す」は `index-delete` の後に構築する。
- 書く: 構築に成功したら本体をバイト列にして `index-put` を呼ぶ(待たない)。

### 65.6. モデルの形(`model-shape.ts`)

- 構築: 層の `collectRootLocalMeshes(outer, 補助の表示)` で外側の局所(補正の後)の頂点を集め、外側の尺度までを当てて(位置と姿勢は外す)1 つの位置だけの `BufferGeometry` に合わせ、`three-mesh-bvh` の `MeshBVH` を 1 本作る。
- 契機: 簡易物理が入っている間に、層にモデルが載ったとき(読み込みの完了・置いた直後の採用)、補正が替わったとき、尺度が替わったとき(尺度のドラッグを離した時点。ドラッグ中は作り直さない)。層の形の版(§65.13)と尺度を形の鍵にする。簡易物理を入れた時点で載っているモデルの分もまとめて作る。モデルを外したら捨てる。位置と姿勢では作り直さない。
- 姿勢: 問い合わせはどれも位置とクォータニオン(I の座標)を受け、点やレイを形の座標へ逆に移して BVH に問い、結果をまた I へ戻す。尺度は形に入っているので距離はそのまま m で測れる。
- `ShapePort` の問い合わせ: 表面への最短の点(`closestPointToPoint`。上限距離 = クリアランス)、真下へのレイ(積み重ねの支持面。`raycastFirst`)、底面の上向きのレイ(§65.7)、他のモデルとの交差(`intersectsGeometry`。相手の座標への行列を渡す)、I での外接箱。
- 単体試験は `ShapePort` を偽の形(箱や平面の解析式)で差し替え、`drop.ts`・`sweep.ts`・`contact.ts`・`height-map.ts` を three なしで試す。`model-shape.ts` 自身は WebGL を持たない three の `Mesh` で試す。

### 65.7. 底面の高さマップ(`height-map.ts`)

- 形: 今の姿勢と尺度でのモデルの外接箱の xy を `bottomSpacing` の格子に切り、格子の中心ごとに、外接箱の下から上向きのレイを飛ばして最初に当たる高さを、位置からの相対の z で持つ(当たらない格子は足元に入れない)。格子の数が `PHYSICS_FOOTPRINT_CELLS_MAX` を超えるときは間隔を広げる。
- 足元の下面: 足元の格子のうち、最も低い高さから `stepHeight` 以内のもの。脚だけが接地するモデルでは脚の格子になる。
- キャッシュ: モデルごとに 1 つ。鍵は形の鍵・クォータニオン・間隔で、違えば作り直す(回転・尺度・形・`bottomSpacing` で作り直し、移動では作り直さない)。

### 65.8. 法線と面の向き(`surface-normal.ts`)

- 配置のクリックの手がかり(§65.15.1)は当たった点・源(点群かメッシュ)・法線(求まらなければ null)・視線の向きを持つ。
- メッシュの当たりの法線は当たった三角形の法線(カメラの側を向く。§14.6.3)。点群の当たりの法線は、再配置の選択面に合わせると同じ `plane-fit.ts` の `fitPlaneAt`(§14.6.3)で求め、視線の向きと逆を向くように符号を決める。手がかりを作るのは `viewport.ts` と `Model3dController` で、`surface-normal.ts` は受けた法線を分類するだけ。
- 分類: 法線の z が `PHYSICS_FACE_COS` 以上で上向き、−`PHYSICS_FACE_COS` 以下で下向き、他は横向き(xy の成分を単位にした向きを持つ)。法線が null なら上向きと同じに扱う。

### 65.9. 当たりの判定(`contact.ts`)

1 つの姿勢について、当たりの有無・種類(`cloud`・`model`・`edge`)・接触点(近い順に `PHYSICS_CONTACTS_MAX` まで)・当たった相手のモデルの ID を返す。ドラッグの探索では最初の当たりで打ち切り、採った位置の表示のときだけ接触点を集める。

- 範囲の縁: `outside` が `stop` のとき、モデルの I での外接箱の 8 隅のどれかが索引の範囲の外なら `edge`。接触点は持たない。
- 点群(`targets.cloud`): 外接箱をクリアランスだけ広げた箱に重なるセルの代表点について、表面への最短の距離 < クリアランス − 1e-9 なら当たり。内外は見ない(機能設計 §65.1)。接地した位置では底 = 支持 + クリアランス(§65.10)なので支持の点はちょうどクリアランスの距離にあり、1e-9 の余地で単精度の丸めでも当たりにしない。
- モデル(`targets.models`): 相手は、表示中で読み込み済みで、I での外接箱が索引の範囲と交わる他のモデル。動かしているモデルと、同時変形でいっしょに動くモデルは相手にしない。外接箱が重なる相手にだけ `intersectsGeometry` を問う(クリアランスは当てない)。接触点は 2 つの外接箱の重なりの中心とする。
- 判定は縁 → 点群 → モデルの順で、打ち切るときは最初の当たりで返す。

### 65.10. 落とす(`drop.ts`)

入力は手がかり(無ければ今の位置)・面の向き・高さマップ・索引・相手の形・設定・落下先の高さ、出力は位置と、結果の種類(`support`(支持面に接地)・`fallback`(落下先へ)・`outside`(範囲の外なので落とさない)・`unsupported`(`direction` が `down` でない))と、置いた位置の当たり(§65.9。接触点つき)。

落とし直しは「支持の規則」を引数で受ける。ふだんは `ratio`(手順 3・4 の支持に要る割合の規則)で、段差の乗り越え(§65.11)だけが `any` を渡す。`any` は割合を使わず、足元の格子のどれか 1 つでも接する支持のうち最も高いものを採り、下限(呼び手が渡す。p0 の底)より下は探さない。下限までに支持が無ければ乗り越えは失敗とし、`fallback` へ落とさない。

1. 始点: 手がかりの点が索引の範囲の外なら `outside`。上向きの面は xy = 当たった点、H = 当たった点の z + `stepHeight`。下向きの面は xy = 当たった点、H = 当たった点の z − モデルの高さ − クリアランス。横向きの面は、当たった点から横向きの法線の向きへ、モデルのその向きの半分の幅 + クリアランスだけ離した xy、H = 当たった点の z。手がかりの無い落とし直し(ドラッグ・離した時点)は今の xy、H = 今の底 + `stepHeight`。
2. 格子ごとの支持: 足元の格子 1 つ分の矩形(中心 ± 間隔/2)の柱で(幅 0 の柱では離散の代表点に当たらない)、H より下の最も高い代表点(`targets.cloud` のとき。§65.3.2)と、`stack` かつ `targets.models` なら相手のモデルへの真下のレイの当たりの、高いほう。
3. 落差: 支持のある格子のうち「底 − 支持」の最小で下げ、底が支持から v/2 以内に入る格子を接している格子とする。接している格子の数 ÷ 足元の下面の格子の数が `supportRatio` 以上なら、底 = 支持 + クリアランスとなる z にして `support`。
4. 割合が足りなければ、H をそのとき最も高かった支持のすぐ下へ下げて 2 へ戻る(壁の一列・ノイズ・細いダクトを飛ばす)。`PHYSICS_DROP_ITER_MAX` 回で決まらないか、支持のある格子が無ければ `fallback`。
5. 落下先: `fallback` が `boxBottom` なら箱の底面の z、`floorZ` なら site model の階(`DollhouseService.floors`)の、床が H 以下で最も高い階の床(区画のある階は xy が区画の中のものに限る)。階が無ければ箱の底面。底の最も低い格子をその高さに置く。
6. 確かめ: 置いた位置で §65.9 を回す。当たれば `stepHeight` までの範囲を `PHYSICS_BISECT_STEPS` 回の二分で、当たらない最も低い高さへ持ち上げる。持ち上げても当たれば、その位置に置いたまま当たりを返す(天井にぶつかる。赤で示すだけで戻さない)。

### 65.11. 止まる・滑る(`sweep.ts`)

ドラッグの 1 回の移動は、最後に通れた位置 p0 と、ギズモが求めた位置 p1 と、ギズモの軸を受け、通れる位置と当たりを返す。拘束するのは水平の移動(X・Y の軸と XY の面のハンドル)だけで、自由移動・Z の軸だけの移動・回転・尺度は止めずに当たりだけを返す(§65.15.2)。

試す位置 q の可否は次の順で決める(底は高さマップの最も低い格子の高さ)。

1. ふだんの移動: q の xy・p0 の底の高さで §65.9 を回す。当たらなければ §65.10 の落とし直し(規則 `ratio`、H = p0 の底 + `stepHeight`)で z を決めて通す。
2. 段差の乗り越え: 1 で当たれば、q の xy で底を p0 の底 + `stepHeight` に上げて §65.9 を回す。当たらなければ、そこから §65.10 の落とし直し(規則 `any`、下限 = p0 の底)で下げ、落ちた位置で §65.9 が当たらなければ通す。
3. どちらも当たれば q は通れない。

- 壁の身は `stepHeight` より高いので 2 でも当たり、登らない。`stepHeight` より低い段・敷居・ケーブルは 2 で乗り越え、その上に乗る。1 で前の面が段の縁にクリアランスまで近づいた時点で当たりになっても、足元が支持に要る割合だけ段にかかるのを待たずに登れる(要件 AC-1451)。
- 刻み: p0 → p1 を `PHYSICS_SUBSTEP_M` 以下の刻み(数は `PHYSICS_SUBSTEPS_MAX` まで)で順に試し、通れた刻みごとに p0 を進める。p1 だけを試すと、1 回の大きな移動で途中の壁をすり抜けるためである。
- 刻みの間の通り抜け(`crossed`): 点群の壁は厚みが無いので、刻みがクリアランスより長いと、壁を抜けた位置でも表面までの距離がクリアランス以上になり当たりにならない。刻みの両端が通れても、刻みの中点の姿勢で「クリアランス + 刻みの長さの半分」より近い代表点があれば、刻みを半分に割って両方を確かめ直す(割った刻みがクリアランス以下になるまで)。中点の姿勢の底は両端の底の高いほうにし、段を上り下りする刻みで段の縦の面を壁として拾わない。
- 壁ずり(`slide` が真): 通れない刻みに当たったら、残りの移動をサイトの x だけ・y だけに分けて、それぞれ 1〜2 と同じ規則・同じ刻みで試し、遠くまで進めたほうを採る。
- 二分探索: 壁ずりでも進めなければ、最後に通れた位置と通れない刻みの間を `PHYSICS_BISECT_STEPS` 回の二分で詰め、通れる最後の点を採る。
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
- Model3dController への口(`physics` 依存): `active()`、`dragBegin(id, 軸)`・`dragMove(id, p0, p1)`・`dragEnd(id, cancelled)`、`settle(id)`(回転・尺度・Z の軸・自由移動を離した後の落とし直し)、`judge(id)`(数値の入力・± のボタン・同時変形の後に当たりだけを求める)、`dropAt(id, hint)`(再配置と置いた直後)、`queueDrop(id, hint)`・`takeQueued(id)`(置いた直後の待ち。`queueDrop` は手がかりを必ず受け、`takeQueued` は待ちが無ければ null を返す)。どれも位置と判定を計算して返すだけで、層と場面への書き込みはコントローラが行う。

#### 65.12.3. 契機

- 箱: `CropService.settled`(確定した矩形の箱。クロップのモードによらない。取っ手を離した時・サイトの切り替えで替わり(`CropService.reset()` でも替わるが、2026-11-07 に UI から外れて呼び手が無い。除去は別タスク)、ドラッグ中は替わらない)と `CropService.box` を見る。`box` が `settled` と違う間は `stale`(古い箱の索引で判定を続ける)。`settled` が索引の箱と違えば作り直す。`settled` が null になったら索引を捨てて `noCrop`(全体の設定の入切は書き換えない。判定を止める)。箱が戻れば索引を用意し直す。
- サイト: サイトが替わったら構築を止め、索引・形・判定の結果を捨て、新しいサイトの v と箱でキャッシュから用意し直す。
- 点群: 表示しているデータセットの集まりか補助の指紋が替わったら作り直す(版は鍵の照合で main が見る)。
- スペースクリア: 入っている立体の集まりか形が替わったら作り直す(立体のドラッグの間は替わるたびでなく、保存した時点の形で)。
- 場面: 行が消えたらその形と高さマップを捨てる。行の読み込みが `ready` になったら形を作り、`queueDrop` の待ちがあればコントローラが `takeQueued` で受けて落とす。
- 新しい契機が来たら走っている構築を中止して始め直す。作り終えたら新しい索引へ一度に入れ替える。

#### 65.12.4. 設定の保存

- 全体の値は `settings.json` のキー `modelPhysics`(§65.2.1 の v 以外)。patch `modelPhysics` は部分の値で、main の `SettingsStore.patch` と renderer の `mergeSettings` が同じ合わせ方をする。
- v はキー `physicsVoxels` の行 `{instanceId, siteId, voxel}`(`shared/site-rows.ts` の書き方。500 行まで・末尾ほど新しい・インスタンスを消したら同じ書き込みで消す)。patch `physicsVoxel` は 1 組だけを運ぶ。行が無いサイトは既定の 5 cm。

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
- 再配置(`#relocateAt`): 移動制限が「垂直のみ」なら落とさない。それ以外で対象が 1 件なら、再配置の計画(移動制限・基準点・姿勢補正)で xy と姿勢を決めた後、当たりを手がかりにして `dropAt` を呼び、結果の z だけを当てて `#commit` する。xy は §13.19 の計画のままにする(基準点が原点でないモデルが手がかりの点へ飛ばないため)。横向きの面で法線の向きへずらした分は、`dropAt` が落とす前の xy からの差分として返し、それを xy に足す。
- `dropAt` が `outside` を返したら位置を変えず、判定なしの上掛けにする。

#### 65.15.2. ドラッグと変形の確定

- `#gizmoBegin`: `active()` で対象が 1 件なら `dragBegin`(高さマップと相手の候補を用意し、p0 = 押した時の位置)。同時変形では呼ばない。
- `#gizmoChanged`: 水平の移動なら、ギズモが外側へ書いた位置を p1 として `dragMove` を呼び、返った位置を外側へ書き戻して p0 を更新する。自由移動・Z の軸だけ・回転・尺度は位置を変えずに当たりだけを求める。どちらも返った判定で上掛けと接触点を当てる。
- `#gizmoEnd`: 取り消しなら上掛けと接触点を消して今までどおり押した時へ戻す。確定なら、自由移動・Z の軸だけ・回転・尺度の後は `settle` で落とし直した位置を当て(尺度なら先に形を作り直す)、判定を当ててから `#commit` する。
- 数値の入力・± のボタン・同時変形の後: 位置は変えず、コントローラが `judge` の結果を上掛けと接触点に当てる。

```mermaid
sequenceDiagram
    participant G as TransformGizmo
    participant C as Model3dController
    participant S as ModelPhysicsService
    participant W as sweep
    participant L as Model3dLayer
    G->>C: onChange(外側の位置 = p1)
    C->>S: dragMove(id, p0, p1)
    S->>W: 刻みごとに 落とし直し + 当たり
    W->>W: 当たれば 二分探索 → 壁ずり(x だけ / y だけ)
    W-->>S: 通れる位置・当たり
    S-->>C: 位置・判定
    C->>L: 外側の位置を書き戻す・上掛け・接触点
    C->>C: p0 = 返った位置
```

### 65.16. なぜその構造か

- 判定を three に依らない純関数にし、BVH を `ShapePort` で包んだ: 落とす・滑るの分岐は多く、WebGL も実際の CAD も無しに解析式の形で境界(段差の高さちょうど・割合ちょうど・範囲の縁)を試せる。three-mesh-bvh の版を替えても包みの 1 ファイルで済む。
- 計算をレンダラに置き、構築だけを worker に出した: 全解像度の読み取り・階層・復号はレンダラにある(§61.9 と同じ理由)。間引きの表は数百 MB に達するので表示のスレッドから外す。ドラッグ中の問い合わせは 1 回が数 ms で、worker との往復の遅れのほうが大きい。
- 索引をサイトの軸に揃えた: 重力がサイトの z なので、柱の問い合わせと高さマップがそのまま軸に沿う。箱の yaw の分の無駄なセルは外接箱の分だけで、点は範囲で切るので増えない。
- 粗いセルの配列(並べた点と始まりの列)にした: 構築が数え上げの並べ替え 1 回で済み、そのままバイト列にできる。ボクセルの表をそのまま索引にしなかったのは、1 項目 36 バイトで 3 倍重く、箱の中の点の走査が鍵の総当たりになるためである。
- 索引の範囲の幅をクリアランスの上限に固定した: クリアランスは調整の頻度が高く、変えるたびに作り直すと数秒待たせる。
- キャッシュを main のファイルにした: この機能群はレンダラの IndexedDB・OPFS を永続の置き場に採らない(機能設計 §7.1・§10・§13.1)。インスタンスの削除・キャッシュの削除(§35)と同じ所で消せ、点群の版(§7.3)を持つのも main である。索引は数十 MB のバイナリで `settings.json`(箱の行の置き場)には入らない。
- 版の照合を main に任せた: 版は `dataset:open` のときに main が求めて持っており、renderer へ出す口を足さずに済む。renderer の補助の指紋は、版が同じまま表示の写しの条件が変わった場合の保険で、IVION へ問い合わせない。
- 当たりを表面までの距離にした: CAD 由来の開いたメッシュで内外を決められない(機能設計 §65.1)。
- BVH に尺度まで当てた: 軸ごとに違う尺度でも表面までの距離を m のまま正しく測れる。尺度を変えるのは離した時だけなので、作り直しの回数は少ない。
- 接地の高さを支持 + クリアランスにした: 置いた直後に支持の点が当たりにならず、床の帯を除く特別扱いが要らない。
- 当たりの色を上掛けにした: モデルの材質を書き換えると、透過・選択の枠・干渉チェックの隠しの覚えと絡む。
- サービスが位置を返すだけにし、書き込みをコントローラに残した: 外側の変形を書く口と `#commit`(未保存の印・遠平面の求め直し)を 1 か所に保つ。

### 65.17. 既知の制約

- 置いた直後に落とした位置は、未保存の変形として残る(配置の記録はダイアログの位置で先に保存される)。保存の操作で確定する。
- 同時変形の間は止めず、落とし直さない(当たりの表示だけ)。
- モデルの形の構築は表示のスレッドで行うので、三角形の多い CAD では入れた時・読み込みの直後・尺度を変えた後に一瞬止まる。worker での構築(three-mesh-bvh の worker の生成)は後の拡張とする。
- 刻みの間の通り抜けは中点の確かめ(§65.11 の `crossed`)で防ぐが、代表点の間がクリアランスの 2 倍より空いた粗い壁(v が大きい・点の少ない壁)は、代表点の隙間を通り抜けうる(機能設計 §65.13)。
- `stepHeight` より低い物(段・敷居・ケーブル・低い家具)はドラッグで乗り越え、その上に乗る。避けたい低い物があるときは段差の高さを下げる。
- 点群の版が求まっていないデータセットを含むサイトでは、キャッシュを使わずに毎回作る。
- 落とす向き `up`・`face` は口だけで、`unsupported` を返す。

### 65.18. 対応関係

| 機能設計 | 本章 | 単体試験 |
|---|---|---|
| §65.1 方式の選択 | §65.16 | — |
| §65.2 構成 | §65.1 | — |
| §65.3 UI イメージ・§65.4 区画の「簡易物理」の節 | §65.12.2・§65.14 | test-unit/model-physics.yml(区画・サービス) |
| §65.5 占有の索引 | §65.3・§65.4・§65.12.3 | test-unit/model-physics.yml(索引・構築) |
| §65.6 落として置く | §65.7・§65.8・§65.10・§65.15.1 | test-unit/model-physics.yml(高さマップ・法線・落とす) |
| §65.7 ドラッグで止まる・滑る | §65.6・§65.9・§65.11・§65.15.2 | test-unit/model-physics.yml(当たり・滑る) |
| §65.8 表示 | §65.2.2・§65.13 | test-unit/model-physics.yml(層) |
| §65.9 設定と保存 | §65.2.1・§65.5・§65.12.4 | test-unit/model-physics.yml(設定・キャッシュ) |
| §65.10 失敗と中止 | §65.4.1・§65.12.1・§65.12.2 | test-unit/model-physics.yml(サービス) |
| §65.11 他の機能との関係 | §65.12.3 | test-unit/model-physics.yml(サービス) |
| §65.12 対応関係 | 本節 | — |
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
