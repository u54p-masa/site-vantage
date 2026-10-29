---
feature: bundle-editor
title: NavVis bundle 編集ツール
updated: 2026-10-29
---

# 単体試験仕様書 — NavVis bundle 編集ツール

> V字の下段(詳細設計)に対応する試験。**プログラム的に試験する**。対象: [`detailed-design.md`](detailed-design.md)。

## 1. テストケース

**ケースの正は [`test-unit.yml`](test-unit.yml) と `meta.parts` のパーツ([`test-unit/`](test-unit/))**(このファイルには書かない)。

- ブラックボックス(`type: blackbox`)とホワイトボックス網羅(`type: whitebox`)を YAML で管理する
- パーツは core のモジュールの境目(zip / bundle / nvr / potree / ply / project / pipeline / compare-pool)と cli で分け、ケース ID はパーツごとの帯から採る(帯は `meta.parts` のコメント)
- 実行コマンド・フレームワーク・カバレッジ目標は YAML の `meta:` に、カバレッジ実測は結果ファイルの `meta.coverage_measured` に記録する
- 人間が観点を足すときは該当パーツに `id / title / origin: human / status: draft` の数行を追記するだけでよい
- 実行結果は `test-unit-results.yml`(実行者が書く)。閲覧用 XLSX: `python3 <プラグイン>/scripts/export_tests.py docs/features/bundle-editor -o tests.xlsx`

## 2. 前提環境

- devcontainer(Linux)の Node 22。`bundle-editor/` で `npm ci` した状態。ng-apps の `ng build lib` は要らない。
- 試験データはすべて `packages/core/test/synth/` の合成データで、試験の中で作る(詳細設計 §5.7)。サンプル bundle(`temp/` の gitignore 済みのもの)が無い clone でも全件が通ること(要件 AC-3。UT-160 が試験コードの参照を見る)。
- ファイルが要る試験は `os.tmpdir()` の下に試験ごとのフォルダを作り、試験の後で消す。リポジトリの中には何も書かない。
- ネットワークにも AWS にも触れない。

## 3. 方針

- 網羅基準: 分岐網羅(C1)。分母に数える分岐とそれを受け持つケースは `meta.coverage_basis`、目標は `meta.coverage_target`。
- 層の分担: CLI の外から見える振る舞いは機能試験([test-functional.md](test-functional.md) §3)が、サンプル bundle での一致・件数・性能は総合試験が持つ。単体試験は CLI からは観測できない次のものを合成データで持つ: nvr のタイルへの段・面・行・列の割り当て(UT-52・UT-53)、深度の mm への換算(UT-58)、morton の符号化と復号(UT-70〜UT-72・UT-W20・UT-W21)、PLY の頂点ごとの値(UT-100・UT-101)、プロジェクトファイルの知らない項目の書き戻し(UT-111)、ZIP64(UT-13・UT-W1〜UT-W5)、同名のエントリ(UT-16・UT-34)。
- 独立した期待値: 合成の morton と zip は本体のコードを使わずに作り、morton には手で計算した固定のバイト列も持つ(詳細設計 §5.7)。本体の符号化と復号が同じ誤りを共有しても往復の試験だけが通ることを避けるため、往復のケースと固定値のケースを分けて置く。
- エラーコード 21 種と警告 7 種は、集合の完全一致(UT-158)と、それぞれを起こす入力のケースの両方で持つ。CLI の辞書の対応は UT-187 が見る。
- 書き出しの流れは InlinePool で回し、worker_threads の受け渡し(エラーの運搬・異常終了・遅延起動・同じ結果)だけ ThreadPool で回す(UT-155・UT-W45・UT-W46)。
- 対象モジュールと除外:
  - 除外 `workers/worker-entry.ts`: worker スレッドの中で動き、主スレッドのカバレッジ計測に乗らない。振る舞いは UT-155・UT-W45 が ThreadPool 越しに見る。
  - 除外 `test/synth/`: 試験の道具。
- 未到達分岐と理由: 実データで 4 GiB を超える zip は作らない。ZIP64 の判定とレコードの組み立ては値を渡す純関数で境界を通し(UT-W1〜UT-W4)、書きの経路は `zip64: 'always'` で通す(UT-13・UT-W5)。`auto` で実際に ZIP64 へ切り替わる経路(32 ビットを超える位置への書き込み)は単体試験では通らない。
- Windows・macOS の大文字小文字と Unicode の正規化による同一パスの判定は、platform を差し替えて枝だけを通す(UT-W40)。実ファイルシステムでの確認は総合試験の他 OS の項目が持つ。

## 4. 最新の実施状況

結果の正は [`test-unit-results.yml`](test-unit-results.yml)(ケースごとの結果と `meta.last_run`)。ここには要約だけを書く(3 行以内。実施のたびに上書き)。

- 最終実施: 2026-10-29(合格 132 / 不合格 0 / 実施不能 0 / 未実施 0。分岐: core/src 95.3%・cli/src 95.5%・純関数の層 100%)
- 実施したタスク: [20261029-01-bundle-editor-core](../../tasks/doing/20261029-01-bundle-editor-core.md)(実施記録・レビュー記録はタスクの記録欄)

レビュー記録・実施記録の本体はこのファイルに置かない(規約 writing-conventions.md §6)。
