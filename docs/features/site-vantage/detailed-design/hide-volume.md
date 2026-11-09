<!-- detailed-design.md のパーツ(§62 スペースクリア)。節番号(§)は通し番号。§62.15〜§62.23 はパーツ hide-volume-session.md、§62.24〜 はパーツ hide-volume-fill.md。目次: ../detailed-design.md -->

## 62. スペースクリア(立体の中の点群を描かない)

機能設計は functional-design.md §62(パーツ hide-volume.md・hide-volume-3d.md)。移植元は mmview2 の pointcloud-hide-volume(詳細設計 §3.3 のシェーダへの差し込みと形の表、§4.2 の幾何、セッションと操作パネル)。判定の式・形の表の詰め方・上限は移植元と同じにし、差し込み(IVION の素材への `onBeforeCompile`)は自前の材質の原文に置き換える。立体を置いて整えるセッション(状態・幾何・持ち手・ハンドル・操作パネル・窓)はパーツ hide-volume-session.md の §62.15〜§62.23、底面の縞の塗りと塗る範囲はパーツ hide-volume-fill.md の §62.24 に置く。

### 62.1. ファイル構成

| ファイル | 区分 | 中身 |
|---|---|---|
| `src/shared/hide-volume.ts` | 新規 | 立体・保存の行・書き込みの操作の型、検証、矩形の判定と分解、行の列へ操作を当てる純関数(§62.2) |
| `src/shared/bridge-api.ts` | 変更 | `Settings.hideVolumes`・`SettingsPatch.hideVolume`・`panels.hideVolume`(塗る範囲 `fill` を含む)・既定値・`parseSettingsPatch` の受け(§62.3・§62.21.1・§62.24.7) |
| `src/main/settings-store.ts` | 変更 | 読み・当て・インスタンスの削除での除き、`readHideVolumePanel`(§62.3・§62.24.7) |
| `src/main/ipc.ts` | 変更 | `hideVolume` のインスタンスが登録済みかの確かめ(§62.3) |
| `src/renderer/services/settings.service.ts` | 変更 | 写しへの当てと `panels.hideVolume` の重ね(§62.3) |
| `src/renderer/view/hide-volume.ts` | 新規 | 上限、形の表、テクスチャ、ノードの行列、内外の判定、既定の名前、寄せる球(§62.4)。3D の枠線の描く項目・線分・見た目(§62.14) |
| `src/renderer/view/hide-volume-session.ts` | 新規 | セッションの状態・遷移・保存の条件と理由・形状編集と高さの幾何・ポリゴン化・移動回転と再配置の式(§62.15〜§62.17)。three に触らない |
| `src/renderer/view/hide-volume-handles.ts` | 新規 | 入力の持ち手 `HideSessionInput`(§62.18)、ハンドルの置き場と当たり、ハンドルの層 `HideHandleLayer`(§62.19) |
| `src/renderer/view/hide-volume-layer.ts` | 新規 | 3D 表示の枠線とプレビューと塗りの層 `HideVolumeLayer`(§62.14・§62.24) |
| `src/renderer/view/hide-volume-fill.ts` | 新規 | 縞の定数と描き方、塗りの面の頂点と UV、試験の口の数え方(§62.24) |
| `src/renderer/view/model3d/gizmo.ts` | 変更 | `TransformGizmo.axes`(出す軸を絞る。§62.17.1)と `gizmoProbeHandles`(§62.23) |
| `src/renderer/view/pick-hidden.ts`・`pick.ts`・`cloud-material.ts`・`cloud-view.ts` | 変更 | 描かない判定とピック(§62.5・§62.6、§12.12.3) |
| `src/renderer/view/site-view-controller.ts` | 変更 | 計測の `accept` に `hiddenAt`(§62.6)、`useHideSession`(§62.18) |
| `src/renderer/view/pano-view-controller.ts` | 変更 | 口 `surfaceClick`(§62.18) |
| `src/renderer/view/map-hide-volume.ts` | 新規 | 2D フロアマップへの写し・当たり・平行移動と `MapHideInput`(§62.9) |
| `src/renderer/services/hide-volume.service.ts` | 新規 | 一覧・入切・セッション・保存・ホバー・2D フロアマップの移動(§62.7) |
| `src/renderer/services/project-ports.ts` | 変更 | 領域削除の候補・名前・開く(§62.13、§63.6) |
| `src/renderer/app.config.ts` | 変更 | `HideVolumeService` の提供、サイトの追従、始める前の片付けと排他の effect(§62.7・§62.22) |
| `src/renderer/app/hide-volume-panel.ts`・`hide-volume-ui.ts` | 新規 | 右パネルの区画「スペースクリア」と埋め込み、区画の純関数と表、塗る範囲のトグル(§62.10・§62.21.3・§62.24.8) |
| `src/renderer/app/hide-volume-ops-panel.ts` | 新規 | 操作パネル `sv-hide-volume-ops-panel`(§62.20) |
| `src/renderer/app/hide-volume-floating.ts` | 新規 | 浮く窓 `sv-hide-volume-floating`(§62.21.2) |
| `src/renderer/app/app-shell.ts` | 変更 | 外枠に `<sv-hide-volume-floating />` |
| `src/renderer/app/model3d/view-menu.ts`・`model3d-ui.ts` | 変更 | メニューの項目 `hideVolume`、アイコン `clearSpace`・`shapeEdit`・`attributesEdit`・`convertPolygon`(§62.22・§62.20) |
| `src/renderer/app/model3d/model3d-row.ts`・`model3d-panel.ts` | 変更 | 「描画を編集」をセッションの間押せなくする(§62.22) |
| `src/renderer/app/right-panel.ts`・`right-toolbar-layout.ts`・`src/shared/right-sections.ts` | 変更 | 区画 `hideVolume` の置き場・絵柄・名前(§62.10、§22.2・§22.3) |
| `src/renderer/app/viewport.ts` | 変更 | 立体を 3D 表示へ渡す effect、枠線と塗りの層、セッションの持ち手と層とギズモの作成、メニュー、試験の口(§62.8・§62.14.7・§62.24.5・§62.24.6) |
| `src/renderer/app/pane-3d.ts` | 変更 | `Pane3dHost.hideOutline` を副ペインに描く(§62.14.7) |
| `src/renderer/app/floor-map.ts`・`services/floor-map.service.ts` | 変更 | 2D フロアマップの配線と `FloorMapDrawn.hides`(§62.9・§62.14.8) |
| `src/renderer/view/view-engine.ts` | 変更 | `renderer.localClippingEnabled` を真にする(§62.14.5) |
| `src/shared/test-probe.ts`・`src/main/test-hooks.ts` | 変更 | `hideVolume()` の口(§62.14.8・§62.23・§62.24.9) |
| `src/renderer/i18n/{ja,en}.json` | 変更 | 名前空間 `hideVolume`(§62.11) |

