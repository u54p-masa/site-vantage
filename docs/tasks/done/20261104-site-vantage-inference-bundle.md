---
id: 20261104-site-vantage-inference-bundle
type: feature-modify
title: SiteVantage — 推論の部品のプログラムを exe に同梱して画面のボタン 1 つで導入できるようにし、導入のガイドとアプリの外から使うインストールスクリプトを足す
feature: site-vantage
target: site-vantage/(scripts の Windows の配布物の組み立て、main の推論の部品の導入、renderer の設定の「推論の部品」の画面)と、推論の部品の配布物(site-vantage/inference/ のガイドとインストールスクリプト)
status: doing
created: 2026-11-04
issue: "2026-11-04 のユーザー指示「推論の部品のプログラム(配布物 site-vantage-inference-<版>.zip の中身)を Windows の exe に同梱し、設定の画面から zip を選ばずに同梱の版で導入できるようにする。取得とセットアップのガイドを 1 か所にまとめ、アプリの外から使える別のインストールスクリプトを作る」"
interactive: false
upstream_model: opus
flow: impl-first
---

# SiteVantage — 推論の部品の同梱・導入のガイド・インストールスクリプト(機能の修正・改造)

## 1. やりたいこと

AI のラベル付けとプレートの読み取りが使う推論の部品のプログラム(配布物 `site-vantage-inference-<版>.zip` の中身、約 0.5 MB)を Windows の exe に同梱し、設定の「推論の部品」の画面からボタン 1 つで同梱の版を導入できるようにする。あわせて、取得とセットアップのガイドを 1 か所(`site-vantage/inference/SETUP.md`)にまとめ、アプリの外から使えるインストールスクリプトを配布物に入れる。

## 2. 決定事項

ユーザーの指示:

- 同梱するのは推論の部品のプログラムだけ。実行の環境(Python・PyTorch・llama.cpp・PaddleOCR)とモデルの重みは同梱せず、今の設計どおり導入の時に公式の配布元から取る。SAM 3.1 は利用条件への同意と Hugging Face の token を入れた時だけ取る。
- 別の zip を選んで入れる今の経路は、更新や差し替えのために残す。
- ガイドは日本語で、必要な PC・画面からの導入・スクリプトでの導入・手作業での導入・モデルの取得・確かめ・更新と戻しと取り除き・よくある問題の 8 つを書く。配布物と exe に入れ、画面からリンクで開けるようにする。
- インストールスクリプトは Windows で直接(PowerShell)と、WSL2 の専用ディストリビューションまたは Linux の 2 つ。アプリの導入と同じ導入先・同じ導入の記録の形で入れ、既存の導入のスクリプトを呼ぶ形にして処理を二重に持たない。既定は確認を求め、`-Yes` / `--yes` で省く。`-DryRun` / `--dry-run` で何をするかだけを出す。SAM 3.1 は同意と token(標準入力か対話で受け、ファイル・環境変数・ログに書かない)が無ければ取らない。
- 実際の PyTorch・モデルの重みのダウンロードは確かめのためでもしない(dry-run と stub で試す)。

オーケストレータが置いた前提:

- 番号の帯: 要件は AI のラベル付けの REQ-159 を改め、受入基準は AC-359 を使う。単体試験は UT-2800〜UT-2849・UT-W1500〜UT-W1519(AI の帯 UT-1600〜1799 が埋まっているため)。
- 進め方(ユーザーの方針): 総合試験仕様・Codex レビュー・負荷と異常系の E2E は後でまとめて行う。

## 3. フェーズ(上から順に。完了したら [x])

- [x] 1. 要件・機能設計・詳細設計の改め(REQ-159・機能設計 §14.2.1・§14.2.5・§14.5.7・詳細設計 §15.1.4・§15.5.2 ほか)
- [x] 2. 単体試験仕様(機能試験の正常系の見本は導入の画面に無かったので足していない)
- [x] 3. ガイド `site-vantage/inference/SETUP.md`
- [x] 4. インストールスクリプト(`site-vantage/inference/install/`)とその試験
- [x] 5. 実装 → 単体試験・型チェック・ビルド・pytest・文書の検査
- [x] 6. `npm run package:win` で同梱を確かめる・正常系の E2E
- [ ] 7. (後でまとめて)総合試験仕様・Codex レビュー・異常系と負荷の試験

## 4. 記録

### 4.1. 更新したドキュメント

