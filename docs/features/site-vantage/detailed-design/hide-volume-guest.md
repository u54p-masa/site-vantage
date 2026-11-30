<!-- detailed-design.md のパーツ(§62.28 スペースクリアの編集のセッションを、ほかの機能へ貸す)。節番号(§)は通し番号。§62.1〜§62.14 は hide-volume.md、§62.15〜§62.23 は hide-volume-session.md、§62.24 は hide-volume-fill.md、§62.25 は hide-volume-orientation.md、§62.26 は hide-volume-point-display.md、§62.27 は hide-volume-map.md。目次: ../detailed-design.md -->

### 62.28. 客のセッション

統合の手順 4a(docs/integration-step4-design.md §5.6)。マスク(詳細設計 §73)は、スペースクリアと同じ操作で角柱の立体を作って直す。編集の部品を写さず、`HideVolumeService` が持つ 1 つのセッションを「客」(`HideGuest`)として借りる。スペースクリアの動き・見た目・保存の形・試験の ID は変えない。

#### 62.28.1. 客の口(`services/hide-volume.service.ts`)

| 名前 | 中身 |
|---|---|
| `HideGuest.key` | 機能の名前(`'mask'`) |
| `HideGuest.section` | 操作パネルを埋め込む右の区画(`RightSectionId`) |
| `HideGuest.textKeys` | 機能ごとに替える文言の鍵(`Partial<Record<HideGuestText, string>>`。無いものはスペースクリアの鍵) |
| `HideGuest.attributes` | 属性編集のモードで、名前の欄の下に出す部品(Angular の `Type`。無ければ null) |
| `HideGuest.save(session)` | [保存]。真を返したらセッションを終える。偽なら終えない(知らせは客が出す) |
| `HideGuest.ended?()` | セッションが終わった(保存・キャンセル・サイトの切り替え) |
| `HideVolumeService.guest` | 客のセッションの持ち主(読むだけの signal。スペースクリアのセッションと、セッションが無いときは null) |
| `startGuest(guest, session)` | `canStart()` が偽なら何もせず偽。真なら `beforeStart()` を呼んで `session` と `guest` を入れ、真 |
| `textKey(name)` | 今のセッションの文言の鍵(客の鍵があればそれ、無ければ `HIDE_TEXT_KEYS`) |
| `viewShape(shape)` | その形を見る視点へ移す(§62.7 の視点の口。客が行のダブルクリックで使う) |

#### 62.28.2. 替える文言と差し込む部品

`HideGuestText` と `HIDE_TEXT_KEYS`(スペースクリアの鍵):

| 名前 | スペースクリアの鍵 | 使う所 |
|---|---|---|
| `titleCreate` | `hideVolume.editor.titleCreate` | 浮かせる窓の題(追加) |
| `titleEdit` | `hideVolume.editor.titleEdit` | 浮かせる窓の題(編集) |
| `guideBeforePlace` | `hideVolume.editor.guide.beforePlace` | 操作パネルの置く前の案内 |
| `pointsInsideOnly` | `hideVolume.editor.pointDisplay.insideOnly` | 点の見せ方のチェック(§62.26) |
| `pointsHighlight` | `hideVolume.editor.pointDisplay.highlight` | 点の見せ方のチェック(§62.26) |

- 操作パネル(`hide-volume-ops-panel.ts`)と浮かせる窓(`hide-volume-floating.ts`)は、上の文言を `hide.textKey(...)` で引く。ほかの文言(モードの名前・置いた後の案内・「領域をポリゴンにする」・保存できない理由)は、スペースクリアとマスクで同じなので今の鍵のまま。
- 属性編集のモードでは、名前の欄(と名前の誤り)の下に `hide.guest()?.attributes` があるときだけ置き場 `<ng-container #guestAttributes />` を置き、`placeGuestAttributes(置き場, 部品)` が `ViewContainerRef.createComponent` で作る(`@angular/common` の `NgComponentOutlet` は、単体試験の環境で `@angular/common` を読めないので使わない)。置き場は `@if` の中なので、モードを外れる・客が外れると置き場ごと消え、作った部品も一緒に壊れる。客がいなければ、属性編集のモードの DOM は今と同じ。
- 操作パネルの置き場と大きさ、点の見せ方のチェックの設定(`panels.hideVolume`)は、スペースクリアと客で同じものを使う。

#### 62.28.3. 始め方・保存・終わり方

