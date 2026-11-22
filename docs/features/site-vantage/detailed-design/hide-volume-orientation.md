<!-- detailed-design.md のパーツ(§62.25 スペースクリアの立体の向き)。節番号(§)は通し番号。§62.1〜§62.14 は hide-volume.md、§62.15〜§62.23 は hide-volume-session.md、§62.24 は hide-volume-fill.md。目次: ../detailed-design.md -->

### 62.25. 立体の向き(基準の点・向き・局所座標の形)

機能設計 §62.15(パーツ hide-volume-orientation.md)と、そこから直した §62.4.1〜§62.4.7・§62.5・§62.6・§62.8・§62.9・§62.13・§62.14。手本は mmview2 の `pc-hide-volume-orientation.ts`・`pc-hide-volume-transform.ts`(`modelOriginOf`・`boxCenterOf`・`rotateVolumeBy`)と pointcloud-hide-volume 詳細設計 §4.21。立体を「基準の点・向き・局所座標の形」で持ち、サイト座標との写像を 1 つのファイルに置いて、除去・ピック・簡易物理の索引・描画・ハンドル・視点の全部をそこへ通す。

#### 62.25.1. 責務の分割

| 置き場 | 持つもの |
|---|---|
| `src/shared/hide-volume-pose.ts`(新規) | 向きの換算・写像・回転の合成・丸めの単位(§62.25.2)。three・DOM・Node に触らない。main の読み替え・renderer・簡易物理の worker が同じ関数を使う |
| `src/shared/hide-volume.ts` | 立体の型の姿勢、版 2 の検証、版の読み分けと版を持たない形の読み替え、面積の重心(§62.25.3) |
| `src/renderer/view/hide-volume.ts`・`cloud-material.ts` | 形の表の写像の列・表の原点・内外の判定・視点の箱(§62.25.4)、枠線の線分の写像(§62.25.6) |
| `src/renderer/view/hide-volume-session.ts` | モデル原点と箱の中心、移動・回転・再配置の変形、局所の箱と基準面、ハンドルの局所の位置(§62.25.5) |
| `src/renderer/view/hide-volume-handles.ts` | 代理の姿勢と three の四元数の受け渡し、視線を局所へ戻したハンドルのドラッグ、再配置の補正の回転の取り出し(§62.25.5・§62.25.6) |
| `src/renderer/view/hide-volume-fill.ts`・`hide-volume-layer.ts` | 局所の面に写像を掛けた塗りと縞の位相(§62.24.3)、鍵の姿勢(§62.24.5) |
| `src/shared/model-physics.ts`・`src/renderer/physics/index-cache.ts` | 索引の鍵の立体の項目と形式の版(§62.25.7) |

- 依存は pose ← `shared/hide-volume.ts` ← view の純関数 ← handles・layer の向き。three への変換(行列 ↔ 四元数)は `hide-volume-handles.ts` だけが持ち、純関数の層は角と行列(行優先の 9 値)で受け渡す。
- 一覧・サービス・区画・プロジェクトエクスプローラーは立体を受け渡すだけで、型の項目が増えるのに追随する。

#### 62.25.2. 向きの換算と写像(`shared/hide-volume-pose.ts`)

- 向きはサイトの X・Y・Z 軸まわりの角(度)の組 `[x, y, z]`。R = Rz(z)・Ry(y)・Rx(x)(固定の軸で X → Y → Z の順に回す。three の Euler の順 `ZYX`)。写像は p = o + R q、q = Rᵀ (p − o)(回転の逆は転置)。
- 姿勢 = 基準の点 `origin`(サイト座標の `[x, y, z]`)と向き `orientationDeg`。立体・描く形・セッションの形・描く項目の型はどれもこの 2 項目を構造で含む(どの経路も姿勢なしでは位置が決まらず、別の引数にすると渡し忘れが型で見つからないため)。

