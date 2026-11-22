<!-- detailed-design.md の分割パーツ(13. 点をピックして測る計測のうち 13.16・13.18。IVION にそろえた種類とキー操作、計測の編集と表示の操作)。節番号(§)は本体の続き。§13.1〜§13.15 は measure.md。目次: ../detailed-design.md -->

### 13.16. IVION にそろえた種類とキー操作

上位は機能設計 §12.4・§12.5・§12.7・§12.8・§12.16。種類を 17 に増やし、値・描き方・書き出しは種類でなく形の組で分けて、増えた種類ごとに分岐を足さない。横・縦の寄せ方は 1 つの純関数にまとめ、状態機械(点を置く・ドラッグ)とコントローラ(候補)が同じものを呼ぶ。

#### 13.16.1. 種類と形の組(`shared/measure.ts`)

`MEASURE_KINDS` は種類のボタンの順に、IVION の 13 種(`IVION_MEASURE_KINDS`)、続けて `angle`・`azimuth`・`section`・`circle`(3 点の円)を並べる。`shapeOf(kind)` が形の組を、`planeOf(kind)` が寄せる面を返す。

| キー | 形の組 | 面 | 点の数 |
|---|---|---|---|
| `distanceFree`・`distanceHorizontal`・`distanceVertical` | `distance` | 自由・横・縦 | 2 |
| `areaFree`・`areaHorizontal`・`areaVertical` | `area` | 自由・横・縦 | 3〜200 |
| `rectangleHorizontal`・`rectangleVertical` | `rectangle` | 横・縦 | 3 |
| `orthogonal` | `orthogonal` | 自由 | 2 |
| `circleHorizontal`・`circleVertical` | `disc` | 横・縦 | 2 |
| `point` | `point` | 自由 | 1 |
| `polyline` | `polyline` | 自由 | 2〜200 |
| `angle`・`azimuth`・`section`・`circle` | 同じ名前 | 自由 | 3・2・2・3 |

- `pointCountRange` は形の組で引く。
- 前の版の種類の読み替え: `parseMeasureKind` が `MEASURE_KINDS` に無い文字列を `LEGACY_MEASURE_KINDS`(`distance` → `polyline`・`height` → `orthogonal`・`area` → `areaFree`)で引き、無ければ null。`parseMeasurement` はこれを通すので、`measure:list` で読むファイルの行と `measure:put` の 1 件のどちらも今のキーになる。ファイルは次にその計測を書く時に今のキーで書き直す(読むだけでは書かない)。表は自前のキーだけを引く(`toString` などを種類にしない)。
- 値の形(`MeasureValues.kind`): `distance`(距離の 3 種とポリライン)、`orthogonal`、`area`、`rectangle`(`area`・`width`・`depth`・`perimeter`・`corners`)、`circle`(円形の 2 種と 3 点の円。`radius`・`center`・`area`・`circumference`)、他は種類と同じ。`mainValue`・`mainNumber`・`detailRows`・ラベルはこの形で分ける。主な値は `distance` が `total`、`orthogonal` が `slope`、`rectangle` が `area`。

#### 13.16.2. 面へ寄せる(`measure-plane.ts`)

`constrainPoint(kind, points, index, hit)` は、計測の今の点の列と寄せる点の番号(`points.length` なら新しい点、それより小さければドラッグで動かす点)から、置く点か null(置かない)を返す。面を決めるのは自分以外の点で、他の点が無ければ寄せない。

