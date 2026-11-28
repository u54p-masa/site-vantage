<!-- detailed-design.md の分割パーツ(ボリュームごとの処理の方式・強さ・色。1. ファイル構成 1.21. / 2. データ 2.21. / 4. プログラム 4.49.)。目次: ../detailed-design.md -->

### 1.21. ボリュームごとの処理で足す・変えるファイル

機能設計 §3.7〜§3.14・§2.18〜§2.26 の、3D ボリュームごとにパノラマへの処理と点群への処理の、2D マスクごとにパノラマへの処理の方式・強さ・色を持たせ、重なる所を重なりの規則で 1 つに決める変更を受け持つ。プロジェクトファイルの形と前の版の読み替えは §2.6、パノラマと点群の処理の本体は §4.15〜§4.18、道具の行と書き出しのダイアログは §1.16。

```
packages/bundle-editor-app/src/renderer/
  app/strength-input.ts          StrengthInput(強さのスライダーと数値の入力の組。度と cm で共有。§4.49.2)
```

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
| app `edit/mask-ops.ts`・`services/edit-store.service.ts` | 新しいボリューム・2D マスクの既定、処理の変更の書き込み(`setVolumeAttrs`・`setMask2dPanorama`。§4.49.1) |
| app `app/mask-attributes.ts` | 属性の欄(§4.49.3) |
| app `edit/mask-list.ts`・`services/preview.service.ts`・`services/overlay.service.ts`・`view/overlay-layer.ts` | 一覧の表記・プレビュー・重ね表示(§4.49.4) |
| app `app/pano-blur-settings.ts`・`app/export-dialog.ts`・`edit/export-form.ts`・`edit/blur-settings.ts` | 道具の行は選択中のマスクの処理を書き、ダイアログは処理を訊かない(§4.41・§4.42) |
| app `shared/protocol.ts`・`reader/project-ops.ts`・`services/project-store.service.ts` | 読み替えの結果を数だけにし、読み替えた後は保存するまで未保存の印を立てる(§5.37) |

### 2.21. ボリュームの処理の値と重なりの規則

ファイルに書く値(§2.6)は省ける項目を持つので、使う側は `mask/settings.ts` の関数で既定値を埋めた値を受ける。埋めた値の型はレポートの形と同じ。

| 型 | 項目 | 埋め方 |
|---|---|---|
| `PanoramaProcess` | `method`(`gaussian` / `mosaic` / `fill` / `none`)・`strengthDeg`・`fillColor` | `resolveVolumePanorama`: `strengthDeg` は省けば `defaultStrengthDeg(method)`(`gaussian`・`mosaic` は `EXPORT_DEFAULTS` の方式ごとの値、`fill`・`none` は `gaussian` の値)、`fillColor` は省けば `#808080`。色は小文字 |
| `CloudProcessValues` | `method`(`cut` / `blur` / `mosaic` / `fill`)・`strengthCm`・`fillColor` | `resolveVolumePointCloud`: `strengthCm` は省けば 5、`fillColor` は省けば `#808080`。色は小文字 |

- 2D マスクの処理も `resolveVolumePanorama` で埋める(`normalizeMask2d` が呼ぶ)。
- 新しく置くマスクのパノラマへの処理の既定は `newMaskPanorama()`(`EXPORT_DEFAULTS` の方式 `gaussian`、その既定の強さ、`#808080`)。新しく置くボリュームの既定は `newVolumeProcesses()`: パノラマは同じ値、点群は `cut`・5 cm・`#808080`。どちらも引数を取らず、プロジェクトの `export` を見ない。方式・強さ・色は使わないものも省かずに持たせる(方式を戻したときにその値で当てるため。機能設計 §3.7)。
- 重なりの規則の比較: `comparePanoramaProcess(a, b)` は方式の強さ(`fill` > `mosaic` > `gaussian`。`none` は最も弱い)、方式が同じなら強さの差を返し、`fill` どうしは 0 を返す。`compareCloudProcess(a, b)` は `cut` > `fill` > `mosaic` > `blur`、同じなら `strengthCm` の差、`cut`・`fill` どうしは 0。
- 順位: `overlapRanks(items, compare)` は並びの各項目に 1 始まりの順位を振る(大きいほど優先)。比較で 0 の組は並びの後ろを上にする(機能設計 §3.12・§3.13 の「一覧の後ろ」)。全順序なので、画素や点ごとに「当たったものの順位の最大」で 1 つが決まる。パノラマの一覧はボリューム(プロジェクトの並び)→ 2D マスク(`panoRanking`。§4.15)、点群はボリュームの並び(`cloudRanks`。§4.17)。
- 結果とレポートの塗った色: `nvrMask` の結果とレポートの `panoramas[].fills` は `{ ids, rgb }` の配列(§3.6)。2D マスクは色の設定(`fillColor`)が同じものを 1 件にまとめ、平均色は平均色の 2D マスク全部で 1 色にする(機能設計 §3.12)。

