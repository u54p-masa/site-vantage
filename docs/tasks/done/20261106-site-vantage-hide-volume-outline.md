---
id: 20261106-site-vantage-hide-volume-outline
type: feature-add
title: SiteVantage — スペースクリアの立体の枠線を 3D 表示に常時描き、2D フロアマップのドラッグを E2E にする
feature: site-vantage
target: site-vantage/(renderer の 3D 表示の立体の枠線の層、偽 IVION の 2D マップを持つサイト、E2E)
status: done
created: 2026-11-06
issue: "2026-11-06 のスペースクリアの移植(20261106-site-vantage-hide-volume)と結合(20261106-site-vantage-hide-volume-link)で後回しにしたもの"
interactive: false
upstream_model: opus
flow: design-first
---

# SiteVantage — スペースクリアの枠線と 2D フロアマップのドラッグの E2E(機能の追加)

## 1. やりたいこと

- スペースクリアの立体の枠線を 3D 表示に常時描く(mmview2 の `VolumeLayer` 相当。今は平面図で直している間の重ねだけ。機能設計 §62.10 の「3D の枠線は後のタスク」と §62.12 の既知の制約)。
- 2D フロアマップの立体のドラッグ(FT-4404)を、2D マップを持つ偽のサイト(地図棟)で E2E にする(今は Alpha 現場に 2D マップが無いため単体 UT-6862・UT-6865 だけで見ている)。

## 2. 決定事項

- 枠線の色・線の太さ・入切と選択の見た目は、2D フロアマップの断面(機能設計 §62.7)に合わせることを起点に、移植元の `VolumeLayer` の描き方を詳細設計で確かめて決める。
- 偽 IVION の地図棟の 2D マップの上で、選んだ立体を押して動かし、離すと保存され、3D 表示で描かない点の位置が動くことを見る。

## 3. フェーズ(上から順に。完了したら [x])

- [x] 1. 要件・機能設計・詳細設計 — `requirements/hide-volume.md`・`functional-design/hide-volume.md`・`detailed-design/hide-volume.md`(REQ-990〜REQ-996 の帯の続き)
- [x] 2. 単体試験仕様と機能試験仕様 — `test-unit/hide-volume.yml`(UT-6850〜UT-6899)・`test-functional/hide-volume.yml`(FT-4404 を E2E へ)
- [x] 3. 実装 → 単体試験
- [x] 4. E2E — `e2e/hide-volume.spec.ts` に地図棟のドラッグを足す

## 4. 記録

- 試験仕様の順序(`flow`): design-first。
- 番号の帯: 機能設計・詳細設計とも §62.14「3D 表示の枠線」(§62.13 は既に「他の機能との関係」/「プロジェクトエクスプローラーとの結合」にあったため。既存の節番号は変えない)、REQ-1033、AC-1457〜、UT-6869〜(帯の残り UT-6899 まで)、FT-4404 を E2E 化・FT-4406 を新設(帯の残り FT-4409 まで)。
- 決定(推奨案で進めた): 移植元 mmview2 に `VolumeLayer` は無く、描き方の元は `pc-hide-volume-scene.ts`(水色 0x00e5ff・1.5 px・裏は点線)。SiteVantage では 2D フロアマップと同じ赤 (229, 83, 75)、入っている立体 2 px 実線、切っている立体 1.5 px 点線(線 0.15 m・間 0.1 m)、選んでいる立体 3 px + 白 5 px の縁、深度は比べて書かず手前は不透明度 1・奥は 0.35 の 2 回描き(点線を入切に使うので裏の点線はやめた)。クロップの箱と階の切り取りの外は描かない(POI の印と同じ)。パノラマ表示でも描く。ピックと選択の対象にしない。E2E のために試験の口を 2 つ足す(`hideVolume().outlines`、口 F の `drawn.hides`。機能設計 §62.9 の「新しい口は足さない」を改めた)。AC-1459 のサイト切替は E2E にせず単体で見る。
- 進め方: 要件・機能設計・詳細設計・機能試験仕様・単体試験仕様・実装の 6 人を同時に起動した(単体試験仕様と実装は詳細設計 §62.13 が現れるまで待ってから書く形。実装は E2E の足場から着手)。判断はすべて推奨案で進める(2026-11-06 ユーザー指示「可能な限り推奨で進めて」)。
- 文書: 要件 REQ-1033・AC-1457〜AC-1460(`requirements/hide-volume.md`)、機能設計 §62.14(+§62.1・§62.9 の口・§62.10・§62.11・§62.12)、詳細設計 §62.14(+§62.1・§62.12)、単体試験仕様 UT-6869〜UT-6882(14 件)、機能試験仕様 FT-4404(E2E 化)・FT-4406(新設)。
- 主な実装: 新規 `site-vantage/src/renderer/view/hide-volume-layer.ts`(`HideVolumeLayer`。LineSegments2 を手前 1.0・奥 0.35 の 2 段、クリップ平面の共有、raycast 空)、`view/hide-volume.ts` の純関数と定数、`app/viewport.ts`・`app/pane-3d.ts`・`view/view-engine.ts`(`localClippingEnabled`)、`app/floor-map.ts`・`services/floor-map.service.ts`(`drawn.hides`)、`shared/test-probe.ts`・`main/test-hooks.ts`・`main/main.ts`(`hideVolume()`)、`e2e/hide-volume.spec.ts`(地図棟の FT-4404・FT-4406。既存 2 件は `startAlpha()` の形に)。
- 実装から設計・仕様へ戻した点: 機能試験仕様の手順 HM の座標が view-fit した平面図の外へ出て頂点を置けない → (47.5, 59)〜(52.5, 69) に直した。地図棟は 1F がタイルなので前提を `maps + tiles ≥ 1` に。FT-4406 のピックは view-fit の後に。UT-6881 c は実行時の検査を足さず型で拒む。3D の緑・赤の画素は色の比(4 倍超)で数え、枠線の赤を壁に数えない。
- 結果: 単体 UT-6869〜UT-6882 の 14 件 pass(6 ファイル 129 件。分岐 98.7 %、`hide-volume.ts` 100 %・`hide-volume-layer.ts` 95.5 %。実行者 sonnet)。E2E FT-4404・FT-4406 pass(偽 IVION の地図棟、SwiftShader、4 テスト 3.9 分。実行者 opus。実測: 立体を +11 m 動かすと緑 10,831→0→10,831・赤 10,635→0、outlines は segments 12・widthPx 2/1.5/3・dashed・halo が入切と選択で切り替わり、枠線の上のピックは cloud)。
- 実施しなかった範囲: 総合試験・Codex レビュー・異常系。クロップの箱・階の切り取りで枠線が切れる見た目と AC-1459 のサイト切替は単体(UT-6872・UT-6876・UT-6877)だけで E2E にしていない。vitest の全体回帰は実装者の 1 回のみ(6,332 件中 6 件が E2E との同時実行の負荷で失敗。local-storage・plate-store は単独で再実行して pass、web-ifc・worker thread・mesh-tiled の 4 件は未再実行で今回の変更と無関係)。
- ドキュメント量: `lint_docs.py` は今回のファイルから error 0(既存の 8 件は別ファイルのサイズ超過)。増分は要件 +2 KB・機能設計 +7 KB・詳細設計 +13 KB・単体試験仕様 14 件・機能試験仕様 2 件。
- 要確認: 結果ファイルに FT-4400〜FT-4403・FT-4405 のエントリが元から無い(前のタスクで記録されていない)。今回は FT-4404・FT-4406 だけを足した。

