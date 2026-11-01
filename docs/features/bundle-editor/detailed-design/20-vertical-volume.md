<!-- detailed-design.md の分割パーツ(垂直のボリューム。1. ファイル構成 1.23. / 2. データ 2.22. / 3. I/F 3.20. / 4. プログラム 4.55.〜4.59. / 5. 処理フロー 5.44.〜5.45.)。目次: ../detailed-design.md -->

### 1.23. 垂直のボリュームで足す・変えるファイル

機能設計 §2.29(置く・直す・描き方・一覧と属性)・§3.7(向きと面)・§3.10(局所座標と判定)・§3.14(レポートの向き)を受け持つ。設計の芯は「どの向きのボリュームも局所座標 (u, v, w) の柱として持ち、サイト座標との行き来は 1 か所の純関数で行う」ことで、水平は恒等の写像(写像を持たない)にする。これにより、判定・置く・直すの式は水平のものをそのまま使い、垂直で変わるのは「どこで局所座標へ直すか」と「どの面の上で動かすか」だけになる。

ボリュームごとの処理の設定(詳細設計 18 番のパーツ)と点群の処理のプレビュー(19 番)の後に実装する前提で書く。プロジェクトの形は、それらが作る版 2 の形に `orientation`・`plane` を足す。

| パッケージ | ファイル | 変えること |
|---|---|---|
| core | `mask/frame.ts`(新規) | 局所座標の写像 `VolumeFrame` と、`frameOf`・`volumeOrientation`・`toLocal`・`fromLocal`・`dirToLocal`・`volumeCorners`(§4.55) |
| core | `project/schema.ts` | 型 `VolumeOrientation`・`VolumePlane` と `Volume` の `orientation?`・`plane?`、版 2 の zod の形と検査(§2.22) |
| core | `project/migrate.ts` | 版 1 の読み替えで各ボリュームに `orientation: 'horizontal'` を書く(§2.22) |
| core | `mask/types.ts` | `Prism` に `frame?`・`bounds?`、`PlannedVolume` に `orientation?`(`normalizeVolume` はいつも入れる。手で組む柱は省けて水平とみなす)、`ReportVolume` に `orientation`(§4.55・§3.20) |
| core | `mask/geometry.ts` | `pointInPrism`・`rayEntry` が柱の `frame` で点・視線を局所座標へ直してから今の式で判定する(§4.55) |
| core | `mask/normalize.ts` | `normalizeVolume` が局所座標の多角形・`bounds`・サイト座標の `box`・`sphere`・`frame` を作る(§4.55) |
| core | `mask/report.ts` | `volumes[]` に `orientation` を載せる(§3.20) |
| core | `geometry.ts` | 幾何の入口に `mask/frame.ts` の値を足す(§3.20) |
| cli | `commands/export.ts`・`i18n/ja.json` | ボリュームの表に「向き」の列(§3.20) |
| app | `renderer/edit/vertical-volume.ts`(新規) | 2 点からの面と矩形・小さすぎる形・置いている途中の遷移と図形・回転のハンドルの式・形の中心 `verticalCenterXY`・正対する向き(§4.56・§4.57・§4.59) |
| app | `renderer/edit/placement.ts` | `PlacingDraft` に垂直の下書き、`RejectReason` に `verticalStacked`・`verticalFlat`、平面の座標で置く下書きの型 `PlanarDraft`(`draftFigure` が受ける。§4.56) |
| app | `renderer/edit/handles.ts` | ハンドルの並びを局所座標で作りサイト座標で返す。押す面 `faceW`・厚みの軸 `heightAxis` を足す(§4.57) |
| app | `renderer/edit/mask-ops.ts` | `newVolume` に面、`finalizeVolume` に面の丸め、厚みの入力の `thicknessToAttrs`(§4.57・§4.59) |
| app | `renderer/edit/edit-look.ts` | 値の札に厚み、回転の札に面の向き(§4.57) |
| app | `renderer/edit/mask-list.ts` | 一覧の項目に向き、`volumeCamera` の箱をサイト座標の隅から(§4.59) |
| app | `renderer/map/map-volumes.ts`(新規) | 2D 地図に描くボリュームの図形と階の絞り込み・細い帯の判定(§4.58) |
| app | `renderer/map/map-renderer.ts`・`app/map-panel.ts` | `MapDrawState.volumes` を描く・渡す(§4.58) |
| app | `shared/edit-keys.ts`・`renderer/services/cloud-preview.service.ts` | 形の鍵に向きと面を含める(§2.22) |
| app | `renderer/services/edit-store.service.ts` | 道具 `volumeVertical` と垂直の下書きの操作(§4.56) |
| app | `renderer/services/project-store.service.ts` | 保存するとき向きの無いボリュームへ `orientation: 'horizontal'` を足す `withVolumeOrientation`(§2.22) |
| app | `renderer/view/edit-pointer.ts` | `volumeVertical` を矩形の押し方へ振り分ける(§4.56) |
| app | `renderer/view/view-controller.ts` | 置く・ハンドル・正対して寄る(§5.44・§5.45・§4.59) |
| app | `renderer/view/edit-layer.ts`・`edit-icons.ts` | 柱を局所座標から描き、厚みの矢印を法線の向きに倒す(`iconTexture` の回す角。§4.58) |
| app | `renderer/app/edit-toolbar.ts`・`mask-attributes.ts`・`mask-list-panel.ts`・`i18n/ja.json` | 道具とツールチップ、向きと厚みの欄、一覧の印(§4.59) |

