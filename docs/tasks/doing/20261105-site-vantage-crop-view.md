---
id: 20261105-site-vantage-crop-view
type: feature-modify
title: SiteVantage — クロップ中の視点を bundle-editor にそろえ、トップ・サイド・ボトム・バードの向きのボタンを入れる
feature: site-vantage
target: site-vantage/(renderer の 3D 表示のクロップ中のカメラ・ロケーションマーカー、向きのボタン)
status: doing
created: 2026-11-05
issue: "2026-11-05 のユーザー指示「クロップ中のビューはbundle-editorと同じようにして、トップ・サイド・ボトム・バードビューの機能もいれて」"
interactive: false
upstream_model: opus
flow: impl-first
---

# SiteVantage — クロップ中の視点と向きのボタン(機能の修正・改造)

## 1. やりたいこと

クロップ中の 3D 表示の見え方を bundle-editor(BE)の点群表示のクロップにそろえ、BE の視点の欄の向きのボタン(トップ・ボトム・サイド・バード)を 3D 表示の右上の道具に入れる。作業は `site-vantage-crop-view` ブランチ(worktree `.claude/worktrees/sv-cropview`)で行う。

## 2. 決定事項

- 推奨案で進める(オーケストレータの指示)。正常系の主なケースだけを試す。総合試験仕様・Codex のレビュー・負荷・異常系は後回し。
- 既存のクロップの E2E は FT-400・FT-423 だけを流す。

## 3. フェーズ(上から順に。完了したら [x])

- [x] 1. BE のクロップ・向きのボタンの確認 — BE の `cloud-preset.ts`・`view-controller.ts`(`toggleCrop`・`orient`)・`crop-box.ts`・`crop-layer.ts`・`view-bar.ts`・`bar-icon.ts` と BE 機能設計 §2.10.4〜§2.10.8 を読んだ(BE は起動していない)。揃えた点・違えた点は機能設計 §45.1 の表
- [x] 2. 要件・機能設計・詳細設計 — 要件 §3.45(REQ-800〜REQ-802・AC-1240〜AC-1244。REQ-51 の一文を改めた)、機能設計 §45(§9.1 のカメラの行と §9.5 の視点の操作を改めた。UI イメージ ui/crop-view.drawio)、詳細設計 §45
- [x] 3. 単体試験仕様と正常系の機能試験仕様 — test-unit/crop-orient.yml(UT-5700〜UT-5730)、test-functional/crop-view.yml(FT-2900〜FT-2903)。FT-408 の W の期待を改めた
- [x] 4. 実装と単体試験 — cloud-preset.ts・orient-icon.ts を足し、orbit-camera.ts(pitchMax・orbitThrough)・cloud-navigator.ts(flyTo)・site-view-controller.ts(orient・クロップのオービット)・pano-view-controller.ts(箱の外の印)・crop-box.ts(filterInCrop)・viewport.ts・test-probe.ts・辞書を直した。renderer ほかの単体試験は全体で 5,481 件合格(落ちたのは worktree で必ず落ちる UT-2394・UT-2784 と負荷の UT-1902 だけ)
- [x] 5. 機能試験(主なケース) — e2e/crop-view.spec.ts の FT-2900〜FT-2903 と、既存の FT-400・FT-423、挙動の変わる FT-408・FT-419 の 8 件合格

## 4. 結果と残り

- クロップ中はクロップのオービット(注視点を視線の上で箱の中心に最も近い所に置くので、入れても画面は動かない。仰角は −89.9〜+89.9°)にし、切るとカメラの種類へ戻す。向きのボタンは BE と同じ定義(仰角 −89.9・89.9・0・−45、回転の中心はクロップ中は箱の中心、そうでなければ画面の中央の点、距離は保つ)。
- 違えた点: BE のパースペクティブ / オルソの切り替えと回り込みの行は持たない。取っ手(角の四角・鉛直の軸の回転)と入れたときの箱は §9.1 のまま。
- 残り: 実 IVION(kke)での見え方の確認、FT-401〜FT-407・FT-409〜FT-418・FT-420〜FT-422 の再試験(クロップ中のカメラが替わったので、視点の操作を含むケースは手順の見直しが要るかもしれない)。
