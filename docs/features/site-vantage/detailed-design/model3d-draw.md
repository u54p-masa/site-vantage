<!-- detailed-design.md のパーツ(§69 3D 表示で描く多角形・矩形の立体)。節番号(§)は通し番号。目次: ../detailed-design.md -->

## 69. 3D 表示で描く多角形・矩形の立体

機能設計は functional-design.md §69。描き方の作法の参考は bundle-editor の `packages/bundle-editor-app/src/renderer/edit/placement.ts`(クリックの閾値・閉じる距離・頂点の上限・矩形の置き方)と `view/edit-layer.ts`(実線と点線・取っ手)、保存の形の参考は mmview2 の `ng-apps/projects/mmview2/src/app/cad-draw/cad-draw-json.ts`(`draw.json`)と `cad-draw-geometry.ts`。

### 69.1. ファイル構成

| ファイル | 役割 |
|---|---|
| `src/renderer/view/model3d/draw-geometry.ts` | 描く面(`DrawFrame`)・面の座標と光線の交点・自己交差・面積・全周・矩形・丸め・高さの取っ手の光線の式の純関数と定数 |
| `src/renderer/view/model3d/draw-model.ts` | 保存の形(`DrawSpec`・`draw.svdraw`)の検証・読み・書きと、three の押し出しのメッシュの組み立て、保存の値(位置・向き・局所の値)の算出 |
| `src/renderer/view/model3d/draw-session.ts` | 描画の状態(`DrawState`)の純関数の遷移と、取っ手の置き場・当たり・計測値 |
| `src/renderer/view/model3d/draw-controller.ts` | 3D 表示の持ち手(`PointerClaim`)。押下・クリック・キーを状態の遷移へ替え、層へ描く中身を渡す |
| `src/renderer/view/model3d/draw-layer.ts` | three の層(立体の面・線・下書きの線・取っ手) |
| `src/renderer/services/model3d-draw.service.ts` | 描画のサービス(signal の状態・入口・保存・編集・サイトの切り替え) |
| `src/renderer/app/model3d/draw-panel.ts` | 操作パネル `sv-model3d-draw-panel` |
| 既存の変更 | `view-menu.ts`(2 項目)・`model3d-ui.ts`(アイコン 3 つ)・`model-loader.ts`(`svdraw`)・`place-dialog.ts`(型 `draw`)・`placement-catalog.service.ts`(`saveDrawing`)・`model3d-row.ts` と `model3d-panel.ts`(描画を編集)・`model3d-layer.ts`(`setDrawHidden`)・`site-view-controller.ts`(`useDraw`)・`viewport.ts`(配線)・`app.config.ts`(提供)・辞書 |

### 69.2. 描く面と幾何(`draw-geometry.ts`)

