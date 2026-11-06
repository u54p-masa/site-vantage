<!-- detailed-design.md のパーツ(§49 サイトごとのダウンロード)。節番号(§)は通し番号。目次: ../detailed-design.md -->

## 49. サイトごとのダウンロード

機能設計 §49 を実装の単位へ落とす。要件は §3.49(REQ-860〜REQ-867)。PIN の台帳・仕事・オフラインの読み(§8)の形は変えず、開いていないサイトの PIN を始める口、確認に続けて取り直す口、POI を含める記録への改め、サイトの行の印・進みの行・メニューを足す。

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
| `e2e/cache-download.spec.ts` | 新規 | 正常系の E2E(§49.7)。FT-3104(取得できなかったものの理由とログ。§49.9・§49.10) |
| `src/shared/cache-api.ts` | 変更 | `PinSkippedItem`・`PIN_SKIP_KINDS`・`PIN_SKIP_REASONS`・`MAX_PIN_SKIPPED_ITEMS`・`skipRefText`・`isPinSkippedItem`、`PinView.skippedItems`・`hasSkipLog`(§49.9・§49.10) |
| `src/main/address-policy.ts` | 変更 | `IVION_CDN_ORIGIN`・`isIvionCdnUrl`(§49.9) |
| `src/main/network-guard.ts` | 変更 | `OriginAllowlist.isAllowed` が CDN のオリジンを通す(§49.9) |
| `src/main/poi-source.ts` | 変更 | `resolveIconUrl` が CDN の URL を通す(§49.9) |
| `src/main/site-session.ts` | 変更 | `iconTarget`・`IconTarget`・`IconRefSkip`・`IconTrace`、`probeIcon`・`readIcon` の行き先、`#fetchIcon` の CDN、`iconTrace`・`instanceUrl`(§49.9・§49.10) |
| `src/main/cache/pin-job.ts` | 変更 | `collect` の `skip`(飛ばした資源と跡)、`runPinJob` のログの書き込み(§49.9・§49.10) |
| `src/main/cache/pin-ledger.ts` | 変更 | `PinRecord.skippedItems`・`skipLog`(§49.9・§49.10) |
| `src/main/cache/skip-log.ts` | 新規 | ログの組み立て・マスク・パス・書き込み・間引き(§49.10) |
| `src/main/cache/cache-service.ts`・`src/main/ipc.ts`・`src/main/main.ts`・`src/shared/bridge-api.ts`・`src/preload/preload.ts` | 変更 | `CacheServiceDeps.logDir`、`CacheService.skipLogPath`、チャネル `cacheOpenLog`(`cache:open-log`)、`Backend.cacheOpenLog`、`BackendDeps.openPath`・`showItemInFolder`(§49.10) |
| `src/renderer/app/info-rows.ts`・`info-subpanel.ts`・`site-list.ts`・`cache-panel.ts`、`src/renderer/services/cache.service.ts` | 変更 | `cache-panel.ts` は `pinActions` の `log`(終わった状態で `hasSkipLog`)・`pinStatusTitle`(状態の文言の title)・`act` の `openLog`(§49.13・§49.14)。`skippedItemText`・`skippedListText`・`skippedFirstText`、`InfoRow.title`、行のツールチップ、`DownloadAction` の `log`・`CacheService.openLog`(§49.9・§49.10) |
| `e2e/fake-ivion/server.ts` | 変更 | `FakeIvion.setPoiIconRefs`(§49.9) |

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
| `cache.download.log` | 取得できなかった記録を開く | Open the log of unavailable items |
| `cache.skip.kind.*` | アイコン・データセット・パノラマ写真・2D マップ(`icon`・`dataset`・`pano`・`map`) | Icon・Dataset・Panorama・2D map |
| `cache.skip.reason.*` | 機能設計 §49.13 の理由の文言(`outside`・`unsafe`・`forbidden`・`notFound`・`invalid`・`unsupported`) | 同じ |
| `cache.skip.item` | {kind} {ref}: {reason} | {kind} {ref}: {reason} |
| `cache.skip.more` | ほか {count} 件 | {count} more |
| `cache.skip.first` | 取得できず {count} 件。最初: {item} | {count} not available. First: {item} |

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
| 飛ばした資源と CDN | `iconTarget`・`resolveIconUrl`・`isIvionCdnUrl`・`OriginAllowlist`、`probeIcon`・`readIcon`・`readPoiIcon` の CDN、`iconTrace`、`collect` の `skippedItems` | 値を直接渡す、`site-session.test.ts` の偽の fetch、`pin-fixture.ts` の偽の `PinSource` |
| ログ | `buildSkipLog`・`maskSecrets`・`errorText`・`skipLogPath`・`writeSkipLog`・`pruneSkipLogs`、`runPinJob` の `writeLog`、`cache:open-log` | 値を直接渡す、一時フォルダ、`ipc.test.ts` の偽の `openPath` |

