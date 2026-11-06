<!-- detailed-design.md のパーツ(§57 左パネルの選択と開く・情報のサブパネル)。節番号(§)は通し番号。目次: ../detailed-design.md -->

## 57. 左パネルの選択と開く・情報のサブパネル

機能設計 §57 を実装の単位へ落とす。要件は §3.57(REQ-940〜REQ-946)。サービスに「選んだ」状態を足し、これまでの「選択中」(`InstanceService.selectedId`・`SiteService.selectedSite`)は意味を「接続している・開いている」に絞って名前のまま残す(参照が多く、他の部品が「選択中のサイト」として使うのは今後も開いているサイトのため)。

### 57.1. ファイル構成

| ファイル | 新規 / 変更 | 中身 |
|---|---|---|
| `src/renderer/services/site.service.ts` | 変更 | `pickedSite`・`pickedIsOpen`・`pickSite`(§57.3) |
| `src/renderer/services/instance.service.ts` | 変更 | `pickedId`・`picked`・`pickedAuth`・`pick`(§57.3) |
| `src/renderer/app/info-rows.ts` | 新規 | Angular に依存しないサブパネルの行の純関数 `siteInfoRows`・`instanceInfoRows` と型 `InfoRow`・`OpenSiteStats`(§57.4) |
| `src/renderer/app/info-subpanel.ts` | 新規 | `<sv-info-subpanel>`(見出しと 2 列の表の共通の部品。§57.5) |
| `src/renderer/app/instance-info.ts` | 新規 | `<sv-instance-info>`(インスタンスの情報。§57.5) |
| `src/renderer/app/site-info.ts` | 変更 | `<sv-site-info>` を `<sv-info-subpanel>` で描き、内容を選んだサイトにする(§57.5) |
| `src/renderer/app/site-list.ts` | 変更 | 行の押下を `pickSite`、開くボタン `site-open` とダブルクリックを `open`、`.open` の見た目(§57.6) |
| `src/renderer/app/instance-panel.ts` | 変更 | 行の押下を `pick`、開くボタン `instance-open` とダブルクリックを `connect`、`.open` の見た目(§57.6) |
| `src/renderer/app/left-panel.ts` | 変更 | `<sv-instance-info>` と `<sv-site-info>` を置く(§57.5) |
| `src/renderer/app/right-panel.ts` | 変更 | `right-section-site` の区画と `<sv-site-info>` を除く |
| `src/shared/right-sections.ts`・`src/renderer/app/right-toolbar-layout.ts` | 変更 | 区画の ID `site` と、その並び・題・絵柄を除く(§22.2・§22.3) |
| `src/renderer/i18n/ja.json`・`en.json` | 変更 | `sites.open`・`instance.open`・`siteInfo.openToSee`・`instanceInfo` の名前空間を足し、右ツールバーの区画の題の `site`(`rightToolbar` の名前空間)を除く |
| `e2e/support/app.ts` | 変更 | `openSite`・`selectInstance` を開くボタンの押下にし、`pickSite`・`pickInstance`・`siteItem` を足す(§57.7) |
| `src/renderer/services/left-info.service.ts` | 新規 | `LeftInfoService`(サブパネルの開閉の状態。§57.10) |
| `src/renderer/services/cache.service.ts` | 変更 | `CacheService.usageOf`(サイトのキャッシュ全体とうち PIN の大きさ。§57.11) |
| `src/renderer/app/info-rows.ts`・`info-subpanel.ts`・`instance-info.ts`・`site-info.ts` | 変更 | 開閉(§57.10)とキャッシュの行(§57.11)。2026-11-06 |

### 57.2. 状態の名前

| 意味 | インスタンス | サイト | 保存 |
|---|---|---|---|
| 選んだ(行の押下) | `InstanceService.pickedId`・`picked` | `SiteService.pickedSite` | しない |
| 接続している・開いている | `InstanceService.selectedId`・`selected`(メインの選択と同じ) | `SiteService.selectedSite`(`site:open` を送った時点から閉じるまで) | インスタンスはメインがこれまでどおり覚える。サイトは保存しない |

### 57.3. サービス

