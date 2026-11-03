---
feature: site-vantage
title: SiteVantage — IVION のサイトの点群表示
updated: 2026-11-03
---

# 総合試験仕様書 — SiteVantage — IVION のサイトの点群表示

> V字の最上段(要件)に対応する試験。受入シナリオ + 非機能(性能・セキュリティ)を検証する。対象: [`requirements.md`](requirements.md)。実施は Electron のアプリを、偽 IVION と実 IVION(kke)に当てる。キャッシュの分(ST-200 以降・ST-P200 以降・ST-S200 以降)の前提は §2.10・§2.11。

## 1. テストケース

ケースの正は [`test-system.yml`](test-system.yml) と、その `meta.parts` のパーツ(このファイルには書かない)。

- 受入シナリオ(`category: acceptance`)・性能(`performance`)・セキュリティ(`security`)を YAML で管理する
- 人間が観点を足すときは YAML に `id / title / origin: human / status: draft` の数行を追記するだけでよい
- 全 REQ・AC・非機能要件がいずれかのケースの `req_ref` でカバーされること
- 実行結果は `test-system-results.yml`(実行者が書く)。閲覧用 XLSX: `python3 <プラグイン>/scripts/export_tests.py docs/features/site-vantage -o tests.xlsx`

## 2. 前提環境

### 2.1. 実施環境

各ケースの `precondition` の先頭に、次のどれで行うかを書く。

| 名前 | 場所 | 接続先 | 判定できるもの | 判定できないもの |
|---|---|---|---|---|
| 環境 F | devcontainer(WebGL はソフトウェア描画) | 偽 IVION(§2.3) | 振る舞い、通信の内容、秘密の扱い | 速さ、操作感 |
| 環境 K | devcontainer(WebGL はソフトウェア描画) | 実 IVION の kke(`https://kke.navvis-enterprise.com/iv`)のサイト RVCテスト２ | 実 API・実データとの組み合わせ | 速さ、操作感 |
| 環境 W | GPU のある Windows x64 の実機(利用者が行う) | ケースが指定する | 速さ、操作感、パッケージ、暗号化あり | |

- 環境 W では、起動した後にレンダラで WebGL の `UNMASKED_RENDERER_WEBGL` を読んで結果に残す。SwiftShader などソフトウェア描画なら性能のケースを無効にして起こし直す。
- 環境 W は、実行者がケースの `steps`・`expected`(`target`)を手順書として渡し、利用者から数値・判断・スクリーンショットを受け取って結果ファイルに書く。

### 2.2. アプリの起こし方

- 環境 F・K: `site-vantage/` で `node scripts/build.ts --production --test-hooks` でビルドし、`xvfb-run` の下で Playwright の Electron ドライバで起こす。操作は画面の座標への入力で行い、部品の関数を呼んで代えない。
- 環境変数は詳細設計 §3.4 の `SITE_VANTAGE_TEST_HOOKS=1`・`SITE_VANTAGE_TEST_USER_DATA=<作業フォルダ>/userData` を常に付ける。偽 IVION を接続先にするケースは `SITE_VANTAGE_TEST_ALLOW_LOOPBACK_HTTP=1` も付ける。
- 環境 W で差し込み口を使うケースは、同じビルドを Windows で起こす。パッケージのケースは差し込み口を使わない。
- 「起こし直す」は、同じ `userData` のままアプリを閉じて起こすことを指す。
- 「トークンを入れる」は、差し込み口の `setTokens`(詳細設計 §3.4)を Playwright の `electronApp.evaluate` の引数で呼ぶことを指す。トークンを環境変数・コマンドライン引数・Playwright の trace・結果ファイルに残さない。
- 画面の状態は表示された文字(タイトル・一覧・状態行・知らせ)で読み、3D 表示はスクリーンショットの画素で読む。
- 「用意 A」は、作業フォルダを作り、偽 IVION を起こして、トークンを入れ、そのインスタンスを選ぶことを指す。

暗号化ありのケースは、`settings:get` の暗号化の可否が真の環境で行う(環境 W、または鍵の保管を動かした Linux)。偽なら blocked とする。

### 2.3. 偽 IVION

機能設計 §3.2 の口を応答する試験用の HTTP サーバで、`127.0.0.1` で待ち受ける。製品のコードを読み込まず、試験側に置く。

- 署名付き URL は既定で自分と同じオリジンを返す。点群のファイルは §2.4 のデータから作り、Range に 206 で応じる。
- 制御の口(試験だけが呼ぶ)で次を変えられる: 承認・拒否の応答、応答の遅延、指定した口・ファイル・ノードへの指定の状態の応答や接続の切断、トークンと署名付き URL の期限、`version.json` の版。
- 要求の記録: 時刻・メソッド・パス・Range・認証のヘッダの有無・応答の状態・送ったバイト数を全件残す。「記録」はこれを指す。
- 受信本文: 要求の本文を試験のプロセスのメモリにだけ持ち、制御の口で検索する。ファイルと結果に残さない。
- トークン(JWT の形)・refresh token・mandate のトークン・署名付き URL の署名に、毎回の起動で変わる目印 `STSECRET<乱数>` を含める。目印の値は試験側だけが持つ。

`https` のケース(ST-S8)は同じサーバを自己署名の証明書で起こす。別のインスタンスが要るケースはポートを変えて 2 本起こす。

### 2.4. 偽 IVION のデータ

色はデータセットごとに固定し、画素の色でどのデータセットの点かを読む。

| サイト | データセット | 内容 |
|---|---|---|
| S-A | D1(赤)・D2(緑)・D3(青) | 互いに離れた位置の直方体の点群。各 300 万点、proxy を含む 4 段以上の階層。可視性なし |
| S-B | D4(黄) | S-A と別の位置の点群。100 万点 |
| S-C | D5(橙)・D6(水色) | 同じ格子模様の平面を、原点から 1,000 km 離れた位置で重なるよう、異なる回転と平行移動の `site_transform` で置く |
| S-V | V1・V2・V3 | V1 は可視性なし(metadata が 404)。V2 は全ノードが全可視。V3 は部分可視のノード(隠す点だけ赤紫)、全不可視のノード(全点赤紫)と、その下の可視の子を持つ |
| S-X | X1〜X6 | X1 は `POTREE2` でない、X2 は `reference_system_id` なし、X3 は Brotli でない、X4 は `rgb` なし、X5 は `position` なし、X6 は適合 |
| S-L | L1 | 2 億点。視点を動かす先がいくらでもある広さ。ノードは決まった内容を要求の時点で作る |

サイト名は S-A など。絞り込みの試験は ST-20 が `precondition` で名前を指定する。

### 2.5. 実 IVION の扱い

- IVION のデータは読むだけとする。サイト・データセット・POI・設定を変えない。
- 環境 K で入れるのは試験用アカウント `user1/ops`(Viewer。パスワードの置き場は `docs/testing/test-environments.json` の `passwordEnv`)のアクセストークンとする。試験用アカウントのセッションは IVION の refresh token を持たないので、refresh token は入れない。ファイルへ保存しない(`persist` を付けない)。
- 実 IVION の承認画面の操作は Allow と Change user だけで、拒否の操作は無い。Allow の完了には、IVION が refresh token を発行するアカウントが要り、試験用の admin/ops などでは完了できない。
- 承認を要するケース(ST-2・ST-4・ST-5)は、そのアカウントを持つ利用者が手作業で行う。そのアカウントが無ければ blocked とする。

#### 2.5.1. 制約で実施できないときの判定

- 制約による未実施を合格扱いしない。blocked は未判定であり、受入の根拠に数えない。
- ST-2・ST-4・ST-5 が blocked の間は、AC-4・AC-7・AC-38 の実 IVION 側を受入済みにしない。
- 偽 IVION の結果(ST-10・ST-14 など)は代替の証拠として記録するだけで、実 IVION 側の合格に置き換えない。
- AC-6 の判定は次のように分ける。拒否の応答の区別は偽応答で確かめる範囲(ST-13)とする。実 IVION は拒否の操作を持たないので、期限切れだけを確かめる範囲とする(ST-2)。

### 2.6. 後片付けの共通事項

- 各ケースは作業フォルダ `temp/site-vantage-st/<ケース ID>/` を作り、`userData` とスクリーンショットを置く。消してよいのはこのフォルダだけで、`cleanup` は「作業フォルダを消す」と書く。
- 環境 W の作業フォルダの削除は利用者に依頼する。

### 2.7. 試験の口

詳細設計 §3.4 の差し込み口と同じ条件でだけ有効な、読み取り専用の口を使う。どれもトークンと署名付き URL の値を返さない。