- 平面図(§10.4.3)でスペースクリアを描く・直す部品(2 つ目の `PlanInput`・2 つ目の `VolumeLayer`・`defaultRect`・`hideDraftOverlay`・高さの数値欄)は持たない。平面図と試験の口 `planToScreen` は体積の計測が使うので残る。

### 62.2. データ(`src/shared/hide-volume.ts`)

| 型・関数 | 中身 |
|---|---|
| `HideVolume` | `id`(1〜64 文字の文字列)・`name`(前後の空白を除いて 1〜100 文字のコードポイント)・`shape`(`'rect' \| 'polygon'`)・`vertices`(3〜64 個の有限の `[x, y]`。矩形は 4 個)・`bottom`・`top`(有限で `top − bottom ≥ 0.01`。読みでは 1e-6 m の許しを置く)・`enabled`(真偽値) |
| `HideVolumeRow` | `instanceId`・`siteId`・`volumes`(1〜64 個の `HideVolume`。ID は重ならない) |
| `HideVolumePatch` | `instanceId`・`siteId`・`volumes`(0〜64 個。空はその組の行を消す) |
| `HIDE_VOLUME_LIMITS` | `maxVolumes: 64`・`minVertices: 3`・`maxVertices: 64`・`maxName: 100`・`maxId: 64`・`minHeight: 0.01` |
| `parseHideVolume(v)` | 形と範囲が合えば `HideVolume`、合わなければ null。知らないキーは拒む。名前は前後の空白を除いた値にする。`shape` が無ければ `'polygon'`、`'rect'` でも `isHideRect` が偽なら `'polygon'` にする |
| `isHideRect(vertices)` | 4 頂点で、向かい合う辺のベクトルの和がどちらも 0、隣の辺が直交し、反時計回り(どれも 1e-6 m の許し)。辺の長さが 0 なら偽 |
| `hideRectFrame(vertices)` | 矩形の中心(4 頂点の平均)・幅の向き u(頂点 0 → 1)・幅・奥行(頂点 0 → 3)・角(u の atan2、度)。`isHideRect` が偽なら null |
| `hideRectVertices(center, width, depth, deg)` | (−幅/2, −奥行/2) の隅から反時計回りの 4 頂点(`hideRectFrame` の逆) |
| `parseHideVolumePatch(v)` | settings:update の `hideVolume`。どれか 1 つでも立体が合わない・ID が重なる・上限を超えるなら null |
| `applyHideVolumePatch(rows, patch)` | 同じ組の行を除き、空でなければ末尾へ足す(site-rows.ts の `putSiteRow`・`removeSiteRow`。500 行の上限も同じ) |
| `readHideVolumeRows(v, instanceIds)` | 読んだ値を確かめる。行の中の合わない立体だけを捨て、残りが空の行は捨てる。他は `readSiteRows` の規則 |
| `findHideVolumes(rows, instanceId, siteId)` | その組の立体の列(無ければ空の列) |
| `isHideVolumeName(name)` | 前後の空白を除いて 1〜100 文字か |

- 矩形を中心・幅・奥行・角で別に持たない理由は機能設計 §62.1 の「形の持ち方」。描かない判定(§62.5)・枠線(§62.14)・2D フロアマップ(§62.9)は形の種類を見ずに頂点だけを使う。
- 矩形の判定に許しを置くのは、保存した値を JSON で往復したときの丸めのため。セッションの回転と移動は頂点を同じ式で動かすので、矩形は浮動小数の誤差の範囲で矩形のまま保たれる(§62.17.1)。

### 62.3. 設定の保存

- `Settings.hideVolumes: readonly HideVolumeRow[]`(既定 `[]`)と `SettingsPatch.hideVolume?: HideVolumePatch` を足す。`parseSettingsPatch` の既知のキーに `hideVolume` を足し、`parseHideVolumePatch` が null なら全体を拒む。
- `settings-store.ts`: 読みで `readHideVolumeRows(o['hideVolumes'], instanceIds)`、更新で `applyHideVolumePatch`、インスタンスの削除で `filterSiteRows` を当てる(クロップの `crops` と同じ箇所に並べる)。
- `ipc.ts`: `patch.hideVolume` のインスタンスが登録済みでなければ `badArgument`(クロップと同じ)。
- `settings.service.ts`: 写しへ `applyHideVolumePatch` を当てる(main と同じ関数)。
- 操作パネルの姿と位置は表示設定の `panels.hideVolume`(§62.21.1)、塗る範囲は同じ行の `fill`(§62.24.7)。立体の行とは別に持つ(サイトによらない)。

### 62.4. 純関数(`src/renderer/view/hide-volume.ts`)

