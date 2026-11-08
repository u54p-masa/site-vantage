---
id: 20261108-site-vantage-frame-depth-test
type: bugfix
title: SiteVantage — バウンディングボックス・選択の枠が最前面に描かれ、モデルの後ろの辺が見える
feature: site-vantage
target: site-vantage/src/renderer/view/model3d/model3d-layer.ts、docs/features/site-vantage/functional-design/model3d-3.md、docs/features/site-vantage/detailed-design/model3d-2.md
status: doing
created: 2026-11-08
issue: "2026-11-08 ユーザー報告「バウンディングボックスが最前面にえがかれている? 裏の線が見える」。配置した箱を選ぶと、選択の枠(バウンディングボックス)の 12 本の辺が、箱の後ろ側の辺も含めてすべて描かれる"
interactive: false
flow: design-first
---

# SiteVantage — 最前面に描かれる枠

## 1. 症状

- 3D 表示で配置した箱を選ぶと、選択の枠(とバウンディングボックス表示)の辺が、箱の面の後ろにある辺も含めてすべて見える。mmview2 では不透明なモデルの後ろの辺は隠れる。

## 2. 原因(調整役の調べ。2026-11-08)

- 詳細設計 §14.6.2 が枠とバウンディングボックスを「`transparent` 真・`depthTest` 偽」と定めており、`model3d-layer.ts` の `applyOverlayDrawOrder` がギズモと同じ設定(深度を比べない)を枠にも当てている。深度を比べないので、不透明のモデルや点群の後ろの辺も描かれる。
- mmview2(`cad-scene.service.ts` の `createBoxHelper`・`applySelectionBoxStyle`)は `Box3Helper` の材質を既定(深度を比べる)のままにし、半透明のときだけ深度を書かない。後ろの辺は不透明のモデルに隠れる。
- 設計が「深度を比べない」とした理由(不透明の列のままでは透過のモデルより先に描かれて隠れる)は、列と順(透過の列・renderOrder 900)で満たせる。深度を比べないことは要らなかった。

## 3. 対処

- 機能設計 §13.18.2・詳細設計 §14.6.2: 枠とバウンディングボックスを「深度を比べるが書かない」に改める(透過の列・renderOrder 900 はそのまま)。透過にしたモデルは深度を書かないので、その枠は後ろの辺も見える(mmview2 と同じ)。
- `applyOverlayDrawOrder` に深度を比べるかの引数を足し、枠(`#boxHelper`)は真、ギズモ・基準面・座標軸は従来どおり偽。
- 単体試験 UT-1443 の期待を改める。

## 4. 記録

- 確認: 下の §4.1。
