---
feature: bundle-editor
title: NavVis bundle 編集ツール
updated: 2026-10-29
---

# 総合試験仕様書 — NavVis bundle 編集ツール

> V字の最上段(要件)に対応する試験。**受入シナリオ + 非機能(性能・メモリ・非破壊・ネットワーク・動作環境・表示)**を検証する。対象: [`requirements.md`](requirements.md)。実施は devcontainer 上で CLI を実サンプルに当てる(ブラウザ・AWS は使わない)。

## 1. テストケース

**ケースの正は [`test-system.yml`](test-system.yml)**(このファイルには書かない)。

- 受入シナリオ(`category: acceptance`)・性能(`performance`)・セキュリティ(`security`)・その他の非機能(`other`)を YAML で管理する
- 人間が観点を足すときは YAML に `id / title / origin: human / status: draft` の数行を追記するだけでよい
- 全 REQ・AC・非機能要件がいずれかのケースの `req_ref` でカバーされること
- 実行結果は `test-system-results.yml`(実行者が書く)。閲覧用 XLSX: `python3 <プラグイン>/scripts/export_tests.py docs/features/bundle-editor -o tests.xlsx`

## 2. 前提環境

### 2.1. 実行環境

- devcontainer(Linux)の Node で、`bundle-editor/` を機能設計の手順でビルドした CLI を使う。CLI の引数・出力の形は機能設計(`functional-design.md`)に従い、ケースはコマンド名(`inspect` / `roundtrip` / `export --project`)と要件の振る舞いだけを前提にする。
- ネットワーク・ブラウザ・AWS は使わない。IVION への取り込み(AC-4)と Windows・macOS での実行は利用者が手で行い、実行者は成果物を渡して結果を受け取る。

### 2.2. 試験データ

- 実サンプル(gitignore 済み。読むだけで、変更・移動・削除しない):
  - M6 型: `temp/kke-ns-test_2026-06-02.bundle`(約 640 MB・8 データセット・97 パノラマ)
  - VLX 型: `temp/level-scan_2026-10-29.bundle`(約 682 MB・1 データセット・51 パノラマ・22,904,258 点)
- 各ケースは作業フォルダ `temp/bundle-editor-st/<ケース ID>/` を作り、サンプルをそこへコピーしてから、**コピーに対して** CLI を実行する(元のサンプルへ CLI を直接当てない)。
- 作業フォルダは各ケースの `cleanup` で、そのケースが作ったフォルダごと消す。

### 2.3. エントリ照合(各ケースから参照する共通手順)

- ツールを使わない手段(Python の `zipfile` など)で、比べる 2 つの bundle のエントリを列挙する。
- 照合 A(中身): エントリ名の列(順序込み)が一致し、各エントリの展開後の内容の SHA-256 が一致すること。
- 照合 B(圧縮後のバイト列): 指定したエントリについて、圧縮方式・圧縮後サイズ・CRC-32 が一致すること。
- 照合の結果(エントリ総数・不一致の件数と名前)を結果ファイルの note か証跡として残す。

### 2.4. 後片付けの共通事項

- 消してよいのは各ケースが作った `temp/bundle-editor-st/<ケース ID>/` だけ。`temp/` 直下のサンプルと他のファイルには触れない。
- IVION へ取り込んだサイトの扱いは、取り込んだ利用者が決める(実行者は IVION を操作しない)。

## 3. 最新の実施状況

結果の正は [`test-system-results.yml`](test-system-results.yml)(ケースごとの結果と `meta.last_run`)。ここには要約だけを書く(3 行以内。実施のたびに上書き)。

- 最終実施: 2026-10-29(pass 16・fail 0・blocked 2。ST-O2・ST-O3 は利用者待ち。ST-10 は利用者の IVION 取り込み・表示 OK の報告で pass)
- 実施したタスク: [20261029-01-bundle-editor-core](../../tasks/doing/20261029-01-bundle-editor-core.md)(実施記録・レビュー記録はタスクの記録欄)

レビュー記録・実施記録の本体はこのファイルに置かない(規約 writing-conventions.md §6)。
