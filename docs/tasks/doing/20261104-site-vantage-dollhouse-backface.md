---
id: 20261104-site-vantage-dollhouse-backface
type: feature-modify
title: SiteVantage — ドールハウスを「法線で裏側から見ている点を描かない表示」に改め、天井の切り取りを「階の切り取り」として分ける
feature: site-vantage
target: site-vantage/(renderer の 3D 表示・点の材質・復号の worker・右パネル・中央パネルの切り替え)
status: doing
created: 2026-11-04
issue: "2026-11-04 のユーザー指摘「ドールハウスの意味が違う。点の裏側(法線から判断)から見ているときは、その点を描かない(透明にする)のをドールハウスビューと呼んでいた」"
interactive: false
upstream_model: opus
flow: impl-first
---

# SiteVantage — ドールハウスを法線による裏側の点の非表示に改める(機能の修正・改造)

## 1. やりたいこと

今の「ドールハウス」(20261103-site-vantage-dollhouse)は、天井の高さで点を切り、階を選び、外から見回すカメラに替える表示になっている。ユーザーの意味の「ドールハウス」は、点の法線から判断して裏側から見ている点を描かない(透明にする)表示である。これに改める。作業は `site-vantage-dollhouse-normals` ブランチ(worktree `.claude/worktrees/sv-dhnormal`)で行う。

## 2. 決定事項(ユーザーの方針と、推奨案で決めるもの)

ユーザーの方針:

- IVION から取るデータに関わるので、本物の IVION(kke の「RVCテスト２」)で点群が法線を持つかと、その形を先に確かめる。
- 進め方は V 字(要件 → 機能設計 → 詳細設計 → 単体と正常系の機能試験の仕様 → 実装 → 単体の全件 → 正常系の E2E の見本 → 本物での確かめ)。異常系・負荷・総合試験仕様・Codex のレビューは後回し。
- 推奨案がある判断は推奨案で決め、記録に書く。
- 点群の描画(`cloud-view.ts` のシェーダ)は最小の変更にする(別の担当が sv-maptiles で 2D マップ・パノラマの印・点群のクリックを直しているため)。
- 追加の指示(同じタスクで入れる): 「点群の表示の仕方で、点のサイズ固定以外に『減衰』を選択できるようにして。減衰をデフォルトにして」「減衰は potree や IVION の実装を参考にして」「点群表示の背景色は黒にして。あと色を設定できるようにして」。

推奨案(本タスクで決める。§4 に結果を書く):

- ドールハウス: 点の法線とカメラから点への向きの内積で、裏側から見ている点を描かない。判定はシェーダで点ごとに行い、閾値は 0 付近に少し余裕を持たせる。法線の無い点は描く。
- 法線が点群に無いときは、読み込んだノードごとに近い点から法線を推定する(worker の中で PCA の最小固有ベクトル)。向きはパノラマの撮影位置かデータセットの走査の中心のほうを表にする。
- 上部の「通常 / ドールハウス」の切り替えはそのまま使い、意味だけを変える。
- 天井の高さで切る・階を選ぶ機能は「階の切り取り」として残し(既定は切り)、右パネルに置き、ドールハウスと同時に使えるようにする。外から見回すカメラ(オービット)も表示の種類から切り離す。
- 要件・設計の用語を正し、ja / en の辞書の文言もそろえる。

## 3. フェーズ(上から順に。完了したら [x])

- [x] 1. 本物の IVION で法線の有無と形を確かめる(読み取りだけ)
- [x] 2. 要件・機能設計・詳細設計の改め — 要件 §3.11(REQ-70〜75)・REQ-11・REQ-33・AC-140〜158、機能設計 §11・§2.5.2・§2.6、詳細設計 §12(§12.12〜§12.14 を足す)、UI 図 `ui/dollhouse.drawio`
- [x] 3. 単体試験仕様と正常系の機能試験仕様 — `test-unit/dollhouse-normals.yml`(UT-1061〜1076・UT-W608〜W609)と既存のケースの改め、`test-functional/dollhouse.yml`(FT-1600〜1607)
- [x] 4. 実装 → 単体試験
- [x] 5. 正常系の E2E の見本(偽 IVION の法線つきの部屋)と本物の kke の見本
- [ ] 6. (後でまとめて)総合試験仕様・Codex レビュー・異常系と負荷の試験

