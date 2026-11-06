<!-- detailed-design.md のパーツ(§49 サイトごとのダウンロード)。節番号(§)は通し番号。目次: ../detailed-design.md -->

## 49. サイトごとのダウンロード

機能設計 §49 を実装の単位へ落とす。要件は §3.49(REQ-860〜REQ-865)。PIN の台帳・仕事・オフラインの読み(§8)の形は変えず、開いていないサイトの PIN を始める口、確認に続けて取り直す口、POI を含める記録への改め、サイトの行の印・進みの行・メニューを足す。

### 49.1. ファイル構成

| ファイル | 新規 / 変更 | 中身 |
|---|---|---|
| `src/shared/cache-api.ts` | 変更 | 型 `CacheDownloadRequest`、純関数 `parseCacheDownloadRequest`(§49.2)、`PinView.skipped`(§49.3) |
| `src/shared/bridge-api.ts` | 変更 | チャネル `cacheDownload`(`cache:download`)・`cacheRefresh`(`cache:refresh`)と `SiteVantageBridge` の 2 つの口 |
| `src/preload/preload.ts` | 変更 | 2 つの口(決まった引数だけを渡す) |
| `src/main/cache/cache-service.ts` | 変更 | `CacheService.refresh`、`check`・`resume`・`refresh` での POI を含める記録への改め、列の仕事の `refetch` と `#pump` の続きの取り直し(§49.3) |
| `src/main/site-session.ts` | 変更 | `probeIcon` の `HEAD` が拒まれたときの `GET` の代わり(§49.3) |
| `src/main/cache/pin-job.ts` | 変更 | アイコンの probe の拒否・欠け・形の違いを飛ばす `ICON_SKIPPABLE`、完了の行への `skipped`(§49.3) |
| `src/main/cache/pin-ledger.ts` | 変更 | `PinRecord.skipped`(§49.3) |
| `src/main/ipc.ts` | 変更 | 2 つのチャネルの登録と引数の検査、`Backend.cacheDownload`・`cacheRefresh`(§49.3) |
| `src/renderer/services/cache.service.ts` | 変更 | `download`・`refresh`・`pinOf`、純関数 `downloadBadge`・`downloadActions`・`downloadSummary`・`canStartDownload`(§49.4) |
| `src/renderer/app/site-list.ts` | 変更 | 行の印、進みの行、メニューのダウンロードの操作、始められなかった理由(§49.5) |
| `src/renderer/app/cache-panel.ts` | 変更 | 「POI を含める」を外し、`PinRequest.pin` は常に POI を含める。`pinStatusText` の完了に飛ばした件数を添える(§49.5) |
| `src/renderer/i18n/ja.json`・`en.json` | 変更 | `cache.download.*` を足し、`cache.*` の「PIN」の言い方を「ダウンロード」へ改める(機能設計 §49.7) |
| `e2e/cache-download.spec.ts` | 新規 | 正常系の E2E(§49.7) |

### 49.2. 共有の型と純関数(`cache-api.ts`)

| 名前 | 中身 |
|---|---|
| `CacheDownloadRequest` | `{ instanceId: string; siteId: number }` |
| `parseCacheDownloadRequest(v)` | 形が違えば null。インスタンスの ID は空でない `MAX_SCOPE_INSTANCE_ID_LENGTH`(128)字以下の文字列で `\|` を含まない、`siteId` は 0 以上の安全な整数。余分なキーは落とす |

IPC の口:

| チャネル | 引数 | 戻り | 検査 |
|---|---|---|---|
| `cache:download` | `CacheDownloadRequest` | PIN の ID | `parseCacheDownloadRequest` が null なら `invalidArgument` |
| `cache:refresh` | PIN の ID | なし | `isPinId` でなければ `invalidArgument` |

### 49.3. main

`CacheService`:

| メソッド | 中身 |
|---|---|
| `createPin(instanceId, siteId, siteName, includePois)` | 変えない(呼び手が POI を含めるかを渡す) |
| `check(id)` | これまでの検査の後、`#includeAll(pin)` を呼んでから確認を列へ足す |
| `resume(id)` | これまでの検査の後、`#includeAll(pin)` を呼んでから取得を列へ足す |
| `refresh(id)` | `check` と同じ検査(`acceptsOperation(state, 'check')`・列に無い・ログイン済みでオンライン)の後、`#includeAll(pin)` を呼び、`{ pinId, mode: 'check', refetch: true }` を列へ足す |
| `#includeAll(pin)` | `pin.includePois` が偽なら真にして台帳の書き込みを予約する。控え(`pin.pois`)は変えない(次の確認・取得の `collect` が POI を集め、確認では POI の応答とアイコンが追加の差分として数えられる) |
| `#pump()` | 仕事の後、`refetch` の仕事で PIN の状態が `diff` なら、状態を `queued` にして `{ pinId, mode: 'fetch' }` を列へ足す。`done` のままなら何もしない(取り消し・失敗で `done` へ戻ったときも足さない) |

- 列の仕事(`QueuedJob`)に `refetch?: boolean` を足す。`stopInstance` で列から外すときは、これまでどおり `mode` で中断の扱いを決める(`refetch` の確認は確認として外す)。

アイコンと飛ばした件数(2026-11-06 の不具合の修正。kke のアップロードしたアイコン `poi/image/…` が `HEAD` に 403 を返し、`collect` の `probeIcon` の失敗で RVCテスト２のダウンロードが必ず中断(`forbidden`)になっていた):

| 名前 | 中身 |
|---|---|
| `SiteSession.probeIcon(ref)` | `HEAD` の `Content-Length` と `ETag`。`HEAD` が 403・405・501 か長さを返さなければ、`GET` の `Content-Length`(無い・`Content-Encoding` があるときは `MAX_API_RESPONSE_BYTES` まで読んだ本文の長さ)と `ETag` を使い、`#iconHeadRefused` を立ててそのセッションでは `HEAD` を試さない。`HEAD` のそれ以外の失敗と `GET` の失敗は `statusError` |
| `ICON_SKIPPABLE`(`pin-job.ts`) | `['forbidden', 'notFound', 'invalid']`。`collect` のアイコンの `probeIcon` がこれを投げたら(取り消しでなければ)そのアイコンを控えに入れずに `skipped` を足して続ける。他(`network`・`server` など)は仕事を止めて中断 |
| `PinRecord.skipped` | 最後の取得で飛ばした件数(`collect` の `skipped`。壊れたデータセット・形の違う `.nvr`・他のオリジンのアイコン・上のアイコンを含む)。`fetchAll` が完了にするときに置き、台帳に書く。古い台帳の行と形の違う値は 0 |
| `PinView.skipped` | `PinRecord.skipped` をそのまま渡す |

`Backend`:

| メソッド | 中身 |
|---|---|
| `cacheDownload(request)` | `#reasonOf(instanceId)` が `notLoggedIn` なら `forbidden`、`unreachable` なら `offline`。`#siteRows` に `instanceId\|siteId` の行が無ければ `invalidArgument`(一覧に無いサイト)。あれば `cache.createPin(instanceId, siteId, row.name, true)` |
| `cacheRefresh(pinId)` | `cache.refresh(pinId)` |
| `cachePin(handle, includePois)` | 変えない(レンダラが常に真を渡す) |

- 仕事は `CacheHost.openSource(instanceId, siteId)`(`#pinSource`。仕事専用のセッションをインスタンスの接続から作る)で読むので、開いていないサイトでも同じに動く。

### 49.4. renderer のサービス(`cache.service.ts`)

