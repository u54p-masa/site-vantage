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

- [ ] 1. BE のクロップ・向きのボタンの確認
- [ ] 2. 要件・機能設計・詳細設計
- [ ] 3. 単体試験仕様と正常系の機能試験仕様
- [ ] 4. 実装と単体試験
- [ ] 5. 機能試験(主なケース)

## 4. 結果と残り

(未)
