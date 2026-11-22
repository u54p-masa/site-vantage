<!-- detailed-design.md の分割パーツ(13. 点をピックして測る計測のうち 13.21。2D フロアマップでの計測の編集)。節番号(§)は本体の続き。§13.17 は measure-map.md、§13.18 は measure-2.md。目次: ../detailed-design.md -->

### 13.21. 2D フロアマップでの計測の編集

上位は機能設計 §12.21。地図のギズモは 3D モデル・スペースクリアと共有の部品(`map-gizmo.ts`。§71.2)と地図の配線(§71.5)に、対象 `measure` を足して載せる。計測に固有の判定(動かせる点・ギズモを出す計測とその置き方・ギズモで動かした形・ホバーの道具の置き場)は `map-measure-edit.ts` に置く。点のドラッグは計測の部品(`MeasureController`)の状態機械(§13.9.1)の `handleDown`・`dragMove`・`up` をそのまま使い、地図は口で点を渡すだけにする。地図の部品(`floor-map.ts`)は配線だけを持つ。

| ファイル | 変更 |
|---|---|
| `renderer/view/map-measure-edit.ts` | 新規。動かせる点の対象と当たり・拾う点・ギズモを出す計測・ギズモの置き方と動かした形・写しの差し替え・ホバーの道具の置き場(§13.21.1) |
| `renderer/view/map-measure.ts` | `drawMapMeasure` が計測の色(`tint`)を当て、主な値のラベルの矩形に `main` を付ける(§13.21.1) |
| `renderer/view/measure-controller.ts` | 口 `mapDown`・`mapMove`・`mapUp`・`dragging` と知らせ `preview`(§13.21.3) |
| `renderer/services/measure.service.ts` | `preview` の signal と `previewChanged`(§13.21.3) |
| `renderer/view/measure-overlay.ts` | ボタンの線画を `MEASURE_TOOL_ICONS` として公開する |
| `renderer/app/viewport.ts` | 知らせ `preview`、3D の表示のギズモの写し、地図の口 `measureDown`・`measureMove`・`measureUp`・`measureCancel`・`measurePreview` の配線(§13.21.3) |
| `renderer/app/floor-map.ts` | ギズモの列への計測の追加、点の押下・移動・離し・Escape、ホバーの道具の配線(§13.21.3) |
| `renderer/services/floor-map.service.ts`・`shared/test-probe.ts` | 試験の口 `drawn.gizmos` の対象に `measure`、`drawn.measure.tools`(§13.21.4) |

#### 13.21.1. 計測の編集の純関数(`map-measure-edit.ts`)と描き方の差分

| 関数 | 役割 |
|---|---|
| `mapHandleTargets(drawn, selectedId, placing)` | `drawn`(地図に描く計測)の中の選んだ計測(置いている途中と同じ id は除く)と、置いている途中の計測 |
| `mapHandleAt(targets, toScreen, x, y)` | 点を `toScreen` で写した px から `HANDLE_HIT_PX`(8 px。比 10⁻⁹ を許す)以内で最も近い `{ measurement, index }`。無ければ null |
| `mapDragPoint(original, site)` | `[site.x, site.y, original.z]` |
| `mapGizmoTarget(drawn, selectedId, toolSelected, busy)` | 道具を選んでおらず、`busy`(地図の点のドラッグ中かスペースクリアのセッション)でなければ、`drawn` の中の選んだ計測。他は null |
| `mapMeasureGizmoSpec(m)` | 地図のギズモの置き方(`MapGizmoSpec`。§71.2.2): 原点は `measureCenter(m.points)`(§13.18.1)の x・y、軸は `MAP_GIZMO_SITE_AXES`、`translate`・`rotate` とも真 |
| `mapMeasureGizmoMoved(start, part, from, to)` | 矢印は `mapGizmoMove(軸, from, to)`(§71.2)の差で `translateMeasurement(start, [dx, dy, 0])`、円弧は重心から見た `mapGizmoTurnDeg(重心, from, to)` の角で `rotateMeasurement(start, 重心, 角)`(§13.18.1)。角が null・`withinLimits` を満たさなければ null |
| `withPreview(list, preview)` | `preview` があれば列の同じ id を差し替える(無ければ同じ列) |
| `mapToolsAnchor(rects, id)` | その id の `main` の矩形の `[x1 − 2, (y0 + y1) / 2]`。無ければ null |

