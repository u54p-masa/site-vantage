<!-- detailed-design.md のパーツ(§62 スペースクリア)。節番号(§)は通し番号。目次: ../detailed-design.md -->

## 62. スペースクリア(立体の中の点群を描かない)

機能設計は functional-design.md §62。移植元は mmview2 の pointcloud-hide-volume(詳細設計 §3.3 のシェーダへの差し込みと形の表、§4.2 の幾何)。判定の式・形の表の詰め方・上限は移植元と同じにし、差し込み(IVION の素材への `onBeforeCompile`)は自前の材質の原文に置き換える。

### 62.1. ファイル構成

| ファイル | 区分 | 中身 |
|---|---|---|
| `src/shared/hide-volume.ts` | 新規 | 立体・保存の行・書き込みの操作の型、検証、行の列へ操作を当てる純関数(§62.2) |
| `src/shared/bridge-api.ts` | 変更 | `Settings.hideVolumes`・`SettingsPatch.hideVolume`・既定値・`parseSettingsPatch` の受け(§62.3) |
| `src/main/settings-store.ts` | 変更 | 読み・当て・インスタンスの削除での除き(§62.3) |
| `src/main/ipc.ts` | 変更 | `hideVolume` のインスタンスが登録済みかの確かめ(§62.3) |
| `src/renderer/services/settings.service.ts` | 変更 | 写しへの当て(§62.3) |
| `src/renderer/view/hide-volume.ts` | 新規 | 上限、形の表の原点と詰め方、テクスチャ、ノードの行列、内外の判定、平面図の重ねの配列、寄せる球の純関数(§62.4)。3D の枠線の描く項目・線分・見た目の純関数と定数(§62.14) |
| `src/renderer/view/hide-volume-layer.ts` | 新規 | 3D 表示の枠線の層 `HideVolumeLayer`(three に触るのはこれだけ。§62.14) |
| `src/renderer/view/pick-hidden.ts` | 変更 | 描かない点の条件に立体の中を足す(`DrawState.volumes`・`isPointHiddenFixed`。§62.6、§12.12.3) |
| `src/renderer/view/pick.ts` | 変更 | `cloudPickable` が `CloudView.hideShapes` を描画の状態に入れて渡す(§62.6) |
| `src/renderer/view/cloud-material.ts` | 変更 | 共有の `uHideCount`・`uHideTable`、ノードの `uHideMatrix`、頂点シェーダの判定(§62.5) |
| `src/renderer/view/cloud-view.ts` | 変更 | `setHideShapes`・`hideShapes`・`hiddenAt`(`isPointHiddenFixed` を当てる)、ノードの行列の書き込み(§62.6) |
| `src/renderer/view/site-view-controller.ts` | 変更 | 計測の `accept` に `hiddenAt` を足す 1 行だけ(断面の走査のため。§62.6) |
| `src/renderer/services/project-ports.ts` | 変更 | 領域削除の候補・名前・開く(§62.13、§63.6) |
| `src/renderer/view/map-hide-volume.ts` | 新規 | 2D フロアマップへの写し・当たり・平行移動の純関数と描く関数、押す・動かす・離す・取り消す・クリックを受ける `MapHideInput`(§62.9) |
| `src/renderer/services/hide-volume.service.ts` | 新規 | 一覧・入切・下書き(描く・直す)・保存・2D フロアマップの移動(§62.7) |
| `src/renderer/app.config.ts` | 変更 | `HideVolumeService` の提供と、サイトの追従・体積の計測との排他の effect(§62.7) |
| `src/renderer/app/hide-volume-panel.ts` | 新規(2026-11-07。それまでの断面の区画の小区画 `hide-volume-section.ts` を置き換えた) | 右パネルの区画「スペースクリア」の部品(§62.10) |
| `src/renderer/app/hide-volume-ui.ts` | 新規(2026-11-07) | 区画の絵柄・並べ替え・絞り込み・チェックの純関数と表(§62.10) |
| `src/renderer/app/right-panel.ts`・`right-toolbar-layout.ts`・`src/shared/right-sections.ts` | 変更(2026-11-07) | 区画 `hideVolume` の置き場・絵柄・名前(§62.10、§22.2・§22.3) |
| `src/renderer/app/viewport.ts` | 変更 | 立体を 3D 表示へ渡す effect、2 つ目の `PlanInput`、平面図の重ね、平面図の間の向きと固定のボタンの無効(§62.8)。枠線の層の作成・シーンへの追加・更新の effect・線の解像度・解放と、`Pane3dHost.hideOutline`(§62.14) |
| `src/renderer/app/pane-3d.ts` | 変更 | `Pane3dHost.hideOutline` の群を副ペインの `only` に足し、描く間だけそのペインの切り取りと線の解像度を当てる(§62.14) |
| `src/renderer/app/floor-map.ts` | 変更 | 描く・押す・動かす・離す・取り消すの配線だけ(§62.9)。描いた立体の多角形を `drawn.hides` に入れる(§62.14) |
| `src/renderer/services/floor-map.service.ts` | 変更 | `FloorMapDrawn.hides`(§62.14) |
| `src/renderer/view/view-engine.ts` | 変更 | `renderer.localClippingEnabled` を真にする(§62.14) |
| `src/shared/test-probe.ts` | 変更 | `HideVolumeRendererProbe`・`HideVolumeProbe`・`RENDERER_HIDE_VOLUME_EXPRESSION`・`parseHideVolumeProbe`、`FloorMapProbe` の `drawn.hides`(§62.14) |
| `src/main/test-hooks.ts` | 変更 | `hideVolume()` の読み取り(部材の重ねの口と同じ形。§62.14) |
| `src/renderer/i18n/{ja,en}.json` | 変更 | 名前空間 `hideVolume`(§62.11) |

