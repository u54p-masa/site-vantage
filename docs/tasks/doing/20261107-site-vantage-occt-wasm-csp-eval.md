---
id: 20261107-site-vantage-occt-wasm-csp-eval
type: bugfix
title: SiteVantage — wasm の STEP・IGES・BREP の変換が CSP の EvalError で一度も動いていなかった(occt-import-js の embind が文字列の eval を要る)
feature: site-vantage
target: ng-apps/occt-import-js-0.0.23-4gb.2.tgz(作り直し)、ng-apps/tools/occt-import-js-4gb/、site-vantage/package.json、site-vantage の機能設計 §13.17.2、model3d-cad 詳細設計 §4.31
status: doing
created: 2026-11-07
issue: "20261107-site-vantage-cad-native-convert の E2E(FT-4714・FT-4715)で検出。未導入のときの wasm の変換が「EvalError: 'unsafe-eval' is not an allowed source of script」で失敗する"
interactive: false
---

# SiteVantage — wasm の CAD 変換が CSP の EvalError で動かない

## 1. 事象

CAD 変換の部品が未導入のとき(今までの唯一の経路)、配置ダイアログの試し読みで STEP の解析が `EvalError: … 'unsafe-eval' is not an allowed source of script: script-src 'self' 'wasm-unsafe-eval'` で失敗し、行を置けない。IGES・BREP も同じ。SiteVantage の E2E に STEP のケースが無かったため見つかっていなかった。

## 2. 原因(debugger の分析、2026-11-07)

- 私家版 `occt-import-js-0.0.23-4gb.1.tgz` の glue は Emscripten 3.1.69 の embind で、`DYNAMIC_EXECUTION` が既定の 1 のまま。`craftInvokerFunction` が C++ の関数の登録ごとに呼び出し口を文字列から `new Function` で組み立てるため、module の初期化(`occtimportjs({locateFile})`)の時点で CSP の `'unsafe-eval'` 禁止に当たる。
- 今回の差分(§67)とは無関係(差分は型の移動と包みだけ)。バンドルの設定(`define`・`platform`)や worker の読み方では直せない。Node で `--disallow-code-generation-from-strings` を付けると同じ EvalError になり、`craftInvokerFunction` を closure 版に差し替えた写しでは `cube-1m.step` の変換が通った(メッシュ 1・index 36)。
- mmview2 は CSP で eval を禁じていないため表に出ていなかった。

## 3. 対処(決定)

- A: Emscripten の正規の CSP 対応 `-sDYNAMIC_EXECUTION=0` を足して tgz を作り直す(`ng-apps/tools/build_occt_import_js_4gb.sh --build 2` → `occt-import-js-0.0.23-4gb.2.tgz`)。CSP は今のまま。site-vantage の `package.json` を 4gb.2 に向ける。mmview2(ng-apps/package.json)は 4gb.1 のまま(CSP の制約が無く、切り替えは別タスク)。
- 文書: `ng-apps/OCCT_IMPORT_JS_4GB.md`(出どころの表に 4gb.2 の行)、model3d-cad 詳細設計 §4.31(リンク指定に `-sDYNAMIC_EXECUTION=0`。4gb.2 から)、site-vantage 機能設計 §13.17.2(wasm の glue は `DYNAMIC_EXECUTION=0` で作ったものに限る)。
- 再発防止: 単体試験 1 件(同梱の glue を Node の `--disallow-code-generation-from-strings` で初期化して `ReadStepFile` が通る)。機能試験は FT-4714(wasm の試し読み)が受け皿。

## 4. フェーズ

- [ ] 1. tgz の作り直し(Docker)と差し替え、文書と単体試験
- [ ] 2. 確認(単体、E2E の FT-4714 の段)
- [ ] 3. 完了処理

## 5. 記録