- 横(`planeOf` が `horizontal`): `[hit.x, hit.y, 他の最初の点の z]`。`rectangle` の 2 点目(新しい点の番号 1、ドラッグの番号 0・1)は、寄せた後の水平の長さが `MIN_PLANE_M`(0.001 m)未満なら null。
- 距離(縦): もう一方の点の `[x, y]` と `hit.z`。
- 縦の多角形・長方形・円形: 新しい点の番号 1 は、`verticalNormal(p1, hit)`(2 点の水平の差に垂直な水平の単位ベクトル)が求まれば `hit`、水平の距離が `MIN_PLANE_M` 未満なら null。番号 2 からとドラッグは、`p1`・`p2` の法線の面へ `hit − n ((hit − p1) · n)` で投影する(面が求まらなければ null)。ドラッグで `p1`・`p2` のどちらかを動かした結果が水平に重なるなら null。
- `rectCorners(a, b, c)`: `e = b − a`、`o = (c − a) − e ((c − a) · e) / |e|²`(`|e|` が 0 なら `c − a`)で `[a, b, b + o, a + o]`。
- `discAxes(kind, center, rim)`: 半径 `r = |rim − center|` と面の 2 軸を返す。`e1 = (rim − center) / r`。縦は水平の距離が `MIN_PLANE_M` 未満なら null、`e2` は鉛直の単位ベクトルから `e1` の成分を引いて正規化したもの。横は `e2 = (−r_y, r_x, 0) / √(r_x² + r_y²)`。`r` が 0 なら null。描き方の円(`ringPoints`、128 分割)と DXF と値が同じ軸を使う。

#### 13.16.3. 状態機械とコントローラの差分

- `step` のクリック(`placing`): 二度押しの判定の後、`onFirst` が真で形の組が `area` で点が下限(3)以上なら、点を足さずに終える。そうでなければ `constrainPoint(kind, placing.points, placing.points.length, hit)` を置き、null なら何もしない。`armed` の 1 点目は寄せない。
- `step` のドラッグの移動: `constrainPoint(measurement.kind, measurement.points, index, hit)`。null なら直前の点に留める(拾えないときと同じ)。
- Enter はポリラインと多角形の 3 種(`isOpenEnded`)で終え、他の種類の Enter は受けるだけ(`handled` 真)。Escape は `placing`・`armed` から `IDLE` へ 1 回で戻し、`dragging` では押した時の点へ戻すだけ(戻り先は残す)。
- 事象 `click` に任意の `onFirst` を足す。`MeasureController` は `click` と動かさずに離した `up` で、置いている計測(`dragging` の戻り先が `placing` ならその計測)の 1 点目を画面へ写し、カーソルから `HANDLE_HIT_PX`(8 px)以内かを渡す。
- 候補: `MeasureController` はホバーのピックの結果を `#setCandidate(raw)` で受け、`placing` なら次の点として `constrainPoint` で寄せた点を `candidate` に、寄せた点が拾った点と 10⁻⁹ m を超えて違えば拾った点を `guide` に置く(他は null)。`drawList` の入力に `guide` を足す。
- 描き方: 置いている途中の仮の線は `previewLines(placing, candidate)` が返す。`rectangle` の 2 点の後は `rectCorners(p1, p2, candidate)` の閉じた線、`disc` の 1 点の後は `discAxes` の円(求まらなければ最後の点からの線)、他は最後の点から候補への線で、`area` は 2 点目から候補から始点への細い線も足す。どれも橙の破線。`guide` があれば `guide` から候補への線を色 `guide`(CSS の `.m-line.guide`。青 `#1a73e8`・太さ 1.5 px・`2 3` の点線)で描く。
- 直交のラベル: `LabelFormatter.leg('height' | 'horizontal', 長さ)` を足し、`createLabelFormatter` は `measure.label.height`・`measure.label.horizontal` で書く。鉛直の辺・水平の辺・2 点を結ぶ線の中点に、高さの差の絶対値・水平距離・主な値を置く。
- 長方形のラベルは 1 辺目と 2 辺目の中点に辺の長さ、4 隅の重心に主な値。円形のラベルは中心(1 点目)に `measure.label.radius`。

#### 13.16.4. キーの受け口(`shortcutKind`・`Viewport.measureShortcut`)

