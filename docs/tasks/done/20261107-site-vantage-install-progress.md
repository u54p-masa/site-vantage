---
id: 20261107-site-vantage-install-progress
type: feature-modify
title: SiteVantage — 推論の部品の導入の進み具合を詳しく見せる(段の中の細かい進み・経過時間・導入のログ)
feature: site-vantage
target: site-vantage/(導入のジョブ install-job.ts・新しい install-detail.ts / install-log.ts、AI の IPC、推論の部品のダイアログ、辞書)
status: done
created: 2026-11-07
issue: "「推論の部品」のダイアログで「実行の環境を作っています(1 / 3)」が長く続き、何をしているか分からない"
interactive: false
flow: impl-first
---

# SiteVantage — 推論の部品の導入の進み具合を詳しく見せる

## 1. 要望

ユーザー指示(2026-11-07): 「進捗状況をもう少し詳しくみえるといい」。画面の「推論の部品」のダイアログで「実行の環境を作っています(1 / 3)」が長く続き、何をしているか分からない。

## 2. 前提・判断

- 長いのは `uv pip sync` が PyTorch(CUDA 版、数 GB)などを取っている間で、今の作りは子の標準エラーを読み捨てていたため何も出なかった。同梱の uv 0.13.7 は端末が無いと進捗バーを出さず、`Downloading <名前> (<大きさ>)`・` Downloaded <名前>`・`Resolved`・`Prepared`・`Installed` の行を標準エラーに出す(実測)。これを読む。
- 細かい進みは原文でなく種別 + 引数(`detail: {kind, name?, sizeMiB?, done?, total?, percent?}`)で送り、画面が文言にする(パスや token が混じる恐れがあるため原文は画面へ出さない。`name` は 1〜80 字の英数字・`.`・`_`・`-`・`+` に絞る)。
- 種別は `python`・`venv`・`resolve`・`prepare`・`download`・`install`・`installDone`・`fetchFile`・`extract`・`script`。指示書の推奨に `venv`(Python の本体の取得の後の仮想環境の作成)と `installDone`(入れ終えた数)を足した。`install` は `Prepared` の後の「これから入れる」に当てる。
- curl.exe は `--silent` を外して `--progress-bar` にし(`\r` 区切りの `#### 12.3%`)、`--show-error` は残した。標準エラーの読みは `\r` でも区切る。送りすぎを抑えるため fetchFile は 1 % 刻み・250 ms 以上の間隔、同じ detail は送らない。
- WSL2 の準備のスクリプト(`setup-root.sh`・`setup-user.sh`)は今は何も出さない(`uv -q`)ので、起こした直後にスクリプトの名前だけを送る。スクリプトの中身は別のエージェントの作業範囲(cudart の導入)なので触らない。
- 経過は renderer が段の変わった進みを受けた時刻(`stageSince`)と 1 秒ごとの時計で求める(main からは送らない)。
- ログは導入先の `logs/install-<yyyyMMdd-HHmmss>.log`(その PC の時刻)。10 本まで、1 行 4 KiB・合計 8 MiB、`hf_[A-Za-z0-9]{10,}` は `hf_***`。token は標準入力で渡すだけでログに書かない。書けなくてもジョブは止めない。「ログを開く」は `shell.showItemInFolder`(ファイルを選んだフォルダを出す。関連づけのアプリで開くより安全なため、指示書の推奨どおり)。取り除きは `logs/` を消さない(消す物の一覧 §66.7 に足していない)。
- 衝突の注意(指示書 §3)に従い、`#envNative`・`#verify`・`reasonOf`・askWsl の分岐・`AI_INSTALL_REASONS`・`aiLabel.reason.*`・`failureText` は触っていない。`ai-api.ts`・`ja.json`・`en.json`・`install-job.ts`・`inference-dialog.ts` は行の追加を主にした(進みの行の 1 行は差し替え)。
- E2E の実行・UI 画像の撮り直し・機能試験 / 総合試験仕様の更新はユーザー指示で後回し。要件 AC-1570・AC-1571 の総合試験は「未定」のまま。
- アプリの外のインストールスクリプト(`inference/install/common.ps1` の curl の `--silent` など)は変えない。

## 3. 変更

- 要件 `requirements/ai-label.md`: REQ-1090(導入の進み具合とログを見せる)、AC-1570・AC-1571。
- 機能設計 `functional-design/ai-label.md` §14.2.5 に「進みの見せ方とログ」の箇条、`functional-design/ai-label-run.md` §14.4 の口の表(`ai:install-progress` の行と `ai:open-install-log`)・§14.5.7 の進み・§14.14 の対応関係。
- 詳細設計 `detailed-design/ai-label.md` §15.1 のファイル構成、§15.5.3 の「子プロセスの進み」の箇条の差し替え、新しい §15.5.8(段の中の進み・経過・導入のログ)。`detailed-design/ai-label-run.md` §15.9.1(`ai:open-install-log` と `ai:install-progress` の `detail`)・§15.10.1。`detailed-design/python-env.md` §66.3 の進みの文。
- 単体試験仕様: 新しい `test-unit/ai-install-progress.yml`(UT-7900〜UT-7913)を `test-unit.yml` の `meta.parts` に足し、`ai-label-install.yml` の UT-1679 の判定文を直した。
- コード: `src/shared/ai-api.ts`(`AiInstallDetail`・`AI_INSTALL_DETAIL_KINDS`・`isAiInstallDetail`・`ai:open-install-log`・`aiOpenInstallLog`)、新しい `src/main/ai/install-detail.ts`・`src/main/ai/install-log.ts`、`src/main/ai/install-job.ts`(標準エラーの読み・細かい進み・ログ・curl の引数・`installLogPath`)、`src/main/ai/provider/inference-provider.ts`(`LocalAdmin.installLogPath?`)、`src/main/ai/ai-service.ts`(`openInstallLog`・`showInstallLog`)、`src/main/ai/ai-ipc.ts`、`src/main/main.ts`、`src/preload/preload.ts`、`src/renderer/services/ai-status.service.ts`(`stageSince`・`openInstallLog`)、`src/renderer/app/inference-dialog.ts`(経過・細かい進み・ログを開く)、辞書 `aiLabel.install.elapsed`・`openLog`・`detail.*`。
- テスト: 新しい `test/main/ai/install-detail.test.ts`・`test/main/ai/install-log.test.ts`、`install-job.test.ts`・`ai-ipc.test.ts`・`preload.test.ts`・`test/shared/ai-api.test.ts`・`ai-status.service.test.ts`・`label.service.test.ts`・`inference-dialog.test.ts` への追加と直し(UT-1672 の curl の引数)。

## 4. 確認

- `npx tsc --noEmit -p tsconfig.renderer.json`・`-p tsconfig.node.json`・`-p tsconfig.test.json`、`node scripts/build.ts`、`npx vitest run test/renderer test/shared test/main`。
- リポジトリ直下で `check_docs_yaml.py`・`check_design_refs.py`・`check_code_doc_refs.py`・`check_i18n_key_refs.py`・`check_unit_test_ids.py`(いずれも `--feature site-vantage`)・`check_spec_source_paths.py`・`check_doc_links.py`。
- 実機(Windows)での見え方は未確認(E2E は後回し)。
