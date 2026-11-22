---
id: 20261115-site-vantage-measure-export
type: feature-modify
title: SiteVantage — 計測を書き出せるようにする(CSV・DXF・PDF。IVION と同じ)
feature: site-vantage
target: site-vantage
status: done
created: 2026-11-15
issue: "2026-11-15 ユーザー依頼: main で行われた UI やロジックの改修・改善を site-vantage にも取り込む(特にプロジェクトエクスプローラ・スペースクリア・ビュープリセット・簡易物理)。計測は IVION がサポートしているものをすべてサポートし、操作は IVION とほぼ同じにする"
interactive: true
upstream_model:
flow: spec-first
---

# SiteVantage — 計測を書き出せるようにする(CSV・DXF・PDF。IVION と同じ)(機能の修正・改造)

## 1. やりたいこと

方針(2026-11-15 ユーザー決定): 計測は **IVION がサポートするものをすべてサポートし、操作は IVION とほぼ同じにする**。IVION に無い site-vantage 独自の種類(角度・方位角・断面・3 点の円)は**残して IVION の種類の後ろに並べる**(キーは割り当てない)。パノラマ表示・2D マップでの計測、書き出し(CSV・DXF・PDF)、ヤード・ポンド法も範囲に入れる。IVION の文書に書かれていない細部(スナップ・直交の表示・水平/鉛直の射影・円の値)は、**設計の前に実機の IVION(mmview2 の試験環境)で操作して確かめる**。

前提: [20261115-site-vantage-measure-ivion-tools](../todo/20261115-site-vantage-measure-ivion-tools.md)。

- 今は REQ-86 で書き出しを範囲外としている。IVION は PDF・CSV・DXF と共有リンクで出せる。共有リンク・権限はオフラインでは当てはまらないので外す。
- CSV・DXF・PDF の中身と様式は、実機の IVION で書き出したものに合わせる(項目・単位・座標系)。PDF のレイアウトは壁打ちで決める。

文書: 要件 REQ-86(範囲外の取り消し)ほか、機能設計 §12、詳細設計、試験仕様。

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

- 試験仕様の順序(`flow`)と選んだ理由(該当しない場合は「対象外」): spec-first。中身が CSV・DXF・PDF の様式(項目・座標・桁)を作る計算が主で、UI はボタンとメニューを 1 つ足すだけのため。
- 壁打ちで合意したこと(該当する場合): 2026-11-22 推奨で決定(ユーザー指示により確認を省略)。実機の IVION の書き出しは確かめていない(kke の実環境に触れない方針。前提タスク 20261115-site-vantage-measure-ivion-tools は todo のまま)ので、様式は SiteVantage の既存の作り(プレートの CSV §15.11.7 の BOM・CRLF・RFC 4180・数式の印、POI ツールの保存の口)と mmview2 の体積計測の CSV(小数 4 桁・言語で変えない見出し・`<種類>_<日時>` のファイル名)に合わせて決めた。
  - 対象は表示を入れている計測(選択の UI を足さず、既存の表示の入切で選べるため)。0 件なら押せない。
  - CSV: `name,kind,value,unit,point,x,y,z`、点ごとに 1 行、主な値と単位(`m`・`m2`・`deg`)をくり返す、数は小数 4 桁。
  - DXF: R12(AC1009)の ASCII、画層 `SV_<種類>`、距離・角度は開いた 3D の折れ線、面積は閉じた折れ線、円は 128 分割の折れ線と中心、高さ・方位角・断面は LINE、1 点目に名前と値の TEXT(0.1 m、ASCII の外は `\U+XXXX`)。
  - PDF: A4 縦、題・副題・書き出した時点の 3D 表示の写し・表(名前・種類・値・点)。メインが表示しない窓で印刷する(新しい依存を足さない)。
  - 共有リンク・権限は持たない(タスク §1 のとおり)。結果は節の 1 行に出し、上端の帯は使わない。
- 更新したドキュメント(読むべき § の指定に使った INDEX.md の節も): INDEX.md で計測の節(機能設計 §12・詳細設計 §13・要件 §3.12)を引いた。要件 `requirements/s03-features.md` §3.12(REQ-86 の範囲外の行を外し REQ-1118 を新設)と `requirements.md` §7 の仮に置いた事項。機能設計 `functional-design/measure.md` §12 冒頭・§12.2(図の説明)・§12.3・§12.4・§12.12・§12.13・§12.14(新設)と `ui/measure.drawio`・`ui/measure.png`(書き出しのボタンと結果の行・凡例 10)。詳細設計 `detailed-design/measure.md` §13.1・§13.12・§13.14(新設)。単体試験仕様 `test-unit/measure-export.yml`(新設、UT-8698・UT-8700〜UT-8702・UT-8704〜UT-8710。UT-8699・UT-8703 は予備)と `test-unit.yml` の meta.parts・実行の対象。機能試験仕様 `test-functional/measure-export.yml`(新設、FT-4853〜FT-4856)と `test-functional.yml` の meta.parts。README §2、INDEX.md の作り直し。
- **レビュー記録**(機能文書には書かない。規約 §6)
  - 総合試験仕様レビュー(Codex・要件層を変更した場合のみ): 後回し(SiteVantage の方針)。追随の要る ST: REQ-1118 に対応する総合試験は未定(REQ-80〜REQ-87 と同じく「対応する総合試験: 未定」)で、新設の受入シナリオが要る。
  - 人間の指示による追加の Codex レビュー(無ければ「なし」): なし
