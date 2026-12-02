# 統合の手順 4 の段 4f: 上面図 — 実装の計画

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 占有地図の無いデータセット(NVD のほとんど、地図の無い bundle のデータセット)で、点群を真上から描いた上面図を読み取りプロセスで作り、占有地図と同じ道(`gridmap` の PNG と YAML)で地図のペインに出す。

**Architecture:** bundle-editor の上面図の計算(`reader/top-view.ts`)・worker の起こし方(`top-view-host.ts`)・worker の入口(`top-view-worker.ts`)を `packages/app/src/main/bundle/reader/` へ移し、白黒の 1 枚だけにする(色の図を作らない)。読み取りプロセスは、開いた後に作る条件に合うデータセットの上面図を 1 つずつ順に作ってメモリに持ち、main の新しい要求 `topView` に PNG と YAML のバイト列で答える。main の `BundleSession` は要約の印 `topView` を見て、そのデータセットの `gridmapPath` を返し、`probe`・`fetchTo` を上面図のバイト列で答える。レンダラと、地図を読む `viewer-service`・`gridmap.ts` は変えない。

**Tech Stack:** Electron(main・utilityProcess の読み取りプロセス・`worker_threads`)、Node の zlib(PNG)、vitest、Playwright、esbuild(`scripts/build.ts`)。core と CLI は書き換えない。

**Spec:** [integration-step4-design.md](integration-step4-design.md) §5.14(4f の作り。2026-12-01 に足した)、§7 の 4f の行、§9 の 22〜25。4a〜4e の作りは同 §10 と、SiteVantage の詳細設計 §72(`docs/features/site-vantage/detailed-design/bundle-source.md`。読み取りプロセス §72.3、占有地図の口 §72.5.3)・§74.2(`detailed-design/overlap.md`。worker の起こし方の見本)・§75(`detailed-design/nvd.md`)。地図の描き方は §21.3.2・§21.4.6(`main/viewer/gridmap.ts`・`renderer/view/floor-map-raster.ts`)。

参考にする元(bundle-editor のアプリ。触らない): `packages/bundle-editor-app/src/reader/top-view.ts`・`top-view-host.ts`・`top-view-worker.ts`、`reader-service.ts` の `#topViewMap`・`#topViewFloor`(420〜445 行)、`cloud-store.ts` の `readCloudExtras`(`spacing` の読み方、`SPACING_DIVISOR = 128`)、試験 `test/reader/top-view.test.ts`・`top-view-host.test.ts`。決まりの正は bundle-editor の機能設計 §2.34.7〜§2.34.13・詳細設計 §4.75.6〜§4.75.9。

## Global Constraints

4a〜4e の決まり([integration-step4e-plan.md](integration-step4e-plan.md) の Global Constraints)は、番号と NVD だけの行を除いてそのまま効く。要る所だけ写す。

- `packages/app` は独立した導入のまま。core は相対パスで読み、core から値で読む入口は `shared/be-core.ts`・`main/bundle/reader/be-read.ts`・`be-project.ts` の 3 つだけ。**`packages/core` と `packages/cli` のソースは変えない。`packages/bundle-editor-app` は触らない。**
- **IVION のサイトの動きを変えない。** 占有地図のある bundle・NVD のデータセットの見え方を変えない。レンダラ(`floor-map.service.ts`・`floor-map-raster.ts`)と `viewer-service.ts`・`gridmap.ts` を変えない。
- 決まりと値は bundle-editor のまま(設計 §5.14): 点は最大 `5_000_000`(八分木の段を丸ごと取る)、床の高さはパノラマの足元(`footprint`)の z の中央値(無い地点はカメラの z − `1.7`)、使う高さは床から `−0.2`〜`+2.0` m、1 画素は `spacing / 2^段 × 1.5`(最小 `0.02` m、一辺は最大 `4096` 画素)、濃さは画素の点の数を 95 パーセンタイル(nearest-rank)で割った比の平方根。`spacing` は metadata.json の `spacing`(正の有限の数でなければ外接箱の最大の辺 ÷ `128`)。
- 白黒の 1 枚だけ。色の図(`colorPng`・`colorDivisor`)は持ち込まない(設計 §9)。PNG の画素は **RGB が黒(0, 0, 0)、不透明度が濃さ**(点の入った画素の α は 1 以上)。SiteVantage の墨の式(`gridmapInk`)が黒の不透明度を墨にするため(白のままでは墨が 0 になる)。
- `sharp` を読み取りプロセスと worker に読み込まない(PNG は zlib で自前に書く)。上面図はファイルに残さない(作業フォルダにも書かない。bundle を閉じるまでメモリに持つ)。
- 失敗したデータセットは地図なし(今と同じ `noMap` の扱い)で、記録に残すだけ。画面の知らせは出さない。
- コードのコメントと設計書は日本語。コメントは設計書の節番号を指す。4f の詳細設計は **§76**(新しいファイル `docs/features/site-vantage/detailed-design/top-view.md`)、機能設計は §76(`functional-design/top-view.md`)、要件は §3.82・§5.82・§6.82(`requirements/top-view.md`。`requirements/nvd.md` の頭のコメントと節の並びに合わせる)。
- 単体試験の番号は **UT-9809 から**、E2E は **FT-5084 から**、要件は **REQ-1245・AC-1881 から**。足した単体試験は `docs/features/site-vantage/test-unit/top-view.yml`(新規。`test-unit.yml` の `meta.parts` に足す)、E2E は `test-functional/top-view.yml`(新規。`test-functional.yml` の `meta.parts` に足す)に載せる。bundle-editor から移した試験は新しい番号を振り、元の番号を `移した元` として書く。タスクの始めの番号は controller が渡す。
- 手順 3・4a〜4e の試験の ID を変えない。書き直すのは、上面図で答えが変わる試験(NVD の地図が `noMap` だった FT-5079 の地図の所など)と署名を変えた所だけで、書き直した ID を報告に全部挙げる。
- タスクごとに、型検査・単体試験・ビルドを通してからコミットする。コミットのメッセージは日本語で `feat(site-vantage): …(統合の手順 4f)` の形(試験は `test(site-vantage)`、文書は `docs:`)。末尾に `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` を付ける。
- 作業ツリーは別のセッションと共有。ブランチを替えない。`git add -A`・`git stash`・`git clean` を使わず、自分が変えたファイルを名指しで add する。`packages/app/inference/`・`docs/idea-*.md`・`.claude/`・`temp/` に触らない。E2E は依頼書が言うときだけ流す(`xvfb-run -a` で)。

確かめのコマンド:

```bash
cd /workspace/packages/app && npm run typecheck && npx vitest run && npm run build
```

既に揺らぐと分かっている試験と、スペースクリアの E2E で既に落ちているものは、[integration-step4e-plan.md](integration-step4e-plan.md) の Global Constraints の 2 つの段落のまま(UT-2046 b・FT-4445・FT-4845 を含む)。段 4f で足した揺らぎ: `plate-store.test.ts:91`(UT-1906。worker の問い合わせが全体の実行の負荷で落ちる。タスク 1 の通しで 1 回落ち、流し直すと通った。段 4c でも 1 回見た)。

## Review Focus

設計が名指ししていないが、使う人が当たりそうな所。各行の試験は、持ち主のタスクに入れてある。

1. **地図を待っている間に bundle を閉じる・別の bundle を開く。** 上面図を作っている途中で閉じても、worker が残らず(止める合図、返らなければ打ち切り)、待っていた地図の読みは aborted で終わり、次の bundle の地図に前の上面図が混じらない。→ Task 2(読み取りプロセスの close と、`BundleSession` の閉じた後の `probe`)。
2. **作れないデータセット。** パノラマが 0 枚、点群の解凍に失敗、点が高さの範囲に 1 つも無い(`empty`)、worker が落ちる。どれも地図なし(`noGridmap` か `noPlacement` で `noMap`)になり、ほかのデータセットの地図と点群・パノラマの読みは止まらない。→ Task 1(`empty`・`failed`)、Task 2(要約の印と、失敗の答え)。
3. **データセットが多い bundle の待ち。** 上面図は 1 つずつ順に作り、点群・パノラマの読み(`read`)を待たせない(上面図の列は `read` の列と別)。地図の読みは、作り終えたものから答える。→ Task 2(作っている間に `read` が答える試験)。
4. **占有地図とサイトの地図があるデータセット。** 占有地図があれば上面図を作らない。サイトの地図(カラーの地図)のある階では、レンダラの今の出し分けで上面図は描かれない。→ Task 2(要約の印)、Task 3(E2E)。
5. **YAML の数の書き方。** 原点が負の数・小さな解像度でも、`parseGridmapYaml` が読める形(指数の形を含む)で書き、画像の左下の画素の原点と ROS の形の向き(上の行が y の大きい側)が占有地図と同じになる。→ Task 1(`topViewYaml` を `parseGridmapYaml` で読み戻す試験)。

## 計画で決めた値

