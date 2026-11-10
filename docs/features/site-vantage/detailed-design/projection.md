<!-- detailed-design.md のパーツ(53. 点群の表示の透視と平行投影の切り替え)。節番号(§)は通し番号。目次: ../detailed-design.md -->

## 53. 点群の表示の透視と平行投影の切り替え

上位は機能設計 §53(functional-design/projection.md)。値と振る舞いの正はそちらで、ここにはファイル・関数・配線だけを書く。縮尺の持ち方・初めの縮尺・ホイールの倍率と範囲は IVION 12.1.6 のバンドル(`OrbitCameraController` の `updateCamera`・`zoomTo`・`clampDistance`、`updateOrthographicCameraParameters`、`enableOrthographicMode`)に揃える。移植元は BE の `src/renderer/view/cloud-camera.ts`(`orthoHeight`・`screenRay`・`metersPerPx`)、`cloud-preset.ts`(`switchProjection`・`backToPerspective`・`OrthoEntry`)、`view-controller.ts` の `setProjection`、`view-engine.ts` の 2 つのカメラ。平行投影のカメラの切り替えと LOD・エッジの強調・印の深度の比較は、体積の計測の平面図(§11.7)の `ViewCameras.activeCamera` と各部品の平行投影の分岐をそのまま使う。

### 53.1. ファイル構成

| ファイル | 変更 | 責務 |
|---|---|---|
| `src/renderer/view/cloud-camera.ts` | 変更 | `CloudCamera.orthoMpp`(任意。在れば平行投影)・`ORTHO_DEPTH_M`・縮尺の定数と換算(§53.2)・`cameraMetersPerPx`・`screenRay`。`screenRayDir`・`projectToScreen` の平行投影の分岐 |
| `src/renderer/view/orbit-camera.ts` | 変更 | `orbitToCamera(o, ortho)` が縮尺を持たせる。`interpolateCamera` が縮尺を補間する。平行投影のホイール `orthoWheelFactor`・`orthoOrbitWheel`・`orthoZoomAt` と `clampOrthoDistance` |
| `src/renderer/view/cloud-preset.ts` | 変更 | `ProjectionEntry`・`sameNavState`(透視へ戻すときに切り替える前の視点へ戻すかの判定) |
| `src/renderer/view/cloud-navigator.ts` | 変更 | `ortho`・`setOrtho`・`firstPersonOrthoMpp`。状態を描く CloudCamera へ写すときに平行投影にし(オービットも一人称も)、写すたびに `deps.projected` を呼ぶ |
| `src/renderer/view/view-engine.ts` | 変更 | `ViewCameras.orthoCamera`・`setCloudOrtho`・`writeOrthoCamera`。`activeCamera` は平面図 > 点群の平行投影 > 透視 |
| `src/renderer/view/fit-box.ts` | 変更 | `fitBoxView` の平行投影は描く面の高さ(px)を受けて縮尺 `orthoMpp` を返す |
| `src/renderer/view/pane-view.ts`・`src/renderer/app/pane-3d.ts` | 変更 | 副ペインの平行投影も縮尺で持ち、ペインの px で範囲を写す。副ペインの見える高さが要る所(立面の矩形の取っ手・視錐台の深さ)は `orthoViewHeight(縮尺, ペインの高さ)` |
| `src/renderer/view/site-view-controller.ts` | 変更 | `projection`・`setProjection`・`#syncProjection`。拾う・写す・選び直す・取っ手・印の口を `activeCamera` と `screenRay` に替える |
| `src/renderer/view/pick.ts` | 変更 | `PickQuery.ortho`・`pickDepth`・`pickCloudPoint` の平行投影の分岐 |
| `src/renderer/view/model3d/mesh-pick.ts`・`src/renderer/bim/bim-pick.ts` | 変更 | 奥行きを `pickDepth` で求める |
| `src/renderer/view/measure-controller.ts` | 変更 | `MeasureCamera.ray`・`MeasureCamera.ortho`(任意)をピックへ渡す |
| `src/renderer/view/crop-box.ts`・`crop-controller.ts` | 変更 | `frustumCorners`・`placeCropHandles`・`cursorRay` の平行投影の分岐。取っ手の大きさを `cameraMetersPerPx` で求める |
| `src/renderer/view/pano-discs.ts`・`pano-view-controller.ts` | 変更 | 印の最小の px と画面への写しの平行投影の分岐。写しに `activeCamera` を使う |
| `src/renderer/view/plate-markers.ts` | 変更 | 最小の px の式を平行投影では奥行きで掛けない |
| `src/renderer/view/model3d/gizmo.ts` | 変更 | 平行投影の間の大きさを見える高さから決める |
| `src/shared/bridge-api.ts`・`src/main/settings-store.ts`・`src/renderer/services/settings.service.ts` | 変更 | 設定 `projection`(`'perspective'`・`'ortho'`。既定 `'perspective'`) |
| `src/renderer/app/viewport.ts` | 変更 | `view-projection` の選択肢(2026-11-07 から「視点の操作」のパネル。center-layout 詳細設計 §58.17)、設定から `setProjection` を呼ぶ effect、オービットのボタンの押した見た目と無効 |
| `src/shared/test-probe.ts` | 変更 | `ProbeDollhouse.projection`・`ProbeDollhouse.orthoMpp` |
| `src/shared/project-api.ts`・`src/renderer/services/project-ports.ts`・`src/renderer/services/site.service.ts` | 変更 | 視点のアイテムの縮尺 `SavedView.orthoMpp` と、縮尺を持つ前の版の見える高さ `orthoHeight` の読み替え(§63.2・§63.6) |
| `src/renderer/i18n/{ja,en}.json` | 変更 | `view.projectionTitle`(2026-11-06 にボタンをアイコンにして、文字のボタンの鍵 projectionOrtho を消した) |

