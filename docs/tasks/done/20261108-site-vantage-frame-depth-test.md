---
id: 20261108-site-vantage-frame-depth-test
type: bugfix
title: SiteVantage — バウンディングボックス・選択の枠が最前面に描かれ、モデルの後ろの辺が見える
feature: site-vantage
target: site-vantage/src/renderer/view/model3d/model3d-layer.ts、site-vantage/e2e/model3d.spec.ts、docs/features/site-vantage/functional-design/model3d-3.md、docs/features/site-vantage/detailed-design/model3d-2.md、docs/features/site-vantage/test-unit/model3d-loader.yml、docs/features/site-vantage/test-functional/model3d-clone.yml
status: done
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
- 単体試験 UT-1443 の期待を改める。機能試験 FT-3506(鳥瞰で置いた箱の後ろの 3 辺の枠が面に隠れ、見える 9 辺は描かれる)を足す。

## 4. 記録

- 2026-11-08 調整役(メインセッション)が直接直した(小さな直しなので委譲しない)。
- 単体: `npx vitest run test/renderer/view/model3d` 221 件 pass(UT-1443 は新しい期待で pass)。`npx tsc --noEmit -p tsconfig.renderer.json` exit 0。
- 機能: `e2e/model3d.spec.ts` の FT-3506 を 3 回流して pass(隠れる辺 3 本の平らな点 9 つの差 0、見える辺 9 本の中点の差 22〜50)。`#boxHelper` の `depthTest` を偽に戻して組み直すと FT-3506 が落ちる(選択の枠の後ろの辺が描かれて平らな点が無い)ことも確かめた。FT-3505 は変わらず pass((172, 71, 12))。spec の全件は §4.1。
- E2E の spec で分かったこと: `.glb` は配置ダイアログの Y-up→Z-up が既定で OFF(`LEGACY_Y_UP_EXTENSIONS` は ifc・step など)。Alpha 現場の既定の方位は軸に沿う(yaw 90°)ので、箱の 3 面が見える向きにするには先に look で方位を回してから鳥瞰にする。視点を移す(dblclick)は向きを保ち一人称のまま(オービットにならない)。
- 文書の検査(`check_docs_yaml`・`check_design_refs`・`check_unit_test_ids`・`check_code_doc_refs`・`check_test_results`)は exit 0、`lint_docs` は触った文書で error 0。

### 4.1. spec の全件の流し直し

- `xvfb-run -a npx playwright test e2e/model3d.spec.ts`(直した後の組)は 12 件すべて pass(3.1 分。FT-3500〜FT-3506 と見本 5 本)。
