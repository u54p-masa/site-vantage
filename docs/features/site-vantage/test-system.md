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
- 環境 K で入れるトークンは試験用アカウント `user1/ops`(Viewer。パスワードの置き場は `docs/testing/test-environments.json` の `passwordEnv`)のものとする。ファイルへ保存しない(`persist` を付けない)。
- 承認画面を要するケース(ST-2・ST-5)で、試験用アカウントが承認画面を通れないときは blocked とし、通れなかった画面の段階を note に残す。fail にしない。

### 2.6. 後片付けの共通事項

- 各ケースは作業フォルダ `temp/site-vantage-st/<ケース ID>/` を作り、`userData` とスクリーンショットを置く。消してよいのはこのフォルダだけで、`cleanup` は「作業フォルダを消す」と書く。
- 環境 W の作業フォルダの削除は利用者に依頼する。

## 3. 方針

- mandate の承認の流れは、応答を作り分ける必要があるものを環境 F で判定し(ST-10〜ST-13)、実 IVION の承認画面と SSO は ST-2 で判定する。
- 通信の失敗・秘密の扱い・Range・可視性の異常は実 IVION で作れないので環境 F で判定し、実データとの組み合わせを環境 K(ST-1・ST-3・ST-4・ST-S2)で判定する。
- 既存データを変えられないので、IVION で非表示にした点の判定は S-V(ST-30)で行い、実データは該当があるときの確認にとどめる(ST-3)。
- 性能の数値は環境 W だけで判定する(要件 §6.3)。メモリの上限は描画の速さに依らないので環境 F でも判定できる。
- 見た目と操作感は利用者が環境 W で判定する(ST-6・ST-36)。

## 4. 最新の実施状況

結果の正は [`test-system-results.yml`](test-system-results.yml)(ケースごとの結果と `meta.last_run`)。ここには要約だけを書く(3 行以内。実施のたびに上書き)。

- 未実施

レビュー記録・実施記録の本体はこのファイルに置かない(規約 writing-conventions.md §6)。
