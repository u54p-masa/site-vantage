---
id: 20261115-site-vantage-hide-volume-small-fixes
type: feature-modify
title: SiteVantage — スペースクリアの縞・枠線が遠く・浅い角度で消えない手当てと、0 件のときの操作パネルの位置(mmview2 の d2bcada78・043dbe6f7)
feature: site-vantage
target: site-vantage
status: done
created: 2026-11-15
issue: "2026-11-15 ユーザー依頼: main で行われた UI やロジックの改修・改善を site-vantage にも取り込む(特にプロジェクトエクスプローラ・スペースクリア・ビュープリセット・簡易物理)。計測は IVION がサポートしているものをすべてサポートし、操作は IVION とほぼ同じにする"
interactive: true
upstream_model:
flow: impl-first
---

# SiteVantage — スペースクリアの縞・枠線が遠く・浅い角度で消えない手当てと、0 件のときの操作パネルの位置(mmview2 の d2bcada78・043dbe6f7)(機能の修正・改造)

## 1. やりたいこと

方針(2026-11-15 ユーザー決定): main の mmview2 で行った UI・ロジックの改修を site-vantage にも取り込む。mmview2 と挙動が違うところは **mmview2 に合わせる**。IVION の Web/クラウド・SDK の内部・テナント設定・ビルドプロファイルに依るものは取り込まない。

ほかのスペースクリアのタスクと独立に片付けられる小さな差。

- 縞の面と上面の面に polygonOffset(−3/−3)を付け、枠線の深度の比較を視点へ距離の 1% 寄せる(d2bcada78、タスク 20261113-pc-hide-volume-fill-stripes-vanish-far)。site-vantage の `view/hide-volume-layer.ts` にはどちらも無い。**同じ症状が出るかを実機で確かめてから直す**。
- 0 件でも埋め込みの操作パネルを右パネルの下端に置く(043dbe6f7)。`app/hide-volume-panel.ts` に `.list-area` の箱が無く、0 件で空の案内のすぐ下に付いて分割ハンドルで下端が動いて見える症状が出ている見込み。確かめてから直す。

取り込まないもの: d8773857f(IVION の three の性質への手当て)。

## 2. 影響する層(変更がある層だけチェックして更新する)

- [ ] 要件が変わる → `requirements.md` + `test-system.md` を修正(変えない。REQ-1033・REQ-1102 の「隠れた部分は描かない」の範囲の中の見え方の改め)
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

- 試験仕様の順序(`flow`)と選んだ理由(該当しない場合は「対象外」): impl-first。どちらの直しも見え方(縞・線の欠け、埋め込みの位置)が論点で、症状を E2E の画素と矩形で確かめてから直すため。
- 壁打ちで合意したこと(該当する場合): 2026-11-22 推奨で決定(ユーザー指示により確認を省略)。
  - 縞の面・水色の上面の `polygonOffset`(factor・units −3)と枠線の深度の手前寄せ(距離の 1%)は mmview2 d2bcada78 の値と仕組みをそのまま採る(SiteVantage の点群は画面を向いた四角を点の中心の深さで描き、パノラマの深度の球は NearestFilter の奥行き + 0.1 m を書くので、IVION と同じ症状が出る仕組み)。
  - 症状は直す前の E2E で確かめた: 床にじかに置いた底面(除去 切)の縞は鳥瞰で黄 36 px(0.1 m 浮かせると 1,654 px)。0 件で埋め込みを出すと下端が 464 px(区画の下端 1,000 px)で、分割ハンドルを上へ動かすと下端が下がり上端は動かなかった。底辺の水色の欠けは偽 IVION・SwiftShader の部屋ではっきり出なかった(直す前も鳥瞰で 254 px。点線も水色で数えるため)が、縞と同じ仕組みで出るので mmview2 に合わせて線の手前寄せも入れた。
  - 0 件の埋め込みの位置は mmview2 043dbe6f7 の `.list-area`(縦の flex 列・残りの高さを取る)をスペースクリアの区画にだけ足す(SiteVantage のビュープリセット・3D モデルの一覧はこのタスクの対象外)。
  - 要件は変えない(REQ-1033・REQ-1102 の「隠れた部分は点線・描かない」の範囲の中の見え方の改め)。総合試験仕様の追随は不要。
- 更新したドキュメント(読むべき § の指定に使った INDEX.md の節も): INDEX.md の functional-design/hide-volume-3d.md §62.14・detailed-design/hide-volume-fill.md §62.24・detailed-design/hide-volume.md §62.14・detailed-design/hide-volume-session.md §62.21 の行で引いた。
  - 機能設計 §62.14.3(床と同じ高さの辺も実線)・§62.14.11(床と同じ高さの縞も出る)・§62.4.2(埋め込みはいつも区画の下端)。
  - 詳細設計 §62.24.4・§62.24.6(縞と水色の上面の材質に polygonOffset)・§62.24.11(対応表と帯)・§62.24.12 新設(深度のずらし)・§62.14.4(線の手前寄せの参照)・§62.21.3(`.list-area`)。
  - 単体試験仕様 test-unit/hide-volume-11.yml 新設(UT-8971〜UT-8973。帯は UT-8971〜UT-9000)、機能試験仕様 test-functional/hide-volume-8.yml 新設(FT-4945〜FT-4947。帯は FT-4945〜FT-4954)。test-unit.yml・test-functional.yml の meta.parts、test-functional.md の表と §2.20 の段落、README §2。
