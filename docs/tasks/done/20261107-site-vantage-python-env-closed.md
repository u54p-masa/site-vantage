---
id: 20261107-site-vantage-python-env-closed
type: feature-modify
title: SiteVantage — Python の環境をアプリに閉じる(同梱の uv と、導入先の中に置く Python 本体・キャッシュ。推論の部品に適用)
feature: site-vantage
target: site-vantage/(main の Python の環境の共通の作り方、推論の部品の導入、組み立ての uv の同梱、インストールスクリプト)
status: done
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
- 共通のモジュール(名前は契約として固定。CAD のタスクが同時に設計する): `src/main/python-env/pyenv-paths.ts`(`bundledUvPath({packaged, resourcesPath, appRoot, platform})`、`uvCommand(...)`(組み立て済みは同梱のパスだけ。開発は `tools/uv/<platform>/` → PATH の順)、`pythonEnvDirs(root)` = `{python, uvCache}`、`venvPython`)と `src/main/python-env/pyenv-builder.ts`(`createVenv({uv, root, venv, lock, run, platform?, afterVenv?})`: `uv venv --python 3.12 <venv>` → `uv pip sync <lock> --python <venv の python>` を上の環境変数で流す。失敗は `envFailed`)。`install-job.ts` の `#createEnv` と OCR の環境はこれを呼ぶ形に寄せる。

## 3. 影響する層

- [x] 要件(ai-label.md の既知の制約・受入基準に「導入先のフォルダを消せば跡が残らない」「PC の PATH の uv と Python に依存しない」を足す。REQ-1034、AC-1461〜AC-1462)
- [x] 機能設計(§66 新設、§14.2.1・§14.2.2 の Python の行、§28.4)
- [x] 詳細設計(§66 新設、§15.5.1・§15.5.3、§29.5、組み立て §29.3 と Windows の組み立ての該当節)
- [x] 試験仕様(総合 ST-417、機能 FT-4710〜FT-4711、単体 UT-7100〜UT-7119・UT-W3020〜UT-W3024)

## 4. フェーズ(impl-first)

- [x] 1. 要件・機能設計・詳細設計の清書(同時)
- [x] 2. 単体試験仕様 → 実装 → 単体試験
- [x] 3. 総合試験仕様・機能試験仕様(実物レビューは省略: interactive false。要件層を変えたが Codex の総合試験仕様レビューは通していない: 要件の差分は REQ-1034・AC-1461〜1462 の 3 件で、カバレッジ(ST-417 の req_ref)はオーケストレータが数えた)
- [x] 4. 機能試験(E2E。FT-4710・4711 は Windows 前提で blocked、仕組みは FT-4712 で確認)・総合試験(ST-417 は blocked。仕組みは ST-418 で確認)
- [x] 5. 完了処理

## 5. 記録

### 5.1. 進め方

- 2026-11-07 に起票して着手(`interactive: false`・`flow: impl-first`。ユーザー指示「推奨で実装して」)。要件・機能設計・詳細設計・単体試験仕様・実装の 5 人を同時に起動し、総合試験仕様・機能試験仕様は CAD 変換の部品(§67)のタスクと 1 人ずつにまとめて同時に書かせた(いずれも opus)。詳細設計ができた時点で単体試験仕様の `design_ref` を小節へ絞らせ、実装者にも設計の確定した形(`uvCommand` は組み立て済みなら同梱のパスだけ、`createVenv` の `run` の契約、`checkUv` の時間切れ、`ensureUv`・`stageUv`・`verifyUvBundle`、取り除きで `python/`・`uv-cache/` も消す)を伝えた。

### 5.2. 決定(推奨で決めたもの)

- 開発(組み立てていない)のときの uv は `tools/uv/<platform>/`(`scripts/fetch-uv.ts` が置く)→ PATH の順。組み立て済みは同梱のパスだけで PATH に落ちない(無いことは点検 `noUv` で捉える)。
- `noUv` の理由のコードと文言は組み立ての有無で分けず 1 文にする。
- 点検の行 `uv` は native の形だけ(WSL2 の形はディストリビューションの中の uv を使う)。
- 共通モジュールは `src/main/python-env/`(`ai/` の外。§67 が推論の部品の module を import せずに使えるように)。
- 総合試験の性能・セキュリティの ID は帯どおり ST-417〜(既存の慣例 ST-Pn・ST-Sn とはそろえない)。

### 5.3. 文書の差分

- 要件 `requirements/ai-label.md`: REQ-1034、AC-1461〜AC-1462。REQ-159 の同梱の項と §6.14.2 の前提を「プログラムと uv」に改めた。
- 機能設計: `functional-design/python-env.md` §66(新設 6.6KB)、`ai-label.md` §14.2.1・§14.2.2、`linux-package.md` §28.4、索引の行と対応表。`functional-design.md` が 50KB の上限に迫ったため §2.5 の経緯の括弧書きを縮めた。
- 詳細設計: `detailed-design/python-env.md` §66(新設 11.9KB)、`ai-label.md` §15.1.1・§15.1.4・§15.5.1・§15.5.3・§15.5.7、`ai-label-run.md` §15.9.2、`linux-package.md` §29.2・§29.3・§29.5、索引 §1.6。`ai-label.md` は上限超えを避けるため重複 1 句と経緯の語を削った。
- 試験仕様: `test-unit/python-env.yml`(UT-7100〜UT-7115・UT-W3020〜UT-W3024。既存の UT-1670・UT-1980・UT-3900・UT-2820 を untested に戻した)、`test-functional/python-env.yml`(FT-4710〜FT-4711)、`test-system/python-env.yml`(ST-417)。

