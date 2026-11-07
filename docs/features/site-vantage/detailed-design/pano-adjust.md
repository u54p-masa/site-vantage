<!-- detailed-design.md のパーツ(§68 パノラマの画質調整と切り替えの設定の副ボタン)。節番号(§)は通し番号。目次: ../detailed-design.md -->

## 68. パノラマの画質調整と切り替えの設定の副ボタン

機能設計は functional-design.md §68。移植元は `origin/moha-devel-main` の `ng-apps/projects/mmview2/src/app/pano-adjust/`(`pano-adjust.model.ts`・`pano-adjust-math.ts`・`pano-adjust-shader.ts`・`pano-adjust-sampler.ts`・`pano-adjust-panel.ts/.html/.scss`・`i18n/{ja,en}.json`)と、その設計 `docs/features/pano-adjust/`。

### 68.1. ファイル構成

| ファイル | 役割 |
|---|---|
| `src/shared/pano-adjust.ts` | 値の形 `PanoAdjustValues`・既定 `NEUTRAL`・プリセットの種類・つまみの定義 `SLIDERS` と目盛の写像(移植元の `pano-adjust.model.ts` の写し)、設定の型・範囲・検証・正規化・重ね方(§68.3) |
| `src/renderer/view/pano-adjust-math.ts` | 計算の純関数(移植元の `pano-adjust-math.ts` の写し。§68.4) |
| `src/renderer/view/pano-adjust-shader.ts` | 補正の GLSL(移植元の `DECLS`・`SNIPPET` の写し)と、前提の名前を用意する `PANO_ADJUST_ADAPTER`(§68.5) |
| `src/renderer/view/pano-adjust-sampler.ts` | 写真の区画分けと統計の取り方(移植元の `pano-adjust-sampler.ts` を写真 1 枚へ合わせた形。§68.6) |
| `src/renderer/view/pano-sphere.ts` | 写真の球。断片シェーダへ補正を組み込み、`setAdjust`・`analyze` で受ける(§68.7) |
| `src/renderer/view/pano-view-controller.ts` | `setPanoAdjust(state)` を 1 つ足す(プライマリの球へ写して統計を返す。§68.7) |
| `src/renderer/services/pano-adjust.service.ts` | 状態と操作(§68.8) |
| `src/renderer/app/pano-adjust-panel.ts`・`pano-adjust-popover.ts` | パネルの中身とポップオーバー(§68.9) |
| `src/renderer/app/viewport.ts`・`view-toolbar.ts`・`pane-3d.ts`・`app.config.ts` | 帯の副ボタンと配線(§68.10) |
| `src/shared/bridge-api.ts`・`src/main/settings-store.ts`・`src/renderer/services/settings.service.ts` | 設定 `panoAdjust` の口(§68.3) |
| `src/renderer/i18n/{ja,en}.json` | `panoAdjust.*`(移植元の辞書の写し。`topBarTitle`・`close` を除く) |

### 68.2. 値の形とつまみ(`shared/pano-adjust.ts`)

- `PanoAdjustValues`(13 項目)・`NEUTRAL`(凍結)・`PANO_ADJUST_KEYS`・`isNeutralValues`・`PresetKind`・`PRESET_KINDS`(`brightness`・`text`・`overexposed`・`clean`)・`PanoAdjustSliderKey`・`PanoAdjustSliderDef`・`SLIDERS`(8 本)・`sliderMin`・`sliderMax`・`sliderStep`(`mul` は 0.005)・`sliderPosition`・`sliderValue` は移植元と同じ名前・同じ値・同じ式。
- 移植元の保存の関数(`STORAGE_KEY_PREFIX`・`storageKeyFor`・`serializeSaved`・`parseSaved`)は移さない(設定へ。§68.3)。

### 68.3. 設定(`panoAdjust`)

