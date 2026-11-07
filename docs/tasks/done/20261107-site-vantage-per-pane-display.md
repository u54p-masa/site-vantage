---
id: 20261107-site-vantage-per-pane-display
type: feature-add
title: SiteVantage — 表示設定をペインごとに持ち、上部の帯の道具の組の「⋯」から開くフローティングのパネルで設定する。帯の道具を 1 つの組にし、切り替え・クロップをアイコンにする
feature: site-vantage
target: site-vantage/src/shared/{pane-display,bridge-api,center-layout}.ts、src/renderer/view/{lod-selector,pane-view,view-engine}.ts、src/renderer/app/{pane-3d,view-toolbar,viewport,display-panel,display-popover,primary-display-panel,right-panel}.ts、docs/features/site-vantage/{functional-design,detailed-design}/{cloud-settings,center-layout,pano-map,dollhouse,right-toolbar}.md、test-unit/{center-layout,right-toolbar}.yml
status: done
created: 2026-11-07
issue: "2026-11-07 ユーザー指示: 5 つのボタン(ロケーションマーカー・ドールハウス・オービット・オルソ・クロップ)を 1 つの組にしてパノラマのボタンの右に置く。右パネルの表示設定をペインごとに設定できるようにし、点群の表示の間は組の右端の「⋯」から下にフローティングのメニューで設定する。点群/パノラマの切り替えとクロップの 3 つはアイコンボタンにする"
interactive: false
upstream_model: fable
flow: design-first
---

# SiteVantage — ペインごとの表示設定と帯の道具の組

## 1. やったこと

- 機能設計 §47.2(項目はペインごと。上限と印の遮蔽だけ全ペイン共通)・§20.2・§11.3・§58.9・§58.14 と、詳細設計 §47.6・§58.4・§58.16・§22.9 を改めた。
- 共有: `pane-display.ts`(`PaneDisplay`・既定・寛容な読み・厳しい検証・変更の重ね・AppSettings からの取り出し)。`PaneView3dSetting.display` を足し、レイアウトの読み(`readView`)は前の版の設定を既定で埋め、厳しい検証(`parseView`)は欠けを拒む。点の大きさ・減衰・背景の既定と検証は `pane-display.ts` へ移し、`bridge-api.ts` は再 export。
- 描画: 副ペインは描く直前に共有の uniform(点の大きさ・方式・色・不透明度・範囲)と背景をそのペインの値に差し替えて描き、終わったら戻す(`SubViewFrame.before/after`)。エッジの強調は `SubViewFrame.edlCloud` で副ペインごと。LOD は `LodCamera.limits` でカメラごとの範囲・段の上限・最小ノードサイズを見る(`LodSelector.select`)。
- UI: 帯は「点群 / パノラマ」(アイコン)の右に 1 つの組(マーカー → ドールハウス・オービット・平行投影・クロップ(副ペインは 3 つのアイコン)→「⋯」)。「⋯」は組の下に `<sv-display-popover>`(中は入出力の形にした `<sv-display-panel>`)を開く。右パネルの「表示」の区画は `<sv-primary-display-panel>`(プライマリの同じ項目)。
- 単体試験: UT-6542(表示設定の読み書き)・UT-6543(カメラごとの LOD の上限)を足し、UT-6529・UT-6537・UT-3022・UT-6314・bridge-api の既定値を直した。

## 2. 後で行うもの

- E2E(center-layout・pano-map・dollhouse・projection・cloud-settings の各 spec が旧の帯の並びと文字のボタンを使う)の直しと機能試験・総合試験の仕様の見直し・UI 画像は、ユーザー指示で後でまとめて行う(2026-11-07)。
- 右パネルの「表示」の区画を除くかどうかは未決(今はプライマリの表示設定として残している)。