- `shortcutKind(e, current)`(`measure-tool.ts`): `e.code` が `Digit1`〜`Digit6`・`Numpad1`〜`Numpad6` で、Ctrl・Meta が無く、Shift と Alt の両方ではないときだけ種類を返す(他は null)。修飾なしの組は `[distanceFree, distanceHorizontal, distanceVertical]`・`[areaFree, areaHorizontal, areaVertical]`・`[rectangleHorizontal, rectangleVertical]`・`[orthogonal]`・`[point]`・`[polyline]` で、`current` が組の中なら次(最後の次は最初)、外なら組の最初を返す。Shift は 1〜4 で横、Alt は 1〜4 で縦の距離・多角形・長方形・円形。`KIND_SHORTCUTS` はツールチップのキーの文字(IVION の 13 種だけ)。
- `Viewport` は host の `(window:keydown)` で `measureShortcut(e)` を呼ぶ。`e.repeat`・サイトを開いていない(`MeasureService.open` が偽)・体積の計測の間・インスタンスのダイアログ・体積と計測の削除の確認・3D モデルの置き場の問い合わせの間は何もしない。`e.target` を `focusKind` に通して入力欄・選択欄・スライダなら何もしない。`shortcutKind` が種類を返したら既定の動作を止めて `MeasureService.selectTool(kind)` を呼ぶ。
- `MeasureService.selectTool(kind)`: 選んでいる種類と同じ、上限に達している、サイトを開いていないときは何もせず、他は `tool` を `kind` にする(`toggleTool` と違い外さない)。道具の切り替えは今までどおり `tool` の signal から `MeasureController.setTool` へ渡る。
- 数字のキーは `CloudNavigator` の持ち手の列(`CLAIM_KEYS`)を通さない。持ち手の `key` は Alt の付いたキーを受けない(`keyAccepted`)ためと、パノラマの表示の入力の振り分け(§13.15.2)と別に 1 か所で受けるためである。数字のキーは視点の移動のキーに無いので取り合わない。

#### 13.16.5. 計測の節(`measure-panel.ts`)

- 種類のボタンは `kindGroups`(`IVION_MEASURE_KINDS` と残り)の 2 つの `role="toolbar"`(`measure-kinds-ivion`・`measure-kinds-own`)に並べ、`grid-template-columns: repeat(auto-fill, minmax(28px, 1fr))` で節の幅に合わせて折り返す。2 つ目の行の上に区切りの線を引く。
- ツールチップは `kindTitle(k)`: `KIND_SHORTCUTS` に有れば `measure.kindKey`(`name`・`key`)、無ければ種類の名前。上限の間は今までどおり `measure.full`。
- `KIND_ICONS` は 17 の種類の線画(`polyline` が前の版の距離の絵、`orthogonal` が高さの絵、`areaFree` が面積の絵)。右ツールバーの計測の絵は `KIND_ICONS.polyline` と同じ値。
- 詳細の行(`detailRows`): 区間が 1 つの `distance` は長さ・水平距離・高さの差、`orthogonal` は斜めの距離・水平距離・高さの差、`rectangle` は面積・辺 1・辺 2・周長、`circle` は半径・直径・面積・円周・中心。文言は `measure.value.{length,sideA,sideB,circumference}` を足す。
- 種類の名前の辞書 `measure.kind.<キー>` の IVION の 13 種の値は、mmview2 の `sharedMeasurement.type.<キー>` と同じ文字列にする。

### 13.18. 計測の編集と表示の操作

上位は機能設計 §12.18。編集の計算(移動・回転・複製・色・入力の確かめ・フォルダの並び・補助平面の形)は three と DOM の無い純関数(`measure-edit.ts`)に置き、ギズモの持ち手・描画の列・サービスはそれを呼ぶだけにする。全体の移動のギズモは 3D モデルのギズモ(`TransformGizmo`)を、スペースクリアのセッション(§62.18)と同じく代理の物に付けて流用する。

#### 13.18.1. ファイルとデータ

