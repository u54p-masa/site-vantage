---
id: 20261109-site-vantage-orbit-map-pano-fly
type: bugfix
title: SiteVantage — 平行投影(オービット)のとき、2D マップでパノラマの位置を押しても、その位置へ動かない
feature: site-vantage
target: site-vantage/src/renderer/view/cloud-navigator.ts
status: done
created: 2026-11-09
issue: "2026-11-09 ユーザー報告「平行投影のときに、2D マップでパノラマロケーションをクリックしても、そのパノラマロケーションに移動しない」"
interactive: false
---

# SiteVantage — オービットの間に 2D マップから動けない

## 1. 症状

- 平行投影で 2D マップのパノラマの印を押しても、3D 表示がその位置へ動かない。

## 2. 原因

- 地図の印の押下(`PanoViewController.visit`)と地図の空いた所の押下(`Viewport` の `floorHost.flyTo`)は、どちらも `CloudNavigator.flyTo` を呼ぶ。
- `flyTo` は `pitchMax` の無いオービットの間は何もしない(詳細設計 crop-view.md §45.5「従来どおり何もしない」)。平行投影の間はオービットで見ることが多く、地図から動けない。透視のオービットでも同じ。

## 3. 対処

- `CloudNavigator.flyTo` は、`pitchMax` の無いオービットの間は `setOrbit({ ...今のオービット, target: 行き先の位置 }, true)` で注視点を行き先へ動かす(距離・方位・仰角・画角は保つ)。平行投影の見える高さは距離から決まるので変わらない。透視のオービットでも同じく動くようになる。
- 機能設計 pano-map.md §20.3.7、詳細設計 crop-view.md §45.5、単体試験仕様 UT-5710 の期待を改め、機能試験仕様に FT-3704 を足した。

## 4. 確認

- UT-5710(`cloud-navigator.test.ts`)の b を注視点が動く期待に改めて pass。`cloud-navigator.test.ts` の 53 件 pass。`tsc --noEmit -p tsconfig.renderer.json` と本番ビルド(`--test-hooks`)は exit 0。
- FT-3704(偽 IVION の地図棟): 平行投影のオービットで地図のパノラマ 1 の印を押すと、注視点が (56, 65.4, 0.1) から撮影位置 (53, 64, 1.5) へ動き、距離 16.71・方位 90・仰角 −45・見える高さ 19.30 は同じ。`projection` の 5 件と `crop-view` の 5 件はすべて pass。
- 文書の検査(`check_docs_yaml`・`check_unit_test_ids`・`check_design_refs`・`check_code_doc_refs`・`check_test_results`)は exit 0。
