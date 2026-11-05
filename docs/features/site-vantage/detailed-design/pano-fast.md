<!-- detailed-design.md のパーツ(§43 パノラマの速い移動と、写真と地図のタイルのキャッシュ)。節番号(§)は通し番号。目次: ../detailed-design.md -->

## 43. パノラマの速い移動と、写真と地図のタイルのキャッシュ

機能設計 §43 を実装の単位へ落とす。要件は §3.43(REQ-760〜REQ-766)。

### 43.1. ファイル構成

- `src/main/viewer/pano-nvr-index.ts`(新規): `.nvr` の末尾の目次の読み・段の範囲・段の切り分け・段の選びの純関数。
- `src/main/viewer/viewer-service.ts`: 写真の段の取り寄せ(メモリ・PIN・ディスクキャッシュ・IVION)、タイルの列の応答、通信と引き当ての数(`stats`)。カラーの地図とグリッドマップの読みにディスクキャッシュの口を渡す。
- `src/main/ai/nvr-depth.ts`: 奥行きの段の 32 エントリから mm の並びを作る `depthMmFromTiles`(`readNvrDepthMm` はこれを呼ぶ)。`ViewerService.panoDepth` は目次と段 4 の範囲を写真と同じ順で引く(§21.4.16 を替えた)。
- `src/main/viewer/tiled-map.ts`・`gridmap.ts`: 目次・エントリ・グリッドマップの画像と置き方の読みに、ディスクキャッシュの口(省略可)を足す。
- `src/main/cache/cache-key.ts`: 段の記録のキー `panoPartKey`・`mapPartKey`。
- `src/main/cache/cache-service.ts`: 普段使いの読み書きの口 `viewerDisk(instanceId, siteId)`。
- `src/main/ipc.ts`: `ViewerService.siteOpened` に `disk` を渡す。`src/main/test-hooks.ts`・`main.ts`: 試験の口 `viewerStats()`。
- `src/shared/viewer-api.ts`: 段 `medium`、応答の型 `ViewPanoImage`(タイルの列か JPEG)。`src/shared/test-probe.ts`: 口 V の `stage`・`prefetched`、`ViewerStats`。
- `src/renderer/view/pano-prefetch.ts`(新規): 先読みの相手の選び・タイルの並べ方の純関数と、先読みの絵の棚 `PanoShelf`。
- `src/renderer/services/pano-view.service.ts`: 段の順の取り寄せ、先読み、口の値。`src/renderer/app.config.ts`: 応答を絵にする `decodePanoImage`。`src/renderer/app/viewport.ts`: 口 V の値。

### 43.2. 定数

| 名前 | 値 | 場所 |
|---|---|---|
| `NVR_TAIL_BYTES` | 2,048(B) | pano-nvr-index.ts |
| `NVR_HEAD_GUESS_BYTES` | 65,536(B) | pano-nvr-index.ts |
| `VIEW_PANO_WIDTH` | 粗い 1,024・中くらい 2,048・細かい 4,096(px) | viewer-api.ts |
| `VIEWER_PANO_PART_BYTES` | 64 MiB | viewer-service.ts |
| `VIEWER_PANO_INDEX_KEEP` | 256(件) | viewer-service.ts |
| `PANO_PREFETCH_COUNT` | 6 | pano-prefetch.ts |
| `PANO_PREFETCH_RADIUS_M` | 30(m) | pano-prefetch.ts |
| `PANO_PREFETCH_LANES` | 2 | pano-prefetch.ts |
| `PANO_PREFETCH_KEEP` | 8(枚) | pano-prefetch.ts |

### 43.3. shared

```ts
export const VIEW_PANO_STAGES = ['coarse', 'medium', 'fine'] as const;
export const VIEW_PANO_WIDTH = { coarse: 1024, medium: 2048, fine: 4096 };
/** 段の絵。tiles は正距円筒の型の段のタイル(行ごと、左上から。columns × rows 枚、一辺 tileWidth × tileHeight)、jpeg はキューブの型を組み直したもの。level は .nvr の段(jpeg は null)。 */
export type ViewPanoImage =
  | { readonly kind: 'tiles'; readonly level: number; readonly columns: number; readonly rows: number; readonly tileWidth: number; readonly tileHeight: number; readonly tiles: readonly Uint8Array[] }
  | { readonly kind: 'jpeg'; readonly level: null; readonly jpeg: Uint8Array; readonly width: number; readonly height: number };
```

