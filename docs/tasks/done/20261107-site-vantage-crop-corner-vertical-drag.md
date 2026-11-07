---
id: 20261107-site-vantage-crop-corner-vertical-drag
type: feature-add
title: SiteVantage — クロップの角の四角を右ドラッグで上下に変形できるようにし、その間のカーソルを上下の矢印にする
feature: site-vantage
target: site-vantage/src/renderer/view/{crop-box,crop-controller}.ts、test/renderer/view/{crop-box,crop-controller}.test.ts、docs/features/site-vantage/{functional-design,detailed-design}/crop.md、test-unit/crop.yml
status: done
created: 2026-11-07
issue: "2026-11-07 ユーザー指示「クロップの頂点のハンドルは右クリック & ドラッグで垂直方向に領域を変形できるようにできますか」「右クリックでドラッグ中はマウスアイコンがそれとわかるように変わるといい」"
interactive: false
upstream_model: fable
flow: design-first
---

# SiteVantage — 角の四角の右ドラッグ(上下の変形)

## 1. やったこと

- 機能設計 crop §9(取っ手の表・視点の操作との分け方・カーソル)と詳細設計 §10.7.1・§10.8(ポインタの振り分け・ドラッグの表・カーソル)を改めた。角の四角の右ドラッグ(修飾キー無し)は、頂点を通る鉛直線の上の移動量だけその頂点の側の水平の面を動かして高さを変える(向かいの面・水平の 2 辺・角は変えない)。間のカーソルは `ns-resize`。角以外の右ドラッグは従来どおり視点の操作、右クリックのメニューは角の上では開かない(持ち手が押下を取るため)。
- `dragCropBox(…, vertical)` と `CropController.down`(右ボタンは角の四角の当たりだけ受ける)・`Drag.vertical`・`CropCursor` に `ns-resize`。単体試験 UT-8601・UT-8602 を足した。

## 2. 後で行うもの

- E2E(右ドラッグの操作)は後でまとめて行う(2026-11-07)。