| 関数・定数 | 中身 |
|---|---|
| `HIDE_MAX_VOLUMES`・`HIDE_MAX_VERTICES` | 64・64(`HIDE_VOLUME_LIMITS` と同じ値。シェーダの定数にも使う) |
| `HIDE_TABLE_WIDTH`・`HIDE_TABLE_HEIGHT` | 幅 `HIDE_MAX_VERTICES + 2`・高さ `HIDE_MAX_VOLUMES` |
| `HideShape` | `vertices`・`bottom`・`top`(描かない判定に使う形。`HideVolume` の部分) |
| `hideOrigin(shapes)` | 全立体の頂点の x・y の最小と底面の最小を、それぞれ 1 m に切り下げた `[x, y, z]`。空なら `[0, 0, 0]` |
| `packHideTable(shapes, origin, out?)` | 幅 × 高さ × 4 の `Float32Array`。行 i(上限まで)の列 j < n に (x − ox, y − oy, 0, 0)、列 `HIDE_MAX_VERTICES` に外接矩形 (minX, minY, maxX, maxY)、列 `HIDE_MAX_VERTICES + 1` に (bottom − oz, top − oz, n, 0)。使わない画素は 0。頂点が上限を超える立体は先頭の上限の頂点だけを詰める |
| `createHideTexture()` | 寸法を固定した RGBA・浮動小数・最近傍・ミップマップなしの `DataTexture`(作り直さない) |
| `hideNodeMatrix(origin, m, nodeMin)` | ノードの座標 l → (M · (l + nodeMin)) − origin の行優先 12 項目(M はデータセット → サイトの `AffineMatrix12`)。倍精度で合成する |
| `shapeContains(shape, p, origin)` | §62.5 のシェーダと同じ順(高さ → 外接矩形 → 偶奇)と同じ交差の式で、origin からの相対で判定する。辺の上はどちらでもよい |
| `hiddenByShapes(shapes, p)` | 先頭の上限の立体のどれかが `shapeContains` なら真 |
| `nextHideName(names, format)` | 前後の空白を除いた名前のどれとも一致しない `format(N)` の最小の正の整数 N |
| `hideVolumeSphere(v)` | 視点を寄せる球: 中心は頂点の x・y の外接矩形の中心と (bottom + top) ÷ 2、半径は外接箱(矩形 × 高さ)の対角の半分(0.1 m 以上) |

### 62.5. 材質(`cloud-material.ts`)

- 共有の uniform に `uHideCount`(int、既定 0)と `uHideTable`(`createHideTexture()`)を足し、ノードの uniform に `uHideMatrix`(mat4、既定は単位)を足す。`setHideMatrix(material, k)` で行優先 12 項目を書く(`setCropMatrix` と同じ形)。
- 頂点シェーダ: 定数 `HIDE_MAX_VOLUMES`・`HIDE_MAX_VERTICES`・表の寸法を原文へ埋め、`uniform sampler2D uHideTable` を宣言する(精度は three が WebGL2 の頂点シェーダの前置きに置く `precision highp sampler2D` に従う)。画素は `texture2D(uHideTable, (vec2(列, 行) + 0.5) / 寸法)` で読む(three が WebGL2 で `texture` に置き換える)。
- 判定の関数 `svHidden(vec3 q)`: 立体のループ(上限 64、`i >= uHideCount` で打ち切り)で、列 `HIDE_MAX_VERTICES + 1` の高さの外なら次、列 `HIDE_MAX_VERTICES` の外接矩形の外なら次、頂点のループ(上限 64、`j >= n` で打ち切り)で前の頂点 a と今の頂点 c の辺について `(c.y > q.y) != (a.y > q.y) && q.x < (a.x − c.x) · (q.y − c.y) / (a.y − c.y) + c.x` で内外を反転し、中なら真。
- `main` の中の置き場: クロップの判定の後、範囲の判定の前に `if (uHideCount > 0 && svHidden((uHideMatrix * vec4(position, 1.0)).xyz))` で切り取りの空間の外へ置いて戻る(クロップの外と同じ値)。

### 62.6. `CloudView` と `SiteViewController`

- `setHideShapes(shapes)`: 先頭の上限の立体を持ち、`hideOrigin` で原点を求め、`packHideTable` を共有のテクスチャの配列へ書いて `needsUpdate` を立て、`uHideCount` を個数にする。個数が 0 でなく原点が前と変わったら、載っているノードの `uHideMatrix` を全部書き直す(LOD は選び直さない)。
- ノードを載せるとき(`#writeCropMatrix`・`#writeCeilingPlane` と同じ箇所)に `#writeHideMatrix` で今の原点の行列を書く。個数が 0 の間も書いておく(後で入れたときに書き直しを省くため)。
- `hideShapes`: 今当てている立体の列。`hiddenAt(p)`: `isPointHiddenFixed(p, hideShapes)`(`pick-hidden.ts`。サイト座標の倍精度)。
- 拾う側: `cloudPickable(view)` が拾う時点の `CloudView` の `hideShapes` を `DrawState.volumes` に入れて `pickCloudPoint` へ渡し、`isPointHidden` が立体の中・範囲・裏側を 1 か所で判定する(§12.12.3)。`SiteViewController.pickQuery` の `accept` はクロップと天井(`#shownAt`)だけに戻す。
- 計測の `accept`(`MeasureDeps.accept`)は `(p) => this.#shownAt(p) && !this.view.hiddenAt(p)` のまま残す。計測の断面の走査(`SectionScan`)は `drawnNodes` を直に読み `cloudPickable` を通らないので、視点に依らない描かない条件をここで当てる(計測のピックは `cloudPickable` でも同じ判定を当てるが、結果は変わらない)。POI の印に使う `#shownAt` は替えない。

### 62.7. `HideVolumeService`

| 持つもの | 中身 |
|---|---|
| `volumes` | 開いているサイトの立体の列(signal) |
| `selectedId` | 選んだ立体の ID か null |
| `session` | `HideSession`(§62.15)か null |
| `hoverId` | 右パネルの行にマウスを載せている立体の ID か null |
| `editing` | `session() !== null`(2D フロアマップ・区画・メニュー・3D モデルの退きが読む) |
| `placing` | セッションがあって置く前 |
| `canStart` | §62.22 の始められない条件のどれでもない(編集の入口) |
| `canAdd` | `canStart` で、立体が 64 個に達していない(追加の入口。§62.22) |
| `saveBlock` | `saveBlock(session)`(セッションが無ければ null) |
| `allEnabled` | 立体が 1 つ以上あって全部が入っている |
| `shapes` | 入っている立体のうちセッションで直している ID でないものを、一覧の順に上限まで(`HideShape` の列) |
| `created` | 新しく保存した立体の `{ id, name, seq }` か null(計測・体積の `created` と同じ形。`seq` は保存のたびに 1 増やす) |

