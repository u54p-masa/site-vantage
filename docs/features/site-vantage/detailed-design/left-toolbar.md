<!-- detailed-design.md のパーツ(§24 左パネルの左ツールバー)。節番号(§)は通し番号。目次: ../detailed-design.md -->

## 24. 左パネルの左ツールバー

機能設計 §23 を実装の単位へ落とす。要件は §3.23(REQ-370〜REQ-375)。右パネルの右ツールバー(§22)の形を写し、押下の純関数 `pressSection` は共通に使う。

### 24.1. ファイル構成

| ファイル | 新規 / 変更 | 中身 |
|---|---|---|
| `src/shared/left-sections.ts` | 新規 | 節の ID の列 `LEFT_SECTIONS`・型 `LeftSectionId`・既定 `DEFAULT_LEFT_SECTION`・`isLeftSection` |
| `src/shared/bridge-api.ts` | 変更 | `LeftPanelSettings`(`PanelSettings` に `section` を足す)。`AppSettings.panels.left`・`SettingsPatch.panels.left`・`DEFAULT_SETTINGS`・`parseSettingsPatch` の左パネルの項目(`parseLeftPanelPatch`) |
| `src/main/settings-store.ts` | 変更 | `readLeftPanel`(`readPanel` に `section` の読みを足す) |
| `src/renderer/app/right-toolbar-layout.ts` | 変更 | `pressSection` を節の型を問わない総称の関数にする(右の振る舞いは変えない) |
| `src/renderer/app/left-toolbar-layout.ts` | 新規 | Angular に依存しない表と純関数(§24.3) |
| `src/renderer/app/left-toolbar.ts` | 新規 | `<sv-left-toolbar>`(左端の縦のツールバー。§24.4) |
| `src/renderer/app/left-panel.ts` | 新規 | `<sv-left-panel>`(節の中身の差し込み。§24.5) |
| `src/renderer/app/poi-list.ts` | 削除 | 左パネルの POI の節(機能設計 §8.4.5)。`PoiService` などの POI の取得と写しは残す |
| `src/renderer/app/app-shell.ts` | 変更 | 列の先頭に左ツールバーを足し、左パネルの中身を `<sv-left-panel>` へ移す。列の幅の計算から左右のツールバーの幅を引く |
| `src/renderer/app/top-bar.ts` | 変更 | 左パネルの開閉のボタン(`toggle-left`)と `togglePanel` を除く |
| `src/renderer/i18n/ja.json`・`en.json` | 変更 | 左ツールバーの辞書(`leftToolbar` の名前空間)を足し、トップバーの左パネルの開閉の題(`top` の `toggleLeft`)を除く。POI の一覧の辞書(`pois` の名前空間)は右パネルの POI ツールが使うので残す |
| `e2e/support/app.ts` | 変更 | 節を開く `openLeftSection` と左パネルを閉じる `closeLeftPanel`(§24.7) |

### 24.2. 設定(`settings.json` の `panels.left`)

| キー | 型 | 既定 | 備考 |
|---|---|---|---|
| `open` | boolean | true | これまでと同じ |
| `width` | number | 280 | これまでと同じ(220〜480) |
| `section` | `LeftSectionId` | `'site'` | 新規。最後に開いた節。無い・知らない値は既定として読み、知らせない |

- `LEFT_SECTIONS` は `['site', 'dataset', 'poi', 'project', 'cache']`(`poi` は §33、`project` は §63 で足し、`cache` は 2026-11-07 に右パネル(§22.2)から移した)。
- `parseSettingsPatch` は `panels.left` に `section` を受け、`LEFT_SECTIONS` に無い値・文字列でない値は形の違い(null)とする。右パネルの区画の ID(`'mesh'` など)を左に渡すのも形の違い。
- 写しへの当て方(`mergeSettings`)と `SettingsStore.patch` は左パネルの項目を広げて重ねるので変えない。

### 24.3. `left-toolbar-layout.ts`(純関数)

| 名前 | 中身 |
|---|---|
| `LEFT_TOOLBAR_ITEMS` | 並びの列(`LEFT_SECTIONS` と同じ) |
| `LEFT_SECTION_LABEL_KEYS` | 節 → 名前の辞書キー `leftToolbar.section.<ID>` |
| `LEFT_SECTION_ICONS` | 節 → 16 × 16 の viewBox の path |
| `LEFT_TOOLBAR_PX` = 40 | 左ツールバーの幅 |
| `leftPanelParts({ selected, loggedIn, offlineSites })` | 「接続先とサイト」の節の中の出し分け `{ login, sites }`。未選択なら両方偽、ログイン済みなら `{ login: false, sites: true }`、それ以外は `{ login: true, sites: offlineSites }`(これまでの `AppShell` のテンプレートの条件と同じ) |
| `disabledLeftSections(parts, siteOpen)` | 押せない節の集合。`parts.sites` が偽なら `dataset`、`siteOpen` が偽なら `poi` と `project` を含む。`site` と `cache` は含めない |
| `shownLeftSection(saved, disabled)` | 出す節。`saved` が `disabled` に在れば `DEFAULT_LEFT_SECTION`、無ければ `saved` |
| `pressSection`(`right-toolbar-layout.ts`) | §22.3 と同じ。左パネルの開閉と節の組にもそのまま使う |

