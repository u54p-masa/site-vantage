---
id: 20261115-site-vantage-hide-volume-gizmo-horizontal-rotate
type: feature-modify
title: SiteVantage — 移動のギズモに水平の回転を添える(スペースクリアと 3D モデル。mmview2 の pchv-ui-06・cad-gizmo-move-with-horizontal-rotate)
feature: site-vantage
target: site-vantage
status: done
created: 2026-11-15
issue: "2026-11-15 ユーザー依頼: main で行われた UI やロジックの改修・改善を site-vantage にも取り込む(特にプロジェクトエクスプローラ・スペースクリア・ビュープリセット・簡易物理)。計測は IVION がサポートしているものをすべてサポートし、操作は IVION とほぼ同じにする"
interactive: true
upstream_model:
flow: impl-first
---

# SiteVantage — 移動のギズモに水平の回転を添える(スペースクリアと 3D モデル。mmview2 の pchv-ui-06・cad-gizmo-move-with-horizontal-rotate)(機能の修正・改造)

## 1. やりたいこと

方針(2026-11-15 ユーザー決定): main の mmview2 で行った UI・ロジックの改修を site-vantage にも取り込む。mmview2 と挙動が違うところは **mmview2 に合わせる**。IVION の Web/クラウド・SDK の内部・テナント設定・ビルドプロファイルに依るものは取り込まない。

mmview2 の pchv-ui-06(da7b8b960、機能設計 §2.24)と、その前提の 3D モデル側のタスク 20261113-cad-gizmo-move-with-horizontal-rotate。

- 移動のモードのギズモに水平の回転のリングを添え、移動と水平の回転を 1 つのモードで行える。スペースクリアの操作パネルに水平の回転の欄。
- site-vantage の `view/model3d/gizmo.ts` には移動と回転を同時に出す姿が無い。
- mmview2 ではユーザメニューの設定とプロファイルの既定値で ON/OFF する。site-vantage では設定(`settings.service.ts`)で ON/OFF し、既定は mmview2 の既定にそろえる(壁打ちで確定する)。

変える所: `view/model3d/gizmo.ts`、`view/hide-volume-handles.ts`、`app/hide-volume-ops-panel.ts`、3D モデルの操作の側、設定の画面。文書は機能設計 `hide-volume*.md`・3D モデルの節と対の試験仕様。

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

- 試験仕様の順序(`flow`)と選んだ理由(該当しない場合は「対象外」): impl-first。論点がギズモの形・出し入れと操作パネルの入力(UI)で、mmview2 の手本(cad-transform-gizmo.ts の moveWithRotate、pointcloud-hide-volume 機能設計 §2.24、model3d-cad 機能設計 §2.26)の値をそのまま移すため。
- 壁打ちで合意したこと(該当する場合): 2026-11-22 推奨で決定(ユーザー指示により確認を省略)。いずれも mmview2 に合わせた。
  - 設定は 3D モデルの設定に 1 つ(`model3d.gizmoMoveWithRotate`)だけ持ち、3D モデルの設定の窓の「アンロックを同時変形する」の次の行に「移動のギズモに水平の回転を出す」を置く。スペースクリアは同じ値を読むだけ(mmview2 の pchv-ui-06 と同じ。専用の行は持たない)。
  - 既定は ON(mmview2 の既定のビルドと kke・kke-demo のプロファイルの既定)。SiteVantage はプロファイルを持たないので、プロファイルごとの既定は持たない。
  - 形・寸法・象限の決め方は mmview2 のまま(円弧の半径 0.68・管 0.01・矢印 0.035 × 0.09、当たりの管 0.06、ON の XY 平面の当たりは 0.35 角、ヒステリシス 0.1、真上・真下 5%)。SiteVantage は 2D マップのギズモを持たないので第一象限の固定は無い。平行投影(SiteVantage にしか無い 3D 表示の投影)では視線の逆向きで象限を決める(SiteVantage にしか無い部分の推奨)。
  - 円弧のドラッグは移動のモードのまま回転のリングと同じ式で回す。3D モデルはギズモの位置(モデル原点。同時変形なら参照アイテム)のまわり、スペースクリアは箱の中心のまわり(0.1° に丸め)で、代理はモデル原点のまま。簡易物理には回転のドラッグとして渡す(mmview2 の dragKind rotateZ の当てはめ)。
  - 操作パネルの「水平の回転」は移動の欄の下に、見出し・回転量(回転のモードと同じ値)・プリセット・縦 1 列の +Z / −Z。mmview2 の 3D モデルの「座標の固定のときは出さない」は、SiteVantage に座標の固定が無いので持たない。押せない条件は移動の ±ボタンと同じ。
  - 部材の当てはめ(BIM。SiteVantage にしか無い)の部材のギズモには添えない(既存の作りを保つ)。
