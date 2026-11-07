<!-- detailed-design.md のパーツ(§47 点群の表示の設定)。節番号(§)は通し番号。目次: ../detailed-design.md -->

## 47. 点群の表示の設定

上位は機能設計 §47(functional-design/cloud-settings.md)。移植元は bundle-editor の `services/cloud-settings.service.ts`(値と preset)・`view/cloud-material.ts`(点の色と不透明度)・`view/cloud-depth.ts`(エッジの強調)・`view/lod-selector.ts`(詳細度と最小ノードサイズ)。点の大きさの式(§12.13)・背景色(§12.14)・上限(§2.6)は今のまま。

### 47.1. ファイル構成

| ファイル | 変えること |
|---|---|
| `src/shared/cloud-display.ts`(新) | 点の色・点の透明度・表示クオリティの値と範囲、preset、設定の読み直し・変更の検証、preset と値の変更から送る変更を組む純関数、データセットの色 |
| `src/shared/bridge-api.ts` | `AppSettings`・`SettingsPatch`・`DEFAULT_SETTINGS` に `pointColorMode`・`edl`・`pointTransparency`・`cloudQuality` を足し、`parseSettingsPatch` で受ける |
| `src/main/settings-store.ts` | `normalizeSettings` で 4 項目を読み直し(無い・不正は既定)、`patch` で当てる |
| `src/renderer/services/settings.service.ts` | `mergeSettings` で 4 項目を当てる。`stepDownBudget` は表示クオリティをカスタムにする |
| `src/renderer/view/cloud-material.ts` | 共有の `uColorMode`・`uOpacity`、ノードごとの `uDatasetColor`。`setMaterialTranslucent`・`setMaterialDatasetColor` |
| `src/renderer/view/cloud-edl.ts`(新) | エッジの強調の式(純関数)とシェーダ、描き方の `CloudEdlPass` |
| `src/renderer/view/view-engine.ts` | 描くときに `CloudEdlPass` を通す。`setEdl(root | null)` |
| `src/renderer/view/lod-selector.ts` | `select` に段の上限と最小ノードサイズ(`LodLimits`)を足す |
| `src/renderer/view/cloud-view.ts` | `setColorMode`・`setDatasets(ids, colors)`・`setPointOpacity`・`setLodLimits`・`setRangeFar` |
| `src/renderer/view/site-fit.ts` | 範囲の遠い面 `rangeFar`・箱までの距離 `boxDistance` |
| `src/renderer/view/site-view-controller.ts` | `setCloudDisplay`(点の色・不透明度・エッジの強調・表示クオリティ)と範囲の遠い面、`setDatasets(ids, colors)`、試験の口 `cloudDisplayProbe` |
| `src/renderer/services/site.service.ts` | `setDatasets` にデータセットの色の表を渡す |
| `src/renderer/app/display-panel.ts` | 区画の項目と並び(機能設計 §47.2) |
| `src/renderer/app/dataset-list.ts` | データセットの色の間、行に色の見本 |
| `src/renderer/app/viewport.ts` | 設定の effect に 4 項目を足し、試験の口に `cloudDisplay` を足す |
| `src/shared/test-probe.ts` | `CloudDisplayProbe` |
| `src/renderer/i18n/{ja,en}.json` | `settings.*` の文言 |

### 47.2. `cloud-display.ts`

