# 統合の手順 3 の実装の計画: データの入口を 2 つにする

> **エージェントで進めるとき:** superpowers:subagent-driven-development(推奨)か superpowers:executing-plans を使い、タスクごとに進める。手順はチェックボックス(`- [ ]`)で追う。

**目標:** SiteVantage が、IVION のサイトに加えて、手元の bundle(`.bundle`)を開いて、点群・パノラマ・フロアマップ・階を同じ画面で見られるようにする。

**作り:** main の `SiteSession` の公開の関数を型 `SiteSource` として切り出し、bundle 用の `BundleSession` を並べる。zip は Electron の `utilityProcess` の読み取りプロセスが core で読み、バイト列だけを main へ返す。復号と描画は今の道をそのまま通す。

**使うもの:** TypeScript 6、Electron 44(`utilityProcess`)、esbuild、Angular 22、vitest 5、Playwright。core(`packages/core`)の `Bundle`・`ZipReader`。zip を作る試験の部品は `fflate`(`packages/app` に導入済み)。

**設計:** [integration-step3-design.md](integration-step3-design.md)(2026-11-29 に了承)。この計画は設計を前提にしている。作る人は両方を読む。

## 全体の決まり

- `packages/app` は独立した導入のまま。core は相対パスで読む(`@bundle-editor/core` を `packages/app` の依存に足さない)。
- IVION のサイトを開く動きを変えない。通信先の制限とトークンの扱いを変えない。ループバックへの通信を許さない。
- レンダラからファイルのパスを受け取らない。パスを決めるのは main(ダイアログと、覚えた行)だけ。
- 点群・パノラマ・地図の復号と描画に、bundle 用の別の道を作らない。読み取りプロセスは復号した値ではなくバイト列を返す。
- 読み取りプロセスは通信に出ない。作業フォルダの外へ書かない。zip のエントリの名前をファイルのパスに使わない。
- native の依存(`sharp`)を SiteVantage の束に入れない。core は `packages/core/src/read.ts` からだけ読む。
- コードのコメントと設計書は日本語。コメントは設計書の節番号を指す。SiteVantage の新しい節は**詳細設計 §72**(`docs/features/site-vantage/detailed-design/bundle-source.md`)、core の新しい節は **bundle-editor の詳細設計 §1.12**(`docs/features/bundle-editor/detailed-design/08-app-edit.md`)。
- 単体試験の番号は、SiteVantage が **UT-9261 から**、bundle-editor(core)が **UT-2079 から**、E2E が **FT-5035 から**。足した試験は `docs/features/site-vantage/test-unit/bundle-source.yml`(新規)・`docs/features/bundle-editor/test-unit/`・`docs/features/site-vantage/test-functional/` の一覧に載せる。
- タスクごとに、型検査・単体試験・ビルドを通してからコミットする。コミットのメッセージは日本語で、`feat(site-vantage): …` のように種類と対象を頭に付ける。
- 作業ツリーは別のセッションと共有している。`git add -A`・`git stash`・`git clean` を使わず、自分が変えたファイルを名指しで add する。`packages/app/inference/` に触らない。
- 段(設計 §7)を 1 つ終えるたびに、[integration-plan.md](integration-plan.md) の §3 の状態と §4・§6 を書き換える。

確かめのコマンド(どのタスクでも同じ):

```bash
# SiteVantage
cd /workspace/packages/app && npm run typecheck && npx vitest run && npm run build
# 直下(core・cli・bundle-editor のアプリ)
cd /workspace && npm run typecheck && npm test && npm run build
```

## 見落としやすい点(レビューで見る所)

設計が求めるが、ふつうに作ると試験が素通りしやすいもの。それぞれ、持ち主のタスクに試験を入れてある。

1. **壊れた bundle・NVD・bundle でない zip を選んだ**: アプリは落ちず、行に理由が出て、ほかの入口は使い続けられる(タスク 3・5)。
2. **解凍の途中で bundle を閉じた・別の入口へ替えた**: 解凍が止まり、書きかけのファイルが残らず、次に開くとやり直せる(タスク 3)。
3. **覚えた行のファイルが、消えた・別の bundle に置き換わった**: 消えたら行に理由を出す。置き換わったら、作業フォルダを作り直し、新しい serial の記録を引く(タスク 3・5)。
4. **ディスクの空きが足りない**: 開く前に断り、要る大きさと空きを出す。作業フォルダの上限を越えたら古いものから消すが、開いている bundle のものは消さない(タスク 3)。
5. **bundle を開いている間に、IVION にしか無い操作が呼ばれた**(POI の書き込み、PIN、AI など): `unsupported` で断り、落ちない(タスク 5・7)。

## ファイルの構成

| ファイル | 役割 | タスク |
|---|---|---|
| `packages/app/src/main/site-source.ts`(新規) | 型 `SiteSource` | 1 |
| `packages/core/src/site/{quadtree,site-model,site-map,map-assets}.ts`(新規) | 階と地図の読み手(bundle-editor のアプリから移す) | 2 |
| `packages/core/src/read.ts`(新規) | 読むだけの入口 | 2 |
| `packages/app/src/main/bundle/reader/be-read.ts`(新規) | core を読む唯一の口(読み取りプロセスの側) | 2 |
| `packages/app/src/main/bundle/reader-protocol.ts`(新規) | main と読み取りプロセスの間の型 | 3 |
| `packages/app/src/main/bundle/reader/work-store.ts`(新規) | 作業フォルダ(使い回し・上限・後始末・空き) | 3 |
| `packages/app/src/main/bundle/reader/bundle-reader.ts`(新規) | 開く・解凍・範囲の読み出し(Electron に依らない) | 3 |
| `packages/app/src/main/bundle/reader/reader-entry.ts`(新規) | `utilityProcess` の入口(配線だけ) | 3 |
| `packages/app/e2e/fake-ivion/sample-bundle.ts`(新規) | 試験用の見本の bundle を作る部品 | 3 |
| `packages/app/src/main/bundle/reader-client.ts`(新規) | main の側の、読み取りプロセスの相手 | 4 |
| `packages/app/src/main/bundle/bundle-rows.ts`(新規) | 要約から IVION と同じ形の本文を作る | 4 |
| `packages/app/src/main/bundle/bundle-session.ts`(新規) | `BundleSession`(`SiteSource` の実装) | 4 |
| `packages/app/src/main/bundle/bundle-store.ts`(新規) | bundle の行の一覧と、記録の鍵 | 5 |
| `packages/app/src/main/ipc.ts`・`main.ts`・`settings-store.ts`・`shared/bridge-api.ts`・`preload/preload.ts`・`scripts/build.ts` | 入口の分岐と配線 | 1・5 |
| `packages/app/src/renderer/…` | 「bundle を開く」、行、進み具合、押せなくする所 | 6・7 |

---

### Task 1: `SiteSource` を切り出す(設計 §7 の段 1。動きを変えない)

**ファイル:**
- 新規: `packages/app/src/main/site-source.ts`
- 変更: `packages/app/src/shared/bridge-api.ts`(型 `SiteCapabilities` を足す)、`packages/app/src/main/site-session.ts`(`implements SiteSource`、`capabilities`)、`packages/app/src/main/ipc.ts`(`Backend`)
- 試験: `packages/app/test/main/site-source.test.ts`(新規)
- 設計書: `docs/features/site-vantage/detailed-design/bundle-source.md`(新規。§72.1)、`docs/features/site-vantage/INDEX.md`

**口:**
- 作るもの(後のタスクが使う):

```ts
// shared/bridge-api.ts
export interface SiteCapabilities {
  readonly poi: boolean;      // POI の表示と書き込み
  readonly geoRef: boolean;   // 地理座標
  readonly cache: boolean;    // キャッシュ・PIN・オフライン
  readonly aiLabel: boolean;
  readonly mesh: boolean;     // メッシュ化とタイル化メッシュ
  readonly bim: boolean;
  readonly plate: boolean;
  readonly model3d: boolean;  // 3D モデルの配置・ライブラリ・簡易物理
}
export const IVION_CAPABILITIES: SiteCapabilities;   // 全部 true
export const BUNDLE_CAPABILITIES: SiteCapabilities;  // 全部 false

// main/site-source.ts
export interface SiteSource extends Pick<PinSource, 'readApi' | 'probe' | 'fetchTo' | 'close'> {
  readonly handle: number;
  readonly siteId: number;
  readonly capabilities: SiteCapabilities;
  listDatasets(): Promise<DatasetView[]>;
  datasetViews(): DatasetView[];
  openDataset(datasetId: number): Promise<DatasetOpened>;
  readHierarchy(request: CloudReadRequest): Promise<Uint8Array>;
  readNode(request: CloudReadNodeRequest): Promise<Uint8Array>;
  cancel(requestIds: readonly number[]): void;
  datasetVersionOf(datasetId: number): string | null;
  gridmapPath(datasetId: number): string | null;
  readSiteModel(): Promise<SiteModel>;
  readGeoRef(): Promise<SiteGeoRef | null>;
  listPois(): Promise<PoiList>;
  readPoiIcon(iconId: number): Promise<PoiIcon>;
}
```

- `Backend` の中の持ち方: `#session: SiteSource | null` と、IVION のときだけ同じものを指す `#ivion: SiteSession | null`。`#open(handle): SiteSource`。IVION にしか無い操作(`createPois`・`updatePois`・`deletePois`・`listPoiGroups`・`goOffline`・`goOnline`・`offline`、PIN、`ai`・`mesh`・`tiled`・`bim`・`plates` への `siteOpened`)は `#ivion` から呼び、サイトは開いているが `#ivion` が null のときは `IvionError('unsupported')` を投げる `#openIvion(handle): SiteSession` を通す。

- [ ] **手順 1: 落ちる試験を書く**(`test/main/site-source.test.ts`)

```ts
// UT-9261 SiteSession は SiteSource を満たし、capabilities は IVION のもの
it('UT-9261', async () => {
  const session: SiteSource = makeSession();   // site-session.test.ts と同じ作り方(test/main/site-fixture.ts)
  expect(session.capabilities).toEqual(IVION_CAPABILITIES);
  expect(Object.values(BUNDLE_CAPABILITIES).every((v) => v === false)).toBe(true);
});
```

- [ ] **手順 2: 落ちることを確かめる** — `cd packages/app && npx vitest run test/main/site-source.test.ts`。期待: `site-source.ts` が無いので失敗。
- [ ] **手順 3: 型と `capabilities` を足し、`Backend` を上の持ち方に替える。** `SiteSession` の中身は `capabilities = IVION_CAPABILITIES` と `implements` のほかは変えない。
- [ ] **手順 4: 全部の確かめを流す。** 期待: 足した 1 件のほかに、試験の数と結果が変わらない(今の 8,148 件が通る)。**今の試験を書き換えずに通ることが、このタスクの合格の線。**
- [ ] **手順 5: 設計書に §72.1 を書く**(`SiteSource` に入れた関数の一覧、`capabilities`、IVION にしか無い操作の扱い)。
- [ ] **手順 6: コミット** — `refactor(site-vantage): サイトの読み込みの口を SiteSource として切り出す(統合の手順 3 の段 1)`

---

### Task 2: core に読むだけの入口を足し、階と地図の読み手を core へ移す(段 2)

**ファイル:**
- 新規: `packages/core/src/site/quadtree.ts`・`site-model.ts`・`site-map.ts`・`map-assets.ts`、`packages/core/src/read.ts`、`packages/core/test/read.test.ts`、`packages/core/test/trace-imports.ts`(`geometry.test.ts` の `trace` を出して共有する)、`packages/app/src/main/bundle/reader/be-read.ts`
- 変更: `packages/core/src/geometry.ts`(`parseQuadtree` を足す)、`packages/core/package.json`(`exports` に `./read`)、`packages/core/test/geometry.test.ts`(UT-550 を 55 個に)、`packages/bundle-editor-app/src/reader/site-model.ts`・`site-map.ts`・`map-assets.ts`、`packages/bundle-editor-app/src/shared/site-map.ts`
- 設計書: bundle-editor の詳細設計 `08-app-edit.md` に §1.12、§1.9 の表に `parseQuadtree`、`01-03-app.md` §2.9 の置き場の記述、`test-unit/` の一覧

**口(作るもの):**

```ts
// core/src/site/quadtree.ts — bundle-editor-app/src/shared/site-map.ts から中身をそのまま移す
export interface QuadNode { level; col; row; parent; children }
export function parseQuadtree(quadtree: string, depth: number): QuadNode[] | null;

// core/src/site/site-model.ts
export interface SiteFloor { id: string; name: string; building: string | null; zMin: number; zMax: number; polygon: readonly (readonly [number, number])[] }
export interface SiteModelFloor { floor: SiteFloor; buildingName: string | null; geometryHash: number | null; scsGeometryHash: number | null }
export function parseSiteModelFloors(text: string): SiteModelFloor[];          // 形が崩れていれば例外
export function readSiteModel(bundle: Bundle): Promise<{ floors: readonly SiteModelFloor[]; unreadable: string | null }>;  // unreadable は読めなかったエントリ名

// core/src/site/site-map.ts
export interface SiteMapInfo { offset; orientation; pixelSize; depth; quadtree; tileSize; tileSizePx; floorId; nodeCount }
export interface InfoXmlFloor …; export interface InfoXml …;
export function parseInfoXml(text: string): InfoXml | null;
export function matchInfoFloor(floors, hash): number | null;
export function matchInfoFloors(floors, infoFloors, taken?): (number | null)[];
export function readSiteMaps(bundle: Bundle, floors: readonly SiteModelFloor[]): Promise<{ maps: readonly (SiteMapInfo | null)[]; entries: readonly (ZipEntry | null)[]; unreadable: readonly string[] }>;

// core/src/site/map-assets.ts
export interface MapYaml { resolution: number; origin: Vec3 }
export function parseMapYaml(text: string): MapYaml | null;
export interface MapEntries { png: ZipEntry; yaml: ZipEntry }
export function mapEntries(bundle: Bundle, dataset: DatasetInfo): MapEntries | null;

// core/src/read.ts — 値: Bundle, ZipReader, NvrArchive, PotreeCloud, siteTransformOf, toSitePose, BundleEditorError, ERROR_CODES, WARNING_CODES と、上の site/ の関数。型は自由に出す。
```

決めたこと:
- `SiteModelFloor.buildingName` は新しい項目で、建物が 1 つのときも建物の名前を持つ(`floor.building` は今のまま、建物が 2 つ以上のときだけ)。SiteVantage が階の親の建物を出すのに使う。
- core は警告をアプリの型で返さない(`unreadable` でエントリ名だけを返す)。bundle-editor のアプリの 3 ファイルは薄い包みにし、今の関数の名前と戻りの型(`SummaryFloor`・`ProtocolError`)を保つ。`SiteMapStore`・`siteMapCacheSize`・`loadSiteMapEntries`・`readMapYaml`・`readMapAssets` はアプリに残す(アプリの型と誤りのコードに依るため)。
- `parseQuadtree` は bundle-editor のレンダラも使うので、`geometry.ts`(Node に依らない入口)からも出す。`shared/site-map.ts` は `@bundle-editor/core/geometry` から再 export する。
- bundle-editor のアプリの今の試験(`test/reader/site-model.test.ts`・`site-map.test.ts`・`map-assets.test.ts`・`test/shared/site-map.test.ts`)は**書き換えない**。そのまま通ることが、動きを変えていないことの確かめ。これらの試験を core へ移すのは手順 5(アプリを消すとき)で、integration-plan の §6 に書く。

- [ ] **手順 1: 落ちる試験を書く**(`packages/core/test/read.test.ts`)

```ts
// UT-2079 読むだけの入口から値の import で辿れるモジュールは sharp を import しない
it('UT-2079', () => {
  const { files, forbidden } = trace(join(src, 'read.ts'), ['sharp']);
  expect(forbidden).toEqual([]);
  for (const m of ['bundle/bundle.ts', 'zip/reader.ts', 'site/site-model.ts', 'site/site-map.ts', 'site/map-assets.ts']) expect(files.has(join(src, m)), m).toBe(true);
  expect(files.has(join(src, 'pipeline/pipeline.ts'))).toBe(false);
});
// UT-2080 buildingName は建物が 1 つでも名前を持ち、floor.building は null のまま
it('UT-2080', () => {
  const [f] = parseSiteModelFloors(JSON.stringify([{ type: 'BUILDING', id: 1, name: 'A 棟', children: [{ type: 'FLOOR', id: 2, name: '1F', scs_z_min: 0, scs_z_max: 3 }] }]));
  expect(f).toMatchObject({ buildingName: 'A 棟', floor: { building: null, id: '2', name: '1F', zMin: 0, zMax: 3 } });
});
// UT-2081 入口が出す値の名前は §1.12 の表と一致する(名前の並びを toEqual で比べる)
```

`trace` は `geometry.test.ts` から `test/trace-imports.ts` へ出し、禁じる指定子の一覧を引数で受ける(UT-551 は今の一覧を渡す)。

- [ ] **手順 2: 落ちることを確かめる** — `cd /workspace && npx vitest run packages/core/test/read.test.ts`
- [ ] **手順 3: core に 4 ファイルと `read.ts` を作り、アプリの 3 ファイルと `shared/site-map.ts` を包みに替える。**
- [ ] **手順 4: `packages/app/src/main/bundle/reader/be-read.ts` を作る。** `shared/be-core.ts` と同じ形で、`../../../../../core/src/read.ts` から、タスク 3 が使う値と型を再 export するだけ。ここで `cd packages/app && npm run typecheck` を流す。core の読む道のファイルが、`packages/app` の tsconfig の下で型検査を通ることを早めに確かめるため。通らなければ core の側を直す(`packages/app` の tsconfig を緩めない)。
- [ ] **手順 5: 全部の確かめを流す。** 期待: 直下は今の件数 + 3 件が通り、UT-550 は 55 個。bundle-editor のアプリの試験は書き換えなしで通る。
- [ ] **手順 6: 設計書を直す**(§1.12 に入口の表と「sharp を辿らない」決まり、§1.9 の表、§2.9 の置き場)。
- [ ] **手順 7: コミット** — `refactor(bundle-editor): 階と地図の読み手を core へ移し、読むだけの入口を足す(統合の手順 3 の段 2)`

---

### Task 3: 読み取りプロセスと、見本の bundle(段 3 の前半)

**ファイル:**
- 新規: `packages/app/src/main/bundle/reader-protocol.ts`、`reader/work-store.ts`、`reader/bundle-reader.ts`、`reader/reader-entry.ts`、`packages/app/e2e/fake-ivion/sample-bundle.ts`
- 変更: `packages/app/scripts/build.ts`(`dist/main/bundle-reader.mjs` を束ねる。`platform: 'node'`・`format: 'esm'`、ほかの worker と同じ)、`packages/app/vitest.config.ts`(`reader-entry.ts` を数えない一覧に足す)
- 試験: `packages/app/test/main/bundle/work-store.test.ts`・`bundle-reader.test.ts`・`sample-bundle.test.ts`、`packages/app/test/build-reader.test.ts`
- 設計書: §72.3(通信の型)、§72.4(作業フォルダ)、§72.8(守り)、§72.9(見本の bundle)

**口:**
- 使うもの: `be-read.ts`(タスク 2)
- 作るもの:

```ts
// main/bundle/reader-protocol.ts
/** dataset は summary.datasets の位置、pano は datasets[dataset].panoramas の位置、map は summary.tiledMaps の位置。 */
export type BundleFileRef =
  | { readonly kind: 'cloud'; readonly dataset: number; readonly file: 'hierarchy' | 'octree' }
  | { readonly kind: 'pano'; readonly dataset: number; readonly pano: number }
  | { readonly kind: 'gridmap'; readonly dataset: number; readonly file: 'png' | 'yaml' }
  | { readonly kind: 'tiledMap'; readonly map: number };

export interface BundleSummaryPano {
  readonly index: number;                 // info.list の番号
  readonly size: number | null;           // .nvr の解凍後の大きさ。.nvr が無ければ null
  readonly position: readonly [number, number, number];          // サイト座標(core の sitePosition)
  readonly quaternion: readonly [number, number, number, number]; // [w, x, y, z]。サイト座標(siteQuaternion)
  readonly hidden: boolean;               // 不明(null)は false
  readonly floor: readonly [number, number, number] | null;      // siteFootprint
}
export interface BundleSummaryDataset {
  readonly name: string;                  // dataset.json の name。空ならフォルダ名
  readonly siteTransform: SiteTransformJson;                      // r11…tz(core の型)
  readonly cloud: { readonly metadata: Uint8Array; readonly hierarchySize: number; readonly octreeSize: number; readonly ready: boolean } | null;  // ready は解凍済み
  readonly panoramas: readonly BundleSummaryPano[];
  readonly gridmap: { readonly pngSize: number; readonly yamlSize: number } | null;
}
export interface BundleSummaryFloor { readonly id: string; readonly name: string; readonly building: string | null; readonly zMin: number; readonly zMax: number; readonly polygon: readonly (readonly [number, number])[] }  // building は core の buildingName
export interface BundleSummaryMap { readonly floor: number; readonly offset: readonly [number, number]; readonly orientation: number; readonly tileSize: number; readonly tileSizePx: number; readonly depth: number; readonly quadtree: string; readonly size: number }  // floor は floors の位置
export interface BundleSummary { readonly serial: string; readonly name: string; readonly datasets: readonly BundleSummaryDataset[]; readonly floors: readonly BundleSummaryFloor[]; readonly tiledMaps: readonly BundleSummaryMap[]; readonly warnings: readonly string[] }

export type ReaderErrorKind = 'notFound' | 'invalid' | 'unsupported' | 'noSpace' | 'aborted' | 'internal';
export interface ReaderError { readonly kind: ReaderErrorKind; readonly code?: string; readonly needBytes?: number; readonly freeBytes?: number }  // code は core の ErrorCode

export type ToReader =
  | { readonly t: 'open'; readonly id: number; readonly path: string; readonly workRoot: string; readonly workLimitBytes: number }
  | { readonly t: 'read'; readonly id: number; readonly file: BundleFileRef; readonly offset: number; readonly length: number }
  | { readonly t: 'cancel'; readonly id: number }
  | { readonly t: 'close' };
export type FromReader =
  | { readonly t: 'opened'; readonly id: number; readonly summary: BundleSummary }
  | { readonly t: 'bytes'; readonly id: number; readonly bytes: Uint8Array }
  | { readonly t: 'failed'; readonly id: number; readonly error: ReaderError }
  | { readonly t: 'extract'; readonly dataset: number; readonly done: number; readonly total: number; readonly state: 'running' | 'done' | 'failed'; readonly error?: ReaderError }
  | { readonly t: 'closed' };

// main/bundle/reader/work-store.ts
export const BUNDLE_WORK_LIMIT_BYTES = 20 * 1024 ** 3;
export const WORK_FREE_MARGIN_BYTES = 512 * 1024 ** 2;
export interface BundleIdentity { readonly path: string; readonly size: number; readonly mtimeMs: number }
export function workKey(id: BundleIdentity): string;                        // sha256(`${path}\n${size}\n${mtimeMs}`) の 16 進の先頭 32 字
export const workFileName = (dataset: number, file: 'hierarchy' | 'octree'): string => `d${dataset}-${file}.bin`;
export class WorkStore {
  constructor(root: string, deps?: { readonly now?: () => number; readonly freeBytes?: (dir: string) => Promise<number> });
  prepare(id: BundleIdentity): Promise<string>;                             // <root>/<workKey>/ を作る(あれば使う)。meta.json の lastUsed を今にして、フォルダのパスを返す
  has(dir: string, name: string, size: number): Promise<boolean>;           // その名前のファイルが在り、大きさが一致する
  sweepParts(): Promise<void>;                                              // root の下の全部のフォルダの *.part を消す
  evict(limitBytes: number, keepDir: string): Promise<void>;                // 合計が上限を越えていたら lastUsed の古いフォルダから消す。keepDir は消さない
  freeBytes(): Promise<number>;                                             // 既定は fs.statfs の bavail × bsize
}

// main/bundle/reader/bundle-reader.ts
export const NVR_KEEP = 4;                 // メモリに持つ .nvr の本数(パノラマとカラーの地図で共通)
export const EXTRACT_NOTIFY_MS = 200;      // 進み具合の通知の間隔
export class BundleReader {
  constructor(send: (message: FromReader) => void, deps?: { readonly store?: (root: string) => WorkStore });
  handle(message: ToReader): Promise<void>;
}

// e2e/fake-ivion/sample-bundle.ts
export const SAMPLE_SERIAL = 'sv-sample-0001';
export const SAMPLE_NAME = '見本の bundle';
export interface SampleBundle { readonly bytes: Buffer; readonly serial: string; readonly name: string; readonly datasetFolder: string; readonly files: ReadonlyMap<string, Buffer> }  // files は zip に入れた名前 → 解凍後の中身
export function makeSampleBundle(opts?: { readonly serial?: string; readonly nvd?: boolean; readonly omit?: readonly string[] }): Promise<SampleBundle>;
```

**読み取りプロセスの動き(決めたこと):**
- **開く**: `Bundle.open` → NVD(`bundle.kind === 'nvd'`)は `{ kind: 'unsupported', code: 'NVD' }` で断る → `readSiteModel`・`readSiteMaps`・`mapEntries` → `WorkStore.sweepParts`・`prepare`・`evict` → まだ解凍していない `hierarchy.bin`・`octree.bin` の解凍後の大きさの合計 + `WORK_FREE_MARGIN_BYTES` が空きより大きければ `{ kind: 'noSpace', needBytes, freeBytes }` で断る → `opened` を返す → 点群を持つデータセットを**位置の順に 1 つずつ**解凍する。
- **解凍**: `<名前>.part` へ `ZipReader.extractToFile` で書き、済んだら名前を替える。置き先の名前は `workFileName` だけで決める。`extract` の通知は `EXTRACT_NOTIFY_MS` より細かく送らない。`done` は書いたバイト数、`total` はそのデータセットの 2 ファイルの解凍後の大きさの合計。
- **範囲を読む**: 待ち行列を持たず、要求ごとに並べて処理する(点群のノードの読みが、パノラマの読みや解凍の後ろに並ばない)。`cloud` はそのデータセットの解凍が済むのを待ってから、開いたままのファイルから範囲で読む。`pano`・`tiledMap` はエントリを丸ごと解凍して `NVR_KEEP` 本まで持ち(読み込み中の Promise を共有し、失敗は控えない)、範囲で返す。`gridmap` はエントリを丸ごと読む。範囲がファイルの外・知らない位置は `{ kind: 'invalid' }`。
- **取り消す**: その番号の応答を `{ kind: 'aborted' }` にする。
- **閉じる**: 解凍を止めて `.part` を消し、開いたファイルと bundle を閉じ、`closed` を送る。
- core の `BundleEditorError` は、`INPUT_NOT_FOUND` → `notFound`、ほかは `invalid`(`code` に core のコード)へ写す。知らない例外は `internal`。
- `reader-entry.ts` は `process.parentPort` と `BundleReader` をつなぐだけ(`closed` を送ったら `process.exit(0)`)。

**見本の bundle(決めたこと):** `panoMapSite()`(`e2e/fake-ivion/pano-map-site.ts`)と同じ部屋を bundle の形にする。データセットは 1 つ。zip は `fflate` の `zipSync`(deflate)で作る。入れるもの: `bundle_<serial>.json`(`name`・`serial`・`datasets`)、`<folder>/dataset.json`(`dataset.dataset_id`・`name`、`artifacts.panorama_format`)、`alignment.json`(`site_transform` は `MAP_SHIFT` の平行移動)、`pano/info.list`、`pano/<n>.nvr`(偽の IVION が配るのと同じバイト列)、`info/<n>-info.json`(`cam_head.position`・`quaternion`、`footprint.position`。**データセット座標**で書く)、`panorama_visibility.json`、`cloud/metadata.json`・`hierarchy.bin`・`octree.bin`、`maps/map.2cm.png`・`map.2cm.yaml`、`bundle_<serial>/site_model.json`(`type` が `BUILDING` と `FLOOR`、`scs_polygon.coordinates`、`geometry_hash`)、`bundle_<serial>/maps/building_1/info.xml`(`building` の `id`・`offset`・`pixel_size`、`floor` の `depth`・`quadtree`・`tile_size`・`tile_size_px`・`floor_id`・`geometry_hash`)と `maps-<floor_id>.nvr`。`nvd: true` は `bundle_<serial>.json` を入れない。`omit` は名前の一致するエントリを入れない。

- [ ] **手順 1: 見本の bundle の試験を書く**(`test/main/bundle/sample-bundle.test.ts`)

```ts
// UT-9262 見本の bundle は core で開けて、階と地図が対応する
it('UT-9262', async () => {
  const sample = await makeSampleBundle();
  const bundle = await Bundle.open(await writeTemp(sample.bytes));          // be-read.ts 経由
  expect(bundle.site).toMatchObject({ kind: 'bundle', serial: SAMPLE_SERIAL, name: SAMPLE_NAME });
  expect(bundle.datasets).toHaveLength(1);
  expect(bundle.datasets[0]!.panoramas).toHaveLength(MAP_PANOS.length);
  expect(bundle.datasets[0]!.cloud).not.toBeNull();
  const model = await readSiteModel(bundle);
  const maps = await readSiteMaps(bundle, model.floors);
  expect(model.floors).toHaveLength(1);
  expect(maps.maps[0]).toMatchObject({ tileSize: MAP_TILED.sizeM, tileSizePx: MAP_TILED.tilePx, depth: MAP_TILED.depth, quadtree: MAP_TILED.quadtree });
  expect(mapEntries(bundle, bundle.datasets[0]!)).not.toBeNull();
  // パノラマの位置はサイト座標で、偽の IVION の images の scs_location と同じ
  expect(bundle.datasets[0]!.panoramas[0]!.sitePosition).toEqual(mapPanoSite(MAP_PANOS[0]!.number));
});
```

- [ ] **手順 2: 落ちることを確かめてから、`sample-bundle.ts` を作って通す。**
- [ ] **手順 3: 作業フォルダの試験を書く**(`work-store.test.ts`。一時フォルダを使う)

```ts
// UT-9263 同じパス・大きさ・更新時刻なら同じフォルダを使い回し、どれかが違えば別のフォルダになる
// UT-9264 sweepParts は *.part だけを消し、済んだファイルを残す
// UT-9265 evict は合計が上限を越えたら lastUsed の古いフォルダから消し、keepDir は上限を越えていても消さない
// UT-9266 has は名前と大きさが一致するときだけ真
```

- [ ] **手順 4: `work-store.ts` を作って通す。**
- [ ] **手順 5: 読み取りの試験を書く**(`bundle-reader.test.ts`。見本の bundle を一時フォルダへ書き、`BundleReader` に `send` を記録する関数を渡して、メッセージで動かす)

```ts
// UT-9267 開くと要約が返る: serial・name、データセット 1 つ(cloud.ready は false、hierarchySize・octreeSize は sample.files の長さと一致)、
//         パノラマの位置はサイト座標、floors 1 件、tiledMaps 1 件(floor は 0)
// UT-9268 解凍が済むと extract の state が done になり、cloud の範囲の読み出しが sample.files の同じ範囲と一致する(hierarchy の先頭、octree の途中、末尾)
// UT-9269 pano・tiledMap・gridmap の範囲の読み出しが sample.files の同じ範囲と一致する
// UT-9270 範囲がファイルの外・知らない位置は failed(invalid)
// UT-9271 2 回目に開くと cloud.ready が true で、extract の running が 1 度も来ない(使い回し)
// UT-9272 ファイルの更新時刻を変えてから開くと、別の作業フォルダで解凍し直す
// UT-9273 解凍の途中で close すると closed が来て、作業フォルダに *.part が残らない。もう一度開くと解凍をやり直して読める
// UT-9274 空きが足りない(freeBytes を偽物にする)と failed(noSpace)で、needBytes と freeBytes を持ち、作業フォルダへ何も解凍しない
// UT-9275 NVD(makeSampleBundle({ nvd: true }))は failed(unsupported、code は 'NVD')
// UT-9276 zip でないファイルは failed(invalid)、無いパスは failed(notFound)。どちらも例外を投げない
// UT-9277 エントリの名前に ../ を含む zip(見本に '../evil.bin' のエントリを足す)を開いても、作業フォルダの外にファイルができない
// UT-9278 cancel した read は failed(aborted)で返る
// UT-9279 解凍を待っている cloud の読みがあっても、pano の読みは先に返る
```

- [ ] **手順 6: `reader-protocol.ts`・`bundle-reader.ts`・`reader-entry.ts` を作って通す。`build.ts` に束ねる入口を足す。**
- [ ] **手順 7: 束の確かめを書く**(`test/build-reader.test.ts`)

```ts
// UT-9280 読み取りプロセスの入口を esbuild で束ねられ(external は electron だけ)、束に sharp が入らない
//         (metafile の inputs に 'node_modules/sharp' を含むパスが無い)。yauzl と fast-png は直下の node_modules から解決される
```

- [ ] **手順 8: 全部の確かめを流す。** `npm run build` の後に `dist/main/bundle-reader.mjs` があること。
- [ ] **手順 9: 設計書に §72.3・§72.4・§72.8・§72.9 を書く。**
- [ ] **手順 10: コミット** — `feat(site-vantage): bundle の読み取りプロセスと、試験用の見本の bundle を足す(統合の手順 3 の段 3)`

---

### Task 4: `BundleSession`(段 3 の後半)

**ファイル:**
- 新規: `packages/app/src/main/bundle/reader-client.ts`・`bundle-rows.ts`・`bundle-session.ts`
- 試験: `packages/app/test/main/bundle/reader-client.test.ts`・`bundle-rows.test.ts`・`bundle-session.test.ts`
- 設計書: §72.5

**口:**
- 使うもの: `reader-protocol.ts` の型、`SiteSource`(タスク 1)、`BundleReader` と `makeSampleBundle`(タスク 3。試験で使う)
- 作るもの:

```ts
// main/bundle/reader-client.ts
export const READER_CLOSE_TIMEOUT_MS = 3000;
export interface ReaderChild { postMessage(message: ToReader): void; on(event: 'message', listener: (message: FromReader) => void): void; on(event: 'exit', listener: () => void): void; kill(): boolean }
export type ExtractEvent = Extract<FromReader, { t: 'extract' }>;
export class BundleReaderClient {
  constructor(child: ReaderChild, onExtract: (event: ExtractEvent) => void);
  open(path: string, workRoot: string, workLimitBytes: number): Promise<BundleSummary>;
  read(file: BundleFileRef, offset: number, length: number, signal: AbortSignal): Promise<Uint8Array>;
  close(): void;   // close を送り、READER_CLOSE_TIMEOUT_MS の間に closed が来なければ kill する。2 度呼んでもよい
}

// main/bundle/bundle-rows.ts
export const BUNDLE_SITE_ID = 1;
export const IMAGE_ID_STRIDE = 1_000_000;
export const datasetIdOf = (position: number): number => position + 1;
export interface BundleRows {
  readonly datasets: readonly DatasetView[];
  readonly imagesBody: Uint8Array;        // IVION の images と同じ形の JSON
  readonly tiledMapsBody: Uint8Array;     // tiled_maps と同じ形
  readonly siteModelBody: Uint8Array;     // site_model と同じ形
  readonly panoByPath: ReadonlyMap<string, { readonly dataset: number; readonly pano: number }>;
  readonly mapByPath: ReadonlyMap<string, number>;
}
export function buildBundleRows(summary: BundleSummary): BundleRows;

// main/bundle/bundle-session.ts
export const GRIDMAP_PATH = 'maps/map.2cm.png';
export interface BundleSessionDeps { readonly handle: number; readonly summary: BundleSummary; readonly reader: Pick<BundleReaderClient, 'read' | 'close'>; readonly gate: ReadGate; readonly onDecompressed?: () => void }
export class BundleSession implements SiteSource {
  constructor(deps: BundleSessionDeps);
  /** 読み取りプロセスの解凍の通知を受ける(Backend が渡す)。 */
  noteExtract(event: ExtractEvent): void;
}
```

**組み直しの決まり(`bundle-rows.ts`):**

| 作るもの | 値 |
|---|---|
| データセットの行 | `id` は `datasetIdOf(位置)`、`label` は `name`。`cloud` があれば `streamable: true`、無ければ `streamable: false`・`reason: 'notPotree2'` |
| `images` の行 | `id` は `datasetIdOf(位置) × IMAGE_ID_STRIDE + index`、`dataset_id`、`storage_file_path` は `d<位置>/pano/<index>.nvr`、`hidden`、`scs_location` は `position`、`scs_orientation` は `quaternion`、`scs_floor_location` は `floor`(null なら項目を置かない)。`.nvr` の無い(`size` が null)パノラマと、`index` が `IMAGE_ID_STRIDE` 以上のパノラマは行にしない |
| `tiled_maps` の行 | `id` は 地図の位置 + 1、`floor_id` は `floors[map.floor].id`、`type: 'TILED_PYRAMID'`、`outdoor: false`、`storage_file_path` は `<BUNDLE_SITE_ID>/maps/b/<地図の位置>.nvr`、`map_size_m` は `tileSize`、`tile_size_px` は `tileSizePx`、`max_depth` は `depth`、`quadtree`、`scs_location` は `[offset[0], offset[1], floors[map.floor].zMin]`、`scs_orientation` は `[cos(orientation / 2), 0, 0, sin(orientation / 2)]`。階の `id` が空の地図は行にしない |
| `site_model` | 建物の名前(`building`)ごとに `{ name, children: [階…] }` にまとめる。`building` が null の階は最上位に置く。階は `{ id, name, scs_z_min: zMin, scs_z_max: zMax, scs_polygon: polygon }` |

パスは zip のエントリの名前ではなく、位置から作った名前にする(今の読み手の `isPanoPath` と `tiledMapPrefix(path, BUNDLE_SITE_ID)` を通る形)。

**`BundleSession` の当てはめ:**

| 口 | 動き |
|---|---|
| `siteId`・`capabilities` | `BUNDLE_SITE_ID`・`BUNDLE_CAPABILITIES` |
| `listDatasets`・`datasetViews` | `rows.datasets` |
| `openDataset(id)` | そのデータセットの解凍が済むのを待つ(`summary` の `ready` が真か、`noteExtract` の `done`。`failed` なら、その誤りを `IvionError` にして投げる)。`metadata` は `parseCloudMetadata`(IVION と同じ関数)、`matrix` は `parseSiteTransform({ site_transform })`、`contentBox` は `metadata.boundingBox`、`visibility` は null。知らない ID・点群の無いデータセットは `invalidArgument` |
| `readHierarchy`・`readNode` | `gate.run` の中で `reader.read({ kind: 'cloud', … })`。`readNode` は読んだ後に `decompressNode(bytes, expectedBytes)`(IVION と同じ関数)を通し、`onDecompressed` を呼ぶ。`layer` が `visibility` は `invalidArgument`。`requestId` ごとに `AbortController` を持ち、`cancel` で切る |
| `probe(datasetId, ref)` | `ref` を `BundleFileRef` に引き、`{ size, etag: null }` を返す。引けなければ `notFound` |
| `fetchTo(datasetId, ref, offset, size, sink, signal)` | `sink.reset()` → `reader.read` → `sink.write`。`{ length, sha256, etag: null, total: ファイルの大きさ }` を返す |
| `ref` の引き方 | `{ layer: 'cloud', file }` → `cloud`。`{ storagePath }` → `rows.panoByPath`。`{ prefixPath }` → `GRIDMAP_PATH` なら `gridmap` の `png`、`gridmapYamlPath(GRIDMAP_PATH)` なら `yaml`。`{ sitePath }` → `rows.mapByPath` |
| `gridmapPath(id)` | グリッドマップを持つデータセットは `GRIDMAP_PATH`、ほかは null |
| `readApi(kind)` | `images`・`tiled_maps`・`site_model` は `rows` の本文。`pois`・`poi_types`・`poi_type_groups` は `[]` の本文 |
| `readSiteModel` | `rows.siteModelBody` を、IVION と同じ `parseSiteModel`(`main/site-model.ts`)で解く |
| `readGeoRef` | null |
| `listPois` | 空の一覧(型 `PoiList` の、行も種類も無い値) |
| `readPoiIcon` | `notFound` |
| `datasetVersionOf` | null |
| `close` | 待っている読みと `openDataset` を `aborted` で終わらせ、`reader.close()` を呼ぶ |

`ReaderError` → `IvionError`: `notFound` → `notFound`、`invalid` → `invalid`、`unsupported` → `unsupported`、`noSpace` → `noSpace`、`aborted` → `aborted`、`internal` → `invalid`。読み取りプロセスが応答の前に終わったら、待っている要求は `invalid` で終わらせる(アプリは落とさない)。

- [ ] **手順 1: 落ちる試験を書く**

```ts
// bundle-rows.test.ts — 見本の bundle を BundleReader で実際に開いた要約から作る
// UT-9281 imagesBody を今の読み手(parseImageRow)が全部の行について解けて、position が偽の IVION の scs_location(mapPanoSite)と一致する
// UT-9282 tiledMapsBody を parseTiledMaps(body, BUNDLE_SITE_ID) が解けて、行が 1 件で、center・sizeM・tilePx・depth・quadtree が MAP_TILED と一致し、floorId が site_model の階の id と一致する
// UT-9283 siteModelBody を parseSiteModel(main/site-model.ts)が解けて、階が 1 件で、floor・top・id・building が見本の値と一致する
// UT-9284 .nvr の無いパノラマ・index が IMAGE_ID_STRIDE 以上のパノラマ・階の id が空の地図は行にならない。点群の無いデータセットは streamable が false
// UT-9285 panoByPath と mapByPath の鍵は isPanoPath・tiledMapPrefix を通る

// reader-client.test.ts — 偽の ReaderChild
// UT-9286 open・read は番号を付けて送り、同じ番号の応答で終わる。failed は IvionError になる(種類の対応は上の表)
// UT-9287 signal で切ると cancel を送り、aborted で終わる
// UT-9288 子が exit すると、待っている要求が全部 invalid で終わる
// UT-9289 close は close を送り、READER_CLOSE_TIMEOUT_MS の間に closed が来なければ kill を呼ぶ(偽のタイマー)

// bundle-session.test.ts — 見本の bundle + 本物の BundleReader を、偽の ReaderChild で BundleReaderClient につなぐ
// UT-9290 listDatasets は 1 件。openDataset は解凍が済んでから返り、metadata.points と matrix が見本の値と一致する
// UT-9291 readHierarchy は hierarchy.bin の同じ範囲と一致し、readNode は octree.bin のその範囲を解凍した値と一致する
// UT-9292 今の読み手をそのまま通せる: listPanoramas(session) が全部のパノラマを返し、fetchNvr(session, image) が pano/<n>.nvr と一致する
// UT-9293 gridmapPath の先を probe・fetchTo で読むと map.2cm.png と一致し、yaml も読める
// UT-9294 readTiledMapList(session, null, false, BUNDLE_SITE_ID) が 1 件を返し、readTiledIndex と fetchTiledEntry でタイルが読める
// UT-9295 listPois は空、readGeoRef は null、readApi('pois') は [] の本文
// UT-9296 解凍が failed で終わると openDataset が失敗し、ほかの口(listPanoramas など)は使える
// UT-9297 close すると、待っている openDataset と read が aborted で終わり、その後の呼び出しも aborted
```

