---
id: 20261107-site-vantage-cad-convert-followups
type: feature-modify
title: SiteVantage — CAD 変換の部品と Python の環境の残件(配置で 2 回変換する・札の中止が幕に隠れる・verify の子の残り・install.sh の CPU のみの形・Windows での試験・mmview2 の 4gb.2)
feature: site-vantage
target: site-vantage/(CAD 変換の経路、変換の札、導入のジョブ、inference/install/install.sh)、ng-apps/package.json
status: doing
created: 2026-11-07
issue: "20261107-site-vantage-cad-native-convert・python-env-closed・occt-wasm-csp-eval の E2E・総合試験で判定外に見つかった点と、Windows の実機が要る試験"
interactive: false
flow: impl-first
---

# SiteVantage — CAD 変換の部品と Python の環境の残件

## 1. やりたいこと

[20261107-site-vantage-cad-native-convert](../done/20261107-site-vantage-cad-native-convert.md)・[20261107-site-vantage-python-env-closed](../done/20261107-site-vantage-python-env-closed.md)・[20261107-site-vantage-occt-wasm-csp-eval](../done/20261107-site-vantage-occt-wasm-csp-eval.md) で判定外に見つかった点を片付け、Windows の実機が要る試験を流す。

## 2. 残件

- 配置 1 回で `cad:convert` が 2 回呼ばれる(配置ダイアログの試し読みと、置いた後の読み込み)。`adopt` で試し読みの結果を採用しているのに読み込みが走る経路(ST-418 の M-M の流れ)を切り分けて 1 回にする。
- 配置ダイアログが開いている間、変換の札の「中止」が幕に隠れて押せない(機能設計 §67.8 は札を唯一の入口としている)。札を幕の上に出すか、ダイアログに中止を置く。
- 属性編集を開くとプレビューの読み込みで wasm の札が出る(変換結果があるときも)。プレビューも変換結果を使うか、札を出さない。
- 更新中にアプリを強制終了すると `sv_cad verify` の子が残る(詳細設計 §67.11 の既知の制約)。終了時に動いている子を止める。
- 変換結果の部品の木の節名がネイティブ(`=>[0:1:1:2]`)と wasm(`BOX_RED`)で違う(表示には出ない。要件 REQ-1039「部品の木・名前が同じ」との整合)。`RWGltf_CafWriter` の名前の付け方を wasm に合わせるか、要件の文を狭める。
- `install.sh` が CPU のみの形の配布物を「アプリの設定から導入してください」で拒む(総合試験 §2.12 の Z1 と食い違う。ST-417 F-5)。仕様か実装のどちらを直すか決める。
- Windows の実機で FT-4710・FT-4711・ST-417・ST-419(M-L を含む)を流す。
- mmview2(`ng-apps/package.json`)の occt-import-js を 4gb.2 へ切り替える(CSP の制約は無いが tgz を 1 本にそろえる)。

## 3. フェーズ(impl-first)

- [ ] 1. 詳細設計の差分 → 単体試験仕様 → 実装 → 単体試験
- [ ] 2. 機能試験(E2E)
- [ ] 3. 完了処理

## 4. 記録