| 項目 | 値 | なぜ |
|---|---|---|
| 計算の置き場 | `src/main/bundle/reader/top-view.ts`(純な関数)。bundle-editor の `top-view.ts` から、`TOP_VIEW_*` の値・`pickTopViewNodes`・`topViewFloorZ`・`TopViewCanvas`(色を持たない形)・`encodeRgbaPng`・`scalePositions`・`buildTopView` を移す。`TopViewOutcome` は `{ t: 'done'; png: Uint8Array; resolution: number; origin: readonly [number, number, number] } \| { t: 'empty' } \| { t: 'failed' }`。`TopViewSource` から `colorDivisor` を消し、`readNode` は `positions` だけを返す | 色を持ち込まない(設計 §9) |
| 画素の色 | `opacityImage` は RGB を 0(黒)で埋め、α は bundle-editor の式のまま | 上の Global Constraints |
| `spacing` | `top-view.ts` に `cloudSpacing(metadataText: string): number`(`spacing` が正の有限の数ならそれ、でなければ `boundingBox` の最大の辺 ÷ `TOP_VIEW_SPACING_DIVISOR = 128`。どちらも読めなければ投げる) | bundle-editor の `readCloudExtras` と同じ値。色の割る数は要らない |
| YAML | `top-view.ts` に `topViewYaml(resolution: number, origin: readonly [number, number, number]): string`。中身は `resolution: ${resolution}\norigin: [${x}, ${y}, ${z}]\n`(数は `String(n)`) | `parseGridmapYaml` が読む 2 行だけ |
| worker | `top-view-host.ts`(`TopViewHost`・`spawnTopViewWorker`・`TopViewWorkerData { metadataText; hierarchyBytes; octreePath; floorZ }`、止める上限 `TOP_VIEW_STOP_TIMEOUT_MS = 2000`)と `top-view-worker.ts`(`PotreeCloud`・`decodeNode` は `be-read.ts` から)。`scripts/build.ts` に `dist/main/top-view-worker.mjs` を `overlap-worker.mjs` と同じ設定で足す | 4d の重なりの整理と同じ置き方(§74.2.4) |
| 作る条件 | 要約の `BundleSummaryDataset.topView: boolean` = 占有地図が無い(`gridmap === null`)、点群がある、パノラマが 1 枚以上 | 設計 §5.14 の「作る条件」。階・サイトの地図では決めない(§9 の 25) |
| 床の高さ | そのデータセットの全パノラマ(core の `Panorama.position`・`footprint` はデータセット座標)で `topViewFloorZ` | 階を読み取り側で決めない(設計 §5.14) |
| 作る順 | 新しいファイル `src/main/bundle/reader/top-view-queue.ts` の `TopViewQueue`。`opened` を送り解凍を始めた後に `start()` し、印のあるデータセットを位置の順に 1 つずつ: その点群の解凍(`cloud.ready`)を待ち、`metadataText`・`hierarchyBytes`(作業フォルダのファイル)・`octreePath` と床の高さで `TopViewHost.build` する。結果は位置ごとの `Promise<TopViewFiles \| null>` で持つ | 設計 §5.14「1 つずつ順に」「閉じるまで使い回す」 |
| 結果の形 | `interface TopViewFiles { readonly png: Uint8Array; readonly yaml: Uint8Array }`(yaml は `topViewYaml` の UTF-8)。`empty`・`failed`・解凍の失敗・床の高さが無いは `null` | 占有地図の 2 つのファイルと同じ形 |
| 記録 | 作れなかったら、読み取りプロセスは要求の答えの前に `{ t: 'topViewFailed', dataset: number, reason: 'empty' \| 'failed' \| 'cloud' }` を送り、main は `log.warn` に出す(画面には出さない) | 設計 §5.14「記録に残す」。止めた後(`stopped`)は送らない |
| 要求 | `ToReader` に `{ t: 'topView'; id: number; dataset: number }`、`FromReader` に `{ t: 'topView'; id: number; files: TopViewFiles \| null }` と上の `topViewFailed`。印の無い位置は `failed` の `invalid` | 1 回の往復で PNG と YAML を返す(`probe` が大きさを知るため) |
| main の口 | `BundleReaderClient.topView(dataset: number, signal: AbortSignal): Promise<TopViewFiles \| null>`。`BundleSession` は位置ごとに 1 度だけ頼んで控え、`gridmapPath` は `gridmap != null \|\| topView` のとき `GRIDMAP_PATH`、`probe`・`fetchTo` は `topView` のデータセットの `GRIDMAP_PATH`・`gridmapYamlPath(GRIDMAP_PATH)` を控えのバイト列で答える(`null` なら `IvionError('notFound')`) | レンダラ・`gridmap.ts` を変えない(設計 §5.14「同じ道に乗せる」) |
| 閉じる | 読み取りプロセスの `#close` は、重なりの整理を止めた後に `TopViewQueue.shutdown()`(`TopViewHost.shutdown` を待つ)し、待っている `topView` の要求は今の `#pending` の作りで aborted | 設計 §5.14「bundle を閉じると止める」 |
| E2E の見本 | 足さない。`makeSampleNvd()`(占有地図なし)が上面図の見本、`makeSampleNvd({ gridmap: true })` が占有地図の見本。地図の無い bundle は `makeSampleBundle({ omit: [...] })` で占有地図(と、要るならカラーの地図)を外す | 4e の見本のまま |

