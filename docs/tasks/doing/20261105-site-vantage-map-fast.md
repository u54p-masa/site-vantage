---
id: 20261105-site-vantage-map-fast
type: feature-modify
title: SiteVantage — 2D フロアマップ(カラーの地図)が出るまでの時間を短くする
feature: site-vantage
target: site-vantage/(main のカラーの地図のタイルの取り寄せ、renderer のフロアマップの読み込みと描画)
status: doing
created: 2026-11-05
issue: "2026-11-05 のユーザー指示「２Dマップがひょうじされるまでに時間がかかりすぎる。IVIONを参考に早く２Dマップがひょうじされるようにして」"
interactive: false
upstream_model: opus
flow: impl-first
---

# SiteVantage — 2D フロアマップが出るまでの時間を短くする(改修)

## 1. やりたいこと

サイトを開いてから 2D フロアマップ(カラーの地図のタイル)が出るまでの時間を、IVION の Web のビューワの取り方を手本にして短くする。作業は `site-vantage-map-fast` ブランチ(worktree `.claude/worktrees/sv-mapfast`)で行う。

## 2. 決定事項

- 本物の IVION(kke)の Web のビューワが地図をどう取っているかを先に通信で確かめ、それに合わせる。
- 地図のタイルの取得と描画に留め、印の描き方には触らない。
- 番号の帯: REQ-640〜649 / AC-1080〜1089 / 要件 §3.37・§4.37・§5.37・§6.37(`requirements/map-fast.md`)/ 機能設計 §37(`functional-design/map-fast.md`)/ 詳細設計 §37(`detailed-design/map-fast.md`)/ UT-4700〜4749(`test-unit/map-fast.yml`)/ FT-2400〜2409(`test-functional/map-fast.yml`)。
- 進め方(ユーザーの方針): 総合試験仕様・Codex レビュー・負荷・異常系は不要。E2E は最も主なケースだけで、全体の流し直しはしない。早く実物レビューに出す。

## 3. フェーズ(上から順に。完了したら [x])

- [ ] 1. 本物の IVION の取り方の確認と、今の遅さの計測
- [ ] 2. 要件・機能設計・詳細設計・機能試験・単体試験の仕様
- [ ] 3. 実装 → 単体試験
- [ ] 4. 主な E2E(偽 IVION の地図の見本・kke の計測)

## 4. 記録
