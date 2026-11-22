<!-- detailed-design.md のパーツ(§70 ビュープリセット)。節番号(§)は通し番号。目次: ../detailed-design.md -->

## 70. ビュープリセット

機能設計は functional-design.md §70。移植元は mmview2 の `ng-apps/projects/mmview2/src/app/features/view-preset/` で、写すのは一覧の状態(選択・並べ替え・再現した行の印)、保存と編集のパネルの状態と再設定、再現の世代による打ち切り、キャプチャの切り抜き。POI・customData・SDK の口・ゲートは写さない(機能設計 §70.9)。

### 70.1. ファイル構成

| ファイル | 区分 | 中身 |
|---|---|---|
| `src/shared/view-preset-api.ts` | 新規 | 口の名前・型・上限・検証(§70.2) |
| `src/shared/project-api.ts` | 変更 | `parseSavedView` を公開し、アイテムの種類に `viewPreset` を足す |
| `src/shared/bridge-api.ts` | 変更 | `SiteVantageBridge` が `ViewPresetBridge` を継ぐ。設定 `panels.viewPreset`(§70.8) |
| `src/shared/right-sections.ts` | 変更 | 区画の ID に `viewPreset`(`hideVolume` の後ろ) |
| `src/main/view-preset-store.ts` | 新規 | `ViewPresetStore`(§70.3.1) |
| `src/main/view-preset-ipc.ts` | 新規 | `ViewPresetBackend` と `registerViewPresetIpc`(§70.3.2) |
| `src/main/main.ts`・`src/main/ipc.ts`・`src/main/safe-log.ts`・`src/main/settings-store.ts` | 変更 | 保存の配線とインスタンスの削除での `removeInstance`・ログの事象 `viewPresetReset`・`viewPresetWriteFailed`・`readViewPresetPanel` |
| `src/preload/preload.ts` | 変更 | `viewPresetList`・`viewPresetPut`・`viewPresetRemove` |
| `src/renderer/services/view-preset.service.ts` | 新規 | `ViewPresetService`(§70.5) |
| `src/renderer/services/view-preset-ports.ts` | 新規 | `viewPresetPort`・`captureSquare`(§70.6) |
| `src/renderer/services/pano-view.service.ts` | 変更 | `open` の `look`・`currentLook()` |
| `src/renderer/services/crop.service.ts` | 変更 | `restore(box)` |
| `src/renderer/services/project.service.ts`・`project-ports.ts` | 変更 | 種類 `viewPreset`・`saveView`・`addViewpoint` の非同期化(§63.6) |
| `src/renderer/services/settings.service.ts` | 変更 | `panels.viewPreset` の当て方 |
| `src/renderer/app.config.ts` | 変更 | `ViewPresetService` の提供・サイトの切り替え・`created` の配線(§70.7) |
| `src/renderer/app/view-preset-panel.ts`・`view-preset-editor.ts`・`view-preset-floating.ts` | 新規 | 区画・パネルの中身・浮いた窓(§70.9) |
| `src/renderer/app/right-panel.ts`・`right-toolbar-layout.ts`・`app-shell.ts` | 変更 | 区画・右ツールバーの項目と絵柄・浮いた窓の置き場 |
| `src/renderer/app/model3d/view-menu.ts`・`viewport.ts` | 変更 | 右クリックの項目 `savePreset`・向きと固定での `interrupt`(§70.10) |
| `src/renderer/app/project-explorer.ts` | 変更 | 種類の印 `viewPreset`(◈)・`addViewpoint` を待たない呼び出し |
| `src/renderer/i18n/{ja,en}.json` | 変更 | `viewPreset.*`・`rightToolbar.section.viewPreset`・`project.kind.viewPreset`・`notice.viewPreset*` |
| `e2e/view-preset.spec.ts` | 新規 | 正常系の E2E(FT-4875〜FT-4878) |

### 70.2. 型と検証(`view-preset-api.ts`)