パノラマ表示・正距円筒の表示の投影の重ね表示、数え上げ、ぼかしのプレビュー、点群のプレビュー、点の強調、書き出しは、core の判定(§4.55)を通るので変えるファイルは無い。

### 2.22. ボリュームの向きと面

- 項目: `orientation`(`'horizontal' | 'vertical'`、省けば水平)と `plane`(`origin`: サイト座標の [x, y]、`headingDeg`: 局所座標の u 軸の、サイトの X 軸から反時計回りの角度)。`Volume` の型ではどちらも省ける項目にする(版 2 で向きを省いたファイルを型のまま扱うため)。
- 形と高さの意味: 水平は今までどおりサイト座標の xy と z。垂直は `shape` が面の上の (u, v)(v はサイト座標の z そのもの)、`zBottom`・`zTop` が面からの距離 w の下端・上端(奥の厚み = −`zBottom`、手前の厚み = `zTop`)。項目の名前は向きで変えない(判定・丸め・下限・履歴・数え上げの鍵を 1 つの形で扱うため。名前と意味がずれるのは属性の欄と札の文言で補う)。
- zod(版 2 の `volumeSchema`): `orientation` は列挙で省略可、`plane` は `looseObject({ origin: point2, headingDeg: z.number() })` で省略可。`orientation === 'vertical'` で `plane` が無ければ違反(path `plane`、kind `required`。既存の `order`・`duplicate` と同じく refine の `params.kind`)。水平で `plane` があっても受け付けて使わず、書き戻すときはそのまま出す。検査は既定値を入れない(`validateAndMigrate` が返すのは入力の写し)ので、向きを省いたボリュームは省いたまま返り、判定の側(`volumeOrientation`)が水平と読む。
- 版 1 の読み替え: `migrateProject` は各ボリュームに `orientation: 'horizontal'` を書く(あれば値を置き換え、無ければ末尾に足す)。版 1 のファイルに知らない項目として `orientation: 'vertical'` が書かれていても、面の検査を通っていないので垂直として読ませない。`plane` は知らない項目として残す。
- アプリは向きを省かずに書く(水平も `orientation: 'horizontal'`)。置くボリュームは置いた時点で向きを持つ。読んだボリュームに向きが無ければ、開いたときも変えたときも値には足さず(値を変えないまま未保存の印を付けないため)、保存するとき(`ProjectStore` の `save`・`saveAs` が `projectSave` へ渡す値)に `withVolumeOrientation` で向きの無いボリュームへ `orientation: 'horizontal'` を `name` の次(`name` が無ければ `id` の次)へ足してから書く。足すのは書く値だけで、今の値と保存した時点の中身の文字列は足さないままにする(足すかどうかは値から決まるので未保存の印の比べ方は変わらず、取り消しの履歴とも食い違わない)。キーの並びは `id`・`name`・`orientation`・`plane`(垂直だけ)・`shape`・`zBottom`・`zTop`・`pointCloud`・`panorama`。
- 不変条件(アプリが書く値): `headingDeg` は −180〜180 に畳み 0.001° に丸める。`origin` は 0.001 m に丸める。垂直の矩形の `rotationDeg` は 0(面の上で回すハンドルは持たない。ファイルが 0 以外を持っていても判定と描画は従う)。
- 形の鍵: `shared/edit-keys.ts` の `volumeShapeKey` は、垂直のときだけ列の末尾に `['vertical', origin x, origin y, headingDeg]` を足す。水平(省いたものを含む)の鍵は今の文字列のまま変えない(控えの `HitLedger` と重ね表示の鍵を作り直さないため)。点群のプレビューの鍵(`cloud-preview.service.ts` の `cloudPaintKey`)も、`volumeOrientation` の値と垂直のときの面を含める(向きを省いたものと `horizontal` は同じ鍵)。面を回すと鍵が変わり、数え上げ・重ね表示・プレビューが求め直される。

