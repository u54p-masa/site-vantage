<!-- detailed-design.md のパーツ(§21 パノラマの表示と 2D フロアマップ)。節番号(§)は通し番号。目次: ../detailed-design.md -->

## 21. パノラマの表示と 2D フロアマップ

機能設計 §20 を実装の単位へ落とす。要件は §3.20(REQ-310〜REQ-323)。

### 21.1. ファイル構成

| ファイル | 新規 / 変更 | 中身 |
|---|---|---|
| `src/shared/viewer-api.ts` | 新規 | チャネル `VIEWER_CHANNELS`・DTO・定数・引数の検証・`ViewerBridge` |
| `src/shared/bridge-api.ts` | 変更 | `SiteVantageBridge` が `ViewerBridge` を継ぐ |
| `src/preload/preload.ts` | 変更 | 3 つの口を足す |
| `src/main/viewer/viewer-service.ts` | 新規 | `ViewerService`(一覧・写真・地図。サイトの開閉の口) |
| `src/main/viewer/gridmap.ts` | 新規 | `parseGridmapYaml`・`gridmapYamlPath`・`readFloorMaps` |
| `src/main/viewer/viewer-ipc.ts` | 新規 | `registerViewerIpc` |
| `src/main/ai/pano-protocol.ts` | 変更 | 要求 `viewPano` と応答 `viewPano` |
| `src/main/site-session.ts` | 変更 | `gridmapPath(datasetId)`(datasets の行の `gridmap_filename` を接頭辞の下のパスへ直したもの) |
| `src/main/cache/pin-ledger.ts`・`pin-job.ts`・`cache-service.ts` | 変更 | `SiteSnapshot.imagesSha`・`DatasetSnapshot.gridmapYaml` と、その取得と、`viewerStore(pin)` |
| `src/main/ipc.ts`・`src/main/main.ts` | 変更 | `BackendDeps.viewer` と、サイトの開閉・ログイン状態の喪失の通知、IPC の登録 |
| `src/renderer/view/pano-look.ts` | 新規 | 見回しの式・向きの換算・近い・隣のパノラマ・足元の高さ |
| `src/renderer/view/pano-sphere.ts` | 新規 | `PanoSphere`(写真の球) |
| `src/renderer/view/pano-view-controller.ts` | 新規 | `PanoViewController`(写真・印・入力) |
| `src/renderer/view/site-view-controller.ts` | 変更 | `setPanoMode`・`panoOn`・`setLook` |
| `src/renderer/view/cloud-view.ts` | 変更 | `datasetMatrix(id)` |
| `src/renderer/view/floor-map-geom.ts` | 新規 | 置き方・階・扇・当たり・収め方・扇の寄せ方の純関数 |
| `src/renderer/view/floor-map-raster.ts` | 新規 | 地図の画像の墨と縮めた段の純関数 |
| `src/renderer/services/pano-view.service.ts` | 新規 | `PanoViewService` |
| `src/renderer/services/floor-map.service.ts` | 新規 | `FloorMapService` |
| `src/renderer/app/floor-map.ts` | 新規 | `<sv-floor-map>` |
| `src/renderer/app/viewport.ts`・`app/model3d/view-menu.ts` | 変更 | 切り替え・印の入切・メニューの項目・左上の札・プレートの結合・試験の口 |
| `src/renderer/services/plate-records.service.ts` | 変更 | `PlateFlyRequest.pano` |
| `src/renderer/i18n/{ja,en}.json` | 変更 | `panoView.*`・`floorMap.*` |
| `src/shared/test-probe.ts` | 変更 | `PanoMapRendererProbe` |
| `e2e/fake-ivion/server.ts`・`catalog.ts`・`pano-map-site.ts` | 変更・新規 | グリッドマップの本物の PNG と `.yaml` を配るデータセットと、見本のサイト |
| `e2e/pano-map.spec.ts` | 新規 | 正常系の見本 |

### 21.2. 共有の型(`src/shared/viewer-api.ts`)