```ts
export const VIEW_PRESET_CHANNELS = { list: 'viewPreset:list', put: 'viewPreset:put', remove: 'viewPreset:remove' } as const;
export interface PanoPresetState { readonly imageId: number; readonly position: Vec3; readonly yaw: number; readonly pitch: number; readonly fov: number }
export type ViewPresetState =
  | { readonly display: 'cloud'; readonly view: SavedView; readonly crop?: CropBox | null }
  | { readonly display: 'pano'; readonly pano: PanoPresetState };
export interface ViewPreset { readonly id: string; readonly name: string; readonly memo: string; readonly createdAt: number; readonly updatedAt: number; readonly state: ViewPresetState; readonly thumb: string | null }
```

- `crop`: 項目が無い = 保存しない(再現で触らない)、null = クロップなし(再現で切る)、箱 = その箱で入れる。
- 上限 `VIEW_PRESET_LIMITS`: 500 件、名前 100 字・メモ 1000 字(コードポイント、前後の空白を除く)、サムネイル 200,000 字、消す ID 500 件、ファイル 128 MiB、座標の絶対値 1e8。ID は `isProjectId`(`[0-9A-Za-z-]` の 1〜64 字)。
- サムネイルは `data:image/jpeg;base64,` で始まる base64 の文字列だけ(`isPresetThumb`)。
- `parsePresetState`・`parseViewPreset`(名前とメモは整えた値で返す)・`sanitizePresets`(読めない行・同じ ID の 2 件目・500 件を超えた分を捨てる)・`putPreset`(同じ ID は同じ位置で置き換え、新しい ID は末尾、上限なら null)・`parsePresetIds`(形と上限、重複を除く)。

### 70.3. main

#### 70.3.1. `ViewPresetStore`

`ProjectStore`(§63.3.1)と同じ作法。`userData/view-presets/<instanceId>/<siteId>.json` に `{ version: 1, presets }` を書く。読んだ列はメモリに写し、書きはメモリへ当ててから全体を `writeJsonAtomic` で書き、書けなければ `saved: false`(メモリは新しいまま)。版が 1 でない・`presets` が配列でない・JSON として読めない・大きすぎるファイルは `.broken` へ 1 世代だけ退避し、最初の `list` で `loadFailed: true` を 1 回返す。`put` は `putPreset` が null なら null、`remove` は 1 件も消えなければ書かずに `saved: true`、`removeInstance` はフォルダと写しを消す。

#### 70.3.2. 口(`view-preset-ipc.ts`)

`registerViewPresetIpc` は `createRegistrar` で 3 本を登録し、取り回し番号(0 以上の整数)・`parseViewPreset`・`parsePresetIds` の違反は `invalidArgument` で渡さない。`ViewPresetBackend` は `localSite(handle)` のサイトへ読み書きし、`put` の上限超え(store が null)を `invalidArgument` にする。

### 70.4. 設定

`AppSettings.panels.viewPreset: { dock: 'embed' | 'float'; x; y; width; embedHeight: number | null }`(既定 `{ dock: 'embed', x: 12, y: 12, width: 280, embedHeight: null }`)。範囲はスペースクリアの `panels.hideVolume` の同じ鍵と同じ(`isModel3dPanelCoord`・`isModel3dPanelWidth`・`isHideVolumeEmbedHeight`)。`parseViewPresetPanelPatch` は知らない鍵・範囲の外を拒み、`readViewPresetPanel` は鍵ごとに既定へ落とす。

### 70.5. `ViewPresetService`

| 状態 | 型 | 寿命 |
|---|---|---|
| `presets`・`state` | `ViewPreset[]`・`'closed' \| 'loading' \| 'ready'` | 読み込みからサイトの切り替えまで |
| `checked`・`restoredId`・`session`・`message` | 選んだ ID の集合・再現した行の ID・パネルの中身・知らせの行 | サイトの切り替えで捨てる |
| `sort`・`query` | `'default' \| 'asc' \| 'desc'`・文字列 | アプリを開いている間 |
| `created` | 新しく保存した `{ id, name }` | 次の保存まで |

