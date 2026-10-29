---
feature: bundle-editor
title: NavVis bundle 編集ツール
updated: 2026-10-29
---

# 機能試験仕様書(E2E)— NavVis bundle 編集ツール

> V字の中段(機能設計)に対応する試験。**ブラウザで実際に操作する E2E**。**サーバ側は実際に構築した環境**を使う(モック不可)。対象: [`functional-design.md`](functional-design.md)。実行手段: Playwright 等(テスト環境・ログイン情報は `CLAUDE.md` / `docs/architecture/` 参照)。

## 1. テストケース

**ケースの正は [`test-functional.yml`](test-functional.yml)**(このファイルには書かない)。

- 人間が観点を足すときは YAML に `id / title / origin: human / status: draft` の数行を追記するだけでよい(手順・期待結果は試験仕様作成者エージェントが肉付けする)
- 実行結果は `test-functional-results.yml`(実行者が書く)。閲覧用 XLSX: `python3 <プラグイン>/scripts/export_tests.py docs/features/<feature> -o tests.xlsx`

## 2. 前提環境

- テスト環境 / ログイン / 対象データ
- ログインからサイトを開くまでは [docs/testing/README.md](../../testing/README.md) §2.5 に従う(サイトを開いたら §7.3 のアクティブサイトの関門を確かめる)
- 事前セットアップ・後片付けの共通事項(試験で作成したデータは必ず削除)

## 3. 最新の実施状況

結果の正は [`test-functional-results.yml`](test-functional-results.yml)(ケースごとの結果と `meta.last_run`)。ここには要約だけを書く(3 行以内。実施のたびに上書き)。

- 最終実施: YYYY-MM-DD / 合否: pass n / fail n / blocked n / untested n
- 実施したタスク: [<ID>](../../tasks/done/<ID>.md)(実施記録・レビュー記録はタスクの記録欄)

レビュー記録・実施記録の本体はこのファイルに置かない(規約 writing-conventions.md §6)。
