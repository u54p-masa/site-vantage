<!-- detailed-design.md のパーツ(§35 キャッシュのインスタンス単位・サイト単位の削除)。節番号(§)は通し番号。目次: ../detailed-design.md -->

## 35. キャッシュのインスタンス単位・サイト単位の削除

機能設計 §35 を実装の単位へ落とす。要件は §3.35(REQ-600〜REQ-605)。キャッシュの置き場・索引・台帳(§8)の形は変えず、索引のキーからインスタンスとサイトを読む純関数と、対象の記録を選んで消す口を足す。

### 35.1. ファイル構成

| ファイル | 新規 / 変更 | 中身 |
|---|---|---|
| `src/shared/cache-api.ts` | 変更 | 型 `CacheScope`・`CacheSiteUsage`・`CacheDeleteRequest`・`CacheDeleteResult`・`CacheDeleting`、`CacheView.deleting`、純関数 `parseCacheDeleteRequest`・`scopeOfKey`・`keyInScope`・`scopeUsage`(§35.2) |
| `src/shared/bridge-api.ts` | 変更 | チャネル `cacheUsage`(`cache:usage`)・`cacheDeleteScope`(`cache:delete-scope`)と `SiteVantageBridge` の 2 つの口 |
| `src/preload/preload.ts` | 変更 | 2 つの口(決まった引数だけを渡す) |
| `src/main/cache/disk-cache.ts` | 変更 | `DiskCache.siteUsage`・`scopeEntries`・`removeScope`(§35.3) |
| `src/main/cache/cache-service.ts` | 変更 | `CacheService.siteUsage`・`deleteScope`・`deleting`、`view()` の `deleting`(§35.3) |
| `src/main/ipc.ts` | 変更 | 2 つのチャネルの登録と引数の検査、`Backend.cacheUsage`・`cacheDeleteScope`、PIN の解除と共通の `#closeIfOfflinePinGone`(§35.3) |
| `src/renderer/services/cache.service.ts` | 変更 | `usage`・`deleteTarget` の signal、`refreshUsage`・`sizeOf`・`deleteScope`、純関数 `formatCacheSize`・`deleteSummary`・`closesOfflineSite`、`CACHE_USAGE_INTERVAL_MS`(§35.4) |
| `src/renderer/app/cache-delete-dialog.ts` | 新規 | `<sv-cache-delete-dialog>`(確認・進み具合・結果。§35.4) |
| `src/renderer/app/instance-panel.ts` | 変更 | 行の大きさ・右クリック・メニューの「キャッシュを削除」(§35.5) |
| `src/renderer/app/site-list.ts` | 変更 | 行の大きさ・ホバーの「⋮」・右クリック・メニュー(§35.5) |
| `src/renderer/app/app-shell.ts` | 変更 | `<sv-cache-delete-dialog />` を `<sv-confirm-dialog />` の隣に置く(1 行と import) |
| `src/renderer/i18n/ja.json`・`en.json` | 変更 | `cache.delete.*` |
| `e2e/cache-delete.spec.ts` | 新規 | 正常系の E2E の見本(§35.7) |

### 35.2. 共有の型と純関数(`cache-api.ts`)

