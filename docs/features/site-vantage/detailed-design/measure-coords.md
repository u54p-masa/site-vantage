<!-- detailed-design.md の分割パーツ(13. 点をピックして測る計測のうち 13.22。計測の座標系)。節番号(§)は本体の続き。§13.1〜§13.15 は measure.md、§13.16・§13.18 は measure-2.md、§13.17 は measure-map.md、§13.19 は measure-units.md、§13.21 は measure-map-edit.md。目次: ../detailed-design.md -->

### 13.22. 計測の座標系

機能設計 §12.22 の実現。地理基準の形と読みは shared とメイン、proj4 による変換はレンダラ(`view/geo-convert.ts`)に置き、値の文字列は `measure-format.ts` の純関数に寄せる。計測のコントローラ(`measure-controller.ts`)は変えない(ラベルの文字列は従来どおり `setFormatter` で受ける)。

#### 13.22.1. 地理基準の形(`shared/geo-ref.ts`)

| 名前 | 内容 |
|---|---|
| `GeoAffine` | `{name, rx, ry, tx, ty, tz}`。1 つの参照系から親(か根の投影)への平面のアフィン |
| `GeoCrs` | `{code, definition, nadgrid}`。`code` は `EPSG:n`(WKT の根は null)、`definition` は proj4 の文字列か WKT、`nadgrid` は `{name, content(base64)}` か null |
| `SiteGeoRef` | `{version: 1, chain: GeoAffine[], crs: GeoCrs}`。`chain` はサイトの行から根へ当てる順 |
| `parseAffineRefRows(json)` | 一覧の本文を `AffineRefRow` の列へ。配列でなければ null。`id`(数か空でない文字列)と `name`(文字列)の無い行は捨てる。`parent_id` は同じ形でなければ null、`spatial_reference`・`spatial_reference_string` は空でない文字列でなければ null |
| `geoChainOf(rows)` | `type` が `SITE` の最初の行から、親が一覧にあれば親へ、無ければ `spatial_reference`(`sridOf` が読める形)、それも無ければ `spatial_reference_string` を根とする。5 つの係数が有限の数でない行・輪・根に投影が無い・EPSG の形でない名前は null。戻りは `{chain, root}`(`root` は `{kind: 'epsg', code, srid}` か `{kind: 'wkt', wkt}`) |
| `applyAffine(a, p)`・`toProjected(chain, p)` | `[rx·x − ry·y + tx, ry·x + rx·y + ty, z + tz]` を連なりの順に当てる |
| `sridOf(code)` | `EPSG:<1〜9 桁>` の番号、ほかは null |
| `parseProj4Response(json)` | `proj4text`(空でない文字列)が無ければ null。`nadgridname` と `nadgridcontent` が両方そろえば `nadgrid` |
| `isSiteGeoRef(v)`・`parseGeoRefBytes(bytes)` | 版 1・連なりが 1 つ以上で係数がすべて有限・`code` が null か `sridOf` が読める形・`definition` が空でない・`nadgrid` が null か名前の空でない形。読めない JSON・形の違いは null |

#### 13.22.2. メインの読みと PIN の記録

