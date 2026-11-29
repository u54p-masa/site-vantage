<!-- detailed-design.md のパーツ(§62 スペースクリア)。節番号(§)は通し番号。§62.15〜§62.23 はパーツ hide-volume-session.md、§62.24 はパーツ hide-volume-fill.md、§62.25 はパーツ hide-volume-orientation.md、§62.26 はパーツ hide-volume-point-display.md、§62.27 はパーツ hide-volume-map.md、§62.28 はパーツ hide-volume-guest.md。目次: ../detailed-design.md -->

## 62. スペースクリア(立体の中の点群を描かない)

機能設計は functional-design.md §62(パーツ hide-volume.md・hide-volume-session.md・hide-volume-3d.md)。移植元は mmview2 の pointcloud-hide-volume で、操作と見え方の正は mmview2 のコード(`pc-hide-volume-*`・`cad/cad-transform-gizmo.ts`・lib の `LibTooltip`)とする。判定の式・形の表の詰め方・上限は移植元と同じにし、差し込み(IVION の素材への `onBeforeCompile`)は自前の材質の原文に置き換える。立体を置いて整えるセッション(状態・幾何・持ち手・ハンドル・操作パネル・窓)はパーツ hide-volume-session.md の §62.15〜§62.23、縞の塗りと塗る範囲はパーツ hide-volume-fill.md の §62.24、立体の向き(基準の点・向き・局所座標の形と写像)はパーツ hide-volume-orientation.md の §62.25、作成・編集中の点群の見せ方はパーツ hide-volume-point-display.md の §62.26 に置く。編集のセッションをほかの機能(客)へ貸す口はパーツ hide-volume-guest.md の §62.28 に置く。

### 62.1. ファイル構成

| ファイル | 区分 | 中身 |
|---|---|---|
| `src/shared/hide-volume.ts` | 新規 | 立体・保存の行・書き込みの操作の型、検証と版の読み分け、矩形の判定と分解、行の列へ操作を当てる純関数(§62.2・§62.25.3) |
| `src/shared/hide-volume-pose.ts` | 新規 | 向きの換算と写像(§62.25.2) |
| `src/shared/model-physics.ts`・`src/renderer/physics/index-cache.ts` | 変更 | 簡易物理の索引の鍵の立体の姿勢と形式の版(§62.25.7) |
| `src/shared/bridge-api.ts` | 変更 | `Settings.hideVolumes`・`SettingsPatch.hideVolume`・`panels.hideVolume`(塗る範囲 `fill`、点群の見せ方 `pointsInsideOnly`・`pointsHighlight` を含む)・既定値・`parseSettingsPatch` の受け(§62.3・§62.21.1・§62.24.7) |
| `src/main/settings-store.ts`・`src/main/ipc.ts` | 変更 | 読み・当て・インスタンスの削除での除き、`readHideVolumePanel`、インスタンスの確かめ(§62.3) |
| `src/renderer/services/settings.service.ts` | 変更 | 写しへの当てと `panels.hideVolume` の重ね(§62.3) |
| `src/renderer/view/hide-volume.ts` | 新規 | 上限、形の表、テクスチャ、ノードの行列、内外の判定、既定の名前、立体を見る視点(§62.4)。3D の枠線の描く項目・線分・見た目(§62.14) |
| `src/renderer/view/hide-volume-session.ts` | 新規 | セッションの状態・遷移・保存の条件・形状編集と垂直変形の幾何・移動回転と再配置の式(§62.15〜§62.17)。three に触らない |
| `src/renderer/view/hide-volume-handles.ts` | 新規 | 入力の持ち手 `HideSessionInput`(§62.18)、ハンドルの置き場と当たり、ハンドルと取っ手の層 `HideHandleLayer`(§62.19) |
| `src/renderer/view/hide-volume-grips.ts` | 新規 | 形状編集の取っ手(垂直変形・回転)の置き場・出し入れの状態・回転の角の純関数(§62.18.2) |
| `src/renderer/view/map-hide-volume.ts`・`app/floor-map.ts` | 新規・変更 | 2D フロアマップの表示と操作(§62.27) |
| `src/renderer/view/crop-layer.ts` | 変更 | 頂点のホバーの取っ手の絵(`verticalIcon`・`arrowHead`)と輪・線の太さを書き出し、スペースクリアの取っ手と共有する(§62.19) |
| `src/renderer/view/hide-volume-layer.ts`・`hide-volume-fill.ts` | 新規 | 3D 表示の枠線・プレビュー・塗りの層 `HideVolumeLayer` と縞の純関数(§62.14・§62.24) |
| `src/renderer/view/model3d/gizmo.ts` | 変更 | `TransformGizmo.axes`・`gizmoProbeHandles`・回転の輪の素材・平行投影の大きさの係数(§62.17.1)、移動に添える水平の回転(§14.14.11・§62.17.4) |
| `src/renderer/view/model3d/relocation.ts` | 変更 | 上面中心・下面中心の局所の x・y を渡す口(§62.17.3) |
| `src/renderer/view/model3d/input-arbiter.ts`・`model3d-controller.ts` | 変更 | 文脈 `gizmoOnly` と口 `gizmoHitAt`(§62.22) |
| `src/renderer/view/cloud-navigator.ts`・`site-view-controller.ts` | 変更 | 持ち手の `dblclick`、`useHideSession`、視点を置く口 `placeViewAt`(§62.18・§62.7) |
| `src/renderer/view/pick-hidden.ts`・`pick.ts`・`cloud-material.ts`・`cloud-view.ts` | 変更 | 描かない判定とピック(§62.5・§62.6、§12.12.3)、作成・編集中の点群の見せ方(§62.26.2・§62.26.3) |
| `src/renderer/view/pano-view-controller.ts` | 変更 | 口 `surfaceClick`(§62.18) |
| `src/renderer/services/hide-volume.service.ts` | 新規 | 一覧・除去の入切・形状の表示・知らせ・セッション・保存・ホバー・視点(§62.7) |
| `src/renderer/services/project-ports.ts` | 変更 | 領域削除の候補・名前・開く(§62.13、§63.6) |
| `src/renderer/app.config.ts` | 変更 | `HideVolumeService` の提供、サイトの追従、始める前の片付けと排他の effect、確認の口(§62.7・§62.22) |
| `src/renderer/app/hide-volume-panel.ts`・`hide-volume-ui.ts` | 新規 | 右パネルの区画と埋め込み、区画の純関数と絵柄(§62.10・§62.21.3・§62.24.8) |
| `src/renderer/app/hide-volume-embed.ts` | 新規(統合の手順 4a) | 区画に埋め込む操作パネルの枠。マスクの区画と共有(§62.21.3) |
| `src/renderer/app/hide-volume-ops-panel.ts`・`hide-volume-floating.ts` | 新規 | 操作パネルと浮く窓(§62.20・§62.21.2) |
| `src/renderer/app/tooltip.ts` | 新規 | ツールチップの部品 `SvTooltip`(§62.10.2) |
| `src/renderer/app/confirm-dialog.ts` | 変更 | 確認の見た目 `layout: 'framed'`(§62.10.1) |
| `src/renderer/app/app-shell.ts` | 変更 | 外枠に `<sv-hide-volume-floating />` |
| `src/renderer/app/model3d/view-menu.ts`・`model3d-ui.ts`・`model3d-row.ts`・`model3d-panel.ts` | 変更 | メニューの項目とアイコン、「描画を編集」の排他(§62.22・§62.20) |
| `src/renderer/app/right-panel.ts`・`right-toolbar-layout.ts`・`src/shared/right-sections.ts` | 変更 | 区画 `hideVolume` の置き場・絵柄・名前(§62.10、§22.2・§22.3) |
| `src/renderer/app/viewport.ts`・`pane-3d.ts` | 変更 | 3D 表示への配線、層とギズモと持ち手、メニュー、試験の口、副ペイン(§62.8・§62.14.7) |
| `src/renderer/view/view-engine.ts` | 変更 | `renderer.localClippingEnabled` を真にする(§62.14.5) |
| `src/shared/test-probe.ts`・`src/main/test-hooks.ts` | 変更 | `hideVolume()` の口(§62.14.8・§62.23・§62.24.9・§62.26.7) |
| `src/renderer/i18n/{ja,en}.json` | 変更 | 名前空間 `hideVolume`(§62.11) |

