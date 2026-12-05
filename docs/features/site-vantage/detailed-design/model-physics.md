<!-- detailed-design.md のパーツ(§65 3D モデルの簡易物理。§65.3〜§65.5 の占有の索引は model-physics-index.md、§65.14〜§65.15 の区画と処理の流れは model-physics-ui.md、§65.20〜§65.23 の接地は model-physics-ground.md)。節番号(§)は通し番号。目次: ../detailed-design.md -->

## 65. 3D モデルの簡易物理

機能設計は functional-design.md §65(functional-design/model-physics.md)、要件は REQ-1024〜REQ-1032。物理エンジンを持たず、クロップの箱の中の点群の占有の索引と、モデルごとのメッシュの BVH への静的な問い合わせだけで「落として置く」「当たったら止まる」を行う。索引の形・構築・キャッシュ(§65.3〜§65.5)は [model-physics-index.md](model-physics-index.md)、区画と処理の流れ(§65.14〜§65.15)は [model-physics-ui.md](model-physics-ui.md)、接地の除外範囲・当たりが残る水平の移動・接地の控え(§65.20〜§65.23)は [model-physics-ground.md](model-physics-ground.md) に置く。単体試験は `test-unit/model-physics.yml`・`model-physics-2.yml`(UT-7000〜UT-7099)の `design_ref` が本章の § を指す。

### 65.1. ファイル構成

置き場 `src/renderer/physics/` を新しく起こす。three を知るのは `model-shape.ts` だけで、他の `physics/` の中身は three も Angular も知らない(位置は `Vec3` と `Float32Array`)。

| ファイル | 区分 | 中身 |
|---|---|---|
| `src/shared/model-physics.ts` | 新規 | 設定の型・既定値・範囲・受け方、サイトごとの v と索引の方式の行、キャッシュの鍵の形と検証、`PHYSICS_INDEX_FORMAT`(§65.2・§65.5・§65.12.4)。main と renderer で共有する |
| `src/renderer/physics/physics-constants.ts` | 新規 | 内部の値(§65.2.2) |
| `src/renderer/physics/occupancy-index.ts` | 新規 | 占有の索引の形と問い合わせ(§65.3) |
| `src/renderer/physics/index-build.ts` | 新規 | worker の中の構築(§65.4.2) |
| `src/renderer/physics/physics-protocol.ts`・`physics.worker.ts` | 新規 | worker との受け渡しと 1 通の処理 `handlePhysicsMessage` |
| `src/renderer/physics/index-run.ts` | 新規 | 1 回の構築の実行(§65.4.1) |
| `src/renderer/physics/index-cache.ts` | 新規 | 索引とバイト列の変換・鍵・main の口の呼び出し(§65.5)。置き場を知らない |
| `src/renderer/physics/overlap-key.ts` | 新規 | 鍵の重なりの整理の要約 `overlapKeyBytes`・`overlapKeyDigest`(§65.5.1) |
| `src/renderer/physics/model-shape.ts` | 新規 | `ShapePort` の BVH による実装(§65.6) |
| `src/renderer/physics/height-map.ts` | 新規 | 底面の高さマップとそのキャッシュ(§65.7) |
| `src/renderer/physics/surface-normal.ts` | 新規 | クリックした面の法線の向きの分類(§65.8) |
| `src/renderer/physics/contact.ts` | 新規 | 1 つの姿勢の当たりの判定(点群・モデル・索引の範囲の縁)と接地の除外範囲(§65.9・§65.20) |
| `src/renderer/physics/drop.ts` | 新規 | 落とす(§65.10・§65.20) |
| `src/renderer/physics/sweep.ts` | 新規 | ドラッグの 1 回の移動の拘束(§65.11・§65.20・§65.21) |
| `src/renderer/services/model-physics.service.ts` | 新規 | 入切・設定・索引の状態・形の持ち主・判定の結果・契機・接地の控え(§65.12・§65.22) |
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
| `src/main/ipc.ts`・`src/main/main.ts`・`src/preload/**`・`src/shared/bridge-api.ts` | 変更 | 塊で読み書きする口 `physics:index-*` 6 つ(§65.5.2)と、ストアの生成。インスタンスの削除で `removeInstance`、サイトを閉じる・終了で書きかけの破棄を呼ぶ |
| `src/main/cache/cache-service.ts` | 変更 | キャッシュの削除(§35)で索引も消す |
| `src/shared/bridge-api.ts`・`src/main/settings-store.ts`・`src/renderer/services/settings.service.ts` | 変更 | 設定のキー `modelPhysics`・`physicsVoxels` と patch のキー `modelPhysics`・`physicsVoxel`(§65.12.4) |
| `src/renderer/mesh/mesh-voxel.ts` | 変更 | `VoxelAccumulator.finish` に点の数の下限を足す(既定 1) |
| `src/renderer/app.config.ts` | 変更 | サービスと worker の生成、変化を渡す effect |
| `src/renderer/i18n/{ja,en}.json` | 変更 | 名前空間 `modelPhysics`(§65.14) |
| `package.json` | 変更 | 依存 `three-mesh-bvh` を `0.9.18` で固定 |
| `vitest.config.ts` | 変更 | 数えない対象に `physics.worker.ts`・`physics-marks.ts` |
| `src/shared/test-probe.ts`・`src/renderer/app/viewport.ts` | 変更 | 試験の口 `physics()` に索引の方式と数 `index`、タイルの一辺と塊の大きさを替える `physicsTuning`(§65.14) |
| `e2e/model-physics.spec.ts` | 新規 | 正常系の E2E(偽 IVION) |

点は既存の `cloud:read-hierarchy`・`cloud:read-node` で読み、IVION へ新しく問い合わせる口は足さない。

### 65.2. 定数と設定の既定値

#### 65.2.1. 設定(`shared/model-physics.ts`)

既定・範囲・意味の正は機能設計 §65.9.1。読み込みでは範囲の外の値をその項目の既定にし、patch では範囲の外を `invalidArgument` で拒む(区画は範囲の中の値だけを渡す)。

