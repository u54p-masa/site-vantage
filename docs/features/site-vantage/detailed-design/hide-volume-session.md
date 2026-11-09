<!-- detailed-design.md のパーツ(§62.15〜§62.23 スペースクリアのセッション・操作パネル)。節番号(§)は通し番号。§62.1〜§62.14 は hide-volume.md、§62.24〜 は hide-volume-fill.md。目次: ../detailed-design.md -->

### 62.15. セッションの状態と遷移(`view/hide-volume-session.ts`)

機能設計 §62.4。移植元は mmview2 の `pc-hide-volume-session.service.ts`(状態と遷移)・`pc-hide-volume-geometry.ts`(幾何)・`pc-hide-volume-model.ts`(定数)。状態は 1 つの不変の値 `HideSession` で持ち、遷移は全部このファイルの純関数にする(three にも Angular にも触らない)。signal に載せるのは `HideVolumeService`、入力を遷移へ替えるのは §62.18 の持ち手、と分ける。

#### 62.15.1. 状態

| 項目 | 中身 |
|---|---|
| `kind`・`targetId` | `'create'`(`targetId` は null)か `'edit'`(直している立体の ID) |
| `shape` | 置く前は null。置いた後は `HideSessionShape`: `kind`(`'rect' \| 'polygon'`)・`vertices`(サイト座標の x・y)・`bottom`・`top` |
| `mode` | `HideOpMode` = `'move' \| 'rotate' \| 'relocate' \| 'shape' \| 'attributes'`。始めは `'shape'` |
| `space` | `'site' \| 'object'`(既定 `'object'`)。効くのは矩形の移動・回転だけ |
| `name` | 入力のままの文字列(前後の空白は保存のときに除く) |
| `selected` | 選んだ頂点の番号か null(多角形だけ) |
| `notice` | 知らせの行の理由 `HideNotice`(`'intersect' \| 'tooClose' \| 'vertexLimit' \| 'minVertices'`)か null。次の遷移で null に戻す |
| `moveStepMm`・`rotateStepDeg` | 移動量・回転量(既定 10・15) |
| `relocation` | 再配置の選択肢(`RelocationSettings`。既定は model3d-ui.ts の `DEFAULT_RELOCATION` と同じ値) |
| `before` | 編集前の立体(`HideVolume`。追加は null)。キャンセルで捨てるだけで、戻すのは一覧が元のままだから |

不変条件:

- `shape.kind === 'rect'` なら頂点は 4 個で、`isHideRect`(§62.2)が真。並びは矩形の向きで (−幅/2, −奥行/2) の隅から反時計回り。角のドラッグは裏返さないので、角の番号はセッションの間ずっと同じ隅を指す。
- `shape.top − shape.bottom ≥ HIDE_SESSION.minHeight`。
- `selected` は多角形で `[0, 頂点の数)` の中か null。矩形では null。

定数 `HIDE_SESSION`(mmview2 `pc-hide-volume-model.ts` と同じ値): 置く矩形の辺 2 m・高さ 1 m、矩形の辺の下限 0.05 m、高さの下限 0.01 m、面積の下限 0.01 ㎡、座標の丸め 0.001 m、角度の丸め 0.1°、移動量 10 mm、回転量 15°、置き場所を拾う距離の上限 1000 m。

#### 62.15.2. 遷移

```mermaid
stateDiagram-v2
  [*] --> placing: startCreate(null)(区画の「追加」)
  [*] --> placed: startCreate(点)(メニュー)
  [*] --> placed: startEdit(立体)
  placing --> placed: placeRect(点)
  placed --> placed: モードの切り替え・形の変更・名前・ポリゴン化
  placing --> [*]: cancel
  placed --> [*]: save(saveBlock が null)
  placed --> [*]: cancel・排他の終わり(§62.22)
```

| 関数 | 中身 |
|---|---|
| `startCreateSession(name, at)` | at が null なら置く前、点なら `placeRect` まで済ませた状態 |
| `startEditSession(volume)` | 立体の形の種類・頂点・底面・上面・名前で、置いた後の状態 |
| `placeRect(s, p)` | 置く前のときだけ、p を中心にサイトの軸に沿った 2 m × 2 m、底面 p.z・上面 底面 + 1 の矩形を置く。中心の x・y と底面は 0.001 m に丸める。置いた後は s を返す |
| `setMode(s, m)` | 置く前は s のまま。`selected` は保つ(形状編集へ戻ったときに選んだままにする。mmview2 と同じ) |
| `setSpace`・`setName`・`setMoveStep`・`setRotateStep`・`setRelocation(s, action)` | 値を替える。`setRelocation` は model3d-ui.ts の `nextRelocation` を当てる |
| `toPolygon(s)` | 矩形で形状編集のときだけ、頂点を変えずに `kind` を `'polygon'` にする(頂点の並びが §62.15.1 の不変条件どおりなので、機能設計 §62.4.4 の順がそのまま出る) |
| `withShape(s, shape, notice?)` | 形を置き換える(ドラッグの途中と確定。検査は呼び手) |

