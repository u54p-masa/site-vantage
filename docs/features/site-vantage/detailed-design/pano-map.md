<!-- detailed-design.md のパーツ(§21 パノラマの表示と 2D フロアマップ)。節番号(§)は通し番号。目次: ../detailed-design.md -->

## 21. パノラマの表示と 2D フロアマップ

機能設計 §20 を実装の単位へ落とす。要件は §3.20(REQ-310〜REQ-323・REQ-560〜REQ-565)。

### 21.1. ファイル構成

| ファイル | 新規 / 変更 | 中身 |
|---|---|---|
| `src/shared/viewer-api.ts` | 新規 | チャネル `VIEWER_CHANNELS`・DTO・定数・引数の検証・`ViewerBridge` |
| `src/shared/bridge-api.ts` | 変更 | `SiteVantageBridge` が `ViewerBridge` を継ぐ |
| `src/preload/preload.ts` | 変更 | 3 つの口を足す |
| `src/main/viewer/viewer-service.ts` | 新規 | `ViewerService`(一覧・写真・地図。サイトの開閉の口) |
| `src/main/viewer/gridmap.ts` | 新規 | `parseGridmapYaml`・`gridmapYamlPath`・`readFloorMaps` |
| `src/main/viewer/tiled-map.ts` | 新規 | `parseTiledMaps`・`tiledMapPrefix`・`splitTiledMap`・`readTiledMapList`・`readTiledMapTiles`(§21.3.5) |
| `src/shared/tiled-map.ts` | 新規 | `parseQuadtree`・`QuadNode`(main と renderer が同じ定義を読む。bundle-editor の `shared/site-map.ts` を写す) |
| `src/main/viewer/viewer-ipc.ts` | 新規 | `registerViewerIpc` |
| `src/main/ai/pano-protocol.ts` | 変更 | 要求 `viewPano` と応答 `viewPano` |
| `src/main/site-session.ts` | 変更 | `gridmapPath(datasetId)`(datasets の行の `gridmap_filename` を接頭辞の下のパスへ直したもの)。`ApiKind` に `tiled_maps`、`DataRef` にサイトの下のファイル `{ sitePath }`(§21.3.5) |
| `src/main/cache/pin-ledger.ts`・`pin-job.ts`・`cache-service.ts` | 変更 | `SiteSnapshot.imagesSha`・`DatasetSnapshot.gridmapYaml` と、その取得と、`viewerStore(pin)` |
| `src/main/ipc.ts`・`src/main/main.ts` | 変更 | `BackendDeps.viewer` と、サイトの開閉・ログイン状態の喪失の通知、IPC の登録 |
| `src/renderer/view/pano-look.ts` | 新規 | 見回しの式・向きの換算・近い・隣のパノラマ・足元の高さ |
| `src/renderer/view/pano-sphere.ts` | 新規 | `PanoSphere`(写真の球) |
| `src/renderer/view/pano-view-controller.ts` | 新規 | `PanoViewController`(写真・印・入力) |
| `src/renderer/view/site-view-controller.ts` | 変更 | `setPanoMode`・`panoOn`・`setLook` |
| `src/renderer/view/cloud-view.ts` | 変更 | `datasetMatrix(id)` |
| `src/renderer/view/floor-map-geom.ts` | 新規 | 置き方・階・扇・当たり・収め方・扇の寄せ方の純関数 |
| `src/renderer/view/floor-map-raster.ts` | 新規 | 地図の画像の墨と縮めた段の純関数 |
| `src/renderer/view/floor-map-tiles.ts` | 新規 | カラーの地図のタイルの置き方・段・描くタイル・代わりの描き方・範囲の純関数(§21.4.9) |
| `src/renderer/view/map-marker.ts` | 新規 | パノラマの印の見た目の定数・地図の印の半径・間引き(§21.4.10) |
| `src/renderer/view/pano-markers.ts`・`pano-pick.ts` | 変更 | AI のラベル付けの点の印を §21.4.10 の輪の見た目にする。当たりを 7 px にする |
| `src/renderer/view/pano-discs.ts` | 新規・変更 | `PanoDiscs`(3D 表示のパノラマの印。グループの円盤・サブマーカー・球・カメラのアイコン・垂線。§21.4.13) |
| `src/renderer/view/pano-groups.ts` | 新規 | グループ・優先のパノラマ・距離の切り取り・サブマーカーの寸法と並び・垂線・当たりの純関数(§21.4.13) |
| `src/renderer/view/mark-overlay.ts` | 新規 | `MarkOverlay`(印を描く重ねの canvas と WebGL。§21.4.14) |
| `src/renderer/view/view-engine.ts` | 変更 | `afterEachRender`(描いた直後に呼ぶ関数。§21.4.14)、`setMarkLayer`・`renderMarks`(点群の表示の遮蔽の合成。§21.4.16) |
| `src/renderer/view/mark-composite.ts` | 新規 | `MarkComposite`(点群の表示の遮蔽の描画先・写す段・印の段)と `biasedDepth`(§21.4.16) |
| `src/renderer/view/mark-pick.ts` | 新規 | `MarkIdPass`(遮蔽 ON の見えている画素の当たり)と ID の色の式(§21.4.17) |
| `src/renderer/view/pano-surface.ts` | 新規 | 奥行きの画像から視線の方向の面の位置と法線を求める純関数 `panoSurfaceAlong`(§21.4.18) |
| `src/renderer/view/pano-cursor.ts` | 新規 | カーソルの面に置く円盤 `PanoCursor`(IVION の PickedPoint と同じ作り。§21.4.18) |
| `src/renderer/view/pano-depth-sphere.ts`・`mark-occlusion.ts`・`poi-layer.ts` | 変更 | 奥行きの球の寄せと名前の引数、3D モデルの寄せ `PANO_MODEL_OCCLUDE_BIAS_M`、POI の印の深度の比較の入切(§21.4.19) |
| `test/renderer/view/pano-model-depth.test.ts` | 新規 | 3D モデルの奥行きの遮蔽の奥行きの球と配線の原文(§21.4.19) |
| `src/renderer/view/height-band.ts` | 新規 | 撮影の高さの帯と色・床の高さ・円盤の画面の半径と当たりの純関数(§21.4.12) |
| `src/main/ai/pano-source.ts`・`src/main/cache/pin-job.ts` | 変更 | images の行の `scs_floor_location` を読み(`PanoImage.floorZ`)、PIN の削った本文にも残す |
| `src/renderer/view/site-view-controller.ts` | 変更 | POI のホバー(`pointer`)と計測の道具(`crosshair`)でカーソルの形を変えない(計測の制御は `crosshair` を出したままで、当てる側で捨てる。§21.4.11) |
| `src/shared/bridge-api.ts`・`src/main/settings-store.ts` | 変更 | 設定 `panels.map`(`open`・`height`)と `SETTINGS_LIMITS.mapPanel`(§21.4.11) |
| `src/renderer/app/splitter.ts` | 変更 | `fitMapHeight`・`dragMapHeight`(§21.4.11) |
| `src/renderer/services/pano-view.service.ts` | 新規 | `PanoViewService` |
| `src/renderer/services/floor-map.service.ts` | 新規 | `FloorMapService` |
| `src/renderer/app/floor-map.ts` | 新規 | `<sv-floor-map>`(中央パネルの下の区画。§21.4.7・§21.4.11) |
| `src/renderer/app/viewport.ts`・`app/model3d/view-menu.ts` | 変更 | 切り替え・印の入切・メニューの項目・左下の札・プレートの結合・試験の口。3D 表示と地図の区画の上下の分割と境目 |
| `src/renderer/services/plate-records.service.ts` | 変更 | `PlateFlyRequest.pano` |
| `src/renderer/i18n/{ja,en}.json` | 変更 | `panoView.*`・`floorMap.*` |
| `src/shared/test-probe.ts` | 変更 | `PanoMapRendererProbe` |
| `e2e/fake-ivion/server.ts`・`catalog.ts`・`pano-map-site.ts` | 変更・新規 | グリッドマップの本物の PNG と `.yaml` を配るデータセットと、見本のサイト。カラーの地図の `tiled_maps` と、`bundle_<UUID>` の接頭辞の下の `maps-<k>.nvr`(本物と同じ形) |
| `e2e/pano-map.spec.ts` | 新規 | 正常系の見本 |
| `e2e/pano-marks.spec.ts` | 新規 | 印のグループとサブマーカー・パノラマの表示の印・ホバーの遅れの計測の見本(§21.7) |
| `e2e/kke.spec.ts` | 変更 | 本物の kke でカラーの地図と印が出る見本(読み取りだけ) |

### 21.2. 共有の型(`src/shared/viewer-api.ts`)

```ts
export const VIEWER_CHANNELS = { panoramas: 'viewer:panoramas', panoImage: 'viewer:pano-image', floorMaps: 'viewer:floor-maps', tiledMap: 'viewer:tiled-map' } as const;
export type ViewPanoStage = 'coarse' | 'fine';
/** 段ごとの正距円筒の横(縦はその半分)。 */
export const VIEW_PANO_WIDTH: Readonly<Record<ViewPanoStage, number>> = { coarse: 1024, fine: 4096 };
export interface ViewPano { readonly imageId: number; readonly datasetId: number; readonly position: Vec3Tuple; readonly quaternion: QuatTuple; readonly hidden: boolean; /** 床の z(images の scs_floor_location。無ければ null)。 */ readonly floorZ: number | null }
export type ViewListReason = 'notPinned';
export interface ViewPanoList { readonly panos: readonly ViewPano[]; readonly reason: ViewListReason | null }
export interface ViewPanoImageRequest { readonly handle: number; readonly imageId: number; readonly stage: ViewPanoStage }
export interface ViewPanoImage { readonly jpeg: Uint8Array; readonly width: number; readonly height: number }
export type FloorMapSkipReason = 'noGridmap' | 'noPlacement' | 'notPinned' | 'unreadable';
export interface FloorMapImage { readonly datasetId: number; readonly png: Uint8Array; readonly resolution: number; readonly origin: readonly [number, number, number] }
export interface FloorMapList { readonly maps: readonly FloorMapImage[]; readonly skipped: readonly { readonly datasetId: number; readonly reason: FloorMapSkipReason }[]; readonly tiled: readonly TiledMapInfo[] }
/** カラーの地図の階ごとの諸元(機能設計 §20.5.5。tiled_maps の行から。パスは載せない)。 */
export interface TiledMapInfo {
  readonly id: number;
  /** サイトのモデルの FLOOR の id(文字列。FloorView.id と比べる)。 */
  readonly floorId: string;
  /** 根のタイルの中心(サイト座標 x, y)と地図の高さ z。 */
  readonly center: readonly [number, number, number];
  /** 根のタイルの向き(ラジアン。+x から +y へ回る向きを正)。 */
  readonly yaw: number;
  /** 根のタイルの一辺(m)。 */
  readonly sizeM: number;
  readonly tilePx: number;
  readonly depth: number;
  readonly quadtree: string;
}
export interface TiledMapRequest { readonly handle: number; readonly mapId: number }
/** 階のタイル(四分木の幅優先の順の PNG)。 */
export interface TiledMapTiles { readonly tiles: readonly Uint8Array[] }
export interface ViewerBridge {
  viewerPanoramas(handle: number): Promise<Result<ViewPanoList>>;
  viewerPanoImage(request: ViewPanoImageRequest): Promise<Result<ViewPanoImage>>;
  viewerFloorMaps(handle: number): Promise<Result<FloorMapList>>;
  viewerTiledMap(request: TiledMapRequest): Promise<Result<TiledMapTiles>>;
}
export function isViewHandle(v: unknown): v is number;              // 正の安全な整数
export function parseViewPanoImageRequest(v: unknown): ViewPanoImageRequest | null; // 余分な項目を拒む。imageId は 0 以上の安全な整数、stage は 2 つのどちらか
export function parseTiledMapRequest(v: unknown): TiledMapRequest | null;           // 余分な項目を拒む。handle は isViewHandle、mapId は 0 以上の安全な整数
```

- タイルの失敗の値: `aborted`(閉じたサイトの番号)・`notFound`(一覧に無い地図の ID)・`offline`(PIN に無く接続していない)・`skipped`(`detail.reason` に `panoCorrupt`(`.nvr` が読めない・エントリの数が四分木と違う。パノラマの `.nvr` と同じ理由))。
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
  /** PIN した tiled_maps の本文(残していない古い PIN は null)。 */
  tiledMaps(): Promise<Uint8Array | null>;
  /** カラーの地図の .nvr(PIN に無い・欠けていれば null)。 */
  tiledMap(mapId: number): Promise<Uint8Array | null>;
}
export type ViewerSource = PanoSourcePort & Pick<SiteSession, 'gridmapPath'>;  // readApi('tiled_maps') と fetchTo の { sitePath } もこの口で読む
export interface ViewerOpenSite { readonly handle: number; readonly source: ViewerSource; readonly pinned: ViewerPinStore | null; readonly offline: boolean }
export interface ViewerBackendHooks { siteOpened(site: ViewerOpenSite): void; siteClosed(): void; sessionLost(): void }
export interface ViewerServiceDeps { readonly createWorker: () => PanoWorkerPort }
export class ViewerService implements ViewerBackendHooks {
  panoramas(handle: number): Promise<Result<ViewPanoList>>;
  panoImage(request: ViewPanoImageRequest): Promise<Result<ViewPanoImage>>;
  floorMaps(handle: number): Promise<Result<FloorMapList>>;
  tiledMap(request: TiledMapRequest): Promise<Result<TiledMapTiles>>;
}
```

- `panoramas`: 開いたサイトの番号でなければ `aborted`。一覧はサイトごとに 1 回だけ読んで持つ。`offline` なら `pinned.images()` を `readApi('images')` の代わりに返す口で包んで `listPanoramas` を呼ぶ(本文が無ければ `{ panos: [], reason: 'notPinned' }`)。接続中は `listPanoramas(source)`。`PanoImage` を `ViewPano` へ写す(`storagePath` を出さない)。
- `panoImage`: 一覧に無ければ `notFound`。正距円筒の型の段の読み(目次と段ごとの範囲、タイルの列の応答)は §43.4.2 で替えた。以下はキューブの型の読み。`.nvr` は `#nvr`(画像 ID → バイト列、新しい順に 2 件。`VIEWER_NVR_KEEP`)→ `pinned.pano` → 接続中なら `fetchNvr`(取り消しはサイトの `AbortController`)の順に引く。どれも無く `offline` なら `offline`。worker へ `{ type: 'viewPano', generation: 0, requestId, nvr, width: VIEW_PANO_WIDTH[stage] }` を送り(`nvr` は写しを transfer する)、`viewPano` の応答を `{ jpeg, width, height }` で返す。`failure` は `skipped`(`panoCorrupt`)。worker は最初の要求で 1 本作り、`siteClosed`・`sessionLost` で止める(進行中の要求は `aborted`)。
- `floorMaps`: サイトごとに 1 回だけ読んで持つ。`readFloorMaps`(§21.3.2)へ表示しているデータセット(`source.datasetViews()` の streamable)と読み手を渡し、`tiled` に `readTiledMapList`(§21.3.5)の諸元を載せる。一覧が読めない(404 以外の失敗も含む)ときは `tiled` を空にし、グリッドマップだけを返す。
- `tiledMap`: 地図の ID が一覧に無ければ `notFound`。`.nvr` は `#tiles`(地図の ID → 分けたエントリ、新しい順に 2 件。`VIEWER_TILED_KEEP`)→ `pinned.tiledMap` → 接続中なら `source.fetchTo(-1, { sitePath }, …)`(上限 `TILED_MAP_MAX_BYTES`)の順に引く。どれも無く `offline` なら `offline`。`splitTiledMap` が null なら `skipped`(`panoCorrupt`)。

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
- 処理: `readNvrLevel(nvr, decoder, width)` → `buildEquirect(level, width)`(段の横が width と同じ正距円筒ならそのまま)→ `encoder.encode(rgb, width, width / 2, JPEG_OPTIONS)`。読めなければ `failure`(`panoCorrupt`)。`nvr` は持ち越さない。形の崩れた要求(横が奇数・0 など)も、復号せずに `failure`(`panoCorrupt`)を返す(main の待ちを残さない。§73.14.5。UT-2914・UT-10006)。

#### 21.3.4. PIN と読み手

- `site-session.ts`: `PinSource` に `imagesBody(): Uint8Array | null`(直前の `listImages` が受けた本文。PIN の取得で images を読み直さないため)を足す。
- `pin-job.ts`: `imagesBody()` の本文を `viewImagesBody` で表示に要る項目(`id`・`dataset_id`・`hidden`・`scs_location`・`scs_orientation`)だけへ削り、`storage_file_path` をファイル名だけにして(点群の側の記録に storage_prefix を置かないため)、サイトの API の応答の記録 `images` として残す。差分の確認の項目(`apiItems`)には足さない。`SiteSnapshot.imagesSha?: string | null` に SHA-256 を置く。グリッドマップを残すデータセットでは、`gridmapYamlPath(info.gridmap)` を `probe` し、在れば `mapKey` の記録として取得の仕事に足し、`DatasetSnapshot.gridmapYaml?: FileSnapshot | null` に置く(404 は null で続ける)。
- `pin-ledger.ts`: 2 つの項目は省けるものとして読む(古い記録は null)。
- `cache-service.ts` の `viewerStore(pin): ViewerPinStore`: `images` は `apiKey(…, 'images', imagesSha)`、`pano` は `pin.images` の行の `panoKey`(`complete` が偽なら null)、`gridmap` は `gridmap` と `gridmapYaml` の 2 つの `mapKey`(どちらかが無ければ null)を、点群とパノラマ写真の側の `getMember(key, pin.id)` で読む。
- `ipc.ts` の `#emitSite`: `this.#deps.viewer?.siteOpened({ handle, source: session, pinned, offline })`。`pinned` は開いたインスタンスとサイトの `offlinePins` の PIN があれば `cache.viewerStore(pin)`、`offline` は `#reasonOf(instanceId) !== null`。閉じる・ログイン状態の喪失で `siteClosed`・`sessionLost`。

#### 21.3.5. `tiled-map.ts`(カラーの地図)

接続中のタイルの取り寄せ(目次とエントリの範囲の読み)と `TILED_MAP_MAX_BYTES` の除去は §37.3.1(2D フロアマップの速い表示)で替えた。本節の一覧・接頭辞・分け方・PIN はそのまま。

```ts
export const TILED_MAP_MAX_BYTES = 64 * 1024 * 1024;
export const VIEWER_TILED_KEEP = 2;
/** 一覧の 1 行(main だけが持つ。storagePath は renderer へ出さない)。 */
export interface TiledMapRow extends TiledMapInfo { readonly storagePath: string }
/**
 * tiled_maps の本文 → 使える行。type が TILED_PYRAMID・outdoor が真でない・id と floor_id が数か文字列・storage_file_path が
 * tiledMapPrefix で読める・map_size_m と tile_size_px が正・max_depth が 0〜12 の整数・quadtree が parseQuadtree で読める・
 * scs_location が数 3 つ・scs_orientation が数 4 つの行だけ。yaw = 2 atan2(qz, qw)。本文が配列でなければ空。
 */
export function parseTiledMaps(body: Uint8Array, siteId: number): TiledMapRow[];
/** storage_file_path → 署名の接頭辞(2〜3 番目の区間)。先頭の区間がサイト ID でない・区間が 4 つ未満・isSafePath でない・.nvr で終わらなければ null。 */
export function tiledMapPrefix(storagePath: string, siteId: number): string | null;
/** .nvr を分けたエントリ(PNG の列)。parseNvrContainer で読めない・数が nodeCount と違えば null。 */
export function splitTiledMap(nvr: Uint8Array, nodeCount: number): Uint8Array[] | null;
/** 一覧: offline なら PIN の本文、接続中なら readApi('tiled_maps')(404 は空)。 */
export function readTiledMapList(source: Pick<ViewerSource, 'readApi'>, pinned: ViewerPinStore | null, offline: boolean, siteId: number): Promise<TiledMapRow[]>;
```

- `src/main/ai/nvr.ts` に `parseNvrContainer(bytes): Uint8Array[] | null`(`parseNvr` のエントリの数の型の判定を除いたもの。長さ・印・サイズ表・SHA-256 は同じ)を足し、`parseNvr` はこれを使う。
- `site-session.ts`: `DataRef` に `{ readonly sitePath: string }` を足す。`probe`・`fetchTo` はこの参照ではデータセットを引かず(`datasetId` は見ない)、署名の接頭辞を `tiledMapPrefix(sitePath, siteId)` で求め(null は `invalidArgument`)、`storage` のパスとして `sitePath` をそのまま足す。署名付き URL のベースは接頭辞ごとに持つ(今までどおり)。`ApiKind` に `tiled_maps` を足す。
- PIN(`pin-job.ts`): `readApi('tiled_maps')`(404 は無いものとして続ける)の本文を `unchecked('tiled_maps', …)` で残して `SiteSnapshot.tiledMapsSha` に置き、`parseTiledMaps` の行ごとに `{ sitePath }` を `probe` し(404 は飛ばす)、`mapKey({ datasetId: -1, path: storagePath, etag, size })` の取得の仕事を足して `SiteSnapshot.tiledMaps: { id, path, etag, size }[]` に置く。見積もり(`estimate.cloud`)と件数に足す。差分の確認には足さない。
- `cache-service.ts` の `viewerStore`: `tiledMaps` は `apiKey(…, 'tiled_maps', tiledMapsSha)`、`tiledMap` は `pin.site.tiledMaps` の行の `mapKey` を、点群の側の `getMember(key, pin.id)` で読む(控えが無ければ null)。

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
- 深度は書かない。3D 表示のシーンの深度は、同じ描く順の 3D モデル用の奥行きの球(§21.4.19)が書く(写真の球は深度を比べず書かないので、2 つの球の間の順は問わない)。
- uniform: `uTex`(写真)・`uQuatInv`(撮影の向きの逆 [x, y, z, w])・`uHasTex`。頂点の位置をそのまま方向 d とし、断片で `rot(uQuatInv, d)` → 経度 λ = atan(d.y, d.x)・緯度 φ = asin(d.z) → `uv = (fract(0.5 − λ / 2π), 0.5 − φ / π)`。色は変換しない(`NoColorSpace`。シェーダは出力の色空間の変換を持たないので JPEG の値のまま描く)。
- `setImage(bitmap)`(`Texture`、`flipY = false`・`generateMipmaps = true`・`minFilter = LinearMipmapLinearFilter`(画質調整の明暗の差が段を引く。色は `textureLod(uTex, uv, 0.0)` で最も細かい段から引く。2026-11-07。§68.7)・`magFilter = LinearFilter`・`NoColorSpace`。前の写真は dispose)、`setQuaternion(q)`、`place(position, radius)`、`visible`、`dispose()`。

#### 21.4.3. `PanoViewController`

```ts
export interface PanoViewDeps {
  readonly engine: Pick<ViewEngine, 'scene' | 'camera' | 'activeCamera' | 'width' | 'height' | 'requestRender' | 'beforeEachRender' | 'afterEachRender' | 'pixelRatio' | 'onResize'>;
  /** 印を描く重ねの canvas(§21.4.14)。 */
  readonly overlay: HTMLCanvasElement;
  readonly site: Pick<SiteViewController, 'navigator' | 'setPanoMode' | 'panoOn' | 'setViewMode' | 'setLook' | 'viewMode' | 'panoClick'> & { readonly panoClaim?: PointerClaim | null };  // panoClaim・panoClick は §21.4.4
  readonly events: {
    pick(imageId: number): void; back(): void; visit(imageId: number): void;
    /** 右ボタンを 3 px 以内で離した(メニューを開く。hit は奥行きの画像の面 §21.4.18。無ければ null)。 */
    menu?(x: number, y: number, hit: PickHit | null): void;
    /** メニューを閉じる操作(押下・Escape・ホイール)があった。 */
    closeMenu?(): void;
    /** canvas の上の押下を止める直前(開いているポップオーバーを閉じさせる。§68.10)。 */
    pressed?(): void;
    /** パノラマの表示の Escape(メニューは閉じている)。真ならポップオーバーを閉じたので back しない(§68.10)。 */
    escape?(): boolean;
  };
  /** 印を受けない間(計測の道具・体積の計測・メッシュ化の面の選択・3D モデルの再配置。Viewport は panoView.blocked() に計測の道具・再配置のモード・AI のラベル付けの印の選びを足す)。 */
  readonly blocked: () => boolean;
  /** 3D モデルの再配置のモードの間(パノラマの表示の印を当たりにしない。機能設計 §20.3.5)。 */
  readonly relocating: () => boolean;
  /** メニューが開いているか(開いている間の押下・Escape・ホイールはメニューを閉じるだけにする)。 */
  readonly menuOpen?: () => boolean;
}
export class PanoViewController {
  enter(pano: ViewPano, look: PanoLook, image: ImageBitmap): void;  // 点群の表示から、または別のパノラマから
  setImage(imageId: number, image: ImageBitmap): void;               // 今のパノラマの写真の差し替え(違う ID は捨てる)
  exit(): void;
  setMarkers(panos: readonly MarkPano[], floors: readonly FloorView[], show?: boolean, drawCloud?: boolean): void; // 表示するパノラマの印(§21.4.13・§21.4.15)
  get look(): PanoLook | null;
  markerAt(x: number, y: number): number | null;                     // 印で移るパノラマ(サブマーカーを先に、グループは 中 > 高 > 低)
  surfaceAt(x: number, y: number): PanoSurface | null;               // 画面の点の視線の方向の面(今のパノラマの奥行きの画像。§21.4.18)
  get cursor(): PanoSurface | null;                                  // カーソルの円盤の面(試験の口)
  screenMarkers(): ScreenDisc[];                                     // グループの円盤の画面の位置(試験の口)
  screenSubs(): ScreenDisc[];                                        // 広げたサブマーカーの画面の位置(試験の口)
  get hover(): { id: number | null; sub: number | null; decor: boolean; decors: DecorProbe[] }; // 試験の口
  readonly hoverTimes: [number, number, number][];                   // ホバーの遅れ(試験の口。§21.4.14)
  attach(canvas: HTMLCanvasElement, win: Window): () => void;
  dispose(): void;
}
```