| 関数・定数 | 責務 |
|---|---|
| `HIDE_POSE_ROUND` | 丸めの単位(基準の点 1e-6 m・角 1e-4°。機能設計 §62.15.2) |
| `hideOrientationMatrix` | 角 → R |
| `canonicalHideOrientation` | R → 角。範囲へ寄せて丸める(下の規則) |
| `roundHideOrigin` | 基準の点を丸める |
| `hideLocalMap` | 姿勢 → 局所へ戻す写像の 12 値(行 i ごとに Rᵀ の i 行目の 3 値と基準の点の i 成分)。形の表の写像の列(§62.25.4)と同じ並び |
| `applyHideLocalMap` | 12 値で点を局所へ戻す。基準の点を先に引いてから Rᵀ を掛ける |
| `hideLocalToSite`・`hideSiteToLocal` | 写像の 2 つの向き。後者は `applyHideLocalMap` を通す |
| `hideRayToLocal` | 視線の起点は写像で、向きは Rᵀ だけを掛ける |
| `hideAxisAngleMatrix` | 単位の軸と角(度)→ 回転(右手系。軸の正の側から見て反時計回りが正。0 は単位行列) |
| 3×3 の積・ベクトルへの適用・転置 | 上の関数の部品 |

- `canonicalHideOrientation` の規則(mmview2 `canonicalOrientation` と同じ): Y = atan2(−m₃₁, hypot(m₁₁, m₂₁))(asin より ±90° の近くで桁が残る)。Y を 1e-4° に丸めた値が ±90 なら X = 0・Z = atan2(−m₁₂, m₂₂)(決まるのは X と Z の差か和だけ)、そうでなければ X = atan2(m₃₂, m₃₃)・Z = atan2(m₂₁, m₁₁)。X・Z は 1e-4° に丸めてから (−180, 180] へ寄せてもう一度丸める(−179.99996 → 180。負のゼロを作らない)。
- 不変条件: 丸めた角 a は `canonicalHideOrientation(hideOrientationMatrix(a))` で a に戻る。持つのは角で、行列を持ち回さない(丸めていない行列は保存の値とずれる)。回転を重ねるときは R′ = S R を角へ戻して丸める。

#### 62.25.3. 保存の形と版の読み分け(`shared/hide-volume.ts`)

- `HideVolume` に `version`(リテラル 2)・`origin`・`orientationDeg` を足し、`vertices`・`bottom`・`top` を局所座標の値とする。`version` をメモリの値に持つのは、main が設定の値をそのまま JSON で書くため(持たないと、書いたファイルが版を持たない形として読まれる)。
- 矩形の不変条件: 局所の 4 頂点が局所の軸に沿い(頂点 0 → 1 が +X)、(−幅/2, −奥行/2) の隅から反時計回り。判定 `isHideLocalRect` = `isHideRect` が真で、頂点 0 → 1 の単位ベクトルの y 成分が 1e-6 以下・x 成分が正。
- `hidePolygonCentroid(vertices)`: 面積の重心(面積 0 なら平均)。読み替えとセッションの `shapeCenter` が共有する。

| 関数 | 受けるもの | 中身 |
|---|---|---|
| `parseHideVolume(v)` | 版 2 だけ | 知るキーは `id`・`name`・`version`・`origin`・`orientationDeg`・`shape`・`vertices`・`bottom`・`top`・`enabled`(`hasOnly`)。`version` が 2 で、`origin`・`orientationDeg` が有限の数 3 つの配列。基準の点を `roundHideOrigin`、角を `canonicalHideOrientation(hideOrientationMatrix(角))` で寄せる。`shape` が `'rect'` でも `isHideLocalRect` が偽なら `'polygon'`。ほかの検証(ID・名前・頂点の数・高さ・入切)は局所の値に今のまま当てる |
| `readHideVolume(v)` | 設定のファイルの立体 | 値に `version` のキーがあれば `parseHideVolume`、無ければ `fromLegacyHideVolume` |
| `fromLegacyHideVolume(v)` | 版を持たない形 | 知るキーは版 2 から `version`・`origin`・`orientationDeg` を除いたもの(どちらかを持てば null)。サイト座標のまま今までの検証を通してから、機能設計 §62.8 の表の式で版 2 へ読み替える |

- 読み替えの値: 基準の点 = `roundHideOrigin([cx, cy, bottom])`(矩形は `hideRectFrame` の中心、多角形は `hidePolygonCentroid`)。向きは矩形が `canonicalHideOrientation(hideOrientationMatrix([0, 0, 矩形の角]))`、多角形が `[0, 0, 0]`。局所の形は丸めた基準の点との差で求め、丸めない。矩形の頂点は `hideRectVertices`(中心 − 基準の点の x・y、幅、奥行、0)で作り直す。
- `parseHideVolumePatch`(settings:update)は `parseHideVolume` を使い、版を持たない立体を受けない(renderer はいつも版 2 を送る)。`readHideVolumeRows` は `readHideVolume` を使い、合わない立体を捨てる規則は今のまま。
- 書く時機: main の `settings-store.ts` は読み替えた値をメモリに持ち、`#load` では書かない。設定のどの変更でもファイル全体を書くので、その時点で全部の組の立体が版 2 になる。`SETTINGS_VERSION` は上げない。読み分けは `readHideVolumeRows` の中で閉じるので、`settings-store.ts`・`ipc.ts`・`settings.service.ts` のコードは変えない。