- [ ] **手順 2: 落ちることを確かめる。**
- [ ] **手順 3: 3 ファイルを作って通す。**
- [ ] **手順 4: 全部の確かめを流す。**
- [ ] **手順 5: 設計書に §72.5 を書く**(上の 2 つの表と、組み直しを 1 ファイルに閉じる理由)。integration-plan の §3 の段 3 を済みにする。
- [ ] **手順 6: コミット** — `feat(site-vantage): bundle 用のサイトの読み込み(BundleSession)を足す(統合の手順 3 の段 3)`

---

### Task 5: 入口の一覧と、`Backend` の分岐(段 4 の main の側)

**ファイル:**
- 新規: `packages/app/src/main/bundle/bundle-store.ts`
- 変更: `packages/app/src/main/settings-store.ts`、`ipc.ts`、`main.ts`、`test-hooks.ts`、`packages/app/src/shared/bridge-api.ts`、`packages/app/src/preload/preload.ts`
- 試験: `packages/app/test/main/bundle/bundle-store.test.ts`・`backend-bundle.test.ts`、`test/main/backend-harness.ts`(偽の読み取りプロセスを渡せるようにする)、`test/main/settings-store.test.ts`・`preload.test.ts`(追記)
- 設計書: §72.6

**口:**
- 使うもの: `BundleSession`・`BundleReaderClient`・`BUNDLE_SITE_ID`(タスク 4)、`BUNDLE_WORK_LIMIT_BYTES`(タスク 3)
- 作るもの:

```ts
// main/settings-store.ts
export interface BundleRecord { readonly id: string; readonly path: string; readonly name: string }
// SettingsStore に get bundles(): readonly BundleRecord[] と setBundles(rows)。settings.json の項目は bundles。
// 読むとき: id が空でない文字列、path が絶対パスの文字列、name が文字列の行だけを残す(id の重なりは後のものを捨てる)

// main/bundle/bundle-store.ts
export const MAX_BUNDLE_ROWS = 50;
export const BUNDLE_KEY_PREFIX = 'bundle-';
export function bundleRecordKey(serial: string): string;     // BUNDLE_KEY_PREFIX + sha256(serial) の 16 進の先頭 32 字
export const isBundleRecordKey = (id: string): boolean => /^bundle-[0-9a-f]{32}$/.test(id);
export class BundleStore {
  constructor(settings: Pick<SettingsStore, 'bundles' | 'setBundles'>, options?: { readonly newId?: () => string });
  list(): readonly BundleRecord[];
  get(id: string): BundleRecord | undefined;
  add(path: string): BundleRecord;      // 同じパスの行があればそれを返す。name は拡張子を除いたファイル名。MAX_BUNDLE_ROWS を越えたら一番古い行を落とす
  remove(id: string): boolean;
}

// shared/bridge-api.ts
export type EntryKind = 'ivion' | 'bundle';
// InstanceView に足す: readonly kind: EntryKind; readonly path?: string; readonly missing?: boolean;
// SiteOpened に足す:   readonly recordKey: string; readonly capabilities: SiteCapabilities;
export interface BundleProgress { readonly handle: number; readonly datasetId: number; readonly done: number; readonly total: number; readonly state: 'running' | 'done' | 'failed' }
// CHANNELS.bundlesAdd = 'bundles:add'、イベント 'bundle:progress'
// SiteVantageBridge に足す: bundlesAdd(): Promise<Result<InstanceView | null>>;  onBundleProgress(listener: (e: BundleProgress) => void): () => void;

// main/ipc.ts の BackendDeps に足す(どれも省略できる。無ければ bundle の入口は使えない)
readonly bundles?: BundleStore;
readonly pickBundle?: () => Promise<string | null>;                                   // ファイルを選ぶダイアログ。取り消しは null
readonly openReader?: (onExtract: (event: ExtractEvent) => void) => BundleReaderClient; // 読み取りプロセスを起こす
readonly bundleWorkRoot?: string;                                                     // userData/bundle-work
readonly fileExists?: (path: string) => boolean;
readonly sendBundleProgress?: (event: BundleProgress) => void;
```

**決めたこと:**
- **bundle の行の `InstanceView`**: `kind: 'bundle'`、`url: ''`、`auth: 'loggedIn'`、`connectivity: 'online'`、`reason: null`、`lastOnlineAt: null`、`path`、`missing`(ファイルが無い)。今の画面の「ログイン済みならサイトの一覧を読む」流れをそのまま通すための値で、画面は `kind` を見てログインとオンラインの表示を出さない。IVION の行は `kind: 'ivion'`。
- **記録の鍵**: `SiteOpened.recordKey` は、IVION ではインスタンスの ID、bundle では `bundleRecordKey(serial)`。計測・体積・プロジェクト・ビュープリセット・設定(クロップなど)は、この鍵とサイトの ID で引く。`Backend` は開いているサイトの鍵を `#recordKey` に持ち、`#measureSite`・`localSite`・`#volumeTarget` はこれを返す。
- **`settingsUpdate` の確かめ**: `instanceId` が、登録済みの IVION のインスタンスか、**今開いている bundle の鍵**なら受ける。
- **`SettingsStore.setInstances`**: 一覧に無いインスタンスの行を落とす処理で、`isBundleRecordKey` の行は落とさない(bundle の行を消しても記録を消さない。設計 §5.6)。
- **`Backend` の分岐**:

| 口 | bundle の行のとき |
|---|---|
| `bundlesAdd()` | `pickBundle()` → null なら null を返す → `bundles.add(path)` → その行の `InstanceView` を返す。中身は確かめない(確かめは開くとき) |
| `instancesList()` | IVION の行の後に bundle の行を並べる |
| `instancesSelect(id)` | 開いているサイトを閉じ、選んで、`{ state: 'loggedIn' }` を返す。通信をしない |
| `instancesRemove(id)` | 選んでいれば閉じて、行だけを消す。記録と作業フォルダは消さない |
| `sitesList()` | `{ sites: [{ id: BUNDLE_SITE_ID, name: 行の name, description: '' }] }` |
| `siteOpen(BUNDLE_SITE_ID)` | ファイルが無ければ `notFound`。`openReader` → `open(path, bundleWorkRoot, BUNDLE_WORK_LIMIT_BYTES)` → `BundleSession`。待っている間に別の `siteOpen`・選択が走っていたら、読み取りプロセスを閉じて `aborted`。開けなかったら読み取りプロセスを閉じて、誤りをそのまま返す。戻りは `{ handle, datasets, recordKey, capabilities: BUNDLE_CAPABILITIES }` |
| `authStart` など | 今のまま `invalidArgument`(接続が無いので) |
| `siteClose()` | セッションの `close`(読み取りプロセスも止まる) |

- **サイトを開いた知らせ**: bundle では `viewer.siteOpened({ handle, siteId: BUNDLE_SITE_ID, source: session, pinned: null, offline: false, disk: null })` だけを呼ぶ。`ai`・`mesh`・`tiled`・`bim`・`plates` と、`onSiteChanged` の聞き手(3D モデル)には知らせない。`placementScope(handle)` は bundle では `unsupported`。閉じた知らせは今と同じに全部へ送る。
- **解凍の通知**: `openReader` に渡す関数で、セッションの `noteExtract` を呼び、`sendBundleProgress({ handle, datasetId: datasetIdOf(event.dataset), done, total, state })` を送る。
- **IVION の `siteOpen`** の戻りにも `recordKey`(インスタンスの ID)と `capabilities: IVION_CAPABILITIES` を足す。
- **`main.ts`**: `pickBundle` は `dialog.showOpenDialog`(`properties: ['openFile']`、絞り込みは `bundle` と `zip`)。`openReader` は `utilityProcess.fork(join(APP_ROOT, 'dist', 'main', 'bundle-reader.mjs'))` を `ReaderChild` に合わせて包む。`bundleWorkRoot` は `join(userData, 'bundle-work')`。
- **試験の口**: 試験用のビルドで環境変数 `SITE_VANTAGE_TEST_BUNDLE_PICK` があるとき、`pickBundle` はダイアログを出さずにその値を返す(`test-hooks.ts` に定数 `TEST_BUNDLE_PICK_ENV` を足す。ほかの試験の口と同じ分岐の中)。

- [ ] **手順 1: 落ちる試験を書く**

