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

- [x] 1. IVION Web の 2D 表示の POI の描き方の確認(kke、読み取りのみ) — RVCテスト２ を IVION Web 12.1.6 の 2D の表示で撮った(ui/ivion-map-poi-*.png)。出している階の POI だけ・絵の 32 px の四角・拡大率に依らない大きさ・縮めても間引かずに重ねる・ホバーで印の右に濃い灰の名札。結果は機能設計 §41.1 の表
- [x] 2. 要件・機能設計・詳細設計 — 要件 §3.41〜§6.41(REQ-720〜REQ-725・AC-1160〜AC-1164)、機能設計 §41(UI イメージ ui/map-poi.drawio)、詳細設計 §41
- [x] 3. 単体試験仕様と正常系の機能試験仕様 — UT-5300〜UT-5312(test-unit/map-poi.yml)、FT-2700〜FT-2703(test-functional/map-poi.yml)
- [x] 4. 実装と単体試験 — view/map-poi.ts(floorPois・layoutMapPois・hitMapPoi)、PoiService の shownPois・iconImage(判定を signal に)、floor-map.ts(描画・名札・ホバー・クリック・ダブルクリック)、口 F の drawn に pois・poiHidden・poiHover
- [x] 5. 機能試験(主なケース) — e2e/map-poi.spec.ts(FT-2700〜FT-2702、偽 IVION の地図棟)合格、e2e/kke.spec.ts の FT-2703(実 kke)合格

## 4. 結果と残り

- 階の決め方はパノラマの印と同じ `floorIndexOf`。当たりは POI をパノラマの印より先に見る。重なりは IVION と違って間引く(選択中 → 重要度 → ID の順に残す)。
- kke の RVCテスト２ の 10FL は POI 66 件(階段 50 件が近くに固まる)で、既定の拡大率で 15 件を描き 51 件を間引いた。9FL は 0 件。絵は 15 件とも絵で描けた。
- 残り: 地図のホバーは 3D の名札と連動しない(地図の中だけ)。クロップの箱・天井の条件は地図に当てない(要件 §6.41)。異常系・負荷は後回し。
