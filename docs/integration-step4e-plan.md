# 統合の手順 4 の段 4e: NVD を開く・編集する・書き出す — 実装の計画

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** SiteVantage の「bundle を開く」で NVD(`.nvd`。IVION Processing が出すデータセット 1 つ分の zip)を開き、階 0 のサイトとして見せ、マスクの区画・2D のマスク・プレビュー・数え上げ・重なりの整理を bundle と同じに使い、入力と同じ形の `<名前>_masked.nvd` へ書き出せるようにする。

**Architecture:** core は既に NVD を読み書きできる(`Bundle.kind === 'nvd'`、サイトの変換は恒等、階・地図は空)。SiteVantage は読み取りプロセスの 1 か所の断りを外し、要約(`BundleSummary`)に `kind` を足す。main は `kind` を開いている bundle(`MaskBundle`)に持ち、書き出しの保存のダイアログの絞り込みと既定の名前を替え、`exportPick` の答え(`MaskExportTarget`)でレンダラへ渡す。レンダラは書き出しの結果の行の「この NVD を開く」と注記を `kind` で出し分ける。階・地図の無いサイトは、今の偽の IVION の口(`site_model`・`tiled_maps` の空の行)とレンダラの「階の無いサイト」の扱いで見せる(E2E で確かめ、崩れた所だけ直す)。

**Tech Stack:** Electron(main・preload・レンダラ・utilityProcess)、Angular(signal)、vitest、Playwright、fflate(見本の zip)。core と CLI は書き換えない。

**Spec:** [integration-step4-design.md](integration-step4-design.md) §5.13(4e の作り。2026-12-01 に足した)と §2.3、§7 の 4e の行、§9 の 1・20・21。4a〜4d の作りは同 §10 と、SiteVantage の詳細設計 §72(`docs/features/site-vantage/detailed-design/bundle-source.md`。読み取りプロセス §72.3、開けない理由 §72.7.5)・§73.8・§73.9(`detailed-design/mask*.md`。書き出し)・§74(`detailed-design/overlap.md`)。

参考にする元(bundle-editor のアプリ。触らない): `packages/bundle-editor-app/src/main/dialogs.ts`(13 行・57 行の絞り込み)、`src/renderer/edit/export-form.ts` の `defaultOutputPath`、`src/renderer/app/status-panel.ts` の `nvdNote`・`openExportedKey`、`src/renderer/i18n/ja.json` の `export.openExportedNvd`・`export.nvdNote`。決まりの正は bundle-editor の機能設計 `docs/features/bundle-editor/functional-design/22-nvd.md`(§2.34)・詳細設計 `detailed-design/33-nvd.md`(§4.75)。core の NVD の作り方の見本は `packages/core/test/nvd.test.ts` と `test/synth/bundle.ts` の `makeNvd`。

## Global Constraints

4a〜4d の「全体の決まり」([integration-step4d-plan.md](integration-step4d-plan.md))は、番号と重なりの整理だけの行を除いてそのまま効く。要る所だけ写す。

- `packages/app` は独立した導入のまま(直下の npm の workspace に入れない)。core は相対パスで読む。core から値で読む入口は `shared/be-core.ts`・`main/bundle/reader/be-read.ts`・`be-project.ts` の 3 つだけ。**`packages/core` と `packages/cli` のソースは変えない。**
- **`packages/bundle-editor-app` は触らない。**
- IVION のサイトを開く動きを変えない。bundle を開く動きも、NVD の出し分け(開くダイアログの絞り込み・書き出しの絞り込みと既定の名前・結果の行の文言と注記)のほかは変えない。
- マスクの区画・プレビュー・書き出し・重なりの整理・スペースクリアの動きと試験の ID を変えない。NVD を断る試験(UT-9275・UT-9309 の NVD の所)と、署名を変えた所の試験(UT-9490 ほか)だけを書き直し、書き直した ID を報告に全部挙げる。
- レンダラからファイルのパスを受け取らず、レンダラへパスを渡さない。`kind` は `'bundle' | 'nvd'` の値だけを渡す。
- `sharp` を Electron のプロセスに読み込まない(設計 §2.4)。
- 決まりと値は bundle-editor のまま(設計 §5.13): 既定の名前 `<名前>_masked.nvd`(元の名前の最後の拡張子を外す。拡張子ではなく中身の種類で決める)、プロジェクトのファイル `<名前>.mask.json`・重なりのキャッシュ `<名前>.overlap.bin`(core の `defaultProjectPath` が決める)、注記の文言。
- コードのコメントと設計書は日本語。コメントは設計書の節番号を指す。4e の詳細設計は **§75**(新しいファイル `docs/features/site-vantage/detailed-design/nvd.md`)、機能設計は §75(`functional-design/nvd.md`)、要件は §3.81・§5.81・§6.81(`requirements/nvd.md`。`requirements/overlap.md` の頭のコメントと節の並びに合わせる)。
- 単体試験の番号は **UT-9795 から**、E2E は **FT-5079 から**、要件は **REQ-1242・AC-1876 から**。足した単体試験は `docs/features/site-vantage/test-unit/nvd.yml`(新規。`test-unit.yml` の `meta.parts` に足す)、E2E は `test-functional/nvd.yml`(新規。`test-functional.yml` の `meta.parts` に足す)に載せる。タスクの始めの番号は controller が渡す。
- 文言の鍵は、書き出しは `mask.export.` の下、開く理由は `bundle.errors.` の下(`ja.json` と `en.json` の両方)。
- タスクごとに、型検査・単体試験・ビルドを通してからコミットする。コミットのメッセージは日本語で `feat(site-vantage): …(統合の手順 4e)` の形(試験は `test(site-vantage)`、文書は `docs:`)。末尾に `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` を付ける。
- 作業ツリーは別のセッションと共有。ブランチを替えない。`git add -A`・`git stash`・`git clean` を使わず、自分が変えたファイルを名指しで add する。`packages/app/inference/`・`docs/idea-*.md`・`.claude/`・`temp/` に触らない(`temp/rvc.main/` は読むだけ)。E2E・配布物の組み立ては、依頼書が言うときだけ流す。