| ファイル | 責務 |
|---|---|
| `shared/measure.ts` | `Measurement` に省ける `color`・`note`・`folder` を足し、`parseMeasurement` で確かめる。表示の設定の型 `MeasureDisplay`・既定 `DEFAULT_MEASURE_DISPLAY`・`parseMeasureDisplay` |
| `renderer/view/measure-edit.ts` | 新規。`measureCenter`・`translateMeasurement`・`rotateMeasurement`・`withinLimits`・`duplicateMeasurement`・`nextColor`(`MEASURE_COLORS`)・`normalizeNote`・`normalizeFolder`・`groupByFolder`・`helperPlane` |
| `renderer/view/measure-gizmo.ts` | 新規。`MeasureGizmoInput`(ギズモの持ち手)と `yawOf` |
| `renderer/view/measure-draw.ts`・`measure-overlay.ts`・`measure-format.ts` | 色・名前・区間の長さ・カーソルの座標・補助平面・ホバーの道具の描画の列と DOM(§13.18.4) |
| `renderer/view/measure-controller.ts` | `setDisplay`・`setPreview`・`hoverId`・`hoverPoint` と、ホバーの道具の判定(§13.18.4) |
| `renderer/view/site-view-controller.ts` | `useMeasureGizmo`(持ち手の列への入れ方。§13.18.2) |
| `renderer/view/pano-view-controller.ts` | 拡大鏡の入切 `magnifierOn` と点群の表示の拡大鏡(§13.18.5) |
| `renderer/services/measure.service.ts` | `recolor`・`setNote`・`setFolder`・`setFolderVisible`・`copy`・`paste` と `clipboard` |
| `renderer/app/viewport.ts` | ギズモの載せ方、ホバーの道具の受け手、表示の設定の受け渡し、Ctrl+C・Ctrl+V、試験の口 |
| `renderer/app/measure-panel.ts`・`i18n/*.json`・`styles.scss` | フォルダの見出し・詳細の色・フォルダ・説明の欄・表示の行、文言、見た目 |
| `shared/bridge-api.ts`・`main/settings-store.ts`・`renderer/services/settings.service.ts` | 設定の `measureDisplay` |
| `shared/test-probe.ts` | 計測の口の 1 件に `color`・`note`・`folder`、状態に `hoverTools`・`gizmo` |

- `color` は `/^#[0-9a-f]{6}$/`、`note` は 1〜1,000 字(コードポイント)、`folder` は 1〜100 字で前後に空白の無い文字列。無い項目は書かない(キーごと省く)。上限は `MEASURE_LIMITS.noteLength`・`folderLength`。形が合わなければ `parseMeasurement` が null を返し、`measure:put` は拒み、読む列からは捨てる(§13.3.1)。
- `measureDisplay`(設定のファイルの項目): `{ names, segments, cursor, magnifier, plane }` の 5 つの真偽値。既定は `{ false, true, false, true, false }`。`settings:update` は 5 つをそろえた値だけを受け(`parseMeasureDisplay`)、読むときは項目ごとに真偽値でなければ既定へ戻す(`readMeasureDisplay`)。

#### 13.18.2. ギズモの持ち手(`MeasureGizmoInput`)

- 依存: `gizmo`(`TransformGizmo` の必要な口)・`target()`(ギズモを出す計測)・`camera()`・`size()`・`preview(m | null)`・`commit(m)`・`requestRender()`。`Viewport.#startMeasureGizmo` が作り、ギズモの `root` を 3D モデルの層の `overlay` へ足し、`engine.beforeEachRender` で `prepareFrame` を呼ぶ。`target()` は `MeasureService.selected()` が表示を入れていて、`MeasureController.active` が偽で、スペースクリアのセッションが無いときだけその計測を返す。
- `prepareFrame()`: 控えた移動を当て、計測が無ければ外す(ドラッグ中なら取り消す)。在れば、ドラッグ中でなければ代理の物(`proxy`。シーンに入れない)を `measureCenter(points)` に置いて向きを単位にし、`space = 'world'`・`axes = null`・`moveWithRotate = true` で `attach(proxy, 'translate')` と `update(camera)` を行う。
- `down`: 修飾キーの無い左の押下で、付けていて `hitTest` が軸を返せば、代理を重心に置き直して `begin` し、押した時の計測・重心・代理の位置と向き・回転か(軸が `rz`)を控えて真を返す。`move` は位置を控えて描き直しを頼み、描く前に `drag` を 1 回当てる。
- `onChange`(ギズモが代理を動かした): 回転なら `q_now・q_start⁻¹` の `yawOf`(`2·atan2(z, w)`)で `rotateMeasurement(m0, 重心, 角)`、移動なら代理の位置の差で `translateMeasurement(m0, 差)` を求め、`withinLimits` を満たすときだけ写しにして `preview` へ渡す。
- `up`: `end()` が動かしたと返し、写しが押した時と違えば `preview(null)` の後に `commit(写し)` を 1 回呼ぶ。`commit` は `MeasureService.update`(§13.10 の 1 件の書き)。
- 取り消し: ドラッグ中の `key('Escape')` と `cancel` は `gizmo.cancel()`・`preview(null)` で押した時へ戻し、保存しない。ドラッグ中でない Escape は受けない(計測の状態機械へ渡す)。
- 持ち手の列: `SiteViewController.useMeasureGizmo(claim)` が、`#claims` の計測(`MeasureController`)の直前と、パノラマの表示の列 `#panoClaims` の先頭に、カーソルを当て直す包みで入れる。外す関数を返す。
- `MeasureController.setPreview(m)`: null でなければ描く列(`#shown`)の同じ id を写しに替える(点の印・ラベル・値が追従する)。