- `enter`: `site.viewMode === 'dollhouse'` なら `site.setViewMode('normal', false)`。`site.navigator.cancel()` の後、`site.setLook(panoCamera(pano, look))`・`site.setPanoMode(true)`。球に写真と向きを当てて出す。別のパノラマから入るときの切り替わりの演出は §31.3.3。
- 描くたび(`beforeEachRender`): 球を視点の位置へ、半径を `(near + far) / 2` に置く。
- 入力(`attach`。window の捕捉の段で受け、canvas の上のものだけを見る):
  - パノラマの表示の間: `pointerdown`・`pointermove`・`pointerup`・`wheel`・`dblclick`・`contextmenu` を止める(`stopImmediatePropagation`、wheel と contextmenu は `preventDefault`)。右ボタンの押下は `menuPress` に取り、3 px 以内で離したら `events.menu(x, y, hit)`(hit は `surfaceAt` の面。§21.4.18)。メニューが開いている間(`menuOpen()`)の押下・Escape・ホイールは `events.closeMenu()` を呼ぶだけ(Escape で `back` しない)。メニューが閉じていれば Escape は `events.escape()` を呼び、真なら `back` しない。canvas の上の押下を止める直前(パノラマの表示の押下と点群の表示の印の押下)に `events.pressed()` を呼ぶ(止めた押下はポップオーバーの外クリックの受けへ届かないため。§68.10)。canvas の上の `pointermove` は押していない間もドラッグの間もカーソルの円盤を置き直し(`PanoCursor.set(surfaceAt(x, y))`。変われば `MarkOverlay.requestRender()`)、canvas の外では消す。左の押下からのドラッグで `dragLook`、ホイールで `wheelLook` して `site.setLook`。押していない間の `pointermove` は点群の表示と同じくホバーを当てる。3 px 以内で離したら `markerAt` で印を探し、当たって今のパノラマでなければ `events.pick(id)`。`keydown` は対象が入力の欄でなければ止め、Escape なら `events.back()`。
  - パノラマの表示の持ち手(3D モデルのギズモ・スペースクリアのセッション。機能設計 §20.3.5): canvas の上の押下は、`pressed()` と止めた後・メニューが開いていれば閉じるだけにした後、見回し・右ボタンの `menuPress` より先に `site.panoClaim.down(x, y, performance.now(), press)`(press はボタン・Shift・Ctrl(Meta を含む)・Alt・ポインタの番号)を問う。真なら押下を `claimed` に持ち、以後の `pointermove` は止めて `claimed.move(x, y)`、`pointerup` は `claimed.up(x, y, performance.now())`、`pointercancel` は `claimed.cancel()` へ渡し(どれもパノラマの表示を出た後でも先に見る)、見回し・印のクリック・POI のクリックにしない。Escape は `claimed.dragging` が真なら `claimed.cancel()` だけで、メニューを閉じず `back` もしない。押していない間の `pointermove` は canvas の上なら `panoClaim.hover(x, y)`、外なら `hover(null, null)`。`panoClaim` が null・偽を返した押下は今までどおり。パノラマの表示の `dblclick` は止めた後、`panoClaim.dblclick?.(x, y)`(スペースクリアの再配置。§62.18)を呼んでから今までどおり `events.poiDouble(x, y)` を呼ぶ(点群の表示も両方行う)。`keydown` は Escape の分岐の後、`code` が `Delete`・`Backspace` で `panoClaim.key(code)` が真なら `preventDefault()` する(形状編集の頂点の削除。入力の欄の上は `ownsKey` で見ない。`back` はしない)。
  - パノラマの表示の 3D モデルのクリック(機能設計 §20.3.5): 左の押下(`press`)を 3 px 以内で離し、印に当たらないときは、`events.surfaceClick` より先に `site.panoClick(x, y, performance.now())` を呼ぶ(選択・ダブルクリックの再配置は 3D モデルの調停が決める。§14.7.1)。その後の `surfaceClick`・`poiPointer({ kind: 'click' })` は今までどおり呼ぶ(点群の表示もクリックの選択と POI のクリックを両方渡す)。3 px を超えた離し(見回し)・印に当たった離し・持ち手が取った押下・右ボタンは渡さない。修飾キーは見ない。再配置の Ctrl + 左の押下は `site.panoClaim` が取る(上の項。§14.7.1)ので、見回し・クリックにならない。
  - 再配置のモードの間(`deps.relocating()`。Viewport が `scene.mode() === 'relocate'` を渡す)は、パノラマの表示の印をホバー(`#targetAt`)とクリック(`markerAt`)の当たりにしない(点群の表示の印の `blocked()` と同じ)。`dblclick` の `events.poiDouble` は変えない。
  - 点群の表示の間: 左の押下を 3 px 以内で離したとき(`pointerup`)と `dblclick` で `markerAt` が当たれば、その事象を止めて `events.visit(id)` を呼ぶ(押下は止めない。点群の操作のドラッグを妨げない)。`pointermove` は止めずに `pickMark(screenSubs(), screenMarkers(), x, y)` を `PanoDiscs.setHover` へ渡し、変われば `MarkOverlay.requestRender()`(点群は描き直さない)。計測の道具・体積の計測・メッシュ化の面の選択・3D モデルの再配置の間(`deps.blocked()`)は印を受けない。
- 印: `setMarkers(panos, floors, show, drawCloud)` で `buildPanoGroups(panos)` を持ち、`show`(「ロケーションマーカー」の切り替え)が偽なら空、他は点群の表示でもパノラマの表示でも §21.4.15 で選んだグループを `PanoDiscs.setGroups` へ渡す(§21.4.13)。AI のラベル付けの層(§15.10.4)は表示するパノラマを同じ位置に描くので、その層が印を描いている間は `drawCloud` を偽にして描かず、ダブルクリックとメニューの当たりだけに使う。Viewport は `PanoViewService.marks()`(表示するパノラマ全部の `markOf`)を渡す。
- AI のラベル付けの層の印は、状態を見せる間(AI のラベル付けで印を選ぶ間・実行の間)だけ出し、他の間は床の円盤(§21.4.12)だけを描く。パノラマの表示の間は出さず、「ロケーションマーカー」で隠した間も出さない(AI のラベル付けで印を選ぶ間は出す)。「ロケーションマーカー」で隠した間は点群の表示とパノラマの表示の印を空にして当たりにも使わない(ボタン `pano-markers-toggle` はパノラマの表示の間も出す)。

#### 21.4.4. `SiteViewController` に足すもの

- `setPanoMode(on)`: 入ると `navigator.cancel()`・`blur()`・`crop.cancel()`・`measure?.cancel()`(点のドラッグだけを取りやめる。§13.15.1)の後、点群の根(`view.root`)を隠す。戻ると点群を出し、`reselectNow()`。
- `panoOn` の間: ナビゲータの `active` を偽にし、`reselectNow` は点群を選び直さない(POI の並べ直しは行う)。`#pointer` は何もしない。
- `get panoClaim(): PointerClaim | null`: パノラマの表示で押下を先に問う持ち手(§21.4.3)。持ち手の列 `#panoClaims` を `combineClaims` で先から問う 1 つの持ち手で、列が空なら null。`useHideSession(hide)` がセッションの持ち手の包み(ナビゲータの列の先頭に入れるものと同じ)を列の先頭へ、`useModel3d(model3d)` が `model3d.gizmoClaim`(`SiteModel3d` の任意の口。`Model3dController` が満たす。§14.7.1)をカーソルを当て直す包み(`#cursorAfter`)で列の末尾へ入れ、外す関数はそれぞれの包みを列から除く(セッションが 3D モデルのギズモより先なのは点群の表示の列と同じ順。§62.18)。ナビゲータの持ち手の列(`pointerClaims`)にはこの 1 つの持ち手を入れない。
- `panoClick(x, y, time): void`: パノラマの表示の、印に当たらない 3 px 以内の左クリック(§21.4.3 が呼ぶ)。`panoOn` でなければ何もせず、3D モデルの層を載せていればその `panoClick(x, y, time)`(`SiteModel3d` の口。§14.7.1)へ渡す。
- `panoHides(p: Vec3): boolean`: `panoOn` の間だけ `#panoHidden?.(p, PANO_MODEL_OCCLUDE_BIAS_M) === true`(`setPanoHidden` で受けた今のパノラマの奥行きの隠れ。POI の visibility_check と同じ `PanoViewController.panoHidden` に、3D モデルを描く側の奥行きの球と同じ寄せ 0.1 m を渡す。§21.4.19)。奥行きが届いていない・その方向に値が無いときは偽。3D モデルのクリックの選択の当たりを外すのに使う(§14.7.1)。
- `setPanoSurface(fn)`: 画面の点の奥行きの画像の面(`{ point, normal } | null`)を返す関数。Viewport が `(x, y) => pano.surfaceAt(x, y)` を渡す(§21.4.18)。
- `groundPickAt(x, y): PickHit | null`: ライブラリのドロップの置き場所(§14.6.3)。`pickQuery(x, y)` の問いを `pickNearest([groundPickable, model3d.pickable])`(3D モデルの層が無ければ `[groundPickable]`)に問う。視点が無ければ null。`pickAt` は今までどおり点群とメッシュに問う(計測はパノラマの表示の間は `groundPickable` の列に問う。§13.15.1)。
- `get groundPickable(): Pickable`: 3D モデルの再配置・ライブラリのドロップとスペースクリアのセッション(再配置・置く前のクリック。§62.18)が拾う地の源。点群の表示の間は `cloudPickable`、`panoOn` の間は `setPanoSurface` の面を `{ point, depth: pickDepth(query, point), source: 'pano', normal }` で返す口(問いの `x`・`y` の面。奥行きは視線の向きの奥行きでメッシュの当たりと比べられる。面が無ければ null)。
- `setLook(cam)`: `navigator.set(cam)` と `#userMoved = true`。

#### 21.4.5. `PanoViewService`

```ts
export type ViewKind = 'cloud' | 'pano';
export interface PanoViewPort { enter(...): void; setImage(...): void; exit(): void; setMarkers(...): void; readonly look: PanoLook | null; cloudCamera(): CloudCamera | null; visit(position: Vec3): void }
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
  /** 点群の表示のまま撮影位置へ動く(機能設計 §20.3.7)。直前のパノラマにする。port.visit(位置)へ渡す。 */
  visit(imageId: number): void;
}
```

- サイトの番号(`SiteService.handle`)が替わると、一覧を `viewerPanoramas` で読み直し、点群の表示へ戻す。データセットの表示の切り替えで `panos` が替わり、今のパノラマが外れれば戻す。
- 直前のパノラマ(`#last`): `open` で開いたもの・`visit` で動いたもの。`toggle('pano')` は `#last` の撮影位置から水平 1 m 以内に `port.cloudCamera()` の位置があれば `#last`、そうでなければ `nearestPano`。
- `visit`: `#last` を置き、`PanoViewPort.visit(position)`(Viewport が `CloudNavigator.flyTo` で、向きと画角を保ってその位置へ動かす)。
- `open`: 世代を進め、`viewerPanoramas` の一覧から対象を引き、`viewerPanoImage(coarse)` → `createImageBitmap(Blob)` → 世代が同じなら `port.enter`(点群からなら `enterLook(port.cloudCamera())`、パノラマからなら今の向き、`look.target` があれば `lookToward`)、`stage = 'coarse'`。続けて `fine` を求め、世代が同じなら `port.setImage`・`stage = 'fine'`。粗い写真の失敗は `NoticeService` へ `notice.panoViewFailed` を出して `false`。
- 隣の印は `neighbours(panos, current)` を `footprint`(階は `DollhouseService.floors()`)へ置いて渡す。

#### 21.4.6. `floor-map-geom.ts`(純関数)