| 口 | 返すもの | 使うケース |
|---|---|---|
| `memoryBudget()` | `inFlightBytes`(機能設計 §4.6.2 の読み込み途中の予約の合計)、`retainedBytes`(同じく保持)、`mainQueuedBytes`(メインの `size` + `expectedBytes` の合計)、`evictedNodes`、`deferredRequests`(予約できずに待った数)、`completedRequests`、`decompressedCount` | ST-P3〜ST-P5 |
| `tokenStats(url)` | そのインスタンスの更新の回数と、アクセストークンの期限の時刻 | ST-4 |
| `ipcLog()` | 全チャネルの向き・引数・応答(バイト列を含む)。メモリにだけ持つ | ST-3・ST-S1・ST-S2・ST-S5 |
| `secretProbe(text)` | メインが発行を受けたアクセストークン・refresh token・署名付き URL の全体とクエリそれぞれについて、渡した文字列やバイト列の中の一致の件数と、発行の件数 | ST-S2 |
| `allowlist()` | 通信専用セッションの許可のオリジンの一覧 | ST-S7・ST-S11 |
| `cacheStats()` | キャッシュの種類ごとのヒット・取得・書き込み・追い出し・壊れた記録の数と使用量(詳細設計 §8.4.3) | ST-200〜ST-255・ST-P200〜ST-P203・ST-S203・ST-S204 |

### 2.8. 性能の測定条件

- 回線: 測定の前に kke までの往復時間と下りの速さを測って残す。往復 100 ms 以下、下り 100 Mbps 以上を外れた回は無効とし、測り直す。
- GPU: `UNMASKED_RENDERER_WEBGL` を残す。ソフトウェア描画なら無効とする(§2.1)。
- 画面: ウィンドウ 1600 × 1000、表示の倍率 100%、パネルは既定の幅、電源に接続し、他の重い処理を止める。
- キャッシュ: 回ごとにアプリを閉じ、新しい `userData` で起こす(キャッシュは `userData` の下にあるので、毎回キャッシュなしになる)。2 回目の表示を測るケース(ST-P200)は、ケースの手順で同じ `userData` を使う。
- 反復: 5 回行う。最初の回も捨てない。合否は 5 回すべてで判定する。
- 描画フレーム: CDP の `Tracing`(カテゴリ `devtools.timeline`・`viz`・`disabled-by-default-devtools.screenshot`)で取り、`DrawFrame` の数と間隔で読む。`requestAnimationFrame` の回数を描画フレームとして使わない。
- 同時進行: `memoryBudget()` の時系列で、測定の区間に読み込みと解凍が進んでいたことを確かめる。

### 2.9. プロセス間の口の境界

ST-S9 の入力と期待。拒否の種別は詳細設計 §3.3 に従う。

| 口 | 呼出元・入力 | 期待 |
|---|---|---|
| 全部 | アプリのウィンドウの主フレーム以外(試験が同じ preload で開いた別ウィンドウ) | 処理せずに拒む |
| 全部 | アプリの画面に足した `iframe` | `window.siteVantage` が無い、または処理せずに拒む |
| 全部 | 型の違う引数(文字列の数値、`null`、余分な項目のあるオブジェクト) | `invalidArgument` |
| `settings:update` | 範囲外の点の上限・点の大きさ・パネルの幅、`instances` の項目 | 拒み、設定と一覧が変わらない |
| `instances:add` | 2,049 字の URL、201 字の表示名 | 拒む |
| `instances:remove`・`instances:select` | 一覧に無い ID | 拒む |
| `auth:reopen` | 承認待ちでない状態 | `invalidArgument`。URL が控えに増えない |
| `auth:start` | ログイン済みの状態 | `invalidArgument`。URL が控えに増えない |
| `site:open` | 別インスタンス B のサイト ID、一覧に無い ID | 拒む。B へ要求が出ない |
| `dataset:open` | 古い取り回し番号 | `aborted` |
| `dataset:open` | 開いたサイトに無いデータセット(B のもの)、表示できないデータセット | 拒む |
| `cloud:read-hierarchy`・`cloud:read-node` | 古い取り回し番号 | `aborted`。要求が出ない |
| 同上 | 開いていないデータセット、未知の `layer` | 拒む |
| 同上 | 負の `offset`、`Number.MAX_SAFE_INTEGER` を超える `offset`、0 の `size`、64 MiB を超える `size` | 拒む |
| `cloud:read-node` | 256 MiB を超える `expectedBytes` | 拒む |
| `cloud:read-node` | ファイルの範囲の外の `offset` | 応答が不正の失敗。点を描かない |
| 同上 | 未完了と同じ要求 ID | 拒む |
| `cloud:cancel` | 1,025 件の列 | 拒む |

### 2.10. キャッシュの試験の前提