```ts
export const POINT_COLOR_MODES = ['rgb', 'dataset', 'mono'] as const; // mono は単色(X-Ray。2026-11-07)
export type PointColorMode = (typeof POINT_COLOR_MODES)[number];
export const POINT_COLOR_MODE_DEFAULT: PointColorMode = 'rgb';
/** 点の透明度(%)。 */
export const POINT_TRANSPARENCY = { min: 0, max: 95, step: 5, default: 0 } as const;
export const EDL_DEFAULT = false;
/** preset(bundle-editor の CLOUD_QUALITY_PRESETS と同じ値)。 */
export const CLOUD_QUALITY_PRESETS = { highPerformance: { range: 75, maxDepth: 6, budget: 4_000_000 }, balanced: { range: 150, maxDepth: 8, budget: 8_000_000 }, highQuality: { range: 300, maxDepth: 12, budget: 40_000_000 }, outdoor: { range: 1000, maxDepth: 6, budget: 8_000_000 } } as const;
export type CloudQualityPreset = keyof typeof CLOUD_QUALITY_PRESETS;
export type CloudQualityState = CloudQualityPreset | 'custom';
export const CLOUD_QUALITY_PRESET_IDS: readonly CloudQualityPreset[];
export const CLOUD_RANGE = { min: 20, max: 1000, step: 1 }; export const CLOUD_DEPTH = { min: 0, max: 12, step: 1 }; export const CLOUD_MIN_NODE_PIXELS = { min: 0, max: 1000, step: 10 };
export const MIN_NODE_PIXELS_DEFAULT = 50;
export interface CloudQualitySettings { readonly preset: CloudQualityState; readonly range: number; readonly maxDepth: number; readonly minNodePixels: number }
export const DEFAULT_CLOUD_QUALITY: CloudQualitySettings; // balanced・150・8・50
/** 値を範囲の端と近い刻みへ丸める(数でなければ null)。 */
export function normalizeQualityValue(value: number, range: QualityValueRange): number | null;
/** 入力の文字列 → 丸めた値(空・数でなければ null)。 */
export function parseQualityValue(text: string, range: QualityValueRange): number | null;
/** 範囲の中で刻みに合う値か。 */
export function isQualityValue(v: unknown, range: QualityValueRange): v is number;
export const isPointColorMode: (v: unknown) => v is PointColorMode;
export const isPointTransparency: (v: unknown) => v is number;
export const isCloudQualityState: (v: unknown) => v is CloudQualityState;
/** 設定ファイルの値を項目ごとに確かめる(不正・無い項目は既定)。 */
export function readCloudQuality(v: unknown): CloudQualitySettings;
/** settings:update の cloudQuality(項目ごと。知らないキー・不正な値は null)。 */
export function parseCloudQualityPatch(v: unknown): Partial<CloudQualitySettings> | null;
/** preset を選んだときの変更(範囲・詳細度・上限。最小ノードサイズは変えない)。知らない ID は null。 */
export function presetPatch(id: string): { readonly cloudQuality: Partial<CloudQualitySettings>; readonly pointBudget: number } | null;
/** 範囲・詳細度・最小ノードサイズの 1 つを変えたときの変更(丸めた値が今と同じ・数でなければ null。違えばカスタム)。 */
export function qualityValuePatch(current: CloudQualitySettings, key: 'range' | 'maxDepth' | 'minNodePixels', value: number): { readonly cloudQuality: Partial<CloudQualitySettings> } | null;
/** 上限を替えたときの変更(今と違えばカスタムにする)。 */
export function budgetPatch(currentBudget: number, budget: number): { readonly pointBudget: number; readonly cloudQuality?: Partial<CloudQualitySettings> };
/** 不透明度 = 1 − 透明度 ÷ 100。 */
export function pointOpacity(transparency: number): number;
/** 単色(X-Ray)の点の色: 背景の相対輝度が 0.5 を超えれば黒 #000000、そうでなければ白 #ffffff(2026-11-07)。 */
export const MONO_POINT_COLORS = { onDark: '#ffffff', onLight: '#000000' } as const;
export function monoPointColor(background: string): string;
/** データセットの色(bundle-editor の DEFAULT_DATASET_COLORS と同じ 10 色)。 */
export const DEFAULT_DATASET_COLORS: readonly string[];
/** 位置の色(10 で割った余り)。 */
export function datasetColorOf(position: number): string;
/** データセットの並び(全部。状態を問わない)→ ID ごとの色。 */
export function datasetColorMap(ids: readonly number[]): Map<number, string>;
/** '#rrggbb' → 各成分 0〜1。 */
export function datasetColorRgb(hex: string): [number, number, number];
```