- `rows` = `visiblePresets(presets, query, sort)`(部分一致は小文字にして比べ、名前の順は `localeCompare(…, 'ja')`)。`checkedVisible` は見えている行のうち選んだ ID。
- `siteChanged(handle)`: 世代を進め、一覧・選択・印・パネル・知らせを捨て、`viewPresetList` で読む。失敗(`aborted` を除く)と `loadFailed` は上端の帯 `viewPresetLoadFailed`。
- `openCreate()`・`openEdit(id)`: 保存中は false。`PresetSession` は `serial`(開くたびに増やす)・`kind`・`targetId`・`name`・`memo`・`state`・`capture`・`reset`・`saveCrop`・`saveThumb`・`saving`・`error`。保存パネルは `view.read()` と(読めたら)`view.capture()` を読み、名前は `t('viewPreset.defaultName', { date: presetDateLabel(now) })`、`saveThumb` はキャプチャがあれば真。編集パネルは保存した状態で、`saveCrop` は状態が点群で `crop` の項目を持つなら真。
- `recapture()`(保存パネル)・`resetToCurrent()`(編集パネル。読めなければ何もしない)・`undoReset()`・`setName`・`setMemo`・`setSaveCrop`・`setSaveThumb`(キャプチャが無ければ入にしない)は保存中は何もしない。
- `canSave(s)`: 保存中でなく、`normalizePresetName`・`normalizePresetMemo` が通り、`state` がある。
- `save()`: 保存パネルは新しい ID と `stateToSave(state, saveCrop)`(クロップを保存しないなら `crop` の項目を除く)、サムネイルは `saveThumb ? capture : null`。編集パネルは元の 1 件に名前・メモ・`updatedAt` を重ね、`reset` なら状態を `stateToSave` に、サムネイルはキャプチャが無ければ元のまま、あれば `saveThumb ? capture : null`。対象が一覧に無ければパネルを閉じて `viewPreset.message.gone`。口の失敗は `error` に `viewPreset.editor.full`(`invalidArgument`)か `viewPreset.editor.saveFailed` を入れて開いたまま。`saved: false` は写しへ当てて閉じ、`viewPreset.message.writeFailed`。保存パネルの成功で `created` を立てる。サイトかパネルの `serial` が替わっていたら結果を捨てる。
- `saveQuick()`: パネルを出さずに既定の名前・`view.read()`・`view.capture()` で 1 件を書き、写しへ当てて返す。`created` は立てない(足す側がノードへ入れるため)。読めない・口の失敗は null。
- `removeChecked()`: 対象が無ければ `viewPreset.message.noTarget`。確認の本文は `viewPreset.remove.body`(と隠れた件数があれば `viewPreset.remove.excluded`)。確定したら `viewPresetRemove`、消した ID を一覧・選択・印・編集のパネル(保存中でなければ)から外す。口の失敗と `saved: false` は `viewPreset.message.removeFailed`。
- `restore(id)`: 再現の世代を進めて `view.apply(state, alive)` を待つ。世代が替わった・`stale` なら `stale` を返す。`ok` は `restoredId` を移して上端の帯 `NOTICE_VIEW_PRESET_RESTORE` を消し、`panoMissing` は `viewPresetPanoMissing`、`failed` は `viewPresetRestoreFailed` を件数 1 で出す。`interrupt()` は世代を進めるだけ。

### 70.6. ビューの口(`view-preset-ports.ts`)