### 62.2. データ(`src/shared/hide-volume.ts`)

| 型・関数 | 中身 |
|---|---|
| `HideVolume` | `id`(1〜64 文字の文字列)・`name`(前後の空白を除いて 1〜100 文字のコードポイント)・`vertices`(3〜64 個の有限の `[x, y]`)・`bottom`・`top`(有限で `top > bottom`)・`enabled`(真偽値) |
| `HideVolumeRow` | `instanceId`・`siteId`・`volumes`(1〜64 個の `HideVolume`。ID は重ならない) |
| `HideVolumePatch` | `instanceId`・`siteId`・`volumes`(0〜64 個。空はその組の行を消す) |
| `HIDE_VOLUME_LIMITS` | `maxVolumes: 64`・`minVertices: 3`・`maxVertices: 64`・`maxName: 100`・`maxId: 64` |
| `parseHideVolume(v)` | 形と範囲が合えば `HideVolume`、合わなければ null。知らないキーは拒む。名前は前後の空白を除いた値にする |
| `parseHideVolumePatch(v)` | settings:update の `hideVolume`。どれか 1 つでも立体が合わない・ID が重なる・上限を超えるなら null |
| `applyHideVolumePatch(rows, patch)` | 同じ組の行を除き、空でなければ末尾へ足す(site-rows.ts の `putSiteRow`・`removeSiteRow`。500 行の上限も同じ) |
| `readHideVolumeRows(v, instanceIds)` | 読んだ値を確かめる。行の中の合わない立体だけを捨て、残りが空の行は捨てる。他は `readSiteRows` の規則 |
| `findHideVolumes(rows, instanceId, siteId)` | その組の立体の列(無ければ空の列) |
| `isHideVolumeName(name)` | 前後の空白を除いて 1〜100 文字か(画面の保存の可否に使う) |

### 62.3. 設定の保存

- `Settings.hideVolumes: readonly HideVolumeRow[]`(既定 `[]`)と `SettingsPatch.hideVolume?: HideVolumePatch` を足す。`parseSettingsPatch` の既知のキーに `hideVolume` を足し、`parseHideVolumePatch` が null なら全体を拒む。
- `settings-store.ts`: 読みで `readHideVolumeRows(o['hideVolumes'], instanceIds)`、更新で `applyHideVolumePatch`、インスタンスの削除で `filterSiteRows` を当てる(クロップの `crops` と同じ箇所に並べる)。
- `ipc.ts`: `patch.hideVolume` のインスタンスが登録済みでなければ `badArgument`(クロップと同じ)。
- `settings.service.ts`: 写しへ `applyHideVolumePatch` を当てる(main と同じ関数)。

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
| `defaultRect(view)` | 平面図の中心を中心に、辺 = 表示の高さ ÷ 4(0.1 m に丸め、1 m 以上)の、反時計回りの 4 頂点 |
| `nextHideName(names, format)` | 前後の空白を除いた名前のどれとも一致しない `format(N)` の最小の正の整数 N |
| `hideVolumeSphere(v)` | 視点を寄せる球: 中心は頂点の x・y の外接矩形の中心と (bottom + top) ÷ 2、半径は外接箱(矩形 × 高さ)の対角の半分(0.1 m 以上) |
| `hideDraftOverlay(editor, origin, planZ)` | 平面図の重ね(`VolumeLayer.setPolygon` の引数)の配列: 頂点の位置(高さはどれも planZ)・頂点の状態(選んだ頂点は selected)・閉じていれば辺の中点 |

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
| `draft` | 描いている・直している下書き `{ id: string \| null(新規は null), name, editor: EditorState, bottom, top }` か null |
| `rejected`・`dragInvalid` | 最後の拒否の理由(`PolygonIssue`)と、ドラッグの間の仮の形が受け付けられないか |
| `editing` | `draft() !== null` |
| `canStart` | サイトを開いていて、サイトの箱があり、下書きが無く、体積の計測の間でない |
| `canSave` | 下書きが閉じていて、`isHideVolumeName`、`top > bottom` |
| `allEnabled` | 立体が 1 つ以上あって全部が入っている |
| `shapes` | 入っている立体のうち下書きで直している ID でないものを、一覧の順に上限まで(`HideShape` の列) |