- 型: `PanoAdjustSettings { enabled: boolean; values: PanoAdjustValues; preset: PresetKind | null }`、既定 `DEFAULT_PANO_ADJUST = { enabled: false, values: NEUTRAL, preset: null }`。`AppSettings.panoAdjust` と `DEFAULT_SETTINGS.panoAdjust`。
- patch: `PanoAdjustPatch { enabled?; values?: Partial<PanoAdjustValues>; preset?: PresetKind | null }`。`SettingsPatch.panoAdjust` と `parseSettingsPatch` の既知のキーに足し、`parsePanoAdjustPatch` で検証する(記録でない・知らないキー・`enabled` が真偽でない・`preset` が種類でも null でもない・`values` の知らない項目・範囲の外は null で invalidArgument)。
- 範囲: `PANO_ADJUST_LIMITS`(`SETTINGS_LIMITS.panoAdjust` にも置く)。`mul` のつまみは `[1/base − 1e-9, base + 1e-9]`(つまみの端の `Math.pow` の丸めを受けるため)、`add` のつまみは `[min, max]`、画面に出さない項目は `[0, 1]`。`isPanoAdjustValue(key, v)` は有限の数で範囲の中か。
- 読み込み: `readPanoAdjust(v)`。`values` は既定へ項目ごとに重ね、型違い・範囲の外の項目は既定、`enabled` は `true` のときだけ真、`preset` は種類でなければ null。`normalizeSettings` が呼ぶ(前の版のファイルは既定)。
- 重ね方: `applyPanoAdjustPatch(base, patch)`(`values` は項目ごと、`preset` は `undefined` でなければ置き換え)。main の `SettingsStore.patch` と renderer の `mergeSettings` が同じ関数で当てる。

### 68.4. 計算(`view/pano-adjust-math.ts`)

- `PanoStats`・`WbGain`・`NO_WB_GAIN`・`clamp01`・`histogramPercentile`・`statsFromHistogram`・`noiseFromDiffs`・`castGain`・`adaptValues`・`presetValues`・`blackFloorFor`・`scaledWbGain`・`buildCurve`・`identityCurve` を移植元から写す。式と定数は変えない(違いは `noUncheckedIndexedAccess` のための添字の非 null の表明と、`clipped[i] += share` を `clipped[i] = clipped[i]! + share` と書いた所だけ)。

### 68.5. GLSL(`view/pano-adjust-shader.ts`)

- `PANO_ADJUST_TAG`・`PANO_ADJUST_SNIPPET`・`PANO_ADJUST_DECLS` は移植元の文字列と 1 文字も違わない(単体試験は SHA-256 で照合する)。移植元の `PANO_ADJUST_ANCHOR`・`REQUIRED_SHADER_TOKENS`・`PANO_ADJUST_DEPTH_FN` は使わない。
- `PANO_ADJUST_ADAPTER`: `const float blurStrength = 0.0;`、`float rvcDepthAt(vec2 uv) { return 0.0; }`、`rvcSample(sampler2D, vec2)` = `textureLod(s, uv, 0.0)`、`rvcSample(sampler2D, vec2, float lod)` = `textureLod(s, uv, max(lod, 0.0))`。
- `PANO_ADJUST_UNIFORMS`: 移植元の 17 個(`rvcBrightness`〜`rvcWbGain`)と入切 `rvcOn`。

### 68.6. 写真の統計(`view/pano-adjust-sampler.ts`)

