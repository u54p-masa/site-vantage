<!-- detailed-design.md のパーツ(§62.15〜§62.23 スペースクリアのセッション・操作パネル)。節番号(§)は通し番号。§62.1〜§62.14 は hide-volume.md、§62.24〜 は hide-volume-fill.md。目次: ../detailed-design.md -->

### 62.15. セッションの状態と遷移(`view/hide-volume-session.ts`)

機能設計 §62.4(パーツ hide-volume-session.md)。移植元は mmview2 の `pc-hide-volume-session.service.ts`・`pc-hide-volume-session-model.ts`(状態と遷移)・`pc-hide-volume-geometry.ts`・`pc-hide-volume-transform.ts`(幾何)・`pc-hide-volume-model.ts`(定数)。状態は 1 つの不変の値 `HideSession` で持ち、遷移は全部このファイルの純関数にする(three にも Angular にも触らない)。signal に載せるのは `HideVolumeService`、入力を遷移へ替えるのは §62.18 の持ち手、と分ける。

#### 62.15.1. 状態

| 項目 | 中身 |
|---|---|
| `kind`・`targetId` | `'create'`(`targetId` は null)か `'edit'`(直している立体の ID) |
| `shape` | 置く前は null。置いた後は `HideSessionShape`: `kind`(`'rect' \| 'polygon'`)・`vertices`(サイト座標の x・y)・`bottom`・`top` |
| `mode` | `HideOpMode` = `'move' \| 'rotate' \| 'relocate' \| 'shape' \| 'attributes'`。始めは `'shape'` |
| `space` | `'site' \| 'object'`(既定 `'object'`)。効くのは矩形の移動・回転だけ |
| `name` | 入力のままの文字列(前後の空白は保存のときに除く) |
| `selected` | 選んだ頂点の番号か null(多角形だけ) |
| `notice` | 知らせの行の理由 `HideNotice`(`'intersect' \| 'vertexLimit' \| 'minVertices'`)か null。次に受け付けた遷移で null に戻す |
| `moveStepMm`・`rotateStepDeg` | 移動量・回転量(既定 10・15) |
| `relocation` | 再配置の選択肢(`RelocationSettings`。既定は model3d-ui.ts の `DEFAULT_RELOCATION`) |
| `before` | 編集前の立体(追加は null) |

不変条件:

- `shape.kind === 'rect'` なら頂点は 4 個で `isHideRect` が真。並びは矩形の向きで (−幅/2, −奥行/2) の隅から反時計回り。角のドラッグは裏返さないので、角の番号はセッションの間ずっと同じ隅を指す。
- `shape.top − shape.bottom ≥ HIDE_SESSION.minHeight`。
- 多角形の `shape` は自己交差しない(拒んだ形は状態に入らない。§62.16)。
- `selected` は多角形で `[0, 頂点の数)` の中か null。矩形では null。

定数 `HIDE_SESSION`(mmview2 `pc-hide-volume-model.ts` と同じ値): 置く矩形の辺 2 m・高さ 1 m、矩形の辺の下限 0.05 m、高さの下限 0.01 m、面積の下限 0.01 ㎡、移動の座標の丸め 0.001 m、角度の丸め 0.1°、移動量 10 mm、回転量 15°、置き場所・再配置を拾う距離の上限 1000 m。

#### 62.15.2. 遷移

```mermaid
stateDiagram-v2
  [*] --> placing: startCreate(null)(区画の「追加」)
  [*] --> placed: startCreate(点)(メニュー)
  [*] --> placed: startEdit(立体)
  placing --> placed: placeRect(点)
  placed --> placed: モードの切り替え・形の変更・名前・ポリゴン化
  placing --> [*]: cancel・排他の終わり
  placed --> [*]: save(saveBlock が null)
  placed --> [*]: cancel・排他の終わり(§62.22)
```

| 関数 | 中身 |
|---|---|
| `startCreateSession(name, at)`・`startEditSession(volume)` | at が null なら置く前、点なら `placeRect` まで済ませた状態。編集は立体の形の種類・頂点・底面・上面・名前で置いた後 |
| `defaultHideRect(p)`・`placeRect(s, p)` | p を中心にサイトの軸に沿った 2 m × 2 m、底面 p.z・上面 底面 + 1 の矩形。p は丸めない。置いた後は s を返す |
| `setMode(s, m)` | 置く前は s のまま。`selected` は保つ。同じモードへの遷移でも知らせを消す(知らせが無ければ同じ物を返す) |
| `setSpace`・`setName`・`setMoveStep`・`setRotateStep`・`setRelocation(s, action)` | 値を替える。`setRelocation` は `nextRelocation` を当てる |
| `toPolygon(s)` | 矩形で形状編集のときだけ、頂点を変えずに `kind` を `'polygon'` にする |
| `withShape(s, shape, notice?)` | 形を置き換える(検査は呼び手)。notice が無ければ null にする |
| `rejectWith(s, notice)` | 形を変えずに知らせだけを置く |

