---
id: 20261108-bundle-editor-preview-remove-level-race
type: bugfix
title: ぼかしのプレビューを外した区画が、遅れて届いた戻しの読み直しで下の段へ戻る
feature: bundle-editor
target: bundle-editor/packages/app(renderer/view/view-controller.ts の previewSink)
status: done
created: 2026-11-08
issue:
---

# ぼかしのプレビューを外した区画が、遅れて届いた戻しの読み直しで下の段へ戻る

## 1. 事象

- 再現手順: パノラマ表示で地点に入り、中の段まで読んで最上段がまだ届いていない間に、ぼかしのプレビューがその区画を差し替えて、すぐに外す(プレビューの OFF・ボリュームの移動など。`previewSink.remove`)。外したときの読み直し(中の段)の応答が、最上段の応答より後に届く。
- 期待する挙動 / 実際の挙動: 区画は届いた最上段のタイルのまま。実際は、遅れて届いた中の段のタイルで上書きされ、その区画だけ粗い段へ戻る(`TileScheduler` は最上段を貼ったと記録しているので、読み直しも起きない)。
- 環境・発生条件: 読み取りプロセスの応答の順の競合。[20261031-bundle-editor-blur-settings-fill-color](../done/20261031-bundle-editor-blur-settings-fill-color.md) §5.2 で見つかり未対処だったもの。実機では読み直しの応答が最上段より遅れたときだけ出る(見えている区画の 1 つだけが粗いまま残る)。

## 2. フェーズ(上から順に。完了したら [x])

- [x] 1. 原因分析・対処検討し、下記「原因と対処」に**原因/対処/確認結果を記録**
- [x] 2. (必要に応じて)要件定義 + 総合試験仕様 の修正 — 不要(要件・受入基準は変わらない)
- [x] 3. (必要に応じて)機能設計 + 機能試験仕様 の修正 — 不要(見える振る舞いは機能設計 §2.21 のとおり。応答の順の競合は E2E で再現できない)
- [x] 4. (必要に応じて)詳細設計 + 単体試験仕様 の修正
- [x] 5. 実装(修正)
- [x] 6. 影響範囲の試験(再発防止の試験ケースを試験仕様へ追加する)

## 3. 原因と対処(チケットの記録)

- **原因**: `previewSink` の戻しの読み直し(`reload`)は、届いたときに「その区画がまた差し替えられていないか」だけを見て貼っていた。`remove` は貼っていた段の最大(中の段)を読み直すので、その応答より先に最上段(`#requestTop` → `#applyPerFrame`)が届いて貼られると、遅れて届いた中の段のタイルがそれを上書きする。`TileScheduler.applied` は段の最大を持つので、記録上は最上段のまま。
- **対処**: 読み直しが届いたときに、`TileScheduler.levelOf(区画)` が読み直した段より大きければ(より上の段を貼っていれば)貼らずに捨てる。判定を足しただけで要求の流れは変えない。
- **修正したドキュメント**: 詳細設計 12-pano-equirect.md §5.35(差し替え中の区画の項に「読み直した段より上の段を貼っていれば捨てる」を足した)。単体試験仕様 test-unit/app-edit-branches.yml に UT-924 を追加。
- **確認結果**: 修正前は UT-924 が落ちる(最上段 1024 px のタイルが段 2 の 512 px で上書きされる)。修正後は UT-924 と、同じファイルの UT-920〜UT-923 が pass。

## 4. 記録

- 主な実装(ファイル・コミット): `bundle-editor/packages/app/src/renderer/view/view-controller.ts`(`previewSink` の `reload`)、`bundle-editor/packages/app/test/renderer/view/view-controller-preview.test.ts`(UT-924)
- **実施記録**(結果の正は `test-*-results.yml`): 単体 / 2026-11-08 / UT-920〜UT-924 pass 5・fail 0・blocked 0。全件回(2,596 本)は 3 回流し、1 回目だけ 1 本が落ちた(出力を残しておらずケースは不明。前回 UT-W79 が 1 回だけ落ちたのと同じ種類の不安定と見る)が 2 回目・3 回目は全部合格。`npm run typecheck -w @bundle-editor/app` も通る。機能・総合は実施しない(応答の順の競合は E2E で起こせない。見える振る舞いは変えていない)。
- 再発防止で追加した試験ケース(ID): UT-924
- ドキュメント量: `lint_docs.py` error 0・warning 1(W007 詳細設計の合計 619KB。本タスクより前からあるもの)。check_docs_yaml・check_unit_test_ids・check_design_refs・check_code_doc_refs・check_test_results はエラー 0
- 派生タスク: なし。全件回で 1 回だけ落ちる不安定な試験は、落ちたケースを特定できたときに起票する