- `drawMapMeasure`(§13.17.1)は、`color` が `normal` の `path`・`marker` の線と塗りに `tint` があればその色、`fill` の塗りに `tint` の成分の `rgba(r, g, b, 0.15)` を使う。`label` の矩形(`MapMeasureLabelRect`)に、`main` のラベルなら `main: true` を付ける。

#### 13.21.2. 状態と配線(`measure-controller.ts`・`measure.service.ts`・`viewport.ts`)

- `MeasureController.mapDown(m, index, x, y)`: ドラッグ中でなく点があれば `{ type: 'handleDown', x, y, measurement: m, index }` を `#apply` して真。`mapMove(x, y, hit)`: ドラッグ中だけ `dragMove`(3 px の判定と面への寄せは状態機械)。`mapUp(click)`: ドラッグ中だけ。動かしておらず戻り先が `armed`・`placing` で `click` があれば `up` に置きのクリック(`hit` は `click.point`・`label` null・新しい id と名前・`onFirst`)を添え、他は `up` だけ。Escape は `cancel`(既存。§13.9.2)。`dragging` はドラッグ中か。
- 知らせ `preview?(m)`: `#apply` の前後で、戻り先が `placing` でないドラッグの写し(`drag.measurement`。ドラッグでなければ null)を比べ、参照が変わったら呼ぶ(押した時は元の計測、離す・戻すと null)。置いている途中の計測のドラッグは今までどおり `placing` で知らせる。
- `MeasureService.preview`: 動かしている計測の写し(null で無し)。`previewChanged(m)` で置き、`siteChanged` で null にする。
- Viewport: コントローラの `events.preview` を `previewChanged` へ、3D の表示のギズモ(§13.18.2)の `preview` を `setPreview` と `previewChanged` の両方へつなぐ。地図の口は `measureDown` → `mapDown`(受けなければ偽)、`measureMove` → `mapMove`、`measureUp` → `mapUp`、`measureCancel` → `cancel`、`measurePreview(m)` → `setPreview(m)` と `previewChanged(m)`。

#### 13.21.3. 地図の部品(`floor-map.ts`)

