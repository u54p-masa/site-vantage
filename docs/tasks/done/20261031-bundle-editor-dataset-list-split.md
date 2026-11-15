---
id: 20261031-bundle-editor-dataset-list-split
type: feature-modify
title: NavVis bundle 編集ツール — 左の列を上下に分け、上にデータセットの一覧・下に選んだデータセットのパノラマの一覧を出す
feature: bundle-editor
target: bundle-editor/packages/app(renderer/app の DatasetList・AppShell)
status: done
created: 2026-10-31
issue: "2026-10-31 のユーザー指示「左のパネルを上下に分けて、上にデータセットの一覧。下に選択したデータセットのパノラマの一覧を出すようにして。」"
interactive: false
upstream_model: opus
flow: impl-first
---

# NavVis bundle 編集ツール — 左の列の上下 2 枠(改修)

## 1. やりたいこと

- 左の列を上下 2 つの枠に分ける。上にデータセットの一覧、下に選んだデータセットのパノラマの一覧を出す。

## 2. 決定事項(推奨案)

1. 上下の間に境目を置き、ドラッグで比率を変える。既定は上 35 %・下 65 %、最小 80 px。比率は中央の列の境目と同じくアプリの設定として覚える。
2. 上の枠の行を押すと、そのデータセットを選ぶ(下の枠に出す)。表示と地点は動かさない。行の右端の点群の目・色の見本・「#」はそのまま置き、押しても選択は変えない。今の地点を含むデータセットの行には ● を付ける。
3. 選ぶデータセットは、bundle を開いたときと地点を移ったときに、今の地点のデータセットへ合わせる。上の枠で別のデータセットを見ている間は、地点を移るまで保つ。
4. 畳む・広げるは無くす。フロアで絞ったときは、下の枠の他の階の地点を薄くし、選んだ階の地点を持たないデータセットは上の枠の行を薄くする(畳まない)。
5. 下の枠のパノラマの行(選ぶと移る・今の地点の強調と送り・hidden と画像なしの扱い・マスクの印 ● N)は今と同じ。
6. 機能設計 §2.8 は、02-app-ui.md が 51,200 バイトの上限に近いので、新しいパーツ 09-dataset-list.md へ移して書き換えた。要件 REQ-22 の 1 行も改めた(総合試験仕様のカバレッジは実物レビューの後の試験仕様の更新で見直す)。

## 3. フェーズ

- [x] 1. 要件・機能設計の更新
- [x] 2. 詳細設計・単体試験仕様の更新(UT-1010〜UT-1029 の帯)
- [x] 3. 実装・単体試験
- [x] 4. 実物レビュー
- [x] 5. 総合試験仕様・機能試験仕様の更新

## 4. 記録

- 試験仕様の順序(`flow`)と選んだ理由: impl-first。画面の構成の変更で、実物で見て決めるため。
- 詳細設計(2026-10-31): 新しいパーツ `detailed-design/16-dataset-list.md`(§1.19・§2.20・§4.46・§4.47・§5.40)に置いた。04-05-app.md §4.22 の一覧の 3 項目は 1 行の参照へ縮め、11-dataset-style.md・15-cloud-dataset-visibility.md の「見出しの行・畳む」を上の枠の行へ直し、対応表 06-07 の末尾に行を足した。
- 構成: 上の枠 `DatasetList`(選ぶデータセットを公開の `chosen` で出す)と下の枠 `PanoramaList`(新規 `app/panorama-list.ts`)の 2 部品。`AppShell` が `datasets.chosen()` を下の枠の入力へ渡す(サービスは足さない)。境目は `left-splitter`、比率は `bundle-editor.listRatio`(既定 0.35・最小 80 px)。比率の読み書きと求め方は新規 `app/split-ratio.ts`(中央の列の `mapRatio` も同じ関数で読み書きする)。
- 選ぶデータセットは (要約, 選んだ時点の今の地点の鍵, 位置) で持ち、今の地点の effect で null へ戻す。鍵を持つので effect の前の一瞬も古い選択を読まない。階で薄くするデータセットは、今の地点のデータセットも例外にしない(機能設計 §2.8 の文言どおり。以前は例外にしていた)。
- 単体試験: UT-1010〜UT-1018 を新設(パーツ test-unit/app-dataset-list.yml)。UT-756・UT-847・UT-848・UT-1005 の期待を直し、UT-512(畳む・広げる)を仕様と結果から外した。絞り込みの回 7 ファイル 32 本が全て合格、全体回 1670 本中 1 本失敗(UT-948。別担当が編集中の cloud-depth の分で、本タスクの変更と無関係)。typecheck・build は通る。
- 撮影: `temp/bundle-editor-repro-dslist/`(1-default・2-chose-other・3-splitter-moved・4-floor-1f・5-window-floor-1f と log.json)。
- 試験仕様の古い前提(フェーズ 5 で直す): 機能試験 FT-52・FT-53・FT-54・FT-58・FT-59・FT-61(test-functional/app-viewer.yml の「見出し」「広げる・畳む」)、総合試験 ST-23・ST-24・ST-29(test-system/app-viewer.yml)。上流の「見出しの行」の語が functional-design/08-cloud-dataset-visibility.md の置き場の 2 行と requirements/s03-app.md の色・「#」の 2 行に残る。

- 完了時点の記録(2026-11-08 の棚卸しで閉じる): b13350e32。UT-1010〜1018、FT-52〜61・142、ST-23・24・29・102 pass。旧語は仕様に残っていない。実物レビューは利用者 OK。
