---
id: 20261115-site-vantage-hide-volume-map-edit
type: feature-modify
title: SiteVantage — スペースクリアを 2D マップの上で編集できるようにする(mmview2 の pchv-ui-05)
feature: site-vantage
target: site-vantage
status: done
created: 2026-11-15
issue: "2026-11-15 ユーザー依頼: main で行われた UI やロジックの改修・改善を site-vantage にも取り込む(特にプロジェクトエクスプローラ・スペースクリア・ビュープリセット・簡易物理)。計測は IVION がサポートしているものをすべてサポートし、操作は IVION とほぼ同じにする"
interactive: true
upstream_model:
flow: impl-first
---

# SiteVantage — スペースクリアを 2D マップの上で編集できるようにする(mmview2 の pchv-ui-05)(機能の修正・改造)

## 1. やりたいこと

方針(2026-11-15 ユーザー決定): main の mmview2 で行った UI・ロジックの改修を site-vantage にも取り込む。mmview2 と挙動が違うところは **mmview2 に合わせる**。IVION の Web/クラウド・SDK の内部・テナント設定・ビルドプロファイルに依るものは取り込まない。

mmview2 の pchv-ui-05(ffbfa7972・2f9296897、機能設計 §2.23)。前提: [20261115-site-vantage-hide-volume-orientation](../done/20261115-site-vantage-hide-volume-orientation.md)。

- 編集中の 1 つを地図に描き(水色の線 2 px・塗り 0.12)、隅の変形・内側のドラッグの移動・橙の回転の取っ手を使える。垂直や傾けた形は輪郭だけを描き、移動と回転だけできる。移動・回転のギズモも地図に出す。
- site-vantage の今: 機能設計 §62.7 で「描かない」としている。

変える所: `app/floor-map.ts`(`drawCropHandles` と同じ作り)、`view/map-crop.ts`・`floor-map-geom.ts` を流用、機能設計 §62.7 と対の試験仕様。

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