## 4. 記録

- 試験仕様の順序(`flow`)と理由: impl-first。見え方(閾値・推定の精度)は実物で判断するため。
- 本物の IVION の形(2026-11-04、kke の「RVCテスト２」、読み取りだけ): 8 データセットすべての `cloud/metadata.json` の `attributes` が `position`(int32 × 3)・`rgb`(uint16 × 3)・`normal_oct16`(uint8 × 2、size 2)。BROTLI の解凍後は属性ごとの連続配置で 1 点 26 バイト、`normal_oct16` は Morton でなく点の順の 2 バイト。八面体の符号化(Potree の NORMAL_OCT16)で、向きはデータセット座標、近い 16 点の主成分の面の向きとの差は密なノードで中央値 2〜6°。法線はスキャナの側(部屋の内側)を向く(床 +z・天井 −z)。`cloud_attributes/` に法線だけのファイルは無い(404)。
- IVION の Web のビューワ 12.1.6(`frontend-api` が返す配信の束を読み取りだけで読んだ): 点群の設定の「Hide walls & ceilings」が `useCameraNormalFiltering` を入れ、頂点シェーダが `dot(normalize(mvPosition.xyz), normalize(normalMatrix * normal)) > 0.0` の点を捨てる。点の大きさは FIXED・ATTENUATED・ADAPTIVE で透視の既定は ATTENUATED・大きさ 0.7、減衰の選択欄は 0.01〜1(0.01 刻み)、材質の size = 値 ÷ 根の spacing ÷ 23、シェーダは size × spacing × projFactor を既定の 2〜50 px に挟む。
- 決定(推奨案で決めたもの):
  1. 法線は点群の属性 `normal_oct16` から読む。本物がすべて持つので、法線の推定(PCA)は作らない。属性の無いデータセットはドールハウスでも全部描く(既知の制約に残す)。推定の値のキャッシュも作らない。
  2. 判定は IVION と同じ式で、閾値だけを 0.1(IVION は 0)にした。真横から見る点を残して壁の縁の穴を減らすため。法線の無い点・ノードは描く(ノードごとの `uNormals`)。
  3. ドールハウスの入切で視点を動かさない。オービットは中央パネルの別の入切「オービット」にし(以前のドールハウスのカメラをそのまま使う)、天井の高さの切り取りは右パネルの「階の切り取り」(既定は切り)にした。3 つは互いに独立。保存の行は `{mode, camera?: 'orbit', cut?: true, ceiling?}` で、以前の形の行もそのまま読める(オービットと階の切り取りは切りとして読む)。
  4. コードの名前: 表示の種類の `mode` はドールハウスの意味のまま、カメラは `setViewMode` → `setCamera`・`dollhouseView` → `orbitView` に改めた。`DollhouseService` と `ceiling` の名前は残した(使う所が多いため。設計書に読み替えを書いた)。
  5. 点の大きさの方式は IVION の Fixed / Attenuated にそろえ、既定は減衰。減衰の点の幅は 値 ÷ 23 m(既定 0.7 で約 3 cm)、px は 0.5 × 高さ × P11 ÷ 奥行き を 2〜50 px × 画素比に挟む。平行投影(体積の平面図)は固定で描く。固定と減衰の大きさは別に覚える(設定 `pointSize`・`attenuatedPointSize`・`pointSizeMode`)。オーケストレータの案の「ノードの段の間隔を基準にする」は IVION では ADAPTIVE に当たるので、IVION の減衰にそろえることを優先して持たない(残り)。
  6. 背景色は設定 `background`(既定 `#000000`)で、テーマに連動させない。右パネルに色の選択・プリセット 4 つ(黒・濃い灰・灰・白)・既定に戻す。重ねる文字と印は札と縁取りで出ているので、背景色で文字の色は替えない(白い背景の画面で道具の札と状態行が読めることを見た)。
  7. 試験の口 `dollhouse()` に、描いている点のうち法線を持つ点と今の視点で裏側の点の数(`withNormals`・`backfacing`)を足した(CPU で同じ式で数える。呼んだ時だけ)。
