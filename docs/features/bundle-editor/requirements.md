---
feature: bundle-editor
title: NavVis bundle 編集ツール
target: bundle-editor/(Electron + Angular + three.js。Node のコアと CLI)
status: 計画中
updated: 2026-11-02
---

# 要件定義書 — NavVis bundle 編集ツール

> V字の最上段。この機能が「何を満たすべきか」を定義する。対になる試験仕様: [`test-system.md`](test-system.md)(総合試験)。

## 本文の分割(目次)

本文は下表のファイルへ分けてある(規約: writing-conventions.md §4)。節番号(§)・REQ-n・AC-n は分割前のままなので、既存の「requirements.md §n.m」への参照は下表で該当ファイルを引いてから § を辿る。節を追加・修正するときは該当ファイル側を編集する(このファイルへ書き戻さない)。このファイルには本文を置かず、目次と本書の位置づけだけを置く。

| 節 | ファイル |
|---|---|
| 1. 目的・背景 | [s01-s03-core.md](requirements/s01-s03-core.md) |
| 2. スコープ | [s01-s03-core.md](requirements/s01-s03-core.md) |
| 3. 機能要件(REQ-1〜REQ-14・REQ-48〜REQ-50。CLI・コア・マスクを当てた書き出し・NVD) | [s01-s03-core.md](requirements/s01-s03-core.md) |
| 3. 機能要件(REQ-15〜REQ-47・REQ-51。アプリ) | [s03-app.md](requirements/s03-app.md) |
| 4. 非機能要件 | [s04-s06.md](requirements/s04-s06.md) |
| 5. 受入基準(AC-1〜AC-60・AC-65〜AC-76) | [s04-s06.md](requirements/s04-s06.md) |
| 6. 制約・前提 | [s04-s06.md](requirements/s04-s06.md) |