- 上限の選び口は `SETTINGS_LIMITS.pointBudget.options`(= `pane-display.ts` の `POINT_BUDGET_OPTIONS`。同じ値を単体試験で突き合わせる)のまま。preset の上限(400 万・800 万・4,000 万)はその中にある。
- 点群表示のプリセット(`pane-display.ts`。2026-11-07): `DISPLAY_PRESETS = { color: { pointColorMode: 'rgb', pointTransparency: 0, pointSizeMode: 'attenuated', attenuatedPointSize: 0.3 }, dataset: { pointColorMode: 'dataset', …同じ }, xray: { pointColorMode: 'mono', pointTransparency: 99, pointSizeMode: 'fixed', pointSize: 1 } }`、`DISPLAY_PRESET_IDS`、`displayPresetPatch(id): PaneDisplayPatch | null`、`matchingDisplayPreset(d): DisplayPresetId | null`(プリセットの持つ項目が全部同じ値のものを返す。背景色・エッジの強調・上限・表示クオリティは見ない)。

### 47.3. 設定の保存と読み直し

- `AppSettings` に `pointColorMode: PointColorMode`・`edl: boolean`・`pointTransparency: number`・`cloudQuality: CloudQualitySettings` を足す。`SettingsPatch` は `pointColorMode?`・`edl?`・`pointTransparency?`・`cloudQuality?: Partial<CloudQualitySettings>`。
- `parseSettingsPatch`: `pointColorMode` は 2 つの値、`edl` は真偽、`pointTransparency` は `isPointTransparency`(0〜99 の 1 刻み)、`cloudQuality` は `parseCloudQualityPatch`(キーは `preset`・`range`・`maxDepth`・`minNodePixels` だけ。`preset` は 4 つの ID か `custom`、値は `isQualityValue`)。合わなければ変更の全体を拒む(今の項目と同じ)。
- `normalizeSettings`: 4 項目を項目ごとに確かめ、無い・不正は既定(`rgb`・`false`・0・`DEFAULT_CLOUD_QUALITY` の項目ごと)。版は 1 のまま(前の版のファイルは 4 項目を持たないので既定になる)。
- `SettingsStore.patch`・`mergeSettings`: `cloudQuality` は `{ ...cur.cloudQuality, ...patch.cloudQuality }`、他の 3 つは `patch.x ?? cur.x`。
- `SettingsService.stepDownBudget`: プライマリの上限の 1 段下 `next`(`lowerBudget` = `pane-display.ts` の `lowerPointBudget`)と、`center-layout.ts` の `lowerPaneBudgets(center)`(3D 表示の副ペインごとに `display.pointBudget` を 1 段下げて `cloudQuality.preset` を `custom` に。どれも下げられなければ同じ参照)を求め、どちらも変わらなければ偽。変わった分だけ `{ pointBudget: next, cloudQuality: { preset: 'custom' }, center }` を 1 回の変更で送る(2026-11-07 に副ペインも対象にした)。

### 47.4. 点の材質と描き方

- 共有の uniform に `uColorMode`(0 カラー、1 データセットの色、2 単色)・`uMonoColor`(単色の色。既定 白。2026-11-07)・`uOpacity`(既定 1)、ノードの uniform に `uDatasetColor`(`Color`)を足す。頂点のシェーダは `vColor = uColorMode == 1 ? uDatasetColor : uColorMode == 2 ? uMonoColor : color`。`CloudView.setMonoColor(hex)` は `uMonoColor` を書くだけ。フラグメントは `gl_FragColor = vec4(vColor, uOpacity)`。
- `createCloudMaterial(shared, hasNormals, datasetColor)`。`setMaterialTranslucent(material, on)`: 透明・深度を書かない・`needsUpdate`(同じなら何もしない)。`setMaterialDatasetColor(material, rgb)`。
- `CloudView.setColorMode(mode)`: `uColorMode` を書くだけ。`setDatasets(ids, colors?)`: `colors`(ID → '#rrggbb'。無ければ ids の位置の色)を覚え、Points を作るときに材質へ渡す。`setPointOpacity(opacity)`: `uOpacity` を書き、載っている全ノードの材質を `setMaterialTranslucent(material, opacity < 1)`。新しく作る Points にも同じく当てる。`setLodLimits(limits)`: 次の `update` で `select` に渡す。
- `LodSelector.select(view, trees, budget, crop, ceiling, limits = LOD_LIMITS_DEFAULT)`: `name.length − 1 > limits.maxDepth` を選ばず、子は `pixels >= limits.minNodePixels` のときだけ候補にする。`LOD_LIMITS_DEFAULT` は `{ maxDepth: MAX_NODE_DEPTH, minNodePixels: MIN_NODE_PIXELS }`(今の 8・50)。