#### 13.18.3. 複製・色・説明・フォルダ(`MeasureService`)

- `copy()`: `selected()` を `clipboard` に入れて真を返す。選んでいなければ偽。`clipboard` は `siteChanged` で消さない。
- `paste(at)`: `clipboard` が無い・`full()`・サイトを開いていないときは偽。`duplicateMeasurement(src, { id: newId(), name: nameFor(kind), createdAt: now() }, at)` を作り、`withinLimits` を満たせば `add` と `select` を行って真を返す。`duplicateMeasurement` は `visible` を真にし、`at` があれば `at − points[0]` だけ全体を動かす。
- `Viewport.measureShortcut`: 数字のキーと同じ受ける条件(`e.repeat`・ダイアログ・確認・入力欄・選択欄・スライダのフォーカス)の後で、Ctrl か Meta があり Shift と Alt が無く `e.code` が `KeyC`・`KeyV` のときに受ける。`KeyC` は `copy()` が真なら既定の動作を止める。`KeyV` は `MeasureController.snapshot().mode` が `placing`・`dragging` でなく、ギズモのドラッグ中でなければ `paste(MeasureController.hoverPoint())` を呼び、真なら既定の動作を止める。`hoverPoint()` は最後のホバーの位置(canvas の外なら null)で `pickAt` した点。
- `recolor(id)`: `nextColor(今の色, random)` を当てて `update`。`nextColor` は `MEASURE_COLORS` から今の色を除いた候補の `floor(random() × 件数)` 番目。
- `setNote(id, input)`・`setFolder(id, input)`: `normalizeNote`・`normalizeFolder`(前後の空白を落とし、空は null = 外す、上限を超えたら undefined = 取りやめ)。取りやめ・変わらないときは書かず、null ならキーを省いた計測、他はその値で `update`。
- `setFolderVisible(folder, visible)`: そのフォルダの計測のうち表示が違うものを 1 件ずつ `update`。
- `groupByFolder(list)`: `folder` の無い計測を順のまま 1 つの組(`folder: null`。無ければ組を作らない)にして先に、その後にフォルダの名前を `localeCompare` の順に、中は順のまま並べる。

#### 13.18.4. 描画の列とホバーの道具

