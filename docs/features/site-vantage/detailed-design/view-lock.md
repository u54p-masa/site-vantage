<!-- detailed-design.md のパーツ(§60 ビューの固定)。節番号(§)は通し番号。目次: ../detailed-design.md -->

## 60. ビューの固定(トップ・ボトム・サイド)

機能設計は functional-design.md §60。移植元は無い(BE の視点の欄は向きを一度置くだけ)。

### 60.1. ファイル構成

| ファイル | 区分 | 中身 |
|---|---|---|
| `src/renderer/view/view-lock.ts` | 新規 | 固定の種類の型と、固定の間の量の純関数(§60.2) |
| `src/renderer/view/cloud-navigator.ts` | 変更 | 固定の種類 `viewLock` と入力の制限(§60.3) |
| `src/renderer/view/cloud-view.ts` | 変更 | 表示しているデータセットの箱 `visibleBounds()`(§60.4) |
| `src/renderer/view/site-view-controller.ts` | 変更 | 固定に入る・解く・中心を追う・他の機能の守り(§60.4) |
| `src/renderer/app/view-lock-icon.ts` | 新規 | 固定のボタンのアイコン(§60.5) |
| `src/renderer/app/viewport.ts` | 変更 | 固定のボタンの組・他のボタンの無効の条件・固定の状態の写し(§60.5) |
| `src/shared/test-probe.ts` | 変更 | `dollhouse()` の `viewLock`(§60.6) |
| `src/renderer/i18n/{ja,en}.json` | 変更 | `view.lockLabel`・`view.lockTop`・`view.lockBottom`・`view.lockSide` |

### 60.2. `view-lock.ts`(純関数)

```ts
export const VIEW_LOCKS = ['none', 'top', 'bottom', 'side'] as const;
export type ViewLock = (typeof VIEW_LOCKS)[number];
export type FlatLock = 'top' | 'bottom';
```

| 名前 | 中身 |
|---|---|
| `LOCK_PITCH` | `{ top: -89.9, bottom: 89.9 }`(向きのボタンの `ORIENT_PITCH` と同じ値) |
| `isFlatLock(lock)` | `top` か `bottom` か |
| `flatAxes(yaw, lock)` | 画面の右と上のサイトの水平の向き。右は `rightAxis(yaw)`、上はトップで `[cos yaw, sin yaw, 0]`、ボトムでその逆(仰角 ±89.9° の `upAxis` の水平成分の向きと同じ) |
| `flatLockCamera(cam, lock, focus)` | `{ position: [focus.x, focus.y, cam.position.z], yaw: cam.yaw, pitch: LOCK_PITCH[lock], fov: cam.fov }`(縮尺は持たせない。ナビゲータが持つ) |
| `flatPan(cam, lock, dx, dy, mPerPx)` | 位置に `(−dx × 右 + dy × 上) × mPerPx` を足す(`pan` と同じ向き)。高さと向きは変えない |
| `flatWheel(cam, lock, deltaY, speed)` | 透視のホイール。高さに `(−deltaY ÷ WHEEL_DIVISOR) × speed × (トップ −1、ボトム +1)` を足す |
| `flatMoveByKeys(cam, lock, keys, fast, dtMs, speed)` | `v = 上 × (W − S) + 右 × (D − A)`(Q・E は足さない)。量は `moveByKeys` と同じ(1/60 秒あたり `MOVE_KEY_M_PER_FRAME`、経過の上限 `MOVE_KEY_MAX_DT`、Shift で `MOVE_KEY_FAST` 倍) |
| `sideLockOrbit(center, yaw, distance, fov)` | `{ target: center, distance, yaw: wrapYaw(yaw), pitch: 0, fov }`(`pitchMax` を持たない) |
| `sideRotate(start, dx, widthPx)` | `orbitRotate(start, dx, 0, widthPx)`(縦の動きを 0 にする) |
| `lockDragKind(kind, lock)` | 固定の間のドラッグの種類。`none` は `kind` のまま、トップ・ボトムは `kind` が null でなければ `pan`、サイドは `orbit` のときだけ `orbit`(`pan` は null) |
| `boxCenter(box)` | 箱の中心 |

### 60.3. `CloudNavigator`

