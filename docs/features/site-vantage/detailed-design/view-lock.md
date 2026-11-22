<!-- detailed-design.md のパーツ(§60 ビューの固定)。節番号(§)は通し番号。目次: ../detailed-design.md -->

## 60. ビューの固定(トップ・ボトム・サイド・バード)

機能設計は functional-design.md §60。移植元は無い(BE の視点の欄は向きを一度置くだけ)。動きの手本は mmview2 のビューの固定(view-preset 詳細設計 §4.20)だが、IVION の操作の部品への差し込みは持たず、site-vantage の `CloudNavigator` に固定を持たせる。「視点の操作」のパネルとプライマリのフローティングは center-layout 詳細設計 §58.17。

### 60.1. ファイル構成

| ファイル | 区分 | 中身 |
|---|---|---|
| `src/renderer/view/view-lock.ts` | 変更 | 固定の種類と、固定の間の量・飛ぶ操作の扱いの純関数(§60.2) |
| `src/renderer/view/cloud-navigator.ts` | 変更 | 固定の種類 `viewLock`、入力の制限、飛ぶ操作の共通の入口 `lockTransit`(§60.3) |
| `src/renderer/view/site-view-controller.ts` | 変更 | プライマリの固定に入る・解く・中心 C・クロップの箱を追う・「見る」の入口・他の機能の守り(§60.4) |
| `src/renderer/view/cloud-view.ts` | 変更 | `visibleBounds()` を除く(中心をデータセットの箱から決めなくなったため) |
| `src/renderer/view/pane-view.ts`・`src/renderer/app/pane-3d.ts` | 変更 | 副ペインの固定の解除と保存、ロケーションマーカーの押下の入口(§60.5) |
| `src/renderer/view/elevation-camera.ts` | 変更 | 回り込みの量を `lockRotate` から取る(名前の追随だけ) |
| `src/shared/bridge-api.ts`・`src/shared/center-layout.ts` | 変更 | 副ペインの設定の固定の値 `PANE_VIEW_LOCKS` と、その写し `VIEW_LOCKS`(`VIEW_CHECK` が使う)に `bird` を足す |
| `src/renderer/app/view-lock-icon.ts` | 変更 | `LockIconName` に `bird`、バードの絵。帯の「視点の操作」のボタンの絵柄だけが使う(§60.6) |
| `src/renderer/app/view-ops-menu.ts` | 変更 | 組の並び `VIEW_LOCK_OPS` に `bird`、鍵の題の表 `LOCK_TITLES`、向きと鍵の組 `viewOpsPairs`(§60.6・§58.17.2) |
| `src/renderer/app/view-ops-panel.ts` | 変更 | 向きのボタンの右に鍵を付けた組の描画(§60.6・§58.17.1) |
| `src/renderer/app/viewport.ts` | 変更 | 固定の状態の写しと、組の押せる条件(§60.6。帯のボタンとフローティングは §58.17) |
| `src/shared/test-probe.ts` | 変えない | `dollhouse()` の `viewLock` は文字列のまま `bird` も返る(§60.7) |
| `src/renderer/i18n/{ja,en}.json` | 変更 | 名前空間 `view` の `lockTop`〜`lockBird`(鍵の題)。段の題と固定の短い名前のキーは持たない(§60.6) |

### 60.2. `view-lock.ts`(純関数)

固定の種類は `VIEW_LOCKS = none / top / bottom / side / bird`。トップ・ボトムを `FlatLock`(一人称で真下・真上を向いたまま水平に動く)、サイド・バードを `OrbitLock`(仰角を決めたオービットを鉛直の軸の周りにだけ回す)の 2 つの組に分け、組ごとに同じ関数を通す。

