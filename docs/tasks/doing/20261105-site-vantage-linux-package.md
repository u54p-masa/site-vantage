---
id: 20261105-site-vantage-linux-package
type: feature-modify
title: SiteVantage — Windows の exe に加えて Ubuntu(x64)で動く実行形式(AppImage と .deb)を作る仕組みを足す
feature: site-vantage
target: site-vantage/(scripts の配布物の組み立て、main の推論の部品の置き場の Linux の既定)と、推論の部品の配布物(site-vantage/inference/ のガイドとインストールスクリプト)
status: doing
created: 2026-11-05
issue: "2026-11-05 のユーザー指示「Windows だけでなく Ubuntu 上で動作する実行形式も作れますか？」"
interactive: false
upstream_model: opus
flow: impl-first
---

# SiteVantage — Ubuntu(x64)向けの実行形式(機能の修正・改造)

## 1. やりたいこと

`npm run package:win` で作る Windows の exe に加えて、Ubuntu 22.04 / 24.04(x64)で動く実行形式を `npm run package:linux` で作れるようにする。主は AppImage(1 ファイルで配れる)、あわせて `.deb` も作る。推論の部品の配布物とガイドは Windows と同じく同梱する。

## 2. 決定事項

オーケストレータが置いた前提(推奨案):

- 形式は AppImage を主に、`.deb` を併せて作る。対象は Ubuntu 22.04 / 24.04 の x64。
- 推論の部品の同梱は Windows と同じ考え方(プログラムの配布物とガイドだけ。実行の環境とモデルの重みは導入の時に公式の配布元から取る)。
- Ubuntu 24.04 の起動の失敗(chrome-sandbox / unprivileged userns の制限、libfuse2 が無い)を避ける形を設計で決め、ガイドに書く。
- Windows の exe の作りを壊さない。
- 番号の帯: 並行の作業(左ツールバー §3.23・POI ツール §3.26 など)と重ならないよう、節は要件 §3.28・機能設計 §28・詳細設計 §29、番号は要件 REQ-480〜REQ-489・受入基準 AC-900〜AC-909・機能試験 FT-1980〜FT-1989・単体試験 UT-3900〜UT-3949・UT-W2900〜UT-W2919 を使う。
- 進め方(ユーザーの方針): 総合試験仕様・Codex レビュー・負荷と異常系の E2E は後でまとめて行う。

## 3. フェーズ(上から順に。完了したら [x])

- [x] 1. 要件・機能設計・詳細設計の改め
- [x] 2. 機能試験・単体試験の仕様
- [x] 3. 実装(組み立て・起動の包み・置き場・ガイド)
- [x] 4. 単体試験・型チェック・ビルド・文書の検査
- [x] 5. `npm run package:linux` で AppImage と .deb を作り、展開して起動を確かめる・`npm run package:win` が壊れていないことを確かめる
- [ ] 6. (後でまとめて)総合試験仕様・Codex レビュー・異常系と負荷の試験

## 4. 記録

### 4.1. 更新したドキュメント

- 要件 `requirements/linux-package.md`(新設。§3.28・§4.28・§5.28・§6.28、REQ-480〜REQ-486・AC-900〜AC-907)。`requirements.md` の §2.1・§4.3 と目次。
- 機能設計 `functional-design/linux-package.md`(新設。§28)と図 `diagrams/linux-package.drawio`・`.png`。`functional-design.md` §1.5 と目次、`functional-design/ai-label.md` §14.2.1(同梱と Ubuntu の導入先)。
- 詳細設計 `detailed-design/linux-package.md`(新設。§29)。`detailed-design.md` §1.6 と目次、`detailed-design/ai-label.md` §15.5.1。
- 機能試験 `test-functional/package-linux.yml`(FT-1980〜FT-1984)、単体試験 `test-unit/package-linux.yml`(UT-3900〜UT-3913・UT-W2900)。`INDEX.md` を作り直した。

### 4.2. 決めたこと(推奨案)

