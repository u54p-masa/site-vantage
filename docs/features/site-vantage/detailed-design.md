---
feature: site-vantage
title: SiteVantage — IVION のサイトの点群表示
updated: 2026-11-03
---

# 詳細設計書 — SiteVantage — IVION のサイトの点群表示

> V字の下段。上位: [`functional-design.md`](functional-design.md) / 対になる試験仕様: [`test-unit.md`](test-unit.md)(単体試験)。
>
> この文書は地図であり、正はコードとテスト。主題は移植の地図で、各ファイルの移植元と変更点、移植元に無い契約だけを書く。
>
> §1〜§7 は本書、§8(ディスクキャッシュとサイトの PIN)は [detailed-design/cache.md](detailed-design/cache.md)。

§10(クロップ表示)は [detailed-design/crop.md](detailed-design/crop.md)、§12(ドールハウス表示)は [detailed-design/dollhouse.md](detailed-design/dollhouse.md) に置く。

| 節 | ファイル |
|---|---|
| 1.〜7. | 本ファイル |
| 11. 体積の計算 | [detailed-design/volume.md](detailed-design/volume.md) |

§13(計測)は [detailed-design/measure.md](detailed-design/measure.md) に置く。

## 1. ファイル構成設計

### 1.1. 全体

`site-vantage/` は単独の npm パッケージで、bundle-editor のワークスペースにも ng-apps にも入れない。略号は BE = `bundle-editor/packages/app/`、MM = `ng-apps/projects/mmview2/src/app/carryin-route/point-cloud-collision/`。

```text
site-vantage/
  package.json  package-lock.json  .gitignore  angular.json  vitest.config.ts  playwright.config.ts
  tsconfig.base.json  tsconfig.node.json  tsconfig.renderer.json  tsconfig.test.json
  src/main/  src/preload/  src/shared/  src/renderer/
  scripts/  test/  e2e/
```

| ファイル | 移植元 | 変更点 |
|---|---|---|
| `package.json` | BE `package.json` とルートの `bundle-editor/package.json` の devDependencies | 版は同じ値に固定する。`@bundle-editor/core` を除く。名前は `site-vantage`。scripts は BE と同じ名前で、`test` `test:coverage` を足す |
| `angular.json` | BE `angular.json` | prefix は `sv`。`styles` は `src/renderer/styles.scss`。辞書の資産は `src/renderer/i18n` を直接配る |
| `tsconfig.*.json` | `bundle-editor/tsconfig.base.json` と BE の 3 本 | ひとつの階層へ畳み、`@bundle-editor/core` の paths を除く |
| `vitest.config.ts` | `bundle-editor/vitest.config.ts` | 対象は `test/**/*.test.ts`。除外は入口と描画のクラス(`main.ts`・`view-engine.ts`・`cloud-view.ts`・`cloud-material.ts`・`crop-layer.ts`・`volume-layer.ts`・`measure-overlay.ts`・`renderer/app/**`・worker の入口) |

### 1.2. メインプロセス `src/main/`

| ファイル | 移植元 | 変更点・責務 |
|---|---|---|
| `main.ts` | BE `src/main/main.ts` | 読み取りプロセス・書き出し・Node 探索・スプラッシュ・閉じる確認を除き、設定・トークン・IVION の部品を配線する |
| `window.ts` | BE `src/main/window.ts` | `windowOptions`・`hardenWebContents`・`hardenSession` だけを写す。`CloseGuard` など保存の確認は除く |
| `app-protocol.ts` | BE `src/main/app-protocol.ts` | host を `site-vantage` にする。CSP は同じ値で、`connect-src 'self'` を保つ |
| `network-guard.ts` | BE `src/main/network-guard.ts` | `NetworkGuard` はそのままでレンダラの `defaultSession` に掛ける。通信専用セッションの許可の判定 `OriginAllowlist` を足す(§5.9) |
| `ipc.ts` | BE `src/main/ipc.ts` | `isTrustedSender` に主フレームの検査を足し(§3.2)、引数の検証の形を写し、チャネルを §3.2 へ替える |
| `test-hooks.ts` | BE `src/main/test-hooks.ts` | 口の中身を §3.4 へ替える |
| `ivion-client.ts` | 新規。要求の組み立ては MM `point-cloud-streaming.service.ts`、ログインは `ng-apps/projects/home/src/app/ivion-user-count.service.ts` | 1 インスタンス 1 個。トークンの保持と更新、認証付き要求、エラーの分類を持つ |
| `auth-flow.ts` | 新規 | mandate の状態機械(§5.1) |
| `site-session.ts` | MM `point-cloud-streaming.service.ts` | 1 サイト 1 個。取り回し番号・データセットごとの署名付き URL・metadata を持つ。Angular の DI と X-Authorization の直 URL の段を除く |
| `node-fetcher.ts` | 新規。Range の扱いは MM `point-cloud-streaming.service.ts` の `readRangeBody` | 検証済みの範囲の Range 取得・再試行・解凍(§5.5)。可視性の判断と属性の解釈は持たない |
| `instance-store.ts`・`settings-store.ts`・`token-store.ts`・`json-file.ts` | 新規 | 永続化(§2。クロップの箱は §10.2.2)。`json-file.ts` は一時ファイルと rename での書き込み |
| `safe-log.ts` | 新規 | ログの唯一の出口(§5.8) |
| `address-policy.ts` | 新規 | 署名付き URL の先の検証(§5.3) |
| `dataset-compat.ts` | 新規 | metadata の適合判定(§5.4) |
| `cache/` | 新規 | ディスクキャッシュと PIN。既存のファイルの変更も §8.1 |
| `volume-store.ts` | 新規 | 体積の測定の保存(§11.9) |
| `measure-store.ts` | 新規 | 計測の保存(§13.3) |

### 1.3. プリロードと共有 `src/preload/`・`src/shared/`

| ファイル | 移植元 | 変更点・責務 |
|---|---|---|
| `preload/preload.ts` | BE `src/preload/preload.ts` | 公開名は `window.siteVantage`。MessagePort の受け渡しは除く |
| `shared/bridge-api.ts` | BE `src/shared/bridge-api.ts` | チャネル名・DTO・引数の検証関数。main と preload の両方が使う |
| `shared/result.ts` | 新規 | §3.3 の結果型とエラー種別 |
| `shared/node-box.ts` | BE `src/shared/node-box.ts` | そのまま |
| `shared/build-info.ts` | BE `src/shared/build-info.ts` | そのまま |
| `shared/test-probe.ts` | 新規 | 試験の口のレンダラの側(§3.4) |

### 1.4. レンダラ `src/renderer/`

