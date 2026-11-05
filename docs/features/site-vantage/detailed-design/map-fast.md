<!-- detailed-design.md のパーツ(§37 2D フロアマップの速い表示)。節番号(§)は通し番号。目次: ../detailed-design.md -->

## 37. 2D フロアマップの速い表示

上位は機能設計 §37(functional-design/map-fast.md)。フロアマップの詳細設計 §21(detailed-design/pano-map.md)のうち、§21.2 の IPC の型、§21.3.1 の `ViewerService` のカラーの地図の部分、§21.3.5 の `tiled-map.ts` の取り寄せ、§21.4.7 の `FloorMapService` の読み込みとタイルの持ち方を、本章のとおりに替える。他は §21 のまま。

### 37.1. ファイル構成

| ファイル | 変えること |
|---|---|
| `src/shared/viewer-api.ts` | チャネル `tiledMaps` を足し、`TiledMapRequest` に `nodes`、`TiledMapTiles` をノードの番号と PNG の組の列にする。`FloorMapList` から `tiled` を外す。`ViewerBridge` に `viewerTiledMaps` を足す |
| `src/main/viewer/tiled-map.ts` | 目次の読み(`tiledIndexTail`・`parseTiledIndex`・`readTiledIndex`)とエントリの読み(`fetchTiledEntry`)を足し、丸ごとの読み(`fetchTiledMap`・`TILED_MAP_MAX_BYTES`)を除く |
| `src/main/viewer/viewer-service.ts` | `tiledMaps` を足し(一覧と目次の先読み)、`tiledMap` をノードごとの取り寄せにする。`floorMaps` から諸元を外す |
| `src/main/viewer/viewer-ipc.ts`・`src/preload/preload.ts` | `viewer:tiled-maps` を足す |
| `src/renderer/services/floor-map.service.ts` | 一覧とグリッドマップを並行に読み、タイルをノードごとにまとめて求め、グリッドマップの復号を要るまで遅らせる |
| `src/renderer/app/floor-map.ts` | 試験の口の `drawn.pending` を足す(描き方は変えない) |

### 37.2. 共有の型(`viewer-api.ts`)

```ts
export const VIEWER_CHANNELS = { panoramas: 'viewer:panoramas', panoImage: 'viewer:pano-image', floorMaps: 'viewer:floor-maps', tiledMaps: 'viewer:tiled-maps', tiledMap: 'viewer:tiled-map' } as const;
/** 1 回の viewer:tiled-map で求めるノードの数の上限。 */
export const TILED_NODES_MAX = 64;
export interface TiledMapRequest { readonly handle: number; readonly mapId: number; readonly nodes: readonly number[] }
/** 読めたノードだけ(求めた順)。 */
export interface TiledMapTiles { readonly tiles: readonly { readonly node: number; readonly png: Uint8Array }[] }
export interface FloorMapList { readonly maps: readonly FloorMapImage[]; readonly skipped: readonly { datasetId: number; reason: FloorMapSkipReason }[] }
// ViewerBridge に viewerTiledMaps(handle: number): Promise<Result<readonly TiledMapInfo[]>> を足す。
/** handle・mapId・nodes の 3 つだけ。nodes は 1〜TILED_NODES_MAX 個の、重なりの無い 0 以上の安全な整数。他は null。 */
export function parseTiledMapRequest(v: unknown): TiledMapRequest | null;
```

### 37.3. main

#### 37.3.1. `tiled-map.ts`