- `TileImage { image, sx, sy, sw, sh, width }`(移植元の `{ image, width }` に区画を足した)、`SamplerContext`(`clearRect`・9 引数の `drawImage`・`getImageData`)、`SamplerContextFactory = (size) => SamplerContext | null`。既定 `defaultSamplerContext` は `OffscreenCanvas`、無ければ DOM のキャンバス(`willReadFrequently`)、どちらも無い・例外は null。
- `panoTiles(image)`: `cols = clamp(floor(幅 / 512), 1, 8)`、`rows = max(1, floor(cols / 2))`、区画は幅 / cols × 高さ / rows。並びは `|段の中心 − rows / 2|` の小さい順、同じなら `(列 + 段) % 2` の小さい順、段、列。寸法が 0 なら空。
- `pickTiles`(256 px 未満を除き、同じ画像の同じ区画を重複とし、幅の大きい順)・`sampleHistogram`(8 区画まで 96 × 96、透明は数えず、画素 500 以下は null)・`sampleNoise`(区画ごとに 128 × 128、明るさ 0.45 以下の右隣との差、6000 個を超えたら止める、`noiseFromDiffs`)・`sampleCast`(64 × 64、明るさ 0.06〜0.9、`castGain`)は移植元と同じ寸法と閾値。読めない画像は飛ばす。第 2 引数に文脈の作り方を受ける(既定 `defaultSamplerContext`)。
- `measurePano(image, ctx2d)`: 区画分け → ヒストグラム(null なら null)→ ノイズ(null なら `DEFAULT_NOISE` = 0.02)→ 色かぶり → `{ stats: statsFromHistogram(...), hist }`。

### 68.7. 写真の球(`PanoSphere`)と `PanoViewController.setPanoAdjust`

- 断片シェーダ `PANO_SPHERE_FRAGMENT`(export): 先頭に `PANO_ADJUST_DECLS`・`uniform float rvcOn;`・`PANO_ADJUST_ADAPTER`、続けて `#undef texture2D` / `#define texture2D rvcSample` の間に `vec4 rvcAdjust(sampler2D map, vec2 vUv, vec4 color) { <SNIPPET> return color; }` を置き、`#undef texture2D` / `#define texture2D texture`(three の既定)へ戻す。`main` は `uv = equirect(uQuatInv)`、`color = textureLod(uTex, uv, 0.0)`、`rvcOn > 0.5` なら `color = rvcAdjust(uTex, uv, color)`。切り替わりの間は前の写真も `textureLod(uPrevTex, puv, 0.0)` を同じく補正してから混ぜる。
- uniform は移植元の `patchMaterial` と同じ既定値(`rvcWbGain` は `Vector3(1, 1, 1)`、`rvcTexel` は `Vector2(1/4096, 1/2048)`、`rvcNoise` は 0.02、`rvcCurve` は何もしない曲線の `DataTexture`(256 × 1・RGBA・`LinearFilter`・段なし))と `rvcOn = 0`。
- `setImage`: 写真の `Texture` は `generateMipmaps = true`・`minFilter = LinearMipmapLinearFilter`(明暗の差が段を引く)。統計の覚え(`#measure`)と自動補正の曲線を捨てて `#applyAdjust()`。
- `constructor(scene, ctx2d = defaultSamplerContext)`。`setAdjust(state: PanoAdjustState)`(`{ on, values }`。既定 `PANO_ADJUST_OFF`)は覚えて `#applyAdjust()`。`analyze()` は今の写真の統計(写真が無い・測れなければ null。同じ写真は 1 回だけ測る)。試験の口 `adjusting`(`rvcOn === 1`)・`adjustUniform(name)`。
- `#applyAdjust()`: `on` が偽・値が無調整・写真が無いなら `rvcOn = 0` で終わる。そうでなければ統計を測り(1 回だけ)、`v = adaptValues(values, stats)`(統計が無ければ意図のまま)を移植元の `writeUniforms` と同じ対応で書く(`rvcBrightness = v.exposure`、…、`rvcWbGain = scaledWbGain(stats.wb, v.wb)`、`rvcNoise = stats.noise`(無ければ 0.02)、`rvcBlackFloor = blackFloorFor(v)`、`v.autoTone > 0` なら `buildCurve(hist)` の曲線(写真ごとに 1 回作る)、でなければ何もしない曲線、`rvcTexel = (1/幅, 1/高さ)`)。最後に `rvcOn = 1`。
- `dispose` は曲線のテクスチャも捨てる。
- `PanoViewController.setPanoAdjust(state)`: 球の `setAdjust(state)`、`requestRender()`、パノラマの表示の間は球の `analyze()` を、でなければ null を返す(このメソッドの追加だけ。型は `import()` で書く)。