| 操作 | 中身 |
|---|---|
| `follow(key)` | 組が変わったときだけ、セッションを捨て、`findHideVolumes` で一覧を置き換え、選択とホバーを外す |
| `startCreate(at)` | `canAdd` でなければ何もしない。`beforeStart()` を呼び、`nextHideName(一覧の名前, nameFor)` の名前で `startCreateSession(name, at)`(at は点か null) |
| `startEdit(id)` | `canStart` でなく、その立体が無ければ何もしない。`beforeStart()` の後に `startEditSession` |
| `place(p)` | 置く前のときだけ `placeRect` |
| `setMode`・`setSpace`・`setName`・`setMoveStep`・`setRotateStep`・`setRelocation`・`toPolygon`・`nudgeMove`・`nudgeRotate`・`selectVertex` | §62.15〜§62.17 の遷移を当てる |
| `setShape(shape, notice)` | 持ち手(§62.18)からの形の置き換え(ドラッグの途中と確定) |
| `removeSelected()` | 選んだ頂点を `removeVertex`。拒めば知らせだけを出す |
| `save()` | `saveBlock` が null でなければ何もしない。追加は `newId()` の ID・入りで末尾に足し、編集は同じ ID の行を置き換える(入切は前のまま)。保存してセッションを捨てる。追加なら `created` を置く |
| `cancel()` | セッションを捨てる(保存しない) |
| `fitSession()` | 置いた後なら、その形の `hideVolumeSphere` の球へ `fitSphere` で寄せる |
| `focusRow(id)` | 右パネルの行のダブルクリック。選び、その立体(セッションで直している立体ならセッションの形)の球へ寄せる。セッションの間も寄せる |
| `focus(id, enable = true)` | プロジェクトエクスプローラーから開く。その立体が無ければ何もしない。選び、enable が真で切っていれば入りにして保存し、セッションが無ければ球へ寄せる。セッションの間は選ぶだけ |
| `setHover(id)` | ホバーを替える(一覧に無い ID は null と同じ) |
| `toggle(id, on)`・`setAll(on)`・`setEnabled(ids, on)` | 入切を替えて保存する。`setEnabled` は変わる立体が無ければ保存しない |
| `removeMany(ids)`・`remove(id)` | 確認の後に除いて保存する。セッションの間は何もしない(偽)。選んでいた立体が消えたら選択を外す |
| `selectVolume(id)` | 選ぶ(null で外す) |
| `mapMove(base, dx, dy, done)`・`mapCancel(base)` | 2D フロアマップのドラッグ。押した時の立体 base の頂点を (dx, dy) 動かした立体で一覧を置き換え、done のときだけ保存する。セッションの間は何もしない |

- 口 `HideVolumeServiceDeps`: `settings`・`notices`・`bounds()`・`busy()`(体積の計測の間か描画の間)・`nameFor(n)`・`confirmRemove`・`confirmRemoveMany`・`beforeStart()`・`newId?()`。視点の口 `HideVolumeViewPort` は `fitSphere(center, radius)` だけ(`viewport.ts` が `attachView(controller)`)。
- 保存は `settings.patch({ hideVolume: { instanceId, siteId, volumes } })`。結果が偽なら帯 `app:hideVolume` に `hideVolumeSaveFailed` を出し、真なら消す。保存に失敗してもセッションは終える(画面の一覧に残す。機能設計 §62.10)。
- `app.config.ts`: 選択中のインスタンスとサイトの組を `follow` へ渡す effect、`ProjectService` の effect が `created` を `notifyCreated('hideVolume', id, name)` へ渡す(§62.13)、§62.22 の片付けと排他の effect。確認の口は `ConfirmRequests.ask`(題 `hideVolume.dialog.deleteTitle`・本文 `hideVolume.dialog.bulkDeleteMessage`・確定 `hideVolume.dialog.deleteConfirm`)。

### 62.8. 3D 表示の配線(`viewport.ts`)

- effect: `hide.shapes()` を `controller.view.setHideShapes` へ渡し、`engine.requestRender()` を呼ぶ。`hide.attachView(controller)`。
- `#startHideSession(engine, controller, model3dLayer)`(`#startModel3d` の後): `HideHandleLayer` を作って `engine.scene` に置き、`TransformGizmo` を 1 つ作ってその `root` を 3D モデルの層の `overlay` へ足し、`HideSessionInput` を作って `controller.useHideSession(input)`・`engine.beforeEachRender(() => input.prepareFrame())`。`ngOnDestroy` で外して解放する。
- セッションの形・モード・選んだ頂点が変わったら描き直しを頼む effect(`hide.session()` を読む)。
- 3D モデルの `measureTool` の述語に `hide.editing()` を足す。メニューの当たりと項目は §62.22、パノラマの表示の `surfaceClick` は §62.18。
- 向きのボタンとビューの固定のボタンは、セッションの間も押せる(平面図に入らないため)。

### 62.9. 2D フロアマップ(`map-hide-volume.ts`・`floor-map.ts`)

| 関数 | 中身 |
|---|---|
| `layoutMapHide(volumes, toScreen, skipId)` | 立体ごとの `{ id, points, enabled }`(画面の px)。skipId(セッションで直している立体の ID)は除く。追加のセッションの形は描かない |
| `pickMapHide(layout, x, y)` | 内側に (x, y) がある立体のうち後ろのものの ID か null |
| `translateVolume(v, dx, dy)` | 頂点を (dx, dy) 動かした立体(高さ・名前・入切は同じ) |
| `drawMapHide(ctx, layout, selectedId)` | §62.7(機能設計)の色・線・塗りで描く |
| 定数 | `MAP_HIDE_COLOR`(229, 83, 75)・`MAP_HIDE_FILL_OPACITY` 0.15・線 2 / 1.5 / 3 px・点線 [6, 4] |

