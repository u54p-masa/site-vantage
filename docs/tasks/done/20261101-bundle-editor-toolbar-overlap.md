---
id: 20261101-bundle-editor-toolbar-overlap
type: bugfix
title: NavVis bundle 編集ツール — ビューの幅が狭いと道具の行が右下の点群の欄に重なり、ボタンが押せない
feature: bundle-editor
target: bundle-editor/packages/app(renderer/app の EditToolbar・Viewport の点群の欄の配置)
status: done
created: 2026-11-01
issue: "2026-11-01 に点群の処理のプレビューの実装者が報告(ビューの幅が約 980 px だと、左下の道具の行と右下の点群の欄が重なり、道具のボタンが押せない。前からある問題で、道具の行のボタンが増えて起きやすくなった)"
interactive: false
---

# NavVis bundle 編集ツール — 道具の行と点群の欄の重なり(不具合)

## 1. 事象

- 点群表示で、ビューの幅が約 980 px 以下になると、左下の道具の行(選ぶ・矩形のボリューム・多角形のボリューム・垂直のボリューム・点群のプレビューと処理の設定など)と、右下の点群の欄(表示点数・点の色・エッジの強調・点の大きさ・上限)が重なり、道具のボタンが押せない。

## 2. 対処の方針(推奨)

- 道具の行と点群の欄が重ならないよう、幅が足りないときは折り返す(道具の行を複数行にする・点群の欄を上へ積む)。どの幅でもボタンが押せること。最小の幅は、アプリのウィンドウの最小幅で確かめる。

## 3. フェーズ

- [x] 1. 原因の確認と修正(debugger)
- [x] 2. 再発防止の単体試験・機能試験仕様の追記(UT-1220〜1222・FT-160)

## 4. 記録

### 4.1. 原因と対処(debugger、2026-11-01)

- 再現: `temp/bundle-editor-repro-overlap/repro.mjs`(撮影の仕組み `temp/bundle-editor-st-edit/lib.mjs` の写しで起動先だけ差し替え。M6 は読むだけ)で HEAD のビルドを撮った。点群表示のビュー 980 px では道具の行の幅の上限が 91 px になり、ボタンが右下の欄へはみ出した(`before-cloud-view980.png`)。窓の最小幅 960 px(`main/window.ts` の `minWidth`。ビューは 340 px)では右下の欄(484 px)がビューより広く左へはみ出し、道具の行の 4 つの操作の中心がすべて欄の要素(`cloud-color-mode`・`cloud-point-size-mode`・label・`view-corner`)に覆われた(elementFromPoint)。パノラマ表示もビュー 340 px で道具の行が段の表示へはみ出した(`before-pano-win960.png`)。
- 原因: 道具の行は右下の欄の横の残り(`availableToolbarWidth` = ビュー − 16 − 欄 − 12)を幅の上限にして折り返すだけで、残りが道具の行の最も広い 1 つ(min-content)を下回ると中身が上限を越えて欄へはみ出す。残りは 0 まで縮む。さらに右下の欄は折り返さず幅の上限も無いので、ビューより広いと左へはみ出して道具の行を覆う。道具が増えるほど min-content と行の高さが増え、起きやすくなっていた。
- 対処: `renderer/app/edit-toolbar.ts` に純関数 `toolbarLayout` を足し、横の残りが min-content 以上なら今までどおり横に置き、下回れば右下の欄の上(間 6 px)へ積んでビュー − 16 の幅で折り返す(host の `max-width` と `bottom` に当てる)。min-content は `.bar` の幅を一時的に `min-content` にして測り、`.bar` の大きさの変化も ResizeObserver で見る。`renderer/app/viewport.ts` の `.corner` に `flex-wrap: wrap`・`justify-content: flex-end`・`max-width: calc(100% - 16px)` と項目の `white-space: nowrap` を足した。
- 文書: 機能設計 `05-app-edit-ui.md` §2.17 に置き方の 1 文、詳細設計 `04-05-app.md` §4.22 に 1 項目、単体試験仕様に `test-unit/app-toolbar-layout.yml`(UT-1220〜UT-1222。帯は UT-1220〜UT-1224)を足した。test-unit.yml は上限の手前なので app-edit-branches.yml の行の「帯は同じ範囲」の書き方を詰めた。INDEX.md は作り直した。
- 確認: 修正後の撮影(`after-*.png`。作業ツリーの本体で、点群のプレビューと垂直のボリュームの道具を含む `after-main-*`)で、点群のビュー 980 px・窓 960 px・ビュー 1500 px、パノラマのビュー 980 px・窓 960 px のすべてで覆われた操作 0。幅 420 px の要素を道具の行へ足して中身が増えた場合も模し、覆われた操作 0。vitest 全体 185 ファイル・1804 本合格、typecheck 合格。壊し(判定を `>` に・`.corner` の折り返しを外す)で UT-1220・UT-1222 が落ちることを確認。

- 完了時点の記録(2026-11-08 の棚卸しで閉じる): 3bb104e29・318d15ce3。UT-1220〜1222、FT-160 pass(2026-11-02)。
