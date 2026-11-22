---
id: 20261115-site-vantage-measure-in-panorama
type: feature-modify
title: SiteVantage — パノラマ表示でも計測できるようにする(IVION と同じ)
feature: site-vantage
target: site-vantage
status: done
created: 2026-11-15
issue: "2026-11-15 ユーザー依頼: main で行われた UI やロジックの改修・改善を site-vantage にも取り込む(特にプロジェクトエクスプローラ・スペースクリア・ビュープリセット・簡易物理)。計測は IVION がサポートしているものをすべてサポートし、操作は IVION とほぼ同じにする"
interactive: true
upstream_model: opus
flow: impl-first
---

# SiteVantage — パノラマ表示でも計測できるようにする(IVION と同じ)(機能の修正・改造)

## 1. やりたいこと

方針(2026-11-15 ユーザー決定): 計測は **IVION がサポートするものをすべてサポートし、操作は IVION とほぼ同じにする**。IVION に無い site-vantage 独自の種類(角度・方位角・断面・3 点の円)は**残して IVION の種類の後ろに並べる**(キーは割り当てない)。パノラマ表示・2D マップでの計測、書き出し(CSV・DXF・PDF)、ヤード・ポンド法も範囲に入れる。IVION の文書に書かれていない細部(スナップ・直交の表示・水平/鉛直の射影・円の値)は、**設計の前に実機の IVION(mmview2 の試験環境)で操作して確かめる**。

前提: [20261115-site-vantage-measure-ivion-tools](../done/20261115-site-vantage-measure-ivion-tools.md)。

- site-vantage はパノラマの表示で入力を止めているので点を置けない(`view/pano-view-controller.ts` の冒頭コメント)。IVION はパノラマでも測れ、拡大鏡が出る。
- 奥行きの画像とカーソルの面(`pano-depth-sphere.ts`・`pano-surface.ts`)は既にあるので、計測の拾う源にパノラマの奥行きを足す。点群の表示とパノラマの表示で同じ計測が見えること。

文書: 要件 REQ-80〜87、機能設計 §12 とパノラマの節、詳細設計、試験仕様。

## 2. 影響する層(変更がある層だけチェックして更新する)

- [x] 要件が変わる → `requirements.md` + `test-system.md` を修正(総合試験仕様は SiteVantage の方針で後回し。§4)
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

- 試験仕様の順序(`flow`)と選んだ理由(該当しない場合は「対象外」): impl-first。論点が入力の振り分け(クリック・ダブルクリック・Escape の順)と拡大鏡の見え方という UI で、動くもので確かめてから機能試験仕様を固めたいため。
- 壁打ちで合意したこと(該当する場合): 2026-11-22 推奨で決定(ユーザー指示により確認を省略)。実機の IVION(mmview2 の試験環境)では確かめていない(kke の実環境に触れない方針)。点群の表示の今の作り(道具を選んでいる間は印を受けない・クリックの判定・Escape の段階)を保つ方向で決めた。
  - 拾う所は今のパノラマの奥行きの画像の面と、写真に重ねた 3D モデルの面のうち手前(ライブラリのドロップ・再配置と同じ `groundPickAt` の列)。点群は隠しているので拾わない。点群の点への寄せはしない(精度は奥行きの画像の画素に依る)。
  - 道具を選んでいる間のクリックは計測の点の置きだけにし、パノラマの印の移動・POI と 3D モデルの選択・スペースクリアの置く前のクリック・ダブルクリックの POI への移動を起こさない(点群の表示で印を受けないのと同じ)。パノラマを移るのはフロアマップか、道具を外してから。
  - Escape は計測(ドラッグの取りやめ → 置いている計測をやめる → 道具を外す)を先に受け、道具を外している間だけ点群の表示へ戻る。
  - 表示の行き来(点群 ↔ パノラマ、パノラマ → パノラマ)では道具と置いている途中の点を保ち、点のドラッグだけ取りやめる(以前はパノラマの表示へ入ると道具を外していた)。
  - 拡大鏡はパノラマの表示で道具を選んでいる間だけ出す(直径 140 px・3 倍・カーソルの右上 100 px・隅では反対側へ、中央に IVION と同じ色 `#f80945` の赤い点)。中身は 3D 表示の canvas の写しの拡大で、重ねの層(計測の線・印・カーソルの円盤)は映らない。点群の表示・平行投影の拡大鏡と入切の設定は派生タスク measure-ivion-edit-ops(「拡大鏡(パノラマ表示・平行投影でも)」)へ残す。
- 更新したドキュメント(読むべき § の指定に使った INDEX.md の節も): INDEX.md で計測(機能設計 §12・詳細設計 §13・要件 §3.12)とパノラマの表示(機能設計 §20.3・詳細設計 §21.4.3・§21.4.4・要件 §3.20・§5.20・§6.20)を引いた。要件 `requirements/pano-map.md` の REQ-316(計測を除く)・REQ-1140・REQ-1141(新設)・AC-646・AC-1710〜AC-1714(新設)・§6.20.2・§6.20.3、`requirements/s03-features.md` の REQ-80、`requirements.md` §7。機能設計 `functional-design/measure.md` の §12 冒頭・§12.3・§12.6・§12.12・§12.13・§12.15(新設)と `ui/measure-pano.drawio`・`ui/measure-pano.png`(新規)、`functional-design/pano-map.md` の §20.3.1・§20.3.4・§20.3.5。詳細設計 `detailed-design/measure.md` の §13.1・§13.12・§13.15(新設)、`detailed-design/pano-map.md` の §21.4.4。単体試験仕様 `test-unit/measure-pano.yml`(新設、UT-8851〜UT-8854)と `test-unit.yml` の meta.parts・実行の対象。機能試験仕様 `test-functional/measure-pano.yml`(新設、FT-4905〜FT-4908)と `test-functional.yml` の meta.parts。README §2、INDEX.md の作り直し。
- **レビュー記録**(機能文書には書かない。規約 §6)
  - 総合試験仕様レビュー(Codex・要件層を変更した場合のみ): 後回し(SiteVantage の方針)。追随の要る ST: REQ-1140・REQ-1141 に対応する総合試験は未定(AC-1710〜AC-1714 の「対応する総合試験」も未定)で、受入シナリオの新設が要る。
  - 人間の指示による追加の Codex レビュー(無ければ「なし」): なし
