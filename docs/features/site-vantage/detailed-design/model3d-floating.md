<!-- detailed-design.md のパーツ(§64 3D モデルの操作パネルの切り離し)。節番号(§)は通し番号。目次: ../detailed-design.md -->

## 64. 3D モデルの操作パネルの切り離し

機能設計は functional-design.md §64。移植元は mmview2 の `right-panel/model3d-dock.service.ts`・`panel-dock-state.ts`(姿 `float` / `embed` の状態)と、右パネルの切替ボタン・浮いた窓。単体試験は `test-unit/model3d-floating.yml`(UT-6950〜UT-6999)の `design_ref` が本章の § を指す。

### 64.1. ファイル構成

| ファイル | 区分 | 中身 |
|---|---|---|
| `src/shared/bridge-api.ts` | 変更 | `Model3dPanelSettings`・既定値・`panels.model3d` の型と `parseSettingsPatch` の検証(§64.2) |
| `src/main/settings-store.ts` | 変更 | 読み直しの `readModel3dPanel` と、`panels.model3d` の重ね(§64.2) |
| `src/renderer/services/settings.service.ts` | 変更 | 楽観の重ね(`mergeSettings`)に `panels.model3d` を足す |
| `src/renderer/model3d-dock/floating-layout.ts` | 新規 | 窓の大きさの定数と、挟む・動かすの純関数(§64.3) |
| `src/renderer/app/model3d/model3d-ops-host.ts` | 新規 | 宿の中身(選んでいる行の操作パネルか競合の下書きの窓)。区画と窓の両方が置く(§64.4) |
| `src/renderer/app/model3d/model3d-head-actions.ts` | 新規 | 見出しのロック・表示のボタン `sv-model3d-head-actions`(mmview2 `.header-row` の写し)。埋め込みの見出しと窓の移動ハンドルの両方が置く(§64.5) |
| `src/renderer/app/model3d/model3d-floating.ts` | 新規 | 浮いた窓(§64.5) |
| `src/renderer/app/model3d/model3d-ops-panel.ts` | 変更 | 見出しの「フローティング表示にする」と入力 `floating`(窓の中では見出しを描かない。§64.4) |
| `src/renderer/app/model3d/model3d-panel.ts` | 変更 | `.ops` に宿の中身か「切り離し中」の行を置く(§64.4) |
| `src/renderer/app/model3d/model3d-ui.ts` | 変更 | アイコン `undock`(mmview2 `popOut`)・`dock`(`dockIn`)・`dragMove`・`closeBar` |
| `src/renderer/app/app-shell.ts` | 変更 | 外枠に `<sv-model3d-floating />` を 1 つ置く |
| `src/renderer/i18n/{ja,en}.json` | 変更 | `model3d.dock.undock`(= mmview2 `panel.popOut`)・`model3d.dock.dock`(= `panel.dockIn`)・`model3d.dock.move`(= `panel.moveHandle`)・`model3d.dock.title`・`model3d.dock.note` |
| `e2e/model3d-floating.spec.ts` | 新規 | 正常系の E2E |

### 64.2. 設定

```ts
export type Model3dPanelDock = 'embed' | 'float';
export interface Model3dPanelSettings {
  readonly dock: Model3dPanelDock;
  /** 中央パネルの左上からの窓の左上(CSS の px、0〜20000)。 */
  readonly x: number;
  readonly y: number;
  /** 窓の幅(CSS の px、280〜20000。ふちで伸縮した値。mmview2 の persistSize="width")。 */
  readonly width: number;
}
export const DEFAULT_MODEL3D_PANEL: Model3dPanelSettings = { dock: 'embed', x: 16, y: 16, width: 280 };
```

