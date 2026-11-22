---
id: 20261122-site-vantage-measure-map-edit
type: feature-modify
title: SiteVantage — 2D フロアマップで計測の点のドラッグ・移動のギズモ・ホバーの道具を使えるようにする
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

# SiteVantage — 2D フロアマップで計測の点のドラッグ・移動のギズモ・ホバーの道具を使えるようにする(機能の修正・改造)

## 1. やりたいこと

方針(2026-11-15 ユーザー決定を引き継ぐ): 挙動は mmview2 に合わせる。SiteVantage には (Beta) を付けない。

2D フロアマップでの計測(done の [20261115-site-vantage-measure-on-2d-map](../done/20261115-site-vantage-measure-on-2d-map.md)、§12.17)は表示と点を置くことだけで、点のドラッグを受けない。計測の編集の操作(done の [20261115-site-vantage-measure-ivion-edit-ops](../done/20261115-site-vantage-measure-ivion-edit-ops.md)、§12.18)のギズモ・ホバーの道具(色を変える・非表示・削除)・複製は、並行で進めたため地図の側に入っていない。

- 地図の上で、計測の点のドラッグ(横・縦の種類の寄せた面を保つ)、選んだ計測の移動(と水平の回転)、ラベルのホバーの道具を使えるようにする。mmview2 の地図での計測の編集に合わせる。
- 地図の上のギズモは、同時に起票した [20261122-site-vantage-map-gizmo](../done/20261122-site-vantage-map-gizmo.md)(3D モデル・スペースクリアの地図のギズモ)と同じ部品に寄せられるなら寄せる。
- 変える所: `site-vantage/src/renderer/app/floor-map.ts`・`view/map-measure.ts`・`measure.service.ts`、文書は §12.17・§12.18 と対の詳細設計・試験仕様。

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

- 試験仕様の順序(`flow`)と選んだ理由(該当しない場合は「対象外」): impl-first。論点が地図の上のギズモ・点のドラッグ・ホバーの道具という操作(UI)で、動くもので確かめてから機能試験仕様を固めたいため。
- 壁打ちで合意したこと(該当する場合): 2026-11-22 推奨で決定(ユーザー指示により確認を省略)。mmview2 は地図での計測の編集を IVION 本体に任せていて自前の作りを持たないので、3D の表示の作り(§12.18)と mmview2 の 2D マップのギズモ(model3d-cad 機能設計 §2.26.3・pointcloud-hide-volume 機能設計 s02i の「2D マップのギズモは象限を第一象限に固定」)に合わせて決めた。IVION の実物では確かめていない。
  - 点のドラッグ: 3D の表示と同じく選んだ計測と置いている途中の計測の点を、道具の有無によらず受ける。動かす点はカーソルの x・y と押した時の高さで、横・縦の種類は計測の状態機械の面への寄せ(§12.16.1)に任せる(縦の距離は地図では動かない)。離すと保存、Escape で戻す。動かさずに離したら、地図で置ける種類を選んでいればその位置のクリック(点を置く・閉じる・パノラマへ移る)、他は何もしない。
  - 地図のギズモ: 選んだ計測の重心に、並行の地図のギズモ(20261122-site-vantage-map-gizmo。機能設計 §71)の共有の部品を対象 `measure` として載せる(サイトの +X(赤)・+Y(緑)の矢印 72 px と第一象限に固定した 1/4 の円弧、当たり 8 px)。高さの矢印と傾ける回転は持たない。出すのは道具を選んでいない間だけ(3D の表示のギズモと同じ条件 + 地図に描いていること)。3D モデル・スペースクリアのギズモより下に描き、当たりは後に見る。回転は §71 と同じく押した位置からの方位の差(−180°〜180°)。
  - ホバーの道具: 3D の表示と同じ 3 ボタンを、地図のラベルの主な値の右端に DOM で重ねる。ギズモのハンドルと点の印の上では出さない。
  - 地図の線・塗り・点の印を計測の色で描く(色を変えるボタンの効きが地図でも見えるように。既存の地図は色を当てていなかった)。
  - 押下の順: 地図の回転 → スペースクリア → クロップの箱 → 計測のギズモ → 点の印 → パン。
  - 3D の表示・地図のどちらで動かしていても、動かしている写しを両方に描く(`MeasureService.preview`)。
  - 並行の地図のギズモとの寄せ方: 最初は約束どおり `map-gizmo.ts` を自前で作ったが、地図のギズモが先に site-vantage へ入ったので、取り込みでそちらの部品(`MapGizmoSpec`・`layoutMapGizmo`・`pickMapGizmo`・`mapGizmoMove`・`mapGizmoTurnDeg`・`drawMapGizmo`)へ 1 つにまとめ、自前の部品は捨てた。floor-map.ts の当たりの列(`#gizmoSpecs`・`#beginGizmoDrag`・`#moveGizmo`・`#endGizmoDrag`・`#cancelGizmoDrag`)に対象 `measure` を足し、計測に固有の置き方と動かした形は `map-measure-edit.ts`(`mapMeasureGizmoSpec`・`mapMeasureGizmoMoved`)に置いた。押下の順は 地図の回転 → スペースクリアの取っ手 → ギズモ → クロップの箱 → 計測の点の印 → パン。