- 型: `Point2 = readonly [number, number]`、`DrawShape = 'polygon' | 'rect'`、`DrawOrientation = 'horizontal' | 'vertical'`、`DrawFrame = { origin, u, v, n }`(サイト座標の `Vec3`。u・v・n は正規直交で u × v = n)。
- 定数 `DRAW_LIMITS`: 頂点の上限 64、矩形の辺の下限 0.05 m、高さ 0.01〜100 m、丸め 0.001 m。`DEFAULT_HEIGHT`: 水平 1.0 m・垂直 0.2 m。`DRAW_PX`: 閉じる距離 10、矩形のドラッグの閾値 5、取っ手の当たり 12。`VERTICAL_MIN_HORIZONTAL` = 0.3。
- `horizontalFrame(origin)`: u = +X、v = +Y、n = +Z。
- `verticalFrame(origin, normal, cameraPos, viewDir)`: 法線を水平に倒し(z を 0 にして正規化)、長さが `VERTICAL_MIN_HORIZONTAL` 未満なら視線の逆を水平に倒した向きにする(それも 0 なら +X)。原点からカメラへの向きとの内積が負なら反す。u = (0, 0, 1) × n、v = (0, 0, 1)。
- `frameQuaternion(frame)`: 列 u・v・n の回転行列から `[x, y, z, w]`(three の `Quaternion.setFromRotationMatrix` と同じ式)。`frameFromPose(position, quaternion)`: 逆の向きで u・v・n を回転から作る。
- `toWorld(frame, p, h = 0)`: origin + u·p.x + v·p.y + n·h。`toPlane(frame, q)`: (q − origin) を u・v へ写す。
- `rayPlane(frame, ray)`: 視線と面の交点の面の座標。`|dir·n| < 1e-6` か交点が後ろ(t < 0)なら null。
- `segmentsCross(a, b, c, d)`: 厳密な交差(端点が触れる・同じ直線で重なるは交差としない。mmview2 cad-draw REQ-10 と同じ)。`selfIntersects(points, closed)`: 隣り合わない辺の組を見る。
- `polygonArea`(符号なしの靴ひもの式)・`polygonPerimeter(points, closed)`・`boundsCenter`(各軸の最小と最大の中点)・`centroid`(面積の重心。面積 0 なら平均)・`isCcw`。
- `rectCorners(a, b)`: 4 隅を反時計回り(左下 → 右下 → 右上 → 左上)。`rectTooSmall(a, b)`: どちらかの辺が下限未満。
- `roundM(v)`・`clampHeight(h)`(範囲の外・数でなければ null、内なら丸める)。
- `heightAlong(base, n, ray)`: base + t·n の直線と視線の最も近い点の t。`|dir·n| > cos 15°` なら null(呼び手が画面の上下の移動量で換算する。bundle-editor の高さの取っ手と同じ)。

### 69.3. 保存の形(`draw-model.ts`)

- `DRAW_FILE_NAME = 'draw.svdraw'`・`DRAW_EXTENSION = 'svdraw'`・`isDrawModelFile(name)`(大文字小文字は問わない)。
- `DrawSpec = { shape, orientation, points: Point2[], height }`。`parseDrawSpec(value)`: `format` が `sv-draw`、`version` が 1、`shape`・`orientation` が表の値、`points` が 3〜64 個の有限の数の組、`height` が範囲の中のときだけ値を返し、他は null。
- `readDrawModel(bytes)`: UTF-8 の JSON を読み、`object.userData.svDraw` を `parseDrawSpec` に通す。JSON でない・無いなら null。
- `buildDrawObject(spec)`: 名前 `sv-draw` の `Group` に、`ExtrudeGeometry`(`Shape` は points を反時計回りに直したもの、`depth` = height、`bevelEnabled: false`)の `Mesh`(黄 `0xffd700`・不透明度 0.5・両面・`depthWrite: false`)と、底面と上面の輪郭と縦の辺の `LineSegments`(青 `0x4169e1`)を入れる。`userData.svDraw` に形の値を置く。
- `serializeDrawModel(spec)`: `buildDrawObject` の `toJSON()` を文字列にして UTF-8 のバイト列にし、組み立てた物を解放する。
- `drawPlacement(frame, points, height, shape, orientation, scale)`: 形の範囲の中心 c を求め、位置 = toWorld(frame, c)、向き = frameQuaternion(frame)、局所の値 = (points − c) を軸ごとのスケールで割り 0.001 m に丸めたもの、高さ = height ÷ scale.z(丸め)を返す。新しい描画のスケールは 1。
- `drawTitleParams(spec)`: 面積・全周・高さ・矩形の幅と奥行き(小数 3 桁の文字列)。

### 69.4. 描画の状態(`draw-session.ts`)