| キー | 既定 | 範囲 | 置き場 |
|---|---|---|---|
| `enabled` | false | 真偽 | 全体 |
| `voxel` | 0.01 m | 0.01〜0.20 m、0.01 m 刻み | サイトごと(`physicsVoxels` の行) |
| `mode` | `points` | `points`(代表点)・`bitmap`(ビットマップ) | サイトごと(`physicsVoxels` の行) |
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
- `mode` は v と同じ行 `PhysicsVoxelRow` の任意の項目 `mode?`。読み込みで無い・不正な値は `points` にし(行そのものは v で採る)、patch `physicsVoxel` は v と方式を 1 つの行で運び、不正な方式は `invalidArgument` で拒む(無ければ `points`)。箱の大きさで選ぶ値なので v と同じ扱いにする。

#### 65.2.2. 内部の値(`physics-constants.ts`)

| 名前 | 値 | 意味 |
|---|---|---|
| `PHYSICS_INDEX_MARGIN_M` | 0.2 | 索引の範囲を箱の各面から外へ広げる幅。`clearance` の上限と同じにして、クリアランスを変えても作り直さない |
| `PHYSICS_CELL_M` | 0.25 | 粗いセルの一辺(`bitmap` はこれ以上の最小の v の整数倍。§65.3.1) |
| `PHYSICS_CELLS_MAX` | 2²⁴ | セルの数の上限。超えるときはセルの一辺を倍にしていく |
| `PHYSICS_POINTS_MAX` | 4,194,304 | 代表点の数の上限(メッシュ化の間引きと同じ。超えたら `tooMany`) |
| `PHYSICS_VOXEL_TABLE_LIMIT_BYTES` | 1 GiB | 構築の途中の表の上限。`points` は間引きの表、`bitmap` は数えの配列の合計(超えたら `memory`) |
| `PHYSICS_BISECT_STEPS` | 8 | 二分探索の回数 |
| `PHYSICS_SUBSTEP_M` | 0.05 | 1 回の移動を刻む長さの上限 |
| `PHYSICS_SUBSTEPS_MAX` | 64 | 刻みの数の上限(超える移動は刻みを長くする) |
| `PHYSICS_SLIDE_MIN_ADVANCE_M` | `PHYSICS_SUBSTEP_M` / 4 | 壁ずりの接線の線分が「ほとんど進めない」とみなす進んだ距離の閾(§65.11) |
| `PHYSICS_SLIDE_PUSH_DIVS` | 4 | 壁ずりの接線の押し出しの段数 |
| `PHYSICS_SLIDE_LINE_RATIO_MAX` | 0.25 | 壁ずりで点を直線とみなす固有値の比の上限 |
| `PHYSICS_SLIDE_PROBE_STEP_DEG` | 15 | 壁ずりの向きの探索の角の刻み(°) |
| `PHYSICS_SLIDE_PROBE_MAX_DEG` | 90 | 壁ずりの向きの探索の範囲(±°。この角は含めない) |
| `PHYSICS_TOWARDS_CENTROID_MIN_M` | 0.001 | 当たりが残る水平の移動で相手の側の向きを無しとする、点の重心と外接箱の中心の近さ(§65.21) |
| `PHYSICS_SUPPORT_MIN_COLUMNS` | 3 | 支持に要る柱の数の下限(§65.10。足元の下面の柱がこれより少なければその数)。支持面の走査は回数の上限を持たない |
| `PHYSICS_FOOTPRINT_CELLS_MAX` | 4096 | 高さマップの格子の数の上限。超えるときはそのモデルだけ間隔を広げる |
| `PHYSICS_FACE_COS` | 0.7 | 法線の z がこれ以上で上向き、−これ以下で下向き、他は横向き |
| `PHYSICS_CONTACTS_MAX` | 64 | 示す接触点の数の上限(近い順) |
| `PHYSICS_HIT_COLOR`・`PHYSICS_HIT_OPACITY` | `#ff0000`・0.35 | 当たっているモデルの上掛け |
| `PHYSICS_OUTSIDE_COLOR`・`PHYSICS_OUTSIDE_OPACITY` | `#e0e0e0`・0.35 | 判定なしのモデルの上掛け |
| `PHYSICS_CONTACT_COLOR`・`PHYSICS_CONTACT_SIZE_PX` | `#ff8c00`・6 | 接触点(§61.7 の赤い点と見分ける) |
| `PHYSICS_CACHE_LIMIT_BYTES` | 2 GiB | main のキャッシュの全体の上限の既定(超えたら古く書いたものから消す。置き場は `physics-index-store.ts`。ストアの生成の引数 `limitBytes` で差し替える) |
| `PHYSICS_INDEX_MAX_BYTES` | 1 GiB | 1 つの索引のバイト列の上限(`-put-begin` の `bytes` と置き場の本体で確かめる)。`bitmap` の構築は `bits` + `cellBlock` がこれを超えたら `tooLarge`(置き場は `shared/model-physics.ts`) |
| `PHYSICS_INDEX_CHUNK_BYTES` | 32 MiB | キャッシュを main と受け渡す塊の大きさの既定と、`-read` の `length`・`-put-chunk` の塊が受ける 1 回の長さの上限(置き場は `shared/model-physics.ts`。§65.5.2) |
| `PHYSICS_TILE_M` | 10 | 構築のタイルの一辺の目安(m)。実の一辺は単位(`points` は v、`bitmap` は cell)の整数倍に丸める(§65.4.1) |
| `PHYSICS_INDEX_FORMAT` | 4 | キャッシュの鍵と本体の形式の版(`shared/model-physics.ts`。版 3 以下の控えは読まない。§65.5) |

色と大きさの値の正は機能設計 §65.8。タイルの一辺と塊の大きさは試験の口 `physicsTuning`(§65.14)で差し替える(既定はこの表の値)。

### 65.3. データ(占有の索引)

→ [model-physics-index.md](model-physics-index.md)

### 65.4. 索引の構築

→ [model-physics-index.md](model-physics-index.md)

### 65.5. キャッシュ(`index-cache.ts`・`physics-index-store.ts`)

→ [model-physics-index.md](model-physics-index.md)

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

