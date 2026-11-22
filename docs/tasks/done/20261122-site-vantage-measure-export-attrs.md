---
id: 20261122-site-vantage-measure-export-attrs
type: feature-modify
title: SiteVantage — 計測の書き出し(CSV・DXF・PDF)に色・説明・フォルダを載せる
feature: site-vantage
target: site-vantage
status: done
created: 2026-11-22
issue: "2026-11-22 ユーザー依頼: SiteVantage の todo 17 件の取り込みで見送った機能を起票して進める"
interactive: true                # 要件・機能設計を変更する場合はユーザーと壁打ちして決める(既定)
upstream_model:                  # 上流清書のモデル(fable=既定 / opus / sonnet)。簡単な清書は下げてトークン節約(SKILL §3.3)
flow: spec-first                 # 試験仕様の順序: spec-first(実装前に総合・機能試験仕様を直す / 従来)
                                 #                 impl-first(実装・実物レビューの後に直す。UI・使い勝手が論点のとき)
                                 # 要件・機能設計層を変える場合のみ意味を持つ。未指定なら /dev-task が開始時に尋ねる
---

# SiteVantage — 計測の書き出し(CSV・DXF・PDF)に色・説明・フォルダを載せる(機能の修正・改造)

## 1. やりたいこと

方針(2026-11-15 ユーザー決定を引き継ぐ): 挙動は mmview2 に合わせる。SiteVantage には (Beta) を付けない。

計測の編集の操作(done の [20261115-site-vantage-measure-ivion-edit-ops](../done/20261115-site-vantage-measure-ivion-edit-ops.md))で計測に色・説明・フォルダを足したが、書き出し(done の [20261115-site-vantage-measure-export](../done/20261115-site-vantage-measure-export.md)、機能設計 §12.14)には載っていない。

- CSV に色・説明・フォルダの列を足す。DXF は色を図形の色(ACI か真の色)に当て、フォルダを画層名に反映するかを決める。PDF の表に色の見本・説明・フォルダを足す。
- 単位(done の [20261115-site-vantage-measure-units](../done/20261115-site-vantage-measure-units.md))の扱いはそのまま。
- 変える所: `site-vantage/src/renderer/view/measure-export.ts`・`services/measure-export.service.ts`、文書は機能設計 §12.14 と詳細設計 §13.14、対の試験仕様。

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

- 試験仕様の順序(`flow`)と選んだ理由(該当しない場合は「対象外」): spec-first。中身は CSV の欄・DXF の色番号・PDF の表の列と口の検証という書き出しの様式と計算で、UI(計測の節の画面)を変えないため。
- 壁打ちで合意したこと(該当する場合): 2026-11-22 推奨で決定(ユーザー指示により確認を省略)。mmview2 には計測の書き出しが無い(共有計測は IVION の計測の項目 `color`・`note`・`measurement_group_id` を持つだけ)ため、SiteVantage の既存の書き出しの作りを保つ方向で決めた。
  - CSV: 見出しの末尾(`z` の後)に `color,folder,note` を足す(既存の列の位置を変えず、座標の列の作り方に触れない)。`color` は見えている色(当てていなければ既定の橙 `#f57c00`)、`folder`・`note` は無ければ空。名前と同じく RFC 4180 と数式の印を当て、説明の改行は囲みの中に LF のまま残す。
  - DXF: R12 は 24 ビットの色(群コード 420)を持てないので、色を当てた計測だけ図形と文字に AutoCAD の色番号(1〜255 の標準の色のうち RGB の距離が最も近いもの)を 62 で持たせる。当てていない計測は BYLAYER のままにして、種類の組ごとの画層の色で見分ける既存の作りを保つ。フォルダは画層の名前に入れない(R12 の画層の名前は英数字と `$`・`-`・`_` の 31 字までで、日本語のフォルダの名前を写せない)。説明も DXF には書かない。
  - PDF: 列を 名前・種類・値・点・フォルダ・説明 の 6 つにし(新しい列は末尾。既存の列の位置と `td:nth-child(3)` の折り返さない指定を保つ)、名前の欄の先頭に色の見本(3 mm の四角)を置く。見本の色は要求の `swatches`(行と同じ数の `#rrggbb`)で渡し、メインは `isMeasureColor` に通る色だけを style に入れる。
  - 確かめていない推奨の要点: IVION の書き出しで色・説明・グループがどう出るか(列の名前と並び、DXF の色の持ち方)は実物と突き合わせていない。色の候補の 8 色は色番号に寄せると見た目の近い別の色になる(例 `#e53935` → 22 = `#cc3300`)。黒(`#000000`)は最も近い番号が 18(暗い赤)になる。