### 5.4. 実装と単体試験

- 実装(implementer、opus): `src/main/python-env/pyenv-paths.ts`・`pyenv-builder.ts`・`pyenv-check.ts`、`scripts/fetch-uv.ts`(`ensureUv`・`fetchUvCli`)、`scripts/package/uv-bundle.ts`(`stageUv`・`verifyUvBundle`)と uv のライセンスの原文、`install-job.ts`(`#createVenv` に寄せ、取り除きで `python/`・`uv-cache/` も消す)、`install-check.ts`(行 `uv`)、`inference-paths.ts`、`main.ts`・`local-provider.ts` の配線、`shared/ai-api.ts`(`noUv`)、i18n、`package-win.ts`・`package-linux.ts`・`builder-config.ts`・`verify.ts`、`inference/wsl/setup-user.sh`・`setup-ocr.sh`・`install/install.ps1`(`install.sh` は変えない)、`.gitignore`(`/tools/uv/`)、`package.json`(`fetch-uv`)。
- devcontainer の実測: `node scripts/fetch-uv.ts` で win32・linux の uv 0.13.7 を取得し SHA-256 が公式の `.sha256` と一致、`tools/uv/linux/uv --version` が動く。同梱の uv に 4 つの環境変数を付けて `uv venv --python 3.12` と `uv pip sync` を流すと Python 3.12.16 が `<root>/python/` に落ち、HOME の下には何もできなかった。
- 単体試験(unit-test-runner、sonnet): 2026-11-07。12 ファイル 100 件 + シェル 41 件がすべて pass。記録した対象は 51 ケース(UT-7100〜7115・UT-W3020〜3024、untested に戻した UT-1670・UT-1980・UT-3900・UT-2820、同じ受け皿で結果が未記録だった ai-label-ipc / ai-label-install の 26 件)で pass 51 / fail 0 / blocked 0。分岐カバレッジは pyenv-* 100%、fetch-uv.ts 93.3%、uv-bundle.ts 92%(目標達成)。UT-7113 は pwsh が無く構文解析と -DryRun を skip した字句の確かめだけ。
- 設計の是正: 実装の報告を受けて、更新は古い版を消さない(今の版と 1 つ前を残す)ことに合わせて機能設計 §66.8 と UT-7115 b を直し、詳細設計 §66.4 に時間切れで子を止めないこと、§66.5 に `fetchUvCli` を足した。

### 5.5. 機能試験(E2E)

- 2026-11-07、functional-test-runner(opus)。`e2e/python-env.spec.ts` を新設して流したが、FT-4710・FT-4711 は blocked: アプリの中の推論の部品の導入は Windows で直接の形だけ(点検の OS が win32 x64 だけを通し、展開に System32 の tar.exe を使う)で、Linux の devcontainer では点検で止まる。仕様の前提を Windows の PC に改め、Linux での §66 の仕組みの確かめは CAD 変換の部品の FT-4712(`python/`・`uv-cache/` が導入先 `cad/` の中にでき、uv の既定の置き場 `~/.local/share/uv/python` が試験の前後とも無い)で代えた。実施するには Windows の PC で `e2e/python-env.spec.ts` を流す必要がある。
- 仕様の是正: FT-4710 の配布物 Z の作り方(`--base inference/manifest-base.json` では CPU の形の manifest の検証に通らない。models・tiers・ocr を外し llama を null にした基が要る)を頭書きに書き、パスを Windows の形にした。

### 5.6. 総合試験

- 2026-11-07、system-test-runner(opus)、環境 F(devcontainer)。ST-417 は blocked: F-0〜F-4 は AppImage(A0・A1)を作らない指示とアプリ内の推論の導入が Windows 専用のため進めず、W-1〜W-4 は Windows の実機が要る。F-5 は仕様と実装の食い違い(§2.12 の Z1 は CPU のみの形だが `install.sh` は CPU のみの形を「アプリの設定から導入してください」で拒む)。§66 の仕組み(同梱の uv で導入でき、`python/`・`uv-cache/` が導入先の中、uv の既定の置き場は空のまま、取り除くと跡が残らない)は ST-418 の CAD 変換の部品の導入で確かめた。
- 未確認のまま残った要件: REQ-1034・AC-1461・AC-1462 の推論の部品の側(Windows の PC で FT-4710・4711・ST-417 を流せば確かめられる)。

### 5.7. 完了処理

- 実施しなかった範囲: 実物レビュー(`interactive: false`)、Codex レビュー、Windows の実機での導入、全体回帰。
- ドキュメント量: 機能フォルダは着手時 25,064 KB → 完了時は CAD 変換の部品と合わせて測った(§67 のタスクの記録を参照)。増えたのは §66 の 2 パーツ(機能設計 6.6 KB・詳細設計 11.9 KB)と試験仕様 3 パーツで、規約 §5 の「書くもの」(構成・契約・試験)に当たる。lint の error は作業前からの 7 件(pano-map・plate・functional-design/ai-label・test-functional.md)だけ。
- コミットの分け方: このタスクに固有のファイルだけを 1 コミットにし、CAD 変換の部品(§67)のタスクと共有するファイル(`main.ts`・i18n・`builder-config.ts`・`verify.ts`・`package-*.ts`・結果ファイル・索引)は §67 のコミットに含めた。
- 残件は [20261107-site-vantage-cad-convert-followups](../todo/20261107-site-vantage-cad-convert-followups.md) に起票した(`install.sh` の CPU のみの形、Windows での FT-4710・4711・ST-417)。