- `offlineSites` は `site.sites().length > 0 || site.selectedSite() !== null`、`selected` は `instances.selected() !== null`、`loggedIn` は `instances.selected()?.auth === 'loggedIn'`。

### 24.4. `<sv-left-toolbar>`

- 注入: `SettingsService`(開閉と節)、`I18nService`、`InstanceService`・`SiteService`(押せない節の判定)。
- 状態: `parts = computed(leftPanelParts(...))`、`disabled = computed(disabledLeftSections(parts))`、`shown = computed(open ? shownLeftSection(section, disabled) : null)`。
- テンプレート: `role="toolbar"`・`aria-orientation="vertical"`・`aria-label` は `leftToolbar.label` の群に、`LEFT_TOOLBAR_ITEMS` の順でボタンを置く。ボタンは `disabled`(押せない節)・`aria-pressed`(`shown() === ID`)・`title`・`aria-label`(`leftToolbar.section.<ID>`)を持つ。
- testId: ボタン `left-tool-<ID>`、全体 `left-toolbar`(`AppShell` が付ける)。
- 押下 `press(id)`: `pressSection(open, shown ?? section, id)` の結果を `settings.patch({ panels: { left: { open, section } } })` で書く(変わる項目だけ。閉じるときは覚えた節を書き換えない)。
- 見た目: 右ツールバー(§22.4)と同じ規則を写し、左右だけを替える(地の線を右端に引く)。押せないボタンは `opacity: 0.35`・`cursor: default` でホバーの地を付けない。

### 24.5. `<sv-left-panel>`

- 注入: `SettingsService`・`InstanceService`・`SiteService`(`parts` と `shown` は `<sv-left-toolbar>` と同じ関数で計算する)。
- 節ごとに `<div class="section" [hidden]="shown() !== ID" [attr.data-testid]="'left-section-' + ID">` を置く。
  - `site`: `<sv-instance-panel>`、インスタンスがあれば `<sv-instance-info>`、`parts.login` なら `<sv-login-section>`、`parts.sites` なら `<sv-site-list class="grow">` と `<sv-site-info>`(情報のサブパネルは §57.5)。
  - `dataset`: `parts.sites` なら `<sv-dataset-list class="grow">`。
- 節の外枠は縦に伸ばし(`flex: 1`)、中の `.grow` が残りの高さを使う。インスタンスの節は部品の `max-height: 40%` のまま(節の高さの 40%)。

### 24.6. `AppShell` と `TopBar`

- 列: `grid-template-columns` の先頭に `LEFT_TOOLBAR_PX` px の列を足し、`<sv-left-toolbar data-testid="left-toolbar">` を置く。左パネルの `<aside data-testid="left-panel">` の中身は `<sv-left-panel>` だけにする。`fitColumns` と `dragColumnWidth` には `window.innerWidth − LEFT_TOOLBAR_PX − RIGHT_TOOLBAR_PX` を渡す。
- `TopBar` から `toggle-left` のボタンと `togglePanel` を除く。

### 24.7. E2E の支え

- `openLeftSection(page, id)`: `left-tool-<id>` の `aria-pressed` が真で `left-panel` が在れば何もしない。無ければボタンを押す(押せるまで待つ)。最後に `left-section-<id>` が見えるまで待つ。`AppHandle.openLeftSection(id)` も同じ。
- `closeLeftPanel(page)`: 選択中のボタンを押し、`left-panel` が無くなるまで待つ。
- これまで左パネルのデータセットの節の中の部品を押す・見る spec は、その前に `openLeftSection('dataset')` を呼び、インスタンス・ログイン・サイトの部品に戻る前に `openLeftSection('site')` を呼ぶ。トップバーの `toggle-left` を押していた spec は `closeLeftPanel`・`openLeftSection` に替える。

### 24.8. 単体試験の方針

- `left-toolbar-layout.ts` と `left-sections.ts` は値を直接渡して試す。設定の読みと変更の検証は `normalizeSettings`・`parseSettingsPatch`・`SettingsStore` を直接呼ぶ。
- 部品(`left-toolbar.ts`・`left-panel.ts`・`app-shell.ts`・`top-bar.ts`)は、テンプレートの原文と辞書を照合する(ボタンの testId・`disabled`・`aria-pressed`・`title`・`aria-label`、`toggle-left` と `sv-poi-list` の不在、辞書のキーの ja / en の対)。DOM と Angular の配線は E2E の見本(`e2e/left-toolbar.spec.ts`)で見る。