### 47.5. エッジの強調(`cloud-edl.ts`)

bundle-editor の `cloud-depth.ts` のエッジの強調の分(`CLOUD_EDL`・`viewDepth`・`edlDepth`・`edlOrthoRef`・`edlRadius`・`edlOffsets`・`edlResponse`・`edlShade`・`edlShadeAt`・`EDL_FRAGMENT_SHADER`・`needsTarget`・`createDepthTarget`)を同じ式・同じ値で移す。編集の層へ深度を渡す分(点群の裏の判定)は移さない。

```ts
export class CloudEdlPass {
  constructor(factory?: TargetFactory);
  /** 掛ける点群の根(シーンの直下の子。null で切る)。 */
  setEdl(cloud: Object3D | null): void;
  get edl(): boolean;
  get target(): WebGLRenderTarget | null;
  /** 切っている・根が見えていない(パノラマの表示)なら renderer.render を 1 回。掛けるなら §47.5 の 3 段。 */
  render(renderer: EdlPassRenderer, scene: Scene, camera: PerspectiveCamera | OrthographicCamera): void;
  dispose(): void;
}
```

- 掛ける描き方: (1) シーンの直下の子のうち根だけを見せて描画先(色は MSAA 4、深度は 24 ビットのテクスチャ)へ描き、子の見え方を戻す。(2) 全面の四角に `EDL_FRAGMENT_SHADER`(色に陰を掛け、`gl_FragDepth` に描画先の深度を書く)を当てて画面へ描く。(3) 根を隠し、`scene.background` を null、`autoClear` を偽にしてシーンを描き、元へ戻す。
- 描画先は描く面の大きさ(`getDrawingBufferSize`)が変わったら作り直し、切ったら捨てる。
- `ViewEngine` は `#edl = new CloudEdlPass()` を持ち、描く関数を `this.#edl.render(this.renderer, this.scene, this.cameras.activeCamera)` にする。`setEdl(cloud)` は渡して描き直しを求める。`dispose` で捨てる。

### 47.6. `SiteViewController` と区画

```ts
export interface CloudDisplay { readonly colorMode: PointColorMode; readonly opacity: number; readonly edl: boolean; readonly quality: CloudQualitySettings }
setCloudDisplay(d: CloudDisplay): void;
cloudDisplayProbe(): CloudDisplayProbe;
```