| 名前 | 契約 |
|---|---|
| `LOCK_PITCH` | 固定ごとの仰角(度)。トップ −89.9・ボトム 89.9・サイド 0・バード −45。向きのボタンの `ORIENT_PITCH`(`cloud-preset.ts`)と同じ値を保つ |
| `isFlatLock`・`isOrbitLock` | 組の判定 |
| `flatAxes`・`flatLockCamera`・`flatPan`・`flatWheel` | トップ・ボトムの画面の右と上の水平の向き、入る視点(焦点の真上 / 真下・今の高さと方位)、水平の平行移動、透視のホイールの鉛直の移動 |
| `lockOrbit(lock, center, yaw, distance, fov)` | サイド・バードの視点。center を注視点、仰角 `LOCK_PITCH[lock]`、方位は丸めて保つ。`pitchMax` を持たない(下からも見られるオービットにしない) |
| `lockRotate(start, dx, widthPx)` | 横の動きだけで方位を回す(縦の動きは 0 にするので仰角は保つ)。立面の回り込み(§58.8)もこの量を使う |
| `lockDragKind(kind, lock, alt)` | 固定の間のドラッグの種類。`none` は `kind` のまま。トップ・ボトムは `kind` が null でなければ平行移動。サイド・バードは `kind` が回り込みで Alt を押していないときだけ回り込み、他は null(Shift の平行移動・Ctrl・右ドラッグも null) |
| `LOCK_AHEAD_M` / `lockAheadCenter(cam)` | 10 m。クロップ無しで画面の中央に点が当たらないときの中心(視線の 10 m 先)。向きのボタンの 5 m(`ORIENT_FALLBACK_M`)とは別の値 |
| `LOCK_STAY_M` / `lockTransitKind(lock, from, to)` | 0.001 m。飛ぶ操作の扱いを返す: `none` は `free`、トップ・ボトムは `flat`、サイド・バードは位置の差(3 次元の距離)が `LOCK_STAY_M` 以下なら `stay`、超えれば `release` |
| `boxCenter(box)` | 箱の中心 |

トップ・ボトムの移動のキーの量(以前の `flatMoveByKeys`)は持たない。固定の間は移動のキーを受けないため(§60.3)。

### 60.3. `CloudNavigator`

プライマリと副ペインが同じクラスを使い、固定の入力の規則はここで一度だけ決める。

- 状態: `#lock`(既定 `none`)。`setViewLock(lock)` は種類と、押している途中のドラッグ・慣性・押しているキーを止めるだけで、視点は置かない(視点は呼び手が置く)。`clear()` で `none`。
- ドラッグ: `down` は持ち手を先に問い、種類を `lockDragKind(dragKind(...), lock, alt)` で絞る。`move` はサイド・バードで `lockRotate`、トップ・ボトムで `flatPan` を一人称の状態へ当てる。慣性は左の見回しだけなので固定の間は起きない。
- ホイール: サイド・バードは今のオービットのホイール(透視は距離、平行投影は縮尺)で仰角を保つ。トップ・ボトムの平行投影は `orthoZoomAt` の結果の高さを押す前の値へ戻して当て、透視は `flatWheel`。
- 移動のキー: 固定が `none` でない間は、移動のキー(W・A・S・D・Q・E)の `keydown` に偽を返し、`preventDefault` もしない。入力欄にフォーカスがある場合は今の `keyAccepted` の判定のまま入力欄へ届く。キーの移動の毎フレームの処理は固定を見ない(固定の間は始まらないため)。
- 飛ぶ操作の共通の入口 `lockTransit(target: CloudCamera): CloudCamera | null`: 視点を飛ばす操作は、どの口もこの関数を先に通す(機能設計 §60.11)。`lockTransitKind(lock, 今のカメラの位置, target の位置)` が
  - `free`: target をそのまま返す。
  - `flat`: 今のカメラの向き・高さ・画角のまま、位置の水平だけを target にしたカメラを返す。
  - `stay`: null を返す(呼び手は何もしない)。
  - `release`: `setViewLock('none')` の後に `deps.lockReleased?.()` を呼んでから target を返す。
- `flyTo(target)`: 最初に `lockTransit` を通し、null なら何もしない。返ったカメラを行き先にして、今の飛び方(下からも見られるオービットは視点を通るオービット、他のオービットは注視点を動かす、一人称は `focusStep` の補間)で動かす。今の位置と状態は `lockTransit` の後に読む(解除の口が状態をオービットから一人称へ替えることがあるため)。
- `CloudNavigatorDeps.lockReleased?()`: 飛ぶ操作で固定が解けたときに呼ぶ。持ち主(§60.4・§60.5)が、操作の種類を固定の前の規則へ戻すことと、固定の変化の通知を受け持つ。ナビゲータはカメラの種類の設定・クロップを知らないので、戻し方を持たない。

### 60.4. `SiteViewController`(プライマリ)

