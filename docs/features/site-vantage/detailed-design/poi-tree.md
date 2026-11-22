<!-- detailed-design.md のパーツ(§33 POI の表示の木)。節番号(§)は通し番号。目次: ../detailed-design.md -->

## 33. POI の表示の木

機能設計 §33 を実装の単位へ落とす。要件は §3.33(REQ-500〜REQ-508)。保存の形はドールハウスの状態(§12.2.3)と同じくサイトごとの行の列(`site-rows.ts`)に載せ、木の組み立てと見える判定は Angular に依存しない純関数にする。

### 33.1. ファイル構成

| ファイル | 新規 / 変更 | 中身 |
|---|---|---|
| `src/shared/poi-filter.ts` | 新規 | 入切の状態 `PoiFilterState`・保存の行 `PoiFilterRow`・書き `PoiFilterPatch`・上限 `POI_FILTER_LIMITS`・検証 `parsePoiFilterState`・`parsePoiFilterPatch`・列への操作 `applyPoiFilterPatch`・`readPoiFilterRows`・`findPoiFilter` |
| `src/shared/bridge-api.ts` | 変更 | `AppSettings` に `poiFilters`、`SettingsPatch` に `poiFilter` を足し、`showPois` を除く。`DEFAULT_SETTINGS`・`parseSettingsPatch` も同じ |
| `src/shared/left-sections.ts` | 変更 | `LEFT_SECTIONS` に `poi` を足す |
| `src/main/settings-store.ts` | 変更 | `normalizeSettings`・`patch`・`setInstances` に `poiFilters`。`showPois` を読まない |
| `src/main/ipc.ts` | 変更 | `settingsUpdate` で `poiFilter` のインスタンスが登録済みかを確かめる |
| `src/renderer/services/settings.service.ts` | 変更 | `mergeSettings` に `poiFilters`、`showPois` を除く |
| `src/renderer/services/poi-tree.ts` | 新規 | 純関数 `buildPoiTree`・`poiTypeKey`・`isPoiShown`・`checkOf`・`toggleKeys`・`shownCount`(§33.3) |
| `src/renderer/services/poi-filter.service.ts` | 新規 | `PoiFilterService`(§33.4) |
| `src/renderer/services/poi.service.ts` | 変更 | `setEnabled`・状態 `off` を除き、印を渡すときに `setShown` で受けた判定で絞る(§33.5) |
| `src/renderer/app.config.ts` | 変更 | `PoiFilterService` の提供と、サイトへの追従・判定の受け渡しの `effect` |
| `src/renderer/app/left-toolbar-layout.ts` | 変更 | `poi` の題・絵柄、`disabledLeftSections` に `siteOpen` |
| `src/renderer/app/left-toolbar.ts`・`left-panel.ts` | 変更 | `siteOpen` を渡し、`left-section-poi` に `<sv-poi-tree>` を置く |
| `src/renderer/app/poi-tree.ts` | 新規 | `<sv-poi-tree>`(§33.6・§33.7) |
| `src/renderer/app/poi-tools.ts` | 変更 | 「POI を表示」のチェックと状態 `off` の文言を除く |
| `src/renderer/app/viewport.ts` | 変更 | `showPois` を `PoiService` へ渡す `effect` を除く |
| `src/renderer/i18n/ja.json`・`en.json` | 変更 | `leftToolbar.section.poi`・`poiTree` の名前空間・帯の文言 `notice.poiFilterSaveFailed` を足し、設定の「POI を表示」と POI の区画の「切っている」の文言を除く |
| `e2e/support/app.ts` | 変更 | `LeftSectionName` に `poi` |
| `e2e/fake-ivion` | 変更なし | 既存の `poi_types`・`poi_type_groups` の応答(kke の形)を使う |

### 33.2. 設定(`settings.json` の `poiFilters`)

| キー | 型 | 中身 |
|---|---|---|
| `poiFilters` | `PoiFilterRow[]` | 書いた順(末尾ほど新しい)。既定は空 |
| `poiFilters[].instanceId` | string | インスタンスの ID |
| `poiFilters[].siteId` | number | サイトの ID |
| `poiFilters[].state.types` | number[] | 入れている種類の ID(重ならない安全な整数、昇順で保存) |
| `poiFilters[].state.untyped` | boolean | 「種類なし」を入れているか |
| `poiFilters[].collapsed` | string[](任意) | 畳んでいるグループの key(§33.3 の `PoiTreeGroup.key`。昇順・重ならない)。空なら持たない(§33.7) |