- `SiteSession.readGeoRef(): Promise<SiteGeoRef | null>`: 閉じていれば `aborted` を投げる。オフラインは `OfflineStore.geoRef?.()` の本文を `parseGeoRefBytes` で読む(口が無い・null は null)。接続中は `#fetchGeoRef` の Promise をセッションに持ち、2 回目からは同じものを返す。失敗した Promise は捨て、次の呼び出しで読み直す。
- `#fetchGeoRef`: `GET /api/site/{siteId}/affine_ref_sys`(認証つき)を `#getJson` で読み、`parseAffineRefRows`・`geoChainOf` で連なりを組む。根が WKT なら `{code: null, definition: wkt}`、`EPSG:4326` なら `{code, definition: '+proj=longlat +datum=WGS84 +no_defs'}` で取り寄せない。ほかは `GET /api/transform/proj4?srid={srid}` を読み、`parseProj4Response` が null なら null。
- `#getJson(path)`: 403・404 は本文を捨てて undefined、ほかの失敗の状態は `statusError`、本文は `MAX_API_RESPONSE_BYTES` まで読み、JSON でなければ undefined。通信の失敗は `classifyFetchError` で分けて投げる。
- IPC: `CHANNELS.siteGeoRef = 'site:geo-ref'`。`IpcHandlers.siteGeoRef(handle)` は開いているサイトの `readGeoRef` を `#current` で照合して返し、ブリッジは `siteGeoRef(handle): Promise<Result<SiteGeoRef | null>>`。
- PIN(`pin-job.ts` の現況の集め): `PinSource.readGeoRef?()` があれば読み、`SKIPPABLE`(invalid・unsupported・notFound)は null として続け、ほかは投げる。null でなければ JSON の本文を種類 `geo_ref` の API の記録(差分の確認に比べない `unchecked`)に置き、`siteKeys` に足し、`SiteSnapshot.geoRefSha` に SHA-256 を持つ。
- `pin-ledger.ts`: `SiteSnapshot.geoRefSha?: string | null`。読むときは SHA-256 の形のときだけ持ち、ほかは捨てる(古い PIN は無し)。
- `CacheService.offlineStore(pin).geoRef()`: `geoRefSha` があれば種類 `geo_ref` の記録を PIN の所属で読み、無ければ null。

#### 13.22.3. 変換(`view/geo-convert.ts`)

- 依存: `proj4`(npm、2.22.0 に固定。レンダラの束に入るのでオフラインで動く)。型 `ToGeo` は `shared/measure.ts` に置く(`(p) => [経度, 緯度, 高さ] | null`)。
- `createGeoConverter(ref): GeoConverter | null`: `nadgrid` があれば base64 を解いて `proj4.nadgrid(name, buffer)`、`code` があれば(EPSG:4326 を除き)`proj4.defs(code, definition)` で登録し、`proj4(code, 'EPSG:4326')` を作る(WKT は `proj4(definition, 'EPSG:4326')`)。`to_meter` は登録した定義の値(無ければ 1)。どれかが投げる、またはサイトの原点の変換が有限の数にならなければ null。
- `toGeo(p)`: `toProjected(chain, p)` を `forward({x, y, z})` で写し、`[x, y, (z が有限なら z、無ければ投影の z) × to_meter]`。投げる・有限でなければ null。

#### 13.22.4. 設定と値の文字列

- `shared/measure.ts`: `MEASURE_COORDS = ['site', 'geo']`、型 `MeasureCoords`、`DEFAULT_MEASURE_COORDS = 'site'`、判定 `isMeasureCoords`。`MeasureFormat` に任意の `geo?: ToGeo` を足す(省けばサイト座標)。
- 設定: `settings.json` に `measureCoords` を足す。`AppSettings.measureCoords` は必須で既定は `'site'`。読むときは `isMeasureCoords` でない値を既定へ戻し、知らせない。`SettingsPatch.measureCoords` は `parseSettingsPatch` で `isMeasureCoords` でなければ `invalidArgument` で拒む。`version` は 1 のまま。`SettingsStore.patch` とレンダラの `mergeSettings` は上書きする。
- `measure-format.ts`:

| 関数 | 振る舞い |
|---|---|
| `GEO_DIGITS`・`formatDegree(v)` | 8。`formatNumber(v, 8)` に `°` を空白なしで付ける |
| `GEO_MISSING` | `—` |
| `measureFormatOf(settings, toGeo = null)` | 桁と単位系に、`measureCoords` が `geo` で `toGeo` が null でないときだけ `geo: toGeo` を足す |
| `coordParts(p, d)` | `d.geo` が無ければ `formatCoord` の 3 つ。あれば `d.geo(p)` の経度・緯度を `formatDegree`、高さを `formatCoord(…, d.length, d.units)`。null なら 3 つとも `GEO_MISSING` |
| `pointText(p, d)` | `coordParts` を `, ` でつなぐ |