- 入る `setViewLock(lock): boolean`: 視点が無い・パノラマの表示・平面図・入力を止めている間は偽(`none` はいつでも受ける)。同じ種類なら何もせず真。押している途中の操作を止め(`cancel`・`blur`)、`#projectionEntry` を捨て、`navigator.setViewLock(lock)` の後に、`none` なら `#unlock()`、そうでなければ `#placeLock(lock, 'enter')`。選び直し、`deps.viewLockChanged?.(lock)` を呼ぶ。
- `#placeLock(lock, mode)`: mode は `enter`(入る・替える)と `fit`(全体を表示・準備で箱が広がったときの当て直し)。
  - トップ・ボトム: `enter` は焦点 `orientCenter(cam, クロップの箱の中心, 画面の中央の点(クロップ中は拾わない), オービットの注視点)` で `flatLockCamera`、平行投影の間は今の縮尺を保つ。`fit` は見せる範囲(`#showBox()`)の 8 頂点を固定の向きで収める `fitBoxView`(§5.6.1)。
  - サイド・バード `enter`: 中心 C = クロップの箱の中心、クロップ無しは `pickAt(画面の中央)` の点、当たらなければ `lockAheadCenter(cam)`。距離は、平行投影の間は今の縮尺を保つ距離(縮尺 × 300)、オービットの間は今の注視点までの距離、一人称でクロップ無しはカメラの位置から C まで、一人称でクロップ中はクロップの箱を囲む箱を収める `fitView` の距離。透視は 0.5 m〜オービットの距離の上限、平行投影は `clampOrthoDistance` に挟み、`navigator.setOrbit(lockOrbit(lock, C, cam.yaw, d, cam.fov), false)`。
  - サイド・バード `fit`: 注視点は今の状態のオービットの注視点(= C)のまま動かさない。収める点は、クロップ中はクロップの箱、そうでなければ見せる範囲の 8 頂点 p に、C について点対称な 8 点(2C − p)を足した 16 点とし、`fitBoxView` で距離(平行投影は縮尺)を求める。`fitBoxView` は点の重心を注視点とみなすので、C が箱の重心からずれていても 16 点の重心が C になり、箱が画面に収まる(透視・平行投影とも)。
- 中心 C の持ち方: サイド・バードの間の C は、状態のオービットの注視点そのものとし、別の欄に持たない。C を動かすのは `#followCropCenter()` だけで、サイド・バードの間にクロップの箱があれば、距離・方位・仰角を保って注視点を箱の中心へ移す。呼ぶ所は `setCrop`(箱の置き換え・入れたとき。live も)、クロップの取っ手の `changed` で `done` が真のとき、`#syncCropCamera`。クロップを切ったとき・`setHidden`・`addPrepared` では呼ばない(機能設計 §60.5 のデータセットの入切・準備では追わない)。
- 解く `#unlock()`: `navigator.setViewLock('none')` の後に呼ぶ。視点・縮尺・サイドとバードの注視点までの距離を変えずに種類を戻す。
  - 状態がオービット(サイド・バード)でカメラの種類がオービット: そのオービットのまま。クロップ中は `pitchMax` を `ORBIT_FREE_PITCH_MAX` にするだけで、`#cropOrbit` で置き直さない(画面の中央の点が奥にあると距離が延び、平行投影の縮尺が変わるため)。
  - 状態が一人称(トップ・ボトム)でカメラの種類がオービットで平行投影: `orbitThrough(cam, orthoDistanceOf(縮尺), pitchMax)` で視点の位置と向きを保つ。
  - 他: `#matchCameraKind()`。
- 飛ぶ操作で解けたとき(ナビゲータの `lockReleased`): `#projectionEntry` を捨て、`#unlock()`、`deps.viewLockChanged?.('none')`。
- 「見る」の入口 `#lookAt(next, center)`: `fitPoints`(計測の「見る」)・`fitSphere`(3D モデル・BIM・干渉のクラスター)・`placeViewAt`(スペースクリアの形)は、行き先の視点 `next` を求めた後にこれを通す。`navigator.lockTransit(next)` が null なら何もしない。トップ・ボトムの間は返ったカメラを `navigator.setFirstPerson(…, false)` で置く(平行投影の縮尺は保つ)。それ以外(固定なし・解けた後)は今までどおり `#placeView(next, center)` と `#syncCropCamera(false)`。最後に `#userMoved` を真にして選び直す。固定の向きへ入り直す処理(以前の `#relock`)は持たない。
- 飛ぶ操作の口: `focusPoi`・`flyToPlate`・2D フロアマップの押下(`viewport.ts` の `floorHost.flyTo`)・ロケーションマーカーの押下(`PanoViewController.visit`)は `navigator.flyTo` を呼ぶので、固定の扱いは §60.3 の入口で決まる。口を足すときも `navigator.flyTo` か `#lookAt` を通す。
- 守り:
  - `#syncCropCamera`: 固定の間はクロップのオービットへ替えず、`#followCropCenter()` だけ行う。
  - `orient`: 固定の間は偽。`setCamera`: 固定の間は種類を覚えるだけ。
  - `#syncProjection`: 透視へ戻すときのオービットから一人称への付け替えを固定の間は行わない。
  - `#fit`・`#fitBox`: 固定の間は `#placeLock(lock, 'fit')`。
  - `setLook`・`setPanoMode(true)`: 視点を置かずに固定を `none` にして知らせる(`#dropLock`)。
  - `setDatasets`: `navigator.clear()` で `none` に戻り、固定していたら知らせる(サイトを替える・閉じる)。
- `SiteViewDeps.viewLockChanged?(lock)`: 固定の種類が替わったときに呼ぶ(帯のボタンの絵柄とパネルの押した見た目の写し)。読みは `get viewLock`。

### 60.5. 副ペイン(`PaneView`・`Pane3d`)

- 固定の値は副ペインの設定 `PaneView3dSetting.viewLock`(§58.16)が正で、`PaneView.setState` がナビゲータへ当てる。入る・替える・全体を表示の置き方は `PaneView.#placeLock`(`SiteViewController` の `#placeLock` と同じ式。サイド・バードは `lockOrbit`、方位は向きのメニューの `FACING_YAW`)。
- 中心: 副ペインのサイド・バードの中心は、呼び手 `Pane3d.#syncCenter` が求める「効いているクロップの箱の中心、無ければサイトの箱の中心」を `setLockCenter` で渡す(機能設計 §60.5 の表の副ペインの行)。プライマリの「入った時点の画面の中央の点」の規則は副ペインに持ち込まない。`setLockCenter` はサイド・バードの間だけ、距離・方位・仰角を保って注視点を移す。
- 固定が設定の外で解ける時機と保存: 解けたら `Pane3d` が `viewChange({ viewLock: 'none' })` を出し、`Viewport.savePaneView` が `center` に保存する(`SettingsService.patch` は写しをすぐ替えるので、次の `setState` は `none` を当てて何もしない)。
  - 飛ぶ操作で解けた: `PaneView` はナビゲータの `lockReleased` で `#matchCameraKind()` を行い、`PaneViewDeps.lockChanged?.('none')` を呼ぶ。`Pane3d` はこれを受けて保存する。
  - パノラマの表示へ入る: `Pane3d` の帯の操作 `source` で `pano` を選ぶとき、固定していれば `viewLock: 'none'` を同じ `viewChange` に入れる(点群の表示へ戻ったとき `closePano` の当て直しで固定し直さないため)。
- ロケーションマーカーの押下(点群の表示の間): `PaneView.navigator.flyTo`(向きと画角を保って撮影位置へ。プライマリの `PanoViewController.visit` と同じ動き)を呼ぶ。カメラの種類・投影は変えない。固定の扱いは §60.3 の入口で決まる。
- サイトを替える: 副ペインの `Pane3d` と `PaneView` は作り直さず、設定の固定もそのまま新しいサイトで効く(固定を解く処理を持たない)。サイトを閉じると `Pane3d` ごと消え、開き直すと保存した固定で始まる。
- 移動のキーは §60.3 のナビゲータの規則で、副ペインでも固定の間は受けない。
- 帯の状態 `ViewToolbarState.orbit`(オービットの押した見た目)は `nav === 'orbit' || isOrbitLock(viewLock)`(サイド・バードの間はオービットとして見せる)。

### 60.6. 帯・パネルの鍵・アイコン