### 53.2. `cloud-camera.ts` の足し分

```ts
export interface CloudCamera { /* 既存の position・yaw・pitch・fov */ readonly orthoMpp?: number }
export const ORTHO_DEPTH_M = 300;
export const ORTHO_MPP_PER_DISTANCE = 1 / ORTHO_DEPTH_M;   // IVION の DISTANCE_TO_RESOLUTION_FACTOR
export const ORTHO_MPP_MIN = 0.00025;                      // IVION の ORTHOGRAPHIC_MIN_ZOOM_PROXY(0.075 m)÷ 300
export const ORTHO_MPP_MAX = 1000 / ORTHO_DEPTH_M;         // IVION の MIN_ZOOM(1,000 m)÷ 300
export const ORTHO_INITIAL_MPP = 20 / ORTHO_DEPTH_M;       // IVION の enableOrthographicMode の距離 10 + 10 m ÷ 300
export const ORTHO_WHEEL_BASE = 1.1;                       // IVION の 1 + ORTHOGRAPHIC_WHEEL_STEP
export const ORTHO_WHEEL_DIVISOR = 40;                     // IVION の getMouseWheelDelta の割り
export const ORTHO_NEAR_M = 0.1;
export const ORTHO_FAR_M = 20_000;
export function clampOrthoMpp(mpp: number): number;                                // [ORTHO_MPP_MIN, ORTHO_MPP_MAX]
export function orthoMppAt(distance: number): number;                              // distance ÷ 300
export function orthoDistanceOf(mpp: number): number;                              // mpp × 300
export function orthoViewHeight(mpp: number, heightPx: number): number;            // mpp × max(1, heightPx)
export function orthoMppMatching(fov: number, depth: number, heightPx: number): number;  // clampOrthoMpp(metersPerPx(fov, depth, heightPx))
export function depthMatchingMpp(mpp: number, fov: number, heightPx: number): number;    // mpp × max(1, heightPx) ÷ (2 tan(fov ÷ 2))
export function orthoDistanceMatching(fov: number, depth: number, heightPx: number): number; // orthoDistanceOf(orthoMppMatching(fov, depth, heightPx))
export function cameraMetersPerPx(cam: Pick<CloudCamera, 'fov' | 'orthoMpp'>, depth: number, heightPx: number): number;
export function screenRay(cam: CloudCamera, x: number, y: number, width: number, height: number): { readonly origin: Vec3; readonly dir: Vec3 };
```