### 4.49. ボリュームごとの処理のアプリ

#### 4.49.1. 値の書き込み(edit/mask-ops.ts)

- 新しいボリューム(`newVolume`): 処理は `newVolumeProcesses()` を写し、高さは始めにクリックした点の高さ −0.1 m〜+0.1 m(厚み 0.2 m で点の高さの面を中央にする。`NEW_VOLUME_BELOW`・`NEW_VOLUME_ABOVE`。矩形も多角形も同じ。機能設計 §2.18)。
- 新しい 2D マスク(`newMask2d`): 処理は `newMaskPanorama()` を写す。キーの並びは `id`・`target`・`shape`・`panorama`。
- 2D マスクの処理の変更(`setMask2dPanorama`)は `patchPanorama` で今の値に重ね、変わらなければ同じ値を返す(`EditStore.setMask2dPanorama` が 1 操作にする)。
- 処理の変更は、変える項目だけを `VolumeAttrs` の `panorama`・`pointCloud` に渡し、`patchPanorama`・`patchPointCloud` が今の値に重ねる。キーの順と知らない項目を保ち、値が変わらなければ同じ参照を返す。`setVolumeAttrs` はどの項目も変わらなければ同じ値を返すので、`EditStore` の 1 操作(§2.12)として履歴に入るのは値が変わったときだけになる。
- 方式を変えたとき、強さが前の方式の既定値のままなら新しい方式の既定値に替える(`defaultStrengthDeg`)。使わなくなった強さ・色は消さない。色は小文字で書く。
- 処理の変更は形の鍵(§3.13 の `volumeShapeKey`)を変えないので、数え上げは数え直さない(機能設計 §4.21)。

#### 4.49.2. 強さの入力(StrengthInput)

`app/strength-input.ts` の `be-strength-input`。ぼかす・モザイクの強さを、スライダーと数値の入力の組で受ける共通の部品で、属性の欄・パノラマ表示の道具の行と、点群表示の道具の行(§4.50〜§4.54)が使う。値は持たず、確定した値を出力 `committed` で親へ渡す(書き先と履歴の扱いは親が決める)。

- 入力: `value`(確定済みの値)・`min`・`max`・`step`・`unit`(「°」か「cm」)・`parse`(入力の文字列 → 値か拒否の null。`blur-settings.ts` の `parseStrengthDeg`(0.1〜5.0、0.1 に丸める)か `parseStrengthCm`(1〜30、整数に丸める)。どちらも空・数でない・生の値が範囲の外なら null で、範囲の内の値だけを丸める(丸めてから範囲を見ない。機能設計 §2.21.1))・`disabled`・`slider`(スライダーを出すか)・`sliderWidth`(px)・`testId`。
- 確定の仕方(機能設計 §2.21.1): スライダーは `input` の事象で表示だけを追い(`draft`)、`change`(離した時点)で確定する。数値は Enter で `blur` させ、`blur` で確定する。確定では `parse` に通し、値なら `committed` に渡して表示をその値にし、null なら渡さずに表示を `value` へ戻す。どちらも `draft` を消す。
- 試験の口: スライダー `<testId>-range`、数値 `<testId>-input` の `data-testid`。