| 操作 | 中身 |
|---|---|
| `follow(key)` | 組が変わったときだけ、下書きを捨てて平面図を終え(`endMeasure`)、`findHideVolumes` で一覧を置き換え、選択を外す |
| `startPolygon()`・`startRect()` | `canStart` でなければ何もしない。`beginMeasure` で平面図へ入り、名前の既定(`nextHideName`)と高さの既定(サイトの箱の底・上)で下書きを作る。矩形は `defaultRect(planView)` を閉じた形で置く |
| `startEdit(id)` | `canStart` でなければ何もしない。その立体の形・名前・高さを閉じた形の下書きにし、平面図へ入る |
| `add`・`close`・`select`・`dragMove`・`dragEnd`・`removeVertex`・`key` | `polygon-editor.ts` の関数を当てる(体積の計測の `VolumeService` と同じ流れ)。`add` と辺の中点のドラッグは、頂点が 64 個に達していれば `tooMany` で拒む |
| `setName`・`setBottom`・`setTop` | 下書きの値を替える(数値は有限のときだけ) |
| `save()` | `canSave` でなければ何もしない。新規は `crypto.randomUUID()` の ID・入りで末尾に足し、編集は同じ ID の行を置き換える(入切は前のまま)。保存して下書きを捨て、`endMeasure` |
| `cancel(keepView = false)` | 下書きを捨て、`endMeasure`(保存しない)。keepView が真なら平面図を終えない(体積の計測が平面図を引き継いだとき) |
| `toggle(id, on)`・`setAll(on)` | 入切を替えて保存する |
| `setEnabled(ids, on)` | ids の立体の入切をまとめて on にして保存する。変わる立体が無ければ保存しない(右パネルの「選択した除去を ON / OFF」) |
| `removeMany(ids)` | ids のうち一覧にある立体が無い・下書きの間は偽で何もしない。確認(`confirmRemoveMany(件数)`)が真なら(確認の間に下書きが始まっていなければ)除いて保存し、選んでいた立体が消えたら選択を外して真 |
| `remove(id)` | 確認(`ConfirmRequests.ask`)の後に除いて保存する。選んでいればはずす |
| `selectVolume(id)` | 選ぶ(null で外す) |
| `mapMove(base, dx, dy, done)` | 押した時の立体 base の頂点を (dx, dy) だけ動かした立体で一覧を置き換え、done のときだけ保存する。下書きの間は何もしない |
| `mapCancel(base)` | 押した時の立体へ戻す(保存しない) |

- 保存は `settings.patch({ hideVolume: { instanceId, siteId, volumes } })`。結果が偽なら帯 `app:hideVolume` に `hideVolumeSaveFailed` を出し、真なら消す。
- 視点の口 `HideVolumeViewPort` は `beginMeasure`・`endMeasure`・`planView` だけ(`SiteViewController` のもの)。
- `app.config.ts`: クロップと同じ形で、選択中のインスタンスとサイトの組を `follow` へ渡す effect と、`VolumeService.measuring()` が真になったら `cancel(true)` を呼ぶ effect を置く。体積の計測の間かは `busy` の口(`() => volume.measuring()`)で受ける。
- `created`: 新しく保存した立体の `{ id, name, seq }` か null の signal(計測・体積の `created` と同じ形。`seq` は保存のたびに 1 増やす)。`save()` の新規のときだけ置き、直しの保存では置かない。`app.config.ts` の `ProjectService` の effect が `notifyCreated('hideVolume', id, name)` へ渡す(§62.13)。
- `focus(id, enable = true)`: その立体が無ければ何もしない。選び(`selectedId`)、enable が真で切っていれば入りにして保存し(`toggle`)、下書きが無ければ視点の口の `fitSphere` で `hideVolumeSphere` の球へ寄せる。下書きの間は選ぶだけ(編集を始めない・平面図を崩さない)。
- 右パネルの行のダブルクリックは `focus(id, false)`(入切を変えない。§62.10)。
- 確認の口: `confirmRemove(name)`(1 件)と `confirmRemoveMany(count)`(まとめて。`app.config.ts` が `ConfirmRequests.ask` に題 `hideVolume.dialog.deleteTitle`・本文 `hideVolume.dialog.bulkDeleteMessage`・確定 `hideVolume.dialog.deleteConfirm` で渡す)。
- 視点の口 `HideVolumeViewPort` に任意の `fitSphere(center, radius)` を足す(`SiteViewController.fitSphere`。`viewport.ts` の `hide.attachView(controller)` はそのまま)。