## ファイルの構成

新しいファイル:

| ファイル | 持つもの | タスク |
|---|---|---|
| `packages/app/src/main/bundle/reader/top-view.ts` | 計算・PNG・YAML・`spacing` | 1 |
| `packages/app/src/main/bundle/reader/top-view-host.ts`・`top-view-worker.ts` | worker を起こす・止める、worker の入口 | 1 |
| `packages/app/src/main/bundle/reader/top-view-queue.ts` | 作る順・結果の控え・止める | 2 |
| `packages/app/test/main/bundle/top-view.test.ts`・`top-view-host.test.ts`・`top-view-queue.test.ts` | UT-9809〜 | 1・2 |
| `packages/app/e2e/top-view.spec.ts` | FT-5084〜 | 3 |
| `docs/features/site-vantage/detailed-design/top-view.md` | §76(§76.1 計算と worker、§76.2 作る順と出し方、§76.3 試験) | 1・2・3 |
| `docs/features/site-vantage/test-unit/top-view.yml` | UT-9809〜 | 1・2 |
| `docs/features/site-vantage/functional-design/top-view.md`・`requirements/top-view.md`・`test-functional/top-view.yml` | §76・§3.82/§5.82/§6.82・FT-5084〜 | 4 |

変えるファイル(主なもの、`packages/app/` の下): `scripts/build.ts`、`src/main/bundle/reader-protocol.ts`、`src/main/bundle/reader/bundle-reader.ts`、`src/main/bundle/reader-client.ts`、`src/main/bundle/bundle-session.ts`、`e2e/nvd.spec.ts`(FT-5079 の地図の所)。

## タスク

### Task 1: Port the top-view computation and worker (grayscale only)

**Files:**
- Create: `src/main/bundle/reader/top-view.ts`、`top-view-host.ts`、`top-view-worker.ts`
- Modify: `scripts/build.ts`(`top-view-worker.mjs` の行。`overlap-worker.mjs` の行の隣)
- Test: `test/main/bundle/top-view.test.ts`、`test/main/bundle/top-view-host.test.ts`(bundle-editor の `test/reader/top-view.test.ts`・`top-view-host.test.ts` から移し、色の試験を外す)
- Docs: `detailed-design/top-view.md` §76.1、`detailed-design.md` の索引、`test-unit/top-view.yml`、`test-unit.yml` の `meta.parts`

**Interfaces:**
- Produces:
  - `top-view.ts`: `TOP_VIEW_MAX_POINTS`・`TOP_VIEW_BELOW_M`・`TOP_VIEW_ABOVE_M`・`TOP_VIEW_HEAD_HEIGHT_M`・`TOP_VIEW_SPACING_FACTOR`・`TOP_VIEW_MIN_RESOLUTION`・`TOP_VIEW_MAX_SIDE`・`TOP_VIEW_SPACING_DIVISOR`、`pickTopViewNodes(nodes)`、`topViewFloorZ(panoramas: readonly { footprint: readonly number[] | null; position: readonly number[] }[]): number | null`、`TopViewCanvas`(`constructor(capacity, floorZ)`・`add(positions)`・`finish(spacing, level): TopViewImage | null`)、`encodeRgbaPng(width, height, rgba): Uint8Array`、`scalePositions(ints, scale, offset): Float64Array`、`cloudSpacing(metadataText: string): number`、`topViewYaml(resolution, origin): string`、`type TopViewOutcome`、`interface TopViewSource`、`buildTopView(source): Promise<TopViewOutcome | null>`
  - `top-view-host.ts`: `TopViewWorkerData`、`TopViewToWorker = { t: 'stop' }`、`TopViewFromWorker = TopViewOutcome`、`TopViewWorkerLike`、`TopViewSpawn`、`spawnTopViewWorker(data)`、`class TopViewHost { constructor(spawn); get stopped(): boolean; build(data): Promise<TopViewFromWorker>; shutdown(): Promise<void> }`

