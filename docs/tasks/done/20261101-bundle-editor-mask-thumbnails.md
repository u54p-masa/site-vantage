---
id: 20261101-bundle-editor-mask-thumbnails
type: feature-modify
title: NavVis bundle 編集ツール — マスクの一覧の項目にサムネイルを出す
feature: bundle-editor
target: bundle-editor/packages/app(reader/thumbs-cache.ts・reader/reader-service.ts・shared/protocol.ts・renderer/edit/mask-thumb.ts・renderer/services/mask-thumb.service.ts・renderer/view/view-controller.ts・renderer/view/cloud-view.ts・renderer/app/mask-list-panel.ts)
status: done
created: 2026-11-01
flow: impl-first
---

# マスクの一覧の項目にサムネイルを出す

## 1. やりたいこと

2026-11-01 のユーザー指示「マスクのアイテムにマスクをかけた領域の写真、又は点群レンダリングのスクショをアイコンとして設定して」。

## 2. 補足・制約

- Panoマスクは元の写真の切り出し、点群マスクは今読み込まれているノードの描画。パノラマ表示の間は点群マスクの分を作らない。
- `.thumbs.bin` はプロジェクトファイルの隣の別のファイルで、書き出し・プロジェクトファイルの中身・未保存の印に影響しない。

## 3. 影響する層

- [x] 要件(REQ-47)
- [x] 機能設計(§2.33)
- [x] 詳細設計(§1.35・§2.33・§4.74・§5.57)
- [x] 単体試験(UT-1900〜)
- [x] 機能試験仕様・総合試験仕様(実物レビューの後に起こす)

## 4. フェーズ

- [x] 1. 実装・単体試験
- [x] 2. 実物レビュー
- [x] 3. 機能試験仕様・総合試験仕様の作成と実施

## 5. 記録

- 試験仕様の順序(`flow`)と選んだ理由: impl-first。見え方を実物で確かめてから E2E の手順を決めるため。

- 完了時点の記録(2026-11-08 の棚卸しで閉じる): e479dc7fe。UT-1900〜1921、FT-214〜216、ST-110・P24 pass(2026-11-02)。実物レビューは利用者 OK。