### 62.8. 3D 表示の配線(`viewport.ts`)

- effect: `hide.shapes()` を `controller.view.setHideShapes` へ渡し、`engine.requestRender()` を呼ぶ。
- `#start` で 2 つ目の `PlanInput` を、`active: () => controller.planOn && controller.inputEnabled && hide.editing()` と `HideVolumeService` の操作で作り、`attach` する(体積の計測の `PlanInput` と同時に入ることは無い)。`hide.attachView(controller)`。
- 平面図の重ね: 2 つ目の `VolumeLayer` を作り、その group を Scene に置いたままにする。effect で `hideDraftOverlay` の配列を `setPolygon` へ渡し、下書きが無ければ `setPolygon(null, …)` で消す。原点は下書きの最初の頂点とサイトの箱の底、planZ はサイトの箱の上 − 原点の高さ。
- 平面図の間(`hide.editing()`)は、向きのボタンとビューの固定のボタンを押せなくする(体積の計測の平面図の間と同じ条件に足す)。

### 62.9. 2D フロアマップ(`map-hide-volume.ts`・`floor-map.ts`)

| 関数 | 中身 |
|---|---|
| `layoutMapHide(volumes, toScreen, skipId)` | 立体ごとの `{ id, points, enabled }`(画面の px)。skipId(直している立体)は除く |
| `pickMapHide(layout, x, y)` | 内側に (x, y) がある立体のうち後ろのものの ID か null |
| `translateVolume(v, dx, dy)` | 頂点を (dx, dy) 動かした立体(高さ・名前・入切は同じ) |
| `drawMapHide(ctx, layout, selectedId)` | §62.7(機能設計)の色・線・塗りで描く |
| 定数 | `MAP_HIDE_COLOR`(229, 83, 75)・`MAP_HIDE_FILL_OPACITY` 0.15・線 2 / 1.5 / 3 px・点線 [6, 4] |

- `MapHideInput`(口は `HideVolumeService` の `volumes`・`selectedId`・`editing`・`selectVolume`・`mapMove`・`mapCancel`): `setLayout` で最後に描いた置き方を受ける。`down(x, y, from)` は、直している間でなく、選んだ立体の内側なら押した時の立体・サイト座標・px を控えて真。`move(x, y, to)` はクリックの判定の距離を超えてから `mapMove(base, dx, dy, false)`。`up()` は動いていれば `mapMove(…, true)` で `'moved'`、動いていなければ `'click'`。`cancel()` は動いていれば `mapCancel(base)`。`click(x, y)` は、選んでいない立体の内側なら `selectVolume` して真(印の操作をしない)、選んだ立体の内側は偽、外は選択を外して偽。
- `floor-map.ts`(配線だけ): 描く effect の読みに `hide.volumes()`・`hide.selectedId()`・`hide.draft()` を足し、クロップの線と塗りの後に `layoutMapHide` を `setLayout` へ渡して `drawMapHide` を呼ぶ。押下はクロップの当たりの後に `down`、動きはクロップのドラッグの後に `move`、離すと `up` が `'click'` なら立体の判定を飛ばした今までどおりのクリック、クリックの先頭で `click`、Escape と入力の取り消しで `cancel`。

### 62.10. 区画(`hide-volume-panel.ts`・`hide-volume-ui.ts`)

