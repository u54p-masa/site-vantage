---
id: 20261101-bundle-editor-panel-layout
type: feature-modify
title: NavVis bundle 編集ツール — 左右の列の大きさを変えられるようにし、左の列にパノラマの全周を出す
feature: bundle-editor
target: bundle-editor/packages/app(renderer の app-shell・mask-panel・status-panel・pano-thumb・view/equirect-thumb・preview.service)
status: doing
created: 2026-11-01
flow: impl-first
---

# 左右の列の大きさとパノラマの全周

## 1. やりたいこと

2026-11-01 のユーザー指示。左右の列の幅と、その中の上の枠の高さを変えられるようにする(最小幅は適切に決める)。左の列の一番下に選択中のパノラマの equirectangular 画像を出し、プレビューが有効ならぼかしなども反映する。右の列の bundle・表示・読み込みの表示は要らない。

## 2. 補足・制約

- 「スライダ」は既存の中央の列と同じ、ドラッグする境目として作った。
- 読み込みの行は bundle を開く途中の進み具合の唯一の表示なので、途中の間だけ出す。
- bundle と表示の行は画面から消し、試験の読み取りの口(`status-bundle`・`status-view`)は隠した要素に残す(既存の試験仕様が読むため)。
- 全周は別の WebGL の文脈で描き、最上段を読まない。点群表示の間もプレビューを求める。

## 3. 影響する層

- [x] 要件(REQ-42)
- [x] 機能設計(§2.6.1・§2.14・§2.28)
- [x] 詳細設計(§1.31・§2.30・§4.70・§5.53)
- [x] 単体試験仕様(UT-1780〜UT-1792)
- [ ] 機能試験仕様(実物レビューの後)
- [ ] 総合試験仕様(実物レビューの後)

## 4. フェーズ

- [x] 1. 設計・単体試験仕様の更新
- [x] 2. 実装
- [x] 3. 単体試験
- [ ] 4. 実物レビュー
- [ ] 5. 総合・機能試験仕様と試験の実施

## 5. 記録

- 試験仕様の順序(`flow`)と選んだ理由: impl-first。大きさと見え方は実物を見ないと判断できないため。
- 実画面の確認(機能試験の代わりではない): M6・VLX で境目 5 本のドラッグ・最小幅、べた塗りのプレビューが全周とビューで同じ位置に出ること、点群表示でも全周に出ることを GPU で確認した。足場は `temp/st-rerun-g/edita/st65/panel1.mjs`・`panel2.mjs`。
