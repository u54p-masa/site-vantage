---
id: 20261101-bundle-editor-stale-hover-after-camera-move
type: bugfix
title: NavVis bundle 編集ツール — カメラだけが動いたときにマーカーの強調と吹き出しが動く前のまま残る
feature: bundle-editor
target: bundle-editor/packages/app(renderer の view-controller.ts・cloud-navigator.ts の周辺)
status: done
created: 2026-11-01
issue: "2026-11-01 の総合試験 ST-S3 の足場の NG を分析したデバッガーが見つけた(足場の NG とは別の経路で、手の操作でも起きる)"
---

# カメラだけが動いたときにマーカーの強調と吹き出しが動く前のまま残る(不具合)

## 1. 事象

- 再現手順: 点群表示の一人称で、マーカーにカーソルを載せたまま見回しのドラッグを勢いよく離す(慣性が付く)。マウスを動かさずに、慣性が止まるまで(約 1 秒)待つ。
- 期待する挙動 / 実際の挙動: 止まった後は、吹き出しと強調がカーソルの下のマーカーに合う(何も無ければ消える)のが期待。実際には、吹き出し(例「kke-ns10f-mtg-03 / 00003」)と白い輪の強調が動く前のまま残る。その状態で押すと、吹き出しの地点へは移らない(何も無い所なら何も起きず、別のマーカーならそちらへ移る)。
- 環境・発生条件: 離した時のカーソルがマーカーの近くにあるとき(6 回中 1 回)。慣性のほか、移動のキー・ホイールでカメラが動いた場合も、同じ経路で当たりを取り直さない。証跡は temp/dbg-marker/shots/DBG-STALE/stale-0-a.png(離した直後)と stale-0-b.png(止まった後)。

## 2. フェーズ(上から順に。完了したら [x])

- [x] 1. 原因分析・対処検討し、下記「原因と対処」に**原因/対処/確認結果を記録**
- [x] 2. (必要に応じて)要件定義 + 総合試験仕様 の修正 — 不要(要件の「カーソルを載せると表示名と番号を添える」は変わらない)
- [x] 3. (必要に応じて)機能設計 + 機能試験仕様 の修正 — 機能設計 §2.11 と機能試験仕様 FT-163
- [x] 4. (必要に応じて)詳細設計 + 単体試験仕様 の修正 — 詳細設計 §5.30 と UT-1290〜UT-1294
- [x] 5. 実装(修正)
- [x] 6. 影響範囲の試験(再発防止の試験ケースを試験仕様へ追加する)

## 3. 原因と対処(チケットの記録)

- **原因**: 当たりの取り直しは `view-controller.ts` の `#bindPointer` の `onMove`(`pointermove`)の時だけ行っており、慣性・移動のキー・ホイールでカメラが動いても取り直さない。詳細設計 `detailed-design/10-cloud-camera.md` §5.30 の 3 は `#moveInCloud` で吹き出しを消すことしか定めておらず、カメラが動いた場合の取り直しが抜けている(詳細設計の抜け)。あわせて `#moveInCloud` は `nav.hover` を null にするが `markers.setHover(null)` を呼ばないため、強調の輪だけが残りうる(UT-1292 を修正前のコードで流すと強調が残ることを実測した)。
- **対処**: `ViewController.#bindPointer` が canvas の上の最後のポインタの位置を覚え(`pointermove` で書き、`pointerleave` で捨てる)、`CloudNavigator` の `changed` と `#onLookChanged` から呼ぶ `#rehover` がその位置で当たりを取り直す。押している途中と正距円筒の表示では取り直さない。`#moveInCloud` は強調とカーソルも消す。`onUp` はどのボタンでも押している途中を終える(クリックに数えるのは左だけ)。`setMode` のパノラマ → 点群はマーカーを出し直した後にも取り直す。
- **修正したドキュメント**: `detailed-design/10-cloud-camera.md` §5.30、`functional-design/02-app-ui.md` §2.11、`test-unit/app-cloud-view.yml`(UT-1290〜UT-1294)、`test-functional/app-cloud.yml`(FT-163)。
- **確認結果**: 修正後は UT-1290〜UT-1294 と FT-163(GPU・M6・6 回)が pass。修正前のコードでは UT-1290〜UT-1294 の 9 件が落ち、FT-163 は 6 回のうち 5 回で吹き出しが残って落ちる。`MarkerLayer.pick` は M6 の 97 地点で 1 回 0.01 ms 以下(アプリの `pointermove` の処理全体が平均 0.01 ms・最大 0.2 ms。Node で本物の `MarkerLayer` を測ると 0.006 ms)で、毎フレーム取っても描画の時間に影響しない。当たりが変わらないフレームでは `requestRender` が増えない(UT-1294)。

## 4. 記録

- 主な実装(ファイル・コミット): `bundle-editor/packages/app/src/renderer/view/view-controller.ts`。
- **実施記録**(結果の正は `test-*-results.yml`): `npx vitest run` 全件 pass、`npm run typecheck` 通過。FT-163 は専用の git worktree のビルドで修正前と修正後を流した。
- 再発防止で追加した試験ケース(ID): UT-1290〜UT-1294、FT-163。
- ドキュメント量: `lint_docs.py` の結果(error 0): error 0。
- 派生タスク: なし。パノラマ表示で canvas の外で放すと `pointerup` が canvas に届かず押している途中が終わらない(`setPointerCapture` が点群表示か編集の行き先だけのため。コードを読んでの指摘で未実測。この修正の前からある)。
