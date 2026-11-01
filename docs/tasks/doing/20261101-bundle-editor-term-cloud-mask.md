---
id: 20261101-bundle-editor-term-cloud-mask
type: feature-modify
title: NavVis bundle 編集ツール — 表示の「ボリューム」を「点群マスク」に改める
feature: bundle-editor
target: bundle-editor/packages/app・cli の辞書(i18n/ja.json)
status: doing
created: 2026-11-01
flow: impl-first
---

# 表示の「ボリューム」を「点群マスク」に改める

## 1. やりたいこと

2026-11-01 のユーザー指示「ボリューム は 点群マスク に用語を変えて」。

## 2. 補足・制約

- 変えるのはアプリと CLI の表示文言(辞書)。コードの識別子・プロジェクトファイルのキー(`volumes`)・エラーコードは変えない。保存済みの名前(「ボリューム 1」)も変えない。
- 設計書・試験仕様の「ボリューム」(約 1,250 か所)は一括で置き換えず、編集するときに順次直す。
- 試験仕様で画面の文言を読むケースは、再実施の前に文言を直す。

## 3. フェーズ

- [x] 1. 辞書の変更・単体試験
- [ ] 2. 実物レビュー
