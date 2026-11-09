<!-- detailed-design.md のパーツ(45. クロップ中の視点と向きのボタン)。節番号(§)は通し番号。目次: ../detailed-design.md -->

## 45. クロップ中の視点と向きのボタン

上位は機能設計 §45(functional-design/crop-view.md)。値と振る舞いの正はそちらで、ここにはファイル・関数・配線だけを書く。移植元は BE の `src/renderer/view/cloud-preset.ts`(`rotationCenter`・`orientButton`・`placeAround`・`placeDistance`)、`view-controller.ts` の `toggleCrop`・`orient`、`app/bar-icon.ts` の `BAR_ICONS` の `top`・`bottom`・`side`・`bird`。回り込みの行(`OrbitRow`・`orbitRowApply`・`orbitRowKeyAction`)は移さない。BE の投影の切り替え(`switchProjection`・`backToPerspective`)は §53 で移した(2026-11-06)。

### 45.1. ファイル構成

| ファイル | 変更 | 責務 |
|---|---|---|
| `src/renderer/view/cloud-preset.ts` | 新規(純関数) | 向きのボタンの定義と当て方(`orientCenter`・`orientAngles`・`orientDistance`・`orientFirstPerson`・`orientOrbit`)、クロップのオービットの出し入れ(`cropOrbitFrom`・`leaveFreeOrbit`) |
| `src/renderer/view/orbit-camera.ts` | 変更 | `OrbitState.pitchMax`(任意)・`ORBIT_FREE_PITCH_MAX`・`orbitThrough`。`orbitRotate` が仰角を `pitchMax` で留める |
| `src/renderer/view/cloud-navigator.ts` | 変更 | `flyTo` が `pitchMax` を持つオービットの間は行き先の視点を通るオービットへ動かす |
| `src/renderer/view/site-view-controller.ts` | 変更 | `orient`・`#syncCropCamera`。`setCrop`・`setCamera`・`#fit`・`fitPoints`・`fitSphere`・`setPanoMode`・`setPlan` からクロップのオービットを保つ |
| `src/renderer/view/crop-box.ts` | 変更 | `filterInCrop`(箱の中の物だけを残す)・`cropHasPano`(パノラマが箱にかかるか。2026-11-06) |
| `src/renderer/view/pano-view-controller.ts` | 変更 | 点群の表示の印のグループを、クロップ中は箱にかかるものから選ぶ(`#select`) |
| `src/renderer/app/orient-icon.ts` | 新規 | 向きのボタンのアイコン(`sv-orient-icon`。BE の `BarIcon` の 4 つ) |
| `src/renderer/app/viewport.ts` | 変更 | 右上の道具に向きのボタンの組を置き、オービットのボタンをクロップ中は押した見た目で無効にする。`panoView.kind()` が `pano` になる effect で、`crop.active()` なら `crop.setEnabled(false)`(パノラマの表示へ入るとクロップを切る。2026-11-07) |
| `src/shared/test-probe.ts` | 変更 | `ProbeDollhouse.view`(今の視点の位置・方位・仰角) |
| `src/renderer/i18n/{ja,en}.json` | 変更 | `view.orientLabel`・`view.orientTop`・`view.orientBottom`・`view.orientSide`・`view.orientBird` |

### 45.2. `orbit-camera.ts` の足し分

```ts
export interface OrbitState { /* 既存の target・distance・yaw・pitch・fov */ readonly pitchMax?: number }
export const ORBIT_FREE_PITCH_MAX = 89.9;
export function orbitThrough(cam: CloudCamera, distance: number, pitchMax?: number): OrbitState;
```

- `orbitRotate`: 仰角を `ORBIT_PITCH_MIN`〜`start.pitchMax ?? ORBIT_PITCH_MAX` に留める。`pitchMax` は結果へそのまま引き継ぐ(`...start`)。
- `orbitThrough`: カメラ `cam` の位置と向きを変えないオービット。注視点 = 位置 + 視線 × `distance`、距離 `distance`、方位・仰角・画角は `cam` のもの。`pitchMax` を渡したときだけ持たせる。
- `orbitPan`・`orbitWheel` は `...o` で `pitchMax` を引き継ぐ(変更なし)。

