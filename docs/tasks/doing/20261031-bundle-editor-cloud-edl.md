---
id: 20261031-bundle-editor-cloud-edl
type: feature-modify
title: NavVis bundle 編集ツール — 点群のエッジを浮かせるシェーディング(Eye-Dome Lighting)を選べるようにする
feature: bundle-editor
target: bundle-editor/packages/app(renderer/view の cloud-depth.ts の CloudDepthPass、services/cloud-settings.service.ts、app/viewport.ts の点群の欄)
status: doing
created: 2026-10-31
issue: "2026-10-31 のユーザー指示「点群のエッジが分かるようにするシェーディングもできるようにして」"
interactive: false
upstream_model: opus
flow: impl-first
---

# NavVis bundle 編集ツール — 点群のエッジの強調(改修)

## 1. やりたいこと

- 点群表示で、面の境目・段差・輪郭が分かるシェーディングを選べるようにする。

## 2. 決定事項(推奨案)

1. 方式は Eye-Dome Lighting(EDL)にする。Potree・IVION・CloudCompare が使う、点群の深度だけで陰を付ける後処理で、法線が無くても効く。
2. 点群の深度は、ボリュームの見え方の改修で入れた `CloudDepthPass`(点群を DepthTexture 付きの描画先へ 1 回描く)のものを使う。描画先の色を画面へ写すときに EDL の陰を掛ける。点群を 2 回描かない。
3. 陰の式は Potree の EDL に合わせる: 画素と周りの画素(上下左右など 4〜8 方向・半径 1〜2 px)の奥行きの対数の差のうち、周りより奥にある分を足し、shade = exp(−強さ × 300 × 和) を色に掛ける。点の無い画素は周りの点の縁として暗くする(輪郭が出る)。強さと半径は定数にして、実物レビューで決め直す(初期値は Potree の既定に合わせる)。
4. 点群の欄に「エッジの強調」の ON / OFF を置く。既定は OFF(遅い PC があるため)。起動ごとに既定へ戻す。点の色(カラー / データセットの色)のどちらにも重ねる。
5. 編集の図形・マーカー・クロップの箱には当てない(点群の色を写す段だけで掛けるため)。オルソでも効く(奥行きは描画先の深度から求める)。
6. 機能設計 02-app-ui.md §2.10 に 1 項を足し、右下の欄の項を改めた。

## 3. フェーズ

- [x] 1. 機能設計の更新
- [ ] 2. 詳細設計・単体試験仕様の更新(UT-1040〜UT-1049 の帯)
- [ ] 3. 実装・単体試験
- [ ] 4. 実物レビュー
- [ ] 5. 機能試験仕様の更新

## 4. 記録

- 試験仕様の順序(`flow`)と選んだ理由: impl-first。見え方は実物で決めるため。