#### 4.49.3. 属性の欄(MaskAttributes)

- 3D ボリュームは名前・形・高さの下に、パノラマへの処理(ぼかす / モザイク / べた塗り / 無し のドロップダウン)とその下の行、点群への処理(切り取り / ぼかす / モザイク / べた塗り のドロップダウン)とその下の行を並べる(機能設計 §2.23 の図)。値は `resolveVolumePanorama`・`resolveVolumePointCloud` で埋めた値を出す。
- 下の行: ぼかす・モザイクは `StrengthInput`(スライダーの幅 100 px。パノラマは度、点群は cm)、べた塗りは色の見本と値(押すと `ColorSwatchPicker` を見本の下に開く)、無し・切り取りは空の行(高さを保つ)。
- 変更は `EditStore.setAttrs` に `{ panorama: 変える項目 }` か `{ pointCloud: 変える項目 }` を渡す(§4.49.1。1 操作として履歴に入り、未保存の印が付く)。色の「既定に戻す」は `#808080` を書く。ほかのボリュームと書き出し設定は変えない。
- 欄の幅を `ResizeObserver` で見て、しきい値(`ATTR_SLIDER_MIN_WIDTH`。仮の値)を下回ればスライダーを隠す。
- 2D マスクは形・対象の下に、ボリュームと同じ `ng-template`(`panoProcess`)でパノラマへの処理(ぼかす / モザイク / べた塗り のドロップダウンとその下の行)を出す。変更は `EditStore.setMask2dPanorama`。点群への処理は無い。
- 書き出し中は方式・強さ・色のどれも押せない。
- 試験の口: パノラマの方式 `attr-panorama`・強さ `attr-pano-strength`(`testId`)・色 `attr-pano-fill-color`、点群の方式 `attr-point-cloud`・強さ `attr-cloud-strength`(`testId`)・色 `attr-cloud-fill-color`。2D マスクのパノラマへの処理はボリュームと同じ口。

#### 4.49.4. 一覧の表記・重ね表示・プレビュー・数え上げ

- 一覧(`mask-list.ts` の `maskListItems`): ボリュームの「処理」は点群への処理とパノラマへの処理の方式の表示名を「・」でつなぐ。ツールチップは「点群: 〜 / パノラマ: 〜」で、値を添える(`cloudValueText`・`panoramaValueText`: ぼかす・モザイクは強さ(度は小数 1 桁、cm は整数)、べた塗りは色(平均色は「平均色」)、切り取り・無しは方式だけ)。2D マスクの「処理」はそのマスクのパノラマへの処理の方式の表示名、ツールチップは「パノラマ: 〜」。範囲の文言は、パノラマへの処理が「無し」のボリュームに「(パノラマ: 無し)」を添える。左の一覧の「● N」は「無し」以外のボリュームを数える。
- 重ね表示(`OverlayService`): 求め直しの鍵はボリュームの id・形の鍵・パノラマへの処理が「無し」か(機能設計 §2.21。「無し」以外の方式どうし・強さ・色・点群への処理の変更では求め直さない)。描き方は「無し」なら灰色の輪郭だけ(`overlay-layer.ts`)。
- プレビュー(`PreviewService`): 「無し」以外のボリュームとその地点の 2D マスクを、それぞれの処理の値と一緒に `maskPreview` へ送る。core の `PanoramaMaskSession.preview` も「無し」を除き、書き出しと同じ順位・処理の組で作る(§4.15・§4.16)。処理の値の変更は値の変化として作り直しの契機になる(§5.24)。
- 数え上げ: 処理を見ない(渡したボリュームを当てるものとして数える。§3.12)ので変えない。

#### 4.49.5. 読み替えとの関係

- アプリが書くボリューム・2D マスクは、方式・強さ・色を省かずに書く(§4.49.1)。前の版のファイルを開くと、core が読み替えた版 3 の値(処理はどれも 3 つの値を持つ)を受ける(§5.37)。