```ts
export const VIEWER_CHANNELS = { panoramas: 'viewer:panoramas', panoImage: 'viewer:pano-image', floorMaps: 'viewer:floor-maps' } as const;
export type ViewPanoStage = 'coarse' | 'fine';
/** 段ごとの正距円筒の横(縦はその半分)。 */
export const VIEW_PANO_WIDTH: Readonly<Record<ViewPanoStage, number>> = { coarse: 1024, fine: 4096 };
export interface ViewPano { readonly imageId: number; readonly datasetId: number; readonly position: Vec3Tuple; readonly quaternion: QuatTuple; readonly hidden: boolean }
export type ViewListReason = 'notPinned';
export interface ViewPanoList { readonly panos: readonly ViewPano[]; readonly reason: ViewListReason | null }
export interface ViewPanoImageRequest { readonly handle: number; readonly imageId: number; readonly stage: ViewPanoStage }
export interface ViewPanoImage { readonly jpeg: Uint8Array; readonly width: number; readonly height: number }
export type FloorMapSkipReason = 'noGridmap' | 'noPlacement' | 'notPinned' | 'unreadable';
export interface FloorMapImage { readonly datasetId: number; readonly png: Uint8Array; readonly resolution: number; readonly origin: readonly [number, number, number] }
export interface FloorMapList { readonly maps: readonly FloorMapImage[]; readonly skipped: readonly { readonly datasetId: number; readonly reason: FloorMapSkipReason }[] }
export interface ViewerBridge {
  viewerPanoramas(handle: number): Promise<Result<ViewPanoList>>;
  viewerPanoImage(request: ViewPanoImageRequest): Promise<Result<ViewPanoImage>>;
  viewerFloorMaps(handle: number): Promise<Result<FloorMapList>>;
}
export function isViewHandle(v: unknown): v is number;              // 正の安全な整数
export function parseViewPanoImageRequest(v: unknown): ViewPanoImageRequest | null; // 余分な項目を拒む。imageId は 0 以上の安全な整数、stage は 2 つのどちらか
```

- 写真の失敗の値は `Result` の `ResultError`: `aborted`(閉じたサイトの番号)・`notFound`(一覧に無い画像)・`offline`(PIN に無く接続していない)・`skipped`(`detail.reason` に `panoNetwork`・`panoNotFound`・`panoCorrupt`)。

### 21.3. main

#### 21.3.1. `ViewerService`

```ts
export interface ViewerPinStore {
  /** PIN した images の本文(古い PIN は null)。 */
  images(): Promise<Uint8Array | null>;
  /** その画像の .nvr(PIN に無い・欠けていれば null)。 */
  pano(imageId: number): Promise<Uint8Array | null>;
  /** データセットのグリッドマップの PNG と置き方の本文(無い・古い PIN は null)。 */
  gridmap(datasetId: number): Promise<{ readonly png: Uint8Array; readonly yaml: Uint8Array } | null>;
}
export type ViewerSource = PanoSourcePort & Pick<SiteSession, 'gridmapPath'>;
export interface ViewerOpenSite { readonly handle: number; readonly source: ViewerSource; readonly pinned: ViewerPinStore | null; readonly offline: boolean }
export interface ViewerBackendHooks { siteOpened(site: ViewerOpenSite): void; siteClosed(): void; sessionLost(): void }
export interface ViewerServiceDeps { readonly createWorker: () => PanoWorkerPort }
export class ViewerService implements ViewerBackendHooks {
  panoramas(handle: number): Promise<Result<ViewPanoList>>;
  panoImage(request: ViewPanoImageRequest): Promise<Result<ViewPanoImage>>;
  floorMaps(handle: number): Promise<Result<FloorMapList>>;
}
```

- `panoramas`: 開いたサイトの番号でなければ `aborted`。一覧はサイトごとに 1 回だけ読んで持つ。`offline` なら `pinned.images()` を `readApi('images')` の代わりに返す口で包んで `listPanoramas` を呼ぶ(本文が無ければ `{ panos: [], reason: 'notPinned' }`)。接続中は `listPanoramas(source)`。`PanoImage` を `ViewPano` へ写す(`storagePath` を出さない)。
- `panoImage`: 一覧に無ければ `notFound`。`.nvr` は `#nvr`(画像 ID → バイト列、新しい順に 2 件。`VIEWER_NVR_KEEP`)→ `pinned.pano` → 接続中なら `fetchNvr`(取り消しはサイトの `AbortController`)の順に引く。どれも無く `offline` なら `offline`。worker へ `{ type: 'viewPano', generation: 0, requestId, nvr, width: VIEW_PANO_WIDTH[stage] }` を送り(`nvr` は写しを transfer する)、`viewPano` の応答を `{ jpeg, width, height }` で返す。`failure` は `skipped`(`panoCorrupt`)。worker は最初の要求で 1 本作り、`siteClosed`・`sessionLost` で止める(進行中の要求は `aborted`)。
- `floorMaps`: サイトごとに 1 回だけ読んで持つ。`readFloorMaps`(§21.3.2)へ表示しているデータセット(`source.datasetViews()` の streamable)と読み手を渡す。