- `shortcutBlock(s)`: 置く前は `'notPlaced'`。`spaceShown(s)`: 置いた後の矩形で、移動か回転のとき。多角形の移動・回転は `space` によらずサイト座標で当てる(値は保つ)。
- `saveBlock(s)`: 上から最初に当たったもの `'notPlaced'`・`'invalidShape'`(面積か高さが下限未満)・`'nameEmpty'`・`'nameTooLong'`(100 コードポイント超)。`nameIssue(name)` は属性編集の欄の下の誤り(同じ判定)。
- `toSavedVolume(s, id, enabled)`: `HideVolume`(名前は前後の空白を除く)。サービスは追加で `enabled` 偽、編集で前の値を渡す。
- `hideSessionGuideKey(s)`: 置く前は `hideVolume.editor.guide.beforePlace`、置いた後はモードによらず `hideVolume.editor.guide.placed`。
- 既定の名前は `nextHideName`(§62.4)を、始める時点の一覧と `nameFor` で当てる(サービスが渡す)。

### 62.16. 形状編集の幾何(`hide-volume-session.ts`)

| 関数 | 中身 |
|---|---|
| `rayToFloor(origin, dir, z)` | 視線と水平面 z の交点の x・y。`\|dir.z\| < 1e-9`・後ろ・カメラから 1000 m を超えるなら null |
| `dragCorner(shape, corner, p)` | 押した時の矩形を `hideRectFrame` で分け、対角 `(corner + 2) % 4` を固定して p を矩形の軸へ写し、辺を求める。動かす角は対角から見て元の側に留め、辺は 0.05 m で止める(越える位置を含む)。丸めない |
| `tryMoveVertex(shape, i, p)` | 多角形の頂点 i を p(丸めない)へ動かした形か、`hideShapeIssue` が当たればその理由 |
| `insertVertex(shape, edge, p)` | 辺 edge の後ろに p(丸めない)を入れた `{ shape, index }`。頂点が 64 個なら `'vertexLimit'`、入れた形が `hideShapeIssue` に当たればその理由 |
| `removeVertex(shape, i)` | 頂点が 3 個なら `'minVertices'`。消した形が `hideShapeIssue` に当たればその理由。成り立てば消した頂点の前の番号(先頭なら 0)を選ぶ |
| `hideShapeIssue(vertices)` | §10.4.4 の `validatePolygon`(volume/polygon.ts)を先頭の頂点からの相対の座標で閉じた形として当て、`'intersect'` と `'tooClose'` を `'intersect'` にまとめて返す。`'tooSmall'` は null(面積は保存の条件で見る)。頂点の上限 64 を先に見る |
| `shapeCenter(shape)` | 矩形は 4 頂点の平均、多角形は面積の重心(面積 0 なら平均)。高さのハンドル・ギズモ・回転の中心・基準点・XYZ 軸に共通 |
| `closestZOnVertical(c, origin, dir)` | c を通る鉛直線と視線の最近接点の Z。視線の水平の成分が sin 15° 未満・最近接点がカメラの後ろなら null(mmview2 `closestZOnVerticalLine`) |
| `metersPerPx(camera, heightPx, distance)` | 透視は 2 × distance × tan(縦の画角 / 2) ÷ heightPx、平行投影は見える高さ ÷ heightPx(mmview2 `cameraMetersPerPixel`) |
| `topFromDrag(shape, top0, delta)` | 高さ h = max(0.01, round(top0 + delta − bottom, 0.001)) として上面 = bottom + h |

- 頂点のドラッグ: 移動のたびに押した時の形から `tryMoveVertex` を求め、成り立てば `setShape(形, null)`、拒めば形は最後に受け付けたまま `rejectWith(理由)` で知らせを出す。ドラッグは続け、受け付けられる位置へ戻ると追う。離した時点では何もしない(戻さない)。
- 中点のドラッグ: 押した後の最初の移動で `insertVertex` を当てる(px のしきい値なし)。成り立てばその頂点を選び、以後は足した後の形を押した時の形とした頂点のドラッグになる。拒めば `rejectWith(理由)` してドラッグを終える(頂点は足さない)。動かさずに離した中点は何もしない。
- 角のドラッグは検査しない(辺の下限で止めるので自己交差しない)。
- 高さのドラッグの換算: 押した時点で `closestZOnVertical(上面の中心, 視線)` が値 z0 を返せば鉛直線の式に決め、移動のたびに delta = z − z0(null の移動は捨てる)。z0 が null なら画面の式に決め、係数 k = `metersPerPx(カメラ, 画面の高さ, カメラから上面の中心までの距離)` を押した時点で固定して delta = (押した y − 今の y) × k。k が有限の正でなければ高さのハンドルを掴まない(§62.18)。決め方はドラッグの間変えない。
- Esc・取り消しは押した時の形へ戻す。中点で足した頂点があれば、先に選択を外してから形を戻す(`selectVertex` が知らせを消すため)。
- 判定は 64 頂点で O(n²) の辺の組だが、移動は描画のフレームごとに高々 1 回(§62.18)なので負荷にならない。

