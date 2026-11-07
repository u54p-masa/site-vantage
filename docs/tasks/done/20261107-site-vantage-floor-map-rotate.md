---
id: 20261107-site-vantage-floor-map-rotate
type: feature-modify
title: SiteVantage — 2D フロアマップを画面の中心のまわりに自由に回し、「北を上」「サイト座標を上」のボタンで戻す
feature: site-vantage
target: site-vantage/src/shared/map-rotation.ts、src/renderer/view/floor-map-geom.ts・map-crop.ts、src/renderer/services/floor-map.service.ts、src/renderer/app/floor-map.ts・viewport.ts、src/renderer/app.config.ts、src/shared/bridge-api.ts・test-probe.ts、src/main/settings-store.ts、i18n、docs/features/site-vantage/{requirements,functional-design,detailed-design}/pano-map.md・crop.md、test-unit/floor-map-rotate.yml・pano-map.yml・map-crop.yml
status: done
created: 2026-11-07
issue: "2026-11-07 ユーザー指示「2D マップは自由に回転できるようにして」と追加の指示「あと、北向き、サイト座標(の Y を上)にするボタンをつけて」"
interactive: false
flow: design-first
---

# SiteVantage — 2D フロアマップの回転

## 1. 要望

- 2D フロアマップを自由な角度へ回せるようにする(画面の中心のまわり。角度は 0.1° 単位)。
- 地図の隅に「北を上」(`map-north`)と「サイト座標を上」(`map-site-up`。サイト座標の +Y が上 = 回転 0)の 2 つのボタンを並べ、今の向きがどちらかに一致している間はそのボタンを押した見た目にする。文言は ja「北を上」「サイト座標を上」、en「North up」「Site Y up」。
- 写像・印・クロップの箱・当たりのすべてに回転を通し、角度を設定に残す。

## 2. 前提・判断

- 回す操作は右ドラッグと Shift + 左ドラッグ(機能設計 §20.5.13 に理由)。3D 表示では左ドラッグが回す・右ドラッグと Shift + 左ドラッグが平行移動だが、地図は平面図なのでビューの固定のトップと同じく左ドラッグを移動のまま残し(いちばん多い操作とこれまでの E2E の手順を変えない)、回転を空いている右ドラッグへ置いた。3D で右ドラッグと Shift + 左ドラッグが同じ働きの組なのに倣い、地図でも 2 つを同じ回転にした(右ボタンの無いトラックパッドでも使える)。角の量は横の動きでなく画面の中心のまわりの角の差とした(横の動きだと押した位置の上下で回る向きの意味が逆に見えるため。クロップの箱の回転の取っ手と同じ「つかんだ点が付いて回る」)。指示の推奨(水平の動きを角度に)からの意図的な差。
- 北の向き: SiteVantage が読む IVION の応答(`/api/sites`・datasets・`affine_ref_sys` の `site_transform`・パノラマとカラーの地図の `scs_orientation`・グリッドマップの yaml の θ)と偽 IVION の見本には、サイト座標と真北の関係を表す項目が無かった。IVION の SDK の公開型では地理の基準は `TransformService` の WGS 84 ↔ 局所の変換(proj4)で、REST の行には出てこない。kke の実物は実 IVION に接続しない約束のため新たには取り寄せていない。そこで北の向きは「分からない」とし、北を上はサイト座標を上と同じ 0 にした(立面のペインの向きのボタンも北 = +y で揃う)。北の向きを読めるようになったら `FloorMapService.north` に置けば、北を上・矢印・押した見た目が替わる。
- 角度はアプリの設定 `panels.map.rotation` に残し、サイトを替えても次の起動でも保つ。ドラッグの途中は保存せず、離した時と、ボタンの戻す動き(200 ms の ease-out)の終わりに保存する。
- クロップの箱の yaw は地図の回転と独立(画面では箱も一緒に回って見える)。回転の取っ手の代わりの向き(写しが潰れたとき)に地図の回転を足した。
- 起動時の worktree が main から切られていて `site-vantage/` が無かったので、clean を確かめてから worktree のブランチを `site-vantage` の HEAD に付け直した。
- E2E の実行・UI 画像(`ui/pano-map.png` など)の撮り直し・機能試験仕様と総合試験仕様の更新は、ユーザー指示で後回しにする(2026-11-07)。

## 3. 変更

- 要件 `requirements/pano-map.md`: REQ-1080(フロアマップを回す)と AC-1560・AC-1561。
- 機能設計 `functional-design/pano-map.md` §20.5.3 の換算の行と §20.5.13(地図の回転と方位のボタン)、`functional-design/crop.md` §9.11 に地図の回転の行。
- 詳細設計 `detailed-design/pano-map.md` §21.4.6(回した写しと操作の式)・§21.4.7(状態・入力・ボタン・試験の口)・§21.4.11(設定の rotation)、`detailed-design/crop.md` §10.12.1・§10.12.3(`layoutMapCrop` の回転の引数)。
- コード: `src/shared/map-rotation.ts`(新規。丸め)、`floor-map-geom.ts`(`siteToScreenAffine`・`zoomMap` に回転、`screenToSite`・`panMap`・`rotateMapDrag`・`northUpRotation`・`arrowCssDeg`・`rotationTween`・`fanScreenAngles`・`fitMapRect`)、`map-crop.ts`(`layoutMapCrop` の第 3 引数)、`FloorMapService`(`rotation`・`north`・`northUp`・`setRotation`・`syncRotation`、deps の `saveRotation`)、`<sv-floor-map>`(回転を通す・回すドラッグ・方位のボタン)、`app.config.ts`(保存と当て直し)、`bridge-api.ts`・`settings-store.ts`(`panels.map.rotation` の行の追加だけ)、`test-probe.ts`・`viewport.ts`(口の `rotation`・`northUp`)、辞書 `floorMap.northUp`・`floorMap.siteUp`。
- 単体試験仕様 `test-unit/floor-map-rotate.yml`(新規。UT-7800〜UT-7814)と `test-unit.yml` の `meta.parts`、`pano-map.yml` の UT-2993・UT-2942、`map-crop.yml` の共通の注記。テストは `test/shared/map-rotation.test.ts`・`test/renderer/app/floor-map-rotate-sources.test.ts`(新規)と、`floor-map-geom.test.ts`・`map-crop.test.ts`・`floor-map.service.test.ts`・`settings-map-panel.test.ts` への追加、`bridge-api.test.ts`・`settings-store.test.ts`・`settings-map-panel.test.ts` の既定の値の直し。

## 4. 確認

- `npx tsc --noEmit -p tsconfig.renderer.json`・`-p tsconfig.node.json`・`-p tsconfig.test.json`、`node scripts/build.ts` が通る。
- `npx vitest run test/renderer test/shared`: 309 ファイルのうち 308 が通り、落ちた 1 件(`app-sources.test.ts` の UT-852。`crop-popover.ts` の `crop-reset` の原文)はこの作業で触っていない所で、作業前の site-vantage の HEAD から落ちていた(別セッションのクロップの設定の作業の範囲)。`npx vitest run test/main/settings` は全件通る。
- 検査: `check_docs_yaml`・`check_design_refs`・`check_code_doc_refs`・`check_i18n_key_refs`・`check_code_refs`・`check_doc_links`・`check_unit_test_ids`(`--feature site-vantage`)が 0 件。`check_spec_source_paths` の 6 件は worktree に `ng-apps/node_modules` が無いことによる mmview2 の spec の分で、この作業とは関係しない。
