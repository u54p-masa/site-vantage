---
feature: bundle-editor
title: NavVis bundle 編集ツール
updated: 2026-11-02
---

# 詳細設計書 — NavVis bundle 編集ツール

> V字の下段。上位: [`functional-design.md`](functional-design.md) / 対になる試験仕様: [`test-unit.md`](test-unit.md)(単体試験)。
>
> この文書は地図であり、正はコードとテスト。コードから読めないこと(責務の境界・データと I/F の契約・状態遷移と不変条件・エラー方針・なぜその構造か)だけを書く。

## 本文の分割(目次)

本文は下表のファイルへ分けてある(規約: rvc-dev-model の `docs/writing-conventions.md` §4)。節番号(§)は通しで振ってあるので、「detailed-design.md §n.m」への参照は下表で該当ファイルを引いてから § を辿る。節を追加・修正するときは該当ファイル側を編集する(このファイルへ書き戻さない)。

デスクトップアプリ(`packages/bundle-editor-app`)は統合の手順 5 で消した。アプリだけの節とファイルは消し、残した節の番号は変えない(番号は詰めない)。core と CLI の節がアプリの名前のファイル(`02-03-core-data-api.md`・`08-core-edit-entry.md`)に残るが、参照を壊さないためにファイルの名前は変えない。アプリの設計は SiteVantage の詳細設計書(`docs/features/site-vantage/`)にある。

| 節 | ファイル |
|---|---|
| 1. ファイル構成設計(1.1.〜1.4.) | [01-02-files-data.md](detailed-design/01-02-files-data.md) |
| 2. データ詳細設計(2.1.〜2.7.) | [01-02-files-data.md](detailed-design/01-02-files-data.md) |
| 3. I/F 詳細設計(3.1.〜3.7.) | [03-interface.md](detailed-design/03-interface.md) |
| 2. データ詳細設計のうち地図の素材と site_model.json の読み方(2.9.)/ 3. I/F 詳細設計のうち core の公開 API に足すもの(3.8.) | [02-03-core-data-api.md](detailed-design/02-03-core-data-api.md) |
| 4. 関数・クラス等プログラムレベル設計(4.1.〜4.11.) | [04-05-program-flow.md](detailed-design/04-05-program-flow.md) |
| 5. 主要な処理のプログラムレベル処理フロー(5.1.〜5.7.) | [04-05-program-flow.md](detailed-design/04-05-program-flow.md) |
| 4. 関数・クラス等プログラムレベル設計のうちマスクの適用(4.12.〜4.19.)/ 5. 処理フローのうちマスクの適用(5.8.〜5.10.) | [04-05-mask-apply.md](detailed-design/04-05-mask-apply.md) |
| 編集から使う core と CLI の口: 1. ファイル構成(1.9. 幾何の入口・1.37. 読むだけの入口)/ 2. データ(2.12. マスクのヘルパーの結果の持ち方)/ 3. I/F(3.12.)/ 5. 処理フロー(5.27. 単体試験の合成データ) | [08-core-edit-entry.md](detailed-design/08-core-edit-entry.md) |
| ボリュームごとの処理の方式・強さ・色(値の解決と重なりの規則): 1. ファイル構成(1.21.)/ 2. データ(2.21.) | [18-per-volume-settings.md](detailed-design/18-per-volume-settings.md) |
| 点群の処理のプレビュー(点の判定・塗り方の集計): 1. ファイル構成(1.22.)/ 4. プログラム(4.50.〜4.51.) | [19-cloud-process-preview.md](detailed-design/19-cloud-process-preview.md) |
| 垂直のボリューム(向きと面・局所座標の判定): 1. ファイル構成(1.23.)/ 2. データ(2.22.)/ 3. I/F(3.20.)/ 4. プログラム(4.55.) | [20-vertical-volume.md](detailed-design/20-vertical-volume.md) |
| 自由の点群マスク(面のデータ・写像): 1. ファイル構成(1.32.)/ 2. データ(2.31.)/ 4. プログラム(4.71.) | [29-free-volume.md](detailed-design/29-free-volume.md) |
| NVD(入力の種類の判定・サイトへの写像・書き出しと注記・既定の名前): 1. ファイル構成(1.36.)/ 2. データ(2.34.1.〜2.34.3.)/ 3. I/F(3.21.1.)/ 4. プログラム(4.75.1.〜4.75.4.)/ 5. 処理フロー(5.58.1.〜5.58.2.) | [33-nvd.md](detailed-design/33-nvd.md) |
| 6. 対応関係 | [06-07-mapping-constraints.md](detailed-design/06-07-mapping-constraints.md) |
| 7. 既知の制約 | [06-07-mapping-constraints.md](detailed-design/06-07-mapping-constraints.md) |