- **レビュー記録**(機能文書には書かない。規約 §6)
  - 総合試験仕様レビュー(Codex・要件層を変更した場合のみ): 対象外(要件を変えていない。Codex のレビューは SiteVantage の方針で後回し)。
  - 人間の指示による追加の Codex レビュー(無ければ「なし」): なし
- 実物レビュー: ユーザー指示により省略(2026-11-22。チェックは付けた)。確かめていない推奨の要点: 実機の GPU・実 IVION の点群とパノラマでの縞と底辺の見え方(遠く・浅い角度の距離ごとの割合は mmview2 の実機の測定値を流用し、SiteVantage では偽 IVION・SwiftShader の部屋でしか測っていない)、パノラマの表示での効き目(E2E は点群の表示だけ)、3 cm 程度の段差の下の線が点線のまま残るか。
- 主な実装(ファイル・コミット): `site-vantage/src/renderer/view/hide-volume-layer.ts`(`HIDE_FILL_POLYGON_OFFSET_FACTOR`・`HIDE_FILL_POLYGON_OFFSET_UNITS`・`HIDE_OUTLINE_DEPTH_PULL`・`applyHideLineDepthPull`、縞・水色の上面・線の材質)、`site-vantage/src/renderer/app/hide-volume-panel.ts`(`.list-area`)。試験は `test/renderer/view/hide-volume-layer.test.ts`(UT-8971・UT-8972)・`test/renderer/app/hide-volume-sources.test.ts`(UT-8973)・`e2e/hide-volume-3.spec.ts`(FT-4945〜FT-4947)。E2E の補助の直し: `e2e/hide-volume-3.spec.ts` の `savedBox` と `e2e/support/hide-volume.ts` の `judgeHW`(新しい `siteBounds`)・`SavedVolume` を版 2 の保存形式(origin・向き + 局所の頂点)をサイト座標へ直して読む形にし、`mode` はセッションを始めた直後に宿が描かれるのを待つ。コミットはこの worktree のブランチ。
- 詳細設計からの申し送り(落ちる既存ケース・再実施が要るケース等。設計書には書かない): 縞と線の深度を手前へずらしたので、床から 5 cm 下の縞は鳥瞰で黄 19 px(直す前 0 px。浮かせたときの 1.1%)が見える。FT-4436(0.5 m 下)・FT-4946(5 cm 下)は判定を満たす。
- **実施記録**(結果の正は `test-*-results.yml`)
  - 再試験の結果(レベル別: 実施日 / 環境 / 実効レンダラ / pass・fail・blocked 件数):
    - 単体: 2026-11-22 / worktree の devcontainer / — / 新設 UT-8971〜UT-8973 の 3 件 pass。全件 `npx vitest run` は 7,922 件中 7,920 pass・2 fail(既知の UT-2394・UT-2784 だけ)。typecheck 通過。
    - 機能(E2E): 2026-11-22 / worktree の devcontainer・偽 IVION / ANGLE(SwiftShader)/ 19 件で pass 18・fail 1・blocked 0。新設 FT-4945〜FT-4947 は pass(FT-4945 は 1 回目に、行に載ったマウスで枠線がホバーのマゼンタになる・編集を始めた直後に宿が描かれる前にモードを押しに行くの 2 つの spec の誤りで落ち、補助を直して pass)。影響を見た FT-4430〜FT-4436・FT-4400・FT-4401・FT-4403・FT-4405・FT-4406 は pass(FT-4430・FT-4436 は spec の `savedBox` を版 2 の保存形式に直した後)。E2E の補助 `judgeHW` の直しで FT-4505・FT-4424・FT-4443 が pass。FT-4402 は fail(版 2 の局所の頂点をサイト座標と比べる spec の誤り。製品は直していない)。
  - 実施しなかった範囲(対象外・blocked の原因別内訳)とその理由(無ければ「なし」): mmview2 の FT-312・FT-313 にあたる距離ごと(2 m・6 m・7 m・9 m)の測定とパノラマの表示での測定は、偽 IVION の部屋の大きさとパノラマの奥行きのデータでは再現しないので行っていない(浮かせたときとの比で見た)。FT-4402 は版 2 の保存形式で比べ方が古いまま(20261115-site-vantage-hide-volume-orientation から untested)で、このタスクの回で流して fail したが結果は untested のまま残した(積み残し)。全件の回帰は方針により行っていない。
- ドキュメント量: `lint_docs.py` の結果 error 14(既知のサイズ超過 14 件のまま。このタスクで上限を超えたファイルは無い)/ 機能フォルダの増分は約 17KB(新設のパーツ 2 本の試験仕様と、詳細設計 §62.24.12・機能設計の 3 段落。直しの理由と測定の値を設計に残したため)。
- 積み残し・派生タスク: FT-4402(hide-volume.spec.ts)の `nearXY(vols[0].vertices, V0.vertices)` が版 2 の局所の頂点とサイト座標の V0 を比べている(spec の誤り。`siteBounds` か origin を足した比べ方へ直す)。hide-volume-2.spec.ts の `dollhouseVolumes(...)[0].vertices` を直に読む他の箇所も同じ形の疑いがある。総合試験仕様・Codex のレビューは後回し(要件を変えていないので追随の ST は無し)。