#### 21.3.2. `gridmap.ts`

```ts
export const GRIDMAP_MAX_BYTES = 32 * 1024 * 1024;
export const GRIDMAP_YAML_MAX_BYTES = 64 * 1024;
/** <名前>.png → <名前>.yaml(拡張子が .png でなければ末尾に .yaml を足す)。 */
export function gridmapYamlPath(path: string): string;
/** resolution: <正の数>、origin: [x, y, θ] の行だけを読む(他の行は無視)。どちらかが無い・数でない・resolution ≤ 0 なら null。 */
export function parseGridmapYaml(text: string): { readonly resolution: number; readonly origin: readonly [number, number, number] } | null;
export interface GridmapReader { read(datasetId: number): Promise<{ png: Uint8Array; yaml: Uint8Array } | FloorMapSkipReason> }
export async function readFloorMaps(datasetIds: readonly number[], reader: GridmapReader): Promise<FloorMapList>;
/** 接続中の読み手: gridmapPath → 置き方(probe・fetchTo、上限 64 KiB)→ 画像(上限 32 MiB)。404 は noPlacement(置き方)・unreadable(画像)、パスが無ければ noGridmap。 */
export function onlineGridmapReader(source: ViewerSource, signal: AbortSignal): GridmapReader;
/** PIN の読み手: pinned.gridmap が null なら notPinned。 */
export function pinnedGridmapReader(pinned: ViewerPinStore): GridmapReader;
```

- `readFloorMaps` は置き方を `parseGridmapYaml` で読み、読めなければ `noPlacement`。PNG の先頭 8 バイトが PNG の署名でなければ `unreadable`。オンラインで開いたサイトでも、PIN の読み手に置き方があればそれを先に使う(取り寄せを省く)。

#### 21.3.3. worker の `viewPano`

- 要求 `{ type: 'viewPano'; generation; requestId; nvr: Uint8Array; width: number }`、応答 `{ type: 'viewPano'; requestId; jpeg: Uint8Array; width; height }`。
- 処理: `readNvrLevel(nvr, decoder, width)` → `buildEquirect(level, width)`(段の横が width と同じ正距円筒ならそのまま)→ `encoder.encode(rgb, width, width / 2, JPEG_OPTIONS)`。読めなければ `failure`(`panoCorrupt`)。`nvr` は持ち越さない。

#### 21.3.4. PIN と読み手

- `site-session.ts`: `PinSource` に `imagesBody(): Uint8Array | null`(直前の `listImages` が受けた本文。PIN の取得で images を読み直さないため)を足す。
- `pin-job.ts`: `imagesBody()` の本文を `viewImagesBody` で表示に要る項目(`id`・`dataset_id`・`hidden`・`scs_location`・`scs_orientation`)だけへ削り、`storage_file_path` をファイル名だけにして(点群の側の記録に storage_prefix を置かないため)、サイトの API の応答の記録 `images` として残す。差分の確認の項目(`apiItems`)には足さない。`SiteSnapshot.imagesSha?: string | null` に SHA-256 を置く。グリッドマップを残すデータセットでは、`gridmapYamlPath(info.gridmap)` を `probe` し、在れば `mapKey` の記録として取得の仕事に足し、`DatasetSnapshot.gridmapYaml?: FileSnapshot | null` に置く(404 は null で続ける)。
- `pin-ledger.ts`: 2 つの項目は省けるものとして読む(古い記録は null)。
- `cache-service.ts` の `viewerStore(pin): ViewerPinStore`: `images` は `apiKey(…, 'images', imagesSha)`、`pano` は `pin.images` の行の `panoKey`(`complete` が偽なら null)、`gridmap` は `gridmap` と `gridmapYaml` の 2 つの `mapKey`(どちらかが無ければ null)を、点群とパノラマ写真の側の `getMember(key, pin.id)` で読む。
- `ipc.ts` の `#emitSite`: `this.#deps.viewer?.siteOpened({ handle, source: session, pinned, offline })`。`pinned` は開いたインスタンスとサイトの `offlinePins` の PIN があれば `cache.viewerStore(pin)`、`offline` は `#reasonOf(instanceId) !== null`。閉じる・ログイン状態の喪失で `siteClosed`・`sessionLost`。

