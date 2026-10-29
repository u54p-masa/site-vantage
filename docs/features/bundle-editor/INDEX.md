# 索引 — bundle-editor

生成物(`scripts/build_doc_index.py`)。手で編集しない。読むべき § をここで決め、ファイルは該当 § だけ読む。

## 1. 文書と節

| ファイル | § | サイズ | 要約 |
|---|---|---|---|
| [README.md](README.md) | (全体) | 1.6KB | feature: bundle-editor |
| | 1. ドキュメント (L12) | 0.7KB | V字 | ドキュメント | |
| | 2. 関連タスク (L26) | 0.3KB | 1 行 1 タスク。何を変えたかの一言と、そのタスクにあるレビュー記録・実施記録の有無。 |
| [detailed-design.md](detailed-design.md) | (全体) | 2.0KB | feature: bundle-editor |
| | 1. ファイル構成設計 (L13) | 0.1KB | 追加・変更するファイル/ディレクトリと役割 |
| | 2. データ詳細設計(DB / ファイル) (L18) | 0.1KB | データモデル・スキーマ(DB / ストレージ / ファイル形式 等) |
| | 3. I/F 詳細設計(API / I/F ファイル) (L23) | 0.2KB | API エンドポイント(メソッド・パス・リクエスト/レスポンス・エラー) |
| | 4. 関数・クラス等プログラムレベル設計 (L28) | 0.1KB | 主要なクラス/サービス/関数のシグネチャと責務 |
| | 5. 主要な処理のプログラムレベル処理フロー (L33) | 0.1KB | 主要処理のフロー(擬似コード / フローチャート) |
| | 6. 対応関係 (L38) | 0.1KB | 機能設計 §… | 実装対象(ファイル/クラス/関数) | 単体試験(test-unit.yml の… |
| | 7. 既知の制約 (L44) | 0.2KB | 実装上の制約で、最終状態を理解するのに要るものだけ(外部依存由来・受け入れた不完全さ・逆起こしの位置… |
| [functional-design.md](functional-design.md) | (全体) | 1.9KB | feature: bundle-editor |
| | 1. アーキテクチャ設計 (L11) | 0.2KB | この機能の構成(コンポーネント / サービス / モジュール) |
| | 2. フロントエンド・UI 機能設計 (L17) | 0.1KB | 画面・パネル・ダイアログの構成、遷移 |
| | 　2.1. UI イメージ (L23) | 0.7KB | UI を伴う機能では画面イメージを draw.io で作図して ui/ に置き、書き出した PNG … |
| | 3. サーバサイド機能設計 (L33) | 0.1KB | 提供する機能・エンドポイントの役割 |
| | 4. 主要な処理の処理方式・シーケンス (L39) | 0.1KB | 主要ユースケースの処理方式(方式の選択理由) |
| | 5. 対応関係 (L44) | 0.1KB | 要件 (REQ) | 本書での実現方針 | 機能試験(test-functional.yml のケー… |
| [requirements.md](requirements.md) | (全体) | 1.9KB | feature: bundle-editor |
| | 1. 目的・背景 (L13) | 0.1KB | この機能を作る理由、解決したい課題、利用者 |
| | 2. スコープ (L17) | 0.1KB | 対象に含むもの |
| | 3. 機能要件 (L22) | 0.1KB | ID | 要件 | 対応する総合試験(test-system.yml のケースID) | |
| | 4. 非機能要件 (L28) | 0.1KB | 性能: |
| | 5. 受入基準 (L35) | 0.6KB | この機能が「完成」と言える条件(総合試験の合格条件)を、AC-n の ID を振った表で書く。 |
| | 6. 制約・前提 (L48) | 0.4KB | 依存する外部システム・既存機能・データ |
| [test-functional.md](test-functional.md) | (全体) | 1.9KB | feature: bundle-editor |
| | 1. テストケース (L11) | 0.5KB | ケースの正は test-functional.yml(このファイルには書かない)。 |
| | 2. 前提環境 (L18) | 0.3KB | テスト環境 / ログイン / 対象データ |
| | 3. 最新の実施状況 (L24) | 0.5KB | 結果の正は test-functional-results.yml(ケースごとの結果と meta.l… |
| [test-system.md](test-system.md) | (全体) | 1.6KB | feature: bundle-editor |
| | 1. テストケース (L11) | 0.6KB | ケースの正は test-system.yml(このファイルには書かない)。 |
| | 2. 前提環境 (L20) | 0.1KB | テスト環境 / ログイン / 対象データ |
| | 3. 最新の実施状況 (L25) | 0.5KB | 結果の正は test-system-results.yml(ケースごとの結果と meta.last_… |
| [test-unit.md](test-unit.md) | (全体) | 1.7KB | feature: bundle-editor |
| | 1. テストケース (L11) | 0.7KB | ケースの正は test-unit.yml(このファイルには書かない)。 |
| | 2. 方針 (L20) | 0.2KB | 網羅基準:(分岐網羅 等。YAML meta.coverage_basis と一致させる) |
| | 3. 最新の実施状況 (L26) | 0.5KB | 結果の正は test-unit-results.yml(ケースごとの結果と meta.last_ru… |

## 2. 試験ケース

| ファイル | 種別 | ケース数 | ID 範囲 |
|---|---|---|---|
| [test-functional-results.yml](test-functional-results.yml) | 結果 | 1 | 実行結果(最新: meta.last_run) |
| [test-functional.yml](test-functional.yml) | 定義 | 1 | FT-1 〜 FT-1 |
| [test-system-results.yml](test-system-results.yml) | 結果 | 1 | 実行結果(最新: meta.last_run) |
| [test-system.yml](test-system.yml) | 定義 | 3 | ST-1 〜 ST-S1 |
| [test-unit-results.yml](test-unit-results.yml) | 結果 | 1 | 実行結果(最新: meta.last_run) |
| [test-unit.yml](test-unit.yml) | 定義 | 2 | UT-1 〜 UT-W1 |
