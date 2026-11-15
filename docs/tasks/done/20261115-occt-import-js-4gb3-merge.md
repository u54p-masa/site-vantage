---
id: 20261115-occt-import-js-4gb3-merge
type: bugfix
title: main と site-vantage が別々に作った同じ名前の occt-import-js-0.0.23-4gb.2.tgz を、両方の修正を入れた 4gb.3 にまとめる
feature: model3d-cad
target: ng-apps/occt-import-js-0.0.23-4gb.3.tgz(作り直し)、ng-apps/tools/occt-import-js-4gb/in_container.sh、ng-apps/package.json、site-vantage/package.json、model3d-cad 詳細設計 §4.31、site-vantage 機能設計 §13.17.2
status: done
created: 2026-11-15
issue: "site-vantage ブランチへ main を取り込んだとき、ng-apps/occt-import-js-0.0.23-4gb.2.tgz が add/add で競合した。同じ名前で中身の違う tgz が 2 本あった"
interactive: false
---

# occt-import-js の 4gb.2 の衝突を 4gb.3 にまとめる

## 1. 事象

2026-11-07 に、同じ版 `0.0.23-4gb.2` の tgz が 2 つのブランチで別々に作られていた。

- main: 上流 PR #69 の patch(組立品に配置された部品の色)を当てたもの([20261107-model3d-cad-occt-assembly-colors](20261107-model3d-cad-occt-assembly-colors.md))。リンクの指定は 4gb.1 と同じ。
- site-vantage: リンクの指定に `-sDYNAMIC_EXECUTION=0` を足したもの(eval を禁じる CSP の下で embind を初期化するため。[20261107-site-vantage-occt-wasm-csp-eval](20261107-site-vantage-occt-wasm-csp-eval.md))。patch は無い。

どちらか片方を採ると、もう片方の修正が落ちる(site-vantage の wasm の変換が EvalError で落ちる、または組立品の色が落ちる)。版の名前が同じなので、変換結果の鮮度の判定(`OCCT_CONVERTER_VERSION`)でも区別できない。

## 2. 対処

- `in_container.sh` の競合は両方を残す(`LINK_FLAGS` に `-sDYNAMIC_EXECUTION=0`、`occtImportJsBuild` に `dynamicExecution`・`linkFlags` と `patches` の両方)。
- `ng-apps/tools/build_occt_import_js_4gb.sh --build 3` で `occt-import-js-0.0.23-4gb.3.tgz` を作り、2 本の 4gb.2 を消す。
- mmview2(`ng-apps/package.json`)と site-vantage(`site-vantage/package.json`)の両方を 4gb.3 に向け、それぞれ `npm install` で lock を作り直す。
- `OCCT_CONVERTER_VERSION` を `occt-import-js@0.0.23-4gb.3` に上げる(どちらかの 4gb.2 が置いた変換結果は次の表示で置き直される)。調査バージョン(`AUDITED_PACKAGE_VERSIONS`、UT-W74)も 4gb.3 にする。
- 単体試験 UT-873 の判定 2 に `dynamicExecution` が `"0"` であることを足す。
- 文書: `ng-apps/OCCT_IMPORT_JS_4GB.md`、model3d-cad の要件・機能設計・詳細設計・移植差・試験仕様、site-vantage の詳細設計・機能設計・単体試験仕様の「今使う版」を 4gb.3 にする。完了済みタスクの記録は書き換えない。

## 3. 記録

- 2026-11-15: site-vantage へ origin/main を取り込むマージの中で行った。
- 2026-11-15: 次の main の取り込みで、main の d3ad2dd97(UT-W157 (a') の同じ失敗を「ツールの `--build` の既定を参照中の番号にそろえる」形で直したもの。[20261115-occt-4gb-tool-default-build](20261115-occt-4gb-tool-default-build.md))と競合した。こちらの直し方(試験が `package.json` から番号を読む)は捨てて main の設計に乗せ、既定の番号を 3 に上げた(`build_occt_import_js_4gb.sh`・試験・詳細設計 §4.31.2・UT-W157・手順書)。