- `sv-hide-volume-panel` を `RightPanel` の区画 `hideVolume` の `<div class="section fill">` に `class="grow"` で置く(POIツールと同じ置き方。§22.5)。中身と `data-testid` は機能設計 §62.3 の表。構成と class は mmview2 の `pc-hide-volume-panel.html` と同じにし、CSS の値は `pc-hide-volume-panel.scss`・共有の `right-panel/poi-list-panel.scss`・操作パネルの中身の `pc-hide-volume-op-body.scss`(`.menu-root`・`.guide`・`.field`・`.name-field`・`.problem`・`.hint`・`.notice`・`.save-row`・`.save-btn`)と埋め込みの見出し `panel-embed-split.ts` の `.embed-header` の値を部品の `styles` に写す。見出しの絞り込み欄は 3D モデルの区画(§14.14.5)と同じ値(mmview2 の `app.html` の `.right-panel-header`)。
- 部品が持つ状態は 3 つだけ: 名前の絞り込みの文字列 `query`、並べ替え `sort`(`TitleSort`。3D モデルの区画と同じ `NEXT_TITLE_SORT` で送る)、チェックした ID の集合 `checked`。一覧・入切・下書き・選択は `HideVolumeService` を読む。
- 見せる行は `visibleHideVolumes(volumes, query, sort)`、チェックの数え方は `checkedHideIds(volumes, checked)`(一覧に無い ID は数えない)。すべて選択は見せている行の ID を `checked` に足し、すべて解除は空にする。
- まとめての除去の ON / OFF は `setEnabled(checkedIds, on)`、まとめての削除は `removeMany(checkedIds)` で、真が返ったら消えた ID のチェックを外す。行の除去の入切は `toggle(id, !enabled)`、行の編集は `startEdit(id)`、行のダブルクリックは発生元が `button, input, select, textarea` とその内側でなければ `focus(id, false)`(mmview2 の `isPcHideRowDblclickIgnored` と同じ基準)。
- 押せないボタンは `aria-disabled` で描き、クリックのハンドラの先頭で捨てる(追加・多角形・編集は `canStart`、保存は `canSave`、まとめての操作はチェックが無いとき、削除は加えて `editing` のとき、行の除去の入切は直している行のとき)。
- 作成・編集の欄の数値の欄は `type="number"`・`step="0.01"` で、`input` のたびに `setBottom`・`setTop` を呼ぶ。頂点の数は `hideVolume.vertices` の文言で出す。拒否の理由は体積の計測の文言(`volume.reject.intersect`・`volume.reject.tooClose`・`volume.reject.tooSmall`)を使い回し、頂点の上限だけ `hideVolume.tooMany`(64)を使う。閉じるとキャンセルは `cancel()`。
- 絵柄(`HIDE_VOLUME_ICONS`): mmview2 の図形データ(`pc-hide-volume-icons.ts` の除去 ON / OFF と五角形、`right-panel/list-command-icons.ts` の全選択・選択解除・並べ替え・ごみ箱・追加・編集)を 24 × 24 の path の d の列に写し、`<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">` に描く(mmview2 のテンプレートと同じ枠と線)。円は `circlePath`、角丸の四角は `rectPath`(§14.14.3)で path にする。
- 右ツールバーの絵柄 `RIGHT_SECTION_ICONS.hideVolume` は、mmview2 の右ツールの絵(`pointcloud-hide-volume.gate.ts` の `rightTools` の `icon`。点の入った箱に斜線)の座標を 2/3 にして 16 × 16 の 1 本の path にする(§22.3 の描き方)。

### 62.11. 辞書

名前空間 `hideVolume`(ja / en): `vertices`・`defaultName`・`guideDraw`・`guideEdit`・`bottom`・`top`・`deleteConfirmTitle`・`deleteConfirmBody`・`deleteConfirmOk`・`heightInvalid`・`tooMany`・`unit`、`hideVolume.panel.nameFilterPlaceholder`・`hideVolume.panel.empty`・`hideVolume.panel.noMatch`、`hideVolume.command.selectAll`・`hideVolume.command.clearSelection`・`hideVolume.command.sortDefault`・`hideVolume.command.sortAsc`・`hideVolume.command.sortDesc`・`hideVolume.command.hideSelected`・`hideVolume.command.unhideSelected`・`hideVolume.command.deleteSelected`・`hideVolume.command.add`・`hideVolume.command.addPolygon`、`hideVolume.row.select`・`hideVolume.row.hideOn`・`hideVolume.row.hideOff`・`hideVolume.row.edit`・`hideVolume.row.editing`、`hideVolume.editor.titleCreate`・`hideVolume.editor.titleEdit`・`hideVolume.editor.nameLabel`・`hideVolume.editor.cancel`・`hideVolume.editor.save`、`hideVolume.dialog.deleteTitle`・`hideVolume.dialog.deleteConfirm`・`hideVolume.dialog.bulkDeleteMessage`。右ツールバーの区画の名前 `rightToolbar.section.hideVolume`。帯の `notice.hideVolumeSaveFailed`。