- `read()`: パノラマの表示なら `PanoViewService.current()` と `currentLook()` から `{ display: 'pano', pano }`(どちらか無ければ null)。点群の表示は `SiteService.lookPort.navigator.camera`(無ければ null)・設定の `projection`(平行投影なら `orthoMpp`)・`DollhouseService.camera().value`・`CropService.box()`(無ければ null)。
- `capture()`: `captureSquare(canvas(), createCanvas)`。描画面は `canvas[data-testid="view-canvas"]`(`WebGLRenderer` は `preserveDrawingBuffer: true` なので描いた後も読める)。

#### 70.6.1. 当て方

- パノラマ: `PanoViewService.has(imageId)` が偽なら `panoMissing`。`open(imageId, { look })`(`look` は保存した向きと画角。`open` は `look` があれば `target` と今の向きより先に使う)を待ち、世代が古ければ `stale`、`open` が偽なら `failed`。
- 点群: パノラマの表示なら `back()`、設定の `projection` が違えば `patch`、`setCamera(view.nav)`、`settle()`(2 フレーム)。世代が古ければ `stale`。`lookPort` が無ければ `failed`。`setLook({ position, yaw, pitch, fov, orthoMpp })`(縮尺は `savedViewMpp`。`setLook` は固定を解く)。続けて `crop` が null なら `CropService.disable()`、箱なら `CropService.restore(box)`(クロップ中でなければ編集を入にして箱を置き、保存する。サイトを開いていなければ偽 → `failed`)。

#### 70.6.2. キャプチャ

`captureSquare(source, create)`: `source` の幅・高さが正でなければ null。`create(256, 256)` の 2D の文脈へ、中央の短辺の正方形(`sx = (w − s) / 2`・`sy = (h − s) / 2`)を 256 × 256 に描き、`toDataURL('image/jpeg', 0.85)`。JPEG の data URL でない・例外は null。

### 70.7. 配線(`app.config.ts`)

`ViewPresetService` を作り、`effect` で `SiteService.openHandle` の変化を `siteChanged` へ渡す。ビューの口は `SiteService`・`PanoViewService`・`SettingsService`・`DollhouseService`・`CropService` と、`document.querySelector` の描画面・`document.createElement('canvas')` で組む。確認は `ConfirmRequests.ask({ title, body, confirmLabel, layout: 'framed' })`。`ProjectService` の配線は `ViewPresetService` の `presets`・`state`・`restore`・`saveQuick` を `ProjectPortDeps.viewPreset` に渡し、`created` を `notifyCreated('viewPreset', …)` へ渡す(§63.6)。

### 70.8. 試験の口

新しい口は足さない。E2E は `dollhouse()`・`crop()`・`panoView()` と userData の `view-presets/` のファイルで判定する。

### 70.9. 部品

- `<sv-view-preset-panel>`(`right-section-viewPreset` の中): 見出し `view-preset-panel-head`(i アイコン `view-preset-info`・絞り込み `view-preset-search`・`view-preset-search-clear`)、サイトが無いとき `view-preset-no-site`、コマンドバー `view-preset-select-all`・`view-preset-clear-selection`・`view-preset-sort`(`data-sort`)・`view-preset-delete-selected`・`view-preset-add`、空 `view-preset-empty`・`view-preset-no-match`、一覧 `view-preset-list`、行 `view-preset-row`(`data-id`、再現した行は class `restored`)・`view-preset-row-check`・`view-preset-thumb` / `view-preset-thumb-none`・`view-preset-row-name`・`view-preset-row-memo`・`view-preset-edit`、埋め込み `view-preset-embed-split`・`view-preset-embed`(見出し `view-preset-embed-title`・`view-preset-panel-float`・`view-preset-embed-close`)、知らせ `view-preset-notice`、拡大表示 `view-preset-thumb-zoom`。絵柄はスペースクリアの区画の `HIDE_VOLUME_ICONS` を使い、埋め込みの高さは `resolveHideEmbedHeight` で決める(分割ハンドルのドラッグはスペースクリアの区画と同じく離した時に 1 回だけ `panels.viewPreset.embedHeight` を保存)。拡大表示の置き場は純関数 `zoomPlacement(icon, size, viewport)`、待ちは `ZOOM_DELAY_MS`(1000)。
- `<sv-view-preset-editor>`: `view-preset-editor`(`data-kind`)・`view-preset-name`・`view-preset-memo`・`view-preset-recapture` / `view-preset-reset` / `view-preset-undo-reset`・`view-preset-unreadable`・`view-preset-summary`(行は `data-row`、値は `view-preset-summary-value`)・`view-preset-reset-note`・`view-preset-save-crop`・`view-preset-save-thumb`・`view-preset-preview`・`view-preset-no-capture`・`view-preset-editor-error`・`view-preset-cancel`・`view-preset-save`。内訳は純関数 `summaryRows(state, saveCrop, t)`(数は位置と大きさが小数 2 桁、角度と FOV が 1 桁)。
- `<sv-view-preset-floating>`: `hide-volume-floating.ts` の写し。`view-preset-floating`・移動の見出し `view-preset-floating-head`・`view-preset-panel-dock`・`view-preset-floating-close`。出す条件はパネルを出していて `panels.viewPreset.dock` が `float` でサイトを開いている。