- `#lock: ViewLock = 'none'`。読みは `get viewLock`、書きは `setViewLock(lock)`(押している途中のドラッグ・慣性・押しているキーを止めるだけで、視点は置かない。視点は呼び手が置く)。`clear()` で `none` に戻す。
- `down`: 持ち手(クロップの取っ手など)を先に問うのは今のまま。ドラッグの種類は `lockDragKind(dragKind(...), lock)`。トップ・ボトムの `pan` の `mPerPx` は今の一人称の式(平行投影は縮尺 `orthoMpp`、透視は `panMetersPerPx`)。
- `move`: サイドはオービットの状態で `sideRotate(startOrbit, dx, width)`。トップ・ボトムは `flatPan(start, lock, dx, dy, mPerPx)` を一人称の状態へ当てる(見回しの速さを数えない)。
- `wheel`: サイドは今のオービットのホイール(透視は `orbitWheel`、平行投影は `orthoOrbitWheel`)。トップ・ボトムの平行投影は `orthoZoomAt` の結果の高さ(z)を押す前の値に戻して当て、縮尺を `#fpOrthoMpp` へ覚える。透視は `flatWheel`。
- `#runKeys`: トップ・ボトムは `flatMoveByKeys`。サイドはオービットなので今のとおりキーを受けない(`keyAccepted` の `view` が `orbit`)。
- `flyTo(target)`: サイドは何もしない。トップ・ボトムは行き先を `{ ...今のカメラ, position: [target.x, target.y, 今の z] }` に替えて今の動き(`focusStep`)で移す。
- 慣性は左の見回しだけなので、固定の間は起きない。

### 60.4. `SiteViewController`

- `visibleBounds()`(`CloudView`): 準備の済んだデータセットのうち隠していないものの箱の和。無ければ null。
- `#lockCenter()`: クロップ中は箱の中心、そうでなければ `boxCenter(view.visibleBounds() ?? view.bounds())`。サイトの箱が無ければ null。
- `setViewLock(lock): boolean`: 視点が無い・パノラマの表示・平面図・入力を止めている間は偽(`none` はいつでも受けて種類だけを戻す)。今と同じ種類なら何もせず真。押している途中の操作を止め(`cancel`・`blur`)、`none` なら `#unlock()`、そうでなければ `navigator.setViewLock(lock)` の後に `#placeLock(lock, false)`。`#projectionEntry` を捨て、`#userMoved` を真にし、すぐ選び直し、`deps.viewLockChanged?.(lock)` を呼ぶ。
- `#placeLock(lock, fit)`:
  - トップ・ボトム: 平行投影の間は縮尺 m を決めて `navigator.setOrtho(true, m)`(fit なら `fitBoxView` の `orthoMpp`、そうでなければ今のカメラの `orthoMpp`)。fit なら見せる範囲(`#showBox()`)の中心 c と `fitView(box, aspect).distance` の d から位置 `[c.x, c.y, c.z + d]`(ボトムは `c.z − d`)。そうでなければ焦点 `orientCenter(cam, クロップの箱の中心, 画面の中央の点(クロップ中は拾わない), オービットの注視点)` で `flatLockCamera(cam, lock, focus)`。`navigator.setFirstPerson(…, false)`。
  - サイド: 中心 C = `#lockCenter()`。距離は、fit なら `fitView(box, aspect).distance`(box はクロップ中はクロップの箱を囲む箱、そうでなければ表示しているデータセットの箱)、平行投影の間は今の縮尺 m から `orthoDistanceOf(m)`(m × 300)、オービットの間は今の距離、一人称の間は fit と同じ。透視は `[ORBIT_MIN_DISTANCE, orbitMaxDistance]`、平行投影は `clampOrthoDistance`(0.075〜1,000 m)に挟み、`navigator.setOrbit(sideLockOrbit(C, cam.yaw, d, cam.fov), false)`。
- `#unlock()`: `navigator.setViewLock('none')` の後に、次の順で戻す(視点・縮尺・サイドの距離を変えない。2026-11-06 の不具合の修正)。
  - 状態がオービット(サイド)で、オービットの種類: そのオービットのまま。クロップ中は `pitchMax` を `ORBIT_FREE_PITCH_MAX` にするだけ(`#cropOrbit` は注視点を画面の中央の点より手前にしないので、中央の点が箱の中心より奥にあると距離が延び、平行投影の縮尺が大きくなっていた)。
  - 状態が一人称(トップ・ボトム)で、オービットの種類で、平行投影: `orbitThrough(cam, orthoDistanceOf(m), pitchMax)`(m は今の縮尺。pitchMax はクロップ中は `ORBIT_FREE_PITCH_MAX`、そうでなければ `orbitKeeping` の値)。視点の位置を保つ(`#matchCameraKind` の注視点を保つ置き方は位置が視線に沿って動く)。
  - 他: `#matchCameraKind()`(クロップ中のオービットへはクロップのオービット。2026-11-06 にクロップとカメラの種類を独立にした)。
