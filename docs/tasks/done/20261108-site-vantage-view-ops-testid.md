---
id: 20261108-site-vantage-view-ops-testid
type: bugfix
title: SiteVantage — 帯の「視点の操作」のボタンの testid が右クリックのメニューの view-menu と重なるのを view-ops に改めて直す
feature: site-vantage
target: site-vantage/src/renderer/app/view-ops-menu.ts、site-vantage/test/renderer/app/center-layout-sources.test.ts、docs/features/site-vantage/{functional-design/center-layout.md,functional-design/crop.md,detailed-design/center-layout.md,test-unit/center-layout.yml}
status: done
created: 2026-11-08
issue: "2026-11-08 の E2E の全件の実行で、3D モデルの spec の getByTestId('view-menu') が 2 要素(strict mode violation)で落ちた"
interactive: false
flow: design-first
---

# SiteVantage — 視点の操作のボタンの testid の重複

## 1. 要望

- 2026-11-07 に置いた帯の「視点の操作」のボタン(`view-ops-menu.ts`)の testid が `view-menu` で、3D 表示の右クリックのメニュー(`model3d/view-menu.ts`、FT-3503 の `view-menu.png`)と同じ名前になり、E2E が要素を 1 つに決められない。

## 2. 前提・判断

- 右クリックのメニューの `view-menu` が先にあり、機能試験・UI 画像・多くの spec が使っている。後から足した帯のボタンの名前を改める。
- 新しい名前はボタンが `view-ops`(副ペインは `pane-<位置>-view-ops`)、パネルが `view-ops-panel`。部品の名前 `ViewOpsMenu`・`view-ops-menu.ts` に合わせた。パネルの中の選択肢(`view-orbit`・`view-orient-*`・`view-lock-*` など)は変えない。
- E2E の実行・機能試験仕様の更新は E2E の立て直し(2026-11-08、領域 E)の中で行う。

## 3. 変更

- `view-ops-menu.ts` のボタンとパネルの `data-testid`。
- 機能設計 §58.15・§9.14.1(crop.md)、詳細設計 §58.17 の testid。
- 単体試験仕様 UT-6549 の期待値と note、単体テスト `center-layout-sources.test.ts` の原文の照合。

## 4. 確認

- `npx vitest run test/renderer/app/center-layout-sources.test.ts`: 7 件 pass。
- `npx tsc --noEmit -p tsconfig.renderer.json`: エラー無し。
- `check_docs_yaml.py`・`check_design_refs.py`(`--feature site-vantage`): エラー 0 件。
