---
id: 20261105-site-vantage-pano-marks2
type: feature-modify
title: SiteVantage — 3D 表示のパノラマの印を同じ階・100 m 以内・近い 50 個に絞り、2D 地図は階の全部を拡大率に応じて間引く
feature: site-vantage
target: site-vantage/(renderer の 3D 表示のパノラマの印の選び方、2D 地図の印の間引き)
status: doing
created: 2026-11-05
issue: "2026-11-05 のユーザー指示「ロケーションはすべてを描画すると重たいので、以下のルールにしたい。パノラマ表示時は同一フロア内かつ１００Ｍ以内かつ近い方から５０個までを表示。点群表示はカメラがフロアのエリア内にいるばあいは、パノラマと同じ。それ以外の場合は１００Ｍ以内かつ近い方から５０個までを表示」「2Dマップはマーカーは常にフロアの分全部描画、ただしIVIONとおなじように間引きして。」「間引きはスケールに応じてね。IVION又はmmview2を真似して」"
interactive: false
upstream_model: opus
flow: impl-first
---

# SiteVantage — パノラマの印の数を絞る・2D 地図の間引き(機能の修正・改造)

## 1. やりたいこと

3D 表示のパノラマの印(20261105-site-vantage-pano-marks のグループの印)を全部描くと重いので、パノラマの表示では同じ階・100 m 以内・近い順に 50 個まで、点群の表示ではカメラが階の区画の中ならパノラマの表示と同じ、外なら 100 m 以内・近い順に 50 個までに絞る。2D 地図は出している階の印を全部対象にし、拡大率に応じて重なりを間引く(IVION Web または mmview2 に合わせる)。作業は `site-vantage-pano-marks2` ブランチ(worktree `.claude/worktrees/sv-panomarks2`)で行う。

## 2. 決定事項

- 推奨案で進める(オーケストレータの指示)。正常系の主なケースだけを試す。総合試験仕様・Codex のレビュー・負荷・異常系は後回し。

## 3. フェーズ(上から順に。完了したら [x])

- [x] 1. IVION Web と mmview2 の 2D 地図の印の間引き方の確認 — kke の RVCテスト２ の 10FL を IVION Web 12.1.6 の 2D の表示で拡大率を変えて撮り(読み取りのみ)、mmview2 の `clampMapMarkerScales`・`thinMapMarkers` を読んだ。結果は機能設計 §20.5.11 の表
- [x] 2. 要件・機能設計・詳細設計 — 要件 REQ-563・REQ-564・AC-1004〜1006(REQ-561 を改めた)、機能設計 §20.5.11(選び方の定義と間引きの比べ)と §20.3.3・§20.5.6・§20.5.9 の表、詳細設計 §21.4.15 と §21.4.3・§21.4.13・§21.5
- [x] 3. 単体試験仕様と正常系の機能試験仕様 — UT-4302 を selectGroups に改め、UT-4320・UT-4321 を足した。FT-2203〜2205、test-functional.md §2.12 に多い地図棟
- [x] 4. 実装と単体試験 — pano-groups.ts(selectGroups・floorAreas・cameraFloor・groupsKey。clipGroups を除く)・pano-view-controller.ts(重ねの描く前に選び直し、組が変わったときだけ作り直す)・viewport.ts(階を渡す・口 V の shown)。renderer の単体試験 1,760 件合格
- [x] 5. 機能試験(主なケース) — e2e/pano-marks2.spec.ts の 3 件と、既存の e2e/pano-marks.spec.ts の 2 件・e2e/pano-map.spec.ts の 6 件、11 件合格

## 4. 結果と残り

- 2D 地図は、これまでも mmview2 と同じ式で拡大率に応じて間引いていたので式は変えず、対象を出している階の全部に保つ(3D の 50 個を当てない)ことを決めて試験で確かめた(73 枚で既定 4 枚・縮めて 71 枚を間引き)。
- 残り: 実 IVION(kke)での 3D の数の絞り込みの見え方の確認はしていない。偽 IVION の床の高さの見積もりで、撮影の高さが 1.5 m ちょうどのはずが浮動小数で 1.4999… になり「低」になることがある(試験では高さを 1.6 m にずらした)。