- プライマリ(`viewport.ts`): `viewLock = signal<ViewLock>('none')` を `viewLockChanged` で写す。鍵は `viewOpsPairs(lock, …)`(§58.17.2)の各組の `lock` で、押すと `toggleViewLock(種類)`(押している種類なら `none`、別の種類ならその種類へ替える)。鍵の押せない条件は、サイトの箱が無い(`!dollhouse.canToggle()`)・体積の計測の平面図・パノラマの表示の間(フローティングが出たまま押せない見た目になる。§58.17)。固定の間も鍵は押せ(固定先の切り替えと解除)、スペースクリアのセッションの間も押せる。
- 固定の間に押せない選択肢: 組の向きのボタン(4 つとも)・カメラの段のオービット・表示設定のパネルのドールハウスの行(`dollhouseRow`)。平行投影・クロップ・全体を表示は押せる。副ペインの `ViewToolbar` も同じ条件(鍵は `!s.ready` だけで押せない。§58.16)。
- 鍵の押下は「その向きにして固定」で、向きのボタンの `orientAt` を先に呼ばない(固定に入る処理が §60.4・§60.5 の決め方で視点を置く)。
- 組の並び `VIEW_LOCK_OPS` はトップ・ボトム・サイド・バードの順で、向きのボタンの `ORIENT_BUTTONS` と同じ文字列の並び。鍵の題の表(`LOCK_TITLES`)と `parseViewOp` は同じ表を見るので、種類を足すときは `VIEW_LOCK_OPS`・`LOCK_TITLES`・`ORIENT_KEYS` に 1 行ずつ足す。
- 鍵の `aria-pressed` は今の固定と同じ種類か(組の `active` と同じ)、`title` と `aria-label` は固定の題。字は持たない。
- 鍵のアイコンは種類によらない錠前 1 つ(`view-ops-panel.ts` の線画。20 × 20 の viewBox を 13 px で描き、色は文字の色に従う)。種類ごとの固定のアイコン `ViewLockIcon` は鍵に使わない。
- `ViewLockIcon`(`sv-view-lock-icon`、`LockIconName` は 4 つ): 帯の「視点の操作」のボタンの絵柄(`ViewOpsGlyph`。固定の間)だけが使う。向きのボタンの立方体(`ORIENT_ICONS` の同じ名前)を 0.78 倍にして左上に置き、右下に錠前を描く。サイドとバードには腰を回る水平の弧(`SIDE_ARC`)を足す。バードの立方体は向きのボタンのバードの絵(上面と右の側面を塗る)。
- 辞書: 鍵の題(`title`・`aria-label`)は名前空間 `view` の `lockTop`・`lockBottom`・`lockSide`・`lockBird`(文言は機能設計 §60.3 の表)。段の題(`view.lockLabel`・`view.orientLabel`・`view.ops.camera`)と固定の短い名前(`view.ops` の `lockTop`〜`lockBird`)は他から参照が無いので辞書から除く。
- 固定が使えないときの理由の文は持たない(site-vantage の固定は押せない条件がすべてボタンの状態から読め、mmview2 の「仕組みが使えない」に当たる状態が無い)。鍵のツールチップと読み上げはいつも固定の題。

### 60.7. 試験の口

- `ProbeDollhouse.viewLock: string` は `navigator.viewLock` をそのまま返す(無ければ `none`)。副ペインは `panes3d()` の `view.viewLock`(設定の値)で読む。
- プライマリのフローティングの出し入れと位置は §58.17 の DOM(テスト ID と `data-x`・`data-y`)で読み、試験の口を足さない。

### 60.8. なぜその構造か

- 飛ぶ操作の扱いをナビゲータの 1 つの入口(`lockTransit`)に置き、操作ごとに固定を見て分岐する形にしないのは、飛ぶ口が 6 つ(POI・記録・2D フロアマップ・ロケーションマーカー・計測と 3D モデルの「見る」)あり、副ペインにもあるため。口を足したときに固定の扱いが抜けないよう、口は `flyTo` か `#lookAt` のどちらかを通る形に限った。
- 解いた後の戻し方をナビゲータに持たせず `lockReleased` で持ち主へ返すのは、戻し方がカメラの種類の設定とクロップ(プライマリ)・ペインの設定(副ペイン)に依り、ナビゲータの知らない状態だから。
- サイド・バードの C を別の欄に持たず、状態のオービットの注視点とするのは、C が動く契機(入る・クロップの箱)以外で注視点が動く操作が固定の間に無い(平行移動を受けない)ため。別の欄に持つと、全体を表示・平行投影の切り替えで注視点と欄がずれうる。
- バードをサイドと同じ組(`OrbitLock`)にし、仰角だけを表で分けたのは、中心・距離・操作・追い方・解き方が機能設計 §60.5 で共通だから。
- 移動のキーを固定の間に受けないことは、キーの処理の入口(`keydown`)で偽を返すだけにした。トップ・ボトムの水平の移動(`flatMoveByKeys`)を残して無効にする案は、使われない量の関数と試験が残るので採らない。