- 2D フロアマップ(`floor-map.ts`・`FloorMapService`)はスペースクリアを読まない(§62.9)。

### 62.2. データ(`src/shared/hide-volume.ts`)

| 型・関数 | 中身 |
|---|---|
| `HideVolume` | `id`(1〜64 文字の文字列)・`name`(前後の空白を除いて 1〜100 文字のコードポイント)・`version`(2)・`origin`・`orientationDeg`(§62.25.2)・`shape`(`'rect' \| 'polygon'`)・`vertices`(3〜64 個の有限の局所の `[x, y]`。矩形は 4 個)・`bottom`・`top`(局所の Z。有限で `top − bottom ≥ 0.01`。読みでは 1e-6 m の許しを置く)・`enabled`(除去の入切) |
| `HideVolumeRow` | `instanceId`・`siteId`・`volumes`(1 個以上の `HideVolume`。ID は重ならない。数の上限は置かない) |
| `HideVolumePatch` | `instanceId`・`siteId`・`volumes`(0 個以上。空はその組の行を消す) |
| `HIDE_VOLUME_LIMITS` | `maxEnabled: 64`(除去 ON の上限。シェーダの上限)・`minVertices: 3`・`maxVertices: 64`・`maxName: 100`・`maxId: 64`・`minHeight: 0.01` |
| `parseHideVolume(v)`・`readHideVolume(v)` | 版 2 の形と範囲が合えば `HideVolume`、合わなければ null。知らないキーは拒む。名前は前後の空白を除いた値にする。`shape` が無ければ `'polygon'`、`'rect'` でも局所の矩形でなければ `'polygon'` にする。`readHideVolume` は版を持たない形も読み替える(§62.25.3) |
| `isHideRect(vertices)` | 4 頂点で、向かい合う辺のベクトルの和がどちらも 0、隣の辺が直交し、反時計回り(どれも 1e-6 m の許し)。辺の長さが 0 なら偽 |
| `hideRectFrame(vertices)` | 矩形の中心(4 頂点の平均)・幅の向き u(頂点 0 → 1)・幅・奥行(頂点 0 → 3)・角(u の atan2、度)。`isHideRect` が偽なら null |
| `hideRectVertices(center, width, depth, deg)` | (−幅/2, −奥行/2) の隅から反時計回りの 4 頂点(`hideRectFrame` の逆) |
| `parseHideVolumePatch(v)` | settings:update の `hideVolume`。どれか 1 つでも立体が合わない(版を持たない形を含む)・ID が重なるなら null |
| `applyHideVolumePatch(rows, patch)` | 同じ組の行を除き、空でなければ末尾へ足す(site-rows.ts の `putSiteRow`・`removeSiteRow`。500 行の上限も同じ) |
| `readHideVolumeRows(v, instanceIds)` | 読んだ値を `readHideVolume` で確かめる。行の中の合わない立体だけを捨て、残りが空の行は捨てる。他は `readSiteRows` の規則 |
| `findHideVolumes(rows, instanceId, siteId)`・`isHideVolumeName(name)` | その組の立体の列(無ければ空)・名前の長さの判定 |

- 立体の数に上限を置かない(機能設計 §62.3)。除去 ON が 64 個を超えて読めた行も受け、描かない判定は一覧の順に先頭の 64 個だけを当てる(§62.7 の `shapes`)。上限の判定は書き手(`HideVolumeService`)だけが持ち、検証では見ない。
- 矩形を中心・幅・奥行・角で別に持たない理由は機能設計 §62.1 の「形の持ち方」。描かない判定・枠線は形の種類を見ずに頂点だけを使う。
- 矩形の判定に許しを置くのは、JSON で往復したときの丸めのため。移動・回転は局所の形を変えない(§62.25.5)ので、矩形は矩形のまま保たれる。
- 形状の表示は設定の型に持たない(画面の状態。§62.7)。

### 62.3. 設定の保存

- `Settings.hideVolumes: readonly HideVolumeRow[]`(既定 `[]`)と `SettingsPatch.hideVolume?: HideVolumePatch`。`parseSettingsPatch` は `parseHideVolumePatch` が null なら全体を拒む。
- `settings-store.ts`: 読みで `readHideVolumeRows`、更新で `applyHideVolumePatch`、インスタンスの削除で `filterSiteRows` を当てる(クロップの `crops` と同じ箇所)。`ipc.ts` は `patch.hideVolume` のインスタンスが登録済みでなければ `badArgument`。
- `settings.service.ts`: 写しへ `applyHideVolumePatch` を当てる(main と同じ関数)。
- 操作パネルの姿と位置は表示設定の `panels.hideVolume`(§62.21.1)、塗る範囲は同じ行の `fill`(§62.24.7)。立体の行とは別に持つ。

### 62.4. 純関数(`src/renderer/view/hide-volume.ts`)

