---
id: 20261115-site-vantage-hide-volume-corner-handles
type: feature-modify
title: SiteVantage — スペースクリアの形状編集を 8 隅のハンドルと垂直変形・回転の取っ手にする(mmview2 の pchv-ui-02)
feature: site-vantage
target: site-vantage
status: done
created: 2026-11-15
issue: "2026-11-15 ユーザー依頼: main で行われた UI やロジックの改修・改善を site-vantage にも取り込む(特にプロジェクトエクスプローラ・スペースクリア・ビュープリセット・簡易物理)。計測は IVION がサポートしているものをすべてサポートし、操作は IVION とほぼ同じにする"
interactive: true
upstream_model:
flow: impl-first
---

# SiteVantage — スペースクリアの形状編集を 8 隅のハンドルと垂直変形・回転の取っ手にする(mmview2 の pchv-ui-02)(機能の修正・改造)

## 1. やりたいこと

方針(2026-11-15 ユーザー決定): main の mmview2 で行った UI・ロジックの改修を site-vantage にも取り込む。mmview2 と挙動が違うところは **mmview2 に合わせる**。IVION の Web/クラウド・SDK の内部・テナント設定・ビルドプロファイルに依るものは取り込まない。

mmview2 の pchv-ui-02(4267ec61c・e5e4fad20、機能設計 §2.20)。前提: [20261115-site-vantage-hide-volume-orientation](../done/20261115-site-vantage-hide-volume-orientation.md)。

- ハンドルを水色の丸 16 px にそろえて上の面にも出す。中点は不透明度 0.4。隅に載せると垂直変形(紫、30 px)と回転(橙、58 px)の取っ手が出て、外れても 1 秒は残る。上面の高さの箱のハンドルは無くす。
- site-vantage の今: 角は四角 12 px で高さの箱がある。
- 元の案は site-vantage 自身のクロップの取っ手なので、`view/crop-layer.ts`・`crop-handle-hover.ts`・`crop-box.ts`(crop.md §9.5・§9.13.2)を流用できる(並びはクロップと逆)。

変える所: `view/hide-volume-handles.ts`・`hide-volume-session.ts`、機能設計 `hide-volume-3d.md` §62.14 と対の試験仕様。

## 2. 影響する層(変更がある層だけチェックして更新する)

- [x] 要件が変わる → `requirements.md` + `test-system.md` を修正(総合試験仕様の追随は SiteVantage の方針で後回し。§4)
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

