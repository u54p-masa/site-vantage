---
id: 20261122-site-vantage-map-gizmo
type: feature-modify
title: SiteVantage — 2D フロアマップに 3D モデルとスペースクリアの移動・回転のギズモを出す
feature: site-vantage
target: site-vantage
status: done
created: 2026-11-22
issue: "2026-11-22 ユーザー依頼: SiteVantage の todo 17 件の取り込みで見送った機能を起票して進める"
interactive: true                # 要件・機能設計を変更する場合はユーザーと壁打ちして決める(既定)
upstream_model:                  # 上流清書のモデル(fable=既定 / opus / sonnet)。簡単な清書は下げてトークン節約(SKILL §3.3)
flow: impl-first                 # 試験仕様の順序: spec-first(実装前に総合・機能試験仕様を直す / 従来)
                                 #                 impl-first(実装・実物レビューの後に直す。UI・使い勝手が論点のとき)
                                 # 要件・機能設計層を変える場合のみ意味を持つ。未指定なら /dev-task が開始時に尋ねる
---

# SiteVantage — 2D フロアマップに 3D モデルとスペースクリアの移動・回転のギズモを出す(機能の修正・改造)

## 1. やりたいこと

方針(2026-11-15 ユーザー決定を引き継ぐ): 挙動は mmview2 に合わせる。SiteVantage には (Beta) を付けない。

mmview2 は 2D マップの上に 3D モデルとスペースクリアの移動・回転のギズモを持つ(2D マップのギズモは水平の回転の象限を第一象限に固定する)。SiteVantage の 2D フロアマップにはギズモの仕組みが無く、スペースクリアの地図での編集(done の [20261115-site-vantage-hide-volume-map-edit](../done/20261115-site-vantage-hide-volume-map-edit.md))は形の変形・移動・回転の取っ手だけで、移動・回転のモードのギズモを出さない。ギズモの水平の回転(done の [20261115-site-vantage-hide-volume-gizmo-horizontal-rotate](../done/20261115-site-vantage-hide-volume-gizmo-horizontal-rotate.md))でも地図の第一象限の固定は持たなかった。

- 地図用のギズモ(XY の移動・水平の回転)を作り、3D モデルとスペースクリアの両方で使う。mmview2 の 2D マップのギズモに合わせる。
- 同時に起票した [20261122-site-vantage-measure-map-edit](../done/20261122-site-vantage-measure-map-edit.md) が地図の計測のギズモを足すので、部品を共有できるようにする。
- 変える所: `site-vantage/src/renderer/app/floor-map.ts`、3D モデル(model3d)とスペースクリア(hide-volume)の地図の配線、文書は model3d・hide-volume の機能設計・詳細設計と対の試験仕様。

## 2. 影響する層(変更がある層だけチェックして更新する)

- [x] 要件が変わる → `requirements.md` + `test-system.md` を修正
- [x] 機能設計が変わる → `functional-design.md` + `test-functional.md` を修正
- [x] 詳細設計が変わる → `detailed-design.md` + `test-unit.md` を修正

## 3. フェーズ(上から順に。完了したら [x])

### 3b. `flow: impl-first`(実装・実物レビューの後に試験仕様を直す)

- [x] 1. 影響層の設計を修正（要件・機能設計層は**壁打ちして決める**対話フェーズ）
- [x] 2. 人間が設計変更を承認(Codex の上流レビューは通さない)
- [x] 3. 詳細設計 + 単体試験仕様を修正(詳細設計層に変更がある場合)
- [x] 4. 実装 → 単体試験
- [x] 5. 【対話】実物レビュー: 動くものと設計書を並べて人間が確認 → 変更があれば該当層へ差し戻し → 確定
- [x] 6. 総合・機能試験仕様を修正(**正は設計書、実装を根拠にしない**)
- [x] 7. 総合試験仕様レビュー(Codex・1 回)+ 指摘反映 ※**要件層を変更した場合のみ**(機能試験仕様はレビューしない)
- [x] 8. 該当層の試験を再実施・デバッグ(修正した層の試験は必ず、影響範囲も確認)

## 4. 記録

