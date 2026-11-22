---
feature: site-vantage
title: SiteVantage — IVION のサイトの点群表示
updated: 2026-11-15
---

# 機能試験仕様書(E2E)— SiteVantage — IVION のサイトの点群表示

> V字の中段(機能設計)に対応する試験。実物の Electron を Playwright の `_electron` で起動して画面を操作する。対象: [`functional-design.md`](functional-design.md)。CloudFront 経由のブラウザ操作([docs/testing/README.md](../../testing/README.md))は当てない。

## 1. テストケース

ケースの正は [`test-functional.yml`](test-functional.yml) の `meta.parts` が指す次のパーツ(このファイルには書かない)。

| パーツ | 範囲 | ケース |
|---|---|---|
| [`test-functional/shell.yml`](test-functional/shell.yml) | 3 パネルとトップバー、開閉と幅、ja/en、ライト/ダーク、設定の保存 | FT-1〜FT-16 |
| [`test-functional/instance-login.yml`](test-functional/instance-login.yml) | インスタンス、ログイン、トークンの更新と復元 | FT-17〜FT-41 |
| [`test-functional/site-dataset.yml`](test-functional/site-dataset.yml) | サイト、データセット、古い結果の破棄 | FT-42〜FT-51・FT-90 |
| [`test-functional/view.yml`](test-functional/view.yml) | 点群表示、状態行、視点操作、全体表示 | FT-52〜FT-70・FT-91 |
| [`test-functional/failure-guard.yml`](test-functional/failure-guard.yml) | 失敗表示、Electron の守り、パッケージ | FT-71〜FT-89 |
| [`test-functional/cache.yml`](test-functional/cache.yml) | キャッシュの上限・普段使い・追い出し・消去・PIN・容量 | FT-200〜FT-216 |
| [`test-functional/cache-diff.yml`](test-functional/cache-diff.yml) | PIN の差分と取り直し、失敗、記録の欠け、索引、インスタンスの削除、実 IVION | FT-217〜FT-226 |
| [`test-functional/cache-offline.yml`](test-functional/cache-offline.yml) | オフライン、キャッシュの節とオフラインの画面 | FT-240〜FT-253 |
| [`test-functional/crop.yml`](test-functional/crop.yml) | 点群のクロップ表示と 2D フロアマップの箱 | FT-400〜FT-428 |
| [`test-functional/mesh.yml`](test-functional/mesh.yml) | 箱の中の点群のメッシュ化とパノラマによる修正(正常系の基本) | FT-1100〜FT-1149 |
| [`test-functional/bim.yml`](test-functional/bim.yml) | 部材の当てはめによるモデル化(正常系の基本) | FT-1200〜FT-1249 |
| [`test-functional/mesh-tiled.yml`](test-functional/mesh-tiled.yml) | 広い範囲のタイル化メッシュ(正常系の基本) | FT-1300〜FT-1349 |
| [`test-functional/bim-residual.yml`](test-functional/bim-residual.yml) | 部材の残りの点群のオブジェクト化(正常系の基本) | FT-1400〜FT-1449 |
| [`test-functional/pano-map.yml`](test-functional/pano-map.yml) | パノラマの表示と 2D フロアマップ(正常系) | FT-1500〜FT-1549 |
| [`test-functional/pano-marks.yml`](test-functional/pano-marks.yml) | 3D 表示のパノラマの印(mmview2 の高さ別表示の出し方)・パノラマの表示の印・ホバーの応答(正常系) | FT-2200〜FT-2249 |
| [`test-functional/right-toolbar.yml`](test-functional/right-toolbar.yml) | 右パネルの右ツールバー(正常系) | FT-1700〜FT-1749 |
| [`test-functional/left-toolbar.yml`](test-functional/left-toolbar.yml) | 左パネルの左ツールバー(正常系) | FT-1800〜FT-1849 |
| [`test-functional/poi-tools.yml`](test-functional/poi-tools.yml) | 右パネルの POIツール(正常系) | FT-1900〜FT-1949 |
| [`test-functional/pano-wipe.yml`](test-functional/pano-wipe.yml) | パノラマの切り替わりの演出(正常系の基本) | FT-2100〜FT-2109 |
| [`test-functional/poi-tree.yml`](test-functional/poi-tree.yml) | POI の表示の木(正常系) | FT-2000〜FT-2019 |
| [`test-functional/cache-delete.yml`](test-functional/cache-delete.yml) | キャッシュのインスタンス単位・サイト単位の削除(正常系の基本) | FT-2300〜FT-2349 |
| [`test-functional/poi-jump.yml`](test-functional/poi-jump.yml) | POI のダブルクリックで見えるパノラマへ移る(正常系の基本) | FT-2500〜FT-2509 |
| [`test-functional/map-fast.yml`](test-functional/map-fast.yml) | 2D フロアマップの速い表示(正常系) | FT-2400〜FT-2409 |
| [`test-functional/pano-fast.yml`](test-functional/pano-fast.yml) | パノラマの速い移動と、写真と地図のタイルのキャッシュ(主なケース) | FT-2800〜FT-2809 |
| [`test-functional/crop-view.yml`](test-functional/crop-view.yml) | クロップ中の視点と向きのボタン(正常系の主なケース) | FT-2900〜FT-2909 |
| [`test-functional/map-poi.yml`](test-functional/map-poi.yml) | 2D フロアマップの POI(正常系の基本) | FT-2700〜FT-2709 |
| [`test-functional/cloud-settings.yml`](test-functional/cloud-settings.yml) | 点群の表示の設定(正常系の基本) | FT-3000〜FT-3049 |
| [`test-functional/cache-download.yml`](test-functional/cache-download.yml) | サイトごとのダウンロード(正常系の主なケース) | FT-3100〜FT-3109 |
| [`test-functional/projection.yml`](test-functional/projection.yml) | 点群の表示の透視と平行投影の切り替え(正常系の主なケース) | FT-3700〜FT-3709 |
| [`test-functional/left-select.yml`](test-functional/left-select.yml) | 左パネルの選択と開く・情報のサブパネル(正常系の主なケース) | FT-3800〜FT-3809 |
| [`test-functional/top-bar.yml`](test-functional/top-bar.yml) | トップバーの利用者名とユーザーメニュー(正常系の主なケース) | FT-4000〜FT-4009 |
| [`test-functional/view-lock.yml`](test-functional/view-lock.yml) | ビューの固定と視点の操作のフローティング(正常系の主なケース) | FT-4100〜FT-4109・FT-4800〜FT-4819 |
| [`test-functional/hide-volume.yml`](test-functional/hide-volume.yml) | スペースクリアの効き目・入切・保存・2D フロアマップ・枠線(正常系の主なケース) | FT-4400〜FT-4409 |
| [`test-functional/hide-volume-2.yml`](test-functional/hide-volume-2.yml) | スペースクリアを 3D 表示で置いて整える操作(主なケース) | FT-4410〜FT-4429 |
| [`test-functional/hide-volume-6.yml`](test-functional/hide-volume-6.yml) | スペースクリアの形状編集の上面のハンドルと、隅に載せると出る垂直変形・回転の取っ手と、作成・編集中の点群の見せ方(主なケース) | FT-4844〜FT-4852 |
| [`test-functional/hide-volume-7.yml`](test-functional/hide-volume-7.yml) | スペースクリアを追加で置く向き(押した面の法線で水平か垂直)と案内文(主なケース) | FT-4915〜FT-4924 |
| [`test-functional/hide-volume-8.yml`](test-functional/hide-volume-8.yml) | スペースクリアの床と同じ高さの縞と底辺の見え方・一覧が空・該当なしのときの埋め込みの位置(主なケース) | FT-4945〜FT-4954 |
| [`test-functional/model3d-gizmo-rotate.yml`](test-functional/model3d-gizmo-rotate.yml) | 移動のギズモに添える水平の回転(3D モデルとスペースクリア。主なケース) | FT-4853〜FT-4854 |
| [`test-functional/project-explorer.yml`](test-functional/project-explorer.yml) | プロジェクトエクスプローラー(正常系の基本・画面から拾う・行の操作・すべて表示 / すべて非表示) | FT-4500〜FT-4509・FT-4865〜FT-4866・FT-4925〜FT-4927・FT-4955〜FT-4957 |
| [`test-functional/cad-convert.yml`](test-functional/cad-convert.yml) | CAD 変換の部品: 導入・点検・中止・取り除き、ネイティブと wasm の変換、変換結果の再利用、配置 1 回 1 変換、モーダルの上の札の中止、属性編集のプレビュー、部品の木の節名、閉じるときの子の停止(主なケース) | FT-4712〜FT-4725 |
| [`test-functional/model-physics-mode.yml`](test-functional/model-physics-mode.yml) | 簡易物理の索引の方式(代表点・ビットマップ)の切替、ビットマップでの止まる・置く・滑る・乗り越える(正常系の主なケース)、タイル単位の構築とキャッシュの塊の読み書き | FT-4781〜FT-4794 |
| [`test-functional/model-physics-support.yml`](test-functional/model-physics-support.yml) | 簡易物理の支持面の走査(箱の底面まで落ちない・柱の数の下限)、足元の点を数えない置き方と接地の控え、当たったまま始まるドラッグ、離した後の箱の縁の判定(主なケース) | FT-4795〜FT-4799・FT-4840〜FT-4843・FT-4886 |

- 人間が観点を足すときは YAML に `id / title / origin: human / status: draft` の数行を追記するだけでよい(手順・期待結果は試験仕様作成者エージェントが肉付けする)。
- 実行結果は `test-functional-results.yml`(実行者が書く)。閲覧用 XLSX: `python3 <プラグイン>/scripts/export_tests.py docs/features/site-vantage -o tests.xlsx`
- ケース中の「§n」はこのファイルの節、`design_ref` は機能設計書の節を指す。
- 各ケースの冒頭の `接続先:` は §2.3 の偽 IVION か §2.4 の実 IVION kke のどちらで流すかを示す。

## 2. 前提環境

### 2.1. 起動(手順 L)

- ビルド: `site-vantage/` で `npm ci` の後、`node scripts/build.ts --production --test-hooks`(`npm run test:e2e` と同じ形)。試験の script は `site-vantage/e2e/` に置き、`@playwright/test` で書く。
- 仮想ディスプレイ: `xvfb-run -a` の下で流す。
- 起動の引数: `_electron.launch` の `args` に `site-vantage` のパスと、`--enable-unsafe-swiftshader --use-gl=angle --use-angle=swiftshader --disable-dev-shm-usage` を渡す。OS の sandbox が使えないホストでは `--no-sandbox` も渡す。アプリのコードには足さない。
- 環境変数: `process.env` の写しから `ELECTRON_RUN_AS_NODE` を消し、`SITE_VANTAGE_TEST_HOOKS=1` と `SITE_VANTAGE_TEST_USER_DATA=<作業フォルダ>/user-data` を足す。偽 IVION のケースでは `SITE_VANTAGE_TEST_ALLOW_LOOPBACK_HTTP=1` も足す。`SITE_VANTAGE_DEVTOOLS` は足さない。ケースが示すときだけ `SITE_VANTAGE_TEST_NO_ENCRYPTION=1` を足す。
- 窓: `firstWindow` の後、メインの evaluate で窓の内側を 1600 × 1000 にそろえる(ケースが別に示すときを除く)。
- 再起動: `electronApp.close()` で閉じ、同じ `user-data` で手順 L をやり直す。
- 待ち: 画面の状態を待つ上限はケースが別に示さなければ 120 秒。超えたら不合格。
- WebGL: canvas が現れたら `getContext('webgl2')` が null でなく `isContextLost()` が偽であることを確かめる(FT-81・FT-82 の失わせる操作を除く)。実効のレンダラは結果の `meta.last_run.renderer` に書く。SwiftShader の下でコンテキストが失われたらケースを 2 回までやり直し、3 回とも失われたら blocked にする。
- 暗号化できる環境(環境 K): `dbus-run-session` の下で `gnome-keyring-daemon --unlock --components=secrets` を起動し、Electron に `--password-store=gnome-libsecret` を渡す。メインの evaluate で `safeStorage.isEncryptionAvailable()` が真、`safeStorage.getSelectedStorageBackend()` が `basic_text` でないことを確かめる。作れないときは、環境 K を要するケースを blocked にする。
- 窓を管理する環境(環境 W): Xvfb には窓を管理するものが無く、`minimize()` が効かない(`isMinimized` が偽のまま)。`openbox --sm-disable` を Xvfb の中で起こしてから流す(`bash e2e/run-ft.sh --wm <spec>`。devcontainer に openbox を同梱)。作れないときは、環境 W を要するケース(FT-88)を blocked にする。