- `orthoMpp` が在る CloudCamera は平行投影で、`position` は視点(注視点 − 視線 × 距離)とし、縮尺(画面の 1 px あたりの m)は `orthoMpp`。無ければ透視。見える範囲は呼び手が描く面の px から決めるので(半高 = `orthoMpp × 高さ ÷ 2`、半幅 = `orthoMpp × 幅 ÷ 2`)、窓の大きさを変えても縮尺は変わらない。
- `cameraMetersPerPx`: 平行投影は `orthoMpp`(奥行きと高さを使わない)、透視は `metersPerPx(fov, depth, heightPx)`。
- `orthoMppMatching`: 奥行き depth の物が透視と同じ見かけになる縮尺(全体を表示・寄せる操作の一人称で使う)。`depthMatchingMpp` はその逆で、透視へ戻すときの一人称の奥行き。`orthoDistanceMatching` はその縮尺のオービットの距離で、透視の式で求めた収める・寄せる距離を平行投影のオービットへ写す。
- `screenRay`: 透視は起点を `position`、向きを `screenRayDir`。平行投影は向きを視線とし、起点を `position + 右 × nx × 半幅 + 上 × ny × 半高 − 視線 × ORTHO_DEPTH_M`(nx・ny は −1〜1 の画面の位置)。起点は描く平行投影のカメラの面(§53.6)にあり、視点の後ろの物にも届く。
- `screenRayDir`: 平行投影は視線を返す。
- `projectToScreen`: 平行投影は x・y を右・上の成分 ÷ 半幅・半高で求め、`depth` は視点からの視線の向きの奥行き(負にもなる)。

### 53.3. `orbit-camera.ts`・`cloud-preset.ts` の足し分

```ts
export function orbitToCamera(o: OrbitState, ortho = false): CloudCamera; // ortho なら orthoMpp = orthoMppAt(o.distance)
export function orthoWheelFactor(deltaY: number): number;                 // ORTHO_WHEEL_BASE ** (deltaY ÷ ORTHO_WHEEL_DIVISOR)
export function clampOrthoDistance(distance: number): number;             // orthoDistanceOf(clampOrthoMpp(orthoMppAt(distance)))
export function orthoOrbitWheel(o: OrbitState, deltaY: number): OrbitState;
export function orthoZoomAt(cam: CloudCamera, mpp: number, x: number, y: number, width: number, height: number, deltaY: number): CloudCamera;
export interface ProjectionEntry { readonly before: NavState; readonly after: NavState; readonly box: CropBox | null; readonly mpp: number | null }
export function sameNavState(a: NavState | null, b: NavState | null): boolean;
```

- `interpolateCamera(a, b, t)`: b が `orthoMpp` を持てば、a も持つときは線形に補間し、持たなければ b の値とする。b が持たなければ持たせない。
- `orthoOrbitWheel`: 距離に `orthoWheelFactor(deltaY)` を掛けて `clampOrthoDistance` で挟む(注視点・向きは変えない)。
- `orthoZoomAt`: 縮尺 m1 = `clampOrthoMpp(mpp × orthoWheelFactor(deltaY))` とし、カーソルの画面の中央からの px(右 dx = x − 幅 ÷ 2、上 dy = 高さ ÷ 2 − y)に `mpp − m1` を掛けた分だけ位置を `右 × dx × (mpp − m1) + 上 × dy × (mpp − m1)` ずらし、`orthoMpp` を m1 にした CloudCamera を返す(向き・画角は変えない)。
- `sameNavState`: 種類と、一人称なら CloudCamera の各値、オービットなら OrbitState の各値(`pitchMax` を含む)が `===` で一致するとき真。null どうしは偽。
- `ProjectionEntry` は透視から平行投影へ切り替えたときの控えで、`before` は切り替える前の状態、`after` は切り替えた直後の状態、`box` はその時のクロップの箱、`mpp` は一人称の縮尺(一人称でなければ null)。

### 53.4. `CloudNavigator`

```ts
get ortho(): boolean;
setOrtho(on: boolean): void;
// CloudNavigatorDeps に足す
projected?(cam: CloudCamera): void;
```

- `#ortho`(既定は偽)と一人称の縮尺 `#fpOrthoMpp`(既定は null)は `clear` で捨てない(選んだ投影はサイトをまたぐ)。`firstPersonOrthoMpp` で読める。
- 状態から描く CloudCamera への写し(`cameraOf`)は、オービットなら `orbitToCamera(orbit, this.#ortho)`、一人称なら平行投影の間は位置と向きのまま `orthoMpp` に `#fpOrthoMpp`(null なら `ORTHO_INITIAL_MPP`)を持たせ、透視の間は持たせない。一人称の状態は `orthoMpp` を外して持つ(`#applyState` が外す。`sameNavState` の比べ方を変えない)。
- `setOrtho(on, firstPersonMpp?)`: 渡した縮尺で `#fpOrthoMpp` を替える。投影も縮尺も同じなら何もしない。切り替えの動きを捨て、今の状態を写し直す(利用者の操作として数えない)。
- 平行投影の平行移動の 1 px の長さは、オービットも一人称も今のカメラの `orthoMpp`。
- 平行投影のオービットのホイールは `orthoOrbitWheel(orbit, deltaY)`(透視は今までどおり `orbitWheel`)。
- 一人称の平行投影のホイールは `orthoZoomAt(cam, cam.orthoMpp, x, y, 幅, 高さ, deltaY)` で、`#fpOrthoMpp` も返った縮尺に替える。見回し・移動のキー・慣性は透視の一人称と同じ。
- `#apply` は three の透視のカメラへ写した後、`deps.projected?.(cam)` を呼ぶ。