- `shortcutBlock(s)`: 置く前は `'notPlaced'`、ほかは null。`spaceShown(s)`: 置いた後の矩形で、移動か回転のとき。多角形の移動・回転は `space` によらずサイト座標で当てる(値は保つ)。
- `saveBlock(s)` → `HideSaveBlock` か null。上から最初に当たったもの: `'notPlaced'`、面積が下限未満か高さが下限未満で `'invalidShape'`、`name.trim()` が空で `'nameEmpty'`、100 文字(コードポイント)を超えて `'nameTooLong'`。
- `nameIssue(name)`: 属性編集の欄の下に出す `'nameEmpty' \| 'nameTooLong'` か null(`saveBlock` と同じ判定)。
- `toSavedVolume(s, id, enabled)`: `HideVolume`(名前は前後の空白を除く・`shape` は `shape.kind`)。
- `hideSessionGuideKey(s)`: 案内文のキー(§62.20.3)。
- 既定の名前は view/hide-volume.ts の `nextHideName`(§62.4)を、始める時点の一覧と `nameFor` で当てる(サービスが渡す)。

### 62.16. 形状編集の幾何(`hide-volume-session.ts`)

| 関数 | 中身 |
|---|---|
| `rayToFloor(origin, dir, z)` | 視線と水平面 z の交点の x・y。`|dir.z| < 1e-9`・後ろ・カメラから 1000 m を超えるなら null |
| `dragCorner(shape, corner, p)` | 押した時の矩形を `hideRectFrame`(§62.2)で中心・軸・幅・奥行に分け、対角 `(corner + 2) % 4` を固定し、p を矩形の軸へ写して辺を求める。動かす角は対角から見て元の側に留め、辺は 0.05 m で止める(反対の側へ越える位置を含む)。丸めるのは辺の長さ(0.001 m)だけで、作り直した 4 頂点(§62.15.1 の順)の座標は丸めない(回した矩形を矩形のまま保つため) |
| `moveVertex(shape, i, p)` | 多角形の頂点 i を p(0.001 m に丸め)へ。検査しない |
| `insertVertex(shape, edge, p)` | 辺 edge の後ろに p を入れ、`{ shape, index }`。頂点が 64 個なら `'vertexLimit'` |
| `removeVertex(shape, i)` | 頂点が 3 個なら `'minVertices'`。消した後に `hideShapeIssue` が当たればその理由。成り立てば消した頂点の前の番号(先頭なら新しい先頭 0)を選ぶ |
| `hideShapeIssue(vertices)` | §10.4.4 の判定 `validatePolygon`(volume/polygon.ts)を先頭の頂点からの相対の座標で閉じた形として当て、`'tooSmall'` は null とする(面積は保存の条件で見る)。頂点の上限は 64 で先に見る |
| `shapeCenter(shape)` | 矩形は 4 頂点の平均、多角形は面積の重心(面積 0 なら平均)。高さのハンドル・ギズモ・回転の中心・寄せる球に共通 |
| `closestZOnVertical(c, origin, dir)` | c を通る鉛直線と視線の最近接点の Z。視線の水平の成分が sin 15° 未満・最近接点がカメラの後ろなら null(mmview2 `closestZOnVerticalLine` と同じ式) |
| `metersPerPx(camera, heightPx, distance)` | 透視は 2 × distance × tan(縦の画角 / 2) ÷ heightPx、平行投影は見える高さ ÷ heightPx(mmview2 `cameraMetersPerPixel`) |
| `topFromDrag(shape, top0, delta)` | 高さ h = max(0.01, round(top0 + delta − bottom, 0.001)) として上面 = bottom + h |