| ファイル | 移植元 | 変更点・責務 |
|---|---|---|
| `main.ts`・`app.config.ts`・`index.html` | BE の同名 | 言語の既定を実行時に決める。CSP の meta は `app-protocol.ts` と同じ値 |
| `styles.scss` | `ng-apps/projects/mmview2/src/styles.scss` の先頭 | `../../../ng-apps/projects/lib/styles/tokens` と `base` を `@use` する。値を写さない |
| `i18n/ja.json`・`i18n/en.json` | 新規 | メインはエラー種別だけを返すので、文言はここにしかない |
| `services/bridge.service.ts` | BE の同名 | 結果型のまま返す。`AbortSignal` を `cloud:cancel` へつなぐ |
| `services/i18n.service.ts` | BE の同名 | `ja` 固定をやめ、`ja` / `en` を切り替える |
| `services/theme.service.ts` | 新規 | `:root.dark` の付け外しと、3D の背景への通知 |
| `services/settings.service.ts` | 新規 | 設定の写しの signal と `settings:update` |
| `services/instance.service.ts` | 新規 | 一覧・選択・ログインの状態の写し。正はメインで、`auth:changed` で追従する |
| `services/site.service.ts` | 新規 | サイトの選択・セッションの世代・データセットの表示の状態 |
| `services/notice.service.ts` | 新規 | 知らせの重複の抑止(§5.7) |
| `services/node-decoder.service.ts`・`view/node-decoder.worker.ts`・`view/node-decode.ts` | MM `morton-decoder.ts`。色は `bundle-editor/packages/core/src/potree/morton.ts` の `readWord`・`decodeColor` | worker プールと純関数の復号とマスクの適用(§2.4)。BROTLI の位置と色の語だけで、平文の分岐は持たない |
| `app/app-shell.ts`・`app/splitter.ts` | BE `app-shell.ts`・`split-ratio.ts` | 3 ペインの配置。幅と開閉は設定へ保存する |
| `app/top-bar.ts` | `ng-apps/projects/lib/src/lib/app-header/app-header.ts` | 帯 26px・`--surface`・下端の内側の影・文字 12px を写す。部品は取り込まない(機能設計 §1.2) |
| `app/instance-panel.ts`・`app/login-section.ts`・`app/site-list.ts`・`app/dataset-list.ts`・`app/settings-panel.ts`・`app/site-info.ts`・`app/viewport.ts`・`app/status-line.ts`・`app/notice-bar.ts`・`app/instance-add-dialog.ts`・`app/confirm-dialog.ts` | 新規。`viewport.ts` と `dataset-list.ts` は BE の同名の形 | 画面の要素は機能設計 §2.2〜§2.8。ダイアログはレンダラで出す |

### 1.5. 描画 `src/renderer/view/`

| ファイル | 移植元(BE `src/renderer/view/`) | 変更点 |
|---|---|---|
| `lod-selector.ts` | `lod-selector.ts` | 重みの式と打ち切りはそのまま。オルソ・データセットの重みを除く。proxy の扱いを足す(§5.5)。クロップは §10.6 |
| `node-cache.ts` | `node-cache.ts` | 上限の 2 倍で LRU、子孫ごと捨てるのはそのまま。バイトの予算での解放を足す(§4.1) |
| `cloud-material.ts` | `cloud-material.ts` | 固定 px と頂点の色とクロップ(§10.5)だけにする。重なり・プレビュー・強調・データセットの色・不透明度を除く。`modelViewMatrix` で変換する(§5.6) |
| `cloud-view.ts` | `cloud-view.ts` | `setSummary` を `setDatasets` へ、`client.request` を `NodeLoader` へ替える。失敗をノード単位にする(§5.7)。除いた機能のメソッドを写さない |
| `node-tree.ts`・`shared/potree-hierarchy.ts` | MM `potree-hierarchy-reader.ts`・`interfaces/octree-node.interface.ts` | 塊 1 つを読む純関数とノードの木(§5.4)。three の `Box3` と `level` を除く。proxy は後続の塊へ辿らず、結果に分けて返す。解析は worker で行う |
| `cloud-camera.ts` | `cloud-camera.ts` | `cloud-navigator.ts` が依存する。一人称の量の計算だけを写し、移動の倍率と箱までの距離を足す(§5.6) |
| `cloud-navigator.ts` | `cloud-navigator.ts` | ポインタは canvas に直接付ける。オービットは §12.4。地点への移動・ホイールの画角の変更・矢印キーの委譲を除く(機能設計 §2.5.1) |
| `cloud-gesture.ts` | `cloud-gesture.ts` | 左 = 見回し、右・Shift + 左 = 平行移動。中ボタンと Ctrl は割り当てない。キーは入力欄・選択欄・スライダのフォーカスとダイアログの間は受けない |
| `point-size.ts` | `point-size.ts` | 固定 px の範囲(1〜5)だけにする(§7.3)。減衰とアダプティブの式、`nodeSpacings` を除く |
| `view-engine.ts` | `view-engine.ts` | `FrameScheduler` はそのまま。`CloudDepthPass`・描画の差し替え・オルソを除く。`setBackground` とコンテキスト喪失の通知を足す |
| `constants.ts` | `constants.ts` | レンダラの定数の置き場(§4.4) |
| `load-budget.ts` | 新規 | 読み込み途中と保持のバイトの予算(§4.1) |
| `site-fit.ts` | 新規。外接箱は `cloud-view.ts` の `siteBox` | サイトを収める視点の計算 |
| `site-view-controller.ts` | 新規(BE `view-controller.ts` は写さない) | エンジン・ビュー・ナビゲータの配線、選び直しの間引き、遠平面の更新、GPU のメモリ不足の処理(§5.7) |

### 1.6. ビルド・配布・試験

| ファイル | 移植元 | 変更点 |
|---|---|---|
| `scripts/build.ts` | BE `scripts/build.ts` | esbuild は main と preload の 2 つ。辞書の合成と CLI の tsc を除く。external は `electron` だけ。`--test-hooks` で定数 `__SV_TEST_HOOKS__` を真にし、レンダラは `angular.json` の構成 `testHooks` の define で同じ定数を受ける |
| `scripts/package-win.ts` | BE `scripts/package-win.ts` | Node の取得・同梱と依存の `npm ci` を除く。依存は束ねるので置くのは `dist/` と `build-info.json` だけ |
| `scripts/package/{fetch,builder-config,launcher,options,stage,verify}.ts`・`launcher.nsi`・`splash.bmp` | BE の同名 | 名前を `site-vantage` へ替え、Node と依存の検査を除く。上限の環境変数は `SITE_VANTAGE_PACKAGE_MAX_MB`。`verify` に試験の口の文字列が main・preload・renderer の束に無いことの検査を足す |
| `test/{main,renderer,shared,scripts}/` | BE `test/` の分け方と `test/main/fake-electron.ts` | vitest。IVION は偽の `fetch` で差し替える |
| `e2e/` | 新規 | Playwright の electron。実 IVION への接続は §3.4 の口を使う |

