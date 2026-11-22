<!-- detailed-design.md の分割パーツ(13. 点をピックして測る計測のうち 13.17。2D フロアマップでの計測)。節番号(§)は本体の続き。§13.1〜§13.15 は measure.md、§13.16 は measure-2.md。目次: ../detailed-design.md -->

### 13.17. 2D フロアマップでの計測

上位は機能設計 §12.17。地図の見え方の換算(`siteToScreenAffine`。詳細設計 §21.4.6)を計測の描画のカメラ(`DrawCamera`)に直し、3D 表示と同じ描画の列(`drawList`。§13.8)を地図の canvas に描く。点の置きは計測の部品(`MeasureController`)を 1 つのまま使い、地図は口 `placeAt` で点を渡すだけにして状態機械(§13.9.1)を分けない。

| ファイル | 変更 |
|---|---|
| `renderer/view/map-measure.ts` | 新規。地図のカメラ・描く計測・置ける種類・置く点の高さと寄せ・始点の印・canvas への描き方・ラベルの当たりの純関数(§13.17.1) |
| `renderer/view/measure-controller.ts` | 口 `placeAt` と知らせ `placing` を足す(§13.17.2) |
| `renderer/services/measure.service.ts` | `placing` の signal と `placingChanged`(§13.17.3) |
| `renderer/app/viewport.ts` | 知らせ `placing` と地図の口 `measureClick` の配線(§13.17.3) |
| `renderer/app/floor-map.ts` | 描画・ホバー・クリック・ダブルクリック・カーソル(§13.17.4) |
| `renderer/services/floor-map.service.ts`・`shared/test-probe.ts` | 試験の口 `drawn.measure`(§13.17.5) |

#### 13.17.1. 純関数(`map-measure.ts`)

| 関数 | 役割 |
|---|---|
| `placeableOnMap(kind)` | `planeOf(kind) !== 'vertical'` かつ `shapeOf(kind) !== 'orthogonal'`(機能設計 §12.17.2 の表の 12 種で真) |
| `mapMeasureCamera(t, width, height)` | affine `t = [a, b, c, d, e, f]`(px = (a x + c y + e, b x + d y + f))を列優先の行列にする。`m[0] = 2a / W`・`m[4] = 2c / W`・`m[12] = 2e / W − 1`・`m[1] = −2b / H`・`m[5] = −2d / H`・`m[13] = 1 − 2f / H`・`m[15] = 1`、ほかは 0(z の列は 0 で高さを写さない)。同次座標の w はいつも 1 なので `near` は 0.5 とし、近平面で切られる点を作らない |
| `mapMeasures(list, floors, shown)` | `visible` で、`shown` が null か点の 1 つでも `floorIndexOf(floors, z) === shown` の計測を並びのまま返す |
| `mapPointHeight(placing, panoFloorZ, floor)` | 置いている計測の最後の点の z、無ければ `panoFloorZ`、null なら `floor.floor`、階も無ければ 0 |
| `mapPoint(placing, xy, z)` | 置いている計測が無ければ `[x, y, z]`、あれば `constrainPoint(placing.kind, placing.points, placing.points.length, [x, y, z])`(§13.16.2。寄せられなければ null) |
| `onFirstMarker(placing, toScreen, x, y)` | 置いている計測の 1 点目を `toScreen` で写した px から `HANDLE_HIT_PX`(8 px。比 10⁻⁹ を許す)の中か |
| `drawMapMeasure(ctx, items)` | 描画の列を列の順に描き、ラベルの矩形を書いた順に返す。見た目は `MAP_MEASURE_STYLE`(下の表)。ラベルは `measureText` の幅 + 左右 8 px・高さ 22 px の角丸 3 px の札で、`center` は (x, y) を中心に、`above` は下端を y − 8 に置く。選んだ計測の札は青の 1 px の縁 |
| `hitMapMeasureLabel(rects, x, y)` | 後に描いた矩形から見て、縁を含む中にある最初の ID(無ければ null) |

`MAP_MEASURE_STYLE` は `styles.scss` の `.measure-svg`・`.measure-label` と同じ値とする: 線 `#f57c00`(選んだ計測 `#1a73e8`)2 px・細い線 1 px・破線 [6, 4]、塗り `rgba(245, 124, 0, 0.15)`(選んだ計測 `rgba(26, 115, 232, 0.15)`)、青の点線 `#1a73e8` 1.5 px・[2, 3]、点の印は塗りが線の色で白の 1.5 px の縁(直径は描画の列の `size`)、候補は `#fbc02d` の 2.5 px の半径 7 px の輪、札は `rgba(31, 35, 40, 0.88)` に白の `12px sans-serif`。計測の色(`tint`)の当て方は §13.21.2。

#### 13.17.2. コントローラの差分(`measure-controller.ts`)