確かめのコマンド:

```bash
cd /workspace/packages/app && npm run typecheck && npx vitest run && npm run build
```

既に揺らぐと分かっている試験(直さない。落ちたら流し直す): `ivion-client.test.ts` の UT-18 b・c、`plate-csv.test.ts` の「書き込み・rename・open の失敗」、`pin-job.test.ts` の UT-477、`auth-flow` の UT-41、`tiled-service` の UT-2477 d、`model3d-backend` の UT-1311 b、UT-9293、`backend-bundle` の時間の試験、`mesh-pano.test.ts` の UT-2046 b(段 4e のタスク 2 で見つけた。単独で流すと通る)。

スペースクリアの E2E で既に落ちているもの(直さない。main と比べて同じ所・同じ値で落ちることを見る): FT-4414・FT-4415・FT-4417〜FT-4420・FT-4423、揺らぐ FT-4447、参考の `hide-volume-3.spec.ts:520`(段 4e の時点で 511 行)。揺らぐ FT-4445(`hide-volume-4.spec.ts`。段 4e のタスク 3 で main でも同じ誤りで落ちることを見た。integration-plan §4.14)。重い通しの中でだけ揺らぐ FT-4845(`hide-volume-grips.spec.ts:116`。段 4e の最後の確かめで main・ブランチとも単独で通ることを見た。integration-plan §4.14)。

## Review Focus

設計が名指ししていないが、使う人が当たりそうな所。各行の試験は、持ち主のタスクに入れてある。

1. **階も地図も無いサイト。** 占有地図の無い NVD で、地図のペインが「地図がありません」(`noMap`)を出し、階の選び・クロップの階・ドールハウス・パノラマの印が例外なく動く。占有地図のある NVD では地図を出す。→ Task 1(偽の IVION の口の空の行)、Task 3(E2E FT-5079・FT-5080)。
2. **中身が NVD で拡張子が `.zip`・`.bundle`。** 開け、書き出しの既定の名前と絞り込みは中身の種類で `<名前>_masked.nvd`(`site.zip` → `site_masked.nvd`)。→ Task 1(`.zip` の名前で開く)、Task 2(既定の名前)。
3. **bundle-editor で作ったプロジェクトのファイル・書き出した NVD を開き直す。** serial が `dataset_uuid` の `<名前>.mask.json` を読める。書き出した NVD を「この NVD を開く」で開ける。→ Task 1(`projectLoad`)、Task 3(FT-5083)。
4. **bundle と NVD を続けて開く。** 前の入力の種類が、次の書き出しの既定の名前・絞り込み・結果の行の文言に残らない。→ Task 2(`MaskBackend` と `MaskService`)。
5. **大きな NVD の空きと進み具合。** 空きが足りなければ bundle と同じ `noSpace`(必要・空きの GB)で断り、解凍の進み具合を送る。→ Task 1。

## 計画で決めた値