- 試験仕様の順序(`flow`)と選んだ理由(該当しない場合は「対象外」): impl-first。論点が地図の上の見た目と掴み方(UI)で、計算は射影と方位の差だけのため。
- 壁打ちで合意したこと(該当する場合): 2026-11-22 推奨で決定(ユーザー指示により確認を省略)。mmview2 の 2D マップのギズモ(model3d-cad 機能設計 §2.26.3、pointcloud-hide-volume 機能設計 §2.23.7)を手本にした。
  - 部品は X・Y の移動の矢印 2 本と水平の回転の 1/4 の円弧で、円弧は第一象限(X の軸から反時計回りに 90°)に固定する。mmview2 の 2D マップは 3D のギズモを真上から見たもの(Z の矢印・XY の面・回転のモードの X・Y のリングも出る)だが、地図で意味のある部品に絞った(オーケストレータとの約束の形。並行の measure-map-edit と同じ部品 `view/map-gizmo.ts` を使う)。
  - 移動のモードは矢印と(設定「移動のギズモに水平の回転を出す」が ON なら)円弧、回転のモードは円弧だけ。スケール・再配置などでは出さない。軸は座標系に従い、OBJECT 座標で上から見て長さ 0.1 未満の軸の矢印は出さない。
  - 矢印のドラッグは軸の向きへ射影した水平の差だけ動かし、円弧はギズモの原点から見た方位の差だけサイトの鉛直の軸のまわりに回す(どちらも高さは変えない。OBJECT 座標の 3D の円弧はモデルの Z 軸のまわりなので、傾けた対象では差が出る)。スペースクリアは 3D のギズモと同じ丸め(0.001 m・0.1°)と原点(移動はモデル原点、回転は箱の中心)、3D モデルは丸めず、同時変形は参照アイテムの原点から全部の対象へ配る。
  - 大きさは画面の px(矢印 72 px・円弧の半径 49 px = 0.68 倍・当たり 8 px)、色は 3D と同じ X 赤・Y 緑・Z 青、強調は白へ 0.45。カーソルは変えない(§62.7 に合わせる)。
  - 当たりの順は 地図の回転 → スペースクリアの形状編集の取っ手 → ギズモ(スペースクリア → 3D モデル)→ クロップの箱 → パン。動かさずに離したら何もしない。Esc・取り消しで押した時へ戻す(3D モデルは未保存の印も)。
  - SiteVantage の地図は 3D モデルの形を描く仕組みを持たないので、モデルの形は描かずギズモだけを出す(SV の既存の作りを保つ)。
- 更新したドキュメント(読むべき § の指定に使った INDEX.md の節も): INDEX.md でスペースクリアの地図(要件 §3.62 REQ-995、機能設計 §62.7、詳細設計 §62.27)、移動のギズモの水平の回転(機能設計 §13.19、model3d-3.md)、地図の処理方式(§20.5)を引いた。要件 `requirements/map-gizmo.md`(新規。§3.75 REQ-1195〜REQ-1197、§5.75 AC-1820〜AC-1823、§6.75)、`requirements/hide-volume.md` の REQ-995 と AC-1701、`requirements.md` の目次、`model3d-porting.md` の REQ-213 の行。機能設計 `functional-design/map-gizmo.md`(新規。§71)、`functional-design/hide-volume.md` の §62.7(表・最後の項)と mmview2 との差の表、`functional-design/model3d-3.md` の象限の項、`functional-design.md` の目次、`ui/map-gizmo.drawio`・`ui/map-gizmo.png`(新規。E2E の地図の画面を貼った図)。詳細設計 `detailed-design/map-gizmo.md`(新規。§71)、`detailed-design.md` の目次。単体試験仕様 `test-unit/map-gizmo.yml`(新規、UT-9181〜UT-9193)と `test-unit.yml` の meta.parts・実行の対象。機能試験仕様 `test-functional/map-gizmo.yml`(新規、FT-5015〜FT-5017)、`test-functional/hide-volume-6.yml` の FT-4896、`test-functional.yml` の meta.parts。README §2、INDEX.md の作り直し。
- **レビュー記録**(機能文書には書かない。規約 §6)
  - 総合試験仕様レビュー(Codex・要件層を変更した場合のみ): 後回し(SiteVantage の方針)。追随の要る ST: REQ-1195〜REQ-1197 と AC-1820〜AC-1823 の総合試験は未定(受入シナリオの新設が要る)。REQ-995 と AC-1701 の文言を改めたので、それらを引く ST(今は未定)も追随が要る。
  - 人間の指示による追加の Codex レビュー(無ければ「なし」): なし