### 62.17. 移動・回転・再配置

#### 62.17.1. 代理の物とギズモ

- ギズモは 3D モデルの `TransformGizmo`(view/model3d/gizmo.ts)の別の実体を持ち手が持つ。3D モデルの調停の実体を借りない(借りると選択・メニュー・行の変形の確定と絡む)。
- 代理の物は持ち手が持つ 1 つの `Object3D`(シーンに入れない)。姿勢は `hideProxyPose(shape)`: 位置は底面の高さの `shapeCenter`、向きは矩形なら `hideRectFrame` の角、多角形は 0。ドラッグしていない間は描く前にいつも形から置き直す。
- gizmo.ts: `axes: ReadonlySet<GizmoAxis> | null`(既定 null = 全部。含まない軸のハンドル・当たり・補助線を出さない)。セッションは回転で `{ z }`、移動で null。尺度のモードは使わない。`space` は矩形の移動・回転で `space === 'object'` なら `'local'`、ほかは `'world'`。
- gizmo.ts の見た目(3D モデルのギズモも同じ): 回転の輪と向きの矢印の素材を `createSelfOccludingOverlayMaterial`(mmview2 `cad-transform-gizmo.ts` の写し。`depthTest`・`depthWrite` 真で、頂点シェーダが clip の z を `mix(z, −w, 0.999)` で近平面へ寄せる。点群とモデルより手前に出たまま、輪の奥側の半分を手前の半分が隠す)にする。平行投影の大きさの係数 `GIZMO_ORTHO_SIZE_FACTOR` は 0.2。

| 関数 | 中身 |
|---|---|
| `translateHideShape(shape, d)` | 矩形は中心を、多角形は各頂点を (d.x, d.y) 動かして 0.001 m に丸め、底面・上面に d.z を足して 0.001 m に丸める。矩形は `hideRectVertices` で作り直す |
| `rotateHideShape(shape, deg)` | 矩形は向きを round(今の角 + deg, 0.1°) にして中心・幅・奥行を保って作り直す。多角形は `shapeCenter` のまわりに round(deg, 0.1°) 回した頂点を 0.001 m に丸め、`hideShapeIssue` に当たるか面積が 0.01 ㎡ 未満なら null |
| `shapeFromProxy(s0, p0, p, mode)` | 押した時の形 s0 と代理の姿勢 p0 から、今の姿勢 p の結果 `{ shape, pose }` か null。移動は `translateHideShape(s0, p − p0)`、回転は (p.deg − p0.deg を ±180° に収めた角)で `rotateHideShape`。`pose` は代理へ書き戻す姿勢で、位置は結果の形の `hideProxyPose`、角は矩形なら結果の向き、多角形なら p0.deg + 丸めた角 |

- ドラッグの途中(`onChange`): `shapeFromProxy` が値を返せば `setShape(shape)` と代理の書き戻し(ギズモの見た目と形をずらさない)、null(多角形の回転の拒否)なら形はそのまま、代理を直前に受け付けた姿勢へ戻す。知らせは出さない。
- Esc・pointercancel・ダイアログでの停止: `gizmo.cancel()` で代理の物を戻し、形を s0 へ戻す。

#### 62.17.2. 欄の ± と数値

- `nudgeMove(s, axis, sign)`: 移動量(mm ÷ 1000)× sign を、矩形の OBJECT 座標なら矩形の軸(X = u、Y = u を 90° 回した向き)、ほかはサイトの軸に沿った d にして `translateHideShape`(Z はいつもサイトの Z)。
- `nudgeRotate(s, sign)`: `rotateHideShape(shape, 回転量 × sign)`。null なら s のまま。X・Y の ± は押せない(理由 `horizontalOnly`)。
- 量の欄は `input` のたびに値を読み、有限の正の数なら `setMoveStep`・`setRotateStep`、ほかは捨てる(`min`・`step` の属性は付けない)。プリセットは 3D モデルの欄(`MOVE_PRESETS`・`ROTATE_PRESETS`)と同じ。

#### 62.17.3. 再配置

