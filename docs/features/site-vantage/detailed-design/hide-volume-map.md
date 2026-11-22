<!-- detailed-design.md のパーツ(§62.27 スペースクリアの 2D フロアマップでの表示と操作)。節番号(§)は通し番号。§62.1〜§62.14 は hide-volume.md、§62.15〜§62.23 は hide-volume-session.md、§62.24 は hide-volume-fill.md、§62.25 は hide-volume-orientation.md、§62.26 は hide-volume-point-display.md。目次: ../detailed-design.md -->

### 62.27. 2D フロアマップでの表示と操作

機能設計 §62.7(パーツ hide-volume.md)と、そこから直した §62.4.3・§62.4.8・§62.10。手本は mmview2 の `pc-hide-volume-map.ts`(純関数)・`pc-hide-volume-map-scene.ts`(描く物)・`pc-hide-volume-map-input.ts`(入力)と pointcloud-hide-volume 詳細設計 §4.25。純関数は `src/renderer/view/map-hide-volume.ts`、描画と入力は `src/renderer/app/floor-map.ts`(`<sv-floor-map>`)、届け方は `HideVolumeService`(§62.7)。形を変える式は 3D 表示の持ち手と同じ hide-volume-session.ts の関数を使う。

#### 62.27.1. 定数(`map-hide-volume.ts`)

| 名前 | 値 | 意味 |
|---|---|---|
| `MAP_HIDE_ROTATE_OFFSET_PX` | 30(`ROTATE_HANDLE_OFFSET_PX`) | 付け根から回転の取っ手の中心まで |
| `MAP_HIDE_GRIP_DIRECTION_MIN` | 0.1 | 向きの行列の Y の列の x・y の長さの下限(未満なら Z の列) |
| `MAP_HIDE_LINE_HIT_PX` | 1 | 輪郭の線の上を内側とみなす距離 |
| `MAP_HIDE_CLICK_MOVE_PX` | 5 | 内側の押下を移動に替える動き(ちょうどは超えない) |
| `MAP_HIDE_HOLD_MS` | 1000 | これ以上押したままなら内側を離してもクリックにしない |
| `MAP_HIDE_STYLE` | 色 `#00e5ff`・塗り 0.12・線 2 px・丸 16 px・中点 0.4・選んだ頂点 `#ff3d00` の 20 px と白の 24 px | 3D 表示のハンドル(`HIDE_HANDLE_STYLE`)と同じ値 |

当たりの半径は隅・頂点・中点が `HIDE_HANDLE_HIT_PX`(12)、回転の取っ手が `ROTATE_HANDLE_HIT_PX`(12)、丸は `ROTATE_HANDLE_PX`(10)・`ROTATE_HANDLE_COLOR`。

#### 62.27.2. 純関数(`map-hide-volume.ts`)

- `isLevelHide(shape)`: `orientationDeg` の X と Y がどちらも 0(−0 を含む)。許容差を持たない。
- `convexHull(points)`: Andrew の単調連鎖で反時計回り。1e-9 以内の同じ点と一直線上の点を除き、異なる点が 2 つ以下ならその点だけ。
- `mapHideOutline(shape)`: 水平なら局所の頂点を `hideLocalToSite(shape, [x, y, bottom])` で写した x・y、そうでなければ底面と上面の全部の頂点を写した x・y の凸包。
- `mapHideGripBase(shape, outline)`: 中心 c = `hideBoxCenter(shape).site` の x・y、向き d = 向きの行列の Y の列 `(r[1], r[4])` を長さ 1 にしたもの(長さが 0.1 未満なら Z の列 `(r[2], r[5])`)、付け根 b = c + d × max over 輪郭の点 p of (p − c)・d。
- `layoutMapHide(session, toScreen)`: セッションが無い・置く前は null。`outline`(輪郭の px)・`level`・`center` はいつも。`handles` は形状編集で水平のときだけで、多角形は先に中点(辺 i の真ん中、`kind: 'mid'`)、次に隅(`corner`)か頂点(`vertex`。選んだ頂点は `selected`)。`rotate` は形状編集のときだけで、B = 写し(b)、D = 写し(b + d) − B を長さ 1 にしたもの(1e-9 px 未満なら画面の上)、取っ手 G = B + 30 × D。
- `pickMapHide(layout, x, y)`: `layout` か `rotate` が null なら null。G から 12 px 以内なら `rotate`、次に隅・頂点、次に中点のうち 12 px 以内で最も近いもの(同じ距離は並びの先)、次に輪郭の px の多角形の内(偶奇)か辺から 1 px 以内なら `inside`、ほかは null。
- `mapToLocalXY(shape, p)`: `hideSiteToLocal(shape, [p.x, p.y, origin.z])` の x・y。
- `mapHandleDrag(start, target, to)`: to を局所へ戻し、隅は `dragCorner`、頂点は `tryMoveVertex`(拒めば理由)、中点は `insertVertex`(成り立てば `inserted` に足した番号)。
- `mapMovedHide(start, from, to)`: `translateHideShape(start, [to − from の x, y, 0], 'site')`(軸ごとに 0.001 m に丸める)。
- `mapRotatedHide(start, center, from, to)`: `hideRotationAngleDeg(center, from, to)`(中心から 1 mm 未満なら null)を `rotateHideAbout(start, [0, 0, 1], 角)` で当てる(0.1° に丸め)。
- `exceedsMapHideMove(from, to)`・`isMapHideClick(from, to, ms)`: 5 px を超えたか、超えずに 1000 ms 未満か。

