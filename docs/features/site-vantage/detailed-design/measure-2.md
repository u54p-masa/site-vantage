<!-- detailed-design.md の分割パーツ(13. 点をピックして測る計測のうち 13.16。IVION にそろえた種類とキー操作)。節番号(§)は本体の続き。§13.1〜§13.15 は measure.md。目次: ../detailed-design.md -->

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