- `MapHideInput`(口は `HideVolumeService` の `volumes`・`selectedId`・`editing`・`selectVolume`・`mapMove`・`mapCancel`): `setLayout` で最後に描いた置き方を受ける。`down(x, y, from)` は、セッションの間でなく、選んだ立体の内側なら押した時の立体・サイト座標・px を控えて真。`move(x, y, to)` はクリックの判定の距離を超えてから `mapMove(base, dx, dy, false)`。`up()` は動いていれば `mapMove(…, true)` で `'moved'`、動いていなければ `'click'`。`cancel()` は動いていれば `mapCancel(base)`。`click(x, y)` は、選んでいない立体の内側なら `selectVolume` して真(印の操作をしない)、選んだ立体の内側は偽、外は選択を外して偽。
- `floor-map.ts`(配線だけ): 描く effect の読みに `hide.volumes()`・`hide.selectedId()`・`hide.session()` を足し、クロップの線と塗りの後に `layoutMapHide` を `setLayout` へ渡して `drawMapHide` を呼ぶ。押下はクロップの当たりの後に `down`、動きはクロップのドラッグの後に `move`、離すと `up` が `'click'` なら立体の判定を飛ばした今までどおりのクリック、クリックの先頭で `click`、Escape と入力の取り消しで `cancel`。

### 62.10. 区画(`hide-volume-panel.ts`・`hide-volume-ui.ts`)

- `sv-hide-volume-panel` を `RightPanel` の区画 `hideVolume` の `<div class="section fill">` に `class="grow"` で置く(POIツールと同じ置き方。§22.5)。中身と `data-testid` は機能設計 §62.3 の表。構成と class は mmview2 の `pc-hide-volume-panel.html` と同じにし、CSS の値は `pc-hide-volume-panel.scss`・共有の `right-panel/poi-list-panel.scss` と埋め込みの見出し `panel-embed-split.ts` の `.embed-header`・`.embed-splitter` の値を部品の `styles` に写す。見出しの絞り込み欄は 3D モデルの区画(§14.14.5)と同じ値(mmview2 の `app.html` の `.right-panel-header`)。
- 部品が持つ状態は、名前の絞り込みの文字列 `query`、並べ替え `sort`(`TitleSort`。3D モデルの区画と同じ `NEXT_TITLE_SORT` で送る)、チェックした ID の集合 `checked`、埋め込みの高さのドラッグの暫定値。一覧・入切・セッション・選択・ホバーは `HideVolumeService` を読む。
- 見せる行は `visibleHideVolumes(volumes, query, sort)`、チェックの数え方は `checkedHideIds(volumes, checked)`(一覧に無い ID は数えない)。すべて選択は見せている行の ID を `checked` に足し、すべて解除は空にする。
- コマンドバーの「追加」(`hide-volume-add`)は `startCreate(null)` で `canAdd` でなければ押せない。行の編集(`hide-volume-edit`)は `startEdit(id)` で `canStart` でなければ押せない。直している行の除去の入切と編集は押せない。
- まとめての除去の ON / OFF は `setEnabled(checkedIds, on)`、まとめての削除は `removeMany(checkedIds)` で、真が返ったら消えた ID のチェックを外す。行の除去の入切は `toggle(id, !enabled)`。
- 行のダブルクリックは発生元が `button, input, select, textarea` とその内側でなければ `focusRow(id)`(mmview2 の `isPcHideRowDblclickIgnored` と同じ基準)。行の文字は `user-select: none`。
- 行のホバー: `mouseenter` で `setHover(id)`、`mouseleave` で `setHover(null)`。直している行では呼ばない。
- 押せないボタンは `aria-disabled` で描き、クリックのハンドラの先頭で捨てる(まとめての操作はチェックが無いとき、削除は加えてセッションの間)。
- 一覧の下の埋め込みと分割ハンドルは §62.21.3。
- 絵柄(`HIDE_VOLUME_ICONS`): mmview2 の図形データ(`pc-hide-volume-icons.ts` の除去 ON / OFF と五角形、`right-panel/list-command-icons.ts` の全選択・選択解除・並べ替え・ごみ箱・追加・編集)を 24 × 24 の path の d の列に写し、`<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">` に描く。円は `circlePath`、角丸の四角は `rectPath`(§14.14.3)で path にする。
- 右ツールバーの絵柄 `RIGHT_SECTION_ICONS.hideVolume` は、mmview2 の右ツールの絵(`pointcloud-hide-volume.gate.ts` の `rightTools` の `icon`。点の入った箱に斜線)の座標を 2/3 にして 16 × 16 の 1 本の path にする(§22.3 の描き方)。

### 62.11. 辞書

名前空間 `hideVolume`(ja / en)。

| 用途 | キー |
|---|---|
| 一覧・区画 | `hideVolume.vertices`・`hideVolume.defaultName`・`hideVolume.panel.*`(`nameFilterPlaceholder`・`empty`・`noMatch`)・`hideVolume.command.*`(`selectAll`・`clearSelection`・`sortDefault`・`sortAsc`・`sortDesc`・`hideSelected`・`unhideSelected`・`fillAllFaces`・`deleteSelected`・`add`)・`hideVolume.row.*`(`select`・`hideOn`・`hideOff`・`edit`・`editing`)・`hideVolume.dialog.*`(`deleteTitle`・`deleteConfirm`・`bulkDeleteMessage`)・`hideVolume.deleteConfirmTitle`・`hideVolume.deleteConfirmBody`・`hideVolume.deleteConfirmOk` |
| メニュー | `hideVolume.menu.add` |
| 操作パネル | `hideVolume.editor.titleCreate`・`titleEdit`・`nameLabel`・`cancel`・`save`・`shapeEditMode`・`attributesMode`・`convertPolygon`・`convertPolygonTip`・`deleteSelected`、`hideVolume.editor.guide.*`(§62.20.3)、`hideVolume.editor.reason.*`(`notPlaced`・`horizontalOnly`・`alwaysLevel`・`selectPoint`・`minVertices`・`invalidShape`)、`hideVolume.editor.name.*`(`empty`・`tooLong`)、`hideVolume.editor.reject.*`(`intersect`・`tooClose`・`vertexLimit`・`minVertices`) |
| 帯・区画の名前 | `notice.hideVolumeSaveFailed`・`rightToolbar.section.hideVolume` |