| 関数・定数 | 中身 |
|---|---|
| `HIDE_MAX_VOLUMES`・`HIDE_MAX_VERTICES` | 64(`HIDE_VOLUME_LIMITS.maxEnabled`)・64。シェーダの定数にも使う |
| `HIDE_TABLE_WIDTH`・`HIDE_TABLE_HEIGHT` | 幅 `HIDE_MAX_VERTICES + 5`・高さ `HIDE_MAX_VOLUMES + 1`(列は §62.25.4、最後の行は作成・編集中の立体。§62.26.2) |
| `HideShape` | 姿勢・`vertices`・`bottom`・`top`(`HideVolume` の部分) |
| `hideOrigin(shapes, edit?)` | 全立体(と作成・編集中の立体。§62.26.2)の底面と上面の頂点を写したサイト座標の最小を、それぞれ 1 m に切り下げた `[x, y, z]`。空なら `[0, 0, 0]` |
| `packHideTable(shapes, origin, out?, edit?)` | 行 i に局所の頂点・外接矩形・(下, 上, n, 0)・写像の 3 列(§62.25.4)。上限を超える立体・頂点は先頭だけを詰める。作成・編集中の立体は最後の行(§62.26.2) |
| `createHideTexture()` | 寸法を固定した RGBA・浮動小数・最近傍・ミップマップなしの `DataTexture`(作り直さない) |
| `hideNodeMatrix(origin, m, nodeMin)` | ノードの座標 l → (M · (l + nodeMin)) − origin の行優先 12 項目。倍精度で合成する |
| `shapeContains(shape, p)`・`hiddenByShapes(shapes, p)` | 局所へ戻してから §62.5 のシェーダと同じ順と式の判定、先頭の上限の立体のどれかの中か(§62.25.4) |
| `nextHideName(names, format)` | 前後の空白を除いた名前のどれとも一致しない `format(N)` の最小の正の整数 N |
| `hideVolumeBox(shape)` | 底面と上面の頂点を写した点を包むサイトの軸の箱 `{ min, max }` |
| `HIDE_VIEWPOINT` | `elevationDeg: 45`・`minRadius: 0.25`・`minDistance: 1`・`overheadEps: 0.01`(mmview2 `computePcHideViewpoint` の定数) |
| `effectiveFovDeg(fovV, aspect)` | 縦の視野角と横の視野角(縦と縦横比から)の小さいほう。縦が有限の正でなければ 90、縦横比が有限の正でなければ 1 として求める |
| `hideViewpoint(box, camera, aspect)` | 立体を見る視点 `{ camera: CloudCamera, target }`(式は下記) |

- `hideViewpoint` の式(機能設計 §62.3): 注視点 c = 箱の中心、r = max(対角 ÷ 2, `minRadius`)、d = max(r ÷ sin(`effectiveFovDeg` ÷ 2), `minDistance`)。水平の向き u は c から今の視点への水平の単位ベクトルで、水平の距離が `overheadEps` 未満なら今の向き(`yaw`)の逆。視点 = c + u · d cos 45° + (0, 0, d sin 45°)。返す `CloudCamera` は位置がその視点、`yaw` が u の逆(c を向く)、`pitch` が −45、`fov` が今の値(平行投影の見える高さは持たせない。置く側の規則に任せる)。
- 視点の式を三次元の箱で持ち球にしないのは、mmview2 と同じ距離にするため(球に寄せる `fitSphereView` は今の向きのまま距離だけを変え、仰角を作らない)。

### 62.5. 材質(`cloud-material.ts`)

- 共有の uniform に `uHideCount`(int、既定 0)と `uHideTable`(`createHideTexture()`)、ノードの uniform に `uHideMatrix`(mat4、既定は単位)を足す。`setHideMatrix(material, k)` で行優先 12 項目を書く(`setCropMatrix` と同じ形)。
- 頂点シェーダ: 定数 `HIDE_MAX_VOLUMES`・`HIDE_MAX_VERTICES`・表の寸法を原文へ埋め、`uniform sampler2D uHideTable` を宣言する。画素は `texture2D(uHideTable, (vec2(列, 行) + 0.5) / 寸法)` で読む(three が WebGL2 で `texture` に置き換える)。
- 判定の関数 `svHidden(vec3 p)`: 立体のループ(上限 64、`i >= uHideCount` で打ち切り)で、写像の 3 列で p を局所の q へ戻し(§62.25.4)、高さの外・外接矩形の外なら次、頂点のループ(上限 64、`j >= n` で打ち切り)で前の頂点 a と今の頂点 c の辺について `(c.y > q.y) != (a.y > q.y) && q.x < (a.x − c.x) · (q.y − c.y) / (a.y − c.y) + c.x` で内外を反転し、中なら真。
- 立体 1 行の判定は `svInside(vec3 p, int i)` に切り出し、`svHidden` は除去の行のループでそれを呼ぶ(作成・編集中の行と共有する。§62.26.2)。
- `main` の中の置き場: クロップの判定の後、範囲の判定の前に `hideP = (uHideMatrix * vec4(position, 1.0)).xyz` を求め、`if (uHideCount > 0 && svHidden(hideP))` で切り取りの空間の外へ置いて戻る。その後に作成・編集中の点群の見せ方の判定(§62.26.2)。

### 62.6. `CloudView` と `SiteViewController`

- `setHideShapes(shapes)`: 先頭の上限の立体を持ち、原点を求め、表を共有のテクスチャへ書いて `needsUpdate` を立て、`uHideCount` を個数にする。個数が 0 でなく原点が変わったら、載っているノードの `uHideMatrix` を全部書き直す(LOD は選び直さない)。
- ノードを載せるとき(`#writeCropMatrix` と同じ箇所)に `#writeHideMatrix` で今の原点の行列を書く。個数が 0 の間も書いておく。
- `hideShapes`: 今当てている立体の列。`hiddenAt(p)`: `isPointHiddenFixed(p, hideShapes)`(サイト座標の倍精度)。
- 拾う側: `cloudPickable(view)` が `hideShapes` を `DrawState.volumes` に入れて `pickCloudPoint` へ渡し、`isPointHidden` が立体の中・範囲・裏側を 1 か所で判定する(§12.12.3)。`pickQuery` の `accept` はクロップと天井(`#shownAt`)だけ。
- 計測の `accept` は `#shownAt(p) && !hiddenAt(p)`(断面の走査は `cloudPickable` を通らないため)。

### 62.7. `HideVolumeService`

| 持つもの | 中身 |
|---|---|
| `volumes` | 開いているサイトの立体の列(signal) |
| `outlined` | 形状の表示が入っている立体の ID の集合(`ReadonlySet<string>`。設定に書かない) |
| `notice` | 区画の知らせの行の理由 `'hideLimit'` か null |
| `session` | `HideSession`(§62.15)か null |
| `hoverId` | 右パネルの行にマウスを載せている立体の ID か null |
| `editing`・`placing` | セッションがあるか・セッションがあって置く前か |
| `canStart` | §62.22 の始められない条件のどれでもない(追加・編集・メニューの共通の入口。立体の数では止めない) |
| `saveBlock` | `saveBlock(session)`(セッションが無ければ null) |
| `enabledCount` | 除去が入っている立体の数 |
| `shapes` | 除去が入っている立体のうちセッションで直している ID でないものを、一覧の順に上限まで(`HideShape` の列) |
| `created` | 新しく保存した立体の `{ id, name, seq }` か null(`seq` は保存のたびに 1 増やす) |