### 21.4. renderer

#### 21.4.1. `pano-look.ts`(純関数)

```ts
export const PANO_FOV_MIN = 30; export const PANO_FOV_MAX = 100; export const PANO_PITCH_LIMIT = 85;
export const PANO_WHEEL_DEG = 0.05; export const PANO_NEIGHBOUR_M = 10; export const PANO_EYE_HEIGHT_M = 1.6;
export interface PanoLook { readonly yaw: number; readonly pitch: number; readonly fov: number }
export function clampLook(l: PanoLook): PanoLook;                                     // yaw は wrapYaw、pitch と fov は範囲へ
export function enterLook(cam: CloudCamera | null): PanoLook;                         // 視点が無ければ yaw 0・pitch 0・fov 75
export function lookToward(from: Vec3, target: Vec3, fov: number): PanoLook;          // yaw = atan2(dy, dx)、pitch = atan2(dz, 水平の距離)
export function dragLook(l: PanoLook, dx: number, dy: number, heightPx: number): PanoLook; // yaw += dx × fov / h、pitch += dy × fov / h
export function wheelLook(l: PanoLook, deltaY: number): PanoLook;
export function panoCamera(p: Pick<ViewPano, 'position'>, l: PanoLook): CloudCamera;
export function horizontalDistance(a: Vec3, b: Vec3): number;
export function nearestPano<T extends Pick<ViewPano, 'imageId' | 'position'>>(panos: readonly T[], point: Vec3, exclude?: number): T | null; // 水平の距離、並べば画像 ID の小さいほう
export function neighbours<T extends Pick<ViewPano, 'imageId' | 'position'>>(panos: readonly T[], current: T, radius?: number): T[];
export function footprint(p: Pick<ViewPano, 'position'>, floors: readonly FloorView[]): Vec3;     // 撮影位置の階の床(floorIndexOf)が撮影位置より下にあればその高さ、無ければ z − 1.6
```

#### 21.4.2. `PanoSphere`

- `SphereGeometry(1, 64, 32)` の `BackSide` の `ShaderMaterial`(`depthTest: false`・`depthWrite: false`・`transparent: false`)、`renderOrder = -10`・`frustumCulled = false`。
- uniform: `uTex`(写真)・`uQuatInv`(撮影の向きの逆 [x, y, z, w])・`uHasTex`。頂点の位置をそのまま方向 d とし、断片で `rot(uQuatInv, d)` → 経度 λ = atan(d.y, d.x)・緯度 φ = asin(d.z) → `uv = (fract(0.5 − λ / 2π), 0.5 − φ / π)`。色は変換しない(`NoColorSpace`。シェーダは出力の色空間の変換を持たないので JPEG の値のまま描く)。
- `setImage(bitmap)`(`Texture`、`flipY = false`・`generateMipmaps = false`・`LinearFilter`・`NoColorSpace`。前の写真は dispose)、`setQuaternion(q)`、`place(position, radius)`、`visible`、`dispose()`。

#### 21.4.3. `PanoViewController`

```ts
export interface PanoViewDeps {
  readonly engine: Pick<ViewEngine, 'scene' | 'camera' | 'width' | 'height' | 'requestRender' | 'beforeEachRender' | 'pixelRatio'>;
  readonly site: Pick<SiteViewController, 'navigator' | 'setPanoMode' | 'panoOn' | 'setViewMode' | 'setLook' | 'viewMode'>;
  readonly events: { pick(imageId: number): void; back(): void; open(imageId: number): void };
}
export class PanoViewController {
  enter(pano: ViewPano, look: PanoLook, image: ImageBitmap): void;  // 点群の表示から、または別のパノラマから
  setImage(imageId: number, image: ImageBitmap): void;               // 今のパノラマの写真の差し替え(違う ID は捨てる)
  exit(): void;
  setMarkers(cloud: readonly ViewPano[], neighbours: readonly { imageId: number; foot: Vec3 }[]): void;
  get look(): PanoLook | null;
  markerAt(x: number, y: number): number | null;                     // 点群の表示の印(5 px、最も手前)
  screenMarkers(): ScreenMarker[];                                   // 今の表示の印の画面の位置(試験の口)
  attach(canvas: HTMLCanvasElement, win: Window): () => void;
  dispose(): void;
}
```

