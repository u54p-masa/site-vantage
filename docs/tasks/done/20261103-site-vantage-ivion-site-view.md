---
id: 20261103-site-vantage-ivion-site-view
type: feature-add
title: SiteVantage — Electron + Angular 22 の骨格と、IVION のサイトの点群表示
feature: site-vantage
target: site-vantage/(新規)
status: doing
created: 2026-11-03
issue: "2026-11-03 のユーザー指示「bundle-editorと同様にElectron+Angular22でmmview2と同じように実装します。mmview2と同様のUIデザイン。日本語と英語対応、ダークとライト対応。トップバー、右パネル、中央パネル、左パネル。IVIONに接続してREST API(+IVIONが使っているHTTP通信)+PointStreamingAPIで選択したIVIONインスタンスの選択したサイトを表示できるようにしたい」「フォルダは site-vantageで」"
interactive: false
upstream_model: opus
flow: impl-first
---

# SiteVantage — Electron + Angular 22 の骨格と、IVION のサイトの点群表示(機能追加)

## 1. やりたいこと

SiteVantage は、IVION の点群・パノラマ・POI(将来は 3DGS)をデータソースにしてローカル PC で分析するデスクトップツールである。本タスクは最初の段階として、アプリの骨格を作り、選んだ IVION インスタンスの選んだサイトの点群を表示する。

## 2. 決定事項(ユーザーの指示と、オーケストレータが置いた前提)

ユーザーの指示:

- 置き場は `site-vantage/`(リポジトリ直下)。Electron + Angular 22。開発は `site-vantage` ブランチで行い、当面 main へマージしない。
- UI デザインは mmview2 と同じにする(bundle-editor の独特のデザインにしない)。日本語・英語、ライト・ダークに対応する。
- 画面の構成はトップバー・左パネル・中央パネル・右パネル。
- IVION の REST API と、IVION が使う HTTP 通信、Point Streaming API で表示する。

オーケストレータが置いた前提(ユーザーが後で変えられる):

- 意匠の正は `ng-apps/projects/lib/styles/_tokens.scss` と `_base.scss` を相対パスで直接 `@use` して共有し、値を写さない。トップバーは `lib-app-header`(帯 26px)の意匠に合わせる。テーマは `:root.dark`、初期値は OS の設定、切り替えは保存する。言語は Transloco で `ja` / `en`。
- 左パネルはインスタンス・サイト・データセット。中央は 3D 表示。右パネルは表示の設定(点の上限・点の大きさ)とサイトの情報。左右のパネルは開閉と幅の変更ができ、保存する。
- 通信はすべてメインプロセスで行う(IVION の CORS は `app://` を許可しない。2026-11-03 に kke インスタンスで実測)。トークンをレンダラへ渡さない。refresh token は `safeStorage` で暗号化して保存し、暗号化できない環境ではメモリにだけ持つ。
- ログインは公式の mandate 方式(既定のブラウザで承認。SSO もここで通る)。パスワードをアプリで扱わない。
- 点群: `GET /api/sites`、`GET /api/site/{id}/datasets`、署名付き URL、`cloud/metadata.json`・`hierarchy.bin`(proxy を辿る)・`octree.bin` の Range 取得、Brotli、Morton、可視性の属性、`affine_ref_sys` の `site_transform`。解凍はメインの非同期 zlib、Morton の復号はレンダラの Web Worker。LOD と保持の考え方は bundle-editor の `LodSelector` / `NodeCache`(IVION に合わせた式)を写す。
- 配布確認のため Windows 版のパッケージの手順(bundle-editor の `package:win` 相当)も置く。

スコープ外(次の段階): パノラマ、POI、3DGS、分析機能、bundle の読み書き、パスワードでのログイン。