#### 62.25.4. 形の表と判定(`view/hide-volume.ts`・`cloud-material.ts`)

- `HideShape` に姿勢を足し、`vertices`・`bottom`・`top` を局所の値とする(`HideVolume` は構造で当てはまる)。表の幅 `HIDE_TABLE_WIDTH` は頂点の上限 + 5。

| 列 | 中身 |
|---|---|
| 0 〜 頂点の上限 − 1 | 局所の頂点 (x, y, 0, 0) |
| 頂点の上限 | 局所の外接矩形 (minX, minY, maxX, maxY) |
| + 1 | (下, 上, 頂点の数, 0)。局所の Z で、表の原点を引かない |
| + 2 〜 + 4 | `hideLocalMap` の行 i = (Rᵀ の i 行目の 3 値, 基準の点の i 成分 − 表の原点の i 成分)。i = 0, 1, 2。相対は倍精度で引いてから単精度に入れる |

- `hideOrigin(shapes)`: 先頭の上限の立体の、局所の底面と上面の頂点を `hideLocalToSite` で写した点の x・y・z の最小を、それぞれ 1 m に切り下げる。回していない立体では向きを持つ前と同じ値になる。
- シェーダの立体 1 行の判定 `bool svInside(vec3 p, int i)`(`svHidden` と作成・編集中の行が共有する。§62.26.2): 立体ごとに写像の 3 列を読み、d = p − o、q = (r₀・d, r₁・d, r₂・d) を求めてから、今の 3 段(高さ → 外接矩形 → 交差数)を q で見る。回していない立体も同じ式を通す。R p − R o の形(大きな値に掛けてから引く)にしない。
- `shapeContains(shape, p)`: `applyHideLocalMap` で局所へ戻してから同じ 3 段を倍精度で見る。表の原点は引数に取らない(局所の値は原点によらない)。
- `hiddenByShapes(shapes, p)`: 立体の列(配列の同一性)ごとに、写像の 12 値・局所の外接矩形・頂点を前もって求めた形を `WeakMap` に控え、点ごとには三角関数を求めない。呼び手は列を作り直して渡し、同じ配列の中身を書き換えない(`CloudView.hideShapes`・`HideVolumeService.shapes`・簡易物理の `hide` はどれも新しい readonly の列)。ピック(`isPointHiddenFixed`)・断面の走査・簡易物理の索引(`index-build.ts`)は呼び方を変えずに向きが効く。
- `hideVolumeBox(shape)`: 局所の底面と上面の頂点を写した点を包むサイトの軸の箱。`hideViewpoint` は変えない。

#### 62.25.5. 変形(`hide-volume-session.ts`)

- モデル原点 `hideModelOrigin(shape)` = 局所の (cx, cy, 下)、箱の中心 `hideBoxCenter(shape)` = 局所の (cx, cy, (下 + 上) / 2)。(cx, cy) は `shapeCenter`(矩形は 4 頂点の平均、多角形は `hidePolygonCentroid`)。どちらも局所とサイトの値を返す(mmview2 `modelOriginOf`・`boxCenterOf`)。局所で決まるので、回しても形の中の同じ所にある。

| 関数 | 式と丸め |
|---|---|
| `translateHideShape(shape, d, space)` | d は選んだ座標系の軸の成分。成分ごとに 0.001 m に丸め、`'object'` なら R を掛けてサイトの差にし、基準の点に足して 1e-6 m に丸める |
| `rotateHideAbout(shape, axis, deg)` | deg を 0.1° に丸め(0 なら同じ物を返す)、`hideAxisAngleMatrix(axis, deg)` の S で `rotateHideBy` |
| `rotateHideBy(shape, S)` | 回す前の箱の中心 c で o′ = c + S (o − c)、R′ = S R。o′ を丸め、R′ を `canonicalHideOrientation` で角へ戻す。S の角は丸めない |