- 更新したドキュメント(読むべき § の指定に使った INDEX.md の節も): INDEX.md の functional-design/measure.md §12.14・detailed-design/measure.md §13.14・requirements/measure-edit.md §3.73 の行から引いた。
  - 要件: requirements/measure-edit.md §3.73(REQ-1185)・§5.73(AC-1800〜AC-1802)・§6.73(書き出しに含めないの行を、DXF の色の寄せ方とフォルダ・説明を書かない理由に改めた)、requirements/s03-features.md §3.12 の REQ-1119(REQ-1185 への参照を 1 行)。
  - 機能設計: functional-design/measure.md §12.12(REQ-1185 の行)・§12.13(色・説明・フォルダの書き出しの制約)・§12.14.2〜§12.14.5、functional-design/measure-2.md §12.18.6。
  - 詳細設計: detailed-design/measure.md §13.12(§12.14 の実装対象に `measure-edit.ts`)・§13.14.1〜§13.14.4・§13.14.7。
  - 試験仕様: test-unit/measure-export.yml(UT-8711・UT-8713・UT-8715・UT-8718・UT-8720 の期待を改め、UT-9121〜UT-9127 を新設)・test-unit/measure-units.yml(UT-9099・UT-9100)・test-unit/measure-ivion.yml(UT-8958)、test-functional/measure-export.yml(FT-4855 の見出しを改め、FT-4995〜FT-4997 を新設)、索引 test-unit.yml・test-functional.yml の meta.parts の注記。
- **レビュー記録**(機能文書には書かない。規約 §6)
  - 総合試験仕様レビュー(Codex・要件層を変更した場合のみ): 後回し(SiteVantage の方針)。要件の追加 REQ-1185・AC-1800〜AC-1802 に対応する総合試験は「未定」のまま。追随の要る ST の ID は無い(REQ-1119・REQ-1170〜REQ-1174 の総合試験も未定)。
  - 人間の指示による追加の Codex レビュー(無ければ「なし」): なし
- 実物レビュー: ユーザー指示により省略(「実物レビューはスキップして E2E の最後まで完了させて」)。確かめていない推奨の要点は上の「壁打ちで合意したこと」のとおり。確定日: 2026-11-22(省略)。
- 主な実装(ファイル・コミット):
  - `site-vantage/src/renderer/view/measure-export.ts`: `CSV_HEADER` に 3 列、`effectiveColor`・`csvAttrs`(CSV の行の末尾に足す)、`aciRgb`・`nearestAci`・`dxfColored`(`measureDxf` で図形と文字の組に 62 を入れる。`dxfShapes` は触っていない)、`measurePdfRows` の末尾 2 列、`measurePdfSwatches`。
  - `site-vantage/src/renderer/view/measure-edit.ts`: `MEASURE_DEFAULT_COLOR`(`#f57c00`。measure-panel.ts と map-measure.ts の同じ値の literal は触っていない)。
  - `site-vantage/src/shared/measure-export-api.ts`: `MeasurePdfSave.swatches`、`MEASURE_EXPORT_LIMITS.columns` 6、`parseMeasurePdfSave` の見本の検証。
  - `site-vantage/src/main/measure-export.ts`: `measurePdfHtml` の見本の span と `.sw` の style。
  - `site-vantage/src/renderer/services/measure-export.service.ts`: 見出し 6 つと `swatches`。
  - 辞書 `measure.export.column.folder`・`measure.export.column.note`(ja / en)。
  - テスト: test/renderer/view/measure-export.test.ts・test/main/measure-export.test.ts・test/renderer/services/measure-export.service.test.ts に UT-9121〜UT-9127、既存の期待の追随は measure-units.test.ts・measure-ivion-tools.test.ts・preload.test.ts。E2E は e2e/measure-export.spec.ts に FT-4995〜FT-4997、見出しの追随は FT-4855 と e2e/measure-units.spec.ts の FT-4986。
  - コミット: この worktree のブランチの 1 コミット(feat(site-vantage): 計測の書き出しに色・フォルダ・説明を載せる)。
