<!-- detailed-design.md のパーツ(§26 右パネルの POIツール)。節番号(§)は通し番号。目次: ../detailed-design.md -->

## 26. 右パネルの POIツール

機能設計 §26 を実装の単位へ落とす。要件は §3.26(REQ-400〜REQ-410)。写す元は mmview2 の `poi/poi-items.service.ts`・`poi-list-order.ts`・`poi-export.service.ts`・`poi-writeback.service.ts`・`poi-import.service.ts`・`poi-import-template.ts`・`poi-batch-edit-dialog.ts`・`poi-share-url.ts`・`cad/route-poi.util.ts`・`ivion/iv-group.ts`(`buildSelectableGroups`)。

### 26.1. ファイル構成

| ファイル | 新規 / 変更 | 中身 |
|---|---|---|
| `src/shared/poi-api.ts` | 新規 | 口の名前 `POI_CHANNELS`・DTO(`PoiCreate`・`PoiUpdate`・`PoiWriteResult`・`PoiDeleteResult`・`PoiGroupTree`・`PoiFile`)・上限 `POI_LIMITS`・引数の検証 `parsePoiCreates`・`parsePoiUpdates`・`parsePoiIds`・`parsePoiFileSave`・位置未登録の判定 `isUnregistered`・既定の位置 `UNREGISTERED_LOCATION`・`PoiBridge` |
| `src/shared/bridge-api.ts` | 変更 | `PoiView` に `attributes`・`entityId`・`orientation`・`groupRead`・`groupWrite`・`canWrite` を足す。`SiteVantageBridge` に `PoiBridge` を足す |
| `src/main/poi-source.ts` | 変更 | `parsePois` が足した項目を読む。更新の行を作る `mergePoiRow`、作成の行を作る `newPoiRow`、グループの木を読む `parseGroupTree`、公開できるかを読む `canMakePublic` |
| `src/main/site-session.ts` | 変更 | 取得したままの行の控え `#poiRows`、`createPois`・`updatePois`・`deletePois`・`listPoiGroups` |
| `src/main/ipc.ts` | 変更 | `pois:create`・`pois:update`・`pois:delete`・`pois:groups` の受け口と `Backend` の同名の口 |
| `src/main/poi-file.ts` | 新規 | `poi-file:open`・`poi-file:save` の受け口 `registerPoiFileIpc` と、ファイルの画面と読み書きの依存 `PoiFileDeps` |
| `src/main/main.ts` | 変更 | `registerPoiFileIpc` を登録する(画面は `dialog.showOpenDialog`・`showSaveDialog`) |
| `src/preload/preload.ts` | 変更 | `PoiBridge` の口 |
| `src/renderer/services/poi-table.ts` | 新規 | Angular に依存しない純関数(§26.3) |
| `src/renderer/services/poi-sheet.ts` | 新規 | SheetJS の読み書き(§26.4) |
| `src/renderer/services/poi-tools.service.ts` | 新規 | POIツールの状態と操作(§26.5) |
| `src/renderer/services/poi.service.ts` | 変更 | 読み込んだ一覧 `list` を読み取りで出し、世代が進んだときの聞き手 `setAdvanceListener` を足す |
| `src/renderer/app.config.ts` | 変更 | `PoiToolsService` を作り、世代の聞き手と開いたサイトの階の名前の読み込みをつなぐ |
| `src/renderer/app/poi-tools.ts` | 新規 | `<sv-poi-tools>`(区画。§26.6) |
| `src/renderer/app/poi-format-dialog.ts`・`poi-writeback-dialog.ts`・`poi-import-dialog.ts`・`poi-batch-edit-dialog.ts`・`poi-file-state.ts`・`poi-sheet-preview.ts` | 新規 | ダイアログとその部品(§26.6) |
| `src/renderer/app/right-panel.ts` | 変更 | POI の区画に `<sv-poi-tools>` を置く |
| `src/renderer/app/settings-panel.ts` | 削除 | 「POI を表示」を POIツールへ移し、残る操作の無くなった「設定」の区画ごと除く(機能設計 §21.11)。`right-sections.ts` の `settings`・右ツールバーの下段・辞書の区画の名前と見出しも除く |
| `src/renderer/app/viewport.ts` | 変更 | 位置登録モードの拾い方と拾った点の印(§26.7) |
| `src/renderer/i18n/ja.json`・`en.json` | 変更 | `poiTools` の名前空間を足す。`rightToolbar.section.poi` を「POIツール」にし、使わなくなった右ツールバーの名前空間の poiNone(POI の詳細の案内)を除く |
| `e2e/fake-ivion/server.ts`・`poi.ts` | 変更 | `POST`・`PUT` の `pois`、`DELETE` の `pois/{id}`、`groups`、`user`(`#poiApi`)。Alpha 現場の POI 501・502 に `security` を足す |
| `e2e/poi-tools.spec.ts`・`e2e/kke.spec.ts` | 新規・変更 | E2E の見本(FT-1900〜FT-1910)と本物の確かめ(FT-1911、読み取りだけ) |
| `package.json` | 変更 | `xlsx`(SheetJS 0.20.3。mmview2 と同じ配布元) |