### 2.2. 画面の読み方と共通の判定

- 領域・行・ボタンは `data-testid`(`site-vantage/src/renderer/app` を参照)で引き、表示は `innerText` で読む。期待値は機能設計書から決める。
- 手順 A(インスタンスの追加): `instance-add`、`dialog-url` に URL、`dialog-name` に表示名(ケースが示すとき)、`dialog-add`。`instance-row` が増えるまで待つ。
- 口 H: メインの evaluate で `globalThis.__siteVantageTest` の `setTokens`・`takeOpenedUrls`・`blocked`・`secretProbe` を呼ぶ。トークンは `electronApp.evaluate` の引数で渡し、Playwright の trace を切った区間で呼ぶ。
- 落ち着くのを待つ: `view-loading` が無く、`view-drawn` の文字が 2 秒変わらない状態まで待つ。
- 色の画素: `view-canvas` の要素スクリーンショットで、RGB のすべてが指定の色から ±16 以内の画素の数を N(色)、その外接矩形を B(色) と書く。状態行と「全体を表示」に重なる領域は数えない。
- 画の比較: 2 枚の RGB の差の絶対値の平均を D とし、「変わる」は D ≥ 2、「変わらない」は D ≤ 0.5。
- 証跡: スクリーンショットを `temp/site-vantage-ft-shots/<ケース ID>/` に残す。
- 判定 X(機密なし): 発行したトークン・署名の文字列(§2.3 のマーカー `SVSECRET`)が、`document.documentElement.outerHTML`・全 `title` 属性・Playwright で採ったコンソール・Electron の標準出力と標準エラー・`user-data` 配下のログに現れない。
- 図との比較: `ui/*.png` はワイヤーフレームなので、凡例の要素があること・相対の配置(上下左右の順)が同じことを見る。寸法と色の実値は機能設計書の節で判定する。

### 2.3. 偽 IVION(接続先: 偽)

ログイン・失敗・拒否・Range の 200・期限切れなど、実機で作れない状況に使う。Playwright の試験プロセスの中に Node の `http` で立て、`127.0.0.1` の空きポートで待つ。試験対象のコードを使わない。

- インスタンス: `F1 = http://127.0.0.1:<port>/iv`、`F2 = http://127.0.0.1:<port>/other`、`FE = http://127.0.0.1:<port>/empty`(サイト 0 件)。`/iv` と `/other` の状態は別々に持つ。口は機能設計書 §3.2 に従う。
- 版: `version.json` は既定で `11.9.5`。
- トークン: `h.<base64url の claims>.s` の形で、claims に `exp`・`iat`・`SVSECRET` を含む。既定の期限はアクセストークン 1 時間、refresh token 30 日。`exchange` の `principal` のユーザー名は `user01`。
- 承認を立てる: `takeOpenedUrls` の URL の mandate について、偽 IVION の `validate` が `authorized: true` を返すようにする。
- 手順 G(ログイン): 手順 A でインスタンスを足して行の開くボタン(`instance-open`)を押し、`login-start` を押し、承認を立てて `site-list` が出るまで待つ。
- 手順 T(トークンの注入): 手順 A でインスタンスを足し、口 H の `setTokens(url, {accessToken, refreshToken})` を呼んで行の開くボタンを押す。`persist` はケースが示すときだけ付ける。偽 IVION だけで使う。
- 箱: データセット一覧の `bounding_box_min`・`bounding_box_max` と metadata の `boundingBox` は、どちらも点を置いた箱とする。サイトの箱と範囲はデータセット一覧の箱から決まる(機能設計 §2.5.1)。
- 署名付き URL: 既定で `{instance}/_cdn/?sig=SVSECRET<通番>`、`expires_at_millis` は 1 時間後。Range は `206` と正しい `Content-Range` で返す。
- 記録: 全要求の時刻・メソッド・パス・`X-Authorization` の有無・`Range`・応答の状態・接続が途中で切られたかを控える。以下「要求の記録」。
- 振る舞いの差し替え(手順 S): パスの前方一致と回数を指定して、状態コード n を返す / 接続を切る(`drop`)/ 応答を止めて解放されるまで保つ(`hold`)/ Range に `200` と全体で返す / `Content-Range` をずらす / 本文を短くする・長くする / Brotli を壊す / JSON を壊す、に替える。
- `drop` が効いている間、偽 IVION は接続を使い回させない(差し替えの時点で空きの接続を閉じ、応答に `Connection: close` を付ける)。Chromium のネットワーク層は、使い回した接続が応答の前に切られると同じ要求を新しい接続で黙って送り直すため、アプリの再試行でない要求が数えられてしまう。要求の記録には、その接続で何本目の要求か(`socketRequestIndex`、0 は新しい接続)を残す。
- `hold` は Chromium の 1 ホストあたりの接続(6 本)を占める。API とデータが同じオリジンなので、データの要求を数多く hold にすると API の要求が送られなくなる。ケースは必要な本数だけを hold にする。

