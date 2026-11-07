---
id: 20261101-bundle-editor-pano-mask-name
type: feature-modify
title: NavVis bundle 編集ツール — Panoマスクの名前を編集できるようにする
feature: bundle-editor
target: bundle-editor/packages/core(project/schema.ts・mask/normalize.ts・mask/report.ts)、bundle-editor/packages/app(renderer/edit/mask-ops.ts・renderer/edit/mask-list.ts・renderer/services/edit-store.service.ts・renderer/app/mask-attributes.ts)
status: done
created: 2026-11-01
flow: impl-first
---

# Panoマスクの名前を編集できるようにする

## 1. やりたいこと

2026-11-01 のユーザーの質問「Panoマスクは名前が編集できない?」への対応。

## 2. 補足・制約

- 名前は省略可で版は 3 のまま。name が無い既存のマスクは一覧で今までどおりの番号の表示にする。
- 書き出しの結果は変えない。レポートには点群マスクと同じく名前を載せる。

## 3. 影響する層

- [x] 要件(REQ-29・REQ-46)
- [x] 機能設計(§2.20・§2.23・§3.7・§3.14)
- [x] 詳細設計(§2.6・§4.74)
- [x] 単体試験(UT-1900〜)
- [x] 機能試験仕様・総合試験仕様(実物レビューの後に起こす)

## 4. フェーズ

- [x] 1. 実装・単体試験
- [x] 2. 実物レビュー
- [x] 3. 機能試験仕様・総合試験仕様の作成と実施

## 5. 記録

- 試験仕様の順序(`flow`)と選んだ理由: impl-first。見え方を実物で確かめてから E2E の手順を決めるため。

- 完了時点の記録(2026-11-08 の棚卸しで閉じる): e479dc7fe。UT-1925〜1929、FT-213、ST-109 pass(2026-11-02)。実物レビューは利用者 OK。