| 項目 | 値 | なぜ |
|---|---|---|
| 種類の型 | `type BundleKind = 'bundle' \| 'nvd'` を `src/shared/mask-api.ts` に置く(core の `BundleKind` と同じ値。レンダラも読む) | レンダラは core を読めない。`MaskExportTarget` と同じ所に置く |
| 要約 | `BundleSummary.kind: BundleKind`(`bundle.kind` をそのまま) | 設計 §5.13 |
| 断りを外す | `bundle-reader.ts` の `bundle.kind === 'nvd'` の行を消す。`ReaderErrorKind` から `unsupported` を消し、`readerFailure` の `case 'unsupported'` を消す。`BUNDLE_ERROR_KINDS` を `['noSpace', 'invalid', 'notFound']` にし、`bundle.errors.unsupported` を `ja.json`・`en.json` から消す | 使わなくなる(設計 §5.13)。ほかの口が投げる `IvionError('unsupported')` は今までどおり `errors.unsupported` に落ちる |
| 開くダイアログ | `bundle-store.ts` に `BUNDLE_OPEN_FILTERS = [{ name: 'bundle / NVD', extensions: ['bundle', 'zip', 'nvd'] }] as const`。`main.ts` の `pickBundle` がこれを使う | 設計 §9 の 20。入口の名前・別の入口は作らない。main.ts の中の値は試験できないので出す |
| 開いている bundle | `MaskBundle.kind: BundleKind`(`ipc.ts` の `#openBundle` が `summary.kind` から置く) | main の書き出しが使う |
| 書き出しのダイアログ | `maskOutputDialog(defaultPath, platform, kind)`。`bundle` は今のまま `{ name: 'bundle', extensions: ['bundle'] }`、`nvd` は `{ name: 'NVD', extensions: ['nvd'] }`。`MaskBackendDeps.pickSave(defaultPath, kind)` | bundle-editor の `dialogs.ts` 57 行と同じ |
| 既定の名前 | `exportPick` が `join(dirname(path), `${basename(path, extname(path))}_masked.${kind === 'nvd' ? 'nvd' : 'bundle'}`)` | 設計 §9 の 21。拡張子でなく中身の種類で決める(bundle-editor の `defaultOutputPath` と同じ) |
| レンダラへ種類を渡す | `MaskExportTarget.kind: BundleKind`(`exportPick` の答えに足す)。`SiteOpened` には足さない | 種類を使うのは書き出しの結果の行だけ。IVION と共通の型を広げない(設計 §10 に書く) |
| 注記の出し方 | 結果の状態 `done` の種類が `nvd` のとき注記を出す(`data-testid="mask-export-nvd-note"`)。`NVD_TOP_IMAGES_COPIED` を書き出しの出来事から拾わない | core は注記をレポートにだけ載せ `--progress-json` の `warning` に出さない(`pipeline.ts` 334 行)。NVD の書き出しで必ず載るので種類で決めるのと同じ(bundle-editor の `nvdNote` と同じ。設計 §10 に書く) |
| レンダラの状態 | `MaskExportState` の `done` に `format: BundleKind`。`exportRun` が `exportPick` の `target.kind` を覚え、`done` を作るときに入れる。`exportRun` の始めと bundle が替わったときに忘れる | 前の入力の種類を残さない |
| 文言 | `mask.export.openNvd`「この NVD を開く」/ "Open this NVD"、`mask.export.openFailedNvd`「書き出した NVD を開けませんでした」/ "Could not open the exported NVD"、`mask.export.nvdNote`「qualitymap.png などの上面の図は元のまま写しました。切り取った物の形が残っていることがあります」/ "Top-view images such as qualitymap.png were copied unchanged. Shapes of removed objects may remain in them." | 注記は bundle-editor の `export.nvdNote` のまま |
| 上書きの確かめの文言 | 変えない(「同じ名前の bundle があります」のまま。確かめはパスも出す) | 設計 §5.13 が替えると言うのは開くボタンの文言だけ |
| 階・地図 | 足さない。`site_model`・`tiled_maps` は今の `bundle-rows.ts` が要約の空の列から作る `[]` のまま。占有地図は要約の `gridmap` のまま(あれば出す) | 設計 §5.13。上面図は 4f |
| E2E の見本 | `e2e/fake-ivion/sample-bundle.ts` に `makeSampleNvd(opts: { readonly gridmap?: boolean } = {}): Promise<SampleBundle>`。パノラマの段は `'doubling'`(書き出しが通る形)。フォルダは `SAMPLE_NVD_FOLDER = `${SAMPLE_NVD_UUID}=map-room``(`SAMPLE_NVD_UUID = 'sv-nvd-0001'`)、`dataset.json` は `{ dataset: { dataset_id: 'map-room', dataset_uuid: SAMPLE_NVD_UUID, name: SAMPLE_NVD_NAME }, artifacts: { panorama_format: 'equirectangular' } }`(`SAMPLE_NVD_NAME = '見本の NVD'`)。中身は今の見本の 1 つ目のデータセットと同じ点群・`.nvr`・`info.list`・`info/*-info.json`。入れないもの: `bundle_*`、`alignment.json`、`panorama_visibility.json`、`maps/`(`gridmap: true` のときだけ `maps/map.2cm.png`・`.yaml` を入れる)。戻りの `serial` は `SAMPLE_NVD_UUID`、`datasetFolder` は `SAMPLE_NVD_FOLDER` | 実物の NVD の形(設計 §5.13 の「決めの元」)。サイトの変換は恒等になるので、位置はデータセット座標のまま(見本の中で点群とパノラマの位置は揃っている) |
| 古い見本の口 | `makeSampleBundle` の `nvd` を消す(使う所は UT-9275・UT-9309 と `sample-bundle.test.ts` だけで、どれも `makeSampleNvd` へ替える) | NVD の形でない(フォルダ名・`alignment.json` が残る)見本を残さない |
| E2E の起こし方 | `e2e/support/mask.ts` の `MaskBundleOptions` に `nvd?: { readonly gridmap?: boolean }`。真なら `makeSampleNvd` を `fileName: 'sample-site.nvd'` で書き、出力の既定を `out/masked.nvd` にする。マスクを開かない E2E は `launchWithBundle({ content, fileName })` をそのまま使う | 今の起こし方に 1 つ足すだけ |

## ファイルの構成

新しいファイル:

| ファイル | 持つもの | タスク |
|---|---|---|
| `packages/app/e2e/nvd.spec.ts` | FT-5079〜 | 3 |
| `docs/features/site-vantage/detailed-design/nvd.md` | §75(§75.1 開く、§75.2 書き出し、§75.3 見本と試験) | 1・2・3 |
| `docs/features/site-vantage/test-unit/nvd.yml` | UT-9795〜 | 1・2・3 |
| `docs/features/site-vantage/functional-design/nvd.md`・`requirements/nvd.md`・`test-functional/nvd.yml` | §75・§3.81/§5.81/§6.81・FT-5079〜 | 4 |

変えるファイル(主なもの、`packages/app/` の下): `src/main/bundle/reader/bundle-reader.ts`、`src/main/bundle/reader-protocol.ts`・`reader-client.ts`・`bundle-store.ts`、`src/main/ipc.ts`・`main.ts`、`src/main/mask/mask-backend.ts`、`src/shared/mask-api.ts`、`src/renderer/services/bundle-entry.ts`・`mask.service.ts`、`src/renderer/app/mask-panel.ts`、`src/renderer/i18n/ja.json`・`en.json`、`e2e/fake-ivion/sample-bundle.ts`、`e2e/support/mask.ts`。

## タスク

### Task 1: Open NVD in the reader and main, sample NVD

**Files:**
- Modify: `src/main/bundle/reader/bundle-reader.ts:227`、`src/main/bundle/reader-protocol.ts:66-83`、`src/main/bundle/reader-client.ts:26-42`、`src/main/bundle/bundle-store.ts`、`src/main/main.ts:430-433`、`src/shared/mask-api.ts`(`BundleKind`)、`src/renderer/services/bundle-entry.ts:57`、`src/renderer/i18n/ja.json`・`en.json`(`bundle.errors.unsupported` を消す)、`e2e/fake-ivion/sample-bundle.ts`
- Test: `test/main/bundle/bundle-reader.test.ts`(UT-9275 を書き直し、足す)、`test/main/bundle/backend-bundle.test.ts`(UT-9309 の NVD の所を外し、足す)、`test/main/bundle/sample-bundle.test.ts`、`test/main/bundle/bundle-store.test.ts`、`test/main/bundle/reader-client.test.ts`、`test/renderer/services/bundle-entry.test.ts`
- Docs: `detailed-design/nvd.md` §75.1(開く: 断りを外す・要約の `kind`・開くダイアログ・階 0 の見せ方・空きの確かめ)、`detailed-design.md` の索引、`test-unit/nvd.yml`、`test-unit.yml` の `meta.parts`、`test-unit/bundle-source.yml` の UT-9275・UT-9309 と見本の行(30〜31 行)、`detailed-design/bundle-source.md` の 117 行・346 行(表の `unsupported` の行)・402 行(`nvd: true` → `makeSampleNvd`)

**Interfaces:**
- Produces:
  - `shared/mask-api.ts`: `export type BundleKind = 'bundle' | 'nvd'`
  - `reader-protocol.ts`: `BundleSummary.kind: BundleKind`、`ReaderErrorKind = 'notFound' | 'invalid' | 'noSpace' | 'aborted' | 'denied' | 'internal'`
  - `bundle-store.ts`: `BUNDLE_OPEN_FILTERS: readonly { readonly name: string; readonly extensions: readonly string[] }[]`
  - `sample-bundle.ts`: `makeSampleNvd(opts?: { readonly gridmap?: boolean }): Promise<SampleBundle>`、`SAMPLE_NVD_UUID`、`SAMPLE_NVD_FOLDER`、`SAMPLE_NVD_NAME`(`makeSampleBundle` の `nvd` は消す)

- [ ] **Step 1: 失敗する試験を書く。**
  - 見本: `makeSampleNvd()` を core の `Bundle.open` で開くと `kind` が `'nvd'`、`site.serial` が `SAMPLE_NVD_UUID`、`site.name` が `SAMPLE_NVD_NAME`、データセット 1 つ(`folder` が `SAMPLE_NVD_FOLDER`)でパノラマ 3 枚・点群あり、警告 0 件。エントリに `bundle_` で始まるもの・`alignment.json`・`panorama_visibility.json`・`maps/` が無い。`{ gridmap: true }` は `${SAMPLE_NVD_FOLDER}/maps/map.2cm.png` を持つ。
  - 読み取りプロセス(UT-9275 を「NVD は opened」に書き直す): `opened` の要約が `kind: 'nvd'`・`serial: SAMPLE_NVD_UUID`・`floors: []`・`tiledMaps: []`・`warnings: []`、データセット 1 つで `siteTransform` が恒等(`r11 = r22 = r33 = 1`、`tx = ty = tz = 0`)・`gridmap: null`・`panoramas.length === 3`。その後に点群の解凍の `extract` が `done` まで届く。`{ gridmap: true }` なら `gridmap` が null でない。見本の bundle の要約は `kind: 'bundle'`(新しい UT)。中身が NVD のファイルを `site.zip` の名前で開いても `kind: 'nvd'`。
  - 空き: 作業フォルダの空きが足りないとき、NVD も `failed` で `{ kind: 'noSpace', needBytes, freeBytes }`(`bundle-reader.test.ts` の UT-9274 と同じ作りで、見本を NVD に替える)。
  - プロジェクト: `site.nvd` を開いて `projectLoad` すると `path` が同じフォルダの `site.mask.json` で `kind: 'none'`。隣に bundle-editor の形(`version: 3`、`source: { fileName: 'site.nvd', size, serial: SAMPLE_NVD_UUID }`、区画 1 つ)を置くと `ready` で区画 1 つ。
  - main(`backend-bundle.test.ts`): `site.nvd` の行を足して開くと、行の名前が `site`、`siteOpen` の `datasets` が 1 つ、`capabilities` が `BUNDLE_CAPABILITIES`、`recordKey` が `bundleRecordKey(SAMPLE_NVD_UUID)`。ビューアの口で `site_model` を引くと `floors` が `[]`、`tiled_maps` の本文が `[]`。UT-9309 から NVD の 3 行を消す(zip でないファイルと無いファイルはそのまま)。
  - 開く理由: `BUNDLE_ERROR_KINDS` が `['noSpace', 'invalid', 'notFound']`。`ja.json`・`en.json` に `bundle.errors.unsupported` が無い。`readerFailure({ kind: 'internal' })` は今までどおり `invalid`。
  - ダイアログ: `BUNDLE_OPEN_FILTERS` の拡張子が `['bundle', 'zip', 'nvd']`。
