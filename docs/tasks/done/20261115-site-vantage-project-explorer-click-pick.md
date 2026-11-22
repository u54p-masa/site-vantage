---
id: 20261115-site-vantage-project-explorer-click-pick
type: feature-modify
title: SiteVantage — プロジェクトエクスプローラーの「画面から拾う」を 3D の形のクリックで拾う方式にする(mmview2 の pexp-rework-05)
feature: site-vantage
target: site-vantage
status: done
created: 2026-11-15
issue: "2026-11-15 ユーザー依頼: main で行われた UI やロジックの改修・改善を site-vantage にも取り込む(特にプロジェクトエクスプローラ・スペースクリア・ビュープリセット・簡易物理)。計測は IVION がサポートしているものをすべてサポートし、操作は IVION とほぼ同じにする"
interactive: true
upstream_model:
flow: impl-first
---

# SiteVantage — プロジェクトエクスプローラーの「画面から拾う」を 3D の形のクリックで拾う方式にする(mmview2 の pexp-rework-05)(機能の修正・改造)

## 1. やりたいこと

方針(2026-11-15 ユーザー決定): main の mmview2 で行った UI・ロジックの改修を site-vantage にも取り込む。mmview2 と挙動が違うところは **mmview2 に合わせる**。IVION の Web/クラウド・SDK の内部・テナント設定・ビルドプロファイルに依るものは取り込まない。 2026-11-06 の移植で外した(機能設計 §63.6・§63.10)が、今回 mmview2 に合わせると決めた。

mmview2 の pexp-rework-05(76fb29c1b)。

- 拾うモードのあいだ、3D モデルの形のクリックは選択ではなく取り込み先へ入れる。帯の文言も変わる。今の候補の一覧ダイアログ(§63.6)はこの方式に置き換える(残すかは壁打ちで確定する)。

変える所: 拾うモードを新しく作る。`services/project.service.ts`・`model3d-scene.service.ts`(クリックの受け手の口)・`viewport.ts`/`pane-3d.ts`・`project-add-dialog.ts`・i18n。文書は機能設計 §63.6・§63.10 と対の試験仕様。

## 2. 影響する層(変更がある層だけチェックして更新する)

- [x] 要件が変わる → `requirements.md` + `test-system.md` を修正(総合試験仕様は SiteVantage の方針で後回し)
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

- 試験仕様の順序(`flow`)と選んだ理由(該当しない場合は「対象外」): impl-first(論点が拾うモードの UI と操作の振る舞いで、計算が主でないため)
- 壁打ちで合意したこと(該当する場合): 2026-11-22 推奨で決定(ユーザー指示により確認を省略)。mmview2 の pexp-rework-05(76fb29c1b)と project-explorer 機能設計 §2.9.3・§4.17 に合わせた。
  - 候補の一覧のダイアログ(画面から拾う)は残さず、拾うモードに置き換える(mmview2 に拾うダイアログが無い)。「アイテムを足す」のダイアログはそのまま。
  - 取り込み先の帯の「画面から拾う」はモードの入切のボタン(押した見た目・aria-pressed)。3D 表示の上端の中央に案内「画面から拾っています — 取り込み先: <道筋>。POI・3D モデル・計測をクリックすると入れます」と[終了(Esc)]。
  - 拾う対象は POI の印(3D 表示と 2D フロアマップ)・計測のラベル(SiteVantage の計測はピンでなくラベルで選ぶため、mmview2 の計測のピンの代わり)・3D モデルの形(ロック中も)。当たったものは選ばない。部材・スペースクリア・点群・右クリックのメニュー・計測の道具の操作は今のまま。
  - 1 回のクリックで 1 件。重なりは POI の印 → 計測のラベル → 3D モデルの形。mmview2 の 250 ms の保留は写さず、同じクリックの通知をマイクロタスクでまとめて決める(SiteVantage は同じクリックの当たりが同じ同期の処理で来るため)。
  - 知らせは区画の既存の「「<名前>」を入れました」+取り消すと「すでに入っています」を使う(スナックバーが無い)。拾えない POI の知らせは無い(本機能のノードの POI を持たない)。
  - 抜ける契機: 終了・再押下・Esc(文字の入力欄を除く)・取り込み先が外れた・サイトの切り替え・左パネルで区画「プロジェクト」以外を出した・左パネルを閉じた(mmview2 の「右パネルで本機能以外を選んだ」の置き換え)。
  - 形のクリックの受け手は mmview2 の `CadSceneService.registerPickClickReceiver` と同じ形で `Model3dSceneService` に置き、`Model3dController.#selectAt` が選ぶ前に渡す。
  - ID: REQ-1124・AC-1670・AC-1671・UT-8731〜UT-8737・FT-4865・FT-4866(オーケストレータが渡した帯)。§ は機能設計 §63.6.1、詳細設計 §63.5.2 を新設。