### 70.10. 入口と打ち切り(`viewport.ts`・`view-menu.ts`)

- `ViewMenu` の入力 `savePreset` が真なら、末尾(スペースクリアの項目の後ろ)に `view-menu-save-preset`(栞に + の線画)を出し、`chosen` に `savePreset` を返す。`Viewport` は `[savePreset]="true"` で渡し、点群の表示とパノラマの表示の右クリックでいつもメニューを開く(スペースクリアのセッションの間は開かない従来の守りは残す)。
- `menuChosen('savePreset')`: `ViewPresetService.openCreate()` が真で `panels.viewPreset.dock` が `embed` なら、右パネルを `viewPreset` で開く。
- `orientAt`・`toggleViewLock` の先頭で `ViewPresetService.interrupt()`。

### 70.11. 辞書

名前空間 `viewPreset` の `title`・`info`・`filter`・`selectAll`・`clearSelection`・`sort.*`(3)・`remove.*`(`button`・`title`・`body`・`excluded`・`confirm`)・`add`・`empty`・`noMatch`・`noSite`・`edit`・`check`・`noThumb`・`defaultName`・`editor.*`(`titleCreate`・`titleEdit`・`name`・`memo`・`state`・`recapture`・`reset`・`undoReset`・`resetNote`・`saveCrop`・`saveThumb`・`noCapture`・`preview`・`unreadable`・`note`・`cancel`・`save`・`close`・`saveFailed`・`full`)・`summary.*`(23)・`message.*`(`noTarget`・`removeFailed`・`writeFailed`・`gone`)・`menu.save`。ほかに `rightToolbar.section.viewPreset`・`project.kind.viewPreset`・`notice.viewPresetLoadFailed`・`notice.viewPresetPanoMissing`・`notice.viewPresetRestoreFailed`。

### 70.12. 単体試験の方針

- 純関数(`view-preset-api.ts`・`visiblePresets`・`stateToSave`・`presetDateLabel`・`summaryRows`・`zoomPlacement`・`captureSquare`)は値を直接渡す。`captureSquare` は偽の描画面で、切り抜きの引数と品質を見る。
- `ViewPresetStore` は一時フォルダ、口は `fakeIpcMain` と偽の `localSite` で試す。
- `ViewPresetService` は偽の橋・偽のビューの口(`apply` を止められるもの)で、保存・編集・削除・再現の世代を試す。`viewPresetPort` は偽のサービスで当てる順と結果を見る。
- `PanoViewService.open` の `look` と `currentLook`、`CropService.restore` はそれぞれの既存の試験の型で試す。
- 部品の配線(右パネルの区画・外枠の窓・メニューの項目・打ち切り)と辞書の ja / en のキーは原文と辞書の照合で見て、振る舞いは E2E で見る。