| 名前 | 中身 |
|---|---|
| `CacheService.download(instanceId, siteId)` | `cacheDownload({ instanceId, siteId })` |
| `CacheService.refresh(pinId)` | `cacheRefresh(pinId)` |
| `CacheService.pinOf(instanceId, siteId)` | `view().pins` のそのサイトの行(無ければ null) |
| `downloadBadge(pin)` | 行の印 `{ state, icon, percent }`。`icon` は `wait`(待機中)・`spin`(見積もり中・取得中・確認中)・`done`(完了)・`changed`(差分あり)・`warn`(中断)・`danger`(容量不足)。`percent` は取得中だけ `donePercent(pin)`、他は null。PIN が無ければ null |
| `downloadActions(pin)` | メニューの操作の列。PIN が無ければ `['download']`、待機中・見積もり中・取得中・確認中は `['cancel']`、完了・差分ありは `['refresh', 'unpin']`、中断・容量不足は `['resume', 'unpin']` |
| `downloadSummary(pins)` | 進みの行 `{ current, queued }`。`current` は状態が見積もり中・取得中・確認中の最初の行(無ければ null)、`queued` は待機中の数。どちらも無ければ null |
| `canStartDownload(args)` | `download`・`refresh`・`resume` を押せるか。ログイン済みでオンライン(`offline` が偽)で、`download` のときは両方の側の上限が 0 でないこと |

- `refresh`・`resume` の押せる条件は PIN の行の `loggedIn && !offline`(右パネルの `isActionEnabled` と同じ)。`download` は選んでいるインスタンスの `InstanceService.offlineReason()` が null で、サイトの節がキャッシュから一覧を返していない(`SiteService.offline()` が null)ことで見る。

### 49.5. renderer の部品

`site-list.ts`:

- 行: `site-row` のボタン、印 `site-download`(`data-state` に PIN の状態。印は `.dl-icon` に `icon` の class、取得中は割合の文言と幅 32 px の `.dl-bar`。ツールチップは `pinStatusText`)、これまでの `site-cache-size`、「⋮」の順。完了の文言は `formatCacheSize(totalEstimate(pin))`。
- 進みの行 `site-download-status`: 節の見出しの下(絞り込みの欄の上)に `downloadSummary(cache.pins())` が null でないときだけ出す。回る印と帯は `current` が取得中のときだけ帯の幅を割合にし、見積もり中・確認中は回る印だけ。待機中の数は `site-download-queued` に出す。サイト名は `current.siteName`、インスタンスが選んでいるものと違えば `(<インスタンスの表示名>)` を添える。
- メニュー: `downloadActions(pinOf(...))` の順に `site-download-<操作>` のボタン(`download`・`cancel`・`refresh`・`resume`・`unpin`)を置き、区切り `.sep` の下に `site-cache-delete`。押すとメニューを閉じて `download`・`cancel`・`refresh`・`resume`・`unpin` を呼ぶ。`download`・`refresh`・`resume` が失敗(`aborted` 以外)したら、`downloadError` に理由を置いて節の上に `site-download-error` で出す(次の操作で消す)。
- 回る印は `@keyframes` の回転で、`@media (prefers-reduced-motion: reduce)` では回さない。
- 2 つの大きさのツールチップ(機能設計 §49.12。2026-11-06): 印 `site-download` の `title` は、完了・差分ありのとき `cache.download.sizeTitle`(`size` に印の大きさ)の行と `pinStatusText` を改行でつなぐ。他の状態はこれまでどおり `pinStatusText` だけ。`site-cache-size` の `title` は `cache.download.cacheTitle`(`value` に `siteCacheValue(usedBytes, pinnedBytes, t, formatCacheSize)`。詳細設計 §57.11)。値は `CacheService.usageOf({ instanceId: selectedId, siteId })`。

`cache-panel.ts`:

- `pinStatusText` の完了は、`skipped` が 1 以上なら完了の文言の後(理由の前)に `cache.state.skipped`(`count` に件数)を添える。行の印のツールチップと右パネルの一覧の行の状態が同じ文言になる。
- 「POI を含める」(`cache-include-pois`)を外し、`PinRequest` の `includePois` の signal を無くす。`PinRequest.pin(handle)` は `cache.pin(handle, true)`。