- 受ける: 再配置のモードで、Ctrl(Meta)+ 左ボタンの押下の時点と、`dblclick` の時点(§62.18)。どちらも `relocateHide(s, hit, normal)` を呼ぶ口 `#relocateAt(x, y)` で、拾えたら真を返す。
- 拾う源: `groundPickable()` だけ(呼ぶたびに読む `SiteViewController.groundPickable`。点群の表示は点群の点、パノラマの表示は今のパノラマの奥行きの画像の面。§21.4.4。3D モデルの面と立体の枠線は入れない)。当たりが無い・カメラから 1000 m を超えるなら偽。
- 平行投影のときは 1000 m の上限を見ない(光線の起点を視点の後ろ `ORTHO_DEPTH_M`(300 m)に下げるため、起点からの距離が上限の意味を持たない)。
- 選択面に合わせるの法線: 当たりの種類が `cloud` なら `fitPlaneAt(drawnNodes, query, point)` で、求まらなければ 3D モデルと同じ帯(`planeFitFailed`)を出し、回さずに移動だけを当てる。ほか(パノラマの面 `pano`)は当たりの `normal`(無ければ null で、帯を出さずに移動だけ)。3D モデルの再配置(§14.7.1)と同じ。
- 当て方: 代理の物を形から置き、`relocationPlan`(relocation.ts)へ `RelocationTarget` = 代理の位置・向き・尺度 1・局所の箱 `hideLocalBox(shape)`・`axisPoint: { x: 0, y: 0 }` を渡す。`plan.rotation` があれば Z 軸まわりの角にして `rotateHideShape` を先に当て(多角形で null なら回転を捨てる)、回した後の形で `relocationPivotPoint` を求め直し、押した点までの差に `relocationOffset`(移動制限のマスクと不感帯)を当てて `translateHideShape` を当てる。形が変わらなくても、拾えたら受けたとする。
- relocation.ts の変更: `RelocationTarget.axisPoint?`(上面中心・下面中心の局所の x・y)を足し、`pivotLocalPoint(box, pivot, axisPoint?)` は `'top'`・`'bottom'` でそれを使う(無ければ箱の中心。3D モデルは渡さない)。スペースクリアは局所の原点が面積の重心なので (0, 0) を渡す。
- 局所の箱: 矩形は (±幅/2, ±奥行/2, 0〜高さ)。多角形は頂点 − 重心のサイトの軸に沿った外接箱 × (0〜高さ)。±X・±Y の面の中心はこの箱で決まる(機能設計 §62.4.6)。
- 姿勢補正: `levelHorizontal` はいつも偽で渡す。`alignToFace` は `relocationAlignAngle` が Z 軸まわりの角だけを返すので、そのまま使える。
- `hidePivotPlate(shape, pivot)`: 基準点が `origin` 以外のとき、局所の箱のその面の 4 隅のサイト座標(基準面の板)。`origin` なら null。
- `hideRelocationAxes(s)`: 再配置のモードで置いた後なら `{ origin, deg, size }`(origin は底面の高さの `shapeCenter`、deg は `hideProxyPose` の角、size は矩形の幅・奥行・高さ、多角形はサイトの軸の外接箱の寸法と高さ)、ほかは null。長さは層が `relocationAxisLength(size)`(model3d-layer.ts)で決める。

### 62.18. 入力の持ち手(`view/hide-volume-handles.ts` の `HideSessionInput`)

- `PointerClaim` を実装し、`SiteViewController.useHideSession(claim)` で持ち手の列の先頭へ入れる(描画とセッションは同時に無い)。セッションの間は列のクロップの持ち手を `down` で偽を返す包みに替える。
- 口 `HideSessionInputDeps`: `session()`・`setShape(shape, notice)`・`reject(notice)`・`selectVertex(i)`・`place(p)`・`removeSelected()`・`camera()`・`size()`・`pickQuery(x, y)`・`project(p)`・`groundPickable()`・`drawnNodes()`・`gizmo`・`layer`(§62.19)・`otherGizmoHit(x, y)`・`planeFitFailed()`・`requestRender()`。
- `down(x, y, time, press)`: 左でなければ偽。次の順に先に当てはまったものが取る。
  1. セッションのギズモ(移動・回転のモードで付いている)に当たれば、そのドラッグを始めて真。
  2. `otherGizmoHit(x, y)`(選んでいる 3D モデルのギズモ)が真なら偽を返し、列の後ろの 3D モデルの持ち手に渡す。
  3. 再配置のモードで `press.ctrl` なら `#relocateAt(x, y)` の結果を返す(真ならその押下の移動・離すは何もしない = 視点を動かさない)。
  4. 形状編集のモードで `pickHideHandle` が当たれば、そのドラッグを始めて真(修飾キーは見ない)。高さのハンドルで換算の係数が求まらなければ偽。
  5. どれでもなければ偽。