### 53.5. `ViewCameras`・`ViewEngine`

```ts
readonly orthoCamera: OrthographicCamera;                 // up は +z
setCloudOrtho(cam: CloudCamera | null): void;            // null で透視へ戻す
export function writeOrthoCamera(cam: CloudCamera, camera: OrthographicCamera, widthPx: number, heightPx: number): void;
export { ORTHO_NEAR_M };                                  // cloud-camera.ts の値を出し直す
```

- `activeCamera`: 平面図の間は平面図のカメラ、そうでなく `setCloudOrtho` が CloudCamera を持てば `orthoCamera`、どちらでもなければ透視のカメラ。
- `writeOrthoCamera`: 位置を `cam.position − 視線 × ORTHO_DEPTH_M`、向きを `writeCloudCamera` と同じ(上の軸で lookAt してから up を +z に戻す)、`top = −bottom = max(1, heightPx) × orthoMpp ÷ 2`、`right = −left = max(1, widthPx) × orthoMpp ÷ 2`(IVION の `updateOrthographicCameraParameters` と同じ)、`zoom = 1`、`near = ORTHO_NEAR_M`、`far = ORTHO_FAR_M`。
- `ViewCameras` は `resize(width, height)` で描く面の px を覚え、平行投影の間は同じ縮尺のまま範囲をその px で当て直す(縮尺は変えない)。`ViewEngine.setCloudOrtho` は `cameras.setCloudOrtho` の後に描き直しを求める。
- 副ペイン(`PaneView`)も同じく、`projected` と `syncSize` でペインの px(`size()`)を `writeOrthoCamera` へ渡す。

### 53.6. `SiteViewController`

```ts
get projection(): CloudProjection;               // 'perspective' | 'ortho'
setProjection(p: CloudProjection): void;
```

- `#projection`(既定 `'perspective'`)と `#projectionEntry: ProjectionEntry | null`。平行投影が効くのは `#projection === 'ortho'` で、パノラマの表示・平面図の間でないとき(`#orthoActive`)。
- ナビゲータの `projected(cam)` で `engine.setCloudOrtho(cam.orthoMpp === undefined ? null : cam)` を呼ぶ。
- `setProjection(p)`: 同じなら何もしない。`#projection` を替え、ナビゲータの押している途中の操作を取り消し、`#syncProjection(true)` の後に `reselectNow`。
- `#syncProjection(changed)`: 視点・サイトの箱が無い・パノラマの表示・平面図の間は `navigator.setOrtho(選んだ投影)` だけ。カメラの種類は変えない(2026-11-06)。
  - 平行投影へ: 状態が一人称なら縮尺を、changed でなく `firstPersonOrthoMpp` があればその値、そうでなければ `ORTHO_INITIAL_MPP` とし、`navigator.setOrtho(真, 縮尺)`。状態がオービットなら、changed でクロップ中でなく固定(`viewLock`)も無ければ距離を `orthoDistanceOf(ORTHO_INITIAL_MPP)`(20 m)に、そうでなければ `clampOrthoDistance(距離)` にし、変わるときだけ注視点と向きを保って `setOrbit`。changed なら控え `{before, after, box: クロップの箱, mpp: 一人称なら firstPersonOrthoMpp、でなければ null}` を持つ。
  - 透視へ(changed): 控えがあり、`box` が今の箱と同じ参照で、`after` と今の状態が `sameNavState` で同じで、一人称なら `mpp` も今の縮尺と同じなら、`setOrtho(偽)` の後に控えの `before` を置く。そうでなく一人称なら、平行投影のまま `t = orbitKeeping(cam, #keepingCenter(site)).distance` を求めてから `setOrtho(偽)` し、位置を `位置 + 視線 × (t − depthMatchingMpp(縮尺, 画角, 描く面の高さ))` へ動かした一人称を置く。オービットなら `setOrtho(偽)` の後、カメラの種類が一人称でクロップ中でなければ `orbitToCamera(今のオービット)` の一人称を置く。控えは捨てる。changed でなければ `setOrtho(偽)` だけ。
