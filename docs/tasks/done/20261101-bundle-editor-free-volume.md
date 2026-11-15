---
id: 20261101-bundle-editor-free-volume
type: feature-modify
title: NavVis bundle 編集ツール — 点群マスクの置き方「自由」を足す
feature: bundle-editor
target: bundle-editor/packages/core(mask/frame.ts・mask/geometry.ts・project/schema.ts)・bundle-editor/packages/app(renderer/edit/free-volume.ts ほか)・bundle-editor/packages/cli(commands/export.ts)
status: done
created: 2026-11-01
flow: impl-first
---

# 点群マスクの置き方「自由」を足す

## 1. やりたいこと

2026-11-01 のユーザー指示「点群マスクは３種類の追加方法を用意して「水平」「垂直」「自由」。水平、垂直は今実装されているものと同じ。自由の時は１点目から２点目が対角線で、３点目で面の傾きが決まる」。

## 2. 補足・制約

- 水平と垂直の動きと数値の結果(境界ちょうどの扱いを含む)は変えない。
- プロジェクトファイルの版は 3 のままとする。古いアプリは `orientation: free` を検査で開けない。

## 3. 影響する層

- [x] 要件(REQ-43)
- [x] 機能設計(§2.17・§2.29.1・§2.30・§3.6・§3.7・§3.10)
- [x] 詳細設計(§1.32・§2.31・§4.71・§5.54・§7)
- [x] 単体試験(UT-1800〜)
- [x] 機能試験仕様・総合試験仕様(実物レビューの後に起こす)

## 4. フェーズ

- [x] 1. 実装・単体試験
- [x] 2. 実物レビュー
- [x] 3. 機能試験仕様・総合試験仕様の作成と実施

## 5. 記録

- 試験仕様の順序(`flow`)と選んだ理由: impl-first。置き方の操作感を実物で確かめてから E2E の手順を決めるため。

- 完了時点の記録(2026-11-08 の棚卸しで閉じる): 5c9e6cd49。UT-1800〜、FT-210〜212、ST-103・104・O17 pass(2026-11-02)。実物レビューは利用者 OK。