#### 62.27.3. 描画(`floor-map.ts` の `#draw`・`drawHideVolume`)

- 描く effect は `hide.session()`・`hide.mapDrag()`・`#hideGripHover` も追う。クロップの箱の取っ手の後に `layoutMapHide(hide.session(), (x, y) => applyAffine(toScreen, x, y))` を `#hideLayout` に控え、null でなければ描く。
- `drawHideVolume(ctx, layout, gripStrong)`: 塗り(不透明度 0.12)→ 線(2 px)→ 付け根と取っ手を結ぶ `CROP_EDGE_COLOR` の 1.5 px の線 → 中点(不透明度 0.4)→ 隅・頂点(選んだ頂点は白の 24 px に `#ff3d00` の 20 px)→ 回転の取っ手(`MAP_CROP_ROTATE_COLOR` の丸、縁は `gripStrong` なら白の 2 px、ほかは `CROP_CORNER_BORDER` の 1 px、`drawRotateArrow` の矢印)。`gripStrong` はドラッグ中なら回転の取っ手のドラッグか、ドラッグでなければ `#hideGripHover`。
- `drawRotateArrow(ctx, x, y, r)` はクロップの箱の回転の取っ手(`drawCropHandles`)と共有する。

#### 62.27.4. 入力(`floor-map.ts`)

- 押下(`down`): 右ドラッグ・Shift + 左ドラッグ(地図の回転)の後、クロップの箱より先に `#hideHit(x, y)` を見る。`#hideHit` はセッションが形状編集のモードで置いた後だけ `pickMapHide(#hideLayout, x, y)`。当たれば `#beginHideDrag`: 押した時点の `view`・`size`・`rotation` で `screenToSite` を閉じ込めた `toSite` を控え、`HideMapDrag`(`kind`・`index`・押した時の形 `start`・頂点のドラッグの基 `base`・押した位置のサイト座標 `from`・回転の中心 `center`・押した px と時刻・`moved`・`inserted`)を置く。頂点は `hide.selectVertex(index)`。`hide.mapDrag.set(kind)` で 3D 表示の持ち手へ知らせ、地図の押下(`press`)にしない。
- 移動(`#moveHide`): セッションが無い・置く前・形状編集でなければドラッグだけをやめる。内側は押した位置から 5 px を超えるまで何もしない。内側は `mapMovedHide(start, from, toSite(x, y))`、回転は `mapRotatedHide`(null なら何もしない)、隅・頂点・中点は `mapHandleDrag`(頂点は `base`、ほかは `start` から)を `hide.setShape` で当てる。拒んだら `hide.reject(理由)` で知らせ、中点ならドラッグを終える。中点で頂点が足せたら `kind` を `vertex`・`index` を足した番号・`base` を足した形にし、`mapDrag` を `vertex` にして `selectVertex`。
- 離す(`up`): ドラッグを終えて `mapDrag` を null にする。内側を動かさずに `isMapHideClick` なら `#click(x, y)`(地図の通常のクリック)。ほかは何もしない。
- Esc(窓の keydown の捕捉)・pointercancel・部品の破棄: `#cancelHideDrag` でドラッグを終え、中点から足していれば `selectVertex(null)`、形を変えていれば `setShape(start)`。
- ホバー: 押していない移動で `#hideGripHover` に回転の取っ手の当たりかを置く。canvas を出たら(ドラッグ中でなければ)偽。カーソルは変えない。
- 3D 表示の持ち手(§62.18)は `mapDragging()`(viewport が `hide.mapDrag() !== null` を渡す)が真の間は押下を取らず、`prepareFrame` で隅の取っ手を消す。viewport は `mapDrag` が null でなくなったら描き直しを頼む effect を持つ。Delete・Backspace は窓の keydown から 3D 表示の持ち手が受けるので、地図で選んだ頂点も消せる。

#### 62.27.5. 試験の口

- `FloorMapDrawn.hide`(`FloorMapHideDrawn`)と口 F の `drawn.hide`(`FloorMapProbe`): 置いた後だけ `{ level, outline, handles: { kind, index, x, y, selected }[], rotate: { x, y, base } | null, gripHover, drag }`、ほかは null。`drag` は `hide.mapDrag()`。

#### 62.27.6. 単体試験の区分

単体試験は test-unit/hide-volume-9.yml の UT-8821〜UT-8827 に置く。

| ID | 対象 | 方法 |
|---|---|---|
| UT-8821 | 水平の判定・輪郭・凸包(§62.27.2) | 純関数 |
| UT-8822 | `layoutMapHide` のモード・形ごとの中身と回転の取っ手の置き場 | 純関数(素朴な写し) |
| UT-8823 | `pickMapHide` の順と半径 | 純関数 |
| UT-8824 | `mapHandleDrag`・`mapMovedHide`・`mapRotatedHide` | 純関数 |
| UT-8825 | 内側の押下のしきい値 | 純関数 |
| UT-8826 | `floor-map.ts`・口・viewport の配線(§62.27.3〜§62.27.5) | 原文の照合 |
| UT-8827 | 持ち手の `mapDragging`(§62.27.4) | `HideSessionInput` |