- mmview2 の辞書(`pc-hide-volume/i18n/{ja,en}.json`)に同じものがある文言(`panel.*`・`command.*`(`addPolygon` を除く)・`row.*`・`editor.*`・`dialog.*`・`defaultName`、区画の名前は `rightTool.pcHideVolume`)は値をそのまま写す(`{{x}}` は `{x}`)。en の題は mmview2 と同じ「Clear Space」にそろえた。
- 2026-11-07 に断面の区画の小区画の文言(`title`・`titleTitle`・`all`・`allTitle`・`newPolygon`・`newPolygonTitle`・`newRect`・`newRectTitle`・`empty`・`toggleTitle`・`edit`・`editTitle`・`delete`・`deleteTitle`・`name`・`save`・`cancel`)を除いた。

### 62.12. 対応関係

| 機能設計 | 詳細設計 |
|---|---|
| §62.3 | §62.7・§62.10 |
| §62.4 | §62.4・§62.7・§62.8 |
| §62.5 | §62.4・§62.5・§62.6 |
| §62.6 | §62.6 |
| §62.7 | §62.9 |
| §62.8 | §62.2・§62.3・§62.7 |
| §62.13 | §62.6・§62.7・§62.13 |
| §62.9 | §62.14(試験の口) |
| §62.14 | §62.14(単体試験は test-unit/hide-volume.yml の UT-6869〜) |

### 62.13. プロジェクトエクスプローラーとの結合

- 機能設計 §62.13・§63.4・§63.5・§63.6。`project-ports.ts` の `ProjectPortDeps.hide` は `HideVolumeService` の `volumes`・`focus` だけを受ける。
- 候補(`candidates('hideVolume', shownOnly)`): `volumes()` の ID と名前。`shownOnly`(画面から拾う)は入っている立体だけ(ダイアログの画面から拾うのタブには出さない)。
- 名前(`nameOf('hideVolume', ref)`): `volumes()` の同じ ID の名前か null。既知の集合(`known`)は null のまま(参照切れを示さない)。
- 開く(`open('hideVolume', ref)`): 右パネルの `hideVolume` を出して `focus(ref)`(2026-11-07 までは `clip`)。
- `ProjectService.open` の領域削除の分岐(未対応の帯を出していた)を除き、`ProjectActions.open` の種類を `RefItemKind` 全部にする。未対応の帯の文言は辞書から消す。
- `CANDIDATE_KINDS` を `['poi', 'model3d', 'hideVolume', 'measure', 'volume']` にする(`PICK_KINDS` は替えない)。

### 62.14. 3D 表示の枠線の層(`hide-volume-layer.ts`)

機能設計 §62.14・§62.9。描き方の元は mmview2 の `pc-hide-volume-scene.ts`(`PcHideOutlineScene`: 底面・上面の多角形と縦の辺を `LineSegments2` で、手前と奥の 2 回描き)。色・太さ・線の種類は 2D フロアマップ(§62.9 の `MAP_HIDE_*`)に揃え、移植元の水色・ホバー・縞の塗りは持たない。

#### 62.14.1. 責務の分割

| 置き場 | 持つもの |
|---|---|
| `view/hide-volume.ts`(純関数) | 描く項目の組み立て・線分の頂点配列・見た目・切り取りの平面・定数。three に触らない |
| `view/hide-volume-layer.ts`(`HideVolumeLayer`) | three のオブジェクトの作り直し・切り取りの平面と線の解像度の当て・試験の口の値・解放。three に触るのはこのファイルだけ |
| `app/viewport.ts` | 層の作成とシーンへの追加、`HideVolumeService` の signal からの更新の effect、描く前の切り取りと解像度の同期、`Pane3dHost.hideOutline`、試験の口の登録、解放 |
| `app/pane-3d.ts` | 副ペインの `only` に層の群を足し、描く間だけそのペインの切り取りと解像度を当てる |

層は `HideVolumeService` も `CloudView` も知らない。状態は `HideVolumeLayerState` で受けるだけにして、単体試験で WebGL なしの Scene の上に作れるようにする(test-unit.yml `meta.framework` の 6)。

#### 62.14.2. 状態と描く項目

- `HideVolumeLayerState`: `volumes`(一覧の `HideVolume` の列)・`selectedId`・`draft`(`{ id: string | null, vertices, closed, bottom, top }` か null。`HideVolumeService.draft` の `editor.vertices`・`editor.closed` と高さ)。
- `hideOutlineItems(state)` → `HideOutlineItem[]`(`id`・`vertices`・`bottom`・`top`・`enabled`・`selected`):
  - 一覧の順に立体を並べる。`draft.id` と同じ ID の立体は、その位置で下書きの形に置き換える(`enabled` 真・`selected` 真。実線にするため)。
  - 新しい下書き(`id` が null)は末尾に足す。下書きは `closed` が偽か頂点が 3 個未満なら描かない(既存の立体を直している途中でも、その立体を描かない)。
  - 下書きでない立体の `selected` は `id === selectedId`。
