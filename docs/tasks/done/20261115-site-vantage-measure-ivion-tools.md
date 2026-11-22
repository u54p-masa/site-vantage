---
id: 20261115-site-vantage-measure-ivion-tools
type: feature-modify
title: SiteVantage — 計測の種類とキー操作を IVION にそろえる(2 点の距離・ポリライン・直交・点・多角形・水平/鉛直の距離・多角形・矩形・円、キー 1〜6・Shift/Alt、Esc・Backspace)
feature: site-vantage
target: site-vantage
status: done
created: 2026-11-15
issue: "2026-11-15 ユーザー依頼: main で行われた UI やロジックの改修・改善を site-vantage にも取り込む(特にプロジェクトエクスプローラ・スペースクリア・ビュープリセット・簡易物理)。計測は IVION がサポートしているものをすべてサポートし、操作は IVION とほぼ同じにする"
interactive: true
upstream_model:
flow: impl-first
---

# SiteVantage — 計測の種類とキー操作を IVION にそろえる(2 点の距離・ポリライン・直交・点・多角形・水平/鉛直の距離・多角形・矩形・円、キー 1〜6・Shift/Alt、Esc・Backspace)(機能の修正・改造)

## 1. やりたいこと

方針(2026-11-15 ユーザー決定): 計測は **IVION がサポートするものをすべてサポートし、操作は IVION とほぼ同じにする**。IVION に無い site-vantage 独自の種類(角度・方位角・断面・3 点の円)は**残して IVION の種類の後ろに並べる**(キーは割り当てない)。パノラマ表示・2D マップでの計測、書き出し(CSV・DXF・PDF)、ヤード・ポンド法も範囲に入れる。IVION の文書に書かれていない細部(スナップ・直交の表示・水平/鉛直の射影・円の値)は、**設計の前に実機の IVION(mmview2 の試験環境)で操作して確かめる**。

IVION の計測の種類は 13(mmview2 の `ng-apps/projects/mmview2/src/app/measurement/measurement-data.ts` の `MEASUREMENT_TYPE_LABEL_KEYS`): 自由の DISTANCE_FREE / ORTHOGONAL_DISTANCE / POLYLINE_FREE / POINT_FREE / AREA_FREE、水平・鉛直のそれぞれ DISTANCE / AREA / RECTANGLE / CIRCLE。操作の出典は https://knowledge.navvis.com/docs/measurements(2026-10-22 更新)。

site-vantage の今(`docs/features/site-vantage/requirements/s03-features.md` REQ-80〜87、機能設計 `measure.md` §12、`src/renderer/view/measure-*.ts`・`services/measure.service.ts`・`app/measure-panel.ts`): 点・距離(2〜200 点 = IVION のポリライン)・高さ(直交に近い)・角度・面積・3 点の円・方位角・断面の 8 種。

やること:
- 距離を「2 回目のクリックで終わる 2 点の距離」と「Enter で終わるポリライン」に分ける。「高さ」を直交(IVION の名前と表示)にそろえる。多角形は始点のクリックか Return で閉じる。
- 水平・鉛直の距離・多角形・矩形・円を足す。平面を決める点を置いた後、カーソルを平面へ投影した点を使い、青の点線で示す(水平の多角形は 1 点、鉛直は 2 点、矩形・円は 2 点)。矩形は 2 点を置くと平行な 2 本の線が出る。射影の仕方・円の値は実機の IVION で確かめる。
- キー: 1 距離(押すたびに水平・鉛直へ巡回)、2 多角形、3 矩形、4 直交、5 点、6 ポリライン、Shift+1〜4 水平、Alt+1〜4 鉛直の距離・多角形・矩形・円。Backspace で最後の点を消す。Esc は 1 回で取りやめて道具も外す(今は段階的)。
- 独自の角度・方位角・断面・3 点の円は IVION の種類の後ろに残す(キーは割り当てない)。種類のボタンの並びと i18n を直す。保存済みの計測の種類の読み替え(距離 → ポリライン、高さ → 直交)を決める。

文書: REQ-80〜87、機能設計 §12、詳細設計 `measure.md`、試験仕様、i18n(`site-vantage/src/renderer/i18n/` の ja・en)。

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

- 試験仕様の順序(`flow`)と選んだ理由(該当しない場合は「対象外」): impl-first。論点がキーの割り当て・Escape・多角形の閉じ方・寄せる面の示し方という操作(UI)で、動くもので確かめてから機能試験仕様を固めたいため。
- 壁打ちで合意したこと(該当する場合): 2026-11-22 推奨で決定(ユーザー指示により確認を省略)。実機の IVION(mmview2 の試験環境)では確かめていない(kke の実環境に触れない方針。リポジトリの `@navvis/ivion` の型は計測の種類と操作を持たず、mmview2 の `measurement-data.ts`・`ivion/measurement.service.ts` と共有計測の文書から決めた)。
  - 種類は IVION の 13 種(キーは mmview2 の i18n のキー `distanceFree` などと同じ)と、その後ろに角度・方位角・断面・3 点の円(キー `circle` は前の版の円のまま)。名前は mmview2 の `sharedMeasurement.type` の日本語と同じ(距離(自由)・多角形(横)・長方形(縦)・円形(横)・直交・ポイント・ポリラインなど。点は「ポイント」になる)。
  - 終え方: 距離の 3 種は 2 点目で終わる。ポリラインはダブルクリックか Enter、多角形は始点の印(8 px)のクリック・ダブルクリック・Enter。長方形は 3 点(2 点で 1 辺、3 点目で向かいの辺)、円形は中心と円周の 1 点の 2 点。
  - 寄せ方: 横は 1 点目の高さの水平面、距離(縦)は 1 点目を通る鉛直の線、縦の多角形・長方形・円形は 1・2 点目を通る鉛直の面(2 点目は寄せず、水平に 0.001 m 以上離れたときだけ置く)。寄せる間は拾った点から寄せた点への青の点線、黄の輪は寄せた点。点のドラッグも作った時の面の上で動かす。
  - 直交は前の版の高さの形(鉛直の辺・水平の辺・斜めの破線)のまま、主な値を斜めの距離にし、3 本の辺の中点に高さ・水平・斜めのラベルを出す。
  - キー: 1・2・3 は押すたびに組の中を巡る(1: 距離 自由→横→縦、2: 多角形 自由→横→縦、3: 長方形 横→縦)、4 直交、5 ポイント、6 ポリライン、Shift/Alt + 1〜4 で横/縦の距離・多角形・長方形・円形。選んでいる種類のキーでは外さない。テンキーも受ける。入力欄・選択欄・スライダ・ダイアログ・体積の計測の間・押したままのくり返しは受けない。右パネルの計測の区画を開いていなくても受ける(区画は開かない)。
  - Escape は置いている途中でも 1 回で計測をやめて道具も外す。点のドラッグ中の Escape は押した時の点へ戻すだけ。パノラマの表示の Escape の順(§12.15.2)も「計測(やめて外す) > 点群の表示へ戻る」になり、FT-4906 を 3 回から 2 回に改めた。
  - 前の版の計測は読むときに距離 → ポリライン、高さ → 直交、面積 → 多角形(自由)へ読み替える(名前は前の版の既定の名前のまま)。書き出しの CSV の kind と DXF の画層の名前も新しいキーになる(`SV_POLYLINE`・`SV_AREA_FREE` など)。
  - 種類のボタンは IVION の 13 種の行と独自の 4 種の行に分け、節の幅で折り返す。ツールチップに「距離(自由)(1)」の形でキーを添える。
- 更新したドキュメント(読むべき § の指定に使った INDEX.md の節も): INDEX.md で計測(要件 §3.12・§5、機能設計 §12、詳細設計 §13)を引いた。要件 `requirements/measure-ivion.md`(新規。§3.71 REQ-1155〜REQ-1157・§5.71 AC-1740〜AC-1746・§6.71)、`requirements/s03-features.md` の REQ-80・REQ-83、`requirements/s05.md` の AC-160・AC-166、`requirements/pano-map.md` の AC-1711、`requirements.md` の目次・§2・§7。機能設計 `functional-design/measure.md` の §12 冒頭・§12.4・§12.5・§12.7・§12.8・§12.12・§12.13・§12.14.2・§12.14.3・§12.15.2・§12.16(新設)と `ui/measure.drawio`・`ui/measure.png`(種類のボタンを 2 行に)・`ui/measure-kinds.drawio`・`ui/measure-kinds.png`(新規)。詳細設計 `detailed-design/measure.md` の §13.1・§13.2・§13.6・§13.9.1・§13.12・§13.14.1・§13.14.2・§13.14.3・§13.14.7 と `detailed-design/measure-2.md`(新規。§13.16)、`detailed-design.md` の目次。単体試験仕様 `test-unit/measure-ivion.yml`(新規、UT-8941〜UT-8963)と `measure-tool.yml` の UT-1131・`measure-data.yml` の UT-1150・`measure.yml` の UT-1123・`measure-export.yml` の UT-8713〜UT-8715・UT-8720、`test-unit.yml` の meta.parts・実行の対象。機能試験仕様 `test-functional/measure-ivion-tools.yml`(新規、FT-4935〜FT-4940)と `measure-pano.yml` の FT-4905〜FT-4907・`measure-export.yml` の手順 MX・FT-4855・FT-4856・`project-explorer.yml` の FT-4501 の手順、`test-functional.yml` の meta.parts。README §2、INDEX.md の作り直し。
- **レビュー記録**(機能文書には書かない。規約 §6)
  - 総合試験仕様レビュー(Codex・要件層を変更した場合のみ): 後回し(SiteVantage の方針)。追随の要る ST: REQ-1155〜REQ-1157 と AC-1740〜AC-1746 の総合試験は未定(受入シナリオの新設が要る)。REQ-80・REQ-83 と AC-160・AC-166・AC-1711 の文言を改めたので、それらを引く ST(今は未定)も追随が要る。
  - 人間の指示による追加の Codex レビュー(無ければ「なし」): なし