- 詳細設計からの申し送り(落ちる既存ケース・再実施が要るケース等。設計書には書かない): CSV の見出しと PDF の列が変わったので、CSV の行・PDF の行を文字どおりに比べる既存のケース(UT-8713・UT-8715・UT-8958・UT-9099・UT-9100・FT-4855・FT-4986)の期待を改めて再実施した。並行の座標系の切り替えのタスク(20261122-site-vantage-measure-coord-system)は `measureCsv` の行(`num(p[0..2])` の並びと同じ行の末尾に `...attrs` を足した)と `measurePdfRows` の点の列(同じ配列の後ろに 2 要素を足した)・機能設計 §12.14.2〜§12.14.4 の箇条にぶつかりうる。マージでは両方の変更を残す(座標の書き方はそちら、末尾の 3 欄・2 列はこちら)。
- **実施記録**(結果の正は `test-*-results.yml`)
  - 再試験の結果(レベル別: 実施日 / 環境 / 実効レンダラ / pass・fail・blocked 件数):
    - 単体: 2026-11-22 / ローカルの devcontainer の worktree(node_modules は /workspace/site-vantage/node_modules への symlink)/ 対象外 / 新設 UT-9121〜UT-9127 の 7 件と期待を改めた UT-8711・UT-8713・UT-8715・UT-8718・UT-8719・UT-8720・UT-8721・UT-8958・UT-9099・UT-9100 の 10 件が pass。全件 `npx vitest run` は 527 ファイル・8,065 件のうち fail は既知の UT-2394・UT-2784 の 2 件だけ。`npm run typecheck` は通過。
    - 機能(E2E): 2026-11-22 / 偽 IVION(計測の棟・地図棟)/ SwiftShader / `e2e/measure-export.spec.ts`・`e2e/measure-units.spec.ts` の 10 件 pass(記録したのは新設 FT-4995〜FT-4997 と期待を改めた FT-4855・FT-4986 の 5 件)。
  - 実施しなかった範囲(対象外・blocked の原因別内訳)とその理由(無ければ「なし」): 全件の回帰(方針により主なケースだけ)。PDF の色の見本が PDF の絵として描かれること(PDF の中の文字と色は圧縮と字形で読めないため、印刷の窓に渡した HTML で確かめた)。総合試験(後回し)。
- ドキュメント量: `lint_docs.py` の結果(error 0)/ 機能フォルダの増分は約 19 KB(差分の追加 約 29.7 KB・削除 約 11.0 KB)。増えた理由は単体 7 件・機能 3 件の試験仕様の新設と、結果のエントリ 10 件の追加。
- 積み残し・派生タスク: 総合試験仕様(REQ-1185 の ST)と Codex のレビューは後回し。IVION の実物の書き出し(色・説明・グループの出し方)との突き合わせは未実施。既定の橙の literal(measure-panel.ts の `defaultColor`・map-measure.ts の `MAP_MEASURE_STYLE.normal`)を `MEASURE_DEFAULT_COLOR` に寄せる整理は、並行の担当とのぶつかりを避けて見送った。