### 3.20. I/F に足すもの

- 幾何の入口 `@bundle-editor/core/geometry`: `frameOf`・`volumeOrientation`・`toLocal`・`fromLocal`・`dirToLocal`・`volumeCorners` の値と、型 `VolumeFrame`・`VolumeOrientation`・`VolumePlane`。`mask/frame.ts` は `project/schema.ts` を型だけで読み、入口の不変条件(§1.9。zod などを値で辿らない)を保つ。公開 API(`index.ts`)には足さない。
- レポート(§3.6)の `volumes[]`: `name` の次に `orientation`(`horizontal` / `vertical`。向きを省いたボリュームは `horizontal`)。レポートの版は変えない(ボリュームごとの処理の設定で上げる版 2 に含める)。
- CLI の `export` の表(§3.5): 「名前」の次に「向き」の列。辞書は `export.colOrientation`・`export.orientationHorizontal`・`export.orientationVertical`。
- アプリの辞書(`renderer/i18n/ja.json`): `edit.toolVolumeVertical`・`edit.toolVolumeVerticalHint`・`edit.rejectVerticalStacked`・`edit.rejectVerticalFlat`・`edit.dragThickness`、`maskAttr.orientation`・`maskAttr.orientationHorizontal`・`maskAttr.orientationVertical`・`maskAttr.thicknessFront`・`maskAttr.thicknessBack`、`maskList.kindVolumeVertical`・`maskList.kindVolumeHint`・`maskList.kindVolumeVerticalHint`。文言は機能設計 §2.29 の表記に合わせる。

### 4.55. 局所座標と柱の判定(core)

- `VolumeFrame`(`mask/frame.ts`): 面の点 `origin` と向きの余弦・正弦 `cos`・`sin` を持つ素のデータ(クラスにしない。点の強調の worker へ構造化複製で渡すため)。水平は写像を持たない(`null`)。
- `frameOf(volume)`: 水平(向きを省いたものを含む)は `null`。垂直は `plane` から作る。`headingDeg` が 90° の倍数のときは余弦・正弦を 0・±1 ちょうどにする(`Math.cos(π/2)` は 0 にならず、サイトの軸に沿った壁で「境界ちょうどは中」が浮動小数の誤差で崩れるため)。垂直で `plane` が無ければ `INTERNAL`(スキーマが通さないので呼び手の誤り。エラーのコードは増やさない)。
- `toLocal`・`fromLocal`・`dirToLocal`: 機能設計 §3.10 の式。`frame` が `null` なら値を写さずに返す。`dirToLocal` は回転だけで、長さを保つ(視線の t の単位が変わらない)。
- `volumeCorners(volume)`: 柱の頂点(多角形の頂点 × 下端・上端)のサイト座標。外接箱・地図・カメラの寄せ方が共有する。自己交差を見ないので、ドラッグの途中の形でも投げない。
- `Prism` の項目: `polygon`・`zBottom`・`zTop` は局所座標、`bounds` は局所座標の外接箱(3 段の判定の 2 段目)、`box`・`sphere` はサイト座標(枝刈り・円錐・ボクセルの格子)、`frame` は写像。`frame`・`bounds` は省ける項目にし、無ければ水平で `bounds` は `box` と同じとみなす。省けるようにしたのは、柱を手で組む既存の試験・合成データと、並行して書き換わる書き出しの側を変えずに済ませるため。`normalizeVolume` はいつも両方を入れる。
- 局所座標へ直す所は `pointInPrism`(点)と `rayEntry`(視線の起点と向き)の 2 つだけにする。呼び手(点群のマスク・平均色の集計・パノラマのマスクとカメラが中か・パノラマのセッション・点群のプレビューの判定・点の強調・ビューのボリュームの当たり)は柱を渡すだけで、向きを知らない。
- 捨てた案: 機能設計 §3.10 の「データセットごとに `site_transform` と局所座標の写像を合成した写像を 1 度だけ作る」は、合成した写像で写すのと、サイト座標へ写してから局所座標へ直すのが同じ結果になる(どちらも回転と平行移動)ので、合成はしない。合成は呼び手ごとにボリュームの数だけ写像を持たせることになり、上の「呼び手は向きを知らない」が崩れる。垂直の点 1 つあたりの差は掛け算 6 回。
- 捨てた案: 垂直の柱をサイト座標の多角形の柱へ変えて判定する。垂直の柱は z 方向の柱でないので、今の 3 段の判定と t_in の式に乗らない。
- 枝刈り(計画の点群のノード・`CloudPreviewJudge.needsCollect`)とボクセルの格子は、サイト座標の `box` を使う(格子は向きによらずサイトに揃える。機能設計 §3.10)。垂直の板は斜めに置くとサイトの外接箱が板より大きく、枝刈りが緩くなるだけで結果は変わらない。

