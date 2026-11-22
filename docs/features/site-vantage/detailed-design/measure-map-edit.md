<!-- detailed-design.md の分割パーツ(13. 点をピックして測る計測のうち 13.21。2D フロアマップでの計測の編集)。節番号(§)は本体の続き。§13.17 は measure-map.md、§13.18 は measure-2.md。目次: ../detailed-design.md -->

### 13.21. 2D フロアマップでの計測の編集

上位は機能設計 §12.21。地図のギズモの描き方・当たり・ドラッグの量は対象を知らない純関数(`map-gizmo.ts`)に置き、計測に固有の判定(動かせる点・ギズモを出す計測・ギズモのドラッグの写し・ホバーの道具の置き場)は `map-measure-edit.ts` に置く。点のドラッグは計測の部品(`MeasureController`)の状態機械(§13.9.1)の `handleDown`・`dragMove`・`up` をそのまま使い、地図は口で点を渡すだけにする。地図の部品(`floor-map.ts`)は配線だけを持つ。

| ファイル | 変更 |
|---|---|
| `renderer/view/map-gizmo.ts` | 新規。地図のギズモの置き方・当たり・描き方・ドラッグの量(§13.21.1)。3D モデル・スペースクリアの地図のギズモと共有する口 |
| `renderer/view/map-measure-edit.ts` | 新規。動かせる点の対象と当たり・拾う点・ギズモを出す計測・ギズモのドラッグ・写しの差し替え・ホバーの道具の置き場(§13.21.2) |
| `renderer/view/map-measure.ts` | `drawMapMeasure` が計測の色(`tint`)を当て、主な値のラベルの矩形に `main` を付ける(§13.21.2) |
| `renderer/view/measure-controller.ts` | 口 `mapDown`・`mapMove`・`mapUp`・`dragging` と知らせ `preview`(§13.21.3) |
| `renderer/services/measure.service.ts` | `preview` の signal と `previewChanged`(§13.21.3) |
| `renderer/view/measure-overlay.ts` | ボタンの線画を `MEASURE_TOOL_ICONS` として公開する |
| `renderer/app/viewport.ts` | 知らせ `preview`、3D の表示のギズモの写し、地図の口 `measureDown`・`measureMove`・`measureUp`・`measureCancel`・`measurePreview` の配線(§13.21.3) |
| `renderer/app/floor-map.ts` | 押下・移動・離し・Escape・描画・ホバーの道具の配線(§13.21.4) |
| `renderer/services/floor-map.service.ts`・`shared/test-probe.ts` | 試験の口 `drawn.measure.gizmo`・`tools`(§13.21.5) |

#### 13.21.1. 地図のギズモ(`map-gizmo.ts`)

| 名前 | 役割 |
|---|---|
| `MAP_GIZMO_STYLE` | 矢印の片側 `armPx` 56、円弧の半径 `arcPx` 38、線 3 px(下に 5 px の `rgba(0, 0, 0, 0.55)` の縁)、矢じりの長さ 11 px・幅の半分 5 px、当たり `hitPx` 6、原点の当たりにしない半径 `deadPx` 9、色 X `#ff0000`・Y `#00ff00`・円弧 `#0000ff`、明るくする比 `highlight` 0.45(3D 表示の `HIGHLIGHT_LERP`) |
| `layoutMapGizmo(origin, t)` | 原点のサイト座標 (x, y) を affine `t`(サイト → canvas の px)で写した `center` と、`t` の列 (a, b)・(c, d) を単位にした +X・+Y の画面の向き `ax`・`ay`。向きが 0 か原点が有限でなければ null |
| `pickMapGizmo(l, x, y)` | 原点から `deadPx` 以内と `armPx + hitPx` より外は null。X・Y は原点を通る長さ 2 × `armPx` の線分からの距離、円弧は第一象限(`ax`・`ay` への成分がともに −`hitPx` 以上)のときだけ半径との差。`hitPx` 以内で最も近いハンドル(`'x'`・`'y'`・`'rz'`) |
| `drawMapGizmo(ctx, l, active)` | 円弧(`ax` から `ay` への 90°。canvas の向きは `ax × ay` の符号で決める)と円弧の真ん中の接線の向きの矢じり → Y の線と両端の矢じり → X の線と両端の矢じり。`active` のハンドルは色を `lighten(色, 0.45)` にする |
| `lighten(hex, k)` | `#rrggbb` の各成分を 255 へ k だけ寄せる |
| `mapGizmoDelta(handle, origin, from, to)` | X は `{ translate, dx: to.x − from.x, dy: 0 }`、Y は `{ translate, 0, to.y − from.y }`、円弧は origin から見た from と to の角の差を (−π, π] に収めた `{ rotate, rad }`(どちらかが origin に重なれば 0) |

