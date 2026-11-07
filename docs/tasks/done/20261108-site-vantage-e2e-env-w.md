---
id: 20261108-site-vantage-e2e-env-w
type: regression
title: SiteVantage — 環境 K(鍵束)と FT-88(最小化の解除)の E2E を流し、Xvfb に窓を管理するもの(環境 W・openbox)を足す
feature: site-vantage
target: site-vantage/e2e/run-ft.sh、.devcontainer/Dockerfile、docs/features/site-vantage/test-functional.md、docs/features/site-vantage/test-functional/failure-guard.yml、docs/features/site-vantage/test-functional-results.yml
status: done
created: 2026-11-08
issue: "2026-11-08 ユーザー指示「残件は進められる?」。全件の流し直しで別扱いにしていた環境 K の spec と、Xvfb に窓を管理するものが無く blocked だった FT-88 を片付ける。"
interactive: false
flow: test-only
---

# SiteVantage — 環境 K の E2E と FT-88(環境 W)

## 1. 要望

- 2026-11-08 の全件の流し直しで「別に流す」としていた環境 K(dbus + gnome-keyring)の `ft-envk.spec.ts` を流す。
- 2026-11-03 から blocked の FT-88(多重起動で既存の窓の最小化を解く)を、Xvfb に窓を管理するものを置いて判定できるようにする。

## 2. 前提・判断

- 環境 K は devcontainer に `dbus-run-session`・`gnome-keyring-daemon` が在るので `bash e2e/run-ft.sh --env-k e2e/ft-envk.spec.ts` で流せる。
- FT-88 の blocked の原因は Xvfb に窓を管理するものが無く `minimize()` が効かないこと。`openbox --sm-disable` を Xvfb の中で起こすと `isMinimized` が真になり判定できた。これを環境 W と呼び、`run-ft.sh --wm` で起こす形にして devcontainer の Dockerfile に openbox を足した(今のコンテナには `apt-get install openbox` で入れた。リビルドで同梱される)。
- コードは触っていない(試験の環境と手順だけ)。

## 3. 変更内容

- `site-vantage/e2e/run-ft.sh`: `--wm`(openbox を起こす)を足し、`--env-k` と併用できるようにした。
- `.devcontainer/Dockerfile`: xvfb の隣に openbox。
- `test-functional.md` §2.1 に環境 W の段、`failure-guard.yml` の FT-88 の `precondition` と `note`、`ft-failure.spec.ts` の冒頭のコメント。
- `test-functional-results.yml`: FT-20・33・36・38・39・40・41・80(環境 K)と FT-88 を 2026-11-08 の pass に。

## 4. 結果

- 環境 K: 10 件すべて pass(2.9 分)。FT-88: `--wm` で pass(最小化が効き、2 つ目の起動は 10 秒以内に終わって窓は 1 つのまま最小化が解けた)。`--env-k --wm` の併用も FT-20 で確かめた。
- `check_docs_yaml`・`check_test_results` は exit 0。

## 5. 残した課題

- 全件の流し直しの包み(A/B の spec の一覧)に `ft-envk`(`--env-k`)と FT-88(`--wm`)を組み込んでいない(次の全件のときに `--wm` を既定にしてよいかを見る)。
