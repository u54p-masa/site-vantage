---
id: 20261101-bundle-editor-thumb-view-frame
type: feature-modify
title: NavVis bundle 編集ツール — 左下の全周の枠に、パノラマ表示で見えている範囲を描く
feature: bundle-editor
target: bundle-editor/packages/app(renderer/app/pano-thumb.ts・renderer/view/equirect-thumb.ts・renderer/services/navigation.service.ts・renderer/view/view-controller.ts)
status: done
created: 2026-11-01
flow: impl-first
---

# 左下の全周の枠に、パノラマ表示で見えている範囲を描く

## 1. やりたいこと

2026-11-01 のユーザー指示「左したのequiにパノラマ表示しているエリアを描画」。

## 2. 補足・制約

- 形の計算は正距円筒の表示の枠と同じ normalViewFrame を使い、新しい式を作らない。
- 通常の見せ方のパノラマ表示の間だけ出す。正距円筒の見せ方と点群表示では出さない。

## 3. 影響する層

- [x] 要件(変更なし。全周の枠の節は機能設計 §2.6.1 に追記)
- [x] 機能設計(§2.6.1)
- [x] 詳細設計(§4.74)
- [x] 単体試験(UT-1900〜)
- [x] 機能試験仕様・総合試験仕様(実物レビューの後に起こす)

## 4. フェーズ

- [x] 1. 実装・単体試験
- [x] 2. 実物レビュー
- [x] 3. 機能試験仕様・総合試験仕様の作成と実施

## 5. 記録

- 試験仕様の順序(`flow`)と選んだ理由: impl-first。見え方を実物で確かめてから E2E の手順を決めるため。

- 完了時点の記録(2026-11-08 の棚卸しで閉じる): e479dc7fe。UT-1931〜1939、FT-219 pass(2026-11-02)。見た目の機能なので総合試験のケースは起こさず FT-219 で足りるとした。実物レビューは利用者 OK。
