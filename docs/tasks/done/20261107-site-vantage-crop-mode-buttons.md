---
id: 20261107-site-vantage-crop-mode-buttons
type: feature-modify
title: SiteVantage — 副ペインのクロップの当て方(なし・独立・プライマリ連動)を上部の帯の 3 つのボタンで選ぶ
feature: site-vantage
target: site-vantage/src/renderer/app/{view-toolbar,pane-3d,pane-menu}.ts、i18n、docs/features/site-vantage/{functional-design,detailed-design}/center-layout.md、test-unit/center-layout.yml
status: done
created: 2026-11-07
issue: "2026-11-07 ユーザー指示「クロップのプライマリ連動の ON/OFF はメニューではなく、上部のボタンで、クロップしない・クロップ(独立)・クロップ(プライマリ連動)を選べるようにする」"
interactive: false
upstream_model: fable
flow: design-first
---

# SiteVantage — クロップの当て方を帯のボタンで選ぶ

## 1. やったこと

- 機能設計 §58.4(メニューからクロップの項目を除く)・§58.13・§58.16(帯にクロップの当て方の 3 つのボタン `pane-<位置>-view-crop-<off | own | linked>`)と詳細設計 §58.16 を改めた。
- `ViewToolbar` の状態を `cropActive` から `crop: PaneCrop` に、操作を `{ kind: 'crop', crop }` にし、`.modes.crop-modes` の組に 3 つの文字のボタン(`view.cropMode.*`、題は `layout.crop.*`)を置いた。`Pane3d` の帯のクロップのメニュー(`crop-menu`・`cropMenu`・`chooseCrop`)と `PaneMenu` のクロップの項目を除いた。
- 単体試験 UT-6519・UT-6537 を直した。

## 2. 後で行うもの

- E2E(`e2e/center-layout.spec.ts` の `pane-<位置>-crop-*`・`pane-menu-crop-*` を使うケース)の直しと機能試験・総合試験の仕様の見直しは、ユーザー指示で後でまとめて行う(2026-11-07)。