- `POI_FILTER_LIMITS.typesMax` は 2000。超える・整数でない・重なる ID の列は形の違い。
- `parsePoiFilterPatch` は `{ instanceId, siteId, state }` だけを受け、他のキー・空の `instanceId`・負の `siteId` は null。`ipc.ts` は `instanceId` が登録済みでなければ `badArgument`。
- `readPoiFilterRows` は `readSiteRows` で、形の合わない行と登録に無いインスタンスの行を捨て、同じ組は後ろを残し、後ろの 500 行を残す。`applyPoiFilterPatch` は `putSiteRow`。`setInstances` はクロップ・ドールハウスと同じ書き込みで登録に無いインスタンスの行を落とす。
- `showPois`: `normalizeSettings` は読まない(保存のときに落ちる)。`parseSettingsPatch` は知らないキーとして null。

### 33.3. `poi-tree.ts`(純関数)

| 名前 | 中身 |
|---|---|
| `PoiTreeType` | `{ key, typeId, name, iconId, count }`。`typeId` が null の行は「種類なし」で、`key` は `'untyped'`、他は `'t' + typeId` |
| `PoiTreeGroup` | `{ key, groupId, name, types, count }`。`groupId` が null は「グループなし」で `key` は `'ungrouped'`、他は `'g' + groupId` |
| `buildPoiTree(list, lang, labels)` | 木を作る。グループと種類は `pickLocalized` の名前を `Intl.Collator(lang, { numeric: true })` で並べ、同じなら ID の順。名前が空なら `labels.unnamed`。属するグループが一覧に無い種類は「グループなし」へ、種類が一覧に無い POI は「種類なし」へ数える。「グループなし」は該当があるときだけ最後に置き、その中の種類の後に「種類なし」(数えた POI があるときだけ)を置く |
| `isPoiShown(list, poi, state)` | 種類が一覧に在れば `state.types` にその ID があるか、無ければ `state.untyped` |
| `checkOf(keys, state)` | 行の列(種類の key)の入っている数から `'on'`・`'off'`・`'mixed'`。空の列は `'off'` |
| `toggleKeys(state, keys)` | `checkOf` が `'on'` なら列を全部外し、それ以外なら全部入れた新しい状態(種類の ID は昇順) |
| `shownCount(tree, state)` | 入っている種類の件数の和 |

### 33.4. `PoiFilterService`

- 依存: `settings`(`settings`・`patch`)、`notices`(`report`・`clear`)、`poi`(`list`・`iconUrls`)、`language()`、`labels()`(`unnamed`・`ungrouped`・`untyped` の辞書の文字)。
- signal: `#site`(`{ instanceId, siteId } | null`)、`state`(`PoiFilterState`。既定 `{ types: [], untyped: false }`)。
- computed: `tree`(`poi.list()` が null なら空。`buildPoiTree`)、`allKeys`、`allCheck`、`total`(全件)、`shown`(`shownCount`)、`shownPredicate`(`(poi) => isPoiShown(list, poi, state)`)。
- `follow(key)`: 組が変わったときだけ、`findPoiFilter` の保存した状態(無ければ既定)に替える。
- `toggleType(key)`・`toggleGroup(groupKey)`・`toggleAll()`: `toggleKeys` で状態を替え、`#save()`。サイトが無ければ何もしない。
- `checkOfGroup(group)`・`isOn(typeKey)`: 画面が使う。
- `#save()`: `settings.patch({ poiFilter: { instanceId, siteId, state } })`。偽か拒否で `notices.report('app:poiFilter', 'poiFilterSaveFailed')`、真で `clear`。
- `app.config.ts`: ドールハウスと同じく `instances.selectedId()` と `site.selectedSite()` から `follow` を呼ぶ `effect`、`shownPredicate()` を `poi.setShown(...)` へ渡す `effect`。

### 33.5. `PoiService` の変更

- `#enabled`・`setEnabled`・状態 `off` を除く。読む条件は `handle` があることだけ。
- `setShown(predicate)`: 判定を置き換え、`#syncView()` を呼ぶ(世代は進めず、一覧と絵と選択は捨てない)。既定の判定は「出さない」(`() => false`)。
- 印はこの判定に加えて、プロジェクトエクスプローラーで利用者が隠した POI(`hiddenIds`。§63.5.4)も除く。
- `#syncView()`: `list.pois` のうち判定が真のものだけを印にして `view.setPois` へ渡す。ビューの当たり判定は渡した印だけを見るので、出していない POI はホバー・クリックで選べない。
- アイコンの読み込み: 印に使う絵に加えて、POI が 0 件の種類のアイコンも読む(`iconsToLoad`。§9.4.4)。木の種類の行はこれを `iconUrls` から引く(2026-11-05 の不具合の修正。これまでは印に使う絵だけを読んでいたので、kke では POI の無い 40 種類の行が既定の丸になっていた)。

