---
id: 20261106-site-vantage-skip-reasons-on-check
type: feature-modify
title: SiteVantage — 「差分を確認」でも取得できなかった件の理由とログを残し、右パネルのダウンロードの行にも理由のツールチップと「取得できなかった記録を開く」を出す
feature: site-vantage
target: site-vantage/(main の PIN の仕事、renderer の右パネルのキャッシュの節、i18n)
status: done
created: 2026-11-06
issue: "2026-11-06 のユーザー指示「この 6 件取得できずの理由がしりたい」。別 PC の版で「差分を確認」を押しても理由が出ず(確認では件数も理由も置き直さず、ログも書かなかった)、右パネルのダウンロードの行には理由もログの入口も無かった"
interactive: false
upstream_model: fable
flow: design-first
---

# SiteVantage — 差分の確認でも取得できなかった理由を残す(機能の改修)

## 1. やりたいこと

取得できなかった件の理由(§49.13)と詳細なログ(§49.14)は、ダウンロードの取得を終えたときだけ置いていた。利用者が理由を知りたいときに取り直しまで要るのは重いので、「差分を確認」(`check`)でも同じ規則で件数・理由を置き直し、飛ばしがあればログを書く。あわせて、右パネルの「ダウンロードしたサイト」の行にも、状態の文言のツールチップに理由の一覧を出し、ログがあれば操作の末尾に「取得できなかった記録を開く」を出す。

## 2. 決定事項

- `runPinJob` の `check` は終わりに `pin.skipped`・`pin.skippedItems` を置き直し、飛ばしがあれば状態 `checked` でログを書いて `pin.skipLog` に置き、無ければ null にする(取得と同じ規則)。
- 右パネルの行: `pinActions` は終わった状態(完了・差分あり・中断・容量不足)で `hasSkipLog` なら末尾に `log` を足す(ログインが無くても押せる)。状態の文言の `title` は `pinStatusTitle`(`skippedListText`)。
- 文書: 機能設計 §7.10・§49.13・§49.14、詳細設計 §49.9・§49.10・§49 のファイル表。単体 UT-564・UT-6145・UT-6153 の改め。E2E は変えない(偽 IVION の FT-3104 の流れは取得のまま)。

## 3. フェーズ

- [x] 1. 設計の改め
- [x] 2. 単体試験仕様の改め
- [x] 3. 実装 → 単体試験(cache-panel・pin-job・skip-log・ipc・cache-api の 330 件が合格、typecheck 0 件)
- [x] 4. 検査(docs_yaml・unit_test_ids・design_refs・i18n_key_refs・code_doc_refs が 0 件)

## 4. 記録

- 2026-11-06: 実装と文書を同じコミットで入れた。別 PC の版で「差分を確認」を押せば、サイトの情報と右パネルの行のツールチップに理由が出て、「取得できなかった記録を開く」でログが開く。