| 操作 | 中身 |
|---|---|
| `follow(key)` | 組が変わったときだけ、セッションを捨て、`findHideVolumes` で一覧を置き換え、`outlined` を空に、ホバーと `notice` を null にする |
| `startCreate(at)`・`startEdit(id)` | `canStart` でなければ(編集はその立体が無ければも)何もしない。`beforeStart()` の後に `startCreateSession(nextHideName(…), at)`・`startEditSession(立体)` |
| `place(p)` | 置く前のときだけ `placeRect` |
| `setMode`・`setSpace`・`setName`・`setMoveStep`・`setRotateStep`・`setRelocation`・`toPolygon`・`nudgeMove`・`nudgeRotate`・`selectVertex`・`setShape(shape, notice)`・`removeSelected()` | §62.15〜§62.17 の遷移を当てる。`removeSelected` は拒めば知らせだけを出す |
| `save()` | `saveBlock` が null でなければ何もしない。追加は `newId()` の ID・除去 OFF で末尾に足し(`outlined` にも入れない)、編集は同じ ID の行を置き換える(除去の入切と `outlined` は前のまま)。保存してセッションを捨て、追加なら `created` を置く |
| `cancel()` | セッションを捨てる(保存しない) |
| `toggle(id, on)` | 入れるとき、その立体が切りで `enabledCount` が 64 なら替えずに `notice` を `'hideLimit'` にする。受け付けたら `notice` を null にし、替えて保存する |
| `setEnabled(ids, on)` | まとめての入切。直している立体を除く。ON は一覧の元の並びの順に、64 個に達するまで入れ、入れられなかった立体があれば `notice` を `'hideLimit'`、無ければ null。変わる立体が無ければ保存しない |
| `setOutlined(id, on)`・`setOutlinedMany(ids, on)` | `outlined` を替える(まとめては直している立体を除く)。受け付けたら `notice` を null にする(mmview2 の `setOutlined` と同じ)。除去の入切は変えない。保存しない |
| `removeMany(ids, excluded = 0)` | まとめての削除。直している立体を除いた対象が無ければ偽。確認 `confirmRemoveMany(件数, 外した件数)` の後に除いて保存し、消えた ID を `outlined` から除いて真。外した件数は区画が `bulkDeleteTargets` で外した数 `excluded` に、ids に残った直している立体の分を足す。セッションの間も行う |
| `viewVolume(id)` | その立体(セッションで直している立体ならセッションの形)を見る視点へ移す(`hideViewpoint`)。選択・入切・形状の表示は変えない |
| `viewSession()` | 置いた後なら、セッションの形を見る視点へ移す |
| `focus(id)` | プロジェクトエクスプローラーから開く。その立体が無ければ何もしない。直している立体でなく除去が切りなら `toggle(id, true)`(上限なら知らせだけ)、続いて `viewVolume(id)` |
| `setHover(id)` | ホバーを替える(一覧に無い ID は null と同じ) |

- 口 `HideVolumeServiceDeps`: `settings`・`notices`・`bounds()`・`busy()`(体積の計測の間か描画の間)・`nameFor(n)`・`confirmRemoveMany(count, excluded)`・`beforeStart()`・`newId?()`。
- 視点の口 `HideVolumeViewPort`: `camera()`(今の `CloudCamera` か null)・`aspect()`・`placeViewAt(camera, target)`。`viewport.ts` が `SiteViewController` から作って `attachView` する。`placeViewAt` は `#placeView` で置き、`fitSphere` と同じ後処理(クロップのカメラの同期・ビューの固定の当て直し・`userMoved`・選び直し)をする。
- 一覧を置き換える内部の口 `#put(list)` は `outlined` を list に残る ID だけに絞ってから保存する(mmview2 の `carryOver`)。保存は `settings.patch({ hideVolume: { instanceId, siteId, volumes } })` で、結果が偽なら帯 `app:hideVolume` に `hideVolumeSaveFailed` を出し、真なら消す。保存に失敗してもセッションは終える。
- 除去の入切を設定に保存するのは機能設計 §62.10 の意図した差。形状の表示を `volumes` の項目にしないのは、保存の行に入れずに済ませ、`#put` の比較と保存の契機を変えないため。
- 「選んだ立体」の状態は持たない(行の印・太線・2D フロアマップの選択は無い)。
- `app.config.ts`: 選択中のインスタンスとサイトの組を `follow` へ渡す effect、`ProjectService` が `created` を `notifyCreated('hideVolume', id, name)` へ渡す effect(§62.13)、§62.22 の片付けと排他の effect。確認の口は `ConfirmRequests.ask`(題 `hideVolume.dialog.deleteTitle`・本文 `hideVolume.dialog.bulkDeleteMessage`・`excluded` が 1 以上なら `lines` に `hideVolume.dialog.bulkDeleteExcluded`・確定 `hideVolume.dialog.deleteConfirm`・`layout: 'framed'`)。

### 62.8. 3D 表示の配線(`viewport.ts`)

- effect: `hide.shapes()` を `controller.view.setHideShapes` へ渡し、描き直しを頼む。`hide.attachView(port)`。
- `#startHideSession(engine, controller, model3dLayer)`(`#startModel3d` の後): `HideHandleLayer` を `engine.scene` に置き、`TransformGizmo` を 1 つ作って `root` を 3D モデルの層の `overlay` へ足し、`HideSessionInput` を作って `controller.useHideSession(input)`・`engine.beforeEachRender(() => input.prepareFrame())`。`ngOnDestroy` で外して解放する。
- 持ち手の口 `otherGizmoHit(x, y)` に `Model3dController.gizmoHitAt(x, y)` を渡す(§62.18)。
- セッションの形・モード・選んだ頂点が変わったら描き直しを頼む effect(`hide.session()` を読む)。
- `Model3dController` の口: `measureTool` は「計測の道具・描画の間」、`gizmoOnly` は `hide.editing()`(§62.22)。メニューの当たりと項目は §62.22、パノラマの表示の `surfaceClick` は §62.18。
- 向きのボタンとビューの固定のボタンは、セッションの間も押せる。

### 62.9. 2D フロアマップ

- 作成・編集中の立体の表示と操作は §62.27(パーツ hide-volume-map.md)。ほかの立体は描かず当たりも持たない。

### 62.10. 区画(`hide-volume-panel.ts`・`hide-volume-ui.ts`)

