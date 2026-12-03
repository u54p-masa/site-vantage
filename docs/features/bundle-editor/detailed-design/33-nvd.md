<!-- detailed-design.md の分割パーツ(NVD。1. ファイル構成 1.36. / 2. データ 2.34.1.〜2.34.3. / 3. I/F 3.21.1. / 4. プログラム 4.75.1.〜4.75.4. / 5. 処理フロー 5.58.1.〜5.58.2.。アプリの所(上面図・ダイアログ・要約)は手順 5 で消した)。入力の形式・書き出し・地図の代わりが 1 つの機能なので、機能設計 §2.34 と同じく 1 つにまとめる。 -->

### 1.36. NVD で変えるファイル

機能設計 §2.34 と REQ-48〜REQ-50 を受け持つ。§2.2・§3.3・§3.5・§3.6・§4.3・§4.18 などと違う所は本節に従う。

設計の芯: NVD は「`Bundle.open` が定義のファイルの代わりの値を入れる入力」で、開いた後の経路(計画・worker・書き出し・閲覧)を分岐させない。上面図(地図の代わり)はアプリの側で、SiteVantage の詳細設計 §76 が持つ。

| 層 | ファイル | 役割 |
|---|---|---|
| core | `bundle/bundle.ts` | 入力の種類の判定と保持、NVD の写像、型の名前の正規化 |
| core | `errors.ts` | 警告コード `NVD_TOP_IMAGES_COPIED` |
| core | `pipeline/pipeline.ts` | `runExport` がレポートの `warnings` へ注記を足す |
| core | `mask/report.ts`・`project/mask-project.ts` | `reportPathFor`・`defaultProjectPath` が `.nvd` も除く |
| core | `index.ts` | 型 `BundleKind` を出す |
| cli | `commands/export.ts`・`i18n/ja.json` | `renderExport` の末尾の注記、注記と引数の説明の文言 |

変えないもの:

- `pipeline/plan.ts`・`roundtrip` の経路: エントリをデータセットのフォルダ名で仕分けて残りを写すので、定義のファイルが無いことに影響されない。エントリの名前と順番は今の書き出しのループが保つ。
- 識別子の `bundle`(`CommittedEvent.kind`・`OverwriteTargets.bundle`・`summary.bundle` など): 機能の入力全般を指す名前として残す。

### 2.34. NVD のデータ

#### 2.34.1. 入力の種類

- `BundleKind`: `'bundle' | 'nvd'`。持ち主は `SiteInfo.kind` で、`Bundle.kind` はその読み出し。
- `Bundle` のサブクラスにしない。違いは開くときの値の写像だけで、開いた後に種類で振る舞いを変えるのは注記と既定の名前だけだから。

#### 2.34.2. サイトの値

写像の表は機能設計 §2.34.2 のとおり。コードの側の取り決め:

- `SiteInfo.entry`: NVD では `<フォルダ>/dataset.json` のエントリ。進捗の段 `open` の `entry` に出る。
- `SiteInfo.serial`: `dataset.dataset_uuid` が空でない文字列のときだけ採り、それ以外はフォルダ名。`serial` はプロジェクトの照合の鍵なので空にしない。
- `DatasetInfo.siteTransform`: 単位行列と並進 0 の `SiteTransformJson` を `siteTransformOf` に通した値。
- `DatasetInfo.panoramaFormatRaw` は元の値、`panoramaFormat` は `equirectangular` を `equirect` にした値。正規化は入力の種類を見ない。

#### 2.34.3. 文言のキー

| 辞書 | キー | 文言 |
|---|---|---|
| CLI | `warning.NVD_TOP_IMAGES_COPIED` | 機能設計 §2.34.5 の文言(接頭の「警告:」を付けない) |
| CLI | `cli.argBundle`・`cli.argExportBundle`・`cli.optExportOutput` | 「bundle か NVD」を指す説明へ直す |


### 3.21. NVD の I/F

#### 3.21.1. core と CLI

- `Bundle.kind` と `BundleKind` を足す。`inspect`・`roundtrip`・`export`・`init` の引数と `--json` の形は変えない。レポートの `version` も変えない。
- 警告 `NVD_TOP_IMAGES_COPIED` の `params` は空。レポートの `warnings` にだけ載せ、`onWarning` へは渡さない(§4.75.3)。したがって標準エラーの警告の行にも `--progress-json` の `warning` の行にも出ない。