- `SiteService.pickSite(site)`: `pickedSite` を替えるだけ。`site:open` を送らず、`selectedSite` を変えない。
- `SiteService.openSite(site)`: これまでの処理に加え、`selectedSite` を替えるときに `pickedSite` も同じサイトにする(未保存の確認でキャンセルなら何も変えない)。
- `SiteService.pickedIsOpen`: `pickedSite` と `selectedSite` の ID が同じなら真(computed)。
- `SiteService.selectionChanged(instance)`: これまでの処理に加え、`pickedSite` を null にする。オフラインで開いているサイトを閉じた(`closedSiteId`)ときは選んだサイトを残す。
- `InstanceService.pick(id)`: `pickedId` を替えるだけ。`instances:select` を送らず、選択の聞き手を呼ばない。
- `InstanceService.select(id)`(接続): これまでの処理に加え、未保存の確認を通って `selectedId` を替えるときに `pickedId` も同じにする。
- `InstanceService.load()`: メインの `selectedId` を `pickedId` にも入れる。
- `InstanceService.remove(id)`: これまでの処理に加え、`pickedId` が消したインスタンスなら `selectedId`(消したのが接続しているインスタンスなら null)にする。
- `InstanceService.pickedAuth`: 選んだインスタンスの `AuthView`(`auth:changed` で受けた値。無ければ一覧の `auth` の状態だけ)。`auth` の computed と同じ形。

### 57.4. `info-rows.ts`(純関数)

| 名前 | 中身 |
|---|---|
| `InfoRow` | `{ key, label, value, title? }`。`key` は値の要素の testId の接尾辞、`title` は値の要素のツールチップ(`<sv-info-subpanel>` が `[attr.title]` に置く。無ければ出さない) |
| `siteInfoRows(site, open, t)` | `site` が null なら null。名前(`name`)・説明(`description`)・ID(`id`)の行。`open`(`OpenSiteStats`: `shown`・`total`・`points`・`size`)が null でなければ、データセット(`datasets`。`siteInfo.datasetsValue`)・総点数(`points`。`toLocaleString`)・範囲(`extent`。`size` を小数 1 桁で `siteInfo.extentValue`、`size` が null なら空)を足す |
| `instanceInfoRows(instance, auth, connected, cacheText, t)` | `instance` が null なら null。表示名(`name`)・URL(`url`)・接続(`connection`。`instanceInfo.connected` / `notConnected`)・ログイン(`auth`。`instanceInfo.authState.<状態>`、`auth` が null なら一覧の `auth`)・ユーザー(`user`。`AuthView` にユーザー名があるときだけ)・通信(`network`。`instanceInfo.online`、オフラインは `instanceInfo.offline` に `offline.reason.<理由>` を `reason` で渡す。理由が無ければ `unreachable`)・キャッシュ(`cache`。`cacheText`、null なら `instanceInfo.cacheNone`)の行 |

### 57.5. 部品

- `<sv-info-subpanel>`: 入力は `heading`・`rows`(`InfoRow[]` か null)・`note`(null 可)・`empty`・`testId`。`.panel-head` の見出しの下に、`rows` があれば `<dl [attr.data-testid]="testId">` に `dt`(`label`)と `dd`(`value`、testId `<testId>-<key>`)を並べ、`note` があれば `<testId>-note` の段落を添える。`rows` が null なら `<testId>-none` の段落に `empty` を出す。ホストは `flex: 1 1 auto`、本文は `overflow-y: auto`。
- `<sv-site-info>`: testId `site-info`。`rows` は `siteInfoRows(pickedSite, pickedIsOpen ? { shown: shownCount, total: datasets.length, points: totalPoints, size: bounds の max − min } : null, t)`。`note` は選んでいて開いていないとき `siteInfo.openToSee`。`empty` は `siteInfo.none`。ホストは `flex: none`・`max-height: 30%`。
- `<sv-instance-info>`: testId `instance-info`。`rows` は `instanceInfoRows(picked, pickedAuth, picked.id === selectedId, formatCacheSize(sizeOf({ instanceId, siteId: null })), t)`。`empty` は `instanceInfo.none`。ホストは `<sv-site-info>` と同じ。
- `<sv-left-panel>`(§24.5): `site` の節は上から `<sv-instance-panel>`、`instances().length > 0` なら `<sv-instance-info>`、`parts.login` なら `<sv-login-section>`、`parts.sites` なら `<sv-site-list class="grow">` と `<sv-site-info>`。

### 57.6. 行