### 4.56. 垂直の矩形を置く(app)

- 道具: `EditTool` に `volumeVertical`。点群表示だけで選べ(`toolFitsMode` の表)、ポインタの振り分け(`edit-pointer.ts`)は矩形と同じ(Alt は見回し)。道具の行は「矩形のボリューム」「多角形のボリューム」の後に並べ、ツールチップを付ける。
- 下書き: `PlacingDraft` に `{ kind: 'vertical', phase: 'pressed' | 'armed', start: Vec3, current: Vec3 | null }`(点はサイト座標の点群の点)。床の高さ `floorZ` を持たない(`placingFloorZ` など下書きの種類で分ける所は垂直を足す)。
- 面と矩形 `verticalPlaneOf(p1, p2, camera)`: 機能設計 §2.29.1 の式。h = atan2(Δy, Δx)、カメラの位置 c で (c − o)·e_w < 0 なら h に 180° を足し(0 ちょうどは足さない)、−180〜180 に畳む。返す形は `origin`(2 点の水平の中点)・`headingDeg`・矩形(中心 (0, 2 点の高さの中央)・幅 = 水平の距離・奥行き = 高さの差・回転 0)、厚みは −0.1〜0.1。丸めは `finalizeVolume`(§4.57)。
- 小さすぎる形: 水平の距離 < 0.1 m は `verticalStacked`、高さの差 < 0.05 m は `verticalFlat`(両方なら `verticalStacked`。面の向きが決まらないことの方が先に直すべきため)。下限ちょうどは受け付ける(既存の `EPS` で誤差に倒す)。定数は `MIN_PLANE_SPAN`・`MIN_VERTICAL_RISE`(仮の値。実物レビューで直す)。
- 離した時の遷移 `releaseVertical(draft, current, click, camera)`: 矩形の `releaseRect` と同じ形の結果(`placed` か `armed`)に、`armed` のときの理由(`noPoint`・`verticalStacked`・`verticalFlat`・無し)を添える。`pressed` で、クリック・点が無い・小さすぎるのどれかなら理由なしで `armed`(1 つ目の角を置く)。`armed` で点が無い・小さすぎるなら理由つきで `armed` のまま。それ以外は `placed`。
- 置いている途中の図形 `verticalDraftFigure(draft, cursor, camera)`: 1 つ目の角と、カーソルの下の点(無ければ図形は角の点だけ)で `verticalPlaneOf` を求め、面の上の矩形の 4 隅をサイト座標の閉じた破線で返す。小さすぎる位置は `invalid`。返す形はビューの `DraftScene` にそのまま入る 3D の点。
- `EditStore`: `beginVertical(start)`・`moveVertical(current)`・`releaseVertical(current, click, camera)`。置けたら `newVolume` に面を渡して足し(1 操作として履歴へ)、選択中にして道具を「選ぶ」へ戻す(§2.18 と同じ)。理由つきの `armed` は `reject(reason)` で知らせの行に出す。

### 4.57. ハンドルとドラッグ(app)