### 26.2. 口(`src/shared/poi-api.ts`)

| 口 | 引数 | 値 | 検証 |
|---|---|---|---|
| `pois:create` | `handle`、`PoiCreate[]` | `PoiWriteResult`(`count: number \| null`) | 1〜200 件。位置は有限の数 3 つ、姿勢は有限の数 4 つ、`typeId` は安全な整数か null、タイトル・説明は言語の鍵(1〜16 字の英字と `-`・`_`)→ 文字列(説明は 64 KiB まで)、属性は鍵(1〜256 字)→ 文字列(4 KiB まで、200 個まで) |
| `pois:update` | `handle`、`PoiUpdate[]` | `PoiWriteResult` | 1〜200 件。`id` は安全な整数で重ならない。変える項目は `PoiCreate` と同じ規則に加え `groupRead`・`groupWrite`(0 以上の安全な整数)。変える項目が無い行は形の違い |
| `pois:delete` | `handle`、`number[]` | `PoiDeleteResult`(`deleted: number[]`、`failed: { id, error }[]`) | 1〜500 件の重ならない安全な整数 |
| `pois:groups` | `handle` | `PoiGroupTree`(`groups: PoiGroupNode[]`、`canMakePublic: boolean`) | — |
| `poi-file:open` | なし | `PoiFile \| null`(`name`・`bytes`) | — |
| `poi-file:save` | `{ name, extension, bytes }` | `string \| null`(保存したファイルの名前) | `name` は 1〜200 字で `/`・`\` を含まない、`extension` は `xlsx`・`csv`、`bytes` は 64 MiB までの `Uint8Array` |

- `PoiGroupNode`: `id`・`name`・`children: PoiGroupNode[]`。サイトの木だけを返す(`site_id` が開いているサイトのもの)。
- `UNREGISTERED_LOCATION = [0, 0, -3776]`、`isUnregistered(location) = location[2] <= -3776`。`NEW_POI_ORIENTATION = [1, 0, 0, 0]`(mmview2 と同じ)。

### 26.3. 純関数(`src/renderer/services/poi-table.ts`)

| 関数 | 入力 → 出力 | 規則 |
|---|---|---|
| `isInternalPoi(attributes)` | 属性 → 真偽 | `RvcPoiModel` が `mmviewProject`・`mmviewPcHideVolume`・`mmviewExplorerNode`、または `mmviewRouteManaged` が `True` |
| `toolRows(list, lang, untitled, entityNames, parseHtml)` | 一覧 → `ToolRow[]` | 内部の POI を除き、`ToolRow`(`id`・`title`・`typeName`・`groupName`・`typeLabel`・`entityName`・`summary`・`unregistered`・`poi`)を作り、元の並び(`compareOriginal`)に並べる。`summary` は説明を `htmlToText` した文の空白をまとめたもの |
| `compareOriginal(a, b, collator)` | 2 行 → 数 | グループ名 → 種別名 → タイトル → ID。種別の無い POI の名前は `㊙` |
| `sortRows(rows, mode, lang)` | `original` / `asc` / `desc` | 昇順・降順はタイトルを照合順で比べ、同じなら元の並びの順 |
| `nextSort(mode)` | 巡る順 | original → asc → desc → original |
| `filterToolRows(rows, query, unregistered)` | 行 → 行 | 位置未登録の切り替えと一致する行のうち、タイトル・種別名・グループ名・要約に検索語(小文字にして)を含むもの |
| `deletePlan(checked, shown)` | 選択と出ている行 → `{ ids, hidden }` | 出ている行の順で選択中の ID、外れた選択の件数 |
| `shareUrl(instanceUrl, siteId, poiId)` | → 文字列 | `{instance}/?site=<siteId>&poi=<poiId>`(インスタンスの末尾の `/` は 1 つにまとめる) |
| `exportTable(rows, base)` | 行 → `{ header, rows: Cell[][] }` | 列は要件 REQ-406。属性の列は出てきた順。セルは `{ v, link? }` |
| `parseColumnList(text)` | `'0 2 3'` → `number[] \| null` | 空白で区切った 0 以上の整数(空欄・不正の語があれば null) |
| `parseColumn(text)` / `parseSkip(text)` | → 数 \| null | 0 以上の整数(前後の空白は通す) |
| `splitSheet(cells, skip)` | 行の配列 → `{ headers, dataRows }` | `skip` 行を飛ばした次の行が見出し、その次からがデータ |
| `idAttributes(headers, row, cols)` | → 属性 \| null | 見出しのある列の「見出し → 値」。1 つも無い・空の値があれば null |
| `findByAttributes(pois, attrs)` | → POI \| null | 属性がすべて一致する最初の POI |
| `formatTitle(format, row)` | 書式と行 → 文字列 | `{{{C<n>}}}`・`{{C<n>}}` を値で置き換える(無い列は空) |
| `contentHtml(headers, row, cols)` | → 文字列 | mmview2 の `buildPoiContentHtml` と同じ表(見出しと値はエスケープ、`https://` はリンク) |
| `resolveType(types, groupId, name)` | → 種別 ID \| null | グループの中で、いずれかの言語の名前が値(前後の空白を除く)と一致する最初の種別 |
| `importPlan(sheet, params, pois, types)` | → `ImportPlan` | 行ごとに ID なし・種別なしを数えて飛ばし、既存の POI は更新、無ければ追加。同じ ID の 2 行目以降は前の行の結果を後の値で置き換える。`creates: PoiCreate[]`・`updates: PoiUpdate[]`・`added`・`updated`・`skippedNoType`・`skippedNoId` |
| `writebackPlan(sheet, skip, idCols, pois, url)` | → `{ cells: { row, url }[], written, skipped }` | 突き合った行のシートの行番号(`skip + 1 + i`)と URL |
| `selectableGroups(tree, canMakePublic, publicLabel)` | → `{ id, label }[]` | 公開できるときだけ先頭に「公開」(ID 0)、木を深さ順に並べ、深さごとに ` -` を前に付ける(mmview2 の `buildSelectableGroups` の字下げ) |
| `batchChanges(rows, names)` | 行の値とグループの名前 → `PoiUpdate[]` | チェックした行のうち、種別・閲覧グループ・編集グループが元と違うものだけ。権限を変えた POI が `view_group_label`・`edit_group_label` を持てば、その属性を新しいグループの名前にして `attributes` に入れる |