- `parseViewPanoImageRequest` は `stage` に `medium` も通す(他は今までどおり)。

### 43.4. main

#### 43.4.1. `pano-nvr-index.ts`(純関数)

```ts
export interface NvrIndex { readonly format: NvrFormat; readonly fileSize: number; readonly offsets: readonly number[]; readonly sizes: readonly number[] }
export function tailRange(fileSize: number): { readonly offset: number; readonly length: number };   // length = min(fileSize, NVR_TAIL_BYTES)
export function parseNvrIndex(tail: Uint8Array, fileSize: number): NvrIndex | null;
export function levelRange(index: NvrIndex, level: number): { readonly offset: number; readonly length: number };
export function splitLevel(index: NvrIndex, level: number, bytes: Uint8Array): Uint8Array[] | null;
export function sliceRange(have: { readonly offset: number; readonly bytes: Uint8Array }, range: { readonly offset: number; readonly length: number }): Uint8Array | null;
export function levelFor(format: NvrFormat, level0TileWidth: number, minWidth: number): number;
```

- `parseNvrIndex`: tail はファイルの最後の tail.length バイト。全長が 46 未満・tail が 42 未満・末尾 3 バイトが `RVN` でない・件数(フッタの 32 バイト目からの 4 バイト big-endian)が 160 でも 240 でもない・サイズ表(件数 × 4)が tail に収まらない・サイズ表の合計 + 4 がサイズ表の始まり(全長 − 42 − 件数 × 4)と違えば null。エントリ i の位置は 4 + それまでの大きさの和。SHA-256 は確かめない(範囲だけを読むため。復号の失敗で壊れを見分ける)。
- `levelRange`: 段のエントリ(`level × LEVEL_ENTRIES[format]` から `LEVEL_ENTRIES[format]` 個)の最初の位置と大きさの和。
- `splitLevel`: bytes は `levelRange` の範囲の本文。長さが合わなければ null、合えばエントリごとの view の列。
- `sliceRange`: have が range を含めば range の view、含まなければ null。
- `levelFor`: 段 0 の横 W0 = `equirectWidthOf(format, level0TileWidth)`。W0 × 2^k ≥ minWidth となる最も浅い k(0〜3。どれも満たさなければ 3)。

#### 43.4.2. `ViewerService` の写真

```ts
export const VIEWER_PANO_PART_BYTES = 64 * 1024 * 1024;
export const VIEWER_PANO_INDEX_KEEP = 256;
export interface ViewerDiskPart { readonly datasetId: number; readonly path: string; readonly etag: string | null; readonly size: number; readonly offset: number; readonly length: number }
export interface ViewerDiskStore {
  read(side: 'pano' | 'map', part: ViewerDiskPart): Promise<Uint8Array | null>;
  write(side: 'pano' | 'map', part: ViewerDiskPart, bytes: Uint8Array): void;
}
export interface ViewerOpenSite { /* 今までの項目 */ readonly disk?: ViewerDiskStore | null }
export class ViewerService { stats(): ViewerStats }
```