- 方針: ハンドルの式(`dragVolume`・`dragHeight`・`heightFromScreen`)は局所座標の値で動かす。水平は局所 = サイトなので、今の試験の期待は変わらない。ビューは視線を `toLocal`・`dirToLocal` で局所座標へ直してから渡す。
- 押す面 `faceW(volume)`: 水平は `zBottom`(底面)、垂直は `zTop`(手前の面)。角・辺・頂点・中点・本体の押した点と今の点は、押した時点のボリュームの w = `faceW` の面と視線の交点の (u, v)。
- `volumeHandles(volume)`: 局所座標で並べて `fromLocal` でサイト座標にして返す(呼び手は画面へ写すだけ)。垂直は角・辺・頂点・中点を手前の面に、厚みのハンドルを手前・奥の面の中央(`which` は `top` が手前、`bottom` が奥)に置く。回転のハンドルは、局所座標の外接矩形の右(u が最大)の辺から `ROTATE_OFFSET_M` だけ外、高さ(v)の中央、手前の面。手前から見た右が +u になるのは e_w = e_u × e_v による。厚みのハンドルには向き `axis`(サイト座標の法線)を添え、描き方(§4.58)が使う。
- 厚み: `heightAxis(volume)`(局所座標の形の中心の (u, v))を通る w の直線の上で、局所座標の視線に最も近い点を厚みの端にする(`dragHeight` の式のまま。15° の判定は局所座標の視線の w 成分で行うので「視線と法線の成す角」になる)。下限 0.01 m で止まり、面を越えて負になってよい。
- 回転(垂直)`rotateVerticalVolume({ volume, start, current, shift })`: 押した点と今の点は、回転のハンドルの高さの水平面と視線の交点のサイト座標の xy。形の中心(局所座標の中心の w = 0 の点)のサイト座標の xy の周りの角の差を `roundAngle` で 1°(Shift で 15°)に丸めて `headingDeg` に足し、中心のサイト座標が動かないように `origin` を求め直す。局所座標の形と厚みは変えない。向きの絶対値ではなく差を丸めるのは、2 点から決めた面の向きが整数でなく、絶対値を丸めると掴んだだけで面が跳ぶため。水平の回転(`dragVolume` の `rotate`)は変えない。
- 丸め `finalizeVolume`: 今の形と高さの丸めと下限に加え、`plane` があれば `origin` を 0.001 m、`headingDeg` を −180〜180 に畳んで 0.001° に丸める。
- 値の札 `dragValueLabel`: 垂直の厚みは `edit.dragThickness`(手前 = `zTop`、奥 = −`zBottom`、0.001 m まで)、垂直の回転は `edit.dragRotation` に `headingDeg` を畳んだ値(0.1° まで)。
- 「多角形にする」`toPolygon` は局所座標の 4 隅を頂点にするので、向きと面を変えずにそのまま使える。

### 4.58. 描き方と 2D 地図(app)

- `EditLayer` のボリューム: 辺・面の頂点を局所座標で組み、`fromLocal` でサイト座標にしてから今の材質と描く順(§4.43)で描く。水平の底面・上面・縦の辺は、垂直では奥の面・手前の面・厚みの辺になる。辺と面の頂点の組み立ては純関数 `volumeEdgeSegments`・`volumeFaceTriangles` に切り出し、描画のクラスの外で試す。
- 厚みの矢印: `PlacedHandle.axis` を持つハンドルは、ビューが渡す `EditSceneState.screenAngle(position, axis)` の角で、縦の矢印の形を回した texture(`edit-icons.ts` の `iconTexture(look, rotation)`。1° ごとに作って持つ)の点で描く。角は、ハンドルの位置と法線の向きへ 1 m 進めた点を画面へ写した 2 点から純関数 `axisScreenAngle` で求め、2 点の距離が 1 px 未満(視線が法線に沿う)なら `null` で回さない。水平の高さの矢印は今の描き方のまま。
- 回転の案内の円: 中心は形の中心のサイト座標(w = 0、高さは回転のハンドルの高さ)、半径は中心から回転のハンドルまでの水平の距離。
- 2D 地図 `mapVolumeFigures(volumes, floor, selectedId)`(`map/map-volumes.ts`): 表示中の階すべての高さの範囲 [zMin, zMax)(最小〜最大の 1 つ。§4.62)と、`volumeCorners` の z の範囲 [zLo, zHi] が zHi ≥ zMin かつ zLo < zMax で重なるボリュームだけを返す(「全階」は `null` ですべて)。境の扱いは `floorIndexOf` の半開区間に合わせる。水平は形の多角形の輪郭(`outline`)、垂直は局所座標の u の範囲 × w の範囲の 4 隅をサイト座標の xy にした帯(`band`。帯の中線と厚みも添える)。選択中を最後に並べる(上に描く)。
- 細い帯 `bandStroke(thicknessM, pxPerM)`: 画面の太さが 2 px 未満なら太さ 2 px の中線、2 px 以上なら帯を塗る。地図の 1 m の画面の長さは `MapModel` の view の写しから求める。
- `MapRenderer` は階の輪郭とクロップの外形の後、地点の円の前に描く(円と扇を隠さない)。色は選択中が `EDIT_COLORS.accent`、ほかは `EDIT_COLORS.other`。`MapPanel` は `EditStore` の値(ドラッグ中は今の形に差し替え)と選択から `volumes` を作り、値・選択・ドラッグ・階が変わったら描き直す。編集の値が無い(プロジェクトが無い)間は描かない。地図のクリックは今のまま地点の移動で、ボリュームの当たりは持たない。