- 平行投影とカメラの種類は独立:
  - `setCamera(kind)`: クロップ中だけ種類を覚えて視点を変えない(平行投影の間も種類を替える。2026-11-06)。平行投影の間の一人称 → オービットは、`orbitKeeping(cam, #keepingCenter(site))` の注視点で、距離を `orthoDistanceOf(firstPersonOrthoMpp)` にしたオービット(クロップ中は `orbitThrough(cam, orthoDistanceOf(firstPersonOrthoMpp), ORBIT_FREE_PITCH_MAX)`)。オービット → 一人称は `setOrtho(真, orthoMppAt(距離))` の後に `orbitToCamera(今のオービット)` の一人称。
  - `#syncCropCamera`: クロップを入れても一人称の種類なら一人称のまま。クロップを切ったとき、カメラの種類が一人称なら(平行投影の間も)一人称へ戻し、平行投影の間は `setOrtho(真, orthoMppAt(距離))` で縮尺を保つ。
  - `#fit`(最初の視点と、全体を表示を押す前の当て直し): カメラの種類がオービットならオービットの視点、一人称なら `fitView` の一人称を `#setFirstPerson(cam, サイトの箱の中心)` で置く。
  - `#fitBox`(全体を表示。§5.6.1): 平行投影の間は `fitBoxView(頂点, cam, aspect, 描く面の高さ)` で縮尺(`fitBoxOrthoHeight` の見える高さ ÷ 描く面の高さを範囲に挟んだもの)と距離(縮尺 × 300)を決め、一人称は `setOrtho(真, 縮尺)`、オービットは `fitOrbitState` でその距離にする。`#orthoOrbit` の控えの縮尺は当てない。
  - `#setFirstPerson(cam, center)`: 平行投影の間は `setOrtho(真, orthoMppMatching(画角, orbitKeeping(cam, center).distance, 描く面の高さ))` の後に一人称を置く。透視の間は一人称を置くだけ。
  - `setLook(cam)`: `cam.orthoMpp` が在り平行投影が効いていれば `setOrtho(真, cam.orthoMpp)` の後に一人称を置く(視点のアイテムの縮尺。§63.6)。
  - `fitSphere`・`fitPoints`(`#placeView`): 平行投影のオービットの間は、求めた一人称の視点を `orbitKeeping(視点, 球の中心・点の重心)` のオービットにし、距離を `orthoDistanceMatching(画角, その距離, 描く面の高さ)` に替えて置き(注視点と向きはそのまま)、そうでなければ `#setFirstPerson(視点, 中心)`。
  - 平行投影のオービットで収める距離を `fitView`・`orbitView` の透視の式で求める所(`#fit` のオービット、`#placeLock` のサイドの一人称からの距離、`PaneView.fit` のオービットと `#placeLock` のサイド)は、距離を `orthoDistanceMatching(画角, 求めた距離, 描く面の高さ)` に替える(収める範囲を透視と同じにする)。
  - `setPanoMode(真)` で `navigator.setOrtho(偽)`(パノラマの表示は透視)。`setPanoMode(false)`・`setPlan(false)`: `#syncCropCamera` の後に `#syncProjection(false)`。
- 縮尺を保つ(`#orthoOrbit`): `projected(cam)` で平行投影の縮尺を `#orthoMppMemo` に覚える。`#syncCropCamera` のクロップのオービットは、`#orthoActive` で控えがあれば、控えの縮尺になる距離(`orthoDistanceOf(縮尺)`)が求めた距離より長いときその距離の `orbitThrough` に置き換える(位置と向きは変えず注視点だけ視線の先へ)。箱の中心が視点の近く・後ろ(パノラマから戻ったときなど)で距離が 0.5 m に落ち、縮尺が 0.0017 m/px に縮んで極端に寄るのを防ぐ。`fitSphere`・`fitPoints` の収める視点には当てない(収める距離が見える高さを決める)。
- 拾う・写す口:
  - `pickQuery`: 光線は `screenRay`。平行投影の間は `viewProjection` を `activeCamera` から作り、`near` を 0、`ortho` を `{ metersPerPx: cameraMetersPerPx(cam, 1, 高さ) }`(= 縮尺)にする。
  - `#measureCamera`: `activeCamera` の行列と近い面、`ray`(`screenRay`)、平行投影の間は `ortho`。
  - `projectPoint`・`panoScreenMarkers`・`plateScreenRects`・`poiScreenPosition(s)`・`#pick`: `activeCamera` の行列で写す。奥行きはビューの行列の z の符号を替えたもの(透視では同次座標の w と同じ)で、近い面より手前を除く。
  - `#poiHidden`: 平行投影の間は、当たった点と POI の視線の向きの奥行き(`pickDepth`)で比べる。
  - `reselectNow`: 平面図とパノラマの表示の間でなければ `activeCamera` で選び直す(平行投影の LOD は平面図と同じ `lod-selector.ts` の分岐)。
  - プレートの印の最小の px: 平行投影の間は `setPxToWorld(cameraMetersPerPx(cam, 1, 高さ))`。
  - クロップの取っ手の近い面: 平行投影の間は `−ORTHO_DEPTH_M`(視点の後ろの取っ手も出す)。
  - `initialCropBox`: 透視と同じく、オービットなら注視点、一人称ならカメラの位置を中心にした `cropBoxAt`(§10.6。2026-11-06 に視錐台の共通部分を囲む形から改めた)。`frustumCorners` の平行投影の分岐は残す(UT-6308)。
  - `camera`(3D モデルのギズモ・取っ手の向き)は `activeCamera` を返す(型は `PerspectiveCamera | OrthographicCamera`)。

### 53.7. 拾う(`pick.ts`)

```ts
export interface PickQuery { /* 既存 */ readonly ortho?: { readonly metersPerPx: number } }
export function pickDepth(query: Pick<PickQuery, 'viewProjection' | 'ray' | 'ortho'>, p: Vec3): number;
```

- `pickDepth`: 平行投影は `(p − ray.origin)・ray.direction`、透視は `viewProjection` の同次座標の w。
- `pickCloudPoint` の平行投影: ノードの外接球が、光線の直線から `外接球の半径 + radius × 1.5 × metersPerPx` 以内にあるノードだけを見る。点は画面の位置で半径の内側かを先に見て、内側の点だけサイト座標へ移して `pickDepth` を求め、最も小さいものを選ぶ(w は平行投影では 1 なので奥行きに使わない)。
- `mesh-pick.ts`・`bim-pick.ts` は交点の奥行きを `pickDepth` で求める(透視では今までの `viewDepth` と同じ値)。
- 描画で描かない点を拾わない(詳細設計 §12.12.3): 平行投影の間のドールハウスの裏側は `ray.direction`(視線の向き)で判定し、範囲(`uRangeFar`)は透視だけなので当てない。シェーダも平行投影では視線の向きで判定する(§12.12.2)。

### 53.8. 取っ手(`crop-box.ts`・`crop-controller.ts`)

- `frustumCorners(cam, width, height, near, far)`: 平行投影は、近い面・遠い面の四隅の半高を `orthoMpp × 高さ ÷ 2`(奥行きによらない)、半幅を半高 × 幅 ÷ 高さとする。
- `placeCropHandles`: 円弧の半径は `cameraMetersPerPx(cam, 奥行き, 高さ)`。平行投影では、円弧の面の向きの判定に使う視点の向き(`eye`)を視線の逆向きとする(円弧の高さは透視と同じく箱の中心)。
- `cursorRay`: `screenRay`。
- `CropController.prepareFrame`: 層の `metersPerPx(depth)` を `cameraMetersPerPx(cam, depth, 高さ)` にする。

### 53.9. 印と 3D モデルのギズモ

- `PanoDiscs.update(camera, heightPx)`: 平行投影は 1 px の長さを `(top − bottom) ÷ zoom ÷ heightPx` として `discScale` で最小の px へ広げる(透視は今までどおり距離から)。
- `PanoDiscs` の画面への写し: 平行投影は x・y をビューの座標 ÷ 半幅・半高で求め、半径の px を同じ 1 px の長さで求める。奥行きはビューの z の符号を替えたもの。`PanoViewController.screenMarkers`・`screenSubs` は `activeCamera` で写す。
- `plate-markers.ts` の頂点シェーダ: 最小の大きさは平行投影(`projectionMatrix[3][3] == 1.0`)では `PLATE_MARKER_MIN_PX × uPxToWorld`、透視は今までどおり奥行きを掛ける。
- `Gizmo.update(camera)`: 平行投影(`isOrthographicCamera`)は大きさを `(top − bottom) ÷ zoom × GIZMO_ORTHO_SIZE_FACTOR`(0.2。mmview2 `cad-transform-gizmo.ts` の `ORTHO_SIZE_FACTOR` と同じ。スペースクリアのギズモと同じ部品なので両方に効く。§62.17.1)とする。
- `Gizmo.begin`・`Gizmo.drag` のドラッグの平面との交点: 平行投影の光線は、画面の点の近い面(NDC の z = −1 を `unproject`)を起点に、カメラの視線の向きへ平行に作る。平面の向きを決める視線もカメラの向きから採る(画面のどこでも同じ)。透視は今までどおりカメラの位置から画面の点の遠い面へ向ける。透視の形の光線を平行投影に使うと、視点の深さでのずれが「カメラから視点までの距離 ÷ 遠い面」の割合に縮み、ドラッグ量どおりに動かない。

