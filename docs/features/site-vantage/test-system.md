---
feature: site-vantage
title: SiteVantage — IVION のサイトの点群表示
updated: 2026-11-03
---

# 総合試験仕様書 — SiteVantage — IVION のサイトの点群表示

> V字の最上段(要件)に対応する試験。受入シナリオ + 非機能(性能・セキュリティ)を検証する。対象: [`requirements.md`](requirements.md)。実施は Electron のアプリを、偽 IVION と実 IVION(kke)に当てる。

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
| 環境 K | devcontainer(WebGL はソフトウェア描画) | 実 IVION の kke(`https://kke.navvis-enterprise.com/iv`)のサイト RVCテスト２。アカウントは §2.5 | 実 API・実データとの組み合わせ | 速さ、操作感 |
| 環境 W | GPU のある Windows x64 の実機(利用者が行う) | ケースが指定する | 速さ、操作感、パッケージ、暗号化あり | |

- 環境 W では、起動した後にレンダラで WebGL の `UNMASKED_RENDERER_WEBGL` を読んで結果に残す。SwiftShader などソフトウェア描画なら性能のケースを無効にして起こし直す。
- 環境 W は、実行者がケースの `steps`・`expected`(`target`)を手順書として渡し、利用者から数値・判断・スクリーンショットを受け取って結果ファイルに書く。

### 2.2. アプリの起こし方

- 環境 F・K: `site-vantage/` で `node scripts/build.ts --production --test-hooks` でビルドし、`xvfb-run` の下で Playwright の Electron ドライバで起こす。操作は画面の座標への入力で行い、部品の関数を呼んで代えない。
- 環境変数は詳細設計 §3.4 の `SITE_VANTAGE_TEST_HOOKS=1`・`SITE_VANTAGE_TEST_USER_DATA=<作業フォルダ>/userData` を常に付ける。偽 IVION を接続先にするケースは `SITE_VANTAGE_TEST_ALLOW_LOOPBACK_HTTP=1` も付ける。
- 環境 W で差し込み口を使うケースは、同じビルドを Windows で起こす。パッケージのケースは差し込み口を使わない。
- 「起こし直す」は、同じ `userData` のままアプリを閉じて起こすことを指す。
- 「トークンを入れる」は、偽 IVION が発行したトークンを差し込み口の `setTokens`(詳細設計 §3.4)へ Playwright の `electronApp.evaluate` の引数で渡すことを指す。偽 IVION だけで使う。トークンを環境変数・コマンドライン引数・Playwright の trace・結果ファイルに残さない。
- 「承認でログインする」は、実 IVION で承認画面を通してログインすることを指す(§2.5)。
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

色はデータセットごとに固定し、画素の色でどのデータセットの点かを読む。色は、クロップの箱の辺と取っ手の色(機能設計 §9.5)と各チャネル ±2 で重ならない値にする。S-A の D1〜D3 は、D1 を正面に見たときに D2・D3 が視錐台に入らない配置にする(ST-400 など)。

| サイト | データセット | 内容 |
|---|---|---|
| S-A | D1(赤)・D2(緑)・D3(青) | 互いに離れた位置の直方体の点群。各 300 万点、proxy を含む 4 段以上の階層。可視性なし |
| S-B | D4(黄) | S-A と別の位置の点群。100 万点 |
| S-C | D5(橙)・D6(水色) | 同じ格子模様の平面を、原点から 1,000 km 離れた位置で重なるよう、異なる回転と平行移動の `site_transform` で置く |
| S-V | V1・V2・V3 | V1 は可視性なし(metadata が 404)。V2 は全ノードが全可視。V3 は部分可視のノード(隠す点だけ赤紫)、全不可視のノード(全点赤紫)と、その下の可視の子を持つ |
| S-X | X1〜X6 | X1 は `POTREE2` でない、X2 は `reference_system_id` なし、X3 は Brotli でない、X4 は `rgb` なし、X5 は `position` なし、X6 は適合 |
| S-L | L1 | 2 億点。視点を動かす先がいくらでもある広さ。ノードは決まった内容を要求の時点で作る |
| S-K | K1 | クロップの内外を点ごとに判定する目印。サイト座標の x・y が 0〜16 m、z が 0〜4 m に、2 m 間隔で 9 × 9 × 3 = 243 個の目印を置く。目印は中心がその格子点で一辺 0.2 m の立方体に 1,000 点を詰めたもの。色は目印ごとに異なり、各チャネルを 32 の倍数にし、クロップの箱の辺と取っ手の色と各チャネル ±8 で重ならない値にする。`site_transform` は単位行列、可視性なし |

