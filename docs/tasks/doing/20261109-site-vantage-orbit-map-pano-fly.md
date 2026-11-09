---
id: 20261109-site-vantage-orbit-map-pano-fly
type: bugfix
title: SiteVantage — 平行投影(オービット)のとき、2D マップでパノラマの位置を押しても、その位置へ動かない
feature: site-vantage
target: site-vantage/src/renderer/view/cloud-navigator.ts
status: doing
created: 2026-11-09
issue: "2026-11-09 ユーザー報告「平行投影のときに、2D マップでパノラマロケーションをクリックしても、そのパノラマロケーションに移動しない」"
interactive: false
---

# SiteVantage — オービットの間に 2D マップから動けない

## 1. 症状

- 平行投影で 2D マップのパノラマの印を押しても、3D 表示がその位置へ動かない。

## 2. 原因

- 地図の印の押下(`PanoViewController.visit`)と地図の空いた所の押下(`Viewport` の `floorHost.flyTo`)は、どちらも `CloudNavigator.flyTo` を呼ぶ。
- `flyTo` は `pitchMax` の無いオービットの間は何もしない(詳細設計 crop-view.md §45.5「従来どおり何もしない」)。平行投影の間はオービットで見ることが多く、地図から動けない。透視のオービットでも同じ。

## 3. 対処