- `hideOutlineSegments(item, origin)` → 線分の端点の `Float32Array`(origin からの相対 m)。底面の閉じた多角形・上面の閉じた多角形・頂点ごとの縦の辺。`top > bottom` でなければ底面の多角形だけ。頂点が `HIDE_MAX_VERTICES` を超える分は捨てる(`packHideTable` と同じ)。
- 原点は描く項目の形に `hideOrigin` を当てた値(1 m に切り下げ)。群をその原点に置き、線分は相対の単精度で作る(`CropLayer`・`VolumeLayer` と同じ桁落ちの避け方。サイト座標を Float32 にそのまま入れない)。

#### 62.14.3. 見た目の定数(`hide-volume.ts`)

| 定数・関数 | 値 |
|---|---|
| `HIDE_OUTLINE_COLOR` | `0xe5534b`((229, 83, 75)。`MAP_HIDE_COLOR` と同じ色) |
| `HIDE_OUTLINE_HALO_COLOR` | `0xffffff` |
| `HIDE_OUTLINE_PX` | `on` 2・`off` 1.5・`selected` 3・`halo` 5(画面の CSS px) |
| `HIDE_OUTLINE_DASH_M` | `dash` 0.15・`gap` 0.1(現場の m) |
| `HIDE_OUTLINE_OCCLUDED_OPACITY` | 0.35 |
| `hideOutlineStyle(item)` | `widthPx`(選んでいれば 3、でなければ入切で 2 / 1.5)・`dashed`(`!enabled`)・`halo`(`selected`) |

#### 62.14.4. 材質・描く順・深度

- 線は `LineSegmentsGeometry` + `LineMaterial` + `LineSegments2`(画面 px の太さ。`LineBasicMaterial` は WebGL で 1 px に固定されるので使わない)。項目ごとに geometry を 1 つ作り、次の 2 段 × (縁 → 線)のオブジェクトで共有する。
  - 手前の段: `depthTest` 真・`depthFunc` `LessEqualDepth`・不透明度 1。
  - 奥の段: `depthTest` 真・`depthFunc` `GreaterDepth`・不透明度 `HIDE_OUTLINE_OCCLUDED_OPACITY`。比較が排他なので 1 画素に出るのはどちらか一方。
  - どちらも `depthWrite` 偽・`transparent` 真(透過の列で描く)。縁は白の実線、線は赤で `dashed` なら `dashSize`・`gapSize` を `HIDE_OUTLINE_DASH_M`、`computeLineDistances` を呼ぶ。
- 点群の深度はエッジの強調の段が描画先へ書く(`cloud-edl.ts`)ので、後に重ねる線はそれと比べられる。パノラマの表示では深度の球の深度と比べる。
- 描く順: 全オブジェクトの `renderOrder` を `FRAME_RENDER_ORDER`(model3d-layer.ts。バウンディングボックス・選択の枠と同じ段)にし、群の `renderOrder` は 0 のままにする。three の透過の列の並べ替えは群の順 → `renderOrder` → 奥行き → 作った順なので、透過のモデル(0 の段)の後に描かれ、群の順を持つ平面図の重ね(`VolumeLayer`)・クロップの箱(群の順 20)と、`OVERLAY_RENDER_ORDER` のギズモ・座標軸、`COLLISION_RENDER_ORDER` の接触点はこの後になる。オブジェクトは全部群の原点に置くので奥行きが等しく、作った順(一覧の順、項目の中は縁 → 線)で後ろの行が上に出る。
- `applyOverlayDrawOrder` は使わない(深度の判定を切るため。奥の段を描き分けられない)。

#### 62.14.5. 切り取り(クロップの箱と階の切り取り)

- `hideClipPlanes(box, ceiling)` → three の `Plane` の形の `[nx, ny, nz, constant]` の列(n · p + constant ≥ 0 を残す)。箱があれば `cropAxes` の 3 軸 u と半分の寸法 h から (u, h − u · c) と (−u, h + u · c) の 6 枚、`ceiling` があれば ((0, 0, −1), ceiling) の 1 枚。POI の印の `#shownAt`(`SiteViewController`)と同じ範囲を残す。
- 層は 1 つの `Plane` の配列を全材質の `clippingPlanes` に共有させ、`setView` / `pushView` で中身だけを書き換える(材質を作り直さない。枚数が変わったときのシェーダの作り直しは three が行う)。`view-engine.ts` は `renderer.localClippingEnabled` を真にする(`clippingPlanes` を持たない材質には効かない)。
- 線分を CPU で切る案は捨てた: 副ペインは own の箱で別の範囲を描くので、ペインごとに geometry を作り直すことになる。

