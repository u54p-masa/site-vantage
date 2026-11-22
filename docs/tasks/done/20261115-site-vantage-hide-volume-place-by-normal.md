---
id: 20261115-site-vantage-hide-volume-place-by-normal
type: feature-modify
title: SiteVantage — スペースクリアを追加で置く向きを押した面の法線で決める(mmview2 の pchv-ui-03)
feature: site-vantage
target: site-vantage
status: done
created: 2026-11-15
issue: "2026-11-15 ユーザー依頼: main で行われた UI やロジックの改修・改善を site-vantage にも取り込む(特にプロジェクトエクスプローラ・スペースクリア・ビュープリセット・簡易物理)。計測は IVION がサポートしているものをすべてサポートし、操作は IVION とほぼ同じにする"
interactive: true
upstream_model:
flow: spec-first
---

# SiteVantage — スペースクリアを追加で置く向きを押した面の法線で決める(mmview2 の pchv-ui-03)(機能の修正・改造)

## 1. やりたいこと

方針(2026-11-15 ユーザー決定): main の mmview2 で行った UI・ロジックの改修を site-vantage にも取り込む。mmview2 と挙動が違うところは **mmview2 に合わせる**。IVION の Web/クラウド・SDK の内部・テナント設定・ビルドプロファイルに依るものは取り込まない。

mmview2 の pchv-ui-03(1837c779f、機能設計 §2.22)。前提: [20261115-site-vantage-hide-volume-orientation](../done/20261115-site-vantage-hide-volume-orientation.md)。

- 押した面が 45° 未満なら水平、45° 以上(壁)なら垂直に置く。天井を押したときは下へ置く。案内文も変わる。
- site-vantage の今: 水平だけ(`defaultHideRect`)。

変える所: `view/hide-volume-session.ts`(`defaultHideRect`・`placeRect`)と置く呼び出し元(当たりの法線は `site-view-controller.ts` の pick で取れる)、i18n の guide、機能設計 §62.4 と対の試験仕様。

## 2. 影響する層(変更がある層だけチェックして更新する)

- [x] 要件が変わる → `requirements.md` + `test-system.md` を修正(総合試験仕様は SiteVantage の方針で後回し。§4)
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

- 試験仕様の順序(`flow`)と選んだ理由(該当しない場合は「対象外」): spec-first。中身が法線から置き方を決める計算(判定・基準の点・向きの角)で、UI の変化は案内文の 2 文だけのため。
- 壁打ちで合意したこと(該当する場合): 2026-11-22 推奨で決定(ユーザー指示により確認を省略)。
  - 判定・置き方・保存の値・案内文は mmview2(1837c779f の `pc-hide-volume-placement.ts` の `placementOf` と pointcloud-hide-volume 機能設計 §2.22)と同じにする(45° 未満は水平で床は上へ・天井は押した点の 1 m 下を基準の点にして下へ、45° 以上は (90, 0, γ)・γ = atan2(hx, −hy)、境目の幅 1e-9、面の向きが取れなければ床)。
  - 面の法線は、mmview2 の IVION のカーソルの向きの代わりに、SiteVantage の再配置の「選択面に合わせる」と同じ取り方にする(点群は `fitPlaneAt` の当てはめ、パノラマの表示は奥行きの画像の面の法線)。どちらもカメラ(撮影位置)の側へ向けて返すので、mmview2 の `normalTowardCamera` の段は持たない。当てはまらないときは床に置き、知らせ(planeFitFailed)は出さない。
  - メニューの入口はメニューを開いた時点で法線を当てはめて控える(mmview2 と同じ。選ぶまでにカーソルが動くため)。
  - 置く口は法線を省けるようにし(省けば床)、今までの呼び手の形を保つ。
