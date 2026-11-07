---
id: 20261108-site-vantage-ui-images-1107
type: regression
title: SiteVantage — 2026-11-07 の UI の変更で古くなった UI 画像を撮り直し・描き直す
feature: site-vantage
target: docs/features/site-vantage/ui/*.{drawio,png}、docs/features/site-vantage/functional-design/*.md、site-vantage/e2e/projection.spec.ts、site-vantage/src/renderer/i18n/{ja,en}.json
status: done
created: 2026-11-08
issue: "2026-11-07 の UI の変更(右パネルの表示・断面・キャッシュの区画の廃止と移動、帯のトグルとポップオーバー、干渉チェックの操作モード化など)のあと、設計書の UI 画像の多くが旧い形のままだった(20261108-site-vantage-spec-review-ui-1107 §5.3 の一覧)。"
interactive: false
flow: test-only
---

# SiteVantage — 2026-11-07 の UI の変更で古くなった UI 画像の撮り直しと描き直し(2026-11-08)

## 1. 要望

ユーザー指示「E2E をすすめて」の一環。[20261108-site-vantage-spec-review-ui-1107](20261108-site-vantage-spec-review-ui-1107.md) §5.3 の表に挙げた古い UI 画像を、今の UI に合わせて撮り直す(E2E のスクリーンショット)・描き直す(drawio と PNG の書き出し)。設計書の側で画像の題に付けていた「旧い画像」「2026-11-07 より前」の注記は外す。

## 2. 前提・判断

- 撮影は偽 IVION・xvfb・SwiftShader の E2E(`node scripts/build.ts --production --test-hooks` のあと 1 本ずつ)。実 IVION には接続していない。
- 作図は drawio の XML を直し、`export_drawio.sh` で等倍に書き出した。描き方の正はコード(`site-vantage/src/renderer/app/**/*.ts` のテンプレート)と機能設計の本文、表示の文言は ja 辞書の値。
- 撮影の途中で、3D モデルの操作パネルの操作モードのショートカット「干渉チェック」の表示名の辞書キー `model3d.ops.mode.collision` が ja・en の両方に無く、画面にキーがそのまま出ていた。詳細設計 §14.14.4(辞書)の表(`model3d.ops.mode.*`)と食い違う実装の不具合なので、辞書に足し(値は `model3d.collision.mode` と同じ)、単体試験 UT-1592 を足した。
- `projection.png` は平行投影の切り替えが帯から「視点の操作」のパネルへ移ったため、FT-3700 にパネルを開いた姿を撮る手順(`ortho-menu.png`。判定には使わない)を足して撮った。
- 機能試験の結果(`test-functional-results.yml`)は触っていない。

## 3. 変更

### 3.1. 撮影(PNG だけ)

| 画像 | 撮り方 |
|---|---|
| `ui/projection.png` | `e2e/projection.spec.ts` FT-3700 の `ortho-menu.png`(手順を足した) |
| `ui/model3d-shot-panel.png` | `e2e/model3d.spec.ts` FT-3501 の `ops.png` |
| `ui/model3d-shot-view-menu.png` | `e2e/model3d.spec.ts` FT-3503 の `view-menu.png` |
| `ui/crop-map.png` | `e2e/map-crop.spec.ts` FT-425 の `map-crop.png` |
| `ui/left-select-site.png`・`left-select-site-dark.png`・`left-select-instance.png` | `e2e/left-select.spec.ts` FT-3800〜FT-3803 の `site-open-other-picked(-dark).png`・`instance-picked.png` の左 640 px |

### 3.2. 作図(drawio と PNG)

- 帯とクロップ: `crop`・`dollhouse`・`view-lock`・`crop-view`・`center-layout`・`hide-volume`。
- 表示の設定とキャッシュ: `cloud-settings`・`cache-section`・`cache-section-errors`・`offline-view`・`right-toolbar`。`mesh-panel-states`・`mesh-tiled` は題と注記だけ(§5)。
- 3D モデル・2D マップ・POI・計測・体積: `model-collision`・`model3d-floating`・`model-physics`・`pano-map`・`poi-states`・`poi-view`・`measure`・`volume-edit`・`volume-result`。

### 3.3. 設計書

- 機能設計: `crop.md` §9.2・§9.14(「描き直しは後回し」を外した)、`dollhouse.md` §11.2、`view-lock.md` §60.2・§60.3、`crop-view.md` §45.5、`center-layout.md` §58.2、`hide-volume.md` §62.2、`cloud-settings.md` §47、`cache.md` §7.10・§7.15.6、`model-collision.md` §61.3、`pano-map.md` §20.2、`poi.md` §8.4.1、`measure.md` §12.2・§12.4、`volume.md` §10.4.1・§10.4.2、`model3d-2.md` §13.8、`projection.md` §53.4。図の説明・凡例・題を図に合わせ、「旧い画像」「2026-11-07 より前」の注記を外した。
- 詳細設計: `model3d-3.md` の辞書の表の `model3d.ops.mode.*` に `collision` を書き足した。
- 単体試験仕様: `test-unit/model3d-ui.yml` に UT-1592。

### 3.4. コード

- `site-vantage/src/renderer/i18n/{ja,en}.json` に `model3d.ops.mode.collision`(干渉チェック / Collision check)。
- `site-vantage/test/renderer/app/model3d/model3d-ui.test.ts` に UT-1592。
- `site-vantage/e2e/projection.spec.ts` FT-3700 にパネルを開いて撮る手順。

## 4. 確認

- E2E: `left-select.spec.ts` FT-3800〜FT-3803、`projection.spec.ts` FT-3700、`map-crop.spec.ts` FT-425、`model3d.spec.ts` FT-3501・FT-3503 がすべて pass(辞書の直しのあと再ビルドして FT-3501・FT-3503 を流し直した)。
- `npx tsc --noEmit`(renderer・node・test)、`npx vitest run test/renderer/app/model3d/model3d-ui.test.ts`(12 件 pass)。
- 書き出した PNG はすべて目で見て、文字のはみ出し・重なりが無いことを確かめた。
- `check_docs_yaml`・`check_design_refs`・`check_code_refs`・`check_code_doc_refs`・`check_i18n_key_refs`・`check_unit_test_ids`(いずれも `--feature site-vantage`)と `check_doc_links` は exit 0。`check_spec_source_paths` のエラー 6 件は mmview2 の spec が `ng-apps/node_modules` を読むもので、worktree に `ng-apps/node_modules` が無いため(今回の変更と無関係)。

## 5. 残した課題

- `mesh-panel-states`・`mesh-tiled` は題(「右パネルの区画「メッシュ化」」)と注記だけを直し、中身は設計の時点のワイヤーフレームのまま。今のコード(`mesh/mesh-section.ts`)とは進捗の書式・失敗の状態のボタン・条件の欄(選択欄・不透明度)が違うが、2026-11-07 の UI の変更とは関係が無く、合わせるには 4 つの状態を全部描き直す必要がある。
- 作図の図中の左右のツールバー・帯のアイコンは記号で略して描いている(実物は線画)。
