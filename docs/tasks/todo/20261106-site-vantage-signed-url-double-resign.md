---
id: 20261106-site-vantage-signed-url-double-resign
type: bugfix
title: SiteVantage — 署名付き URL の期限前の取り直しが 1 本でなく 2 本発行される(FT-77 b)
feature: site-vantage
target: site-vantage/src/main/(署名付き URL の発行と期限の管理、キャッシュの HEAD の経路)
status: todo
created: 2026-11-06
issue: "2026-11-06 の全 E2E の一括実行で FT-77 の b が fail。Deep 棟(D11)で signed/url の expires_at_millis を 70 秒後にして開き、20 秒待ってホイールで読み足しを起こすと、期限前の取り直しが最初の発行から 25 秒と 35 秒の 2 本(設計は同じ prefix で 1 本)。a(1 回だけの 403 の取り直し)と c(常に 403)は pass。画面の失敗や知らせは無い(余分な POST が 1 本)"
interactive: false
upstream_model: fable
flow: design-first
---

# SiteVantage — 署名付き URL の期限前の取り直しが 2 本発行される(不具合)

## 1. 症状

- FT-77 b(`e2e/ft-failure.spec.ts`)で、D11 の `signed/url` の発行が最初の 1 本の後、25.3 秒と 35.4 秒に 1 本ずつ(計 3 本)。期待は最初の 1 本 + 期限前の取り直し 1 本。
- 2026-11-03 の実施では 1 本だった。以後に入ったキャッシュ(機能設計 §7。本文の GET の前に ETag の HEAD を送る)やパノラマの範囲の読み(§43)が、点群の読み手と別に署名を求めている可能性がある。

## 2. 切り分けの手がかり

- `issued` の 3 本はどれも `POST /api/site/106/storage/download/prefix/signed/url` で、層の情報は無い。メインのログ(`safeLog`)で発行の呼び元(点群の読み手・キャッシュの HEAD・パノラマ)を見分ける。
- 設計: 機能設計 §3.3(署名付き URL の取り直し)、§7.3・§7.9(キャッシュの HEAD)。「同じ prefix の同時の発行は 1 本」と「期限の前に取り直す」の 2 つの規則が、別の経路で二重に働いていないかを見る。

## 3. フェーズ

- [ ] 1. 原因の特定(メインのログで発行の呼び元を見る)
- [ ] 2. 設計の改め(1 本にまとめる規則を書く)と修正
- [ ] 3. 単体試験・FT-77 の再実施
