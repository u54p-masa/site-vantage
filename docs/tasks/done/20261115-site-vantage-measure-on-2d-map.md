---
id: 20261115-site-vantage-measure-on-2d-map
type: feature-modify
title: SiteVantage — 2D の床マップの上で計測を見られ・置けるようにする(IVION と同じ)
feature: site-vantage
target: site-vantage
status: done
created: 2026-11-15
issue: "2026-11-15 ユーザー依頼: main で行われた UI やロジックの改修・改善を site-vantage にも取り込む(特にプロジェクトエクスプローラ・スペースクリア・ビュープリセット・簡易物理)。計測は IVION がサポートしているものをすべてサポートし、操作は IVION とほぼ同じにする"
interactive: true
upstream_model:
flow: impl-first
---

# SiteVantage — 2D の床マップの上で計測を見られ・置けるようにする(IVION と同じ)(機能の修正・改造)

## 1. やりたいこと

方針(2026-11-15 ユーザー決定): 計測は **IVION がサポートするものをすべてサポートし、操作は IVION とほぼ同じにする**。IVION に無い site-vantage 独自の種類(角度・方位角・断面・3 点の円)は**残して IVION の種類の後ろに並べる**(キーは割り当てない)。パノラマ表示・2D マップでの計測、書き出し(CSV・DXF・PDF)、ヤード・ポンド法も範囲に入れる。IVION の文書に書かれていない細部(スナップ・直交の表示・水平/鉛直の射影・円の値)は、**設計の前に実機の IVION(mmview2 の試験環境)で操作して確かめる**。

前提: [20261115-site-vantage-measure-ivion-tools](../done/20261115-site-vantage-measure-ivion-tools.md)。

- IVION は 3D(パノラマ・点群)と 2D マップの両方で測れ、右下の副ビューか 3D/2D の切り替えで 2D でも見られる。site-vantage の 2D の床マップ(`app/floor-map*.ts`・`view/floor-map-geom.ts`)には計測が無い。
- 床マップに保存済みの計測を描き、床マップの上で点を置いて測れるようにする(高さの扱いは IVION で確かめる)。

文書: 要件 REQ-80〜87、機能設計 §12 と床マップの節、詳細設計、試験仕様。

## 2. 影響する層(変更がある層だけチェックして更新する)

- [x] 要件が変わる → `requirements.md` + `test-system.md` を修正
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

- 試験仕様の順序(`flow`)と選んだ理由(該当しない場合は「対象外」): impl-first。論点が地図の上の描き物とクリックの振り分け(UI)で、動くもので確かめてから機能試験仕様を固めたいため。
- 壁打ちで合意したこと(該当する場合): 2026-11-22 推奨で決定(ユーザー指示により確認を省略)。IVION の実物には触れず、mmview2 の文書から決めた。mmview2 の共有計測の文書(shared-measurement 機能設計 s04b)に IVION は 2D マップにも計測の層を持つとあり、描くことは IVION と同じ。一方、mmview2 の高さ別表示の試験の観察(height-visualization 要件 §3.6・機能設計 s02c)では IVION の地図ビューは計測中のクリックで点を置かずパノラマを移すとあり、タスクの「床マップの上で点を置いて測れるようにする」とずれる。タスクの方針を採って点を置けるようにし、パノラマの印のクリックだけは移動のまま残した(パノラマの表示で測りながら地図で移る使い方(§12.15.2)も保つ)。
  - 描く: 表示を入れている計測のうち、点が 1 つでも出している階にあるもの(階の無いサイトは全部)と、置いている途中の計測(階によらず)。3D 表示の描画の列(`drawList`)を地図の換算のカメラで上から見た形にし、色・太さ・ラベルは 3D 表示と同じ。描く順は視点の扇の後、クロップの箱の取っ手とスペースクリアの前。
  - 置ける種類: 高さの差を測る種類(縦の 4 種と直交)の他の 12 種。置けない種類を選んでいる間の地図は道具を選んでいないときと同じ(クリックで視点・パノラマを移す)。
  - 高さ: 置いている途中の計測の最後の点の高さ。最初の点は、出している階のその位置に最も近いパノラマの床の位置(`scs_floor_location`。階の `scs_z_min` はスラブの下で床に合わないため)、パノラマが無ければ階の床、階も無ければ 0。横の種類は 1 点目の高さへ寄せる。
  - 操作: 地図のクリック(3 px 以内)で点を置き、パノラマの印は移動、POI の印は当たりにしない。終え方・Backspace・Escape・始点のクリックは 3D 表示と同じ(キーは共通)。3D 表示と地図で点を混ぜて置ける。地図のダブルクリックは POI への移動にしない。置ける間は候補の黄の輪と仮の線を描き、カーソルは十字。
  - 選ぶ: 道具を選んでいない間、地図のラベルのクリックで計測を選ぶ(POI・パノラマの印より先。画面から拾うモードでは取り込み先へ)。ラベルの外のクリックで選びを解かない。
  - 地図での点のドラッグは受けない(3D 表示で行う)。計測の編集の操作は並行の measure-ivion-edit-ops の範囲で、measure-controller.ts は口 `placeAt` と知らせ `placing` を足すだけにした。
