---
id: 20261107-site-vantage-pane-menu-no-facing
type: feature-modify
title: SiteVantage — ペインのメニューから立面の向き(北/東/南/西を見る)の項目を除く
feature: site-vantage
target: site-vantage/src/renderer/app/pane-menu.ts、docs/features/site-vantage/functional-design/center-layout.md、test-unit/center-layout.yml
status: done
created: 2026-11-07
issue: "2026-11-07 ユーザー指示「東西南北を見るの選択は不要」。向きはペインの上部の帯の向きのボタン(pane-<位置>-view-orient-<向き>)で替えられ、メニューの項目は重複していた"
interactive: false
upstream_model: fable
flow: design-first
---

# SiteVantage — ペインのメニューから立面の向きを除く

## 1. やったこと

- 機能設計 §58.4 の項目から立面の向き(`pane-menu-facing-<向き>`)を除いた(除いた旨と理由を残す)。設定 `center` の `facing` と `setPaneFacing`・帯の向きのボタンはそのまま。
- `pane-menu.ts` から向きの項目と `chooseFacing` を除いた。単体試験 UT-6519 は `pane-menu-facing-` が現れないことを見る。辞書の `layout.facing.*` は帯のボタンの題で使うので残す。

## 2. 後で行うもの

- E2E(`e2e/center-layout.spec.ts` の `pane-menu-facing-*` を使うケース)の直しと機能試験仕様の見直しは、ユーザー指示で後でまとめて行う(2026-11-07)。
