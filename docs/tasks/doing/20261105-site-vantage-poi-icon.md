---
id: 20261105-site-vantage-poi-icon
type: bugfix
title: SiteVantage — 左パネルの POI の木で、種類のアイコンが出ない行がある
feature: site-vantage
target: site-vantage/(左パネルの節 POI の種類の行のアイコン、POI のアイコンの読み込み)
status: doing
created: 2026-11-05
issue: "2026-11-05 のユーザー報告「POIタイプの一覧でアイコンがみえないものがある」"
interactive: false
upstream_model: opus
flow: impl-first
---

# SiteVantage — POI の木で種類のアイコンが出ない行がある(バグ修正)

## 1. 事象

左パネルの節「POI」の木(`poi-tree.ts`)で、種類の行の右端のアイコンが絵でなく既定の丸になる行がある。本物の kke(RVCテスト２)で起きる。作業は `site-vantage-poi-icon` ブランチ(worktree `.claude/worktrees/sv-poiicon`)で行う。

## 2. 決定事項

- 番号の帯: UT-5100〜5119 / FT-2600〜2619。
- POI の印の遮蔽(site-vantage-marker-occlusion)には触らない。

## 3. フェーズ(上から順に。完了したら [x])

- [ ] 1. 本物の kke で原因を確かめる(読み取りのみ)
- [ ] 2. 設計(機能設計・詳細設計)を直す
- [ ] 3. 単体試験仕様・機能試験仕様を足す
- [ ] 4. 実装 → 単体試験
- [ ] 5. E2E(偽 IVION の主なケース)と本物の確かめ(kke、読み取りだけ)

## 4. 原因と対処

(記入中)