### 53.10. 設定と画面

- `AppSettings.projection: CloudProjection`(`'perspective' | 'ortho'`)、`SettingsPatch.projection?`。`parseSettingsPatch` は 2 つのどちらかでなければ拒む。`SettingsStore` の読み直しは値が無い・不正なら `'perspective'`。`mergeSettings` は他の表示の設定と同じく上書きする。
- `Viewport`: 上部の帯の「視点の操作」のパネルのカメラの段(center-layout 詳細設計 §58.17。2026-11-07 に帯の点群の表示の道具の組のボタンから移した)の「オービット」の右に選択肢 `view-projection`(インライン SVG の平行投影の箱、下の名前 `view.ops.ortho`、title と aria-label は `view.projectionTitle`)を置く。「視点の操作」ごと点群の表示の間だけ出す。押した見た目(`on`)は設定が `'ortho'`、`disabled` は `noBox || plan`(サイトの箱が無い・平面図)、押すと `settings.patch({ projection })`。オービットのボタンの押した見た目と無効の条件に平行投影を含めない(平行投影の間もオービットを入切できる。2026-11-06)。effect が設定の `projection` を `controller.setProjection` へ渡す。
- 試験の口: `ProbeDollhouse.projection`(ナビゲータの `ortho` から `'ortho'`・`'perspective'`)と `orthoMpp`(今の CloudCamera の `orthoMpp`。無ければ null)。副ペインの口の `camera.orthoMpp` も同じ。

### 53.11. 点の大きさ(`cloud-material.ts`・`point-size.ts`)

- 頂点シェーダの減衰は、透視では今までどおり奥行き `−mv.z` で割り、平行投影(`projectionMatrix[3][3] == 1`)では割らない(`depth = 1`)。`P[1][1] = 2 ÷ 見える高さ`(見える高さ = 縮尺 × 描く面の高さ)なので `px = 幅 × H ÷ orthoHeight`(幅 ÷ 画面の 1 px の長さ)になり、挟む範囲 `[2, 50] × 画素比` は透視と同じ。固定は方式のとおり `uFixedPx × 画素比`。
- `orthoAttenuatedPointPx(size, heightPx, orthoHeight, pixelRatio)`: シェーダと同じ式の純関数(試験が参照する)。`orthoHeight` が 0 以下なら上限。
- 体積の計測の平面図(§10.4)も同じシェーダなので、減衰の方式なら拡大・縮小で点の画素数が変わる(2026-11-06 まで平行投影は方式によらず固定の式だった。§12.13)。

### 53.12. 定数

| 名前 | 値 | 置き場 |
|---|---|---|
| `ORTHO_DEPTH_M` | 300 m(平行投影のカメラを視点の後ろに置く距離。光線の起点。IVION の `ORTHOGRAPHIC_CAMERA_PROJECTION_DISTANCE`) | `cloud-camera.ts` |
| `ORTHO_NEAR_M` | 0.1 m(IVION と同じ) | `cloud-camera.ts`(`view-engine.ts` からも出す) |
| `ORTHO_FAR_M` | 20,000 m(IVION と同じ) | `cloud-camera.ts` |
| `ORTHO_MPP_PER_DISTANCE` | 1 / 300(オービットの距離から縮尺への係数。IVION の `DISTANCE_TO_RESOLUTION_FACTOR`) | `cloud-camera.ts` |
| `ORTHO_MPP_MIN`・`ORTHO_MPP_MAX` | 0.00025 m/px・1,000 ÷ 300 m/px(IVION の `ORTHOGRAPHIC_MIN_ZOOM_PROXY` 0.075 m と `MIN_ZOOM` 1,000 m を 300 で割ったもの) | `cloud-camera.ts` |
| `ORTHO_INITIAL_MPP` | 20 ÷ 300 = 1/15 m/px(IVION の `enableOrthographicMode` の `ORBITING_DISTANCE_FOR_ORTHOGRAPHIC_CAMERA` 10 m と `applyPositionFromFirstPersonCameraController` の既定の 10 m の和を 300 で割ったもの) | `cloud-camera.ts` |
| `ORTHO_WHEEL_BASE`・`ORTHO_WHEEL_DIVISOR` | 1.1・40(IVION の `zoomTo` の `(1 + ORTHOGRAPHIC_WHEEL_STEP) ** I` と `getMouseWheelDelta` の deltaY ÷ 40) | `cloud-camera.ts` |
| `GIZMO_ORTHO_SIZE_FACTOR` | 0.2 | `model3d/gizmo.ts` |

