<!-- detailed-design.md のパーツ(§75 NVD を開く・編集する・書き出す(統合の手順 4e))。節番号(§)は通し番号。目次: ../detailed-design.md -->

## 75. NVD を開く・編集する・書き出す

段 4e(統合の手順 4。設計 `docs/integration-step4-design.md` §5.13)。NVD(`.nvd`。IVION Processing が出す、データセット 1 つ分の zip)を「bundle を開く」の入口で開き、階 0 のサイトとして見せ、マスクの区画・2D のマスク・プレビュー・数え上げ・重なりの整理を bundle と同じに使い、入力と同じ形の NVD へ書き出す。決まりと値は bundle-editor のまま(bundle-editor の機能設計 §2.34・詳細設計 §4.75。`docs/features/bundle-editor/functional-design/22-nvd.md`・`detailed-design/33-nvd.md`)。

core は NVD を既に読み書きできる(`Bundle.open` が中身で見分け、`Bundle.kind` が `'nvd'`。サイトの名前は `dataset.name`、serial は `dataset_uuid`、サイトの変換は恒等、階・サイトの地図は空)。SiteVantage は core を変えず、開く道の断りを外し、中身の種類を書き出しの出し分けに渡す。

### 75.1. 開く

#### 75.1.1. 読み取りプロセス(断りを外す・要約の `kind`)

- `bundle-reader.ts` の開く道(§72.3.3)から NVD の断り(`bundle.kind === 'nvd'` → `unsupported`)を消した。NVD も bundle と同じ道で開く: serial の確かめ(NVD の serial は `dataset_uuid`。空ならフォルダ名で、空にならない)→ `readSiteModel`・`readSiteMaps`(NVD は `floors: []`・地図なし)→ `mapEntries` → 作業フォルダ → 空きの確かめ → `opened` → 点群の解凍。
- 要約(`BundleSummary`。§72.3.2)に `kind: BundleKind` を足した。値は core の `bundle.kind` のまま(`'bundle' | 'nvd'`)。中身で決まり、拡張子に依らない(`site.zip` の名前の NVD も `'nvd'`。UT-9797)。`BundleKind` は `src/shared/mask-api.ts` に置く(core の `BundleKind` と同じ値。レンダラは core を読めないため)。main の書き出しは §75.2 でこれを使う。
- NVD の要約: `floors: []`・`tiledMaps: []`、データセット 1 つで `siteTransform` は恒等(`r11 = r22 = r33 = 1`、ほかは 0)、`gridmap` は `<フォルダ>/maps/map.2cm.png`・`.yaml` があるときだけ値(無いことが多い)。`panorama_visibility.json` が無いのは NVD では正常で、core は警告を出さない(`warnings: []`)。
- `ReaderErrorKind` から `unsupported` を消し、`readerFailure`(§72.5.1)の `case 'unsupported'` も消した(作る所が無くなった)。ほかの口が投げる `IvionError('unsupported')`(IVION にしか無い口。§72.6)は今までどおりで、画面の `errors.unsupported` に落ちる。`internal` は今までどおり `invalid`(UT-9801)。

#### 75.1.2. 空きの確かめと進み具合

- NVD の点群も bundle と同じに、まだ解凍していない `hierarchy.bin`・`octree.bin` の大きさ + `WORK_FREE_MARGIN_BYTES` と作業フォルダの空きを比べ(§72.4)、足りなければ `failed` の `{ kind: 'noSpace', needBytes, freeBytes }` で断る(画面は「必要 X GB・空き Y GB」。UT-9798)。開いた後の解凍の進み具合(`extract`)も bundle と同じに送る(UT-9275)。

#### 75.1.3. 開くダイアログと入口の行

- 「bundle を開く」のファイルを選ぶダイアログの絞り込みは `bundle-store.ts` の `BUNDLE_OPEN_FILTERS`(`[{ name: 'bundle / NVD', extensions: ['bundle', 'zip', 'nvd'] }]`)。`main.ts` の `pickBundle` がこれを使う(main.ts の中の値は試験できないので出した。UT-9803)。入口の名前・別の入口は作らない。
- 入口の行は bundle と同じ(§72.6.2)。行の名前はファイル名から最後の拡張子を外したもの(`site.nvd` → `site`)。記録の鍵は serial(= `dataset_uuid`)から `bundleRecordKey` で作る(§72.6.1)。`capabilities` は `BUNDLE_CAPABILITIES`(UT-9800)。

#### 75.1.4. 階 0 の見せ方

- 階・サイトの地図を足さない。main の偽の IVION の口(`bundle-rows.ts`。§72.5.2)は要約の空の列から `site_model` も `tiled_maps` も `[]` の本文を作り、`siteModel` の `floors` は `[]`(UT-9800)。占有地図は要約の `gridmap` のまま(あれば今のまま出す)。上面図は段 4f。
- レンダラの階の無いサイトの扱い(地図のペインの `noMap`・階の選び・クロップ・ドールハウス・パノラマの印)は E2E で確かめる(§75.3)。

#### 75.1.5. 開けない理由の文言

- `bundle-entry.ts` の `BUNDLE_ERROR_KINDS` は `['noSpace', 'invalid', 'notFound']`。`bundle.errors.unsupported`(「この形式(NVD)は開けません」)を `ja.json`・`en.json` から消した(§72.7.5 の表から行を外した。UT-9802)。

#### 75.1.6. プロジェクトのファイル

- 読み取りプロセスのプロジェクトの口(§73.2)は変えない。プロジェクトのファイルは core の `defaultProjectPath` が `.nvd` を外して `<名前>.mask.json`(`site.nvd` → `site.mask.json`)。同一性は `{ fileName, size, serial }` で、serial は `dataset_uuid`。bundle-editor のアプリで作ったプロジェクトのファイルをそのまま読める(UT-9799)。

#### 75.1.7. 試験の見本(`makeSampleNvd`)

- `e2e/fake-ivion/sample-bundle.ts` の `makeSampleNvd(opts: { readonly gridmap?: boolean } = {})`。見本の bundle(§72.9)の 1 つ目のデータセットの点群・`.nvr`・`info.list`・`info/*-info.json` を `SAMPLE_NVD_FOLDER`(`sv-nvd-0001=map-room`)の下に置き直し、`dataset.json` は `{ dataset: { dataset_id: 'map-room', dataset_uuid: SAMPLE_NVD_UUID, name: SAMPLE_NVD_NAME }, artifacts: { panorama_format: 'equirectangular' } }`(`SAMPLE_NVD_UUID = 'sv-nvd-0001'`、`SAMPLE_NVD_NAME = '見本の NVD'`)。パノラマの段は `'doubling'`(書き出しが通る形。§73.11)。
- 入れないもの: `bundle_*`、`alignment.json`、`panorama_visibility.json`、`maps/`(`gridmap: true` のときだけ `maps/map.2cm.png`・`.yaml` を入れる)。サイトの変換は恒等になるので、位置はデータセット座標のまま(見本の中で点群とパノラマの位置は揃っている)。戻りの `serial` は `SAMPLE_NVD_UUID`、`name` は `SAMPLE_NVD_NAME`、`datasetFolder` は `SAMPLE_NVD_FOLDER`(UT-9795)。
- `makeSampleBundle` の `nvd` は消した(NVD の形でない見本を残さない)。ファイルの組み立て(パノラマ・点群・占有地図)は内部の関数に分け、`makeSampleBundle` の作るエントリの並びと中身は分ける前と同じ(UT-9262 が守る)。