- 高さのドラッグの換算: 押した時点で `closestZOnVertical(上面の中心, 視線)` が値 z0 を返せば鉛直線の式に決め、移動のたびに delta = z − z0(null を返した移動は捨てる)。z0 が null(視線と鉛直の成す角が 15° 未満か、押した位置の `pickQuery` が null で視線を作れない)なら画面の式に決め、係数 k = `metersPerPx(カメラ, 画面の高さ, カメラから上面の中心までの距離)` を押した時点で固定して delta = (押した y − 今の y) × k。決め方はドラッグの間変えない(途中で式が替わると上面が跳ぶため)。
- 角・頂点・中点のドラッグは押した時の形を控えて毎回そこから求め直す(ずれを溜めない)。離した時点で多角形に `hideShapeIssue` が当たれば押した時の形へ戻し、その理由を知らせの行へ出す。中点のドラッグを戻すときは、先に選択を外して(`selectVertex(null)`)から形と知らせを戻す(`selectVertex` が知らせを null にするため、順が逆だと知らせが消える)。Esc・取り消しで戻すときも、足した頂点の選択を外してから戻す。中点は最初の移動で `insertVertex` し、以後はその頂点のドラッグとする。動かさずに離した中点は何もしない。
- 矩形の角は検査しない(辺の下限で止めるので自己交差しない)。

### 62.17. 移動・回転・再配置

#### 62.17.1. 代理の物とギズモ

- ギズモは 3D モデルの `TransformGizmo`(view/model3d/gizmo.ts)の別の実体を持手が持つ。3D モデルの調停(`Model3dController`)の実体を借りない: セッションの間は 3D モデルの持ち手を退かせる(§62.22)ので、借りるとその調停も生かすことになり、選択・メニュー・行の変形の確定(`scene.commit`)と絡む。部材の当てはめ(§18.5.6)が借りる形を採らない理由はこれ。
- 代理の物は持ち手が持つ 1 つの `Object3D`(シーンに入れない)。位置は底面の高さの `shapeCenter`、向きは矩形なら Z 軸まわりの `hideRectFrame` の角、多角形は単位。ドラッグしていない間は描く前(`prepareFrame`)にいつも形から置き直す。
- gizmo.ts の変更: `TransformGizmo` に `axes: ReadonlySet<GizmoAxis> \| null`(既定 null = 全部)を足す。null でなければ、含まない軸のハンドル・当たり・補助線を出さない(`#rebuild` と `hitTest` が見る)。3D モデルは null のままで振る舞いを変えない。セッションは回転で `{ z }`、移動で null(X・Y・Z の矢印と XY の面)。尺度のモードは使わない。
- `space`: 矩形の移動・回転で `space === 'object'` なら `'local'`、ほかは `'world'`。
- ドラッグの途中(`onChange`): 押した時の代理の位置 P0・向き Q0 と今の P・Q から、移動 Δ = P − P0 を軸ごとに 0.001 m、Z 軸まわりの角 Δθ を 0.1° に丸め、押した時の形 S0 に `transformShape(S0, center(S0), Δθ, Δ)` を当ててサービスへ渡す(代理の物は丸めずにギズモが動かすままにし、離した後に形から置き直す)。
- `transformShape(shape, c, deg, d)`: 頂点を c のまわりに deg(上から見て反時計回りが正)回してから d.x・d.y を足し、底面・上面に d.z を足す。平面の形と高さを変えないので検査しない。
- Esc・pointercancel・ダイアログでの停止: `gizmo.cancel()` で代理の物を戻し、形を S0 へ戻す。

#### 62.17.2. 欄の ± と数値

- `nudgeMove(s, axis, sign)`: 移動量(mm ÷ 1000)× sign を、矩形の OBJECT 座標なら矩形の軸(X = 幅の向き u、Y = 奥行の向き v)、ほかはサイトの軸に沿って足す(Z はいつもサイトの Z)。足す量は 0.001 m に丸める。
- `nudgeRotate(s, sign)`: 回転量 × sign を 0.1° に丸め、`shapeCenter` のまわりに回す。X・Y の ± は押せない(理由 `horizontalOnly`)。
- 数値の欄の受け方(正の有限の数だけ受ける・プリセット)は 3D モデルの移動量・回転量の欄(§14 の `Model3dOpsPanel`)と同じ。

#### 62.17.3. 再配置

