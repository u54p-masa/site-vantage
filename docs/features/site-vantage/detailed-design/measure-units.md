<!-- detailed-design.md の分割パーツ(13. 点をピックして測る計測のうち 13.19。計測の単位系)。節番号(§)は本体の続き。§13.1〜§13.15 は measure.md、§13.16 は measure-2.md、§13.17 は measure-map.md、§13.18 は measure-2.md。目次: ../detailed-design.md -->

### 13.19. 計測の単位系

機能設計 §12.19 の実現。値の文字列は `measure-format.ts` の純関数に寄せ、計測のコントローラ(`measure-controller.ts`)は変えない(ラベルの文字列は従来どおり `setFormatter` で受ける)。

#### 13.19.1. 型と設定

- `shared/measure.ts`: `MEASURE_UNITS = ['metric', 'imperial']`、型 `MeasureUnits`、`DEFAULT_MEASURE_UNITS = 'metric'`、判定 `isMeasureUnits`。値の文字列の決め方 `MeasureFormat` は `MeasureDigits` に任意の `units` を足した形で、`units` を省けばメートル法とする(桁だけを渡す既存の呼び手はメートル法のまま)。
- 設定: `settings.json`(§2.1)に `measureUnits` を足す。`AppSettings.measureUnits` は必須で既定は `'metric'`。読むときは `isMeasureUnits` でない値(無い・知らない文字列・型違い)を既定へ戻し、知らせない。`SettingsPatch.measureUnits` は `parseSettingsPatch` で `isMeasureUnits` でなければ `invalidArgument` で拒む。`version` は 1 のまま。`SettingsStore.patch` とレンダラの `mergeSettings` は他の項目と同じく上書きする。

#### 13.19.2. 値の文字列(`measure-format.ts`)

| 関数 | 振る舞い |
|---|---|
| `METERS_PER_FOOT` | 0.3048 |
| `toLengthUnit(m, units)`・`toAreaUnit(m2, units)` | `imperial` なら `m / 0.3048`・`m2 / 0.3048²`、ほかはそのまま |
| `lengthUnit(units)`・`areaUnit(units)` | `m`・`m²` か `ft`・`ft²` |
| `formatLength`・`formatSignedLength`・`formatArea(value, digits, units = 'metric')` | 換えた値を `formatNumber`・`formatSigned` で丸め、空白と単位を付ける |
| `formatCoord(value, digits, units)` | 座標の 1 成分。換えた値を丸め、単位を付けない |
| `formatAngle` | 変えない(° を空白なしで付ける) |
| `measureFormatOf(settings)` | 設定の `measureDigits` と `measureUnits` から `MeasureFormat` を作る |

- `mainValue(v, d: MeasureFormat)` は長さ・面積・座標を `d.units` で換える。`createLabelFormatter(d: MeasureFormat, t)` は区間・合計・直交の辺・円の半径・断面の幅のラベルとカーソルの座標(`cursor`。§13.18)を `d.units` で作る。
- −0 を 0 と書く扱い(§13.8)は換えた後の丸めに当てる。

#### 13.19.3. 書き出し(`measure-export.ts`・`measure-export.service.ts`)

- `mainNumber(v, units = 'metric')` は長さを `ft`、面積を `ft2` へ換えた値と単位(型 `MeasureCsvUnit` = `m`・`m2`・`ft`・`ft2`・`deg`)を返す。
- `measureCsv(list, units = 'metric')` は `value`・`unit` だけを単位系で書き、`x`・`y`・`z` はサイト座標(m)のまま書く。
- `valueText`・`dxfLabel`・`measurePdfRows` は `MeasureFormat` を受ける。PDF の点の座標は `formatCoord` で単位系の数にする。`measureDxf` の図形の座標と文字の高さは変えない。
- `MeasureExportDeps.digits()` は `MeasureFormat` を返す(`app.config.ts` が `measureFormatOf(settings.settings())` を渡す)。`run` は CSV に `d.units`、PDF の副題(`measure.export.pdfSubtitle`)に `unit: lengthUnit(d.units)` を渡す。

#### 13.19.4. 画面への配線

- `Viewport`: ラベルの文字列を作る effect で `measureFormatOf(settings)` を読み、`createLabelFormatter` に渡す(単位系の変化でも作り直して `setFormatter` へ渡す)。
- `FloorMap.#drawMeasure`: 地図のラベルを `createLabelFormatter(measureFormatOf(settings), …)` で作る(設定の signal を読むので、単位系を変えると描き直す)。
- `MeasurePanel`: `format`(computed の `measureFormatOf`)で一覧の行の `mainValue` と `detailRows(m, d: MeasureFormat, t)` を作る。単位系の選択欄(`data-testid="measure-units"`)の変更で、`isMeasureUnits` を満たす値だけを `settings.patch({ measureUnits })` で書く。桁の選択肢の文字列は純関数 `digitStepText(key, n, units)`(`0.001 ft`・`0.01 ft²`・`0.1°`。値を換えない)。
- `MeasureSectionBand`: カーソルの値は `formatLength(…, digits, units)`。目盛りは `k = toLengthUnit(1, units)` として、刻みを `tickStep(sx / k)`・`tickStep(sy / k)`、目盛りの値を `ticks(lo × k, hi × k, step)`、位置を `toPx(v, t / k, …)` で求める。軸の見出し(`measure.section.axisT`・`measure.section.axisZ`)に `{unit}` で単位を差し込む。言語・単位系が変わったら描き直す。
- 辞書: `measure.units.title`・`measure.units.metric`・`measure.units.imperial` を足し、`measure.section.axisT`・`measure.section.axisZ`・`measure.export.pdfSubtitle` の単位を `{unit}` にする。

#### 13.19.5. 単体試験の区分

| 区分 | 対象 | ケース |
|---|---|---|
| 換算と記号 | `toLengthUnit`・`toAreaUnit`・`lengthUnit`・`areaUnit` | UT-9091 |
| 文字列 | `formatLength`・`formatSignedLength`・`formatArea`・`formatCoord` | UT-9092 |
| 主な値とラベル | `mainValue`・`createLabelFormatter` | UT-9093・UT-9094 |
| 設定から組む | `measureFormatOf` | UT-9095 |
| 詳細と桁の選択肢 | `detailRows`・`digitStepText` | UT-9096・UT-9097 |
| 書き出し | `mainNumber`・`measureCsv`・`dxfLabel`・`measurePdfRows` | UT-9098〜UT-9100 |
| 設定 | `parseSettingsPatch`・`SettingsStore`・`SettingsService` | UT-9101〜UT-9103 |
| 配線と辞書 | 書き出しの流れ・画面の部品の原文・ja / en の辞書 | UT-9104〜UT-9106 |
