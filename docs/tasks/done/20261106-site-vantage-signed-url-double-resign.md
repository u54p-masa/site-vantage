---
id: 20261106-site-vantage-signed-url-double-resign
type: bugfix
title: SiteVantage — 署名付き URL の期限前の取り直しが 1 本でなく 2 本発行される(FT-77 b)
feature: site-vantage
target: site-vantage/src/main/(署名付き URL の発行と期限の管理、キャッシュの HEAD の経路)
status: done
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

- [x] 1. 原因の特定(メインのログで発行の呼び元を見る)
- [x] 2. 設計の改め(1 本にまとめる規則を書く)と修正
- [x] 3. 単体試験・FT-77 の再実施

## 4. 原因と対処

### 4.1. 原因

- 別の経路が余分に発行していたのではない。メインの `signed/url` の POST は `SiteSession` の `#issue` の 1 か所だけで、データセットを開く・本文の GET(`#fetchData`)・キャッシュの ETag の HEAD と Range 0-0 の GET(`#probe`)・403 の後の取り直しは、どれも `#signedBase` を通っていた(同じ prefix の同時の発行は `#issuing` で 1 本にまとまっている)。`signed/url` を出すコードは main の中に他に無い(`grep 'storage/download'`)。
- 根本原因は「期限の前」の決め方。`#signedBase` は期限までの残りが一律 60 秒(`SIGNED_URL_MARGIN_MS`)を切ると発行し直していた。FT-77 b の URL は有効な長さが 70 秒なので、取り直した URL は受け取って 10 秒で「期限の前」に入り、読み足しが 10 秒を超えて続くと次を発行する。有効な長さが 60 秒以下なら、読むたびに発行する形になる。
- 根拠: 取り直す前のコードで FT-77 を流すと、D11 の発行は最初の 1 本の後 24.9 秒と 37.3 秒(差 12.4 秒 ≧ 70 − 60 = 10 秒)。2026-11-06 の 25.3 秒と 35.4 秒(差 10.1 秒)も同じ形。2026-11-03 に 1 本だったのは、当時の読み足しが取り直しから 10 秒の中に収まっていたためで、キャッシュの HEAD(機能設計 §7.3)が入って読みの本数と時間が増え、10 秒を超えるようになって表に出た。

### 4.2. 対処

- 機能設計 §4.4(`functional-design/base-s04.md`): どの読みも同じ 1 つの口から署名付き URL を受けること、「期限の前」を「残りが 60 秒と、受け取った時点の有効な長さの半分の、短いほうを切ったとき」とすることを書いた。
- 詳細設計 §5.3(`detailed-design/base-s05.md`): 取り直しの時刻を `受け取った時刻 + L − min(60 秒, L / 2)`(`L = expires_at_millis − 受け取った時刻`、`L` が 0 以下なら使い回さない)とし、発行は `signedBase` の 1 か所だけで行うことを書いた。§4.4 の定数の一覧も合わせた。有効な長さが 2 分以上なら従来どおり期限の 60 秒前。
- コード: `site-vantage/src/main/site-session.ts` の `SignedEntry` を `expiresAt` から `refreshAt` に替え、`signedRefreshAt` で受け取った時点に取り直しの時刻を決める。`#signedBase` は今が `refreshAt` 以前なら使い回す。
- 単体試験: UT-78(`test-unit/main-points.yml`、`site-vantage/test/main/site-session.test.ts`)を足した(有効な長さ 70 秒で 34 秒・35 秒ちょうどは使い回し、36 秒で 1 本、取り直した URL も 35 秒は使い回して 36 秒で次の 1 本、期限ちょうどの URL は読むたびに発行)。UT-50(有効な長さ 5 分で残り 61・60・59 秒)は従来の値のまま通る。
- 機能試験: FT-77 b の待ちを「20 秒」から「最後の発行から 40 秒(有効な長さの半分の 35 秒を過ぎるまで)」に改めた(`e2e/ft-failure.spec.ts`・`test-functional/failure-guard.yml`)。20 秒の待ちのままでは、新しい規則で取り直しが読み足しの途中(35 秒)に来るかどうかが読み込みの速さで揺れるため。期待も「取り直しは 1 本だけで 403 が無い」と書き直した。

### 4.3. 前提・判断

- E2E は FT-77 だけを流した(ユーザー指示で他の E2E・UI 画像の撮り直し・総合試験仕様の更新は後回し)。`test-functional-results.yml` は呼び手が書くので触っていない。
- トークンの更新の 60 秒前(`ivion-client.ts`)は対象外(有効な長さの短いトークンの報告が無く、範囲を広げない)。

## 5. 確認

- 修正前の FT-77: b が fail(D11 の発行が 3 本。24.9 秒・37.3 秒)、a・c は pass。
- 修正後の FT-77: a・b・c とも pass(b の取り直しは 35.9 秒の 1 本、403 は 0、知らせ・view-failed は 0)。待ちを最後の発行から 40 秒に改めた後も a・b・c とも pass(b の取り直しは 40.1 秒の 1 本、読み足し 156 本、403 は 0)。
- vitest: `npx vitest run test/main/` が 163 ファイル 2948 件 pass。
- `tsc --noEmit`(renderer・node・test)と `node scripts/build.ts --production --test-hooks` が通る。
- 文書の検査: `check_docs_yaml`・`check_design_refs`・`check_code_doc_refs`・`check_i18n_key_refs`・`check_unit_test_ids`(site-vantage)がエラー 0。`check_spec_source_paths` のエラー 6 件は worktree に `ng-apps/node_modules` が無いことによる mmview2 の spec の分で、本件と関係しない。
