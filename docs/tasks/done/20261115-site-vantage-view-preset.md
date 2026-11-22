---
id: 20261115-site-vantage-view-preset
type: feature-modify
title: SiteVantage — プロジェクトエクスプローラーの「視点」をビュープリセットの機能(クロップ・パノラマの再現・上書き・サムネイル・メモ・保存/編集パネル)まで広げる(mmview2 の view-preset)
feature: site-vantage
target: site-vantage
status: done
created: 2026-11-15
issue: "2026-11-15 ユーザー依頼: main で行われた UI やロジックの改修・改善を site-vantage にも取り込む(特にプロジェクトエクスプローラ・スペースクリア・ビュープリセット・簡易物理)。計測は IVION がサポートしているものをすべてサポートし、操作は IVION とほぼ同じにする"
interactive: true
upstream_model:
flow: impl-first
---

# SiteVantage — プロジェクトエクスプローラーの「視点」をビュープリセットの機能(クロップ・パノラマの再現・上書き・サムネイル・メモ・保存/編集パネル)まで広げる(mmview2 の view-preset)(機能の修正・改造)

## 1. やりたいこと

方針(2026-11-15 ユーザー決定): main の mmview2 で行った UI・ロジックの改修を site-vantage にも取り込む。mmview2 と挙動が違うところは **mmview2 に合わせる**。IVION の Web/クラウド・SDK の内部・テナント設定・ビルドプロファイルに依るものは取り込まない。 ビュープリセットは**丸ごと**移す(2026-11-15 ユーザー決定)。

site-vantage には mmview2 のビュープリセット(`docs/features/view-preset/`、タスク 20261023-view-preset・20261030-view-preset-float-panel-loading-icon ほか)にあたる機能が無く、プロジェクトエクスプローラーの「視点」(`SavedView`。位置・向き・FOV・オルソの縮尺・投影・カメラの種類だけ)が代わり(機能設計 `project-explorer.md` §63)。

取り込むもの:
- クロップの箱の保存と再現、パノラマ表示の保存と再現。
- 「現在のビューで再設定」(上書き)。
- キャプチャのサムネイル(一覧に 32 px、ホバーで拡大)とメモ。
- 保存・編集のフローティングパネル(右パネルへ格納できる)。読み込み中の帯はローカル保存なので要否を壁打ちで決める。
- ビューの再現で固定を解く(既にある)。

決めること(壁打ち): 独立した「ビュープリセット」の機能として持つか、「視点」のアイテムを広げる形にするか。既存の `SavedView` の保存の移し替え。

変える所: `src/shared/project-api.ts`(`SavedView`)、`renderer/services/` の project.service・project-ports・site.service、プロジェクトエクスプローラーの UI、新しいパネル、`main` 側の保存。文書は site-vantage の requirements・functional-design・detailed-design(`project-explorer.md` ほか、必要なら新しい節)と対の試験仕様。

取り込まないもの: POI への保存・POI タイプ・IVION へのアイコンのアップロード、テナント設定の既定 POI タイプと管理ボタン、IVION の内部の口・トップバー、ビルドプロファイル、再現時間の性能目標 ST-P1。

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

- 試験仕様の順序(`flow`)と選んだ理由(該当しない場合は「対象外」): impl-first。論点が区画・パネル・入口の UI で、mmview2 の手本に合わせて先に作り、試験仕様は設計書を正にして後で直した。
- 壁打ちで合意したこと(該当する場合): 2026-11-22 推奨で決定(ユーザー指示により確認を省略)。(1) 「視点」のアイテムを広げる形でなく、mmview2 と同じく独立した機能「ビュープリセット」(右パネルの区画・ローカルの保存 `view-presets/<インスタンス>/<サイト>.json`)として持ち、プロジェクトエクスプローラーはアイテムの種類 `viewPreset` でリンクする。(2) 既存の視点のアイテム(`SavedView`)は移し替えず、開く・名前を変える・外すだけができる前の版の種類として残す。「今の視点を足す」はパネルを出さずにビュープリセットとして保存してそのアイテムを足す(パノラマの表示でも足せる)。(3) 読み込み中の帯は出さない(ローカルの読み込みは短い)。(4) 保存・編集のパネルは埋め込み(既定)とフローティングの 2 つの姿(スペースクリアの窓と同じ作り・設定 `panels.viewPreset`)。(5) 入口はコマンドバーと 3D 表示の右クリックのメニュー(点群・パノラマのどちらでも、スペースクリアの項目の後ろ。(Beta) は付けない)。(6) キャプチャは中央の正方形 256 px の JPEG をサムネイルとしてファイルに持つ(IVION にアップロードしない)。(7) 再現の順は 表示の種類 → 投影とカメラの種類 → 視点 → クロップ(SV の視点の置き方に合わせて移植元から並べ替え)、印は当て終えた時点で移す、向きのボタン・固定の鍵で打ち切る、結果は上端の帯。(8) 持ち込まない: POI・POI タイプ・グループ・場所の階層・エリア / グループ絞込・権限・テナント設定・縮退の注記・トップバー・区画の先頭の視点操作のパネル(SV は帯とフローティングのまま)・ST-P1。
- 更新したドキュメント(読むべき § の指定に使った INDEX.md の節も): 新設 requirements/view-preset.md(§3.70〜§6.70。REQ-1125〜REQ-1129・AC-1680〜AC-1686)・functional-design/view-preset.md(§70)・detailed-design/view-preset.md(§70)・ui/view-preset.drawio と PNG・test-unit/view-preset.yml(UT-8761〜UT-8784)・test-functional/view-preset.yml(FT-4875〜FT-4878)。変更 requirements/project-explorer.md(REQ-1003・REQ-1004・REQ-1005・REQ-1010・REQ-1011・AC-1426)・functional-design/project-explorer.md(§63.3.2・§63.4・§63.5・§63.6・§63.9・§63.10・§63.12)・detailed-design/project-explorer.md(§63.2・§63.6・§63.8)・目次 3 本・test-unit の UT-6930・UT-6936・UT-6937(project-explorer.yml)・UT-3000・UT-3012〜UT-3014(right-toolbar.yml)・UT-4349(pano-marks.yml)・test-functional の FT-4503(project-explorer.yml)・README §2。INDEX.md の §63・§62.21・§21.3・§60.4 で引いた。
- **レビュー記録**(機能文書には書かない。規約 §6)
  - 総合試験仕様レビュー(Codex・要件層を変更した場合のみ): 後回し(SiteVantage の方針)。追随の要る ST: 新しい AC-1680〜AC-1686 の総合試験(未定)、AC-1426 の改め(ST は未定)。
  - 人間の指示による追加の Codex レビュー(無ければ「なし」): なし