### 4.59. 一覧・属性・移り方(app)

- 一覧の項目 `MaskListItem` に `orientation`(2D マスクは `null`)。印は水平が `maskList.kindVolume`、垂直が `maskList.kindVolumeVertical` の文字の印で、ツールチップはそれぞれの `…Hint`。
- 属性の欄: 「形」の上に「向き」の行(読むだけ)。垂直は「底面の高さ」「上面の高さ」の代わりに「手前の厚み」(`zTop`)・「奥の厚み」(−`zBottom`)の数値の入力を出し、確定で純関数 `thicknessToAttrs(which, value)`(`mask-ops.ts`。手前は `zTop`、奥は符号を反転した `zBottom`)の結果を `EditStore.setAttrs` に渡す。厚みの合計の下限(0.01 m)で戻す判定は `EditStore.setAttrs` の今の高さの検査そのもの。
- 正対して寄る: `volumeFacing(volume)` は垂直なら −e_w(手前から面を見る水平の向き)、水平なら `null`。`focusVolume` は `null` でなければその向きを、`null` なら今の向きを `volumeCamera` に渡す。`volumeCamera` の外接箱は `volumeCorners` から求める(垂直の板が斜めでも全体が入る)。`lookAtVolume`(写るパノラマへ移る)は中心の求め方が同じなので変えない。

### 5.44. 垂直の矩形を置く流れ

1. 押す: 下書きが無ければ `#floorPoint` で押した位置の点を引き、無ければ `noPoint` を知らせて始めない。あれば `beginVertical`。`armed` の下書きがあれば始め直さず今の点を追う。
2. 動く: カーソルの下の点を引いて `moveVertical`(無ければ `null`)。図形は `verticalDraftFigure` で作り、`DraftScene` に入れて描く。
3. 離す: 離した位置の点と、押してからの移動が `CLICK_PX` 未満かと、点群表示のカメラの位置で `releaseVertical`。`placed` ならボリュームを足して選び、理由つきの `armed` は知らせの行に出す。
4. Esc・道具の切り替え・表示の切り替えで下書きを捨てるのは矩形と同じ。

### 5.45. ハンドルのドラッグの流れ

1. 押す: 選択中のボリュームのハンドルを `pickHandle` で決める。本体の当たりは、押す面の w の面と局所座標の視線の交点が形の中か。押した点は、厚みなら `heightAxis`、垂直の回転なら回転のハンドルの高さの水平面との交点(サイト座標)、それ以外は押す面との交点(局所座標)。
2. 動く: 厚みは `dragHeight`(局所座標の視線)か、視線が法線に近ければ `heightFromScreen`。垂直の回転は `rotateVerticalVolume`。それ以外は押す面との交点で `dragVolume`。交点が無い(面と平行・カメラの後ろ)動きは捨てる。
3. 離す・Esc は向きによらず今と同じ(1 操作として履歴へ / ドラッグ前へ戻す)。重ね表示・点の強調・プレビューは今の形で追う(形の鍵が面を含むので回転でも求め直す)。