- [ ] **Step 2: 流して落ちるのを見る。** `npx vitest run test/main/bundle test/renderer/services/bundle-entry.test.ts` が、NVD の `unsupported`・`kind` の無い要約・`makeSampleNvd` が無いことで落ちる。
- [ ] **Step 3: 作る。** 断りの行を消し、要約に `kind` を足す。`ReaderErrorKind`・`readerFailure`・`BUNDLE_ERROR_KINDS`・文言から `unsupported` を外す(`reader-protocol.ts` 77 行のコメントの「NVD を断るとき」も消す)。`main.ts` の `pickBundle` を `BUNDLE_OPEN_FILTERS` で書く。見本は `makeSampleBundle` の中のファイルの組み立てを内部の関数に分け、`makeSampleNvd` は 1 つ目のデータセットの点群・パノラマを `SAMPLE_NVD_FOLDER` の下に置き直す。
- [ ] **Step 4: 試験を流して通るのを見る。** 確かめのコマンドを通す。手順 3・4a〜4d の読み取りプロセスと main の試験(`bundle-reader`・`reader-client`・`backend-bundle`・`project-ops`・`overlap-host`)を、書き直した ID のほかは直さずに通す。
- [ ] **Step 5: §75.1 と試験の一覧を書き、コミット。**

```bash
git add packages/app/src/main/bundle/reader/bundle-reader.ts packages/app/src/main/bundle/reader-protocol.ts packages/app/src/main/bundle/reader-client.ts packages/app/src/main/bundle/bundle-store.ts packages/app/src/main/main.ts packages/app/src/shared/mask-api.ts packages/app/src/renderer/services/bundle-entry.ts packages/app/src/renderer/i18n/ja.json packages/app/src/renderer/i18n/en.json packages/app/e2e/fake-ivion/sample-bundle.ts packages/app/test/main/bundle/bundle-reader.test.ts packages/app/test/main/bundle/backend-bundle.test.ts packages/app/test/main/bundle/sample-bundle.test.ts packages/app/test/main/bundle/bundle-store.test.ts packages/app/test/main/bundle/reader-client.test.ts packages/app/test/renderer/services/bundle-entry.test.ts docs/features/site-vantage/detailed-design/nvd.md docs/features/site-vantage/detailed-design.md docs/features/site-vantage/detailed-design/bundle-source.md docs/features/site-vantage/test-unit/nvd.yml docs/features/site-vantage/test-unit/bundle-source.yml docs/features/site-vantage/test-unit.yml
git commit -m "feat(site-vantage): 読み取りプロセスで NVD を開き、要約に種類を足す(統合の手順 4e)"
```

### Task 2: Export by input kind (dialog, default name, result row)

**Files:**
- Modify: `src/shared/mask-api.ts:25-30`(`MaskExportTarget.kind`)、`src/main/mask/mask-backend.ts`(`MaskBundle.kind`・`maskOutputDialog`・`pickSave`・`exportPick`)、`src/main/ipc.ts:991`、`src/main/main.ts:459-476`、`src/renderer/services/mask.service.ts`(`MaskExportState`・`exportRun`)、`src/renderer/app/mask-panel.ts:131-155`、`src/renderer/i18n/ja.json`・`en.json`
- Test: `test/main/mask/mask-backend.test.ts`(UT-9490 を 3 つ目の引数で書き直し、足す)、`test/main/bundle/backend-bundle.test.ts`、`test/renderer/services/mask.service.test.ts`、`test/renderer/app/mask-panel.test.ts`
- Docs: §75.2(書き出し: 絞り込みと既定の名前・種類の渡し方・結果の行の文言と注記・注記を種類で決める理由)

**Interfaces:**
- Consumes: Task 1 の `BundleKind`、`BundleSummary.kind`。
- Produces:
  - `MaskBundle.kind: BundleKind`、`maskOutputDialog(defaultPath: string, platform: NodeJS.Platform, kind: BundleKind): { options: SaveDialogOptions; confirmed: boolean }`、`MaskBackendDeps.pickSave(defaultPath: string, kind: BundleKind): Promise<PickedOutput | null>`
  - `MaskExportTarget.kind: BundleKind`
  - `MaskExportState` の `done`: `{ kind: 'done'; outputName: string; elapsedMs: number; warnings: readonly string[]; format: BundleKind }`

