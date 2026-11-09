---
id: 20261109-site-vantage-ortho-gizmo-drag
type: bugfix
title: SiteVantage — 平行投影で 3D モデルの移動のギズモをドラッグすると、ドラッグ量の半分しか動かない
feature: site-vantage
target: site-vantage/src/renderer/view/model3d/gizmo.ts
status: doing
created: 2026-11-09
issue: "2026-11-09 ユーザー報告「平行投影(オルソ)表示の時に、3D モデルの移動ギズモをドラッグすると、移動が追従しない(ドラッグ量の半分くらいしか移動しない)」"
interactive: false
---

# SiteVantage — 平行投影のギズモのドラッグが半分しか動かない

## 1. 症状

- 平行投影で 3D モデルの移動のギズモをドラッグすると、モデルがカーソルに付いてこず、ドラッグ量の半分ほどしか動かない。

## 2. 原因

- `gizmo.ts` の `#intersectDragPlane` が、投影によらず光線をカメラの位置から画面の点の遠い平面の位置へ向けて作っている(透視の形)。平行投影の光線は画面の点ごとに近い平面から視線の向きへ平行に出る。
- 平行投影のカメラは視点の `ORTHO_DEPTH_M` 後ろに置き、遠い平面を `2 × ORTHO_DEPTH_M` にする(詳細設計 §53.5)。透視の形の光線は、視点の深さ(カメラから `ORTHO_DEPTH_M`)では画面の点の位置の半分しかずれないので、移動量がちょうど半分になる。
- `begin` の視線の向き(`eye` = カメラの位置 − ギズモの位置)も、平行投影では画面の中心から外れたギズモで視線の向きとずれる。

## 3. 対処