### 1.7. 既存コードとの結合点

- 実行時の結合は無い。`ng-apps/projects/lib/styles/` はビルド時に Sass が取り込み、配布物からは参照しない。

## 2. データ詳細設計

### 2.1. `settings.json`

置き場は `app.getPath('userData')`。メインだけが読み書きする。

| キー | 型 | 既定 | 備考 |
|---|---|---|---|
| `version` | number | 1 | 新しい版は読めないものとして扱う |
| `language` | `'ja'`・`'en'`・null | null | null は OS の言語(`app.getPreferredSystemLanguages()` の先頭が日本語なら `ja`、他は `en`) |
| `theme` | `'light'`・`'dark'`・null | null | null は OS の設定。切り替えて初めて値を持つ |
| `panels` | 左右の `{open, width}` | 開。左 280・右 360 px | 幅の範囲は左 220〜480・右 280〜560 px |
| `pointBudget` | number | 8,000,000 | 200 万・400 万・800 万・1,600 万・2,400 万・4,000 万・6,000 万・1 億のいずれか |
| `pointSize` | number | 2 | 1〜5 の整数 |
| `instances` | `{id, url, name}` の配列 | 空 | `id` はメインが発番する UUID。不正な行は読み飛ばす |
| `crops` | 行の配列 | 空 | サイトごとのクロップの箱(§10.2.2) |
| `dollhouses` | 行の配列 | 空 | §12.2.3 |
| `cacheLimits` | `{cloud, pano}`(GB) | 10・1 | §8.3。記録と索引の置き場は §8.2 |
| `measureDigits` | 計測の桁 | §13.3.2 | |

- 不変条件: `instances` はレンダラの `settings:update` で変えられない。`instances:add` と `instances:remove` だけが書く。
- JSON として読めないとき・`version` が新しいときは `settings.json.broken` へ退避し(1 世代)、既定で起動して `settings:get` の `loadFailed` を真にする。
- 読んだ項目の値だけが範囲の外なら、その項目を既定にして知らせない。`settings:update` の範囲外の値は拒む。
- 中央パネルの下限 320 px を保てないときに詰めるのは表示の幅だけで、保存した幅は変えない。
- 体積の測定はここに入れず、サイトごとのファイルに置く(§11.9)。

### 2.2. `tokens.json`

形は `{version: 1, refreshTokens: {<instanceId>: <base64>}}`。値は `safeStorage.encryptString` の結果で、`settings.json` と分ける(設定の破損でログインを失わず、設定ファイルにトークンの痕跡を置かないため)。

- 暗号化できるとは、`safeStorage.isEncryptionAvailable()` が真で、かつ `getSelectedStorageBackend()` を持つ環境では `basic_text` でないこととする。`basic_text` は固定の鍵で、暗号化とみなさない。
- 暗号化できない環境ではファイルを作らず書かない。すでにあるファイルは読まず、消す。`settings:get` の `encryptionAvailable` を偽にする。
- アクセストークン・mandate のトークン・署名付き URL は永続化しない。

### 2.3. メモリの持ち方とライフサイクル

| データ | 持ち主 | 捨てる時機 |
|---|---|---|
| アクセス・refresh token | `IvionClient` | ログアウト・更新の拒否・インスタンスの削除 |
| 署名付き URL・metadata・通信先の許可 | `SiteSession` | `site:close`・`site:open`・`instances:select`・ログイン状態の喪失 |
| 読み込んだバイト列 | メインは持たない | IPC で返したら手放す(書き込みの列は §8.6.1)。世代が古ければ返さず捨てる(§5.7) |
| 階層の木 | レンダラの `node-tree.ts` | サイトを閉じるまで |
| ジオメトリ | `CloudView` の `NodeCache` | 点の合計が `pointBudget` の 2 倍、または保持の予算を超えたら古い順(§4.1)。サイトの切り替えで全部 |

ノードとマスクをメインのメモリに持たないのは、保持の上限が 2 か所に分かれるためである。

### 2.4. ノードのデータ形式

| 段 | 形式 |
|---|---|
| `octree.bin` の範囲 | Brotli の塊。解凍後は `attributes` の順の属性の連続配置で、1 点の実サイズは `position` 16・`rgb` 8・他は `size` |
| メイン → レンダラ | `cloud:read-node` の解凍済みの Uint8Array。点群と可視性で別の要求になる |
| worker への入力 | 点群のバイト列・マスク(部分可視でなければ null)・`points`・`attributes`・`scale`・`offset`・`origin`(ノードの箱の最小の角)・`colorDivisor`。ArrayBuffer は transfer する |
| worker の出力 | `points`(マスクの後)・`positions`(Float32Array)・`colors`(Uint8Array、正規化前提) |
| GPU | `position` と正規化の `color` の `BufferAttribute`。`Points` を箱の最小の角に置き、データセットの `Group` に行列を当てる |

- 位置の演算は §5.6。
- 色は `min(255, floor(値 ÷ colorDivisor))`。`colorDivisor` は `rgb` の `max` の最大が 255 以下なら 1、それ以外は 256(BE `src/reader/cloud-store.ts` の `readCloudExtras`)。
- マスクは 0 が可視で、それ以外は捨てる。
- 長さの契約: 点群のバイト列は `points × 1 点の実サイズの和`、マスクは `points` と一致しなければ `invalid`。その点は描かない(REQ-12)。`position` と `rgb` 以外の属性は読み飛ばす。

## 3. I/F 詳細設計

### 3.1. IVION の API

