<!-- detailed-design.md のパーツ(§75 NVD を開く・編集する・書き出す(統合の手順 4e))。節番号(§)は通し番号。目次: ../detailed-design.md -->

## 75. NVD を開く・編集する・書き出す

段 4e(統合の手順 4。設計 `docs/integration-step4-design.md` §5.13)。NVD(`.nvd`。IVION Processing が出す、データセット 1 つ分の zip)を「bundle を開く」の入口で開き、階 0 のサイトとして見せ、マスクの区画・2D のマスク・プレビュー・数え上げ・重なりの整理を bundle と同じに使い、入力と同じ形の NVD へ書き出す。決まりと値は bundle-editor のまま(bundle-editor の機能設計 §2.34・詳細設計 §4.75。`docs/features/bundle-editor/functional-design/22-nvd.md`・`detailed-design/33-nvd.md`)。

core は NVD を既に読み書きできる(`Bundle.open` が中身で見分け、`Bundle.kind` が `'nvd'`。サイトの名前は `dataset.name`、serial は `dataset_uuid`、サイトの変換は恒等、階・サイトの地図は空)。SiteVantage は core を変えず、開く道の断りを外し、中身の種類を書き出しの出し分けに渡す。

### 75.1. 開く

#### 75.1.1. 読み取りプロセス(断りを外す・要約の `kind`)

- `bundle-reader.ts` の開く道(§72.3.3)から NVD の断り(`bundle.kind === 'nvd'` → `unsupported`)を消した。NVD も bundle と同じ道で開く: serial の確かめ(NVD の serial は `dataset_uuid`。core は空の文字・文字でないときだけフォルダ名にする。空白だけの `dataset_uuid` はそのまま通り、§72.3.3 の確かめ(前後の空白を除いて空)で `invalid`(`code: 'SERIAL'`)になる。bundle-editor はこの NVD を開ける。実物の NVD では起きにくいので、違いのまま残す)→ `readSiteModel`・`readSiteMaps`(NVD は `floors: []`・地図なし)→ `mapEntries` → 作業フォルダ → 空きの確かめ → `opened` → 点群の解凍。
- 要約(`BundleSummary`。§72.3.2)に `kind: BundleKind` を足した。値は core の `bundle.kind` のまま(`'bundle' | 'nvd'`)。中身で決まり、拡張子に依らない(`site.zip` の名前の NVD も `'nvd'`。UT-9797)。`BundleKind` は `src/shared/mask-api.ts` に置く(core の `BundleKind` と同じ値。レンダラは core を読めないため)。main の書き出しは §75.2 でこれを使う。
- NVD の要約: `floors: []`・`tiledMaps: []`、データセット 1 つで `siteTransform` は恒等(`r11 = r22 = r33 = 1`、ほかは 0)、`gridmap` は `<フォルダ>/maps/map.2cm.png`・`.yaml` があるときだけ値(無いことが多い)。`panorama_visibility.json` が無いのは NVD では正常で、core は警告を出さない(`warnings: []`)。
- `ReaderErrorKind` から `unsupported` を消し、`readerFailure`(§72.5.1)の `case 'unsupported'` も消した(作る所が無くなった)。ほかの口が投げる `IvionError('unsupported')`(IVION にしか無い口。§72.6)は今までどおりで、画面の `errors.unsupported` に落ちる。`internal` は今までどおり `invalid`(UT-9801)。

#### 75.1.2. 空きの確かめと進み具合

- NVD の点群も bundle と同じに、まだ解凍していない `hierarchy.bin`・`octree.bin` の大きさ + `WORK_FREE_MARGIN_BYTES` と作業フォルダの空きを比べ(§72.4)、足りなければ `failed` の `{ kind: 'noSpace', needBytes, freeBytes }` で断る(画面は「必要 X GB・空き Y GB」。UT-9798)。開いた後の解凍の進み具合(`extract`)も bundle と同じに送る(UT-9275)。

#### 75.1.3. 開くダイアログと入口の行

- 「bundle を開く」のファイルを選ぶダイアログの絞り込みは `bundle-store.ts` の `BUNDLE_OPEN_FILTERS`(`[{ name: 'bundle / NVD', extensions: ['bundle', 'zip', 'nvd'] }]`)。`main.ts` の `pickBundle` がこれを使う(main.ts の中の値は試験できないので出した。UT-9803)。入口の名前・別の入口は作らない。
- 入口の行は bundle と同じ(§72.6.2)。行の名前はファイル名から最後の拡張子を外したもの(`site.nvd` → `site`)。記録の鍵は serial(= `dataset_uuid`)から `bundleRecordKey` で作る(§72.6.1)。`capabilities` は `BUNDLE_CAPABILITIES`(UT-9800)。

