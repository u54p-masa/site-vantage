---
id: 20261109-site-vantage-ortho-flat-shading-stripes
type: bugfix
title: SiteVantage — 平行投影で 3D モデルの面に細かい縞の模様が出る
feature: site-vantage
target: site-vantage/src/renderer/view/view-engine.ts、site-vantage/src/renderer/view/elevation-camera.ts
status: doing
created: 2026-11-09
issue: "2026-11-09 ユーザー報告「へんな模様が描画される」(平行投影で置いた箱の面に細かい模様)"
interactive: false
---

# SiteVantage — 平行投影でモデルの面に縞が出る

## 1. 症状

- 平行投影で、置いた 3D モデルの面に細かい縞・網目の模様が出る。透視では出ない。

## 2. 原因

- 平行投影の three のカメラを視点の `ORTHO_DEPTH_M`(10,000 m)後ろに置いている(詳細設計 §53.5)。シェーダの中のビュー座標が約 10,000 になり、float32 の刻みが約 1 mm になる。
- 法線の無い GLB(GLTFLoader が `flatShading` を付ける)・OBJ・3MF・メッシュ化の層など `flatShading` の材質は、面の向きをビュー座標の画素の差分(`dFdx` / `dFdy`)から求める。隣の画素との差(平行投影で数 mm〜数 cm)に対して刻みが粗く、向きが揺れて陰に縞が出る。
- 試験の口で再現した(辺 2 m の灰の箱、法線無しの GLB)。10,000 m では上の面が 105 / 102、右の面が 103 / 109 の縞。カメラを 500 m 後ろに縮めて組み直すと各面が 1 色になる。

## 3. 対処

