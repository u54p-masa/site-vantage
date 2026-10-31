---
id: 20261031-bundle-editor-crop-axis-colors
type: feature-modify
title: NavVis bundle 編集ツール — クロップの箱のハンドルを X・Y・Z = 赤・緑・青で描く
feature: bundle-editor
target: bundle-editor/packages/app(renderer/view の crop-layer.ts・crop-box.ts)
status: doing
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
- [ ] 2. 詳細設計・単体試験仕様の更新(UT-1050〜UT-1054 の帯)
- [ ] 3. 実装・単体試験
- [ ] 4. 実物レビュー
- [ ] 5. 機能試験仕様の更新

## 4. 記録

- 試験仕様の順序(`flow`)と選んだ理由: impl-first。見た目の改修のため。
