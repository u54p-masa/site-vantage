---
id: 20261107-site-vantage-occt-wasm-csp-eval
type: bugfix
title: SiteVantage — wasm の STEP・IGES・BREP の変換が CSP の EvalError で一度も動いていなかった(occt-import-js の embind が文字列の eval を要る)
feature: site-vantage
target: ng-apps/occt-import-js-0.0.23-4gb.2.tgz(作り直し)、ng-apps/tools/occt-import-js-4gb/、site-vantage/package.json、site-vantage の機能設計 §13.17.2、model3d-cad 詳細設計 §4.31
status: done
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

- [x] 1. tgz の作り直し(Docker)と差し替え、文書と単体試験
- [x] 2. 確認(単体、E2E の FT-4714 の段)
- [x] 3. 完了処理

## 5. 記録

### 5.1. 分析と修正(debugger、opus。2026-11-07)

- 切り分け: `git diff HEAD -- site-vantage/src/renderer/view/model3d/` の差分は型の移動と包みだけで実行されるコードは変わっておらず、Node で glue を直接読むと `--disallow-code-generation-from-strings` のときだけ同じ EvalError になった。原因は private 版 tgz の embind(`DYNAMIC_EXECUTION=1`)。
- 修正: `ng-apps/tools/occt-import-js-4gb/in_container.sh` の `LINK_FLAGS` に `-sDYNAMIC_EXECUTION=0` を足し(`occtImportJsBuild` に `dynamicExecution`・`linkFlags` を記録)、`bash ng-apps/tools/build_occt_import_js_4gb.sh --build 2 --jobs 8` で `ng-apps/occt-import-js-0.0.23-4gb.2.tgz`(4,385,923 バイト)を作った。Docker で 4,611 秒(約 77 分。手順書の目安より長い。同時に E2E と単体試験が走っていた)。wasm の上限 4GB は ok、glue の `newFunc(Function` は 0 件(4gb.1 は 2 か所)。
- 差し替え: `site-vantage/package.json` を 4gb.2 に向け `package-lock.json` を更新。`ng-apps/package.json`(mmview2)は 4gb.1 のまま(CSP の制約が無い。切り替えは別タスク)。`test/scripts/package-json.test.ts` の依存の版の期待値を 4gb.2 に直した。
- 再発防止: `test/renderer/view/model3d/occt-glue-csp.test.ts`(UT-7176。`test-unit/cad-convert-2.yml`)。4gb.1 では赤、4gb.2 で緑。web-ifc の glue に `new Function` は無いことも確かめた。
- 文書: `ng-apps/OCCT_IMPORT_JS_4GB.md` の出どころの表に 4gb.2 の行、model3d-cad 詳細設計 §4.31 にリンク指定、site-vantage 機能設計 §13.17.2 に「同梱する wasm の glue は `-sDYNAMIC_EXECUTION=0` で作ったものに限る」、詳細設計 `model3d.md` と `test-unit/model3d-ipc.yml` の参照を 4gb.2 に。
- 確認: `npx vitest run test/renderer/view/model3d` 157 件 pass、`node scripts/build.ts --production --test-hooks` exit 0(worker のチャンクに `newFunc(Function` 0 件、wasm は 4gb.2 と一致)、E2E の FT-4714 pass(「変換: wasm 1.0 秒」)、FT-4715 手順 3 の wasm の変換も通過。`check_code_doc_refs`(site-vantage・model3d-cad)・`check_unit_test_ids`・`check_spec_source_paths` は exit 0。`tests/build_occt_import_js_4gb.test.sh` 52 件 pass。
- 残: mmview2 の 4gb.2 への切り替え(別タスク。CSP の制約が無いので急がない)。

### 5.2. 完了処理

- E2E: FT-4714(wasm 0.7 秒)・FT-4715(取り除いた後の wasm 1.3 秒)pass。総合試験 ST-418 の手順 1(wasm 1.4 秒)・ST-420(CSP に `'unsafe-eval'` なし)pass。
- 実施しなかった範囲: mmview2 の 4gb.2 への切り替え(別タスク)、Docker ビルドの再現性の確認(1 回だけ)。