### 68.8. 状態のサービス(`services/pano-adjust.service.ts`)

- `new PanoAdjustService({ settings })`(`app.config.ts` で `SettingsService` を渡して置く)。
- signal: `saved`(`settings().panoAdjust`、無ければ既定)・`modeOn`・`values`・`activePreset`・`isNeutral`・`advancedOpen`(signal、既定 false。パネルの「詳細設定」の開閉。パネルを閉じても残り、設定には保存しない)・`message`(`'analysisFailed' | null`)・`state = { on: modeOn && !isNeutral, values }`。移植元の `previewNeutral` / `setPreviewNeutral`(「調整前を見る」)は持たない(2026-11-07)。
- 操作(移植元の同じ名前の操作。保存は `settings.patch({ panoAdjust: … })`): `setMode(on)`(知らせを消し `{ enabled }`)、`setValue(key, v)`(`{ values: { [key]: v }, preset: null }`)、`reset()`(`{ values: NEUTRAL, preset: null }`)、`applyPreset(kind)`(解析の口で統計を得て、null・例外なら `message = 'analysisFailed'` で偽、取れたら知らせを消し `{ values: presetValues(kind, stats), preset: kind }` で真)。
- `setAnalyzer(fn)`: プリセットの解析の口を置き、外す関数を返す(後から置いた口は前の口を外す関数で消えない)。

### 68.9. パネルとポップオーバー

- `PanoAdjustPanel`(`sv-pano-adjust-panel`): 入力 `prefix`(id の前置き)。`imports: [FitTextDirective]`。テンプレートは移植元の `pano-adjust-panel.html` を元に 2026-11-07 のユーザー指示で作り直した平らな作り(移植元の `.pa-mode` の枠・`.pa-section`・`.pa-heading`・説明 `.pa-mode-hint` を持たない)。`| transloco` は `i18n.t(...)`、`| number: '1.2-2'` は `toFixed(2)`、`libTooltip` は `title`。上から:
  - `.pa-mode`(flex、枠なし): 題 `.pa-title`(id `<prefix>pa-mode-label`、`panoAdjust.mode.label` =「画像の調整」)と `.pa-switch`(`role="switch"`・`aria-labelledby` は題・`aria-checked = modeOn`・title は `mode.tooltipOn` / `tooltipOff`・文字は `mode.on` / `off`。スイッチの見た目は移植元と同じ)。
  - `@if (svc.message())` の `.pa-note`(`role="status"`)。
  - `@if (svc.modeOn())` の中に、`.pa-preset-grid`(testid `pano-adjust-presets`、`role="group"`、`aria-labelledby` は題。`grid-template-columns: repeat(4, minmax(0, 1fr))`・`grid-auto-rows: 44px`・`gap: 4px`)の `@for` の `.pa-preset`(`pano-adjust-preset-<種類>`・`data-preset`・`aria-pressed` と `.active` は `activePreset === kind`)。中身は `viewBox="0 0 18 18"` の SVG(`@switch (kind)`: brightness は太陽、text は文字 A、overexposed は太陽 + 三日月の影、clean は 8 つの点 `.dot`)と `<span svFitText>`(`panoAdjust.preset.<種類>`)。スタイルは視点の操作のパネル(`view-ops-menu.ts`)の `.shortcut` と同じ値(18 px・線幅 1.4 のアイコン、10 px の文字、`.active` は `border-color: var(--accent)` と `color-mix(in srgb, var(--accent) 18%, var(--surface))`)。
  - 続けて `.pa-advanced-toggle`(testid `pano-adjust-advanced`、枠なしの文字ボタン、`aria-expanded = advancedOpen`・`aria-controls = <prefix>pa-advanced`、印 `▸` / `▾`(`aria-hidden`)と `panoAdjust.advanced` =「詳細設定」)。`@if (svc.advancedOpen())` の `.pa-advanced`(id `<prefix>pa-advanced`、testid `pano-adjust-advanced-body`)に、つまみ 8 本(`pano-adjust-slider-<キー>`・`pano-adjust-value-<キー>`・`data-key`。移植元と同じ)と末尾の `.pa-btn.pa-reset`(`pano-adjust-reset`、`aria-disabled = resetDisabled`)。