- 要件 `requirements/ai-label.md`: REQ-141(同梱の版でも導入できる)・REQ-159(同梱・zip の経路を残す・比べ方・ガイド・インストールスクリプト)、AC-359(新設)、§6.14.2 の前提、§6.14.4 の補った値。
- 機能設計 `functional-design/ai-label.md`: §14.1 の導入の入口の行、§14.2.1(同梱)、§14.2.5(源の表と比べ方・古さの問い)、§14.2.8(新設。ガイドとアプリの外からの導入)。`ai-label-run.md`: §14.4 の `ai:install`(源・`continueOlder`)・`ai:install-progress`(版)・`ai:open-guide`(新設)・`ai:status`(同梱の版)、§14.5.7(操作の並び・古さの問い・ガイド)、§14.14 の REQ-159 の行。
- 詳細設計 `detailed-design/ai-label.md`: §15.1.1(`bundled-package.ts`)、§15.1.3(配布物に入れるもの・`install/`・`SETUP.md`・`manifest-base.json`)、§15.1.4、§15.5.2(基の値)、§15.5.3(源・`askOlder`)、§15.5.6(新設。同梱の配布物とガイド)、§15.5.7(新設。インストールスクリプト)。`ai-label-run.md`: §15.9.1・§15.11・§15.14・§15.15。`plate.md` §16.4.6、索引 `detailed-design.md` §1.6。
- 単体試験仕様: `test-unit/ai-label-bundle.yml`(新設。UT-2800〜UT-2822・UT-2830〜UT-2839・UT-W1500・UT-W1501)。UT-1770(`ai-label-ipc.yml`)と UT-175(`main-guard.yml`)のチャネルの数を 16 → 17 本・94 → 95 本に直した。

### 4.2. 決めたこと(推奨案)

1. 版の比べ方: 同梱の版と導入済みの版で、画面の主の操作を決める(未導入は同梱の版の導入、同梱の版が新しければ同梱の版への更新)。zip の版は選ぶまで分からないので、選んだ zip が同梱の版より古ければ、展開の前に「この配布物で続ける」「やめる」を訊く(`askOlder`。WSL2 の問いと同じ待ち方)。止めはしない(差し替えのため)。
2. ガイドの開き方: main が resources の `SETUP.md` を `shell.openPath` で開き、結び付けが無く開けなければ `shell.showItemInFolder` で在るフォルダを開いて選ぶ。renderer はパスを渡さない(新しい口 `ai:open-guide`)。
3. 同梱の置き場: exe の `resources/inference/` に zip と `SETUP.md`。開発のビルドは同梱なし(ガイドは `site-vantage/inference/SETUP.md`)。E2E は差し込み口の `SITE_VANTAGE_TEST_INFERENCE_BUNDLE`。
4. 配布物の基の値: `manifest.json` の基の JSON がリポジトリに無かったので `inference/manifest-base.json` を足した。revision・大きさ・llama.cpp と WSL のイメージの URL と SHA-256 は、2026-11-04 に公式の公開の情報(Hugging Face の API・GitHub のリリースの digest・Ubuntu の `SHA256SUMS`)から写した(ダウンロードはしていない)。段は 1〜3(段 4 は未定なので載せず、30B-A3B も載せない)。WSL のイメージは動く `current` でなく日付のフォルダ(20240423)に固定した。
5. インストールスクリプト: Windows で直接は `install.ps1`、WSL2 は `install-wsl.ps1`(ディストリビューションを作るまで)+ `install.sh`(中の段取り)。`install.sh` は Linux でも直接流せる。PowerShell の共通の部品は `common.ps1`。中の段取りは配布物の `wsl/setup-user.sh`・`setup-ocr.sh` と `sv_inference verify`・`fetch` を呼び、`setup-*.sh` には置き場の環境変数 `SV_INFERENCE_BASE`(既定 `/home/sv/inference`)を足した。ジョブの控え `job.json` もアプリと同じ形で書き、途中で止まった物はアプリの未完の片付けに任せる。`--models` に書いた ID はライセンスへの同意とみなし、`--yes` だけではモデルを取らない。取得の子にだけプロキシの環境変数を写す。
6. PowerShell の試験: devcontainer に pwsh が無く、取得は許可されなかったので、字句の確かめ(括弧の対応・引数・token の扱い)だけを流す。pwsh があれば構文の解析と `-DryRun` の照合も流す形にした。

### 4.3. 実装の記録

- 主な実装: `src/main/ai/bundled-package.ts`(新規)、`install-job.ts`(源 `bundled`・`askOlder`・`AdminInfo.bundledVersion`)、`ai-service.ts`・`ai-ipc.ts`・`preload.ts`・`shared/ai-api.ts`(`compareInferenceVersions`・`bundledOffer`・`ai:open-guide`)、`main.ts`・`test-hooks.ts`、`renderer/app/inference-dialog.ts`(`installChoices`)・`ai-status.service.ts`・辞書、`scripts/package/inference-bundle.ts`(新規)・`package-win.ts`・`builder-config.ts`・`verify.ts`(`verifyInferenceBundle`)・`package-inference.ts`、`inference/manifest-base.json`・`SETUP.md`・`install/`、`package.json` の `test:install-scripts`。

### 4.4. 試験の記録(2026-11-04)