### 26.4. ファイル(`src/renderer/services/poi-sheet.ts`)

- `readWorkbook(bytes, name)`: 拡張子が `.csv` なら文字列(UTF-8、先頭の BOM を除く)として、それ以外はバイト列として `XLSX.read` で読む。読めなければ null。
- `sheetCells(workbook, sheet)`: mmview2 の `readSheetRows` と同じ(A1 から使用範囲の右下まで、空のセルは空文字、`raw: false`)。
- `exportWorkbook(table, format)`: シート `ExportedPOIs` を作り、リンクのあるセルに `l.Target` を付け、xlsx か CSV のバイト列にする。CSV は UTF-8 の BOM を付ける。
- `writeLinks(workbook, sheet, cells, column)`: 複製に書き(mmview2 と同じ)、URL のセルに `{ t: 's', v, l: { Target } }` を置き、`!ref` を広げる。`toBytes(workbook, sheet, format)` で xlsx(ブック全体)か CSV(選んだシート)にする。

### 26.5. 状態と操作(`src/renderer/services/poi-tools.service.ts`)

`PoiToolsService` は `PoiService`(§9)の一覧・選択・読み直しを使い、次を持つ。

| signal | 中身 |
|---|---|
| `query`・`sort`・`unregistered` | 検索語・並べ替え・位置未登録の切り替え(サイトを替えると既定へ戻す) |
| `checked` | チェックした POI の ID の集合(読み直しで無くなった ID は捨てる) |
| `locate`・`picked` | 位置登録モードと拾った点(サイト座標) |
| `busy`・`progress` | 書き込みの間と「n / 合計」 |
| `message` | 区画の知らせ(種類・文言の鍵・値) |
| `rows`(computed) | `toolRows` → `sortRows` → `filterToolRows` |