- `placeAt(hit, x, y, time, onFirst)`: 状態が `armed` か `placing` で種類があるときだけ、`{ type: 'click', x, y, time, hit, label: null, fresh: { id: newId(), name: nameFor(kind) }, onFirst }` を `#apply` する。面への寄せ・終え方・ダブルクリックの判定(`lastClick` の 400 ms・3 px)は状態機械のまま。x・y は地図の canvas の px で、3D 表示のクリックの px と同じ判定に入る。
- 知らせ `placing?(m)`(`MeasureControllerEvents` の任意の口): `#apply` の前後で `snapshot().placing`(点のドラッグ中は動かしている写し)を比べ、参照が変わったら呼ぶ。`SiteViewController` は `events` を広げて渡すので配線を足さない。

#### 13.17.3. 状態と配線(`measure.service.ts`・`viewport.ts`)

- `MeasureService.placing`: 置いている途中の計測の写し(null で無し)。`placingChanged(m)` で置き、`siteChanged` で null にする。
- Viewport はコントローラの `events.placing` を `measure.placingChanged` へ、地図の口 `FloorMapHost.measureClick(point, x, y, time, onFirst)` を `controller()?.measure?.placeAt(...)` へつなぐ。

#### 13.17.4. 地図の部品(`floor-map.ts`)

- 状態: `#measurePlaceable`(`measure.tool()` が null でなく `placeableOnMap` が真)、`#measureHover`(置ける間のカーソルの px。同じ値では描き直さない)、`#measureLabels`(最後に描いたラベルの矩形)。描く effect は `measure.measurements()`・`selectedId()`・`placing()`・`#measurePlaceable`・`#measureHover`・`settings.settings()` も追う。
- 描く(`#drawMeasure`): 視点の扇の後、クロップの箱の取っ手の前に呼ぶ。`mapMeasures(measurements, floors, shownFloor)` を `drawList` に、選択・`placing`・候補・`mapMeasureCamera(toScreen, w, h)`・`createLabelFormatter(桁, 辞書)` と渡し、`drawMapMeasure` で描いて矩形を `#measureLabels` に控える。候補は `#measureHover` があるときだけ `#measurePointAt`。
- `#measurePointAt(x, y)`: `#siteAt` の x・y に、置いている計測が無い(か点が無い)ときだけ `nearestPano(#floorPanos, …)` の `floorZOf` を `panoFloorZ` として `mapPointHeight` で高さを決め、`mapPoint` で寄せる。
- クリック(`#click`): `#measurePlaceable` なら、パノラマの印の当たり(`#hit`)は今までどおり `pano.open`(パノラマの表示)か `pano.visit`(点群の表示)で終える。外れれば `#measurePointAt` の点(null なら何もしない)と、`onFirstMarker(placing, 今の affine)` を `host.measureClick(point, x, y, performance.now(), first)` へ渡して終える。置けないなら、道具を選んでいない(`measure.tool() === null`)ときだけ `hitMapMeasureLabel(#measureLabels, x, y)` を見て、当たれば `projects.pickClick('measure', id)` が引き取らなければ `measure.select(id)` で終える。その後は POI の印 → パノラマの印 → 印の外の今までの順。
- ダブルクリック(`double`): `#measurePlaceable` なら既定の動作を止めて何もしない(POI への移動をしない。終えるのは 2 回の `#click` の判定)。
- ホバー(`move` の押していない分岐): `#measureHover` に置ける間だけ px を置く。`leave` で null。
- カーソル(`#setCropCursor`): クロップの取っ手の外は、置ける間は `crosshair`、ほかは既定。
- 押下の順(`down`)は地図の回転 → スペースクリア → 地図のギズモ(§71)→ クロップの箱 → 計測の点の印(§13.21.3)→ 地図の押下とする。スペースクリアの内側・クロップの箱の内側を動かさずに離したときの `#click` も同じ分岐を通る。

#### 13.17.5. 試験の口

- `FloorMapDrawn.measure`(`FloorMapMeasureDrawn`)と口 F の `drawn.measure`: `{ ids, markers: { id, index, x, y }[], labels: { id, x, y, text }[], candidate: [x, y] | null, placeable }`。`ids` は描いた計測(置いている途中を最後に)、`markers` は点の印(中心の印を除く)、`labels` は札の中心と文字列、`candidate` は候補の輪の px。地図を描けないときは空の列と、その時点の `placeable`。

#### 13.17.6. 単体試験の区分

単体試験は test-unit/measure-map.yml の UT-9061〜UT-9070 に置く。

| ID | 対象 | 方法 |
|---|---|---|
| UT-9061 | `placeableOnMap` | 純関数 |
| UT-9062 | `mapMeasureCamera` と `drawList` の組み合わせ | 純関数(affine と比べる) |
| UT-9063 | `mapMeasures` | 純関数 |
| UT-9064 | `mapPointHeight` | 純関数 |
| UT-9065 | `mapPoint` | 純関数 |
| UT-9066 | `onFirstMarker` | 純関数 |
| UT-9067 | `drawMapMeasure` | 偽の 2D の口で命令と値を控える |
| UT-9068 | `hitMapMeasureLabel` | 純関数 |
| UT-9069 | `MeasureController.placeAt` と知らせ `placing`(§13.17.2) | 部品を偽の口で作る |
| UT-9070 | `floor-map.ts`・viewport の配線(§13.17.3・§13.17.4) | 原文の照合 |