| 名前 | 中身 |
|---|---|
| `CacheScope` | `{ instanceId: string; siteId: number \| null }`。`siteId` が null ならインスタンス全体 |
| `CacheSiteUsage` | `{ instanceId; siteId; usedBytes; pinnedBytes }`(両側の和) |
| `CacheDeleteRequest` | `CacheScope` + `keepPins: boolean` |
| `CacheDeleteResult` | `{ deletedBytes; deletedCount; removedPins }` |
| `CacheDeleting` | `CacheScope` + `doneBytes`・`totalBytes`。`CacheView.deleting` は省略可(前の版の値と試験の値は省いてよい)で、メインは常に `CacheDeleting \| null` を載せる |
| `parseCacheDeleteRequest(v)` | 形が違えば null。インスタンスの ID は空でない 128 字以下の文字列で `\|` を含まない、`siteId` は null か 0 以上の安全な整数、`keepPins` は boolean。余分なキーは落とす |
| `scopeOfKey(text)` | 索引のキーの文字列の 2 つ目と 3 つ目の要素(§8.2.1。5 種類とも同じ位置)を `{ instanceId, siteId }` で返す。区切りが足りない・インスタンスが空・サイトが 10 進の安全な整数でなければ null。`parseKey` より軽い(全キーを数える `siteUsage` で使う) |
| `keyInScope(text, scope)` | `scopeOfKey` が対象に一致するか |
| `scopeUsage(rows, scope)` | `CacheSiteUsage` の行を対象で足した `{ usedBytes, pinnedBytes }` |

IPC の口:

| チャネル | 引数 | 戻り | 検査 |
|---|---|---|---|
| `cache:usage` | なし | `CacheSiteUsage[]` | — |
| `cache:delete-scope` | `CacheDeleteRequest` | `CacheDeleteResult` | `parseCacheDeleteRequest` が null なら `invalidArgument`。進行中の削除があれば `busy` |

### 35.3. main

`DiskCache`:

| メソッド | 中身 |
|---|---|
| `siteUsage()` | 索引の全行を `scopeOfKey` で `${instanceId}\|${siteId}` へ寄せた和(`usedBytes`・`pinnedBytes`)。読めないキーは数えない |
| `scopeEntries(scope, keepPinned)` | 対象のキーと索引の行の組。`keepPinned` なら `pins` が空でない行を除く |
| `removeScope(scope, keepPinned, onDeleted)` | 開始の時点の `scopeEntries` を 1 件ずつ消す。各件の前に、索引の行がまだ同じもの(書き直されていない)で、`keepPinned` のとき PIN の所属がまだ無く、置き換え先のファイルが書き込み中(`#busy`)でないことを確かめ、外れたら飛ばす。消すのは既存の `#delete`(索引から外してからファイルを消す。消すのに失敗しても索引からは外し、次の起動の突き合わせで消す)。1 件ごとに `onDeleted(長さ)` を呼ぶ。戻りは `{ bytes, count }` |

- 書き込みの途中の一時ファイルは索引に無いので選ばれない。消した後に書き終えた記録は新しい行として載る。
- 読みの途中で消した記録は、`get` が読み終えたときに索引の行が無いか替わっているので null を返す(既存の `get` の照合。壊れた記録としては数えない)。

`CacheService`:

| メソッド | 中身 |
|---|---|
| `siteUsage()` | `ready` を待ち、両側の `siteUsage` を足し、`usedBytes` が 0 の行を除いた列 |
| `deleteScope(req)` | 下の順。戻りは `CacheDeleteResult` に台帳から除いた `PinRecord` の列 `removedPinRecords` を足したもの |
| `deleting` | 進行中の `CacheDeleting`(無ければ null)。`view()` の `deleting` も同じ値 |

`deleteScope` の順:

1. `ready` を待つ。`#deleting` が null でなければ `busy` を投げる。
2. 両側の `scopeEntries(scope, keepPins)` の長さの和を `totalBytes` にして `#deleting` を置き、`#notify`。
3. `keepPins` が偽なら、対象の PIN(インスタンスが一致し、`siteId` が null か一致)を集め、仕事の列から外し(`#dequeue`)、実行中ならその `AbortController` を止め、`#pins` から除いて台帳の書き込みを予約する(`removeInstance` と同じ順)。
4. 点群の側、パノラマ写真の側の順に `removeScope(scope, keepPins, n => #deleting.doneBytes += n; #notify())`。
5. PIN を除いたなら、両側の `dropUnknownPins`(止めた仕事が書き終えた記録に残った所属を外す)。
6. `finally` で `#deleting` を null にして `#notify`。

