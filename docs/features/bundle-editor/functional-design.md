---
feature: bundle-editor
title: NavVis bundle 編集ツール
updated: 2026-11-02
---

# 機能設計書 — NavVis bundle 編集ツール

> V字の中段。要件をどう実現するかを機能レベルで設計する。上位: [`requirements.md`](requirements.md) / 対になる試験仕様: [`test-functional.md`](test-functional.md)(機能試験 = E2E)。

## 本文の分割(目次)

本文は下表のファイルへ分けてある(規約: rvc-dev-model の `docs/writing-conventions.md` §4)。節番号(§)は通しで振ってあるので、「functional-design.md §n.m」への参照は下表で該当ファイルを引いてから § を辿る。節を追加・修正するときは該当ファイル側を編集する(このファイルへ書き戻さない)。

デスクトップアプリ(`packages/bundle-editor-app`)は統合の手順 5 で消した。アプリだけの節(1.4.〜1.6.・2.6.〜2.33.・2.34. の上面図・4.9.〜4.28.)は消し、番号は詰めない。アプリの設計は SiteVantage の機能設計書(`docs/features/site-vantage/`)にある。

| 節 | ファイル |
|---|---|
| 1. アーキテクチャ設計(1.1.〜1.3.) | [01-02-architecture-cli.md](functional-design/01-02-architecture-cli.md) |
| 2. フロントエンド・UI 機能設計のうち CLI(2.1.〜2.5.) | [01-02-architecture-cli.md](functional-design/01-02-architecture-cli.md) |
| 2. フロントエンド・UI 機能設計のうち NVD(2.34.) | [22-nvd.md](functional-design/22-nvd.md) |
| 3. サーバサイド機能設計(3.1.〜3.14.) | [03-core.md](functional-design/03-core.md) |
| 3. サーバサイド機能設計のうち編集から使う core の口(3.15.〜3.16.) | [06-core-edit-entry.md](functional-design/06-core-edit-entry.md) |
| 4. 主要な処理の処理方式・シーケンスのうち書き出し(4.1.〜4.8.) | [04-05-sequence-mapping.md](functional-design/04-05-sequence-mapping.md) |
| 5. 対応関係 | [04-05-sequence-mapping.md](functional-design/04-05-sequence-mapping.md) |