```ts
/** 同時に読むエントリの数。 */
export const TILED_FETCH_CONCURRENCY = 8;
/** ノード k のエントリの位置と長さ。 */
export interface TiledIndex { readonly offsets: readonly number[]; readonly sizes: readonly number[] }
/** 目次として読む末尾の長さ = NVR_FOOTER_SIZE + 4 × nodeCount。 */
export function tiledIndexTail(nodeCount: number): number;
/**
 * 末尾 tail(長さ tiledIndexTail(nodeCount))と全長 fileSize → 目次。末尾 3 バイトが RVN・件数(フッタの 32 バイト目からの big-endian 4 バイト)が nodeCount・
 * サイズ表の合計 + 4(先頭の印)がサイズ表の始まり(fileSize − tail の長さ)と同じ、のどれかが合わなければ null。offsets[0] は 4。
 */
export function parseTiledIndex(tail: Uint8Array, fileSize: number, nodeCount: number): TiledIndex | null;
/** probe で全長を求め、末尾を fetchTo で読んで parseTiledIndex。全長が末尾 + 4 より小さい・安全な整数でなければ null。通信の失敗は投げる。 */
export function readTiledIndex(source: Pick<PinSource, 'probe' | 'fetchTo'>, row: Pick<TiledMapRow, 'storagePath' | 'nodeCount'>, signal: AbortSignal): Promise<TiledIndex | null>;
/** ノード node のエントリを fetchTo(offsets[node], sizes[node])で読む。長さ 0 のエントリは読まずに空。 */
export function fetchTiledEntry(source: Pick<PinSource, 'fetchTo'>, row: Pick<TiledMapRow, 'storagePath'>, index: TiledIndex, node: number, signal: AbortSignal): Promise<Uint8Array>;
```

- 読み手は `{ sitePath: storagePath }` の参照で `probe`・`fetchTo` を呼ぶ(§21.3.5 のまま。データセット ID は −1)。受け手は大きさの決まったバイト列に書き、長さが合わなければ `invalid`(`length`)。
- `splitTiledMap`(PIN のファイルを分ける)は残す。

#### 37.3.2. `ViewerService`

- サイトの状態に `indexes: Map<地図の ID, Promise<Result<TiledIndex>>>` と、`tiles: Map<地図の ID, Promise<Result<MapTiles>>>`(新しいものが後。`VIEWER_TILED_KEEP` = 2 まで)を持つ。`MapTiles` は `{ pinned: Uint8Array[] | null; bytes: Map<ノード, Uint8Array>; inflight: Map<ノード, Promise<Uint8Array | null>> }`。
- `floorMaps(handle)`: グリッドマップだけを返す(諸元を載せない)。
- `tiledMaps(handle)`: `#tiledList`(§21.3.1)の行を `tiledInfo` の列で返す。返す前に、接続中のサイトでは行ごとに `#index` を呼んで目次の読みを始める(待たない)。一覧が読めなければ空の列(グリッドマップで続ける)。
- `#index(site, row)`: `indexes` に無ければ、PIN に階のファイルがあれば読まない(`MapTiles` の `pinned` を使う)ので、呼ぶのは接続中だけ。`readTiledIndex` を始めて置く。null は `skipped`(`panoCorrupt`)、通信の失敗はその理由(このときは `indexes` から外して次に読み直す)、取り消しは `aborted`。
- `tiledMap({ handle, mapId, nodes })`:
  1. サイトと行を引く(行が無ければ `notFound`)。
  2. `tiles` にその地図が無ければ作る: PIN の `tiledMap(id)` があれば `splitTiledMap`(null は `skipped`(`panoCorrupt`))を `pinned` に置く。無くてオフラインなら `offline`。接続中なら `pinned` は null。作れなかったら `tiles` から外す。あれば新しい側へ並べ直す。2 つを超えたら古いものから捨てる。
  3. `pinned` があれば、`nodes` のうち `pinned` の数より小さいものの組を返す。
  4. 接続中は `#index` を待ち(失敗はそのまま返す)、`nodes` のうちノードの数より小さいものを `TILED_FETCH_CONCURRENCY` 本ずつ読む。`bytes` にあればそれ、`inflight` にあればそれを待ち、無ければ `fetchTiledEntry` を始めて `inflight` に置く(済んだら `bytes` へ移す。失敗は null)。
  5. 途中でサイトが替わった・取り消されたら `aborted`。読めたノードの組を、求めた順に返す。

### 37.4. renderer

#### 37.4.1. `FloorMapService`

