---
id: 20261105-site-vantage-cloud-settings
type: feature-modify
title: SiteVantage — 点群の表示の設定の項目を bundle-editor と同じにする
feature: site-vantage
target: site-vantage/(右パネルの区画「表示」・点の材質・描画・設定の保存)
status: doing
created: 2026-11-05
issue: "2026-11-05 のユーザー指示「点群表示で設定できる項目は bundle-editorと同じにしてもらえる」"
interactive: false
upstream_model: opus
---

# SiteVantage — 点群の表示の設定の項目を bundle-editor と同じにする(機能の修正・改造)

## 1. やりたいこと

bundle-editor の点群表示の表示設定(点の色・エッジの強調・点の大きさ・点の透明度・背景色・表示クオリティ・上限・その他の設定)と同じ項目・同じ並び・同じ既定を、SiteVantage の右パネルの区画「表示」に置き、描画の効き方も bundle-editor の実装を移植する。設定はローカル(settings.json)に保存し、古い設定も読めるようにする。作業は `site-vantage-cloud-settings` ブランチ(worktree `.claude/worktrees/sv-cloudset`)で行う。

## 2. 決定事項

- 推奨案で進める(オーケストレータの指示)。正常系の主なケースだけを試す。総合試験仕様・Codex のレビュー・負荷・異常系は後回し。
- ロケーションマーカーの遮蔽(site-vantage-marker-occlusion)は区画の末尾に別ブロックで入る前提にする。

## 3. フェーズ(上から順に。完了したら [x])

- [ ] 1. bundle-editor の項目の一覧と kke の点群の属性の確認
- [ ] 2. 要件・機能設計・詳細設計
- [ ] 3. 単体試験仕様と正常系の機能試験仕様
- [ ] 4. 実装と単体試験
- [ ] 5. 機能試験(主なケース)

## 4. 結果と残り

(作業後に書く)