- 実物レビュー: ユーザー指示により省略(「実物レビューはスキップして E2E の最後まで完了させて」)。確かめていない推奨の要点: 道具を選んでいる間にパノラマの印のクリックで移れないこと、Escape の順、表示の行き来で道具と点を保つこと、拡大鏡の大きさ・倍率・置き場・中身(3D 表示の写しの拡大なので粗い)、拾う点を点群へ寄せないこと。IVION の実物の操作との一致は未確認。確定日: 2026-11-22(省略として)。
- 主な実装(ファイル・コミット): `site-vantage/src/renderer/view/pano-magnifier.ts`(新規。置き場の純関数と描く部品)、`src/renderer/view/pano-view-controller.ts`(計測への押下・ホバー・クリック・ダブルクリック・キーの振り分け、拡大鏡の配線、道具を選んでいる間は印を当たりにしない)、`src/renderer/view/measure-controller.ts`(`active`)、`src/renderer/view/site-view-controller.ts`(パノラマの表示の拾う列 `#groundPickables`、入るときは `measure.cancel`)、`src/renderer/app/viewport.ts`(拡大鏡の canvas と口)、`src/shared/test-probe.ts`(`PanoViewProbe.magnifier`)。試験は `test/renderer/view/pano-magnifier.test.ts`(新規)・`test/renderer/view/site-view-controller.test.ts`(UT-8853・UT-8854)・`test/renderer/view/pano-cursor.test.ts`・`test/renderer/app/pano-adjust-sources.test.ts`(原文の期待)・`e2e/measure-pano.spec.ts`(新規)。コミットはこの worktree のブランチの 1 本。
- 詳細設計からの申し送り(落ちる既存ケース・再実施が要るケース等。設計書には書かない): パノラマの表示へ入ると計測の道具を外していた振る舞いを、道具と点を保つ形へ変えた。`PanoViewController` の原文を読む既存の単体試験 UT-4349・UT-1540(pano-cursor.test.ts)と UT-7332(pano-adjust-sources.test.ts)が、Escape の分岐と印の外のクリックの原文の期待の食い違いで落ちたので、期待の原文に計測の行を足した(仕様の振る舞いは変わらない。pass)。既存の E2E(pano-map.spec.ts・pano-occlusion.spec.ts など)は計測の道具を選ばずにパノラマの表示を操作するので影響しない見込みだが流していない。前提タスク measure-ivion-tools が Escape を「1 回で取りやめて道具も外す」に変えるときは、パノラマの表示の Escape の順(§12.15.2)と FT-4906 の 3 回の Escape を追随させる。
- **実施記録**(結果の正は `test-*-results.yml`)
  - 再試験の結果(レベル別: 実施日 / 環境 / 実効レンダラ / pass・fail・blocked 件数):
    - 単体: 2026-11-22 / devcontainer の worktree(node_modules は /workspace/site-vantage の symlink)/ vitest / 新設 4 件(UT-8851〜UT-8854)が pass(UT-8854 は 1 回目、`setInputEnabled` の `stop` を取り違えて `cancel` に替えた実装の誤りで fail し、直して pass)。全件の `npx vitest run` は 1 回目に 511 ファイル・7,845 件のうち fail 7 件(既知の 4 件と、原文を読む UT-4349・UT-1540・UT-7332)、期待の原文を直した 2 回目は fail 4 件(既知の UT-2394・UT-2784・UT-6864・UT-7486 だけ)。`npm run typecheck` は通る。
    - 機能(E2E): 2026-11-22 / devcontainer・偽 IVION(地図棟の点群を x ≥ 6 の床だけにしたサイト)/ SwiftShader / FT-4905〜FT-4908 の 4 件 pass(FT-4907・FT-4908 は spec の誤り 2 つ(点群の表示の向き、右上の隅が上端の帯の道具の上)を直した 2 回目で pass)。
  - 実施しなかった範囲(対象外・blocked の原因別内訳)とその理由(無ければ「なし」): 計測とパノラマの表示の既存の E2E の回帰は行わない方針で流していない。点群の表示の計測の振る舞いは変えていない(単体の全件で確認)。英語の画面と Windows、本物の kke のパノラマ(奥行きの画像の実物)では確かめていない。
- ドキュメント量: `lint_docs.py` の結果(error 14。すべて既知のサイズ超過で、このタスクで上限を超えたファイルは無い)/ 機能フォルダの増分 約 40 KB(INDEX.md と図を除く本文の差し引き。機能設計 §12.15・詳細設計 §13.15 の新設、要件 REQ-1140・REQ-1141 と AC 5 件、単体・機能試験のパーツ 2 本)。
- 積み残し・派生タスク: 実機の IVION で、パノラマの表示の計測の操作(印のクリック・Escape・拡大鏡の形と置き場・点群へ寄せるか)を確かめて合わせる(前提タスク measure-ivion-tools の調べと一緒に)。点群の表示・平行投影の拡大鏡と入切の設定は measure-ivion-edit-ops。総合試験の受入シナリオ(REQ-1140・REQ-1141)と Codex のレビューは後回し。