### 49.8. 対応関係

| 機能設計 | 本章 |
|---|---|
| §49.1・§49.2・§49.3 | §49.4・§49.5 |
| §49.4 | §49.3・§49.4・§49.5 |
| §49.5 | §49.3(`Backend.cacheDownload`) |
| §49.6 | §49.3(`#includeAll`・`refresh`)・§49.5(`cache-panel.ts`) |
| §49.13 | §49.9 |
| §49.14 | §49.10 |
| §49.7・§49.10 | §49.6 |
| §49.8 | 変更なし(§8.10・§21.3.4 の読みのまま。E2E で確かめる) |
| §49.9 | §49.2・§49.3 |
| §49.12 | §49.5(2 つの大きさのツールチップ)・§49.6 |

### 49.9. 飛ばした資源の記録と IVION の CDN

機能設計 §49.13。どの資源を・なぜ飛ばしたかを PIN の行に残し、IVION のフロントエンドの CDN の既定のアイコンを取れるようにする。

共有の型(`cache-api.ts`):

| 名前 | 中身 |
|---|---|
| `PinSkippedItem` | `{ kind, ref, reason }`。`kind` は `PIN_SKIP_KINDS`(`icon`・`dataset`・`pano`・`map`)、`reason` は `PIN_SKIP_REASONS`(`outside`・`unsafe`・`forbidden`・`notFound`・`invalid`・`unsupported`) |
| `MAX_PIN_SKIPPED_ITEMS` | 50。PIN の行と `PinView` に残す件数の上限(件数そのものは `skipped`) |
| `skipRefText(ref)` | クエリとフラグメントを除き、`<スキーム>://` の絶対 URL はオリジンとパスにし、256 字(`MAX_PIN_SKIP_REF_LENGTH`)に切る |
| `isPinSkippedItem(v)` | 台帳の読み直しの検査。形の違う項目は捨てる |
| `PinView.skippedItems` | `PinRecord.skippedItems` の写し。`shared` の値にパス・URL を載せない規則の例外で、クエリを除いた IVION の参照の文字列だけを持つ(トークン・署名・storage の接頭辞を含まない) |

アイコンの参照の行き先(`site-session.ts`):

| 名前 | 中身 |
|---|---|
| `iconTarget(ref, baseUrl)` | `data:` は `{ kind: 'data' }`。スキームの無い参照は先頭の `/` を外し(`//` で始まるものは外さない)、`baseUrl + '/'` を基準に `URL` で解く。フラグメントとクエリの `x_authorization`(大小文字を問わず)を外す。インスタンスの URL の下なら、残りのパスが `isSafePath` に合えば `{ kind: 'instance', path }`(パスにクエリを保つ)、合わなければ `unsafe`。`isIvionCdnUrl` なら、パスが `isSafePath` に合えば `{ kind: 'cdn', url }`、合わなければ `unsafe`。他は `outside`。解けなければ `unsafe` |
| `IVION_CDN_ORIGIN`(`address-policy.ts`) | `https://frontend.iv-cdn.navvis.com` |
| `isIvionCdnUrl(url)` | オリジンが `IVION_CDN_ORIGIN` と同じ(https・既定のポート・ホストの完全一致)で、利用者情報が無い |
| `SiteSession.probeIcon(ref)` | 戻りは `FileProbe \| IconRefSkip`。`iconTarget` が `data`・`outside`・`unsafe` なら要求を出さずにその文字列を返す。`instance` はこれまでどおり認証付き、`cdn` は `client.rawFetch`(認証の見出しを付けない)で `HEAD`・`GET` する。`cdn` の応答の最終の URL が `isIvionCdnUrl` でなければ本文を読まずに `invalid`(`icon`) |
| `SiteSession.readIcon(ref, maxBytes)` | 同じ行き先で `GET`。`data`・`outside`・`unsafe` は `invalidArgument` |
| `SiteSession.#fetchIcon(url)`(表示の `poi:icon`) | `isIvionCdnUrl(url)` なら `rawFetch` で取り、最終の URL が CDN の外なら `invalid`(`icon`)。他はこれまでどおり |
| `resolveIconUrl(ref, instanceUrl)`(`poi-source.ts`) | インスタンスと別のオリジンでも `isIvionCdnUrl` なら通す |
| `OriginAllowlist.isAllowed(url)`(`network-guard.ts`) | インスタンス・署名付き URL のオリジンに加え、`IVION_CDN_ORIGIN` を通す。`origins` には載せない。`handleHeaders` はこれまでどおりインスタンスのオリジン以外から X-Authorization を外す |