### 33.6. `<sv-poi-tree>`

- 置き場は `<sv-left-panel>` の `left-section-poi`(他の節と同じく `[hidden]` で隠して置いたままにする)。見出し `.panel-head` は「POIタイプ」(`poiTree.title`)と「表示 n / m 件」、その右に `poi-tree-expand-all`(⊞)・`poi-tree-collapse-all`(⊟)(`poiTree.expandAll`・`poiTree.collapseAll`。`PoiFilterService.setAllCollapsed(false / true)`)。
- 状態の文言(`poi-tree-message`): サイトを開いていない(`poiTree.noSite`)・読み込み中(`poiTree.loading`)・失敗(`poiTree.error`)・0 件(`poiTree.empty`)。読み込みの状態は `PoiService.state` を見る。
- 先頭の行(`poi-tree-all`)はボタン `poi-tree-select-all`(`poiTree.selectAll`。`selectAll()`)・`poi-tree-select-none`(`poiTree.selectNone`。`selectNone()`)と全件の数(`poi-tree-count`)。グループの行(`poi-tree-group`、`data-key`)、種類の行(`poi-tree-type`、`data-key`)。各行は `label` の中にチェック(`poi-tree-check`、`[checked]` と `[indeterminate]`)・名前・件数(`poi-tree-count`)。種類の行は 16 px 字下げし、右端にアイコン(`PoiService.iconUrls` の `iconId` の URL。無ければ `--accent` の丸)。
- チェックの `change` は既定の動きを止め(`preventDefault` 相当に、描き直しで `[checked]` へ戻す)、サービスの `toggle*` を呼ぶ。
- 行の高さ 28 px、件数は `--muted` の右寄せ、0 件の行は名前も `--muted`。色はテーマの変数だけを使う。

### 33.7. グループの折り畳み(機能設計 §33.4・§33.6)

2026-11-05 のユーザー指示で足した(要件 REQ-508)。畳みは入切(`PoiFilterState`)とは別に、保存の行 `PoiFilterRow` の任意のキー `collapsed` に持つ。入切の純関数(`toggleKeys` など)と `PoiFilterState` の形は変えない。

| ファイル | 変更 |
|---|---|
| `src/shared/poi-filter.ts` | `PoiFilterRow.collapsed?`(`PoiFilterPatch` も同じ)、上限 `POI_FILTER_LIMITS.collapsedMax`(2000)、検証 `parsePoiFilterCollapsed`、引く `findPoiFilterCollapsed` |
| `src/renderer/services/poi-filter.service.ts` | signal `collapsed`、`isCollapsed(group)`・`toggleCollapsed(group)`・`setAllCollapsed(collapse)`、`selectAll()`・`selectNone()`、`follow` と `#save` で `collapsed` も扱う |
| `src/renderer/app/poi-tree.ts` | グループの行に開閉のボタン `poi-tree-toggle`、畳んだグループの種類の行を出さない |
| `src/renderer/i18n/ja.json`・`en.json` | `poiTree.collapse`・`poiTree.expand`(ボタンの `aria-label` と `title`) |