- サイトの状態に、画像 ID → 目次(`{ index, whole, probe }`。whole は PIN の全体、probe は HEAD の結果。`VIEWER_PANO_INDEX_KEEP` 件まで)、`画像 ID|段` → 段の本文(合計 `VIEWER_PANO_PART_BYTES` まで。新しく使ったものを後へ)、読みの途中の約束(同じ目次・段を 2 本読まない)を足す。
- `panoImage({ handle, imageId, stage })`:
  1. 一覧から画像を引く(無ければ `notFound`)。
  2. 目次を引く: メモリ → PIN の全体(`pinned.pano`。あれば `parseNvrIndex(whole, whole.length)`)→ オフラインなら `offline` → `probe`(セッションで 1 回。大きさが 0 以下・`NVR_MAX_BYTES` 超は `skipped`(`panoCorrupt`))→ ディスクキャッシュの末尾(`tailRange`)→ IVION の末尾と先頭 `min(全長, NVR_HEAD_GUESS_BYTES)` を同時に読む。末尾はディスクキャッシュへ書き、段 0 が先頭に収まればメモリとディスクキャッシュへ段 0 を置く。読めない目次は `skipped`(`panoCorrupt`)。
  3. 型がキューブなら今までの読み(`.nvr` の全体を `#nvrOf` で引き、worker の `viewPano` で `VIEW_PANO_WIDTH[stage]` の JPEG にする)で `{ kind: 'jpeg', level: null, … }` を返す。
  4. 段 0 を引き(メモリ → PIN の全体の切り出し → ディスクキャッシュ → IVION の範囲の要求。読めたらメモリとディスクキャッシュへ)、最初のタイルの見出し(`readTileSize`)が読めない・正方形でなければ `panoCorrupt`。`k = levelFor('equirect', 幅, VIEW_PANO_WIDTH[stage])`。
  5. k > 0 なら段 k を同じ順で引き、最初のタイルの一辺が段 0 の一辺 × 2^k でなければ `panoCorrupt`。
  6. `{ kind: 'tiles', level: k, columns: 8, rows: 4, tileWidth, tileHeight, tiles }`(`splitLevel` の列の写し)を返す。
- 取り寄せの失敗は今までどおり(`fetchNvr` と同じ分類: `aborted`・`skipped`(`panoNetwork`・`panoNotFound`・`panoCorrupt`))。サイトが替わったら `aborted`。
- ディスクキャッシュの記録は `ViewerDiskPart`(`path` は `storage_file_path`、etag と size は probe の値、offset と length は読んだ範囲)で読み書きする。PIN から引いたもの・ディスクキャッシュから引いたものは書かない。
- `stats()`: `{ pano: { requests, bytes, memory, pin, disk }, map: { requests, bytes, memory, pin, disk } }`。requests は IVION へ送った HEAD と範囲の要求の数、bytes は受けた本文の長さ、memory・pin・disk はそれぞれから引いた段・エントリの数。サイトを開いても 0 に戻さない(試験が前後の差で読む)。通信の数は `siteOpened` で `source` の `probe`・`fetchTo` を包んで数える(`storagePath` は pano、`sitePath`・`prefixPath` は map)。

#### 43.4.3. 地図とグリッドマップ

- `readTiledIndex(source, row, signal, disk?)`: probe の後、ディスクキャッシュの末尾(`{ datasetId: 0, path: storagePath, etag, size, offset: 全長 − 目次の長さ, length }`)を引き、無ければ IVION から読んでディスクキャッシュへ書く。戻りの `TiledIndex` に `probe`(大きさと ETag)を足す。
- `fetchTiledEntry(source, row, index, node, signal, disk?)`: `index.probe` があればディスクキャッシュのエントリ(offset と length はエントリの位置と大きさ)を引き、無ければ IVION から読んで書く。
- `onlineGridmapReader(source, signal, disk?)`: 置き方と画像の probe の後、ディスクキャッシュの全体(`{ datasetId, path: prefixPath, etag, size, offset: 0, length: size }`)を引き、無ければ IVION から読んで書く。
- `ViewerService` は接続中に `site.disk` をこの 3 つへ渡す。PIN から読む経路は変えない。

#### 43.4.4. キャッシュの口