#### 13.21.2. 計測の編集の純関数(`map-measure-edit.ts`)と描き方の差分

| 関数 | 役割 |
|---|---|
| `mapHandleTargets(drawn, selectedId, placing)` | `drawn`(地図に描く計測)の中の選んだ計測(置いている途中と同じ id は除く)と、置いている途中の計測 |
| `mapHandleAt(targets, toScreen, x, y)` | 点を `toScreen` で写した px から `HANDLE_HIT_PX`(8 px。比 10⁻⁹ を許す)以内で最も近い `{ measurement, index }`。無ければ null |
| `mapDragPoint(original, site)` | `[site.x, site.y, original.z]` |
| `mapGizmoTarget(drawn, selectedId, toolSelected, busy)` | 道具を選んでおらず、`busy`(地図の点のドラッグ中かスペースクリアのセッション)でなければ、`drawn` の中の選んだ計測。他は null |
| `beginMapGizmoDrag(handle, m, from, px)` | `measureCenter(m.points)`(§13.18.1)を `center`・その x・y を `origin` にし、`last = from`・`rad = 0`・`moved = false`・`current = m` の状態を作る |
| `moveMapGizmoDrag(d, to, px, clickPx)` | `moved` が偽の間は押した px から `clickPx` を超えるまで null。円弧は `mapGizmoDelta('rz', origin, last, to)` を `rad` に積んで `last = to` とし、`rotateMeasurement(start, center, rad)`。矢印は `mapGizmoDelta(handle, origin, from, to)` で `translateMeasurement(start, [dx, dy, 0])`。`withinLimits` を満たさない・角の差が 0 なら null(`current` を変えない)。他は `current` を替えて返す |
| `withPreview(list, preview)` | `preview` があれば列の同じ id を差し替える(無ければ同じ列) |
| `mapToolsAnchor(rects, id)` | その id の `main` の矩形の `[x1 − 2, (y0 + y1) / 2]`。無ければ null |

- `drawMapMeasure`(§13.17.1)は、`color` が `normal` の `path`・`marker` の線と塗りに `tint` があればその色、`fill` の塗りに `tint` の成分の `rgba(r, g, b, 0.15)` を使う。`label` の矩形(`MapMeasureLabelRect`)に、`main` のラベルなら `main: true` を付ける。

#### 13.21.3. 状態と配線(`measure-controller.ts`・`measure.service.ts`・`viewport.ts`)

- `MeasureController.mapDown(m, index, x, y)`: ドラッグ中でなく点があれば `{ type: 'handleDown', x, y, measurement: m, index }` を `#apply` して真。`mapMove(x, y, hit)`: ドラッグ中だけ `dragMove`(3 px の判定と面への寄せは状態機械)。`mapUp(click)`: ドラッグ中だけ。動かしておらず戻り先が `armed`・`placing` で `click` があれば `up` に置きのクリック(`hit` は `click.point`・`label` null・新しい id と名前・`onFirst`)を添え、他は `up` だけ。Escape は `cancel`(既存。§13.9.2)。`dragging` はドラッグ中か。
- 知らせ `preview?(m)`: `#apply` の前後で、戻り先が `placing` でないドラッグの写し(`drag.measurement`。ドラッグでなければ null)を比べ、参照が変わったら呼ぶ(押した時は元の計測、離す・戻すと null)。置いている途中の計測のドラッグは今までどおり `placing` で知らせる。
- `MeasureService.preview`: 動かしている計測の写し(null で無し)。`previewChanged(m)` で置き、`siteChanged` で null にする。
- Viewport: コントローラの `events.preview` を `previewChanged` へ、3D の表示のギズモ(§13.18.2)の `preview` を `setPreview` と `previewChanged` の両方へつなぐ。地図の口は `measureDown` → `mapDown`(受けなければ偽)、`measureMove` → `mapMove`、`measureUp` → `mapUp`、`measureCancel` → `cancel`、`measurePreview(m)` → `setPreview(m)` と `previewChanged(m)`。

#### 13.21.4. 地図の部品(`floor-map.ts`)