- 拾う: Ctrl + 左クリックかダブルクリック。判定は 3D モデルの調停の純関数 `step`(view/model3d/input-arbiter.ts)をこの持ち手が自前の状態で回して使う(コンテキストは `relocateMode` = 再配置のモード、`measureTool` 偽、`menuOpen` 偽、`gizmoHit` = 押下がセッションのギズモに当たった、`visibleModels` 偽)。命令のうち `gizmoBegin`・`gizmoDrag`・`gizmoEnd`・`relocateAt`・時計だけを実行し、`selectAt`・`openMenu`・`closeMenu` は捨てる(右クリックは視点の操作のまま。機能設計 §62.4.8)。
- 拾う源: `SiteViewController.pickables()`(点群と 3D モデルのメッシュ。§13.19.3 と同じ)。当たらなければ動かさない。
- 選択面に合わせるの法線: 当たりが点群なら `fitPlaneAt(drawnNodes, query, point)`、メッシュ・パノラマの面なら当たりの法線。点群で求められなければ 3D モデルと同じ帯(`planeFitFailed`)を出す。
- 当て方: 代理の物を形から置き、`relocationPlan`(relocation.ts)へ `RelocationTarget` = 代理の位置・向き・尺度 1・局所の箱を渡し、`applyRelocation(plan, 代理, [代理])` の後の代理の位置・向きから §62.17.1 と同じ式(丸めを含む)で形を求める。
- 局所の箱: 矩形は (±幅/2, ±奥行/2, 0〜高さ)。多角形は頂点 − 重心のサイトの軸に沿った外接箱 × (0〜高さ)。これで `pivotLocalPoint` が機能設計 §62.4.6 の基準点の位置を返す(モデル原点 = 底面の中心)。
- 姿勢補正: `levelHorizontal` はいつも偽で渡す(欄の「水平にする」は押せない)。`alignToFace` は `relocationAlignAngle` が Z 軸まわりの角だけを返すので、そのまま使える。
- `hidePivotPlate(shape, pivot)`: 基準点が `origin` 以外のとき、局所の箱のその面の 4 隅のサイト座標(基準面の板。§62.19)。`origin` なら null。

### 62.18. 入力の持ち手(`view/hide-volume-handles.ts` の `HideSessionInput`)

- `PointerClaim` を実装し、`SiteViewController.useHideSession(claim)` で持ち手の列の先頭へ入れる(§69 の `useDraw` と同じ置き方。描画とセッションは同時に無い)。カーソルは持ち手の `cursor()` を最も先に当てる。
- 口 `HideSessionInputDeps`: `session()`(サービスの signal)・`setShape(shape, notice)`・`selectVertex(i)`・`place(p)`・`removeSelected()`・`camera()`・`size()`・`pickQuery(x, y)`・`cloudPickable`・`pickables()`・`drawnNodes()`・`gizmo`・`layer`(§62.19)・`planeFitFailed()`・`requestRender()`・`cursorChanged()`。
- `down`: セッションが無い・左でない・修飾キー付き(Ctrl は再配置へ回す)なら次へ。形状編集のモードで `pickHideHandle` が当たればそのドラッグを始めて取る。そうでなければ再配置の調停(§62.17.3)へ渡し、`claim` の命令が出たときだけ取る。
- `click`: 置く前で左のときだけ、`pickNearest([cloudPickable], query)` で拾えたら `place(点)`。3D モデルの面と枠線は拾う源に入れない。
- `key`: ドラッグ中の Escape はそのドラッグを押した時の形へ戻して真。形状編集で多角形の頂点を選んでいるときの Delete・Backspace は `removeSelected()` で真。ほかは偽。`dragging` はハンドル・ギズモのドラッグの間だけ真(入力欄のフォーカスによらず Escape を受けるため)。
- `cancel`・`passCancel`: ドラッグを押した時の形へ戻す。`lookDelayPx` は 0。
- `hover`: ハンドル・ギズモの当たりでカーソル(`grab` / ドラッグ中 `grabbing`)とギズモのハイライトを替える。
- `prepareFrame()`(描く前): 代理の物とギズモの付け外し(移動・回転のモードで置いた後だけ `attach`、ほかは `detach`)と `gizmo.update(camera)`、`placeHideHandles` で画面へ写したハンドルを層へ渡す。
- セッションの間は SiteViewController がクロップの持ち手を問わず(`#claims` のクロップを、持ち手の `active()` が真の間は down で偽を返す包みにする)、置く前の左クリックは POI のクリックへ渡さない。
- パノラマの表示: SiteViewController の持ち手は 3D 表示の入力を止める(§20.3)ので届かない。置く前のクリックだけは `PanoViewController` の口 `surfaceClick?(x, y, hit): boolean` を足し、印の外の左クリックで先に問う(真なら POI のクリックにしない)。viewport.ts は置く前なら当たりの面の点で `place` して真を返す。

