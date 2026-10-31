---
id: 20261031-bundle-editor-mask-list-delete
type: feature-modify
title: NavVis bundle 編集ツール — マスクの一覧の項目から削除できるようにする
feature: bundle-editor
target: bundle-editor/packages/app(renderer/app の MaskListPanel・MaskPanel)
status: doing
created: 2026-10-31
issue: "2026-10-31 のユーザー指示「ボリュームやボカシ領域を削除できるようにして」"
interactive: false
upstream_model: opus
flow: impl-first
---

# NavVis bundle 編集ツール — マスクの一覧からの削除(改修)

## 1. やりたいこと

- 3D ボリュームと 2D マスク(ぼかしの領域)を、すぐ分かる場所から削除できるようにする。

## 2. 補足・制約

- 削除はすでにある。選択中のマスクの属性の欄の最後の「削除」のボタンと、Delete / Backspace キー(機能設計 05-app-edit-ui.md §2.23・キーの表)。ただし属性の欄の一番下にあり、写るパノラマの一覧が長いと隠れて見つけにくい。キーは知らないと使えない。

## 3. 決定事項(推奨案)

1. マスクの一覧の項目の 1 行目の右端に、削除のボタン(ゴミ箱の印)を置く。カーソルを載せた項目と選択中の項目にだけ出す。
2. 押したら確かめずに消す。取り消し(Ctrl+Z)で戻せるので、確かめの画面は挟まない。消す処理は属性の「削除」と同じ `EditStore.remove` を使う。
3. 書き出し中(読むだけ)は押せない。ボタンを押しても項目の選択・移動は起こさない(クリックとダブルクリックが行に伝わらないようにする)。
4. 属性の欄の「削除」と Delete キーはそのまま残す。
5. 機能設計 05-app-edit-ui.md §2.22 に 1 項を足した。

## 4. フェーズ

- [x] 1. 機能設計の更新
- [x] 2. 詳細設計・単体試験仕様の更新(UT-990〜UT-994 の帯)
- [x] 3. 実装・単体試験
- [ ] 4. 実物レビュー

## 5. 記録

- 試験仕様の順序(`flow`)と選んだ理由: impl-first。小さな UI の改修のため。
- 変更が小さいので、詳細設計・単体試験仕様・実装を 1 人の実装者にまとめて任せる。