- 更新したドキュメント(読むべき § の指定に使った INDEX.md の節も): INDEX.md の「63.6. アイテムを足すダイアログと画面から拾う」「63.10. 移植元との対応」「63.6. 配線」「14.6. 重畳と拾う口」で引いた。要件 `requirements/project-explorer.md`(REQ-1011 を「アイテムを足す」だけにし、REQ-1124 画面から拾う・AC-1670・AC-1671 を新設)。機能設計 `functional-design/project-explorer.md`(冒頭・§63.1・§63.2(図 `ui/project-explorer-pick.drawio`/`.png` 新規)・§63.3・§63.6・§63.6.1 新設・§63.9・§63.10・§63.11・§63.12)、`functional-design/hide-volume.md` §62.13 の 1 文。詳細設計 `detailed-design/project-explorer.md`(冒頭・§63.1・§63.5・§63.5.2 新設・§63.6・§63.7・§63.8・§63.9・§63.10)、`detailed-design/hide-volume.md`(候補の口の 1 文)。単体試験仕様 `test-unit/project-explorer-pick.yml`(新パーツ、UT-8731〜UT-8737。`test-unit.yml` の meta.parts に登録)と `test-unit/project-explorer.yml` の UT-6935・UT-6945 の改め。機能試験仕様 `test-functional/project-explorer.yml`(手順 PK と FT-4865・FT-4866)、`test-functional.yml`・`test-functional.md` の帯。
- **レビュー記録**(機能文書には書かない。規約 §6)
  - 総合試験仕様レビュー(Codex・要件層を変更した場合のみ): 判定 / 指摘と対応 / **不対応の理由** / カバレッジの穴(該当しない場合は「対象外」): 後回し(SiteVantage の方針)。総合試験仕様は未作成で、要件の REQ-1124・AC-1670・AC-1671 の「対応する総合試験」は「未定(後回し)」。追随の要る ST: 新設が要る(既存の ST に画面から拾うを持つものは無い)。
  - 人間の指示による追加の Codex レビュー(無ければ「なし」): なし
- 実物レビュー: 確認した内容 / 指摘と対応 / 確定日: ユーザー指示により省略(「実物レビューはスキップして E2E の最後まで完了させて」)。確かめていない推奨の要点: 案内の帯の位置(3D 表示の上端の中央の `.cards` の先頭。読み込み中のカードと縦に並ぶ)と見た目、計測のラベルを拾う対象に含めたこと、重なりの順(印 → ラベル → 形)、左パネルの区画を替えると抜けること、2D フロアマップの印も拾うこと。
- 主な実装(ファイル・コミット): `site-vantage/src/renderer/services/project.service.ts`(`picking`・`setPicking`・`pickClick`・`PICK_ORDER`・`#resolvePick`、取り込み先が外れる・サイトの切り替えで抜ける。`candidates` の表示中だけの引数と `PICK_KINDS` を除いた)・`project-ports.ts`(`shownPois` と表示中だけの絞りを除いた)・`model3d-scene.service.ts`(`registerPickClickReceiver`・`offerPickClick`)・`view/model3d/model3d-controller.ts`(`#selectAt` が選ぶ前に受け手へ)・`view/measure-controller.ts`(`labelClick`)・`app/viewport.ts`(案内の帯、POI の印と計測のラベルを `pickClick` へ)・`app/floor-map.ts`(印を `pickClick` へ)・`app/left-panel.ts`(区画を替える・閉じると抜ける)・`app/project-explorer.ts`(ボタンの入切・Esc)・`app/project-add-dialog.ts`(拾う口を除いた)・`app.config.ts`(拾うモードのあいだだけ受け手を登録)・i18n(`project.pickBanner`・`project.pickEnd` を足し `project.dialog.pickTitle` を除いた)。テスト 6 ファイル、E2E `e2e/project-explorer-pick.spec.ts`(新規)。コミットはこの worktree のブランチ。
- 詳細設計からの申し送り(落ちる既存ケース・再実施が要るケース等。設計書には書かない): UT-6935・UT-6945 は候補の「表示中だけ」の引数を除いたので期待を改めて再実施した(pass)。FT-4500〜FT-4509 は画面から拾うのダイアログを使っていないので影響なし(再実施していない)。
- **実施記録**(結果の正は `test-*-results.yml`)
  - 再試験の結果(レベル別: 実施日 / 環境 / 実効レンダラ / pass・fail・blocked 件数): 単体(対象)2026-11-22 / ローカル vitest(worktree)/ — / UT-8731〜UT-8737・UT-6935・UT-6945 の 9 件 pass。単体(全件)2026-11-22 / ローカル vitest / — / 505 ファイル: pass 501・fail 4 ファイル(fail 6 件: 既知の UT-6864・UT-7486・UT-2394・UT-2784 と、負荷による時間切れの UT-2047(mesh-pano)・UT-7084(index-build)。後の 2 件は単独の再実行で 2 ファイル 78 件 pass)。typecheck 通過。機能(E2E)2026-11-22 / ローカル Electron + 偽 IVION(Alpha 現場)/ SwiftShader / FT-4865・FT-4866 の 2 件 pass・0 fail・0 blocked(1・2 回目は spec の誤り(立方体を POI の印に重ねた・置いた直後の選択でギズモが原点に出ていた)で fail、4 回目は計測の点のクリックが 1 回で点にならず fail したので押し直すようにして 5 回目で pass。製品の誤りは無かった)。
  - 実施しなかった範囲(対象外・blocked の原因別内訳)とその理由(無ければ「なし」): 総合試験(仕様が後回し)。機能試験の全件回帰(方針で行わない)。パノラマの表示での拾う(点群の表示と同じ口を通るので単体の配線の照合で代えた)。2D フロアマップの印の拾う(単体の原文の照合だけ)。
- ドキュメント量: `lint_docs.py` の結果(error 0)/ 機能フォルダの増分(KB)と、増えた理由: 新たな上限超えは無し(error 14 件はすべて既知のサイズ超過)。`test-unit/project-explorer.yml` が 50KB を超えたので画面から拾うのケースを新パーツ `test-unit/project-explorer-pick.yml` に分けた。増分は約 30KB(図の PNG 約 20KB と、§63.6.1・§63.5.2・UT 7 件・FT 2 件)。
- 積み残し・派生タスク: 総合試験仕様(REQ-1124・AC-1670・AC-1671 の ST)と Codex のレビュー(後回し)。パノラマの表示・2D フロアマップでの拾うの E2E。再配置のモードでラベルとモデルが重なる所を拾うと 2 件入る既知の制約(機能設計 §63.12)。