サイトとデータセット(点は箱の中に一様に置き、`scale` は 0.001、`position` は `int32` × 3、`rgb` は `uint16` × 3。形式は [利用ガイド](https://knowledge.navvis.com/docs/point-streaming-api-usage-guide) に従う)。応答は名前の順にしない。

| サイト(ID) | データセット | 内容 |
|---|---|---|
| Alpha 現場(101)。説明「試験の現場」 | D1(title 「赤の棟」) | 16 m の立方体、原点の角。赤(rgb の最大 65280)。根と子 8 個、各 1,000 点。変換は単位行列 |
| | D2(title なし、name `green`) | D1 と同じ形で緑(rgb の最大 255)。変換は x に +40 m |
| | D3(name `e57`) | `point_cloud_type` が `E57` |
| | D4(name `noref`) | `reference_system_id` なし |
| | D5(name `plain`) | metadata の `encoding` が `BROTLI` でない |
| Beta 倉庫(102) | D7(name `blue`) | D1 と同じ形で青 |
| Visibility 棟(103) | D8(name `vis`) | 可視性あり。根はすべて見える黄 1,000 点、r0 はすべて見えないマゼンタ 1,000 点、r1 は一部(黄 500 点とマゼンタ 500 点。マゼンタをマスクで隠す) |
| | D9(name `novis`) | 可視性の metadata が 404。シアン。根 1,000 点 |
| Proxy 棟(104) | D10(name `proxy`) | D1 と同じ形で赤。根の塊では r0 が proxy で、r0 の塊を別の範囲に置く |
| Deep 棟(106) | D11(name `deep`) | 16 m の立方体で赤。段 4 までの完全な八分木、各ノード 100 点 |
| Near 基準(108) | D14(name `near`) | D1 と同じ形で赤。変換は単位行列。D12 と点の配置が同じ |
| 遠方 Far(105) | D12(name `far`) | D1 と同じ形で赤。変換は x に +1,000,000 m |
| Large 敷地(107) | D13(name `large`) | 1,000 m の立方体で赤。根と子 8 個、各 5,000 点 |
| Dense 群(109。FT-62 だけが足す。他のケースの一覧には出さない) | D15(name `dense`) | 16 m の立方体で赤。段 1 までの 9 ノードに計 300 万点を均等に置く。全体を表示した視点で 200 万点を超えて選ばれる(SwiftShader で GPU のメモリ不足にならない量) |

期待値の控え: Alpha 現場の範囲は `56.0 × 16.0 × 16.0`、総点数は 18,000(D1 + D2)。

キャッシュのケース(§2.7)が使うデータと口:

- パノラマ写真: 各サイトのデータセットごとに 2 枚(`pano/1.nvr`・`pano/2.nvr`、20〜60 KB)。Alpha 現場は 10 枚。一覧・大きさ・ETag は `images(siteId)` で読む。
- 2D マップ: D2・D9 を除くデータセットの行に `gridmap_filename`(`maps/map.2cm.png`)。`site_model` は建物 1・階 2 の既定の本文。
- POI: 種類 2・POI 3 件。アイコンは `img/poi_navvis/access_steps.png`・`img/poi_navvis/fire_extinguisher.png`・`img/poi_custom/marker_red.png` と、別のオリジン `icons.example.invalid` の 1 件。
- 変える口: `replaceImage`・`addImage`・`removeImage`、`bumpDataset`(そのデータセットの点群・`.nvr`・マップの画像の ETag を変える)、`replaceGridmap`、`setSiteModel`、`setPois`、`replaceIcon`・`removeIcon`、`setEtagEnabled`、`setSiteList`、`revokeSignedUrls`。
- 届かない: `setUnreachable(instance, 真偽)` は `/_cdn/` 以外、`setCdnUnreachable(真偽)` は全インスタンスの `/_cdn/` の接続を応答なしで切る(要求の記録には `dropped` で残る)。
- 手順 S は `method` でも絞れる(例: `GET` の `pano/1.nvr` だけを hold にし、`HEAD` は通す)。

### 2.4. 実 IVION kke(接続先: kke)

実データでの読み取りの確認に使う。接続先・サイト・アカウントは [docs/testing/test-environments.json](../../testing/test-environments.json) の環境 `dev-site-vantage`(接続先 `https://kke.navvis-enterprise.com/iv`、サイト RVCテスト２、アカウント `umeda_test`)を正とし、`test-environments.local.json` があればキー単位で上書きする。

- 手順 K: `site-vantage/e2e/support/kke.ts` の `loginKke` で、承認画面を通してログインする。手順 A で kke を足して行を押し、`login-start` を押し、口 H の `takeOpenedUrls` で取った承認画面の URL を Playwright の Chromium で開いて `umeda_test` で IVION に入り、Allow を押して `site-list` が出るまで待つ。トークンは画面と口 H のどちらでも扱わない。
- パスワード: 環境の `passwordEnv` が指す環境変数からだけ読み、出力・保存しない(値はコミット対象へ書かない)。環境変数が無いときは kke のケースを blocked にする。判定 X は、同じ範囲にパスワードが現れないことと、同じ範囲を口 H の `secretProbe` に渡したアクセストークン・refresh token・署名付き URL の一致が 0 件であることで見る(実 IVION の発行した値は試験側が持たないため)。
- 読み取りのみ: サイト・データセット・POI の作成・変更・削除を行わない。後片付けはローカルだけで、kke 側には消すものが無い。

### 2.5. mmview2 の比較(手順 M)

- 環境 `dev-default` の mmview2 に [docs/testing/README.md](../../testing/README.md) §2.5 に従って入り、RVCテスト２を開いて POI ツールパネルを開く。読むだけで、POI を作らない・変えない。
- 比べる要素と値は次の 3 つ(機能設計 §1.2)。ボタン = POI ツールパネルの `.cmd-btn` の `height`。行 = POI ツールパネルの `.check-row`(「メインのビューに表示中のアイテムのみ」の 1 行)の `height`。節の見出し = 右パネルの見出し `.right-panel-header` の `font-size` と `font-weight`。ライトとダークの両方を読む。
- 比較: 文字の大きさ・太さは一致、高さは ±1 px。色・余白・枠は比べない(色は共有のトークンで、ST-35 が見る)。

### 2.6. 作業フォルダと後片付け

- 各ケースは `temp/site-vantage-ft/<ケース ID>/` を作り、`user-data` はその下に置く。既定の `userData` を使わない。
- 後片付け: アプリを閉じ(10 秒で終わらなければ kill)、偽 IVION を止め、環境 K の daemon を止めて、作業フォルダをフォルダごと消す。`temp/site-vantage-ft-shots/` は証跡として残す。
- 実施の途中で止めたときも同じ後片付けを行う。

### 2.7. キャッシュとオフライン(FT-200〜FT-253)

- 口 C: メインの evaluate で `__siteVantageTest.cacheStats()` を呼ぶ。`cloud`・`pano` ごとに `hits`・`fetches`・`writes`・`evictions`・`corrupt`・`usedBytes`(詳細設計 §8.4.3)。
- 口 V: 口 H の `ipcLog()` の最後の `cache:changed` の `args[0]`(`cache:get` と同じ形。機能設計 §7.12)。PIN の行は `pins` の要素を `siteId` で引く。`settings:update` の結果と `connectivity:changed` も同じ記録から読む。
- 環境 G: ケースが示すときだけ、手順 L の環境変数に `SITE_VANTAGE_TEST_CACHE_GB_BYTES=<G>` を足す。上限の「1 GB」が G バイトになる。G を足したケースでは、画面の大きさの数字ではなく口 V の値で大きさを判定する。
- 上限の操作: `cache-limit-cloud`・`cache-limit-pano` の選択欄で値(GB の数。`0` が無効)を選ぶ。
- 手順 P(PIN): サイトを開いて落ち着くのを待ち、`cache-pin` を押す(POI は必ず含める。2026-11-05 に `cache-include-pois` を外した。機能設計 §49.6)。「完了まで」とあれば、その `pin-row` の `data-pin-state` が `done` になるまで待つ(上限 300 秒)。
- PIN の行: 操作は行の中の `pin-cancel`・`pin-unpin`・`pin-resume`・`pin-check`・`pin-refetch` と、容量不足の `pin-set-limit-cloud`・`pin-set-limit-pano`。状態は `data-pin-state`(`queued`・`estimating`・`fetching`・`done`・`checking`・`diff`・`stopped`・`shortage`)、文は `pin-status`。
- 測り値: 環境 G を足さずに別の作業フォルダで F1 に手順 G を行い、次を測って実施の記録に控える(偽 IVION の内容は決まっているので 1 回でよい)。
  - Mc(A)・Mc(B): Alpha 現場、次に Beta 倉庫を開いて落ち着くたびの、口 C の `cloud.usedBytes` の増分。
  - Pc・Pp: 作業フォルダを替え、Alpha 現場で手順 P(完了まで)をした後の口 V の行の `estimateBytes.cloud`・`estimateBytes.pano`。
- 印: その時点の要求の記録の件数を控えることを「印を付ける」、それより後の要求を「印の後」と書く。「octree.bin の GET」は `file` が `octree.bin` で `method` が `GET` の要求、「.nvr の GET」は `file` が `pano/` で始まる `GET`。
- 断つ・戻す: 偽 IVION の `setUnreachable('iv', true)` と `setCdnUnreachable(true)` を「断つ」、両方を偽にするのを「戻す」。断った後は、ケースが別の契機を示さなければ `sites-reload` を押して `offline-badge` が出るまで待つ。
- キャッシュのフォルダ: `user-data/cache/` の `pins.json`・`cloud/index.json`・`cloud/objects/`・`pano/index.json`・`pano/objects/`(詳細設計 §8.2.1)。索引はまとめて書かれるので、読む前に 6 秒待つ。索引のキーは `|` で区切り、2 番目の要素がインスタンス ID、3 番目がサイト ID。
- キャッシュの節の読み替え(2026-11-08): キャッシュは 2026-11-07 に右パネルの区画から左ツールバーの 5 番目の節 `cache`(`left-tool-cache` → `left-section-cache`。機能設計 §23.3)へ移した。ケースの「右パネルのキャッシュの区画」は手順 LT で `cache` を開くと読み替える(`e2e/support/display.ts` の `openCache`)。左パネルは 1 つの節しか出さないので、サイトの行(`site-row`・`site-download`・`site-cache-size`)を読む手順と PIN の行(`pin-row`)を読む手順のあいだでは、手順 LT で `site` と `cache` を行き来する。
### 2.8. クロップの試験(FT-400〜FT-428)

見本は `site-vantage/e2e/crop.spec.ts`。

- 口 C: レンダラの evaluate で `globalThis.__siteVantageTestRenderer.crop()` を読む(`--test-hooks` のビルドだけにある)。値は `{box, handles}` で、`box` は `{center, size, yaw}`(サイト座標の m とラジアン。詳細設計 §10.2.1)か null、`handles` は画面に写った取っ手の `{kind, id, x, y, onScreen}`(`x`・`y` は掴む位置で、`view-canvas` の左上からの px。`onScreen` は掴む位置が描く面の中(0 ≤ x ≤ 幅、0 ≤ y ≤ 高さ)にあれば真。近平面より奥にあっても画面の外に写る取っ手は偽で、掴めない)。`id` は `corner:+-+`(x・y・z の符号)・`face:x+`・`arc`・`axis:z` の形。3D 表示ができる前は値の全体が null。 2026-11-06 から `edit`(箱の編集が入っているか。機能設計 §9.12)も返し、切っている間の `handles` は空(FT-427)。face・axis・arc の取っ手は設定 `cropGizmo` が真の間だけ出る(2026-11-07。既定は偽で、手順 CB で真にする)。
- 手順 C(クロップを入れる): サイトを開いて落ち着くのを待ち、3D 表示の帯のクロップの主ボタン `view-crop` を押して入れ(`aria-pressed` が真になる)、`view-cropping` が出るまで待つ。続けて手順 CB でサイトの箱(とギズモ)を置いて開き直し、同じサイトを開いて落ち着くのを待つ(2026-11-06 から入れたときの箱は今の位置を中心にした 10 × 10 × 3 m で、2026-11-07 に箱をサイトの箱にする矩形の「リセット」を除いたので、サイトの箱を前提に書いたケースのためにそろえる。入れたときの箱そのものは FT-424)。口 C の box を B0 と控える。見本は `site-vantage/e2e/ft-crop.spec.ts` の `stepC`。
- 手順 CB(箱を置く): ログイン済みのアプリを閉じ、`user-data` の settings.json の `crops` に F1・対象サイトの行を置き(同じサイトの行は置き換える)、面の丸・軸の線・回転の円弧を使うケースは設定 `cropGizmo` を真にして、手順 L をやり直してインスタンスを選び直し、同じサイトを開く。開くと保存した箱でクロップが入っている。箱はサイトの箱 BS で、Alpha 現場は中心 (28, 8, 8)・辺 (56, 16, 16)・yaw 0、地図棟(とドールハウス棟)は中心 (56, 64, 1.5)・辺 (12, 8, 3)・yaw 0。実装は `site-vantage/e2e/support/crop.ts` の `placeSiteCrop`。
- 設定の操作: クロップの設定は、主ボタンが入っている間だけ押せる ▾ `view-crop-settings` で開くポップオーバー `crop-popover` にある。モードのタイルは矩形 `crop-mode-box`・フロア `crop-mode-floor`・奥行き `crop-mode-depth`、矩形なら「クロップ領域表示」`crop-edit`(2026-11-07 までの「箱の編集」)と「座標軸の編集ギズモ表示」`crop-gizmo-toggle`(設定 `cropGizmo`。既定は切)、フロアなら階の選択 `crop-floor`(床の高い順)・高さのスライダー `crop-floor-height`・数値 `crop-floor-height-value`。副ペインは同じ名前に接頭辞 `pane-<位置>-` が付く。パノラマの表示へ入るとクロップは切れる(2026-11-07)。
- 口 M(2D フロアマップの箱。FT-425・FT-426): 口 F(§2.12)の `drawn.crop`。クロップしていなければ null、クロップ中は `{corners, handles, hover}` で、`corners` は地図の箱の 4 隅の px(局所の (−,−)・(+,−)・(+,+)・(−,+) の順)、`handles` は `{id, x, y}`(`id` は `corner:+-`・`edge:x+`・`rotate` の形。`floor-map-canvas` の左上からの CSS px。詳細設計 §10.12.5)。見本は `site-vantage/e2e/map-crop.spec.ts`。 箱の編集を切っている間は `handles` が空で `corners` は残る(FT-428)。
- D(ドラッグ): 「h を … 先へ D」は、h の位置で左ボタンを押し、先まで 10 回に分けて動かして離す。h の `onScreen` が偽の取っ手は掴めないので、手順で「全体を表示」(`view-fit`。サイトの箱へ視点を当て、クロップの箱は変えない。機能設計 §9.6)を押して落ち着くのを待ってから読み直す(FT-408 など、前の操作で視点が動くケースは手順に書く)。「face:x+ を n 割の所まで D」は、画面で face:x- から face:x+ への線の face:x- から n 割の点を先とする(z などの軸も同じ)。
- 箱の比較: 中心と辺は ±0.01 m、yaw は ±0.001 rad で「同じ」とする。yaw が 0 の箱の上端・下端は中心 ± 辺 ÷ 2。
- crops: `user-data` の settings.json の `crops`(行 `{instanceId, siteId, box}`。詳細設計 §10.2.2)。「F1 の行」は `instanceId` が settings.json の `instances` の F1 の ID の行。
- 色: 取っ手と辺の色は点の色の判定(§2.2 の ±16)に入らない前提で、クロップ中も N をそのまま数える。取っ手が判定に入って N が狂うときは要確認として報告する。
- 手順 W(保存を失敗させる): 起動の後、`user-data` の settings.json を消して同じ名前の空のフォルダを置く。戻すときはそのフォルダを消す。作業フォルダの中だけを触る。

### 2.9. メッシュ化の試験(FT-1100〜FT-1149)

見本は `site-vantage/e2e/mesh.spec.ts`。正常系の基本だけを置き、異常系・負荷・品質の合格線(要件 §4.16.7)は後の段と単体試験・総合試験が持つ。

- 偽 IVION のサイト(メッシュ化と §2.10 のケースだけが F1 に足す。他のケースの一覧には出さない):
  - Mesh 部屋(110)・D16(name `mesh-room`): 詳細設計 §17.8 の部屋の定義 `mesh-room.json` を `mesh_room.py` の `dump` で書いた点(全解像度・色)をデータセットにし、定義のパノラマ 3 枚を画像の一覧と `.nvr` で配る。`site_model` は建物 1・階 1 で、階の `scs_polygon` は部屋の床の矩形、`scs_z_min`・`scs_z_max` は床と天井の高さ。定義のクロップの箱を BM と書く。
  - Mesh 大部屋(111)・D17(name `mesh-room-tiled`): 詳細設計 §19.8 の `mesh-room-tiled.json` を同じ形で配る(パノラマ 13 枚)。階 1 の `scs_polygon` は床 18 m × 14 m の矩形、高さは床から天井の 3 m。定義のクロップの箱(19 m × 15 m、角 0)を BT と書く。
- 手順 I(推論の部品を置く): `e2e/fake-inference/install.ts` の `writeFakeInstall` を `inference: 'mesh'` で呼び、返った環境変数を手順 L に足す。形は既定で `gpu`、ケースが示すときだけ `cpu`。面張り・膜の削除・切り落とし・色付けは `site-vantage/inference/.venv` の本物、深度推定・写り込みのマスク・指摘は `tests/fakes/run.py` の偽(詳細設計 §17.8)。`.venv` に Open3D が無いホストではケースを blocked にする。
- 手順 MB(箱を置く): 手順 L の後に F1 に手順 G を行ってアプリを閉じ、settings.json の `crops` に F1・対象サイトの行(箱は BM か BT。形は §2.8)を足し、手順 L をやり直す。対象サイトを開き、`view-cropping` が出て落ち着くまで待つ。
- 口 R: レンダラの evaluate で `__siteVantageTestRenderer.meshRun()`(state・stage・読んだ点の数・段階の予定)と `meshLayer()`(描いている面の数 `faces`・印の種類ごとの数 `marks` の far・filled・suspect・pointed)を読む。
- 口 P: 同じく `pickAt(x, y)`(`view-canvas` の左上からの px。当たりの `kind` が `cloud` か `mesh`)と `project(point)`(サイト座標の点の画面の px)。手順 MP(メッシュの画素を探す): `view-canvas` を 32 px の格子で `pickAt` し、`kind` が `mesh` の画素を中央に近い順に選ぶ。
- 手順 MR(実行して結果まで): `mesh-run` を押し、`mesh-result` が出るまで待つ(上限 1,800 秒)。
- 節の読み方: 節の状態は `mesh-section` の `data-state`、統計は `mesh-result` の中の行の `innerText`、印は `mesh-mark-<種類>` の行と `mesh-mark-count-<種類>`。確認のダイアログは `dialog`・`dialog-body`・`dialog-confirm`(一覧の削除も同じ)・`dialog-cancel`。節の「見比べ」は `mesh-result` の中の `mesh-compare` のボタン、見比べの画面は `mesh-compare-canvas` で引く。
- 保存のダイアログ(手順 SD): PLY の書き出しの前に、メインの evaluate で Electron の `dialog` の `showSaveDialog` を、作業フォルダの下の決めたパスを返し、渡された既定のファイル名を控える形に差し替える。
- PLY の読み: `inference/.venv` の Python で、頭書きの `format` と `element`・`property` を読み、Open3D の `read_triangle_mesh` で頂点・面・色の数と座標を読む。
- 画の比較は §2.2 の D。印の色は機能設計 §16.8.4 の 4 色で、§2.2 の色の画素の判定には使わない。

### 2.10. タイル化メッシュの試験(FT-1300〜FT-1349)

見本は `site-vantage/e2e/mesh-tiled.spec.ts`。偽 IVION のサイト・手順 I・MB・口 P・手順 SD・PLY の読みは §2.9 と同じ。

- 口 T: レンダラの evaluate で `__siteVantageTestRenderer.meshTiledRun()`(state は idle・planning・running・cancelling・paused・done、タイルの状態ごとの数 `counts`、N `n`、実行中のタイルの名前 `running`)と `meshTiledLayer()`(タイルごとの名前・描いている段 `level`(0 が細かい段、1・2 が粗さの段、null は描いていない)・面の数)を読む。
- 手順 TR(タイル化して結果まで): `mesh-tiled-run` を押し、`mesh-tiled-confirm` が出たら `mesh-tiled-confirm-start` を押し、口 T の state が done になるまで待つ(上限 3,600 秒)。
- BT のタイル(機能設計 §18.2.2 の既定の条件): A1・B1・A2・B2。A 列は x の下端から 10 m、B 列は残りの 9 m、1 行は y の下端から 10 m、2 行は残りの 5 m。蛇行の順は A1・B1・B2・A2。
- 地図のタイルを押す: `mesh-tile-map` の上でカーソルを動かし、`mesh-tile-map-tip` がそのタイルの名前を出す位置で押す。
- 論理コアの数: メインの evaluate で Node の `os` の `availableParallelism()` を読む。
- 待ちの上限: 手順 TR 以外のタイル化の実行も 3,600 秒。

### 2.11. 部材の当てはめとオブジェクト化の試験(FT-1200〜FT-1249・FT-1400〜FT-1449)

- 部屋の点: `site-vantage/inference` で `python -m tests.bim_room dump <作業フォルダ>/room` を流し、`points.bin`・`labels.bin`・`meta.json` を得る(機能設計 §17.14.1 の合成の部屋。詳細設計 §18.8)。`labels.bin` は使わない。「部屋の座標」は、サイト座標から `meta.json` の `origin` を引いた値(m)とする。
- 箱つきの部屋の点: 同じ部屋に機能設計 §19.13.1 の箱 A〜C と足したパノラマを入れ、点に面ごとの色を付けたもの(詳細設計 §20.8 の足し分を dump に渡して作る)。時間を縮めて点の間隔を粗くするときも 1 cm までとする(2 cm では H 形鋼の柱の幅と鉛直の配管が当てはめで合わず、その点がオブジェクトになる)。
- 偽 IVION のサイト(§2.3 のサイトに足す): Room 棟(ID 120。データセット name `room`)に部屋の点を、Room+ 棟(ID 121。name `room-objects`)に箱つきの部屋の点を、`potree-encode.ts` で Potree 2 のノードに組んで配る。色は部屋の点が灰(rgb 32768)、箱つきの点は dump の色。変換は単位行列。パノラマは `meta.json` の `panoramas` の位置で配る。site model は建物 1・階 1(名前「1F」、`scs_z_min` は原点の z、`scs_z_max` は原点の z + 2.9)。
- 環境 I(推論の部品): `e2e/fake-inference/install.ts` の `writeFakeInstall` で、導入の記録の形を cpu、命令を `inference/.venv` の本物の推論の部品にした置き場を作業フォルダの下に作り、その `env` を手順 L の環境変数に足す。部材の当てはめとオブジェクト化が使えるかは、推論の部品の調べの答え(`ifcopenshell`・`trimesh` の版と `bimObjects`)と、Open3D の版が互換の表に合うことで決まる(機能設計 §17.3)。GPU は使わない。環境 I を足さない起動を「推論の部品なし」と書く。devcontainer では `site-vantage/inference` で `python3.12 -m venv .venv`・`.venv/bin/pip install -r requirements-cpu-linux.lock`(CPU のみの形の 98 パッケージ。torch を含まない)・`.venv/bin/pip install --no-deps -e .`(`tests/fakes/run.py` が `sv_inference` を読むため)で作る(2026-11-08 に約 1 分・約 2.0 GB、Open3D 0.19.0・IfcOpenShell 0.9.0.post1・trimesh 5.2.0・numpy 2.5.4。`.venv/` は `inference/.gitignore` で除外済み)。試験は `node scripts/build.ts --production --test-hooks` の `dist/` を使うので、同じ作業ツリーで試験の口なしのビルドが走ると、途中で起こし直す spec が「試験の口がありません」で落ちる。
- 手順 R(部屋を開く): 環境 I で手順 L の後、F1 に手順 G。Room 棟(ケースが示すときは Room+ 棟)を開いて落ち着くのを待ち、`bim-status` が推論の部品の版の行になるまで待つ。
- 手順 F(当てはめる): `bim-range` で「1F」の階を選び、`bim-run` を押す。確かめが出たら了承する。`bim-result` が出て口 R の state が待機に戻るまで待つ(上限 900 秒)。
- 手順 V(すべて承認): 一覧のすべての行のチェックボックスを入れて `bim-bulk` の「承認」を押し、記録のすべての部材が approved になるまで待つ。
- 手順 VO(箱の部材を却下して他を承認): 記録の柱・床・天井のうち、部材の軸にそろえた外接箱(柱は位置から断面の外接円の半径と下端〜上端、床は輪郭の外接矩形と高さから下へ厚み・上へ 3 cm、天井は高さから上へ厚み・下へ 3 cm)が、箱 A〜C のどれかの軸にそろえた外接箱と各軸 2 cm より深く重なるもの(床・天井は輪郭の外接矩形が箱の外接箱を各辺 5 cm 広げた中に収まるものだけ。箱を柱・床・天井と見た、または箱を含めた当てはめ)を除いて手順 V と同じに承認し、チェックを外す。続けて箱の部材を一覧のチェックボックスで選んで `bim-bulk` の「却下」を押し、記録で rejected になるまで待つ。却下した行は一覧の既定の絞り込みで消えるので、`bim-filter-states` の「却下」を入れてチェックを外し、「却下」を切に戻す。
- 手順 O(オブジェクト化): `bim-object-range` で「1F」を選び、`bim-object-run` を押す。確かめが出たら了承する。`bim-object-result` が出て口 R の state が待機に戻るまで待つ(上限 900 秒)。
- 口 R: メインの evaluate で `__siteVantageTest.bimRun()`(state・kind・stage・points・meshDone・meshTotal・stats。詳細設計 §18.1.5)。
- 口 B: レンダラの evaluate で `__siteVantageTestRenderer.bimLayer()`(描いている部材の数 members、種類 × 確認の状態のまとまりの数 groups、描いているオブジェクトの数 objects、その三角形の数 triangles)。
- 記録: `user-data/model3d/placements/*/records/<サイト ID>/site-bim.json`(詳細設計 §18.2.3。読む前に 2 秒待つ)。部材は `members` の id・kind・seq・state・params・fitted・defaultThickness・external、オブジェクトは kind object の name・box・touching・points・mesh・marks、実行は `runs`。記録に属するファイルは `user-data/model3d/placements/*/models/<サイト ID>/site-bim/` にある。
- 呼び名: 南の壁は基準線の両端の部屋の座標の y が 0 ±0.2 の壁(北は y 6、西は x 0、東は x 8)。角柱・丸柱・配管・床・天井は機能設計 §17.14.1 の真の値の位置で、箱 A〜C は外接箱の中心が §19.13.1 の箱の中にあるオブジェクトで引く。行と詳細は `data-id` で記録の id と結ぶ。「行を押す」は `bim-member-row` の名前の所を押す。
- 保存のダイアログ: メインの evaluate で Electron の dialog の showSaveDialog を差し替え、渡された既定の名前を控えて、作業フォルダの `out/` の下のその名前(ケースが示すときは別の名前)を返す。
- IFC を読む: `inference/.venv` の Python の IfcOpenShell で開き、スキーマの検証(validate)のエラー、型ごとの要素の数、Name・GlobalId・PredefinedType、プロパティセット `SiteVantage_Member`、包含の階を読む。「ID の GlobalId」は ID の UUID を IfcOpenShell の guid の compress で縮めた値(機能設計 §17.7.2)。
- GLB を読む: JSON の塊の nodes の name と extras、meshes の attributes、materials の baseColorFactor。
- 確かめ: 実行・削除の前の確かめの文を控えてから了承する。

### 2.12. パノラマの表示と 2D フロアマップの試験(FT-1500〜FT-1549)

見本は `site-vantage/e2e/pano-map.spec.ts`。

- 地図棟(偽 IVION の追加のサイト。`e2e/fake-ivion/pano-map-site.ts`、ID 140): 12 m × 8 m × 3 m の部屋の壁を +x 赤・−x 緑・+y 青・−y 黄、床を灰に塗った点群(データセット 81。サイト座標はデータセット座標に (50, 60, 0) を足した位置)と、部屋の (3, 4, 1.5)・(6, 4, 1.5)・(9, 4, 1.5) で撮った 3 枚のパノラマ(撮影の向きは z まわり 0°・30°・−45°)、0.05 m / 画素のグリッドマップ(PNG と置き方の `.yaml`)を持つ。`site_model` は `fake.setSiteModel(140, mapSiteModel())` で階 2 つ(1F は −0.5〜3.5 m、2F は 3.5〜7 m)を置く。
- 口 V: レンダラの evaluate で `__siteVantageTestRenderer.panoView()`(表示の種類 `kind`・今のパノラマ `currentId`・写真の段 `stage`・向き `look`・視点の位置 `position` と向き `camera`・点群を描いているか `cloudVisible`・印の画面の位置 `markers`)を読む。
- 口 F: `__siteVantageTestRenderer.floorMap()`(開閉 `open`・大きさ `large`・理由 `reason`・出している階 `floor`・自動 `auto`・描いたもの `drawn`(地図の枚数 `maps`・パノラマの印と視点の地図の canvas の位置・見え方 `view`))を読む。
- 画面の中央の色: `view-canvas` の要素のスクリーンショットの中央 5 × 5 画素の平均。期待の色は、撮影位置から口 V の向きへ飛ばした光線が当たる面の色(見本のサイトの `shade`)。
- プレートから開く: プレートの読み取りの見本(`e2e/plate.spec.ts` のプレート棟 `plate-pano.ts` と、OCR まで導入済みにした偽の推論の部品)で読み取りを行い、一覧の行を押す。
- 印の見本(FT-2200〜FT-2249。見本は `site-vantage/e2e/pano-marks.spec.ts`): グループの地図棟は、地図棟のパノラマ 2 の x を 0.05 m ずらした位置に、撮影の高さ 1.2 m(低)のパノラマ 4 と 2.1 m(高)のパノラマ 5 を足したもの(2・4・5 が 1 つのグループになる)。重い地図棟は、地図棟に部屋を覆う手続きの点群(データセット 82、既定 100 万点・最も深い段 3。環境変数 `SV_PERF_POINTS` で替えられる)を足したもの。口 V には印のグループの円盤 `markers`(imageId はグループの base)・広げたサブマーカー `subs`・展開中のグループ `hover`・ホバーのサブマーカー `hoverSub`・飾り `decor` と `decors`(サブマーカーごとの円盤・球・アイコンの位置と帯の色)・ホバーの遅れ `hoverTimes`・3D 表示の描く時間 `renderTimes` がある。
- 多い地図棟(FT-2203〜FT-2205。見本は `site-vantage/e2e/pano-marks2.spec.ts`): 地図棟の 1F の部屋に 0.8 m × 1.4 m の間隔で 70 枚(画像 ID 4〜73、撮影の高さ 1.5 m)、2F に 5 枚(画像 ID 74〜78、z 5.2 m。1F の印と平面で 0.3 m より離してグループにまとめない)のパノラマを足したもの(1F は元の 3 枚と合わせて 73 のグループ)。口 V の `shown` は 3D 表示に出しているグループ(base の画像 ID)。
- 仕切りの地図棟(FT-2206・FT-2207。見本は `site-vantage/e2e/pano-occlusion.spec.ts`): 地図棟の部屋の x = 7.5 m に全面の仕切り(点群の点と、パノラマの .nvr の奥行きの段の距離。写真には描かない)を足したもの(`panoMapSite({ partitionX: 7.5 })`)。パノラマ 3(x = 9)は仕切りの向こう、パノラマ 2(x = 6)はパノラマ 1(x = 3)から見て手前。偽 IVION のパノラマの .nvr は、どのサイトでもエントリ 128〜159 に部屋の面までの距離を kke と同じ形(128 px の RGB の PNG、R + 256 × G の mm)で持つ。口 V の `occluded` は遮蔽で丸ごと隠したグループ(どちらの表示も画素ごとに隠すので空)、`depthImageId` は奥行きの画像を持っているパノラマ、`depthSphere` はパノラマの表示で奥行きの球(画素ごとの遮蔽の深度)を描いているか、`cloudDepth` は点群の表示で印を 3D 表示の canvas へ点群の深度と比べて描いているか(その間は重ねの canvas は透明なので、見えている色は 3D 表示の canvas に重ねの canvas を重ねて求める)。印の重ねの canvas(`data-testid="mark-canvas"`。`preserveDrawingBuffer` が真)の画素は `getContext` を使わず `toDataURL` の PNG を復号して読む(口 V の markers は CSS の px なので、canvas の幅 / CSS の幅を掛ける)。

### 2.13. ドールハウス・オービット・階の切り取り・点の大きさ・背景色の試験(FT-1600〜FT-1649)

見本は `site-vantage/e2e/dollhouse.spec.ts`(偽)と `site-vantage/e2e/kke.spec.ts`(本物の kke。読み取りだけ)。

- ドールハウス棟(偽 IVION の追加のサイト。`e2e/fake-ivion/dollhouse-room.ts`、ID 150): 地図棟と同じ 12 m × 8 m × 3 m の部屋(+x 赤・−x 緑・+y 青・−y 黄・床 灰)の点群で、点に本物の kke と同じ形の `normal_oct16`(部屋の内側を向く)を持たせる(データセット 82。サイト座標はデータセット座標に (50, 60, 0) を足した位置)。法線を持たない Alpha 現場(既定のカタログ)と比べる。
- 屋根つき棟(同じファイルの `dollhouseRoofSite`、ID 151・データセット 83): ドールハウス棟と同じ部屋に、z = 3 m の屋根(紫、法線は部屋の内側の −z)を足した点群。上から見ると屋根は裏側で、ドールハウスの間は描かれず拾われない(FT-1609)。
- 斜め仕切り棟(同じファイルに足す見本、ID 152・データセット 84。簡易物理の FT-4706〜FT-4709): ドールハウス棟と同じ部屋に、サイト座標で (54, 68) から (62, 60) を結ぶ全高(z 0〜3 m)の仕切り(線 x + y = 122。サイト座標の軸から 45° 回った壁)を足した点群。仕切りの点は線に沿う向きと高さの向きの両方で 2 cm 間隔、色はシアン (40, 200, 220)、法線は部屋の広い側(−x −y の向き)を向く。サイト座標は同じくデータセット座標に (50, 60, 0) を足した位置で、手順 CB の箱はドールハウス棟と同じ。
- 足元棟(同じファイルに足す見本、ID 153・データセット 85。簡易物理の FT-4796・FT-4797・FT-4841・FT-4842。要追加): ドールハウス棟と同じ部屋に、次の点を足した点群(サイト座標。色は橙 (240, 150, 40)、法線は +z。足す点の間隔は、横の 1 列(ケーブル・壁際のケーブル・細いダクト)が 5 cm、縦の 1 列(出っ張り・柱)が 2 cm。1 m の立方体の足元は高さマップの格子の数の上限 4096 で 64 × 64 の柱になり、既定の割合 1 % で支持に要る柱は 41 本なので、横の 1 列(1 m に 21 本)だけでは支持にならない)。床のばらつき = 中心 (53, 62)・1.4 m 四方の床の点のうち格子の番号の和が奇数のものを z 0.01 に上げる。ケーブル = y 62.2・x 52.4〜53.6・z 0.02 の 1 列。壁際のケーブル = y 60.2・x 56.4〜57.6・z 0.02 の 1 列(−y の壁に沿う)。段差より高い出っ張り = (56.3, 62.3) の z 0〜0.10 の縦の 1 列。細いダクト = y 66.3・x 52.4〜53.6・z 0.4 の 1 列。柱 = z 0〜0.4 の縦の 1 列を (58.75, 66.25)・(59.25, 66.75) の 2 本と、(58.75, 62.25)・(59.25, 62.25)・(59, 62.75) の 3 本。手順 CB の箱はドールハウス棟と同じ。
- 口 measurePick: レンダラの evaluate で `__siteVantageTestRenderer.measurePick(x, y)`(計測のクリックと同じ拾い方の当たり。サイト座標の `point`)を読む。
- 口 D: レンダラの evaluate で `__siteVantageTestRenderer.dollhouse()`(表示の種類 `mode`・カメラの種類 `camera`・階の切り取り `cut`・切り取る高さ `ceiling`・オービットの状態 `orbit`・階の数 `floors`・描いている点のうち法線を持つ点 `withNormals` と今の視点で裏側の点 `backfacing`・今の視点 `view`(位置 `position`・方位 `yaw`・仰角 `pitch`。詳細設計 §45.8)・投影 `projection` と平行投影の縮尺 `orthoMpp`(m/px。透視は null。詳細設計 §53.10)・ビューの固定の種類 `viewLock`(`none`・`top`・`bottom`・`side`・`bird`。詳細設計 §60.7))を読む。
- 壁の画素: 口 `project` でサイト座標の点を画面の位置へ移し、`view-canvas` のスクリーンショットのその位置の 5 × 5 画素の平均の色を読む。
- 点の大きさ: 体積の見本と同じ口 `project` と画素で、近い点と遠い点の描かれた幅(同じ色の画素の連なり)を比べる。

### 2.14. 右パネルの右ツールバーの試験(FT-1700〜FT-1749)

見本は `site-vantage/e2e/right-toolbar.spec.ts`。

- 手順 RT(区画を開く): `e2e/support/app.ts` の `openSection(page, <区画の ID>)`(`AppHandle.openSection`)。右ツールバーの `right-tool-<ID>` を押し(畳まれていれば `right-toolbar-more` から選び)、`right-section-<ID>` が見えるまで待つ。すでに出ていれば何もしない。右パネルを閉じるのは `closeRightPanel`(選択中のボタンをもう一度押す)。
- 他の機能のケースで「右パネルの○○の節」を操作する手順は、先に手順 RT でその区画を開いてから行う(区画の ID は機能設計 §21.3)。トップバーの右パネルの開閉(`toggle-right`)は無くなったので、右パネルを開く・閉じる手順は手順 RT と `closeRightPanel` で読み替える。
- 2026-11-05 に区画を機能ごとに分けた(機能設計 §21.11)。他の機能のケースの「表示の設定」の操作は、推論の部品の画面なら区画 `aiLabel`、部材の当てはめの厚みとオブジェクト化の条件なら `bim` で行う。点の上限・点の大きさ・背景色の区画 `display` と、クロップと階の切り取りの区画 `clip` は 2026-11-07 に除いた(読み替えは次の 2 項)。「POI を表示」は 2026-11-05 に除いた(§2.16)。何も開いていない作業フォルダで起動したときの既定の区画は `poi`(2026-11-07 に表示の区画を除くまでは `display`)。
- 表示の設定の読み替え(2026-11-08): 右パネルの「表示」の区画(`right-tool-display` → `right-section-display`)は 2026-11-07 に除き、3D 表示の帯の「点群」のトグル `view-kind-cloud` の隣の ▾ `view-kind-cloud-settings`(点群の表示が ON のときだけ押せる)で開くポップオーバー `view-display-panel` へ移した(機能設計 §47.2)。点の上限 `point-budget` は「点群品質の設定」の詳細(`cloud-quality-more` → `cloud-quality-panel`)、点の大きさ `point-size-mode`・`point-size` は「点群表示の設定」の詳細(`display-more` → `display-detail-panel`)、背景色 `background-color`・ドールハウス `view-dollhouse-toggle` はポップオーバーの下の段にある(`e2e/support/display.ts` の `openDisplaySettings`・`openQualityDetail`・`openDisplayDetail`)。ポップオーバーは外を押す・▾ をもう一度押す・Escape で閉じるので、値を変えた後に別の操作へ移る前に閉じる(`closeDisplaySettings`)。ロケーションマーカーの遮蔽 `marker-occlusion` は帯のボタン `pano-markers-occlusion`(印のトグル `pano-markers-toggle` が ON のときだけ押せる。状態は `aria-pressed`)。副ペインの帯は同じ名前に接頭辞 `pane-<位置>-` が付く。キャッシュの区画は §2.7。
- 断面の設定の読み替え(2026-11-08): 右パネルの「断面(クリップ)」の区画(`right-tool-clip` → `right-section-clip`)は 2026-11-07 に除いた。クロップの入切(`crop-toggle`)は 3D 表示の帯のクロップの主ボタン `view-crop`(状態は `aria-pressed`)、クロップの設定は主ボタンが入っている間だけ押せる ▾ `view-crop-settings` で開くポップオーバー `crop-popover`(§2.8。機能設計 §9.3・§9.14)、階の切り取り(`floor-cut-*`)はクロップのモード「フロア」(`crop-mode-floor`・`crop-floor`・`crop-floor-height`)、矩形の「箱をリセット」(`crop-reset`)は除いた。全体を表示 `view-fit` は帯の独立のボタン、オービット `view-orbit`・平行投影 `view-projection`・固定(`view-lock-*`)・向き(`view-orient-*`)は「視点の操作」の選択肢で、プライマリは手順 VO で出すフローティング `view-ops-floating`、副ペインは帯の `pane-<位置>-view-ops` で開くポップオーバーの中にある(下の項。機能設計 §58.15)、ドールハウスは表示設定のポップオーバーの `view-dollhouse-toggle`。副ペインのクロップはペインのメニューの `pane-menu-crop-*` から、副ペインの帯の `view-crop` と ▾ の 2 択(独自 / プライマリ連動。`crop-apply-own`・`crop-apply-linked`)へ移した(いずれも接頭辞 `pane-<位置>-` が付く)。
- 手順 VO(プライマリの視点の操作を出す): 帯の「視点の操作」のボタン `view-ops` を押してフローティング `view-ops-floating` を出し(既定は出ていない。押すたびに出し入れし、ホバーでは開かない)、ケースの終わりまで出したままにする。すでに出ていれば押さない。プライマリの選択肢を押す・読む手順は、出したフローティングの中で行う(機能設計 §58.15.3)。名前: 窓の中のパネル `view-ops-panel`、移動ハンドル `view-ops-floating-head`、閉じる `view-ops-floating-close`、窓の位置は窓の属性 `data-x`・`data-y`(`center-panel` の左上からの px。ドラッグの間も追う)、プライマリの帯は `view-tools`、副ペインのポップオーバーは `pane-<位置>-view-ops-panel`。副ペインはこれまでどおり `pane-<位置>-view-ops` のポップオーバー(ホバーか押下で開き、押して開いたときは Escape・外を押す・もう一度押すで閉じる。§58.15.4)。
- 地図の印へ動く(ビューの固定の試験。`test-functional/view-lock.yml`): `floor-map-canvas` で口 F(§2.12)の `drawn` のパノラマ n の印の位置を押し、口 D(§2.13)の `view` が 1 秒変わらなくなるまで待つ。パノラマ n の撮影位置 Pn は、固定の無い一人称で同じ操作をした後の口 D の `view.position` として控える。
- 副ペインの口: 口 Y は試験の口 `layout()`、口 P は `panes3d()`(詳細設計 §58.12)。副ペインを使うケースは新しい既定のレイアウトで流す(子の環境に `SITE_VANTAGE_TEST_CENTER_LAYOUT=default` を渡す)。

### 2.15. 左パネルの左ツールバーの試験(FT-1800〜FT-1849)

見本は `site-vantage/e2e/left-toolbar.spec.ts`。

- 手順 LT(節を開く): `e2e/support/app.ts` の `openLeftSection(page, <節の ID>)`(`AppHandle.openLeftSection`)。左ツールバーの `left-tool-<ID>` を押し、`left-section-<ID>` が見えるまで待つ。すでに出ていれば何もしない。左パネルを閉じるのは `closeLeftPanel`(選択中のボタンをもう一度押す)。
- 他の機能のケースで「左パネルのデータセットの節」を操作する手順は、先に手順 LT で `dataset` を開いてから行う。インスタンス・ログイン・サイトの節は `site` の節にある(既定で出ている)。トップバーの左パネルの開閉(`toggle-left`)は無くなったので、左パネルを開く・閉じる手順は手順 LT と `closeLeftPanel` で読み替える(節の ID は機能設計 §23.3)。
- 左パネルの POI の一覧(`poi-row`・`poi-head`・`poi-filter`)は除いた(機能設計 §8.4.5)。POI の一覧は右パネルの POI ツール(機能設計 §26)で読む。

### 2.16. POI の表示の木の試験(FT-2000〜FT-2019)

見本は `site-vantage/e2e/poi-tree.spec.ts`(FT-2003 は `e2e/kke.spec.ts`)。

- POI の印は既定でどれも出ない(機能設計 §33.6)。他の機能のケースで 3D 表示の POI の印を使う手順は、サイトを開いた後に `e2e/support/app.ts` の `showAllPois`(`AppHandle.showAllPois`。手順 LT で `poi` を開いて `poi-tree-all` を入れ、元の節へ戻す)を呼んでから行う。
- 「POI を表示」(`show-pois`)は除いた。それを切る・入れる手順は、`poi-tree-all` を外す・入れるで読み替える。
- 木の行は `poi-tree-group` / `poi-tree-type`(`data-key` はグループが `g<ID>`・グループなしが `ungrouped`、種類が `t<ID>`・種類なしが `untyped`)、その中のチェックは `poi-tree-check`、件数は `poi-tree-count`、見出しの件数は `poi-tree-head`。

### 2.17. 左パネルの選択と開くの読み替え(2026-11-06)

見本は `site-vantage/e2e/left-select.spec.ts`(FT-3800〜FT-3809)。

- 2026-11-06 から、インスタンスとサイトの行を押すのは選ぶだけで、接続する・開くのは行の開くボタン(`instance-open`・`site-open`)かダブルクリックになった(機能設計 §57.2)。これより前に書いたケースの「インスタンスの行を押す」「インスタンスを選ぶ」は接続すること、「サイトを押す」「サイトの行を押す」「サイトを開く」は開くことを指し、行の開くボタンを押すと読み替える(`e2e/support/app.ts` の `selectInstance`・`openSite` が開くボタンを押す)。選ぶだけの操作は `pickInstance`・`pickSite`。
- サイトの情報(`site-info`)は右パネルの区画から左パネルの `site` の節のサブパネルへ移した(機能設計 §57.4)。これより前に書いたケースの「右パネルのサイトの情報を読む」は、手順 LT で `site` を開いて `site-info` を読むと読み替える。

### 2.18. 言語とテーマの切り替えの読み替え(2026-11-06)

見本は `site-vantage/e2e/top-bar.spec.ts`(FT-4000〜FT-4009)。

- 2026-11-06 から、ログイン済みの間はトップバーの言語(`language`)とテーマ(`theme`)のボタンを出さず、名前のボタン(`user-menu`)のユーザーメニューで選ぶ(機能設計 §59.4・§59.5)。これより前に書いたケースの「`language` を押す」「`theme` を押す」は、ログイン済みならユーザーメニューで他方の言語・テーマを選ぶと読み替える(`e2e/support/app.ts` の `toggleLanguage`・`toggleTheme`。ログインしていない間はこれまでどおりボタンを押す)。「`language` の文字を読む」は `languageLabel`(`<html lang>` から「日本語」/「English」)で読む。
- 名前のボタンの名前は IVION の `/api/user` から決める(機能設計 §59.3)。偽 IVION の既定の利用者は氏名もメールも持たないので、これまでどおり `user01` と出る。

### 2.19. 簡易物理と 3D モデルの操作の組み合わせ(FT-4730〜FT-4799・FT-4840〜FT-4843・FT-4885・FT-4886)

ケースは `test-functional/model-physics-ops.yml`・`model-physics-ops-2.yml`・`model-physics-mode.yml`・`model-physics-support.yml` と、節の見た目の FT-4885(`model-physics.yml`。見本は `site-vantage/e2e/model-physics-panel.spec.ts`)。見本の部屋は §2.13 のドールハウス棟・屋根つき棟・斜め仕切り棟で、面はサイト座標で −x 50・+x 62・−y 60・+y 68・床 0(屋根つき棟の屋根 3、斜め仕切り棟の仕切り x + y = 122)。簡易物理の設定は、ケースが示さなければ既定(機能設計 §65.9.1。クリアランス 2 cm・v 1 cm・段差 3 cm)。

- 手順 PH(サイト[, 箱]): 手順 L の後、F1 に手順 G。サイトを開いて落ち着くのを待ち、手順 C(手順 CB の箱は、ケースが示さなければ中心 (56, 64, 1.5)・辺 (12, 8, 3)・yaw 0。ギズモも入れる)。3D モデルの区画を開き、簡易物理の節の本文を開いて(`model-physics-collapse` を押して `aria-expanded` を true にする。節は既定で畳む)、`model-physics-toggle` を入れて `model-physics-status` が構築済みになるまで待つ(上限 60 秒)。視点の向きを上から(`view-orient-top`)にする。
- 形(GLB は `e2e/model-physics.spec.ts` の `cubeGlb` と同じ作り): c1 = 辺 1 m の立方体(原点が中心)、c2 = 辺 2 m の立方体、s2 = 1 m × 1 m × 0.02 m の板(原点が中心)、s5 = 1 m × 1 m × 0.05 m の板、k1 = 辺 1 m の立方体で原点が底面の −x −y の角(頂点の局所の座標が 0〜1)。
- 手順 PC(名前, 形, x, y): 上からの向きで口 `project` が返す床 (x, y, 0) の px を `pickAt` し(kind cloud・z 0.05 未満)、右クリックの「3D モデルを追加」で形の GLB を名前.glb として置き、rows の loaded を待つ。続けてその行を選んでロックを外し、移動のモード・座標系サイト(`model3d-space-site`)・`model3d-move-step` 10(1 cm)にして、`model3d-move-x-plus`・`-minus`・`model3d-move-y-plus`・`-minus` で position の x・y を (x, y) ± 0.01 m に合わせる(± のボタンは止めず落とし直さない。機能設計 §65.7.2)。k1 の (x, y) は原点の位置。
- 手順 PD(ハンドル, 目標[, 回数]): ハンドルの px から、口 `project` で求めた目標の中心の px と今の中心の px の差だけ、回数(既定 20)に分けて動かす。離すかはケースが書く。ハンドルは `gizmoHandles` の `x`・`y`・`z`(軸)、`xy`(XY の面。`model-physics.spec.ts` の `xyHandle` の近似)、`center`(自由移動)、回転の輪の `rx`・`ry`・`rz`(口に足す。要追加)と、尺度のモードの `x`・`y`・`z`。回転の輪は、目標の代わりに「中心のまわりに角 θ 分の弧に沿って」と書く。
- 手順 PS(項目 = 値): `model-physics-settings` を開き、機能設計 §65.9.1 の欄(`model-physics-slide`・`-stack`・`-target-cloud`・`-target-models`・`-outside`・`-fallback`・`-clearance`・`-step`・`-grid`(底面の格子の間隔)・`-support`(支持に要る格子の割合)・`-voxel`・`-mode`)を変える。v・方式を変えたら構築済みまで待つ(上限 60 秒)。
- 方式(`test-functional/model-physics-mode.yml`): 手順 PS(方式 = ビットマップ / 代表点)は v の隣の選択欄 `model-physics-mode` の値を `bitmap` / `points` に選ぶ。状態行の構築済みは、代表点が「索引: 構築済み({count} 点・v {v} cm)」、ビットマップが「索引: 構築済み({count} ボクセル・v {v} cm・ビットマップ)」(機能設計 §65.4)で、count は `model-physics-status` の `data-points` でも読める。口 PHY の `index`(`{ kind, count }`。索引が無ければ null。詳細設計 §65.14)で方式と数を確かめる。
- 手順 PR(制限, 基準点[, 合わせる], 点): 操作のモードを再配置(`model3d-mode-relocate`)にし、`model3d-reloc-limit-horizontal` か `-vertical` を押し、`model3d-reloc-pivot` の `data-pivot`(`origin`・`top`・`bottom`・`pos-x`・`neg-x`・`pos-y`・`neg-y`)を選び、合わせるなら `model3d-reloc-align` を入れ、点の px(口 `project` か `pickAt` で決める)を Ctrl + 左クリックする。移動制限は水平と垂直の 2 つだけで、「なし」は無い。
- 判定 J: 節の本文を開いて(畳んでいれば `model-physics-collapse` を押す)、`model-physics-judgement` の `data-kind`(`hit`・`edge`・`outside`、出ていなければ空)と `data-contacts`。状態行を読むときも同じく先に本文を開く。
- 口 PHY(要追加): レンダラの evaluate で `__siteVantageTestRenderer.physics()` を読み、`overlays`(上掛けのあるモデルの `{id, kind}`。kind は `hit` = 赤、`outside` = 灰)と `contacts`(描いている橙の点の数)を見る。
- 口 PT: レンダラの evaluate で `__siteVantageTestRenderer.physicsTuning({tile?, chunk?})` を呼び、タイルの一辺(m。機能設計 §65.5.3)とキャッシュの塊の大きさ(バイト。機能設計 §65.9.2)を差し替える。次の構築・保存から効き、渡さない項目は今の値のまま。値はレンダラが持つので再起動で既定(10 m 程度・32 MiB)に戻り、再起動の後に効かせるときはサイトを開く前に呼び直す。test-hooks ビルドだけで効く(詳細設計 §65.14)。ドールハウス棟の箱(12 × 8 × 3 m)でもタイル・塊が複数になるよう、ケースは tile 3・chunk 1 MiB を使う。
- 角: Z まわりの角 = 2 atan2(q.z, q.w)、X まわりの角 = 2 atan2(q.x, q.w)(度。rows の quaternion)。c1 を Z まわりに θ 回すと x・y の半幅は 0.5 (|cos θ| + |sin θ|)(30° で 0.683)、X まわりに θ 傾けると y・z の半幅が同じ値になる。
- 止まった位置の許容: 点群の面へは「面 − クリアランス」から手前 0.05 m 以内(越えない)、モデル同士は相手の面から 0〜0.05 m(重ならない)。
- 階(落下先の Z): 偽 IVION の `setSiteModel(150, …)` でドールハウス棟に階 1 つ(`scs_z_min` 0・`scs_z_max` 3)を置く。
- ライブラリ: アイテムの登録は `e2e/model3d.spec.ts` と同じ(`library-add`・`library-add-file`)。ドロップは `library-item` を `view-canvas` の点の px へドラッグする。

### 2.20. スペースクリアの試験(FT-4400〜FT-4449・FT-4820〜FT-4839・FT-4844〜FT-4852・FT-4915〜FT-4917)

ケースは `test-functional/hide-volume.yml`(効き目・入切・保存・枠線)と `test-functional/hide-volume-2.yml`(3D 表示で置いて整える操作)と `test-functional/hide-volume-3.yml`(縞の塗りと塗る範囲)と `test-functional/hide-volume-4.yml`(形状の表示・除去の上限・視点・3D モデルとの同居・2D フロアマップ・確認・ツールチップ)と `test-functional/hide-volume-5.yml`(立体の向き。FT-4820〜FT-4839)と `test-functional/hide-volume-6.yml`(形状編集の上面のハンドルと取っ手。FT-4844〜FT-4849。見本は `site-vantage/e2e/hide-volume-grips.spec.ts`。作成・編集中の点群の見せ方は FT-4850〜FT-4852 で、見本は `site-vantage/e2e/hide-volume-point-display.spec.ts`。2D フロアマップでの表示と編集は FT-4895〜FT-4904 で、見本は `site-vantage/e2e/hide-volume-map.spec.ts`)と `test-functional/hide-volume-7.yml`(追加で置く向き。FT-4915〜FT-4917。見本は `site-vantage/e2e/hide-volume-placement.spec.ts`)と `test-functional/hide-volume-8.yml`(床と同じ高さの縞と底辺・空のときの埋め込みの位置。FT-4945〜FT-4947。見本は `site-vantage/e2e/hide-volume-3.spec.ts`)。見本は `site-vantage/e2e/hide-volume.spec.ts`。形の表・判定の式・保存の検証・幾何の細部(自己交差の判定・高さの換算・頂点の上限・既定の名前の N)は単体試験(`test-unit/hide-volume.yml`)が持つ。

- 部屋: ドールハウス棟(§2.13。ID 150)と、2D フロアマップを使うケース(FT-4446・FT-4895〜FT-4897)の地図棟(§2.12。ID 140)。どちらも部屋はサイト座標 x 50〜62・y 60〜68・z 0〜3 で、−x の壁(x 50)が緑、+x の壁(x 62)が赤、床(z 0)が灰。偽 IVION は `extraSites` に `dollhouseRoomSite()`(足場は `e2e/dollhouse.spec.ts`)か `panoMapSite()`(足場は `e2e/map-crop.spec.ts` の launch。`setSiteModel(140, mapSiteModel())` も呼ぶ)を足して立てる。地図棟の 2D フロアマップは口 F の open が真で maps + tiles が 1 以上になるまで待つ。
- 手順 HR(部屋): 手順 L の後、F1 に手順 G。部屋のサイトを開いて落ち着くのを待ち、手順 RT で `hideVolume` を開く。`view-fit` を押し、視点の向きを上から(`view-orient-top`)にして落ち着くのを待つ。
- 手順 HF(数える視点): `view-fit` を押して落ち着くのを待ってから数える。数え終えたら視点の向きを上からへ戻して落ち着くのを待つ。
- 緑・赤の画素(§2.2 の色の画素の読み替え): 枠線の水色 (0, 229, 255)・マゼンタを壁の色に数えないよう、赤は R が G・B の 4 倍を超える画素、緑は G が R・B の 4 倍を超える画素で数える。
- 口 HO・HS・HH・HG: レンダラの evaluate で `__siteVantageTestRenderer.hideVolume()` を読む(機能設計 §62.9)。
  - 口 HO(枠線): `outlines`(描く順に立体ごとの id・segments(線分の数)・points(向きを掛けた底面の頂点、続いて上面の頂点のサイト座標 [x, y, z])・origin・orientationDeg・color(水色かマゼンタ)・widthPx)と `preview`(`{id, segments, points, origin, orientationDeg, color, widthPx: {bottom, rest}}`。セッションの形を出していなければ null)。
  - 口 HS(セッション): `session`(無ければ null)。`kind`(`create` / `edit`)・`targetId`・`placed`・`mode`(`move` / `rotate` / `relocate` / `shape` / `attributes`)・`space`(`site` / `object`)・`shape`(`rect` / `polygon` / 置く前は null)・`origin`・`orientationDeg`・`vertices`・`bottom`・`top`(局所座標)・`points`(底面の頂点に続けて上面の頂点の、向きを掛けたサイト座標 [x, y, z])・`modelOrigin`・`boxCenter`(サイト座標)・`level`(「水平にする」の入切)・`name`・`selected`(選んだ頂点の番号か null)・`saveBlock`([保存]を押せない理由の名前 `notPlaced` / `invalidShape` / `nameEmpty` / `nameTooLong`。押せれば null)・`notice`(`intersect` / `vertexLimit` / `minVertices` か null)・`shortcutsEnabled`・`topFill`(上面を塗っているか)・`dragging`(`corner` / `vertex` / `mid` / `height` / `gizmo` か null)。底面が水平な立体(向きの X・Y の角が 0)では、サイト座標の頂点 sv = `points` の底面の頂点の x・y、底面 sb・上面 st = `points` の底面・上面の z と読む。矩形の中心は sv の平均、幅・奥行は頂点 0→1・1→2 の長さ、向き θ は頂点 0 から頂点 1 への向きの角(+ は上から見て反時計回り)。
  - 口 HH(ハンドル): `handles`(`[{kind, face, index, x, y, selected}]`。`kind` は `corner` / `vertex` / `mid`、`face` は `bottom` / `top`、x・y は `view-canvas` の左上からの px。形状編集でなければ空)と `grip`(出している取っ手の `{face, index, hovered, vertical: {x, y}, rotate: {x, y}}`。`hovered` は `vertical` / `rotate` / null。出していなければ null)。ケースの書き方は、矩形の角 `(−,−)`・`(+,−)`・`(+,+)`・`(−,+)` が corner の index 0〜3、「頂点 i」が vertex の index i、「中点 i」が mid の index i(頂点 i と i + 1 の間)で、面を書かなければ底面(`face` が `bottom`)、「上面の (+,+)」のように書けば上面。「高さ」は上面の隅・頂点に載せて出した垂直変形の取っ手(手順 HD)。
  - 口 HN(点群の見せ方): `points`(`{insideOnly, highlight, blocked, applied: {insideOnly, highlight}}`)。insideOnly・highlight は設定の 2 つのチェックの値、blocked は押せない理由(`panorama` か null)、applied は 3D 表示が今当てている見せ方(作成・編集中の立体を置いていなければ 2 つとも偽)。
  - 口 MH(2D フロアマップのスペースクリア): 口 F の `drawn.hide`。置いた後だけ `{level, outline, handles, rotate, gripHover, drag}` で、`outline` は輪郭の px、`handles` は `{kind, index, x, y, selected}`(`kind` は `corner` / `vertex` / `mid`)、`rotate` は回転の取っ手の中心 `{x, y}` と付け根 `base`、`drag` は地図のドラッグの種類(`corner` / `vertex` / `mid` / `rotate` / `inside` か null)。px は `floor-map-canvas` の左上からの CSS px。地図の 1 px の m は `drawn.view.height ÷ drawn.size[1]`(地図の回転 0 では +x が右・+y が上)。見本は `site-vantage/e2e/hide-volume-map.spec.ts`。
  - 口 HG(ギズモと姿): `gizmoHandles`(口 `model3d()` と同じ形。ケースの「ギズモの x」などは §2.19 の手順 PD の名前)・`plate`(基準面の板を出しているか)・`axes`(再配置の XYZ 軸を出しているか)・`hoverId`(ホバーの立体の ID)・`proxy`(ギズモの代理の `{position, orientationDeg}` か null)・`panel`(`{dock, x, y, width, embedHeight, shown}`。ケースの「姿」は `shown`(`float` / `embed` / 出していなければ null)、「窓の位置」は x・y(3D 表示の左上からの px))。
- 区画: data-testid は機能設計 §62.3 の表(行の除去 `hide-volume-toggle`・形状の表示 `hide-volume-outline-toggle`・知らせの行 `hide-volume-notice` など。押した状態は `aria-pressed`)。行の中の部品は `hide-volume-row` の中で引く。
- ツールチップ: 引き金にポインタを載せて 1200 ms 待ち、`document.body` の `sv-tooltip-bubble` の文を読む(1 つずつ。読んだらポインタを外す)。押した直後のボタンはポインタが載ったままで pointerenter が来ないので、読む前にいったんポインタを外してから載せ直す。`title` 属性は使わない。
- 判定 HW(立体を見る視点。機能設計 §62.3): 立体の箱(立体の隅(下記)を全部包む、サイトの軸に沿った箱。回していない立体では頂点の外接矩形 × 底面〜上面)の中心 C について、口 D の view の仰角が 45° の見下ろし(±0.5°)、C の project の px が view-canvas の中央(±2 px)、C と position の距離が 1 m 以上、立体の隅の px がどれも view-canvas の中。「(向き)」とあれば、C から position への水平の向きが移る前と同じ(±0.5°)ことも見る。
- 操作パネルの宿: 埋め込み `hide-volume-embed`(分割ハンドル `hide-volume-embed-split`。見出しの題 `hide-volume-ops-title`・フローティングにする `hide-volume-panel-float`・閉じる `hide-volume-ops-close`)と、窓 `hide-volume-floating`(`data-x`・`data-y` に位置。移動ハンドル `hide-volume-floating-head`・右パネルへ埋め込む `hide-volume-panel-dock`・閉じる `hide-volume-floating-close`)。ケースの「×」は出ている宿の閉じるボタン。
- 操作パネルの中(宿の中で引く): ショートカット `hide-volume-mode-{move|rotate|relocate|shape|attributes}`(送り `hide-volume-mode-prev`・`-next`・`-expand`)、案内文 `hide-volume-guide`、座標系 `hide-volume-space-site`・`hide-volume-space-object`、移動 `hide-volume-move-step`(mm。10 cm は 100)・`hide-volume-move-preset`・`hide-volume-move-{x|y|z}-{plus|minus}`、回転 `hide-volume-rotate-step`(°)・`hide-volume-rotate-preset`・`hide-volume-rotate-{x|y|z}-{plus|minus}`、再配置 `hide-volume-reloc-limit-{vertical|horizontal}`・基準点 `hide-volume-reloc-pivot`(値は §2.19 の手順 PR と同じ `origin`・`top`・`bottom`・`pos-x`・`neg-x`・`pos-y`・`neg-y`)・水平にする `hide-volume-reloc-level`・選択面に合わせる `hide-volume-reloc-align`、選んだ点を削除 `hide-volume-delete-point`、領域をポリゴンにする `hide-volume-convert-polygon`、名前の欄 `hide-volume-name-input` と欄の下の文 `hide-volume-name-error`、知らせ `hide-volume-ops-notice`、下端 `hide-volume-cancel`・`hide-volume-save`。押せるかは `aria-disabled`、理由はツールチップで読む。
- 手順 HA(p): 口 P の `project` で p を画面へ写し、その px で `pickAt` を読む(kind が cloud で p から 0.05 m 以内であること)。当たった点を q と控え、同じ px を右クリックして `view-menu-hide-volume` を押し、`session.placed` が真になるまで待つ。
- 手順 HB(p): `hide-volume-add` を押して `session.placed` が偽になるまで待ち、p の px の `pickAt` で q を控え、同じ px を左クリック(押して動かさずに離す)して `session.placed` が真になるまで待つ。
- 手順 HJ(手順, p): 壁の点は 0.15 m の格子なので、手順 HA か HB の pickAt の当たりを p から 0.3 m 以内として行う(ほかは同じ)。
- q の矩形: `shape` が `rect` で、sv が (qx − 1, qy − 1)・(qx + 1, qy − 1)・(qx + 1, qy + 1)・(qx − 1, qy + 1) の順、sb qz、st qz + 1(±0.01 m)。
- 手順 HD(h, t[, 離さずに]): 口 HH の h(「ギズモの x」などは `gizmoHandles`)の px で左ボタンを押し、口 P の `project` で求めた t の px まで 10 回に分けて動かして離す。「離さずに」とあれば離さない。
- 手順 HK(面, i): 隅・頂点(面, i)のハンドルの px へマウスを動かし(ボタンは押さない)、口 HH の `grip` がその面と番号になるまで待つ(取っ手を出す)。「取っ手(面, i, 垂直変形 / 回転)」は手順 HK の後の `grip.vertical` / `grip.rotate` の px。
- 手順 HD の「高さ」: 上面の隅・頂点のうち、取っ手まで画面に収まる(view-canvas の端から 70 px 以上内側)もので view-canvas の中央に最も近いものに手順 HK を行い、その垂直変形の取っ手の px で押し、その隅を局所の Z の向きに t の局所の Z の高さまで動かしたときの画面の差(口 P の `project` で写した差)だけ動かして離す(t の局所の x・y は見ない)。
- 手順 HM(緑の壁を囲む。前半は手順 HE): 手順 HA((50.5, 64, 0))、手順 HD((−,−), (qx − 1, 59.5, qz))、手順 HD((+,+), (qx + 1, 68.5, qz))。視点の向きを鳥瞰(`view-orient-bird`)にして落ち着くのを待ち、手順 HD(高さ, (qx, 64, 3.5))。口 HS の sv・sb・st を V0 と控えて `hide-volume-save` を押し、視点の向きを上からへ戻して落ち着くのを待つ。保存した行は除去・形状の表示とも切り。
- 手順 HE(緑の壁を囲んで止める): 手順 HM の `hide-volume-save` を押す前まで(セッションは置いた後のまま、視点は鳥瞰)。
- 手順 HP(緑・赤・マゼンタを数える): `view-fit` を押して落ち着くのを待ち、緑・赤(上の読み替え)とマゼンタ(R・B が 150 を超え G が 80 未満の画素)を数える。視点の向きは戻さない。
- 点群の表示の区画(操作パネルの中): `hide-volume-point-display`(2 つを包む要素 `hide-volume-point-display-checks`。押せない理由はこの要素のツールチップで読む)・`hide-volume-points-inside-only`・`hide-volume-points-highlight`(checkbox。押せるかは `aria-disabled`)。設定は settings.json の `panels.hideVolume.pointsInsideOnly`・`pointsHighlight`。
- 手順 HV(n, m): 手順 L の後に F1 に手順 G を行ってアプリを閉じ、settings.json の `hideVolumes` に F1・ドールハウス棟の行を置く。立体 i(0〜n − 1)は id `hv-e2e-<i>`・name `V<i>`・shape `rect`・vertices (51 + 0.15i, 61)・(51.1 + 0.15i, 61)・(51.1 + 0.15i, 61.1)・(51 + 0.15i, 61.1)・bottom 5・top 5.1・enabled は i < m。手順 L をやり直して手順 HR の残りを行う。
- hideVolumes: `user-data` の settings.json の `hideVolumes`(インスタンスの ID・サイトの ID・立体の列の行。機能設計 §62.8)。「F1・ドールハウス棟の行」は `instances` の F1 の ID と ID 150 の行。立体の頂点・底面・上面をサイト座標の値(V0・q の矩形など)と比べるときは、隅(下記)で写した sv・sb・st で読む。
- 手順 MW: 撤去した FT-4404 だけが使う(地図の立体の px。口 F の `drawn.hides` は今は無い)。
- 塗り(FT-4430〜): トグル `hide-volume-fill`(`aria-pressed` が真 = 全面)。設定は settings.json の `panels.hideVolume.fill`。口 HL は `hideVolume().fill` の `mode`(`bottom` / `all`)と `faces`(項目ごとに `{id, preview, bottom, top, sides}`。`top` は `none` / `stripe` / `plain`(水色の面))。
- 黄の画素は R と G がともに B より 40 以上大きい画素(枠線の赤・壁の緑・床の灰を数えない)、黒の縞の画素は黄でなく R・G・B の差が 30 以内で、輝度が手順 HY の外側の床の平均の 0.85 倍未満の画素。
- 手順 HY(範囲): 範囲を口 P の `project` で px の多角形に写し、その中の `view-canvas` の画素を数える。「底面の内側」は底面の多角形を 0.1 m 内側へ縮めた範囲、「底面の外側」は 0.1〜0.4 m 外側の帯、「箱」は立体の 8 隅の px の凸包、「p の 0.4 m 角」は p を中心とする水平な 0.4 m 四方。
- 手順 HU(p): 手順 HA(p) の後、`hide-volume-mode-move` で `hide-volume-move-step` を 100 にして `hide-volume-move-z-plus` を 1 回押し(底面 qz + 0.1)、`hide-volume-save` を押して行の `hide-volume-toggle` と `hide-volume-outline-toggle` を入れる。
- 向きの語(FT-4820〜。機能設計 §62.15):
  - R(a): `orientationDeg` a = [ax, ay, az] の回転 Rz(az)·Ry(ay)·Rx(ax)。Rx(θ) などは軸の正の側から見て反時計回りに θ 回す回転。「R が M」は 9 要素が ±0.001 で一致すること。
  - 隅: 局所の点 p のサイト座標 origin + R(a)·p。底面の隅は局所の頂点 (x, y, bottom)、上面の隅は (x, y, top)。「立体の隅」は両方の全部。
  - q の箱: 手順 HA の後の形。`origin` が q、`orientationDeg` が [0, 0, 0]、`vertices` が (−1, −1)・(1, −1)・(1, 1)・(−1, 1)・`bottom` 0・`top` 1(±0.001)、`boxCenter` が q + (0, 0, 0.5)。
  - 手順 HQ(ボタン, n[, site]): `hide-volume-mode-rotate` を押し、座標系(既定は `hide-volume-space-object`、site とあれば `hide-volume-space-site`)を押して、`hide-volume-rotate-<ボタン>`(`x-plus` など)を n 回押す。回転量は既定の 15°。
  - 手順 HT(立体…): 手順 L の後に F1 に手順 G を行ってアプリを閉じ、settings.json の `hideVolumes` に F1・ドールハウス棟の行を置く(ほかの行は書かない)。立体は id `hv-t-<名前>`・name <名前>・`version` 2・`origin`・`orientationDeg`・shape・vertices(局所)・bottom・top・enabled をケースの値で書く。ケースが「版なし」と書いた立体は `version`・`origin`・`orientationDeg` を書かず、vertices・bottom・top をサイト座標で書く。手順 L をやり直して手順 HR の残りを行う。
  - 丸めの確かめ: 「1e-6 の倍数」は値 × 10⁶ と最も近い整数の差が 0.001 以内(「1e-4 の倍数」は × 10⁴ で同じ)。
  - 当たる / 当たらない(床の点 F): F の px の `pickAt` が kind cloud で F から 0.05 m 以内なら当たる、それ以外(null を含む)は当たらない。視点は上から。
  - 範囲の画の比較: F を中心とする水平な 0.2 m 四方を手順 HY で写した px の多角形の中だけで、§2.2 の画の比較をする。

## 3. 方針

- 機能試験は画面から見える振る舞いと、偽 IVION の要求の記録・`user-data` のファイルを判定に使う。
- 分担: LOD の重みと打ち切りの式、メモリの予算の値、Morton の復号と属性の読み飛ばし、座標の式の数値、カメラの量の値、待ち行列の上限(`busy`)、受け口の送信元の検査(サブフレーム・worker)、大きさの変化での LOD の選び直しは単体試験([test-unit.md](test-unit.md))が持つ。
- 分担: 性能(30 秒・30 fps)、メモリの上限の実測、実 IVION の承認によるログイン、Windows のパッケージの起動と実機の見た目・操作感は総合試験([test-system.md](test-system.md))が持つ。開発のコンテナはソフトウェア描画なので、機能試験では速さを判定しない。
- 実 IVION では同じ状況を作れない失敗系は偽 IVION で、実データの形式への適合は kke で見る。
- 分担(部材の当てはめ・オブジェクト化): 機能試験は正常系の基本の流れだけを持ち、寸法は部材・塊の見分けに足る幅(±0.05 m など)で見る。精度の合格線(AC-528・AC-529・AC-638)は単体試験、異常系・取り消し・負荷・ビューワでの目視は後の段(総合試験を含む)で足す。
- 分担(キャッシュ): 追い出しの順序の細部、ストレージの空きの不足、索引と台帳の書き込みの間隔と壊れた行、PIN の門の予算、キーと版の求め方は単体試験が持つ。キャッシュの効き目(2 回目の表示の速さ)は総合試験が持つ。
- 分担(メッシュ化・タイル化): 膜・点群との距離・面の表裏・継ぎ目・粗さの段の面の数の合格線、Poisson 法の再現性、格子とボクセルと深さの自動の値は単体試験が持つ。時間・メモリ・フレームの時間と実物のデータの品質は総合試験が持つ。機能試験は今は正常系の基本だけを持ち、異常系と負荷は後の段で足す。
- 画面の部品がまだ無い振る舞いのケースは `status: draft` で置き、部品ができたら手順を書いて active にする。

## 4. 最新の実施状況

結果の正は [`test-functional-results.yml`](test-functional-results.yml)(ケースごとの結果と `meta.last_run`)。ここには要約だけを書く(3 行以内。実施のたびに上書き)。

- 最終実施: 2026-11-22(移動のギズモに添える水平の回転の 2 件: 新設 FT-4853・FT-4854、既定 ON の回帰 FT-4734・FT-4739・FT-4840。ローカルの Electron + 偽 IVION の Alpha 現場・ドールハウス棟・簡易物理の部屋。描画は SwiftShader)
- 合否: 5 件中 pass 5 / fail 0 / blocked 0(どれも 1 回目で pass)
- タスク: [20261115-site-vantage-hide-volume-gizmo-horizontal-rotate](../../tasks/done/20261115-site-vantage-hide-volume-gizmo-horizontal-rotate.md)
- 最終実施(簡易物理の索引の方式): 2026-11-08(新規 FT-4781〜FT-4790 と回帰 FT-4700〜FT-4709 の 20 件。ローカルの Electron + 偽 IVION のドールハウス棟・斜め仕切り棟。描画は SwiftShader)。合否は 20 件中 pass 20 / fail 0 / blocked 0(e2e/model-physics-mode.spec.ts・model-physics.spec.ts。FT-4788 の底の下限を 0.366 v へ補正)。タスク: [20261108-site-vantage-physics-index-bitmap](../../tasks/done/20261108-site-vantage-physics-index-bitmap.md)
- 最終実施(簡易物理の索引のタイル単位の構築と塊の読み書き): 2026-11-08(新規 FT-4791〜FT-4794 と回帰 FT-4781〜FT-4790・FT-4700〜FT-4709 の 24 件。ローカルの Electron + 偽 IVION のドールハウス棟・斜め仕切り棟。描画は SwiftShader)。合否は 24 件中 pass 24 / fail 0 / blocked 0(e2e/model-physics-mode.spec.ts・model-physics.spec.ts。FT-4783・FT-4792・FT-4794 は、キャッシュを読む間の段階の無い「構築中 0%」を作り直しと区別する判定へ補正して流し直した)。タスク: [20261108-site-vantage-physics-index-tiled-build](../../tasks/done/20261108-site-vantage-physics-index-tiled-build.md)
- 最終実施(簡易物理のドラッグが重い不具合の修正の回帰): 2026-11-08(FT-4700〜FT-4709・FT-4730〜FT-4794 の 75 件を e2e/model-physics.spec.ts・model-physics-mode.spec.ts・model-physics-ops.spec.ts・model-physics-ops-2.spec.ts そのままで。ローカルの Electron + 偽 IVION。描画は SwiftShader)。合否は 75 件中 pass 75 / fail 0 / blocked 0(FT-4749 は通しの 1 回目で落ち、単独の流し直し 2 回で pass の間欠)。タスク: [20261108-site-vantage-physics-drag-slow](../../tasks/done/20261108-site-vantage-physics-drag-slow.md)
- 最終実施(スペースクリア): 2026-11-06(FT-4404・FT-4406 だけ: ローカルの Electron + 偽 IVION の地図棟。描画は SwiftShader)
- 合否(スペースクリア): FT-4404・FT-4406 は 2 件中 pass 2 / fail 0 / blocked 0(e2e/hide-volume.spec.ts、見本 2 件を含め 4 テスト pass)
- タスク(スペースクリア): [20261106-site-vantage-hide-volume-outline](../../tasks/done/20261106-site-vantage-hide-volume-outline.md)
- 最終実施(スペースクリアを 3D 表示で置いて操作パネルで整える): 2026-11-08(FT-4400〜FT-4406・FT-4410〜FT-4428・FT-4505 の 27 件。ローカルの Electron + 偽 IVION のドールハウス棟・地図棟・計測の棟。描画は SwiftShader)。合否は 27 件中 pass 20 / fail 7 / blocked 0(e2e/hide-volume.spec.ts・hide-volume-2.spec.ts・project-explorer.spec.ts。fail 7 件はすべてセッションの間に視点の向きの選択肢が押せない不具合で、回避の後の期待は満たした)。タスク: [20261108-site-vantage-hide-volume-mmview2-ops](../../tasks/done/20261108-site-vantage-hide-volume-mmview2-ops.md)

レビュー記録・実施記録の本体はこのファイルに置かない(規約 writing-conventions.md §6)。