### 45.3. `cloud-preset.ts`

```ts
export type OrientButton = 'top' | 'bottom' | 'side' | 'bird';
export const ORIENT_BUTTONS: readonly OrientButton[];          // ['top', 'bottom', 'side', 'bird']
export const ORIENT_PITCH: Readonly<Record<OrientButton, number>>; // top −89.9・bottom 89.9・side 0・bird −45
export const ORIENT_UP_PITCH = 89.9;
export const ORIENT_FALLBACK_M = 5;
export function orientCenter(cam: CloudCamera, boxCenter: Vec3 | null, centerHit: Vec3 | null, orbitTarget: Vec3 | null): Vec3;
export function orientAngles(cam: CloudCamera, button: OrientButton): { readonly yaw: number; readonly pitch: number };
export function orientDistance(cam: CloudCamera, center: Vec3): number;
export function orientFirstPerson(cam: CloudCamera, center: Vec3, yaw: number, pitch: number, distance: number): CloudCamera;
export function orientOrbit(cam: CloudCamera, center: Vec3, yaw: number, pitch: number, distance: number, maxDistance: number): OrbitState;
export function cropOrbitFrom(cam: CloudCamera, boxCenter: Vec3): OrbitState;
export function leaveFreeOrbit(o: OrbitState): OrbitState;
```

- `orientCenter`: `boxCenter ?? centerHit ?? orbitTarget ??(位置 + 視線 × ORIENT_FALLBACK_M)`。
- `orientAngles`: 仰角は `ORIENT_PITCH[button]`。方位は `cam.pitch >= ORIENT_UP_PITCH && button !== 'bottom'` なら `wrapYaw(cam.yaw + 180)`、そうでなければ `cam.yaw`。
- `orientDistance`: |位置 − center|。1e−6 未満なら `ORIENT_FALLBACK_M`。
- `orientFirstPerson`: 位置 center − d × `direction(yaw, pitch)`、方位 `wrapYaw(yaw)`、仰角 pitch、画角は `cam.fov`。
- `orientOrbit`: 注視点 center、距離 d を `ORBIT_MIN_DISTANCE`〜max(`ORBIT_MIN_DISTANCE`, maxDistance) に丸め、方位 `wrapYaw(yaw)`、仰角 pitch、画角 `cam.fov`、`pitchMax` は `ORBIT_FREE_PITCH_MAX`。
- `cropOrbitFrom`: t = max(`ORBIT_MIN_DISTANCE`,(boxCenter − 位置)・視線)として `orbitThrough(cam, t, ORBIT_FREE_PITCH_MAX)`。仰角が `ORBIT_PITCH_MIN` 未満・`ORBIT_FREE_PITCH_MAX` を超えるときは範囲へ丸める(一人称は ±89.99° まで向けるため)。
- `leaveFreeOrbit`: `pitchMax` を除き、仰角を min(pitch, `ORBIT_PITCH_MAX`) にした組。

### 45.4. `SiteViewController`

```ts
orient(button: OrientButton): boolean;
```

