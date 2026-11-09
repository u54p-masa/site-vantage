---
id: 20261109-site-vantage-ortho-collision-points-size
type: bugfix
title: SiteVantage — 平行投影で干渉チェックの干渉点が小さくなって見えない
feature: site-vantage
target: site-vantage/src/renderer/view/model3d/collision-points.ts
status: done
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

- `collision-points.ts` に `collisionPointSize(直径, カメラ, CSS の高さ)` を足し、点の組の `onBeforeRender` で描くたびに材質の大きさを当て直す。平行投影は 直径 × CSS の高さ ÷ 見える高さ(m)、透視は直径のまま。直径は `userData` に置き、`Model3dLayer.setCollisionPointRadius` も替える。強調の組(黄)も同じ部品なので同じく効く。
- 詳細設計 §61.7 に書き足し、単体試験仕様に UT-6830 を足した。

## 4. 確認

- UT-6830(`collision-points.test.ts`)3 件 pass。`test/renderer/view/model3d` の 25 ファイル 237 件 pass。`tsc --noEmit -p tsconfig.renderer.json` と本番ビルド(`--test-hooks`)は exit 0。
- 一時の E2E(干渉チェックの見本の手順で辺 4 m の箱を点群に重ねて判定し、点滅を切って赤の画素を数える)で、透視 11,484 px・平行投影 12,194 px。平行投影でも透視と同じ程度に見える。一時の test はコミットしていない。
- 文書の検査(`check_docs_yaml`・`check_unit_test_ids`・`check_design_refs`・`check_code_doc_refs`・`check_spec_source_paths`)は exit 0。