- mmview2 の辞書(`pc-hide-volume/i18n/{ja,en}.json`)に同じものがある文言は値をそのまま写す(`{{x}}` は `{x}`)。キーの名前は mmview2 に合わせる(`menu.add`・`editor.*`。自己交差の `reject.selfIntersection` だけは §10.4.4 の理由の名前 `intersect` にし、`tooClose` を足す。`tooClose` の ja は「頂点や辺が近すぎるため、その操作はできません。」、en は辞書の値)。文言が機能設計 §62.4.10 と違うもの(`reason.invalidShape` の「形の条件を満たしていません」、`reject.vertexLimit` の「頂点は 64 個までです。」)は機能設計の文を採る。
- ショートカットの移動・回転・再配置、座標系、移動量・回転量・再配置の欄、窓の「右パネルへ埋め込む」「フローティング表示にする」・移動ハンドルは 3D モデルのキー(`model3d.ops.*`・`model3d.dock.*`)を引く(同じ語にするため)。
- 平面図で描く方式の文言(`guideDraw`・`guideEdit`・`bottom`・`top`・`heightInvalid`・`tooMany`・`unit`・`command.addPolygon`)は持たない。

### 62.12. 対応関係と単体試験の分け方

| 機能設計 | 詳細設計 |
|---|---|
| §62.3 | §62.7・§62.10・§62.24.8 |
| §62.4.1 | §62.15・§62.18・§62.22 |
| §62.4.2 | §62.20・§62.21 |
| §62.4.3・§62.4.4 | §62.16・§62.18.1 |
| §62.4.5・§62.4.6 | §62.17 |
| §62.4.7 | §62.15.2・§62.7 |
| §62.4.8 | §62.18 |
| §62.4.9 | §62.22 |
| §62.4.10 | §62.11・§62.20 |
| §62.5 | §62.4・§62.5・§62.6 |
| §62.6 | §62.6 |
| §62.7 | §62.9 |
| §62.8 | §62.2・§62.3・§62.7・§62.24.7 |
| §62.9 | §62.14.8・§62.23・§62.24.9 |
| §62.13 | §62.6・§62.7・§62.13・§62.22 |
| §62.14 | §62.14・§62.19・§62.24(§62.14.10〜§62.14.12) |

単体試験は test-unit/hide-volume.yml(UT-6850〜UT-6899。§62.2〜§62.14)と test-unit/hide-volume-2.yml・hide-volume-3.yml(UT-7200〜UT-7249。§62.15〜§62.23 と、§62.2・§62.3 の足した分)に置き、塗り(§62.24)は UT-7250〜UT-7279(帯の区分は §62.24.11)に置く。hide-volume-2.yml の帯の区分:

| 帯 | 対象 | 試し方 |
|---|---|---|
| UT-7200〜UT-7209 | `hide-volume-session.ts` の状態と遷移(置く矩形の既定・入口 2 つ・モード・ショートカット・保存の条件と理由・既定の名前・`toSavedVolume`) | 純関数の値と遷移の表 |
| UT-7210〜UT-7219 | 形状編集の幾何(角・頂点・中点・削除と選び直し・自己交差・上限と下限・高さの 2 つの式と丸め・ポリゴン化の頂点の順) | 純関数の値と境界 |
| UT-7220〜UT-7227 | 移動・回転・再配置(`transformShape`・丸め・`nudgeMove`・`nudgeRotate`・局所の箱と基準点・選択面に合わせる・`hidePivotPlate`・`TransformGizmo.axes`) | 純関数と実物の `TransformGizmo` |
| UT-7228〜UT-7235 | 持ち手と層(`pickHideHandle` の順・`HideSessionInput` の押下・クリック・キー・取り消し・再配置の調停、`HideHandleLayer` の材質と深度) | 偽のカメラ・拾う口・サービスの口、WebGL なしの Scene |
| UT-7236〜UT-7241 | `HideVolumeService` のセッション(始める・置く・保存・キャンセル・始められない条件・`shapes` の除外・ホバー・`focusRow`・`focus`) | 偽の設定・帯・視点の口 |
| UT-7242〜UT-7246 | データと設定(`shape` の読み・`isHideRect`・`hideRectFrame`・高さの下限、`panels.hideVolume` の検証・読み直し・重ね、`resolveHideEmbedHeight`) | 値を直接渡す |
| UT-7247〜UT-7249 | 部品と口(操作パネル・窓・区画・メニューのテンプレートの `data-testid` と配線の原文、辞書の ja / en、試験の口の形) | 原文と辞書の照合、`parseHideVolumeProbe` |

### 62.13. プロジェクトエクスプローラーとの結合

- 機能設計 §62.13・§63.4・§63.5・§63.6。`project-ports.ts` の `ProjectPortDeps.hide` は `HideVolumeService` の `volumes`・`focus` だけを受ける。
- 候補(`candidates('hideVolume', shownOnly)`): `volumes()` の ID と名前。`shownOnly`(画面から拾う)は入っている立体だけ(ダイアログの画面から拾うのタブには出さない)。
- 名前(`nameOf('hideVolume', ref)`): `volumes()` の同じ ID の名前か null。既知の集合(`known`)は null のまま(参照切れを示さない)。
- 開く(`open('hideVolume', ref)`): 右パネルの `hideVolume` を出して `focus(ref)`。
- `ProjectActions.open` の種類は `RefItemKind` 全部。`CANDIDATE_KINDS` は `['poi', 'model3d', 'hideVolume', 'measure', 'volume']`(`PICK_KINDS` は替えない)。

### 62.14. 3D 表示の枠線の層(`hide-volume-layer.ts`)

機能設計 §62.14・§62.9。描き方の元は mmview2 の `pc-hide-volume-scene.ts`(`PcHideOutlineScene`: 底面・上面の多角形と縦の辺を `LineSegments2` で、手前と奥の 2 回描き)。保存した立体の色・太さ・線の種類は 2D フロアマップ(§62.9 の `MAP_HIDE_*`)に揃える。セッションのプレビューは移植元の水色の線、行のホバーは移植元のマゼンタにする。縞の塗りは同じ群の子の群に置く(§62.24)。ハンドル・高さのドラッグ中の水色の上面・基準面の板・ギズモはこの層に入れず、§62.19 の層に置く(深度の描き分けをせずいつも手前に描くので、材質と描く順が違う)。

#### 62.14.1. 責務の分割