- [ ] **Step 1: 失敗する試験を書く。** bundle-editor の 2 つの試験ファイルの白黒の所を移す(段の選択、床の高さの中央値と 1.7 m、高さの範囲の両端、1 画素の大きさの 3 つの下限、一辺 4096 の上限、95 パーセンタイルと平方根、PNG の IHDR とデコードの一致、止めたら null、1 ノードでも読めなければ failed、host の起こす・止める・打ち切り)。足すもの:
  - 画素: 点の入った画素は RGB が `(0, 0, 0)` で α ≥ 1、点の無い画素は α が 0(`finish` の `rgba` を見る)。
  - 墨: その `rgba` を `gridmapInk`(`src/renderer/view/floor-map-raster.ts`)に通すと、点の入った画素の墨が 0 より大きく、無い画素は 0。
  - YAML: `topViewYaml(0.0215, [-12.5, 3.25, 0])` を `parseGridmapYaml`(`src/main/viewer/gridmap.ts`)で読み戻すと `{ resolution: 0.0215, origin: [-12.5, 3.25, 0] }`。`1e-7` のような指数の形の数でも読み戻せる。
  - `spacing`: `cloudSpacing` が `spacing: 0.5` で 0.5、`spacing` が無い・0・負なら外接箱の最大の辺 ÷ 128、`boundingBox` も無ければ投げる。
  - `buildTopView` の点が高さの範囲に 1 つも無いと `{ t: 'empty' }`。
- [ ] **Step 2: 流して落ちるのを見る。** `npx vitest run test/main/bundle/top-view.test.ts test/main/bundle/top-view-host.test.ts` がファイルの無いことで落ちる。
- [ ] **Step 3: 作る。** 3 つのファイルを移し、色の配列・`colorImage`・`colorPng`・`colorDivisor` を消し、`opacityImage` の RGB を 0 にする。worker は `metadataText` から `cloudSpacing` を求め、`PotreeCloud.open` と `decodeNode` で `positions` を読む。`scripts/build.ts` に worker の出力を足す。
- [ ] **Step 4: 試験とビルドを流して通るのを見る。** 確かめのコマンドを通し、`dist/main/top-view-worker.mjs` ができているのを見る。
- [ ] **Step 5: §76.1 と試験の一覧を書き、コミット。**

```bash
git add packages/app/src/main/bundle/reader/top-view.ts packages/app/src/main/bundle/reader/top-view-host.ts packages/app/src/main/bundle/reader/top-view-worker.ts packages/app/scripts/build.ts packages/app/test/main/bundle/top-view.test.ts packages/app/test/main/bundle/top-view-host.test.ts docs/features/site-vantage/detailed-design/top-view.md docs/features/site-vantage/detailed-design.md docs/features/site-vantage/test-unit/top-view.yml docs/features/site-vantage/test-unit.yml
git commit -m "feat(site-vantage): bundle-editor の上面図の計算と worker を読み取りプロセスへ移す(統合の手順 4f)"
```

### Task 2: Build top views after opening and serve them as gridmaps

**Files:**
- Create: `src/main/bundle/reader/top-view-queue.ts`
- Modify: `src/main/bundle/reader-protocol.ts`(`BundleSummaryDataset.topView`、`ToReader`・`FromReader` の `topView`・`topViewFailed`)、`src/main/bundle/reader/bundle-reader.ts`(要約の印、開いた後の `start`、`topView` の要求、`#close`、試験の差し替え口 `BundleReaderDeps.topViewSpawn`)、`src/main/bundle/reader-client.ts`(`topView`、`topViewFailed` を記録へ)、`src/main/bundle/bundle-session.ts`(`gridmapPath`・`#fileOf`・`probe`・`fetchTo`)
- Test: `test/main/bundle/top-view-queue.test.ts`、`test/main/bundle/bundle-reader.test.ts`、`test/main/bundle/reader-client.test.ts`、`test/main/bundle/bundle-session.test.ts`
- Docs: `detailed-design/top-view.md` §76.2、`detailed-design/bundle-source.md` の要約の表と占有地図の口(§72.5.3)に「上面図は §76.2」の一文、`test-unit/top-view.yml`

**Interfaces:**
- Consumes: Task 1 の `TopViewHost`・`TopViewWorkerData`・`topViewFloorZ`・`topViewYaml`・`TopViewOutcome`。
- Produces:
  - `reader-protocol.ts`: `BundleSummaryDataset.topView: boolean`、`interface TopViewFiles { readonly png: Uint8Array; readonly yaml: Uint8Array }`、`ToReader` の `{ t: 'topView'; id: number; dataset: number }`、`FromReader` の `{ t: 'topView'; id: number; files: TopViewFiles | null }` と `{ t: 'topViewFailed'; dataset: number; reason: 'empty' | 'failed' | 'cloud' }`
  - `top-view-queue.ts`: `class TopViewQueue { constructor(o: { readonly positions: readonly number[]; prepare(position: number): Promise<TopViewWorkerData | null>; readonly host: Pick<TopViewHost, 'build' | 'shutdown' | 'stopped'>; failed(position: number, reason: 'empty' | 'failed' | 'cloud'): void }); start(): void; get(position: number): Promise<TopViewFiles | null>; shutdown(): Promise<void> }`(`prepare` が投げたら `cloud`、`null` なら記録せず `null`)
  - `reader-client.ts`: `BundleReaderClient.topView(dataset: number, signal: AbortSignal): Promise<TopViewFiles | null>`