- deps の `bridge` に `viewerTiledMaps` を足す。deps に `now?: () => number`(既定 `Date.now`)を足す。
- 定数: `TILE_RETRY_MS = 2_000`。
- `#load(handle)`: `viewerTiledMaps` と `viewerFloorMaps` を同時に呼ぶ。一覧が届いたら(世代が同じなら)`parseQuadtree` で読めた行を `tiled` に置く(読めなければ空)。グリッドマップが届いたら PNG と置き方を `#rawMaps` に持ち、`#needGrid()` が真なら `#decodeGrid()` を待つ。両方が済んだら `state` を `ready`(グリッドマップが失敗し、カラーの地図も無ければ `failed`)。
- `#needGrid()`: `tiled` が空・階が無い・`tiled` の `floorId` の無い階がある・読めなかった地図(`tilesFailed`)がある、のどれか。
- `#decodeGrid()`: 1 回だけ走る(走っている・済んだなら同じ約束を返す)。`#rawMaps` を 1 枚ずつ、`setTimeout(0)` で UI のスレッドへ戻してから `decode` し、読めないものは `unreadable` に足す。済んだら `maps` と理由を置く。地図が読めなかったと分かったとき(`#loadTiles` の失敗)にも呼ぶ。
- `tilesOf(mapId)`: サイトが無ければ null。その地図の `TileSet`(`pngs: Map`・`images: Map`・`decoding: Set`・`asked: Set`・`retryAt: Map`)が無ければ作り(根 0 を求める列に積む。持つのは新しい順に `TILED_KEEP` 階で、捨てる階の画像は閉じる)、読み手を返す。
  - `image(k)`: 画像があれば返す。PNG があって復号していなければ復号を始める。どちらも無く、`asked` に無く、`retryAt` の時刻を過ぎていれば求める列に積む。null を返す。
  - `has(k)`: 画像があるか。
- 求める列は `queueMicrotask` でまとめ、地図ごとに `TILED_NODES_MAX` 個ずつ `viewerTiledMap` を呼ぶ。届いたノードは PNG を置いてすぐ復号を始め、復号できたら `tilesVersion` を進める。求めたのに届かなかったノードは `asked` から外して `retryAt` に今 + `TILE_RETRY_MS` を置き、その時刻に `tilesVersion` を進める(描き直しで求め直す)。値が失敗(`aborted` を除く)なら、その地図を `tilesFailed` にして `tilesVersion` を進め、`#decodeGrid()` を呼ぶ。
- サイトが替わると、世代を進めて求める列・画像・`#rawMaps` を捨てる(今までどおり)。

#### 37.4.2. `<sv-floor-map>`

- 描き方は §21.4.7 のまま。試験の口の `drawn` に `pending`(選んだ段の見えているノードのうち、自分の画像で描けていない数。代わりの祖先で描いたものと描けなかったものの和)を足す。

### 37.5. 単体試験の方針

- `tiled-map.ts` の目次とエントリは、作った `.nvr` を範囲で返す偽の `probe`・`fetchTo` で試す。
- `ViewerService` は偽の通信の口(範囲の要求を数える)と偽の PIN の読み手で試す(§21.6 のまま)。
- `FloorMapService` は偽の橋(一覧・グリッドマップ・タイルの応答を手で解く)と偽の復号で、要求の中身・回数・復号の回数を見る。時刻は `now` と vitest の偽の時計で進める。
- `<sv-floor-map>` の `pending` は DOM と canvas の配線なので単体試験で数えず、E2E の見本で見る(§21.6 のまま)。

### 37.6. 対応関係

| 機能設計 | 本章 |
|---|---|
| §37.3 一覧を先に・グリッドマップ | §37.4.1 の `#load`・`#needGrid`・`#decodeGrid` |
| §37.3 目次 | §37.3.1 の `readTiledIndex`・`parseTiledIndex`、§37.3.2 の `#index` |
| §37.3 タイル・根を先に | §37.3.2 の `tiledMap`、§37.4.1 の `tilesOf` と求める列 |
| §37.3 PIN | §37.3.2 の手順 2・3 |
| §37.4 IPC | §37.2 |