| 操作 | 振る舞い |
|---|---|
| `remove()` | `deletePlan` → 確かめ(`ConfirmRequests` の確かめ)→ `poisDelete` → 結果の件数を `message` に → `poi.retry()` |
| `exportFile(format)` | `exportTable` → `exportWorkbook` → `poiFileSave` |
| `pick(point)` | `locate` の間だけ `picked` に置く |
| `place(id)` | `poisUpdate([{ id, location: picked }])` → 成功で `picked` を消して読み直す |
| `writeCreates`・`writeUpdates` | 50 件ずつ送り、`progress` を進める。失敗したら止めて失敗を返す |
| `groups()` | `poisGroups` を読む |

- サイトを替える(`PoiService` の世代が進む)・POI の表示を切ると、`checked`・`locate`・`picked`・`query`・`sort`・`unregistered` を既定へ戻す。
- エンティティ名はサイトの階層(`site:model` の階の一覧と、POI の行が持つエンティティ ID)の `id → name` から引く。

### 26.6. 部品

- `<sv-poi-tools>`: 機能設計 §26.4.2 の並び。行の `click` は `poi.select(id)`、`dblclick` は位置を登録した POI だけ `poi.open(id)`。テスト ID は `poi-tools`・`poi-tools-head`・`poi-tools-refresh`・`poi-unregistered`(`show-pois` は 2026-11-05 に除いた。§31)・`poi-locate`・`poi-locate-hint`・`poi-search`・`poi-check-all`・`poi-uncheck-all`・`poi-delete`・`poi-sort`・`poi-export`・`poi-tool-row`(`data-poi-id`)・`poi-tool-check`・`poi-place`・`poi-import`・`poi-writeback`・`poi-batch-edit`・`poi-tools-message`・`poi-tools-status`。
- `<sv-poi-format-dialog>`: 文言・XLSX・CSV・キャンセル(`poi-format-xlsx`・`poi-format-csv`・`poi-format-cancel`)。結果を Promise で返す。
- `<sv-poi-writeback-dialog>`・`<sv-poi-import-dialog>`(読み込んだブックの状態は `poi-file-state.ts` の `PoiFileState`、見本の表は `poi-sheet-preview.ts` の `<sv-poi-sheet-preview>`): ファイル(`poi-file-pick`・`poi-file-name`)・シート(`poi-sheet`)・欄(`poi-skip`・`poi-id-cols`・`poi-url-col` / `poi-import-cols`・`poi-title-format`・`poi-category-group`・`poi-category-col`)・見本の表(`poi-sheet-preview`)・赤字(`poi-dialog-error`)・実行(`poi-writeback-run` / `poi-import-run`)・閉じる(`poi-dialog-close`)・結果(`poi-dialog-result`)。インポートの確かめは確かめの部品(`dialog-confirm`)に件数を出す。
- `<sv-poi-batch-edit-dialog>`: 行(`poi-batch-row`)・行のチェック(`poi-batch-check`)・全行(`poi-batch-check-all`)・行の欄(`poi-batch-category`・`poi-batch-view`・`poi-batch-edit`)・一括の欄(`poi-batch-bulk-category`・`poi-batch-bulk-view`・`poi-batch-bulk-edit`・`poi-batch-apply`)・件数(`poi-batch-count`)・更新(`poi-batch-save`)・キャンセル(`poi-batch-cancel`)・赤字(`poi-dialog-error`)。
- ダイアログは画面の中央に重ね、背景のクリックと Escape では閉じない。色はアプリのトークン(`--panel-bg`・`--border`・`--accent` など)だけを使い、ダーク・ライトに追従する。

