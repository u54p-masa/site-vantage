---
id: 20261107-site-vantage-remove-display-section
type: feature-modify
title: SiteVantage — 右パネルの「表示」の区画を無くす
feature: site-vantage
target: site-vantage/src/shared/right-sections.ts、src/renderer/app/{right-panel,right-toolbar-layout,display-panel}.ts(primary-display-panel.ts は削除)、i18n、docs/features/site-vantage/{requirements,functional-design,detailed-design}/{right-toolbar,cloud-settings}.md ほか
status: done
created: 2026-11-07
issue: "2026-11-07 ユーザー指示「右パネルの表示はいらなくなりました」"
interactive: false
upstream_model: opus
flow: design-first
---

# SiteVantage — 右パネルの「表示」の区画を無くす

## 1. 要望

- 2026-11-07 ユーザー指示「右パネルの表示はいらなくなりました」。
- 点群品質・点群表示のプリセット・エッジの強調・背景色などの表示設定は、同じ日の改修(コミット 861e87ae3・fe38d395e)で中央パネルの各ペインの帯の「⋯」(`sv-display-popover` / `sv-display-panel`)からペインごとに設定できるようになったので、右パネルの「表示」の区画(`right-section-display`・`sv-primary-display-panel`)が要らなくなった。

## 2. 前提・判断

- 既定の区画は `poi`(POIツール)にした。右ツールバーの上段の並び(機能設計 §21.3)で `display` を除くと先頭のまとまりの先頭が `poi` で、`poi` は節の状態によらずアイコンを常に出す(§21.7)ので、`shownSection` が既定へ落ちたときに出していない区画を開くことが無い。
- 覚えた `section: 'display'` は `isRightSection` に通らなくなり、`readRightPanel` がこれまでの除いた区画(`settings`・`site`・`cache`)と同じく既定の区画で読む(知らせない)。`DEFAULT_RIGHT_SECTION` のコメントに「2026-11-07 にペインの表示設定へ移した display も」を足した。
- 上段の 2 つ目のまとまりは `['clip']` だけになる(区切りの位置は変えない)。畳みの高さの和は 10 件で 436 px。
- `display-panel.ts`・`display-popover.ts` はペインの帯が使うので残す。見出しの鍵 `settings.displayTitle` も帯の表示設定のパネルの見出しなので残し、区画の名前の鍵 `rightToolbar.section.display` だけ辞書から除いた。
- UI 画像(`ui/right-toolbar.png`・`ui/cloud-settings.png`)の撮り直しは後でまとめて行う(ユーザー指示)。`cloud-settings.png` は「2026-11-07 より前の右パネルの区画で撮った」と画像の代替文に添えた。
- 機能試験・総合試験の仕様(`test-functional/right-toolbar.yml` の FT-1703 など、`cloud-settings.yml`・`pano-marks.yml`・`cache-download.yml`・`project-explorer.yml`・`model3d-floating.yml` の「表示の区画」の手順)の見直しと E2E の実行は、ユーザー指示で後でまとめて行う。
- E2E の `right-section-display` 依存は後で直す。該当する spec(`right-section-display`・`right-tool-display`・`openSection('display')` などを使う): `site-vantage/e2e/right-toolbar.spec.ts`・`cloud-settings.spec.ts`・`kke.spec.ts`・`ft-shell.spec.ts`・`ft-view.spec.ts`・`project-explorer.spec.ts`・`model3d-floating.spec.ts`・`cache-download.spec.ts`・`system/st-ui.spec.ts`・`system/st-failure.spec.ts`、支えの `e2e/support/app.ts`(`RightSectionName` の `display`)。今回は触っていない。
- 移植元 mmview2 との差は無い(SiteVantage 独自の区画を除くだけ)。
- `INDEX.md`(生成物)は HEAD の時点で既に他の変更の分ずれていたので、並行の作業との衝突を避けて今回は作り直していない。

## 3. 変更

- 要件: `requirements/right-toolbar.md`(用語の区画の一覧・REQ-332・REQ-334・REQ-338・AC-675・AC-679)、`requirements/cloud-settings.md`(§3.47 の置き場・AC-1280)、`requirements/pano-map.md`(REQ-565 の置き場)、`requirements.md`(背景色の置き場)。
- 機能設計: `functional-design/right-toolbar.md`(§21.3 の表と並びの理由、§21.6 の既定の区画、§21.9、§21.11 の表と見出し)、`functional-design/cloud-settings.md`(§47 の前文・§47.2 の題と置き場)、`functional-design.md` §2.6。
- 詳細設計: `detailed-design/right-toolbar.md`(§22.1 のファイル構成に削除を足す、§22.2 の既定と `RIGHT_SECTIONS`、§22.3 の `RIGHT_TOOLBAR_GROUPS`、§22.9 の表・辞書・絵柄・E2E の支え)。
- 単体試験仕様: `test-unit/right-toolbar.yml` の UT-3000・UT-3001・UT-3011〜UT-3014・UT-3016・UT-3022・UT-3035。
- コード: `src/shared/right-sections.ts`(`RIGHT_SECTIONS` から `display` を除き、`DEFAULT_RIGHT_SECTION` を `poi`)、`src/renderer/app/right-toolbar-layout.ts`(まとまり・名前の鍵・絵柄から `display` を除く)、`src/renderer/app/right-panel.ts`(区画の div と import を除く)、`src/renderer/app/primary-display-panel.ts` を削除、`src/renderer/app/display-panel.ts` のコメント、辞書 `ja.json`・`en.json` から `rightToolbar.section.display` を除く。
- テスト: `test/shared/right-sections.test.ts`・`test/renderer/app/right-toolbar-layout.test.ts`・`test/renderer/app/right-toolbar-sources.test.ts`・`test/renderer/app/right-split-sources.test.ts`・`test/main/settings-store.test.ts`・`test/shared/bridge-api.test.ts`。

## 4. 確認

- `npx tsc --noEmit -p tsconfig.renderer.json`・`-p tsconfig.node.json`・`-p tsconfig.test.json`、`node scripts/build.ts` が通る。
- `npx vitest run` の右ツールバー・右パネル・設定の 6 本(145 件)が通る。
- 文書の検査(`check_docs_yaml`・`check_design_refs`・`check_code_doc_refs`・`check_i18n_key_refs`・`check_spec_source_paths`・`check_unit_test_ids`)が exit 0。
