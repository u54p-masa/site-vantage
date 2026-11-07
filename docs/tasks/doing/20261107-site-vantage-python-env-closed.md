---
id: 20261107-site-vantage-python-env-closed
type: feature-modify
title: SiteVantage — Python の環境をアプリに閉じる(同梱の uv と、導入先の中に置く Python 本体・キャッシュ。推論の部品に適用)
feature: site-vantage
target: site-vantage/(main の Python の環境の共通の作り方、推論の部品の導入、組み立ての uv の同梱、インストールスクリプト)
status: doing
created: 2026-11-07
issue: "2026-11-07 のユーザー指示「推論環境についても、同様にアプリ内に閉じたい」(CAD 変換の部品の導入先の問いから)"
interactive: false
upstream_model: opus
flow: impl-first
---

# SiteVantage — Python の環境をアプリに閉じる

## 1. やりたいこと

推論の部品の Python の環境は、版ごとの `.venv` は `%LOCALAPPDATA%\SiteVantage\inference` の下にあるが、次の 2 点がアプリの外に出ている。

- `uv` は PC の PATH にあるものを使う(同梱していない。`install.ps1` / `install.sh` も PATH の uv を前提にする)。
- `uv venv --python 3.12` が取る Python 3.12 の本体は uv 自身の置き場(Windows は `%APPDATA%\uv\python`、Linux は `~/.local/share/uv/python`)に落ち、venv はそこを参照する。

これを、uv をアプリに同梱し、Python の本体と uv のキャッシュも導入先の木の中に置く形に改め、導入先のフォルダを消せば跡が残らないようにする。同じ作り方を CAD 変換の部品(別タスク [20261107-site-vantage-cad-native-convert](20261107-site-vantage-cad-native-convert.md))も使うので、共通の仕組みとして切り出す。

## 2. 決定事項(推奨で確定。ユーザー指示「推奨で実装して」)

- 共通の仕組みは新しい章 **§66「Python の環境(共通の作り方)」**として機能設計・詳細設計に置き、推論の部品(§14・§15)と CAD 変換の部品(§67)がこれを使う。
- **uv の同梱**: 組み立て(`scripts/package-win.ts` / `package-linux.ts`)で uv の公式の配布物(版は固定。候補 0.13.7)を取り、SHA-256 を確かめて `resources/uv/uv.exe`(Windows)/ `resources/uv/uv`(Linux)に置く(electron-builder の `extraResources`)。実行時は `process.resourcesPath` の下の uv を使い、組み立てていない開発のときだけ PATH の uv に落ちる。同梱の uv が無い・動かないときは導入の前の点検で落とす(理由 `noUv`)。
- **Python の本体の置き場**: `uv venv` と `uv pip sync` を流すときに環境変数 `UV_PYTHON_INSTALL_DIR=<導入先>/python`・`UV_CACHE_DIR=<導入先>/uv-cache`・`UV_NO_CONFIG=1`・`UV_PYTHON_PREFERENCE=only-managed` を渡し、インタプリタとキャッシュを導入先の木の中に落とす(PC の他の Python を拾わない)。既存の `uv-cache/` はこの `UV_CACHE_DIR` に統一する(`--cache-dir` の引数は消す)。
- **今までの導入との共存**: 既に入っている版の環境(uv の置き場の Python を参照するもの)はそのまま使える。次の更新で新しい版の環境を作るときから中に置く形になる。`install.json` の形は変えない。
- **インストールスクリプト**(`install.ps1` / `install.sh`): アプリの外で流す物なので uv は PATH のものを使い続けるが、同じ環境変数を渡して Python の本体とキャッシュは導入先の中に置く。
- WSL2 の形(`setup-user.sh` の中の uv)も同じ環境変数を渡す(ディストリビューションの中の決まった場所の下)。
- 取り除きで消すもの: 版の環境と `python/`・`uv-cache/` は導入先ごと消す今までの扱いのまま(新しく消す物は増えない)。
- 共通のモジュール(名前は契約として固定。CAD のタスクが同時に設計する): `src/main/python-env/pyenv-paths.ts`(`bundledUvPath({packaged, resourcesPath, platform})`、`uvCommand(...)`(同梱 → PATH の順)、`pythonEnvDirs(root)` = `{python, uvCache}`)と `src/main/python-env/pyenv-builder.ts`(`createVenv({uv, root, venv, lock, runner})`: `uv venv --python 3.12 <venv>` → `uv pip sync <lock> --python <venv の python>` を上の環境変数で流す。失敗は `envFailed`)。`install-job.ts` の `#createEnv` と OCR の環境はこれを呼ぶ形に寄せる。

## 3. 影響する層

- [x] 要件(ai-label.md の既知の制約・受入基準に「導入先のフォルダを消せば跡が残らない」「PC の PATH の uv と Python に依存しない」を足す。REQ-1034、AC-1461〜AC-1462)
- [x] 機能設計(§66 新設、§14.2.1・§14.2.2 の Python の行、§28.4)
- [x] 詳細設計(§66 新設、§15.5.1・§15.5.3、§29.5、組み立て §29.3 と Windows の組み立ての該当節)
- [x] 試験仕様(総合 ST-417、機能 FT-4710〜FT-4711、単体 UT-7100〜UT-7119・UT-W3020〜UT-W3024)

## 4. フェーズ(impl-first)

- [ ] 1. 要件・機能設計・詳細設計の清書(同時)
- [ ] 2. 単体試験仕様 → 実装 → 単体試験
- [ ] 3. 総合試験仕様・機能試験仕様(実物レビューは省略: interactive false)
- [ ] 4. 機能試験(E2E。Linux の devcontainer で同梱の uv を使った導入が通ること)・総合試験
- [ ] 5. 完了処理

## 5. 記録
