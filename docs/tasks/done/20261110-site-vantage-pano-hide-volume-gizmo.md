---
id: 20261110-site-vantage-pano-hide-volume-gizmo
type: feature-modify
title: SiteVantage — パノラマの表示でスペースクリアの移動・回転・スケールのギズモを操作できるようにする
feature: site-vantage
target: site-vantage/src/renderer/view/site-view-controller.ts、site-vantage/src/renderer/view/hide-volume-handles.ts、site-vantage/src/renderer/view/pano-view-controller.ts、site-vantage/src/renderer/app/viewport.ts
status: done
created: 2026-11-10
flow: impl-first
interactive: false
issue: "2026-11-10 ユーザー指示「パノラマ表示のときに、スペースクリアの移動・回転・スケールギズモが操作できない。操作できるようにして」"
---

# SiteVantage — パノラマの表示でスペースクリアのギズモを操作できるようにする

## 1. 要望

- パノラマの表示で、スペースクリアの編集中に出ている移動・回転・スケールのギズモをドラッグで操作できるようにする。
- 追加のユーザー指示「パノラマ表示でスペースクリアの再配置のCtrlクリックも効かない」「あと形状編集も」: 再配置のモードの Ctrl + クリックと、形状編集のハンドルもパノラマの表示で効かせる。
- 追加のユーザー報告「パノラマ表示のときに スペースクリアの形状編集をすると スペースが飛ぶ」: パノラマの表示で形状を編集しても立体が飛ばず、ドラッグに沿って動くようにする。

## 2. 決めたこと(推奨で決定)

- 原因: パノラマの表示の間は PanoViewController が押下を `site.panoClaim` にしか問わず、`panoClaim` は 3D モデルのギズモの持ち手(`useModel3d` の `gizmoClaim`)だけを指す。スペースクリアのセッションの持ち手(`useHideSession`)は問われない。
- パノラマの表示でも、スペースクリアの編集のセッションの操作を点群の表示と同じに効かせる: ギズモ(移動・回転。スペースクリアのギズモは尺度のモードを持たない)、再配置のモードの Ctrl + クリックとダブルクリック、形状の編集(頂点・角・辺の中点・高さのハンドルのドラッグと、選んだ頂点の Delete・Backspace による削除)。
- 点群を拾う箇所(再配置先・置く前のクリック・選択面に合わせるの法線)は、パノラマの表示の間は 3D モデルの再配置と同じく今のパノラマの奥行きの画像の面(`SiteViewController.groundPickable`。法線はその面の法線で、点群の面の当てはめはしない)を使う。奥行きの値が無い方向は当たり無し。
- 入力の優先は点群の表示と同じ順(§62.18。スペースクリアのセッションの持ち手が先、3D モデルのギズモが後)。セッションの持ち手が取った押下だけをセッションへ渡し、取らない押下は今までどおりパノラマの見回し・印のクリックにする。

## 3. フェーズ

- [x] 要件・機能設計・詳細設計の更新
- [x] 実装 + 単体試験
- [x] 機能試験(E2E)
- [x] 取り込み・記録

## 4. 記録

### 4.1. 原因の確認

- `SiteViewController.panoClaim` は `useModel3d` で 3D モデルの `gizmoClaim` を包んだものだけを指し、`useHideSession` はナビゲータの列にだけ持ち手を入れていた。パノラマの表示の間はナビゲータが入力を受けない(`active()` が偽)ので、スペースクリアのセッションの押下・ホバーはどこにも届かなかった。ダブルクリックは `poiDouble` だけ、Delete・Backspace は `PanoViewController` が止めて捨てていた。
- `HideSessionInput` の拾う源は `cloudPickable` 固定で、パノラマの表示では点群を隠していても点群(描いていない)から拾う形だった(届けば再配置・置く前のクリックが写真の奥行きの面に合わない)。
- 「スペースが飛ぶ」の報告: 直す前の版(06febe0ef をビルドしたもの)で、パノラマ 1 に置いた立体の角・高さ・中点のハンドルのドラッグ、モードの切り替え、ギズモの Z のドラッグ、Ctrl + 左クリック、「領域をポリゴンにする」を順に行い、各段の頂点・底面・上面と見回しの向きを記録した(一時の診断の spec。コミットしない)。形は 1 度も変わらず、ハンドルの上のドラッグはどれも写真の見回し(yaw 0° → 356.7°、pitch −15° → −21.2°)になっていた。形の値が飛ぶ経路は見つからず、利用者には「ハンドルを掴んだつもりが写真ごと立体が画面の上で動く」形で見えていたと判断した。パネルの操作(± の移動・回転・ポリゴン化・頂点の削除)はカメラを使わないので、表示によらず同じ値になる。
- 直した後の版で同じ診断を流すと、角は目標の床の点へ、高さは上へ、中点は頂点を足して動き、見回しの向きは変わらなかった(飛ばない)。視線が床と交わらない(地平線より上の)位置へ角を動かしても形は最後に受け付けたまま(UT-7495 e)。

### 4.2. 対処