1 つの姿勢について、当たりの有無・種類(`cloud`・`model`・`edge`)・接触点(近い順に `PHYSICS_CONTACTS_MAX` まで)・当たった相手のモデルの ID を返す。詳しさ `collect` は 3 値。真は接触点・法線まで集め(採った位置の表示)、偽は当たりと最短の距離 `nearest` まで(点群は最後まで走査し、モデルは最初の当たりで返す)、`'hit'` は当たりの有無だけで点群もモデルも最初の当たりで打ち切る(`nearest` は最初に見つけた当たりの距離で、最短とは限らない)。

- 範囲の縁: `outside` が `stop` のとき、モデルの I での外接箱の 8 隅のどれかが索引の範囲の外なら `edge`。接触点は持たない。
- 点群(`targets.cloud`): 外接箱をクリアランスだけ広げた箱を `forEachPointInBox` で走査し、渡された位置ごとの当たりの距離 < クリアランス − 1e-9 なら当たり。内外は見ない(機能設計 §65.1)。代表点から外接箱までの距離が「クリアランス − 丸めの幅の半分(`bitmap` は + h√3)」以上なら形に問わず当たり無しとする(箱までの距離は表面までの下界なので結果は変わらない)。接地した位置では底 = 支持 + クリアランス(§65.10)なので支持の点はちょうどクリアランスの距離にあり、1e-9 の余地で単精度の丸めでも当たりにしない。
- 当たりの距離は受け手の h で分ける(contact は方式を見ない)。h = 0(`points`)は位置 p から表面への最短の距離。h > 0(`bitmap`)は、中心 p から表面への最短の距離を `closestPoint(pose, p, クリアランス + h√3)` で求め、そこから h√3(ボクセルを包む球の半径)を引いた値(負なら 0)とする。ボクセルは球の中にあるので、この値は表面とボクセルの最短の距離を超えない(真の表面より手前で止まり、突き抜けない。§65.17)。問いの上限に h√3 を足すのは、中心から遠くても球がクリアランスの中に入るボクセルを落とさないため。
  - 最近点が三角形の面の中(局所に平らな面)なら、この距離は表面と箱の最短の距離に等しく、ボクセルの中のどの位置への距離以下なので、真の点(ボクセルの中のどこか)より手前で止まる側にだけずれる(最大 v/2。機能設計 §65.13)。
  - 接触点として示す位置・`nearest` に入れる距離・法線に使う位置は、`bitmap` でも中心とその当たりの距離。
- モデル(`targets.models`): 相手は、表示中で読み込み済みで、I での外接箱が索引の範囲と交わる他のモデル。動かしているモデルと、同時変形でいっしょに動くモデルは相手にしない。外接箱が重なる相手にだけ `intersectsGeometry` を問う(クリアランスは当てない)。接触点は 2 つの外接箱の重なりの中心とする。
- 数えない領域 `skip`(任意。`CloudSkip`、軸に沿った領域と任意の深さの帯 `band`): 点群のどの経路(`collect` の各段・`{below}`)でも、中の代表点を数えない。xy は代表点(`bitmap` は中心)、z は支持の高さ(§65.10 の鍵と同じ)で見て、z は下の境を含めず上を含む。縁とモデルには効かない。作り方と渡す判定は §65.20(接地の除外範囲)・§65.21(帯)。
- 判定は縁 → 点群 → モデルの順。縁ならそこで返し、当たりは調べない。
- 最短距離 `nearest`: 当たった代表点(ボクセル)・相手のうち最も近い当たりの距離(モデル同士の交差は 0。`'hit'` は上のとおり)。当たらなければ null。§65.11 の規則 B が使う。
- 当たりの法線 `normal`(壁ずりは §65.11 の当てはめた直線の法線を使う): I の水平(z を 0)の単位ベクトルで、動かしているモデルから当たった相手(壁)へ向く。`collect` が真のときだけ求め、ほかは null。水平の長さが取れない(天井だけに当たった等)ときも null。
  - `edge`: 範囲の有向の箱(`index.box` の yaw、半幅に `index.margin` を足す)の局所座標で、外接箱の隅が出ている側面ごとの外向きの法線を I へ回して平均し、正規化する(`rangeOutwardNormal`)。上下の面だけから出ているときは null。
  - `cloud`: 当たった代表点(`bitmap` は中心)ごとに `closestPoint` の最近点も控え、代表点 − 最近点の水平成分を平均して正規化する。
  - `model` だけ: null(交差の向きを求める口を持たないため。§65.11 の向きの探索に任せる)。点群とモデルの両方に当たれば点群の法線を使う。

### 65.10. 落とす(`drop.ts`)

入力は手がかり(無ければ今の位置)・面の向き・高さマップ・索引・相手の形・設定・落下先の高さ、出力は位置と、結果の種類(`support`(支持面に接地)・`fallback`(落下先へ)・`outside`(範囲の外なので落とさない)・`unsupported`(`direction` が `down` でない))と、置いた位置の当たり(§65.9。接触点つき)と、置いたときの支持 `ground`(§65.20)。

落とし直しは「支持の規則」を引数で受ける。ふだんは `ratio`(手順 4 の要る数の規則)で、段差の乗り越え(§65.11)だけが `any` を渡す。`any` は要る数を使わず、足元のどれか 1 つの柱でも接する支持のうち最も高いもの(全部の柱の鍵の最大。下面の柱かどうかを見ない)を採り、置く高さを下限(呼び手が渡す。p0 の底)で切る。下限までに支持が無ければ乗り越えは失敗とし、`fallback` へ落とさない。支持の上限 `maxSupport`(§65.21)を受ければ、それを超える鍵を支持に選ばない。