- 実物レビュー: ユーザー指示により省略(「実物レビューはスキップして E2E の最後まで完了させて」)。確かめていない推奨の要点: 上の「壁打ちで合意したこと」の寄せ方・円形と長方形の決め方・直交のラベル・キーの巡り方と押し直しで外さないこと・Escape の 1 回・種類の名前(点 → ポイント)、ボタンの 2 行の見た目と線画の絵。IVION の実物の操作との一致は未確認。確定日: 2026-11-22(省略として)。
- 主な実装(ファイル・コミット): `site-vantage/src/shared/measure.ts`(17 種・`IVION_MEASURE_KINDS`・`shapeOf`・`planeOf`・`parseMeasureKind` と前の版の読み替え)、`src/renderer/view/measure-plane.ts`(新規。`constrainPoint`・`rectCorners`・`discAxes`)、`measure-tool.ts`(Escape の 1 回・始点のクリック・寄せた点・`shortcutKind`・`KIND_SHORTCUTS`)、`measure-controller.ts`(候補の寄せと `guide`・`onFirst`)、`measure-math.ts`(形の組の値・長方形・円形・円の面積と円周)、`measure-draw.ts`(新しい形・仮の線・青の点線)、`measure-format.ts`・`measure-export.ts`(主な値・画層の名前と図形)、`app/measure-panel.ts`(2 行のボタン・絵・ツールチップ・詳細の行)、`services/measure.service.ts`(`selectTool`)、`app/viewport.ts`(`measureShortcut`)、`styles.scss`(`.m-line.guide`)、`i18n/{ja,en}.json`、`app/right-toolbar-layout.ts`(絵の参照)。試験は `test/renderer/view/measure-ivion-tools.test.ts`・`test/renderer/app/measure-shortcut-sources.test.ts`(新規)と既存の計測の試験の種類のキーの置き換え、`e2e/measure-ivion-tools.spec.ts`(新規)と `measure.spec.ts`・`measure-export.spec.ts`・`measure-pano.spec.ts`・`project-explorer.spec.ts` の種類のキーと Escape。コミットはこの worktree のブランチの 1 本。
- 詳細設計からの申し送り(落ちる既存ケース・再実施が要るケース等。設計書には書かない): 種類のキー `distance`・`height`・`area` を消したので、それを使う既存の単体試験(計測の各試験・`site-view-controller.test.ts`・`test-probe.test.ts`・`cloud-navigator.test.ts`・`ipc.test.ts`・`right-toolbar-layout.test.ts`)は `polyline`・`orthogonal`・`areaFree` へ置き換えた(期待が変わったのは UT-1131 の Escape、UT-1123 の直交のラベル、UT-8713〜UT-8715・UT-8720 の書き出しの種類のキーと画層)。E2E の spec で `measure-kind-distance`・`height`・`area` を押すものは置き換えた。後続の measure-on-2d-map・measure-units・measure-ivion-edit-ops は種類が 17 になり値が形の組で分かれていることを前提にする。
- **実施記録**(結果の正は `test-*-results.yml`)
  - 再試験の結果(レベル別: 実施日 / 環境 / 実効レンダラ / pass・fail・blocked 件数):
    - 単体: 2026-11-22 / devcontainer の worktree(node_modules は /workspace/site-vantage の symlink)/ vitest / 新設 23 件(UT-8941〜UT-8963)と期待を改めた 7 件(UT-1123・UT-1131・UT-1150・UT-8713〜UT-8715・UT-8720)が pass。全件の `npx vitest run` は 1 回目 fail 7 件(既知の 4 件、`ipc.test.ts` の UT-1162・UT-1164 が前の版のキー distance を put して polyline で読み返す食い違い(試験を polyline へ直した)、負荷で時間切れの UT-18(単独では pass))、直した後の 2 回目は 520 ファイル・7,943 件のうち fail 4 件(既知の UT-2394・UT-2784・UT-6864・UT-7486 だけ)。`npm run typecheck` は通る。
    - 機能(E2E): 2026-11-22 / devcontainer・偽 IVION(計測の棟・地図棟の半分の点群)/ SwiftShader / 新設 FT-4935〜FT-4940 の 6 件と、spec を改めた FT-4855〜FT-4858・FT-4905〜FT-4908 の 8 件、計 14 件 pass(新設 6 件は最後の作り直しの後にもう一度流して pass)。見本 `measure.spec.ts` と `project-explorer.spec.ts` の「作る・取り込み先・開く」も pass。
  - 実施しなかった範囲(対象外・blocked の原因別内訳)とその理由(無ければ「なし」): 全件の E2E の回帰は行わない方針で流していない。同じ回の `project-explorer.spec.ts` の FT-4505(スペースクリアの立体を見る視点の判定 HW の soft な期待)は fail したが、計測に触れないケースでこのタスクの変更と関わらないため、結果ファイルは書き換えていない(別に確かめる)。英語の画面と Windows、IVION の実物では確かめていない。総合試験は後回し。
- ドキュメント量: `lint_docs.py` の結果(error 14。すべて既知のサイズ超過で、このタスクで上限を超えたファイルは無い。`requirements/s03-features.md` は 49.8 KB、`detailed-design/measure.md` は 48.0 KB で、増えた分は新しいパーツ `requirements/measure-ivion.md`・`detailed-design/measure-2.md` に置いた)/ 機能フォルダの増分 約 45 KB(INDEX.md と図を除く。機能設計 §12.16 と §12.5 の表、詳細設計 §13.16、要件 REQ 3・AC 7、単体・機能試験のパーツ 2 本)。
- 積み残し・派生タスク: 実機の IVION で、寄せ方・円形と長方形の決め方・直交の表示・キーの巡り方・Escape・ボタンの並びを確かめて合わせる。種類の絵(線画)の見直し。2D フロアマップでの計測(measure-on-2d-map)、ヤード・ポンド法(measure-units)、移動・回転・複製・色・設定・拡大鏡の残り(measure-ivion-edit-ops)は各タスクへ。総合試験の受入シナリオ(REQ-1155〜REQ-1157)と Codex のレビューは後回し。