- 試験仕様の順序(`flow`)と選んだ理由(該当しない場合は「対象外」): impl-first。論点がハンドルと取っ手の見え方と出し入れ(UI)で、mmview2 の手本(4267ec61c・e5e4fad20、pointcloud-hide-volume 機能設計 §2.20)の値をそのまま移すため。
- 壁打ちで合意したこと(該当する場合): 2026-11-22 推奨で決定(ユーザー指示により確認を省略)。いずれも mmview2 の pchv-ui-02 に合わせた。
  - ハンドルは底面と上面の両方に、矩形の隅・多角形の頂点と中点を直径 16 px の水色の丸で出す(中点は不透明度 0.4、選んだ頂点は 0xff3d00 の 20 px に白の 24 px)。上面の中央の高さのハンドルと角の四角はなくす。
  - 隅・頂点に載せると垂直変形(紫 #bb6bd9、外側へ 30 px)と回転(橙 #f2994a、58 px)の取っ手を出し、外れても 1 秒は残す。形・色・大きさ・当たり 12 px・猶予はクロップの箱の頂点のホバーの取っ手と同じで、並びだけ逆。絵(上下の矢印・3/4 周の矢印)はクロップの層の部品を共有する。
  - 当たりの順は 取っ手 → 隅・頂点 → 中点(どれも 12 px)、同じ距離はカメラに近い方。
  - 垂直変形はその隅の面(上面か底面)だけを局所 Z の向きに動かす(隅の局所 Z の線の最近接点。視線と 15° 未満なら画面の上下 × 1 px の m)。高さ 0.01 m 以上・0.001 m に丸める。上面を動かす間だけ水色の上面を塗る。回転は箱の中心を通る局所 Z 軸のまわりに、押した時と今の面の交点の角だけ回し 0.1° に丸め、面と 10° 未満の視線の移動は無視する。
  - すぐ消す契機は mmview2 と同じ(ハンドルを動かし始めた・モードを替えた・セッションを終えた・ポリゴンにした・頂点を消した・隅がカメラの後ろ)。SiteVantage は 2D フロアマップでスペースクリアを編集しないので、mmview2 の「2D マップでドラッグを始めた」は持たない。
  - 案内文(guide.placed)は mmview2 の辞書の新しい文に合わせた。
  - SiteVantage にしか無い部分(パノラマの表示でのセッションの操作、試験の口)は既存の作りを保ち、口に `handles[].face` と `grip` を足し、`dragging` の height を vertical・rotate に替えた。
- 更新したドキュメント(読むべき § の指定に使った INDEX.md の節も): INDEX.md の functional-design/hide-volume-3d.md(§62.14)・hide-volume-session.md(§62.4)・detailed-design/hide-volume-session.md(§62.16・§62.18・§62.19・§62.23)・requirements/hide-volume.md の節から引いた。
  - 要件 requirements/hide-volume.md: REQ-990(高さ・隅・取っ手の箇条)・REQ-1101・REQ-1103・REQ-1115・§4.62・AC-1587・AC-1589・AC-1602・AC-1644 を改め、AC-1653・AC-1654 を足した。
  - 機能設計: hide-volume-session.md §62.4.2(案内文・欄の注記)・§62.4.3(ハンドルと取っ手の操作を書き直し)・§62.4.8(当たりの順・受け手の表)、hide-volume-3d.md §62.14.1・§62.14.4・§62.14.8(ハンドルと取っ手の見た目)・§62.14.10〜§62.14.12、hide-volume.md の方式の表・試験の口・mmview2 との対応の表、pano-map.md §20.3.5 の箇条。UI イメージ ui/hide-volume.drawio・.png(B の隅の丸と取っ手 ⑩、C の上面のハンドル、案内文、凡例 ⑨⑩⑪)。
  - 詳細設計: hide-volume-session.md §62.16(bottomFromDrag・hideFaceZ・垂直変形と回転の式)・§62.18(down・key・hover・prepareFrame・口)・§62.18.1・§62.18.2(新設。取っ手の純関数と出し入れ)・§62.19(層の取っ手と段)・§62.20.3(案内文)・§62.23(口)、hide-volume.md のファイル表と UT の帯の表、hide-volume-fill.md §62.24.6、hide-volume-orientation.md の写像の箇条。
  - 試験仕様: test-unit/hide-volume-8.yml(新設。UT-8680〜UT-8686)、hide-volume-3.yml(UT-7228・UT-7229・UT-7231・UT-7233・UT-7234・UT-7249)、hide-volume-5.yml(UT-7451)、hide-volume-6.yml(UT-7466・UT-7467・UT-7488・UT-7495)、hide-volume-7.yml(UT-8646)、test-unit.yml・test-unit.md のパーツの登録。test-functional/hide-volume-6.yml(新設。FT-4844〜FT-4846)、hide-volume-2.yml(FT-4412・FT-4413・FT-4417)、hide-volume-3.yml(FT-4435)、hide-volume.yml(FT-4400)、hide-volume-5.yml(FT-4828・FT-4830)、pano-marks.yml(FT-2217)、test-functional.md §2.20(口 HH の face と grip・手順 HK・手順 HD の「高さ」)・パーツの表・§4、test-functional.yml の登録。
- **レビュー記録**(機能文書には書かない。規約 §6)
  - 総合試験仕様レビュー(Codex・要件層を変更した場合のみ): 後回し(SiteVantage の方針)。要件を変えたので、追随の要る総合試験は ST-462(傾けた立体のプレビューと「角・高さのハンドル」の px・高さのドラッグ中の塗り)と ST-438(傾けた立体の形状編集の「高さのハンドル」のドラッグ)。新しい AC-1653・AC-1654 の総合試験は未定。
  - 人間の指示による追加の Codex レビュー(無ければ「なし」): なし
- 実物レビュー: ユーザー指示により省略(「実物レビューはスキップして E2E の最後まで完了させて」)。確かめていない推奨の要点: 丸の 16 px と取っ手の 30 px・58 px の大きさと離れ、猶予 1 秒の感触、取っ手の絵の見え方(SwiftShader の E2E の画面でだけ見た)、底面と上面のハンドルが重なる視点(真上・真横)で手前を取る規則の操作感、浅い角度での回転の足切り(10°)と垂直変形の画面の式への切り替え(15°)の感触。確定日: なし(省略)。
- 主な実装(ファイル・コミット): 新規 site-vantage/src/renderer/view/hide-volume-grips.ts(取っ手の純関数)。site-vantage/src/renderer/view/hide-volume-handles.ts(placeHideHandles の底面と上面・face・depth、pickHideHandle の 12 px と手前の規則、HideHandleLayer の 16 px の丸と取っ手、HideSessionInput の取っ手の出し入れ・猶予のタイマー・垂直変形と回転のドラッグ・面ごとの平面)、hide-volume-session.ts(bottomFromDrag・hideFaceZ)、crop-layer.ts(取っ手の絵と太さの書き出し)、src/shared/test-probe.ts と app/viewport.ts(口の face・grip・dragging)、i18n の guide.placed。テスト test/renderer/view/hide-volume-grips.test.ts(新規)・hide-volume-handles.test.ts・test/shared/test-probe.test.ts・test/main/test-hooks.test.ts・test/renderer/app/hide-volume-sources.test.ts。E2E e2e/hide-volume-grips.spec.ts(新規)・e2e/support/hide-volume.ts(取っ手の参照・手順 HK・HEIGHT を取っ手に・口 HS を sv・sb・st の読みにする siteSession)・hide-volume-2・hide-volume-3・pano-occlusion の該当ケース。コミットはオーケストレータが行う。
- 詳細設計からの申し送り(落ちる既存ケース・再実施が要るケース等。設計書には書かない): 口の `dragging` から height が無くなり、`handles` に face が入ったので、口を読む E2E は 8 隅・vertical を前提にした。e2e/support/hide-volume.ts の session()・mustSession() を sv・sb・st(サイト座標)の読みに替えたので、向きのタスク(20261115-site-vantage-hide-volume-orientation)の後 untested のまま古くなっていた hide-volume-2.spec.ts などのケース(FT-4410〜FT-4428 の残り)は、この読みで通るかを次に流すときに確かめる。FT-4828・FT-4830 は E2E の見本が無く untested のまま。
- **実施記録**(結果の正は `test-*-results.yml`)
  - 再試験の結果(レベル別: 実施日 / 環境 / 実効レンダラ / pass・fail・blocked 件数):
    - 単体: 2026-11-22 / ローカルの devcontainer・vitest / — / 変えた・足したケース 21 件(UT-6882・UT-7228・UT-7229・UT-7231・UT-7233・UT-7234・UT-7248・UT-7249・UT-7451・UT-7466・UT-7467・UT-7488・UT-7495・UT-8646・UT-8680〜UT-8686)すべて pass。全件 `npx vitest run` は 504 ファイル 7777 件中 fail 4(既知の UT-6864・UT-7486・UT-2394・UT-2784 だけ)。`npm run typecheck` と e2e の tsc はエラー 0。
    - 機能(E2E): 2026-11-22 / ローカルの devcontainer・偽 IVION(ドールハウス棟・地図棟) / ANGLE SwiftShader / 9 件(新設 FT-4844〜FT-4846、変更 FT-4400・FT-4412・FT-4413・FT-4417・FT-4435・FT-2217)で pass 9・fail 0・blocked 0。1 回目は FT-4413(向きのタスクで古くなっていた sv の読みと座標系のラジオの期待)・FT-4845(回転の目標の px を隅の動きで近似して 13.8°)・FT-4400(手順 HM の高さで上面の隅 0 が画面の外)の 3 件が spec の誤りで落ち、spec を直した 2 回目で pass。
  - 実施しなかった範囲(対象外・blocked の原因別内訳)とその理由(無ければ「なし」): 総合試験(後回しの方針)。E2E の全件回帰(主なケースだけの方針)。FT-4828・FT-4830(仕様を変えたが E2E の見本が無い)。kke の実環境の spec(使わない方針)。
- ドキュメント量: `lint_docs.py` は error 14・warning 0(14 件はどれも既知のサイズ超過で、このタスクで新たに上限を超えたファイルは無い)。機能フォルダの増分は約 48 KB(PNG を除き、生成物の INDEX.md を含む。新しい試験仕様のパーツ 2 本(単体 7 件・機能 3 件)と、機能設計 §62.4.3 の取っ手の出し入れ・垂直変形・回転の規則、詳細設計 §62.18.2 の取っ手の節を足したため)。
- 積み残し・派生タスク: 総合試験仕様の追随(ST-462・ST-438、AC-1653・AC-1654 の ST)と Codex のレビュー(後回し)。実物レビュー(省略した推奨の確かめ)。FT-4828・FT-4830 の E2E の見本。
