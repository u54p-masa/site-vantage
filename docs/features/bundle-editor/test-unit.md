---
feature: bundle-editor
title: NavVis bundle 編集ツール
updated: 2026-10-29
---

# 単体試験仕様書 — NavVis bundle 編集ツール

> V字の下段(詳細設計)に対応する試験。**プログラム的に試験する**。対象: [`detailed-design.md`](detailed-design.md)。

## 1. テストケース

**ケースの正は [`test-unit.yml`](test-unit.yml)**(このファイルには書かない)。

- ブラックボックス(`type: blackbox`)とホワイトボックス網羅(`type: whitebox`)を YAML で管理する
- 実行コマンド・フレームワーク・カバレッジ目標は YAML の `meta:` に、カバレッジ実測は結果ファイルの `meta.coverage_measured` に記録する
- 人間が観点を足すときは YAML に `id / title / origin: human / status: draft` の数行を追記するだけでよい
- 実行結果は `test-unit-results.yml`(実行者が書く)。閲覧用 XLSX: `python3 <プラグイン>/scripts/export_tests.py docs/features/<feature> -o tests.xlsx`

## 2. 方針

- 網羅基準:(分岐網羅 等。YAML `meta.coverage_basis` と一致させる)
- 対象モジュールと除外(理由付き):
- 未到達分岐と理由(あれば):

## 3. 最新の実施状況

結果の正は [`test-unit-results.yml`](test-unit-results.yml)(ケースごとの結果と `meta.last_run`)。ここには要約だけを書く(3 行以内。実施のたびに上書き)。

- 最終実施: YYYY-MM-DD / 合否: pass n / fail n / blocked n / untested n
- 実施したタスク: [<ID>](../../tasks/done/<ID>.md)(実施記録・レビュー記録はタスクの記録欄)

レビュー記録・実施記録の本体はこのファイルに置かない(規約 writing-conventions.md §6)。