- どれも局所の形を変えずに形を返し、拒まない(多角形の回転の自己交差と面積の拒否は無い)。
- 欄のボタン: `nudgeMove(s, axis, sign)` は押した軸の成分だけの移動量で `translateHideShape(…, s.space)`(Z も選んだ座標系の Z)。`nudgeRotate(s, axis, sign)` は軸をサイト座標ならサイトの軸、OBJECT 座標なら R の列(局所の軸のサイトでの向き)にして `rotateHideAbout(…, 回転量 × sign)`。
- ギズモ(§62.17.1): 代理の姿勢 `hideProxyPose(shape, mode)` は、位置が移動ではモデル原点・回転では箱の中心のサイト座標、向きが R。three の四元数へは行列から作り、Euler を経由しない(順の取り違えを 1 か所に閉じる)。ドラッグの変化は押した時の形から計算し直し、結果の形の `hideProxyPose` を代理へ書き戻す。
  - 移動: 代理の位置の差を、OBJECT 座標なら押した時の Rᵀ を掛けて局所の軸の成分にし、`translateHideShape` へ渡す。
  - 回転: S = q_now・q_start⁻¹ を軸と角(w ≥ 0 にそろえて 0〜180°)に直し、`rotateHideAbout` へ渡す。`TransformGizmo` は回転を押した時の向きに前から掛けるので、S はどちらの座標系でもサイト座標の回転になる。
- 再配置(§62.17.3): `relocationPlan` へ渡す `RelocationTarget` は、位置がモデル原点、四元数が R、尺度 1、局所の箱 `hideLocalBox`、`axisPoint` (0, 0)。選択肢の `levelHorizontal` はそのまま渡す。使うのは `plan.rotation` だけで、移動量は回した後の形から求め直す。
  - 「水平にする」(垂直移動のみ): `plan.rotation`(relocation.ts の `levelRotation`)を行列にして `rotateHideBy` へ渡す(0.1° に丸めない)。3D モデルと同じ関数なので、局所の Z が真下のときの軸(three の `setFromUnitVectors` が選ぶサイトの Y 軸まわりの 180°)と、回さない閾値 `RELOCATION_ROTATION_EPSILON_RAD` が 3D モデルとそろう。
  - 「選択面に合わせる」(水平移動のみ): `plan.rotation` はサイトの Z 軸まわりなので、その角で `rotateHideAbout([0, 0, 1], 角)`(0.1° に丸める。mmview2 と同じ)。基準面の外向きの法線は `alignRotation` が R を掛けて求める。
  - 回した後の形で `relocationPivotPoint` を求め直し、押した点までの差に `relocationOffset` を当てて `translateHideShape(…, 'site')`。
- 局所の箱 `hideLocalBox(shape)`: モデル原点からの、局所の軸に沿った箱(矩形は ±幅/2・±奥行/2、多角形は頂点 − 重心の外接箱、z は 0〜高さ)。基準面の板 `hidePivotPlate` はこの箱の面の 4 隅を `hideLocalToSite` で写す。再配置の XYZ 軸 `hideRelocationAxes` は位置がモデル原点のサイト座標、向きが R、寸法がこの箱の大きさ。

#### 62.25.6. 描画・ハンドル・視点

- 描画は頂点に写像を掛ける: 枠線の線分(`hideOutlineSegments`)・塗りの面(`hideFillFaces`)・水色の上面・試験の口の点は、局所の頂点を `hideLocalToSite` で倍精度に写してから層の原点を引いて単精度に入れる。層の群の作り(原点に置いた 1 つの群と相対の geometry)は変えない。
- 描く項目 `HideOutlineItem`・`HideOutlineSession` は姿勢を持つ。枠線の鍵(§62.14.6)と塗りの鍵(§62.24.5)に基準の点と向きが入り、回しただけでも作り直す。
- ハンドルの置き場 `placeHideHandles`: 局所の位置(隅・頂点・中点は局所の下と上の面)を写してから `project` で画面へ。取っ手の置き場は写した隅と箱の中心の px から求める(§62.18.2)。
- ハンドルのドラッグ: 視線を `hideRayToLocal` で局所へ戻し、今の幾何の関数を局所の値で呼ぶ。局所では底面と上面が z = 下・上の平面、垂直変形の線が局所 Z に平行な線、回転の軸が局所 Z なので、`rayToFloor`・`dragCorner`・`tryMoveVertex`・`insertVertex`・`closestZOnVertical`(15° の判定を含む)・`hideRotationAngleDeg` と 1000 m の上限は式を変えずに傾いた面と線で働く(写像は剛体なので距離と角は変わらない)。
- 垂直変形の画面の式(機能設計 §62.4.3 の換算。§62.16): 局所 Z の変化 = (押した y − 今の y) × k で、画面の上へ動かすと面が局所 Z の正へ動く(向きによらず同じ符号)。k は押した時点の、視点からつかんだ隅・頂点のサイト座標までの距離での 1 px あたりの m。
- ハンドルの層(§62.19): 円と取っ手はカメラへ向けるので位置だけを写す。基準面の板は写した 4 隅、再配置の XYZ 軸は R を掛ける(`HideAxesView` の Z の角を向きに替える)。
- ギズモ: セッションは `TransformGizmo.axes` を渡さない(3 つのリングと全部の矢印・面)。`space` は矩形・多角形とも OBJECT 座標なら `'local'`。gizmo.ts の `axes` の口は残す(`gizmoProbeHandles` と 3D モデルの試験が持つ)。