- `AppSettings.panels.model3d: Model3dPanelSettings`、`SettingsPatch.panels.model3d?: Partial<Model3dPanelSettings>`。`SETTINGS_LIMITS.model3dPanel = { min: 0, max: 20000 }`、`SETTINGS_LIMITS.model3dPanelWidth = { min: 280, max: 20000 }`。
- `parseSettingsPatch`: `panels` のキーに `model3d` を足す。`parseModel3dPanelPatch` は知らないキー・`dock` が 2 択以外・`x`・`y` が有限でないか範囲の外(`isModel3dPanelCoord`)・`width` が範囲の外(`isModel3dPanelWidth`)なら null。
- `readModel3dPanel`(設定ファイルの読み直し): `dock` は `'embed'` / `'float'` に厳密に一致するときだけその値、他は `'embed'`(mmview2 `PanelDockState` と同じ落とし方。既定だけは今の振る舞いの `embed`)。`x`・`y`・`width` は範囲の中の有限の数のときだけその値、他は既定。
- 重ね: `panels.model3d` は今の値に patch を重ねる(他の `panels` と同じ)。

### 64.3. `floating-layout.ts`

| 名前 | 中身 |
|---|---|
| `FLOAT_WIDTH_PX` | 280(mmview2 `CAD_MODEL_PANEL_WIDTH`。既定の幅であり最小の幅) |
| `FLOAT_HEAD_PX` | 26(移動ハンドルの高さ。mmview2 `.drag-handle`) |
| `FLOAT_MARGIN_PX` | 16(窓の高さの上限を中央パネルの高さから引く量) |
| `FLOAT_MIN_HEIGHT_PX` | 64(伸縮の最小の高さ。mmview2 `minSize.height`) |
| `clampFloat(pos, area, width = FLOAT_WIDTH_PX)` | `x` を `[0, max(0, area.width − max(FLOAT_WIDTH_PX, width))]`、`y` を `[0, max(0, area.height − FLOAT_HEAD_PX)]` に挟む。非有限の値は 0 |
| `dragFloat(start, dx, dy, area, width?)` | `clampFloat({ x: start.x + dx, y: start.y + dy }, area, width)` |
| `floatMaxHeight(area)` | `max(FLOAT_HEAD_PX, area.height − FLOAT_MARGIN_PX)` |
| `floatWidthToSave(width)` | `max(FLOAT_WIDTH_PX, round(width))`(非有限は最小の幅) |

### 64.4. 宿と区画

- `Model3dOpsHost`(`sv-model3d-ops-host`、入力 `floating: boolean`): `scene.selected()` があれば、競合の下書きなら `<sv-conflict-draft-panel>`、そうでなければ `<sv-model3d-ops-panel [row] [floating]>`(干渉チェックは操作モードの枝として操作パネルの中。§61.8)。
- `Model3dOpsPanel`: 入力 `floating`(既定 偽)。偽のときだけ見出しの行 `.head-row`(mmview2 `.embed-header` の写し: 26 px・地 `--surface`・題 13 px 太字なし・`<sv-model3d-head-actions [row]>`・`model3d-panel-float`(アイコン `undock`)・`model3d-ops-close`(アイコン `closeBar`、22 px))を描き、フローティングを押すと `settings.patch({ panels: { model3d: { dock: 'float' } } })`。真のときは見出しを描かない(窓の移動ハンドルが持つ)。
- `Model3dHeadActions`(`sv-model3d-head-actions`、入力 `row`): ロック(`model3d-ops-lock`。表示中 ∧ 書けるときだけ。アンロック中が `.on`)と表示(`model3d-ops-visible`。表示中が `.on`)の `.icon-btn`(24 × 22、ゴースト意匠、`.on` は `--accent-emphasis` の塗り)。`pointerdown` の伝播を止める(移動ハンドルのドラッグを始めない)。
- `Model3dPanel` の `.ops`: 姿が `embed` なら `<sv-model3d-ops-host [floating]="false" />`、`float` なら `model3d-floating-note` の行(文言 `model3d.dock.note`)と `model3d-panel-dock-here`(押すと `dock: 'embed'`)。

### 64.5. 窓(`model3d-floating.ts`)