### 53.13. なぜその構造か

- 平行投影の状態はナビゲータの旗 1 つにし、`OrbitState` に持たせない: オービットを置く経路(全体を表示・クロップ・向きのボタン・計測の前の視点の戻し)が多く、どの経路も旗を引き継げば平行投影が保たれる。オービットの縮尺を距離から決めるので(IVION と同じ 距離 ÷ 300)、オービットを置く経路は距離を置くだけで縮尺も決まる。
- 縮尺(m/px)で持ち、見える高さで持たない: IVION 12.1.6 が resolution(m/px)で持ち、範囲を 画面の px × resolution で決めるため。見える高さで持つと、窓の高さを変えるたびに絵が拡大・縮小する。縮尺で持てば窓の大きさを変えても物の画面の大きさは変わらず、見える範囲だけが変わる。
- 平行投影のカメラを視点の 300 m 後ろに置き、近い面 0.1 m・遠い面 20 km にする(IVION 12.1.6 と同じ): 近い面を正にでき、拾う・写す・印の口が今までの「近い面より手前を除く」の判定のまま動く。深度は線形なので 20 km でも 1.2 mm の分解能がある。カメラを遠く(以前は 10 km)に置くと、シェーダのビュー座標が大きくなって float32 の刻みが 1 mm ほどになり、面の向きを画素の差分から求める材質(法線の無い GLB・OBJ・3MF・メッシュ化の層の `flatShading`)に縞が出る。
- 透視のカメラ(`engine.camera`)は平行投影の間も視点の位置と向きで書き続ける: パノラマの表示の写真の球の置き方・遠い面の計算・取っ手の向きが透視のカメラを読むため。

### 53.14. 単体試験の対象とカバレッジの除外

| 単位 | 対象 | 入力の作り方 |
|---|---|---|
| 純関数 | `cloud-camera.ts`・`orbit-camera.ts`・`cloud-preset.ts`・`pick.ts`・`crop-box.ts` の平行投影の分岐 | CloudCamera と OrbitState の組、描いているノードの偽物 |
| ナビゲータ | `CloudNavigator.setOrtho`・写し・ホイール | 既存の cloud-navigator.test.ts の偽の frames と PerspectiveCamera |
| カメラ | `ViewCameras.setCloudOrtho`・`activeCamera`・`writeOrthoCamera` | three の OrthographicCamera(WebGL を持たない) |
| 配線 | `SiteViewController.setProjection`・`#syncProjection`・`pickQuery`・`setCamera` | 既存の site-view-controller.test.ts の controllerHarness |
| 設定 | `parseSettingsPatch`・`SettingsStore` の読み直し・`mergeSettings` | 値の組 |
| 画面 | ボタンの原文と辞書 | `viewport.ts` と `public/i18n/{ja,en}.json` の原文 |

- 除外: `Viewport` の effect の配線と押下、シェーダ(`plate-markers.ts`)、`PanoDiscs` の three の描画は単体試験で数えず、E2E(`e2e/projection.spec.ts`)で見る。

### 53.15. 対応関係

| 機能設計 § | 実装対象 | 本章 |
|---|---|---|
| §53.2 | `cloud-navigator.ts`・`site-view-controller.ts`・`cloud-preset.ts`・`orbit-camera.ts` | §53.3・§53.4・§53.6 |
| §53.3 | `cloud-camera.ts`・`view-engine.ts`・`pick.ts`・`crop-box.ts`・`pano-discs.ts`・`plate-markers.ts`・`gizmo.ts` | §53.2・§53.5・§53.7〜§53.9 |
| §53.4・§53.5 | `viewport.ts`・`bridge-api.ts`・`settings-store.ts`・`settings.service.ts` | §53.10 |