- 処理: `resetDisabled = !modeOn || isNeutral`、`toggleMode`、`toggleAdvanced`(`advancedOpen` を反転)、`preset(kind)`(切りなら何もしない)、`position(s)`・`value(s)`・`onInput(s, e)`(`sliderValue` で値へ戻して `setValue`)、`reset`。OFF の間はプリセットとつまみを描かないので、移植元の切りの間の `aria-disabled`・`disabled` は持たない。移植元の「調整前を見る」(`pano-adjust-compare`・`holdStart` / `holdEnd` / `onHoldKeyDown` / `onHoldKeyUp`・`ngOnDestroy`)と `onHoldClick`・`close`・既定位置の計算は持たない(2026-11-07)。
- `PanoAdjustPopover`(`sv-pano-adjust-popover`): `DisplayPopover` と同じ作り。入力 `prefix`、出力 `closed`。`role="dialog"`・testid `<prefix>pano-adjust-panel`・aria-label `panoAdjust.panelTitle`、`:host` は `top: 34px; left: 0` の絶対位置、`.popover` は幅 280 px・`max-height: 70vh`・スクロール。`document:pointerdown` で外(自分の中と `[data-pano-adjust-toggle]` を除く)なら `closed`、`document:keydown.escape` で `closed`。

### 68.10. 帯の副ボタン(`viewport.ts`・`view-toolbar.ts`)と配線