#### 62.25.7. 簡易物理の索引の鍵

- 占有の索引の判定は `hiddenByShapes` を通すので、`index-build.ts`・`index-run.ts` は型の追随だけになる(§62.25.4)。
- 鍵の立体の項目 `PhysicsKeyHide`(`shared/model-physics.ts`)に `origin`・`orientationDeg` を足し(頂点・下・上は局所)、`parsePhysicsIndexKey` の知るキーと `physicsIndexKey`(`index-cache.ts`)の写しに足す。基準の点か向きだけを変えても鍵が合わずに作り直す(機能設計 §62.13)。
- 形式の版 `PHYSICS_INDEX_FORMAT` を 3 に上げる。版 2 以下で書いた控えは鍵の版が合わずに「無い」となり、1 回作り直して置き換える。鍵と版の扱いの正は簡易物理の詳細設計 §65.5.1 で、鍵の項目と版の値はこの節に合わせる。

#### 62.25.8. 方式の選択

| 論点 | 採る方式 | 理由 | 採らない方式 |
|---|---|---|---|
| 写像の置き場 | shared の 1 ファイル | main の版の読み替え・renderer の描画と判定・簡易物理の worker が同じ式と丸めを使う | renderer の view に置く(main の読み替えが別の式を持つことになる) |
| 描画への向きの掛け方 | 純関数で頂点を写し、層の原点からの相対に入れる | 層の群・切り取り・鍵・試験の口の点(サイト座標)の作りを変えずに済む。形が変わると geometry を作り直すのは今と同じ | mmview2 のように立体ごとに姿勢の Group を置く(群の構造と試験の口の点の求め方を作り替える) |
| 判定の前処理 | `hiddenByShapes` が列ごとに `WeakMap` へ控える | ピック・断面・索引の口を変えずに、点ごとの三角関数を避ける | 呼び手ごとに前処理した判定器を持たせる(他機能の 3 か所の口を変える) |
| 「水平にする」の回転 | relocation.ts の `levelRotation`(3D モデルと同じ関数) | 真下の扱いと閾値が 3D モデルとずれない | 向きの純関数に別に持つ(mmview2 の方式。閾値と真下の判定が 3D モデルと別になる) |
| 版の持ち方 | `version: 2` を立体の値に持つ | 設定の値をそのまま書くだけで版 2 になる | 書く時に版を足す(書く口が増え、renderer の写しと main の値の形が食い違う) |
| 縞の位相 | 局所の x・y に、基準の点の x・y と `hideStripeAnchor` の差を足す(§62.24.3) | 回していない立体はサイトの格子にそろって向きを持つ前と同じに見え、回した立体は局所に貼り付く | 局所の値をそのまま UV にする(回していない立体どうしの縞が立体ごとにずれる) |

#### 62.25.9. 境界と既知の制約

- Y の角が ±90° では X を 0 にして Z へまとめるので、その付近を回すと角の X と Z が飛ぶ(向きそのものは連続)。
- シェーダは高さの足切りの前に読む画素が 1 から 4 に増える。上限(立体 64・頂点 64)で滑らかさを保てないと分かったら、写した 8 隅を包むサイトの軸の箱の 2 列を足して写像の前に足切りする(判定の結果は変わらない)。
- 単精度の境界: 局所へ戻す引き算の順が変わるので、境界から単精度の誤差の内の点は、回していない立体でも描く・描かないが入れ替わりうる。
- 版 2 を知らない古いアプリで設定を書くと版 2 の立体が消える(機能設計 §62.12)。

#### 62.25.10. 対応関係と単体試験の帯

単体試験は UT-8630〜UT-8649 の帯に置く(置き場のファイルは単体試験仕様で決める)。