- [ ] **Step 1: 失敗する試験を書く。**
  - 列(`top-view-queue.test.ts`、host は代役): 位置 `[0, 2]` を順に作り、0 が終わるまで 2 の `build` を呼ばない。`get(0)` は `done` なら `{ png, yaml }`(yaml は `topViewYaml` の UTF-8)、`empty` なら `null` で `failed(0, 'empty')`、`failed` なら `null` で `failed(0, 'failed')`、`prepare` が投げたら `null` で `failed(0, 'cloud')`。`shutdown` 後は残りを作らず `get` が `null`、`failed` を呼ばない。`start` を 2 度呼んでも 1 度だけ作る。
  - 読み取りプロセス(`bundle-reader.test.ts`、`topViewSpawn` に同じスレッドの代役): 見本の NVD(占有地図なし)の要約の `topView` が `true`、`makeSampleNvd({ gridmap: true })` と見本の bundle は `false`。`{ t: 'topView', dataset: 0 }` に、解凍が終わってから `files` の PNG(先頭 8 バイトが PNG の印)と YAML が届く。上面図を作っている間(代役の `build` を止めておく)に送った点群の `read` に `bytes` が答える。`topView: false` の位置を頼むと `failed` の `invalid`。作っている途中で `close` すると、代役に `stop` が届き、待っている `topView` は `failed` の `aborted`、`closed` が届く。代役が `failed` を返すと `topViewFailed` の `failed` が届き、答えは `files: null`。
  - main(`reader-client.test.ts`): `topView` が答えの `files` を返し、`signal` を止めると aborted で落ち、`topViewFailed` を `log.warn` に出す。
  - main(`bundle-session.test.ts`): 要約の `topView: true` のデータセットで `gridmapPath` が `GRIDMAP_PATH`、`probe` の PNG・YAML の大きさが控えのバイト列の長さ、`fetchTo` が同じバイト列を返し、読み取りプロセスへは 1 度だけ頼む。答えが `null` なら `probe` が `IvionError('notFound')`。`topView: false` で `gridmap: null` なら今のまま `gridmapPath` が `null`。閉じた後の `probe` は今のまま断る。
- [ ] **Step 2: 流して落ちるのを見る。** `npx vitest run test/main/bundle` が `topView` の無いことで落ちる。
- [ ] **Step 3: 作る。** 要約に印を足し、`opened` を送って解凍を始めた後に `TopViewQueue` を作って `start()` する(印のある位置が無ければ作らない)。`prepare` は `cloud.ready` を待ち、要約の `cloud.metadata` と作業フォルダの hierarchy・octree のパス(`workFileName`)と、core のデータセットの全パノラマの `topViewFloorZ` で `TopViewWorkerData` を作る(床の高さが `null` なら `null`)。`#close` で `shutdown`。`BundleSession` は位置ごとの `Promise` を控える。
- [ ] **Step 4: 試験を流して通るのを見る。** 確かめのコマンドを通す。手順 3・4a〜4e の読み取りプロセスと main の試験(`bundle-reader`・`reader-client`・`bundle-session`・`backend-bundle`・`overlap-host`)を、書き直した ID のほかは直さずに通す(要約の型に `topView` を足す試験の固定データは、断言を変えずに足すだけ)。
- [ ] **Step 5: §76.2 と試験の一覧を書き、コミット。**

```bash
git add packages/app/src/main/bundle/reader/top-view-queue.ts packages/app/src/main/bundle/reader-protocol.ts packages/app/src/main/bundle/reader/bundle-reader.ts packages/app/src/main/bundle/reader-client.ts packages/app/src/main/bundle/bundle-session.ts packages/app/test/main/bundle/top-view-queue.test.ts packages/app/test/main/bundle/bundle-reader.test.ts packages/app/test/main/bundle/reader-client.test.ts packages/app/test/main/bundle/bundle-session.test.ts docs/features/site-vantage/detailed-design/top-view.md docs/features/site-vantage/detailed-design/bundle-source.md docs/features/site-vantage/test-unit/top-view.yml
# 要約の型で固定データを足した試験ファイルがあれば名指しで add する
git commit -m "feat(site-vantage): 開いた後に上面図を順に作り、占有地図の口で返す(統合の手順 4f)"
```

### Task 3: E2E for top views

