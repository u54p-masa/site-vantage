---
id: 20261107-site-vantage-display-panel-presets
type: feature-modify
title: SiteVantage — 表示設定のパネルをプリセット主体(点群品質・点群表示)に作り直し、遮蔽の入切を帯のアイコンボタンへ、上限をペインごとにする
feature: site-vantage
target: site-vantage/src/renderer/app/{display-panel,display-popover,primary-display-panel,view-toolbar,pane-3d,viewport}.ts、src/renderer/view/{cloud-material,cloud-view,lod-selector,pane-view,site-view-controller}.ts、src/shared/{pane-display,cloud-display,test-probe}.ts、i18n、docs/features/site-vantage/{requirements,functional-design,detailed-design}/{cloud-settings,center-layout,pano-map}.md、test-unit/{cloud-settings,center-layout,right-toolbar}.yml
status: done
created: 2026-11-07
issue: "2026-11-07 ユーザー指示(表示設定のパネルの並びの指定: 点群品質の設定のラベル → 速度優先・バランス・品質優先・アウトドアのプリセット(3D モデルの操作パネルのショートカットと同じ見た目)→ 詳細設定で範囲・詳細度・最小ノードサイズ・上限 → 点群表示の設定のラベル → カラー・データセット・X-Ray のプリセット → 詳細設定で点の色・透明度・点の大きさの方式・点の大きさ → 別にエッジの強調・背景色。遮蔽されたロケーションマーカーを非表示はアイコンボタンに)、「上限もペインごとにできないか」"
interactive: false
upstream_model: fable
flow: design-first
---

# SiteVantage — 表示設定のパネルの作り直し

## 1. やったこと

- 要件 REQ-845、機能設計 §47.1・§47.2・§47.5・§20.5.12・§58.14、詳細設計 §47.2・§47.4・§47.6・§58.16 を改めた。
- `DisplayPanel` を作り直した: 「点群品質の設定」の見出し → 表示クオリティのプリセット 4 つの格子のボタン(`model3d-ops-panel.ts` のショートカットと同じ見た目)→ 「詳細設定」(範囲・詳細度・最小ノードサイズ・上限)→ 「点群表示の設定」→ カラー・データセット・X-Ray のプリセット → 「詳細設定」(点の色・透明度・点の大きさの方式・点の大きさ)→ エッジの強調・背景色。入力は `display` だけ、出力は `displayChange` だけ。
- 点の色に単色 `mono` を足した(X-Ray 用。共有の uniform `uMonoColor`、色は背景の相対輝度で白か黒 `monoPointColor`)。点群表示のプリセットは `pane-display.ts` の `DISPLAY_PRESETS`・`displayPresetPatch`・`matchingDisplayPreset`。
- 上限 `pointBudget` を `PaneDisplay` の 10 項目めにし(全ペイン共通の項目 `SharedDisplay` は廃止)、副ペインは `LodCamera.budget` で渡す。`LodSelector.select` は複数のカメラのどれかが `budget` を持てばカメラごとに選んで和を取る(`mergeResults`)。`CloudView` は控えを捨てる目安にカメラの上限の最大も見る。
- 遮蔽されたロケーションマーカーを非表示は、表示設定のパネルから帯のアイコンボタン `pano-markers-occlusion`(マーカーの入切の右。マーカーを切っている間は無効)へ移した(プライマリ・副ペインとも)。
- 辞書: `settings.qualityTitle`・`displayPresetTitle`・`advanced`・`displayPreset.*`・`pointColorMono` を足し、`qualityPreset.highPerformance / highQuality` を「速度優先 / 品質優先」(en: Speed / Quality)にした。
- 単体試験: UT-252・UT-5911・UT-5912・UT-3030・UT-6536・UT-6537・UT-6542・UT-6545 を直し、UT-5917(単色の色)・UT-5918(カメラごとの上限)・UT-6546(点群表示のプリセット)を足した。

## 2. 決めたこと・仮定

- ユーザーの「頻出優先」は「品質優先」(highQuality)の誤記と判断した。
- X-Ray の「点群サイズ 0.3」は固定の方式(1〜5 px の整数)に合わないので 1 px にした。
- 点群表示のプリセットの「選んでいる」は値の一致で判定する(保存しない)。表示クオリティは従来どおり `cloudQuality.preset` の状態。
- GPU のメモリ不足での上限の段下げ(`stepDownBudget`)は、初めプライマリの上限だけを下げる形にしたが、ユーザー指示(「全てにうまいこと反映させられない?」)で 3D 表示の副ペインの上限もそれぞれ 1 段下げる形にした(`center-layout.ts` の `lowerPaneBudgets`。UT-6547)。

## 3. 後で行うもの

- E2E(`e2e/cloud-settings.spec.ts`・`center-layout.spec.ts` の表示設定・遮蔽・上限のケース)の直しと UI 画像(`ui/cloud-settings.png`)の撮り直し、機能試験・総合試験の仕様の見直しは、ユーザー指示で後でまとめて行う(2026-11-07)。