- `#grabbed`: 押下のたびに偽にし、4 で取ったときだけ真にする。
- `dblclick(x, y)`: `#grabbed` なら真(ほかへ渡さない)。再配置のモードなら `#relocateAt(x, y)` の結果。ほかは偽。
- `click`: 置く前で左のときだけ、`pickNearest([groundPickable()], query)` で拾えたら `place(点)`。
- `move`: ドラッグの移動を控え、描く前(`prepareFrame`)に高々 1 回当てる。`up`: 控えた移動を当ててからドラッグを終える(ギズモは `gizmo.end()`、ハンドルは何もしない)。
- `key`: ドラッグ中の Escape はそのドラッグを押した時の形へ戻して真。形状編集で多角形の頂点を選んでいるときの Delete・Backspace は `removeSelected()` で真。`dragging` はハンドル・ギズモのドラッグの間だけ真。
- `cancel`・`passCancel`: ドラッグを押した時の形へ戻す。`lookDelayPx` は 0。
- `hover`: セッションのギズモのハイライトだけを替える。`cursor()` はいつも空(カーソルの形は変えない)。
- `prepareFrame()`: 控えた移動を当て、代理の物とギズモの付け外し(移動・回転のモードで置いた後だけ `attach`)と `gizmo.update(camera)`、`placeHideHandles` の結果・頂点の印・基準面の板・`hideRelocationAxes` を層へ渡す。
- 3D モデルの調停の `step` は使わない: 押下の時点で受ける再配置と `dblclick` の再配置は、離すまで待つ `relocateHold` とクリックの間隔で見るダブルクリックの判定と合わないため。
- パノラマの表示: ナビゲータは入力を受けないので、`SiteViewController.useHideSession` が同じ包みをパノラマの表示の持ち手の列 `panoClaim` の先頭(3D モデルのギズモより先)にも入れ、`PanoViewController` が押下・移動・離す・取り消し・ホバー・`dblclick`・Delete / Backspace のキーをそれへ渡す(§21.4.3・§21.4.4)。拾う源は `groundPickable()` が奥行きの画像の面を返す。置く前のクリックは `PanoViewController` の口 `surfaceClick?(x, y, hit): boolean` で受け、viewport.ts が置く前なら当たりの面の点で `place` して真を返す(`click` は呼ばれない)。ハンドルのドラッグの視線は `pickQuery`(パノラマの表示ではナビゲータの視点 = 撮影位置と見回しの向き)から取るので、点群の表示と同じ式で決まる。

#### 62.18.1. ハンドルの置き場と当たり

| 関数 | 中身 |
|---|---|
| `placeHideHandles(s, project)` | 形状編集のモードで置いた後だけ。多角形は頂点(`vertex`)と全部の辺の中点(`mid`)、矩形は角(`corner`)、両方に高さ(`height`。上面の高さの `shapeCenter`)。`project(p)` が null(視点が無い・写した深度が −1〜1 の外 = カメラの後ろ)のものは除く |
| `pickHideHandle(handles, x, y)` | 頂点・角(半径 `HIDE_HANDLE_HIT_PX.point` 14 px)→ 高さ(`height` 16 px)→ 中点(14 px)の順で、前の種類に当たればそれを採る。同じ種類は近いもの |
| `hideMarkerPoints(s)` | 多角形で形状編集以外のモードのときの頂点の印の位置(掴めない)。three に触らないので `hide-volume-session.ts` に置き、`hide-volume-handles.ts` から再 export する |

### 62.19. ハンドルの層(`view/hide-volume-handles.ts` の `HideHandleLayer`)

| 描くもの | 見た目(`HIDE_HANDLE_STYLE`。mmview2 `pc-hide-volume-scene.ts` の値) |
|---|---|
| 頂点 | 水色 `0x00e5ff` の塗りの円、直径 24 px |
| 辺の中点 | 頂点と同じ円で不透明度 0.4 |
| 選んだ頂点 | 白の 36 px の上に `0xff3d00` の 30 px |
| 矩形の角 | 水色の塗りの四角 12 px(内側に別の四角を重ねない) |
| 頂点の印(形状編集以外) | 水色の円、6 px |
| 高さのハンドル | 水色の箱(画面で幅 22 px、厚さはその 0.6 倍)と、箱の辺を白で描く線(`EdgesGeometry`)。ドラッグの間は箱を `0xff3d00` |
| 基準面の板 | `hidePivotPlate` の 4 隅の面を `0xff6600`・不透明度 0.6、両面 |
| 再配置の XYZ 軸 | `createAxesHelper('sv-hide-volume-axes')`(model3d-layer.ts)を `hideRelocationAxes` の位置と Z 軸まわりの角に置き、`applyAxesLength(axes, relocationAxisLength(size))` |