**Files:**
- Create: `e2e/top-view.spec.ts`
- Modify: `e2e/nvd.spec.ts`(FT-5079 の地図の所。`noMap` → 上面図が描かれる)
- Docs: `detailed-design/top-view.md` §76.3、`detailed-design/nvd.md` §75.3 の FT-5079 の地図の一文

**Interfaces:**
- Consumes: Task 2 の作り(レンダラの試験の口 `floorMap()` の `FloorMapProbe` で見る)。

- [ ] **Step 1: E2E を書く。** 地図は `expect.poll` で待つ(上面図は解凍の後にできる)。
  - FT-5084: 占有地図の無い見本の NVD を開くと、地図のペインが `ready` で `reason: null`、`drawn.maps` が 1、パノラマの印が `MAP_PANOS.length` 描かれ、印が地図の画像の範囲の中にある。地図を `shot` で残す。
  - FT-5085: 占有地図のある見本の NVD(`{ gridmap: true }`)の地図は今のまま占有地図(地図の置き方の解像度が見本の `map.2cm.yaml` のもの)。上面図と同時に出ない(`drawn.maps` が 1)。
  - FT-5086: 占有地図を外した見本の bundle(`makeSampleBundle({ omit })` で `map-room/maps/` の 2 つを外す)。カラーの地図のある 1F では上面図が描かれず(カラーの地図だけ)、カラーの地図も外すと上面図が描かれる。
  - FT-5087: 地図を待っている間(開いた直後)に bundle を閉じ、別の見本を開くと、例外なく次の地図が出て、前の上面図が混じらない(読み取りプロセスの記録に打ち切りの誤りが無い)。
  - FT-5079 を書き直す: 地図のペインの断言を `reason: null`・`drawn.maps === 1` にし、テストの名前の「地図のペインは noMap(階 0)」を「地図のペインは上面図(階 0)」に替える。ほかの断言はそのまま。
- [ ] **Step 2: ビルドして流す。** `node scripts/build.ts --production --test-hooks` の後、`xvfb-run -a npx playwright test e2e/top-view.spec.ts e2e/nvd.spec.ts` を 2 回通す。崩れたら、Task 2 の作り(レンダラ以外)を直して単体試験を足す。
- [ ] **Step 3: 守りの E2E を流す。** `xvfb-run -a npx playwright test e2e/bundle-open.spec.ts e2e/mask.spec.ts e2e/overlap.spec.ts e2e/pano-map.spec.ts e2e/cloud-settings.spec.ts` が通る(IVION と占有地図のある bundle の地図の見え方は変わらない)。
- [ ] **Step 4: §76.3 を書き、コミット。**

```bash
git add packages/app/e2e/top-view.spec.ts packages/app/e2e/nvd.spec.ts docs/features/site-vantage/detailed-design/top-view.md docs/features/site-vantage/detailed-design/nvd.md
# Step 2 で直した部品と試験があれば名指しで add し、test-unit/top-view.yml も add する
git commit -m "test(site-vantage): 上面図の E2E を足し、NVD の地図の断言を上面図に替える(統合の手順 4f)"
```

### Task 4: Design documents, requirements and plan updates

**Files:**
- Create: `docs/features/site-vantage/functional-design/top-view.md`、`requirements/top-view.md`、`test-functional/top-view.yml`
- Modify: 索引(`functional-design.md`・`requirements.md`・`test-functional.yml` の `meta.parts`)、`requirements/nvd.md`(REQ-1242 の「占有地図があれば出す」に「無ければ上面図(§3.82)」を足す)、`test-functional/nvd.yml`(FT-5079 の名前と期待)、`INDEX.md`(`python3 /home/dev/.claude/plugins/cache/rvc-dev-model/rvc-dev-model/0.2.56/scripts/build_doc_index.py docs/features/site-vantage` で作り直す。手で書かない)、`docs/integration-step4-design.md`(状態の行と §10 に「段 4f」の行)、`docs/integration-plan.md`(§3・§4.15・§6)、この計画書の最後(「設計との対応」の番号)

**Interfaces:**
- Consumes: Task 1〜3 の全部。