- 更新したドキュメント(読むべき § の指定に使った INDEX.md の節も): INDEX.md で計測(要件 §3.12・§3.71、機能設計 §12、詳細設計 §13)とフロアマップ(機能設計 §20.5.3・§20.5.4・§20.5.8・§62.7、詳細設計 §21.4.7・§62.27)を引いた。要件 `requirements/measure-map.md`(新規。§3.72 REQ-1175・REQ-1176、§5.72 AC-1780〜AC-1784、§6.72)、`requirements/measure-ivion.md` の §6.71、`requirements.md` の目次と §6 の計測の分。機能設計 `functional-design/measure-map.md`(新規。§12.17)と `ui/measure-map.drawio`・`ui/measure-map.png`(新規)、`functional-design/measure.md` の §12 冒頭・§12.12・§12.13・§12.15.2、`functional-design/pano-map.md` の §20.5.3・§20.5.4、`functional-design.md` の目次。詳細設計 `detailed-design/measure-map.md`(新規。§13.17)、`detailed-design/measure.md` のファイル表・§13.12、`detailed-design/pano-map.md` の §21.4.7、`detailed-design.md` の目次。単体試験仕様 `test-unit/measure-map.yml`(新規、UT-9061〜UT-9070)と `test-unit.yml` の meta.parts・実行の対象。機能試験仕様 `test-functional/measure-map.yml`(新規、FT-4975〜FT-4977)と `test-functional.yml` の meta.parts。README §2、INDEX.md の作り直し。
- **レビュー記録**(機能文書には書かない。規約 §6)
  - 総合試験仕様レビュー(Codex・要件層を変更した場合のみ): 後回し(SiteVantage の方針)。追随の要る ST: REQ-1175・REQ-1176 と AC-1780〜AC-1784 の総合試験は未定(受入シナリオの新設が要る)。
  - 人間の指示による追加の Codex レビュー(無ければ「なし」): なし