- 担当(opus)が worktree の枝 worktree-agent-a4de48ad04524f393(site-vantage の 06febe0ef から)で行った。始めの枝が main の 043dbe6f7 を指していて `git merge site-vantage` が衝突したので、merge を中止して枝を site-vantage の 06febe0ef へ付け替えてから始めた(作業ツリーは clean だった)。
- 要件: hide-volume.md の REQ-1100・REQ-1101 にパノラマの表示での受け付けを足し、AC-1612〜AC-1614 を足した。pano-map.md の REQ-316・AC-646・§6 の除外を直した。
- 機能設計: pano-map.md §20.3.5 に例外の 4 つ目(受ける操作・調停の順・拾う面・ハンドルのドラッグの式と地平線)を足し、hide-volume.md §62.12 の制約と §62.11 の対応、hide-volume-session.md §62.4.8 にパノラマの表示の順を足した。
- 詳細設計: pano-map.md §21.4.3(`dblclick`・Delete / Backspace)・§21.4.4(`panoClaim` の列・`groundPickable` の使い手)、hide-volume-session.md §62.17.3(拾う源と法線)・§62.18(口 `groundPickable()`・パノラマの表示)、hide-volume.md §62.12 の帯の表。
- 実装: `SiteViewController` に持ち手の列 `#panoClaims` を持たせ、`useHideSession` が先頭へ、`useModel3d` が末尾へ入れて `combineClaims` で問う。`HideSessionInputDeps.cloudPickable` を `groundPickable()` に替え、パノラマの面の当たりは法線をそのまま使う。`PanoViewController` の `dblclick` と Delete / Backspace を `panoClaim` へ渡す。viewport.ts は `groundPickable: () => controller.groundPickable` を渡す。
- 単体試験 UT-7493〜UT-7496 を足し、UT-7230・UT-7456・UT-1537 の文言を直した。機能試験 FT-2215〜FT-2217(pano-marks.yml、e2e/pano-occlusion.spec.ts)を足した。

### 4.3. 確認

- 直す前の版(06febe0ef の src を一時に戻して流した): UT-7493(4 件)・UT-7494(3 件)・UT-7496 が落ち、UT-7495 は通った(持ち手の幾何はもともと正しく、不具合は持ち手へ届かない配線の側)。本番ビルドで FT-2215(Z のドラッグで動かない)・FT-2216(Ctrl + 左クリックで移らない)・FT-2217(角のドラッグで形が変わらない)が落ちた。
- 直した後: `tsc --noEmit`(node・renderer・test・e2e)と本番ビルド(`--test-hooks`)は exit 0。`test/renderer` 267 ファイル 3,223 件 pass。
- E2E(偽 IVION、SwiftShader、1 本ずつ): pano-occlusion・pano-map・model3d・model3d-floating・hide-volume・hide-volume-2〜4 の 73 件を一括で流し、71 件 pass。落ちた 2 件のうち FT-4421 は単独の流し直しで pass(属性編集のモードへ替えた直後のハンドルの口の読み取りの間合い)。もう 1 件は hide-volume-3.spec.ts の「参考(判定なし): 底面を床にじかに置いたときの縞の画素」で、直す前の版のビルドでも同じ所(モードの欄の展開のボタン待ち・行の除去のトグルの値)で落ちたので、この修正とは関係しない(保存した直後の行は除去が切れているのに、参考の手順は入っている前提でトグルを押す)。
- 文書の検査(`check_docs_yaml`・`check_unit_test_ids`・`check_design_refs`・`check_code_doc_refs`・`check_code_refs`・`check_i18n_key_refs`・`check_doc_links`・`check_test_results`)は exit 0。`lint_docs.py` は触った文書のうち functional-design/pano-map.md(78KB)と detailed-design/pano-map.md(105KB)の E001(大きさの上限 50KB)だけが残る。どちらも直す前から上限を超えていた。

### 4.4. 残した課題

- 形状編集の角・頂点・中点のドラッグは、点群の表示と同じく視線と底面の高さの水平面の交わりで決めるので、パノラマの表示(目の高さが床から近い)でカーソルを地平線へ近づけると立体は視線に沿って遠くへ動く(カーソルの下の床には重なる)。地平線より上では動かさない。
- 3D モデルのギズモとスペースクリアのギズモのドラッグ中の Escape はパノラマの表示でも取り消しになるが、ドラッグしていない間の Escape は今までどおりパノラマの表示を出る(セッションは続く)。
- hide-volume-3.spec.ts の参考の手順(判定なし)は、保存した直後の行の除去の入切の前提が今の振る舞いと合っていない。
- functional-design/pano-map.md・detailed-design/pano-map.md の大きさ(E001)は別のタスクで削る。


### 4.5. 取り込み後の確認

- 調整役が site-vantage へ取り込んだ(並行のライブラリのドロップのタスクと文書の末尾・REQ-316 の除外・`groundPickable` の説明が重なり、両方を残して解いた)。取り込んだ後に `tsc`(test)・`test/renderer` 268 ファイル 3,225 件 pass、本番ビルド(`--test-hooks`)で E2E pano-occlusion 11 件・pano-library-drop 1 件 pass、文書の検査 8 本 exit 0。