- [ ] **Step 1: 要件と機能設計を書く。** 要件 §3.82(REQ-1245 占有地図の無いデータセットに上面図を出す(作る条件・値・白黒・墨の濃さは SiteVantage の描き方)・REQ-1246 作るのは開いた後に 1 つずつ、地図は全部を読み終えてから出る、閉じると止める・REQ-1247 失敗は地図なしで知らせない、IVION と占有地図のあるデータセットは変えない)、§5.82(AC-1881〜。FT-5084〜に対応)、§6.82(色の上面図・ファイルへの保存・1 枚ずつ足して出すのはしない)。機能設計 §76(画面・作る条件・作る順・出し方・守り。試験の表に FT-5084〜)。
- [ ] **Step 2: 試験の一覧を書く。** `test-functional/top-view.yml`(頭のコメントは `test-functional/nvd.yml` に倣う)。`test-unit/top-view.yml` の番号を Task 1〜3 で振った通りに揃え、移した元の bundle-editor の番号を書く。
- [ ] **Step 3: 設計と計画書を書き替える。** 設計の §10 に「段 4f」の行を足す: 画素の RGB を黒にした(SiteVantage の墨の式のため)、`spacing` を `cloudSpacing` にまとめた、要求 `topView` を 1 往復にした(`probe` が大きさを知るため)、記録の `topViewFailed`、Task 3 の Step 2 で直した所(あれば)。`integration-plan.md` は §3 の手順 4 の行を「4a〜4f は済み」にし、§4.15(段 4f の記録とタスクごとのコミット、E2E の件数、スペースクリアの E2E を main と比べた結果)を足し、§6 の「次」を手順 5(bundle-editor のアプリを消し、設計書を 1 つにまとめる)へ替える。この計画書の「設計との対応」の単体試験の番号を埋める。
- [ ] **Step 4: 索引を作り直し、確かめのコマンドを通し、コミット。**

```bash
git add docs/features/site-vantage/functional-design/top-view.md docs/features/site-vantage/requirements/top-view.md docs/features/site-vantage/test-functional/top-view.yml docs/features/site-vantage/functional-design.md docs/features/site-vantage/requirements.md docs/features/site-vantage/test-functional.yml docs/features/site-vantage/requirements/nvd.md docs/features/site-vantage/test-functional/nvd.yml docs/features/site-vantage/test-unit/top-view.yml docs/features/site-vantage/INDEX.md docs/integration-step4-design.md docs/integration-plan.md docs/integration-step4f-plan.md
git commit -m "docs: 段 4f の要件・機能設計 §76・設計の §10・計画書の §3/§4/§6 と「設計との対応」を書く(統合の手順 4f)"
```

## 設計との対応

単体試験の番号は Task 4 で埋めた(`docs/features/site-vantage/test-unit/top-view.yml`)。

| 設計 §5.14 の段落 | タスク | 単体試験 | 機能試験 |
|---|---|---|---|
| 決めの元: 値は bundle-editor のまま、sharp を読まない、ファイルに残さない | 1 | 段の選択・床の高さ・高さの範囲・解像度・濃さ・PNG(bundle-editor から移す): UT-9809〜UT-9816・UT-9818〜UT-9824・UT-9828。sharp を読まない: UT-9817・UT-9834 | FT-5084 |
| 決めの元: 作る条件(占有地図なし・点群・パノラマ)、階で決めない | 2 | 要約の `topView`: UT-9839。床の高さはデータセット座標: UT-9844 | FT-5084・FT-5086 |
| 作る所: worker、開いたら 1 つずつ、閉じるまで持つ | 1・2 | host の起こす・止める: UT-9829〜UT-9832、束ねた実物の worker: UT-9833、配布物: UT-9835。列の順: UT-9836、`get` の控え: UT-9837・UT-9840 | FT-5087 |
| 地図は全部を読み終えてから出る | 2・3 | `BundleSession` の `probe` が控えを待つ: UT-9848(待ちそのものはこの単体試験と、FT-5084 の `expect.poll` で一緒に見る。FT-5084 だけでは待ちを確かめない) | FT-5084(`expect.poll`) |
| 出し方: 占有地図の道、黒の不透明度、SiteVantage の墨 | 1・2 | 画素の RGB: UT-9814・UT-9825、`gridmapInk`: UT-9826、`topViewYaml`: UT-9827。占有地図の口: UT-9846・UT-9848 | FT-5084 |
| 色の上面図は持ち込まない | 1 | (色の試験 UT-2067〜UT-2071 を移さない。色の無いこと: UT-9819・UT-9823) | — |
| 失敗は地図なし、記録だけ | 1・2 | `empty`: UT-9821、`failed`: UT-9820・UT-9830、`cloud` と `topViewFailed`: UT-9837・UT-9843・UT-9847、`null` は `notFound`: UT-9849 | — |
| 守り: IVION と占有地図のあるデータセットを変えない、読みを待たせすぎない、閉じると止める | 2・3 | 占有地図のある NVD は作らない: UT-9839。作っている間の `read`: UT-9840。close の `stop`: UT-9838・UT-9842、並べて止める: UT-9845 | FT-5085・FT-5086・FT-5087、`bundle-open`・`mask`・`overlap`・`pano-map` の E2E |