- `sv-hide-volume-panel` を `RightPanel` の区画 `hideVolume` の `<div class="section fill">` に `class="grow"` で置く(§22.5)。要素・並び・`data-testid` は機能設計 §62.3 の表。構成と class は mmview2 の `pc-hide-volume-panel.html`、CSS の値は `pc-hide-volume-panel.scss`・`right-panel/poi-list-panel.scss`・`panel-embed-split.ts` を部品の `styles` に写す。
- 見出しの行 `.hide-volume-panel-head`(`data-testid` 同名): 高さ 34 px・`padding: 0 6px 0 12px`・名前 13 px・太さ 600。絞り込み欄とクリアは 3D モデルの区画(§14.14.5)と同じ値で、クリアの × は `stroke-width="2"`。
- 部品が持つ状態は、名前の絞り込み `query`、並べ替え `sort`(`NEXT_TITLE_SORT` で送る)、チェックした ID の集合 `checked`、埋め込みの高さのドラッグの暫定値。一覧・除去の入切・形状の表示・知らせ・セッション・ホバーは `HideVolumeService` を読む。
- コマンドバーの並び(左から): `hide-volume-select-all`・`hide-volume-clear-selection`・`.group-gap`・`hide-volume-sort`・`.spacer`・`hide-volume-hide-selected`・`hide-volume-unhide-selected`・`hide-volume-show-outline-selected`・`hide-volume-hide-outline-selected`・`.group-gap`・`hide-volume-fill`・(立体があれば `.group-gap`・`hide-volume-delete-selected`)・`.group-gap`・`hide-volume-add`。
- 区画の純関数(`hide-volume-ui.ts`): `visibleHideVolumes(volumes, query, sort)`、`checkedHideIds(volumes, checked)`(一覧に無い ID は数えない)、`bulkDeleteTargets(visible, checked, editingId)` → `{ ids, excluded }`(見せている行のうちチェックした行で直している行を除いたもの、と、チェックしたが外した数)。
- まとめての操作: 除去 ON / OFF は `setEnabled(checkedIds, on)`、形状の表示 / 非表示は `setOutlinedMany(checkedIds, on)`、削除は `bulkDeleteTargets` の結果で `removeMany(ids, excluded)` を呼び、真が返ったら消えた ID のチェックを外す。どれもチェックが無ければ `aria-disabled` で、クリックのハンドラの先頭で捨てる。削除はセッションの間も押せる。
- 「追加」は `startCreate(null)`、行の編集は `startEdit(id)` で、どちらも `canStart` でなければ押せない。
- 行(`.volume-row`): `[class.selected]` はチェック、`[class.removing]` は除去 ON(行の背景と名前をアクセント色)。選んだ立体の印の class は持たない。右端のボタンは `hide-volume-toggle`(除去)・`hide-volume-outline-toggle`(`.status-icon.outline-toggle`。`[class.on]`・`aria-pressed` は形状の表示、絵は入りで `eye`・切りで `eyeOff`、ツールチップは `hideVolume.row.hideOutline` / `showOutline`)・`hide-volume-edit` の順。直している行はこの 3 つを押せない。
- 行のダブルクリック: 発生元が `button, input, select, textarea` とその内側でなければ `viewVolume(id)`。行の文字は `user-select: none`。
- 行のホバー: `mouseenter` で `setHover(id)`、`mouseleave` で `setHover(null)`(直している行でも呼ぶ。mmview2 の `hover` と同じ)。直している立体はプレビューで描き、ホバーのマゼンタにしない(`hideOutlineItems`)。
- 知らせの行: 区画の最下段(埋め込みの下)に `notice()` があるときだけ `<p class="notice" role="status" data-testid="hide-volume-notice">`。CSS は 12 px・`padding: 6px 8px`・`border-top: 1px solid var(--border)`。文は `hideVolume.notice.hideLimit`(`{max}` に 64)。
- ボタンの名前は `aria-label`、吹き出しは `svTooltip`(§62.10.2。行のボタンは `svTooltipPosition="left"`)で出し、`title` 属性は付けない。
- 絵柄(`HIDE_VOLUME_ICONS`): mmview2 の図形データ(`pc-hide-volume-icons.ts`、`right-panel/list-command-icons.ts` の全選択・選択解除・並べ替え・ごみ箱・追加・編集・`LIST_EYE_ICON`・`LIST_EYE_OFF_ICON`)を 24 × 24 の path の d の列に写し、`<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">` に描く。
- 右ツールバーの絵柄 `RIGHT_SECTION_ICONS.hideVolume` は mmview2 の右ツールの絵の座標を 2/3 にした 16 × 16 の 1 本の path(§22.3)。
- 一覧の下の埋め込みと分割ハンドルは §62.21.3。

#### 62.10.1. まとめての削除の確認(`confirm-dialog.ts`)

- `ConfirmRequest` に `layout?: 'default' | 'framed'` を足す。`'framed'` は mmview2 のまとめての削除の確認の見た目で、`.modal.framed`(幅 `min(36rem, calc(100vw - 3rem))`)の中を見出し(`.modal-title`)・本文(`.body` と `lines`)・フッタ(`.btn-row`)に分けて境に 1 px の線を引き、確定のボタンを `.btn-danger-outline`(赤の文字と赤の枠・地は透明)にする。
- `'framed'` の間は背景の押下と Escape で閉じない(`close()` が `layout` を見て何もしない)。閉じるのは[キャンセル](`dialog-cancel`)と確定(`dialog-confirm`)だけ。
- 見た目を区画の部品に専用のダイアログとして持たない: 確認の受け口(`ConfirmRequests`)・ダイアログの重なりの順・入力の停止(§13.15)を共有するため。既定の `layout` の確認(3D モデル・計測など)は変えない。

#### 62.10.2. ツールチップの部品(`app/tooltip.ts`)

| 名前 | 中身 |
|---|---|
| `SvTooltip`(指令 `[svTooltip]`) | 入力 `svTooltip`(出す文。null・空なら出さない)・`svTooltipPosition`(`'below' \| 'above' \| 'left' \| 'right'`、既定 `'below'`) |
| `SV_TOOLTIP_DELAY_MS`・`SV_TOOLTIP_HIDE_GRACE_MS` | 1000・100(lib の `TOOLTIP_HOVER_DELAY_MS`・`TOOLTIP_HIDE_GRACE_MS`) |
| `SV_TOOLTIP_POSITIONS` | 向きごとの候補の順(below: 下・上・右・左、above: 上・下・右・左、left: 左・右・下・上、right: 右・左・下・上) |
| `placeSvTooltip(trigger, bubble, viewport, position, blocked)` | 引き金の箱から間隔 6 px で候補の順に置き、画面の端から 8 px の内に収まり、`blocked(箱)` が偽の最初の候補を採る。無ければ収まる最初の候補、それも無ければ余白の内に見える面積が最も大きい候補(同じなら先の候補)を押し戻す。押し戻しは、吹き出しが余白の内に入る大きさなら端の内へ挟み、入らない大きさなら端からはみ出す軸だけを余白の位置へ寄せる(LibTooltip の CDK withPush と同じ)。純関数 |
| `svTooltipCovers(box, controls)` | 吹き出しの箱の 6 点(横 0.1・0.5・0.9 × 縦 0.25・0.75)のどれかが、引き金以外の操作要素の箱に入れば塞ぐとする(lib の `coversOtherControl` と同じ点の取り方)。`placeSvTooltip` の `blocked` に渡す |
| `SvTooltipCore` | 1 つの引き金の出し方の状態(待ち・猶予・吹き出しへの出入り・Esc・文書に 1 つの持ち主の入れ替え)。Angular に依存せず、面と環境を受けて動く |
| `SvTooltipSurface` | 吹き出しの面の口(文を当てて出し大きさを返す・動かす・隠す・ポインタの出入りの受け手)。実物は `SvTooltipBubble` を `document.body` へ置き、試験は偽物を渡す |
| `SvTooltipEnv` | 引き金の側の環境の口(画面の大きさ・塞いではいけない操作要素の箱・文書の keydown の捕捉) |
| `SvTooltipBubble` | 吹き出しの部品。`aria-hidden="true"`、見た目は機能設計 §62.3.2 の値(`LibTooltipBubble` の `styles` の写し) |
| `svTooltipTextOf(el)` | 要素に付いた指令の今の文(付いていなければ空)。試験の読み口 |