- `enter`: `site.viewMode === 'dollhouse'` なら `site.setViewMode('normal', false)`。`site.navigator.cancel()` の後、`site.setLook(panoCamera(pano, look))`・`site.setPanoMode(true)`。球に写真と向きを当てて出す。
- 描くたび(`beforeEachRender`): 球を視点の位置へ、半径を `(near + far) / 2` に置く。
- 入力(`attach`。window の捕捉の段で受け、canvas の上のものだけを見る):
  - パノラマの表示の間: `pointerdown`・`pointermove`・`pointerup`・`wheel`・`dblclick`・`contextmenu` を止める(`stopImmediatePropagation`、wheel と contextmenu は `preventDefault`)。左の押下からのドラッグで `dragLook`、ホイールで `wheelLook` して `site.setLook`。3 px 以内で離したら隣の印を `pickMarker` で探し、当たれば `events.pick(id)`。`keydown` は対象が入力の欄でなければ止め、Escape なら `events.back()`。
  - 点群の表示の間: `dblclick` だけを見て、`markerAt` が当たれば `events.open(id)` を呼び止める。
- 印: 点群の表示では `setMarkers(cloud, neighbours, drawCloud)` の `cloud` を撮影位置に、パノラマの表示では `neighbours` を足元に、`PanoMarkers`(§15.10.4 の部品)の別の 1 組で描く。AI のラベル付けの層(§15.10.4)は表示するパノラマを同じ位置に描くので、その層が印を描いている間は `drawCloud` を偽にして描かず、ダブルクリックとメニューの当たりだけに使う。
- AI のラベル付けの層の印は、パノラマの表示の間は出さず、「印」で隠した間も出さない(AI のラベル付けで印を選ぶ間は出す)。「印」で隠した間は `cloud` を空にして当たりにも使わない。

#### 21.4.4. `SiteViewController` に足すもの

- `setPanoMode(on)`: 入ると `navigator.cancel()`・`blur()`・`crop.cancel()`・`measure?.stop()` の後、点群の根(`view.root`)を隠す。戻ると点群を出し、`reselectNow()`。
- `panoOn` の間: ナビゲータの `active` を偽にし、`reselectNow` は点群を選び直さない(POI の並べ直しは行う)。`#pointer` は何もしない。
- `setLook(cam)`: `navigator.set(cam)` と `#userMoved = true`。

#### 21.4.5. `PanoViewService`

```ts
export type ViewKind = 'cloud' | 'pano';
export interface PanoViewPort { enter(...): void; setImage(...): void; exit(): void; setMarkers(...): void; readonly look: PanoLook | null; cloudCamera(): CloudCamera | null }
export class PanoViewService {
  readonly kind: Signal<ViewKind>;
  readonly current: Signal<ViewPano | null>;
  readonly stage: Signal<ViewPanoStage | null>;
  readonly panos: Signal<readonly ViewPano[]>;          // 表示するパノラマ(非表示とデータセットの表示の外を除く)
  readonly reason: Signal<'noPanos' | 'notPinned' | null>;
  readonly showMarkers: WritableSignal<boolean>;
  readonly loading: Signal<boolean>;
  attachView(port: PanoViewPort | null): void;
  canEnter(): boolean;                                  // Viewport が条件(§20.3.1 の 1)を足す: blocked を set する
  readonly blocked: WritableSignal<boolean>;
  open(imageId: number, look?: { target: Vec3 } ): Promise<boolean>;
  toggle(kind: ViewKind): void;                         // 'pano' は最後に開いたもの(無ければ近いもの)
  openNear(point: Vec3): Promise<boolean>;
  back(): void;
}
```