- `DrawState = { shape, orientation, frame, points, rect, closed, height, selected, editId, scale }`。`rect` は矩形の置いている途中の `{ start, current, pressed }`。`closed` は形が決まった(多角形を閉じた・矩形を置いた・編集で始めた)。`selected` は選んだ頂点の番号。`scale` は編集で始めた行のスケール(新しい描画は 1)。
- `DrawReject = 'noPoint' | 'noPlane' | 'selfIntersect' | 'limit' | 'tooSmall' | 'minVertices'`。遷移の関数は `{ state, reject }` を返し、拒んだときは state を変えない。
- `startDraw(shape)`・`startEdit(id, spec, frame, scale)`(局所の値にスケールを掛けた面の座標で始める)・`drawPhase(s)`(`empty` / `placing` / `ready`)。
- `setOrientation(s, o)`: `empty` のときだけ替え、高さをその向きの既定にする。`setHeight(s, h)`: `clampHeight` が null なら拒む。
- 多角形: `beginPolygon(s, frame, p)`・`addPoint(s, p, pxToFirst)`(3 個以上で 10 px 以内なら `closePolygon`、直前と同じ点は足さない、上限・自己交差は拒む)・`closePolygon(s)`(3 個未満は何もしない、閉じた形の自己交差は拒む)・`popPoint(s)`(1 個なら empty へ)。
- 矩形: `beginRect(s, frame, p)`(pressed)・`moveRect(s, p)`・`releaseRect(s, p, click)`(クリックか小さすぎる・p が null なら待ち、そうでなければ置く)・`clickRect(s, p)`(待ちの 2 回目。小さすぎれば `tooSmall`)。
- 形を直す: `moveVertex(s, i, p)`(自己交差でも返す。呼び手が離した時点で `selfIntersects` を見る)・`insertVertex(s, edge, p)`・`moveCorner(s, opposite, p)`(押した時の矩形の向かいの角 opposite を固定し、辺は下限で止め、4 隅を反時計回りに並べ直す)・`removeVertex(s, i)`(多角形で 4 個以上のときだけ。結果が交われば拒む)・`selectVertex(s, i)`。
- `discardPlacing(s)`(Escape: 置いている途中なら empty へ)・`clearDraw(s)`(描き直す: empty へ。shape・orientation・editId・scale は保つ)。
- `drawMeasures(s)`: 形が決まったら全周・面積・体積、置いている途中は全長。`draftFigure(s, cursor, pxToFirst)`: 置いた辺・破線・閉じられる・赤の判定(bundle-editor `draftFigure` と同じ規則)。
- `placeDrawHandles(s, project)`: `project(point) → { x, y, depth } | null` で取っ手を画面へ写す。形が決まったときだけ置き、多角形は頂点と中点、矩形は角、両方に高さの取っ手(上面の重心)。`pickDrawHandle(handles, px)`: 12 px 以内で高さ → 頂点・角 → 中点の順、同じ種類は近い方。

### 69.5. コントローラ(`draw-controller.ts`)

- `DrawControllerDeps`: `camera()`・`size()`・`pickAt(x, y)`・`normalAt(x, y, hit)`(viewport が §65.8 の手がかりと同じ式で求める)・`layer`・`requestRender()`・`changed(state, reject)`・`cursor(css)`・`now?()`。
- 公開: `state`・`start(shape)`・`startEdit(...)`・`stop()`・`setOrientation`・`setHeight`・`close()`・`clear()`・`removeVertex(i)`・`prepareFrame()`(描く前に取っ手を置き直して層を書き換える)・`cursor()`。
- `PointerClaim`: `down` は状態が無い・修飾キーのある押下・左でない押下を取らない。取っ手の上なら取り、そのドラッグを始める。矩形の `empty` は点を拾えなければ `noPoint` を知らせて取る(見回しにしない)、拾えたら面を決めて `beginRect`。矩形の待ちの間は取って、離した位置で `clickRect`。多角形は取らない。`move` はドラッグ中の取っ手・矩形の対角を動かす。`up` は矩形を `releaseRect`(5 px 未満はクリック)、頂点・中点のドラッグは自己交差なら戻して `selfIntersect`。`click` は多角形の `empty` で点を拾って面を決め、`placing` で面の交点を `addPoint`(ダブルクリックは `closePolygon`)。`key` は §69.5 の機能設計の順。`lookDelayPx` は描画の間 5。
- 高さの取っ手のドラッグ: `heightAlong` が値を返せばその t、null なら押した時の高さ + (押した y − 今の y) × その奥行きの 1 px の長さ。
- 状態が変わるたびに `changed` を呼び、描き直しを頼む。

### 69.6. 層(`draw-layer.ts`)