- 口: `group`(名前 `sv-hide-volume-handles`)・`update(view)`(`HideHandleView` = `camera`・`heightPx`・`handles`・`markers`・`heightDragging`・`plate`・`axes`。null で全部消す)・`probe()`・`dispose()`。円と四角はカメラへ向けた面を、`metersPerPx` で画面の px の大きさに縮める。
- 全部 `depthTest` 偽・`depthWrite` 偽・`renderOrder` は `OVERLAY_RENDER_ORDER` を基に、基準面の板と軸が +0、ハンドルと印が +1、重ねて描く内側(選んだ頂点の 30 px・高さの箱の縁の線)が +2。切り取りの平面は当てない。`raycast` を空にする。
- 高さのドラッグ中の水色の上面はこの層に置かない(深度を比べて点群に隠れるので、塗りの層が描く。§62.24.6)。
- 群は `engine.scene` に置く。ギズモの `root` は 3D モデルの層の `overlay` へ足す(光源と描く順を 3D モデルのギズモと共有する)。

### 62.20. 操作パネル(`app/hide-volume-ops-panel.ts`)

#### 62.20.1. 構成

- 部品 `sv-hide-volume-ops-panel`(入力なし)。中身・class・CSS の値は mmview2 の `pc-hide-volume-op-body.html`・`.scss` の並びと値に、ショートカットの並べ方は `mode-shortcut-layout.ts`、プリセット・アイコンは `model3d-ui.ts`、アイコンの部品は `Model3dIcon` を共有する。
- 見出し(題・姿の切り替え・閉じる)は宿が持つ: 窓は移動ハンドル(§62.21.2)、埋め込みは区画の `.embed-header`(§62.21.3)。部品はスクロールする中身だけを描く。
- 3D モデルの操作パネルを入力で切り替えて使い回さない: 行・場面のサービス・干渉チェック・関節に部品全体が結び付いていて、口を足すと両方の試験が絡む。共有するのは純関数・定数・アイコン・見た目だけ。
- 状態はサービスの `session()` を読み、操作はサービスの口を呼ぶ。部品が持つのはショートカットの行の位置と展開だけ。

#### 62.20.2. 要素と押せる条件

上から次の順に置く(機能設計 §62.4.2)。

| 要素(`data-testid`) | 条件と理由 |
|---|---|
| ショートカット `hide-volume-mode-<move\|rotate\|relocate\|shape\|attributes>` | 置く前は全部 `aria-disabled`、理由 `hideVolume.editor.reason.notPlaced` |
| `hide-volume-mode-prev`・`-next`・`-expand` | いつも押せる(置く前も)。下に区切り線 |
| 座標系 `hide-volume-space-site`・`-object` | `spaceShown` のときだけ |
| 移動の欄 `hide-volume-move-step`・`-move-preset`・`hide-volume-move-<x\|y\|z>-<plus\|minus>` | 移動のモード |
| 回転の欄 `hide-volume-rotate-step`・`-rotate-preset`・`hide-volume-rotate-<x\|y\|z>-<plus\|minus>` | 回転のモード。x・y は `aria-disabled`、理由 `reason.horizontalOnly` |
| 再配置の欄 `hide-volume-reloc-limit-<vertical\|horizontal>`・`-reloc-pivot`・`-reloc-level`・`-reloc-align` | 再配置のモード。level は `aria-disabled`、理由 `reason.alwaysLevel`。案内は `model3d.ops.relocateGuide` |
| 選んだ点を削除 `hide-volume-delete-point` | 多角形で形状編集。`.reloc-btn.delete-selected` の絵なしの文字(13 px)。未選択は `reason.selectPoint`、3 頂点は `reason.minVertices` で押せない |
| 名前 `hide-volume-name-input`・誤り `hide-volume-name-error` | 属性編集。ラベル `hideVolume.editor.nameLabel` の後に `<span class="required">*</span>`。`maxlength` を付けない。誤りは `nameIssue` |
| 案内文 `hide-volume-guide` | モードの欄の下。`hideSessionGuideKey` の文 |
| 領域をポリゴンにする `hide-volume-convert-polygon` | 案内文の下。矩形で形状編集のときだけ。`.btn.convert-polygon`(`display: inline-flex`・`align-self: flex-start`・間 4 px、絵 14 px・文字 10 px)。ツールチップ `convertPolygonTip` |
| 知らせ `hide-volume-ops-notice` | `session.notice` があるときだけ。`role="status"` |
| キャンセル `hide-volume-cancel`・保存 `hide-volume-save` | `.save-row`(`padding-top: 6px`・`border-top: 1px solid var(--border)`・`margin-top: -3px`)。保存は `saveBlock` が null のときだけ押せ、そうでなければ理由 |

- 押せないボタンは `aria-disabled` で描き、クリックのハンドラの先頭で捨てる。名前と理由の吹き出しは `svTooltip`、理由の文は `.float-btn-reason` の見えない要素に置いて `aria-describedby` で指す(§62.10.2)。
- 理由の文のキー: `notPlaced` → `reason.notPlaced`、`invalidShape` → `reason.invalidShape`、`nameEmpty` → `name.empty`、`nameTooLong` → `name.tooLong`。知らせ: `intersect` → `reject.intersect`、`vertexLimit` → `reject.vertexLimit`、`minVertices` → `reject.minVertices`(どれも `hideVolume.editor.` の下)。
- 知らせの `data-testid` を区画の知らせの行(`hide-volume-notice`)と分けるのは、埋め込みのときに両方が同じ区画の中に出るため。