- [ ] **Step 1: 失敗する試験を書く。**
  - `maskOutputDialog('/d/site_masked.nvd', 'win32', 'nvd')` の `filters` が `[{ name: 'NVD', extensions: ['nvd'] }]`、`'bundle'` は今のまま `[{ name: 'bundle', extensions: ['bundle'] }]`。Linux の `confirmed` の決まりは種類によらない(UT-9490 の今の期待を 3 つ目の引数 `'bundle'` で通す)。
  - `exportPick`: `kind: 'nvd'` の `/d/site.nvd` で `pickSave` が `('/d/site_masked.nvd', 'nvd')` で呼ばれ、答えに `kind: 'nvd'`。`kind: 'nvd'` の `/d/site.zip` も `/d/site_masked.nvd`。`kind: 'bundle'` の `/d/site.bundle` は今のまま `('/d/site_masked.bundle', 'bundle')` で `kind: 'bundle'`。NVD で選んだ後に `bundleClosed` → bundle を開いて `exportPick` すると `.bundle` と `'bundle'`。
  - main: `backend-bundle.test.ts` で NVD を開くと `maskBundle()?.kind` が `'nvd'`、見本の bundle では `'bundle'`。
  - サービス: `maskExportPick` が `kind: 'nvd'` を返した書き出しの `done` の状態が `format: 'nvd'`。続けて `kind: 'bundle'` で書き出すと `format: 'bundle'`。
  - 結果の行: `done` で `format: 'nvd'` なら `mask-export-open` の文が「この NVD を開く」、`mask-export-nvd-note` が注記の文で出る。開けなかったときの文が「書き出した NVD を開けませんでした」。`format: 'bundle'` なら「この bundle を開く」で注記が無い(今の文言)。`ja.json`・`en.json` に `mask.export.openNvd`・`openFailedNvd`・`nvdNote` がある。
- [ ] **Step 2: 流して落ちるのを見る。**
- [ ] **Step 3: 作る。** `ipc.ts` の `#maskBundle` に `kind: summary.kind`。`main.ts` の `pickMaskOutput(defaultPath, kind)` が `maskOutputDialog(defaultPath, platform, kind)` を使う(試験の口の環境変数のパスはそのまま返す)。注記は結果の行の `export-result-line` の下・ボタンの前に、`.export-warnings` と同じ色の段落で出す(新しい色・大きさを足さない)。
- [ ] **Step 4: 試験を流して通るのを見る。** 4a〜4c の書き出しの試験(`mask-backend`・`export-host`・`mask.service`・`mask-panel`)を、署名を替えた所のほかは直さずに通す。
- [ ] **Step 5: §75.2 と試験の一覧を書き、コミット。**

```bash
git add packages/app/src/shared/mask-api.ts packages/app/src/main/mask/mask-backend.ts packages/app/src/main/ipc.ts packages/app/src/main/main.ts packages/app/src/renderer/services/mask.service.ts packages/app/src/renderer/app/mask-panel.ts packages/app/src/renderer/i18n/ja.json packages/app/src/renderer/i18n/en.json packages/app/test/main/mask/mask-backend.test.ts packages/app/test/main/bundle/backend-bundle.test.ts docs/features/site-vantage/detailed-design/nvd.md docs/features/site-vantage/test-unit/nvd.yml
git add packages/app/test/renderer/services/mask.service.test.ts packages/app/test/renderer/app/mask-panel.test.ts
git commit -m "feat(site-vantage): NVD の書き出しの既定の名前・絞り込みと、結果の行の文言と注記を種類で替える(統合の手順 4e)"
```

### Task 3: E2E on the sample NVD (and fixes for a site without floors)

**Files:**
- Create: `e2e/nvd.spec.ts`
- Modify: `e2e/support/mask.ts`(`MaskBundleOptions.nvd`)。階の無いサイトで崩れた所があれば、その部品と試験(下の Step 3)
- Docs: §75.3(見本 `makeSampleNvd` と E2E の判定)
- E2E を流す(この依頼書が言う): `e2e/nvd.spec.ts`、`e2e/bundle-open.spec.ts`、`e2e/mask*.spec.ts`、`e2e/overlap.spec.ts`、`e2e/pano-map.spec.ts`、スペースクリアの E2E(main と比べて変わらないこと)

**Interfaces:**
- Consumes: Task 1 の `makeSampleNvd`・`SAMPLE_NVD_*`、Task 2 の `mask-export-nvd-note` と文言。試験の口 `floorMap()`・`mask()`・`overlap()`・パノラマの口(`e2e/support/mask.ts` の `panoView`・`enterPano`)。
- Produces: `MaskBundleOptions.nvd?: { readonly gridmap?: boolean }`(真なら `makeSampleNvd` を `sample-site.nvd` で書き、出力の既定は `out/masked.nvd`)。