`Backend`(`ipc.ts`):

- `cacheUsage()` は `cache.siteUsage()`。
- `cacheDeleteScope(req)` は `cache.deleteScope(req)` の後、`removedPinRecords` の各行について `#closeIfOfflinePinGone(instanceId, siteId)` を呼び、`removedPinRecords` を除いた値を返す。
- `#closeIfOfflinePinGone(instanceId, siteId)` は、選択中のインスタンスがそれで、開いているセッションがオフライン(`session.offline`)でそのサイトなら `siteClose()` して `connectivity:changed` に `closedSiteId` を載せて送る。これまでの `cacheUnpin` の中の同じ処理をこの関数へ移して共通にした(振る舞いは変えない)。
- オンラインで開いているセッションには何もしない。`SiteSession` の読みは `DiskCache.get` が null を返せばネットから読み、`CacheWriteQueue` は普段どおり書く。パノラマの表示(`ViewerService`)の PIN の読み手は、PIN の所属が無ければ null を返し、オンラインならネットから読む(§21.3.4 のまま)。

### 35.4. renderer のサービス(`cache.service.ts`)

| 名前 | 中身 |
|---|---|
| `CacheBridge` | これまでの口に `cacheUsage`・`cacheDeleteScope` を足す |
| `usage` | `CacheSiteUsage[]` の signal |
| `deleteTarget` | 確認のダイアログの対象 `CacheDeleteTarget`(`CacheScope` + `instanceName`・`siteName`)の signal。null なら閉じている |
| `refreshUsage()` | `cache:usage` を読んで `usage` に置く(失敗なら前の値のまま) |
| `load()` | これまでに足して、最後に `refreshUsage()` |
| `apply(view)` | 購読している(`load` 済み)なら `#scheduleUsage()`: 予定が無ければすぐ読み、`CACHE_USAGE_INTERVAL_MS`(1,000 ms)の間に来た知らせは間隔の終わりに 1 回だけ読み直す |
| `sizeOf(scope)` | `scopeUsage(usage(), scope).usedBytes` |
| `deleteScope(req)` | `cacheDeleteScope` を呼び、終わったら `refreshUsage()`。戻りは Result のまま |
| `formatCacheSize(bytes)` | 0 以下・NaN は null、10^6 未満は `<1 MB`、10^9 未満は MB の整数(切り捨て)、それ以上は `formatGb` + ` GB` |
| `deleteSummary(usage, pins, scope, keepPins)` | `{ deleteBytes, pinCount, pinBytes }`。`deleteBytes` は `keepPins` なら `usedBytes − pinnedBytes`、でなければ `usedBytes`。`pinCount` は対象の PIN の行の数 |
| `closesOfflineSite({ scope, keepPins, offlineOpen, pins })` | `keepPins` が偽で、`offlineOpen`(オフラインで開いているサイト。無ければ null)が対象に入り、そのサイトの PIN があるとき真 |

`<sv-cache-delete-dialog>`(`cache-delete-dialog.ts`):

- `deleteTarget` が null でない間だけ出す。対象が替わるたびに `keepPins` を真、段を `confirm` に戻す(`effect`)。
- 段は `confirm`(確認)→ `running`(進み具合)→ `done` / `failed`。`running` の間は Escape・枠の外・閉じるのボタンで閉じない。
- `confirm` の値は `deleteSummary(usage(), view().pins, target, keepPins())`。PIN の行は `pinCount > 0` のときだけ。警告は `closesOfflineSite` で、`offlineOpen` は `site.offline() !== null` かつサイトを開いているときの `{ instances.selectedId(), site.selectedSite().id }`。
- 「削除」は `deleteBytes` が 0 なら押せない。押すと `cache.deleteScope({ ...scope, keepPins })`。進み具合は `view().deleting` の `doneBytes / totalBytes`(GB の小数 2 桁)。
- 失敗の理由は `errors.<kind>` の辞書。