- `site-list.ts`: `li.item` に `[class.selected]`(`pickedSite` の ID)・`[class.open]`・`[attr.data-state]`(`selectedSite` の ID なら `'open'`)。名前のボタン `site-row` は `(click)="site.pickSite(s)"`・`(dblclick)="open(s)"`・`aria-current`(開いている行で `'true'`)。「⋮」の前に開くボタン `site-open`(`title`・`aria-label` は `sites.open`、`(click)="open(s)"`)。`open(s)` は `pickSite(s)` の後、`selectedSite` が同じ ID で `datasetsState` が `'error'` でなければ何もせず、そうでなければ `openSite(s)`。
- `instance-panel.ts`: `li.row` に `[class.selected]`(`pickedId`)・`[class.open]`・`[attr.data-state]`(`selectedId`)。名前のボタン `.pick` は `(click)="instances.pick(i.id)"`・`(dblclick)="connect(i.id)"`・`aria-current`。「⋮」の前に開くボタン `instance-open`(`instance.open`、`(click)="connect(i.id)"`)。`connect(id)` は `pick(id)` の後に `select(id)`(同じ ID なら `select` が何もしない)。
- CSS: `.item.open, .item.open:hover`(インスタンスは `.row.open`)の地を `var(--accent-emphasis)`、名前を `font-weight: 700`、行の中の文字(名前・大きさ・ダウンロードの印・「⋮」・開くボタン)を `var(--on-emphasis)`。開くボタンは 22 × 22 px、絵柄は 14 px の線画(stroke 1.5)で、サイト(`site-open`)は開いたフォルダ `M1.5 13V3.5h4.5L7.5 5h6v2.5M1.5 13l2-5.5h11.5l-2 5.5z`、インスタンス(`instance-open`)はプラグ `M5.5 1.5v3M10.5 1.5v3M3.5 4.5h9v2.5a4.5 4.5 0 0 1-9 0zM8 11.5v3`。

### 57.7. E2E の支え

- `AppHandle.openSite(name)`: 左パネルの `site` の節を出し、`siteItem(name)` の `site-open` を押す(これまでの「行を押す」と同じ結果になるので、呼ぶ spec は変えない)。
- `AppHandle.selectInstance(name)`: 同じくインスタンスの行の `instance-open` を押す(名前はこれまでのまま)。
- `AppHandle.pickSite(name)`・`pickInstance(name)`: 行の名前のボタンを押して選ぶだけ。
- `AppHandle.siteItem(name)`: `site-list` の直下の `li` のうち、`site-row` が名前を含むもの。
- 右パネルの `openSection('site')` を呼んでいた spec は `openLeftSection('site')` に替える(サイトの情報は左パネルのサイトの節にある)。行の `site-row` を直に押して開いていた spec は `siteItem(name)` の `site-open` を押す。

### 57.8. 単体試験の方針

- サービスは `service-fakes.ts` の `siteHarness`・`instanceHarness` で、選ぶ操作が IPC を送らないこと・開く・接続すると選んだ状態がそろうこと・切り替えと削除で選んだ状態が戻ることを見る。
- `info-rows.ts` は値を直接渡して、行の並びと値を見る(辞書の代わりにキーをそのまま返す関数を渡す)。
- 開閉の状態(`LeftInfoService`)とキャッシュの行の純関数(`siteCacheRows`・`siteCacheValue`・`formatDateTime`)は値を直接渡して見る。開閉の DOM(`aria-expanded`・本文が消えること)とキャッシュの行の表示は E2E(FT-3804・FT-3805)で見る。
- 部品(`site-list.ts`・`instance-panel.ts`・`left-panel.ts`・`right-panel.ts`・`site-info.ts`・`instance-info.ts`・`info-subpanel.ts`)はテンプレートの原文と辞書を照合する。DOM・ダブルクリック・色のコントラストは E2E の見本(`e2e/left-select.spec.ts`)で見る。

### 57.9. 対応関係

| 機能設計 | 本章 | 単体試験 |
|---|---|---|
| §57.2 | §57.3、§57.6 | UT-6400、UT-6401、UT-6405 |
| §57.3 | §57.6 | UT-6405 |
| §57.4 | §57.3、§57.4、§57.5 | UT-6402、UT-6403、UT-6404、UT-6406 |
| §57.5 | §57.1、§57.5 | UT-6406、UT-6407、UT-3000、UT-3022 |
| §57.7 | §57.10 | UT-6408、UT-6411 |
| §57.8 | §57.11 | UT-6409、UT-6410、UT-6411 |

### 57.10. サブパネルの開閉