- 更新したドキュメント(読むべき § の指定に使った INDEX.md の節も): INDEX.md の §62.4(機能設計 hide-volume-session.md)・§62.15(hide-volume-orientation.md)・詳細設計 §62.15・§62.18・§62.20.3・§62.22・§62.25 を引いた。
  - 要件 requirements/hide-volume.md: REQ-990 の置く矩形の箇条、REQ-1113 の追加の向きの箇条、REQ-1145 を新設、AC-1720〜AC-1723 を新設。
  - 機能設計: hide-volume-session.md §62.4.1(入口の表・置く矩形)・§62.4.2(案内文)、hide-volume-orientation.md §62.15.1 の箇条と §62.15.5(追加で置く向き)を新設、hide-volume.md の要件の対応表(REQ-1145)・mmview2 との対照表・機能試験のパーツの範囲。
  - 詳細設計: hide-volume-session.md §62.15.2(`startCreateSession`・`defaultHideRect`・`placeRect`)・§62.18(`click`・`surfaceClick`)・§62.20.3(案内文)・§62.22(メニュー)、hide-volume-orientation.md §62.25.10 の帯の行と §62.25.11(追加で置く向き)を新設。
  - 単体試験仕様: test-unit/hide-volume-10.yml を新設(UT-8881〜UT-8886。test-unit.yml の meta.parts に登録)、hide-volume-3.yml の UT-7230・UT-7248 と hide-volume-6.yml の UT-7493 の期待(place に法線を渡す)。
  - 機能試験仕様: test-functional/hide-volume-7.yml を新設(FT-4915〜FT-4917。test-functional.yml の meta.parts に登録)、test-functional.md §2.20 の見出し・パーツの説明・手順 HJ(壁を押すときの当たりの許し 0.3 m)・パーツの表の行。
  - README.md §2 の関連タスクの表に 1 行。INDEX.md を作り直した。
- **レビュー記録**(機能文書には書かない。規約 §6)
  - 総合試験仕様レビュー(Codex・要件層を変更した場合のみ): 後回し(SiteVantage の方針で総合試験仕様と Codex のレビューは後で行う)。追随の要る総合試験: REQ-1145 は「対応する総合試験: 未定」で、向きに関わる ST-435・ST-438・ST-440(REQ-990・REQ-1113 の対応)は置く向きの箇条を見直す要がある。
  - 人間の指示による追加の Codex レビュー(無ければ「なし」): なし