- 実装で見つけて直したもの: 「オービット」のボタンが押した見た目にならなかった(`.modes` の枠の外だった)ので、枠に入れた。
- 2026-11-04 に origin/site-vantage(2D マップの作業 1c44d2ce2)を取り込んだ。衝突は 3 つ(`detailed-design/measure.md` のカーソルと体積の行き来の行、`e2e/kke.spec.ts` の見本、`test/main/settings-store.test.ts` の既定の設定)で、両方を生かして解いた。

### 4.1. 試験の結果(2026-11-04、取り込みの後)

- vitest の全件: 5,223 件のうち 5,219 件が合格。落ちた 4 件は今回の変更と関係しない: UT-2394・UT-2784(IFC の出力が無い)、UT-2475・UT-1902(負荷。単独の再実行で合格)。足した UT-1061〜UT-1076・UT-W608〜W609 は全件合格。
- 型チェック(`npm run typecheck` と `tsc -p e2e/tsconfig.json`)は 0 件、`npm run build` は成功。
- 正常系の E2E(`env -u RVC_TEST_PASSWORD_DEV -u RVC_TEST_PASSWORD_DEV04 xvfb-run -a npx playwright test` で dollhouse・samples・ft-view・cache・crop・ft-crop・measure・volume・pano-map、`--grep-invert FT-53`): 60 件のうち 58 件が合格。落ちた 2 件: 点の大きさと背景色の見本(取り込みで 3D 表示が低くなり、左上の隅が点に重なった。背景の判定を最も多い色に直して再実行で合格)、FT-416(既知。単独の再実行で合格)。取り込みの前の回では samples の UT-364 の回帰が 1 回落ち、取り込みの後の回では合格。
- 既存の機能試験の改め: FT-12(3D の背景をテーマから切り離したので、期待を黒に改めた)、FT-14・FT-63 と ft-failure・ft-instance の点の大きさの操作(既定が減衰になったので、固定にしてから px を操作する)。FT-12・FT-14・ft-failure・ft-instance は今回は流していない。
- 本物の kke(`e2e/kke.spec.ts` の 4 本)は全件合格。ドールハウスでは描いている 510 万点のうち今の視点で裏側の 237 万点を描かず、中央の半分の画素の 65% が替わった(天井が消えて部屋の中が見える)。
- 文書の検査: check_docs_yaml・check_unit_test_ids・check_design_refs・check_code_refs・check_code_doc_refs・check_doc_links・check_i18n_key_refs・check_test_env_features・check_test_results は 0 件。check_spec_source_paths・check_sdk_internal_reach の失敗は ng-apps の node_modules が無いことによる(この変更と関係しない)。

### 4.2. 残りの作業

- 法線の属性を持たないデータセットでの法線の推定(PCA)と、そのキャッシュ。
- 計測のピック・断面を、ドールハウスで描かない裏側の点を拾わないようにそろえる(今は拾う。機能設計 §11.12)。
- IVION の ADAPTIVE(段の間隔に応じた点の大きさ)。
- IVION の Web のビューワの「Fixed」の画面と「Hide walls & ceilings」の画面は、ソフトウェアの GL の重さで設定の画面の操作と撮影が時間切れになり、残せなかった(Attenuated の既定の画面だけを残した)。
- 機能試験の結果ファイルへの FT-1600〜1607 の記録、FT-12・FT-14・FT-63 の再試験(試験実行者の担当)。
- フェーズ 6(総合試験仕様・Codex レビュー・異常系と負荷)。

