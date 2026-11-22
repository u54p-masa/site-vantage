<!-- detailed-design.md のパーツ(§71 2D フロアマップのギズモ)。節番号(§)は通し番号。目次: ../detailed-design.md -->

## 71. 2D フロアマップのギズモ

上位は機能設計 §71(functional-design/map-gizmo.md)。手本は mmview2 の `cad-transform-gizmo.ts` の `fixedFirstQuadrant`(第一象限の固定)と `volume-box-map-input.ts`(地図の入力)で、SiteVantage では three のギズモを使わず、地図の canvas に 2D で描く純関数にした。

### 71.1. ファイル構成

| ファイル | 中身 |
|---|---|
| `src/renderer/view/map-gizmo.ts`(新規) | 対象を知らない地図のギズモ: 定数・置き方・当たり・ドラッグの量・描き方(§71.2) |
| `src/renderer/view/map-hide-volume.ts` | スペースクリアの置き方とドラッグの形(§71.3) |
| `src/renderer/view/model3d/map-model3d.ts`(新規) | 3D モデルの対象・置き方・ドラッグの確定(§71.4) |
| `src/renderer/view/map-measure-edit.ts` | 計測の置き方とドラッグの形(§13.21.2) |
| `src/renderer/app/floor-map.ts` | 描画と入力の配線(§71.5) |
| `src/renderer/services/floor-map.service.ts`・`src/shared/test-probe.ts` | 試験の口 `drawn.gizmos`(§71.5.3) |
| `src/renderer/services/hide-volume.service.ts` | `mapDrag` に `'gizmo'` を足す |

### 71.2. `map-gizmo.ts`

#### 71.2.1. 定数

| 名前 | 値 | 意味 |
|---|---|---|
| `MAP_GIZMO_STYLE.arrowPx` | 72 | 原点から矢印の先まで |
| `headLengthPx`・`headWidthPx` | 14・12 | 矢じり |
| `linePx` | 3 | 矢印の軸と円弧の線 |
| `arcRadiusPx` | `Math.round(72 × MOVE_ROTATE_ARC_RADIUS)` = 49 | 円弧の半径(`MOVE_ROTATE_ARC_RADIUS` は `model3d/gizmo.ts` の 0.68) |
| `arcHeadLengthPx`・`arcHeadWidthPx` | 12・12 | 円弧の真ん中の矢じり |
| `hitPx` | 8 | 当たりの距離 |
| `colors` | x `#ff0000`・y `#00ff00`・rz `#0000ff` | 部品の色 |
| `highlight` | 0.45 | 強調で白へ寄せる割合 |
| `outline`・`outlinePx` | `#333333`・1 | 縁取り |
| `MAP_GIZMO_ARC_SEGMENTS` | 24 | 円弧の折れ線の分け数(点は 25) |
| `MAP_GIZMO_AXIS_MIN` | 0.1 | 上から見た軸の長さの下限 |
| `MAP_GIZMO_SITE_AXES` | x `[1, 0]`・y `[0, 1]` | サイト座標の軸 |

#### 71.2.2. 型

- `MapGizmoPart` = `'x' | 'y' | 'rz'`。
- `MapGizmoSpec { origin, axes: { x, y }, translate, rotate }`: origin はサイト座標の x・y、axes はサイト座標の水平の単位ベクトル(null の軸は矢印を出さない)。
- `MapGizmoLayout { origin, arrows: { part, base, tip }[], arc: { points, mid, tangent } | null }`: どれも canvas の px。tangent は真ん中の点の回転のプラスの向きの画面の単位ベクトル。

#### 71.2.3. 関数

