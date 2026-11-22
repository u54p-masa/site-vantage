---
id: 20261115-site-vantage-measure-units
type: feature-modify
title: SiteVantage — 計測の単位系(メートル法 / ヤード・ポンド法)を選べるようにする
feature: site-vantage
target: site-vantage
status: done
created: 2026-11-15
issue: "2026-11-15 ユーザー依頼: main で行われた UI やロジックの改修・改善を site-vantage にも取り込む(特にプロジェクトエクスプローラ・スペースクリア・ビュープリセット・簡易物理)。計測は IVION がサポートしているものをすべてサポートし、操作は IVION とほぼ同じにする"
interactive: true
upstream_model:
flow: spec-first
---

# SiteVantage — 計測の単位系(メートル法 / ヤード・ポンド法)を選べるようにする(機能の修正・改造)

## 1. やりたいこと

方針(2026-11-15 ユーザー決定): 計測は **IVION がサポートするものをすべてサポートし、操作は IVION とほぼ同じにする**。IVION に無い site-vantage 独自の種類(角度・方位角・断面・3 点の円)は**残して IVION の種類の後ろに並べる**(キーは割り当てない)。パノラマ表示・2D マップでの計測、書き出し(CSV・DXF・PDF)、ヤード・ポンド法も範囲に入れる。IVION の文書に書かれていない細部(スナップ・直交の表示・水平/鉛直の射影・円の値)は、**設計の前に実機の IVION(mmview2 の試験環境)で操作して確かめる**。

- IVION は単位をアカウントの「言語と単位系」で決め、計測の道具の中では変えない。メートル法は m で小数 3 桁(11.2.0)。オフラインの site-vantage はアカウントの設定を引けないので、site-vantage の設定に単位系を置く。
- site-vantage の今: m・m²・° に固定で、桁だけ設定で選べる。ヤード・ポンド法の表記(ft・in・ft²)と桁は IVION で確かめてそろえる。書き出し([20261115-site-vantage-measure-export](../done/20261115-site-vantage-measure-export.md))の単位との関係も決める。

文書: 要件 REQ-80〜87、機能設計 §12、詳細設計 `measure-format`、試験仕様、i18n。

## 2. 影響する層(変更がある層だけチェックして更新する)

- [x] 要件が変わる → `requirements.md` + `test-system.md` を修正
- [x] 機能設計が変わる → `functional-design.md` + `test-functional.md` を修正
- [x] 詳細設計が変わる → `detailed-design.md` + `test-unit.md` を修正

## 3. フェーズ(上から順に。完了したら [x])

### 3a. `flow: spec-first`(実装前に試験仕様を直す)

- [x] 1. 影響層の設計を修正（要件・機能設計層は**壁打ちして決める**対話フェーズ）
- [x] 2. 人間が設計変更を承認(Codex の上流レビューは通さない)※要件・機能設計を変更した場合のみ
- [x] 3. 対になる試験仕様を修正
- [x] 4. 総合試験仕様レビュー(Codex・1 回)+ 指摘反映 ※**要件層を変更した場合のみ**(機能試験仕様はレビューしない)
- [x] 5. 実装 → 単体試験(詳細設計層を変えた場合)
- [x] 6. 【対話】実物レビュー: 動くものと設計書を並べて人間が確認 → 変更があれば該当層へ差し戻し(試験仕様も差分で追随)→ 確定
- [x] 7. 該当層の試験を再実施・デバッグ(修正した層の試験は必ず、影響範囲も確認)

## 4. 記録

