---
id: 20261109-site-vantage-ortho-collision-points-size
type: bugfix
title: SiteVantage — 平行投影で干渉チェックの干渉点が小さくなって見えない
feature: site-vantage
target: site-vantage/src/renderer/view/model3d/collision-points.ts
status: doing
created: 2026-11-09
issue: "2026-11-09 ユーザー報告「平行投影で描画しているとき、干渉チェックの干渉点の描画が小さくなり見えない」"
interactive: false
---

# SiteVantage — 平行投影で干渉点が見えない

## 1. 症状

- 平行投影にすると、干渉チェックの干渉点(赤)とクラスターの強調(黄)が小さくなって見えない。

## 2. 原因

- `collision-points.ts` の `createCollisionPoints` は `PointsMaterial` に `size` = 球半径 × 2(m)・`sizeAttenuation` 真を渡す。three の点のシェーダは、透視のときだけ `size × (描画先の高さ ÷ 2) ÷ 奥行き` で世界の大きさに直し、平行投影では `size` をそのまま画素数にする。既定の半径 0.02 m では 0.04 px になる。

## 3. 対処