- `cache-key.ts`: `panoPartKey(p: PanoKeyParts & { offset; length })` は `panoKey({ ...p, path: \`${p.path}#${p.offset}+${p.length}\` })`、`mapPartKey` は同じ形の `mapKey`。`parseKey` は今のまま読める(ファイルの要素が `#…` を含むだけ)。
- `CacheService.viewerDisk(instanceId, siteId): ViewerDiskStore`: `read` は側(`pano` → パノラマ写真の側、`map` → 点群の側)の `DiskCache` が `enabled` でなければ null、そうでなければ `get(key)`(当たれば `hits` が増える)。`write` は `writable` でなく・同じキーが在る(`has`)・同じキーを書いている途中なら何もせず、そうでなければ `noteFetch()` の後に `put(key, bytes)` を待たずに呼ぶ(失敗は捨てる)。PIN の所属は付けない(普段使いの記録)。
- `ipc.ts` の `#emitSite`: `ViewerService.siteOpened({ …, disk: cache.viewerDisk(instanceId, siteId) })`。

### 43.5. renderer

#### 43.5.1. `pano-prefetch.ts`

```ts
export const PANO_PREFETCH_COUNT = 6;
export const PANO_PREFETCH_RADIUS_M = 30;
export const PANO_PREFETCH_LANES = 2;
export const PANO_PREFETCH_KEEP = 8;
/** current から radius 以内の(current と skip を除く)パノラマの画像 ID を近い順に count 件(距離が並べば画像 ID の小さい順)。 */
export function prefetchTargets(panos: readonly Pick<ViewPano, 'imageId' | 'position'>[], current: Pick<ViewPano, 'imageId' | 'position'>, skip: ReadonlySet<number>, count?: number, radius?: number): number[];
/** タイル m の置き場(列 = m mod columns、行 = m ÷ columns)。 */
export function tilePlace(m: number, columns: number, tileWidth: number, tileHeight: number): { readonly x: number; readonly y: number };
/** 先読みの絵の棚(画像 ID → 絵。keep 枚まで、古いものから close して捨てる)。 */
export class PanoShelf<T extends { close(): void }> {
  constructor(keep?: number);
  put(id: number, item: T): void;    // 同じ ID があれば前のものを close して置き換える
  take(id: number): T | null;        // 取り出して棚から外す(close しない)
  has(id: number): boolean;
  ids(): number[];                    // 古い順
  clear(): void;                      // 全部 close して空にする
}
```

#### 43.5.2. `decodePanoImage`(app.config.ts)

- `kind: 'jpeg'` は今までどおり `createImageBitmap(Blob)`。
- `kind: 'tiles'` は、各タイルを `createImageBitmap(new Blob([tile]), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })` で並行して絵にし(ブラウザが主スレッドの外で復号する)、`OffscreenCanvas(columns × tileWidth, rows × tileHeight)` の `tilePlace` の位置へ描き、`transferToImageBitmap()` を返す。どれかが読めなければ null。描いたタイルの絵は close する。

#### 43.5.3. `PanoViewService`

- `PanoViewDeps.decode` は `(image: ViewPanoImage) => Promise<ImageBitmap | null>` にする。
- `open(imageId, opts)`:
  1. 世代を進める。棚に imageId の絵があれば取り出してその絵で入る(待たない)。無ければ今までどおり粗い段を求めて入る。入った段の level を持つ。
  2. 続けて `medium`・`fine` を順に求める。世代が替わったら捨てる。応答の level が持っている level 以下なら絵を捨てて `stage` だけを替え(その段の横は既に満たしている)、深ければ `port.setImage` して level を替える。読めなければその段は飛ばす。
  3. 細かい段の後(読めなくても)、`#prefetch(handle, pano, gen)` を始める(待たない)。
- `#prefetch`: `prefetchTargets(panos(), pano, 棚の ID と今のパノラマ)` の相手を、`PANO_PREFETCH_LANES` 本の列で 1 件ずつ粗い段を求めて棚へ置く。各要求の前に、世代・サイト・表示の種類(パノラマ)が替わっていれば止める。届いたときに世代が替わっていても棚には置く(近くのパノラマのため)が、サイトが替わっていれば close する。
- `handleChanged`・`attachView(null)` で棚を空にする。
- `probe()` に `prefetched: number[]`(棚の ID の古い順)を足す。`stage` は `coarse | medium | fine | null`。

### 43.6. 試験の口

