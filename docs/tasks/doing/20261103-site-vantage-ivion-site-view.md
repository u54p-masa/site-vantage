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