- 状態: `#measureDrag`(押した px・押した時の点・`moved`)、`#measureCursor`(道具を選んでいない間のカーソルの px)、`measureTools`(ホバーの道具の id と px)と `#toolsHovered`。ギズモの状態(`#gizmos`・`#gizmoDrag`・`#gizmoHover`)は §71.5 のものを使い、対象に `measure` を足す。描く effect は `measure.preview()`・`measure.tool()`・`#measureCursor` も追う。
- ギズモ: `#measureGizmoTarget()` は `mapGizmoTarget(withPreview の後の地図に描く計測, 選択, tool() !== null, #measureDrag !== null || スペースクリアのセッションが在る)`。`#gizmoSpecs` はそれを `mapMeasureGizmoSpec` で列の先頭(最も下に描き、当たりは最後)に置く。`#beginGizmoDrag` は対象 `measure` なら `{ target: 'measure', id, start: m, current: m }` を控えてホバーの道具を消す。`#moveGizmo` は `mapMeasureGizmoMoved(start, part, from, to)` が返す形を `current` にし、`moved` を真にして `host.measurePreview` へ渡す。`up` はギズモのドラッグを終える前に、対象が `measure` で `moved` かつ `current` が `start` と違えば `MeasureService.update(current)` を 1 回呼ぶ。`#endGizmoDrag` は対象が `measure` なら `host.measurePreview(null)`、`#cancelGizmoDrag` は計測では押した時へ戻すほかに何もしない(保存していないため)。
- 描く(`#drawMeasure`): 計測の列を `withPreview(measurements, preview)` にしてから `mapMeasures` に渡す。ホバーの道具は、`#toolsHovered` なら今の id のまま、そうでなく道具を選んでおらずドラッグ中でなく、カーソルがギズモの部品(`#gizmoHover`)・点の印の上でなければ `hitMapMeasureLabel(rects, カーソル)` の id を取り、`mapToolsAnchor` の位置に置く(取れなければ消す)。
- 押下(`down`): 地図の回転 → スペースクリア → ギズモ → クロップの箱の後、`#beginMeasureDrag` を見てからパン(`press`)にする。`#beginMeasureDrag` は `mapHandleAt(#handleTargets(), 今の affine)` が当たり、`host.measureDown` が真なら `#measureDrag` を置いてホバーの道具を消す。
- 移動(`move`): 点のドラッグは 3 px を超えたら `moved` を真にし、`host.measureMove(x, y, mapDragPoint(押した時の点, サイト座標))` を呼ぶ。押していない間は、道具を選んでいなければ px を `#measureCursor` に置き、クロップの取っ手の外でギズモの部品か点の印の上ならカーソルを `grab` にする(ドラッグ中は `grabbing`)。
- 離す(`up` の `#endMeasureDrag`。ギズモの後、クロップの箱の前): 動かしておらず地図で置ける種類なら、パノラマの印の上なら `host.measureUp(null)` の後に `#click`、他は `#measurePointAt` の点と `onFirstMarker` を添えた `host.measureUp(click)`。他は `host.measureUp(null)`。
- 取り消し: `#onKey` は点のドラッグ中の Escape を `#cancelMeasureDrag`(`host.measureCancel()`)で受け、他は §71.5 のまま。`cancelPointer` も `#cancelMeasureDrag` を呼ぶ。
- `leave(e)`: `#measureCursor` を消し、`e.relatedTarget` がホバーの道具(`.measure-tools`)の中でなければ道具を消す。
- ホバーの道具の要素: `.body` の中に `measure-tools`(`data-testid="floor-map-measure-tools"`・`data-id`)を `measureTools` の px に置き、`floor-map-measure-color`・`-hide`・`-remove` のボタン(線画は `MEASURE_TOOL_ICONS`、題は `measure.hover.<動作>`)を並べる。`pointerenter` で `#toolsHovered` を真に、`pointerleave` で消す。押すと消してから `recolor`・`setVisible(id, false)`・`requestRemove` を呼ぶ。見た目は `styles.scss` の `.measure-tools`(3D の表示と同じ)。

#### 13.21.4. 試験の口

- `FloorMapGizmoDrawn`(§71.5.3)の `target` に `'measure'` を足す(`id` は計測の ID)。`FloorMapMeasureDrawn`(§13.17.5)に `tools: string | null`(ホバーの道具を出している計測)を足す。

#### 13.21.5. 単体試験の区分

単体試験は test-unit/measure-map-edit.yml の UT-9151〜UT-9162 に置く。

| ID | 対象 | 方法 |
|---|---|---|
| UT-9151 | `mapMeasureGizmoSpec` | 純関数 |
| UT-9152 | `mapMeasureGizmoMoved` の矢印 | 純関数 |
| UT-9153 | `mapMeasureGizmoMoved` の円弧 | 純関数 |
| UT-9154 | `mapMeasureGizmoMoved` の null | 純関数 |
| UT-9155 | `mapHandleTargets`・`mapHandleAt` | 純関数 |
| UT-9156 | `mapDragPoint`・`mapGizmoTarget` | 純関数 |
| UT-9157 | 計測の置き方を共有のギズモ(`layoutMapGizmo`・`pickMapGizmo`)に渡した置き方と当たり | 純関数 |
| UT-9158 | `mapToolsAnchor`・`withPreview` | 純関数 |
| UT-9159 | `drawMapMeasure` の色と `main` | 偽の 2D の口 |
| UT-9160 | `MeasureController` の地図の口と知らせ `preview` | 部品を偽の口で作る |
| UT-9161 | `MeasureService.preview` | サービスを偽の口で作る |
| UT-9162 | `floor-map.ts`・viewport の配線(§13.21.2・§13.21.3) | 原文の照合 |