- サイトの番号(`SiteService.handle`)が替わると、一覧を `viewerPanoramas` で読み直し、点群の表示へ戻す。データセットの表示の切り替えで `panos` が替わり、今のパノラマが外れれば戻す。
- `open`: 世代を進め、`viewerPanoramas` の一覧から対象を引き、`viewerPanoImage(coarse)` → `createImageBitmap(Blob)` → 世代が同じなら `port.enter`(点群からなら `enterLook(port.cloudCamera())`、パノラマからなら今の向き、`look.target` があれば `lookToward`)、`stage = 'coarse'`。続けて `fine` を求め、世代が同じなら `port.setImage`・`stage = 'fine'`。粗い写真の失敗は `NoticeService` へ `notice.panoViewFailed` を出して `false`。
- 隣の印は `neighbours(panos, current)` を `footprint`(階は `DollhouseService.floors()`)へ置いて渡す。

#### 21.4.6. `floor-map-geom.ts`(純関数)

```ts
export type Affine2 = readonly [a: number, b: number, c: number, d: number, e: number, f: number]; // x' = a x + c y + e、y' = b x + d y + f(canvas の setTransform の並び)
/** 画像の画素(左上が原点の i, j)→ サイト座標の x・y(§20.5.1)。 */
export function mapPixelToSite(map: Pick<FloorMapImage, 'resolution' | 'origin'>, imageHeight: number, matrix: AffineMatrix12): Affine2;
export function composeAffine(outer: Affine2, inner: Affine2): Affine2;
export function siteToScreenAffine(v: PlanView, width: number, height: number): Affine2;  // planToScreen と同じ値
export function applyAffine(t: Affine2, x: number, y: number): readonly [number, number];
export function floorIndexOf(floors: readonly FloorView[], z: number): number | null;   // 半開区間、無ければ最も近い(並べば下)。階が無ければ null
export function datasetFloors(panos: readonly Pick<ViewPano, 'datasetId' | 'position'>[], floors: readonly FloorView[]): ReadonlyMap<number, number>; // データセット → 最も多い階(並べば下)
export function mapBounds(corners: readonly (readonly [number, number])[]): { x0: number; y0: number; x1: number; y1: number } | null;
/** 収める範囲(§20.5.3): パノラマがあればその範囲 + MAP_FIT_PAD_M、無ければ地図の画像の角の範囲。10 m 四方より狭ければ広げる。どちらも無ければ null。 */
export function mapFitRect(panos: readonly (readonly [number, number])[], mapCorners: readonly (readonly [number, number])[]): { x0: number; y0: number; x1: number; y1: number } | null;
/** 印を canvas(幅 w・高さ h)の縁の内側 inset px に寄せる。中にあればそのまま、外なら outside: true。 */
export function clampMarker(x: number, y: number, w: number, h: number, inset?: number): { readonly x: number; readonly y: number; readonly outside: boolean };
export function fanOf(cam: Pick<CloudCamera, 'yaw' | 'fov'>, aspect: number): { readonly heading: number; readonly spread: number }; // 度
export function hitPano(points: readonly { imageId: number; x: number; y: number }[], x: number, y: number, radius?: number): number | null; // 既定 8 px
export function floorContaining(floors: readonly FloorView[], z: number): number | null;  // 床 ≤ z < 上端 に含む階(重なれば床の高いほう)。無ければ null
export function zoomMap(v: PlanView, x: number, y: number, deltaY: number, width: number, height: number): PlanView; // カーソルの点を保って縦の長さを 2 m〜5 km へ
export const MAP_SIZE = { small: [240, 180], large: [480, 360] } as const;
export const MAP_MIN_HEIGHT_M = 2; export const MAP_MAX_HEIGHT_M = 5000; export const MAP_WHEEL_RATE = 0.0015;
```

- `floor-map-raster.ts`(純関数。§20.5.3 の地図の画像の濃さ):

```ts
/** RGBA の画素 → 墨の不透明度(不透明度 × (255 − 明るさ) ÷ 255 × MAP_INK_GAIN を 0〜255 に丸める。明るさは RGB の平均)。 */
export function gridmapInk(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number): Uint8Array;
/** 2 × 2 の最大で半分へ縮める(端の奇数の列・行はあるものだけで)。 */
export function poolMax(ink: Uint8Array, width: number, height: number): { readonly ink: Uint8Array; readonly width: number; readonly height: number };
/** 段 0(元の大きさ)から、長い辺が MAP_INK_MIN_SIDE 以下になるまで poolMax した段の列。 */
export function inkLevels(ink: Uint8Array, width: number, height: number): readonly { readonly ink: Uint8Array; readonly width: number; readonly height: number }[];
/** 画面の 1 px に当たる画像の画素の数 perPx から段: floor(log2(perPx)) を 0〜count − 1 へ丸める(perPx ≤ 1 なら 0)。 */
export function levelForScale(perPx: number, count: number): number;
/** 墨の不透明度 → 黒の RGBA(ImageData に渡す)。 */
export function inkRgba(ink: Uint8Array): Uint8ClampedArray;
```

