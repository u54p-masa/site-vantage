---
id: 20261031-bundle-editor-crop-axis-colors
type: feature-modify
title: NavVis bundle 編集ツール — クロップの箱のハンドルを X・Y・Z = 赤・緑・青で描く
feature: bundle-editor
target: bundle-editor/packages/app(renderer/view の crop-layer.ts・crop-box.ts)
status: done
created: 2026-10-31
issue: "2026-10-31 のユーザー指示「クロップはXYZを赤緑青の軸とかハンドルにして。」"
interactive: false
upstream_model: opus
flow: impl-first
---

# NavVis bundle 編集ツール — クロップのハンドルの色分け(改修)

## 1. やりたいこと

- クロップの箱の軸の線とハンドルを、X・Y・Z = 赤・緑・青で描く。

## 2. 決定事項(推奨案)

1. 箱の軸ごとに X = 赤・Y = 緑・Z = 青で描く。面の丸はその面の向きの軸の色、軸の線はその軸の色、回転の円弧は回す軸の色。軸は箱の軸(回した箱では回った軸)とする。
2. 箱の辺は黄の細い線のまま。カーソルを載せたハンドルは黄にする(今は白)。
3. 色の値は 3D の道具でよく使う、見分けやすい明るめの赤・緑・青にし、実物レビューで決め直す(初期値の例: 赤 #ff4d4d・緑 #4dd64d・青 #4d8bff)。
4. 機能設計 02-app-ui.md §2.10.8 の色の項を改めた。

## 3. フェーズ

- [x] 1. 機能設計の更新
- [x] 2. 詳細設計・単体試験仕様の更新(UT-1050〜UT-1054 の帯)
- [x] 3. 実装・単体試験
- [x] 4. 実物レビュー
- [x] 5. 機能試験仕様の更新

## 4. 記録

- 試験仕様の順序(`flow`)と選んだ理由: impl-first。見た目の改修のため。
- 詳細設計(2026-10-31): 10-cloud-camera.md §4.34 の色の項を、定数の表(`CROP_AXIS_COLORS` の X 赤 #ff4d4d・Y 緑 #4dd64d・Z 青 #4d8bff、`CROP_COLOR` 黄 #f2c94c、`CROP_HOVER_COLOR` は `CROP_COLOR` と同じ黄)と `cropHandleColor(ハンドル, 載せているか)` の決め方(どの種類も `axis` の色、載せたら黄)に改めた。値は `crop-box.ts` の 1 か所に置く。
- 単体試験仕様(2026-10-31): app-cloud-crop.yml の UT-829 から白の期待を外して辺の色・材質・隠し方に絞り、UT-1050(回していない箱の色の集合)・UT-1051(Rz(90°) の箱)・UT-1052(12 個のハンドルを 1 個ずつ載せる)・UT-1053(定数の値・cropHandleColor の表・crop-layer.ts の原文)を足した。帯は UT-1050〜UT-1054(UT-1054 は空き)。UT-1050〜UT-1052 は除外した描画のクラスなので分母に数えない。
- 実装(2026-10-31): crop-box.ts に `CROP_AXIS_COLORS`・`cropHandleColor` を足し `CROP_HOVER_COLOR` を黄にした。crop-layer.ts はハンドルごとの材質に `cropHandleColor` の色を当てる(線は `LineBasicMaterial` を軸ごとの色で作る)。crop-layer.test.ts の 12 本は合格し、cropHandleColor の円弧の軸をずらす・載せた判定を外す変異でそれぞれ 5 本・2 本が落ちることを確かめた。全体の vitest は 1662 本中 1 本失敗(別担当の UT-848、merge-i18n)、typecheck は通過。
- M6 での撮影: temp/bundle-editor-repro-cropcolor/ の c1〜c3(回していない箱)・c4(トップで z の円弧に載せて黄)・c5・c6(z の円弧で回した箱)。撮影の手順は temp/bundle-editor-st-edit/repro-cropcolor.mjs。

- 完了時点の記録(2026-11-08 の棚卸しで閉じる): b13350e32。UT-1050〜1053、FT-130・ST-59(軸の色を期待に持つ)pass。実物レビューは利用者 OK。