### 35.5. renderer の行(`instance-panel.ts`・`site-list.ts`)

- インスタンスの行: `.pick` の右に `formatCacheSize(sizeOf({ instanceId, siteId: null }))` を `instance-cache-size` で出す(null なら出さない)。行の `contextmenu` は既定を止めて `menuFor` をその ID にする(「⋮」と同じメニュー)。メニューの先頭に `instance-cache-delete`(押せるのは大きさが 0 より大きく `view().deleting` が null のとき)。押すと `deleteTarget` を `{ instanceId, siteId: null, instanceName, siteName: null }` にしてメニューを閉じる。Escape でもメニューを閉じる。
- サイトの行: `<li class="item">` の中にこれまでの `site-row` のボタン(`selected` の class も残す。既存の E2E が読む)、大きさ `site-cache-size`、「⋮」`site-menu`、メニュー `site-cache-delete` を並べる。大きさは選択中のインスタンスの `sizeOf({ instanceId, siteId })`。「⋮」は `.item:hover` とメニューを開いている間(`.item.menu-open`)とフォーカスの間だけ見せる(`visibility`)。メニューの外の押下・Escape で閉じる。押すと `deleteTarget` を `{ instanceId, siteId, instanceName, siteName }` にする。
- 行の地の色(ホバー・選択中)はサイトの行では `<li>` に移す。
- メニューの置き場: `src/renderer/app/row-menu.ts` の `rowMenuAnchor(el)`(要素の右下を画面の座標で返す)を、「⋮」の `click`(`toggleMenu`。同じ行なら閉じる)と行の `contextmenu`(`openMenu`。行の `.more` を起点にする)で `menuAt` に置き、`.menu` は `position: fixed; transform: translateX(-100%)` で `left = menuAt.x`・`top = menuAt.y` に置く(節の `overflow` に切られない。機能設計 §35.3)。

### 35.6. 定数

| 名前 | 値 | 置き場 |
|---|---|---|
| `MAX_SCOPE_INSTANCE_ID_LENGTH` | 128 | `cache-api.ts` |
| `CACHE_USAGE_INTERVAL_MS` | 1,000 ms | `cache.service.ts` |

### 35.7. 試験の分け方

| 単位 | 対象 | 入力の作り方 |
|---|---|---|
| 共有の純関数 | `parseCacheDeleteRequest`・`scopeOfKey`・`keyInScope`・`scopeUsage` | 値を直接渡す。キーは `cache-key.ts` の 5 種類の組み立てで作る |
| `DiskCache` | `siteUsage`・`removeScope`(書き込み中・読み中との競合) | 偽のファイルの口(`test/main/cache/fake-fs.ts`) |
| `CacheService` | `siteUsage`・`deleteScope`(PIN を残す・消す、仕事の停止、`busy`、`deleting`) | 一時フォルダの実物と偽の仕事 |
| IPC と `Backend` | 引数の検査、PIN を残す・消す、オフラインで開いているサイトを閉じる | `test/main/ipc.test.ts` の偽の IVION とオフラインの支え |
| renderer のサービス | `formatCacheSize`・`deleteSummary`・`closesOfflineSite`、読み直しの間隔、`deleteScope` | 偽の橋 |
| 部品 | テンプレートの原文と辞書 | 原文と辞書を読む。DOM と配線は E2E(`e2e/cache-delete.spec.ts`)で見る |

### 35.8. 対応関係

| 機能設計 | 本章 |
|---|---|
| §35.1・§35.3 | §35.5 |
| §35.2 | §35.2・§35.3 |
| §35.4 | §35.4 |
| §35.5 | §35.3(`deleteScope` の順 3) |
| §35.6 | §35.3(`Backend`) |
| §35.7 | §35.2・§35.3 |
| §35.8 | §35.3(`removeScope`) |