- 実物レビュー: ユーザー指示により省略(「実物レビューはスキップして E2E の最後まで完了させて」)。確かめていない推奨の要点: (1) 点群の面の当てはめの法線(半径 12 px・0.2 m)で床の近くの壁際・柱の角を押したときに意図と違う向きになりうる点、(2) パノラマの表示で奥行きの面が当てはまらないときの代わりの法線(視線の逆向き)で置く向きが視線の仰角で決まる点、(3) 天井の置き方は E2E では見ていない(偽 IVION のドールハウス棟の屋根つきは下から見る視点を作りにくい)。確定日: 2026-11-22(省略による)。
- 主な実装(ファイル・コミット): site-vantage/src/renderer/view/hide-volume-session.ts(`HidePlacementKind`・`HIDE_PLACEMENT_EPSILON`・`HIDE_NORMAL_MIN_LENGTH`・`hidePlacementNormal`・`hidePlacementOf` を足し、`defaultHideRect`・`placeRect`・`startCreateSession` が法線を受ける)、src/shared/hide-volume-pose.ts(`roundHideAngle` を外へ出す)、src/renderer/services/hide-volume.service.ts(`startCreate`・`place` が法線を受ける)、src/renderer/view/hide-volume-handles.ts(置く前の `click` が `fitPlaneAt` か当たりの法線で `place`)、src/renderer/app/viewport.ts(メニューを開いた時点の当てはめと `startCreate`・パノラマの `surfaceClick`・持ち手の口)、src/renderer/i18n/{ja,en}.json(案内文 2 つを mmview2 の今の文へ)。試験: test/renderer/view/hide-volume-placement.test.ts を新設、hide-volume-handles.test.ts・hide-volume.service.test.ts・hide-volume-sources.test.ts に足し・直し、e2e/hide-volume-placement.spec.ts を新設、e2e/hide-volume-2.spec.ts の FT-4410・FT-4411 の局所の値の比べ方を直した。コミットはこの worktree のブランチの 1 本。
- 詳細設計からの申し送り(落ちる既存ケース・再実施が要るケース等。設計書には書かない): UT-7230・UT-7248・UT-7493 は place・startCreate の呼び方が変わったので期待を直した。E2E で床を押す既存のケース(手順 HA・HB の (50.5〜59, 64, 0))は床の法線で今までどおり水平に置かれるはずだが、今回流したのは FT-4410・FT-4411 だけ。
- **実施記録**(結果の正は `test-*-results.yml`)
  - 再試験の結果(レベル別: 実施日 / 環境 / 実効レンダラ / pass・fail・blocked 件数):
    - 単体: 2026-11-22 / worktree(vitest 5.0.4)/ — / 対象 11 件(UT-8881〜UT-8886・UT-6864・UT-7230・UT-7248・UT-7486・UT-7493)pass 11・fail 0・blocked 0。全件回帰 513 ファイル 7,891 件中 7,889 pass・2 fail(既知の UT-2394・UT-2784)。前回までの既知 fail UT-6864・UT-7486 は解消。typecheck エラー 0。
    - 機能(E2E): 2026-11-22 / 偽 IVION のドールハウス棟(xvfb-run・production ビルド + test hooks)/ ANGLE SwiftShader / FT-4915〜FT-4917・FT-4410・FT-4411 の 5 件 pass 5・fail 0・blocked 0。1 回目は FT-4915・FT-4916 が壁の点の格子(0.15 m)で手順 HA・HB の当たりの許し 0.2 m を超えて落ち、手順 HJ(0.3 m)を足して pass。FT-4410・FT-4411 は前のタスクから untested で、口 HS の局所の値を q と比べる spec の誤りを直して pass(製品は直していない)。
  - 実施しなかった範囲(対象外・blocked の原因別内訳)とその理由(無ければ「なし」): 総合試験(後回しの方針)。E2E の全件回帰(主なケースだけの方針)。天井・45° の境目・面の向きが取れないときの E2E(単体試験が持つ)。パノラマの表示での置く向きの E2E(単体試験 UT-8884 c・UT-8886 b で配線だけを見た)。カバレッジの計測。
- ドキュメント量: `lint_docs.py` の結果 error 14(既知のサイズ超過 14 件のみ。新たに上限を超えたファイルは無い。requirements/hide-volume.md は 48.7KB で上限の手前)/ 機能フォルダの増分 約 20KB(新設の test-unit/hide-volume-10.yml 7.7KB・test-functional/hide-volume-7.yml 4.7KB、要件の REQ-1145 と AC 4 件、機能設計 §62.15.5、詳細設計 §62.25.11、結果のエントリ、INDEX.md の作り直し)。増えた理由は新設の要件・節・試験ケース。
- 積み残し・派生タスク: (1) 総合試験仕様の追随(REQ-1145 の対応 ST の新設、ST-435・ST-438・ST-440 の置く向きの記述)と Codex のレビュー(後回し)。(2) requirements/hide-volume.md が 48.7KB で 50KB の上限に近い(次に足すときは §5/§6 に照らして削るか分ける)。

- 申し送り(2026-11-16、20261115-site-vantage-hide-volume-orientation から): site-vantage の辞書 `hideVolume.editor.guide.beforePlace` と `editor.guide.placed`(ja・en)が mmview2 の今の文(置く面の向きに合わせる)と違い、UT-6864・UT-7486 が fail している。このタスクで文を取り込めば通る。→ 2026-11-22 取り込み、UT-6864・UT-7486 は pass。