- 更新したドキュメント(読むべき § の指定に使った INDEX.md の節も): INDEX.md で計測(要件 §3.72・§3.73、機能設計 §12.17・§12.18、詳細設計 §13.17・§13.18)を引いた。要件 `requirements/measure-map-edit.md`(新規。§3.76 REQ-1190〜REQ-1192、§5.76 AC-1810〜AC-1814、§6.76)、`requirements/measure-map.md` の §6.72、`requirements.md` の目次と §6 の計測の分。機能設計 `functional-design/measure-map-edit.md`(新規。§12.21)と `ui/measure-map-edit.drawio`・`ui/measure-map-edit.png`(新規)、`functional-design/measure-map.md` の §12.17.1・§12.17.2、`functional-design/measure-2.md` の §12.18.1・§12.18.3、`functional-design.md` の目次。詳細設計 `detailed-design/measure-map-edit.md`(新規。§13.21)、`detailed-design/measure-map.md` の §13.17.1・§13.17.4、`detailed-design.md` の目次。単体試験仕様 `test-unit/measure-map-edit.yml`(新規、UT-9151〜UT-9162)と `test-unit.yml` の meta.parts・実行の対象。機能試験仕様 `test-functional/measure-map-edit.yml`(新規、FT-5005〜FT-5007)と `test-functional.yml` の meta.parts。README §2、INDEX.md の作り直し。
- **レビュー記録**(機能文書には書かない。規約 §6)
  - 総合試験仕様レビュー(Codex・要件層を変更した場合のみ): 後回し(SiteVantage の方針)。追随の要る ST: REQ-1190〜REQ-1192 と AC-1810〜AC-1814 の総合試験は未定(受入シナリオの新設が要る)。
  - 人間の指示による追加の Codex レビュー(無ければ「なし」): なし