- `mapGizmoAxes(xColumn, yColumn)`: 列の x・y を長さ 1 にしたもの。上から見た長さが `MAP_GIZMO_AXIS_MIN` 未満なら null(ちょうどは残す)。
- `layoutMapGizmo(spec, toScreen)`: 原点 O = toScreen(origin)。向き d の画面の向きは toScreen(origin + d) − O を長さ 1 にしたもの(長さが 1e-9 未満なら見え方が潰れているとして null を返す)。矢印は translate が真のとき、null でない軸ごとに x → y の順で tip = O + 向き × `arrowPx`。円弧は rotate が真のとき、始まりの角 a0(サイト座標で x の軸の atan2、x が null なら y の軸の atan2 − π/2、どちらも null なら 0)から a0 + π/2 までを 24 等分した角 t の (cos t, sin t) の画面の向き × `arcRadiusPx` を O に足した 25 点。mid は t = a0 + π/4 の点、tangent は (−sin t, cos t) の画面の向き。
- `pickMapGizmo(layout, x, y)`: layout が null なら null。円弧(折れ線の各線分への距離の最小)→ 矢印(base–tip の線分への距離)の順に見て、`hitPx` 以内で最も近いもの。同じ距離は先に見たもの。
- `mapGizmoMove(dir, from, to)`: s = (to − from)・dir、[s × dir.x, s × dir.y]。
- `mapGizmoTurnDeg(center, from, to)`: 中心からの向き a = from − c、b = to − c のどちらかの長さが 1e-6 未満なら null。atan2(a × b, a・b) を度にし、−180 は 180 にする。
- `mapGizmoHighlight(hex, t)`・`mapGizmoColor(part, strong)`: 成分ごとに c + (255 − c) × t を丸める。strong なら `highlight` だけ寄せる。
- `drawMapGizmo(ctx, layout, strong)`: 円弧(縁取りの線 → 色の線 → 矢じりの塗りと縁)→ 矢印(x → y の順に、軸は矢じりの付け根まで、矢じりの塗りと縁)の順に描く。強調は strong の部品だけ。

### 71.3. スペースクリア(`map-hide-volume.ts`)

- `mapHideGizmoSpec(session, moveWithRotate)`: セッションか形が無い、モードが move・rotate でなければ null。原点は `hideProxyPose(shape, mode).position` の x・y(移動はモデル原点、回転は箱の中心)。axes は space が `'site'` なら `MAP_GIZMO_SITE_AXES`、`'object'` なら `hideOrientationMatrix(shape.orientationDeg)` の X の列 `(m[0], m[3], m[6])` と Y の列 `(m[1], m[4], m[7])` を `mapGizmoAxes` に通したもの。translate は mode が move、rotate は mode が rotate か moveWithRotate。
- `mapGizmoMovedHide(start, dir, from, to)`: `translateHideShape(start, [mapGizmoMove(dir, from, to), 0], 'site')`。
- `mapGizmoTurnedHide(start, center, from, to)`: 角が null なら null、そうでなければ `rotateHideAbout(start, [0, 0, 1], 角)`(0.1° に丸め、箱の中心のまわり)。

### 71.4. 3D モデル(`model3d/map-model3d.ts`)

- `MapModelGizmoInput`: `rows`・`selectedId`・`mode`・`space`・`busyTargets`・`simultaneous`・`simultaneousRef`・`moveWithRotate`・`measureTool`。
- `mapModelTargets(input)`: 動かせる行 = `transformBlocked` でなく `load === 'ready'`。選んでいる行が無いか動かせなければ空。simultaneous が偽なら [選んでいる行]。真なら [選んでいる行, 他の動かせる行…] から simultaneousRef の行を探し、あれば先頭へ移す(`model3d-ops-panel.ts` の `#targets` と同じ)。
- `mapModelGizmoSpec(input)`: mode が move・rotate でないか measureTool が真なら null。対象の先頭が無ければ null。原点は先頭の `working.position` の x・y、axes は space が `'site'` ならサイトの軸、`'object'` なら先頭の `working.quaternion` で (1, 0, 0)・(0, 1, 0) を回した列を `mapGizmoAxes` に通したもの。translate・rotate は §71.3 と同じ決め方。
- `MapModelSnapshot { id, position, quaternion, row }`・`mapModelSnapshots(targets)`: 押した時の位置・向きと行そのもの(取り消しで `working` と `dirty` を戻す)。
- `mapMovedModels(snapshots, dir, from, to)`: 各行の position の x・y に `mapGizmoMove` の差を足した `SceneCommit`(z はそのまま)。
- `mapTurnedModels(snapshots, center, from, to)`: 角が null なら null。Z 軸まわりの回転 S で、向き q′ = S q(正規化)、位置は (x, y) を center のまわりに S で回し z はそのまま。