- 更新したドキュメント(読むべき § の指定に使った INDEX.md の節も): INDEX.md の functional-design/model3d-2.md(§13.16)・model3d-3.md(§13.19)・hide-volume-session.md(§62.4.5)、detailed-design/model3d-2.md(§14.8.5)・model3d-3.md(§14.14)・hide-volume-session.md(§62.17・§62.20・§62.23)の行から引いた。
  - 要件: requirements/model3d.md に REQ-1118(§7.6)、requirements/model3d-2.md に AC-1658・AC-1659、requirements/hide-volume.md の REQ-1100 に箇条と AC-1660、requirements.md の §7 の ID の範囲、model3d-porting.md に mmview2 の REQ-211〜REQ-217 の行と件数。
  - 機能設計: model3d-3.md §13.19.5(新設)と §13.25 の REQ-1118 の行、model3d-2.md §13.16.1 の設定の行、hide-volume-session.md §62.4.2 のモードの欄・§62.4.5(表の移動の行・水平の回転の箇条・UI イメージ)。UI イメージ ui/hide-volume-move-rotate.drawio・.png(新設。mmview2 の pc-hide-move-rotate を写して SiteVantage の文言に直した)。3D モデルの UI イメージは mmview2 の model3d-cad の図(gizmo-move-rotate-ui)を指す。
  - 詳細設計: model3d-3.md §14.14.11(新設)、model3d-2.md §14.8.5 の設定の項目の書き方、hide-volume-session.md §62.17.4(新設)・§62.20.2 の表の行・§62.23 の gizmoHandles、hide-volume.md のファイル表の gizmo.ts の行。
  - 試験仕様: test-unit/model3d-gizmo-rotate.yml(新設。UT-8698〜UT-8704)、test-unit/model3d-local-2.yml(UT-1275)、test-unit.yml・test-unit.md のパーツの登録。test-functional/model3d-gizmo-rotate.yml(新設。FT-4853・FT-4854)、test-functional.yml・test-functional.md のパーツの表と §4。
- **レビュー記録**(機能文書には書かない。規約 §6)
  - 総合試験仕様レビュー(Codex・要件層を変更した場合のみ): 後回し(SiteVantage の方針)。要件を変えたので、REQ-1118・AC-1658〜AC-1660 の総合試験は未定(新設が要る)。REQ-1100 の箇条を足したので、REQ-1100 の総合試験 ST-435・ST-439・ST-460・ST-466 に水平の回転を足すかを決める。
  - 人間の指示による追加の Codex レビュー(無ければ「なし」): なし