- `DrawInput` に `display`(`DrawDisplay` = `names`・`segments`・`cursor`・`plane`。省けば `{ false, true, false, false }`)と `hoverId` を足す。
- 色: `normal` の計測が `color` を持てば、その計測の `path`・`fill`・`marker` に `tint` を添える。`MeasureOverlay` は `tint` を `style.stroke`(線)・`style.fill`(面と印。面は `fill-opacity` 0.15)へ当て、無ければ style を空にして CSS の色に戻す。
- 名前: `names` が真で種類が `section` でなければ、主な値のラベル(`main: true`。ポリラインは合計)の文字列を `名前\n値` にする。ラベルは `white-space: pre` で 2 行に出す。
- 区間の長さ: `segments` が偽なら、ポリラインの区間と長方形の 2 辺の `segment` のラベルを作らない。
- カーソルの座標: `cursor` が真で `LabelFormatter.cursor` が在れば、候補の位置に `key: 'cursor'`・`anchor: 'cursor'`(CSS で 12 px ずつ右下へ)のラベルを足す。文字列は `measure.label.cursor`(x・y・z を長さの桁で)。
- 補助平面: `plane` が真で置いている計測があり、`helperPlane(kind, points)` が 4 隅を返せば、`color: 'plane'` の `fill`(`plane:fill`)と閉じた破線の細い `path` を列の先頭に置く(計測の線・候補より下)。`helperPlane` は横の種類なら `points[0]` を中心にした一辺 `2 × HELPER_PLANE_HALF_M`(4 m)の水平の正方形、縦の多角形・長方形・円形なら 1・2 点目が水平に `MIN_PLANE_M` 以上離れていれば、2 点の外へ 2 m ずつ伸ばし 1 点目の高さ ± 2 m の鉛直の長方形、他(自由・距離(縦)・面が決まらない)は null。
- ホバーの道具: `hoverId` の計測(置いている計測でない)の最初の主な値のラベルを書いたら、同じ位置で `{ type: 'tools', key: 'tools', id, x, y }` を列の最後に 1 つ置く。
- `MeasureController.hover`: 道具を選んでいない(`idle`)間で、印の上でなく、視点が動いておらず、`toolsBlocked()`(`Viewport` が渡す。ギズモのハンドルの上かギズモのドラッグ中)が偽なら `writer.labelAt` の id を `hoverId` にし、変われば描き直しを頼む。`render` は `idle` でない・視点が動いている間は `hoverId` を null にする。
- `MeasureOverlay`(受け手 `MeasureOverlayActions` = `run(action, id)`・`title(action)`・`leave()`): `tools` の項目があれば、`measure-hover-tools` の要素(`pointer-events: auto`)に `measure-hover-color`・`-hide`・`-remove` の 3 つのボタンを作り、主な値のラベル(クラス `main`)の右端から 2 px 重ねて置く。カーソルが要素の上にいる間(`pointerenter`〜`pointerleave`)は項目が無くなっても残し、`pointerleave` で消して `leave()`(描き直し)を呼ぶ。ボタンの `click` は要素を消してから `run` を呼ぶ。`Viewport` は `color` を `recolor`、`hide` を `setVisible(id, false)`、`remove` を `requestRemove`(確認のダイアログ)へ渡す。

#### 13.18.5. 表示の設定と拡大鏡

- `Viewport` は `settings().measureDisplay` の `names`・`segments`・`cursor`・`plane` を `MeasureController.setDisplay` へ渡す(変わるたび)。
- `PanoViewController` の依存に `magnifierOn?(): boolean` を足し、`Viewport` は `measureDisplay.magnifier` を返す。`#drawMagnifier` は、カーソルの位置が無い・canvas が無い・道具を選んでいない・`magnifierOn()` が偽のときに消し、他はパノラマの表示か点群の表示かによらず描く。点群の表示(`#current` が null)のポインタの移動でも `#magnifierAt` を更新し、道具を選んでいる(か出している)間は描き直しを頼む。
- 計測の節の「表示」の行は `MEASURE_DISPLAY_KEYS` の順に `measure-display-<キー>` のチェックを並べ、変えると 5 つをそろえて `settings:update` の `measureDisplay` を書く。

#### 13.18.6. 計測の節の編集の欄(`measure-panel.ts`)

- 一覧は `groups`(`groupByFolder` の組ごとに行の値と、中が全部表示を入れているか)で描く。フォルダの組は `measure-folder` の見出し(`measure-folder-toggle`・`measure-folder-visible`・`measure-folder-name`・件数)の後に、畳んでいなければ行を `in-folder` で字下げして並べる。畳んだフォルダは `collapsed`(コンポーネントの signal。保存しない)。
- 行の種類の絵(`measure-row-icon`)の `color` を計測の色にし、名前の `title` を説明(無ければ改名の案内)にする。
- 詳細の下に、色の見本(`measure-color-swatch`。無ければ `#f57c00`)と `measure-color`(`recolor`)、`measure-folder-input`(`datalist` に今あるフォルダ。`change` で `setFolder`、Enter で欄を離す)、`measure-note`(`textarea`。`change` で `setNote`)を置く。入力欄の `maxLength` は上限の字数。