| 帯 | 機能設計 | 詳細設計 | 対象 | 試し方 |
|---|---|---|---|---|
| UT-8630〜UT-8633 | §62.15.1・§62.15.2 | §62.25.2 | 角 ↔ 行列の往復(±90°・−180°・負のゼロ)、写像の往復、視線の変換、軸と角 | 純関数の値と境界 |
| UT-8634〜UT-8637 | §62.8 | §62.25.3 | 版 2 の検証と丸め、版を持たない矩形・多角形の読み替え、版の食い違い(版が 2 以外・姿勢の欠け・版なしの姿勢)、局所の矩形の判定 | 値を直接渡す |
| UT-8638〜UT-8641 | §62.5・§62.6・§62.13 | §62.25.4・§62.25.7 | 写像の列、表の原点、傾けた形の内外とシェーダの式の一致、`hiddenByShapes` の控え、視点の箱、索引の鍵の項目と版 | 純関数と原文の照合 |
| UT-8642〜UT-8645 | §62.15.3・§62.4.5・§62.4.6 | §62.25.5 | 軸ごとの移動の丸め、箱の中心のまわりの回転、ギズモの回転の取り出しと書き戻し、水平にする(Z まわりの向きが残る・真下)、選択面に合わせる、局所の箱と基準面 | 純関数、実物のギズモと代理 |
| UT-8881〜UT-8886 | §62.15.5・§62.4.1・§62.4.2 | §62.25.11・§62.18・§62.22 | 置く向きの判定と境目、3 つの置き方の基準の点・向き・局所の形、法線の正規化、置く口と入口の配線(法線の取り方・読む時点) | 純関数の値と境界、spy の fitPlaneAt と拾う口、原文の照合 |
| UT-8646〜UT-8649 | §62.4.2・§62.4.3・§62.9・§62.14 | §62.25.6・§62.20.2・§62.23 | 傾けた形のハンドルの置き場とドラッグ、高さの換算、写像を掛けた線分と面、操作パネルの座標系・回転の 6 つ・水平にする、試験の口の形 | 偽のカメラと拾う口、WebGL なしの Scene、部品の原文 |

#### 62.25.11. 追加で置く向き(`hide-volume-session.ts`)

機能設計 §62.15.5 を実現する。手本は mmview2 の `pc-hide-volume-placement.ts` の `placementOf`。

| 名前 | 中身 |
|---|---|
| `HIDE_PLACEMENT_EPSILON` | 1e-9。|nz| − hypot(nx, ny) がこれより大きいときだけ水平 |
| `HIDE_NORMAL_MIN_LENGTH` | 1e-6。法線の長さがこれ未満は法線なし |
| `hidePlacementNormal(n)` | null・undefined・成分が有限でない・長さが下限未満は null、ほかは長さ 1 にした新しい組(入力を書き換えない) |
| `hidePlacementOf(p, normal?)` | `{ kind, shape }`。kind は `'floor'`・`'ceiling'`・`'wall'`(試験と読みやすさのためだけに返し、状態にも保存にも載せない)。法線なしは床。床・垂直は基準の点 `roundHideOrigin(p)`、天井は `roundHideOrigin([px, py, pz − 1])`(引いてから丸める)。向きは水平が [0, 0, 0]、垂直が [90, 0, γ] で γ = `roundHideAngle(atan2(hx, −hy) の度)`。局所の形はどれも中心 (0, 0) の 2 m × 2 m・下 0・上 1 |
| `roundHideAngle`(`shared/hide-volume-pose.ts`) | X・Z の角の丸め(1e-4° に丸めて (−180, 180] へ寄せ、もう一度丸める)を外へ出したもの |

- 法線の向き(カメラの側か)はそろえない。呼び手が渡す法線は、点群の当てはめ `fitPlane` が光線の始点の側へ、パノラマの面 `panoSurfaceAlong` が撮影位置の側へ向けて返す(mmview2 の入口の `normalTowardCamera` にあたる段は、法線の出どころが持つ)。
- 置く口: `placeRect(s, p, normal?)`・`startCreateSession(name, at, normal?)`・`HideVolumeService.startCreate(at, normal?)`・`HideVolumeService.place(p, normal?)`・`HideSessionInputDeps.place(p, normal)`。法線を省けば床の置き方(法線を持たない呼び手の今までの形)になる。
- 法線の取り方と読む時点は §62.18(置く前のクリック・パノラマの `surfaceClick`)と §62.22(メニュー)。
