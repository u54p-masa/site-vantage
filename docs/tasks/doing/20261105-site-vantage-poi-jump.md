---
id: 20261105-site-vantage-poi-jump
type: feature-modify
title: SiteVantage — POI のダブルクリックで POI が見える最も近いパノラマへ移り、POI の方を向く
feature: site-vantage
target: site-vantage/(renderer の POI のダブルクリックの受け口、見えるパノラマを選ぶ純関数、パノラマへの移動の呼び出し)
status: doing
created: 2026-11-05
issue: "2026-11-05 のユーザー指示「POIをダブルクリックしたら、POIが見えるの一番近いパノラマにジャンプして、カメラをPOIのほうに向けて。」"
interactive: false
upstream_model: opus
flow: spec-first
---

# SiteVantage — POI のダブルクリックで見えるパノラマへ移る(機能の修正・改造)

## 1. やりたいこと

3D 表示(点群の表示・パノラマの表示)の POI の印のダブルクリックと、POIツールの一覧の行のダブルクリックで、その POI が見える(撮影位置と POI を結ぶ線が点群で遮られない)最も近いパノラマへ移り、視線を POI の方へ向ける。作業は `site-vantage-poi-jump` ブランチ(worktree `.claude/worktrees/sv-poijump`)で行う。

## 2. 決定事項

- 対象は 3D 表示の POI の印のダブルクリックと、POIツールの一覧の行のダブルクリック。どちらも同じ処理を呼ぶ。クリック 1 回(選択)は今のまま。
- 見えるかは手元の点群(今読み込んでいる LOD)で線分の遮りを見る。判定できない(点が無い)ときは距離だけで選ぶ。候補は距離の近い順に数件〜十数件だけ調べる。
- 移動は今あるパノラマを開く口を呼ぶだけ(切り替わりの演出は site-vantage-pano-wipe の担当)。印の描き方・当たりは site-vantage-poi-tree の担当で触らない。
- 見えるパノラマが無い / パノラマが無いサイトは今のダブルクリックの動き(視点を POI へ寄せる)のままにして知らせを出す。
- E2E はごく基本的なものだけ。総合試験仕様・Codex レビュー・負荷・異常系は行わない。

## 3. フェーズ(上から順に。完了したら [x])

- [x] 1. 要件・機能設計・詳細設計 — 要件 `requirements/poi-jump.md`(REQ-680〜683・AC-1120〜1124、REQ-403 の行のダブルクリックを書き換え)、機能設計 §39(流れの図 `diagrams/poi-jump-flow.drawio`)、詳細設計 §39
- [x] 2. 単体試験仕様と正常系の機能試験仕様 — `test-unit/poi-jump.yml`(UT-4900〜4930 の 14 件)、`test-functional/poi-jump.yml`(FT-2500〜2502)
- [x] 3. 実装 → 単体試験 → コミット
- [x] 4. E2E(偽 IVION、主なケースだけ)
- [ ] 5. (後でまとめて)総合試験仕様・Codex レビュー・異常系と負荷の試験

## 4. 記録

- 番号の帯: REQ-680〜REQ-689 / AC-1120〜AC-1129 / 要件・機能設計・詳細設計の §39 / UT-4900〜UT-4949 / FT-2500〜FT-2509。
- 決定(推奨案で決めたもの):
  1. 見えるかの判定: 撮影位置と POI を結ぶ線分のまわり半径 0.2 m の筒に入る、今描いている点群の点を数える(撮影位置から 0.3 m・POI の手前 0.5 m は除く)。3 点以上で遮られている。線分に届くノードが無ければ判定できないとし、遮られていないものと同じに扱う(距離だけで選ぶ)。ノードは外接球で先に飛ばし、3 点で打ち切る。
  2. 選び方: 表示するパノラマのうち 3 次元の距離 30 m 以内を近い順に 12 枚まで調べ、遮られていない最初のもの。階は別に優先しない(上下の差も距離に入り、床と天井の点が遮る)。
  3. 移動と向き: `PanoViewService.open(imageId, { target: POI の位置 })`(プレートの一覧と同じ口。円形ワイプは `PanoViewController.enter` の中で効く)。yaw・pitch は撮影位置から POI への向き、画角は今のまま。
  4. 見つからないとき: パノラマが無いサイトは視点を POI へ寄せて `notice.poiJumpNoPano`、見えるものが無ければ(パノラマの表示なら点群へ戻って)寄せて `notice.poiJumpNotVisible`。入れない操作の間は知らせずに寄せる。次に移れたら知らせを消す。
  5. 受け口: 点群の表示は viewport の canvas の dblclick(泡立ちの段。パノラマの印が先に取る)、パノラマの表示は PanoViewController の dblclick から `events.poiDouble`、POIツールの行は `PoiService.jump`。値は仮置き。

### 4.1. 取り込み

- origin/site-vantage(パノラマの円形ワイプ 6fbcbba6a)を取り込んだ。衝突は目次・パーツの一覧の行だけで、両方を残した。移る口(`PanoViewService.open` → `PanoViewController.enter`)はワイプの入った版をそのまま使う。

### 4.2. 試験の結果(2026-11-05)

- vitest の全件(取り込みの後): 5,401 件のうち 5,399 件が合格。落ちた 2 件は worktree で必ず落ちる UT-2394・UT-2784。足した 14 件(UT-4900〜4930)は全件合格。
- 型チェック(`npm run typecheck`・`tsc -p e2e/tsconfig.json`)は 0 件。
- E2E(偽 IVION): `e2e/poi-jump.spec.ts` の 1 本(FT-2500〜2502)が合格。ユーザーの指示で広い回帰は流していない。スクリーンショットは `temp/site-vantage-ft-shots/poi-jump/`。

### 4.3. 残りの作業

- 実物レビュー(値 30 m・12 枚・0.2 m・3 点の見直しを含む)。本物の IVION の点群での判定の確かめ。
- AC-1124(パノラマの無いサイト)は単体試験(UT-4911)だけで、E2E は置いていない。
- 結果ファイルへの記録(試験実行者の担当)、`INDEX.md` の再生成。
- フェーズ 5(総合試験仕様・Codex レビュー・異常系と負荷)。