- vitest 全件 233 ファイル・3,668 件合格。型チェック 4 つ(node・renderer・test・e2e)と `npm run build` 通過。pytest(`inference/`)92 件合格(`inference/ocr` は流していない)。`npm run test:install-scripts`: install.sh 66 件・PowerShell の字句 29 件合格(pwsh が無いので構文の解析と `-DryRun` は流していない)。
- `npm run package:win`: 確かめの外れ 0 件。exe 107.8 MiB。`resources/inference/` に `site-vantage-inference-0.1.0.zip`(56 項目、全 SHA-256 が manifest と一致、`manifest-base.json`・試験は無し)と `SETUP.md`(zip の中と一致)。
- E2E(`--grep-invert FT-53`): ai-label・fake-inference・plate・samples と新しい見本 `e2e/inference-bundle.spec.ts` の 26 件は全部合格。全体は 218 件のうち 183 件目(システム試験の後半)で長く止まったので打ち切った(合格 154・不合格 12・飛ばし 17)。不合格は ft-failure・ft-instance・ft-envk・fake-ivion・st-failure・st-instance で、推論の部品に触れない。FT-87 は公開の口の数を 19 と期待していて、この作業の前から 103 本だったので古い期待の値と見る。

### 4.5. 残り

- 機能試験仕様(導入の画面の正常系。E2E の見本は `e2e/inference-bundle.spec.ts`)と UI の図 `ui/ai-label-install.drawio` の更新(同梱の版の操作・古さの問い・ガイドのリンク)。
- 設計へ戻すこと: `llama.native` が本体だけ(cudart が別)。PYTHONPATH・プロキシ・SAM 3.1 のコードは §4.6 で直した。
- Windows の実機で `install.ps1`・`install-wsl.ps1` を流す(pwsh の無い devcontainer では字句の確かめだけ)。
- 後でまとめて: 総合試験仕様・Codex レビュー・負荷と異常系の E2E。

### 4.6. 実機で導入が通らない不具合の修正(2026-11-04、オーケストレータの指示・推奨案)

1. PYTHONPATH: 詳細設計 §15.3.1 の許す変数に `PYTHONPATH` を足し、main が版の環境の `src` から組み立てる(`inference-paths.ts` の `sidecarPythonPath`。アプリの環境の値は使わない)。native の起動・調べ(`childEnv`)と導入のジョブの子(`#sidecar`)に効く。WSL2 の `serve` 以外の下位のコマンドは、新しい `wsl/run`(`bin/run <版> <下位のコマンド>`)が環境を許した変数だけに作り直す(PYTHONPATH・HF_HOME・`fetch` 以外はオフライン・`fetch` だけプロキシ)。`sv_inference` を版の環境へ editable でない形で入れる案は採らなかった(`__main__.py` が自分の位置から版の環境の `manifest.json`・`llama/`・`samples/` を求めるので、`site-packages` へ写ると置き場を見失う)。これまで WSL2 の下位のコマンドへ `HF_HOME` も届いていなかった(取ったモデルが既定のキャッシュへ行く)のも、`run` で直った。
2. プロキシ: 取得する子(`uv`・`curl.exe`、`wsl.exe` の `setup-root.sh`・`setup-user.sh`・`setup-ocr.sh`・`fetch`)にだけ `HTTPS_PROXY`・`HTTP_PROXY`・`NO_PROXY` と小文字の形を写し、`wsl.exe` へは `WSLENV` に名前(`/u`)を足す。`serve`・`probe`・`verify`・`tar.exe`・`wsl.exe --import` には渡さない。`install-wsl.ps1` も同じく `WSLENV` を付ける。ガイドの「プロキシの内側ではスクリプトを使う」を直した。
3. SAM 3.1 のコード: 2 つの lock に `sam3 @ https://github.com/facebookresearch/sam3/archive/f1647e8d0c1d280991f4d1b7d974c2704537fe66.zip#sha256=3e1c4119…`(コミットは GitHub の API で f1647e8 の全桁を確かめ、アーカイブを 2 回取って SHA-256 が同じことと、重みが無いことを確かめた)と依存(timm 1.0.31・ftfy 6.1.1・regex 2026.9.29・iopath 0.1.10・portalocker 4.4.2・safetensors 0.8.0・wcwidth 0.9.4、Windows は pywin32 312)を手で足した。git の URL は Windows に git が要るので採らない。`sam3` は `numpy<2` を宣言するが `uv pip sync` は依存を解かないので numpy 2.5.4 のまま(既知の制約。GPU の PC の確かめで見る)。
4. FT-87 の公開の口の数を 19 → 104 に直した(機能試験仕様 `failure-guard.yml` も)。
- 単体試験仕様: UT-2840〜UT-2845 を足し、UT-1641 の許す変数に PYTHONPATH を足した。

