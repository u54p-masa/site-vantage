<!-- detailed-design.md のパーツ(§22 右パネルの右ツールバー)。節番号(§)は通し番号。目次: ../detailed-design.md -->

## 22. 右パネルの右ツールバー

機能設計 §21 を実装の単位へ落とす。要件は §3.21(REQ-330〜REQ-337)。写す元は mmview2 の `right-toolbar-entry.util.ts`(`rightToolPress`)・`right-toolbar-fold.util.ts`(`foldRightToolbarTopByHeight`)・`app.scss` の `.right-toolbar` の規則。

### 22.1. ファイル構成

| ファイル | 新規 / 変更 | 中身 |
|---|---|---|
| `src/shared/right-sections.ts` | 新規 | 区画の ID の列 `RIGHT_SECTIONS`・型 `RightSectionId`・既定 `DEFAULT_RIGHT_SECTION`・`isRightSection` |
| `src/shared/bridge-api.ts` | 変更 | `RightPanelSettings`(`PanelSettings` に `section` を足す)。`AppSettings.panels.right`・`SettingsPatch.panels.right`・`DEFAULT_SETTINGS`・`parseSettingsPatch` の右パネルの項目 |
| `src/main/settings-store.ts` | 変更 | `readRightPanel`(`readPanel` に `section` の読みを足す) |
| `src/renderer/app/right-toolbar-layout.ts` | 新規 | Angular に依存しない表と純関数(§22.3) |
| `src/renderer/app/right-toolbar.ts` | 新規 | `<sv-right-toolbar>`(右端の縦のツールバー。§22.4) |
| `src/renderer/app/right-panel.ts` | 新規 | `<sv-right-panel>`(区画の中身の差し込み。§22.5) |
| `src/renderer/app/model3d/right-tabs.ts` | 削除 | `<sv-right-panel>` へ置き換える |
| `src/renderer/app/app-shell.ts` | 変更 | 列に右ツールバーを足す・列の幅の計算から右ツールバーの幅を引く・POI の選択で POI の詳細の区画を開く |
| `src/renderer/app/top-bar.ts` | 変更 | 右パネルの開閉のボタンを除く |
| `src/renderer/i18n/ja.json`・`en.json` | 変更 | 右ツールバーの辞書(rightToolbar の名前空間)を足し、トップバーの右パネルの開閉の題(top の toggleRight)とタブの名前(model3d の tabs の view・models・library)を除く(3D モデルの案内の `model3d.tabs.noSite` は残す) |
| `e2e/support/app.ts` | 変更 | 区画を開く `openSection` と右パネルを閉じる `closeRightPanel`(§22.7) |

### 22.2. 設定(`settings.json` の `panels.right`)

| キー | 型 | 既定 | 備考 |
|---|---|---|---|
| `open` | boolean | true | これまでと同じ |
| `width` | number | 360 | これまでと同じ(280〜560) |
| `section` | `RightSectionId` | `'settings'` | 新規。最後に開いた区画。無い・知らない値は既定として読み、知らせない |

- `RIGHT_SECTIONS` は `['site', 'poi', 'measure', 'volume', 'models', 'library', 'aiLabel', 'plate', 'mesh', 'bim', 'settings', 'cache']`。
- `parseSettingsPatch` は `panels.right` にだけ `section` を受け、`RIGHT_SECTIONS` に無い値・文字列でない値は形の違い(null)とする。`panels.left` の `section` は左パネルの節(§24.2)として受け、右パネルの区画の ID は形の違いとする。
- 写しへの当て方(`mergeSettings`)と `SettingsStore.patch` は右パネルの項目を広げて重ねるので変えない。

### 22.3. `right-toolbar-layout.ts`(純関数)

| 名前 | 中身 |
|---|---|
| `RIGHT_TOOLBAR_GROUPS` | 上段のまとまりの列 `[['site', 'poi'], ['measure', 'volume'], ['models', 'library'], ['aiLabel', 'plate', 'mesh', 'bim']]` |
| `RIGHT_TOOLBAR_BOTTOM` | 下段の列 `['settings', 'cache']` |
| `RIGHT_SECTION_LABEL_KEYS` | 区画 → 名前の辞書キー `rightToolbar.section.<ID>` |
| `RIGHT_SECTION_ICONS` | 区画 → 16 × 16 の viewBox の path。`measure` は計測の `KIND_ICONS.distance` と同じ値 |
| `RIGHT_TOOL_PX` = 40・`RIGHT_TOOLBAR_GAP_PX` = 9・`RIGHT_TOOLBAR_PX` = 40 | ボタンの高さ・区切りの高さ(線 1 + 上下の空き 4 + 4)・右ツールバーの幅 |
| `pressSection(open, section, pressed)` | §21.4 の表。節の型を問わない総称の関数で、左ツールバー(§24.3)も使う。閉なら `{ open: true, section: pressed }`、開で同じなら `{ open: false, section }`、開で別なら `{ open: true, section: pressed }` |
| `shownSection(saved, hidden)` | 出す区画。`saved` が `hidden`(出さない区画の集合)に在れば `DEFAULT_RIGHT_SECTION`、無ければ `saved` |
| `topItems(hidden)` | 上段の項目の列 `{ id, divider }`。`hidden` の区画を除き、2 つ目以降のまとまりの最初の項目に `divider: true` を付ける(空のまとまりは数えない) |
| `bottomHeight()` | 下段の高さ = 区切り 9 + 40 × 下段の数 |
| `foldTopItems(items, available)` | 上段の畳み `{ visibleCount, overflowCount }`。高さ = 40 + (区切りなら 9) の和が `available` 以下なら畳まない。超えるなら「⋯」の 40 を先に数えて、先頭から入る数だけを描く(mmview2 の `foldRightToolbarTopByHeight` と同じ。非有限・負の `available` は 0 件を描き全部を畳む) |
| `hiddenSections(kinds)` | `{ aiLabel, plate, mesh }` の節の状態から出さない区画の集合を作る(`'hidden'` の区画) |