- 切り替えの組 `.modes.kind`(`gap: 0`。`.split + .split` は `margin-left: -1px`、先頭の `.split` の `.caret` の右の角と末尾の `.split` の `.icon-toggle` の左の角は丸めない = 1 つのグループボタン。2026-11-07)の中に `.split`(`position: relative; display: flex`)をパノラマ・点群の順に 2 つ置き、それぞれ主ボタン(これまでと同じ)と副ボタン `.btn.caret`(SVG `viewBox="0 0 10 10"`、`M2.5 4l2.5 2.5 2.5-2.5`)。`.tools .caret { min-width: 16px; width: 16px; padding: 0 }`、`.split .caret { margin-left: -1px; 左の角 0 }`、`.caret.open` はアクセント色の枠と文字・`--active-bg` の地。
- 点群の副ボタン: プライマリは testid `view-kind-cloud-settings`・`data-display-toggle`・`aria-haspopup="dialog"`・`[class.open]` と `aria-expanded` は `displayOpen() && kind === 'cloud'`・`[disabled]` は `kind !== 'cloud'`・押すと `displayOpen` を反転。`<sv-display-popover>` はこの `.split` の中(条件はこれまでと同じ `displayOpen() && kind === 'cloud'`)。副ペインは `id('view-kind-cloud-settings')`・`s().source` で同じ。これまでの `view-display-menu` のボタンは除く。
- パノラマの副ボタン: プライマリは testid `view-kind-pano-settings`・`data-pano-adjust-toggle`・`[disabled]` は `panoView.kind() !== 'pano'`、開く条件は `panoAdjustOpen() && panoView.kind() === 'pano'`(主ボタンが ON のときだけ。2026-11-07)、`[class.on]` は主ボタンと同じ条件(副ペインは `s().source`)。CSS は `.caret.on` を `.icon-toggle.on` と同じ塗りにし、`.caret:not(.on)` は不透明度 0.75、`.caret.on.open` は `filter: brightness(0.88)`、`panoAdjustOpen` を反転、`@if (panoAdjustOpen() && !panoKindDisabled())` で `<sv-pano-adjust-popover>`。副ペインは `panoDisabled = source !== 'pano' && !canPano` で同じ(`[prefix]="prefix()"` を渡す)。
- クロップの塊(2026-11-07): 右寄せの道具の `<sv-view-ops-menu>` の前の単独の `.split` に、主ボタン `view-crop`(`.btn.icon-toggle`)と副ボタン `view-crop-settings`(`.btn.caret`、`data-crop-toggle`)を置き、上の `.split`・`.caret`・`.caret.on`・`.caret:not(.on)`・`.caret.on.open` の規則をそのまま使う(`[disabled]` は主ボタンが ON でない間、開く条件は `cropOpen() && crop.active()`)。ポップオーバー `<sv-crop-popover>` の `:host` は `top: 34px; right: 0`(右端を塊にそろえる)。詳細は crop 詳細設計 §10.15.5。
- `Viewport`: `PanoAdjustService` を注入し、effect で `state()` と `controller()` を読んで `#panoController?.setPanoAdjust(state)`(`PanoViewController` は `controller` を置く前に作るので、置いた後の effect で最初の値も当たる)。`setAnalyzer(() => #panoController?.setPanoAdjust(state()) ?? null)` を置き、`DestroyRef` で外す。
- 外のクリックの配線(2026-11-07 の不具合の修正): パノラマの表示の間は `PanoViewController.attach` が window の捕捉の段で canvas の上の `pointerdown` とキー(対象が canvas・body・document のとき)を `stopImmediatePropagation` で止めるので、ポップオーバーの `document:pointerdown`・`document:keydown.escape` に届かない(パノラマの副ボタンはパノラマの表示の間だけ押せるので、開いている間は必ずこの状態)。そこで `PanoViewDeps.events` に次の 2 つを足す。
  - `pressed?(): void`: `down` が canvas の上の押下を止める直前に呼ぶ(パノラマの表示の押下と、点群の表示の印の押下の 2 か所)。`Viewport.#startPano` は `panoAdjustOpen` と `displayOpen` を偽にする。
  - `escape?(): boolean`: `key` の Escape で、メニューが開いていなければ呼び、真なら `back()` を呼ばない。`Viewport.#startPano` は `panoAdjustOpen` が真なら偽にして真を返し、でなければ偽(従来どおり点群の表示へ戻る)。
  - 副ペインは `Pane3d.#down` が見回し(パノラマの表示)・箱の取っ手のドラッグの押下を canvas で `stopImmediatePropagation` するので、その直前に帯(`viewChild(ViewToolbar)` の `toolbarRef`)の `closePopovers()`(`displayOpen`・`panoAdjustOpen` を偽)を呼ぶ。`Pane3d` はキーを止めないので Escape はポップオーバーへ届く。
- `Pane3d`: `PanoAdjustService` を注入し、球を作った直後に `setAdjust(state())`、effect で `state()` が変わるたびに `#sphere?.setAdjust(state)` と描き直し。

### 68.11. 単体試験の分け方

- `test/shared/pano-adjust.test.ts`(UT-7300〜UT-7304)、`test/renderer/view/pano-adjust-math.test.ts`(UT-7305〜UT-7313。移植元の `pano-adjust-math.spec.ts` の期待値の写し)、`pano-adjust-sampler.test.ts`(UT-7314〜UT-7317)、`pano-adjust-shader.test.ts`(UT-7318)、`pano-sphere.test.ts`(UT-7319〜UT-7321。WebGL を使わず uniform を見る)、`test/renderer/services/pano-adjust.service.test.ts`(UT-7322〜UT-7325)、`test/renderer/app/pano-adjust-sources.test.ts`(UT-7326〜UT-7330・UT-7332。原文と辞書、外クリックの配線)、`test/main/settings-store.test.ts`(UT-7331)、帯の並びは center-layout の UT-6537。
- `pano-sphere.ts` の WebGL の描画は単体試験で数えない(§21.6 の除外のまま)。シェーダが通ることは E2E で見る。