- `#matchCameraKind()`: `setCamera` の視点の付け替えを切り出したもの。種類がオービットで状態が一人称なら `orbitKeeping`(平行投影の間は縮尺を保つ距離 `orthoDistanceOf(m)`)、種類が一人称で状態がオービットなら `orbitToCamera` の一人称(平行投影の間は縮尺 `orthoMppAt(距離)` を `setOrtho` で渡す)。
- `#followLockCenter()`: サイドの固定の間だけ、状態のオービットの注視点を `#lockCenter()` に替える(距離・方位・仰角は保つ)。呼ぶ所: `setCrop`(箱の置き換え・入切。live も)、`cropChanged` の `done` が真のとき、`setHidden`、`addPrepared`(当て直さないとき)、`#syncCropCamera`。
- 守り:
  - `#syncCropCamera`: 固定の間はクロップのオービットへ替えず、`#followLockCenter()` だけ行う。
  - `orient`: 固定の間は偽。
  - `setCamera`: 固定の間は種類を覚えるだけ(`#updateFar` の後に戻る)。
  - `#syncProjection`: 透視へ戻すときのオービットから一人称への付け替え(最後の分岐)を固定の間は行わない。
  - `#fit`・`#fitBox`: 固定の間は `#placeLock(lock, true)` で置く。fit の真の距離と縮尺は、固定の向きで箱の 8 頂点を収める `fitBoxView`(§5.6.1。2026-11-06。以前は `fitView` の外接球の距離)。
  - `fitPoints`・`fitSphere`: 視点を置いた後、固定の間は `#placeLock(lock, false)` で入り直す。
  - `setLook`・`setPanoMode(true)`: 固定を `none` にして `deps.viewLockChanged?.('none')`(パノラマの表示へ入る)。
  - `setDatasets`: `navigator.clear()` で `none` に戻り、`deps.viewLockChanged?.('none')`。
- `SiteViewDeps.viewLockChanged?(lock)`: 固定の種類が替わったときに呼ぶ(画面のボタンの押した見た目の写し)。
- 読み: `get viewLock`(`navigator.viewLock`)。

### 60.5. 上部の帯(`viewport.ts`)とアイコン(`view-lock-icon.ts`)

- `viewLock = signal<ViewLock>('none')`。`SiteViewController` の `viewLockChanged` で写す。
- (2026-11-07 に改めた)固定の選択肢は帯の「視点の操作」のパネルの固定の段(center-layout 詳細設計 §58.17 の `lockOps(lock, disabled)`。`view-lock-<種類>`、`on: lock === 種類`、題は `view.lockTop`・`view.lockBottom`・`view.lockSide`、下の名前は `view.ops.lockTop` など)で、押すと `viewOp` から `toggleViewLock(種類)` を呼ぶ。`disabled` は `!dollhouse.canToggle() || (volume.measuring() && volume.plan())`(スペースクリアのセッションの間も押せる)。ボタン `view-menu` は固定の間 `<sv-view-lock-icon [name]>` を絵柄にして `.on`。帯の組 `view-lock`・`lockButtons`・`lockKey` は除いた。次の 2 項は 2026-11-07 より前の形。
- (2026-11-07 より前)組: `<div class="modes view-lock" data-testid="view-lock" role="group" [attr.aria-label]="i18n.t('view.lockLabel')">` を向きのボタンの組の直後に、同じ `@if (panoView.kind() === 'cloud')` で置く。中に `top`・`bottom`・`side` の順に `button.btn.icon-toggle.lock-btn`(`data-testid="view-lock-<種類>"`、`[class.on]`・`[attr.aria-pressed]` は `viewLock() === 種類`、`[disabled]` は向きのボタンと同じ条件、title と aria-label は `view.lockTop`・`view.lockBottom`・`view.lockSide`)。押すと `toggleViewLock(種類)`: `controller()?.setViewLock(viewLock() === 種類 ? 'none' : 種類)`。
- 無効の条件に `viewLock() !== 'none'` を足す選択肢: `view-orient-*`・`view-orbit`(「視点の操作」のパネル)と、表示設定のパネルの `view-dollhouse-toggle`(`dollhouseRow`)。
- (2026-11-07 より前)組の並びの見た目は `.orient`・`.cloud-tools` と同じ規則(隣り合う枠を 1 px 重ね、両端だけ角を丸める)に `.view-lock` を足す。
- `ViewLockIcon`(`sv-view-lock-icon`、入力 `name: 'top' | 'bottom' | 'side'`): 20 × 20 の線画で色は文字の色。向きのボタンの立方体(`ORIENT_ICONS`)を 0.78 倍にして左上に置き、右下に錠前(本体の角丸の四角と弧)を描く。サイドは立方体の腰に水平の楕円の弧(回り込み)を足す。

### 60.6. 試験の口

- `ProbeDollhouse.viewLock: string`。`RendererDollhouseSource.navigator` に `Partial<Pick<CloudNavigator, 'viewLock'>>` を足し、無ければ `none`。

### 60.7. 対応関係

| 機能設計 | 詳細設計 |
|---|---|
| §60.1・§60.6 | §60.3・§60.4 |
| §60.3 | §60.5 |
| §60.4 | §60.2・§60.3・§60.4 |
| §60.5 | §60.2・§60.3・§60.4 |
| §60.7 | §60.4 |
| §60.8 | §60.6 |
