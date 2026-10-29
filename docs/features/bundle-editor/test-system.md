---
feature: bundle-editor
title: NavVis bundle 編集ツール
updated: 2026-10-29
---

# 総合試験仕様書 — NavVis bundle 編集ツール

> V字の最上段(要件)に対応する試験。**受入シナリオ + 非機能(性能・セキュリティ)**を検証する。対象: [`requirements.md`](requirements.md)。実施は実環境(ブラウザ + 実サーバ)。

## 1. テストケース

**ケースの正は [`test-system.yml`](test-system.yml)**(このファイルには書かない)。

- 受入シナリオ(`category: acceptance`)・性能(`performance`)・セキュリティ(`security`)を YAML で管理する
- 人間が観点を足すときは YAML に `id / title / origin: human / status: draft` の数行を追記するだけでよい
- 全 REQ がいずれかのケースの `req_ref` でカバーされること
- 実行結果は `test-system-results.yml`(実行者が書く)。閲覧用 XLSX: `python3 <プラグイン>/scripts/export_tests.py docs/features/<feature> -o tests.xlsx`

## 2. 前提環境

- テスト環境 / ログイン / 対象データ
- 後片付けの共通事項

## 3. 最新の実施状況

結果の正は [`test-system-results.yml`](test-system-results.yml)(ケースごとの結果と `meta.last_run`)。ここには要約だけを書く(3 行以内。実施のたびに上書き)。

- 最終実施: YYYY-MM-DD / 合否: pass n / fail n / blocked n / untested n
- 実施したタスク: [<ID>](../../tasks/done/<ID>.md)(実施記録・レビュー記録はタスクの記録欄)

レビュー記録・実施記録の本体はこのファイルに置かない(規約 writing-conventions.md §6)。