#### 62.20.3. 案内文

| 状態 | キー | ja |
|---|---|---|
| 置く前 | `hideVolume.editor.guide.beforePlace` | 点群をクリックすると、その位置に 2 m × 2 m の矩形のスペースクリアを置きます。 |
| 置いた後(モードによらない) | `hideVolume.editor.guide.placed` | ギズモ・数値の欄・角のドラッグで形を整えます。形状編集のモードの「領域をポリゴンにする」で多角形にできます。 |

- en は mmview2 の辞書の `editor.guide.beforePlace`・`editor.guide.placed` の値を写す。

### 62.21. 浮く窓と埋め込み

#### 62.21.1. 設定 `panels.hideVolume`

- `HideVolumePanelSettings` = `dock`(`'embed' \| 'float'`)・`x`・`y`・`width`(§64.2 の `Model3dPanelSettings` と同じ範囲と意味)・`embedHeight`(null は既定の式)・`fill`(§62.24.7)。既定 `{ dock: 'embed', x: 12, y: 12, width: 280, embedHeight: null, fill: 'bottom' }`。x・y は 3D 表示(`sv-viewport` の箱。canvas と同じ)の左上からの px。
- `parseHideVolumePanelPatch` は知らないキー・範囲の外で null。`embedHeight` は null か `SETTINGS_LIMITS.hideVolumeEmbed`(100〜20000)。読み直し `readHideVolumePanel` は §64.2 の `readModel3dPanel` と同じ落とし方。
- 3D モデルの `panels.model3d` と別の行にする(姿と位置を別に覚える)。

#### 62.21.2. 窓(`app/hide-volume-floating.ts`)

- 部品 `sv-hide-volume-floating`。app-shell.ts の外枠に `<sv-model3d-floating />` と並べて置く。出す条件はセッションがあり、`dock === 'float'` で、サイトを開いている。
- 構成・CSS・中央パネルの箱の読み方・位置と幅の挟み方・ドラッグと伸縮の保存の契機は `Model3dFloating`(§64.5)の写しで、純関数は `model3d-dock/floating-layout.ts` を共有する。違い: 移動ハンドルの題はセッションの題、右端は `.dock-btn` と `.close-btn` だけ、閉じるは `hide.cancel()`(ツールチップと `aria-label` は `hideVolume.editor.close`)、題のダブルクリックは `viewSession()`、保存先は `panels.hideVolume`。
- 3D モデルの窓を中身の差し替えで汎用にしない: 出す条件・題・右上のボタン・保存の鍵が全部違い、§64 の試験と原文照合を作り直すことになる。
- テスト ID: `hide-volume-floating`(`data-x`・`data-y`)・`hide-volume-floating-head`・`hide-volume-panel-dock`・`hide-volume-floating-close`。中は `<sv-hide-volume-ops-panel />`。

#### 62.21.3. 埋め込みと分割ハンドル(`hide-volume-panel.ts`)

- 区画の一覧の下に、`embedShown` = セッションがあり `dock === 'embed'` のとき、分割ハンドル `hide-volume-embed-split` と箱 `hide-volume-embed`(高さを px で当てる)を置く。箱の中は `.embed-header`(スクロールの外。高さ 26 px・`padding: 0 4px 0 6px`・下の線、題 `.embed-title`(`hide-volume-ops-title`。13 px・太さ normal・`margin-right: 56px`・ダブルクリックで `viewSession()`)、`hide-volume-panel-float`、`hide-volume-ops-close`(ツールチップ `hideVolume.editor.close`))と、スクロールする `.embed-body` の中の `<sv-hide-volume-ops-panel />`。
- 分割ハンドル `.embed-splitter`: 高さ 10 px・`margin: -2px 0`・`cursor: row-resize`、`::before` で中央に 1 px の線、`::after` で 24 × 2 px の握り(`var(--muted)`、ホバーで `var(--accent)`)。値は mmview2 `panel-embed-split.ts`。
- 高さ: `resolveHideEmbedHeight(candidate, bodyHeight)`(mmview2 `resolveModel3dEmbedHeight` の写し)。ハンドルの高さ 6 px(10 − 2 − 2)・両側の最小 100 px・既定は min(区画の本体の高さ ÷ 3, 500)。本体の高さが足りなければ半々、ハンドルの高さ以下なら null(出さない)。
- ドラッグ: ハンドルの左ボタンの `pointerdown` で捕捉し、移動の間は暫定値だけを替え、`pointerup`・`pointercancel`・`lostpointercapture` のどれかで 1 回だけ、出ている高さを 100〜20000 に挟んで `panels.hideVolume.embedHeight` へ保存する。本体の高さは区画の host 要素の `ResizeObserver` で読む。