- 出し方: 引き金の `pointerenter`(マウス・ペン)で 1000 ms 待って出し、`pointerleave` から 100 ms の猶予の後に消す(吹き出しの上へ移れば消さない)。`pointerdown`・Escape・文が空になる・指令の破棄で消す。出ている間に文が変われば吹き出しの文を替える。
- 吹き出しは文書に 1 つで、`ApplicationRef` に付けた `createComponent` を `document.body` へ置き、`position: fixed` で置く。`blocked` は吹き出しの箱が引き金以外の操作要素(lib の `TOOLTIP_CONTROL_SELECTOR` と同じ選択子)の箱と重なるかを見る。
- 支援技術へは出さない。名前は引き金の `aria-label`、押せない理由は部品の原文が持つ見えない要素(`.float-btn-reason` と同じ形)を `aria-describedby` で指す。
- lib の `LibTooltip` を import しない理由: SiteVantage は `@angular/cdk` を持たず、Overlay の配置を自前の純関数で持つほうが依存を足さずに済む。タッチの長押しは持たない(デスクトップのアプリ)。

### 62.11. 辞書

名前空間 `hideVolume`(ja / en)。mmview2 の辞書(`pc-hide-volume/i18n/{ja,en}.json`)に同じものがある文言は値を写す(`{{x}}` は `{x}`)。ただしメニューの `hideVolume.menu.add` は写さない —— mmview2 は試行版の項目に「(Beta)」を付けた(2026-11-21 に main から取り込み)が、SiteVantage は付けず「スペースクリアを追加」「Add Clear Space here」のままにする(2026-11-21 ユーザー決定)。

| 用途 | キー |
|---|---|
| 一覧・区画 | `hideVolume.vertices`・`hideVolume.defaultName`・`hideVolume.panel.*`(`nameFilterPlaceholder`・`empty`・`noMatch`)・`hideVolume.command.*`(`selectAll`・`clearSelection`・`sortDefault`・`sortAsc`・`sortDesc`・`hideSelected`・`unhideSelected`・`showOutlines`・`hideOutlines`・`fillAllFaces`・`deleteSelected`・`add`)・`hideVolume.row.*`(`select`・`hideOn`・`hideOff`・`showOutline`・`hideOutline`・`edit`・`editing`)・`hideVolume.notice.hideLimit` |
| 確認 | `hideVolume.dialog.*`(`deleteTitle`・`deleteConfirm`・`bulkDeleteMessage`・`bulkDeleteExcluded`) |
| メニュー | `hideVolume.menu.add` |
| 操作パネル | `hideVolume.editor.*`(`titleCreate`・`titleEdit`・`close`・`nameLabel`・`cancel`・`save`・`shapeEditMode`・`attributesMode`・`convertPolygon`・`convertPolygonTip`・`deleteSelected`)、`hideVolume.editor.guide.*`(`beforePlace`・`placed`)、`hideVolume.editor.reason.*`(`notPlaced`・`selectPoint`・`minVertices`・`invalidShape`)、`hideVolume.editor.name.*`(`empty`・`tooLong`)、`hideVolume.editor.reject.*`(`intersect`・`vertexLimit`・`minVertices`) |
| 帯・区画の名前 | `notice.hideVolumeSaveFailed`・`rightToolbar.section.hideVolume` |

- キーの名前は mmview2 に合わせる。違うのは自己交差の `reject.intersect`(mmview2 は `selfIntersection`。§10.4.4 の理由の名前と揃える)と、閉じるの `editor.close`(mmview2 は共有の辞書のキー)。
- `reason.invalidShape` は「形が条件を満たしていません」、`reject.vertexLimit` は「頂点は 64 個までです。」(機能設計 §62.4.10)。
- ショートカットの移動・回転・再配置、座標系、移動量・回転量・再配置の欄、窓の「右パネルへ埋め込む」「フローティング表示にする」・移動ハンドルは 3D モデルのキー(`model3d.ops.*`・`model3d.dock.*`)を引く。
- 持たないキー: 1 件ずつの削除の確認の文、案内文のモード別の文、回転と水平にするを押せない理由の文(どちらも押せる)、近すぎる頂点の拒否の文(近すぎる頂点も自己交差の知らせにまとめる。§62.16)。辞書は上の表のキーだけを持つ。

### 62.12. 対応関係と単体試験の分け方

| 機能設計 | 詳細設計 |
|---|---|
| §62.3 | §62.7・§62.10・§62.24.8 |
| §62.3.1 | §62.10.1・§62.7 |
| §62.3.2 | §62.10.2 |
| §62.4.1 | §62.15・§62.18・§62.22 |
| §62.4.2 | §62.20・§62.21 |
| §62.4.3・§62.4.4 | §62.16・§62.18 |
| §62.4.5・§62.4.6 | §62.17 |
| §62.4.7 | §62.15.2・§62.7 |
| §62.4.8 | §62.18 |
| §62.4.9 | §62.22 |
| §62.4.10 | §62.11・§62.20・§62.26.6 |
| §62.4.11 | §62.26 |
| §62.5 | §62.4・§62.5・§62.6・§62.26.2・§62.26.3 |
| §62.6 | §62.6 |
| §62.7 | §62.9・§62.27 |
| §62.8 | §62.2・§62.3・§62.7・§62.24.7・§62.26.1 |
| §62.9 | §62.14.8・§62.23・§62.24.9・§62.26.7 |
| §62.13 | §62.6・§62.7・§62.13・§62.22 |
| §62.14 | §62.14・§62.19・§62.24・§62.25.6 |
| §62.15 | §62.25 |

単体試験は test-unit/hide-volume.yml(UT-6850〜UT-6899)・hide-volume-2.yml・hide-volume-3.yml(UT-7200〜UT-7249)・hide-volume-4.yml(塗り。UT-7250〜UT-7279、区分は §62.24.11)と、mmview2 のコードへ揃えた分の UT-7280〜UT-7299・UT-7450〜UT-7499(UT-7300〜UT-7399 は画質調整の帯)、立体の向きの UT-8630〜UT-8649(区分は §62.25.10)、作成・編集中の点群の見せ方の UT-8690〜UT-8697(区分は §62.26.8)、2D フロアマップの UT-8821〜UT-8827(区分は §62.27.6)に置く。揃えた分の帯の区分:

| 帯 | 対象 | 試し方 |
|---|---|---|
| UT-7280〜UT-7289 | `HideVolumeService` の形状の表示・除去 ON の上限と知らせ・`follow` の片付け・`#put` の引き継ぎ・保存の既定(除去 OFF)・`removeMany` のセッション中・`viewVolume`・`viewSession`・`focus`、`hideVolumeBox`・`effectiveFovDeg`・`hideViewpoint`、`bulkDeleteTargets` | 偽の設定・帯・視点の口、値を直接渡す |
| UT-7290〜UT-7294 | `hideOutlineItems`(形状の表示とホバーを最後)・見た目の定数・`hideOutlineStyle`・層の奥の段の点線・水色の上面の面と `setTopFill` | WebGL なしの Scene の上の実物の層 |
| UT-7295〜UT-7299 | 丸めない幾何(置く矩形・角・頂点)・`tryMoveVertex`・`insertVertex` の検査・`hideShapeIssue` の理由のまとめ・`translateHideShape`・`rotateHideAbout`・`rotateHideBy`・`hideProxyPose`(§62.25.5) | 純関数の値と境界 |
| UT-7450〜UT-7458 | `HideSessionInput`(当たりの順・修飾キー・カメラの後ろ・垂直変形の換算が無いとき・移動ごとの拒否・中点の最初の移動・離したときに戻さない・カーソル・Ctrl の押下の時点の再配置・点群だけ・`dblclick`)、`hideRelocationAxes`・重心の基準点・選択面に合わせるの拒否 | 偽のカメラ・拾う口・サービスの口 |
| UT-7459〜UT-7465 | 3D モデルのギズモとの同居(`gizmoOnly`・`gizmoHitAt`・`otherGizmoHit`・片付けと排他の effect)、`TransformGizmo` の回転の輪の素材と平行投影の係数、`dblclick` の配線(`CloudNavigator`・`combineClaims`・包み) | 実物の調停・ギズモ、偽の canvas |
| UT-7466〜UT-7468 | `HideHandleLayer`(隅の丸・選んだ頂点・中点の見た目・再配置の XYZ 軸) | WebGL なしの Scene |
| UT-7469〜UT-7479 | 区画(並び・行の目・知らせの行・見出しの CSS)、操作パネル(並び・案内文・ポリゴンのボタン・文字のボタン・量の欄・▲▼・保存の行・閉じる・必須の印・知らせ)、埋め込みの見出しと分割ハンドル、窓の既定の位置 | 部品の原文と CSS の照合、偽のサービス |
| UT-7480〜UT-7485 | `SvTooltip`(待ち・猶予・吹き出しの CSS・`placeSvTooltip`・`svTooltipTextOf`・`aria-hidden`)、確認の `layout: 'framed'` | 偽の時計と DOM、純関数 |
| UT-7486〜UT-7492 | 辞書の ja / en(足したキー・持たないキー)、試験の口の形 | 辞書と原文の照合、`parseHideVolumeProbe` |
| UT-7493〜UT-7496 | パノラマの表示のセッションの操作: `HideSessionInput` の拾う地の源 `groundPickable()` と面の法線、`SiteViewController.panoClaim` の列(セッションが 3D モデルのギズモより先)、パノラマの視点のギズモ・ハンドルのドラッグ、`PanoViewController` の `dblclick`・Delete / Backspace と Viewport の配線 | 実物の持ち手と偽の拾う口・偽の持ち手、原文の照合 |
| UT-7497〜UT-7499 | 予備 | — |

### 62.13. プロジェクトエクスプローラーとの結合

- 機能設計 §62.13・§63.4〜§63.6。`project-ports.ts` の `ProjectPortDeps.hide` は `HideVolumeService` の `volumes`・`focus` だけを受ける。
- 候補(`candidates('hideVolume')`): `volumes()` の ID と名前。
- 名前(`nameOf`): 同じ ID の名前か null。既知の集合(`known`)は null(参照切れを示さない)。
- 開く(`open('hideVolume', ref)`): 右パネルの `hideVolume` を出して `focus(ref)`(除去を入りにして立体を見る視点へ移る。選んだ状態は作らない。§62.7)。
- `CANDIDATE_KINDS` は `['poi', 'model3d', 'hideVolume', 'measure', 'volume']`。

### 62.14. 3D 表示の枠線の層(`hide-volume-layer.ts`)

機能設計 §62.14。描き方と値の元は mmview2 の `pc-hide-volume-scene.ts`(底面・上面の多角形と縦の辺を `LineSegments2` で、手前の実線と奥の点線の 2 回描き)。縞の塗りと高さのドラッグ中の水色の上面は同じ群の子の群に置く(§62.24)。ハンドル・基準面の板・再配置の XYZ 軸・ギズモはこの層に入れず、§62.19 の層に置く(深度を比べずいつも手前に描くので、材質と描く順が違う)。

#### 62.14.1. 責務の分割

| 置き場 | 持つもの |
|---|---|
| `view/hide-volume.ts`(純関数) | 描く項目の組み立て・線分の頂点配列・見た目・切り取りの平面・定数。three に触らない |
| `view/hide-volume-layer.ts`(`HideVolumeLayer`) | three のオブジェクトの作り直し・切り取りの平面と線の解像度の当て・試験の口の値・解放 |
| `app/viewport.ts` | 層の作成、`HideVolumeService` の signal からの更新の effect、描く前の切り取りと解像度の同期、`Pane3dHost.hideOutline`、試験の口、解放 |
| `app/pane-3d.ts` | 副ペインの `only` に層の群を足し、描く間だけそのペインの切り取りと解像度を当てる |

層は `HideVolumeService` も `CloudView` も知らない。状態は `HideVolumeLayerState` で受けるだけにして、単体試験で WebGL なしの Scene の上に作れるようにする。

#### 62.14.2. 状態と描く項目

- `HideVolumeLayerState`: `volumes`・`outlined`(形状の表示の ID の集合)・`hoverId`・`session`(置いた後のセッションの `{ id: string | null, origin, orientationDeg, vertices, bottom, top }` か null。`id` は直している立体の ID、追加は null)・`fill?`(§62.24.5)。
- `hideOutlineItems(state)` → `HideOutlineItem[]`(`id`・姿勢・`vertices`・`bottom`・`top`・`hover`・`preview`):
  - 一覧の順に、`outlined` に入っている立体と `hoverId` の立体を並べ、ホバーの立体を最後へ回す。除去の入切は見ない。
  - `session.id` と同じ ID の立体は、`outlined` によらずその位置でセッションの形に置き換え、`preview` 真・`hover` 偽にする(並びはホバーの後ろへ回さない)。
  - 追加のセッション(`id` が null)は末尾に `preview` 真で足す。置く前は `session` が null なので描かない。
- `hideOutlineSegments(item, origin, part = 'all')` → 線分の端点の `Float32Array`(局所の頂点を写したサイト座標の origin からの相対 m。§62.25.6)。底面・上面の閉じた多角形と頂点ごとの縦の辺。`'bottom'` は底面だけ、`'rest'` は上面と縦の辺だけ(プレビューは太さが 2 つあるため)。`top > bottom` でなければ底面だけ。頂点の上限を超える分は捨てる。
- 原点は描く項目の形に `hideOrigin` を当てた値。群をその原点に置き、線分は相対の単精度で作る(サイト座標を Float32 にそのまま入れない)。

#### 62.14.3. 見た目の定数(`hide-volume.ts`)

