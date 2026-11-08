---
id: 20261108-site-vantage-scene-light-brightness
type: feature-modify
title: SiteVantage — 3D 表示とプレビューの光源の強さを three の今の単位に合わせて上げる(配置した 3D モデルがまだ暗い)
feature: site-vantage
target: site-vantage/src/renderer/view/model3d/model3d-layer.ts、docs/features/site-vantage/functional-design/model3d-3.md、docs/features/site-vantage/detailed-design/model3d-2.md、docs/features/site-vantage/test-unit/model3d-loader.yml
status: doing
created: 2026-11-08
issue: "2026-11-08 ユーザー報告「色は少しマシになりましたが、まだ暗い」(出力の符号化 20261108-site-vantage-model3d-lit-output-encoding の後)。橙 (1, 0.4, 0.05) の箱の光の当たる面が (113, 73, 27) で、橙に見えない"
interactive: false
flow: design-first
---

# SiteVantage — 光源の強さ

## 1. 要望

- 配置した 3D モデルが、出力の符号化を直した後もまだ暗い。橙の箱が橙に見える明るさにする(プレビューと 3D 表示は同じ光源なので両方)。

## 2. 原因(調整役の調べ)

- 光源の値は mmview2(`cad-scene-lights.ts`。環境光 0x404040 × 0.5、平行光 白 × 0.7)の写しで、移植元の `SolidModel.initLight` は旧い three(r155 より前の、π で割らない単位)で決めた値である。three 0.186 の物理的な単位では、環境光の寄与が 0.125 / π ≈ 0.04、平行光が 0.7 × cos θ / π ≈ 0.22 cos θ で、上面(cos θ 0.577)でも元の色の 0.17 倍にしかならない(線形 0.17 → sRGB 0.45 → 113)。mmview2 では IVION のレンダラが自前の光源(か旧い単位)を持つので同じ値でも明るい。

## 3. 方針

- 光源の構成(環境光 + 平行光の 1 組、向き (100, 100, 100) → 原点、シーン直下に 1 組)は変えず、値を three の今の単位で決め直す: **環境光 0xffffff × 1.0、平行光 0xffffff × 2.2**。上面(cos θ 0.577)が元の色の 0.72 倍(sRGB 0.86)、光の当たらない面が 0.32 倍(sRGB 0.60)で、形が読める明るさになる。
- 機能設計 §13.18.2 の「色・強さ・向きは mmview2 の値」を「構成と向きは mmview2 と同じ、強さは three の物理的な単位で決めた値(環境光 1.0・平行光 2.2)」に改め、理由を 1 文(mmview2 の値は旧い単位で、three 0.186 では π 分暗い)。詳細設計 §14.6.1 の「MM `cad-scene-lights.ts` の値」も直す。
- 単体試験の値を見ているケースがあれば直し、無ければ値のケースを 1 件足す(UT-1442 の近く)。機能試験 FT-3505 の判定(最大 > 0x40、R > G > B)はそのまま通る。期待の画素を note に書き直す。
- 金属(glTF の metallicFactor 1)の面は環境光を拡散で受けないので、この変更でも平行光の当たらない面は暗いまま(環境マップは入れない。残した課題に書く)。

## 4. 記録

## 5. 残した課題
