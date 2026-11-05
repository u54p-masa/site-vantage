---
id: 20261105-site-vantage-map-poi
type: feature-modify
title: SiteVantage — 2D フロアマップに、木で ON の POI のうち選んでいる階のものを描く
feature: site-vantage
target: site-vantage/(renderer の 2D フロアマップの POI の描画と当たり)
status: doing
created: 2026-11-05
issue: "2026-11-05 のユーザー指示「POIタイプを選んで表示をONにしたとき、３Dビューには見えるが、２Dビューには見えない。２Dビューでもみえるようにして（ただしそのフロアのPOIのみ）」"
interactive: false
upstream_model: opus
flow: impl-first
---

# SiteVantage — 2D フロアマップの POI(機能の修正・改造)

## 1. やりたいこと

左パネルの節「POI」の木で表示を ON にした種類の POI は 3D 表示には出るが、2D フロアマップには出ない。3D と同じ入切の POI のうち、地図で選んでいる階に属するものだけを 2D フロアマップにも描く。描き方は IVION Web の 2D 表示の POI に合わせ、ホバーで名札・クリックで選択(3D・POI ツールと共有)・ダブルクリックで見えるパノラマへ移る。作業は `site-vantage-map-poi` ブランチ(worktree `.claude/worktrees/sv-mappoi`)で行う。

## 2. 決定事項

- 推奨案で進める(オーケストレータの指示)。正常系の主なケースだけを試す。総合試験仕様・Codex のレビュー・負荷・異常系は後回し。

## 3. フェーズ(上から順に。完了したら [x])

- [ ] 1. IVION Web の 2D 表示の POI の描き方の確認(kke、読み取りのみ)
- [ ] 2. 要件・機能設計・詳細設計
- [ ] 3. 単体試験仕様と正常系の機能試験仕様
- [ ] 4. 実装と単体試験
- [ ] 5. 機能試験(主なケース)

## 4. 結果と残り

- (未)