#### 62.18.1. ハンドルの置き場と当たり

| 関数 | 中身 |
|---|---|
| `placeHideHandles(s, project)` | 形状編集のモードで置いた後だけ。多角形は頂点(`vertex`)と全部の辺の中点(`mid`)、矩形は角(`corner`)、両方に高さ(`height`。上面の高さの `shapeCenter`)。`project(p)` は `{ x, y, depth } \| null` で、写せないものは除く |
| `pickHideHandle(handles, x, y)` | 高さ(中心から 16 px 以内)→ 頂点・角(14 px)→ 中点(14 px)の順で、前の種類に当たればそれを採る。同じ種類は近いもの |
| `hideMarkerPoints(s)` | 多角形で形状編集以外のモードのときの頂点の印の位置(掴めない)。three に触らない純関数なので `hide-volume-session.ts` に置き、`hide-volume-handles.ts` から再 export する |

- 重なりの順は機能設計 §62.4.8 に従い高さを先にする(mmview2 は頂点・角が先。小さな形を上から見ると高さのハンドルが頂点に埋もれて掴めなくなるため、機能設計で替えた)。

### 62.19. ハンドルの層(`view/hide-volume-handles.ts` の `HideHandleLayer`)

| 描くもの | 見た目(mmview2 `pc-hide-volume-scene.ts` の値) |
|---|---|
| 頂点 | 水色 `0x00e5ff` の塗りの円、直径 24 px |
| 辺の中点 | 頂点と同じ円で不透明度 0.4 |
| 選んだ頂点 | 白の縁 36 px の上に強調色 `0xff3d00` の 30 px |
| 矩形の角 | 白の地に水色の縁の四角、12 px |
| 頂点の印(形状編集以外) | 水色の円、6 px |
| 高さのハンドル | 水色の箱。幅 22 px、厚さ 22 × 0.6 px(上面の中心の奥行きでの 1 px の長さを掛けた m) |
| 上面の塗り | 高さのドラッグの間だけ、上面の形(`ShapeGeometry`。凹形も形どおり)を水色・不透明度 0.3。全面のときは塗りの層がプレビューの縞の上面を隠す(§62.24.6) |
| 基準面の板 | `hidePivotPlate` の 4 隅の面を `0xff6600`・不透明度 0.6、両面 |

- 口: `group`(名前 `sv-hide-volume-handles`)・`update(view)`(`HideHandleView` = `camera`・`heightPx`(描く面の CSS px の高さ。px の大きさを m へ直す `metersPerPx` に使う)・ハンドル・印・上面・板。null で全部消す)・`probe()`・`dispose()`。円と四角はカメラへ向けた面を、`metersPerPx` で画面の px の大きさに縮める(§69 の draw-layer.ts と同じ作法)。
- 全部 `depthTest` 偽・`depthWrite` 偽・`renderOrder` は `OVERLAY_RENDER_ORDER`(ギズモ・座標軸と同じ段)を基に、上面の塗り・基準面の板が +0、ハンドルと印が +1、重ねて描くものの内側(選んだ頂点の 30 px・矩形の角の白の地)が +2。点群・パノラマ・3D モデルに隠れない。切り取りの平面は当てない(機能設計 §62.14.1)。`raycast` を空にして拾う源・選択に入れない。
- 群は `engine.scene` に置く。ギズモの `root` は 3D モデルの層の `overlay`(3D モデルのギズモと同じ置き場。光源と描く順を共有する)へ足す。

### 62.20. 操作パネル(`app/hide-volume-ops-panel.ts`)

#### 62.20.1. 構成

- 部品 `sv-hide-volume-ops-panel`(入力 `floating`)。中身・class・CSS の値は 3D モデルの操作パネル(`Model3dOpsPanel`)の該当部分の写しにし、ショートカットの並べ方は `mode-shortcut-layout.ts`、プリセット・アイコンは `model3d-ui.ts`(`MOVE_PRESETS`・`ROTATE_PRESETS`・`PIVOT_ICONS`・`PIVOT_LABEL_KEYS`・`visiblePivots`)、アイコンの部品は `Model3dIcon` を import して共有する。
- 3D モデルの操作パネルを入力で切り替えて使い回す案は捨てた: 行(`SceneRow`)・場面のサービス・干渉チェック・関節などに 64 KB の部品全体が結び付いていて、スペースクリアの状態を通す口を足すと両方の試験が絡む。共有するのは純関数・定数・アイコン・見た目だけにする。
- `floating` が偽のときだけ見出しの行(`.head-row`。題・`hide-volume-panel-float`・`hide-volume-ops-close`)を描く。閉じるのツールチップと `aria-label` は `hideVolume.editor.cancel`。真のときは窓の移動ハンドルが持つ。
- 状態はサービスの `session()` を読み、操作はサービスの口を呼ぶ。部品が持つのはショートカットの行の位置と展開だけ。