### 22.4. `<sv-right-toolbar>`

- 注入: `SettingsService`(開閉と区画)、`I18nService`、`AiLabelService`・`PlateService`・`MeshService`(出さない区画の判定)、`Model3dStorageService`(3D モデルとライブラリを出すときの保存先の読み直し)、`ElementRef`。
- 状態: `hidden = computed(hiddenSections({ aiLabel: ai.section().kind, plate: plate.section().kind, mesh: mesh.kind() }))`、`shown = computed(open ? shownSection(section, hidden) : null)`、`items = computed(topItems(hidden))`、`height = signal(0)`(`ResizeObserver` で自分の高さを測る)、`fold = computed(foldTopItems(items, height − bottomHeight()))`、`moreOpen = signal(false)`。
- テンプレート: 上段の群(`role="toolbar"`・`aria-orientation="vertical"`・`aria-label` は `rightToolbar.label`)に `fold.visibleCount` 件のボタン、区切りの `<div class="divider">`、畳んだ区画があれば「⋯」のボタンとメニュー。下段の群は上端に区切りを引いて下段の 2 つ。
- testId: ボタン `right-tool-<ID>`、「⋯」 `right-toolbar-more`、メニューの項目 `right-toolbar-more-<ID>`、全体 `right-toolbar`、区切り `right-toolbar-divider`。ボタンは `aria-pressed`(`shown() === ID`)と `title`・`aria-label`(`rightToolbar.section.<ID>`)を持つ。
- 押下 `press(id)`: `pressSection` の結果を `settings.patch({ panels: { right: { open, section } } })` で書き(変わる項目だけ)、`models`・`library` を出すなら `storage.refreshStatus()` を呼ぶ。メニューを閉じる。
- 閉じる契機: 外の `pointerdown` と Escape でメニューを閉じる(トップバーのユーザーのメニューと同じ形)。

### 22.5. `<sv-right-panel>`

- 注入: `SettingsService`・`AiLabelService`・`PlateService`・`MeshService`(`shown` の計算は `<sv-right-toolbar>` と同じ関数で行う)、`Model3dStorageService`・`SiteService`・`PoiService`・`I18nService`。
- §21.9 の旧「表示」の区画は、区画ごとの `<div class="section" [hidden]="shown() !== ID" [attr.data-testid]="'right-section-' + ID">` に部品を 1 つずつ置く(POI の詳細は `poi.detail()` が在るときだけ部品を置き、無いときは案内 `right-poi-none`)。
- 3D モデルとライブラリは `@if (shown() === 'models')` などで置き、保存先の理由(`model3d-storage-gate`)・サイトの案内(`model3d-no-site`)はこれまでの `RightTabs` のテンプレートを写す。
- 区画の外枠は縦にスクロールする(`overflow-y: auto`)。3D モデルとライブラリは中で一覧がスクロールするので、外枠を伸ばして高さを渡す(これまでの `.grow`)。

### 22.6. `AppShell` と `TopBar`

- 列: `grid-template-columns` の末尾に `RIGHT_TOOLBAR_PX` px の列を足し、`<sv-right-toolbar data-testid="right-toolbar">` を置く。`fitColumns` と `dragColumnWidth` には `window.innerWidth − RIGHT_TOOLBAR_PX` を渡す。
- POI の選択: `poi.selectedId()` が null でなくなったら `settings.patch({ panels: { right: { open: true, section: 'poi' } } })`(開いていてすでに POI の詳細なら書かない)。これまでの `RightTabs` の切り替えと `AppShell` の開きを 1 つにする。
- `TopBar` から `toggle-right` のボタンを除く。`togglePanel` は左だけになる。

### 22.7. E2E の支え

- `openSection(page, id)`: `right-tool-<id>` の `aria-pressed` が真で `right-panel` が在れば何もしない。無ければ、ボタンが見えていれば押し、畳まれていれば `right-toolbar-more` を押して `right-toolbar-more-<id>` を押す。最後に `right-section-<id>`(3D モデルとライブラリは `right-section-models`・`right-section-library`)が見えるまで待つ。`AppHandle.openSection(id)` も同じ。
- `closeRightPanel(page)`: 選択中のボタンを押し、`right-panel` が無くなるまで待つ。
- これまで右パネルの中の部品を押していた spec は、その前に `openSection` を呼ぶ。トップバーの `toggle-right` を押していた spec は `openSection`・`closeRightPanel` に替える。

### 22.8. 単体試験の方針

- `right-toolbar-layout.ts` と `right-sections.ts` は値を直接渡して試す。設定の読みと変更の検証は `normalizeSettings`・`parseSettingsPatch` を直接呼ぶ。
- 部品(`right-toolbar.ts`・`right-panel.ts`・`app-shell.ts`・`top-bar.ts`)は、テンプレートの原文と辞書を照合する(ボタンの testId・`aria-pressed`・`title`・`aria-label`、`toggle-right` の不在、辞書のキーの ja / en の対)。DOM と Angular の配線は E2E の見本(`e2e/right-toolbar.spec.ts`)で見る。