1. 始点: 手がかりの点が索引の範囲の外なら `outside`。上向きの面は xy = 当たった点、H = 当たった点の z + `stepHeight`。下向きの面は xy = 当たった点、H = 当たった点の z − モデルの高さ − クリアランス。横向きの面は、横向きの法線 n について xy = 当たった点 + n·(`support(pose, −n)` + クリアランス)(壁に向く面がクリアランスだけ離れる位置)、H = 当たった点の z。手がかりの無い落とし直し(ドラッグ・離した時点)は今の xy、H = 今の底 + `stepHeight`。
   - 今の xy を保つ指定 `keepXY`(再配置。§65.15.1)では H は上と同じで、xy は今のまま。ただし横向きの面は、s = (位置 − 当たった点)·n − `support(pose, −n)` とし、n の向きへ max(0, クリアランス − s) だけずらす。
2. 支持の柱(`supportColumns`): 足元の格子を一辺 max(`bottomSpacing`, v) の重ならない柱に束ねる(高さマップと同じ左下の角から切り、右端・上端は高さマップの端で切る。格子は中心の入る柱へ)。柱の off は束ねた格子の底の最も低いものの、最も低い格子からの高さ。下面の格子を含む柱を下面の柱とする。
3. 鍵(`supportKeys`): 柱の底(H + off)より下の支持だけを、鍵 = 支持の高さ − off と持ち主の柱で控える。
   - 点群: 足元の矩形・柱の底の最大までの箱を `forEachPointInBox` で 1 回だけ走査する。支持の高さは `columnTop`(§65.3.2)と同じく `points` は z、`bitmap` は球の頂。柱は点(`bitmap` は中心)の xy を足元の矩形へ寄せた位置で決める(境の含み方と寄せる量の上限は `supportKeys`)。
   - 積み重ね(`stack` かつ `targets.models`): 柱の中心から柱の底の高さで真下のレイを打ち、柱の底より下の最も高い当たりを鍵にする。相手は §65.9 のモデルの相手で、答えの変わらない相手・柱(外接箱が足元や柱の底に掛からない)には打たない。
4. 決め方(`requiredColumns`・`sweepSupport`): 要る数 = min(下面の柱の数, max(ceil(下面の柱の数 × `supportRatio`), `PHYSICS_SUPPORT_MIN_COLUMNS`))(切り上げが丸めで 1 つ多くならないよう、1 つ少なくても割合を満たすなら下げる)。柱が 0 本なら 1(`settleZ` は呼ばない。mmview2 と同じ)。鍵を高い順に掃き、窓 [k − v/2, k] に鍵を持つ下面の柱(柱ごとに 1 と数える)が要る数以上になる最も高い k を採り、底 = k + クリアランス + `edgeDrop` の z で `support`(割合 = 窓の下面の柱 ÷ 下面の柱)。無ければ `fallback`。`any` は鍵の最大を k とする。
5. 落下先: `fallback` が `boxBottom` なら箱の底面の z、`floorZ` なら site model の階(`DollhouseService.floors`)の、床が H 以下で最も高い階の床(区画のある階は xy が区画の中のものに限る)。階が無ければ箱の底面。底の最も低い格子をその高さに置く。
6. 確かめ: `support` なら採った支持と置いた位置の外接箱で作った接地の除外範囲(`groundSkip`。§65.20)を §65.9 の `skip` に渡す(置いた直後と持ち上げの全部。持ち上げても範囲は動かさない)。置いた位置で §65.9 を回し、当たれば置いた高さから `stepHeight` までを `voxel` の刻みで上へ探し、当たらない最も低い刻みとその 1 つ下の間を `PHYSICS_BISECT_STEPS` 回の二分で詰めて持ち上げる(判定は `'hit'`。高さいっぱいだけでは床の浅い当たりが残る)。どの刻みでも当たれば、その位置に置いたまま当たりを返す(天井にぶつかる。赤で示すだけで戻さない)。

### 65.11. 止まる・滑る(`sweep.ts`)

ドラッグの 1 回の移動は、最後に通れた姿勢 from(位置 p0 と四元数)と、ギズモが求めた姿勢 to(位置 p1 と四元数)と、水平の移動か(X・Y の軸と XY の面のハンドル)を受け、通れる位置・四元数と当たりを返す。

- 当たったまま始まる移動(規則 B。`startContactRule(input, from, ground?, horizontal?)`): from の最短の距離を d0 とし、値 `StartContactRule` を返す(§65.21)。d0 が無ければ当たりの有無、あれば d0 − 1 μm より近い当たりを見つけたときだけ当たり。入力に高さマップは要らない。
- `sweepMove(input, from, to, horizontal, startRule?, ground?)`: `startRule` を渡せば規則 B にそれを使い、from で求め直さない。ドラッグの間はサービスが始めの姿勢で作った規則を渡す(§65.12.2)ので、p0 が進んでも基準は始めの d0。`ground` は from を決めた支持で、戻りの `ground` に採った姿勢の接地を返す(§65.20)。
- 水平でない移動(回転・Z の軸だけ・自由移動): to の姿勢の当たり(`collect` 真)を規則の `worse` で読み、当たれば from を `stopped`、当たらなければ to を `free` で返す。刻み・二分・壁ずり・落とし直しは無い(1 回のポインタ移動の変化は小さい)。尺度は形を離した時にしか作り直さないので、呼び手が渡さず止めない。

水平の移動の試す位置 q の可否は次の順で決める(底は高さマップの最も低い格子の高さ)。

1. ふだんの移動: q の xy・p0 の底の高さ(§65.20 の `horizontalBase`)で §65.9 を回す。当たらなければ §65.10 の落とし直し(規則 `ratio`、H = p0 の底 + `stepHeight`)で z を決めて通す。
2. 段差の乗り越え: 1 で当たれば、q の xy で底を p0 の底 + `stepHeight` に上げて §65.9 を回す。当たらなければ、そこから §65.10 の落とし直し(規則 `any`、下限 = p0 の底)で下げ(「どれか 1 つでも接する」は §65.10 の柱の単位で見る。足元のどの柱の鍵でもよく、下面の柱に限らない)、落ちた位置で §65.9 が当たらなければ通す。
3. どちらも当たれば q は通れない。