```ts
export type Affine2 = readonly [a: number, b: number, c: number, d: number, e: number, f: number]; // x' = a x + c y + e、y' = b x + d y + f(canvas の setTransform の並び)
/** 画像の画素(左上が原点の i, j)→ サイト座標の x・y(§20.5.1)。 */
export function mapPixelToSite(map: Pick<FloorMapImage, 'resolution' | 'origin'>, imageHeight: number, matrix: AffineMatrix12): Affine2;
export function composeAffine(outer: Affine2, inner: Affine2): Affine2;
/** カラーの地図を持たない階のうち、高さの範囲がカラーの地図を持つ階と重なるものを除く(planFloorIds が空か、全部除かれるなら floors のまま。§20.5.2)。 */
export function floorsWithPlans(floors: readonly FloorView[], planFloorIds: ReadonlySet<string>): readonly FloorView[];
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

- 収め方は `mapFitRect` の範囲を `fitMapRect(rect, aspect, 回転)`(回転 0 で `fitPlanRect(rect, aspect, null, PLAN_FIT_MARGIN)`)、ドラッグは `panMap`、ホイールは `height × exp(deltaY × MAP_WHEEL_RATE)` を範囲へ丸め、カーソルの点を動かさない(どちらも回した写しで)。
- 地図の回転(機能設計 §20.5.13。2026-11-07)。角度の丸めは main と共有する `src/shared/map-rotation.ts` に置き、`floor-map-geom.ts` に写しと操作の式を足す:

```ts
// src/shared/map-rotation.ts
export const MAP_ROTATION_STEP_DEG = 0.1;
export function normalizeMapRotation(deg: number): number;  // round(deg / 0.1) を 3600 で回して (−1800, 1800] の十分の一。有限でなければ 0、−0 は 0
export function isMapRotation(v: unknown): v is number;     // 有限で normalizeMapRotation(v) === v
// src/renderer/view/floor-map-geom.ts
export function siteToScreenAffine(v: PlanView, width: number, height: number, rotationDeg?: number): Affine2; // 既定 0
export function screenToSite(v: PlanView, x: number, y: number, width: number, height: number, rotationDeg?: number): [number, number];
export function panMap(v: PlanView, dx: number, dy: number, heightPx: number, rotationDeg?: number): PlanView;
export function zoomMap(v: PlanView, x: number, y: number, deltaY: number, width: number, height: number, rotationDeg?: number): PlanView;
export const MAP_ROTATE_MIN_PX = 12;
export function rotateMapDrag(start: number, center: readonly [number, number], from: readonly [number, number], to: readonly [number, number]): number | null;
export function northUpRotation(northDeg: number | null): number;      // null・有限でない → 0、ほかは normalizeMapRotation(90 − northDeg)
export function arrowCssDeg(dirDeg: number, rotationDeg: number): number; // normalizeMapRotation(90 − dirDeg − rotationDeg)
export const MAP_ROTATE_ANIM_MS = 200;
export function rotationTween(from: number, to: number, t: number): number;
export function fanScreenAngles(heading: number, spread: number, rotationDeg?: number): readonly [number, number];
export function fitMapRect(rect: { x0: number; y0: number; x1: number; y1: number }, aspect: number, rotationDeg?: number): PlanView;
```

  - 写しの式: k = 1 ÷ `planMetersPerPx(v, height)`、W = max(1, width) ÷ 2、H = max(1, height) ÷ 2、c = cos φ、s = sin φ(φ は回転のラジアン)。`siteToScreenAffine` は [k c, −k s, −k s, −k c, W − k (c cx − s cy), H + k (s cx + c cy)](x' = a x + c y + e、y' = b x + d y + f の並び)。φ = 0 はこれまでの [k, 0, 0, −k, W − k cx, H + k cy] をそのまま返す。
  - 逆(`screenToSite`): m = 1 ÷ k、dx = x − W、dy = H − y として (cx + (c dx + s dy) m, cy + (−s dx + c dy) m)。
  - `panMap`: 画面の動き (dx, dy) から ux = c dx − s dy、uy = −s dx − c dy とし、中心を (cx − ux m, cy − uy m) へ(φ = 0 で `panPlan` と同じ)。`zoomMap`: カーソルの中心からの差 (dx, dy) で同じ ux・uy を作り、中心を (cx + ux (m0 − m1), cy + uy (m0 − m1)) へ(φ = 0 はこれまでの式のまま)。
  - `rotateMapDrag`: from・to の center からの差の画面の atan2 の差 Δ(度)を start から引いて `normalizeMapRotation`(画面の y は下向きなので、atan2 の増える向きは時計回り)。from か to が center から `MAP_ROTATE_MIN_PX` 未満なら null。
  - `rotationTween`: d = `normalizeMapRotation(to − from)`、u = t を 0〜1 に丸めたもの、u ≥ 1 なら `normalizeMapRotation(to)`、そうでなければ `normalizeMapRotation(from + d (1 − (1 − u)²))`。
  - `fanScreenAngles`: a = heading + 回転 として [−(a + spread ÷ 2), −(a − spread ÷ 2)] をラジアンで(canvas の `arc` の始まりと終わり)。
  - `fitMapRect`: 回転 0 は `fitPlanRect(rect, aspect, null)`。ほかは幅 w・高さ h の矩形の外接 rw = w |c| + h |s|、rh = w |s| + h |c| を矩形の中心に置いた矩形で `fitPlanRect`。
  - `layoutMapCrop` の回転の取っ手の代わりの向き(写した向きが潰れるとき)に地図の回転を足す(crop 詳細設計 §10.12.1)。

#### 21.4.7. `FloorMapService` と `<sv-floor-map>`

一覧とグリッドマップの読み込みの順と、タイルの持ち方(`tilesOf`)は §37.4.1 で替えた。

- 自動の階: 視点の高さを含む階(`floorContaining`)にパノラマがある(パノラマの無いサイトでは階に入る)ならその階、そうでなければ(全体を見下ろす視点など)視点に水平に最も近いパノラマの階、パノラマも無ければ高さに最も近い階。視点が無ければ先頭のパノラマの高さで決める。`FloorMapService` は表示するパノラマ(`PanoViewService.panos`)を deps で受ける。
- 地図の階 `floors`: `floorsWithPlans(deps.floors() ?? [], tiled() の info.floorId の集合)`。カラーの地図の一覧が届くと階の列が縮むので、`choice` の番号は縮んだ列の番号で読む(届く前に手で選ぶことは想定しない)。
- `FloorMapService`: `open`(設定 `panels.map.open`。`setOpen` は設定へ保存する)・`choice`(`'auto'` か階の番号)・`maps`(データセット ID → `ImageBitmap` と置き方)・`tiled`(カラーの地図の諸元と四分木のノード)・`tilesOf(mapId)`(その地図のタイルの `ImageBitmap` の列。まだ読んでいなければ読み始めて null を返し、届いたら `tilesVersion` を進める。読むのは出している階の地図だけで、持つのは新しい順に 2 階)・`reason`(`'noMap'`・`'loading'`・`null`)・`camera`(視点。Viewport が描くたびに比べて置く)・`floors`(`DollhouseService.floors()`)・`shownFloor`(自動なら視点の高さ、手なら選んだ階)。サイトの番号が替わると `viewerFloorMaps` を読み直す(開いているときだけ。閉じていれば次に開いたとき)。
- 地図の画像の読み(`app.config.ts` の `decode`): PNG を `ImageBitmap` にし、`OffscreenCanvas` で画素を読み、`gridmapInk` → `inkLevels` → 段ごとに `inkRgba` を `createImageBitmap(ImageData)` へ。`LoadedFloorMap` は段の列 `levels`(段 k は 2^k 分の 1)を持つ。
- `<sv-floor-map>`: §20.2 の canvas と、その上に重ねる帯。canvas の大きさは区画の大きさ(`ResizeObserver`)で決め、変わると描き直して収め直す。描くのは §20.5.3 の順。出している階の FLOOR の `id` に当たるカラーの地図があれば、`visibleTargets`・`drawPlan`(§21.4.9)で描くタイルを選び、`composeAffine(siteToScreenAffine(view), tilePlacement(info, node))` を `setTransform` に当てて `drawImage(tile, u × px, v × px, size × px, size × px, 0, 0, px, px)` で描く(グリッドマップは描かない)。無ければ下のグリッドマップを描く。行列は `composeAffine(siteToScreenAffine(view), mapPixelToSite(map, h, datasetMatrix))`(行列は `CloudView.datasetMatrix(id)`。まだ無いデータセットは描かない)から画面の 1 px あたりの画像の画素 perPx = 1 / √|det| を求め、段 k = `levelForScale(perPx, levels.length)` を、行列に 2^k の拡大を足して `setTransform` に当て、滑らかに `drawImage` する。暗いテーマでは `filter = 'invert(1)'` で墨を白にする。視点の扇は `clampMarker(x, y, w, h, 8)` の位置に描き、外なら縁取りを破線にする。パノラマの印は `mapMarkerRadius`・`thinMarkers`(§21.4.10)で半径と描く印を決め、`drawRing` で描く。ホバー(押していない `pointermove` で当たった印)はその印だけ不透明度を 1.0 にする。クリックとドラッグは §20.5.4(印のクリックは点群の表示なら `PanoViewService.visit`、パノラマの表示なら `open`)。POI は `PoiService.selected()` の位置。canvas の `cursor` は `default`(計測の点を地図で置ける間は `crosshair`)。計測の描画と点の置きは §13.17.4。
- 地図の回転(機能設計 §20.5.13。2026-11-07):
  - `FloorMapService`: `rotation`(signal。度、既定 0。サイトが替わっても戻さない)・`north`(signal。サイト座標での北の向きの度か null。今はいつも null で、読む元が無い)・`northUp`(computed。`northUpRotation(north())`)・`setRotation(deg, save)`(`normalizeMapRotation` で丸めて置き、save が真なら `deps.saveRotation?.(値)`)・`syncRotation(deg)`(丸めて置くだけ。保存しない)。deps に `saveRotation?: (rotation: number) => void` を足す(無ければ残さない)。
  - `app.config.ts`: `saveRotation` は `settings.patch({ panels: { map: { rotation } } })`。`computed(() => settings.settings().panels.map.rotation)` を effect で読み、`untracked` で `syncRotation` を呼ぶ(値で比べるので、ほかの設定の変更やドラッグの途中では当て直さない)。
  - `<sv-floor-map>`: 描く effect は `rotation()` を追う。`#draw`・`#siteAt`・`#click`・`wheel`・`move` のパン・`screenOf`・タイルの見える範囲の 4 隅・`#fit` の収め方・扇の角・`layoutMapCrop` の第 3 引数に、同じ `rotation` を通す。POI・パノラマの印と計測(§13.17)と作成・編集中のスペースクリア(§62.27)は `toScreen` と `#siteAt`(スペースクリアのドラッグは押した時点の `screenToSite`)を通るので、そのまま回る。
  - 入力: `down` は `button === 2`、または `button === 0` かつ `shiftKey` のとき、ほかの判定より先に `#rotateDrag = { start: rotation(), from: [x, y], moved: false }` を置く(ポインタを捕まえ、戻す動きを止め、`press` を捨てる)。`move` は `#rotateDrag` があれば `CLICK_MOVE_PX` を超えてから `rotateMapDrag(start, [w ÷ 2, h ÷ 2], from, 今)` を `setRotation(値, false)`(null なら置かない)。`up` は角度が start と違えば `setRotation(今, true)`、同じなら何もしない(クリックにしない)。window の `keydown`(捕捉の段)の Escape と `pointercancel` は `setRotation(start, false)` で戻して `#rotateDrag` を捨てる。canvas の `contextmenu` は今までどおり既定の動作を止める。
  - 方位のボタン: `.body` の後に `@if (!map.reason())` で `.compass`(右下 8 px、縦に 4 px おき)を置き、`button.dir` を 2 つ: `map-north`(`turnTo(map.northUp())`、題と `aria-label` は `floorMap.northUp`)・`map-site-up`(`turnTo(0)`、`floorMap.siteUp`)。`[class.on]` と `[attr.aria-pressed]` は `northOn = rotation() === northUp()`・`siteUpOn = rotation() === 0`。絵は SVG の矢印で、`transform: rotate(arrowCssDeg(north() ?? 90, rotation()))`(北)・`rotate(arrowCssDeg(90, rotation()))`(サイト座標)。`.dir.on` はアクセントの面に白。
  - `turnTo(target)`: 動いていれば止め、今が target なら何もしない。`requestAnimationFrame` で t = 経過 ÷ `MAP_ROTATE_ANIM_MS` の `rotationTween(from, target, t)` を `setRotation(値, t ≥ 1)` で置き、t ≥ 1 で終える。`#stopTurn`(押す・別のボタン・破棄)は `cancelAnimationFrame` して今の角度を `setRotation(今, true)` で保存する。
  - 試験の口 `floorMap()` に `rotation`(`FloorMapService.rotation()`)と `northUp`(`northUp()`)を足す(`shared/test-probe.ts` の `FloorMapProbe`、`viewport.ts`)。`floorMapScreen(x, y)` は回した写しで返す。
- 試験の口 `floorMap()`: `{ open, reason, floor, auto, maps, tiles, size, view, panos: [{ imageId, x, y, r }], hidden, camera: { x, y, outside } | null }`(`tiles` は描いたカラーのタイルの数、`size` は canvas の [幅, 高さ]、`hidden` は間引いた印の数、`r` は描いた半径)(camera は描いた位置。外なら縁に寄せた位置で outside: true)(座標は canvas の CSS px)と、`floorMapScreen(x, y)`(サイト座標 → canvas の px)。
- クロップの箱(2026-11-06): クロップ中は箱の断面と取っ手を描き、取っ手と箱の内側の押下を地図のパンとクリックより先に受ける。配線と口 `drawn.crop` は §10.12。

#### 21.4.8. Viewport とメニューとプレート

- 上部の道具: `.tools` は上部の左右 8 px の間に広げ(`left: 8px; right: 8px`。隙間はクリックを 3D 表示へ通す `pointer-events: none`、子は `auto`)、先頭の `.lead`(`margin-right: auto`)に `view-kind-pano`・`view-kind-cloud`(`[disabled]` は表示するパノラマが無い・入れない間)・`pano-markers-toggle` を置いて左端に寄せ、残りは右寄せにする。点群の表示の道具の組 `view-cloud-tools`(`view-dollhouse-toggle`・`view-orbit`・`view-projection`・`view-crop`。`view-crop` はクロップの入切で `CropService.setEnabled(!active())`、条件は `canToggle()`。crop 機能設計 §9.3)・向きのボタンの組・`view-fit` は、それぞれ `@if (panoView.kind() === 'cloud')` で囲んで点群の表示の間だけ出す(パノラマの表示の条件を `disabled` に持たない。2026-11-06)。`view-fit` の押下は念のため `back()` の後に全体を収めるままにする。パノラマの表示へ入ったとき `DollhouseService` がオービットなら `setCamera('firstPerson')` を呼ぶ。左上の札 `pano-label`(パノラマの表示の間)。`blocked`(入れない間)は `volume.measuring() || mesh.selecting()`(3D モデルの再配置のモードは含めない。2026-11-10 ユーザー指示「再配置のモードの間は、パノラマの表示へ入れません。この制約は外してください」)。i18n `panoView.reason.blocked` も体積の計測と面の選択だけを挙げる。`PanoViewController` の `deps.blocked` は `panoView.blocked() || measure.tool() !== null || scene.mode() === 'relocate' || AI のラベル付けの印の選び` で、再配置のモードの間は点群の表示の印を受けない形を続ける。パノラマの表示へ入る・戻るで `scene.mode()` を変えない(再配置のモードのまま入り、そのまま戻る)。
- メニュー: `ViewMenu` の「パノラマで見る」(入力 `pano`・`ViewMenuItem` の `'pano'`・`nearestPano` での最寄りのパノラマ)は 2026-11-07 に除いた。`place`(偽で 3D モデルの項目を出さない)は残す。パノラマの表示では `PanoViewController` の `events.menu(x, y, hit)` を受け、`canPlace()` のときだけ `menu.set({ x, y, hit, place: true })` で開く(§21.4.18)。`events.closeMenu` は `closeMenu()`、`menuOpen` は `menu() !== null`。Viewport の `openMenu` は `canPlace()` か「表示するパノラマがあり入れる」のときに開く。選ぶと、開いた位置の点群の印(`PanoViewController.markerAt`)か、当たりの点に最も近いパノラマを開く(当たりが無ければ何もしない)。
- プレート: `PlateFlyRequest` に `pano: { readonly imageId: number } | null` を足す(代表の読み、無ければ最初の読み)。Viewport の飛ぶの effect は、`pano` があり `PanoViewService.has(id)` で入れるなら `open(id, { target: center })`、開けなければ(`false`)飛ぶ。
- 試験の口 `panoView()`: `{ kind, currentId, stage, loading, look, position, markers: [{ imageId, x, y }], panos }`。