### 49.6. i18n

| キー | ja | en |
|---|---|---|
| `cache.download.menu` | ダウンロード | Download |
| `cache.download.cancel` | 取り消し | Cancel |
| `cache.download.refresh` | 差分を確認して取り直す | Check for changes and refetch |
| `cache.download.resume` | 再開 | Resume |
| `cache.download.unpin` | ダウンロードを解除 | Remove download |
| `cache.download.state.*` | 待機中・見積もり中・ダウンロード中 {percent}%・確認中・差分あり・中断・容量不足 | Waiting・Estimating・Downloading {percent}%・Checking・Changed・Stopped・Not enough space |
| `cache.download.status.fetching` | ダウンロード中: {site} {percent}% | Downloading: {site} {percent}% |
| `cache.download.status.estimating`・`checking` | 見積もり中: {site}・確認中: {site} | Estimating: {site}・Checking: {site} |
| `cache.download.status.queued` | 待機中 {count} 件 | {count} waiting |
| `cache.state.skipped` | ({count} 件取得できず) | ` ({count} not available)` |
| `cache.download.failed` | ダウンロードを始められません。{reason} | Cannot start the download. {reason} |
| `cache.download.sizeTitle` | ダウンロード {size} | Download {size} |
| `cache.download.cacheTitle` | キャッシュ全体 {value} | Whole cache {value} |

`cache.*` の既存のキーは値だけを改める(`pinTitle`・`pinSite`・`pinned`・`noPins`・`usage`・`tooSmall`・`shortageSide`・`offlineNote`・`state.fetching`・`action.unpin`)。`includePois` は使わなくなるので消す。

### 49.7. 試験の分け方

| 単位 | 対象 | 入力の作り方 |
|---|---|---|
| 共有の純関数 | `parseCacheDownloadRequest` | 値を直接渡す |
| `CacheService` | `refresh`(差分ありで取り直しへ続く・差分なしで完了のまま・状態の拒否)、`check`・`resume` の POI を含める記録への改め | 一時フォルダの実物と偽の仕事(`runJob`) |
| IPC と `Backend` | `cache:download` の引数の検査・ログインとオンラインの拒否・一覧に無いサイト・開いていないサイトの PIN、`cache:refresh` | `test/main/ipc.test.ts` の偽の IVION |
| `SiteSession`・PIN の仕事・台帳 | `probeIcon` の `GET` の代わり、アイコンの飛ばしと `skipped`、台帳の `skipped` | `test/main/site-session.test.ts` の偽の fetch、一時フォルダの実物と偽の `PinSource`(`pin-fixture.ts`)、台帳の文字列 |
| renderer のサービス | `downloadBadge`・`downloadActions`・`downloadSummary`・`canStartDownload`、`download`・`refresh`・`pinOf` | 値を直接渡す・偽の橋 |
| 部品と辞書 | `site-list.ts`・`cache-panel.ts` のテンプレートの原文、辞書の ja / en | 原文と辞書を読む。DOM と配線は E2E(`e2e/cache-download.spec.ts`)で見る |

### 49.8. 対応関係

| 機能設計 | 本章 |
|---|---|
| §49.1・§49.2・§49.3 | §49.4・§49.5 |
| §49.4 | §49.3・§49.4・§49.5 |
| §49.5 | §49.3(`Backend.cacheDownload`) |
| §49.6 | §49.3(`#includeAll`・`refresh`)・§49.5(`cache-panel.ts`) |
| §49.7・§49.10 | §49.6 |
| §49.8 | 変更なし(§8.10・§21.3.4 の読みのまま。E2E で確かめる) |
| §49.9 | §49.2・§49.3 |
| §49.12 | §49.5(2 つの大きさのツールチップ)・§49.6 |