- 刻み: p0 → p1 を `PHYSICS_SUBSTEP_M` 以下の刻み(数は `PHYSICS_SUBSTEPS_MAX` まで)で順に試し、通れた刻みごとに p0 を進める。p1 だけを試すと、1 回の大きな移動で途中の壁をすり抜けるためである。
- 刻みの間の通り抜け(`crossed`): 点群の壁は厚みが無いので、刻みがクリアランスより長いと、壁を抜けた位置でも表面までの距離がクリアランス以上になり当たりにならない。刻みの両端が通れても、刻みの中点の姿勢で「クリアランス + 刻みの長さの半分」より近い代表点があれば(`'hit'` で判定)、刻みを半分に割って両方を確かめ直す(割った刻みがクリアランス以下になるまで)。中点の姿勢の底は両端の底の高いほうにし、段を上り下りする刻みで段の縦の面を壁として拾わない。
- 二分探索: 通れない刻みに当たったら、最後に通れた位置と通れない刻みの間を `PHYSICS_BISECT_STEPS` 回の二分で詰め、通れる最後の点(止めた位置 s)を採る。壁ずりの各線分も同じく詰める。
- 壁ずり(`slide` が真で、規則の `embedded` が偽): s から残りの移動 d = p1 − s(水平)を、壁に沿う向きへ曲げて 1〜2 と同じ規則・同じ刻みの線分で試す。止めた当たりは通れない刻みの位置で §65.9 を `collect` 真で回したもの。
  - 法線 n: 止めた当たりが点群なら、通れない刻みの位置で半径をクリアランス + v に広げ、モデルの底より上の代表点の当たりを集めて(走査の箱の z の下限を底にし、§65.9 の外接箱の下界も使う)、その xy に当てはめた直線(主成分)の垂線を、止めた当たりの `normal` の側へ向けたもの。点群でない・`normal` が無い・点が直線に並ばない(小さい固有値 ÷ 大きい固有値 > `PHYSICS_SLIDE_LINE_RATIO_MAX`)ときは `normal`。`normal` は最近点の向きなので、箱の角が斜めの壁の離散の点に当たると箱の面の法線になり壁から外れる。
  1. 接線: n が取れて d·n > 0(壁へ押し込む向き)なら d′ = d − (d·n) n について、始点を s から −n へ e = クリアランス × k ÷ `PHYSICS_SLIDE_PUSH_DIVS`(k = 0…`PHYSICS_SLIDE_PUSH_DIVS`。離す途中で当たればそこまで)離してから d′ の 1 本を試し、最後まで通れた最初の候補を採る。無ければ接線の向きへ `PHYSICS_SLIDE_MIN_ADVANCE_M` 以上進んだうち最も進んだものを採る。|d′| が `PHYSICS_SLIDE_MIN_ADVANCE_M` 未満なら k = 0 だけ(真っすぐ押したとき壁から離れない)。d·n ≤ 0 なら投影せず 2 へ進む。
  2. 向きの探索: n が取れない(モデル同士)か 1 で進めなければ、d を ±`PHYSICS_SLIDE_PROBE_STEP_DEG` 刻みで ±`PHYSICS_SLIDE_PROBE_MAX_DEG` の手前まで回した向き(長さ |d| cos θ。±90° は cos θ が 0 で試さない)を近い角から順に試し、進めた候補のうち d の向きへの射影が最大のものを採る。1 本でも `PHYSICS_SUBSTEP_M` 以上進めたら、それより外側の角は試さない。
  3. どれも進めなければ s で `stopped`。
  - 滑ったときの `slid` の当たりは、滑った先で止めた相手か、最後まで通れたなら初めに止めた相手。
- 判定なし: `outside` が `free` で q の外接箱が索引の範囲から出ているときは、落とし直しも判定もせずに q を通し、結果を `outside` にする。範囲へ戻れば判定を戻す。
- 返す当たり: 採った位置での §65.9 の結果(止まったときは止めた相手を接触点つきで)。

### 65.12. 状態のサービス(`model-physics.service.ts`)

#### 65.12.1. 持つもの

| signal | 中身 |
|---|---|
| `settings` | 全体の設定と、開いているサイトの v・`mode` を合わせた値(`SettingsService` の写しから) |
| `indexState` | `off`(未構築)・`noCrop`・`loading`(キャッシュを読む)・`building`・`ready`・`stale`(箱が変わった)・`failed` |
| `progress`・`failure`・`stats` | 構築の段階と進み具合(`IndexRunProgress`。構築中はタイルの `tile: {done, total}` を含む。§65.4.1)・失敗の理由(`hierarchy`・`invalid`・`tooMany`・`tooLarge`・`memory`)・統計(方式・ボクセルの数 `indexCount`・v・読めないノード) |
| `judgement` | 最後の判定の結果(対象のモデル・種類 `hit`・`edge`・`outside`・null・接触点の数) |

- 索引の本体・モデルの形・高さマップ・ドラッグの間の規則 B(§65.11)・接地の控え(§65.22)はサービスの中に持ち、signal にしない(大きく、画面が読まないため)。
- 判定を効かせる条件 `active()`: 簡易物理が入っていて、使える索引を持っていること。`building`(作り直しの間)・`stale`・`failed` でも古い索引があれば古い索引で判定を続ける。`off`・`noCrop`・索引の無い `loading`・`building`・`failed` では効かせない(ふだんの配置と移動になる)。

#### 65.12.2. 口