- ペインごとの表示設定(2026-11-07): プライマリは従来どおり `setCloudDisplay`・`setPointSize`・`setBackground` で AppSettings の値を当てる。副ペインは `Pane3d` が描く直前(`SubViewFrame.before`)に共有の uniform(`uFixedPx`・`uAttenuated`・`uAttenuatedSize`・`uColorMode`・`uOpacity`・`uRangeFar`)と不透明度(`setPointOpacity`。違うときだけ)と `scene.background` をそのペインの `display` に差し替え、`after` で戻す。エッジの強調は `SubViewFrame.edlCloud`(`edl && 不透明` なら点群の根、違えば null。省けばプライマリと同じ)で副ペインごとの `CloudEdlPass` に当てる。範囲・詳細度・最小ノードサイズは `LodCamera.limits`(`PaneView.lodView` の第 3 引数)で選び直しに渡し、`LodSelector.select` はカメラごとの `limits`(無ければ引数の `limits`)で範囲(`maxDistance`)・段の上限(`maxDepth`。超えた段はそのカメラに見えない扱い)・最小ノードサイズ(`minNodePixels`。どれかのカメラで半径が足りれば子を候補に入れる)を見る。副ペインの範囲は透視のカメラのときだけ `rangeFar(視点, サイトの箱, range)`。印の遮蔽 `markerOcclusion` は `PaneDisplay` の 9 項目めで、プライマリは AppSettings の同じ項目(`PanoViewController.setOcclusion`)、副ペインは `SubViewFrame.marks.occlude`(§58.7)。入切は帯のアイコンボタン(プライマリは `patchDisplay({ markerOcclusion })`、副ペインは操作 `{ kind: 'occlusion' }` → `Pane3d` が `mergePaneDisplay` で `viewChange({ display })`)。上限 `pointBudget` も 10 項目め(2026-11-07 ユーザー指示。全ペイン共通の項目は無くなり `SharedDisplay` を除いた): プライマリは AppSettings の `pointBudget`(`CloudView.setBudget`)、副ペインは `PaneView.lodView` の第 4 引数 → `LodCamera.budget`。`LodSelector.select` は複数のカメラのどれかが `budget` を持てば、カメラごとに自分の上限(無ければ引数の `budget`)で選んで和を取る(`mergeResults`: 同じノードは重みの大きい方、重みの大きい順。proxy も和)。1 つのカメラなら自分の `budget` で選ぶ。`CloudView.updateViews` はカメラの `budget` の最大を控え、控えを捨てる目安(`NodeCache.evict` の budget)は `max(プライマリの上限, その最大)`。単色の色はプライマリが `CloudDisplay.monoColor`(`Viewport` が `monoPointColor(background)`)、副ペインが `before` で `setMonoColor(monoPointColor(display.background))`(`uMonoColor` を控えて `after` で戻す)。
- `setCloudDisplay`: CloudView の `setColorMode`・`setPointOpacity`・`setLodLimits({ maxDepth, minNodePixels })` と、ViewEngine の `setEdl(d.edl && d.opacity === 1 ? 点群の根 : null)`。範囲を覚えて `#updateFar()`。詳細度・最小ノードサイズ・範囲が変わったら `reselectNow()`、他は `requestRender()`。
- `#updateFar`: 今の遠い面は変えない。`#cameraKind === 'firstPerson'` なら `rangeFar(視点, サイトの箱, range)`(`boxDistance(視点, 箱) + range`。箱の中は距離 0。`near + 1` を下回らない。`site-fit.ts` の純関数)を求め、遠い面より近ければ CloudView の `setRangeFar(値)`、そうでなければ `setRangeFar(null)`。`setRangeFar` は共有の `uRangeFar`(頂点のシェーダが透視で `-mvPosition.z > uRangeFar` の点を描かない。0 は切らない)と、`LodSelector.select` の `limits.maxDistance`(透視で、外接球の中心までの距離 − 半径がこれより遠いノードを視野の外と同じく扱う)を置く。平面図は平行投影なので当たらない。`setCamera` でも呼び直す。
- `setDatasets(ids, colors?)`: CloudView の `setDatasets(ids, colors)` へ渡す。`SiteService` は `datasetColorMap(this.datasets().map((d) => d.id))` を渡す(行が後から表示できなくなっても色の位置は変えない)。
- `cloudDisplayProbe()`: `{ colorMode, datasetColors(ID → 色), opacity, translucent(不透明でないノードの数), edl(ViewEngine が掛けているか), maxDepth, minNodePixels, range, rangeApplied, far(範囲の奥行き。当てていなければ遠い面), maxSelectedDepth(選んだノードの最も深い段) }`。
- `DisplayPanel`(2026-11-07 に作り直し): 入力は `display: PaneDisplay` と `dollhouse: DollhouseRow | null`(既定 null。2026-11-07 に足した)、出力は `displayChange: PaneDisplayPatch` と `dollhouseChange: boolean`。`dollhouse` を渡したときだけ「エッジの強調」の上にチェックボックスの行 `view-dollhouse-toggle`(名前 `view.dollhouseDisplay`、`[checked]` は `on`、`[disabled]` は `disabled`)を出し、変えると `dollhouseChange` に checked を出す(ドールハウスは PaneDisplay でなく視点の状態なので patch に入れない。center-layout 詳細設計 §58.17)。`DisplayPopover` も同じ入力と出力を通す。右パネルの区画(`primary-display-panel.ts`)は渡さない。機能設計 §47.2 の並びで、「点群品質の設定」→ 表示クオリティのプリセットの格子(`.shortcut-grid.cols-4` の `.shortcut`。`model3d-ops-panel.ts` の `.mode-shortcut-grid`・`.reloc-btn` と同じ 44 px の段・4 px の隙間・アイコン 18 px の下に 10 px の文字・押した見た目は強調色の枠と 18 % の地)→ 「詳細設定」(`qualityOpen`。範囲・詳細度・最小ノードサイズ・上限)→ 「点群表示の設定」→ 点群表示のプリセットの格子(`.cols-3`。押した見た目は `matchingDisplayPreset(display)`)→ 「詳細設定」(`displayOpen`。点の色 3 つ・透明度・点の大きさの方式・点の大きさ)→ エッジの強調・背景色。preset は `presetPatch`、点群表示のプリセットは `displayPresetPatch`、上限は `budgetPatch(display.pointBudget, 値)`、範囲・詳細度・最小ノードサイズは `qualityValuePatch`(null なら送らず、数値の入力を今の値へ戻す)。透明度と 3 つの値はスライダの `change` と数値の入力の `change` で確定する(スライダの `input` は数値の表示だけ替える)。2 つの「詳細設定」の開閉は部品の signal(保存しない)。ロケーションマーカーの遮蔽はパネルに置かない。
- `DatasetList`: `settings.pointColorMode === 'dataset'` の間、表示できる行のチェックの後ろに `<span class="swatch" data-testid="dataset-color">` を `datasetColorOf(行の位置)` の色で出す。
- `Viewport` の設定の effect: 4 項目を読み、`c?.setCloudDisplay({ colorMode, opacity: pointOpacity(pointTransparency), edl, quality: cloudQuality })`。