#### 75.1.4. 階 0 の見せ方

- 階・サイトの地図を足さない。main の偽の IVION の口(`bundle-rows.ts`。§72.5.2)は要約の空の列から `site_model` も `tiled_maps` も `[]` の本文を作り、`siteModel` の `floors` は `[]`(UT-9800)。占有地図は要約の `gridmap` のまま(あれば今のまま出す)。占有地図の無い NVD は、読み取りプロセスが開いた後に作った上面図を占有地図と同じ道で出す(段 4f。§76)。
- レンダラの階の無いサイトの扱い(地図のペインの上面図・階の選び・クロップ・ドールハウス・パノラマの印)は E2E で確かめる(§75.3・§76.3)。

#### 75.1.5. 開けない理由の文言

- `bundle-entry.ts` の `BUNDLE_ERROR_KINDS` は `['noSpace', 'invalid', 'notFound']`。`bundle.errors.unsupported`(「この形式(NVD)は開けません」)を `ja.json`・`en.json` から消した(§72.7.5 の表から行を外した。UT-9802)。

#### 75.1.6. プロジェクトのファイル

- 読み取りプロセスのプロジェクトの口(§73.2)は変えない。プロジェクトのファイルは core の `defaultProjectPath` が `.nvd` を外して `<名前>.mask.json`(`site.nvd` → `site.mask.json`)。同一性は `{ fileName, size, serial }` で、serial は `dataset_uuid`。bundle-editor のアプリで作ったプロジェクトのファイルをそのまま読める(UT-9799)。

#### 75.1.7. 試験の見本(`makeSampleNvd`)

- `e2e/fake-ivion/sample-bundle.ts` の `makeSampleNvd(opts: { readonly gridmap?: boolean } = {})`。見本の bundle(§72.9)の 1 つ目のデータセットの点群・`.nvr`・`info.list`・`info/*-info.json` を `SAMPLE_NVD_FOLDER`(`sv-nvd-0001=map-room`)の下に置き直し、`dataset.json` は `{ dataset: { dataset_id: 'map-room', dataset_uuid: SAMPLE_NVD_UUID, name: SAMPLE_NVD_NAME }, artifacts: { panorama_format: 'equirectangular' } }`(`SAMPLE_NVD_UUID = 'sv-nvd-0001'`、`SAMPLE_NVD_NAME = '見本の NVD'`)。パノラマの段は `'doubling'`(書き出しが通る形。§73.11)。
- 入れないもの: `bundle_*`、`alignment.json`、`panorama_visibility.json`、`maps/`(`gridmap: true` のときだけ `maps/map.2cm.png`・`.yaml` を入れる)。サイトの変換は恒等になるので、位置はデータセット座標のまま(見本の中で点群とパノラマの位置は揃っている)。戻りの `serial` は `SAMPLE_NVD_UUID`、`name` は `SAMPLE_NVD_NAME`、`datasetFolder` は `SAMPLE_NVD_FOLDER`(UT-9795)。
- `makeSampleBundle` の `nvd` は消した(NVD の形でない見本を残さない)。ファイルの組み立て(パノラマ・点群・占有地図)は内部の関数に分け、`makeSampleBundle` の作るエントリの並びと中身は分ける前と同じ(UT-9262 が守る)。

### 75.2. 書き出し

書き出しの道(§73.7〜§73.9)は bundle と同じ。入力の中身の種類(`BundleKind`)で、保存のダイアログの絞り込み・既定の名前・結果の行の文言と注記だけを替える。種類は拡張子でなく中身で決める(§75.1.1 の要約の `kind`。中身が NVD の `site.zip` も NVD)。

#### 75.2.1. 種類の渡し方

- main: `ipc.ts` の `#openBundle` が、開いた bundle(`MaskBundle`。§73.3)に要約の `kind` を `kind: summary.kind` で置く。`MaskBundle.kind: BundleKind` は省けない項目にした(置き忘れを型検査で見つける。省けると置き忘れた NVD が黙って `_masked.bundle` で書き出される)。
- レンダラへは `MaskExportTarget.kind: BundleKind`(`mask:export-pick` の答え。§73.8)で `'bundle' | 'nvd'` の値だけを渡す。パスは今までどおり表示のための文字列だけ。`SiteOpened` などの IVION と共通の型には足さない(種類を使うのは書き出しの結果の行だけ)。

#### 75.2.2. 保存のダイアログと既定の名前(main)