| 置き場 | 持つもの |
|---|---|
| `view/hide-volume.ts`(純関数) | 描く項目の組み立て・線分の頂点配列・見た目・切り取りの平面・定数。three に触らない |
| `view/hide-volume-layer.ts`(`HideVolumeLayer`) | three のオブジェクトの作り直し・切り取りの平面と線の解像度の当て・試験の口の値・解放。three に触るのはこのファイルだけ |
| `app/viewport.ts` | 層の作成とシーンへの追加、`HideVolumeService` の signal からの更新の effect、描く前の切り取りと解像度の同期、`Pane3dHost.hideOutline`、試験の口の登録、解放 |
| `app/pane-3d.ts` | 副ペインの `only` に層の群を足し、描く間だけそのペインの切り取りと解像度を当てる |

層は `HideVolumeService` も `CloudView` も知らない。状態は `HideVolumeLayerState` で受けるだけにして、単体試験で WebGL なしの Scene の上に作れるようにする(test-unit.yml `meta.framework` の 6)。

#### 62.14.2. 状態と描く項目

- `HideVolumeLayerState`: `volumes`(一覧の `HideVolume` の列)・`selectedId`・`hoverId`・`session`(置いた後のセッションの `{ id: string | null, vertices, bottom, top }` か null。`id` は直している立体の ID、追加は null)。
- `hideOutlineItems(state)` → `HideOutlineItem[]`(`id`・`vertices`・`bottom`・`top`・`enabled`・`selected`・`hover`・`preview`):
  - 一覧の順に立体を並べる。`session.id` と同じ ID の立体は、その位置でセッションの形に置き換え、`preview` 真にする(選択・ホバーは見ない)。
  - 追加のセッション(`id` が null)は末尾に `preview` 真で足す。置く前は `session` が null なので描かない。
  - プレビューでない立体の `selected` は `id === selectedId`、`hover` は `id === hoverId`。
- `hideOutlineSegments(item, origin, part = 'all')` → 線分の端点の `Float32Array`(origin からの相対 m)。底面の閉じた多角形・上面の閉じた多角形・頂点ごとの縦の辺。`part` が `'bottom'` なら底面だけ、`'rest'` なら上面と縦の辺だけ(プレビューは太さが 2 つあるため)。`top > bottom` でなければ底面の多角形だけ。頂点が `HIDE_MAX_VERTICES` を超える分は捨てる(`packHideTable` と同じ)。
- 原点は描く項目の形に `hideOrigin` を当てた値(1 m に切り下げ)。群をその原点に置き、線分は相対の単精度で作る(`CropLayer`・`VolumeLayer` と同じ桁落ちの避け方。サイト座標を Float32 にそのまま入れない)。

#### 62.14.3. 見た目の定数(`hide-volume.ts`)

| 定数・関数 | 値 |
|---|---|
| `HIDE_OUTLINE_COLOR` | `0xe5534b`((229, 83, 75)。`MAP_HIDE_COLOR` と同じ色) |
| `HIDE_OUTLINE_HALO_COLOR` | `0xffffff` |
| `HIDE_OUTLINE_PX` | `on` 2・`off` 1.5・`selected` 3・`halo` 5(画面の CSS px) |
| `HIDE_OUTLINE_DASH_M` | `dash` 0.15・`gap` 0.1(現場の m) |
| `HIDE_OUTLINE_OCCLUDED_OPACITY` | 0.35 |
| `HIDE_OUTLINE_HOVER_COLOR` | `0xff00ff`(マゼンタ。mmview2 `PC_HIDE_VOLUME_HOVER_LINE_COLOR`) |
| `HIDE_PREVIEW_COLOR` | `0x00e5ff`(水色。mmview2 `PC_HIDE_VOLUME_LINE_COLOR`) |
| `HIDE_PREVIEW_PX` | `bottom` 3・`rest` 1.5 |
| `hideOutlineStyle(item)` | プレビューは色 `HIDE_PREVIEW_COLOR`・実線・縁なし。ほかは `widthPx`(選んでいれば 3、でなければ入切で 2 / 1.5)・`dashed`(`!enabled`)・`halo`(`selected`)・色(`hover` ならマゼンタ、でなければ赤) |

#### 62.14.4. 材質・描く順・深度

- 線は `LineSegmentsGeometry` + `LineMaterial` + `LineSegments2`(画面 px の太さ。`LineBasicMaterial` は WebGL で 1 px に固定されるので使わない)。項目ごとに geometry を 1 つ(プレビューは底面と残りの 2 つ)作り、次の 2 段 × (縁 → 線)のオブジェクトで共有する。
  - 手前の段: `depthTest` 真・`depthFunc` `LessEqualDepth`・不透明度 1。
  - 奥の段: `depthTest` 真・`depthFunc` `GreaterDepth`・不透明度 `HIDE_OUTLINE_OCCLUDED_OPACITY`。比較が排他なので 1 画素に出るのはどちらか一方。
  - どちらも `depthWrite` 偽・`transparent` 真(透過の列で描く)。縁は白の実線、線は赤で `dashed` なら `dashSize`・`gapSize` を `HIDE_OUTLINE_DASH_M`、`computeLineDistances` を呼ぶ。
- 点群の深度はエッジの強調の段が描画先へ書く(`cloud-edl.ts`)ので、後に重ねる線はそれと比べられる。パノラマの表示では深度の球の深度と比べる。
- 描く順: 全オブジェクトの `renderOrder` を `FRAME_RENDER_ORDER`(model3d-layer.ts。バウンディングボックス・選択の枠と同じ段)にし、群の `renderOrder` は 0 のままにする。three の透過の列の並べ替えは群の順 → `renderOrder` → 奥行き → 作った順なので、透過のモデル(0 の段)の後に描かれ、群の順を持つ平面図の重ね(`VolumeLayer`)・クロップの箱(群の順 20)と、`OVERLAY_RENDER_ORDER` のギズモ・座標軸、`COLLISION_RENDER_ORDER` の接触点はこの後になる。オブジェクトは全部群の原点に置くので奥行きが等しく、作った順(一覧の順、項目の中は縁 → 線)で後ろの行が上に出る。
- `applyOverlayDrawOrder` は使わない(深度の判定を切るため。奥の段を描き分けられない)。

#### 62.14.5. 切り取り(クロップの箱と階の切り取り)