どのデータセットも、データセット一覧の `bounding_box_min`・`bounding_box_max` は点を置いた範囲とする。サイトの箱はこの箱をサイトへの変換で移した和で決まる(機能設計 §2.5.1)。「データの箱」はこの箱を指す。

#### 2.4.1. 目印の判定(S-K)

クロップの箱の内外は、S-K で次のように判定する。

- 試験側が `crop()` の `box` から、各目印の立方体が箱の内側にあるか外側にあるかを求める。立方体が箱の面をまたぐ目印は判定から外す。
- 3D 表示を撮り、色が各チャネル ±4 で一致する画素が 4 画素以上ある目印を「見えている」とする。
- クロップを切った同じ視点の画像で見えていない目印(隠れた目印)は判定から外し、件数を結果に残す。
- 判定: 内側の目印がすべて見えていて、外側の目印が 1 つも見えていないこと。

サイト名は S-A など。絞り込みの試験は ST-20 が `precondition` で名前を指定する。

### 2.5. 実 IVION の扱い

- IVION のデータは読むだけとする。サイト・データセット・POI・設定を変えない。
- 接続先・サイト・アカウントは [docs/testing/test-environments.json](../../testing/test-environments.json) の環境 `dev-site-vantage`(アカウント `umeda_test`)を正とし、`test-environments.local.json` があればキー単位で上書きする。`umeda_test` は IVION 自身のアカウントで、承認画面の Allow が通り、IVION が refresh token を発行する。
- 環境 K の「承認でログインする」は `site-vantage/e2e/support/kke.ts` の `loginKke` で行う。接続先に追加して「ブラウザでログイン」を押し、差し込み口の `takeOpenedUrls` で取った承認画面の URL を Playwright の Chromium で開いて `umeda_test` で IVION に入り、Allow を押して、サイトの一覧が出るまで待つ。試験側はトークンを扱わない。
- パスワードは `passwordEnv` が指す環境変数からだけ読み、出力・保存しない。環境変数が無いときは環境 K のケースを blocked とする。
- 実 IVION の承認画面の操作は Allow と Change user だけで、拒否の操作は無い。
- ST-2・ST-4・ST-5 は既定のブラウザでの承認・SSO・パッケージを見るので、環境 W で利用者が手作業で行う。Allow が通るアカウント(`umeda_test` など)が無ければ blocked とする。

#### 2.5.1. 制約で実施できないときの判定

- 制約による未実施を合格扱いしない。blocked は未判定であり、受入の根拠に数えない。
- ST-2・ST-4・ST-5 が blocked の間は、AC-4・AC-7・AC-38 の実 IVION 側を受入済みにしない。
- 偽 IVION の結果(ST-10・ST-14 など)は代替の証拠として記録するだけで、実 IVION 側の合格に置き換えない。
- AC-6 の判定は次のように分ける。拒否の応答の区別は偽応答で確かめる範囲(ST-13)とする。実 IVION は拒否の操作を持たないので、期限切れだけを確かめる範囲とする(ST-2)。

### 2.6. 後片付けの共通事項

- 各ケースは作業フォルダ `temp/site-vantage-st/<ケース ID>/` を作り、`userData` とスクリーンショットを置く。消してよいのはこのフォルダだけで、`cleanup` は「作業フォルダを消す」と書く。
- 環境 W の作業フォルダの削除は利用者に依頼する。

### 2.7. 試験の口

詳細設計 §3.4 の差し込み口と同じ条件でだけ有効な、読み取り専用の口を使う。どれもトークンと署名付き URL の値を返さない。プロセス間の口への漏れは、`ipcLog()` の `[secret:` の印か `secretProbe()` の一致で見る(`ipcLog()` は値を伏せてあるので、値そのものを検索しても見つからない)。

