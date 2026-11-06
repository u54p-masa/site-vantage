---
id: 20261107-site-vantage-dollhouse-icon
type: feature-modify
title: SiteVantage — ドールハウスのアイコンを「天井と正面の壁が無い 3D のフロア図」の絵柄にする
feature: site-vantage
target: site-vantage/src/renderer/app/{viewport,view-toolbar}.ts、docs/features/site-vantage/functional-design/dollhouse.md
status: done
created: 2026-11-07
issue: "2026-11-07 ユーザー指示「ドールハウスのアイコンは『天井と正面の壁が無い 3D フロア図』のようなアイコンにならないか」"
interactive: false
upstream_model: fable
flow: design-first
---

# SiteVantage — ドールハウスのアイコン

## 1. やったこと

- 機能設計 §11.3 の絵柄の記述を、天井と正面の壁を外した 3D のフロア図(床の菱形と左・奥の 2 面の壁、中に短い仕切り)へ改めた。
- プライマリの帯(`viewport.ts`)と副ペインの帯(`view-toolbar.ts`)の両方の SVG を同時に替えた(詳細設計 §58.16 の「両方を同時に直す」の規則)。testid・操作は変えていない。

## 2. 後で行うもの

- UI 画像の撮り直しは後でまとめて行う(2026-11-07)。
