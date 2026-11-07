---
id: 20261107-site-vantage-crop-toggle-buttons
type: feature-modify
title: SiteVantage — 副ペインのクロップの「なし」のボタンを除き、独立・連動の 2 つをトグルにする
feature: site-vantage
target: site-vantage/src/renderer/app/view-toolbar.ts、docs/features/site-vantage/{functional-design,detailed-design}/center-layout.md、test-unit/center-layout.yml
status: done
created: 2026-11-07
issue: "2026-11-07 ユーザー指示「クロップなしのボタンはなしにして。クロップの 2 種類のどちらかが ON のときに、そのボタンをもう一回おしたらクロップ OFF になるようにして」"
interactive: false
upstream_model: fable
flow: design-first
---

# SiteVantage — クロップの当て方のボタンを 2 つのトグルにする

## 1. やったこと

- 機能設計 §58.4・§58.14 と詳細設計 §58.16 を改めた(帯のクロップは `pane-<位置>-view-crop-<own | linked>` の 2 つのトグル。押している方をもう一度押すと `off`。「なし」のボタンは置かない)。
- `ViewToolbar` の `cropModes` を `['own', 'linked']`(型 `CropOn = Exclude<PaneCrop, 'off'>`)にし、クリックで `crop: s().crop === c ? 'off' : c` を出す。`cropIcons` から斜線(off)を除いた。`Pane3d` の受け(今の当て方と違うときだけ `cropChange`)はそのまま。
- 単体試験 UT-6519・UT-6537 の文言を直し、UT-6544(原文: 2 つのトグルと off の無いこと)を足した。辞書の鍵 `layout.crop.off`・`view.cropMode.*` は他のセッションが辞書を触っている最中なので残した(参照は無い)。

## 2. 後で行うもの

- E2E(`e2e/center-layout.spec.ts` の `pane-<位置>-view-crop-off` を押すケース)の直しと機能試験・総合試験の仕様の見直しは、ユーザー指示で後でまとめて行う(2026-11-07)。