| 定数・関数 | 値 |
|---|---|
| `HIDE_OUTLINE_COLOR` | `0x00e5ff`(水色。mmview2 `PC_HIDE_VOLUME_LINE_COLOR`。プレビューも同じ色) |
| `HIDE_OUTLINE_HOVER_COLOR` | `0xff00ff`(マゼンタ。mmview2 `PC_HIDE_VOLUME_HOVER_LINE_COLOR`) |
| `HIDE_OUTLINE_PX` | 1.5(画面の CSS px) |
| `HIDE_PREVIEW_PX` | `bottom` 4・`rest` 1.5 |
| `HIDE_OUTLINE_DASH_M` | `dash` 0.07・`gap` 0.05(現場の m。mmview2 `PC_HIDE_HIDDEN_DASH_SIZE`・`GAP_SIZE`) |
| `hideOutlineStyle(item)` | プレビューは色 `HIDE_OUTLINE_COLOR`・太さ `HIDE_PREVIEW_PX`。ほかは色(`hover` ならマゼンタ、でなければ水色)と太さ `HIDE_OUTLINE_PX` |

#### 62.14.4. 材質・描く順・深度

- 線は `LineSegmentsGeometry` + `LineMaterial` + `LineSegments2`(画面 px の太さ)。項目ごとに geometry を 1 つ(プレビューは底面と残りの 2 つ)作り、手前の段と奥の段の 2 つのオブジェクトで共有する。
  - 手前の段: `depthTest` 真・`depthFunc` `LessEqualDepth`・実線・不透明度 1。
  - 奥の段: `depthTest` 真・`depthFunc` `GreaterDepth`・点線(`dashSize`・`gapSize` は `HIDE_OUTLINE_DASH_M`、`computeLineDistances` を呼ぶ)・不透明度 1。比較が排他なので 1 画素に出るのはどちらか一方。
  - どちらも `depthWrite` 偽・`transparent` 真(透過の列で塗りの後に描く)。
  - どちらも比べる深度だけを視点へ距離の 1% 寄せる(`applyHideLineDepthPull`。§62.24.12)。
- 点群の深度はエッジの強調の段が描画先へ書く(`cloud-edl.ts`)ので、後に重ねる線はそれと比べられる。パノラマの表示では深度の球の深度と比べる。
- 描く順: 全オブジェクトの `renderOrder` を `FRAME_RENDER_ORDER`(バウンディングボックス・選択の枠と同じ段)にし、群の `renderOrder` は 0 のまま。透過のモデルの後、平面図の重ね・クロップの箱・ギズモ・座標軸・接触点の前に描かれる。オブジェクトは全部群の原点に置くので、作った順(項目の順、項目の中は手前 → 奥)で後ろの項目が上に出る。
- `applyOverlayDrawOrder` は使わない(深度の判定を切ると奥の段を描き分けられない)。

#### 62.14.5. 切り取り(クロップの箱と階の切り取り)

- `hideClipPlanes(box, depth)` → three の `Plane` の形の `[nx, ny, nz, constant]` の列(n · p + constant ≥ 0 を残す)。箱があれば `cropAxes` の 3 軸から 6 枚、奥行きのスラブがあれば `depthClipPlanes` の 2 枚。POI の印の `#shownAt` と同じ範囲を残す。
- 層は 1 つの `Plane` の配列を全材質(線・塗り・水色の上面)の `clippingPlanes` に共有させ、`setView` / `pushView` で中身だけを書き換える。`view-engine.ts` は `renderer.localClippingEnabled` を真にする。
- 線分を CPU で切らない: 副ペインは別の範囲を描くので、ペインごとに geometry を作り直すことになる。

#### 62.14.6. `HideVolumeLayer` の口

| 口 | 中身 |
|---|---|
| `group` | 名前 `sv-hide-volume-outline` の `Group`。項目が無ければ `visible` 偽。塗りの子の群を持つ(§62.24.5) |
| `update(state)` | `hideOutlineItems` と原点と塗る範囲から作る鍵が前と同じなら何もしない。違えば枠線を作り直し、塗りは項目ごとに使い回す。null は空と同じ |
| `setView(planes, width, height)`・`pushView`・`popView` | プライマリの切り取りと線の解像度、副ペインを描く間の差し替え(`CloudView.pushCrop` と同じ形) |
| `setTopFill(on)`・`probe()`・`probeFill()` | 上面の垂直変形のドラッグ中の上面(§62.24.6)、試験の口(§62.14.8・§62.24.9) |
| `dispose()` | geometry と材質を解放し、群をシーンから外す |

- ピックに掛けない: 全オブジェクトの `raycast` を空にし、`frustumCulled` を偽にする。層を拾う源にも 3D モデルの選択にも登録しない。
- 3D モデルの層の群の外に置き、簡易物理の索引・遠平面・「全体を表示」の範囲には入れない。

#### 62.14.7. 更新の契機(`viewport.ts`)

- effect: `controller()`・`hide.volumes()`・`hide.outlined()`・`hide.hoverId()`・`hide.session()`・設定の `panels.hideVolume.fill` を読み、untracked で `update(c === null ? null : state)` と `requestRender()`。足す・消す・保存・形状の表示・ホバー・セッションの形の変化は全部この signal を通る。サイト・インスタンスの切り替えは `follow` が一覧と `outlined` を置き換えるので、前のサイトの線は残らない。
- 描く前の同期: `engine.beforeEachRender` に `setView(hideClipPlanes(c.view.crop, c.view.depth), engine.width, engine.height)` と `setTopFill(input.topFill)` を登録する(奥行きのスラブと持ち手のドラッグの状態は signal でないため)。
- 副ペイン(`pane-3d.ts`): `Pane3dHost.hideOutline()` が層か null を返し、`prepare` は群を `only` に足し、`before(scale)` で `pushView`、`after` で `popView`。

#### 62.14.8. 試験の口

- `HideVolumeProbe.outlines`: プレビューでない項目ごとに `id`・`segments`・`points`(底面の多角形の頂点、続いて上面の多角形の頂点の、向きを掛けたサイト座標。上面を描かないときは底面だけ)・`origin`・`orientationDeg`・`color`(`HIDE_OUTLINE_COLOR` か `HIDE_OUTLINE_HOVER_COLOR`)・`widthPx`。並びは描く順。`preview` はプレビューの `{ id, segments, points, origin, orientationDeg, color, widthPx: { bottom, rest } }` か null。セッションの口は §62.23。
- 口は `HideVolumeRendererProbe.hideVolume()`(層が無ければ null)、式は `RENDERER_HIDE_VOLUME_EXPRESSION`、確かめは `parseHideVolumeProbe`(形が合わない・未知のキーは null)。main の `test-hooks.ts` は部材の重ねの口と同じ形で読む。
- 除去の入切と形状の表示そのものは口に出さない(行の `aria-pressed` と設定のファイルで読む。機能設計 §62.9)。

#### 62.14.9. 境界と既知の制約

- 描く項目が 0 個なら群を隠し、オブジェクトを持たない。
- 線の解像度は描く先の CSS px で当てるので、副ペインを縮めて描くときも太さは画面上で一定になる。
- 点線の刻みは現場の長さなので、遠くの立体では細かく、近くでは粗く見える(移植元と同じ)。
- パノラマの表示では 3D 表示の入力が止まる(§20.3)ので、枠線・プレビュー・ハンドルは描くが、ハンドル・ギズモ・再配置は受けない(§62.18)。