ST-200〜ST-255・ST-P200〜ST-P203・ST-S200〜ST-S205 に共通の定義。キャッシュの振る舞いの正は機能設計 §7、保存の形は詳細設計 §8.2。

#### 2.10.1. 偽 IVION に足すデータと制御の口

| サイト | 足すもの |
|---|---|
| S-A | 各データセットのグリッドマップ画像(`maps/map.2cm.png`)、`site_model`、パノラマ写真 6 枚(D1〜D3 に 2 枚ずつ)、POI 4 件・POI の種類 2・分類 1 とアイコン 2(インスタンスと同じオリジン)。足す用のデータセット D7(紫、適合、50 万点。既定では一覧に無い) |
| S-B | D4 のグリッドマップ画像、パノラマ写真 2 枚。POI なし |
| S-C・S-V・S-X | パノラマ写真 1 枚ずつ |

- 制御の口(§2.3 に足す): インスタンスの API と、署名付き URL の先(CDN)を別々に「接続できない」(接続の拒否)にする。データセットの版を変える(点を白にし、`metadata.json`・根の塊・ETag が変わる)。深いノードの中身だけを変える(最も深い段の 1 ノードの点を白にし、根の塊と `metadata.json` は変えず `octree.bin` の ETag と大きさが変わる)。データセットの一覧への追加と削除。`.nvr` の追加・差し替え・削除と大きさの設定。グリッドマップ画像・`site_model`・POI の 3 つの応答・アイコン・サイトの説明の差し替え。ETag を返さない。HEAD を 405 にする。
- データセットの色の入れ替え: 2 本目の偽 IVION の S-A を、同じサイト ID・データセット ID のまま D1 を青・D3 を赤にして起こせる(ST-202)。
- 記録(§2.3)に HEAD の要求と、接続できない設定で届かなかった要求(`dropped` の印つき)も残す。試験側はデータセットの全ノードの範囲の一覧を出せる。

#### 2.10.2. 単位 G と較正

上限・推奨値・追い出しは、差し込み口 `SITE_VANTAGE_TEST_CACHE_GB_BYTES`(詳細設計 §8.4.3。1 GB を何バイトとして数えるか)で小さなデータに縮めて判定する。その値を G と書き、「2.5G」は G の 2.5 倍のバイト数を指す。

- 較正: 実行の初めに一度、作業フォルダ `temp/site-vantage-st/calib/` で差し込み口を付けずに S-A を POI なしで PIN し、`cache:get` の S-A の `estimateBytes` の `cloud` を Ec とする。G = Ec ÷ 2.5 の切り上げとする。
- 続けて偽 IVION の `.nvr` の大きさを、S-A の 6 枚の合計が 0.6G〜0.9G、S-A と S-B の 8 枚の合計が 1.1G〜1.4G になるよう決め、S-A と S-B をもう一度 PIN して確かめる。S-B の点群の側が 0.5G 以下であることも確かめる。外れたら較正をやり直す。
- G・Ec と両方の合計を結果の `meta.last_run` に残し、較正の作業フォルダを消す。
- 「用意 C」は、用意 A(§2.2)に `SITE_VANTAGE_TEST_CACHE_GB_BYTES=G` を付けて起こすことを指す。

#### 2.10.3. 操作と読むもの

- 「PIN する」: サイトを開いて読み込み中が消えるまで待ち、(指定があれば「POI を含める」を付けて)「このサイトを PIN」を押し、行が完了になるまで待つ。
- 「オフラインにする」: 偽 IVION のインスタンスの API と CDN を接続できないにし、サイトの再読み込みを押す。「戻す」はその設定を解くこと。
- 「ログインなしで起こす」: 同じ `userData` のまま、トークンを入れずに起こし直す。
- 「確認の要求」: データセットを開くたびの版と権限の確かめ(署名付き URL の発行、`metadata.json`、`hierarchy.bin` の根の塊、HEAD)。点データの受信に数えない。
- `cache:get` の `CacheView`(詳細設計 §8.4.1)は、レンダラの `window.siteVantage` から読むだけにする。
- `<userData>/cache/` の `index.json`・`pins.json`(詳細設計 §8.2.2)は読むだけにする。索引の書き込みはまとめて遅れるので、6 秒待つかアプリを閉じてから読む。キーの文字列でインスタンス・サイト・データセットを見分ける。
- 「書けない状態」: `chmod -R a-w <userData>/cache/<側>/objects`。戻すときは `u+w`。
- 「見た目の比較」: 全体を収める操作の後に撮った 2 枚で、データセットの色ごとの画素の数の差が ±3%、色ごとの外接矩形の端の差が 4 px 以内であれば許容とする。実データ(環境 K)では、RGB のいずれかの差が 32 を超える画素が全体の 5% 以下であれば許容とする。