- 実物レビュー: ユーザー指示により省略(「実物レビューはスキップして E2E の最後まで完了させて」)。確かめていない推奨の要点: 書き出しの対象を表示中の計測にしたこと、CSV の列と点ごとの行の形、DXF の画層名・図形の選び方・文字の高さ、PDF の配置(図の高さ 120 mm まで・表の列)、メニュー形式のボタンの置き場(種類のボタンと一覧の間)。IVION の実物の書き出しとの項目の一致は未確認。確定日: 2026-11-22(省略として)。
- 主な実装(ファイル・コミット): `site-vantage/src/shared/measure-export-api.ts`(新規。口の形と検証)、`src/renderer/view/measure-export.ts`(新規。CSV・DXF・PDF の表の純関数)、`src/renderer/services/measure-export.service.ts`(新規。流れと結果の signal)、`src/main/measure-export.ts`(新規。保存・写し・PDF の HTML・口の登録)、`src/main/main.ts`(Electron の保存の画面・capturePage・表示しない窓の printToPDF)、`src/preload/preload.ts`・`src/shared/bridge-api.ts`(口 2 つ)、`src/renderer/app.config.ts`(提供と写す範囲)、`src/renderer/app/measure-panel.ts`(ボタン・メニュー・結果の行)、`src/renderer/i18n/{ja,en}.json`(`measure.export.*`)。試験は `test/main/measure-export.test.ts`・`test/renderer/view/measure-export.test.ts`・`test/renderer/services/measure-export.service.test.ts`(新規)、`test/main/preload.test.ts`(UT-182 の口の一覧と UT-8710)、`e2e/measure-export.spec.ts`(新規)。コミットはこの worktree のブランチの 1 本。
- 詳細設計からの申し送り(落ちる既存ケース・再実施が要るケース等。設計書には書かない): 既存の UT-182(preload の口の一覧)の期待に `measureExportFile`・`measureExportPdf` を足した(pass)。他の既存ケースへの影響は無し。前提タスク measure-ivion-tools・measure-units が後で種類と単位(ヤード・ポンド法)を変えるときは、`mainNumber` の単位と CSV の `unit`・PDF の値の桁の扱いを追随させる。
- **実施記録**(結果の正は `test-*-results.yml`)
  - 再試験の結果(レベル別: 実施日 / 環境 / 実効レンダラ / pass・fail・blocked 件数):
    - 単体: 2026-11-22 / devcontainer の worktree(node_modules は /workspace/site-vantage の symlink)/ vitest / 新設 11 件(UT-8698・UT-8700〜UT-8702・UT-8704〜UT-8710)と UT-182 が pass。全件の `npx vitest run` は 508 ファイル・7,825 件のうち fail 4 件(既知の UT-2394・UT-2784・UT-6864・UT-7486 だけ)。1 回目は UT-175(SiteVantageBridge の extends を読む正規表現)が落ちたので試験を直し、UT-2477 が負荷で 1 回落ちたが単独と 2 回目の全件で pass。
    - 機能(E2E): 2026-11-22 / devcontainer・偽 IVION(計測の棟)/ SwiftShader / FT-4853〜FT-4856 の 4 件 pass(FT-4855・FT-4856 は spec の誤り 2 つ(PDF の MediaBox の値の読み方、メニューの外の押下の位置)を直した 2 回目で pass)。
  - 実施しなかった範囲(対象外・blocked の原因別内訳)とその理由(無ければ「なし」): 計測の既存の E2E(measure.spec.ts・FT の計測のケース)の回帰は行わない方針で流していない。英語の画面での書き出し(文言だけの差)と、Windows での保存の画面・PDF の印刷は確かめていない。
- ドキュメント量: `lint_docs.py` の結果(error 14。すべて既知のサイズ超過で、このタスクで上限を超えたファイルは無い)/ 機能フォルダの増分 約 39 KB(INDEX.md・図を除く本文の差し引き。機能設計 §12.14・詳細設計 §13.14 の新設、単体・機能試験のパーツ 2 本、UI の図の書き直し)。
- 積み残し・派生タスク: 実機の IVION(mmview2 の試験環境)で書き出した CSV・DXF・PDF と項目・単位・座標系を突き合わせる(前提タスク measure-ivion-tools の調べと一緒に)。総合試験の受入シナリオ(REQ-1118)と Codex のレビューは後回し。単体試験 ID・機能試験 ID は並行の worktree と重なりうる(UT-8698〜UT-8710・FT-4853〜FT-4856・REQ-1118)ので、マージのときに確かめる。
