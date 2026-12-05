<!-- detailed-design.md の分割パーツ(14. 3D モデルの配置とライブラリのうち 14.14。mmview2 の見た目と振る舞いの写し)。節番号(§)は本体の続き。§14.1〜§14.4 は model3d.md、§14.5〜§14.13 は model3d-2.md。目次: ../detailed-design.md -->

### 14.14. mmview2 の見た目と振る舞いの写し

機能設計 §13.27 の差分表の段 2・3・5 の作り。差分表の行番号を「#n」で指す。

#### 14.14.1. ファイル構成

| ファイル | 中身 |
|---|---|
| `src/renderer/app/model3d/model3d-ui.ts` | 新規。部品から切り出した純関数と表(アイコンの形・並べ替えの巡り・基準点の出し分け・基準変位・プリセット・ショートカットの並び) |
| `src/renderer/app/model3d/model3d-icon.ts` | 新規。`sv-m3d-icon`(`model3d-ui.ts` の `M3D_ICONS` の名前を受けて 24 × 24 の線画を描く。押下の当たりを持たない) |
| `src/renderer/app/model3d/model3d-panel.ts` | 見出し・保存バー・コマンドバー・帯・一覧を MM `right-panel/model3d-view.ts` の構成と CSS に改める(#1〜#5) |
| `src/renderer/app/model3d/model3d-row.ts` | 行を MM の `.model-row` の構成と CSS に改める(#6〜#12) |
| `src/renderer/app/model3d/model3d-ops-panel.ts` | 操作パネルを MM `floating-panel/cad-model-float-menu.ts` の構成と CSS に改める(#13〜#24) |
| `src/renderer/app/model3d/mode-shortcut-layout.ts` | 新規。ショートカットの並べ方の定数と純関数(MM `floating-panel/mode-shortcut-layout.ts` の写し) |
| `src/renderer/app/mode-shortcuts.ts` | 新規(統合の残りの直し)。`sv-mode-shortcuts`: ショートカットの欄の部品(格子・▲▼・すべて表示・ホイール・区切り線)。3D モデル・スペースクリア・パノラマの 2D マスクの操作パネルが使う(§14.14.7) |
| `src/renderer/app/model3d/fit-text.ts` | 新規。`svFitText`(文字が 1 行に収まるまで 10 → 7 px へ下げる。MM `floating-panel/fit-text.ts` の写し) |
| `src/renderer/app/model3d/model3d-head-actions.ts` | 新規。見出しのロック・表示(§64.4) |
| `src/renderer/app/model3d/library-panel.ts` | ライブラリの区画を MM `right-panel/model3d-library-view.ts` の構成と CSS に改める(#28〜#32) |
| `src/renderer/i18n/{ja,en}.json` | `model3d.panel`・`model3d.row`・`model3d.ops`・`model3d.library` の値を MM の辞書の値へ改め、足りないキーを足す(§14.14.4) |

#### 14.14.2. 純関数と表(`model3d-ui.ts`)

| 名前 | 形 | 振る舞い |
|---|---|---|
| `TitleSort` | `'default' \| 'asc' \| 'desc'` | 一覧の並べ替えの状態(MM `PoiTitleSortOrder`) |
| `NEXT_TITLE_SORT` | `Record<TitleSort, TitleSort>` | default → asc → desc → default |
| `TITLE_SORT_LABEL_KEYS` | `Record<TitleSort, string>` | `model3d.panel.sort.default` などの辞書のキー(値は MM `poiTk.sortByTitle*`) |
| `IconShape` | `{ d: string; fill?: boolean; cls?: string; dash?: string; opacity?: number }` | 1 本の線画(`cls` は `axis-x` などの色のクラス) |
| `rectPath(x, y, w, h, r)` | `string` | 角丸の四角を `path` の `d` にする(r = 0 なら角なし)。SVG の `rect` と同じ形 |
| `circlePath(cx, cy, r)` | `string` | 円を 2 つの弧の `d` にする |
| `M3D_ICONS` | `Record<M3dIconName, readonly IconShape[]>` | MM のテンプレートの SVG を写したアイコン(名前は §14.14.3) |
| `visiblePivots(limit)` | `readonly RelocationPivot[]` | 垂直は `['origin', 'top', 'bottom']`、水平は `['origin', 'pos-x', 'neg-x', 'pos-y', 'neg-y']`(MM `CadSceneService.visiblePivotIds`) |
| `PIVOT_LABEL_KEYS` | `Record<RelocationPivot, string>` | `model3d.ops.pivotValue.origin` など(値は MM `cadFloat.pivot*`。改行 `\n` を含む) |
| `baselineDisplacement(base, current, coordinate)` | `{ move: string; rotate: string; scale: string } \| null` | MM `CadModelPanelBase.displacement` と同じ計算。移動は `current − base` を、OBJECT なら基準の姿勢の逆で回す。回転は OBJECT なら `base⁻¹ · current`、サイトなら `current · base⁻¹` の XYZ のオイラー角(°)。移動・回転・スケールの差がどれも 0.001 未満なら null。文字は移動 3 桁・回転 1 桁・スケール(今の値)1 桁を「, 」で区切る |
| `MOVE_PRESETS` | `{ mm, label }[]` | 1 / '1mm'・10 / '1cm'・100 / '10cm' |
| `ROTATE_PRESETS` | `number[]` | 10・1・0.1(表示は小数 1 桁) |
| `SCALE_FACTOR_PRESETS` | `number[]` | 2・10・1000 |
| `DEFAULT_SCALE_FACTOR` | `number` | 1.1(MM `scaleFactor` の初期値) |
| `modeShortcuts(movable)` | `readonly OperationMode[]` | `['move', 'rotate', 'scale', 'relocate']`、可動モデルなら末尾に `'deform'` |
| `effectiveSpace(mode, space)` | `CoordinateSpace` | 移動・回転なら `space`、ほかは `'object'`(MM `effectiveCoordinate`) |
| `BASE_NOTICE_MS` | `number` | 基準の知らせを出す時間 3000 ms |

#### 14.14.3. アイコン

`M3D_ICONS` の名前と写し元。線画の値は MM のテンプレートの `path`・`rect`・`circle` をそのまま写し、`rect` と `circle` は `rectPath`・`circlePath` で `path` にする。

| 名前 | 写し元(MM) |
|---|---|
| `selectAll`・`clearSelection`・`sortDefault`・`sortAsc`・`sortDesc`・`show`・`hide`・`unlock`・`lock`・`duplicate`・`remove` | `model3d-view.ts` のコマンドバー |
| `reference`・`referenceOn`・`edit`・`info`・`close`・`spinner` | `model3d-view.ts` の行 |
| `move`・`rotate`・`scale`・`relocate`・`coordSite`・`coordObject` | `ribbon/ribbon-icon.ts` の `cadGizmoMove`・`cadGizmoRotate`・`cadGizmoScale`・`cadRelocOff`・`cadCoordSite`・`cadCoordObject` |
| `deform`・`ratioLocked`・`ratioUnlocked`・`shrink`・`enlarge`・`limitVertical`・`limitHorizontal`・`pivotOrigin`・`pivotTop`・`pivotBottom`・`pivotPosX`・`pivotNegX`・`pivotPosY`・`pivotNegY`・`level`・`alignFace`・`baseRestore`・`baseSet`・`edges`・`bbox`・`transparent`・`disp` | `cad-model-float-menu.ts` |
| `refresh`・`settings`・`pencil`・`trash` | 更新は MM `app.html` の右パネルの見出しの更新。設定は SiteVantage の歯車(MM はアプリメニューに置くので絵を持たない)。鉛筆とごみ箱は行の属性編集・コマンドバーの削除と同じ絵 |
| `undock`・`dock` | 操作パネルの切り離しと戻し(§64.4)。MM `floating-panel/dock-icon.ts` の `popOut`・`dockIn`(2026-11-07 に MM の絵へ改めた) |
| `dragMove`・`closeBar` | 浮いた窓の移動ハンドルの印と見出しの閉じる(MM `floating-panel.ts` の `drag-icon`・`close-icon`。閉じるは線幅 1.8 で、行の `close`(線幅 2)と分ける) |
| `shortcutPrev`・`shortcutNext` | ショートカットの行送りの ▲▼(MM `cad-model-float-menu.ts` の `.mode-shortcut-nav`) |
| `collision`・`collisionAuto`・`play` | 干渉チェックのモード(MM `cad-model-float-menu.ts` の `'port'` の絵。3 本目の線だけ線幅 2.4)、自動実行(MM `carryin-route-icon.ts` の `modelCollisionAuto`)、実行(`play`) |
| `addModel`・`library` | 3D 表示のメニューの「3D モデルを追加」(立方体 + 右下の「+」)・「3D モデルライブラリから追加」(本棚)。SiteVantage 独自(2026-11-07) |

`IconShape.width` はその線だけの線幅。`M3D_ICON_ROUND`(`move`・`rotate`・`scale`・`relocate`・`coordSite`・`coordObject`・`play`・`collisionAuto`)は MM の `ribbon-icon.ts`・`carryin-route-icon.ts` と同じく `stroke-linecap`・`stroke-linejoin` を round にする。

`sv-m3d-icon` は入力 `name` で `M3D_ICONS[name]` の形を描く。`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true">`(線幅は `M3D_ICON_STROKE` に無ければ 1.8。MM で 1.6・2 の絵はその値)の中に形ごとの `path` を置き、`fill` なら `fill="currentColor" stroke="none"`、`cls` は class、`dash` は `stroke-dasharray` にする。ホストは `pointer-events: none`(MM の `.icon` の当たりを持たない決め。速い 2 回目の押下を落とさない)。

#### 14.14.4. 辞書

ja / en の値は MM の辞書の値を写す。`{{x}}` は SiteVantage の `{x}` に直す。

| SiteVantage のキー | MM のキー |
|---|---|
| `model3d.panel.title` | `rightTool.model3d` |
| `model3d.panel.search` / `model3d.panel.clearSearch` | `cad.quickFilter` / `cad.clearSearch` |
| `model3d.panel.refresh` / `model3d.panel.settings` | `cad.refreshList` / アプリメニューの「3Dモデル設定」(model3d-cad の画面構成の ①。ja「3Dモデル設定」en「3D model settings」) |
| `model3d.panel.saveDirty` / `model3d.panel.saveClean` | `cad.saveBarDirty` / `cad.saveBarClean` |
| `model3d.panel.selectAll` / `model3d.panel.clearSelection` | `cad.selectAll` / `cad.clearSelection` |
| `model3d.panel.sort.default` / `.asc` / `.desc` | `poiTk.sortByTitleDefault` / `Asc` / `Desc` |
| `model3d.panel.show` / `hide` / `unlock` / `lock` / `duplicate` / `remove` | `cad.showSelected` / `hideSelected` / `unlockSelected` / `lockSelected` / `duplicateSelected` / `deleteSelected` |
| `model3d.panel.loading` / `listFailed` / `empty` / `noReference` | `cad.loading` / `cad.errorRefreshListFailed` / `cad.noSiteModels` / `cad.warnNoReferenceItem` |
| `model3d.row.dirty` / `failed` / `details` / `close` / `edit` | `cad.unsaved` / `cad.errorShowFailed` / `cad.showErrorDetail` / `cad.close` / `cadFloat.editAttributes` |
| `model3d.ops.lock` / `unlock` / `show` / `hide` / `close` | `cad.lock` / `cad.unlock` / `cad.show` / `cad.hide` / `cad.close` |
| `model3d.ops.mode.*` | `cadRibbon.move` / `rotate` / `scale` / `relocation` / `cadFloat.deform`。`collision`(干渉チェック)は `model3d.collision.mode` と同じ値 |
| `model3d.ops.coordAxis` / `coordAxisRotate` / `spaceSite` / `spaceObject` | `cadFloat.coordAxis` / `coordAxisRotate` / `cadRibbon.coordSite` / `coordObject` |
| `model3d.ops.moveStep` / `rotateStep` / `scaleFactor` / `shrink` / `enlarge` / `lockRatioOn` / `lockRatioOff` | `cadRibbon.moveAmount` / `rotateAmount` / `scaleFactor` / `shrink` / `enlarge` / `cadFloat.lockRatioOn` / `lockRatioOff` |
| `model3d.ops.limitValue.*` / `pivotValue.*` / `level` / `alignToFace` / `relocateGuide` | `cadFloat.limitVertical` / `limitHorizontal` / `pivot*` / `relocLevel` / `relocAlignFace` / `relocHint` |
| `model3d.ops.baselineSet` / `baselineReset` / `baseSetNotice` / `baseRestoredNotice` / `dispSite` / `dispObject` | `cadFloat.baseSet` / `baseRestore` / `cad.baseSetNotice` / `baseRestoredNotice` / `cadFloat.baseDispSite` / `baseDispObject` |
| `model3d.ops.edges` / `transparent` / `boundingBox` / `cancel` / `save` / `multiCount` | `cad.edges` / `cad.transparent` / `cadFloat.boundingBox` / `cadFloat.discardChanges` / `cad.save` / `cadFloat.multiTransformCount` |
| `model3d.ops.baseNotSet` | `cad.baseNotSetDisabled`(基準に戻すが押せない理由) |
| `model3d.row.show` / `hide` / `lock` / `unlock` | `cad.showSelected` / `hideSelected` / `lockSelected` / `unlockSelected`(行のボタンのツールチップ) |
| `model3d.library.title` / `search` / `clearSearch` | `rightTool.model3dLibrary` / `cad.searchItems` / `cad.clearSearch` |
| `model3d.library.addCategory` / `renameCategory` / `removeCategory` | `cad.addCategory` / `cad.renameCategory` / `cad.deleteCategory` |
| `model3d.library.view.*` / `loading` / `failed` / `empty` / `guide` | `cad.viewLargeIcons` / `viewSmallIcons` / `viewList` / `cad.loading` / `cad.loadFailed` / `cad.empty` / `cad.placeHint`(メニュー名を「3D モデルライブラリから追加」に読み替え) |
| `model3d.library.add` / `addTip` / `edit` / `editTip` / `removeItem` / `removeTip` | `cad.addItem` / `addItemTip` / `editItem` / `editItemTip` / `delete` / `deleteItemTip` |

消すキー(`model3d` の下。使う所が無くなる): panel.saveAll、row.locked・row.unlocked・row.visible・row.loading、ops.displacement・ops.scaleLock・ops.limit・ops.pivot、library.rename・library.remove。

#### 14.14.5. 区画(`model3d-panel.ts`)

- 並べ替えの状態は `TitleSort`(`'none'` を `'default'` に改める)。並べ方は今と同じ(タイトル → ID)。
- `selectAll()` は `visibleRows()` の ID を全部チェックし、`clearChecked()` は空にする。どちらも `aria-disabled` の条件(全解除はチェックが 0 件のとき)を先頭で見る。
- 一括のボタンの無効はチェックが 0 件(複製・削除は加えて書き込みの操作の途中)で、`aria-disabled` と押下の捨てで表す。
- 参照アイテム未設定の帯 `model3d-no-reference` は、同時変形が ON で、表示中でアンロックの行が 1 つ以上あり、`simultaneousRef` がそのどれでもないときに出す。
- 見出しの検索窓は検索語が空でないときクリアの × `model3d-search-clear` を出す(MM `app.html` の `header-search-clear`)。
- テスト ID: 今の `model3d-search`・`model3d-sort`・`model3d-refresh`・`model3d-settings-open`・`model3d-save-all`・`model3d-bulk-show`・`model3d-bulk-hide`・`model3d-bulk-duplicate`・`model3d-bulk-remove`・`model3d-list`・`model3d-list-loading`・`model3d-list-error`・`model3d-readonly` を残す。`model3d-check-all` を消し、`model3d-select-all`・`model3d-clear-selection`・`model3d-bulk-lock`・`model3d-bulk-unlock`・`model3d-panel-head`・`model3d-search-clear`・`model3d-no-reference` を足す。

#### 14.14.6. 行(`model3d-row.ts`)

- 構成: `.model-row` の中に `.model-row-top`(チェック・`.poi-icon`・`.model-info`(タイトルの行と、メモがあればメモの行)・`.model-status`)。読み込み中は `.row-loading-overlay`、失敗は `.row-error-overlay`。
- `.model-status` の並び(左から): 参照アイテム(同時変形 ON ∧ 表示中 ∧ アンロック ∧ 書ける)・ロック(表示中 ∧ 書ける)・表示(いつも)・属性編集(書ける)。ロックの解除だけは書けない記録で押せないので、書けないときはロックを描かない(今の「ロック中で書けないなら押せない」と同じ結果)。
- アイコンの拡大: `pointerenter` から 1 秒で、行のアイコンの右に `position: fixed` の札(`.icon-zoom`)を出し、`pointerleave` と一覧のスクロールで消す。大きさは画像の元の大きさ(長辺 256 px まで)。元の大きさが 28 px 以下なら出さない。
- テスト ID: 今の `model3d-row`・`model3d-row-check`・`model3d-row-title`・`model3d-row-dirty`・`model3d-row-conflict`・`model3d-row-reference`・`model3d-row-lock`・`model3d-row-visible`・`model3d-row-edit`・`model3d-row-details` を残し、`model3d-row-memo`・`model3d-row-error-close`・`model3d-row-loading` を足す。

#### 14.14.7. 操作パネル(`model3d-ops-panel.ts`)

- 見出し(`floating` が偽のときだけ): 題(13 px・太字なし。ダブルクリックで視点を移す)・`<sv-model3d-head-actions>`(ロック(表示中 ∧ 書ける)・表示)・フローティング・閉じる。MM `panel-embed-split.ts` の `.embed-header`(26 px・地 `--surface`・`padding: 0 4px 0 6px`)の写し(§64.4)。
- ショートカット(MM `.mode-shortcuts` の写し): 共有の部品 `sv-mode-shortcuts`(`src/renderer/app/mode-shortcuts.ts`、`ModeShortcuts`)に `[items]="shortcutItems()"`(`shortcuts()` の id・押せない姿に、アイコン `MODE_ICONS[id]`・文言の鍵 `model3d.ops.mode.<id>` を足した `ModeShortcutItem`)・`[active]`(今のモード)・`[viewportTitle]="opModeTooltip()"`・`[panel]="hostEl"`・`testIdPrefix="model3d-mode"` を渡し、`(pick)` を `pickModeShortcut(id)`(並びに無い・押せないモードは捨てる)で受ける。
- 部品 `sv-mode-shortcuts`(統合の残りの直しで、3D モデル・スペースクリア(§62.20)・パノラマの 2D マスク(§73.22)の 3 つの操作パネルが写して持っていた作りを 1 つにした):
  - 入力: `items`(`{ id, icon, labelKey, disabled, tip }` の並び)・`active`・`testIdPrefix`・`viewportTip`(包む要素の `svTooltip`)・`viewportTitle`(包む要素の `title`。`[attr.title]` で結び、null なら属性ごと出さない)・`panel`(1 行の数の基準の幅を測る宿の要素)・`memory`(宿が持つ欄の覚え `ModeShortcutsMemory`。無ければ部品が自分で持つ)。出力: `pick`(押せるボタンの id だけ)。
  - `.mode-shortcut-viewport`(高さ 44 px で切る)の中の `.mode-shortcut-grid`(列は `columns`、`translateY(−行 × 48 px)` で送る)に `items` を並べ、`aria-pressed` で選択、`aria-disabled` で選べないこと、`svTooltip` にボタンの `tip` を出す。testid は `<頭>-<id>`。1 行の数 `perRow` は箱の幅から `modeShortcutsPerRow(箱の幅, ▲▼ を描いているか, 宿の幅)` で求める(`ResizeObserver`。箱は `@if` の外なので `ngAfterViewInit` で 1 度 observe する)。行が 2 つ以上なら右に `.mode-shortcut-nav`(▲ `<頭>-prev`・▼ `<頭>-next`、20 px)、下に `.mode-shortcut-expand`(`<頭>-expand`。「すべて表示」/「1行に戻す」)。▲▼・すべて表示はボタンの `disabled` によらずいつも押せる。
  - 見せる行 `row` は選んだモードの行へ追随する(`modeShortcutRowFor`)。源は 選んだモードの位置・数・1 行の数で、どれかが替わったときだけ決め直す(ボタンの押せる・押せないだけの替わりでは、▲▼ で送った行を動かさない)。ホイールは `modeShortcutWheel` の答えで送る。見えない行のボタンは `tabindex=-1`。文字は `svFitText`。下に区切り線。
  - 欄の覚え `ModeShortcutsMemory`(宿のフィールド `shortcutMemory = new ModeShortcutsMemory()` を `[memory]` で渡す。3 つの操作パネルとも): すべて表示 `expanded`・1 行の数 `perRow` は覚えの signal を部品がじかに読み書きし、見せる行は部品の破棄のときに源(選んだモードの位置・数・1 行の数)と一緒に覚えへ書く。作り直したとき、源が覚えと同じなら覚えの行から始め、違えば `modeShortcutRowFor` で選んだモードの行へ送る。これで欄が宿の `@if` で消えて戻っても(3D モデルの `showOps` の偽 → 真、ロックと解除など)、切り出す前に宿が持っていたときと同じく、すべて表示と送った行が残る。
  - ボタンと包む要素の `svTooltip` は、文が null・空なら吹き出しを出さず、`aria-describedby` などの属性も足さない(UT-7482 g。指令がホストに付けるのは pointerenter・pointerleave・pointerdown の受け手だけで、文が空なら何もしない)。3D モデルの操作パネルは `tip`・`viewportTip` を渡さない(null)。
  - 宿の要素は `display: contents`(宿の `.menu-root` の縦並びにそのまま並ぶ)。見た目(`MODE_SHORTCUTS_CSS`)は 3 つの操作パネルが持っていた値のまま(`.mode-shortcut*`・ボタンの `.reloc-btn`・`.icon-btn`)で、宿の CSS からは除いた。
- 並び `shortcuts()`(`linkedSignal`): `modeShortcuts(movable)` のうち「干渉チェック」は `collisionSelectable`(判定の実行中でない ∧ 同時変形 OFF ∧ 変形できる)か今のモードのときだけ並べ、判定の実行中は直前の顔ぶれを保って全部 `disabled`(MM `blocksAll`)。理由 `opModeTooltip` はビューポートの title(§61.8)。
- 同時変形を ON にしたとき「干渉チェック」なら「移動」へ移して `movedNotice` を立て、`.row.mode-moved-row`(`model3d-mode-moved`。`#f0b429` の地に `#2b1a00`)を出す。モードが変わる・同時変形 OFF・行が替わると下ろす。
- ショートカット・座標系・モードごとの入力は `showOps = canEdit ∨ (simultaneous ∧ multiCount > 0)` のときだけ描く(MM `canEdit() || canMoveRotate()`)。描かないときは `.head-row + .action-row`・`.action-row:first-child` で下の段の区切り線を引かない。
- 下の段: 基準(書けるとき)→ 空き → 干渉チェックの自動実行 `model3d-collision-auto`(`.icon-btn.port-btn`、右に 8 px)→ エッジ・バウンディングボックス・透過。
- 座標系の行・移動・回転・スケール・再配置・変形・下の段・知らせ・基準変位・保存の行は MM の同名の class と CSS を写す。
- 再配置の既定を `{ limit: 'vertical', pivot: 'origin', levelHorizontal: false, alignToFace: false }` に改め、移動制限を替えたら基準点を `'origin'` へ戻す(MM `setRelocationAxisLimit`)。同じ制限を押したときは何もしない。水平にする・選択面に合わせるは押すたびに切り替える。
- スケールの倍率は部品の signal(既定 `DEFAULT_SCALE_FACTOR`)。縮小は `1 / 倍率`、拡大は `倍率` を 3 軸に掛ける。倍率の欄の 0 以下・数でない値は直前の値へ戻す。
- 回転量のプリセットは `ROTATE_PRESETS` を `scene.rotateStepDeg` へ入れる。
- 基準設定・基準に戻すを押すと `BASE_NOTICE_MS` のあいだ知らせを出す(押し直すと数え直す。部品を壊すと時計を止める)。
- 基準変位は `baselineDisplacement(基準, 今, effectiveSpace(mode, space))` が null でないときだけ出す。
- エッジ・バウンディングボックス・透過は表示中だけ押せ、非表示のあいだは `aria-disabled` で理由(表示中だけ)を出す(MM `hiddenReason`)。
- 変形が効かないあいだ(`transformBlocked`)は、変形の入力のボタンを `aria-disabled` にし、ツールチップに理由を出す(今の `fieldset` の `disabled` をやめる)。表示の切り替えと保存の行は止めない。
- 同時変形が ON のとき、ショートカットの下に件数の行(アンロック中で変形を止めていない行の数)を出す。
- テスト ID: 今の `model3d-ops-title`・`model3d-ops-lock`・`model3d-ops-visible`・`model3d-ops-close`・`model3d-mode-*`(`model3d-mode-prev`・`model3d-mode-next`・`model3d-mode-expand`・`model3d-mode-moved`・`model3d-collision-auto` を含む)・`model3d-move-step`・`model3d-move-{x,y,z}-{plus,minus}`・`model3d-rotate-step`・`model3d-rotate-*`・`model3d-scale-{x,y,z}`・`model3d-joint*`・`model3d-resize*`・`model3d-baseline-set`・`model3d-baseline-reset`・`model3d-look-*`・`model3d-ops-cancel`・`model3d-ops-save` を残し、`model3d-move-preset`・`model3d-rotate-preset`・`model3d-scale-lock`・`model3d-scale-factor`・`model3d-scale-shrink`・`model3d-scale-enlarge`・`model3d-reloc-limit-{vertical,horizontal}`・`model3d-reloc-pivot`・`model3d-reloc-level`・`model3d-reloc-align`・`model3d-space-{site,object}`・`model3d-base-notice`・`model3d-disp`・`model3d-multi-count` を足す。

#### 14.14.8. ライブラリ(`library-panel.ts`)

- 見出し `.panel-head`: 題 `model3d.library.title`・検索窓 `library-search`・検索語が空でないときのクリアの × `library-search-clear`。
- カテゴリの行: 選択欄・+(`library-category-add`)・鉛筆(`library-category-rename`)・ごみ箱(`library-category-remove`)。鉛筆とごみ箱はカテゴリを選んでいるときだけ描く。
- 表示形式は `.view-switch` の 3 つの `.switch-btn`(`library-view-icon-l`・`library-view-icon-s`・`library-view-list`)。
- 一覧は `.item-grid`(大 96 px・小 64 px の最小幅の格子、`.item-tile` と正方形の `.thumb-tile`、題は 2 行まで)と `.item-list`(`.item-row` に 40 px の `.thumb-row`・題・「カテゴリ / ファイル名」)。テスト ID `library-item`・`library-thumb`・`library-noimage` は両方の形で同じ要素に付ける。
- 操作の行 `.actions`: アイテム追加(`btn-primary`)・編集・空き・削除(`btn-danger`)。無効は `aria-disabled`。

#### 14.14.10. ダイアログ・プレビュー・メニュー(段 4)

機能設計 §13.27.2 の #25〜#27・#33〜#35 の作り。

- 配置ダイアログ(`place-dialog.ts`): 根は `.modal.modal-wide`(幅 900 px)。`header.dialog-header` に `h3.dialog-title`・`.spacer`・キャンセル(`place-cancel`)・確定(`place-submit`)。その下の `.dialog-columns` に `.form-column`(420 px)と `.preview-column`(高さ 480 px)。フォームは `section.section` を 4 つ(基本情報: タイトル・CAD ファイル・メモ / 読込情報: 配置座標(属性編集では描かない)/ 変換: Y-up→Z-up の `.check-field`・原点補正 / アイコン: ラジオ)並べ、各節は `h4.section-title`・`p.section-desc`・`.section-fields`、欄は `label.field`(見出しの文字の下に入力)。検証の文言は `.validation-text`(検証中)か `.error-text`(失敗)、成功は `.validation-text`。
- 題: 属性編集は `model3d.place.editTitle`、ライブラリからは `model3d.place.titleFromLibrary`({name})、ローカルは `model3d.place.title`。確定の文言: 処理中は `model3d.place.loading`(属性編集は `model3d.place.saving`)、属性編集は `model3d.place.ok`、ライブラリは `model3d.place.add`、ローカルは `model3d.place.submit`。
- アイコンの「プレビューをアイコンにする」(`capture`)は、プレビューの状態が読み込み済みでないあいだ押せない。選んだら `ModelPreview.capture()` の PNG を部品に持って `.icon-sample-captured`(48 px)で見せ、「今の表示で撮り直す」(`place-icon-recapture`)で撮り直す。確定はその PNG を使い、撮れていなければ確定の時点で撮る。
- アイテムの追加・編集ダイアログ(`item-dialog.ts`): 根は `.modal.modal-wide`(幅 820 px)。見出しの行に題・キャンセル(`item-cancel`)・登録 / 保存(`item-submit`)。`.form-column`(300 px)に 2 節(基本情報: タイトル・カテゴリ・新しいカテゴリ名・(編集)CAD ファイル・サムネイル / 変換: Y-up→Z-up・原点補正)。CAD ファイルは `.current-file`(「現在: 名前」)と見えるファイルの選択(`item-replace`)。追加ではファイル名を `item-file` に出す。サムネイルは「現在の表示をサムネイルに」(`item-thumbnail-capture`。プレビューを読み終えたときだけ描く)・画像のファイルの選択(`item-thumbnail-file`)・96 px の `.thumbnail-preview`・消す(`item-thumbnail-clear`。サムネイルがあるときだけ)。
- 読み込みのエラーのダイアログ(`load-error-dialog.ts`): `h3.modal-title`(`model3d.load.errorTitle` = `cad.errorShowFailed`)・`p.model-name`・形式の不正なら `p.error-guide`(`model3d.load.formatHint` = `cad.errorInvalidFileFormat`)・`pre.error-detail`(種別の文言)・塗りの閉じる(`model3d-load-error-close`)。
- プレビュー(`model-preview.ts`): 上に `.preview-toolbar`(`.check-field-inline` のエッジ表示 `model-preview-edges`・座標軸表示 `model-preview-axes`、`.color-field` の背景色 `model-preview-background`)。既定はエッジ OFF・座標軸 ON・`PREVIEW_BACKGROUNDS[0]`(#4d4d4d)。下に `.preview-root`(角丸 6 px・地 `--hover-bg`)の中に canvas と `.preview-overlay`(読み込み中は回る印 `model-preview-loading`、失敗は `.preview-error` の `model3d.preview.failed` `model-preview-error`)。ファイルが無いときは `.preview-placeholder` に `model3d.preview.placeholder`、自動プレビューが OFF で読む前は `.preview-placeholder` に「プレビュー」(`model-preview-load`)。状態は `loaded()` で呼び手に見せる(アイコンの選択の可否に使う)。
- 3D 表示のメニュー(`view-menu.ts`): 文言のキーは変えず、値を `cad.ctxLoadModel`・`ctxLoadModelAtOrigin`・`ctxAddFromLibrary` の値にする。`model3d.library.guide` は `cad.placeHint` の値のまま。
- 行の拡大を閉じる: `Model3dUiState.listScrolled`(数の signal)を区画の一覧の `scroll` で増やし、行はその変化で拡大を閉じる。

辞書(足す・改めるキー。値は mmview2 の値):

| SiteVantage のキー | MM のキー |
|---|---|
| `model3d.place.title` / `titleFromLibrary` / `editTitle` / `submit` / `add` / `ok` / `loading` / `saving` | cadAdd.title / `titleFromLibrary` / `cadAttr.title` / cadAdd.load / `add` / `cadAttr.ok` / cadAdd.loading / `cadAttr.saving` |
| `model3d.place.sectionBasic` / `sectionBasicDesc` / `sectionLoad` / `sectionLoadDesc` / `sectionTransform` / `sectionTransformDesc` / `sectionIcon` / `sectionIconDesc` | `cadAdd.*` の同名 |
| `model3d.place.titleLabel` / `memo` / `position` / `yUp` / `origin` / `file` | cadAdd.poiTitle / `memo` / `position` / `yUpToZUp` / `originCorrection` / `cad.cadFile` |
| `model3d.place.iconKeep` / `iconThumbnail` / `iconCapture` / `iconNotReady` / `iconRecapture` / `saveFirst` / `previewUnavailable` | cadAdd.iconKeep / `iconLibraryThumbnail` / `iconPreview` / `iconPreviewNotReady` / `iconRecapture` / `cadAttr.dirtyBlocked` / `previewUnavailable` |
| `model3d.item.addTitle` / `editTitle` / `register` / `save` / `sectionBasic` / `sectionBasicDesc` / `sectionTransformDesc` / `category` / `newCategory` / `newCategoryName` / `currentFile` / `thumbnail` / `thumbnailCapture` | `cad.addItemTitle` / `editItemTitle` / `register` / `save` / `itemSectionBasic` / `itemSectionBasicDesc` / `itemSectionTransformDesc` / `category` / `newCategory` / `newCategoryName` / `currentFile` / `thumbnail` / `cadPreview.useAsThumbnail` |
| `model3d.preview.edges` / `axes` / `background` / `load` / `placeholder` / `failed` | `cadPreview.showEdges` / `showAxes` / `background` / `showPreview` / `placeholder` / `cad.previewFailed` |
| `model3d.load.errorTitle` / `formatHint` / `close` | `cad.errorShowFailed` / `errorInvalidFileFormat` / `close` |
| `model3d.menu.load` / `fromLibrary` | (意図的な差。2026-11-07 のユーザー指示で「3D モデルを追加」「3D モデルライブラリから追加」。mmview2 は `cad.ctxLoadModel` / `ctxAddFromLibrary`。`loadAtOrigin` は同日に除いた) |

消すキー(`model3d` の下): place.icon、item.replace・item.thumbnailPick、preview.loading・preview.label。

#### 14.14.9. 単体試験の対象

`model3d-ui.ts`・`mode-shortcut-layout.ts` は分岐 100%(`test/renderer/app/model3d/model3d-ui.test.ts`・`mode-shortcut-layout.test.ts`)。部品は TestBed を使わず、原文と辞書の照合(`test/renderer/app/model3d/model3d-clone-sources.test.ts`)で構成・テスト ID・辞書のキーと値を確かめる(test-unit の方針 6)。

#### 14.14.11. 移動のギズモに添える水平の回転

機能設計 §13.19.5。移植元は mmview2 `cad/cad-transform-gizmo.ts` の `moveWithRotate`・`nearestQuadrant`・`quadrantAngle`・`moveRotateArcParts`(model3d-cad 詳細設計 §4.48)。

| 置き場 | 中身 |
|---|---|
| `gizmo.ts` | `GizmoAxis` に `'rz'`(円弧)。`GizmoQuadrant {sx, sy}`、`MOVE_ROTATE_ARC_RADIUS` 0.68・当たりの管の半径 0.06・`QUADRANT_HYSTERESIS` 0.1・`QUADRANT_VERTICAL_RATIO` 0.05、純関数 `nearestQuadrant(toCamera, previous)`・`quadrantAngle(quadrant)`(第一象限 0、(−,+) π/2、(−,−) π、(+,−) −π/2) |
| `TransformGizmo` | `moveWithRotate`(既定 偽。setter は作った形が食い違えばその場で作り直す。ドラッグ中は `end`・`cancel` の後に作り直す)・`buildsMoveWithRotate`(移動の形を添えて作ったか)・`quadrant` |
| `model3d-controller.ts` | 口 `moveWithRotate?()`(省けば偽)。`#syncGizmo` が付ける前にギズモへ渡す(部材のギズモは偽)。円弧で始めたドラッグは `physics.dragBegin(id, 'rz', 'rotate')`、`horizontal` は偽 |
| `model3d-ops-panel.ts` | `moveWithRotate = settings().model3d.gizmoMoveWithRotate`。移動の欄の後ろに `.row.coord-row.horizontal-rotate-heading`(`model3d-horizontal-rotate`。`model3d.ops.horizontalRotate`)と `.op-block.horizontal-rotate-block`(回転量 `model3d-hrotate-step`・`model3d-hrotate-preset` は `scene.rotateStepDeg` を共有、`.axis-grid.axis-grid-single` の `model3d-hrotate-z-{plus,minus}` が `rotate('z', ±1)`。押せない条件は移動の ±ボタンと同じ `!canEdit()`) |
| `model3d-settings.ts` | 「アンロックを同時変形する」の次の行にチェックボックス `model3d-settings-gizmo-move-rotate`(`model3d.settings.gizmoMoveWithRotate`)。変えた時点で `setModel3d({ gizmoMoveWithRotate })` |
| 設定 | `Model3dSettings.gizmoMoveWithRotate`(既定 真)。`readModel3d` は真偽でなければ既定、`parseModel3dPatch` は真偽でなければ拒む、`mergeModel3d` と `SettingsStore.patch` は項目ごとに重ねる |
| `viewport.ts` | 3D モデルの口とスペースクリアの持ち手の口(§62.17.4)へ同じ値を渡し、選択の枠の effect で値も読んで `scene.requestRender()`(描く前の同期でギズモを作り直す) |
| 辞書 | `model3d.ops.horizontalRotate`・`model3d.settings.gizmoMoveWithRotate`(値は mmview2 の `cadFloat.horizontalRotate`・`settingsDialog.cadGizmoMoveWithRotate` と同じ) |

- 形(移動のモードで `moveWithRotate` が真のとき): 見た目に `rz` の 1/4 のトーラス(半径 0.68・管 0.01、色 0x0000ff)と真ん中の矢印(底の半径 0.035・長さ 0.09)、当たりに `rz` の 1/4 のトーラス(管 0.06)、XY 平面の当たりを見た目と同じ 0.35 角((0.25, 0.25) 中心)、補助線に回転のリングと同じ半円を足す。偽のときと回転・尺度のモードは今の形のまま。
- 象限: `update` が root の向きを決めた後に、カメラへの向き(透視はカメラの位置 − root の位置、平行投影は視線の逆向き)を root の向きの逆で回して `nearestQuadrant` に渡し、変わったら XY 平面と `rz` の見た目・当たりの子の `rotation.z` を `quadrantAngle` にする(補助線は回さない)。作り直しのたびにも当て直す。添えていないとき・ドラッグ中は決め直さない。
- ドラッグ: `begin('rz')` は軸を Z(`space` が `'local'` なら対象の向きで回す)とし、面の法線をその軸にする。`drag` は回転のモードと同じ式(押した点と今の点の角の差を軸のまわりに前から掛ける)で、位置は変えない。
- 試験の口 `gizmoProbeHandles`: 添えた移動では `center`・`x`・`y`・`z` に続けて、今の象限の `xy`(局所 (0.25, 0.25, 0) を象限の角で回した点)と `arc`(半径 0.68 の 45° の点を同じく回した点)を返す。回転のモードの `rz`(輪の 45° の点)と名前を分ける。