- セッションは今までどおり `HideVolumeService.session` の 1 つだけ。客のセッションの間も `editing()`・`placing()`・`session()` は真の値を返すので、操作パネル・浮かせる窓・ハンドル(§62.18)・地図(§62.27)・点の強調(§62.26)・排他(§62.22、機能設計 §62.4.9)は書き換えずにそのまま働く。客のセッションの間は `canStart()` が偽なので、スペースクリアのセッションは始められない(逆も同じ)。
- `save()`: `saveBlock` が null で客がいれば `guest.save(session)` を呼ぶ。答えを待つ間(`#guestSaving`)の 2 度目の `save()` は何もしない。真が返り、`session()` と `guest()` が呼んだときと同じ物なら、`session` と `guest` を null にして `ended` を呼ぶ。偽・失敗(reject は偽と同じで、`console.error` に `hideGuestSaveFailed` と誤りを出す)・待つ間に終わった・形が変わったときは何もしない。客のセッションでは `volumes`・設定・`created` に触らない。
- 答えを待つ間は、セッションを替える操作(`#apply` を通るもの: `place`・`setMode`・`setSpace`・`setName`・`setMoveStep`・`setRotateStep`・`setRelocation`・`toPolygon`・`nudgeMove`・`nudgeRotate`・`selectVertex`・`setShape`・`reject`・`removeSelected`)を受けない。待つ間に session が替わって、保存した形と画面の形が食い違わないため(UT-9415)。`cancel()` は受ける。
- `cancel()` と `follow()`(組が変わったとき。サイトの切り替え・閉じる)は、客がいれば `guest` を null にして `ended` を 1 回呼ぶ。待っていた保存の印も外す。

#### 62.28.4. スペースクリアの一覧との関係

- 客の立体はスペースクリアの一覧の立体でない。「直している立体」(`#editingId()`)は、客のセッションの間は null。`shapes`(描かない立体)・`setEnabled`・`setOutlinedMany`・`removeMany`・`focus`・`viewVolume` は、客の `targetId` で立体を外さない。スペースクリアのセッションでの値は今と同じ。
- スペースクリアの区画(`hide-volume-panel.ts`)は、埋め込みの操作パネルを `hide.guest() === null` のときだけ出す(客の操作パネルは客の区画に埋め込む)。「追加」と行の編集は `canStart()` が偽なので押せない(今の決まりのまま)。

#### 62.28.5. 輪郭の層と試験の口

- `HideOutlineVolume`(`view/hide-volume.ts`)= 姿勢と `{ id, vertices, bottom, top }`。`HideVolumeLayerState.volumes` はこの形の列で、`HideVolume` はそのまま渡せる。`hideOutlineItems` はほかの項目を読まない。
- `hideOutlineSession(session, guest)`: 置いた後のセッションの形(`HideOutlineSession`)。置く前・セッション無し・`guest` が真なら null。viewport の輪郭の effect は `guest()` も読み、スペースクリアの層へ `hideOutlineSession(session, guest !== null)` を渡す(客の形は客の層が描く)。
- `HideVolumeLayer(scene?, options?)`: `HideVolumeLayerOptions` の `groupName`・`fillGroupName` で群の名前を替え、`color` を渡すと、立体の線・プレビューの線・塗りの縞の明るい帯(`drawHideStripes` の `light`)・高さのドラッグ中の上面にその色を使う。ホバーの線(プレビューでない)は `color` を渡しても `hideOutlineStyle` のマゼンタ(`HIDE_OUTLINE_HOVER_COLOR`)のまま(太さは同じなので、色を替えないと輪郭を出している区画で行に載せたことが分からない)。プレビューの決まり(立体の線と同じ色・太さは `HIDE_PREVIEW_PX`)は今のまま。渡さなければ今と同じ。
- 試験の口 `hideVolume`(§62.23)の `panel.shown` の埋め込みの判定の区画は `guest?.section ?? 'hideVolume'`。

#### 62.28.6. 単体試験の区分

単体試験は test-unit/mask.yml の UT-9357〜UT-9372 に置く。

| ID | 対象 | 方法 |
|---|---|---|
| UT-9357〜UT-9365 | `startGuest`・客の `save`・`cancel`・`follow`・`textKey`・`shapes`・`viewShape`(§62.28.1〜§62.28.4) | 実物の `HideVolumeService` |
| UT-9415・UT-9416 | 客の保存を待つ間の操作と、失敗の記録(§62.28.3) | 実物の `HideVolumeService` |
| UT-9366・UT-9367 | `HideVolumeLayerOptions`(§62.28.5) | WebGL を持たない Scene の上の層 |
| UT-9368・UT-9369 | `hideOutlineSession`・`hideOutlineItems` の受ける形(§62.28.5) | 純関数 |
| UT-9370〜UT-9372 | 操作パネル・浮かせる窓・区画(§62.28.2・§62.28.4) | 原文の照合と、部品を偽の注入で作る |