```ts
// bundle-store.test.ts
// UT-9298 add は行を足して保存し、同じパスは同じ行を返す。name は拡張子を除いたファイル名。51 本目で一番古い行が落ちる
// UT-9299 bundleRecordKey は同じ serial で同じ値、違う serial で違う値で、計測の保存の ID の形(/^[0-9A-Za-z-]{1,64}$/)を満たす。記号や日本語の serial でも満たす
// settings-store.test.ts(追記)
// UT-9300 bundles は保存して読み直せる。形の違う行・相対パスの行は読み飛ばす
// UT-9301 setInstances は、一覧に無い IVION のインスタンスのクロップを落とし、bundle の鍵のクロップを残す

// backend-bundle.test.ts — backend-harness に、見本の bundle + 本物の BundleReader を偽の ReaderChild でつないだ openReader を渡す
// UT-9302 bundlesAdd は pickBundle のパスで行を足し、instancesList に kind が bundle の行が出る。取り消し(null)は行を足さずに null
// UT-9303 選ぶ → sitesList は 1 件(id は BUNDLE_SITE_ID)→ siteOpen は datasets 1 件・recordKey は bundleRecordKey(SAMPLE_SERIAL)・capabilities は全部 false。この間、通信(harness の fetch)は 0 回
// UT-9304 開いた後、datasetOpen・cloudReadHierarchy・cloudReadNode・siteModel が見本の値を返し、viewer の siteOpened が 1 回・ai と mesh の siteOpened が 0 回
// UT-9305 計測を足して閉じ、同じ serial の別のパスの bundle を足して開くと、同じ計測が出る(行は 2 つ、記録は共有)
// UT-9306 bundle の行を消しても、measurements/<鍵>/ のファイルが残り、開き直すと計測が出る
// UT-9307 bundle を開いている間、poisCreate・cachePin・placementScope は unsupported、poisList は空、siteGeoRef は null
// UT-9308 settingsUpdate のクロップは、開いている bundle の鍵なら受け、開いていない鍵は invalidArgument
// UT-9309 ファイルが無い行は instancesList で missing が真で、siteOpen は notFound。zip でないファイル・NVD は siteOpen が失敗し、Backend はその後も IVION のサイトを開ける
// UT-9310 覚えたパスのファイルを別の serial の bundle に置き換えて開くと、recordKey が新しい serial のものになり、前の計測は出ない
// UT-9311 siteOpen の途中で instancesSelect を呼ぶと、siteOpen は aborted で、読み取りプロセスの close が呼ばれる
// UT-9312 解凍の通知が sendBundleProgress に datasetId 付きで届く
// UT-9313 IVION の siteOpen の戻りは recordKey がインスタンスの ID、capabilities は全部 true
// preload.test.ts(追記)
// UT-9314 bundlesAdd と onBundleProgress が橋に出ていて、引数にパスを取らない
```

- [ ] **手順 2: 落ちることを確かめる。**
- [ ] **手順 3: 作って通す。**
- [ ] **手順 4: 全部の確かめを流す。** 今の試験のうち `InstanceView`・`SiteOpened` を `toEqual` で比べているものは、足した項目(`kind`、`recordKey`、`capabilities`)を期待に足す。ほかの期待は変えない。
- [ ] **手順 5: 設計書に §72.6 を書く**(入口の ID と記録の鍵、行の持ち方、`Backend` の分岐の表)。
- [ ] **手順 6: コミット** — `feat(site-vantage): bundle の入口を一覧に足し、開く道を入口の種類で分ける(統合の手順 3 の段 4)`

---

### Task 6: 画面に「bundle を開く」を足す(段 4 の画面の側)

**ファイル:**
- 変更: `packages/app/src/renderer/services/instance.service.ts`・`site.service.ts`・`project-ports.ts`、`renderer/app.config.ts`、`renderer/app/instance-panel.ts`・`instance-info.ts`・`login-section.ts`・`site-list.ts`・`dataset-list.ts`、`renderer/i18n/ja.json`・`en.json`
- 試験: `packages/app/test/renderer/services/instance.service.test.ts`・`site.service.test.ts`(追記)
- 設計書: §72.7、`docs/features/site-vantage/ui/`(左パネルの画面の説明に足す)

**口:**
- 使うもの: `bundlesAdd`・`onBundleProgress`・`InstanceView.kind`・`SiteOpened.recordKey`(タスク 5)
- 作るもの:

```ts
// InstanceService
addBundle(): Promise<void>;                              // bundlesAdd → 行を一覧に足して選ぶ。取り消しは何もしない。失敗は今の追加の失敗と同じ出し方
// SiteService
readonly recordKey: Signal<string | null>;               // 開いているサイトの記録の鍵。開く前と閉じた後は null
// DatasetRow に足す
readonly extract: { readonly done: number; readonly total: number } | null;   // 解凍中だけ
```

**決めたこと:**
- 左パネルのインスタンスの一覧の「追加」の隣に「bundle を開く」(`data-testid="bundle-open"`)。押すと `addBundle()`。
- bundle の行: 名前の下にパスを出す(長いときは先頭を省く)。ログインの状態・オンラインの印・ユーザー名を出さない。`missing` の行は「ファイルが見つかりません」を出し、選べるが開けない。行のメニューの「削除」は今と同じ確認を出し、確認の文は「一覧から外します。bundle のファイルと、計測などの記録は消えません」。
- bundle の行を選ぶと、ログインの節を出さず、サイトの一覧が 1 件で返ったら**そのサイトを自動で開く**(`kind` が bundle で、サイトが 1 件のとき)。サイトの一覧の節は、bundle では出さない。
- 設定を引く鍵を、選択中のインスタンスの ID から `site.recordKey()` に替える: `app.config.ts` の `filter.follow`・`crop.follow`・`hide.follow`・`dollhouse.follow`・簡易物理のサイトの鍵(今 `instances.selectedId()` と `opened.id` から作っている 5 か所)と、`project-ports.ts` の `instanceId`。IVION では値が同じ(インスタンスの ID)なので動きは変わらない。
- 解凍の進み具合: `onBundleProgress` を受けて、開いているサイトの `handle` と合う通知だけを、データセットの行の `extract` に入れる。`state` が `done`・`failed` で null に戻す。行には「解凍中 42%」(`done / total`)を出す。
- 開けなかった理由の文言(辞書): `noSpace`(「空きが足りません(必要 X GB、空き Y GB)」)、`unsupported`(「この形式(NVD)は開けません」)、`invalid`(「bundle として読めません」)、`notFound`(「ファイルが見つかりません」)。今の失敗の出し方(`Result` の `kind` から辞書を引く所)に足す。
- 文言の鍵は `bundle.` で始める。日本語と英語の両方に足す。

- [ ] **手順 1: 落ちる試験を書く**

```ts
// instance.service.test.ts(追記)
// UT-9315 addBundle は bundlesAdd の行を一覧に足して選ぶ。null(取り消し)は一覧も選択も変えない
// site.service.test.ts(追記)
// UT-9316 kind が bundle の入口を選び、サイトの一覧が 1 件なら、そのサイトを自動で開く。IVION の入口では 1 件でも自動で開かない
// UT-9317 recordKey は siteOpen の戻りの値になり、閉じると null に戻る
// UT-9318 onBundleProgress の通知は、handle が合うものだけが行の extract に入り、done で null に戻る
```

- [ ] **手順 2: 落ちることを確かめてから、作って通す。**
- [ ] **手順 3: 全部の確かめを流す。**
- [ ] **手順 4: 手で確かめる。** `SITE_VANTAGE_TEST_BUNDLE_PICK` に見本の bundle(`makeSampleBundle` を一時フォルダへ書いたもの)を渡して `npm start` し、「bundle を開く」→ 点群・パノラマの印・フロアマップ(グリッドマップとカラーの地図)・階が出ることを見る。カラーの地図が点群と重なる(向きと位置が合う)ことを見る。合わなければ、タスク 4 の `tiled_maps` の行の `scs_location`・`scs_orientation` を直し、UT-9282 の期待も直す。
- [ ] **手順 5: 設計書に §72.7 を書き、integration-plan の §3 の段 4 を済みにする。**
- [ ] **手順 6: コミット** — `feat(site-vantage): 左パネルに「bundle を開く」と bundle の行を足す(統合の手順 3 の段 4)`

---

### Task 7: bundle で使えない機能を押せなくする(段 5)

**ファイル:**
- 変更: `packages/app/src/renderer/services/site.service.ts`、`renderer/app/left-toolbar-layout.ts`・`left-toolbar.ts`・`right-toolbar-layout.ts`・`right-toolbar.ts`・`measure-panel.ts`、`packages/app/src/shared/project-tree.ts`、`renderer/i18n/ja.json`・`en.json`
- 試験: `packages/app/test/renderer/app/left-toolbar-layout.test.ts`・`right-toolbar-layout.test.ts`、`test/shared/project-tree.test.ts`(追記)
- 設計書: §72.7(表を足す)

**口:**
- 使うもの: `SiteOpened.capabilities`(タスク 5)
- 作るもの:

```ts
// SiteService
readonly capabilities: Signal<SiteCapabilities>;          // 開いているサイトのもの。開いていないときは IVION_CAPABILITIES
// right-toolbar-layout.ts
export function disabledRightSections(c: SiteCapabilities): ReadonlySet<RightSectionId>;
// left-toolbar-layout.ts — 引数を足す
export function disabledLeftSections(parts: LeftPanelParts, siteOpen: boolean, c: SiteCapabilities): ReadonlySet<LeftSectionId>;
```

**押せなくするもの:**

