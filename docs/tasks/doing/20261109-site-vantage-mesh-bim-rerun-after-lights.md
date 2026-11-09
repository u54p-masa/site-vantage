---
id: 20261109-site-vantage-mesh-bim-rerun-after-lights
type: regression
title: SiteVantage — 光源と出力を IVION + mmview2 にそろえた後のメッシュ化・タイル化メッシュ・部材の当てはめ・オブジェクト化の E2E の流し直し
feature: site-vantage
target: site-vantage/e2e/ft-mesh.spec.ts、site-vantage/e2e/ft-mesh-tiled.spec.ts、site-vantage/e2e/ft-bim.spec.ts、site-vantage/e2e/ft-bim-residual.spec.ts
status: doing
created: 2026-11-09
issue: "メッシュ化・BIM の機能試験(FT-1100〜FT-1411)の最後の流し直し(4306bde0f、2026-11-08 13:50)の後に、3D 表示の光源と出力を変えた(9a8615fee、19:12)。画素で判定するケースがあるので、変更の後に流し直していなかった"
interactive: false
flow: test-only
---

# SiteVantage — 光源の変更の後のメッシュ化・BIM の E2E の流し直し

## 1. 要望

- 光源と出力の変更(9a8615fee)と枠の深度の変更(422a102f0)の後に、`ft-mesh`・`ft-mesh-tiled`・`ft-bim`・`ft-bim-residual` の 4 本を環境 I で 1 本ずつ流し、判定が変わらないことを確かめる。コードは直さない。

## 2. 記録