- CDN を通す理由: IVION 12 のフロントエンドとその既定のアイコンは版ごとに CDN に置かれ(kke の 12.1.6 は `https://frontend.iv-cdn.navvis.com/12.1.6/…`。2026-11-06)、種類の既定のアイコンの参照がそこを指しうる。取らなければ「取得できず」に数えられ、オフラインでも絵が出ない。中身は公開の静的なファイルなので、読み取り専用の `GET`・`HEAD` を認証なしで出す。宛先はこの 1 つのオリジンに固定し、IVION の応答から通信先を増やさない(署名付き URL のように応答で決まる宛先は §5.3 の検証を通す)。CDN へトークンを渡さない。

PIN の仕事(`pin-job.ts`):

| 名前 | 中身 |
|---|---|
| `collect` の `skip(kind, ref, reason, error?)` | `skipped` を足し、`skippedItems` が 50 件未満なら `{ kind, ref: skipRefText(表示の参照), reason }` を足す。表示の参照は、`pano`・`map` はファイル名だけ(storage の接頭辞を出さない)、他は `ref`。ログの跡(§49.10)も足す |
| 飛ばす所と理由 | データセット: `openForPin` の `invalid`・`unsupported`・`notFound` はその種別、版が無い・点群の層が無いは `unsupported`、階層の走査の `invalid` は `invalid`(参照はデータセットの ID)。グリッドマップの形の違うパスは `map`・`unsafe`。パノラマ写真: 一覧に無いデータセットは `outside`、形の違うパスは `unsafe`、probe の `notFound` は `notFound`。カラーの地図の probe の `notFound` は `map`・`notFound`。アイコン: `probeIcon` の `forbidden`・`notFound`・`invalid` はその種別、`probeIcon` が返した `outside`・`unsafe` はその理由、`data` は数えない |
| `fetchAll`・`runPinJob` の差分の確認 | 完了にするとき(確認では確認を終えたとき)に `pin.skipped` と `pin.skippedItems` を置く |
| `PinJobResult` | `{ skipped, skippedItems }` |
| `PinRecord.skippedItems` | 台帳に書く。古い行と形の違う値は空、項目は `isPinSkippedItem` で検め 50 件までにする |

### 49.10. 取得できなかったときの詳細なログ

機能設計 §49.14。

`skip-log.ts`:

| 名前 | 中身 |
|---|---|
| `SKIP_LOG_KEEP` | 20。サイトごとに残す回数 |
| `SKIP_LOG_MAX_ENTRIES` | 1000。1 つのログに書く件の上限(超えた数は `omitted`) |
| `SKIP_LOG_MAX_TEXT` | 1024。1 つの文字列の上限(超えたら切って `…`) |
| `SkipTrace` | `{ kind, from?, ref, url, reason, status?, error?, headers? }`。`from` はアイコンの出どころ(`poiType`・`poi`)、`headers` は `{ contentType, contentLength, location }` |
| `maskSecrets(text)` | `data:` の参照は `data:<型>…(<長さ> 字)`。文中の `<スキーム>://` の URL は利用者情報を外し、名前が `token`・`auth`・`sig`・`key`・`credential`・`mandate`・`session`・`cookie`・`secret`・`password` を含むか `x-amz-` で始まるか `policy` のクエリの値を `***` にする。相対の参照のクエリも同じ。`Bearer`・`Basic` の値、JWT の形(`eyJ` で始まる 3 区間)、`cookie`・`set-cookie`・`x-authorization`・`authorization` の値も伏せ、`SKIP_LOG_MAX_TEXT` に切る |
| `errorText(error)` | `IvionError` は `<kind> <status> <reason>`(あるものだけ)、他の `Error` は `<name>: <message>`。`maskSecrets` を通す |
| `buildSkipLog(input)` | `{ version: 1, startedAt, endedAt(ISO), instance(オリジン), siteId, siteName, state, skipped, failure?, entries, omitted? }`。`entries` の文字列はすべて `maskSecrets` を通す |
| `logSegment(instanceId)` | 英数字と `._-` の 64 字までならそのまま、他は sha256 の先頭 16 桁 |
| `skipLogPath(root, instanceId, siteId, startedAt)` | `<root>/<logSegment>/<siteId>/<開始時刻の ISO の : を - にしたもの>.json` |
| `writeSkipLog(root, instanceId, input, fs?, keep?)` | フォルダを作り、整形した JSON を書き、`pruneSkipLogs` で間引いてパスを返す。どこかで失敗したら null |
| `pruneSkipLogs(dir, keep)` | そのフォルダの `.json` を名前の降順に並べ、`keep` 件より後を消す(他のファイルとフォルダは触らない) |