- 実物レビュー: ユーザー指示により省略(「実物レビューはスキップして E2E の最後まで完了させて」)。確かめていない推奨の要点: 部品を矢印 2 本と円弧に絞ったこと(mmview2 の地図は Z の矢印・XY の面・X と Y のリングも出す)、大きさ(72 px・49 px)と当たり 8 px、OBJECT 座標でも地図の円弧はサイトの鉛直の軸のまわりに回すこと、3D モデルの形を地図に描かないこと、カーソルを変えないこと。確定日: 2026-11-22(省略として)。
- 主な実装(ファイル・コミット): `site-vantage/src/renderer/view/map-gizmo.ts`(新規。対象を知らない部品: `mapGizmoAxes`・`layoutMapGizmo`・`pickMapGizmo`・`mapGizmoMove`・`mapGizmoTurnDeg`・`drawMapGizmo`)、`src/renderer/view/map-hide-volume.ts`(`mapHideGizmoSpec`・`mapGizmoMovedHide`・`mapGizmoTurnedHide`)、`src/renderer/view/model3d/map-model3d.ts`(新規。`mapModelTargets`・`mapModelGizmoSpec`・`mapModelSnapshots`・`mapMovedModels`・`mapTurnedModels`)、`src/renderer/app/floor-map.ts`(配線だけ: `#gizmoSpecs`・`#drawGizmos`・`#gizmoHit`・`#beginGizmoDrag`・`#moveGizmo`・`#endGizmoDrag`・`#cancelGizmoDrag`、down・move・up・Esc・leave の分岐)、`src/renderer/services/floor-map.service.ts`・`src/shared/test-probe.ts`(口 `drawn.gizmos`)、`src/renderer/services/hide-volume.service.ts`(`mapDrag` に `'gizmo'`)。試験は `test/renderer/view/map-gizmo.test.ts`・`test/renderer/view/model3d/map-model3d.test.ts`・`test/renderer/app/map-gizmo-sources.test.ts`(新規)、`test/renderer/view/map-hide-volume.test.ts`(UT-9188・UT-9189 を足した)、`e2e/map-gizmo.spec.ts`(新規)、`e2e/hide-volume-map.spec.ts`(FT-4896)。コミットはこの worktree のブランチ。
- 詳細設計からの申し送り(落ちる既存ケース・再実施が要るケース等。設計書には書かない): 地図の Esc の条件にギズモのドラッグを足したので、原文を照合する UT-8826 の期待の文字列を直した(pass)。スペースクリアの移動のモードでは地図の輪郭の真ん中にギズモが重なるので、FT-4896 の「輪郭の平均を押してパン」をギズモの外(原点の左下)を押す手順に改め、gizmos の判定を足した(pass)。並行の measure-map-edit は同じ名前の `view/map-gizmo.ts` を作るかもしれないので、マージのときに 1 つへまとめる(こちらの口は `MapGizmoSpec`・`layoutMapGizmo`・`pickMapGizmo`・`mapGizmoMove`・`mapGizmoTurnDeg`・`drawMapGizmo` と、地図の当たりの列 `#gizmos` と口 `drawn.gizmos` の target を足せば計測も載る形)。
- **実施記録**(結果の正は `test-*-results.yml`)
  - 再試験の結果(レベル別: 実施日 / 環境 / 実効レンダラ / pass・fail・blocked 件数):
    - 単体: 2026-11-22 / devcontainer の worktree(node_modules は /workspace/site-vantage の symlink)/ vitest / 新設 13 件(UT-9181〜UT-9193)と直した UT-8826 がすべて pass。全件の `npx vitest run` は 530 ファイル・8,089 件のうち fail 3 件(既知の UT-2394・UT-2784 と、全件の負荷の下でだけ落ちる UT-18(`ivion-client.test.ts` を単独で 3 回流して 3 回とも 112 件 pass。このタスクの変更と関係しない main の試験))。`npm run typecheck` は通る。
    - 機能(E2E): 2026-11-22 / devcontainer の worktree・偽 IVION(地図棟)/ SwiftShader / 新設 FT-5015〜FT-5017 の 3 件 pass(1 回目で pass)、直した FT-4896 を含む hide-volume-map.spec.ts の 3 件(FT-4895〜FT-4897)も pass。
    - origin/site-vantage(計測の書き出しの色・フォルダ・説明、計測の座標系の調べ)の取り込み後: 単体の全件は 530 ファイル・8,097 件のうち fail 3 件(既知の UT-2394・UT-2784 と、全件の負荷の下でだけ落ちる `plate-csv.test.ts` の 1 件(単独で 2 回流して 18 件 pass。このタスクの変更と関係しない))、`npm run typecheck` は通る。取り込みで src は重ならず、README の行・結果のエントリは両方を残し、機能試験の meta.last_run はこのタスクの回を採った。
  - 実施しなかった範囲(対象外・blocked の原因別内訳)とその理由(無ければ「なし」): 全件の E2E の回帰は行わない方針で流していない。OBJECT 座標の矢印(回した・立てた対象)、同時変形の配り、取り消し(ポインタの取り消し)は単体試験だけで確かめた。英語の画面と Windows、mmview2 の実物の 2D マップとの見た目の突き合わせはしていない。総合試験は後回し。
- ドキュメント量: `lint_docs.py` の結果(error 14。すべて既知のサイズ超過で、このタスクで上限を超えたファイルは無い。§3.75・§71 は新しいパーツに置いた)/ 機能フォルダの増分 約 41 KB(INDEX.md と図を除く。新しいパーツ 5 本(要件・機能設計・詳細設計・単体・機能試験)と既存の文書の数行)と図 約 150 KB(`ui/map-gizmo.drawio`・`ui/map-gizmo.png`。E2E の地図の画面 2 枚を貼ったため)。
- 積み残し・派生タスク: 地図に 3D モデルの形(上から見た外形)を描く(今はギズモだけで、モデルが地図のどこにあるかはギズモの原点でしか分からない)。mmview2 の実物の 2D マップのギズモと大きさ・部品を突き合わせる。総合試験の受入シナリオ(REQ-1195〜REQ-1197)と Codex のレビューは後回し。並行の measure-map-edit とのマージで `view/map-gizmo.ts` を 1 つにまとめる。
