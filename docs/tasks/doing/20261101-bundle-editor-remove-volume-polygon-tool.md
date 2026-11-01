---
id: 20261101-bundle-editor-remove-volume-polygon-tool
type: feature-modify
title: NavVis bundle 編集ツール — 道具の行から「多角形のボリューム」を外す
feature: bundle-editor
target: bundle-editor/packages/app(renderer/app/edit-toolbar.ts)
status: doing
created: 2026-11-01
flow: impl-first
---

# 道具の行から「多角形のボリューム」を外す

## 1. やりたいこと

2026-11-01 のユーザー指示「これいらない」。点群表示の道具の行の「多角形のボリューム」のボタンを外す。

## 2. 補足・制約

- 外すのはボタンだけで、多角形を置く処理(`EditTool` の `volumePolygon`)とプロジェクトファイルの多角形の底面の表示・編集は残す(既存のファイルを読めなくしないため)。

## 3. 影響する層

- [x] 要件(REQ の水平のボリュームの行)
- [x] 機能設計(§2.17 の表・§2.29)
- [x] 単体試験(UT-1209)
- [ ] 機能試験仕様・総合試験仕様(手順の置き方を直す: FT-80・82・83・152・160、ST-38・40・58・65・75。AC-21 も合わせて直す)

## 4. フェーズ

- [x] 1. 実装・単体試験
- [ ] 2. 実物レビュー
- [ ] 3. 試験仕様の手順の修正(実物レビューの後)と再実施

## 5. 記録

- 試験仕様の順序(`flow`)と選んだ理由: impl-first。ボタンを外すだけの小さな改修のため。
