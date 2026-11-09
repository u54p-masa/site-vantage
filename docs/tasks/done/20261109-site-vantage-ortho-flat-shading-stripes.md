---
id: 20261109-site-vantage-ortho-flat-shading-stripes
type: bugfix
title: SiteVantage — 平行投影で 3D モデルの面に細かい縞の模様が出る
feature: site-vantage
target: site-vantage/src/renderer/view/view-engine.ts、site-vantage/src/renderer/view/elevation-camera.ts
status: done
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

- 平行投影のカメラの置き方を IVION 12.1.6 に合わせた(配信物の OrbitCameraController を読んで確かめた: 注視点の手前 `ORTHOGRAPHIC_CAMERA_PROJECTION_DISTANCE` = 300 m、近い面 0.1・遠い面 20,000)。`cloud-camera.ts` の `ORTHO_DEPTH_M` を 300 に、`ORTHO_NEAR_M`(0.1)・`ORTHO_FAR_M`(20,000)を足し、点群の平行投影(`view-engine.ts` の `createOrthoViewCamera`・`writeOrthoCamera`)と立面のペイン(`elevation-camera.ts` の `writeElevationCamera`)に当てた。拾う光線の起点(`screenRay`)は同じ定数を使うのでそのまま合う。
- 機能設計 projection.md §53、詳細設計 projection.md §53.2・§53.5・§53.9・§53.13、center-layout.md、hide-volume-session.md、単体試験仕様 projection.yml・center-layout.yml の値を改めた。

## 4. 確認

- 一時の E2E(法線の無い灰の箱を置いて鳥瞰から平行投影で撮る)で、改める前は上の面が 105 / 102、右の面が 103 / 109 の縞、改めた後は各面が 1 色(上 105、右 104)。一時の test はコミットしていない。
- `test/renderer` の 266 ファイル 3,194 件 pass(古い値を書いていた UT-6514・UT-6315 の期待を改めた)。`tsc --noEmit -p tsconfig.renderer.json` と本番ビルド(`--test-hooks`)は exit 0。
- 平行投影を使う E2E(`projection` 4 件・`center-layout` 6 件・`view-lock` 5 件・`model3d` 12 件)はすべて pass。
- 文書の検査(`check_docs_yaml`・`check_unit_test_ids`・`check_design_refs`・`check_code_doc_refs`・`check_code_refs`・`check_test_results`)は exit 0。

## 5. 残した課題

- IVION の平行投影との残りの違い(このタスクでは変えていない): IVION は平行投影で EDL を切る、点群を画面の px 固定の大きさで描く、見える高さを `zoom` でなく left / right / top / bottom で変える、透視から入った直後の見える高さを固定(約 0.067 m/px)にする。