#### 62.20.2. 要素と押せる条件

| 要素(`data-testid`) | 条件と理由 |
|---|---|
| 題 `hide-volume-ops-title` | `hideVolume.editor.titleCreate` / `titleEdit`。ダブルクリックで `fitSession()` |
| ショートカット `hide-volume-mode-<move\|rotate\|relocate\|shape\|attributes>`・`hide-volume-mode-prev`・`-next`・`-expand` | 置く前は全部 `aria-disabled`、包む要素の title に `hideVolume.editor.reason.notPlaced` |
| 案内文 `hide-volume-guide` | `hideSessionGuideKey` の文 |
| 座標系 `hide-volume-space-site`・`-object` | `spaceShown` のときだけ |
| 移動の欄 `hide-volume-move-step`・`-move-preset`・`hide-volume-move-<x\|y\|z>-<plus\|minus>` | 移動のモード |
| 回転の欄 `hide-volume-rotate-step`・`-rotate-preset`・`hide-volume-rotate-<x\|y\|z>-<plus\|minus>` | 回転のモード。x・y は `aria-disabled`、title に `hideVolume.editor.reason.horizontalOnly` |
| 再配置の欄 `hide-volume-reloc-limit-<vertical\|horizontal>`・`-reloc-pivot`・`-reloc-level`・`-reloc-align` | 再配置のモード。level は `aria-disabled`、title に `hideVolume.editor.reason.alwaysLevel`。案内は `model3d.ops.relocateGuide` |
| 選んだ点を削除 `hide-volume-delete-point` | 多角形で形状編集。未選択は `reason.selectPoint`、3 頂点は `reason.minVertices` で押せない |
| 領域をポリゴンにする `hide-volume-convert-polygon` | 矩形で形状編集。title は `hideVolume.editor.convertPolygonTip` |
| 名前 `hide-volume-name-input`(行の名前の `hide-volume-name` と分ける)・誤り `hide-volume-name-error` | 属性編集。`maxlength` を付けない(100 文字超の誤りを出すため)。誤りは `nameIssue` |
| 知らせ `hide-volume-notice` | `session.notice` があるときだけ |
| キャンセル `hide-volume-cancel`・保存 `hide-volume-save` | 保存は `saveBlock` が null のときだけ押せ、そうでなければ title にその理由の文 |

- 押せないボタンは `aria-disabled` で描き、クリックのハンドラの先頭で捨てる(区画と同じ)。
- 理由の文のキー: `notPlaced` → `hideVolume.editor.reason.notPlaced`、`invalidShape` → `hideVolume.editor.reason.invalidShape`、`nameEmpty` → `hideVolume.editor.name.empty`、`nameTooLong` → `hideVolume.editor.name.tooLong`。知らせ: `intersect` → `hideVolume.editor.reject.intersect`、`tooClose` → `hideVolume.editor.reject.tooClose`、`vertexLimit` → `hideVolume.editor.reject.vertexLimit`、`minVertices` → `hideVolume.editor.reject.minVertices`。

#### 62.20.3. 案内文

| 状態 | キー | ja |
|---|---|---|
| 置く前 | `hideVolume.editor.guide.beforePlace` | 点群をクリックすると、その位置に 2 m × 2 m の矩形のスペースクリアを置きます。 |
| 移動・回転 | `hideVolume.editor.guide.transform` | ギズモか下の欄で形を動かします。 |
| 再配置 | `hideVolume.editor.guide.relocate` | 選んだ基準点を、クリックした位置へ合わせます。 |
| 形状編集(矩形) | `hideVolume.editor.guide.shapeRect` | 角をドラッグして大きさを、上面の箱をドラッグして高さを変えます。「領域をポリゴンにする」で多角形にできます。 |
| 形状編集(多角形) | `hideVolume.editor.guide.shapePolygon` | 頂点をドラッグして動かし、辺の中点をドラッグして頂点を足します。上面の箱をドラッグして高さを変えます。 |
| 属性編集 | `hideVolume.editor.guide.attributes` | 名前を付けて保存します。 |