- `orient`: 視点が無い・パノラマの表示・平面図・入力を止めている間は偽。`navigator.cancel()`・`navigator.blur()` で押している途中の操作とキーを止める。回転の中心はクロップ中なら箱の中心、そうでなければ `pickAt(幅 / 2, 高さ / 2)` の点(`#shownAt` で箱の外と天井より上を除く)、オービットなら注視点、の順に `orientCenter` で決める。オービットの状態(クロップのオービットを含む)かクロップ中なら `navigator.setOrbit(orientOrbit(…, orbitMaxDistance), false)`、それ以外の一人称なら `navigator.set(orientFirstPerson(…))`。クロップ中に一人称の種類で押したときは、`viewport.ts` が押す前に `dollhouse.setCamera('orbit')` で種類もオービットへ替える(2026-11-06)。`#userMoved` を立ててすぐ選び直し、真を返す。
- `#syncCropCamera()`: 視点が無い・パノラマの表示・平面図の間は何もしない。クロップ中で、カメラの種類がオービットで(2026-11-06 に足した。一人称の種類ならクロップ中も何もしない)、ナビゲータの状態が一人称か `pitchMax` の無いオービットなら `setOrbit(#cropOrbit(今のカメラ, 箱の中心), false)`。`#cropOrbit` は `cropOrbitFrom` の距離が `orbitKeeping(今のカメラ, #keepingCenter(サイトの箱))` の距離より短ければ、その距離の `orbitThrough`(位置と向きはそのまま、`pitchMax` は保つ)に置き換え、平行投影の間は `#orthoOrbit`(§53.6)で見える高さを保つ(2026-11-06)。クロップしていない間に `pitchMax` を持つオービットなら、カメラの種類が一人称のときは `setFirstPerson(今のカメラ, false)`、オービットのときは `setOrbit(leaveFreeOrbit(…), false)`。
  - 例外: クロップしていない間に向きのボタンで置いたオービット(カメラの種類がオービット)は残す。このため、クロップを切ったときだけ後半を行う(`setCrop` が箱の有無の変化を見て `#syncCropCamera(true)` を呼ぶ。引数が偽のときは前半だけ)。
- `setCrop(box)`: `CropController.setCrop` の前後で箱の有無が変わったら `#syncCropCamera(true)`。箱を置き換えた(別の箱)だけなら視点を動かさない(リセットの `CropService.reset()` は 2026-11-08 に除いた)。
- `setCamera(kind, animate)`: クロップ中も視点を動かさずに種類を替える(2026-11-06。以前はクロップ中は覚えるだけだった)。`#matchCameraKind` はクロップ中にオービットへ替えるとき、平行投影なら `orbitThrough(今のカメラ, 見える高さを保つ距離, ORBIT_FREE_PITCH_MAX)`、透視なら `#cropOrbit(今のカメラ, 箱の中心)` を置く。一人称へ替えるときは今までどおり `orbitToCamera` の一人称。
- `#fit()`(最初の視点と、全体を表示を押す前の当て直し): 置く視点(オービットの視点の `orbitToCamera`、または `fitView` の一人称の視点)を求め、カメラの種類がオービットでクロップ中なら `setOrbit(cropOrbitFrom(その視点, 箱の中心), false)`。一人称ならクロップ中も一人称で置く(2026-11-06)。
- `#fitBox()`(全体を表示。§5.6.1): クロップ中は `cropCorners(箱)` を今の向きで収める。クロップのオービットの間は `fitOrbitState(状態, 結果, 真)`(`pitchMax` を保つ)、一人称ならクロップ中も一人称のまま結果の視点を置く(2026-11-06。クロップとカメラの種類は独立)。
- `fitPoints`・`fitSphere`: `navigator.set` の後に `#syncCropCamera(false)`。
- `setPanoMode(false)`・`setPlan(false)`: 戻した後に `#syncCropCamera(false)`。

### 45.5. `CloudNavigator.flyTo`

ナビゲータの状態が `pitchMax` を持つオービットなら、`setOrbit(orbitThrough(target, 今の距離, pitchMax), true)` で行き先の視点を通るオービットへ動かす(`VIEW_TRANSITION_MS` の補間)。`pitchMax` の無いオービットでは `setOrbit({ ...今のオービット, target: 行き先の位置 }, true)` で注視点を行き先の位置へ動かし、距離・方位・仰角・画角は保つ(2026-11-09。以前は何もせず、平行投影のオービットで 2D マップから動けなかった。機能設計 §20.3.7)。

### 45.6. `PanoViewController#select`

点群の表示の間(今のパノラマが無い)は、箱があれば `cropHasPano(箱, g.base.camera, g.base.floorZ)` が真のグループだけを `selectGroups` へ渡す(箱が無ければ全部。2026-11-06 に `filterInCrop(グループ, 箱, (g) => g.base.camera)` から改めた。機能設計 §45.4)。

```ts
export function cropHasPano(box: CropBox, camera: Vec3, floorZ: number): boolean;
```