- 部品 `sv-model3d-floating`。出す条件は `settings().panels.model3d.dock === 'float'` ∧ `scene.selected() !== null` ∧ `site.openHandle() !== null`。
- 構成(mmview2 `floating-panel.ts` の写し): `.float-win`(`position: fixed`・`z-index: 40`・`--panel-bg`・1 px の `--border`・角丸 8 px・影 `0 2px 10px rgba(0, 0, 0, 0.18)`・`overflow: hidden`・`resize: both`)> `button.drag-handle`(全幅 26 px・`--surface`・文字 `--muted`・ホバーで accent・`padding: 0 110px 0 6px`・`cursor: move`。中は `sv-m3d-icon.drag-icon`(`dragMove`、14 px)と `span.drag-title`(モデルの題。13 px・太字なし・`--app-fg`・ellipsis)。`aria-label` は `model3d.dock.move`、title は題、ダブルクリックで `ui.focus`)、`sv-model3d-head-actions.header-row`(絶対配置 `top: 2px; right: 54px`)、`button.dock-btn`(`top: 2px; right: 28px`、24 × 22)、`button.close-btn`(`top: 2px; right: 4px`、22 × 22、印 `closeBar` 13 px。押すと `scene.select(null)`)、`.floating-panel-body`(`margin-top: 26px; padding-top: 4px; overflow-y: auto`)> `<sv-model3d-ops-host [floating]="true" />`。`dock-btn`・`close-btn` はゴースト意匠(透明の枠、ホバーで枠と文字が accent)。
- 中央パネルの箱: `document.querySelector('sv-viewport')` の `getBoundingClientRect()`。`ResizeObserver` と `window` の `resize` で読み直す(signal `area`)。
- 位置: ドラッグ中は signal `drag`、そうでなければ設定の x・y を `clampFloat(…, area, width)` で挟んだ値。窓は `left = area.left + x`、`top = area.top + y`、`width = settings.panels.model3d.width`、`min-width = FLOAT_WIDTH_PX`、`min-height = FLOAT_MIN_HEIGHT_PX`、`max-height = floatMaxHeight(area)`。
- ドラッグ: 移動ハンドルの `pointerdown`(左ボタン。重ねたボタンは伝播を止める)で `setPointerCapture`、`pointermove` で `dragFloat(…, width)`、`pointerup` で `settings.patch({ panels: { model3d: { x, y } } })` を 1 回。
- 伸縮: 窓の `ResizeObserver` で幅の変化を受け、300 ms 落ち着いたら `floatWidthToSave(窓の幅)` が覚えた幅と違えば `settings.patch({ panels: { model3d: { width } } })` を 1 回。高さは覚えない。
- 窓の `pointerdown`・`wheel` は伝播を止める(3D 表示へ渡さない)。
- テスト ID: 窓 `model3d-floating`(`data-x`・`data-y` に今の位置)、移動ハンドル `model3d-floating-head`、埋め込む `model3d-panel-dock`(押すと `dock: 'embed'`)、閉じる `model3d-floating-close`、ロック・表示は `sv-model3d-head-actions` の `model3d-ops-lock`・`model3d-ops-visible`。

### 64.6. 対応関係

| 機能設計 | 詳細設計 |
|---|---|
| §64.1・§64.2 | §64.2・§64.4・§64.5 |
| §64.4 | §64.4・§64.5 |
| §64.5 | §64.3・§64.5 |
| §64.6 | §64.5 |

### 64.7. 単体試験の分け方

- `floating-layout.ts`: 値を直接渡す(`test/renderer/model3d-dock/floating-layout.test.ts`)。
- 設定: `parseSettingsPatch` と設定の読み直し・重ね(`test/main/model3d-panel-settings.test.ts`)。
- 部品: テンプレートの原文と辞書の照合(`test/renderer/app/model3d-floating-sources.test.ts`)。見た目とドラッグは E2E(`e2e/model3d-floating.spec.ts`)で見る。