参照: [Point Streaming API Usage Guide](https://knowledge.navvis.com/docs/point-streaming-api-usage-guide)

## 3. フェーズ(上から順に。完了したら [x])

- [ ] 1. 要件定義(`requirements-author`)
- [ ] 2. 機能設計(`functional-designer`。UI イメージを draw.io で)
- [ ] 3. 上流レビュー(Codex・1 回)+ 指摘反映
- [ ] 4. 詳細設計 + 単体試験仕様
- [ ] 5. 実装 → 単体試験
- [ ] 6. 総合試験仕様 + レビュー(Codex・1 回)→ 機能試験仕様
- [ ] 7. 機能試験・総合試験
- [ ] 8. 完了処理(`main` へはマージしない)

## 4. 記録

- 試験仕様の順序(`flow`)と理由: impl-first。UI を伴い、実物を見て判断する論点が多い。
- 壁打ち: `interactive: false`。ユーザーが自律実行を前提にしているので、§2 の前提を置いて進め、完了時に一覧で報告する。実物レビューはユーザーの判断に残す。
- モデル: 上流の清書は opus(ユーザーの方針でサブエージェントに fable を使わない)。

### 4.1. レビュー記録

- 上流レビュー(upstream: requirements + functional-design)1 回目。Codex gpt-6-sol、effort high。総合判定 REVISE(blocker 1・major 10・minor 3)。
  - blocker: octree.bin の Range 要求に 200 が返ると全体を受けてから切り出す設計(REQ-10・§4.1 / 設計 §4.5)。206 検証と 200 の中断を要する。
  - major: (2) メモリ予算が保持点数だけで、同時取得・解凍・worker・IPC・GPU の一時コピーに合計上限が無い。(3) 初期視点が全データセットの dataset:open 完了待ちで、遅延・失敗に弱い。(4) サイト切替・ログアウト後に返る古い応答(バイト列・worker 結果・GPU 登録待ち)への世代照合が無い。(5) 座標復元と site_transform の適用順・精度が未定義(公式は変換後にサイト変換)。(6) 「LOD を IVION にそろえる」の検証方法が無く、箱判定と球判定の記述が食い違う。(7) AC-31/32 の測定条件・メモリ上限値が無く判定できない。(8) IPC 境界の防御(呼出元ウィンドウ・主フレーム、要求数、範囲と階層情報の結び付け)が不足。(9) refresh 失敗を一律無視しており、通信障害と更新拒否を区別していない。(10) 承認の拒否と期限切れを区別する AC-6 が validate の 3 値(authorized/exchanged/expired)では保証できない。(11) 対応 IVION バージョン(11.9.5 以降)・encoding・必須属性の適合判定が無い。
  - minor: (12) 「mmview2 と同じ意匠」の受入の範囲が曖昧。(13) instance-dialogs.png の URL 入力例が https で始まるのに https エラーが出ている。(14) 機能設計にプログラム段階の数値(3px・20 ノード・二分ヒープ等)があり、同じ流れの繰り返しもある。
  - 要確認: point_cloud_type=POTREE2 は公式ガイドに列挙値が無い(実応答で確認)。可視性ノードと点群ノードの対応・点数が違う場合の判定単位。署名付き URL のオリジンを無条件に信頼してよいか。
- 総合試験(test-system)レビュー 1 回目。Codex gpt-6-sol、effort medium。総合判定 REVISE(blocker 1・major 10・minor 3)。要件 ID(REQ-1〜22・AC-1〜43)と req_ref の突き合わせは両方向とも穴なし。
  - blocker: ST-2・ST-5 は試験用アカウントでは実 IVION の承認を完了できず blocked になりうる(AC-4・AC-38 が未判定)。
  - major: (2) ST-2 の「拒否の操作があれば」は実画面に拒否が無く実行されない。ST-13 の拒否は偽 IVION 固有で実画面の証拠にならない(AC-6)。(3) ST-4 の実 IVION refresh token の入手手順が無い(AC-7)。(4) ST-S7 が要件で許される署名付き URL の別オリジンを拒否する期待になっている。(5) ST-P4・P5 では AC-32 の 1 GiB と 4 GiB を個別に判定できない。(6) ST-P1〜P3 の回線・GPU・反復条件が不足し、requestAnimationFrame 回数は描画フレーム数と一致しない。(7) ST-44・45 は表示済みの状態からの失敗を見ておらず REQ-20 の「消さない」が未検証。(8) ST-34 は遅延データセットが加わった際の視点の収め直しを見ない(REQ-14)。(9) ST-S5 が偽 IVION の記録の本文を検索するが記録は本文を持たない。(10) ST-S1・S2 の秘密情報の不在確認が網羅的でない(AC-33)。(11) ST-S9 のプロセス間の口の検証が少数の不正値のみ。
  - minor: (12) ST-3・6・36 の比較が任意で主観的。(13) ST-43 の接続先 1 件の作成手順が無い。(14) blocked の扱いで関連 AC を受入判定からどう扱うか未定義。

### 4.2. 機能試験・総合試験の不合格の原因と対処(デバッグ者、2026-11-03)

- FT-74: 原因は `SiteService.shownCount` が `visible` だけを数え、準備に失敗した行も表示中に数えていたこと。対処は機能設計 §2.4.4・詳細設計 §5.4 に「準備の失敗を除く」を足し、失敗の行を数えないようにした(UT-294 に見出しの数を追加)。確認: FT-74 の E2E で失敗の間 1 / 5、再試行の後 2 / 5。
- ST-38: 原因は状態行(`status-line.ts`)のテンプレートが区切りの「・」を辞書を通さずに書いていたこと。対処は辞書に `view.separator`(ja「・」、en「· 」)を足して引く(UT-378)。確認: ST-38 の E2E が通過。
- FT-78・ST-S7 観測 2: 原因は `checkSignedUrl` が試験の口 ALLOW_LOOPBACK_HTTP の下で、インスタンスと別のオリジンの `http://127.0.0.1` を通していたこと。対処は詳細設計 §3.4・§5.3 に「試験の口は署名付き URL の検証を緩めない」を書き、引数ごと例外を外した(UT-380)。偽 IVION は同じオリジンで返すので影響しない。
- FT-78 のリダイレクトで blocked が増えない: 原因は `blocked()` が `NetworkGuard`(レンダラのセッション)だけを数えていたこと。対処は詳細設計 §3.4・§5.9 を改め、`OriginAllowlist` も取り消しを数えて和を返す(UT-196・UT-200)。確認: FT-78 の E2E でリダイレクトの blocked 4、偽 CDN への要求 0。
- FT-71・FT-75: 原因はアプリでなく Chromium のネットワーク層。偽 IVION の記録に接続ごとの通番(`socketRequestIndex`)を足して確かめ、drop を当てた要求が使い回した接続(通番 3)で、2 ms 後の 2 本目が新しい接続(通番 0)だった。使い回した接続が応答の前に切られると Chromium は同じ要求を黙って送り直す。対処は偽 IVION 側で、drop が効く間は空きの接続を閉じて `Connection: close` を付ける。確認: FT-71 の drop は 1 本、FT-75 の drop は 4 本(すべて通番 0)。
- FT-51: 原因は試験の足場。偽 IVION は API とデータが同じオリジンで、D1 の octree.bin を全部 hold にすると Chromium の 1 ホストあたりの接続 6 本が埋まり、sites と refresh_access_token の要求が送られないまま止まっていた(記録に /api/ の要求が 0 本、hold を解いた後に拒否が起きていた)。拒否 → `onSessionLost` → `siteClose` の取り消しは正しく動く。対処は hold を 2 本に限る(仕様の前提も改めた)。確認: FT-51 の E2E が通過(拒否の側も hold の 2 本が切られる)。
- ST-P5: 原因は試験データ。1 点 24 バイト(position 16・rgb 8)なのに 18 で割っていて 1 ノードが 80 MiB になり、1 要求の上限 64 MiB を超えて口の検証で拒まれ、octree の要求が 1 本も出なかった(予算の判定の不具合ではない)。対処は 60 MiB に収まる点数にした。確認: ST-P5 の E2E が通過(inFlight 最大 0.923 GiB、同時の要求 6 本、deferred 6→205)。
- FT-86: CSP の `connect-src 'self'` は機能設計 §1.4 のとおりで、アプリは blob:・data: を fetch しない。仕様の側を直し、blob:・data: は Image で読めることを見る形にした。
- 仕様の改め: FT-5(比べる要素を `.cmd-btn` の高さ・`.check-row` の高さ・`.right-panel-header` の文字の大きさに決め、SiteVantage の `.cmd-btn` を 26px にそろえた。UT-379)、FT-50(点数の減少を必須、画の差 > 0 を補助)、FT-62・ST-28(偽 IVION の密なサイトで作る。`denseSite` を `extraSites` で足す。900 万点では SwiftShader が GPU のメモリ不足になり上限を自動で下げたので、Dense 群 300 万点・S-D は D1 300 万点と D2・D3 各 100 万点にした)、ST-34(28 秒)、ST-S7 観測 1(CSP の違反を見る)、ST-44(更新待ちの再試行は一覧を読み直さないのが設計どおり。再取得はサイトの再読み込みで起こす)、ST-9・15・19・S3(`password-store.cjs` を使い `run-ft.sh --env-k` で流す)。

### 4.3. 後で設計に入れる判断(2026-11-03、推奨案で決定)

- 署名付き URL がインスタンスと同じオリジン(HTTP/1.1)のとき、ノードの読み込みが Chromium の 1 ホスト 6 本の接続を占め、API とトークン更新が待たされうる。対処として、データのオリジンが API と同じときは、ノードの同時の読み込みをそのオリジンで 4 本までに抑え、2 本を API に残す。設計(§3・§5 の読み込みの予算)に入れ、同じオリジンで読み込みが詰まっている間もトークン更新が送られることを見る機能試験を足す。異常系・負荷の試験をまとめて行う回で扱う。
- ST-28 の手順の待ち(`waitSettled`)は、計測のブランチで直した待ち方(データセットの準備中は落ち着いていないとみなす)を取り込んだ後に流し直す。