#### 62.28.7. よそのセッション(`HideForeignSession`)

統合の手順 4c。パノラマの 2D マスク(§73.21)のセッションは角柱の `HideSession` に載らないので、客(§62.28.1)にせず「よそのセッション」の枠を借りる。状態と操作は持ち主(`MaskPanoSession`)が持ち、`HideVolumeService` は「同時に 1 つ」と §62.4.9 の終わる契機、宿の口だけを受け持つ。よそのセッションが無いとき、スペースクリアと客のセッションは今と同じに動く。

| 名前 | 中身 |
|---|---|
| `HideForeignSession` | `key`(`'maskPano'`)・`section`(埋め込む右の区画)・`title: Signal<string>`(宿の題)・`body: Type<unknown> \| null`(宿の本体に置く部品。null なら何も置かない)・`cancel()`(保存せずに終える)・`view()`(題のダブルクリック) |
| `foreign: Signal<HideForeignSession \| null>` | 今のよそのセッション。`editing()`・`placing()`・`session()` には出さない(スペースクリアの見せ方・ハンドル・地図・点の強調を変えない) |
| `startForeign(s): boolean` | `canStart()` が偽なら何もせず偽。真なら `beforeStart()`(計測の道具を外す)を呼んで `foreign` に入れる |
| `busySession` | computed: `session() !== null \|\| foreign() !== null`。よそのセッションが無ければ `editing()` と同じ値。ほかの作業を始めさせない所が `editing()` の代わりに読む(「描画を編集」(`model3d-row.ts` の `drawEditDisabled`。§69)・パノラマの表示の右クリックのメニュー(`viewport.ts` の `menu`))。持ち手の譲り(`gizmoOnly`)と区画を開く所は `editing()` のまま |
| `endForeign(s)` | `foreign()` が `s` のときだけ外す(`cancel` は呼ばない)。持ち主が保存・キャンセルで終えたときに呼ぶ |

- `canStart()` は `foreign() !== null` で偽。よそのセッションの間はスペースクリアの「追加」・行の編集・右クリックの「スペースクリアを追加」・客のセッション(マスクの 3D の区画)が始まらず、スペースクリア・客のセッションの間は `startForeign` が偽になる。
- 終わる契機: `cancel()`(×・計測を始める・計測の道具を選ぶ。app.config.ts の effect が呼ぶ)と `follow()`(組が替わったとき。サイトの切り替え・閉じる・インスタンスの切り替え)は、よそのセッションがあれば先に `foreign` を null にしてから `cancel()` を呼ぶ(持ち主が `endForeign` を呼ばなくても外れる)。
- `viewSession()` は、よそのセッションがあれば `view()` を呼ぶ(スペースクリアの視点は動かさない)。
- 宿: 埋め込み(`hide-volume-embed.ts`)と浮いた窓(`hide-volume-floating.ts`)は、本体の `<sv-hide-volume-ops-panel />` の後に `<sv-hide-foreign-body />`(`app/hide-foreign-body.ts`)を置く。スペースクリアの操作パネルは `session()` が null なら何も出さないので、よそのセッションの間はよその中身だけが出る。`HideForeignBody` は `foreign()?.body` を `placeGuestAttributes`(§62.28.2)と同じ置き方で作り、替われば作り直し、無ければ空にする。× と題のダブルクリックは `hide.cancel()`・`hide.viewSession()` のまま。
- 浮いた窓は、スペースクリアの条件に加えて `foreign() !== null` でも同じ置き場(`dock === 'float'`)・サイトの条件で出す。題は `foreign()?.title() ?? title()`(スペースクリアの `title` は今のまま)。埋め込みの題と出す条件は置く側の区画が決める(マスクの区画は `foreign()?.section === 'mask'` のとき出し、題は `title()`)。
- 単体試験は test-unit/mask-7.yml の UT-9661・UT-9662・UT-9676(サービス)・UT-9671〜UT-9673(宿)。`busySession` は UT-9676。スペースクリアの試験は、原文の照合 UT-7248 の 2 か所(`drawEditDisabled` と `menu` の 1 行)と UT-7650(`test/renderer/app/model3d/draw-sources.test.ts` の `drawEditDisabled` の 1 行)だけを `busySession` に書き直した。