- 実物レビュー: ユーザー指示により省略(「実物レビューはスキップして E2E の最後まで完了させて」)。確かめていない推奨の要点: 既定 ON にしたこと(既存の利用者の手の慣れ)、円弧と XY 平面の当たりの掴みやすさ(0.35 角に縮めた面と円弧の端と矢印の当たりの取り合い)、象限の切り替わりの感触(ヒステリシス 0.1)、平行投影で視線の向きから象限を決めること、傾けたスペースクリアをサイト座標で円弧から回すときにギズモが手の下から離れる既知の制約、設定の窓の行の位置。確定日: なし(省略)。
- 主な実装(ファイル・コミット): site-vantage/src/renderer/view/model3d/gizmo.ts(`'rz'`・`nearestQuadrant`・`quadrantAngle`・`moveWithRotate`・`buildsMoveWithRotate`・`quadrant`・象限の決め直しと部品の回転・円弧のドラッグ・口の `xy`・`arc`)、model3d-controller.ts(口 `moveWithRotate`・部材のギズモは偽・簡易物理へ rotate)、hide-volume-handles.ts(口 `moveWithRotate`・`GizmoDrag.rotate`)、app/model3d/model3d-ops-panel.ts と app/hide-volume-ops-panel.ts(水平の回転の入力)、app/model3d/model3d-settings.ts(行)、app/viewport.ts(2 つの口と描き直しの effect)、shared/bridge-api.ts・main/settings-store.ts・services/settings.service.ts(設定の項目)、i18n 2 キー。テスト test/renderer/view/model3d/gizmo-move-rotate.test.ts(新規)・test/renderer/app/gizmo-move-rotate-sources.test.ts(新規)・hide-volume-handles.test.ts・test/main/settings-store.test.ts・test/shared/bridge-api.test.ts。E2E e2e/gizmo-move-rotate.spec.ts(新規)、e2e/support/hide-volume.ts(dragRingZ に handle)、e2e/physics-helpers.ts(xyHandle が口の xy を使う)。コミットはオーケストレータが行う。
- 詳細設計からの申し送り(落ちる既存ケース・再実施が要るケース等。設計書には書かない): 既定を ON にしたので、移動のモードのギズモの X-Y の面のハンドルが視点の側の象限へ移り、当たりが 0.4 角から 0.35 角に縮む。X-Y の面を画面の位置で掴む既存の E2E は e2e/physics-helpers.ts の xyHandle(口の `xy` を使う形へ直した)を通すので、それを通る FT-4734・FT-4739・FT-4840 を流し直した(下の実施記録)。xyHandle を通らずに X-Y の面を掴む既存の E2E は無い(grep で確認)。円弧の端は X・Y の矢印の当たりの近くまで伸びるので、矢印の先(口の x・y)を掴む既存の E2E は、当たりの順(画面で近い方)で円弧を取らないかを次に流すときに確かめる(このタスクの 2 件と流し直した 3 件では起きなかった)。
- **実施記録**(結果の正は `test-*-results.yml`)
  - 再試験の結果(レベル別: 実施日 / 環境 / 実効レンダラ / pass・fail・blocked 件数):
    - 単体: 2026-11-22 / ローカルの devcontainer・vitest / — / 新設・変更したケース 8 件(UT-8698〜UT-8704・UT-1275)すべて pass。全件 `npx vitest run` は 507 ファイル 7820 件中 fail 4(既知の UT-6864・UT-7486・UT-2394・UT-2784 だけ)。`npm run typecheck` と e2e の tsc はエラー 0。
    - 機能(E2E): 2026-11-22 / ローカルの devcontainer・偽 IVION(Alpha 現場・ドールハウス棟・簡易物理の部屋) / ANGLE SwiftShader / 5 件(新設 FT-4853・FT-4854、既定 ON の回帰 FT-4734・FT-4739・FT-4840)で pass 5・fail 0・blocked 0。どれも 1 回目で pass。
  - 実施しなかった範囲(対象外・blocked の原因別内訳)とその理由(無ければ「なし」): 総合試験(後回しの方針)。E2E の全件回帰(主なケースだけの方針。既定 ON の影響を受ける X-Y の面のドラッグの 3 件だけ流し直した)。kke の実環境の spec(使わない方針)。
- ドキュメント量: `lint_docs.py` は error 14・warning 0(14 件はどれも既知のサイズ超過で、このタスクで新たに上限を超えたファイルは無い。detailed-design/model3d-2.md は上限の直前なので §14.8.5 の項目の列挙を機能設計への参照に替えて増やしていない)。機能フォルダの増分は約 40 KB(PNG と drawio を除き、生成物の INDEX.md を含む。新しい試験仕様のパーツ 2 本(単体 7 件・機能 2 件)と、機能設計 §13.19.5・詳細設計 §14.14.11 の水平の回転の節を足したため)。
- 積み残し・派生タスク: 総合試験仕様の追随(REQ-1118・AC-1658〜AC-1660 の ST の新設、REQ-1100 の ST に水平の回転を足すか)と Codex のレビュー(後回し)。実物レビュー(省略した推奨の確かめ)。取扱説明書への反映(SiteVantage に取扱説明書が無いので対象外)。