- en は mmview2 の `editor.guide.beforePlace` の en と同じ書き方で同じ趣旨の文にする。

### 62.21. 浮く窓と埋め込み

#### 62.21.1. 設定 `panels.hideVolume`

- `HideVolumePanelSettings` = `dock`(`'embed' \| 'float'`)・`x`・`y`・`width`(§64.2 の `Model3dPanelSettings` と同じ範囲と意味)・`embedHeight`(埋め込みの高さの px。null は既定の式)・`fill`(塗る範囲。§62.24.7)。既定 `{ dock: 'embed', x: 16, y: 16, width: 280, embedHeight: null, fill: 'bottom' }`。
- `AppSettings.panels.hideVolume` と `SettingsPatch.panels.hideVolume?: Partial<…>`。`parseSettingsPatch` の `panels` に `hideVolume` を足し、`parseHideVolumePanelPatch` は知らないキー・範囲の外で null。`embedHeight` は null か `SETTINGS_LIMITS.hideVolumeEmbed`(100〜20000)の数。読み直し `readHideVolumePanel` は §64.2 の `readModel3dPanel` と同じ落とし方(範囲の外は既定)。重ねは他の `panels` と同じ。
- 3D モデルの `panels.model3d` と別の行にする: 姿と位置を別に覚える(機能設計 §62.4.2)。

#### 62.21.2. 窓(`app/hide-volume-floating.ts`)

- 部品 `sv-hide-volume-floating`。app-shell.ts の外枠に `<sv-model3d-floating />` と並べて 1 つ置く。出す条件はセッションがあり、`panels.hideVolume.dock === 'float'` で、サイトを開いている。
- 構成・CSS・中央パネルの箱の読み方・位置と幅の挟み方・ドラッグと伸縮の保存の契機は `Model3dFloating`(§64.5)の写しで、純関数は `model3d-dock/floating-layout.ts` を共有する。違い: 移動ハンドルの題はセッションの題、ロック・表示は置かない(`.dock-btn` と `.close-btn` だけ)、閉じるは `hide.cancel()`、移動ハンドルのダブルクリックは `fitSession()`、保存先は `panels.hideVolume`。
- 3D モデルの窓を中身の差し替え(コンテンツの投影)で汎用にする案は捨てた: 出す条件・題・右上のボタン・保存の鍵が全部違い、§64 の試験と原文照合を作り直すことになる。
- テスト ID: `hide-volume-floating`(`data-x`・`data-y`)・`hide-volume-floating-head`・`hide-volume-panel-dock`・`hide-volume-floating-close`。中は `<sv-hide-volume-ops-panel [floating]="true" />`。

#### 62.21.3. 埋め込みと分割ハンドル(`hide-volume-panel.ts`)

- 区画の一覧の下に、`embedShown` = セッションがあり `dock === 'embed'` のとき、分割ハンドル `hide-volume-embed-split` と箱 `hide-volume-embed`(高さを px で当てる)を置き、中に見出しの行付きの `<sv-hide-volume-ops-panel [floating]="false" />`。
- 高さ: `resolveHideEmbedHeight(candidate, bodyHeight)`(hide-volume-ui.ts)。mmview2 `resolveModel3dEmbedHeight` の写しで、ハンドルの高さ 6 px・両側の最小 100 px・既定は min(区画の本体の高さ ÷ 3, 500)。本体の高さが足りなければ半々、ハンドルの高さ以下なら出さない(null)。
- ドラッグ: ハンドルの左ボタンの `pointerdown` で捕捉し、移動の間は画面の状態の暫定値だけを替え、`pointerup`・`pointercancel`・`lostpointercapture` のどれかで 1 回だけ、そのとき出ている高さを `panels.hideVolume.embedHeight` へ保存する(mmview2 `PanelEmbedSplit` と同じ)。
- 本体の高さは区画の部品の host 要素(`sv-hide-volume-panel`)の `ResizeObserver` で読む。保存する高さは 100〜20000 に挟む(`SETTINGS_LIMITS.hideVolumeEmbed` の範囲。挟まないと区画が低いときに検証で弾かれる)。

### 62.22. メニュー・入口・排他