- `DrawLayerView = { frame, closed, points, height, figure, handles, metersPerPx }`。null で消す。
- 立体の群は面の原点・向きに置き、`ExtrudeGeometry` の面(橙 `#ff9a2e`・不透明度 0.3・`depthWrite: false`・`LessEqualDepth`)と、輪郭と縦の辺を `LineBasicMaterial`(`LessEqualDepth`)と `LineDashedMaterial`(`GreaterDepth`)で 2 回描く(クロップの箱の層 §10.14.5 と同じ)。
- 下書きの線は面の上(高さ 0)で、置いた辺を実線、破線を `depthTest: false` の `LineDashedMaterial`(赤の判定のときは `#ff4040`)で描く。
- 取っ手はカメラへ向けた四角・丸を `depthTest: false` で、`metersPerPx(depth)` で画面で一定の大きさに縮める。群は `renderOrder` 20 以上。

### 69.7. サービス(`model3d-draw.service.ts`)

- `Model3dDrawDeps`: `catalog: Pick<PlacementCatalogService, 'saveDrawing'>`・`scene: Pick<Model3dSceneService, 'row'>`・`storage: Pick<Model3dStorageService, 'readFile'>`・`handle()`・`hide(id | null)`・`notices`・`t(key, params)`。
- 状態: `state`(`DrawState | null`)・`reject`・`saving`・`active`。`attach(port)` で viewport のコントローラを付ける(付いていなければ入口は何もしない)。`openSave` は viewport が置く配置ダイアログを開く関数。
- `start(shape)`: 編集中なら隠したモデルを戻し、コントローラの `start`。`edit(id)`: 行と `mmviewCadFilename` が `.svdraw` か、表示中で読み込み済みかを確かめ、配置の置き場からファイルを読んで `readDrawModel`、`transformOf(row.working)` から `frameFromPose` とスケールで `startEdit` し、`hide(id)`。読めなければ `NOTICE_DRAW` へ `corrupt` を知らせる。
- `save()`: 形が決まっていなければ何もしない。`drawPlacement` と `serializeDrawModel` でファイルを作り、新しい描画は `openSave({ bytes, position, quaternion, title, memo, submitted })`(submitted は作成で描画を終える)、編集は `catalog.saveDrawing` を待って成立なら終える。
- `cancel()`: コントローラを止め、隠したモデルを戻し、状態を消す。`siteChanged()`(サイトの開閉)は `cancel` と同じ。
- 題とメモ: 多角形は `model3dDraw.save.titlePolygon`(面積)、矩形は `model3dDraw.save.titleRect`(幅 × 奥行き)、メモは `model3dDraw.save.memo`(形・向き・面積・全周・高さ)。

### 69.8. 保存の口と読み込み

- `PlacementCatalogService.saveDrawing(id, bytes, position, quaternion)`: 行が無い・競合の下書き・書けないなら拒む。`mmviewCadFilename` の名前で準備 `{ type: 'file', role: 'model' }` を作り、`applyTransform(row.working, { position, quaternion })` を `placementPut(handle, id, content, row.version, opId)` で公開する(`storage.run('edit', …, { notify: NOTICE_DRAW })`)。成立したら `patchRow` で記録・版・中身を替えて `dirty` を外し、表示中なら `loader.reload(id)`。
- `ModelLoader.load`: 拡張子が `svdraw` なら他の解析の前に `readDrawModel` → `buildDrawObject`。読めなければ `DrawModelFormatError` を投げる(表示の読み込みは `invalid` の失敗になる)。取り消し済みなら `ModelLoadAbortedError`。13 の拡張子の表(`ACCEPTED_MODEL_EXTENSIONS`)には入れない(ファイルの選択で受けない)。
- `PlaceDialog` の型 `draw`: `{ type: 'draw', file, position, quaternion, title, memo, submitted? }`。題「描画モデル作成」・確定「作成」。開くときにヘッダの検査をかけずにバイト列を読み、位置・補正の節を出さず、ファイルの検証(`judgeCadFileValidation`)を通さない。作成は `local` と同じ属性に `mmviewSourceType: 'draw'` を加え、向きを要求の quaternion にして `catalog.place` へ渡し、`submitted` を呼んで閉じる。簡易物理の落としはしない。
- `Model3dLayer.setDrawHidden(id | null)`: 干渉チェックの隠しと同じ作法で、描画の編集の間そのモデルを隠す。