- `maskOutputDialog(defaultPath, platform, kind)`(§73.9.2): 絞り込みは `bundle` が今のまま `[{ name: 'bundle', extensions: ['bundle'] }]`、`nvd` が `[{ name: 'NVD', extensions: ['nvd'] }]`(bundle-editor の `dialogs.ts` と同じ)。`confirmed` と `showOverwriteConfirmation` の決まり(Linux 以外は真)は種類によらない(UT-9490・UT-9804)。
- `MaskBackendDeps.pickSave(defaultPath, kind)`。`main.ts` の `pickMaskOutput(defaultPath, kind)` が `maskOutputDialog(defaultPath, platform, kind)` を使う。試験の口(`SITE_VANTAGE_TEST_MASK_OUTPUT`)が有効なら、今までどおり環境変数のパスを `confirmed: false` で返す。
- `exportPick` の既定のパスは bundle と同じフォルダの `<名前>_masked.<nvd か bundle>`。`<名前>` は元のファイル名から最後の拡張子を外したもの、拡張子は中身の種類で決める(`site.nvd`・`site.zip` の NVD → `site_masked.nvd`、`site.bundle` → `site_masked.bundle`。bundle-editor の `defaultOutputPath` と同じ)。答えに `kind` を入れる(UT-9456・UT-9805)。
- 種類は開いている `MaskBundle` から毎回読むので、NVD を閉じて bundle を開いた後の書き出しに前の種類は残らない(UT-9805 b)。開いた bundle の `kind` は UT-9806 が確かめる。
- 出力先の確かめ(読み取りプロセスの `checkOutput`。§73.8)とレポートの名前(`<出力の名前>.report.json`)は core のまま。上書きの確かめの文言(「同じ名前の bundle があります」)は変えない(確かめはパスも出す。設計 §5.13 が替えると言うのは開くボタンの文言だけ)。

#### 75.2.3. 結果の行(レンダラ)

- `MaskExportState` の `running` と `done` に `format: BundleKind` を足した(§73.9.1)。`exportRun` は `maskExportPick` の答え(上書きの確かめを通った後)の `kind` を `running` の `format` に入れ、`exportEvent` の `progress` はそれを残し、`done` は `running` の `format` を写す。種類は書き出しの状態だけが持つので、`follow`(サイトが替わった。`idle` に戻す)や次の `exportRun` の後に前の入力の種類は残らず、届かない既定の枝(前の `#exportKind ?? 'bundle'`)も無い(UT-9807・UT-9974。統合の残りで `#exportKind` を除いた)。
- `mask-panel.ts` の結果の行は、`done` で `format` が `nvd` のとき(`exportNvd()`):
  - `export-result-line` の下・ボタン(`state-actions`)の前に注記の段落(`data-testid="mask-export-nvd-note"`、`mask.export.nvdNote`)を出す。色は注意の見出し(`.export-warnings summary`)と同じ `var(--muted)` で、新しい色・大きさを足さない。
  - 開くボタン(`mask-export-open`)の文を `mask.export.openNvd`(「この NVD を開く」)に、開けなかったときの知らせ(`mask-export-open-failed`)を `mask.export.openFailedNvd`(「書き出した NVD を開けませんでした」)にする。
  - `bundle` は今の文言(「この bundle を開く」・「書き出した bundle を開けませんでした」)で注記を出さない(UT-9808)。
- 開くボタンの文は、設計 §5.13 の「書き出した bundle を開く → 書き出した NVD を開く」(bundle-editor の文言)を、SiteVantage の今の文言「この bundle を開く」の名詞だけを替えた「この NVD を開く」にした(操作体系は SiteVantage に合わせる)。「この NVD を開く」の動き(main が入口の一覧に行を足して開く。§73.9.3)は bundle と同じで、書き出した `.nvd` も §75.1 の道で開ける。

| 鍵 | ja | en |
|---|---|---|
| `mask.export.openNvd` | この NVD を開く | Open this NVD |
| `mask.export.openFailedNvd` | 書き出した NVD を開けませんでした | Could not open the exported NVD |
| `mask.export.nvdNote` | qualitymap.png などの上面の図は元のまま写しました。切り取った物の形が残っていることがあります | Top-view images such as qualitymap.png were copied unchanged. Shapes of removed objects may remain in them. |

注記の文は bundle-editor の `export.nvdNote` のまま。

#### 75.2.4. 注記を種類で決める理由

- core は NVD の書き出しで、上面の図を写した注記 `NVD_TOP_IMAGES_COPIED` をレポートにだけ載せる(`.report.json` と、標準出力の `--json` の完了のレポート)。`--progress-json` の `warning` の出来事には出さない(`onWarning` を通さない。core の `pipeline/pipeline.ts` 335 行、bundle-editor の詳細設計 §4.75.3)。
- アプリの `export-host.ts` は標準出力のレポートの JSON を読んでいる(経過の時間を取る)ので、注記をそこから拾うこともできる。それでも拾わず、書き出した入力の種類で決める。core は NVD の書き出しで注記を必ず(条件なしに)足すので、種類で決めるのと同じになり、書き出しの出来事(`ExportEvent`・`MaskExportEvent`)の形を広げずに済む。bundle-editor の結果の行(`nvdNote`)も種類で決めている。
- core が注記を条件付きにしたら、アプリは要らない注記を出すことになる。そのときは core を変える段で直す。