- `ViewMenu`: `ViewMenuItem` に `'hideVolume'`、入力 `clearSpace`(真なら項目を出す)。項目 `view-menu-hide-volume`・アイコン `clearSpace`・文言 `hideVolume.menu.add`。`place` が偽でも `clearSpace` が真なら開く(3D モデルの項目は `place` のときだけ)。順は「矩形を追加」の後。
- viewport.ts の `MenuState` に `clear: PickHit \| null`(点群の源だけの当たり)を足す。点群の表示は `Model3dController` の `openMenu` で `pickNearest([controller.cloudPickable], query)` を拾い直す(3D モデルの面を右クリックしても、その奥の点群に当たれば出し、当たらなければ「スペースクリアを追加」を出さない)。パノラマの表示は当たりの面(source `pano`)をそのまま使う。`clear` は `hide.canAdd()` のときだけ置き、開く条件は `place \|\| clear !== null`。セッションの間はどちらの表示でもメニューを開かない(点群の表示は `measureTool` で、パノラマの表示は口の先頭で見る)。
- `menuChosen('hideVolume')`: `hide.startCreate(clear.point)`。姿が埋め込みなら `panels.right` を `{ open: true, section: 'hideVolume' }` にする(project-ports.ts の `showRight` と同じ)。
- 3D モデルの持ち手を退かせる: `Model3dController` の `measureTool` を「計測の道具・描画の間・セッションの間」にする。
- `HideVolumeService` の口 `beforeStart()`(app.config.ts が置く): `Model3dSceneService.select(null)` と `MeasureService.tool.set(null)`。
- 終わらせる effect(app.config.ts。どれも `cancel()`): `VolumeService.measuring()` が真になった、`MeasureService.tool()` が null でなくなった、`Model3dSceneService.selectedId()` が null でなくなった。サイト・インスタンスの切り替えは `follow` が終える。
- 始められない条件(`canStart`): サイトを開いていない・サイトの箱が無い・セッションの間・体積の計測の間・描画(§69)の間。追加を始められる条件(`canAdd`)は `canStart` で、かつ立体が 64 個に達していない(機能設計 §62.3)。区画の「追加」・メニューの項目・`startCreate` は `canAdd` を見て、行の編集・`startEdit` は `canStart` を見る(64 個でも編集は始められる)。
- 描画の「描画を編集」(`model3d-row-draw-edit`)はセッションの間 `aria-disabled` にする。描画のメニューの項目はセッションの間メニューが開かないので出ない。
- ホバーを消す effect: 右パネルが閉じる・区画が `hideVolume` でなくなったら `setHover(null)`。

### 62.23. 試験の口(セッション)

- `HideVolumeProbe` に足すもの: `preview`(§62.14.8)・`session`・`handles`・`gizmoHandles`・`plate`・`hoverId`・`panel`。`parseHideVolumeProbe` は全部のキーを確かめる。
- `session`: null か、`kind`・`targetId`・`placed`・`mode`・`space`・`shape`(`'rect' \| 'polygon' \| null`)・`vertices`(サイト座標)・`bottom`・`top`・`name`・`selected`・`saveBlock`(`HideSaveBlock` の名前か null。null なら[保存]を押せる)・`notice`(`HideNotice` の名前か null。文は操作パネルの `hide-volume-notice` で読む)・`shortcutsEnabled`・`topFill`(上面の塗りを出しているか。高さのハンドルのドラッグの間だけ真)。値は `HideSession` と持ち手のドラッグの状態から作る。置く前は `bottom`・`top` が null、`vertices` が空。
- `handles`: `{ kind, index, x, y, selected }` の列(`view-canvas` の左上からの画面の px。`placeHideHandles` の最後の結果。形状編集でなければ空)。`kind` は `'corner' \| 'vertex' \| 'mid' \| 'height'`。矩形の角の `index` 0〜3 は頂点の順(§62.15.1)なので、局所の符号 (−,−)・(+,−)・(+,+)・(−,+) に当たる。中点 i は頂点 i と i + 1 の間。
- `gizmoHandles`: 3D モデルの口 `model3d()` の `gizmoHandles` と同じ形。viewport.ts の 3D モデルの口にあるギズモの点を求める処理を関数 `gizmoProbeHandles(gizmo, px)` へ出して両方が使う。
- `plate`: 基準面の板を出しているか。`hoverId`: 枠線をマゼンタにしている立体の ID か null。
- `panel`: `dock`・`x`・`y`・`width`・`embedHeight`(設定の値)と `shown`(`'float' \| 'embed' \| null`。セッションがあり、窓か、埋め込みで右パネルが区画を出しているか)。