事実の正は [Point Streaming API Usage Guide](https://knowledge.navvis.com/docs/point-streaming-api-usage-guide)。すべて `ses.fetch`(§4.3)で、`credentials: 'omit'`・`cache: 'no-store'` を付ける。リダイレクトは追い、先の判定は §5.9 に従う。時間切れは §4.4。

口の一覧は機能設計 §3.2。読む項目と本文は次のとおり。

| 口 | 本文 | 読む項目 |
|---|---|---|
| `{instance}/version.json` | | 版(§5.4) |
| `mandate/request` | なし | `authorization_token`・`exchange_token`・`expiration`(UNIX 秒) |
| `mandate/validate?authorization_token=` | | `authorized`・`exchanged`・`expired` |
| `mandate/exchange` | `{exchange_token}` | `access_token`・`refresh_token`・`principal` |
| `refresh_access_token`・`update_refresh_token` | `{refresh_token}` | `access_token`・`refresh_token` |
| `sites` | | `id`・`name`・`description` |
| `site/{id}/datasets` | | `id`・`name`・`title`・`storage_prefix`・`point_cloud_type`・`reference_system_id` |
| `storage/download/prefix/signed/url` | `{prefix_in_site}` | `url`・`expires_at_millis` |
| `affine_ref_sys/{ref}?include_site_transform=true` | | `site_transform` の 12 項目 |
| `site/{id}/site_model` | | §12.2.1 |

### 3.2. IPC

口の一覧の正は機能設計 §1.3。すべて `ipcRenderer.invoke` で、戻りは §3.3 の `Result`。送り手の検査は `isTrustedSender`。引数の型と範囲が合わないときは処理せず `invalidArgument` を返す。ここには機能設計に無い値の形だけを書く。

| チャネル | 引数 | 成功の値 |
|---|---|---|
| `settings:get` | なし | `{settings, osLanguage, encryptionAvailable, loadFailed}`。`settings` は `instances` を除く |
| `instances:list` | なし | `InstanceView[]`(`id`・`url`・`name`・`auth`)と選択中の `selectedId` |
| `instances:add` | `url`・`name?` | `InstanceView`。失敗は `invalidUrl`・`notHttps`・`duplicate` |
| `instances:select` | `instanceId`・null | `AuthView` |
| `auth:start`・`auth:reopen`・`auth:cancel`・`auth:retry`・`auth:logout` | なし | なし。対象は選択中のインスタンスで、状態が合わなければ `invalidArgument` |
| `site:open` | `siteId` | `{handle, datasets: DatasetView[]}`。`DatasetView` は `id`・`label`(タイトル、無ければ名前)・`streamable`・`reason`(`oldVersion`・`notPotree2`・`noReferenceSystem`) |
| `site:model` | `handle` | `{floors}`(§12.3.1) |
| `dataset:open` | `handle`・`datasetId` | `{metadata, visibility, matrix}`(§5.4) |
| `cloud:read-hierarchy` | `handle`・`datasetId`・`layer`・`offset`・`size`・`requestId` | Uint8Array。`size` は 64 MiB まで |
| `cloud:read-node` | 同上と `expectedBytes` | 解凍済みの Uint8Array。`size` は 64 MiB まで。`expectedBytes` は 256 MiB までで、解凍の上限と予算の見積もりに使い、解凍後の長さと一致しなければ `invalid` |

`layer` は `cloud`・`visibility`。`offset` と `size` は安全な範囲の非負の整数で、`size` は正。`requestId` は正の整数で、未完了の ID と重なれば拒む。`cloud:cancel` の列は 1,024 件まで。`instances:add` の URL は 2,048 字、表示名は 200 字まで。計測の口は §13.4。

`isTrustedSender` は次のすべてを満たす呼び出しだけを受ける。`event.sender` がアプリのウィンドウの `webContents` であること、`event.senderFrame` がその `mainFrame` であること(サブフレームと worker を拒む)、フレームの URL が `app://site-vantage/` で始まること。

キャッシュと PIN の口と `cache:changed` は §8.4。メイン → レンダラのイベントは他に `auth:changed` で、`{instanceId, state, refresh?, reason?, username?, remainingSeconds?, confirmFailing?}` を運ぶ。

- `state`: `loggedOut`・`awaitingApproval`・`exchanging`・`restoring`・`loggedIn`。`refresh` は `loggedIn` の中の `fresh`・`refreshing`・`stalled`。
- `reason`: `cancelled`・`denied`・`expired`・`refreshRejected`・`failed`。
- 不変条件: 戻りと `auth:changed` にトークンと署名付き URL を載せない。`InstanceView.url` は利用者が入力したインスタンスの URL だけで秘密を含まない。
- 不変条件: レンダラが URL・ヘッダ・ストレージのパスを指定できる口を置かない。ファイルは `layer` と口の種類でメインが決める。

体積の測定の口 `volume:*` は §11.10。

### 3.3. 結果とエラー

`Result<T>` は `{ok: true, value}` か `{ok: false, error: {kind, status?}}`。例外で返さないのは、`ipcRenderer.invoke` の拒否が独自のプロパティを落とし、メッセージに内部の文字列を混ぜるためである。

| `kind` | 機能設計 §2.10 の種別 | 条件 |
|---|---|---|
| `network` | 通信できない | fetch の失敗(証明書以外)・時間切れ |
| `tls` | 証明書 | fetch の失敗のメッセージが `net::ERR_CERT` を含む |
| `forbidden` | 権限が無い | 更新の後の 401、再発行の後も 403、未ログインでの要求 |
| `notFound` | 見つからない | 404 |
| `server` | サーバのエラー | 429・5xx |
| `invalid` | 応答が不正 | 形・長さの不一致、Range の契約違反(§5.5)、解凍の失敗、署名付き URL の先の拒否(§5.3) |
| `unsupported` | 非対応 | metadata が適合しない(§5.4)。行に「表示できません」と出し、再試行を出さない |
| `busy` | 混雑 | §4.1 の待ち行列の上限を超えた。画面に出さない |
| `aborted` | 取り消し済み | 取り消し・閉じたサイトの `handle`・更新の拒否でサイトが閉じた。画面に出さない |
| `invalidArgument`・`invalidUrl`・`notHttps`・`duplicate` | 入力の拒否 | §3.2 の検証 |

`status` は HTTP の状態だけで、URL・ヘッダ・本文は持たない。

### 3.4. テストの差し込み口

BE `test-hooks.ts` の形を写す。有効になるのは次の 3 つがすべて成り立つときだけで、どれかが欠ければ何も置かない。

1. `scripts/build.ts --test-hooks` でビルドした(定数 `__SV_TEST_HOOKS__`。`--production` だけのビルドと `package:win` では偽で、esbuild が分岐ごと落とす)。
2. `app.isPackaged` が偽。
3. 環境変数 `SITE_VANTAGE_TEST_HOOKS` がちょうど `1`。

| 口 | 内容 |
|---|---|
| `globalThis.__siteVantageTest.setTokens(url, {accessToken?, refreshToken?, persist?})` | インスタンスを無ければ追加し、トークンをメモリへ入れて `loggedIn` にする。`persist` が真でなければファイルへ書かない。戻りはない |
| `takeOpenedUrls()` | `shell.openExternal` の代わりに控えた URL を取り出す。有効な間は既定のブラウザを開かず、E2E が Playwright のブラウザで承認画面を操作する |
| `blocked()` | `NetworkGuard` の遮断の数 |
| `memoryBudget()` | 総合試験 §2.7 の 7 項目。レンダラの値は `executeJavaScript` で `shared/test-probe.ts` の口を読む。口は `CloudView` の読み取り専用の `inFlightBytes`・`retainedBytes`(載せたノードと階層の木の保持)・`evictedNodes`(捨てたノードの累計)・`deferredRequests`(予約できずに待った回数の累計)を写し、3D 表示の前は null |
| `tokenStats(url)` | アクセストークンの更新の成功の回数と `exp`(ミリ秒)。登録が無ければ null |
| `ipcLog()` | 全チャネルの呼び出しと `auth:changed` の向き・引数・応答。受け取った秘密を `[secret:<種類>]` へ伏せて控え、バイト列は長さと目印だけにする |
| `secretProbe(input)` | 文字列・バイト列の中の、受け取った秘密(アクセス・refresh token、署名付き URL の全体とクエリ)と目印の一致の件数と、種類ごとの受け取りの件数 |
| `allowlist()` | `OriginAllowlist` の許可のオリジン(昇順) |
| 環境変数 `SITE_VANTAGE_TEST_USER_DATA` | `userData` の置き場 |
| 環境変数 `SITE_VANTAGE_TEST_NO_ENCRYPTION` | 値が `1` なら暗号化できない環境として扱う |
| 環境変数 `SITE_VANTAGE_TEST_ALLOW_LOOPBACK_HTTP` | 値が `1` なら `http://127.0.0.1` を接続先に許す(偽の IVION 用) |

読み取りの口はトークンと署名付き URL の値を返さない。秘密の控え(`SecretLedger`)と記録(`IpcLog`)は有効なときだけ作り、`IvionClient`・`SiteSession` へ `onSecret` を渡す。

トークンは環境変数やコマンドライン引数に載せず、Playwright の `electronApp.evaluate` の引数で渡す(プロセスの一覧に出ないため)。`setTokens` は値をログへ渡さない。E2E 側はこの呼び出しを trace に残さない。

## 4. 関数・クラス等プログラムレベル設計

### 4.1. 同時実行の上限とメモリの予算

読み込み 1 本は `cloud:read-hierarchy` か `cloud:read-node` の要求 1 つで、部分可視のノードは 2 本に数える。

| 対象 | 上限 | 置き場と理由 |
|---|---|---|
| 読み込み(レンダラ) | アプリ全体で 32 本 | `MAX_NODE_LOADS`。選択の順に出す(機能設計 §4.6) |
| 読み込み(メイン) | 実行 32 本、待ち行列 256 本 | `node-fetcher.ts`。レンダラの不具合で要求が増えても HTTP を増やさない。超えたら `busy`。取り消された待ちは走らせない |
| `dataset:open`(レンダラ) | 4 データセット | `site.service.ts`。署名付き URL の発行 API を詰まらせない |
| `dataset:open`(メイン) | 実行 4 本、待ち行列 256 本 | 同じ待ち行列の形で、超えたら `busy` |
| 解凍 | zlib の非同期の既定(libuv のプール) | メインのイベントループを止めない |

メモリの予算(読み込み途中 1 GiB・保持 4 GiB)の数え方と解放の順は機能設計 §4.6.2。実装の決めごとは次のとおり。

- `expectedBytes` は `点数 × 1 点の実サイズの和`、マスクは `点数`。
- 階層の木は保持に `ノード数 × 128` で数える。
- 1 要求の上限が読み込み途中の予算より小さいので、待ちで詰まらない。

### 4.2. 主な責務と境界

- `IvionClient` はトークンを持つ唯一のクラスで、認証付きの要求はすべて `authorizedFetch` を通す。`SiteSession` はトークンを見ない。署名付き URL の組み立ては `SiteSession` だけが行い、URL をクラスの外へ返さない。
- `AuthFlow` は `IvionClient` に成功のトークンを渡して終わる。`authorization_token` と `exchange_token` は `AuthFlow` の外へ出さない。待ちはインスタンスごとに持ち、選択を変えても続く。
- 選択中のインスタンスはメインが持つ。`sites:list` と `auth:*` はそれを対象にし、レンダラが別のインスタンスを指せない。
- `SiteSession` は `handle` と開いたデータセットを持ち、`node-fetcher.ts` はそこから署名付き URL を受ける。`AbortController` は `SiteSession` が親を持ち、`requestId` ごとの子を `cloud:cancel` で切る。
- レンダラの状態は signal で持つ。`instance.service.ts` は `auth:changed` を唯一の入力にし、ログイン状態を自分で推測しない。`site.service.ts` は `handle` を持ち、古いサイトの応答を捨てる。
- `CloudView` は Angular を知らない。`NodeLoader`(データセットとノード名と signal から復号済みの点を返す)を受け取り、`bridge.service.ts` と `node-decoder.service.ts` をつなぐのは `site.service.ts` である。

### 4.3. なぜその構造か

方式の選択と理由は機能設計 §4.1。

| 判断 | 採らなかった案と理由 |
|---|---|
| メインの通信は専用の非永続セッション `session.fromPartition('ivion')` の `ses.fetch` | Node の `fetch` は OS の証明書ストアとプロキシの設定を見ない。`defaultSession` で通すと `NetworkGuard` に例外が要り、レンダラの守りが弱まる |
| 許可の判定を `webRequest` に置く | `fetch` の前の検査だけではリダイレクトの先を見られない。`redirect: 'error'` は機能設計 §1.4 の「リダイレクトも同じ判定」と異なる |
| GPU の写しのほかに CPU の配列を残す | `onUpload` で捨てると、コンテキストの喪失から復帰できず読み直しになる。保持の数え方を 2 倍にして受ける |
| proxy を選択が当たったときに読む | 全体を先に取ると、大きなサイトで最初の点が遅れる。選択は同期のまま、塊の到着で選び直す |

### 4.4. 定数の一覧

同時数は §4.1。

| 定数 | 値 | 置き場 |
|---|---|---|
| 見回し | 移動量 ÷ ビューの幅 × 100°、仰角 ±89.99° | `cloud-camera.ts` |
| 慣性 | 最後の移動から 100 ms 以内に離すと 750 ms で止まる | `cloud-camera.ts` |
| 右ドラッグの始めの閾値 | 3 px | `cloud-gesture.ts` |
| ホイール | deltaY ÷ 80 m × 倍率 | `cloud-camera.ts` |
| キーの移動 | 1/60 秒あたり 0.06 m × 倍率、Shift で 5 倍 | `cloud-camera.ts` |
| 移動の倍率・平行移動の奥行き | `max(1, 箱までの距離 ÷ 20 m)`・箱までの距離(箱の中は 5 m) | `cloud-camera.ts` |
| 選び直しの間隔 | カメラが動く間は 100 ms に 1 回 | `constants.ts`(`RESELECT_INTERVAL_MS`) |
| GPU へ載せる数 | 1 フレーム 20 ノード | `constants.ts`(`MAX_NODE_UPLOADS`) |
| worker の数 | 1〜4(`min(4, max(1, hardwareConcurrency − 2))`) | `node-decoder.service.ts` |
| 失敗の読み直しの間隔 | 30 秒 | `constants.ts` |
| 時間切れ | API 30 秒・データ 60 秒 | `ivion-client.ts`・`node-fetcher.ts` |
| データの再試行 | 1・3・9 秒の後の計 3 回 | `node-fetcher.ts` |
| 読む大きさの上限 | 塊と圧縮のノード 64 MiB・解凍後 256 MiB・metadata 16 MiB・API の応答 64 MiB | `shared/bridge-api.ts`・`node-fetcher.ts`・`ivion-client.ts` |
| 承認の確認 | 3 秒ごと。期限を読めなければ 10 分 | `auth-flow.ts` |
| トークン・署名付き URL の更新の時期 | 期限の 60 秒前 | `ivion-client.ts`・`site-session.ts` |
| `update_refresh_token` の再試行 | 10 分 | `ivion-client.ts` |

## 5. 主要な処理のプログラムレベル処理フロー

### 5.1. ログイン

状態遷移の正は機能設計 §2.9.2、応答の扱いは §4.2。実装上の決めごとは次のとおり。

- 承認の URL は `{instance}?mandate={encoded}&supplicant=SiteVantage`。`shell.openExternal` へ渡すのは `AuthFlow` の 1 か所だけで、URL の先頭が登録済みのインスタンスと一致することを確かめる。
- `validate` の前に 3 秒待つ。期限は `expiration`(UNIX 秒の絶対時刻)で、数値に読めない・過去の値なら開始から 10 分とする。
- `validate` の判定は表のとおりで、`reason` への写しは次のとおり。
  - 応答に拒否を表す値がある(`denied` か `rejected` が真): `denied`。ガイドの応答にこの項目は無く、ある場合にだけ効く。
  - `expired` が真、4xx、または 3 つとも偽のまま期限を過ぎた: `expired`。
  - `exchanged` が真、または交換の失敗: `failed`。
  - 通信の失敗・5xx: `confirmFailing` を真にして続ける。

### 5.2. 認証付きの要求

`authorizedFetch(request)` の順序は次のとおり。

1. アクセストークンが無い、または JWT の `exp` まで 60 秒未満なら `ensureFresh` する。`exp` を読めないトークンは期限不明として 401 に任せる。
2. 使ったトークンを控えて要求する。
3. 401 なら、現在のトークンが控えと同じなら `ensureFresh` し、違えば今のトークンで、1 回だけ再要求する。2 回目の 401 は `forbidden`。

`exp` が読めたら §4.4 の時期にタイマーを置き、要求が無くても更新する。保存の refresh token を持つインスタンスは、選択した時点で `restoring` から更新を始める。

`ensureFresh` はインスタンスごとに実行中の Promise を 1 本にまとめる。更新の結果の扱いは次のとおり。

- 400・401・403: refresh token を消して `loggedOut(refreshRejected)` にし、開いているサイトを閉じる。待っていた要求は `aborted`。
- 通信の失敗・時間切れ・429・5xx・形の合わない 200: `refresh` を `stalled` にし(`restoring` からも `loggedIn` の `stalled` へ入る)、その要求を `network`・`server`・`invalid` で返す。トークンは消さない。次の要求か `auth:retry` でやり直す。
- 更新の開始時に認証の世代を控え、ログアウトや削除で世代が変わっていたら結果を捨てる。

`update_refresh_token` はアクセストークンの更新の成功の後に試す。refresh token の JWT の `exp` と `iat` が読めれば残りが発行時の半分以下のときだけ、読めなければ毎回とする。結果の扱いは次のとおりで、どの失敗でも今の refresh token を使い続ける。

- 成功: 置き換えて保存する。保存に失敗してもメモリの値は新しいものにする。
- 拒否(400・401・403): このインスタンスでは更新できないものとして、この refresh token では二度と試さない。期限が来るとアクセストークンの更新が拒否され、ログインし直しになる。
- 通信の失敗・時間切れ・429・5xx・形の合わない 200: 10 分後と次のアクセストークンの更新の成功の後に試す。

### 5.3. 署名付き URL

`signedBase(dataset)` の順序は次のとおり。

1. キャッシュがあり `expires_at_millis` まで 60 秒以上あれば返す。
2. `storage_prefix` ごとに実行中の発行があればそれを待つ(ガイドの「並列に要求しない」)。
3. 発行し、相対なら `new URL(url, instance)` で解決し、`address-policy.ts` の検証を通してから置き、オリジンを `OriginAllowlist` へ足す。

ファイルの URL は MM の `getSignedUrl` と同じく、`pathname` の末尾へ `{site}/{prefix}/{file}` を足してクエリを保つ。

取得が 403 を返したら、そのベースをキャッシュから消して再発行し、1 回だけやり直す。これは §5.5 の再試行の回数に数えない。やり直しも 403 なら `forbidden`。

`address-policy.ts` の検証は次のとおりで、外れたら `invalid` とし、許可へ足さない。IVION の応答を信じて内部ネットワークへ要求を出さないためである。

- オリジンがインスタンスと同じなら通す(登録は利用者の判断なので、私設の IVION が相対で返す形を含む)。
- それ以外は `https:` だけを受ける。
- ホストが `localhost`・`*.localhost`・`*.local`、または IP のリテラルで次の範囲なら拒む: `0.0.0.0/8`・`10.0.0.0/8`・`100.64.0.0/10`・`127.0.0.0/8`・`169.254.0.0/16`・`172.16.0.0/12`・`192.168.0.0/16`・`::`・`::1`・`fc00::/7`・`fe80::/10`・これらへ写る `::ffff:0:0/96`。
- 名前なら `ses.resolveHost` で引き、返ったアドレスが 1 つでも同じ範囲なら拒む。引けなければ `network`。

### 5.4. サイトとデータセットの準備

`site:open` は前のサイトを閉じ、版が未取得なら `version.json` を読み(下記)、`GET datasets` を読み、`handle` と一覧を返す。

版の判定: 応答の `version` の先頭の `X.Y.Z` を数値で比べ、11.9.5 より古ければ全データセットの `streamable` を偽(`oldVersion`)にする。読めたらインスタンスごとにメモリへ持つ。通信の失敗・404・形の違いは判定を飛ばして次へ進み、知らせを出さず、次の `site:open` で読み直す。応答の項目はガイドに無く、kke での確認が要る。

`point_cloud_type` が `POTREE2` でないもの(`notPotree2`)、`reference_system_id` を持たないもの(`noReferenceSystem`)も `streamable` を偽にする。レンダラは表示の切り替えによらず、`streamable` の全データセットについて次の 2 つを行う。

`dataset:open` の順序は次のとおり。

1. 署名付き URL を得る。
2. `site_transform` を読み、12 項目がすべて有限の数値であることを確かめる。取れなければそのデータセットの失敗とし、単位行列へ退避しない。`matrix` は行優先の 12 項目で返し、`CloudView` が `Matrix4.set` へ入れる。
3. `metadata.json` を読み、`dataset-compat.ts` で適合を判定する(下記)。JSON として読めなければ `invalid`、適合しなければ `unsupported`。
4. 可視性の `metadata.json` を読む。404 なら `visibility` は null(全点を描く)で、それ以外の失敗はデータセットの失敗とする。読めたら同じく適合を判定する。
5. 両層の階層の根の塊とファイルの大きさ・ETag を読み、版を求める(§8.2.3)。根はレンダラの最初の要求へ 1 回だけ返す。

適合の条件は次のすべてとする。

- 点群: `encoding` が `BROTLI`。`attributes` が配列で、各項目の `name` が文字列、`size` が正の整数。`position`(`int32` × 3)と `rgb`(`uint16` × 3)がある。`scale` が 3 つの正の有限の数値、`offset` と `boundingBox` の `min`・`max` が 3 つの有限の数値で `min < max`。`hierarchy.firstChunkSize` が正の整数で 64 MiB まで。
- 可視性: `encoding` が `BROTLI`。`hierarchy.firstChunkSize` の条件は同じ。マスクの長さは読むときに確かめる。

階層の根は `cloud:read-hierarchy` で offset 0、size `firstChunkSize` を読む。可視性があれば同じく可視性の層の根も読み、両方を worker で解析して `node-tree.ts` に入れる。ここまでの失敗はデータセットの失敗で、行の印と再試行で `dataset:open` からやり直す。`spacing` が正でなければ根の箱の最長の辺 ÷ 128(BE と同じ)。

階層の読みの契約は MM に従う。レコードは 22 バイトで、下位 4 bit が種別(0 通常・1 葉・2 PROXY)、可視性の階層では上位 4 bit が 0 部分可視・1 全可視・2 全不可視。ガイドに揺れがあっても MM を正とする。

- `readHierarchyChunk` は塊 1 つと先頭の名前を受け、実ノードと proxy を分けて返す。PROXY のレコードは後続の塊を指すだけで点数に数えない。
- proxy の塊の先頭のレコードは同じ名前の実ノードで、木へ入れるときに proxy を置き換える。
- offset と size が `Number.MAX_SAFE_INTEGER` を超えるノードは木に残し、読むときに `invalid` にする。

### 5.5. ノードの読み込み

選択(`lod-selector.ts`):

- 重みの大きい順に取り出す。足すと上限を超えるなら打ち切る。段が 8 を超えるノードは読まず子も足さない。視錐台の外は捨てる。
- 取り出したのが未読の proxy なら点数に足さず、結果の `proxies` へ入れて次へ進む。木が広がったら選び直す。
- `FULLY_INVISIBLE` のノードは点数 0 で扱い、読まずに子の探索だけを続ける(子が可視でありうるため)。

読み込み(`CloudView` の `#pump`):

1. 選択の順に、未読み込みで読み直しの待ちでないノードと proxy を、合計 32 本まで、§4.1 の予算を予約できる間だけ出す。
2. proxy は点群の塊と、可視性があれば可視性の層の同じ名前の塊を読み、両方そろってから木へ入れる。
3. ノードは可視性の木を引く。全可視なら点群だけ、部分可視なら点群とマスクを同時に読む。可視性の木に無いノードと未知の種別は `invalid` の失敗にする(ガイドは 2 つの木が同期すると定めるので、ズレはデータの異常である)。
4. worker で復号し、`Points` を作って隠して足し、描画のたびに 20 ノードずつ見せる。

メイン(`node-fetcher.ts`):

1. `handle` と範囲を検証し、Range で取る。受けるのは 206 で、`Content-Range` の始まりと終わりが `offset` と `offset + size − 1` に一致するものだけとする。本文は流しながら数え、`size` を超えたら中断する。終わりの長さが `size` と違えば `invalid`。
   200 は本文を読まずに要求を中断して `invalid` とする(再試行しない)。全体を受信して切り出さない。要件の「サイト全体を落とさない」とメモリの予算のためである。
2. `cloud:read-node` は `brotliDecompress` を `maxOutputLength: expectedBytes` で呼び、長さが一致しなければ `invalid`。
3. 世代を照合して(§5.7)、バイト列を返して手放す。

再試行: データ(署名付き URL の先のファイル)の `network`・`server` は 1 秒・3 秒・9 秒の後の計 3 回やり直す。待ちは取り消せる。API はやり直さず、利用者の再試行に任せる。他の種別はやり直さない。

### 5.6. 座標変換と視点

全体表示と範囲の表示の箱は、一覧の `bounding_box_*` を `parseContentBox` で読んだ `DatasetOpened.contentBox` を使う(形が合わなければ `metadata.boundingBox`)。`metadata.boundingBox` は八分木のために立方体へ広げてあるので、LOD のノードの箱にだけ使う。

演算の順と精度は次のとおりで、順を入れ替えない。`a` は軸(x・y・z)。

| 段 | 式 | 精度と場所 |
|---|---|---|
| 1. 整数 | `i[a]` = Morton の復号(語の読みは MM `decodeMortonPosition`) | 符号なし 32 ビット(`>>> 0`)。worker |
| 2. データセット座標 | `d[a] = i[a] × metadata.scale[a] + metadata.offset[a]` | 倍精度。worker |
| 3. ノード基準 | `l[a] = d[a] − nodeMin[a]`。`nodeMin` は `rootBox` から `node-box.ts` で倍精度のまま求める | 倍精度で引いてから Float32 へ 1 回だけ丸める。worker |
| 4. データセットへ戻す | `T`: `Points.position = nodeMin` | 倍精度の `Matrix4`。主スレッド |
| 5. サイト座標 | `S`: `Group.matrix` に `{r11, r12, r13, tx; r21, r22, r23, ty; r31, r32, r33, tz; 0, 0, 0, 1}` を行優先で `Matrix4.set` | 倍精度。`matrixAutoUpdate` は偽 |
| 6. カメラ基準 | `MV = V × S × T` を three が倍精度で掛ける | 掛けた後に Float32 の uniform になる |
| 7. 頂点 | `projectionMatrix * modelViewMatrix * vec4(l, 1.0)` | シェーダ |

- `position` の属性自身の `scale` と `offset` は当てない(BROTLI の位置は MM・BE ともに metadata の値だけを使う)。
- `S` を頂点へ焼き込まない。BE の `modelMatrix` と `viewMatrix` を別に掛ける形は、サイト座標が原点から遠いと Float32 の行列どうしで桁が落ちるので使わない。
- ノードの箱はデータセット座標で、子の分け方は `shared/node-box.ts`。LOD はカメラの位置を `S` の逆で移して判定する。

上は +z(`ViewCameras` と同じ)。色の管理は切る(`ColorManagement.enabled = false`)。

視点は次のとおり。

- サイトの箱: 準備の済んだデータセットの metadata の範囲を `siteBox` で移した和。表示の切り替えでは変えない。失敗したデータセットは含めない。
- 準備の済んだとは、`dataset:open` と階層の根の読み込みの成功である。遅いデータセットや失敗したデータセットを待たない。
- 初期視点(`site-fit.ts`): 最初に準備できたデータセットの時点で箱の中心を向き、仰角 −45°、外接球が縦横の画角の狭いほうに収まる距離へすぐ移し、LOD の選択を始める。
- 後からデータセットが準備できたら箱を広げる。利用者が視点を動かしていなければ視点を当て直し、動かしていれば動かさない。「全体を表示」は今の箱へ当てる。
- 遠平面はカメラから箱の最も遠い点までの距離の 1.01 倍(下限 1.1 m)で、カメラか箱が変わるたびに合わせる。近平面は 0.1 m。

### 5.7. キャンセルと失敗の扱い

- 世代: 照合する段と破棄の範囲は機能設計 §4.7。サイトの世代は `handle` で使い回さない。データセットの世代はレンダラの札で、メインでは `handle` を照合し、データセットを消すときは `cloud:cancel` で切る。`dataset:open` の応答と階層の塊(木へ入れる前)も同じく照合する。
- 読み込みの取り消し: 選択から外れたら `AbortController.abort()` → `bridge.service.ts` が `cloud:cancel` → メインの fetch を切る。解凍はキャンセルできないので結果を捨てる。worker の復号は次の列へ渡る前に確かめる。
- サイトの切り替え: `site:open` が前の `SiteSession` を閉じて親の `AbortController` を切る。レンダラは `CloudView.reset()` のあと新しい `handle` で始める。古い `handle` の要求は `aborted`。
- ノードと塊の失敗: `#failedNodes` へ時刻と一緒に入れ、読めた点は残す。BE の `#fail` のようにデータセットごと捨てない(REQ-21)。30 秒は選ばれても読み直さない。子は選択の対象のままである。状態行の再試行でこの表を空にして選び直す。成功すれば件数から消える。
- GPU のメモリ不足: 振る舞いは機能設計 §2.5.2。契機は `webglcontextlost` で、復帰を待って描き直す。

### 5.8. ログ

- `safe-log.ts` の引数は固定の事象名と `kind`・`status`・データセット ID だけで、文字列の URL やエラーのオブジェクトを受ける形にしない。
- `src/main` の `console` の直接呼び出しは `safe-log.ts` だけに限る。
- `ses.fetch` の例外のメッセージには URL が含まれうるので、`kind` へ分類したら捨てる。

### 5.9. 接続先の検証と通信先の判定

`normalizeInstanceUrl(input)` の規則は機能設計 §2.4.1。形の誤りは `invalidUrl`、`https:` でなければ `notHttps`(§3.4 の例外を除く)。

`OriginAllowlist` は通信専用セッションの `webRequest.onBeforeRequest` で判定し、登録済みインスタンスのオリジンと、開いているサイトの署名付き URL のオリジンだけを通す。この受け手はリダイレクトの先にも呼ばれる。

- インスタンスのオリジンは `instances:add`・起動時の読み込みで足し、`instances:remove` で消す。署名付き URL のオリジンは §5.3・§2.3 に従う。
- `onBeforeSendHeaders` で、インスタンスのオリジン以外への `X-Authorization` を外す。リダイレクトでトークンが CDN へ渡らないためである。

証明書の検証を無効にする設定(`setCertificateVerifyProc`・`ignore-certificate-errors`・`certificate-error` での許可)を入れない。

ウィンドウの `backgroundColor`(機能設計 §2.11)はメインの定数に持つ。

## 6. 対応関係

単体試験のケースは単体試験仕様の各パーツの `design_ref` から引く。

| 機能設計 § | 実装対象 |
|---|---|
| §1.3 | `shared/bridge-api.ts`・`shared/result.ts`・`ipc.ts`・`preload.ts` |
| §1.4(署名付き URL の先) | `address-policy.ts` |
| §1.4 | `window.ts`・`app-protocol.ts`・`network-guard.ts`・`safe-log.ts`・`test-hooks.ts` |
| §1.5 | `scripts/build.ts`・`scripts/package-win.ts`・`scripts/package/` |
| §2.2・§2.3・§2.7 | `app-shell.ts`・`splitter.ts`・`top-bar.ts` |
| §2.4.1・§2.8 | `instance-store.ts`・`normalizeInstanceUrl`・`instance-panel.ts`・`instance-add-dialog.ts`・`confirm-dialog.ts` |
| §2.4.2・§2.9.2・§4.2 | `auth-flow.ts`・`login-section.ts`・`instance.service.ts` |
| §2.4.3・§2.4.4・§2.9.3 | `site.service.ts`・`site-list.ts`・`dataset-list.ts` |
| §2.5.1 | `cloud-camera.ts`・`cloud-navigator.ts`・`cloud-gesture.ts`・`site-fit.ts` |
| §2.5・§2.5.2 | `viewport.ts`・`status-line.ts`・`view-engine.ts`・`cloud-material.ts`・`site-view-controller.ts`・`point-size.ts` |
| §2.6 | `settings-panel.ts`・`site-info.ts` |
| §2.10 | `shared/result.ts`・`notice.service.ts`・`notice-bar.ts` |
| §2.11 | `i18n.service.ts`・`theme.service.ts` |
| §3.2・§3.4・§4.3 | `ivion-client.ts` |
| §3.3 | `settings-store.ts`・`token-store.ts`・`json-file.ts`・`settings.service.ts` |
| §4.4 | `site-session.ts`・`dataset-compat.ts`・`site.service.ts`・`site-fit.ts` |
| §4.5 | `node-fetcher.ts`・`potree-hierarchy.ts`・`node-tree.ts`・`node-decode.ts`・`node-decoder.service.ts` |
| §4.6 | `lod-selector.ts`・`node-cache.ts`・`load-budget.ts`・`cloud-view.ts` |
| §9 | §10.10 |
| §11 | §12.10 |
| キャッシュと PIN | §8.8 |

## 7. 既知の制約

### 7.1. mandate の拒否の検知

機能設計 §6 のとおり。

### 7.2. 無い可視性のファイルの応答

可視性の `metadata.json` が無いことは 404 でだけ判定する。無いオブジェクトへの署名付き URL の応答が配信元の設定で 403 になる環境では、可視性を持たないデータセットが「権限が無い」の失敗になり、描かれない。非表示の点を誤って描くより安全な側に倒している。

### 7.3. 点の大きさ

点の大きさは固定 px で(機能設計 §2.5.2)、距離で変わらない。近づくと点の間が空いて見える。

### 7.4. 署名付き URL の先の検証

私設ネットワークの CDN を使う環境では、インスタンスと別のオリジンの署名付き URL が拒まれて読めない。`ses.resolveHost` の結果と実際の接続のアドレスは別の解決なので、DNS を切り替える攻撃を完全には防げず、プロキシ経由では手元の解決が実際の接続先と異なりうる。