### 47.7. 単体試験の方針

- `cloud-display.ts` の純関数(丸め・検証・読み直し・preset と値と上限の変更・色)、`site-fit.ts` の `rangeFar`・`boxDistance`、`settings-store.ts` と `parseSettingsPatch` の 4 項目(前の版のファイル・不正の既定・拒否・当て方)、`cloud-edl.ts` の式と `CloudEdlPass` の描く順(偽の renderer)、`LodSelector` の段と最小ノードサイズ、`CloudView` の点の色・データセットの色・不透明度、`SiteViewController.setCloudDisplay` の範囲の遠い面を網羅する。
- `display-panel.ts`・`dataset-list.ts`・`viewport.ts` は DOM の配線なので単体試験のカバレッジに数えず、E2E(`e2e/cloud-settings.spec.ts`)で見る。

### 47.8. 対応関係

| 要件 | 機能設計 | 詳細設計 | 単体試験 | 機能試験 |
|---|---|---|---|---|
| REQ-840 | §47.2・§47.3 | §47.2 色・§47.4 | UT-5906・UT-5911・UT-5912 | FT-3001 |
| REQ-841 | §47.3 | §47.5 | UT-5913・UT-5914 | FT-3001 |
| REQ-842 | §47.3 | §47.4・§47.6 | UT-5906・UT-5912・UT-5916 | FT-3001 |
| REQ-843・REQ-844 | §47.1・§47.4 | §47.2・§47.4・§47.6 | UT-5900〜UT-5905・UT-5910・UT-5915・UT-5916 | FT-3002 |
| REQ-845 | §47.2 | §47.6 | — | FT-3000 |
| REQ-846 | §47.2 | §47.3 | UT-5907〜UT-5909 | FT-3003 |
| AC-1284(kke) | §47.1 | — | — | FT-3004 |