- `setEnabled(on)`: 入れるときに確定した箱が無ければ入れずに案内を出す(設定は切のまま)。入れたら設定を保存し、キャッシュ → 構築の順に索引を用意し、載っているモデルの形を作る。切ったら索引・形・高さマップ・判定の結果を捨て、層の上掛けと接触点を消す。
- `setSetting(patch)`・`setVoxel(v)`・`setMode(mode)`: 受けた値だけを保存する(v と方式は今の相方といっしょに 1 つの行で)。v・`mode`・`occupancyMin` が替われば索引を作り直す。`bottomSpacing` が替われば高さマップを捨てる。他は索引を作り直さない(クリアランスは索引の範囲の幅の中で効く)。
- `setTuning({tile?, chunk?})`(試験の口 `physicsTuning` だけが呼ぶ。§65.14): タイルの一辺(m)と塊の大きさ(バイト)をサービスの中に持ち、構築では `IndexRunInput.tileM`、キャッシュでは `read`・`write` の塊の大きさとして渡す。
- `rebuild()`: キャッシュを消してから作り直す。重なりの整理の判定を待っている間(§65.5.1)に呼ばれたら、鍵が組めたときに作り直す。`cancel()`: 構築を止め、失敗にはせず、古い索引があれば `stale`、無ければ `off` の表示へ戻す(入のまま)。
- Model3dController への口(`physics` 依存): `active()`、`dragBegin(id, 軸, モード)`・`dragMove(id, from, to)`(位置と四元数の姿勢を受け、通れる位置と四元数(`PhysicsOutcome.quaternion`)を返す)・`dragEnd(id, cancelled)`、`settle(id)`(水平でない移動・尺度を離した後の落とし直し)、`judge(id)`(数値の入力・± のボタン・同時変形の後に当たりだけを求める。`outside` が `free` で範囲の外なら `outside`。`#drop` と同じ)、`dropAt(id, hint)`(再配置と置いた直後)、`queueDrop(id, hint)`・`takeQueued(id)`(置いた直後の待ち。`queueDrop` は手がかりを必ず受け、`takeQueued` は待ちが無ければ null を返す)。どれも位置と判定を計算して返すだけで、層と場面への書き込みはコントローラが行う。
- 規則 B の持ち方: `dragBegin` は移動・回転なら押した時の姿勢と接地の控えで `startContactRule` を 1 回呼び、作った時の索引と設定の値といっしょに `#drag` に持つ。`dragMove` はそれを `startRule` に渡す。始めに作れなかった、または索引・設定の値が替わったときは、その回の from で作り直す。`dragEnd` で捨てる。接地の受け渡しは §65.22。

#### 65.12.3. 契機

- 箱: `CropService.settled`(確定した矩形の箱。クロップのモードによらない。取っ手を離した時・サイトの切り替えで替わり、ドラッグ中は替わらない)と `CropService.box` を見る。`box` が `settled` と違う間は `stale`(古い箱の索引で判定を続ける)。`settled` が索引の箱と違えば作り直す。`settled` が null になったら索引を捨てて `noCrop`(全体の設定の入切は書き換えない。判定を止める)。箱が戻れば索引を用意し直す。
- サイト: サイトが替わったら構築を止め、索引・形・判定の結果を捨て、新しいサイトの v と箱でキャッシュから用意し直す。
- 点群: 表示しているデータセットの集まりか補助の指紋が替わったら作り直す(版は鍵の照合で main が見る)。
- スペースクリア: 入っている立体の集まり・形・基準の点・向きが替わったら作り直す(立体のドラッグの間は替わるたびでなく、保存した時点の形で)。
- 重なりの整理: 入切か判定の表が替わったら、スペースクリアと同じく作り直す(鍵の `overlap` が替わる。中身が同じで世代だけが違う判定では作り直さない。§65.5.1)。`app.config.ts` の `effect` が判定(`CloudOverlapService` が入のときの `judge()`)と `pending` を見る。入で数え終えるまでは作り直さず待つ(§65.5.1)。
- 場面: 行が消えたらその形と高さマップを捨てる。行の読み込みが `ready` になったら形を作り、`queueDrop` の待ちがあればコントローラが `takeQueued` で受けて落とす。
- 新しい契機が来たら走っている構築を中止して始め直す。作り終えたら新しい索引へ一度に入れ替える。

#### 65.12.4. 設定の保存

- 全体の値は `settings.json` のキー `modelPhysics`(§65.2.1 の v 以外)。patch `modelPhysics` は部分の値で、main の `SettingsStore.patch` と renderer の `mergeSettings` が同じ合わせ方をする。
- v と方式はキー `physicsVoxels` の行 `{instanceId, siteId, voxel, mode?}`(`shared/site-rows.ts` の書き方。500 行まで・末尾ほど新しい・インスタンスを消したら同じ書き込みで消す)。patch `physicsVoxel` は 1 組の v と方式を運ぶ。行が無いサイトは既定の 1 cm・`points`、行に方式が無い・不正なら `points`(§65.2.1)。読む口は v の `findPhysicsVoxel` と並べて方式の `findPhysicsMode` を置く。

### 65.13. 層への表示(`model3d-layer.ts`・`physics-marks.ts`)

- `setPhysicsTint(id, tint)`: `hit` は `PHYSICS_HIT_COLOR`、`outside` は `PHYSICS_OUTSIDE_COLOR` の半透明の上掛け、null で外す。上掛けはモデルの中身のメッシュと同じジオメトリを参照する別のメッシュ(共有の材質。`transparent` 真・`depthWrite` 偽・polygon offset)をそのモデルの補助の表示に置き、毎フレーム外側の行列を写す(§14.6.1)。モデルの材質は書き換えないので、選択の枠・透過・エッジと同時に出せる。モデル同士の当たりは相手にも `hit` を当てる。`edge` では上掛けを出さない(当たりではない)。`clear()`・`remove(id)` で外す。
- `setPhysicsContacts(origin, positions)`: 接触点の組を差し替える。null か空なら置かない。組は層の根の直下(`models` の外)に置く(§61.7 の干渉した点の組と同じ扱い)。`physicsContactCount()` は区画の `data-contacts` と単体試験が読む。
- `physics-marks.ts`: 接触点は名前 `sv-model3d-physics-contacts`、`PHYSICS_CONTACT_COLOR`・`PHYSICS_CONTACT_SIZE_PX`、`sizeAttenuation` 偽、`depthTest` 偽、描く順は干渉した点の組と同じ 1100。上掛けの材質もここで作る。どちらも拾う源と選択の走査に入れない。
- 消す契機: 当たりが解けた時、ドラッグを始め直した時、簡易物理を切った時(機能設計 §65.8)。
- `shapeRevision(id)`: 載せたとき・補正を替えたときに増やす版。サービスが形の作り直しを判断する。

### 65.14. 区画(`model-physics-panel.ts`)

→ [model-physics-ui.md](model-physics-ui.md)

### 65.15. 処理の流れ