#### 21.4.9. `floor-map-tiles.ts`(純関数)

```ts
/** 段 l のタイルの一辺(m) = sizeM / 2^l。 */
export function tileSide(info: Pick<TiledMapInfo, 'sizeM'>, level: number): number;
/** タイルの画素(左上が原点の u, v)→ サイト座標の Affine2(機能設計 §20.5.5 の置き方)。 */
export function tilePlacement(info: TiledMapInfo, node: QuadNode): Affine2;
/** 画面の 1 px の長さ metersPerPx に合う段(sizeM / (tilePx × 2^l) ≤ metersPerPx の最も浅い l、無ければ depth)。 */
export function chooseTileLevel(info: TiledMapInfo, metersPerPx: number): number;
/** 見えている範囲(画面の四隅のサイト座標)に交わるノードのうち、選んだ段に着いたもの・それより浅い子の無いもの(幅優先の順)。 */
export function visibleTiles(info: TiledMapInfo, nodes: readonly QuadNode[], level: number, corners: readonly (readonly [number, number])[]): number[];
/** 対象ごとに、自分のタイルがあればそれ、無ければ読めている最も近い祖先の対応する部分(u, v, size は祖先の画像の幅に対する割合)。どちらも無ければ描かない。 */
export function tileDrawPlan(nodes: readonly QuadNode[], targets: readonly number[], has: (node: number) => boolean): { target: number; source: number; u: number; v: number; size: number }[];
/** 葉のタイルの四隅の範囲(サイト座標)。ノードが無ければ null。 */
export function tiledBounds(info: TiledMapInfo, nodes: readonly QuadNode[]): { x0: number; y0: number; x1: number; y1: number } | null;
/** 出している階に当たるカラーの地図(floorId が FloorView.id と同じもの。無ければ null)。 */
export function tiledMapForFloor(tiled: readonly TiledMapInfo[], floor: Pick<FloorView, 'id'> | undefined): TiledMapInfo | null;
```

- `shared/tiled-map.ts` の `parseQuadtree(quadtree, depth): QuadNode[] | null` は bundle-editor の `shared/site-map.ts` と同じ(写した部分を変えるときは BE の側と一緒に直す)。

#### 21.4.10. `map-marker.ts`(印の見た目と大きさ)

```ts
export const MARKER_RIM_RGB = [51, 51, 51] as const;   export const MARKER_RIM_ALPHA = 0.9;
export const MARKER_INNER_RATIO = 0.72;                 export const MARKER_INNER_ALPHA = 0.75;
export const MAP_MARKER_OPACITY = 0.7;                  export const MAP_MARKER_HOVER_OPACITY = 1.0;
export const MAP_MARKER_RADIUS_M = 0.4;                 export const MAP_MARKER_MIN_PX = 8;
export const MARKER_THIN_RATIO = 0.6;
/** 地図の印の画面の半径(px): max(MAP_MARKER_MIN_PX, MAP_MARKER_RADIUS_M ÷ metersPerPx)。 */
export function mapMarkerRadius(metersPerPx: number): number;
/** 間引き(貪欲法): 並びの順に、残したどの点とも spacing 以上離れていれば残す。first の点は必ず先に残す。残すかの真偽を同じ順で返す。 */
export function thinMarkers(points: readonly { x: number; y: number }[], spacing: number, first?: number): boolean[];
/** canvas に輪の印を描く(外周 → 内側の帯の色。全体に opacity を掛ける)。 */
export function drawRing(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, inner: string, opacity: number): void;
```

- AI のラベル付けの点の印(`pano-markers.ts`): 点の直径 `PANO_MARKER_PX` = 14(今のパノラマ 20)、断片のシェーダで r > 0.72 を外周(濃い灰・0.9)、内を中の色(状態で accent・警告の色 `#f59e0b`・白)・0.75 で描き、全体に不透明度(通常 0.7・済み 0.35)を掛ける。`pano-pick.ts` の `PANO_PICK_RADIUS_PX` は 7。
- 地図の印の中の色は、そのパノラマの撮影の高さの帯の色(§21.4.12 の `heightBand`・`HEIGHT_COLORS`)。

#### 21.4.11. 中央パネルの分割・設定・カーソル

- 2026-11-06 に中央パネルの分割は §58 へ移した(上下・左右のペインと設定 `center`)。下の 3 項目(設定・`splitter.ts`・並び)はそれまでの形で、`panels.map` の型と `fitMapHeight`・`dragMapHeight` は残すが画面は使わない。
- 設定: `AppSettings.panels.map: { open: boolean; height: number; rotation: number }`、`SettingsPatch.panels.map?: Partial<…>`、`SETTINGS_LIMITS.mapPanel = { min: 120, max: 2000, default: 320 }`、`DEFAULT_SETTINGS.panels.map = { open: true, height: 320, rotation: 0 }`。main の `normalizeSettings` は左右と同じ `readPanel` の形で読み(`width` の代わりに `height`)、`parseSettingsPatch` は `left`・`right`・`map` の 3 つを受ける。
- `rotation`(2026-11-07。§21.4.7 の地図の回転): `normalizeSettings`(`readMapPanel`)は数なら `normalizeMapRotation` で丸めて採り、数でなければ 0。`parseSettingsPatch`(`parseMapPanelPatch`)は `open`・`height`・`rotation` の 3 つのキーだけを受け、`rotation` は `isMapRotation`(有限で 0.1° 刻みの (−180, 180])でなければ形の違い(null)。
- `splitter.ts`: `MIN_VIEW_PX = 160`、`fitMapHeight(total, height)` = height を [120, max(120, total − 160 − 5)] に挟んだもの、`dragMapHeight(want, total)` も同じ範囲に挟む(total は中央パネルの高さ)。
- (2026-11-06 まで)`viewport.ts` の並び: `.stage`(3D 表示。`flex: 1`)→ 断面の帯(出ているとき)→ サイトを開いている間だけ `floor-map-splitter`(開いているとき。`cursor: row-resize`)と `<sv-floor-map>`(開いていれば `fitMapHeight` の高さ、閉じていれば見出しの行だけ)。境目のドラッグは `trackSplitDrag` で、動かす間は表示の高さ、離したら `settings.patch({ panels: { map: { height } } })`。
- カーソル: `SiteViewController.#applyCursor` はクロップの取っ手と 3D モデルのギズモの形(`grab`・`grabbing`)> 計測の点の掴む形(`grab`・`grabbing`)だけを当て、他は空(矢印)にする。計測の `armed`・`placing` の `crosshair` と POI のホバーの `pointer` は当てない。`<sv-floor-map>` の canvas は `cursor: default`。

#### 21.4.12. 撮影の高さの帯と円盤の式(`height-band.ts`)

```ts
export type HeightBand = 'low' | 'medium' | 'high';
export const HEIGHT_LOW_M = 1.5; export const HEIGHT_HIGH_M = 1.9;
export const HEIGHT_COLORS: Readonly<Record<HeightBand, string>> = { low: '#AABEDC', medium: '#C8DCC8', high: '#DCBEAA' };
export const DISC_RADIUS_M = 0.4; export const DISC_MIN_PX = 4; export const DISC_LIFT_M = 0.01;
/** 撮影の高さ h の帯(h < 1.5 は低、< 1.9 は中、他は高。NaN は中)。 */
export function heightBand(h: number): HeightBand;
/** 床の z: floorZ があればそれ、無ければ footprint(§21.4.1)の z。 */
export function floorZOf(p: Pick<ViewPano, 'position' | 'floorZ'>, floors: readonly FloorView[]): number;
/** 透視の画面の 1 px の長さ(m): 2 × depth × tan(fov / 2) ÷ heightPx。 */
export function metersPerPxAt(depth: number, fovDeg: number, heightPx: number): number;
/** 円盤の拡大率: max(1, DISC_MIN_PX × metersPerPx ÷ DISC_RADIUS_M)。 */
export function discScale(metersPerPx: number): number;
/** カーソルの入っている円盤のうち最も手前(画面の中心からの距離 ≤ 画面の半径)。無ければ null。 */
export function pickDisc(discs: readonly { imageId: number; x: number; y: number; r: number; depth: number }[], x: number, y: number): number | null;
```

- 円盤と飾りの three のオブジェクトと当たりの使い方は §21.4.13。`pickDisc` は §21.4.13 の `pickMark` が使う。
- `pano-source.ts` の `parseImageRow` は `scs_floor_location`(数 3 つ)の z を `floorZ` に読む(無い・形が違えば null)。`viewImagesBody` は `scs_floor_location` も残す。

#### 21.4.13. 3D 表示のパノラマの印(`pano-groups.ts`・`pano-discs.ts`)

機能設計 §20.5.9 を実装する。

```ts
export const GROUPING_RADIUS_M = 0.3; export const GROUP_THICKNESS_M = 0.02;
export const SUB_ORDER: readonly HeightBand[] = ['high', 'medium', 'low'];
export const ICON_SIZE_RATIO = 1.6; export const SPHERE_RADIUS_RATIO = 2; export const LINE_RADIUS_RATIO = 0.08;
export interface MarkPano { readonly imageId: number; readonly camera: Vec3; readonly floorZ: number; readonly band: HeightBand }
export interface PanoGroup { readonly base: MarkPano; readonly low?: MarkPano; readonly medium?: MarkPano; readonly high?: MarkPano }
/** 並びの順に貪欲に、水平の距離 ≤ radius で帯の空いたものをまとめる(mmview2 の buildGroups)。 */
export function buildPanoGroups(panos: readonly MarkPano[], radius?: number): PanoGroup[];
/** 中 > 高 > 低(どれも無ければ base)。 */
export function priorityPano(group: PanoGroup): MarkPano;
/** 高 → 中 → 低 の在る帯。 */
export function subEntries(group: PanoGroup): MarkPano[];
export function groupHas(group: PanoGroup, imageId: number): boolean;
/** サブマーカーの寸法(mmview2 の showSubMarkersFor の式)。 */
export function subLayout(n: number, groupRadius: number): SubLayout; // radius・thickness・orbit・lift・iconSize・sphereRadius・lineRadius
export function subAngle(i: number, n: number): number;              // π/2 + (i − (n − 1) / 2) × π/3
export function subCenter(x: number, y: number, orbit: number, angle: number): [number, number];
/** 垂線の z の両端: 撮影位置から面へ、始まりを球の半径だけ寄せる。長さ 0.0001 m 以上。 */
export function lineSpan(cameraZ: number, planeZ: number, sphereRadius: number): { from: number; to: number };
/** サブマーカーを先に pickDisc、無ければグループの円盤を pickDisc。 */
export function pickMark(subs: readonly ScreenDisc[], groups: readonly ScreenDisc[], x: number, y: number): { kind: 'sub' | 'group'; imageId: number } | null;
```

- `PanoDiscs`(three。単体試験で数えない。シーンは §21.4.14 の重ねのもの):
  - `setGroups(groups, visible)`: グループごとに `Mesh(CylinderGeometry(0.4, 0.4, 0.02, 32), MeshBasicMaterial({ color: 白, opacity: 0.5, transparent, depthTest: false, depthWrite: false }))` を x 軸まわりに 90° 回して (base の撮影位置の x・y, base の床の z + 0.01) に置き、`renderOrder` 1。作り直しの前に広げていたグループが新しい列にもあれば、広げ直してホバーのサブマーカーも戻す。
  - `setHover(target | null)`: グループの円盤なら、そのグループを広げて(他を畳み)不透明度 0.7。サブマーカーなら(広げているグループのものだけ)そのサブマーカーを強調。null・列に無い的なら畳む。変われば真。
  - 広げる: `subEntries` の n 個について `subLayout(n, 0.4)` で、円盤 `CylinderGeometry(r, r, t, 16)`(帯の色・0.9・`renderOrder` 100)をグループの中心から `subCenter(0, 0, orbit, subAngle(i, n))` だけずらして円盤の z + lift に、球 `SphereGeometry(r × 2, 24, 16)`(帯の色・0.35・0.5)とアイコンの `Sprite`(`getCameraIconTexture` と同じ線画を白で描き `SpriteMaterial.color` に帯の色、一辺 r × 1.6・0.6)を撮影位置に、垂線 `CylinderGeometry(r × 0.08, r × 0.08, 長さ, 8)`(帯の色・0.6・0.3)を撮影位置の x・y で `lineSpan(撮影位置の z, 円盤の z, r × 2)` の間に置く。畳むと捨てる(Sprite の geometry は共有なので捨てない)。
  - サブマーカーの強調: 円盤を白、球を不透明度 0.65 で色を白へ 0.5 寄せる、垂線を不透明度 1.0。外れたら戻す。
  - `update(camera, heightPx)`(重ねの描く前): グループの円盤を透視なら `discScale(metersPerPxAt(奥行き, fov, heightPx))` で x・z に拡大し、広げたサブマーカーを同じ倍率で半径と中心からのずれを拡大して置き直す。
  - `screenGroups`・`screenSubs`(画面の中心・半径・奥行き)・`expanded`・`hoverSub`・`decorCount`・`decorProbe()`(試験の口: 広げたサブマーカーごとの円盤・球・アイコンの位置と帯の色)・`dispose()`。