| 口 | 返すもの | 使うケース |
|---|---|---|
| `memoryBudget()` | レンダラの `inFlightBytes`(機能設計 §4.6.2 の読み込み途中の予約の合計)・`retainedBytes`(同じく保持。載せたノードと階層の木)・`evictedNodes`(保持の予算と点の上限で捨てたノードの累計)・`deferredRequests`(予約できずに要求を出さずに待った回数の累計)と、メインの `mainQueuedBytes`(`size` + `expectedBytes` の合計)・`completedRequests`(メインが応答を返し終えた `cloud:read-hierarchy`・`cloud:read-node` の累計。メインで数える)・`decompressedCount`(メインが解凍した数の累計)。3D 表示の前はレンダラの 4 項目が null | ST-P3〜ST-P5 |
| `tokenStats(url)` | そのインスタンスの更新の回数と、アクセストークンの期限の時刻 | ST-4 |
| `ipcLog()` | 全チャネルの向き・引数・応答。控える時点でメインが受け取った秘密を `[secret:<種類>]` へ伏せ、バイト列は持たずに長さと中に見つけた秘密の印だけを持つ。メモリにだけ持つ | ST-3・ST-S1・ST-S2・ST-S5 |
| `secretProbe(input)` | メインが受け取ったアクセストークン・refresh token・署名付き URL の全体とクエリそれぞれについて、渡した文字列やバイト列の中の一致の件数(`[secret:<種類>]` の印も数える)と、受け取りの件数 | ST-S2 |
| `allowlist()` | 通信専用セッションの許可のオリジンの一覧 | ST-S7・ST-S11 |
| `crop()` | レンダラの口(`page.evaluate` で `__siteVantageTestRenderer.crop()` を読む)。今のクロップの箱(中心・3 辺・`yaw`。無ければ null)と、画面に写した取っ手の種類・識別(`face:x+`・`corner:+-+`・`arc`・`axis:z` など)・掴む位置の px(詳細設計 §10.1)。3D 表示の前は null | ST-400〜ST-416・ST-P400〜ST-P403・ST-S400 |

### 2.8. 性能の測定条件

- 回線: 測定の前に kke までの往復時間と下りの速さを測って残す。往復 100 ms 以下、下り 100 Mbps 以上を外れた回は無効とし、測り直す。
- GPU: `UNMASKED_RENDERER_WEBGL` を残す。ソフトウェア描画なら無効とする(§2.1)。
- 画面: ウィンドウ 1600 × 1000、表示の倍率 100%、パネルは既定の幅、電源に接続し、他の重い処理を止める。
- キャッシュ: 回ごとにアプリを閉じ、新しい `userData` で起こす(通信専用セッションは保存しないので、毎回キャッシュなしになる)。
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

## 3. 方針

- mandate の承認の流れは、応答を作り分ける必要があるものを環境 F で判定し(ST-10〜ST-13)、実 IVION の承認画面と SSO は利用者の手作業の ST-2 で判定する(§2.5.1)。
- 通信の失敗・秘密の扱い・Range・可視性の異常は実 IVION で作れないので環境 F で判定し、実データとの組み合わせを環境 K(ST-1・ST-3・ST-S2・ST-S11)で判定する。
- 既存データを変えられないので、IVION で非表示にした点の判定は S-V(ST-30)で行い、実データは該当があるときの確認にとどめる(ST-3)。
- 性能の数値は環境 W だけで判定する(要件 §6.3)。メモリの上限は描画の速さに依らないので環境 F でも判定できる。
- 操作感は利用者が環境 W で判定し(ST-6)、mmview2 との見た目の比較は許容差で判定する(ST-36)。
- クロップは、箱の値・切り取り・読まないノード・保存と復元を環境 F で判定し(ST-400〜ST-413・ST-416・ST-P401〜ST-P403・ST-S400・ST-S401)、実データとの組み合わせを環境 K(ST-414)、ドラッグ中の速さと操作感を環境 W(ST-P400・ST-415)で判定する。箱の内外の点ごとの判定は S-K の目印で行い(§2.4.1)、実データの画面での確認は補助とする。クロップの箱はこの PC にだけ保存され、IVION には何も書かない。

## 4. 最新の実施状況

結果の正は [`test-system-results.yml`](test-system-results.yml)(ケースごとの結果と `meta.last_run`)。ここには要約だけを書く(3 行以内。実施のたびに上書き)。

- 2026-11-03 環境 F のみ実施: pass 43 / fail 2(ST-38 英語の状態行の「・」、ST-S7 blocked() が増えない・試験の口でループバックの署名付き URL を許す)/ blocked 15 / untested 5(環境 K)。
- blocked は環境 W の 7 件・暗号化の 4 件(keyring を用意できない)・ST-28・ST-44・ST-P4・ST-P5(条件を作れない)。
- 詳細は test-system-results.yml の meta.last_run と各 note。

レビュー記録・実施記録の本体はこのファイルに置かない(規約 writing-conventions.md §6)。