PIN の仕事とサービス:

| 名前 | 中身 |
|---|---|
| `PinSource.iconTrace?(ref)` | `{ url, status?, headers? }`。`SiteSession` は `iconTarget` から解いた URL(`instance` は `baseUrl/パス`、`cdn` はその URL、`outside` は解いた URL、他は null)と、`probeIcon` が最後に失敗した応答の状態と見出し |
| `PinSource.instanceUrl?` | `SiteSession` はインスタンスの URL |
| `PinJobContext.writeLog?(input)` | `CacheService` が `logDir` を持つときだけ `writeSkipLog(logDir, pin.instanceId, input)` を渡す |
| `runPinJob` | 始めに `startedAt = now()`。取得(`fetch`)を終えて完了になったら、`skipped` が 1 以上ならログを書いてパスを `pin.skipLog` に置き、0 なら `pin.skipLog` を null にする。取得が中断したら、それまでの跡と `failure`(`{ reason, error: errorText(例外) }`)を書いて `pin.skipLog` に置く。差分の確認(`check`)でも同じ規則で書く(状態は `checked`。`pin.skipped`・`pin.skippedItems` も置き直すので、確認だけで「取得できず」の件数と理由が今の値になる。2026-11-06)。`writeLog` の失敗は結果を変えない |
| `PinRecord.skipLog` | 台帳に書く。空でない 4096 字までの文字列のほかは null |
| `PinView.hasSkipLog` | `skipLog !== null`。パスはレンダラへ渡さない |
| `CacheService.skipLogPath(id)` | PIN の `skipLog`。PIN が無い・null なら `notFound` |
| `Backend.cacheOpenLog(pinId)` | `skipLogPath` のファイルが無ければ `notFound`。`openPath`(`shell.openPath`)が空でない文字列(失敗)を返したら `showItemInFolder`。`openPath` が無ければ失敗として扱い、`showItemInFolder` も無ければ `unsupported` |
| `cache:open-log` | 引数は PIN の ID だけ(`isPinId`)。外れたら `invalidArgument` |
| `main.ts` | `logDir` は `<userData>/logs/download`。試験の口が有効なら OS のアプリを開かず、プローブの記録に `cache:open-log`(`opened: file` / `folder`)を残す |

renderer:

| 名前 | 中身 |
|---|---|
| `skippedItemText(t, item)` | `cache.skip.item` に `kind`(`cache.skip.kind.<kind>`)・`ref`・`reason`(`cache.skip.reason.<reason>`) |
| `skippedListText(t, pin)` | `skippedItems` を 1 件 1 行。`skipped` が残した件数より多ければ末尾に `cache.skip.more`(`count` に差)。残した件が無ければ空 |
| `skippedFirstText(t, pin)` | `skipped` が 1 以上で残した件があれば `cache.skip.first`(`count`・`item` に 1 件目)、他は null |
| `site-list.ts` の `badgeOf` | `title` の末尾に `skippedFirstText` を改行でつなぐ(null なら足さない) |
| `downloadActions(pin)` | `pin.hasSkipLog` が真なら、完了・差分あり・中断・容量不足の列の末尾に `log` を足す。`site-list.ts` は `log` をいつでも押せるようにし、押すと `CacheService.openLog(pin.id)`(`cacheOpenLog`)を呼ぶ。失敗は `site-download-error` に出す |