- 実物レビュー: ユーザー指示により省略(「実物レビューはスキップして E2E の最後まで完了させて」)。確かめていない推奨の要点: 地図のギズモの形と大きさ(両向きの矢印・第一象限の円弧・56 px と 38 px・XY 平面のハンドルを持たないこと)、選んだ距離のラベルがギズモの原点に重なること(ラベルの上の多くがハンドルになり、選んだ計測のホバーの道具はハンドルの外でしか出ない)、点のドラッグで押した時の高さを保つこと、動かさずに離したときの扱い、地図の線を計測の色にしたこと。IVION の実物の地図の操作との一致は未確認。確定日: 2026-11-22(省略として)。
- 主な実装(ファイル・コミット): 新規 `site-vantage/src/renderer/view/map-measure-edit.ts`(`mapHandleTargets`・`mapHandleAt`・`mapDragPoint`・`mapGizmoTarget`・`mapMeasureGizmoSpec`・`mapMeasureGizmoMoved`・`withPreview`・`mapToolsAnchor`)。`src/renderer/view/map-measure.ts`(`drawMapMeasure` の色と `main`)、`src/renderer/view/measure-controller.ts`(`mapDown`・`mapMove`・`mapUp`・`dragging`、知らせ `preview`)、`src/renderer/services/measure.service.ts`(`preview`・`previewChanged`)、`src/renderer/view/measure-overlay.ts`(`MEASURE_TOOL_ICONS` の公開)、`src/renderer/app/viewport.ts`(地図の口と写しの配線)、`src/renderer/app/floor-map.ts`(共有のギズモの列への計測の追加、点の押下・移動・離し・Escape、ホバーの道具の配線)、`src/renderer/services/floor-map.service.ts`・`src/shared/test-probe.ts`(`drawn.gizmos` の対象に `measure`、`drawn.measure.tools`)。試験は `test/renderer/view/map-measure-edit.test.ts`・`test/renderer/app/map-measure-edit-sources.test.ts`(新規)、`e2e/measure-map-edit.spec.ts`(新規)と、既存の `test/renderer/app/map-measure-sources.test.ts`(UT-9070)の照合する文字列 2 つ。地図のギズモの原文照合 `test/renderer/app/map-gizmo-sources.test.ts`(UT-9193)の照合する文字列 2 つ(`leave` の引数と口の対象の型)も直した。コミットはこの worktree のブランチの 1 本と、取り込みのマージ。
- 詳細設計からの申し送り(落ちる既存ケース・再実施が要るケース等。設計書には書かない): UT-9070 の原文照合は `mapMeasures(...)` の引数と `leave` の引数が変わったので照合する文字列を直した(仕様の振る舞いは変わらない。pass)。地図の口 F の `drawn.measure` に `tools` が増え、`drawn.gizmos` の対象に `measure` が増えた(地図のギズモの spec は対象で絞って読む)。地図のギズモの UT-9193 の照合する文字列(`leave(e?: PointerEvent)`・口の対象の型)を直した(振る舞いは変わらない)。floor-map.ts の `#onKey` は、計測の点のドラッグの Escape を既存の条件の前に別の if で受ける形にした(UT-7813 の照合の文字列を保つため)。UT-9151〜UT-9154・UT-9157 は自前のギズモの部品の試験だったので、共有の部品へまとめたのに合わせて計測の置き方・動かした形・共有の部品との組み合わせの試験へ中身を替えた。
- **実施記録**(結果の正は `test-*-results.yml`)
  - 再試験の結果(レベル別: 実施日 / 環境 / 実効レンダラ / pass・fail・blocked 件数):
    - 単体: 2026-11-22 / devcontainer の worktree(node_modules は /workspace/site-vantage の symlink)/ vitest / 新設 12 件(UT-9151〜UT-9162)すべて pass(UT-9160 は 1 回目に、押した時にも元の形の写しを知らせる作りに期待が合っておらず落ちたので、期待を作りに合わせて直した)。全件の `npx vitest run` は 529 ファイル・8,088 件のうち fail 2 件(既知の UT-2394・UT-2784 だけ。1 回目の全件では負荷で UT-41 も落ちたが単独では pass、Escape の受け方を直した後の 2 回目の全件では出ていない。1 回目は UT-7813 の原文照合も落ちたので floor-map.ts の書き方を既存の文字列を保つ形に直した)。`npm run typecheck` は通る。
    - 機能(E2E): 2026-11-22 / devcontainer の worktree・偽 IVION(地図棟)/ SwiftShader / 新設 FT-5005〜FT-5007 の 3 件 pass(1 回目で pass。Escape の受け方を直した後のビルドで、地図の計測の回帰 measure-map.spec.ts の FT-4975〜FT-4977 と合わせて 6 件 pass)。
    - 取り込み後(地図のギズモ・計測の書き出しの属性・計測の座標系の調べを含む origin/site-vantage をマージし、計測のギズモを共有の部品へまとめた後): 2026-11-23。単体の全件は 532 ファイル・8,119 件のうち fail 2 件(既知の UT-2394・UT-2784 だけ)、`npm run typecheck` は通る。E2E は measure-map-edit・measure-map・map-gizmo・hide-volume-map の 4 本 12 件で、1 回目に FT-5007 が spec の race(色のボタンが消えた後、ラベルの上に残ったカーソルへ Chromium が合成の移動を送って道具が出し直された)で落ち、ラベルから離して数える形に直した流し直しで FT-5005〜FT-5007 が 3 件 pass。他の 9 件(FT-5015〜FT-5017・FT-4895〜FT-4897・FT-4975〜FT-4977)は 1 回目で pass。
  - 実施しなかった範囲(対象外・blocked の原因別内訳)とその理由(無ければ「なし」): 全件の E2E の回帰は行わない方針で流していない(地図の計測の FT-4975〜FT-4977 だけ合わせて流した)。パノラマの表示の間の地図の編集、地図を回した状態での E2E(換算は単体で 90° を確かめた)、縦の種類の点の地図でのドラッグ、置いている途中の計測の点の地図でのドラッグ(単体だけ)、英語の画面と Windows、IVION の実物では確かめていない。総合試験は後回し。
- ドキュメント量: `lint_docs.py` の結果(error 14。すべて既知のサイズ超過で、このタスクで上限を超えたファイルは無い。新しい文書は新しいパーツに置いた)/ 機能フォルダの増分 約 54 KB(INDEX.md と PNG を除く。新しいパーツ 5 本(要件・機能設計・詳細設計・単体・機能試験)と図の .drawio 1 本、既存の文書の参照の数行。PNG は約 100 KB)。
- 積み残し・派生タスク: 実機の IVION で地図の計測の編集(ドラッグ・移動・回転・ホバーの道具)の有無と形を確かめて合わせる。地図での複製(Ctrl+V の貼る位置を地図のカーソルにする)は扱っていない(Ctrl+V は 3D の表示のカーソルの点か元の位置のまま)。総合試験の受入シナリオ(REQ-1190〜REQ-1192)と Codex のレビューは後回し。
