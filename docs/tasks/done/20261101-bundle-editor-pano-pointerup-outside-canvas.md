---
id: 20261101-bundle-editor-pano-pointerup-outside-canvas
type: bugfix
title: NavVis bundle 編集ツール — パノラマ表示で canvas の外でボタンを放すと、次に canvas で放すまでマーカーの当たりが更新されない
feature: bundle-editor
target: bundle-editor/packages/app(renderer/view/view-controller.ts の #bindPointer)
status: done
created: 2026-11-01
issue: "20261101-bundle-editor-stale-hover-after-camera-move の修正者の派生の指摘"
---

# パノラマ表示で canvas の外でボタンを放すと、マーカーの当たりが更新されない(不具合)

## 1. 事象

- 再現手順: パノラマ表示で canvas の上でボタンを押し、canvas の外へ出てから放す。canvas へ戻ってマーカーに載せる。
- 期待する挙動 / 実際の挙動: 載せたマーカーの強調と吹き出しが出るのが期待。コードを読むかぎり、`pointerup` が canvas に届かず `#bindPointer` の `down` が残るので、次に canvas で放すまで当たりが更新されない。
- 環境・発生条件: `setPointerCapture` が点群表示か編集の行き先だけのため。コードを読んでの指摘で、実測はまだ。

## 2. フェーズ(上から順に。完了したら [x])

- [x] 1. 再現を確かめ、原因分析・対処検討し、下記「原因と対処」に**原因/対処/確認結果を記録**
- [x] 2. (必要に応じて)要件定義 + 総合試験仕様 の修正
- [x] 3. (必要に応じて)機能設計 + 機能試験仕様 の修正
- [x] 4. (必要に応じて)詳細設計 + 単体試験仕様 の修正
- [x] 5. 実装(修正)
- [x] 6. 影響範囲の試験(再発防止の試験ケースを試験仕様へ追加する)

## 3. 原因と対処(チケットの記録)

- **原因**: `ViewController.attachEdit` の入口がポインタを捕まえるのが「編集の行き先(ハンドル・矩形・クロップ)か点群表示」だけで、パノラマ表示・正距円筒の表示の見回しと選ぶ・多角形の行き先は捕まえていなかった。実物の Chromium で測ると、捕まえないまま canvas の外で放すと `pointerup` は canvas に届かず window にだけ届く。そのため `#bindPointer` の `down` が残って当たりの更新が止まり、`EditPointer` の行き先も残って `#hover` が止まり、外で押して canvas で放す後の放しが多角形の頂点や選ぶクリックに数えられた(設計書に無かった派生の症状)。見回しと平面の移動は window で放しを聞くのでこの原因では残らないが、`pointercancel` を聞いておらず、取り消されるとドラッグが続く(`#bindPointer` も同じ)。
- **対処**: canvas で押したら表示・行き先・ボタン・bundle の有無によらず入口で捕まえる(`view-controller.ts` の `attachEdit`)。`#bindPointer`(クリックに数えない)・`attachLookControls`・`EquirectView.attachInput` で `pointercancel` でも押している途中を終える。捕まえると平面の動きの target が窓の外でも canvas になるので、読み値のカーソルは窓の外では消す(`equirect-view.ts`)。
- **修正したドキュメント**: 詳細設計 §4.32.2・§4.40、単体試験仕様 `test-unit/app-pointer-release.yml`(新規)と `test-unit.yml` の `meta.parts`、`INDEX.md`(生成)。
- **確認結果**: 実物のアプリ(Electron・サンプル kke-ns-test を symlink で開く・実マウス)で、パノラマ表示で canvas を押して右の列の上(`BE-MASK-LIST-PANEL`)で放した後に canvas を 8 px 格子で走査した。修正前相当のビルド(メイン)は当たり 0 回、修正後は 17 回で、実マウスで載せても吹き出しが出た。試験は修正前に UT-1950・UT-1951・UT-1952・UT-1955 が再現で落ち、修正後に全 pass。UT-1954 は窓の外の判定を一時的に外して落ちることを実測した。UT-1953 は修正前から通る、壊れていないことの押さえ。

## 4. 記録

- 主な実装(ファイル・コミット): `bundle-editor/packages/app/src/renderer/view/view-controller.ts`・`look-controls.ts`・`equirect-view.ts`。試験は `test/renderer/view/pointer-release-outside.test.ts` と足場の `releaseOutside`。
- **実施記録**(結果の正は `test-*-results.yml`):
- 再発防止で追加した試験ケース(ID): UT-1950〜UT-1955
- ドキュメント量: `lint_docs.py` の結果(error 0):
- 派生タスク: 起票なし。残る同じ形の候補を 2 点記す。`map-panel.ts` の `#bindPointer` は捕まえているが `pointercancel` を聞かない。窓が途中でフォーカスを失って `pointerup` も `pointercancel` も来ない場合の振る舞いは確かめていない。

- 完了時点の記録(2026-11-08 の棚卸しで閉じる): 1f12136b1。UT-1950〜1955 pass。直したのは詳細設計(§4.32.2)だけなので 2・3 は不要。