- 収め方は `mapFitRect` の範囲を `fitPlanRect(rect, aspect, null, PLAN_FIT_MARGIN)`、ドラッグは `panPlan`、ホイールは `height × exp(deltaY × MAP_WHEEL_RATE)` を範囲へ丸め、カーソルの点を動かさない。

#### 21.4.7. `FloorMapService` と `<sv-floor-map>`

- 自動の階: 視点の高さを含む階(`floorContaining`)にパノラマがある(パノラマの無いサイトでは階に入る)ならその階、そうでなければ(全体を見下ろす視点など)視点に水平に最も近いパノラマの階、パノラマも無ければ高さに最も近い階。視点が無ければ先頭のパノラマの高さで決める。`FloorMapService` は表示するパノラマ(`PanoViewService.panos`)を deps で受ける。
- `FloorMapService`: `open`(既定 真)・`large`(既定 偽)・`choice`(`'auto'` か階の番号)・`maps`(データセット ID → `ImageBitmap` と置き方)・`reason`(`'noMap'`・`'loading'`・`null`)・`camera`(視点。Viewport が描くたびに比べて置く)・`floors`(`DollhouseService.floors()`)・`shownFloor`(自動なら視点の高さ、手なら選んだ階)。サイトの番号が替わると `viewerFloorMaps` を読み直す(開いているときだけ。閉じていれば次に開いたとき)。
- 地図の画像の読み(`app.config.ts` の `decode`): PNG を `ImageBitmap` にし、`OffscreenCanvas` で画素を読み、`gridmapInk` → `inkLevels` → 段ごとに `inkRgba` を `createImageBitmap(ImageData)` へ。`LoadedFloorMap` は段の列 `levels`(段 k は 2^k 分の 1)を持つ。
- `<sv-floor-map>`: §20.2 の見出しと canvas。描くのは §20.5.3 の順。行列は `composeAffine(siteToScreenAffine(view), mapPixelToSite(map, h, datasetMatrix))`(行列は `CloudView.datasetMatrix(id)`。まだ無いデータセットは描かない)から画面の 1 px あたりの画像の画素 perPx = 1 / √|det| を求め、段 k = `levelForScale(perPx, levels.length)` を、行列に 2^k の拡大を足して `setTransform` に当て、滑らかに `drawImage` する。暗いテーマでは `filter = 'invert(1)'` で墨を白にする。視点の扇は `clampMarker(x, y, w, h, 8)` の位置に描き、外なら縁取りを破線にする。クリックとドラッグは §20.5.4。POI は `PoiService.selected()` の位置。
- 試験の口 `floorMap()`: `{ open, large, reason, floor, auto, maps, view, panos: [{ imageId, x, y }], camera: { x, y, outside } | null }`(camera は描いた位置。外なら縁に寄せた位置で outside: true)(座標は canvas の CSS px)と、`floorMapScreen(x, y)`(サイト座標 → canvas の px)。

#### 21.4.8. Viewport とメニューとプレート

- 右上の道具: `view-kind-cloud`・`view-kind-pano`(`[disabled]` は表示するパノラマが無い・入れない間)・`pano-markers-toggle`。パノラマの表示の間は `view-mode-normal`・`view-mode-dollhouse`・`view-orbit` を `disabled` にし、`view-fit` は `back()` の後に全体を収める。パノラマの表示へ入ったとき `DollhouseService` がオービットなら `setCamera('firstPerson')` を呼ぶ。左上の札 `pano-label`(パノラマの表示の間)。`blocked` は `volume.measuring() || mesh.selecting() || scene.mode() === 'relocate'`。
- メニュー: `ViewMenu` に入力 `pano`(真で「パノラマで見る」を先頭に出す)と `place`(偽で 3D モデルの 3 項目を出さない)を足し、`ViewMenuItem` に `'pano'` を足す。Viewport の `openMenu` は `canPlace()` か「表示するパノラマがあり入れる」のときに開く。選ぶと、開いた位置の点群の印(`PanoViewController.markerAt`)か、当たりの点に最も近いパノラマを開く(当たりが無ければ何もしない)。
- プレート: `PlateFlyRequest` に `pano: { readonly imageId: number } | null` を足す(代表の読み、無ければ最初の読み)。Viewport の飛ぶの effect は、`pano` があり `PanoViewService.has(id)` で入れるなら `open(id, { target: center })`、開けなければ(`false`)飛ぶ。
- 試験の口 `panoView()`: `{ kind, currentId, stage, loading, look, position, markers: [{ imageId, x, y }], panos }`。