- `PanoViewService.marks`(computed): 表示するパノラマを `markOf(p, floors)`(`{ imageId, camera: position, floorZ: floorZOf, band: bandOf }`)にした列。点群の表示とパノラマの表示で同じ列(隣の印の 10 m の絞り込みは除いた)。

#### 21.4.14. 印の重ね(`mark-overlay.ts`)と読み込み中の描き直しの間隔

機能設計 §20.5.10 を実装する。

```ts
export class MarkOverlay {
  readonly scene: Scene;
  constructor(canvas: HTMLCanvasElement, engine: Pick<ViewEngine, 'activeCamera' | 'width' | 'height' | 'pixelRatio' | 'afterEachRender' | 'onResize'>);
  beforeRender(fn: () => void): () => void; // 描く前(印の拡大)
  afterRender(fn: () => void): () => void;  // 描いた直後(試験の口のホバーの遅れ)
  requestRender(): void;                    // 印だけを次のフレームで(requestAnimationFrame を 1 本)
  renderNow(): void;                        // 待ちを消して今描く
  setComposite(on: boolean): void;          // 真の間は印を 3D 表示の canvas へ描かせる(§21.4.16。自分の canvas は透明にする)
  get composite(): boolean;
  dispose(): void;
}
```

- `WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true })`、出力の色空間は 3D 表示と同じ線形、消す色は透明。大きさは `engine.onResize` で 3D 表示の大きさと画素の比に合わせる(CSS は 100%)。
- `engine.afterEachRender` で `renderNow()`(3D 表示が描いた同じフレームで、同じ `activeCamera` で描く)。印だけの変化は `requestRender()`。
- canvas は Viewport のテンプレートの 3D 表示の canvas の直後に置く(`data-testid="mark-canvas"`・`position: absolute; inset: 0; pointer-events: none`。計測のラベルの層より下)。
- `ViewEngine`・`FrameScheduler` に `afterEachRender(fn)` を足す(描いた直後に呼ぶ。次のフレームは求めない)。
- 読み込み中の描き直しの間隔: `SiteViewController` の `CloudView` の `changed`(ノードが届いた・載せ残しがある)は、前に描いてから `LOAD_RENDER_INTERVAL_MS`(150 ms)経っていなければ、経つまで描き直しを待つ(待ちは 1 本。選び直しの `requestReselect` は今までどおり)。視点の操作などの `requestRender` は待たない。
- 試験の口: `PanoViewController.hoverTimes`(ホバーが変わった `pointermove` の `timeStamp` から [ハンドラ, 重ねを描き終わり, その次のフレーム] の ms。200 件)と `renderTimes`(3D 表示の描く時間。400 件)を `panoView()` の `hoverTimes`・`renderTimes` で出す。

#### 21.4.15. 3D 表示に出す印の選び方(`pano-groups.ts` の足し分)

機能設計 §20.5.11 を実装する。

```ts
export const MARK_RANGE_M = 100; export const MARK_MAX_COUNT = 50;
/** カメラの位置 p が入っている階の区画の階の番号(高さが床 ≤ z < 上端、平面が区画の中)。どれにも入らなければ null。 */
export function cameraFloor(floors: readonly FloorView[], p: Vec3, areas: readonly (FloorRegion | null)[]): number | null;
/** 階ごとの区画: region があればそれ、無ければその階のパノラマの撮影位置を囲む矩形 + MAP_FIT_PAD_M、パノラマも無ければ null。 */
export function floorAreas(floors: readonly FloorView[], panos: readonly MarkPano[]): (FloorRegion | null)[];
/** from から range 以内(3 次元)で、floor が null でなければグループの階(base の高さの floorIndexOf)が floor のものを、近い順に count 個まで(等しい距離は並びの先)。 */
export function selectGroups(groups: readonly PanoGroup[], from: Vec3, floor: number | null, floors: readonly FloorView[], range?: number, count?: number): PanoGroup[];
/** 選んだ組の鍵(base の画像 ID を並べたもの。組が変わったかを比べる)。 */
export function groupsKey(groups: readonly PanoGroup[]): string;
```

- `clipGroups`(§21.4.13)は `selectGroups` に置き換えて除く(`PANO_CLIP_M` は `MARK_RANGE_M` にする)。
- `PanoViewController.setMarkers(panos, floors, show, drawCloud)`: `buildPanoGroups(panos)` と `floorAreas(floors, panos)` を持つ。
- 選び直し `#select()`(重ねの描く前に毎回と、`setMarkers`・`enter`・`exit` で): パノラマの表示は `selectGroups(groups, 今の撮影位置, floorIndexOf(floors, 今の z), floors)`、点群の表示は `selectGroups(groups, カメラの位置, cameraFloor(floors, カメラの位置, areas), floors)`(カメラが無ければ空)。階の無いサイトは floor を null にする。`groupsKey` が前と同じなら `PanoDiscs.setGroups` を呼ばない(作り直さない)。
- Viewport は `PanoViewService.marks()` と `DollhouseService.floors()` を渡す。
- 2D 地図(`<sv-floor-map>`)の印の間引きは変えない(出している階のパノラマ全部を `thinMarkers` に渡す。§21.4.10)。

#### 21.4.16. ロケーションマーカーの遮蔽(`mark-occlusion.ts`・`pano-depth-sphere.ts`・`mark-composite.ts`・`nvr-depth.ts`・`viewer:pano-depth`)

機能設計 §20.5.12 を実装する。

```ts
// src/shared/viewer-api.ts
export interface ViewPanoDepthRequest { readonly handle: number; readonly imageId: number }
export interface ViewPanoDepth { readonly width: number; readonly height: number; readonly mm: Uint16Array }
export function parseViewPanoDepthRequest(v: unknown): ViewPanoDepthRequest | null; // handle・imageId の 2 つだけ
// ViewerBridge.viewerPanoDepth(request): Promise<Result<ViewPanoDepth | null>>(チャネル viewer:pano-depth)

// src/main/ai/nvr-depth.ts
export const NVR_DEPTH_FIRST = 128; export const NVR_DEPTH_TILES = 32;
export function decodePngRgb(bytes: Uint8Array): { width: number; height: number; rgb: Uint8Array } | null; // インターレース無し、色の型 0・2・6 は 8 bit、3(パレット)は 1・2・4・8 bit、フィルタ 0〜4
export function readNvrDepthMm(nvr: Uint8Array): { width: number; height: number; mm: Uint16Array } | null; // 正距円筒の型のエントリ 128〜159 を 8 × 4 に並べ R + 256 × G

// src/renderer/view/mark-occlusion.ts
export const MARK_OCCLUDE_BIAS_M = 0.3;
export function depthToward(depth, quaternion, origin, point): number | null; // 局所へ戻した方向の画素(最近傍)の m。0 と同じ位置は null
export function hiddenByDepth(depth, quaternion, origin, point, bias?): boolean;
export function depthMeters(depth): Float32Array; // 奥行きの画像の mm を同じ並び(行 0 が上 = 緯度 +90°)の m にする。0(値なし)は 0

// src/renderer/view/mark-composite.ts(点群の表示の遮蔽。描画先の作り方と renderer は差し替えられる)
export function biasedDepth(z: number, near: number, far: number, ortho: boolean, bias: number): number; // 窓の深度を視線の奥へ bias m 寄せた窓の深度(1 以上は 1、0〜1 に収める)
export function compositeDepth(z: number, solid: number | null, near: number, far: number, ortho: boolean, bias: number): number; // min(biasedDepth(z), solid)。solid が null なら biasedDepth(z)
export function hasVisibleMesh(root: Object3D): boolean;  // 根と途中の親が見えていて、その下に Mesh があるか
export function createSolidDepthTarget(width: number, height: number): WebGLRenderTarget; // 深度だけの描画先(深度テクスチャ、MSAA なし)
export interface MarkLayer { readonly scene: Scene; before(): void }
export class MarkComposite {
  constructor(factory?: TargetFactory, solidFactory?: TargetFactory); // 既定は cloud-edl.ts の createDepthTarget(色 MSAA 4・深度テクスチャ)と createSolidDepthTarget
  target(width, height): WebGLRenderTarget;             // 大きさが違えば作り直す(深度だけの描画先も捨てる)
  drawSolids(renderer, scene, roots: Iterable<Object3D>, camera): boolean; // 置いた物の層の根だけを深度だけの描画先へ描く。描く根が無ければ捨てて偽
  readonly solid: boolean;                              // 深度だけの描画先を描いているか
  compose(renderer, layer: MarkLayer, camera): boolean; // 描画先の色と compositeDepth の深度を画面へ写し、印を地なし・消さずに描く。描画先が無ければ偽
  dispose(): void;
}
// ViewEngine: setMarkLayer(layer: MarkLayer | null)・renderMarks(): void・registerOccluder(root: Object3D): () => void

// src/renderer/view/pano-depth-sphere.ts(three と WebGL の配線。単体試験のカバレッジに数えない)
export const PANO_DEPTH_SPHERE_RENDER_ORDER = -10;
export class PanoDepthSphere {
  constructor(scene: Pick<Scene, 'add'>);
  setDepth(depth: ViewPanoDepth | null): void;          // depthMeters を DataTexture(RedFormat・FloatType・NearestFilter・flipY 偽)にする
  setPano(position: Vec3Tuple, quaternion: QuatTuple): void; // 撮影位置と向き(シェーダへは向きの逆)
  place(position: Vec3Tuple, radius: number): void;    // 球の中心と半径(視点の位置、近平面と遠平面の間)
  visible: boolean;                                     // 奥行きがあるときだけ真にできる
  dispose(): void;
}
```