- `LeftInfoService`(`providedIn: 'root'`): `instanceOpen`・`siteOpen` の `WritableSignal<boolean>`(既定は真)。renderer の中だけで持ち、設定に書かない。部品が作り直されても(左パネルの節の切り替え)値が残るようにサービスへ置く。
- `<sv-info-subpanel>` に入力 `collapsible`(既定は偽)と `model` の `open`(既定は真)を足す。`collapsible` が真なら見出しを `<button type="button" class="panel-head toggle" [attr.data-testid]="testId + '-toggle'" [attr.aria-expanded]="open()" (click)="toggle()">` にし、中に開閉の印 `.caret`(`open()` なら `▾`、でなければ `▸`。`aria-hidden`)と題を置く。`toggle()` は `open.set(!open())`。本文(`.body`)は `!collapsible() || open()` のときだけ描く。`collapsible` が偽ならこれまでの `<div class="panel-head">`。
- 見出しのボタンの見た目は `.panel-head` のまま、幅いっぱい・左寄せ・枠なし・`cursor: pointer`、`:focus-visible` で `outline: 2px solid var(--accent)`(内側)。畳んだときのホストの高さは見出しだけになる(本文が無いので `max-height: 30%` に届かない)。
- `<sv-instance-info>` は `collapsible` と `[(open)]="info.instanceOpen"`、`<sv-site-info>` は `[(open)]="info.siteOpen"` で使う。testId はそれぞれ `instance-info`・`site-info` のままなので、ボタンは `instance-info-toggle`・`site-info-toggle`。

### 57.11. サイトの情報のキャッシュの行

| 名前 | 中身 |
|---|---|
| `SiteCacheInfo` | `{ pin, percent, usedBytes, pinnedBytes }`。`pin` は接続しているインスタンスのそのサイトの `PinView` の `state`・`estimateBytes`・`progress`・`skipped`・`skippedItems`・`checkedAt`(無ければ null)、`percent` は `donePercent(pin)`(PIN が無ければ 0)、`usedBytes`・`pinnedBytes` は `CacheService.usageOf` の値 |
| `siteCacheValue(usedBytes, pinnedBytes, t, size)` | `usedBytes` が 0 以下なら null。`pinnedBytes` が 0 以下なら `size(used)`、`used − pinned` が 0 以下なら `siteInfo.cacheAllPinned`(`total`)、それ以外は `siteInfo.cacheSplit`(`total`・`pinned`・`other`)。`size` は `formatCacheSize` を渡す(0 の分は `0 MB`) |
| `siteCacheRows(info, t, size)` | 行 `download`(PIN が無ければ `siteInfo.downloadNone`、完了は `siteInfo.downloadDone`、他は `cache.download.state.<状態>` に `percent`)、`downloadSize`(PIN があり見積もりの和が 0 より大きいときだけ。完了・差分ありは `size(見積もりの和)`、他は `siteInfo.downloadProgress` に `done`(`progress.doneBytes`)・`total`)、`skipped`(PIN の `skipped` が 1 以上のときだけ `siteInfo.skippedValue` に `count`。`skippedListText`(§49.10)が空でなければ `title` に持つ)、`checkedAt`(PIN の `checkedAt` が null でないときだけ `formatDateTime`)、`cache`(`siteCacheValue`、null なら `siteInfo.cacheNone`) |
| `formatDateTime(ms)` | 手元の時刻の `YYYY-MM-DD HH:mm` |
| `siteInfoRows(site, open, t, cache)` | 引数 `cache`(`InfoRow[]`、既定は空)を足し、名前・説明・ID(と開いているときのデータセット・総点数・範囲)の後に並べる |
| `CacheService.usageOf(scope)` | `scopeUsage(usage(), scope)`(`usedBytes`・`pinnedBytes`)。`sizeOf` はこれの `usedBytes` |

- `<sv-site-info>` の `rows` は、選んだサイトがあり接続しているインスタンスがあるとき `siteCacheRows({ pin: pinOf(selectedId, picked.id), percent, ...usageOf({ instanceId: selectedId, siteId: picked.id }) }, t, formatCacheSize)` を `siteInfoRows` の `cache` に渡す。接続しているインスタンスが無ければ空。
- 文言は `siteInfo.*` に足す(§57.12)。状態の文言は §49.6 の `cache.download.state.*` を使う。

### 57.12. i18n(2026-11-06 に足したもの)

| キー | ja | en |
|---|---|---|
| `siteInfo.download` | ダウンロード | Download |
| `siteInfo.downloadNone` | ダウンロードしていません | Not downloaded |
| `siteInfo.downloadDone` | 完了 | Done |
| `siteInfo.downloadSize` | ダウンロード量 | Download size |
| `siteInfo.downloadProgress` | {done} / 見積もり {total} | {done} / estimated {total} |
| `siteInfo.skipped`・`skippedValue` | 取得できず・{count} 件 | Not available・{count} |
| `siteInfo.checkedAt` | 最後の取得・確認 | Last fetched or checked |
| `siteInfo.cache`・`cacheNone` | キャッシュ・なし | Cache・None |
| `siteInfo.cacheSplit` | {total}(うちダウンロード {pinned}・普段使い {other}) | {total} (downloaded {pinned}, regular use {other}) |
| `siteInfo.cacheAllPinned` | {total}(すべてダウンロード) | {total} (all downloaded) |
