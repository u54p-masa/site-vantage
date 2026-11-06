---
id: 20261107-site-vantage-map-overlay-bar
type: feature-modify
title: SiteVantage — 2D マップの上の帯を 3D ビューと同じく地図の上に重ね、ペインのメニューの大きさを他のアイコンボタンにそろえる
feature: site-vantage
target: site-vantage/src/renderer/app/{floor-map,pane-menu,viewport}.ts、docs/features/site-vantage/{functional-design,detailed-design}/{center-layout,pano-map}.md
status: done
created: 2026-11-07
issue: "2026-11-07 ユーザー指示「(ペインのメニューの)アイコンのサイズを他のボタンとそろえて」「2D マップだけ、上部の表示がツールバーで区切られているが、3D ビューと同様のデザインにして」"
interactive: false
upstream_model: fable
flow: design-first
---

# SiteVantage — 2D マップの上の帯とペインのメニューの大きさ

## 1. やったこと

- 機能設計 §58.4・§20.2・§20.5.8、詳細設計 §58.6・§58.11・§21.4.7 を改めた。2D マップは区画の全部を canvas にし、3D の上部の道具と同じ形の帯(上 8 px・左はメニューの右・右端 8 px、隙間のクリックは地図へ通す)に階の選びと凡例を置く。題「地図」は出さない。ペインのメニューのボタンは 3D の `.btn.icon-btn` と同じ 32 × 30 px・絵柄 18 px にし、2D マップでも同じ位置に置く(`in-head` の変種を除いた)。2D マップの閉じるボタンも 3D と同じ見た目・位置。
- 実装は `floor-map.ts`・`pane-menu.ts`・`viewport.ts` の見た目だけ。testid・操作は変えていない。

## 2. 後で行うもの

- E2E(center-layout・pano-map・map-poi の見本)の流し直しと UI 画像の撮り直し、機能試験・総合試験の仕様の見直しは、ユーザー指示ですぐ実物を確かめるため後でまとめて行う(2026-11-07)。
