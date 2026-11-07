---
id: 20261105-site-vantage-poi-icon
type: bugfix
title: SiteVantage — 左パネルの POI の木で、種類のアイコンが出ない行がある
feature: site-vantage
target: site-vantage/(左パネルの節 POI の種類の行のアイコン、POI のアイコンの読み込み)
status: doing
created: 2026-11-05
issue: "2026-11-05 のユーザー報告「POIタイプの一覧でアイコンがみえないものがある」"
interactive: false
upstream_model: opus
flow: impl-first
---

# SiteVantage — POI の木で種類のアイコンが出ない行がある(バグ修正)

## 1. 事象

左パネルの節「POI」の木(`poi-tree.ts`)で、種類の行の右端のアイコンが絵でなく既定の丸になる行がある。本物の kke(RVCテスト２)で起きる。作業は `site-vantage-poi-icon` ブランチ(worktree `.claude/worktrees/sv-poiicon`)で行う。

## 2. 決定事項

- 番号の帯: UT-5100〜5119 / FT-2600〜2619。
- POI の印の遮蔽(site-vantage-marker-occlusion)には触らない。

## 3. フェーズ(上から順に。完了したら [x])

- [x] 1. 本物の kke で原因を確かめる(読み取りのみ)
- [x] 2. 設計(機能設計・詳細設計)を直す
- [x] 3. 単体試験仕様・機能試験仕様を足す
- [x] 4. 実装 → 単体試験
- [x] 5. E2E(偽 IVION の主なケース)と本物の確かめ(kke、読み取りだけ)

## 4. 原因と対処

### 4.1. 原因

本物の kke(RVCテスト２、poi_types 55 件・POI 68 件)で、SiteVantage と同じ取り方(インスタンスの URL を基準に解決し、`X-Authorization` 付きで GET)で 55 種類のアイコンを全部取って調べた(読み取りのみ)。

- `icon` のある 48 種類は全部 200・`image/png`・1 KiB 前後の PNG で、リダイレクト・大きさの上限・形式の判定(SVG・BOM・gzip 等)・相対パスの基点の違いはどれも当たらない。取得そのものは失敗していない。
- 原因 A(主因、40 種類): POI の付いた種類は 8 種類だけで、残りの種類には POI が 0 件。レンダラの `iconsToLoad`(`poi-text.ts`)は 3D の印に使うアイコン(POI の候補)だけを集めて読むので、POI の無い種類のアイコンは一度も読まれず、木の行(`PoiService.iconUrls` を引く)は既定の丸のままだった。木を足したとき(20261105-site-vantage-poi-tree)に、木の行が印に使わない絵も要ることが読み込みの対象に反映されていなかった。
- 原因 B(7 種類、ZZ_ST… の試験用の種類): `icon` が null。SiteVantage は「アイコン無し」として既定の丸を出すが、IVION Web(12.1.6 の main.js)は `poiType.icon || "img/poi_navvis/generic_poi.png"` で既定の POI のアイコンを出す(kke に 200・PNG で在る)。

### 4.2. 対処

- 設計: 機能設計 §8.3・§33.4、詳細設計 §9.3.1・§9.4.4・§33.5・§8.6.2(PIN のアイコンの参照)を改めた。
- main: `poi-source.ts` に `GENERIC_POI_ICON` と `typeIconRef` を足し、`parsePoiTypes` は種別の `icon` が null・空・無いとき既定の POI のアイコンを参照にする(POI の `icon` には当てない)。PIN の `iconRefs`(`pin-job.ts`)も同じ参照を含める(オフラインでも同じ絵)。
- renderer: `poi-text.ts` を `markerIcons`(印に使うもの)と `iconsToLoad`(その後に POI の無い種別のアイコンを足す)に分け、`PoiService` は全部を読むが、ビューの `setPoiIcon`(印のアトラス、256 区画)へは印に使う絵だけを渡す(読み直しで新たに印に使うようになった絵はそのときに渡す)。
- 遮蔽(site-vantage-marker-occlusion)には触っていない。

### 4.3. 確認結果

- 単体試験: UT-5100〜5103 を足し、種別の icon が null の種別を「アイコン無し」として見ていた既存の 3 か所(UT-604 の期待値、UT-600・UT-618 の種別の iconId の数。site-fixture に generic_poi.png の応答を足した)を改めた。`vitest run` の全体で、この修正に関わる失敗は 0 件(残る失敗は bim-ifc-webifc の 2 件で、`inference/tests/out/bim-room.ifc` が無い環境由来。修正前の作業ツリーでも同じく落ちる。UT-18 は全体の並列の負荷のときに 1 回落ち、単独で 2 回流すと通る)。`npm run typecheck` と e2e の `tsc` は通る。
- E2E(偽 IVION): FT-2600 を足して合格(POI 0 件の 605 と icon が null の 606 を足すと、5 種類の行がすべて絵になり、偽 IVION に hose.png と generic_poi.png の要求が来る)。同じ spec の FT-2000〜2002 と poi.spec.ts(FT-2004)も合格。
- 本物の kke(RVCテスト２、読み取りのみ): 木の種類の行 55 件がすべて絵になった(既定の丸 0 件)。スクリーンショットは `temp/site-vantage-ft-shots/poi-icon-kke/`(コミットしない)。
- 再発防止の提案: 総合試験に「POI が 0 件の種類・icon の無い種類を含む実サイトで、木の全行に絵が出る」を足す(後の段でまとめて)。