### 21.5. 定数

| 名前 | 値 | 場所 |
|---|---|---|
| `VIEW_PANO_WIDTH` | 粗い 1,024・細かい 4,096 | viewer-api.ts |
| `VIEWER_NVR_KEEP` | 2 | viewer-service.ts |
| `GRIDMAP_MAX_BYTES` / `GRIDMAP_YAML_MAX_BYTES` | 32 MiB / 64 KiB | gridmap.ts |
| `PANO_FOV_MIN` / `PANO_FOV_MAX` / `PANO_PITCH_LIMIT` | 30 / 100 / 85(度) | pano-look.ts |
| `PANO_WHEEL_DEG` | 0.05 | pano-look.ts |
| `PANO_NEIGHBOUR_M` / `PANO_EYE_HEIGHT_M` | 10 / 1.6 | pano-look.ts |
| `MAP_SIZE` | 小 240 × 180・大 480 × 360 | floor-map-geom.ts |
| `MAP_HIT_PX` | 8 | floor-map-geom.ts |
| `MAP_FIT_PAD_M` | 3(m) | floor-map-geom.ts |
| `MAP_CAMERA_INSET_PX` | 8 | floor-map-geom.ts |
| `MAP_INK_GAIN` / `MAP_INK_MIN_SIDE` | 2.5 / 64(px) | floor-map-raster.ts |

### 21.6. 単体試験の方針

- 純関数(`viewer-api.ts`・`gridmap.ts` の `gridmapYamlPath`・`parseGridmapYaml`・`readFloorMaps`、`pano-look.ts`、`floor-map-geom.ts`、`floor-map-raster.ts`)は分岐 100%。
- `ViewerService` は偽の `PanoSourcePort`・偽の読み手・偽の worker で、一覧の写し・PIN と IVION の引き分け・`.nvr` の 2 件の持ち方・閉じた番号・worker の失敗を見る。分岐 90% 以上。
- worker の `viewPano` は、`ai-pano.ts` と同じ作り方の小さな `.nvr`(正距円筒の型)を偽の復号器・符号化器で通して、横幅と応答の形を見る。
- PIN の足した項目は、古い記録を読めること・`images` と置き方の記録を足すこと・`viewerStore` の 4 つの引き方を見る。
- `PanoViewService` は偽の bridge と偽の `PanoViewPort` で、粗い → 細かいの順・古い世代の捨て方・失敗・向きの決め方・サイトの替わりを見る。`PanoSphere`・`PanoViewController`・`<sv-floor-map>` の DOM と WebGL の配線はカバレッジに数えない(E2E で見る)。

### 21.7. E2E の見本

- 見本のサイト `e2e/fake-ivion/pano-map-site.ts`(ID 140、「地図棟」): データセット 1 つに、撮影位置の違う 3 枚のパノラマ(AI の見本と同じ作り方の正距円筒。物の方向の印を描く)と、本物の PNG のグリッドマップと `.yaml`、階 2 つの `site_model` を持つ。
- 偽 IVION の `DatasetDef` に `gridmapImage?: { png: Buffer; yaml: string }` を足す。在れば `gridmap()` はその PNG を返し、`maps/<名前>.yaml` の経路で置き方を返す。無いデータセットの `.yaml` は 404(今までどおり)。
- `e2e/pano-map.spec.ts`: (1) 印のダブルクリックでパノラマへ入り、粗い → 細かい、ドラッグとホイール、隣の印で移る、Escape で戻ると視点が撮影位置 (2) 地図が出て、パノラマの印のクリックで開き、印の外のクリックで視点が移る (3) プレートの見本のサイトで読み取りを行い、一覧で記録を選ぶとパノラマが開いてプレートの中心が画面の中央の近くにある。