### 26.7. 位置登録モード(`viewport.ts`)

- canvas に capture の `pointerdown`・`pointerup`・`dblclick` を足す。`PoiToolsService.locate()` が偽、計測の道具を選んでいる間、パノラマの表示の間は何もしない。
- `pointerdown`(左ボタンで Ctrl か Meta): 位置を覚え、`stopImmediatePropagation` で見回しを止める。`pointerup` で 4 px 以内なら `controller.pickAt(x, y)` の点を `pick` へ渡す。
- `dblclick`: `pickAt` の点を `pick` へ渡す。
- 印: `engine.beforeEachRender` で `projectPoint(picked)` を求めて signal に置き、DOM の丸(`poi-locate-marker`)をその位置に出す。視点の外では出さない。
- 試験の口: 既存の `pickAt`・`project` をそのまま使う。

### 26.8. main の書き込み(`site-session.ts`)

- `listPois` で受けた POI の行を `#poiRows`(ID → 行)に置き換えて控える(オフラインの PIN の行でも控える)。
- `updatePois(updates)`: すべての ID が控えにあることを確かめ(無ければ `invalidArgument`)、`mergePoiRow(row, update)` で行に重ね、50 件ずつ `PUT /api/site/{id}/pois` へ送る。応答が配列ならその長さを足し、配列でなければ件数を null にする。`mergePoiRow` は `scs_location`・`poi_type_id`・`titles`・`descriptions`・`attributes`・`security.group_read`・`security.group_write` だけを差し替え、他の項目はそのまま返す(`security` が無ければ作らない)。
- `createPois(creates)`: `newPoiRow`(`id: null`・`scs_location`・`scs_orientation`・`poi_type_id`・`titles`・`descriptions`・`attributes`・`importance: 0.5`・`visibility_check: true`、残りの項目は mkr2poi と同じく null)を 50 件ずつ `POST /api/site/{id}/pois` へ送る。
- `deletePois(ids)`: 4 本まで同時に `DELETE /api/site/{id}/pois/{poiId}` を送り、2xx と 404 を消せたとする。失敗は種別を添える。
- `listPoiGroups()`: `GET /api/site/{id}/groups` と `GET /api/user` を並べて読み、`parseGroupTree`(`site_id` が開いているサイトのものを、`child_groups` をたどって木にする)と `canMakePublic`(`site_permissions[サイト ID]` に `CAN_MAKE_PUBLIC` がある)を返す。
- オフラインのときは 4 つとも `offline` で返す。要求の失敗は §2.10 の種別(`statusError`・`classifyFetchError`)で返し、再試行しない。

### 26.9. 試験の支え

- 単体試験は `test/renderer/services/poi-table.test.ts`・`poi-sheet.test.ts`・`poi-tools.service.test.ts`、`test/main/poi-write.test.ts`・`poi-file.test.ts`、`test/shared/poi-api.test.ts`、`test/renderer/app/poi-tools-sources.test.ts`(部品の原文と辞書)。
- 偽 IVION は書き込みの要求を記録し(`fake.poiWrites`)、POI の本文を書き換える(作った POI に ID を振る)。E2E のファイルの画面は `dialog.showOpenDialog`・`showSaveDialog` を差し替える(`e2e/support/bim.ts` と同じ形)。
