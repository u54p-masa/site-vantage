---
id: 20261101-bundle-editor-pano-pointerup-outside-canvas
type: bugfix
title: NavVis bundle 編集ツール — パノラマ表示で canvas の外でボタンを放すと、次に canvas で放すまでマーカーの当たりが更新されない
feature: bundle-editor
target: bundle-editor/packages/app(renderer/view/view-controller.ts の #bindPointer)
status: todo
created: 2026-11-01
issue: "20261101-bundle-editor-stale-hover-after-camera-move の修正者の派生の指摘"
---

# パノラマ表示で canvas の外でボタンを放すと、マーカーの当たりが更新されない(不具合)

## 1. 事象

- 再現手順: パノラマ表示で canvas の上でボタンを押し、canvas の外へ出てから放す。canvas へ戻ってマーカーに載せる。
- 期待する挙動 / 実際の挙動: 載せたマーカーの強調と吹き出しが出るのが期待。コードを読むかぎり、`pointerup` が canvas に届かず `#bindPointer` の `down` が残るので、次に canvas で放すまで当たりが更新されない。
- 環境・発生条件: `setPointerCapture` が点群表示か編集の行き先だけのため。コードを読んでの指摘で、実測はまだ。

## 2. フェーズ(上から順に。完了したら [x])

- [ ] 1. 再現を確かめ、原因分析・対処検討し、下記「原因と対処」に**原因/対処/確認結果を記録**
- [ ] 2. (必要に応じて)要件定義 + 総合試験仕様 の修正
- [ ] 3. (必要に応じて)機能設計 + 機能試験仕様 の修正
- [ ] 4. (必要に応じて)詳細設計 + 単体試験仕様 の修正
- [ ] 5. 実装(修正)
- [ ] 6. 影響範囲の試験(再発防止の試験ケースを試験仕様へ追加する)

## 3. 原因と対処(チケットの記録)

- **原因**:
- **対処**:
- **修正したドキュメント**:
- **確認結果**:

## 4. 記録

- 主な実装(ファイル・コミット):
- **実施記録**(結果の正は `test-*-results.yml`):
- 再発防止で追加した試験ケース(ID):
- ドキュメント量: `lint_docs.py` の結果(error 0):
- 派生タスク:
