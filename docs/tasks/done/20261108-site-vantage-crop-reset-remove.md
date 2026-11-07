---
id: 20261108-site-vantage-crop-reset-remove
type: feature-modify
title: SiteVantage — 呼び手の無くなったクロップのリセット(CropService.reset・canReset・resetPaneBox)を除く
feature: site-vantage
target: site-vantage/src/renderer/services/crop.service.ts、docs/features/site-vantage/detailed-design/{crop,crop-view,model-physics}.md、docs/features/site-vantage/test-unit/{crop-view,crop-modes,model-physics-2}.yml
status: done
created: 2026-11-08
issue: "2026-11-07 にクロップのリセットのボタン(プライマリと副ペイン)を UI から除いた後も、CropService.reset() と resetPaneBox が呼び手の無いまま残っていた(35052c05e で「除去は別タスク」と書いた)。"
interactive: false
flow: spec-first
---

# SiteVantage — クロップのリセットの口の除去(2026-11-08)

## 1. 要望

- 2026-11-07 に UI から外れて呼び手の無くなった `CropService.reset()` と `resetPaneBox` を、コード・詳細設計・単体試験仕様・単体テストから除く。

## 2. 前提・判断

- 呼び手は `grep -rn "reset()\|resetPaneBox" site-vantage/src site-vantage/test site-vantage/e2e` で確かめた。`CropService` のものを呼ぶのは単体テストだけで、test-hooks の口と E2E の spec からは呼んでいない(`e2e/ft-crop.spec.ts` の `'reset'` はスクリーンショットの名前と辞書の読み出しのキーで、関数とは関係ない)。
- `reset()` の押せる条件 `canReset` も呼び手が単体テスト(と原文照合)だけだったので、一緒に除いた。
- サイトの箱で角 0 の箱を作る `cropBoxFromBounds` は、視点がまだ無いときの入れたときの箱とフロアの箱の挟みで使い続けるので残す。詳細設計で「リセットの箱」と呼んでいた箇所は `cropBoxFromBounds` の名で指すように改めた。単体試験 UT-819・UT-854 はこの関数のケースなので残した(題の「リセットの箱」は今回は直していない)。
- 機能設計 `functional-design/crop.md` §9.9・§9.14 にはこの 2 つの関数の記述が無く(リセットを持たないことは既に書いてある)、変えていない。
- 単体試験: `resetPaneBox` だけを対象にした UT-7523 は `status: obsolete`・`implemented: false` にして欠番として残し、テストを除いた。切る・リセットを対象にした UT-849 は、切るの側が今も生きているのでリセットの手順を外して残した。UT-881・UT-7048 はリセットの小手順を外して以降の記号を繰り上げた。原文照合 UT-852(`crop-view.yml`)の期待から `canReset` の式を外した。
- E2E の実行、UI 画像の撮り直し、機能試験・総合試験仕様の更新はユーザー指示で後回し(今回の変更は UI に現れない)。

## 3. 変更

- `site-vantage/src/renderer/services/crop.service.ts`: `canReset`・`reset()`・`resetPaneBox(slot)` を除いた。
- `docs/features/site-vantage/detailed-design/crop.md`: ファイル構成の表・§10.4・§10.6・§10.8・§10.10・§10.11・§10.12.3・§10.13.1・§10.15.2・§10.15.3・§10.15.5 のリセットの記述を除き、「2026-11-08 に除いた」と残した。`resetPaneBox` の宣言と説明を除いた。
- `docs/features/site-vantage/detailed-design/crop-view.md` §45・`model-physics.md` §65.12.3: 「除去は別タスク」を「2026-11-08 に除いた」に改めた。
- `docs/features/site-vantage/test-unit/crop-view.yml`(UT-849・UT-852・UT-881)・`crop-modes.yml`(UT-7523 を廃止)・`model-physics-2.yml`(UT-7048)。
- `site-vantage/test/renderer/services/crop.service.test.ts`・`crop-modes.service.test.ts`・`site-vantage/test/renderer/app/app-sources.test.ts`: 上のケースに合わせた。
- `docs/features/site-vantage/INDEX.md` を作り直した。

## 4. 確認

- `npx tsc --noEmit -p tsconfig.renderer.json`・`-p tsconfig.node.json`・`-p tsconfig.test.json`、`node scripts/build.ts`: 通過。
- `npx vitest run test/renderer`: 259 ファイル・2,738 件すべて通過。
- `python3 tests/check_docs_yaml.py --feature site-vantage`・`check_design_refs.py --feature site-vantage`・`check_code_doc_refs.py --feature site-vantage`・`check_unit_test_ids.py --feature site-vantage`・`check_i18n_key_refs.py --feature site-vantage`・`check_doc_links.py`(切れ 0): すべてエラー 0 件・exit 0。`check_spec_source_paths.py` のエラー 6 件は worktree に `ng-apps/node_modules` が無いことによる mmview2 の spec の分で、今回の変更と関係ない。
