---
id: 20261107-site-vantage-crop-arc-radius
type: feature-modify
title: SiteVantage — クロップの回転の円弧の半径を箱の大きさに合わせる(箱の水平の半対角 + 余白、下限あり)
feature: site-vantage
target: site-vantage/src/renderer/view/crop-box.ts、test/renderer/view/crop-box.test.ts、docs/features/site-vantage/{functional-design,detailed-design}/crop.md、test-unit/crop.yml
status: done
created: 2026-11-07
issue: "2026-11-07 ユーザー報告「回転のハンドル(円弧)の描画おかしくなる」。半径が画面で一定の 70 px だったため、画面上で小さい箱では円弧が箱から離れて浮いて見えた(設計どおりの描画だったが、箱の取っ手に見えない)"
interactive: false
upstream_model: fable
flow: design-first
---

# SiteVantage — 回転の円弧の半径

## 1. やったこと

- 機能設計 crop §9(取っ手の表)と詳細設計 §10.7.1・§10.9 を改めた: 半径 = max(40 px, 箱の水平の半対角 + 10 px)(px → m は円弧の中心の奥行きの `cameraMetersPerPx`)。
- `crop-box.ts` の `ARC_RADIUS_PX`(70)を `ARC_RADIUS_MIN_PX`(40)と `ARC_MARGIN_PX`(10)に替え、`placeCropHandles` の円弧の半径を箱に合わせた。単体試験 UT-820・UT-828 を直した。

## 2. 後で行うもの

- E2E(クロップの円弧を使う操作)と UI 画像は後でまとめて行う(2026-11-07)。

## 3. 取り消し(2026-11-07)

- ユーザー指示「クロップエリアを回転させる青い円弧は前の描き方にもどして」で、この作業のコード・設計書・単体試験仕様を元(半径 70 px 固定)に戻した(`bcbe2cd48` の revert)。このファイルは経緯の記録として残す。