- [ ] **Step 1: E2E を書く(FT-5079 から)。**
  - FT-5079 開く: `sample-site.nvd` を「bundle を開く」で開くと、bundle の行の名前が `sample-site` で開け、開けない理由が出ない。データセットの行が 1 つ(`見本の NVD`)で点群が読み終わる。地図のペインを開くと(`pano-map.spec.ts` と同じ操作)`floorMap()` が `state: 'ready'`・`floors: 0`・`floor: null`・`reason: 'noMap'`。クロップの吹き出しを開いて閉じられ、`enterPano` でパノラマへ入れる。コンソールに `error` の行が無い。
  - FT-5080 占有地図のある NVD(`gridmap: true`): `floorMap()` の `reason` が null で、`drawn.maps` が 1、`drawn.panos` が 3 件。
  - FT-5081 編集: `launchMaskBundle(…, { nvd: {} })` で区画を 1 つ置いて保存すると、`sample-site.mask.json` ができ、`source.serial` が `SAMPLE_NVD_UUID`・`source.fileName` が `sample-site.nvd`。区画の行に「写る N 枚」(N ≥ 1)が出る(マスクのヘルパーが NVD で数える)。開き直すと行が残っている。
  - FT-5082 重なりの整理: 吹き出しに `cloud-overlap` が出て入、`overlap()` が `done`・100 %・`dropped === 0` になり、`sample-site.overlap.bin` を書かない。
  - FT-5083 書き出し: 区画を置いて保存し、`out/masked.nvd` へ書き出すと結果の行が「書き出しました: masked.nvd」、`mask-export-nvd-note` が注記の文で出る、`mask-export-open` の文が「この NVD を開く」。出力の zip(fflate の `unzipSync`)のエントリの最上位が `SAMPLE_NVD_FOLDER/` 1 つだけで `bundle_` で始まるものが無く、レポート(`masked.nvd` の隣)の区画が 1 つ。「この NVD を開く」を押すと `masked` の行が足されて開き、データセットの行が 1 つ出る。
- [ ] **Step 2: E2E を流す。** `nvd.spec.ts` を流す。
- [ ] **Step 3: 階の無いサイトで崩れた所を直す。** FT-5079・FT-5080 が落ちたら、落ちた所の部品を直し、その部品の単体試験に「階 0・地図 0」のケースを足す(UT の番号を続ける)。見る候補: `floor-map.service.ts` の `shownFloor`・`reason`・`#needGrid`、`app/floor-map.ts` の階の選びとパノラマの印、`crop-popover.ts` の `floorOptions`、`viewport.ts` のパノラマの印の `floors`、`dollhouse.service.ts` の `floorsState`。直すのは「階が無い・地図が無い」ときの分岐だけにし、階のあるサイトの動きを変えない。落ちなければ何も直さず、§75.3 に「直す所は無かった(FT-5079・FT-5080 が確かめ)」と書く。
- [ ] **Step 4: 残りの E2E を流す。** `bundle-open.spec.ts`・`mask*.spec.ts`・`overlap.spec.ts`・`pano-map.spec.ts` は通ること。スペースクリアの E2E は、main で落ちる組(Global Constraints の一覧)と同じ所・同じ値で落ちるほかは通ること(main の worktree と比べ、比べた結果を報告に書く)。
- [ ] **Step 5: 確かめのコマンドを通し、§75.3 を書き、コミット。**

```bash
git add packages/app/e2e/nvd.spec.ts packages/app/e2e/support/mask.ts docs/features/site-vantage/detailed-design/nvd.md
# Step 3 で直した部品と試験があれば名指しで add し、test-unit/nvd.yml も add する
git commit -m "test(site-vantage): NVD を開く・編集する・書き出す E2E を足す(統合の手順 4e)"
```

### Task 4: Design documents, requirements and plan updates

**Files:**
- Create: `docs/features/site-vantage/functional-design/nvd.md`、`requirements/nvd.md`、`test-functional/nvd.yml`
- Modify: `docs/features/site-vantage/functional-design/bundle-source.md`(54 行の `unsupported` の行を消し、92 行の UT の列から NVD を外す)、`requirements/bundle-source.md`(35 行・60 行の AC-1844・66 行)、`requirements/mask.md`(146 行)、`requirements/overlap.md`(62 行)、索引(`functional-design.md`・`requirements.md`・`test-functional.yml` の `meta.parts`)、`INDEX.md`(`python3 /home/dev/.claude/plugins/cache/rvc-dev-model/rvc-dev-model/0.2.56/scripts/build_doc_index.py docs/features/site-vantage` で作り直す。手で書かない)、`docs/integration-step4-design.md`(状態の行と §10 に「段 4e」の行)、`docs/integration-plan.md`(§3・§4.14・§6)、この計画書の最後(「設計との対応」の番号)

**Interfaces:**
- Consumes: Task 1〜3 の全部。

