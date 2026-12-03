<!-- detailed-design.md の分割パーツ(ボリュームごとの処理の方式・強さ・色。1. ファイル構成 1.21. / 2. データ 2.21.。アプリの 4.49. は手順 5 で消した)。目次: ../detailed-design.md -->

### 1.21. ボリュームごとの処理で足す・変えるファイル

機能設計 §3.7〜§3.14 の、3D ボリュームごとにパノラマへの処理と点群への処理の、2D マスクごとにパノラマへの処理の方式・強さ・色を持たせ、重なる所を重なりの規則で 1 つに決める変更を受け持つ。プロジェクトファイルの形と前の版の読み替えは §2.6、パノラマと点群の処理の本体は §4.15〜§4.18。アプリの側(属性の欄・一覧・道具の行・書き出しのダイアログ)はアプリ(手順 5 で消した)の範囲で、SiteVantage の詳細設計 §73 が持つ。

変えるファイル:

| ファイル | 変えること |
|---|---|
| core `project/schema.ts`・`project/migrate.ts` | 版 3 のスキーマと、版 1・2 のスキーマ・読み替え(§2.6) |
| core `mask/settings.ts` | ボリュームの処理の解決・新しいボリュームの既定・重なりの規則の比較と順位(§2.21)。幾何の入口(§1.9)から解決と既定の 5 つ(`resolveVolumePanorama`・`resolveVolumePointCloud`・`newMaskPanorama`・`newVolumeProcesses`・`defaultStrengthDeg`)を出す |
| core `mask/types.ts`・`mask/normalize.ts` | 計画のボリューム・2D マスクに既定値で埋めた処理を持たせる(形だけが要る所は `normalizeMask2dShape`)。結果とレポートの形(`fills`・`masks2d[]`・版 3) |
| core `mask/plan.ts`・`pipeline/cloud-group.ts` | ボクセルの格子・集計の対象・平均色をボリュームごとの値で決める(§4.12・§5.10) |
| core `mask/pano-mask.ts`・`mask/pano-session.ts` | 順位・画素ごとに選ぶマスク・処理の組ごとのぼかし・塗った色の記録(§4.15・§4.16)。プレビューは「無し」を除く |
| core `mask/cloud-mask.ts` | 塗るボリュームを順位で選ぶ(§4.17) |
| core `mask/report.ts`・`errors.ts`・`pipeline/pipeline.ts` | レポートの版 3(§3.6)。読み替えの警告は `PROJECT_LEGACY_MIGRATED` の 1 つ(§3.3) |
| cli `commands/export.ts`・`i18n/ja.json` | ボリュームの表にパノラマへの処理と点群への処理の列、2D マスクの表(§3.7) |

### 2.21. ボリュームの処理の値と重なりの規則

ファイルに書く値(§2.6)は省ける項目を持つので、使う側は `mask/settings.ts` の関数で既定値を埋めた値を受ける。埋めた値の型はレポートの形と同じ。

| 型 | 項目 | 埋め方 |
|---|---|---|
| `PanoramaProcess` | `method`(`gaussian` / `mosaic` / `fill` / `none`)・`strengthDeg`・`fillColor` | `resolveVolumePanorama`: `strengthDeg` は省けば `defaultStrengthDeg(method)`(`gaussian`・`mosaic` は `EXPORT_DEFAULTS` の方式ごとの値、`fill`・`none` は `gaussian` の値)、`fillColor` は省けば `#808080`。色は小文字 |
| `CloudProcessValues` | `method`(`cut` / `blur` / `mosaic` / `fill`)・`strengthCm`・`fillColor` | `resolveVolumePointCloud`: `strengthCm` は省けば 5、`fillColor` は省けば `#808080`。色は小文字 |

- 2D マスクの処理も `resolveVolumePanorama` で埋める(`normalizeMask2d` が呼ぶ)。
- 色の直し方 `fillColorRgb(fillColor)`: `average` なら null(平均色は集計で決める)、パノラマの模様の `secret` なら地の白 `[255, 255, 255]`、`#rrggbb`(16 進 6 桁。大文字小文字を問わない)なら 8 ビットの `[r, g, b]`、それ以外の書き方は `RangeError` を投げる(検査を通った値しか来ない前提で、来たら呼び手の誤り)。既定値(`fillColor` の `#808080`・`strengthCm` の 5)と強さ(cm)の範囲(1〜30)の定数も `mask/settings.ts` に置き、幾何の入口(§1.9)から出す。もとはアプリの道具の行のパーツ(§1.16。手順 5 で消した)に書いた決まり。
- 新しく置くマスクのパノラマへの処理の既定は `newMaskPanorama()`(`EXPORT_DEFAULTS` の方式 `gaussian`、その既定の強さ、`#808080`)。新しく置くボリュームの既定は `newVolumeProcesses()`: パノラマは同じ値、点群は `cut`・5 cm・`#808080`。どちらも引数を取らず、プロジェクトの `export` を見ない。方式・強さ・色は使わないものも省かずに持たせる(方式を戻したときにその値で当てるため。機能設計 §3.7)。
- 重なりの規則の比較: `comparePanoramaProcess(a, b)` は方式の強さ(`fill` > `mosaic` > `gaussian`。`none` は最も弱い)、方式が同じなら強さの差を返し、`fill` どうしは 0 を返す。`compareCloudProcess(a, b)` は `cut` > `fill` > `mosaic` > `blur`、同じなら `strengthCm` の差、`cut`・`fill` どうしは 0。
- 順位: `overlapRanks(items, compare)` は並びの各項目に 1 始まりの順位を振る(大きいほど優先)。比較で 0 の組は並びの後ろを上にする(機能設計 §3.12・§3.13 の「一覧の後ろ」)。全順序なので、画素や点ごとに「当たったものの順位の最大」で 1 つが決まる。パノラマの一覧はボリューム(プロジェクトの並び)→ 2D マスク(`panoRanking`。§4.15)、点群はボリュームの並び(`cloudRanks`。§4.17)。
- 結果とレポートの塗った色: `nvrMask` の結果とレポートの `panoramas[].fills` は `{ ids, rgb }` の配列(§3.6)。2D マスクは色の設定(`fillColor`)が同じものを 1 件にまとめ、平均色は平均色の 2D マスク全部で 1 色にする(機能設計 §3.12)。