### 60.9. 単体試験の方針

新しいケースは帯 UT-8608〜UT-8629 と UT-8670〜UT-8679 に置く。純関数は値を直接渡し、`CloudNavigator` は `cloud-navigator.test.ts` の harness、`SiteViewController` は `site-view-controller.test.ts` の `controllerHarness`、`PaneView` はその単体の試験の組み立てで試す。

- `view-lock.ts`: 4 つの仰角と組の判定、`lockOrbit` のバードの仰角と `pitchMax` が無いこと、`lockRotate` が仰角を保つこと、`lockDragKind` の Alt・Shift・右・Ctrl の扱い、`lockAheadCenter` の 10 m、`lockTransitKind` の境界(差がちょうど 1 mm は `stay`、それを超えると `release`、トップ・ボトムは差によらず `flat`、`none` は `free`)。
- `CloudNavigator`: 4 つの固定で移動のキーの `keydown` が偽で `preventDefault` されず視点が動かないこと(入力欄のフォーカスの扱いは変わらない)、バードのドラッグとホイールが仰角を保つこと、`flyTo` の 4 つの扱い(解けたときに `lockReleased` が 1 回呼ばれ、その後に飛ぶ・1 mm 以下は動かず解けない・トップ・ボトムは高さと向きを保つ)。
- `SiteViewController`: バードに入る(クロップ中は箱の中心、クロップ無しは画面の中央の点、当たらなければ 10 m 先、距離の 4 つの決め方と挟み方)、固定の間にクロップを入れると箱の中心へ移り、切っても C が残り、データセットの表示の入切と準備の到着では動かないこと、サイドからバードへ替えると C を決め直すこと、全体を表示が C を動かさず、C が箱の重心からずれていても 8 頂点が画面に収まること(16 点の距離)、「見る」(`fitPoints`・`fitSphere`・`placeViewAt`)とプライマリの飛ぶ口が §60.3 の扱いになり解けたときに `viewLockChanged('none')` を知らせること、解くときに視点と縮尺と距離が変わらないこと(バードを含む)。
- 副ペイン: 飛ぶ操作で解けると `lockChanged('none')` を知らせ種類を設定の `nav` に戻すこと、パノラマへ入る操作が `viewLock: 'none'` を一緒に出すこと、ロケーションマーカーの押下がカメラの種類と投影を変えないこと、`center-layout.ts` の読み・検証が `bird` を受けること。
- 部品と辞書: `viewOpsPairs` が 4 組を `bird` まで並べ、鍵の入切と `active` が今の固定の 1 組だけ真で、向きと鍵の押せない条件が引数どおりであること(純関数)。組の描画(鍵の `aria-pressed`・題・13 px の錠前・20 px の列・入っている組のクラス)、`LockIconName`、辞書の鍵の題 4 つが ja・en にあり、除いたキーが辞書と原文に無いこと(原文と辞書の照合)。
- 除外: アイコンの見た目、ドラッグとホイールの実機の手触りは E2E(`e2e/view-lock.spec.ts`)で見る。

### 60.10. 対応関係

| 機能設計 | 詳細設計 | 単体試験 |
|---|---|---|
| §60.1(保存・解く時機) | §60.4・§60.5 | §60.9 の `SiteViewController`・副ペイン |
| §60.3(ボタン) | §60.6・§58.17 | §60.9 の部品と辞書 |
| §60.4(トップ・ボトム) | §60.2・§60.3・§60.4 | §60.9 の `view-lock.ts`・`CloudNavigator` |
| §60.5(サイド・バード) | §60.2・§60.3・§60.4・§60.5 | §60.9 の `view-lock.ts`・`SiteViewController` |
| §60.6(解く・替える) | §60.4 | §60.9 の `SiteViewController` |
| §60.7(他の機能との関係) | §60.3・§60.4・§60.5 | §60.9 の `CloudNavigator`・`SiteViewController`・副ペイン |
| §60.8(試験の口) | §60.7 | — |
| §60.11(飛ぶ操作の方式) | §60.3・§60.4・§60.8 | §60.9 の `CloudNavigator`・`SiteViewController` |