- `hideClipPlanes(box, depth)` → three の `Plane` の形の `[nx, ny, nz, constant]` の列(n · p + constant ≥ 0 を残す)。箱があれば `cropAxes` の 3 軸 u と半分の寸法 h から (u, h − u · c) と (−u, h + u · c) の 6 枚、奥行きのスラブ `depth`(`DepthSlab`。範囲の奥行き。§10.15.4)があれば `depthClipPlanes` の 2 枚。POI の印の `#shownAt`(`SiteViewController`)と同じ範囲を残す。
- 層は 1 つの `Plane` の配列を全材質の `clippingPlanes` に共有させ、`setView` / `pushView` で中身だけを書き換える(材質を作り直さない。枚数が変わったときのシェーダの作り直しは three が行う)。`view-engine.ts` は `renderer.localClippingEnabled` を真にする(`clippingPlanes` を持たない材質には効かない)。
- 線分を CPU で切る案は捨てた: 副ペインは own の箱で別の範囲を描くので、ペインごとに geometry を作り直すことになる。

#### 62.14.6. `HideVolumeLayer` の口

| 口 | 中身 |
|---|---|
| `group` | 名前 `sv-hide-volume-outline` の `Group`。項目が無ければ `visible` 偽。塗りの子の群を持つ(§62.24.5) |
| `update(state)` | `hideOutlineItems` と原点と塗る範囲から作る鍵が前と同じなら何もしない。違えば枠線を解放して作り直し、塗りは項目ごとに使い回す(§62.24.5)。null は空と同じ |
| `setView(planes, width, height)` | プライマリの切り取りと線の解像度(CSS px)。値が前と同じなら材質に触らない |
| `pushView(planes, width, height)`・`popView()` | 副ペインを描く間だけ差し替え、戻す(`CloudView.pushCrop` と同じ形) |
| `probe()` | 試験の口の `outlines`(§62.14.8)。塗りの口 `probeFill()` と `setTopFill(on)` は §62.24.6・§62.24.9 |
| `dispose()` | geometry と材質を解放し、群をシーンから外す |

- ピックに掛けない: 全オブジェクトの `raycast` を空にし、`frustumCulled` を偽にする。点を拾う側(`cloudPickable`)は点群のノードだけを見、印の ID の段(`pickMarks`)は群でない対象を `keep` で落とすので、層を拾う源にも 3D モデルの選択(model3d の当たり)にも登録しない。3D 表示で線を押しても立体は選ばない。
- 3D モデルの層(`Model3dLayer`)の群の外に置き、簡易物理の占有の索引・遠平面(`farPlane`)・「全体を表示」の範囲(サイトの箱)には入れない。

#### 62.14.7. 更新の契機(`viewport.ts`)

- effect: `controller()`・`hide.volumes()`・`hide.selectedId()`・`hide.hoverId()`・`hide.session()`・設定の `panels.hideVolume.fill` を読み、untracked で `update(c === null ? null : state)` と `requestRender()`。足す・消す・保存・入切・すべての入切・選択・ホバー・2D フロアマップのドラッグ(途中の `mapMove(…, false)` と取り消しの `mapCancel` も `volumes` を替える)・セッションの形の変化(ドラッグの途中を含む)は全部この signal を通る。サイト・インスタンスの切り替えは `follow` が一覧を置き換えてセッションを捨てるので、前のサイトの線は残らない。
- 描く前の同期: `#start` で `engine.beforeEachRender` に、`setView(hideClipPlanes(c.view.crop, c.view.depth), engine.width, engine.height)` を登録する。奥行きのスラブは `CloudView` が持ち signal でないこと、クロップとスラブを替える操作は必ず描き直しを頼むことから、effect でなく描く直前に読む。大きさの変化も同じ所で拾う。
- 層は field で作り、`#start` で `engine.scene.add(group)`。`ngOnDestroy` で同期の登録を外して `dispose()`。
- 副ペイン(`pane-3d.ts`): `Pane3dHost.hideOutline()`(層か null)を足す。`prepare` は点群・パノラマのどちらの分岐でも群を `only` に足し、`before(scale)` でペインのクロップを当てた後に `pushView(hideClipPlanes(c.view.crop, c.view.depth), f.width × scale, f.height × scale)`、`after` で `popView()`。

#### 62.14.8. 試験の口

- `HideVolumeProbe`(`shared/test-probe.ts`): `outlines` の列。プレビューでない項目ごとに `id`・`segments`(線分の数)・`points`(底面の多角形の頂点、続いて上面の多角形の頂点のサイト座標 `[x, y, z]`。上面を描かないときは底面だけ)・`color`(`HIDE_OUTLINE_COLOR` か `HIDE_OUTLINE_HOVER_COLOR`)・`widthPx`・`dashed`・`halo`。並びは描く順。`preview` はプレビューの `{ id, segments, points, color, widthPx: { bottom, rest } }` か null。セッションの口は §62.23。
- 口は `HideVolumeRendererProbe.hideVolume()`(層が無ければ null)、式は `RENDERER_HIDE_VOLUME_EXPRESSION`、確かめは `parseHideVolumeProbe`(形が合わない・未知のキーは null)。`viewport.ts` の `installRendererProbe` の並びに足し、main の `test-hooks.ts` は部材の重ねの口(`bimLayer`)と同じ形で読む。
- 2D フロアマップの口 F: `FloorMapDrawn.hides`(と `FloorMapProbe` の `drawn.hides`)に、描いた立体ごとの `{ id, points(画面の px の [x, y] の列), enabled, selected }` を描く順に入れる。`floor-map.ts` が `setLayout` へ渡す `layoutMapHide` の結果から作る(セッションで直している立体は含まない)。描かないときは空の列。

#### 62.14.9. 境界と既知の制約

- 立体が 0 個(項目が無い)なら群を隠し、オブジェクトを持たない。
- 線の解像度は描く先の CSS px で当てるので、副ペインを縮めて描く(`scale` < 1)ときも太さは画面上で一定になる。
- 点線の刻みは現場の長さなので、遠くの立体では細かく、近くでは粗く見える(移植元と同じ)。
- パノラマの表示では 3D 表示の入力が止まる(§20.3)ので、枠線・プレビュー・ハンドルは描くが、ハンドル・ギズモ・再配置は受けない。パノラマの表示で受けるのはメニューと置く前のクリックだけ(§62.18)。