### 69.9. 画面の部品と配線

- `ViewMenu`: `ViewMenuItem` に `drawPolygon`・`drawRect`、入力 `draw`(点群の表示のとき真)。項目は `view-menu-draw-polygon`・`view-menu-draw-rect`、アイコン `drawPolygon`・`drawRect`、文言 `model3d.menu.drawPolygon`・`model3d.menu.drawRect`。
- `Model3dRow`: `drawEdit` の出力と `model3d-row-draw-edit` のボタン(アイコン `drawEdit`、文言 `model3d.row.drawEdit`)。`Model3dPanel` は `Model3dDrawService.edit` を呼ぶ。
- `DrawPanel`(`sv-model3d-draw-panel`): `data-testid` は `model3d-draw-panel`・`model3d-draw-title`・`model3d-draw-close-panel`・`model3d-draw-guide`・`model3d-draw-horizontal`・`model3d-draw-vertical`・`model3d-draw-height`・`model3d-draw-measures`・`model3d-draw-vertex-row`・`model3d-draw-vertex-delete`・`model3d-draw-reject`・`model3d-draw-close`・`model3d-draw-clear`・`model3d-draw-cancel`・`model3d-draw-save`。
- `SiteViewController.useDraw(claim)`: 持ち手の列の先頭に置き(カーソルを当て直す包み)、`#applyCursor` で描画のカーソルを最も先にする。外す関数を返す。
- `viewport.ts`: `#startDraw(engine, controller)` で層とコントローラを作って `useDraw`・`beforeEachRender(prepareFrame)`・`Model3dDrawService.attach` を行い、`Model3dController` の `measureTool` を「計測の道具を選んでいる、または描画の間」にする。`menuChosen` の `drawPolygon`・`drawRect` で `start`、`openSave` で `placeRequest` に型 `draw` を置く。テンプレートに `<sv-model3d-draw-panel />` を足す。
- `app.config.ts`: `Model3dDrawService` を提供し、サイトの開閉(`site.openHandle`)で `siteChanged` を呼ぶ。

### 69.10. 辞書

- `model3d.menu.drawPolygon`・`model3d.menu.drawRect`・`model3d.row.drawEdit`。
- `model3dDraw.*`: 題(`titlePolygon`・`titleRect`・`titleEdit`)・案内(`guide.*`)・向き(`orientation`・`horizontal`・`vertical`)・`height`・計測値(`measure.*`)・頂点(`vertices`・`vertexDelete`)・ボタン(`close`・`clear`・`cancel`・`save`・`closePanel`)・理由(`reject.*`)・保存の値(`save.*`。`dialogTitle`・`submit` は mmview2 `cadDraw.save` の値)・形と向きの名前(`shape.*`・`orientationName.*`)。

### 69.11. 単体試験の分け方

| 対象 | 試し方 |
|---|---|
| `draw-geometry.ts` | 純関数の値(面・交点・自己交差・面積・矩形・丸め・高さの式) |
| `draw-model.ts` | 検証の境界・読み書きの往復・three の組み立て(面の三角形・辺の本数・材質)・保存の値の中心と割り戻し |
| `draw-session.ts` | 遷移の表(多角形・矩形・形を直す・拒む理由)と取っ手 |
| `draw-controller.ts` | 偽のカメラ・拾う口・層で押下・クリック・キー・ドラッグの流れ |
| `model3d-draw.service.ts`・`saveDrawing` | 偽のコントローラ・目録の口・置き場で入口・保存・編集・取り消し |
| `model-loader.ts` の `svdraw` | 実物の ModelLoader で読み、壊れた中身の失敗 |
| 画面の部品と配線 | 原文(テンプレートの `data-testid`・配線の行)と辞書(ja / en のキー) |

`draw-layer.ts` は three のオブジェクトを作るだけなので、層の材質(実線と点線の深度の比べ方)だけを試し、見え方は機能試験が見る(後回し)。