### 4.75. NVD のプログラム

#### 4.75.1. 判定(`StructureReader.readSite`)

`SITE_JSON_RE` の候補が 2 つ以上なら今の誤り、1 つなら今の読み。0 件のときに、`#topFolders` がちょうど 1 つで `<フォルダ>/dataset.json` が `#byName` にあれば NVD の `SiteInfo` を返し、そうでなければ今の `bundle_<serial>.json` の欠落の誤りを投げる。

- 最上位の直下のファイルは判定に数えない(機能設計の条件はフォルダの数と `dataset.json` だけ)。
- `dataset.json` が JSON として読めなければ `#readJson` の今の誤り(`STRUCTURE_MISSING`)で止める。NVD と判定した後の誤りなので bundle の欠落に言い換えない。

#### 4.75.2. データセットの読み(`StructureReader.readDataset` 以下)

`readSite` が決めた種類を `StructureReader` が持ち、次の 2 か所だけが見る。

- `#readSiteTransform`: NVD なら `alignment.json` を読まず単位変換を返す。エントリがあっても読まない。
- `#readVisibility`: NVD でファイルが無ければ警告を出さず `null` を返す。ファイルがあれば今のとおり読み、番号が無い地点の警告も今のとおり出す。

型の名前は `readDataset` の `panoramaFormat` の 1 か所で直す。`NvrArchive` などの読み手はこの値を読むだけで変えない。

#### 4.75.3. 注記(`runExport`・`renderExport`)

`runExport` は `maskWarnings` を流した後、`buildReport` の前に、`bundle.kind` が `nvd` なら `warnings` の配列の末尾へ `NVD_TOP_IMAGES_COPIED` を直接足す。マスクの有無で分けない。

`warn`(`onWarning` を呼ぶ口)を通さない。通すと CLI は標準エラーの警告の行と完了の表示の末尾の 2 か所に同じ文言を出し、`--progress-json` を読む呼び手にも警告が流れて、機能設計が決めた「完了の表示に添える」と別の場所に出るため。

`renderExport` は `report.warnings` にこのコードがあれば、最大メモリの行の後に `warning.NVD_TOP_IMAGES_COPIED` の 1 行を足す。入力の種類を引数に増やさず、レポートの値だけで決める。

#### 4.75.4. 既定の名前

| 関数 | 変更 | 決め方 |
|---|---|---|
| `reportPathFor` | `BUNDLE_SUFFIX` を `.bundle`・`.nvd`(大文字小文字を問わない)に広げる | 出力の名前 |
| `defaultProjectPath` | 除く末尾に `.nvd` を足す | 入力の名前 |

- `reportPathFor` は幾何の入口 `core/geometry` からも出すので、書き出しの実行と使い手の画面の表示が同じ結果になる。`output-guard.ts` の検査も同じ関数を通る。
- `defaultProjectPath` は `.overlap.bin`・`.thumbs.bin` の名前の元でもある。
- 拡張子を変えた NVD(`a.zip`)の隣のファイルは `a.zip.mask.json` になる。隣のファイルは名前で決まり、機能設計 §2.34.1・§2.34.4 のとおり。

### 5.58. NVD の処理フロー

#### 5.58.1. 開く

1. `Bundle.open` が `readSite` で種類を決め(§4.75.1)、データセットを読む(§4.75.2)。
2. `readSiteModel` は `bundle_<serial>/site_model.json` が無いので階なし(警告なし)、`readSiteMaps` は階なしなので空を返す。
3. CLI は `Bundle` を受けて今の表示をする。

#### 5.58.2. 書き出す

1. CLI の `export`(か、それを起こす使い手)が今の手順で流す。出力とレポートの名前は §4.75.4。
2. `planEntries` と `writeMaskEntries` は元の順で書き、計画に無いエントリは `copyEntry` で写す。定義のファイルを足す処理はそもそも無い。
3. `runExport` が注記を足してレポートを書く(§4.75.3)。CLI は `renderExport` で知らせる。