- `mainValue` のポイントは `pointText`。`createLabelFormatter` の `cursor` は `d.geo` が無ければ `measure.label.cursor`(`x`・`y`・`z`)、あれば `measure.label.cursorGeo`(`lon`・`lat`・`z`)。
- `detailRows`(`measure-panel.ts`)のポイントは `d.geo` が無ければ見出し `measure.value.x`・`y`・`z`、あれば `measure.value.lon`・`lat`・`z` で `coordParts` の 3 つ。`pointN` と円の `center` は `pointText`。

#### 13.22.5. 画面への配線

- `MeasureService`: deps に任意の `geoRef?(handle): Promise<ToGeo | null>`、signal `geo`(既定 null)。`siteChanged` は `geo` を null にし、handle があれば `#loadGeo` を待たずに始める。`#loadGeo` は投げたら null とし、handle が変わっていれば捨てる。
- `app.config.ts`: `geoRef` は `bridge.siteGeoRef(handle)` が ok で値があれば `createGeoConverter` を作り、`(p) => c.toGeo(p)` を返す(どこかで null なら null)。書き出しの `digits` は `measureFormatOf(settings.settings(), measure.geo())`。
- `Viewport`(ラベルの effect)・`FloorMap.#drawMeasure`・`MeasurePanel.format` は `measureFormatOf(settings, measure.geo())` で作る(座標系と地理基準の変化で作り直す)。
- `MeasurePanel`: 単位系の行の下に選択欄 `data-testid="measure-coords"`。選択肢は `MEASURE_COORDS` で、`geo` は `measure.geo()` が null の間 `disabled`、欄の `title` は `measure.coords.unavailable`(null でなければ付けない)。選ばれた値は `coords()`(`format().geo` があれば `geo`、無ければ `site`)。変更は `isMeasureCoords` を満たす値だけを `settings.patch({ measureCoords })` で書く。
- 辞書: `measure.coords.title`・`site`・`geo`・`unavailable`、`measure.value.lon`・`lat`、`measure.label.cursorGeo`、`measure.export.pdfSubtitleGeo` を足す。

#### 13.22.6. 書き出し(`measure-export.ts`・`measure-export.service.ts`)

- `CSV_GEO_HEADER` は `CSV_HEADER` の `x`・`y`・`z` を `lon`・`lat`・`z` にしたもの。`measureCsv(list, units = 'metric', geo?)` は `geo` があれば見出しを `CSV_GEO_HEADER` にし、点ごとに `geo(p)` の経度・緯度を `GEO_DIGITS`、高さを `CSV_DIGITS` の桁で書く(null なら 3 欄とも空)。
- `measurePdfRows` の点の座標は `pointText`。
- `MeasureExportService.run`: CSV に `d.geo` を渡し、PDF の副題は `d.geo` があれば `measure.export.pdfSubtitleGeo`。DXF は `d` から `geo` を外した決め方で `dxfLabel` を作る(図形はもともとサイト座標)。

#### 13.22.7. 単体試験の区分

| 区分 | 対象 | ケース |
|---|---|---|
| 行の読みと連なり | `parseAffineRefRows`・`geoChainOf` | UT-9211〜UT-9213 |
| アフィン・定義・記録の形 | `applyAffine`・`toProjected`・`sridOf`・`parseProj4Response`・`isSiteGeoRef`・`parseGeoRefBytes` | UT-9214〜UT-9216 |
| 変換 | `createGeoConverter` | UT-9217・UT-9218 |
| メインの読み | `SiteSession.readGeoRef` | UT-9219〜UT-9221 |
| PIN の記録 | `runPinJob`・`readPin`・`CacheService.offlineStore` | UT-9222・UT-9223 |
| 設定 | `SettingsStore`・`parseSettingsPatch`・`measureFormatOf` | UT-9224・UT-9225 |
| 値の文字列と詳細 | `coordParts`・`pointText`・`mainValue`・`createLabelFormatter`・`detailRows` | UT-9226・UT-9227 |
| 書き出し | `measureCsv`・`measurePdfRows` | UT-9228 |
| 状態と配線 | `MeasureService.geo`・画面の部品と書き出しの流れの原文・ja / en の辞書 | UT-9229・UT-9230 |