| できること | 偽のときに押せなくするもの |
|---|---|
| `poi` | 右の区画 `poi`、左の節 `poi` |
| `cache` | 左の節 `cache` |
| `model3d` | 右の区画 `models`・`library` |
| `aiLabel` | 右の区画 `aiLabel` |
| `plate` | 右の区画 `plate` |
| `mesh` | 右の区画 `mesh` |
| `bim` | 右の区画 `bim` |
| `geoRef` | 計測の区画の、地理座標への切り替え |

- 押せないボタンは `disabled` にし、ツールチップに「bundle では使えません」(辞書の鍵 `bundle.unsupported`)を出す。
- 覚えていた区画・節が押せないものだったら、今の決まり(`shownSection`・`shownLeftSection`)で、押せるものへ寄せる。右の既定の区画 `poi` が押せないので、寄せる先は右ツールバーの並びで最初の押せる区画(`measure`)。
- プロジェクトエクスプローラーの木は、`capabilities` が偽の機能の枝を出さない(bundle では、計測・体積・スペースクリア・ビュープリセットの枝だけになる)。
- 計測の書き出しは、`geoRef` が偽なら地理座標の列を出さない(今も地理基準が無いサイトは出さないので、その道を通ることを試験で確かめる)。

- [ ] **手順 1: 落ちる試験を書く**

```ts
// UT-9319 disabledRightSections(IVION_CAPABILITIES) は空。BUNDLE_CAPABILITIES は poi・models・library・aiLabel・plate・mesh・bim で、measure・volume・hideVolume・viewPreset を含まない
// UT-9320 disabledLeftSections は、BUNDLE_CAPABILITIES でサイトを開いているとき poi と cache を含み、site・dataset・project を含まない。IVION_CAPABILITIES では今の結果と同じ
// UT-9321 覚えた区画が poi で BUNDLE_CAPABILITIES のとき、出る区画は measure
// UT-9322 プロジェクトの木は、BUNDLE_CAPABILITIES で 計測・体積・スペースクリア・ビュープリセットの枝だけになる。IVION_CAPABILITIES では今の木と同じ
// UT-9323 計測の書き出しは、地理基準が null のとき地理座標の列を持たない(今の関数の確かめ)
```

- [ ] **手順 2: 落ちることを確かめてから、作って通す。**
- [ ] **手順 3: 全部の確かめを流す。**
- [ ] **手順 4: 設計書の §72.7 に上の表を足し、integration-plan の §3 の段 5 を済みにする。**
- [ ] **手順 5: コミット** — `feat(site-vantage): bundle を開いている間、使えない機能を押せなくする(統合の手順 3 の段 5)`

---

### Task 8: E2E・測定・設計書のまとめ(段 6)

**ファイル:**
- 新規: `packages/app/e2e/bundle-open.spec.ts`、`packages/app/e2e/support/bundle.ts`(見本の bundle を一時フォルダへ書き、`SITE_VANTAGE_TEST_BUNDLE_PICK` を付けてアプリを起こす)
- 変更: `docs/features/site-vantage/functional-design/`(§72 を新規のファイル `bundle-source.md` に)、`requirements/`(bundle を開く要件を足す)、`test-functional/`・`test-unit/` の一覧、`INDEX.md`、`README.md`(§1 の説明に「bundle を開ける」)、`docs/integration-plan.md`(§3・§4・§6)、`docs/integration-step3-design.md`(状態を「済み」に)

- [ ] **手順 1: E2E を書く**(`e2e/bundle-open.spec.ts`。期待の値は `pano-map.spec.ts` が偽の IVION の同じ部屋で確かめているものを使う)

```ts
// FT-5035 「bundle を開く」で見本の bundle を選ぶと、サイトの選択を経ずにデータセットの一覧が 1 件出て、点群が描かれる(描いた点の数が 0 より大きい)
// FT-5036 パノラマの印が MAP_PANOS の数だけ出て、印を押すとパノラマが出る(中央の画素が壁の色)
// FT-5037 フロアマップにグリッドマップとカラーの地図が出る(pano-map.spec.ts と同じ画素の確かめ)
// FT-5038 階の一覧に見本の階が出る
// FT-5039 計測を 1 本置いてアプリを閉じ、起こし直して同じ行を選ぶと、bundle が開いて計測が残っている
// FT-5040 bundle を開いている間、右の区画 poi・models・library・aiLabel・plate・mesh・bim と左の節 poi・cache が押せず、ツールチップに理由が出る
// FT-5041 行を消すと一覧から消え、もう一度同じ bundle を開くと計測が残っている
// FT-5042 zip でないファイルを選ぶと、行に理由が出て、アプリは落ちず、IVION の入口を選べる
// FT-5043 bundle を開いている間、127.0.0.1 と外への通信が 1 件も出ない(試験の口の通信の記録で確かめる)
```

- [ ] **手順 2: E2E を流す** — `cd packages/app && npm run test:e2e -- e2e/bundle-open.spec.ts`。流す前に、別のセッション(sv-pc15-00)へ重い処理と重ならないよう連絡する。期待: 9 件が通る。
- [ ] **手順 3: 今の E2E が基準と同じことを確かめる。** 触った所に近い spec(`ft-shell`・`ft-instance`・`ft-site`・`ft-view`・`pano-map`・`measure`・`crop`・`project-explorer`・`left-toolbar`・`right-toolbar`・`cache`)を流し、落ちるものが [e2e-known-failures.md](e2e-known-failures.md) の一覧と同じであること。
- [ ] **手順 4: 実物の見本の bundle で測る。** `temp/` の下の実物の bundle(640 MB の級)を開き、(a) 初回に点群が出るまでの時間、(b) 2 回目に点群が出るまでの時間、(c) パノラマが出るまでの時間、(d) 作業フォルダの大きさ、を測る。カラーの地図と点群が重なることを目で見る。値を integration-plan の §4 に書く。実物の bundle が手元に無ければ、測れなかったと書いて利用者に頼む(値を作らない)。
- [ ] **手順 5: 設計書をまとめる。** 機能設計 §72(画面の流れ、bundle で使えるもの・使えないもの、失敗の出し方)、要件、試験の一覧(UT-9261〜、FT-5035〜、UT-2079〜)。詳細設計 §72 の各節が、できあがったコードと合っていることを読み合わせる。
- [ ] **手順 6: 計画書を書き換える。** integration-plan の §3 の手順 3 を「済み」に、§4 に手順 3 の記録(測った値、決めた値: `BUNDLE_SITE_ID`・`BUNDLE_WORK_LIMIT_BYTES`・`NVR_KEEP`・`MAX_BUNDLE_ROWS`、残り)、§6 に次(手順 4)と、手順 5 へ送ったもの(階と地図の読み手の試験を core へ移す)を書く。
- [ ] **手順 7: コミット** — `test(site-vantage): bundle を開く E2E を足し、統合の手順 3 を済みにする`

---

## 設計との対応

| 設計の節 | タスク |
|---|---|
| §5.2 `SiteSource` | 1 |
| §5.3 読み取りプロセス(core の入口・階と地図の読み手・要求の型・zip の読み方・作業フォルダ・空き) | 2・3 |
| §5.4 `BundleSession`・`bundle-rows.ts` | 4 |
| §5.5 入口の ID と設定の鍵 | 5 |
| §5.6 画面 | 6・7 |
| §5.7 守り | 3(UT-9277)・5(UT-9303・UT-9314)・8(FT-5043) |
| §6 確かめ方 | 各タスクの試験、8 |
| §2.2 目標にしないもの(押せなくする) | 5(UT-9307)・7 |

## 計画で決めた値(設計 §8 が作る人に任せたもの)

| 項目 | 値 | 理由 |
|---|---|---|
| bundle のサイトの ID | 1 | 記録は「鍵 + サイトの ID」で引き、鍵が bundle ごとに違うので、IVION のサイトの ID と同じ値でもぶつからない。今の読み手のパスの検査(`tiledMapPrefix`)を通る正の整数にする |
| 記録の鍵 | `bundle-` + serial の SHA-256 の先頭 32 字 | serial に記号があっても、保存先のフォルダ名の決まり(英数字とハイフン、64 字まで)を満たす |
| データセットの ID | 位置 + 1 | IVION と同じく正の整数にする |
| 画像の ID | データセットの ID × 1,000,000 + パノラマの番号 | サイトの中で一意で、bundle を開き直しても変わらない |
| 作業フォルダの上限 | 20 GiB | GB 級の bundle を数本使い回せる大きさ。開いている bundle のものは上限を越えても消さない |
| 空きの余裕 | 512 MiB | 解凍のほかに、設定や記録の書き込みが失敗しないだけ残す |
| メモリに持つ `.nvr` | 4 本 | 1 本 4〜10 MB。隣のパノラマへ移るときに読み直さない数 |
| bundle の行の上限 | 50 | 一覧が画面で扱える数。越えたら一番古い行を落とす(記録は残る) |
| 通信の型 | `utilityProcess` の `postMessage`(main ↔ 子)だけ。`MessagePort` は使わない | 相手が main だけなので、口を増やさない |