- 試験仕様の順序(`flow`)と選んだ理由(該当しない場合は「対象外」): impl-first。論点が地図の上の描き物と操作(UI)で、mmview2 の手本(ffbfa7972・2f9296897、pointcloud-hide-volume 機能設計 §2.23・詳細設計 §4.25)の値をそのまま移すため。
- 壁打ちで合意したこと(該当する場合): 2026-11-22 推奨で決定(ユーザー指示により確認を省略)。いずれも mmview2 の pchv-ui-05 に合わせた。
  - 地図に出すのは作成・編集中の 1 つだけ。置いた時点からセッションの終わりまで、出している階によらず、地図の描き物の最も上(視点の扇・クロップの箱の取っ手より上)に描く。作成・編集中でない立体は今までどおり描かない。
  - 見た目と値は mmview2 と同じ(水色 #00e5ff の線 2 px・塗り 0.12、隅・頂点 16 px、中点 0.4、選んだ頂点 #ff3d00 の 20 px に白の 24 px、橙の回転の取っ手 半径 10 px を付け根から 30 px・黄の結ぶ線 1.5 px、載せている間とドラッグ中は縁を白の 2 px)。垂直・傾けた立体は全部の頂点の凸包の輪郭と回転の取っ手だけ(取っ手の向きは局所 +Y、上から見て 0.1 未満なら局所 +Z)。
  - 当たりの順は 回転の取っ手 → 隅・頂点 → 中点(どれも 12 px)→ 内側(線の上 1 px を含む)で、クロップの箱・地図の印・パンより先に見る。右ドラッグ・Shift + 左ドラッグ(SiteVantage にしか無い地図の回転)とホイールは地図のまま。
  - 操作の規則は 3D 表示のハンドルと同じ関数を使う(SiteVantage の 3D の隅は丸めないので、地図の隅も丸めない。mmview2 の「0.001 m に丸める」とはここだけ違う)。内側は 5 px を超えてから移動、動かさず 1 秒未満で離せば地図の通常のクリック。回転は 0.1° に丸め、中心から 1 mm 未満は無視。Esc・取り消しでそのドラッグだけ戻す。換算は押した時点の地図の見え方で行う(mmview2 の 2f9296897 の直しと同じ考え方)。
  - 地図でドラッグを始めると 3D 表示の隅の取っ手を消し、ドラッグは 3D 表示と地図で同時に 1 つ(`HideVolumeService.mapDrag` を 3D 表示の持ち手が読む)。頂点の選択は共有で、地図で選んだ頂点も Delete で消せる。カーソルは変えない。
  - **移動・回転のモードのギズモは地図に出さない**(mmview2 との差)。SiteVantage の 2D フロアマップは 3D モデルのギズモも持たず、地図用のギズモを新しく作るのは範囲が大きいため。地図はこのモードで輪郭だけを出す。
  - UI イメージは mmview2 の図 pc-hide-map-rect を写して ui/hide-volume-map.drawio にし、多角形と垂直・傾けた立体は mmview2 の図を指した。
- 更新したドキュメント(読むべき § の指定に使った INDEX.md の節も): INDEX.md の functional-design/hide-volume.md(§62.7・§62.10)・hide-volume-session.md(§62.4.3・§62.4.8)、detailed-design/hide-volume.md(§62.9)・hide-volume-session.md(§62.18・§62.18.2)、requirements/hide-volume.md の行から引いた。
  - 要件 requirements/hide-volume.md: REQ-995 を「2D フロアマップでの表示と編集」に書き直し、AC-1415 を「作成・編集中でなければ」に改め、AC-1700〜AC-1702 を足した。
  - 機能設計: hide-volume.md §62.7 を書き直し(見せるもの・見た目・当たり・操作・同期・mmview2 との差)、§62.10 の対応の表 2 行。hide-volume-session.md §62.4.3 のすぐ消す契機、§62.4.8 の地図の行。UI イメージ ui/hide-volume-map.drawio・.png(新設)。
  - 詳細設計: detailed-design/hide-volume-map.md §62.27(新設のパーツ)と detailed-design.md の索引、hide-volume.md のファイル表・§62.9・対応の表・UT の帯、hide-volume-session.md §62.18 の down と §62.18.2 のすぐ消す契機、pano-map.md §21.4.7 の `<sv-floor-map>` の箇条。
  - 試験仕様: test-unit/hide-volume-9.yml(新設。UT-8821〜UT-8827)、hide-volume-6.yml(UT-7489 を obsolete)、test-unit.yml・test-unit.md のパーツの登録。test-functional/hide-volume-6.yml(FT-4895〜FT-4897 を足した)、hide-volume-4.yml(FT-4446 の題と期待)、test-functional.md §2.20(口 MH・地図棟のケース・パーツの説明)。
- **レビュー記録**(機能文書には書かない。規約 §6)
  - 総合試験仕様レビュー(Codex・要件層を変更した場合のみ): 後回し(SiteVantage の方針)。要件を変えたので、REQ-995 と AC-1415・AC-1700〜AC-1702 の総合試験(今は「未定」)の新設・追随が要る。
  - 人間の指示による追加の Codex レビュー(無ければ「なし」): なし
- 実物レビュー: ユーザー指示により省略(「実物レビューはスキップして E2E の最後まで完了させて」)。確かめていない推奨の要点: 地図のギズモを持たないこと(移動・回転のモードは地図で輪郭だけ)、回転の取っ手と隅の大きさ・30 px の離れの見え方(SwiftShader の E2E の画面でだけ見た)、内側の 5 px のしきい値と地図のクリックの取り合い(SiteVantage の地図のクリックの判定は 3 px)、地図の回転(右ドラッグ)とスペースクリアの操作の取り合い、地図の隅を丸めないこと。確定日: なし(省略)。
- 主な実装(ファイル・コミット): 新規 site-vantage/src/renderer/view/map-hide-volume.ts(純関数)。src/renderer/app/floor-map.ts(`drawHideVolume`・`drawRotateArrow` の共有・`#hideHit`・`#beginHideDrag`・`#moveHide`・`#cancelHideDrag`・口 `drawn.hide`)、services/floor-map.service.ts(`FloorMapHideDrawn`)、services/hide-volume.service.ts(`mapDrag`)、view/hide-volume-handles.ts(口 `mapDragging`)、app/viewport.ts(`mapDragging` の配線と描き直しの effect)、src/shared/test-probe.ts(`FloorMapProbe.drawn.hide`)。テスト test/renderer/view/map-hide-volume.test.ts(新規)・hide-volume-handles.test.ts(UT-8827)・test/renderer/app/hide-volume-sources.test.ts(UT-8826、UT-6864 の地図の行、UT-7489 を外した)。E2E e2e/hide-volume-map.spec.ts(新規)、e2e/hide-volume-4.spec.ts(FT-4446 の期待)。コミットはこの worktree のブランチ。
- 詳細設計からの申し送り(落ちる既存ケース・再実施が要るケース等。設計書には書かない): 口 F の drawn に hide が増えたので、drawn のキーに hide の付く項目が無いことを見ていた FT-4446 の期待を「drawn.hide が null」に改めて流し直した。UT-7489(地図がスペースクリアを持たないこと)は obsolete にし、UT-6864 の「地図が HideVolume を持たない」の照合を逆にした。クロップ中にスペースクリアの形状編集をすると、地図では形の内側がクロップの箱より先に当たる(3D 表示はセッション中クロップの取っ手を退かせるのと同じ向き)。
- **実施記録**(結果の正は `test-*-results.yml`)
  - 再試験の結果(レベル別: 実施日 / 環境 / 実効レンダラ / pass・fail・blocked 件数):
    - 単体: 2026-11-22 / ローカルの devcontainer(worktree)・vitest / — / 新設 7 件(UT-8821〜UT-8827)すべて pass。全件 `npx vitest run` は 508 ファイル 7841 件中 fail 8: 既知の 4 件(UT-6864・UT-7486・UT-2394・UT-2784)と、負荷でのタイムアウトの 4 件(UT-1622・UT-180 a / c・UT-1385。単独の再実行で 3 ファイル 151 件 pass)。`npm run typecheck` と e2e の tsc はエラー 0。
    - 機能(E2E): 2026-11-22 / ローカルの devcontainer(worktree)・偽 IVION(地図棟) / ANGLE SwiftShader / 4 件(新設 FT-4895〜FT-4897、期待を改めた FT-4446)で pass 4・fail 0・blocked 0。どれも 1 回目で pass。
  - 実施しなかった範囲(対象外・blocked の原因別内訳)とその理由(無ければ「なし」): 総合試験(後回しの方針)。E2E の全件回帰(主なケースだけの方針。地図とクロップの箱の既存のケースは流していない)。kke の実環境の spec(使わない方針)。パノラマの表示の間の地図の編集(点群の表示と同じ経路なので流していない)。
- ドキュメント量: `lint_docs.py` は error 14・warning 0(14 件はどれも既知のサイズ超過で、このタスクで新たに上限を超えたファイルは無い。detailed-design/hide-volume.md は上限の直前なので §62.9 を新しいパーツへの参照に縮め、詳細は §62.27 のパーツに置いた)。機能フォルダの増分は約 32 KB(PNG と drawio を除き、生成物の INDEX.md を除く。新しい詳細設計のパーツ §62.27、単体 7 件・機能 3 件の試験仕様、機能設計 §62.7 の書き直しのため)。
- 積み残し・派生タスク: 総合試験仕様の追随(REQ-995・AC-1415・AC-1700〜AC-1702)と Codex のレビュー(後回し)。実物レビュー(省略した推奨の確かめ)。地図の移動・回転のギズモ(mmview2 は出す。SiteVantage の地図にギズモを置くなら 3D モデルと合わせて別タスクで)。