- 試験仕様の順序(`flow`)と選んだ理由(該当しない場合は「対象外」): spec-first。中身が単位の換算と値の文字列(純関数)・書き出しの単位という計算が主で、UI は選択欄を 1 つ足すだけのため。
- 壁打ちで合意したこと(該当する場合): 2026-11-22 推奨で決定(ユーザー指示により確認を省略)。IVION の実物には触れず(kke の実環境に触れない方針)、mmview2 の実装・文書も調べたが、mmview2 は計測の値を自前で出さず(IVION の画面に任せる)、ヤード・ポンド法の表記の手本は無かった。そこで SiteVantage の既存の作り(桁の設定・`measure-format.ts`・書き出しの様式)を保つ方向で決めた。
  - 単位系はメートル法(m・m²)とヤード・ポンド法(ft・ft²)の 2 つ。ヤード・ポンド法は 10 進の ft(1 ft = 0.3048 m)で、インチ・フィートとインチの併記は持たない。角度は両方とも °。既定はメートル法。
  - 単位系は計測の節の桁の行の下の選択欄で選び、設定 `measureUnits` に桁と同じく保存する(IVION のアカウントの設定は引かない)。桁は単位系の単位の小数の桁として当てる。
  - 効かせる所: 一覧・詳細(座標も換える)・3D と地図のラベル・断面の図の目盛りとカーソルの値・桁の選択肢の文言。断面の帯の幅の入力は m のまま。
  - 書き出し: CSV の `value`・`unit`(`ft`・`ft2`)と DXF の文字、PDF の値・点の座標・副題の単位は単位系に従い、CSV の x・y・z と DXF の図形の座標は m のまま(他の書き出しと重ねたときにずれないため)。
  - 並行の measure-ivion-edit-ops に配慮し、`measure-controller.ts` は変えず、値の書式は `measure-format.ts` の純関数(`toLengthUnit`・`formatCoord`・`measureFormatOf` など)に寄せた。
- 更新したドキュメント(読むべき § の指定に使った INDEX.md の節も): INDEX.md で計測(要件 §3.12・§3.71・§3.72、機能設計 §12、詳細設計 §13)と設定(§3.3)を引いた。要件 `requirements/measure-units.md`(新規。§3.74 REQ-1180・REQ-1181、§5.74 AC-1790〜AC-1793、§6.74)、`requirements/s03-features.md` の REQ-84、`requirements/s05.md` の AC-169、`requirements/measure-ivion.md` の §6.71、`requirements.md` の目次と §7。機能設計 `functional-design/measure-units.md`(新規。§12.19)、`functional-design/measure.md` の §12.4・§12.8・§12.12・§12.14.2〜§12.14.4、`ui/measure.drawio`・`ui/measure.png`(単位系の選択欄と凡例 5)、`functional-design.md` の目次。詳細設計 `detailed-design/measure-units.md`(新規。§13.19)、`detailed-design/measure.md` のファイル表・§13.8、`detailed-design.md` の目次と設定の項目の表。単体試験仕様 `test-unit/measure-units.yml`(新規、UT-9091〜UT-9106)と `test-unit.yml` の meta.parts・実行の対象。機能試験仕様 `test-functional/measure-units.yml`(新規、FT-4985〜FT-4987)と `test-functional.yml` の meta.parts。README §2、INDEX.md の作り直し。節の番号は、並行の measure-ivion-edit-ops が §3.73・§12.18・§13.18 を使ったので §3.74・§12.19・§13.19 にした。
- **レビュー記録**(機能文書には書かない。規約 §6)
  - 総合試験仕様レビュー(Codex・要件層を変更した場合のみ): 後回し(SiteVantage の方針)。追随の要る ST: REQ-1180・REQ-1181 と AC-1790〜AC-1793 の総合試験は未定(受入シナリオの新設が要る)。REQ-84 と AC-169 の文言を改めたので、それらを引く ST(今は未定)も追随が要る。
  - 人間の指示による追加の Codex レビュー(無ければ「なし」): なし