→ [model-physics-ui.md](model-physics-ui.md)

### 65.16. なぜその構造か

- 判定を three に依らない純関数にし、BVH を `ShapePort` で包んだ: 分岐の境界(段差・割合ちょうど・範囲の縁)を WebGL も CAD も無しに解析式の形で試せる。
- 計算をレンダラに置き、構築だけを worker に出した: 読み取り・復号はレンダラにあり(§61.9)、数百 MB の間引きの表だけを表示のスレッドから外す。ドラッグ中の問い合わせは数 ms で、worker の往復のほうが遅い。
- 粗いセルの配列(並べた点と始まりの列)にした: 構築が数え上げの並べ替え 1 回で済み、そのままバイト列にできる。ボクセルの表は 1 項目 36 バイトと重く、箱の中の走査が鍵の総当たりになる。
- 索引の方式を 2 つ持ち、読む口を 3 つに保った: 代表点は平らな面の上に乗り誤差が小さいが、v = 1 cm では部屋 1 つで上限に近い。ビットマップは位置を持たず格子から復元するので大きな箱を作れる代わりに最大 v/2 ずれる。どちらかに寄せず箱で選べるようにし、ずれは `visit` の h と包む球の半径を引く距離で contact の中に閉じ込めた(drop・sweep は方式を知らない)。
- ビットマップを占有のあるセルだけの密なブロックにした: 面のあるセルだけを持てば空の空間に場所を取らず、セルの中は番号の計算だけで引ける。セルの一辺を v の整数倍にするのは、ボクセルがセルの境をまたがず、セルの番号とボクセルの番号だけで中心が決まるため。
- 構築をタイルに切った: 密なビットマップの数えの配列は箱全体だと 1 B/ボクセルで GB 級になるが、出来上がりの索引はその数十分の一なので、壁は構築の途中にある。タイルごとに数えてビットへ落とせば途中の量はタイル 1 つ分で済む。タイルの境をまたぐノードは読み直す(点を次のタイルへ持ち越す表を持たないため)。
- キャッシュを塊で受け渡す: 1 回の IPC で GB 級の `ArrayBuffer` を写すと main と renderer の両方に一時の写しができる。塊なら一時の量は塊 1 つ分で、上限の検証も塊ごとに閉じる。書きかけは一時のファイルに置き、`-put-end` で名前を替えるので、途中で止まっても前の索引は壊れない。
- 失敗の理由を `tooMany` と `tooLarge` に分けた: 上限の性質(点の数とバイト数)と直し方の案内が違い、文言を方式で切り替える分岐を区画に持たせないため。
- キャッシュを main のファイルにした: この機能群はレンダラの IndexedDB・OPFS を永続の置き場に採らない(機能設計 §7.1・§10・§13.1)。削除(§35)と同じ所で消せ、点群の版(§7.3)も main が持つ。
- 当たりの色を上掛けにした: モデルの材質を書き換えると、透過・選択の枠・干渉チェックの隠しの覚えと絡む。
- 点群の走査を外接箱の下界で切り、ドラッグの判定を `'hit'` にした: 足元の床の点はちょうどクリアランスの距離で当たらないが、全部を形に問うと v 1 cm で 1 回の判定に約 1.1 万回の問い合わせが要り、判定の回数だけ掛かる。最短が要るのは規則 B の始点だけ。
- 支持面の走査を柱の鍵の 1 回の掃きにした: 捨てた案は格子ごとの `columnTop` と H を下げる走査し直し(上限 16 回)で、既定の設定では床のばらつきで上限を超えて落下先へ落ちた。高い順の掃きは上限なしの走査し直しと同じ答えを 1 回で出す。柱を v に束ねるのは細い格子では支持の無い格子で割合が薄まるため、下限 3 柱は割合 1 % では壁の端・ノイズでも満たすため。
- 規則 B をドラッグの始めに 1 回だけ作る: d0 は `collect` 偽で点群を最後まで走査して求めるので、移動のたびに求めるとそれが 1 回の移動の大半を占める。
- 壁ずりを当たりの法線による接線への投影にした: サイトの x・y への分解は、軸に平行でない壁で両方とも壁へ近づき進めない。
- サービスが位置を返すだけにし、書き込みをコントローラに残した: 外側の変形を書く口と `#commit`(未保存の印・遠平面の求め直し)を 1 か所に保つ。

### 65.17. 既知の制約

- `points` のタイルの内外は `VoxelAccumulator` と同じ 0.1 mm に丸めた座標で決め、`tileNodeFilter` の許しは 1e-9 なので、ノードの箱がタイルの外 0.1 mm 以内にあり、その隙間の点が丸めでそのタイルに入る極めてまれな場合に、その点が索引から落ちうる。
- 置いた直後に落とした位置は、未保存の変形として残る(配置の記録はダイアログの位置で先に保存される)。保存の操作で確定する。
- モデルの形の構築は表示のスレッドで行うので、三角形の多い CAD では入れた時・読み込みの直後・尺度を変えた後に一瞬止まる。worker での構築は後の拡張とする。
- 刻みの間の通り抜けは中点の確かめ(§65.11 の `crossed`)で防ぐが、代表点の間がクリアランスの 2 倍より空いた粗い壁(v が大きい・点の少ない壁)は、代表点の隙間を通り抜けうる(機能設計 §65.13)。
- `bitmap` は面の手前に止まり、床では球の頂に置くので真の床から浮く(幅は機能設計 §65.13。クリアランスを下げて相殺でき、自動の補正はしない)。§65.9 の距離はボクセルを包む球で見るので、どの向きでも突き抜ける側にはずれない。
- 下面の柱が `PHYSICS_SUPPORT_MIN_COLUMNS` 未満の細いモデルは、下面の柱の全部が窓に入る支持にしか乗らない。
- 点群の版が求まっていないデータセットを含むサイトでは、キャッシュを使わずに毎回作る。
- 索引はレンダラのメモリに丸ごと持つ(100 m 四方・高さ 3 m・v = 1 cm の `bitmap` で約 800 MB)。キャッシュの全体の上限 2 GiB には 1 GiB 近い索引が 2 つで当たり、古いほうが消える(機能設計 §65.13)。構築は全解像度で読むので、その大きさでは数分〜10 分かかる。モデルの周りだけを常駐させる先読みの窓と、2 段の疎な構造は後の拡張とする。
- ポインタを細かく動かすと、凹みにはまった状態は残りの移動が `PHYSICS_SLIDE_MIN_ADVANCE_M` を超えるまで止まり、1.25 cm 刻みのカクつきに見えうる。
- 内角(2 枚の壁の角)へ押し込むと、接線は一方の壁に当たり、探索の向きもどちらかの壁へ近づくので、角で止まる(`stopped`)。角から抜けるには壁から離れる向きへ動かす。