`cropHasPano`(`crop-box.ts`): `camera − box.center` を `cropAxes(box)` の x・y の軸へ写した値が、それぞれ辺の長さの半分以内(境界を含む)で、区間 [min(floorZ, camera.z), max(floorZ, camera.z)] が [center.z − size.z / 2, center.z + size.z / 2] と重なれば(端が触れるのを含む)真。箱は鉛直の軸の周りだけ回るので、高さは z で比べる。

```ts
export function filterInCrop<T>(items: readonly T[], box: CropBox | null, at: (item: T) => Vec3): readonly T[];
```

`filterInCrop`(`crop-box.ts`): box が null なら items をそのまま(同じ参照で)返し、そうでなければ `cropContains(box, at(item))` が真のものだけの新しい配列を返す(2026-11-06 から `#select` は使わない。点で箱の内外を見る汎用の口として残す)。`#select` は描く前ごとに呼ばれ、組が変わったときだけ印を作り直すので、箱のドラッグにも追従する。deps の `site` に任意の `crop`(`Pick<CropController, 'box'>`)を足す(無ければ絞らない)。

### 45.7. 向きのボタンの UI

- `orient-icon.ts`: `@Component({ selector: 'sv-orient-icon' })`、入力 `name: OrientButton`。20 × 20 の viewBox に BE の `BAR_ICONS` の同じ名前の path を描く(線は `currentColor`・1.4、塗りは `currentColor` の不透明度 0.55)。
- (2026-11-07 に改めた)向きの選択肢は帯の「視点の操作」のパネルの向きの段(center-layout 詳細設計 §58.17 の `orientOps(ORIENT_BUTTONS, disabled)`。`view-orient-<名前>`、題 `view.orient<Name>`、下の名前 `view.ops.<名前>`、絵柄 `<sv-orient-icon>`)で、押すと `viewOp` から `orientAt(b)` を呼ぶ。無効の条件は `!dollhouse.canToggle() || (volume.measuring() && volume.plan()) || viewLock() !== 'none'`(スペースクリアのセッションの間も押せる)。次の項は 2026-11-07 より前の形。
- (2026-11-07 より前)`viewport.ts`: `.tools` の点群の表示の道具の組(`view-cloud-tools`)の後に、`@if (panoView.kind() === 'cloud')` で囲んで(2026-11-06)`<div class="modes orient" role="group" [attr.aria-label]="i18n.t('view.orientLabel')">` を置き、`ORIENT_BUTTONS` の順に `button.btn.icon-toggle`(`data-testid="view-orient-<名前>"`、title と aria-label は `view.orient<Name>`)を並べる。押すと `controller()?.orient(b)`。無効の条件は `!dollhouse.canToggle() || (volume.measuring() && volume.plan())`(パノラマの表示の間は出さないので条件に持たない)。
- オービットの選択肢(`view-orbit`。2026-11-07 から「視点の操作」のパネル): 押した見た目(`on`)は `dollhouse.isOrbit()`、クロップ中も押せる(2026-11-06 ユーザー指示。以前は `dollhouse.isOrbit() || crop.active()` で、`disabled` に `crop.active()` を足していた)。
- 向きのボタン: 押すと、クロップ中で一人称の種類なら `dollhouse.setCamera('orbit')` の後に `controller()?.orient(b)`(`orientAt(b)`)。

辞書:

| キー | ja | en |
|---|---|---|
| `view.orientLabel` | 視点の向き | View direction |
| `view.orientTop` | トップビュー | Top view |
| `view.orientBottom` | ボトムビュー | Bottom view |
| `view.orientSide` | サイドビュー | Side view |
| `view.orientBird` | バードビュー(45°) | Bird's-eye view (45°) |

### 45.8. 試験の口

`ProbeDollhouse` に `view: { position: [x, y, z]; yaw; pitch } | null`(ナビゲータの今のカメラ。視点が無ければ null)を足す。E2E は `orbit`(状態の種類と注視点)と `view` で、クロップのオービットと向きのボタンの結果を数値で読む。

### 45.9. E2E の見本

`e2e/crop-view.spec.ts`。偽 IVION の Alpha 現場でクロップを入れて画面が動かないこと・オービットになること、4 つの向きのボタンの仰角と距離、箱の外の印、クロップ中の画面の写しを撮る。