- 実物レビュー: ユーザー指示により省略(「実物レビューはスキップして E2E の最後まで完了させて」)。確かめていない推奨の要点: 地図で点を置けること自体(IVION の地図ビューは置かないという mmview2 の観察とのずれ)、置けない種類(縦の 4 種と直交)、最初の点の高さをパノラマの床にすること、道具を選んでいる間もパノラマの印で移れること、POI の印を当たりにしないこと、地図での点のドラッグを持たないこと、ラベルの札の見た目(canvas に描くので 3D 表示の HTML の札とわずかに字の形が違いうる)。確定日: 2026-11-22(省略として)。
- 主な実装(ファイル・コミット): 新規 `site-vantage/src/renderer/view/map-measure.ts`(`placeableOnMap`・`mapMeasureCamera`・`mapMeasures`・`mapPointHeight`・`mapPoint`・`onFirstMarker`・`drawMapMeasure`・`hitMapMeasureLabel`・`MAP_MEASURE_STYLE`)。`src/renderer/view/measure-controller.ts`(`placeAt`、知らせ `placing`)、`src/renderer/services/measure.service.ts`(`placing`・`placingChanged`)、`src/renderer/app/viewport.ts`(`floorHost.measureClick`・`placing` の配線)、`src/renderer/app/floor-map.ts`(`FloorMapHost.measureClick`・`#drawMeasure`・`#measurePointAt`・`#click`・`double`・ホバー・カーソル)、`src/renderer/services/floor-map.service.ts`(`FloorMapMeasureDrawn`)、`src/shared/test-probe.ts`(`FloorMapProbe.drawn.measure`)。試験は `test/renderer/view/map-measure.test.ts`・`test/renderer/app/map-measure-sources.test.ts`(新規)、`e2e/measure-map.spec.ts`(新規)。コミットはこの worktree のブランチの 1 本。
- 詳細設計からの申し送り(落ちる既存ケース・再実施が要るケース等。設計書には書かない): 口 F の drawn に measure が増えた(既存の spec は drawn のキーを列挙していないので影響しない)。§12.15.2 の「道具を選んでいる間もフロアマップのクリックでパノラマを移れる」を「印のクリックで移れる・印の外は点を置く」に改めた(これを試す既存の機能試験は無い)。並行の measure-ivion-edit-ops が measure-controller.ts の `#apply` を組み替えるときは、前後の `snapshot().placing` の比べと `events.placing` を残すこと。地図の撮影(要素・ページとも)は撮る間にカーソルが地図を出たと扱われて候補の輪が消えるので、候補は canvas の画素で見た。
- **実施記録**(結果の正は `test-*-results.yml`)
  - 再試験の結果(レベル別: 実施日 / 環境 / 実効レンダラ / pass・fail・blocked 件数):
    - 単体: 2026-11-22 / devcontainer の worktree(node_modules は /workspace/site-vantage の symlink)/ vitest / 新設 10 件(UT-9061〜UT-9070)すべて pass(1 回目)。全件の `npx vitest run` は 524 ファイル・7,983 件のうち fail 2 件(既知の UT-2394・UT-2784 だけ)。origin/site-vantage を取り込んだ後も 525 ファイル・8,002 件のうち fail 2 件(同じ既知の 2 件だけ。取り込みで `FrameClock.request` の戻りの型に合わせて試験の偽を直した)。`npm run typecheck` は通る。e2e の tsc は既存の hide-volume-placement.spec.ts の型エラーだけで、新しい spec にエラーは無い。
    - 機能(E2E): 2026-11-22 / devcontainer の worktree・偽 IVION(地図棟)/ SwiftShader / 新設 FT-4975〜FT-4977 の 3 件 pass(1 回目で pass。候補の輪の見え方を撮影でなく画素で見るよう spec を直した後にもう一度流して pass)。地図の回帰として hide-volume-map.spec.ts の FT-4895〜FT-4897 と map-poi.spec.ts の見本も pass。
  - 実施しなかった範囲(対象外・blocked の原因別内訳)とその理由(無ければ「なし」): 全件の E2E の回帰は行わない方針で流していない。パノラマの表示の間の地図での点の置き(点群の表示と同じ経路)、地図を回した状態での置き(換算は同じ affine)、英語の画面と Windows、IVION の実物では確かめていない。総合試験は後回し。
- ドキュメント量: `lint_docs.py` の結果(error 14。すべて既知のサイズ超過で、このタスクで上限を超えたファイルは無い。`functional-design/measure.md` は 45 KB 台、`detailed-design/measure.md` は 48.5 KB なので、§12.17・§13.17 は新しいパーツに置いた)/ 機能フォルダの増分 約 36 KB(INDEX.md と図を除く。新しいパーツ 5 本(要件・機能設計・詳細設計・単体・機能試験)と、既存の文書の参照の数行)。
- 積み残し・派生タスク: 実機の IVION で、地図ビューで計測の点を置けるか・置く点の高さ・印のクリックの扱いを確かめて合わせる。地図での点のドラッグと計測の移動(measure-ivion-edit-ops と合わせて)。総合試験の受入シナリオ(REQ-1175・REQ-1176)と Codex のレビューは後回し。