- `parsePoiFilterCollapsed(v)`: 文字列の配列で、各値が `g` + 整数か `ungrouped`、重ならず 2000 件以下なら昇順にした列、他は null。
- `parsePoiFilterPatch`: `collapsed` は任意。在れば `parsePoiFilterCollapsed` で確かめ、null なら書き全体を null(`badArgument`)。空の列は持たない形にそろえる。
- `readPoiFilterRows`: `collapsed` が壊れた行は入切を残して `collapsed` だけを捨てる(入切を失わないため)。`collapsed` の無い前の版の行はそのまま読める。`applyPoiFilterPatch` は書きの `collapsed`(空なら持たない)を行へ写す。
- `findPoiFilterCollapsed(rows, instanceId, siteId)`: その組の `collapsed`、無ければ空の列。
- `PoiFilterService.follow(key)`: 組が変わったとき、入切と一緒に `collapsed` を保存した値(無ければ空)に替える。
- `toggleCollapsed(group)`: サイトが無ければ何もしない。`group.key` を列から除くか足して昇順にし、`#save()`。入切(`state`)は変えない。
- `setAllCollapsed(collapse)`: サイトが無ければ何もしない。真なら木の全部のグループの key を昇順にした列、偽なら空の列にし、今と同じなら保存せず、違えば `#save()`。入切は変えない。
- `selectAll()`: 全部入っていれば何もせず、そうでなければ `toggleKeys(state, allKeys)`(一部なら全部入れる)で `#save()`。`selectNone()`: 全部外れていれば何もせず、そうでなければ `EMPTY_POI_FILTER` にして `#save()`。
- `#save()`: `{ instanceId, siteId, state }` に、`collapsed` が空でなければ `collapsed` を足して `settings.patch` する(入切を押したときも畳みを一緒に書く)。
- `<sv-poi-tree>`: グループの行の先頭(チェックの `label` の前・外)に `<button type="button" data-testid="poi-tree-toggle">` を置く。中身は開いて `▾`・畳んで `▸`、`aria-expanded` は開いているか、`aria-label`・`title` は `poiTree.collapse` / `poiTree.expand`、押すと `toggleCollapsed(g)`。畳んだグループは種類の行を描かない(`@for` を空の列で回す)。ボタンは `label` の外なのでチェックを入切しない。
- 字下げ: ボタンは幅 16 px・色 `--muted`(ホバーで `--app-fg`)。先頭の行はボタンを左 30 px から並べ、グループの行の名前は `font-weight: 600`、種類の行はグループのチェックから 16 px 字下げ(左 46 px)。

### 33.8. 印の描き方(機能設計 §33.7)

| ファイル | 変更 |
|---|---|
| `src/renderer/view/constants.ts` | `POI_MARKER_PX` を 32 にし、`POI_SELECTED_PX`・`POI_ICON_PX` を除く |
| `src/renderer/view/poi-layer.ts` | シェーダを描き替える(下)。`PoiMarkerDraw.occlude` と頂点の属性 `aOcclude`、定数 `POI_OCCLUDE_BIAS_M`(0.3 m)。材質は `depthTest` を真(`depthWrite` は偽のまま) |
| `src/renderer/view/poi-pick.ts` | `pickPoi` を四角の当たり(中心から ±16 px)にし、`markerRadius` を `markerHalf` に替える |
| `src/renderer/view/site-view-controller.ts` | `PoiMarkerInput.occlude` を印へ渡す。`#pick` は隠れる印の画素の点群(`pickAt`)が印より 0.3 m を超えて手前なら外し、次の候補を見る(パノラマの表示の間は見ない)。名札のための `poiScreenPosition(id)` |
| `src/shared/bridge-api.ts`・`src/main/poi-source.ts` | `PoiView.visibilityCheck`(任意。`visibility_check === true` のときだけ真) |
| `src/renderer/services/poi.service.ts` | 印に `occlude: poi.visibilityCheck === true` を渡す |
| `src/renderer/app/viewport.ts` | 吹き出し(`poi-tooltip`)を名札(`poi-label`。`data-poi-id`・`data-state` は `hover` / `selected`)に替え、`#startPoiLabels` が描くたびに位置を写す |

- 頂点のシェーダ: `aOcclude` が真なら視点の空間の位置を視点の側へ `POI_OCCLUDE_BIAS_M` 寄せて投影し、偽なら投影の後に `gl_Position.z = -gl_Position.w × 0.999999`(近平面)にして深度の判定を必ず通す。`gl_PointSize` は `POI_MARKER_PX × 画素比`。
- 断片のシェーダ: 区画があればアトラスの区画を四角いっぱいに写し、透明(α < 0.02)は捨てる。区画が無ければ半径 3 px の角丸の四角を強調色で塗り、中心に半径 5 px の白い丸。状態(`aState`)は見た目を変えない(属性は重なりの順のために残す)。
- 名札の位置は `poiScreenPosition` の中心の右 16 px(印の右端)で、縦は中心にそろえる(`translateY(-50%)`)。題名は `PoiService.rows()` の題名(無ければ「(タイトルなし)」)。

### 33.9. 単体試験の方針

- `poi-filter.ts`・`poi-tree.ts`・設定の読み・検証は値を直接渡して試す。
- `PoiFilterService` と `PoiService.setShown` は偽の設定・知らせ・ビューで試す。
- 部品(`poi-tree.ts`・`left-panel.ts`・`poi-tools.ts`)はテンプレートの原文と辞書を照合し、DOM の振る舞いは E2E(`e2e/poi-tree.spec.ts`)で見る。