- 実物レビュー: ユーザー指示により省略(「実物レビューはスキップして E2E の最後まで完了させて」)。確かめていない推奨の要点: ヤード・ポンド法を 10 進の ft にしたこと(IVION の実物の表記(フィート・インチか)とは未確認)、単位系の選択欄の置き場(桁の行の下)、書き出しの座標を m のままにしたこと、断面の帯の幅の入力を m のままにしたこと。確定日: 2026-11-22(省略として)。
- 主な実装(ファイル・コミット): `site-vantage/src/shared/measure.ts`(`MEASURE_UNITS`・`MeasureUnits`・`isMeasureUnits`・`MeasureFormat`)、`src/shared/bridge-api.ts`・`src/main/settings-store.ts`・`src/renderer/services/settings.service.ts`(設定 `measureUnits`)、`src/renderer/view/measure-format.ts`(換算・単位の記号・`formatCoord`・`measureFormatOf`、`mainValue`・`createLabelFormatter` が単位系を受ける)、`src/renderer/view/measure-export.ts`(`mainNumber`・`measureCsv` の単位、PDF の座標)、`src/renderer/services/measure-export.service.ts`(`MeasureFormat` と PDF の副題の単位)、`src/renderer/app.config.ts`、`src/renderer/app/viewport.ts`・`floor-map.ts`(ラベルの書式)、`src/renderer/app/measure-panel.ts`(選択欄・`digitStepText`・`detailRows`)、`src/renderer/app/measure-section-band.ts`(カーソル・目盛り・軸の見出し)、`src/renderer/i18n/{ja,en}.json`(`measure.units.*`、`measure.section.axisT`・`axisZ`・`measure.export.pdfSubtitle` の `{unit}`)。試験は `test/renderer/view/measure-units.test.ts`(新規)、`test/main/settings-store.test.ts`・`test/renderer/services/settings.service.test.ts`(UT-9102・UT-9103)、`e2e/measure-units.spec.ts`(新規)。コミットはこの worktree のブランチ。
- 詳細設計からの申し送り(落ちる既存ケース・再実施が要るケース等。設計書には書かない): 設定に `measureUnits` が増えたので、設定のキーの一覧や既定の全体を比べる既存の単体試験(UT-130・UT-131・`bridge-api.test.ts` の既定値・`instance.service.test.ts` の UT-288 c)の期待に足した(pass)。PDF の副題の文言に `{unit}` を足したので UT-8720 の期待に `unit: "m"` を足した(pass)。`measure-controller.ts` は変えていない。並行の measure-ivion-edit-ops の取り込みで、設定・一覧の並び(フォルダ)・表示の設定と単位系の変更がぶつかったので両方を残し、増えたカーソルの座標の表示を `formatCoord` で単位系に追随させた(名前は値でないので換えない。区間の長さは従来の `segment` で追随済み)。節の番号は §3.74・§12.19・§13.19 とした。
- **実施記録**(結果の正は `test-*-results.yml`)
  - 再試験の結果(レベル別: 実施日 / 環境 / 実効レンダラ / pass・fail・blocked 件数):
    - 単体: 2026-11-22 / devcontainer の worktree(node_modules は /workspace/site-vantage の symlink)/ vitest / 新設 16 件(UT-9091〜UT-9106)すべて pass(手計算の期待の誤り 3 つを直した 2 回目)。全件の `npx vitest run` は 526 ファイル・8,023 件のうち fail 2 件(既知の UT-2394・UT-2784 だけ)。`npm run typecheck` は通る。
    - 機能(E2E): 2026-11-22 / devcontainer の worktree・偽 IVION(計測の棟・地図棟)/ SwiftShader / 新設 FT-4985〜FT-4987 の 3 件 pass(1 回目で pass。PDF の副題を直した後にビルドし直してもう一度流して pass)。
    - origin/site-vantage(計測の編集の操作 measure-ivion-edit-ops)の取り込み後: 単体の全件は 527 ファイル・8,057 件のうち fail 2 件(既知の UT-2394・UT-2784 だけ)、`npm run typecheck` は通る。E2E は measure-units・measure-edit-ops・measure-map・measure-export の 4 本 18 件が pass。取り込みで増えたカーソルの座標の表示(`LabelFormatter.cursor`)を単位系へ追随させ、UT-9094 に足した。
  - 実施しなかった範囲(対象外・blocked の原因別内訳)とその理由(無ければ「なし」): 全件の E2E の回帰は行わない方針で流していない。PDF の単位(副題・表)と断面の図の目盛り・カーソルの値は単体試験だけで確かめた。英語の画面と Windows、IVION の実物では確かめていない。総合試験は後回し。
- ドキュメント量: `lint_docs.py` の結果(error 14。すべて既知のサイズ超過で、このタスクで上限を超えたファイルは無い。§3.74・§12.19・§13.19 は新しいパーツに置いた)/ 機能フォルダの増分 約 33 KB(INDEX.md と図を除く。新しいパーツ 5 本(要件・機能設計・詳細設計・単体・機能試験)約 30 KB と、既存の文書の参照の数行)。
- 積み残し・派生タスク: 実機の IVION(mmview2 の試験環境)で、ヤード・ポンド法の表記(10 進の ft か、フィート・インチか)と桁、書き出しの単位を確かめて合わせる。総合試験の受入シナリオ(REQ-1180・REQ-1181)と Codex のレビューは後回し。