#### 2.10.4. 環境 K の守り

- 接続先は試験環境 `dev-site-vantage`(`docs/testing/test-environments.json`。kke の RVCテスト２、読み取りだけ)とする。
- §2.5 に加え、アプリでの操作を表示・PIN・差分の確認・解除・起こし直しに限る。ログアウトは押さない(ログインの無い状態は、トークンを入れずに起こし直して作る)。
- 試験側から IVION へ送るのは GET だけとする。アプリの署名付き URL の発行は表示と同じ読みの要求で、IVION のデータを変えない。
- 差分ありの判定には IVION のデータを変える必要があるので、環境 K では差分なしの確認だけを行う。

### 2.11. キャッシュの口の境界

ST-S205 の入力と期待。拒否の種別は詳細設計 §8.4.1・§8.4.2・§8.10.4 に従う。§2.9 の「全部」の 3 行はキャッシュの口にも当てる。

| 口 | 入力 | 期待 |
|---|---|---|
| `cache:clear` | 未知の側(`all`・`../cloud`)、パスの文字列、`null` | `invalidArgument`。記録が消えない |
| `cache:pin` | 古い取り回し番号、開いていない取り回し番号、文字列の `includePois`、余分な項目(`path`・`dir`)つき | `invalidArgument`。PIN が増えない |
| `cache:pin` | S-A の 2 回目 | `invalidArgument` |
| `cache:resume`・`cache:check`・`cache:cancel-pin`・`cache:unpin` | 一覧に無い ID、`../../pins.json`、絶対パス、65,536 字の文字列、オブジェクト | 拒む |
| `cache:resume` | 完了の PIN の ID | `invalidArgument` |
| `settings:update` | `cacheLimits` の選択肢に無い値(3、−1、`'10'`、`1e12`、`NaN`)、余分な項目 | `invalidArgument`。設定が変わらない |
| `settings:update` | その側の PIN の合計より小さい選択肢 | `cacheTooSmall` とその合計。設定が変わらない |
| `cache:pin`・`cache:check` | A をオフライン(接続できない)にした後 | `offline` |
| `cache:resume`・`cache:check` | B からログアウトした後の B の PIN の ID(表の最後に試す) | `forbidden`。B へ要求が出ない |

## 3. 方針

- mandate の承認の流れは、応答を作り分ける必要があるものを環境 F で判定し(ST-10〜ST-13)、実 IVION の承認画面と SSO は利用者の手作業の ST-2 で判定する(§2.5.1)。
- 通信の失敗・秘密の扱い・Range・可視性の異常は実 IVION で作れないので環境 F で判定し、実データとの組み合わせを環境 K(ST-1・ST-3・ST-S2・ST-S11)で判定する。
- 既存データを変えられないので、IVION で非表示にした点の判定は S-V(ST-30)で行い、実データは該当があるときの確認にとどめる(ST-3)。
- 性能の数値は環境 W だけで判定する(要件 §6.3)。メモリの上限は描画の速さに依らないので環境 F でも判定できる。
- 操作感は利用者が環境 W で判定し(ST-6)、mmview2 との見た目の比較は許容差で判定する(ST-36)。
- キャッシュ・PIN・差分・オフラインの振る舞いは、IVION のデータと接続を変える必要があるので環境 F で判定する。実データとの組み合わせ(PIN の取得、差分なし、ログインなしでの表示、キャッシュに秘密が書かれないこと)は環境 K で確かめる(ST-239・ST-240・ST-S201)。
- 上限・推奨値・追い出しは単位 G(§2.10.2)で縮めて判定し、選択肢と既定の GB の表示は縮めずに判定する(ST-205)。
- キャッシュの効き目と、取得・差分の確認・追い出しの間の応答は環境 W で判定する(ST-P200〜ST-P202)。上限の守りは速さに依らないので環境 F で判定する(ST-P203)。

## 4. 最新の実施状況

結果の正は [`test-system-results.yml`](test-system-results.yml)(ケースごとの結果と `meta.last_run`)。ここには要約だけを書く(3 行以内。実施のたびに上書き)。

- 未実施

レビュー記録・実施記録の本体はこのファイルに置かない(規約 writing-conventions.md §6)。