### 71.5. 地図の配線(`floor-map.ts`)

#### 71.5.1. 描画

- 状態: `#gizmos`(最後に描いた `{ target, id, spec, layout }` の列。当たりのために上に描いたものを先に並べる)、`#gizmoDrag`、`#gizmoHover`(`{ target, part }` の signal)。
- `#gizmoSpecs()`: `mapModelGizmoSpec`(入力は `Model3dSceneService` の `rows`・`selectedId`・`mode`・`space`・`busyTargets`・`simultaneousRef`、設定の `model3d.simultaneous`・`model3d.gizmoMoveWithRotate`、measureTool = `MeasureService.tool() !== null || Model3dDrawService.active()`)→ `mapHideGizmoSpec(HideVolumeService.session(), model3d.gizmoMoveWithRotate)` の順に、出すものを並べる。id は 3D モデルが対象の先頭の行、スペースクリアが `session.targetId`。
- `#drawGizmos(ctx, toScreen)`: `#draw` の最後(`drawHideVolume` の後)に呼ぶ。ドラッグ中の対象は spec を押した時の spec に原点だけ今の値を入れたものにする。強調はドラッグ中の部品、無ければ載せている部品。
- 描き直しの effect に `Model3dSceneService` の `rows`・`selectedId`・`mode`・`space`・`busyTargets`・`simultaneousRef`、`Model3dDrawService.active`、`MeasureService.tool`、`#gizmoHover` を足す。

#### 71.5.2. 入力

- `down`: 地図を回すドラッグ → `#hideHit`(形状編集)→ `#gizmoHit` → `#cropHit` の順。`#gizmoHit` は `#gizmos` の順に `pickMapGizmo`。
- `#beginGizmoDrag(hit, x, y)`: 押した時点の見え方の `screenToSite` を控え、from = toSite(x, y)。スペースクリアは形を start に控えて `HideVolumeService.mapDrag` を `'gizmo'` にする。3D モデルは `mapModelTargets` を `mapModelSnapshots` で控える(対象が無ければ始めない)。
- `#moveGizmo(d, x, y)`: to = d.toSite(x, y)。矢印は d.spec.axes の軸、円弧は d.spec.origin を中心に、スペースクリアは `mapGizmoMovedHide`・`mapGizmoTurnedHide` を `HideVolumeService.setShape` へ、3D モデルは `mapMovedModels`・`mapTurnedModels` を `Model3dSceneService.commit` へ渡す。スペースクリアのセッションが無い・形が無い・モードが move・rotate でない、3D モデルのモードが move・rotate でないか選択が無いなら、`#endGizmoDrag` だけをする。
- `up`: スペースクリアの形状編集のドラッグの後、クロップの箱より先に見て、`#endGizmoDrag` して離した点の当たりを `#gizmoHover` に置く(クリックにしない)。
- `#endGizmoDrag()`: `#gizmoDrag` を外し、スペースクリアなら `mapDrag` を null にして描き直す。
- `#cancelGizmoDrag()`: 動かしていればスペースクリアは `setShape(start)`、3D モデルは控えた行ごとに `patchRow(id, { working, dirty })` と `requestRender`。Esc のキー(`#onKey`)・`cancelPointer`・`ngOnDestroy` から呼ぶ。
- `move`(ドラッグ無し): スペースクリアの形状編集の当たりが無いときだけ `#gizmoHit` を `#gizmoHover` に置く。`leave` はドラッグ中でなければ外す。

#### 71.5.3. 試験の口

`FloorMapDrawn.gizmos`(`FloorMapGizmoDrawn[]`。口 `floorMap().drawn.gizmos`): 描いた順に `{ target: 'model3d' | 'hide', id, origin, parts: { part, x, y }[], hover, drag }`。parts は矢印の軸の真ん中(base と tip の中点)と円弧の mid。`FloorMapHideDrawn.drag` は地図のギズモのドラッグ中に `'gizmo'`。