### 75.3. 見本と E2E

#### 75.3.1. 見本と起こし方

- 見本の NVD は `makeSampleNvd`(§75.1.7)。E2E(`e2e/nvd.spec.ts`)は作業フォルダの `bundles/sample-site.nvd` に書いて「bundle を開く」で開く(`launchWithBundle` の `fileName`)。
- マスクを使うケースは `e2e/support/mask.ts` の `launchMaskBundle(caseId, { nvd: {} })`。`MaskBundleOptions.nvd?: { readonly gridmap?: boolean }` を渡すと、見本の bundle の代わりに `makeSampleNvd(nvd)` を `sample-site.nvd` として書き、出力の既定を `out/masked.nvd` にする。見本の NVD のパノラマの段は常に `'doubling'` なので、`nvd` と `panoLevels` を一緒に渡すと(黙って捨てずに)投げる。
- コンソールの `error` の行と捕まえられなかった例外は、`AppHandle.consoleErrors`(`e2e/support/app.ts`。起こしている途中のウィンドウが出た時から、起動をまたいで覚える)で見る。地図の口は `e2e/support/floor-map.ts` の `mapProbe`(§76.3)。
- 同じ所の `maskJsonPath`(隣のプロジェクトのファイルのパス)は、core の `defaultProjectPath` と同じに `.bundle`・`.nvd` を外す(`/\.(?:bundle|nvd)$/i`。§75.1.6)。`sample-site.nvd` → `sample-site.mask.json`。`.bundle` の答えは今までと同じ。

#### 75.3.2. E2E の判定(FT-5079〜FT-5083)

| ID | 見ること | 判定 |
|---|---|---|
| FT-5079 | 開く・階 0 のサイト | bundle の行の名前が `sample-site`・開けない理由が出ない・データセットの行が 1 つ(`見本の NVD`)で点群が描かれる。地図のペインの口 `floorMap()` が `state: 'ready'`・`floors: 0`・`floor: null`・`reason: null`・`drawn.maps` が 1(上面図。解凍の後にできるので `drawn.maps` を待つ。§76)。クロップの吹き出しを開いて閉じられ、階のモードの階の選び(`crop-floor`)は選択肢が「階がありません」(`cropMode.noFloors`)1 つで押せず、階の読み込みの失敗(`crop-floor-failed`)が出ない。ドールハウス表示を入れて切れ、`enterPano` でパノラマへ入れる。レンダラのコンソールに `error` の行と捕まえられなかった例外が無い |
| FT-5080 | 占有地図のある NVD(`gridmap: true`) | `floorMap()` の `reason` が null・`drawn.maps` が 1・`drawn.panos` が 3 件。コンソールに `error` の行が無い |
| FT-5081 | 編集とプロジェクトのファイル | 区画を 1 つ置いて保存すると `sample-site.mask.json` の `source.serial` が `SAMPLE_NVD_UUID`・`source.fileName` が `sample-site.nvd`。行に「写る N 枚」(N ≥ 1。マスクのヘルパーが NVD で数える)。起こし直して開くと行が残っている |
| FT-5082 | 重なりの整理 | 吹き出しの `cloud-overlap` が入、口 `overlap()` が `done`・100 %・`dropped` 0(データセット 1 つなので数えない。§74.2)。`.overlap.` を含むファイルを書かない |
| FT-5083 | 書き出しと開き直し | 結果の行が「書き出しました: masked.nvd」、`mask-export-nvd-note` が注記の文、`mask-export-open` が「この NVD を開く」。出力の zip のエントリの最上位が `SAMPLE_NVD_FOLDER` 1 つだけで、`bundle_` で始まる名前の部分が無い。`masked.report.json` の区画が 1 つ。「この NVD を開く」で `masked` の行が足されて開き、データセットの行が 1 つ出る |

#### 75.3.3. 階の無いサイトで直した所

- 直す所は無かった(FT-5079・FT-5080 が確かめ)。階も占有地図も無い NVD で、地図のペインは上面図を出し(段 4e までは `noMap`。上面図は §76)、クロップの階の選び(選択肢は「階がありません」だけで押せない)・ドールハウス表示・パノラマの印とパノラマの表示は例外なく動いた。占有地図のある NVD では今のまま占有地図とパノラマの印を描いた。