- `ViewerService.panoDepth(request)`: `panoImage` と同じく一覧・目次を引き、奥行きの段(段 4 の範囲)だけを写真の段と同じ順(メモリ → PIN → ディスクキャッシュ → IVION。§43.4.2)で読んで `depthMmFromTiles` を返す(main の中で解く。worker を使わない。1,024 × 512 で数 ms)。`readNvrDepth`(メッシュ化の奥行きのタイル)は今も null のまま(呼び手の切り替えは別の作業)。
- 設定: `AppSettings.markerOcclusion: boolean`(既定 false。プライマリ)と `PaneDisplay.markerOcclusion`(副ペイン。§47.6・§58.7)。`parseSettingsPatch` は真偽値だけを受け、`SettingsStore` は真のときだけ真で読む。入切は 3D 表示の帯の印の入切の隣のボタン `pano-markers-occlusion`(プライマリは `viewport.ts`、副ペインは `view-toolbar.ts` で接頭辞 `pane-<位置>-` 付き。印を出している間だけ押せ、状態は `aria-pressed`。i18n `settings.markerOcclusion`・`settings.markerOcclusionTitle`)。2026-11-07 までは `DisplayPanel` のチェックボックス `marker-occlusion` だった。
- `PanoViewService.open`: 入った後に `viewerPanoDepth({ handle, imageId })` を細かい写真と並べて求め、世代と今のパノラマが同じなら `PanoViewPort.setDepth(imageId, r.ok ? r.value : null)`。
- `PanoViewController`:
  - `setOcclusion(on)`(Viewport が設定の effect で呼ぶ)・`setDepth(imageId, depth)`(今のパノラマと違う ID は捨てる)・`panoHidden(point)`(POI 用)。
  - `#select()`(§21.4.15)は遮蔽で組を除かない(どちらの表示も画素ごとに隠すので、組は選んだまま。当たりは見えている画素だけ。§21.4.17)。`PanoDiscs.setDepthTest` には遮蔽 ON をそのまま渡す(点群の表示・パノラマの表示とも)。
  - パノラマの表示の画素ごとの遮蔽: `PanoDepthSphere` を印の重ね(`MarkOverlay.scene`)に置き、重ねの `beforeRender` で、遮蔽 ON・パノラマの表示・今のパノラマの奥行きが届いているときだけ `visible` を真にして `place(視点の位置, (near + far) / 2)`(写真の球と同じ置き方)。`PanoDiscs.setDepthTest(on)` に「遮蔽 ON かつパノラマの表示」を渡す(グループの円盤・サブマーカー・球・アイコン・垂線の材質の `depthTest`。`depthWrite` は偽のまま。後から作るサブマーカーにも当てる)。`setDepth`・`enter` で奥行きの球へ奥行きと撮影位置・向きを渡す(違うパノラマの奥行きは渡さない)。
  - 奥行きの球のシェーダ: 頂点は写真の球と同じ。断片で、撮影位置から断片の位置への方向 d を向きの逆で局所へ戻し、写真の球と同じ正距円筒の式で奥行きのテクスチャを引く(m)。0 なら `discard`、在れば点 = 撮影位置 + d × (m + `MARK_OCCLUDE_BIAS_M`) を `uViewProj`(描く直前の `onBeforeRender` でカメラの `projectionMatrix × matrixWorldInverse`)で写し、`gl_FragDepth = ndc.z × 0.5 + 0.5`(0〜1 に収める)。材質は `colorWrite: false`・`depthWrite: true`・`depthTest: true`・`depthFunc: AlwaysDepth`(深度の比較を切ると WebGL は深度も書かないため)・`side: BackSide`・不透明(印の半透明の列より先に描く)。描く順 `PANO_DEPTH_SPHERE_RENDER_ORDER`。
  - 重ねの renderer は深度バッファを持ち(`WebGLRenderer` の既定)、`autoClear` で描くたびに色と深度を消す。カメラは 3D 表示と同じ `engine.activeCamera`(近平面・遠平面も同じ)。
  - 点群の表示の画素ごとの遮蔽(2026-11-05): 遮蔽 ON かつ点群の表示の間は `MarkOverlay.setComposite(true)`(`setOcclusion`・`enter`・`exit` で当て直す)。`MarkOverlay` は `engine.setMarkLayer({ scene, before })`(before は重ねの描く前の関数)を渡し、自分の canvas を一度消して透明にする。
  - `ViewEngine` の描く関数: 印の層が無ければ今までどおり。在れば (1) `MarkComposite.target` の描画先へ `CloudEdlPass.render(renderer, scene, camera, 描画先)` で描き(エッジの強調の 3 段も描画先へ。`CloudEdlPass.render` に出力の描画先の引数を足し、既定は null = 画面)、(1') `drawSolids(renderer, scene, 登録された根, camera)` で置いた物の層を深度だけの描画先へ描き、(2) `compose`: 画面へ全面の四角形で描画先の色を写し `gl_FragDepth = compositeDepth(描画先の深度, 深度だけの描画先の深度)`(`depthFunc: AlwaysDepth`。深度だけの描画先が無ければ `biasedDepth(描画先の深度)`)、(3) `layer.before()` の後に `autoClear` を切って背景を外し印のシーンを描く。副ペインの合成(§58.7 の `marks.occlude`)も (1)(1')(2)(3) を同じ順に描く((1') はそのペインで描く根だけ)。
  - 置いた物の根の登録(2026-11-08): `ViewEngine.registerOccluder(root)` は寄せ無しの深度で印を隠す根(シーンの直下の子)を持ち、戻り値で外す(足す・外すで描き直しを求める)。名前で探さない。登録するのは `Model3dLayer`(作ったときに自分の根 `sv-model3d` を登録し、`dispose` で外す。`Model3dLayerEngine` の `registerOccluder` は省ける)と、`Viewport` が作る `MeshLayer`・`TiledLayer`・`BimObjectLayer` の根(`Viewport` の後片付けで外す)。半透明の面(メッシュの重ね・不透明度 1 未満のタイル・候補と却下のオブジェクト・分ける平面)は材質が `depthWrite` 偽なので深度だけの描画先にも書かれず、印を隠さない。部材の重ね `BimLayer` は面が半透明で深度を書かないので登録しない。
  - `drawSolids`: 合成の描画先が無い・登録された根のうちシーンの直下の子で `hasVisibleMesh` が真のものが無ければ、深度だけの描画先を捨てて偽。在れば合成の描画先と同じ大きさの深度だけの描画先(大きさが違えば作り直す)へ、シーンの直下の子のうちその根と光源(材質の版を変えないため)だけを見える状態にし、背景を外し、`autoClear` を真にし、`renderer.state.buffers.color` の `setMask(false)`・`setLocked(true)` で色を書かずに描く。後で色の書き込み・描く先(null)・`autoClear`・背景・子の見え方を元へ戻す。材質はそのまま使う(両面・`depthWrite` は層の材質のとおり)。
  - `MarkOverlay.renderNow()` は合成の間、3D 表示の描いた直後(`afterEachRender`)からは描かず(3D 表示の (3) で描き済み)後の関数だけを呼び、それ以外(ホバーの `requestRender`)は `engine.renderMarks()` を呼ぶ。`renderMarks` は描画先が今の大きさで在れば (2)(3) だけを描き(点群は描き直さない。`afterEachRender` も呼ばない)、無ければ `requestRender()`。
  - `biasedDepth`: 透視は 視線の奥行き v = near × far ÷ (far − z × (far − near)) に bias を足し z' = far × (v' − near) ÷ (v' × (far − near))、平行投影は z' = z + bias ÷ (far − near)。z が 1 以上(点の無い画素)は 1。
  - 中心 1 点の判定(`pickAt` して `hiddenByHit`、視点の鍵 `poseKey`、止まって 150 ms の測り直し)は除く。
  - 試験の口: `occludedGroups`(いつも空。丸ごと隠すグループは無い)・`depthImageId`・`depthSphere`(奥行きの球を描いているか)・`cloudDepth`(点群の表示で点群の深度で隠しているか = `MarkOverlay.composite`)。口 V の `occluded`・`depthImageId`・`depthSphere`・`cloudDepth`。
  - 奥行きが届いた・入ったときに `deps.poisChanged()`(Viewport は `SiteViewController.refreshPois()`)。
- `PanoViewController` の入力: パノラマの表示の間、押していない `pointermove` で印を広げていなければ `events.poiPointer({ kind: 'hover', x, y })`(広げていれば `leave`)、印の外のクリックで `events.poiPointer({ kind: 'click', x, y })`。Viewport は `SiteViewController.panoPoiPointer(note)` へ渡す(パノラマの表示の間だけ `#pick` の当たりで POI の聞き手へ hover / click / leave を出す)。
- `SiteViewController`: `setPanoHidden(fn)`(Viewport が `(p, bias) => PanoViewController.panoHidden(p, bias)` を渡す。`bias` を省けば印の寄せ)・`refreshPois()`。パノラマの表示の間は、`occlude` の POI のうち `fn(location)` が真のものを `#drawPois` の列から除き、`#poiHidden` も同じ判定で当たりから外す(点群の表示はこれまでどおり点群の拾い)。
- 偽 IVION: `pano-map-site.ts` の `panoNvr` はエントリ 128〜159 に、部屋の面(と `panoMapSite({ partitionX })` の仕切り)までの距離を kke と同じ形(128 px の RGB の PNG、R + 256 × G の mm)で置く。`partitionX` は点群にも x = partitionX の全面の点を足す(写真には描かない)。
- 撮影の高さの帯(§21.4.12 の `heightBand`)は高さを mm に丸めてから比べる(5.1 − 3.6 = 1.4999… が低に入らないため)。

#### 21.4.17. 見えている画素の当たり(`mark-pick.ts`)

機能設計 §20.5.10・§20.5.12 の遮蔽 ON の当たりを実装する(2026-11-05)。

```ts
// src/renderer/view/mark-pick.ts
export function encodeMarkId(id: number): [number, number, number]; // ID + 1 を R + 256 G + 65536 B に
export function decodeMarkId(rgba): number | null;                   // 不透明でない・0 は null
export interface MarkPickItem { readonly mesh: Mesh; readonly id: number }
export class MarkIdPass {
  pick(renderer, scene, camera, width, height, x, y, items, keep: (o) => boolean, depth?: (renderer, target) => void): number | null;
  dispose(): void;
}
// PanoDiscs.pickItems(): { items, targets: MarkTarget[] }   // グループの円盤 → サブマーカーの円盤の順に ID 0, 1, …
// MarkOverlay.pick(x, y, items, keep): number | null | undefined
// ViewEngine.pickMarks(scene, x, y, items, keep): number | null | undefined
// MarkComposite.depthAt(renderer, camera, u, v): boolean     // 描画先の (u, v) の写す段と同じ深度(compositeDepth)だけを書く(色は書かない)
```

- `PanoViewController.#targetAt(x, y)`: 幾何の当たり `pickMark` で候補が無ければ null。遮蔽 OFF なら候補をそのまま。遮蔽 ON なら `PanoDiscs.pickItems()` を `MarkOverlay.pick` へ渡し、ID が在ればその的、null なら当たり無し、undefined(判定できない。合成の描画先がまだ無い)なら幾何の候補。ホバー・クリック・ダブルクリック・押下・`markerAt` はみなこれを通る。読むのはカーソルが動いた・押した・離したときで、幾何の候補があるときだけ。
- `MarkIdPass.pick`: 1 × 1 の描画先(深度あり、MSAA なし)を消して(透明)、`depth` があれば先に呼び、`camera.setViewOffset(width, height, x, y, 1, 1)` で カーソルの 1 画素だけを写して scene を描き、`readRenderTargetPixels` で読む。描く間は、items の円盤の材質を ID の色の不透明な `MeshBasicMaterial`(`depthTest`・`depthWrite` 真)に替えて見せ、`keep` が真のもの(奥行きの球 `pano-depth-sphere`)と `Group` 以外を隠し、背景を外し `autoClear` を切る。後で、見た目・材質(ID の材質は捨てる)・視野(`clearViewOffset` と `aspect`。three の `setViewOffset` は `aspect` を書き換える)・描く先・消す色・`autoClear`・背景を元へ戻す。
- パノラマの表示(重ねの renderer): 奥行きの球が scene にあるので `depth` は無し。点群の表示で合成の間(3D 表示の renderer): `ViewEngine.pickMarks` が `MarkComposite.depthAt(u = (x + 0.5) ÷ W, v = 1 − (y + 0.5) ÷ H)` を `depth` に渡す(写す段の uniform `uPick` でその 1 点の深度を引き、`colorWrite` を切って描く)。
- 遮蔽 OFF は今までどおり幾何の当たりだけ(描き直さない)。

#### 21.4.18. カーソルの円盤と右クリックの面(`pano-surface.ts`・`pano-cursor.ts`)

```ts
// src/renderer/view/pano-surface.ts(純関数)
export const PANO_NORMAL_STEP_PX = 2;        // 法線に使う隣の画素までの距離
export const PANO_NORMAL_MAX_RATIO = 0.2;    // 隣の画素の距離の差の上限(中心の距離に対する比)
export const PANO_NORMAL_MIN_DIFF_M = 0.05;  // その下限(m)
export interface PanoSurface { point: Vec3; normal: Vec3; distance: number; fitted: boolean }
export function panoSurfaceAlong(depth: Pick<ViewPanoDepth, 'width' | 'height' | 'mm'>, quaternion: QuatW, origin: Vec3, dir: Vec3): PanoSurface | null;

// src/renderer/view/pano-cursor.ts(three の配線。単体試験のカバレッジに数えない。拡大率と側面の模様は純関数・定数として試す)
export const PANO_CURSOR_RADIUS_M = 0.15; PANO_CURSOR_SEGMENTS = 24; PANO_CURSOR_HEIGHT_M = 0.05; PANO_CURSOR_OPACITY = 0.5; PANO_CURSOR_COLOR = 0xffffff; PANO_CURSOR_MAX_PX = 50;
export const PANO_CURSOR_SIDE_ROWS: readonly [r, g, b, a][];  // 側面の模様(上から 1 × 8)
export function panoCursorScale(radiusPx: number, maxPx = PANO_CURSOR_MAX_PX): number;  // min(1, maxPx / 2 / radiusPx)
export function panoCursorSidePixels(rows = PANO_CURSOR_SIDE_ROWS): Uint8Array;        // 行 0 が下なので逆順に詰める
export class PanoCursor {
  constructor(scene: Scene);                   // 印の重ねのシーンに Group 'pano-cursor' を足す
  get surface(): PanoSurface | null;
  set(surface: PanoSurface | null): boolean;   // 面に置く(位置と lookAt(位置 + 法線)。up は +z)。null は消す。変われば真
  update(camera, heightPx: number): void;      // 描く前に、画面の直径が上限を超えるときだけ縮める(透視のみ)
  dispose(): void;
}
```

- `panoSurfaceAlong`(機能設計 §20.3.8): `dir` を四元数の共役で局所へ戻し `equirectPosition` で画素(最近傍)を取り、距離 d(mm ÷ 1000)が 0 なら null。位置は `origin + dir × d`。法線は、左右・上下に `PANO_NORMAL_STEP_PX` 離れた画素(x は周期で回し、y は端で止める)の面の位置(画素の中心の方向 × その距離)の差の外積。隣の画素は値なし・`|dn − d| > max(PANO_NORMAL_MIN_DIFF_M, PANO_NORMAL_MAX_RATIO × d)` なら使わず、その側を中心の画素の位置で代える。左右か上下の両側とも使えない・外積が 0 なら `fitted` 偽で法線は `−dir`。法線は `dir` との内積が正なら反転してカメラの側へ向ける。
- `PanoCursor`: 円(`CircleGeometry(0.15, 24)`、`MeshBasicMaterial` 白・`DoubleSide`・不透明度 0.5・`transparent`・`depthTest`/`depthWrite` 偽、`renderOrder` 0.1)と側面(`CylinderGeometry(0.15, 0.15, 0.05, 24, 1, 開いた筒)` を `rotateX(π/2)` で軸を z に、`DataTexture` 1 × 8 の模様、同じ材質の設定、`renderOrder` 0)を `Group` に入れる。`update` は `metersPerPxAt(距離, fov, heightPx)` で画面の半径 px を求め `panoCursorScale` で縮める。IVION 12.1 の `CursorLayer`(`CURSOR_RADIUS` 0.15・`CURSOR_SEGMENTS` 24・`CURSOR_HEIGHT` 0.05・`CURSOR_NORMAL_MODE_OPACITY` 0.5・`CURSOR_MAX_PX_SIZE` 50・`cursor_side.png` 1 × 8)と同じ値。
- `PanoViewController.surfaceAt(x, y)`: 今のパノラマと、その imageId の奥行きの画像と、視点(`site.navigator.camera`)が揃っているときだけ、`screenRayDir(camera, x, y, width, height)` の方向で `panoSurfaceAlong(depth, pano.quaternion, pano.position, dir)`。右クリックの当たりは `{ point, depth: distance, source: 'pano', normal }`(`PickSource` に `'pano'` を足した。§14.6.3)。
- Viewport の配置の手がかり(`#dropHint`)と再配置の面合わせ(`Model3dController`)は、当たりの `source` が `cloud` のときだけ `fitPlaneAt` で法線を求め、`mesh`・`pano` は当たりの `normal` を使う。`DropHint.source` は `pano` を `cloud` に写す(点群と同じ扱いで落とす)。

#### 21.4.19. 3D モデルの奥行きの遮蔽(`pano-depth-sphere.ts`・`mark-occlusion.ts`・`poi-layer.ts`)

機能設計 §20.3.5。IVION 12.1.6 の写真の球(`ImageMaterial` の `imageFS`)が奥行き + 0.1 m の深度を書き、モデルを同じ深度バッファで比べるのと同じ形を、3D 表示のシーンにもう 1 つの奥行きの球を置いて作る。

```ts
// src/renderer/view/mark-occlusion.ts
export const PANO_MODEL_OCCLUDE_BIAS_M = 0.1;   // 3D モデルの寄せ(IVION の safety margin)。描く側とクリックの当たりが同じ値を使う

// src/renderer/view/pano-depth-sphere.ts
export interface PanoDepthSphereOptions { readonly bias?: number; readonly name?: string }  // 省けば MARK_OCCLUDE_BIAS_M・'pano-depth-sphere'
export class PanoDepthSphere {
  constructor(scene: Pick<Scene, 'add'>, options?: PanoDepthSphereOptions);
  // 他は §21.4.16 と同じ
}

// src/renderer/view/poi-layer.ts
class PoiLayer { setDepthTest(on: boolean): void }  // 材質の depthTest。変わったときだけ needsUpdate

// src/renderer/view/pano-view-controller.ts
class PanoViewController {
  panoHidden(point: Vec3, bias?: number): boolean;  // 既定 MARK_OCCLUDE_BIAS_M
  get modelDepth(): boolean;                        // 3D 表示のシーンの奥行きの球を描いているか(試験の口)
}
```

- `PanoViewController` の constructor で `new PanoDepthSphere(engine.scene, { bias: PANO_MODEL_OCCLUDE_BIAS_M, name: 'pano-model-depth-sphere' })` を作る(印の重ねの奥行きの球 §21.4.16 とは別の物。シェーダ・材質・描く順 `PANO_DEPTH_SPHERE_RENDER_ORDER` は同じ)。
- `engine.beforeEachRender` で、今のパノラマがあり、持っている奥行きの画像の ID が今のパノラマと同じときだけ `visible` を真にし、写真の球が見えていれば同じく `place(視点の位置, (near + far) / 2)`。遮蔽の設定 `markerOcclusion` は見ない。`enter` で `setPano(position, quaternion)`、別のパノラマへ移って奥行きを捨てるときは `setDepth(null)`、`setDepth(imageId, depth)`(今のパノラマの ID だけ)で `setDepth(depth)` して描き直しを求め、`exit` で `visible` を偽、`dispose` で捨てる。
- 描く順: three は不透明の列を renderOrder の順に描くので、写真の球(−10。深度を比べず書かない)と奥行きの球(−10)が 3D モデル(0)・メッシュ化の結果・部材より先に描かれ、深度を比べる物は奥行きの画像の深度と比べられる。透明の列(半透明のモデル・選択の枠 `FRAME_RENDER_ORDER`・スペースクリアの箱の面)は不透明の列の後なので、同じく比べられる。`depthTest` 偽の物(ギズモ `OVERLAY_RENDER_ORDER`・下書きの線・衝突の印・プレートの記録の印・視野の錐など)は隠れない。計測の線とラベルは DOM、パノラマの印とカーソルの円盤は印の重ねの canvas なので関わらない。パノラマの表示の間は点群の根が見えないので、`CloudEdlPass.render` はシーンを 1 回描くだけになり、深度は消されずに続く。副ペイン(§58.7)は `only` に入れた根だけを描くので、奥行きの球は描かない。
- 精度: 深度は `gl_FragDepth = ndc.z × 0.5 + 0.5` で、3D モデルの断片と同じカメラ(`engine.activeCamera`。パノラマの表示は透視の一人称で、反転・対数の深度は使わない)の深度バッファの値になる。奥行きの画像は撮影位置からの距離で、視点は撮影位置にあるので、球の断片の方向 = 視線の方向。遠平面より奥は 1 に収め、値の無い方向は `discard` して消した深度(1)のまま隠さない。
- `SiteViewController.setPanoMode(on)` は `PoiLayer.setDepthTest(!on)` を呼ぶ: パノラマの表示の間は POI の印の深度を比べない(隠れは `#drawPois` の visibility_check の印ごとの判定だけ。奥行きの球の深度で印の一部が欠けず、3D モデルの後ろでも隠れない。IVION の POI の重ねと同じ)。点群の表示へ戻ると比べる(点群・3D モデルで隠す今までの形)。
- クリックの当たり(§21.4.4 の `panoHides`)は `panoHidden(point, PANO_MODEL_OCCLUDE_BIAS_M)`。当たりの点は `pickMesh` の視線の上で最も手前のモデルの面で、描く側もその画素の最も手前の面の深度を奥行き + 0.1 m と比べるので、同じ画素の向きなら判定が一致する(どちらも奥行きの画像の最近傍の画素を引く)。
- 試験の口 V に `modelDepth`(`PanoViewController.modelDepth`)を足す(`PanoViewProbe.modelDepth`)。

### 21.5. 定数

| 名前 | 値 | 場所 |
|---|---|---|
| `VIEW_PANO_WIDTH` | 粗い 1,024・細かい 4,096 | viewer-api.ts |
| `VIEWER_NVR_KEEP` | 2 | viewer-service.ts |
| `GRIDMAP_MAX_BYTES` / `GRIDMAP_YAML_MAX_BYTES` | 32 MiB / 64 KiB | gridmap.ts |
| `PANO_FOV_MIN` / `PANO_FOV_MAX` / `PANO_PITCH_LIMIT` | 30 / 100 / 85(度) | pano-look.ts |
| `PANO_WHEEL_DEG` | 0.05 | pano-look.ts |
| `PANO_NEIGHBOUR_M` / `PANO_EYE_HEIGHT_M` | 10 / 1.6 | pano-look.ts |
| `SETTINGS_LIMITS.mapPanel` | 120〜2,000・既定 320(px) | bridge-api.ts |
| `MIN_VIEW_PX` | 160(px) | splitter.ts |
| `TILED_MAP_MAX_BYTES` / `VIEWER_TILED_KEEP` | 64 MiB / 2 | tiled-map.ts |
| `MAP_MARKER_RADIUS_M` / `MAP_MARKER_MIN_PX` | 0.4(m)/ 8(px) | map-marker.ts |
| `MAP_MARKER_OPACITY` / `MAP_MARKER_HOVER_OPACITY` | 0.7 / 1.0 | map-marker.ts |
| `MARKER_INNER_RATIO` / `MARKER_THIN_RATIO` | 0.72 / 0.6 | map-marker.ts |
| `PANO_MARKER_PX` / `PANO_PICK_RADIUS_PX` | 14 / 7(px) | pano-pick.ts |
| `HEIGHT_LOW_M` / `HEIGHT_HIGH_M` | 1.5 / 1.9(m) | height-band.ts |
| `DISC_RADIUS_M` / `DISC_MIN_PX` / `DISC_LIFT_M` | 0.4(m)/ 4(px)/ 0.01(m) | height-band.ts |
| `GROUPING_RADIUS_M` / `MARK_RANGE_M` / `MARK_MAX_COUNT` | 0.3 / 100(m)/ 50 | pano-groups.ts |
| `MARK_STYLE` | グループ 白 0.5 / 0.7・サブ 0.9 / 白・球 0.35 / 0.65・垂線 0.6 / 1.0 | pano-discs.ts |
| `MARK_ORDER` | 垂線 0.3・球 0.5・アイコン 0.6・グループ 1・サブ 100 | pano-discs.ts |
| `LOAD_RENDER_INTERVAL_MS` | 150(ms) | constants.ts |
| `MARK_OCCLUDE_BIAS_M` | 0.3(m) | mark-occlusion.ts |
| `PANO_MODEL_OCCLUDE_BIAS_M` | 0.1(m) | mark-occlusion.ts |
| `PANO_NORMAL_STEP_PX` / `PANO_NORMAL_MAX_RATIO` / `PANO_NORMAL_MIN_DIFF_M` | 2(px)/ 0.2 / 0.05(m) | pano-surface.ts |
| `PANO_CURSOR_RADIUS_M` / `PANO_CURSOR_HEIGHT_M` / `PANO_CURSOR_SEGMENTS` / `PANO_CURSOR_OPACITY` / `PANO_CURSOR_MAX_PX` | 0.15(m)/ 0.05(m)/ 24 / 0.5 / 50(px) | pano-cursor.ts |
| `PANO_DEPTH_SPHERE_RENDER_ORDER` | −10 | pano-depth-sphere.ts |
| `NVR_DEPTH_FIRST` / `NVR_DEPTH_TILES` | 128 / 32 | nvr-depth.ts |
| `MAP_HIT_PX` | 8 | floor-map-geom.ts |
| `MAP_FIT_PAD_M` | 3(m) | floor-map-geom.ts |
| `MAP_CAMERA_INSET_PX` | 8 | floor-map-geom.ts |
| `MAP_INK_GAIN` / `MAP_INK_MIN_SIDE` | 2.5 / 64(px) | floor-map-raster.ts |

### 21.6. 単体試験の方針

- 純関数(`viewer-api.ts`・`gridmap.ts` の `gridmapYamlPath`・`parseGridmapYaml`・`readFloorMaps`、`tiled-map.ts`・`shared/tiled-map.ts`、`pano-look.ts`、`floor-map-geom.ts`、`floor-map-raster.ts`・`floor-map-tiles.ts`・`map-marker.ts` の式、`splitter.ts` の地図の高さ)は分岐 100%(`drawRing` は canvas の偽で描く順を見る)。
- `ViewerService` は偽の `PanoSourcePort`・偽の読み手・偽の worker で、一覧の写し・PIN と IVION の引き分け・`.nvr` の 2 件の持ち方・閉じた番号・worker の失敗を見る。分岐 90% 以上。
- worker の `viewPano` は、`ai-pano.ts` と同じ作り方の小さな `.nvr`(正距円筒の型)を偽の復号器・符号化器で通して、横幅と応答の形を見る。
- PIN の足した項目は、古い記録を読めること・`images` と置き方の記録を足すこと・`viewerStore` の 4 つの引き方を見る。
- `PanoViewService` は偽の bridge と偽の `PanoViewPort` で、粗い → 細かいの順・古い世代の捨て方・失敗・向きの決め方・サイトの替わりを見る。`PanoSphere`・`PanoViewController`・`<sv-floor-map>` の DOM と WebGL の配線はカバレッジに数えない(E2E で見る)。
- カーソルの円盤(§21.4.18)は、面の式 `panoSurfaceAlong` を平面の奥行きの画像で分岐 100%、`PanoCursor` は拡大率と側面の模様の純関数と定数、コントローラと Viewport の配線は原文で見る。
- 3D モデルの奥行きの遮蔽(§21.4.19)は、寄せの定数と `hiddenByDepth` の境目、`PanoDepthSphere` の引数と見え方(WebGL を持たない Scene)、`PoiLayer.setDepthTest`、`SiteViewController` の `setPanoMode`・`panoHides` を値で、コントローラと Viewport の配線を原文で見る。隠れの見え方は E2E(FT-2212 の画素)で見る。

### 21.7. E2E の見本

- 見本のサイト `e2e/fake-ivion/pano-map-site.ts`(ID 140、「地図棟」): データセット 1 つに、撮影位置の違う 3 枚のパノラマ(AI の見本と同じ作り方の正距円筒。物の方向の印を描く)と、本物の PNG のグリッドマップと `.yaml`、階 2 つの `site_model` を持つ。
- 偽 IVION の `SiteDef` に `tiledMaps?: { id, floorId, bundle, file, nvr, sizeM, tilePx, depth, quadtree, center, yaw }[]` を足す。在れば `GET /api/site/{id}/tiled_maps` が本物と同じ項目の行を返し、`prefix_in_site` が `datasets_web/<bundle>` の署名で `/_cdn/<サイト>/datasets_web/<bundle>/<file>` を配る。地図棟は 1F に、部屋の壁と床を色で描いた深さ 2 の四分木(根 + 子 4 + 孫 4。部屋の範囲だけ)のカラーの地図を持つ。
- 偽 IVION の `DatasetDef` に `gridmapImage?: { png: Buffer; yaml: string }` を足す。在れば `gridmap()` はその PNG を返し、`maps/<名前>.yaml` の経路で置き方を返す。無いデータセットの `.yaml` は 404(今までどおり)。
- `e2e/pano-map.spec.ts` に足す見本: (4) 地図の区画が中央パネルの下に出て、1F はカラーのタイル(口 F の tiles > 0・maps 0)、2F はタイルが無いのでグリッドマップ(tiles 0・maps 1)で描く。境目のドラッグで区画の高さが変わって設定に残り、閉じる・開くも設定に残る。地図と 3D 表示の印の上でカーソルが `auto`(矢印)。印の半径が 8 px 以上で、縮めると間引かれる。
- `e2e/kke.spec.ts` に足す見本: 本物の kke で「RVCテスト２」を開き、地図の区画に 10FL のカラーのタイルが描かれ(tiles > 0)、パノラマの印が出ることを確かめ、スクリーンショットを残す(読み取りだけ。パスワードが無ければ skip)。
- `e2e/pano-map.spec.ts`: (1) 印のダブルクリックでパノラマへ入り、粗い → 細かい、ドラッグとホイール、隣の印で移る、Escape で戻ると視点が撮影位置 (2) 地図が出て、パノラマの印のクリックで開き、印の外のクリックで視点が移る (3) プレートの見本のサイトで読み取りを行い、一覧で記録を選ぶとパノラマが開いてプレートの中心が画面の中央の近くにある。
