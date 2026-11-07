---
id: 20261101-bundle-editor-pano-depth-occlusion
type: feature-modify
title: NavVis bundle 編集ツール — パノラマ表示でも深度で点群マスクの面の遮蔽と辺の点線化を行う
feature: bundle-editor
target: bundle-editor/packages/app(reader/occlusion.ts・reader/reader-service.ts・shared/protocol.ts・renderer/view/pano-depth.ts・renderer/view/cloud-depth.ts・renderer/view/edit-layer.ts・renderer/view/view-controller.ts)
status: done
created: 2026-11-01
flow: impl-first
---

# パノラマ表示でも深度で点群マスクの面の遮蔽と辺の点線化を行う

## 1. やりたいこと

2026-11-01 のユーザー指示「パノラマ表示のときも depth を使って、点群マスクの面の遮蔽とエッジの点線化を処理できる?」。

## 2. 補足・制約

- 点群表示の判定は変えない。Panoマスクと投影の重ね表示、正距円筒の見せ方は変えない。
- 深度が届くまでと読めないときは、どこも裏でない。

## 3. 影響する層

- [x] 要件(REQ-44)
- [x] 機能設計(§2.19・§2.31・§4.9)
- [x] 詳細設計(§1.33・§3.10・§4.43・§4.72・§5.55)
- [x] 単体試験(UT-1840〜)
- [x] 機能試験仕様・総合試験仕様(実物レビューの後に起こす)

## 4. フェーズ

- [x] 1. 実装・単体試験
- [x] 2. 実物レビュー
- [x] 3. 機能試験仕様・総合試験仕様の作成と実施

## 5. 記録

- 試験仕様の順序(`flow`)と選んだ理由: impl-first。深度の粗さでの見え方を実物で確かめてから E2E の手順を決めるため。

- 完了時点の記録(2026-11-08 の棚卸しで閉じる): cf0106ae7。UT-1840〜1848、FT-221 pass。ST-105 は深度タイルを独立に復号する手段が無く blocked。実物レビューは利用者 OK。