1. 形式: AppImage は electron-builder の静的な runtime(`toolsets.appimage` 1.0.3。libfuse2 が要らない)。道具は electron-builder が版とハッシュを固定して取る。.deb も electron-builder(fpm)。成果物は `site-vantage-<版>-linux-x86_64.AppImage`・`site-vantage_<版>_amd64.deb`。
2. サンドボックス: electron-builder の AppRun は `unshare -Ur true` しか見ず Ubuntu 24.04 の制限(作れるが capability が 0)を見分けられないので、AppImage だけ Electron を `site-vantage-bin` へ改名し、元の名前に包み(sh)を置いた。包みは `unshare -Ur` の中の CapEff が 0・unshare が無い・root のときだけ `--no-sandbox` を足して標準エラーに知らせる。.deb には包みを入れず、electron-builder の postinst(SUID か AppArmor のプロファイル)に任せる(プロファイルが実行ファイルのパスに結び付くため)。
3. 包みは `ELECTRON_RUN_AS_NODE` も外す(devcontainer で実際にこれが残っていて、アプリが Node として動いて黙って終わった)。
4. 推論の部品: Windows と同じ zip と SETUP.md を同梱。Ubuntu の画面からの導入は持たず `install.sh` の native の形で入れる(導入の前の点検が Windows 以外を止めるのは変えない)。導入先の Linux の既定を `~/AppData/Local/...` から `${XDG_DATA_HOME:-~/.local/share}/SiteVantage/inference` に改めた(`LOCALAPPDATA` があれば今までどおり優先。アプリと install.sh で同じ順)。
5. ガイドは推論の部品のガイド `SETUP.md` に §9「Ubuntu の PC で使う」を足した(同梱され、アプリから開ける唯一のガイドのため)。
6. .deb の Maintainer・homepage は `SiteVantage <umeda@kke.co.jp>`・`https://www.kke.co.jp/` を仮に置いた(.deb はこの 2 つが無いと作れない。`linux-config.ts` の定数)。
7. 作業フォルダは `.package/work-linux/`(Windows と分けた)。

### 4.3. 試験の記録(2026-11-05、コミット 9471c11ad)

- `npm run package:linux`: 外れ 0 件、233 秒。AppImage 122,492,303 バイト(116.8 MiB)、.deb 103,790,136 バイト(99.0 MiB)。`npm run package:win`: 外れ 0 件、exe 108.1 MiB。
- E2E `e2e/package-linux.spec.ts`(FT-1981〜FT-1983)3 件 pass。サンドボックスを有効にした起動で窓とトップバーが出た(devcontainer は名前空間を使える)。FUSE の無い devcontainer で `--appimage-extract-and-run` が起動し続けた。.deb を `dpkg-deb -x` で開いた `/opt/site-vantage/site-vantage` も xvfb で 15 秒起動し続けた(入れてはいない)。
- 既存の E2E の基本(`--test-hooks` のビルドで ft-shell・inference-bundle・ai-label、`--grep-invert FT-53`): 17 件 pass(推論の部品の置き場の既定を触ったため)。
- vitest 336 ファイル 5,283 件のうち不合格 3 件は既知の UT-477(単独で再実行して pass)と worktree で必ず落ちる UT-2394・UT-2784。型チェック 4 つ通過。`npm run test:install-scripts` 123 件 pass。
- 文書の検査: check_docs_yaml・check_unit_test_ids・check_design_refs・check_code_refs・check_code_doc_refs・check_doc_links・check_i18n_key_refs・check_test_results・check_test_env_features は exit 0。check_spec_source_paths は ng-apps の node_modules が worktree に無いことによる 6 件だけ(この作業と無関係)。

### 4.4. 残り

- Ubuntu 22.04 / 24.04 の実機での確かめ(FUSE のある起動、24.04 の AppArmor の制限下で包みが `--no-sandbox` を足すこと、.deb を `apt install` して postinst のプロファイルでサンドボックスが効くこと、GPU の WebGL)。
- Ubuntu でアプリの画面から推論の部品を入れること(install-job の tar.exe・curl.exe・llama.native を Linux へ広げる)と、実機の GPU での `install.sh` の導入。
- アイコン(今は Electron の既定のアイコン)、`desktopName` の設定。
- 後でまとめて: 総合試験仕様・Codex レビュー・異常系と負荷の試験。