- 口 V(`PanoViewProbe`)の `stage` に `medium`、`prefetched` を足す(`viewport.ts` が `PanoViewService.probe()` から写す)。
- main の `TestHooks.viewerStats(): ViewerStats | null`(`ViewerService.stats()`。配線していなければ null)。`ViewerStats` は `test-probe.ts` に置く。

### 43.7. 単体試験の方針

- `pano-nvr-index.ts` の純関数は値を直接渡して分岐 100%(`test/main/viewer/pano-nvr-index.test.ts`)。
- `ViewerService` の写真の段の取り寄せ(順・書き込み・数・キューブの型の今までの経路)は偽の source・disk・pinned で見る(`test/main/viewer/viewer-pano-fast.test.ts`)。
- `panoPartKey`・`mapPartKey` と `CacheService.viewerDisk` は偽の DiskCache で見る(`test/main/cache/viewer-disk.test.ts`)。
- 地図の目次・エントリ・グリッドマップのディスクキャッシュは偽の source と disk で見る(`test/main/viewer/tiled-map-disk.test.ts`)。
- `pano-prefetch.ts` の純関数と棚は `test/renderer/view/pano-prefetch.test.ts`、`PanoViewService` の段の順と先読みは偽の bridge と port で見る(`test/renderer/services/pano-view-fast.test.ts`)。
- `decodePanoImage` の DOM の配線(`createImageBitmap`・`OffscreenCanvas`)はカバレッジに数えず、E2E で見る。

### 43.8. E2E の見本

- `e2e/pano-fast.spec.ts`(偽 IVION の地図棟を `panoMapSite({ levels: true })` で作る。段 0〜2 が一辺 128・256・512 px、段 3 は段 2 と同じタイル、深度は 4 KiB の詰め物。`.nvr` の要求に 120 ms の遅れを足す):
  - FT-2800: 先に読んでいない隣の印を押す → 演出が始まり、段が medium・fine と替わる。その移動の `.nvr` の GET は範囲の要求だけで、合計がファイルの大きさより小さい。
  - FT-2801: 細かい段の後に棚へ近くのパノラマが入るのを待ち、その印を押す → 0.1 秒以内に演出が始まり、その移動で段 0 の範囲の GET が無い。
  - FT-2802: 別のサイトへ移ってから開き直し、同じパノラマへ入って細かい段まで待つ → `.nvr`・カラーの地図の `.nvr`・グリッドマップの画像・`octree.bin` の GET が 0 本(HEAD だけ)、`cacheStats` の pano の `hits` が増える。
- `e2e/pano-fast.spec.ts` の kke のケース(パスワードの環境変数が無ければ skip。読み取りだけ): 入ってから隣の印を 5 回押し、押して → 演出の始まり・→ 細かい段の時間と `viewerStats` を記録する。

### 43.9. 計測の結果

機能設計 §43.8 の表の「後」。計測の手順は §43.8(2026-11-05)。

- 偽 IVION(FT-2800〜FT-2802): 先に読んでいない隣へ押して → 演出 268 ms・中くらい 268 ms・細かい 586 ms、その移動の `.nvr` の GET は末尾・先頭・奥行き・段 1・段 2 の 5 本で計 485 KB(全長 642 KB)。先に読んだ隣へは押して → 演出 2 ms。開き直すと本文の GET 0 本・HEAD 8 本、`viewerStats` の pano の disk +9・map の disk +8。
- 本物の kke(FT-2803、RVCテスト２): 入る(点群から)は押して → 粗い 3.1 秒(サイトを開いた直後で点群の読み込みと重なる)・細かい 5.0 秒。隣へ 5 回: 先に読んでいないもの 187・176・151 ms、先に読んだもの 15・5 ms で演出が始まり、細かい段は 817〜1,547 ms。開き直すと写真の要求 7 本(HEAD)・本文 0 B・ディスクキャッシュ 17 件、地図は要求 22 本・本文 61 KB・ディスクキャッシュ 25 件(開き直した視点で新しく見えたタイルの分)。
- 点群のノードは、普段の表示でも開き直すと `octree.bin` の GET が 0 本(今までどおり)。