### 65.18. 対応関係

単体試験の欄は `test-unit/model-physics.yml`・`model-physics-2.yml`・`model-physics-3.yml`・`model-physics-4.yml`・`model-physics-5.yml`・`model-physics-6.yml` の区分(§65.19)。

| 機能設計 | 本章 | 単体試験 |
|---|---|---|
| §65.1 方式の選択 | §65.16 | — |
| §65.2 構成 | §65.1 | — |
| §65.3 UI イメージ・§65.4 区画の「簡易物理」の節(構築中のタイルの段階を含む) | §65.12.2・§65.14 | (区画・サービス・方式の区画・タイルの進み具合と中止・試験の口) |
| §65.5 占有の索引(§65.5.2 の 2 方式・§65.5.3 のタイル単位の流れを含む) | §65.3・§65.4・§65.12.3 | (索引・構築・索引の bitmap・構築の bitmap・タイルの切り方・worker のタイルの経路) |
| §65.6 落として置く(§65.6.4 の柱と要る数・§65.6.5 の接地の除外範囲・§65.6.6 の接地の控え) | §65.2.2・§65.7〜§65.10・§65.15.1・§65.20・§65.22 | (高さマップ・法線・落とす・当たり・接地) |
| §65.7 ドラッグで止まる・滑る(§65.7.1、§65.7.2 の規則の使い回し・当たりが残る水平の移動) | §65.6・§65.9・§65.11・§65.12.2・§65.15.2・§65.20〜§65.22 | (当たり・滑る・当たりの箱化・サービス・接地) |
| §65.8 表示 | §65.2.2・§65.13 | (層) |
| §65.9 設定と保存(§65.9.1 の方式の行・§65.9.2 の鍵と塊の読み書き) | §65.2.1・§65.5・§65.12.4 | (設定・キャッシュ・設定の行の方式・キャッシュの両方式・塊の IPC・置き場の塊) |
| §65.10 失敗と中止(`tooLarge` の 1 GiB を含む) | §65.2.2・§65.4.1・§65.4.2・§65.12.1・§65.12.2 | (サービス・構築の bitmap・タイルの進み具合と中止) |
| §65.11 他の機能との関係 | §65.12.3 | (サービス) |
| §65.13 既知の制約と後の拡張 | §65.17・§65.21 | — |

### 65.19. 単体試験の分け方

- `shared/model-physics.ts`・`occupancy-index.ts`・`index-build.ts`・`physics-protocol.ts`・`surface-normal.ts`: 値を直接渡す。
- `height-map.ts`・`drop.ts`・`contact.ts`・`sweep.ts`: 偽の `ShapePort`(箱・平面・脚つきの机の解析式)と、手で並べた代表点の索引で試す。
- `index-run.ts`: 偽の読み取りの口と偽の worker の口(§61.11 の `collision-run` と同じ作り)。
- `index-cache.ts`: 本体とバイト列の往復と鍵の組み立てを値で、main の口は偽の bridge で試す。
- `physics-index-store.ts`: 実際の一時フォルダで、鍵の一致・版の不一致・壊れたファイル・置き換え・全体の上限・`removeInstance`・`removeSite` を試す。IPC の口の検証は `ipc.ts` の既存の試験の作りに足す。
- `model-shape.ts`・`model3d-layer.ts` の追加分: WebGL を持たない three の `Scene`(単体試験仕様の `meta.framework` の 6)。
- `model-physics.service.ts`: 偽の箱・場面・層・構築・キャッシュの口で状態と契機を見る。
- 区画: テンプレートの原文と辞書の照合。見た目と一連の流れは E2E(`e2e/model-physics.spec.ts`)で見る。
- ドラッグの判定の打ち切りは contact と sweep の既存のケースの下位項目で見る。
- 支持面の走査(`supportColumns`・`requiredColumns`・`supportKeys`・`sweepSupport`)、接地の除外範囲(`judgeContact` の `skip`)、規則 B の使い回し(`startContactRule`・`sweepMove` の `startHits`・サービスの `dragBegin`)は、落とす・当たり・滑る・サービスの既存の作りで試す。柱と鍵の境、要る数の丸めと下限、窓の幅ちょうど、積み重ねの絞りと絞らない答えの一致、除く領域の境、規則を作り直す契機を分岐として持つ(UT-7700〜。`model-physics-5.yml`)。
- 接地の除外範囲(`groundSkip` と §65.20.2 の表の判定ごとの当て方・`horizontalBase`・`Settled.support` と各結果の `ground`)、当たりが残る水平の移動(§65.21 の n_c と向き無し・帯の境・支持の上限・壁ずりしない)、接地の控え(§65.22 の読み・書き・捨てる所)は、帯 UT-7717〜UT-7749(`test-unit/model-physics-6.yml`)に置く。
- 索引の方式の追加分は帯 UT-7061〜UT-7077(`test-unit/model-physics-3.yml`)に置く(索引・構築・キャッシュの `bitmap`、設定の行の方式、当たりの球化、方式の区画)。既存の `points` のケースは期待を変えない。
- タイル単位の構築と塊の読み書きは帯 UT-7078〜UT-7099(`test-unit/model-physics-4.yml`)に置く(タイルの切り方、worker のタイルの経路、進み具合と中止、塊の IPC と検証、置き場の塊、renderer のキャッシュと試験の口 `physicsTuning`)。判定と索引の形のケースは期待を変えない。