- 状態: `#measureDrag`(押した px・押した時の点・`moved`)、`#gizmoDrag`(`MapGizmoDrag`)、`#gizmoLayout`(最後に描いた置き方)、`#gizmoHover`(載せているハンドル)、`#measureCursor`(道具を選んでいない間のカーソルの px)、`measureTools`(ホバーの道具の id と px)と `#toolsHovered`。描く effect は `measure.preview()`・`measure.tool()`・`#gizmoHover`・`#measureCursor` も追う。
- 描く(`#drawMeasure`): 計測の列を `withPreview(measurements, preview)` にしてから `mapMeasures` に渡す。計測を描いた後、`mapGizmoTarget(list, 選択, tool() !== null, #measureDrag !== null || スペースクリアのセッションが在る)` の重心で `layoutMapGizmo` を作って `#gizmoLayout` に控え、`drawMapGizmo(ctx, layout, #gizmoDrag?.handle ?? #gizmoHover)` で描く。ホバーの道具は、`#toolsHovered` なら今の id のまま、そうでなく道具を選んでおらずドラッグ中でなく、カーソルがギズモのハンドル・点の印の上でなければ `hitMapMeasureLabel(rects, カーソル)` の id を取り、`mapToolsAnchor` の位置に置く(取れなければ消す)。
- 押下(`down`): 地図の回転 → スペースクリア → クロップの箱の後、`#beginMeasureDrag` を見てからパン(`press`)にする。`#beginMeasureDrag` は `pickMapGizmo(#gizmoLayout)` が当たり、選んだ計測があれば(写しがあれば写しを)`beginMapGizmoDrag` で始める。外れれば `mapHandleAt(#handleTargets(), 今の affine)` が当たり、`host.measureDown` が真なら `#measureDrag` を置く。どちらもホバーの道具を消す。
- 移動(`move`): ギズモのドラッグは `moveMapGizmoDrag(d, サイト座標, px, CLICK_MOVE_PX)` が返す写しを `host.measurePreview` へ渡す。点のドラッグは 3 px を超えたら `moved` を真にし、`host.measureMove(x, y, mapDragPoint(押した時の点, サイト座標))` を呼ぶ。押していない間は、クロップの取っ手の外で `pickMapGizmo` を `#gizmoHover` に、道具を選んでいなければ px を `#measureCursor` に置き、ギズモのハンドルか点の印の上ならカーソルを `grab` にする(ドラッグ中は `grabbing`)。
- 離す(`up` の `#endMeasureDrag`。地図の回転・スペースクリアの後、クロップの箱の前): ギズモは `host.measurePreview(null)` の後、`moved` で形が変わっていれば `MeasureService.update(current)` を 1 回呼ぶ。点は、動かしておらず地図で置ける種類なら、パノラマの印の上なら `host.measureUp(null)` の後に `#click`、他は `#measurePointAt` の点と `onFirstMarker` を添えた `host.measureUp(click)`。他は `host.measureUp(null)`。
- 取り消し: `#onKey`(Escape)と `cancelPointer` は `#cancelMeasureDrag` を呼ぶ。点は `host.measureCancel()`、ギズモは `host.measurePreview(null)` で押した時へ戻し、保存しない。
- `leave(e)`: `#gizmoHover`・`#measureCursor` を消し、`e.relatedTarget` がホバーの道具(`.measure-tools`)の中でなければ道具を消す。
- ホバーの道具の要素: `.body` の中に `measure-tools`(`data-testid="floor-map-measure-tools"`・`data-id`)を `measureTools` の px に置き、`floor-map-measure-color`・`-hide`・`-remove` のボタン(線画は `MEASURE_TOOL_ICONS`、題は `measure.hover.<動作>`)を並べる。`pointerenter` で `#toolsHovered` を真に、`pointerleave` で消す。押すと消してから `recolor`・`setVisible(id, false)`・`requestRemove` を呼ぶ。見た目は `styles.scss` の `.measure-tools`(3D の表示と同じ)。

#### 13.21.5. 試験の口

- `FloorMapMeasureDrawn`(§13.17.5)に `gizmo: { id, x, y, ax, ay, active } | null`(地図のギズモの対象・原点の px・+X・+Y の画面の単位の向き・載せている・動かしているハンドル)と `tools: string | null`(ホバーの道具を出している計測)を足す。

#### 13.21.6. 単体試験の区分

単体試験は test-unit/measure-map-edit.yml の UT-9151〜UT-9162 に置く。

| ID | 対象 | 方法 |
|---|---|---|
| UT-9151 | `layoutMapGizmo` | 純関数 |
| UT-9152 | `pickMapGizmo` | 純関数 |
| UT-9153 | `drawMapGizmo`・`lighten` | 偽の 2D の口で命令と値を控える |
| UT-9154 | `mapGizmoDelta` | 純関数 |
| UT-9155 | `mapHandleTargets`・`mapHandleAt` | 純関数 |
| UT-9156 | `mapDragPoint`・`mapGizmoTarget` | 純関数 |
| UT-9157 | `beginMapGizmoDrag`・`moveMapGizmoDrag` | 純関数 |
| UT-9158 | `mapToolsAnchor`・`withPreview` | 純関数 |
| UT-9159 | `drawMapMeasure` の色と `main` | 偽の 2D の口 |
| UT-9160 | `MeasureController` の地図の口と知らせ `preview` | 部品を偽の口で作る |
| UT-9161 | `MeasureService.preview` | サービスを偽の口で作る |
| UT-9162 | `floor-map.ts`・viewport の配線(§13.21.3・§13.21.4) | 原文の照合 |