- 実物レビュー: ユーザー指示により省略(「実物レビューはスキップして E2E の最後まで完了させて」)。確かめていない推奨の要点: 区画の見た目(コマンドバーの並び・行の高さ・再現の印)、埋め込みの高さの既定、サムネイルの画質(JPEG 0.85・256 px)と拡大表示の置き場、右クリックのメニューがいつも開くようになったこと(以前は 3D モデルを置けない・点群に当たらないと開かなかった)、前の版の視点のアイテムを移し替えないこと。確定日: 2026-11-22(省略)。
- 主な実装(ファイル・コミット): shared/view-preset-api.ts、main/view-preset-store.ts・view-preset-ipc.ts(main.ts・ipc.ts・preload・bridge-api・settings-store の配線)、renderer/services/view-preset.service.ts・view-preset-ports.ts、app/view-preset-panel.ts・view-preset-editor.ts・view-preset-floating.ts、右ツールバーの区画 viewPreset、view-menu の savePreset と viewport の interrupt、PanoViewService.open の look と currentLook、CropService.restore、ProjectService.addViewpoint の非同期化と種類 viewPreset、辞書 viewPreset.*。コミットは worktree のブランチ(報告に記す)。
- 詳細設計からの申し送り(落ちる既存ケース・再実施が要るケース等。設計書には書かない): 右クリックでメニューがいつも開くようになったので、メニューが開かないことを前提にした E2E があれば影響する(grep では見当たらず)。FT-4503 は「視点 1」→ ビュープリセットのアイテムへ期待を改めて再実施した。FT-4500 の spec の字下げの判定(padding-left)が詳細設計 §63.7.1 の空き要素の幅と食い違っていたので直した。単体は UT-175・UT-182・UT-130 と既定の設定の照合・UT-7248・UT-7650 の原文の照合を新しい形へ追随させた。
- **実施記録**(結果の正は `test-*-results.yml`)
  - 再試験の結果(レベル別: 実施日 / 環境 / 実効レンダラ / pass・fail・blocked 件数): 単体 2026-11-22 / devcontainer の Node 22・vitest / — / 新設 UT-8761〜UT-8784 の 24 件と改めた UT-6930・UT-6936・UT-6937・UT-3000・UT-3012〜UT-3014・UT-4349 がすべて pass。全件は既知の fail(UT-6864・UT-7486・UT-2394・UT-2784)だけ。機能 2026-11-22 / ローカルの devcontainer・偽 IVION(Alpha 現場・地図棟・計測の棟) / SwiftShader / FT-4875〜FT-4878 と FT-4503(FT-4500〜FT-4504 の本で流した)が pass 5・fail 0・blocked 0。
  - 実施しなかった範囲(対象外・blocked の原因別内訳)とその理由(無ければ「なし」): 全件の回帰(方針)・総合試験(後回し)。kke の実環境は使わない。
- ドキュメント量: `lint_docs.py` の結果(error 0)/ 機能フォルダの増分は新設の 3 文書と 2 つの yml と図で約 60 KB(新しい機能 1 つ分の要件・機能設計・詳細設計・試験仕様)。
- 積み残し・派生タスク: 総合試験仕様(AC-1680〜AC-1686)と Codex のレビュー。前の版の視点のアイテムをビュープリセットへ移す要否(使う人がいれば)。クロップの種類(階・奥行き)の保存の要否。
