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
| `src/renderer/app/model3d/model3d-ops-host.ts` | 新規 | 宿の中身(選んでいる行の操作パネルか競合の下書きの窓と、干渉チェックの枠)。区画と窓の両方が置く(§64.4) |
| `src/renderer/app/model3d/model3d-floating.ts` | 新規 | 浮いた窓(§64.5) |
| `src/renderer/app/model3d/model3d-ops-panel.ts` | 変更 | 見出しの「切り離す」と入力 `floating`(§64.4) |
| `src/renderer/app/model3d/model3d-panel.ts` | 変更 | `.ops` に宿の中身か「切り離し中」の行を置く(§64.4) |
| `src/renderer/app/model3d/model3d-ui.ts` | 変更 | アイコン `undock`・`dock` |
| `src/renderer/app/app-shell.ts` | 変更 | 外枠に `<sv-model3d-floating />` を 1 つ置く |
| `src/renderer/i18n/{ja,en}.json` | 変更 | `model3d.dock.undock`・`model3d.dock.dock`・`model3d.dock.title`・`model3d.dock.note` |
| `e2e/model3d-floating.spec.ts` | 新規 | 正常系の E2E |

### 64.2. 設定

```ts
export type Model3dPanelDock = 'embed' | 'float';
export interface Model3dPanelSettings {
  readonly dock: Model3dPanelDock;
  /** 中央パネルの左上からの窓の左上(CSS の px、0〜20000)。 */
  readonly x: number;
  readonly y: number;
}
export const DEFAULT_MODEL3D_PANEL: Model3dPanelSettings = { dock: 'embed', x: 16, y: 16 };
```

- `AppSettings.panels.model3d: Model3dPanelSettings`、`SettingsPatch.panels.model3d?: Partial<Model3dPanelSettings>`。`SETTINGS_LIMITS.model3dPanel = { min: 0, max: 20000 }`。
- `parseSettingsPatch`: `panels` のキーに `model3d` を足す。`parseModel3dPanelPatch` は知らないキー・`dock` が 2 択以外・`x`・`y` が有限でないか範囲の外なら null。
- `readModel3dPanel`(設定ファイルの読み直し): `dock` は `'embed'` / `'float'` に厳密に一致するときだけその値、他は `'embed'`(mmview2 `PanelDockState` と同じ落とし方。既定だけは今の振る舞いの `embed`)。`x`・`y` は範囲の中の有限の数のときだけその値、他は既定。
- 重ね: `panels.model3d` は今の値に patch を重ねる(他の `panels` と同じ)。

### 64.3. `floating-layout.ts`

| 名前 | 中身 |
|---|---|
| `FLOAT_WIDTH_PX` | 340 |
| `FLOAT_HEAD_PX` | 30(見出しの高さ) |
| `FLOAT_MARGIN_PX` | 16(窓の高さの上限を中央パネルの高さから引く量) |
| `clampFloat(pos, area)` | `x` を `[0, max(0, area.width − FLOAT_WIDTH_PX)]`、`y` を `[0, max(0, area.height − FLOAT_HEAD_PX)]` に挟む。非有限の値は 0 |
| `dragFloat(start, dx, dy, area)` | `clampFloat({ x: start.x + dx, y: start.y + dy }, area)` |
| `floatMaxHeight(area)` | `max(FLOAT_HEAD_PX, area.height − FLOAT_MARGIN_PX)` |

### 64.4. 宿と区画

- `Model3dOpsHost`(`sv-model3d-ops-host`、入力 `floating: boolean`): `scene.selected()` があれば、競合の下書きなら `<sv-conflict-draft-panel>`、そうでなければ `<sv-model3d-ops-panel [row] [floating]>` と `<sv-model-collision-panel>`。
- `Model3dOpsPanel`: 入力 `floating`(既定 偽)。偽のときだけ見出しの閉じるの左に `model3d-panel-float`(アイコン `undock`)を置き、押すと `settings.patch({ panels: { model3d: { dock: 'float' } } })`。
- `Model3dPanel` の `.ops`: 姿が `embed` なら `<sv-model3d-ops-host [floating]="false" />`、`float` なら `model3d-floating-note` の行(文言 `model3d.dock.note`)と `model3d-panel-dock-here`(押すと `dock: 'embed'`)。

### 64.5. 窓(`model3d-floating.ts`)

- 部品 `sv-model3d-floating`。出す条件は `settings().panels.model3d.dock === 'float'` ∧ `scene.selected() !== null` ∧ `site.openHandle() !== null`。
- 中央パネルの箱: `document.querySelector('sv-viewport')` の `getBoundingClientRect()`。`ResizeObserver` と `window` の `resize` で読み直す(signal `area`)。
- 位置: ドラッグ中は signal `drag`、そうでなければ設定の x・y を `clampFloat` で挟んだ値。窓は `position: fixed` で `left = area.left + x`、`top = area.top + y`、`width = FLOAT_WIDTH_PX`、`max-height = floatMaxHeight(area)`、`z-index: 40`(ダイアログより奥)。
- ドラッグ: 見出しの `pointerdown`(左ボタン、ボタンの上を除く)で `setPointerCapture`、`pointermove` で `dragFloat`、`pointerup` で `settings.patch({ panels: { model3d: { x, y } } })` を 1 回。
- 窓の `pointerdown`・`wheel` は伝播を止める(3D 表示へ渡さない)。
- テスト ID: 窓 `model3d-floating`(`data-x`・`data-y` に今の位置)、見出し `model3d-floating-head`、戻す `model3d-panel-dock`(押すと `dock: 'embed'`)。中身は `<sv-model3d-ops-host [floating]="true" />`。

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