#### 62.14.6. `HideVolumeLayer` の口

| 口 | 中身 |
|---|---|
| `group` | 名前 `sv-hide-volume-outline` の `Group`。項目が無ければ `visible` 偽 |
| `update(state)` | `hideOutlineItems` と原点から作る鍵が前と同じなら何もしない。違えば中身を解放して作り直す。null は空と同じ |
| `setView(planes, width, height)` | プライマリの切り取りと線の解像度(CSS px)。値が前と同じなら材質に触らない |
| `pushView(planes, width, height)`・`popView()` | 副ペインを描く間だけ差し替え、戻す(`CloudView.pushCrop` と同じ形) |
| `probe()` | 試験の口の `outlines`(§62.14.8) |
| `dispose()` | geometry と材質を解放し、群をシーンから外す |

- ピックに掛けない: 全オブジェクトの `raycast` を空にし、`frustumCulled` を偽にする。点を拾う側(`cloudPickable`)は点群のノードだけを見、印の ID の段(`pickMarks`)は群でない対象を `keep` で落とすので、層を拾う源にも 3D モデルの選択(model3d の当たり)にも登録しない。3D 表示で線を押しても立体は選ばない。
- 3D モデルの層(`Model3dLayer`)の群の外に置き、簡易物理の占有の索引・遠平面(`farPlane`)・「全体を表示」の範囲(サイトの箱)には入れない。

#### 62.14.7. 更新の契機(`viewport.ts`)

- effect: `controller()`・`hide.volumes()`・`hide.selectedId()`・`hide.draft()` を読み、untracked で `update(c === null ? null : state)` と `requestRender()`。足す・消す・保存・入切・すべての入切・選択・2D フロアマップのドラッグ(途中の `mapMove(…, false)` と取り消しの `mapCancel` も `volumes` を替える)・下書きの形と高さの変化は全部この signal を通る。サイト・インスタンスの切り替えは `follow` が一覧を置き換えて下書きを捨てるので、前のサイトの線は残らない。
- 描く前の同期: `#start` で `engine.beforeEachRender` に、`setView(hideClipPlanes(c.view.crop, c.view.ceiling), engine.width, engine.height)` を登録する。天井は `CloudView` が持ち signal でないこと、クロップと天井を替える操作は必ず描き直しを頼むことから、effect でなく描く直前に読む。大きさの変化も同じ所で拾う。
- 層は `#hideLayer` と同じく field で作り、`#start` で `engine.scene.add(group)`。`ngOnDestroy` で同期の登録を外して `dispose()`。
- 副ペイン(`pane-3d.ts`): `Pane3dHost.hideOutline()`(層か null)を足す。`prepare` は点群・パノラマのどちらの分岐でも群を `only` に足し、`before(scale)` でペインのクロップを当てた後に `pushView(hideClipPlanes(c.view.crop, c.view.ceiling), f.width × scale, f.height × scale)`、`after` で `popView()`。

#### 62.14.8. 試験の口

- `HideVolumeProbe`(`shared/test-probe.ts`): `outlines` の列。項目ごとに `id`(新しい下書きは null)・`segments`(線分の数)・`points`(底面の多角形の頂点、続いて上面の多角形の頂点のサイト座標 `[x, y, z]`。上面を描かないときは底面だけ)・`color`(`HIDE_OUTLINE_COLOR`)・`widthPx`・`dashed`・`halo`。並びは描く順。
- 口は `HideVolumeRendererProbe.hideVolume()`(層が無ければ null)、式は `RENDERER_HIDE_VOLUME_EXPRESSION`、確かめは `parseHideVolumeProbe`(形が合わない・未知のキーは null)。`viewport.ts` の `installRendererProbe` の並びに足し、main の `test-hooks.ts` は部材の重ねの口(`bimLayer`)と同じ形で読む。
- 2D フロアマップの口 F: `FloorMapDrawn.hides`(と `FloorMapProbe` の `drawn.hides`)に、描いた立体ごとの `{ id, points(画面の px の [x, y] の列), enabled, selected }` を描く順に入れる。`floor-map.ts` が `setLayout` へ渡す `layoutMapHide` の結果から作る(直している立体は含まない)。描かないときは空の列。

#### 62.14.9. 境界と既知の制約

- 立体が 0 個(項目が無い)なら群を隠し、オブジェクトを持たない。
- 線の解像度は描く先の CSS px で当てるので、副ペインを縮めて描く(`scale` < 1)ときも太さは画面上で一定になる。
- 点線の刻みは現場の長さなので、遠くの立体では細かく、近くでは粗く見える(移植元と同じ)。
