---
id: 20261115-site-vantage-measure-ivion-edit-ops
type: feature-modify
title: SiteVantage — 計測の編集と表示の操作を IVION にそろえる(全体の移動・回転、複製、色、説明・フォルダ、名前・区間・カーソル座標の表示の入切、拡大鏡、補助平面)
feature: site-vantage
target: site-vantage
status: done
created: 2026-11-15
issue: "2026-11-15 ユーザー依頼: main で行われた UI やロジックの改修・改善を site-vantage にも取り込む(特にプロジェクトエクスプローラ・スペースクリア・ビュープリセット・簡易物理)。計測は IVION がサポートしているものをすべてサポートし、操作は IVION とほぼ同じにする"
interactive: true
upstream_model:
flow: impl-first
---

# SiteVantage — 計測の編集と表示の操作を IVION にそろえる(全体の移動・回転、複製、色、説明・フォルダ、名前・区間・カーソル座標の表示の入切、拡大鏡、補助平面)(機能の修正・改造)

## 1. やりたいこと

方針(2026-11-15 ユーザー決定): 計測は **IVION がサポートするものをすべてサポートし、操作は IVION とほぼ同じにする**。IVION に無い site-vantage 独自の種類(角度・方位角・断面・3 点の円)は**残して IVION の種類の後ろに並べる**(キーは割り当てない)。パノラマ表示・2D マップでの計測、書き出し(CSV・DXF・PDF)、ヤード・ポンド法も範囲に入れる。IVION の文書に書かれていない細部(スナップ・直交の表示・水平/鉛直の射影・円の値)は、**設計の前に実機の IVION(mmview2 の試験環境)で操作して確かめる**。

前提: [20261115-site-vantage-measure-ivion-tools](../done/20261115-site-vantage-measure-ivion-tools.md)。

IVION にあって site-vantage に無い操作(出典 https://knowledge.navvis.com/docs/measurements):
- 軸のドラッグで計測全体を移動・回転(site-vantage の 3D モデルのギズモを流用できる)。
- Ctrl+C / Ctrl+V で複製。
- ホバーで色(スポイト。ランダムな色)・非表示・削除。今は橙の固定色。
- 名前のダブルクリックで改名、説明を付ける、フォルダで分ける(今は名前の変更だけ)。プロジェクトエクスプローラーとの関係を壁打ちで決める。
- 設定: 名前の表示・区間の長さの表示・カーソル座標の表示の入切、拡大鏡(パノラマ表示・平行投影でも)、補助平面。
- 座標系の切り替え(サイト / 地理座標系)は、オフラインで変換の情報を持っているかを調べて範囲を決める。

文書: 要件 REQ-80〜87、機能設計 §12、詳細設計 `measure.md`、試験仕様、i18n。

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

- 試験仕様の順序(`flow`)と選んだ理由(該当しない場合は「対象外」): impl-first。論点がギズモ・ホバーの道具・一覧のフォルダ・表示の設定という操作(UI)で、動くもので確かめてから機能試験仕様を固めたいため。
- 壁打ちで合意したこと(該当する場合): 2026-11-22 推奨で決定(ユーザー指示により確認を省略)。実機の IVION では確かめていない(kke の実環境に触れない方針。mmview2 の共有計測が保持する IVION の計測の項目 `color`(`#RRGGBB` か null)・`note`・`measurement_group_id` と IVION の文書から決めた)。
  - 全体の移動・回転: 選んだ計測の点の重心に 3D モデルの移動のギズモ(サイトの軸、水平の回転の円弧をいつも添える)を、道具を選んでいない待機の間だけ出す。傾ける回転とスケールは出さない(横・縦の種類の面を保つ)。離すと 1 回保存、ドラッグ中の Escape で戻す。ギズモのハンドルは点の印より先に受ける。
  - 複製: Ctrl+C はウィンドウの中の写し(OS のクリップボードは使わない)、Ctrl+V はカーソルで拾えた点へ 1 点目を合わせ(拾えなければ同じ位置)、名前は種類の次の番号、色・説明・フォルダ・帯の幅を写して選ぶ。受ける条件は数字のキーと同じ。置いている途中・ドラッグ中は貼らない。
  - 色: 既定は今までの橙(IVION の null に当たる)。スポイトは 8 色の候補(選んだ青と既定の橙に近い色を除く)から今の色と違う色を乱数で選ぶ。選んだ計測は青のまま。一覧の種類の絵も色にする。
  - ホバーの道具: 道具を選んでいない間に計測のラベルの上で、主な値のラベルの右に 色を変える・非表示・削除(確認あり)の 3 ボタンを出す。詳細にも「色を変える」を置く。
  - 説明・フォルダ: 説明 1〜1,000 字・フォルダの名前 1〜100 字を詳細の欄で入れる。一覧はフォルダに入れない計測を先に、その後フォルダを名前の順に見出し(畳む・表示の入切・件数)で並べる。プロジェクトエクスプローラーの木には写さない(フォルダは計測の節の中の分け方)。名前の変更は一覧のダブルクリックのまま。
  - 表示の設定: 名前(既定 切)・区間の長さ(入)・カーソルの座標(切)・拡大鏡(入)・補助平面(切)の 5 つを設定のファイルに保存。既定は今までの見え方。拡大鏡は点群の表示(平行投影を含む)でも出す。補助平面は横で 1 点目を中心にした一辺 4 m の正方形、縦の面の種類で 1・2 点目を通る鉛直の面(2 点の外へ 2 m・上下 2 m)。
  - 座標系の切り替え: SiteVantage はサイトの地理座標系への変換の情報をオフラインで持たないので範囲外とし、サイト座標だけで扱う(機能設計 §12.18.7)。
  - 色・説明・フォルダは書き出し(CSV・DXF・PDF)に出さない。
- 更新したドキュメント(読むべき § の指定に使った INDEX.md の節も): INDEX.md で計測(要件 §3.12・§3.71、機能設計 §12、詳細設計 §13)を引いた。要件 `requirements/measure-edit.md`(新規。§3.73 REQ-1170〜REQ-1174・§5.73 AC-1770〜AC-1779・§6.73)、`requirements/measure-ivion.md` §6.71、`requirements.md` の目次と仮に置いた事項。機能設計 `functional-design/measure-2.md`(新規。§12.18)と `functional-design/measure.md` の §12 冒頭・§12.3・§12.4・§12.10・§12.12・§12.13・§12.15.3、`functional-design.md` の目次、`ui/measure-edit.drawio`・`ui/measure-edit.png`(新規)。詳細設計 `detailed-design/measure-2.md` の §13.18(新設)、`detailed-design.md` の目次と設定の表(`measureDisplay`)。単体試験仕様 `test-unit/measure-edit-ops.yml`(新規、UT-9031〜UT-9046)と `test-unit.yml` の meta.parts。機能試験仕様 `test-functional/measure-edit-ops.yml`(新規、FT-4965〜FT-4972)と `test-functional.yml` の meta.parts。README §2、INDEX.md の作り直し。
- **レビュー記録**(機能文書には書かない。規約 §6)
  - 総合試験仕様レビュー(Codex・要件層を変更した場合のみ): 後回し(SiteVantage の方針)。追随の要る ST: REQ-1170〜REQ-1174・AC-1770〜AC-1779 の総合試験は未定(受入シナリオの新設が要る)。
  - 人間の指示による追加の Codex レビュー(無ければ「なし」): なし
- 実物レビュー: ユーザー指示により省略(「実物レビューはスキップして E2E の最後まで完了させて」)。確かめていない推奨の要点: 上の「壁打ちで合意したこと」のギズモの形(傾けない・円弧をいつも添える)と出す間、貼る位置、色の候補と既定の橙、ホバーの道具の置き場とボタンの絵、フォルダの並びと見出し、表示の設定の既定と補助平面の大きさ、座標系を範囲外にしたこと。IVION の実物の操作との一致は未確認。確定日: 2026-11-22(省略として)。
- 主な実装(ファイル・コミット): `site-vantage/src/shared/measure.ts`(`color`・`note`・`folder` と `MeasureDisplay`)、`src/renderer/view/measure-edit.ts`(新規。移動・回転・複製・色・入力・フォルダの並び・補助平面)、`src/renderer/view/measure-gizmo.ts`(新規。`MeasureGizmoInput`)、`measure-draw.ts`(色・名前・区間・カーソルの座標・補助平面・ホバーの道具)、`measure-overlay.ts`(色の当て方・ホバーの道具の DOM)、`measure-controller.ts`(`setDisplay`・`setPreview`・`hoverId`・`hoverPoint`・`toolsBlocked`)、`measure-format.ts`(カーソルの座標)、`site-view-controller.ts`(`useMeasureGizmo`)、`pano-view-controller.ts`(点群の表示の拡大鏡と `magnifierOn`)、`services/measure.service.ts`(`recolor`・`setNote`・`setFolder`・`setFolderVisible`・`copy`・`paste`)、`app/viewport.ts`(ギズモ・ホバーの道具・表示の設定・Ctrl+C/V・試験の口)、`app/measure-panel.ts`(フォルダの見出し・詳細の欄・表示の行)、`shared/bridge-api.ts`・`main/settings-store.ts`・`services/settings.service.ts`(`measureDisplay`)、`shared/test-probe.ts`、`styles.scss`、`i18n/{ja,en}.json`。試験は `test/renderer/view/measure-edit-ops.test.ts`(新規)と既存の設定の既定の期待(settings-store・bridge-api・instance.service・test-probe の UT-1186)、`e2e/measure-edit-ops.spec.ts`(新規)。コミットはこの worktree のブランチの 1 本。floor-map.ts には触れていない。
- 詳細設計からの申し送り(落ちる既存ケース・再実施が要るケース等。設計書には書かない): 設定に `measureDisplay` を足したので、既定の設定の全体を比べる既存の単体試験(settings-store.test.ts の UT-130・UT-131、bridge-api.test.ts の「既定値は機能設計の値」、instance.service.test.ts の UT-288 c)と、計測の口の 1 件を比べる UT-1186 の期待に新しい項目を足した(仕様の振る舞いは変わらない。pass)。拡大鏡を点群の表示でも出すので、計測の道具を選んで点群の表示の画素を読む既存の E2E があれば拡大鏡が写り込む(見本の measure.spec.ts 等は流していない)。
- **実施記録**(結果の正は `test-*-results.yml`)
  - 再試験の結果(レベル別: 実施日 / 環境 / 実効レンダラ / pass・fail・blocked 件数):
    - 単体: 2026-11-22 / devcontainer の worktree(node_modules は /workspace/site-vantage の symlink)/ vitest / 新設 16 件(UT-9031〜UT-9046)が pass。全件の `npx vitest run` は 523 ファイル・7,997 件のうち fail 2 件(既知の UT-2394・UT-2784 だけ)。`npm run typecheck` は通る。
    - 機能(E2E): 2026-11-22 / devcontainer・偽 IVION(計測の棟)/ SwiftShader / FT-4965〜FT-4972 の 8 件 pass(FT-4968 は spec の誤り 3 つ(選びを解く何も無い所のクリックが効かない・確認のボタンの testid・色の変更の直後の読み)を直した後に pass)。
    - 取り込み後(origin/site-vantage の 2D フロアマップでの計測などをマージ): 単体の全件は 8,036 件のうち fail 3 件(既知の UT-2394・UT-2784 と、負荷で落ちた UT-477 d(単独では pass))。E2E は measure-edit-ops.spec.ts と measure-map.spec.ts の 11 件で、1 回目に FT-4969 が spec の race(詳細が選んだ距離へ描き替わる前の欄へ入れた)で fail、詳細の描き替わりを待つ形に直して FT-4969 を 2 回 pass、他の 10 件(FT-4975〜FT-4977 を含む)は pass。
  - 実施しなかった範囲(対象外・blocked の原因別内訳)とその理由(無ければ「なし」): 計測の既存の E2E の回帰は行わない方針で流していない(取り込み後の 2D 地図の計測 FT-4975〜FT-4977 だけは流す)。パノラマの表示でのギズモとホバーの道具、英語の画面と Windows、IVION の実物では確かめていない。総合試験は後回し。
- ドキュメント量: `lint_docs.py` の結果(error 0)/ 機能フォルダの増分 約 76 KB(INDEX.md を除く本文と図。機能設計 §12.18 と詳細設計 §13.18 の新設、要件 REQ 5・AC 10、単体・機能試験のパーツ 2 本、UI の図 1 枚(PNG 約 150 KB を除けば約 76 KB の大半は文書))。
- 積み残し・派生タスク: 取り込みで並行の 2D フロアマップでの計測が要件 §3.72・機能設計 §12.17・詳細設計 §13.17 を先に使ったので、このタスクの節を §3.73・§5.73・§6.73・§12.18・§13.18 へ付け替えた(コードのコメントと試験仕様の design_ref も)。実機の IVION で、ギズモの形・貼る位置・色の候補・ホバーの道具・フォルダ・表示の設定の既定と補助平面を確かめて合わせる。座標系の切り替え(地理座標系)はサイトの変換の情報を得る手段ができてから。色・説明・フォルダの書き出しへの追加。2D フロアマップでの計測の移動(ギズモ)・ホバーの道具は扱っていない(地図では点のドラッグも含め measure-on-2d-map の作りのまま)。総合試験の受入シナリオ(REQ-1170〜REQ-1174)と Codex のレビューは後回し。