### 62.22. メニュー・入口・排他

- `ViewMenu`: `ViewMenuItem` に `'hideVolume'`、入力 `clearSpace`。項目 `view-menu-hide-volume`・アイコン `clearSpace`・文言 `hideVolume.menu.add`。`place` が偽でも `clearSpace` が真なら開く。順は「矩形を追加」の後。
- viewport.ts の `MenuState.clear`: 点群の表示は `openMenu` で `pickNearest([controller.cloudPickable], query)` を拾い直し、パノラマの表示は当たりの面をそのまま使う。`hide.canStart()` のときだけ置く。セッションの間はどちらの表示でもメニューを開かない。
- `menuChosen('hideVolume')`: `hide.startCreate(clear.point)`。姿が埋め込みなら `panels.right` を `{ open: true, section: 'hideVolume' }` にする。
- 3D モデルの持ち手の退き方: `Model3dControllerDeps.gizmoOnly?()` を足し、viewport.ts は `() => hide.editing()` を渡す。`ArbiterContext.gizmoOnly?: boolean` が真の間、`step` はギズモの当たりの押下だけを受け、Ctrl の再配置・クリックの選択・メニューを出さない(`measureTool` と違い、ギズモを隠さず当たりも取る)。`measureTool` の述語は「計測の道具・描画の間」。
- `Model3dController.gizmoHitAt(x, y)`: 計測の道具の間でなければ、ギズモを同期して `hitTest` に当たるか。スペースクリアの持ち手が順 2 に使う。
- `HideVolumeService` の口 `beforeStart()`(app.config.ts): `MeasureService.tool.set(null)` だけ(3D モデルの選択は外さない)。
- 終わらせる effect(app.config.ts。`cancel()`): `VolumeService.measuring()` が真になった、`MeasureService.tool()` が null でなくなった。3D モデルの選択の変化では終えない。サイト・インスタンスの切り替えは `follow` が終える。
- 始められない条件(`canStart`): サイトを開いていない・サイトの箱が無い・セッションの間・体積の計測の間・描画(§69)の間。区画の「追加」・行の編集・メニューの項目は全部 `canStart` を見る。
- 描画の「描画を編集」(`model3d-row-draw-edit`)はセッションの間 `aria-disabled`。
- ホバーを消す effect: 右パネルが閉じる・区画が `hideVolume` でなくなったら `setHover(null)`。
- `dblclick` の配線: `PointerClaim.dblclick?(x, y): boolean` を足す。`CloudNavigator.attach` は canvas の `dblclick` で、入力が有効なら `pointerClaim.dblclick` を呼ぶ。`combineClaims` は列を先から問って最初に真を返した持ち手で止め、`SiteViewController` の包み(`#cursorAfter`・クロップの包み)は `dblclick` をそのまま渡す。3D モデルの持ち手は持たない(ダブルクリックの再配置は調停が押下と離すから判定する)。

### 62.23. 試験の口(セッション)

- `HideVolumeProbe` のキー: `outlines`・`preview`(§62.14.8)・`session`・`handles`・`gizmoHandles`・`proxy`・`plate`・`axes`・`hoverId`・`panel`・`fill`(§62.24.9)。`parseHideVolumeProbe` は全部のキーを確かめる。
- `session`: null か、`kind`・`targetId`・`placed`・`mode`・`space`・`shape`(`'rect' \| 'polygon' \| null`)・`vertices`・`bottom`・`top`・`name`・`selected`・`saveBlock`・`notice`(`HIDE_PROBE_NOTICES` = `intersect`・`vertexLimit`・`minVertices` か null)・`shortcutsEnabled`・`topFill`(高さのドラッグの間だけ真)・`dragging`(`'corner' \| 'vertex' \| 'mid' \| 'height' \| 'gizmo' \| null`)。置く前は `bottom`・`top` が null、`vertices` が空。
- `handles`: `{ kind, index, x, y, selected }` の列(`view-canvas` の左上からの画面の px。`placeHideHandles` の最後の結果)。矩形の角の `index` 0〜3 は局所の符号 (−,−)・(+,−)・(+,+)・(−,+)。中点 i は頂点 i と i + 1 の間。
- `gizmoHandles`: 3D モデルの口 `model3d()` の `gizmoHandles` と同じ形(`gizmoProbeHandles(gizmo, px)` を共有)。`proxy`: ギズモを付けている間の代理の `{ position, deg }`、付けていなければ null。
- `plate`・`axes`: 基準面の板・再配置の XYZ 軸を出しているか。`hoverId`: 枠線をマゼンタにしている立体の ID か null。
- `panel`: `dock`・`x`・`y`・`width`・`embedHeight`(設定の値)と `shown`(`'float' \| 'embed' \| null`)。