- [ ] **Step 1: 要件と機能設計を書く。** 要件 §3.81(REQ-1242 NVD を開く(入口は「bundle を開く」のまま、階 0 のサイト、占有地図があれば出す)・REQ-1243 NVD を編集する(区画・2D のマスク・プレビュー・数え上げ・重なりの整理が bundle と同じ、ファイルの名前は bundle-editor と同じ)・REQ-1244 NVD を書き出す(入力と同じ形、既定の名前 `<名前>_masked.nvd`、注記、「この NVD を開く」))、§5.81(AC-1876〜。FT-5079〜FT-5083 に対応)、§6.81(変換・まとめて開く・`pano_masks` の編集はしない、上面図は 4f)。機能設計 §75(画面・開く・編集・書き出し・守り。試験の表に FT-5079〜)。`bundle-source` の 3 か所は「NVD は §3.81 で開く」に書き替え、`mask.md`・`overlap.md` の「NVD は開かない」の行は「NVD でも同じに使える(§3.81)」に替える。
- [ ] **Step 2: 試験の一覧を書く。** `test-functional/nvd.yml`(頭のコメントは `test-functional/overlap.yml` に倣い、手順 BO と見本 `makeSampleNvd` を書く)。`test-unit/nvd.yml` の番号を Task 1〜3 で振った通りに揃える。
- [ ] **Step 3: 設計と計画書を書き替える。** 設計の §10 に「段 4e」の行を足す: 種類をレンダラへ `MaskExportTarget.kind` で渡した(`SiteOpened` に足さない)、注記は `NVD_TOP_IMAGES_COPIED` を出来事から拾わず種類で出す(core が `--progress-json` に出さないため)、`ReaderErrorKind` から `unsupported` を消した、上書きの確かめの文言は替えない、見本 `makeSampleNvd`、Task 3 の Step 3 で直した所(あれば)。`integration-plan.md` は §3 の手順 4 の行を「4a〜4e は済み」にし、§4.14(段 4e の記録とタスクごとのコミット、E2E の件数、スペースクリアの E2E を main と比べた結果)を足し、§6 の「次」を段 4f(上面図)へ替える。この計画書の「設計との対応」の単体試験の番号を埋める。
- [ ] **Step 4: 索引を作り直し、確かめのコマンドを通し、コミット。**

```bash
git add docs/features/site-vantage/functional-design/nvd.md docs/features/site-vantage/requirements/nvd.md docs/features/site-vantage/test-functional/nvd.yml docs/features/site-vantage/functional-design/bundle-source.md docs/features/site-vantage/requirements/bundle-source.md docs/features/site-vantage/requirements/mask.md docs/features/site-vantage/requirements/overlap.md docs/features/site-vantage/functional-design.md docs/features/site-vantage/requirements.md docs/features/site-vantage/test-functional.yml docs/features/site-vantage/test-unit/nvd.yml docs/features/site-vantage/INDEX.md docs/integration-step4-design.md docs/integration-plan.md docs/integration-step4e-plan.md
git commit -m "docs: 段 4e の要件・機能設計 §75・設計の §10・計画書の §3/§4/§6 と「設計との対応」を書く(統合の手順 4e)"
```

## 設計との対応

単体試験の番号は Task 4 で埋めた。

| 設計 §5.13 の段落 | タスク | 単体試験 | 機能試験 |
|---|---|---|---|
| 決めの元(core が読み書きできる、断りは 1 か所) | 1 | 見本の NVD を core で開く(UT-9795)、読み取りプロセスが opened(UT-9275 を書き直し) | FT-5079 |
| 開く: ダイアログの絞り込みに `nvd`、入口の名前はそのまま | 1 | `BUNDLE_OPEN_FILTERS`(UT-9803) | FT-5079 |
| 開く: 断りを外し、要約に `kind` | 1 | 要約の `kind`(NVD は UT-9275、bundle は UT-9796、`.zip` の名前の NVD は UT-9797)、`kind` をそのまま返す(UT-9801) | FT-5079 |
| 開く: 階 0 のサイト、占有地図はあれば出す | 1・3 | `site_model`・`tiled_maps` の空の行と行の名前・記録の鍵(UT-9800)、`gridmap`(UT-9795)。Task 3 で足した単体試験は無い | FT-5079・FT-5080 |
| 開く: `unsupported` を消す | 1 | `BUNDLE_ERROR_KINDS`・文言(UT-9802)、`readerFailure`(UT-9801。UT-9286 を書き直し)、UT-9309 の NVD の行を外した | — |
| 編集: 区画・2D のマスク・プレビュー・数え上げ、`<名前>.mask.json` | 1・3 | `projectLoad` の path と bundle-editor の形(UT-9799) | FT-5081 |
| 編集: 重なりの整理は数えずに終わる | 3 | (4d の UT のまま) | FT-5082 |
| 書き出す: 絞り込みと既定の名前 | 2 | `maskOutputDialog`(UT-9804。UT-9490 を書き直し)・`exportPick`(UT-9805。UT-9456・UT-9465 を書き直し)・開いた bundle の `kind`(UT-9806) | FT-5083 |
| 書き出す: 注記と「この NVD を開く」 | 2 | サービスの `format`(UT-9807。UT-9470 を書き直し)・結果の行(UT-9808。UT-9497 を書き直し) | FT-5083 |
| 守り: IVION と bundle の動きを変えない、空きの確かめと進み具合 | 1・2・3 | NVD の `noSpace`(UT-9798)・解凍の進み具合(UT-9275)、bundle の既定の名前のまま(UT-9456・UT-9490・UT-9805 a) | `bundle-open.spec.ts`・`mask*.spec.ts`・`overlap.spec.ts` |
