---
feature: site-vantage
title: SiteVantage
target: site-vantage/
status: 開発中
---

# SiteVantage

IVION の点群・パノラマ・POI(将来は 3DGS)をデータソースにして、ローカル PC で分析するデスクトップツール(Electron + Angular 22)。今の範囲は、選んだインスタンスの選んだサイトの点群表示まで。

## 1. ドキュメント

| V字 | ドキュメント |
|---|---|
| 要件 | [requirements.md](requirements.md) |
| 機能設計 | [functional-design.md](functional-design.md) |
| 詳細設計 | [detailed-design.md](detailed-design.md) |
| 総合試験 | [test-system.md](test-system.md) |
| 機能試験(E2E) | [test-functional.md](test-functional.md) |
| 単体試験 | [test-unit.md](test-unit.md) |
| 索引 | `INDEX.md`(生成物。§ → ファイル → 要約。読む § をここで決める。雛形には無く、機能フォルダを作ってから生成する) |

試験ケースの定義は `test-*.yml`、実行結果は `test-*-results.yml`。レビュー記録・実施記録はタスクファイルにある(下表)。

## 2. 関連タスク

1 行 1 タスク。何を変えたかの一言と、そのタスクにあるレビュー記録・実施記録の有無。

| タスク | 変更の要点 | レビュー | 実施 |
|---|---|---|---|
| [20261106-site-vantage-model-physics-lite](../../tasks/done/20261106-site-vantage-model-physics-lite.md) | 3D モデルの簡易物理(§65。クロップの箱の中の占有の索引で、落として置く・当たったら止まる) | なし | 単体・機能 |
| [20261106-site-vantage-gizmo-redraw](../../tasks/done/20261106-site-vantage-gizmo-redraw.md) | 3D モデルのロック解除・選び直し・モード切替・座標系・参照の変更で描き直しを頼む(ギズモが次の描画まで出なかった) | なし | 単体・機能 |
| [20261106-site-vantage-hide-volume-outline](../../tasks/done/20261106-site-vantage-hide-volume-outline.md) | スペースクリアの立体の枠線を 3D 表示に常時描く(§62.14)。2D フロアマップのドラッグを地図棟で E2E に | なし | 単体・機能 |
| [20261104-site-vantage-mesh-bim-followups](../../tasks/done/20261104-site-vantage-mesh-bim-followups.md) | 導入のダイアログに CPU のみの形の申し出(§17.7.12)。UT-1845 の blocked の解消、同梱の 43 件の結果の記録、ID の名乗り | なし | 単体 |
| [20261107-site-vantage-python-env-closed](../../tasks/done/20261107-site-vantage-python-env-closed.md) | Python の環境をアプリに閉じる(§66。同梱の uv、導入先の中の Python 本体とキャッシュ)。推論の部品に適用 | なし(interactive false) | 単体・機能(Windows 分は blocked)・総合(blocked) |
| [20261107-site-vantage-cad-native-convert](../../tasks/done/20261107-site-vantage-cad-native-convert.md) | CAD 変換の部品(§67。STEP・IGES・BREP を cadquery-ocp でネイティブ変換。明示の導入、wasm への退避、変換の札) | なし(interactive false) | 単体・機能・総合(一部 blocked) |
| [20261107-site-vantage-cad-convert-followups](../../tasks/done/20261107-site-vantage-cad-convert-followups.md) | CAD 変換の部品と Python の環境の残件(配置 1 回で変換 1 回・札の中止を幕の上に・属性編集は変換結果から・閉じるときに子を止める・節名を製品名に・ST-417 F-5 を Z2 に・mmview2 を 4gb.2 に)。機能設計・詳細設計 §67 の差分、単体 UT-7177〜7186 / W3036〜3040、機能 FT-4720〜4725、ST-418 の再実施。Codex レビュー無し(要件は変えていない) |
| [20261107-site-vantage-occt-wasm-csp-eval](../../tasks/done/20261107-site-vantage-occt-wasm-csp-eval.md) | wasm の CAD 変換が CSP の EvalError で動かなかった不具合。occt-import-js を -sDYNAMIC_EXECUTION=0 で作り直し(4gb.2) | なし | 単体・機能 |
| [20261115-occt-import-js-4gb3-merge](../../tasks/done/20261115-occt-import-js-4gb3-merge.md) | main へ取り込むときに衝突した 2 本の 4gb.2(組立品の色の patch と `-sDYNAMIC_EXECUTION=0`)を、両方を入れた 4gb.3 にまとめた(site-vantage と mmview2 が同じ tgz を参照) |
| [20261108-site-vantage-physics-slide-tangent](../../tasks/done/20261108-site-vantage-physics-slide-tangent.md) | 簡易物理の壁ずりを壁の接線への投影(押し出し・法線の当てはめ・向きの探索)に変え、当たったまま置かれたモデルの移動・回転と Z 軸の停止・再配置の壁からのずらし(OBB)・傾けたモデルの角の取りこぼし・既定値(v 1 cm・段差 3 cm・格子 1 cm・割合 1 %)、オービットでの Escape の取り消し。組み合わせ試験 FT-4730〜FT-4780 を新設 | なし(interactive false) | 単体・機能(切の回帰を含む) |
| [20261108-site-vantage-physics-index-bitmap](../../tasks/done/20261108-site-vantage-physics-index-bitmap.md) | 簡易物理の占有の索引の方式を「代表点(平均。既定)」と「ビットマップ(ボクセルの占有を 1 ビット。中心で代表し、包む球で距離を取る)」からサイトごとの設定で選べるようにし、詳細設計 §65.3〜§65.5 をパーツ `model-physics-index.md` へ分けた。UT-7061〜UT-7077・FT-4781〜FT-4790 を新設 | なし(interactive false) | 単体・機能 |
| [20261108-site-vantage-physics-index-tiled-build](../../tasks/done/20261108-site-vantage-physics-index-tiled-build.md) | 簡易物理の索引をタイル(一辺 10 m)単位で構築して構築中のメモリをタイル 1 つ分にし、キャッシュを 32 MiB の塊で読み書きして索引の上限を 1 GiB に上げた(v 1 cm・100 m 四方のビットマップ 約 800 MB を作れる)。詳細設計 §65.14〜§65.15 を `model-physics-ui.md` へ分けた。UT-7078〜UT-7098・FT-4791〜FT-4794 を新設 | なし(interactive false) | 単体・機能 |
| [20261108-site-vantage-physics-drag-slow](../../tasks/done/20261108-site-vantage-physics-drag-slow.md) | 簡易物理 ON の床の上のドラッグが重い不具合。当たり判定を最初の当たりで打ち切り(最短は当たったまま始まる移動の始点だけ)、外接箱までの距離の下界で床の点を BVH に問わず、壁ずりの法線は止めた当たりと同じ走査で集める。v 1 cm の移動 171 → 4〜6 ms。UT-7022 f・g、UT-7032 c・d、UT-7033 e〜g を追加 | なし(bugfix) | 単体・機能(回帰) |
| [20261108-site-vantage-hide-volume-mmview2-ops](../../tasks/done/20261108-site-vantage-hide-volume-mmview2-ops.md) | スペースクリアの領域の指定と操作を mmview2 と同じにした。3D 表示の右クリック「スペースクリアを追加」か区画の「追加」で点群の点に 2 m × 2 m × 1 m の矩形を置き、操作パネル(移動・回転・再配置・形状編集・属性編集。フローティング / 埋め込み)で整えて保存する。平面図での描画と高さの数値欄を廃止。UT-7200〜UT-7249・FT-4410〜FT-4428 を新設、FT-4400〜FT-4406 を書き換え | なし(interactive false) | 単体・機能 |
| [20261109-site-vantage-hide-volume-stripe-fill](../../tasks/done/20261109-site-vantage-hide-volume-stripe-fill.md) | スペースクリアの塗りを mmview2 と同じにした。底面を黄黒の 45 度の縞(不透明度 0.3・幅 0.1 m)で塗り、右パネルのトグル「側面・上面も塗る」で底面のみ / 全面を切り替えて設定 `panels.hideVolume.fill` に覚える(詳細設計 §62.24、UT-7250〜UT-7279、FT-4430〜FT-4436) |
| [20261109-site-vantage-hide-volume-mmview2-parity](../../tasks/done/20261109-site-vantage-hide-volume-mmview2-parity.md) | スペースクリアの操作と表示の残りの違いを mmview2 のコードに合わせた(保存直後は除去 OFF・形状 非表示、行と一覧の形状の表示、仰角 45° の視点、除去 ON は 64 個まで、2D フロアマップから撤去、自己交差はその場で拒む、当たりの順・再配置・ギズモの丸め、水色 1.5 px の枠線と隠れた部分の点線、ハンドル・パネル・確認ダイアログ・ツールチップ。UT-7280〜7297・UT-7450〜7489、FT-4440〜4448) |
| [20261108-site-vantage-ft-mesh-bim-fixes](../../tasks/done/20261108-site-vantage-ft-mesh-bim-fixes.md) | メッシュ化・BIM の機能試験(FT-1100〜FT-1411)の不合格 11 件の是正(統計の条件・やり直しの箱・階の全体の振り分け・見積もりのデータセット名・進捗の数・開き直しの名前・口 T、範囲の判定の代表点 §17.10.3、開口の隙間をつなぐ幅 §17.5.5、角柱の面の高さの重なり §17.5.7、開口の小口の説明 §19.4.3、確かめ 1 回、手順 VO と閾値 T)。最終の流し直しは 55 件中 pass 51・blocked 4(GPU) | 無し | 有り(タスク §3・§4) |
| [20261108-site-vantage-model3d-lit-output-encoding](../../tasks/done/20261108-site-vantage-model3d-lit-output-encoding.md) | 3D 表示に置いた 3D モデルが黒く見える件の是正(3D 表示のレンダラは出力が線形のままなので、光を受ける材質だけ出力で sRGB へ符号化し、頂点色が sRGB のメッシュ・タイル・部材の層では頂点色を線形へ戻す。機能設計 §13.18.2・詳細設計 §14.6.1。再発防止 FT-3505・UT-1447〜UT-1449・UT-W862) | 無し | 有り(タスク §4) |
| [20261108-site-vantage-scene-light-brightness](../../tasks/done/20261108-site-vantage-scene-light-brightness.md) | 3D 表示とプレビューの光源と出力を IVION 12.1.6 + mmview2 と同じにする(IVION の配信物で確かめた平行光 3 本 0x555555 × 5.5 + mmview2 の 1 組、出力は線形のまま。先の sRGB の符号化は外した。機能設計 §13.18.2・詳細設計 §14.6.1。UT-1450、FT-3505 の実測 (172, 71, 12)) | 無し | 有り(タスク §2・§4) |
| [20261108-site-vantage-marker-hidden-by-solids](../../tasks/done/20261108-site-vantage-marker-hidden-by-solids.md) | 遮蔽 ON でロケーションマーカーが置いた物に隠れない件の是正(点群のための 0.3 m の寄せが置いた物にも効いていた。置いた物の層を登録する口と深度だけの描画先を足し、寄せ無しの深度で隠す。pano-map 機能設計 §20.5.12・詳細設計 §21.4.16。UT-4350〜UT-4352、FT-2210) | 無し | 有り(タスク §4) |
| [20261108-site-vantage-frame-depth-test](../../tasks/done/20261108-site-vantage-frame-depth-test.md) | バウンディングボックス・選択の枠が最前面に描かれ、モデルの後ろの辺が見える件の是正(枠を深度を比べる設定にして、不透明のモデルと点群の後ろの辺を隠す。mmview2 の Box3Helper と同じ。機能設計 §13.18.2・詳細設計 §14.6.2。UT-1443、FT-3506) | 無し | 有り(タスク §4) |
| [20261109-site-vantage-mesh-bim-rerun-after-lights](../../tasks/done/20261109-site-vantage-mesh-bim-rerun-after-lights.md) | 光源と出力・枠の深度の変更の後のメッシュ化・BIM の E2E(FT-1100〜FT-1411)の流し直し(pass 51・blocked 4・fail 0。FT-1402 の期待を soft にし、blocked の理由を改めた) | 無し | 有り(タスク §2) |
| [20261109-site-vantage-ortho-gizmo-drag](../../tasks/done/20261109-site-vantage-ortho-gizmo-drag.md) | 平行投影で 3D モデルの移動のギズモをドラッグすると半分しか動かない件の是正(ドラッグの光線を視線の向きに平行に作る。詳細設計 §53.9、UT-1494) | 無し | 有り(タスク §4) |
| [20261109-site-vantage-ortho-collision-points-size](../../tasks/done/20261109-site-vantage-ortho-collision-points-size.md) | 平行投影で干渉チェックの干渉点が小さくなって見えない件の是正(点の大きさを描くたびに見える高さあたりの px へ換える。詳細設計 §61.7、UT-6830) | 無し | 有り(タスク §4) |
| [20261109-site-vantage-ortho-flat-shading-stripes](../../tasks/done/20261109-site-vantage-ortho-flat-shading-stripes.md) | 平行投影でモデルの面に縞が出る件の是正(平行投影のカメラを IVION 12.1.6 と同じく視点の 300 m 後ろ・近い面 0.1・遠い面 20,000 に置く。機能設計・詳細設計 §53) | 有り(§53) | 有り(タスク §4) |
| [20261109-site-vantage-orbit-map-pano-fly](../../tasks/done/20261109-site-vantage-orbit-map-pano-fly.md) | 平行投影(オービット)で 2D マップのパノラマの印を押しても動かない件の是正(オービットの間は注視点を行き先へ動かす。機能設計 §20.3.7、詳細設計 §45.5、UT-5710、FT-3704) | 有り(§20.3.7) | 有り(タスク §4) |
| [20261109-site-vantage-pano-gizmo](../../tasks/done/20261109-site-vantage-pano-gizmo.md) | パノラマの表示でギズモを操作できない件の是正(ハンドルに当たる左の押下だけを 3D モデルの持ち手へ渡す。要件 REQ-316・AC-646 に例外、機能設計 §20.3.5、詳細設計 §21.4.3・§21.4.4・§14.7.1、UT-1535〜UT-1537、FT-2211) | 有り(REQ-316・§20.3.5) | 有り(タスク §4) |
| [20261110-site-vantage-pano-model-click-select](../../tasks/done/20261110-site-vantage-pano-model-click-select.md) | パノラマの表示で 3D モデルをクリックして選び、再配置のモードで Ctrl + 左クリック・ダブルクリックで移す(要件 REQ-316・REQ-108・AC-646・AC-1610・AC-1611、機能設計 §20.3.5・§13.11.2・§13.19.3、詳細設計 §21.4.3・§21.4.4・§14.7.1、UT-1538〜UT-1541、FT-2212・FT-2213) | 有り(REQ-316・REQ-108) | 有り(タスク §5.3) |
| [20261110-site-vantage-ortho-scale-mpp](../../tasks/done/20261110-site-vantage-ortho-scale-mpp.md) | 平行投影の縮尺を IVION 12.1.6 と同じく m/px で持ち、窓の大きさを変えても保つ。初めの縮尺 1/15 m/px・ホイールの倍率・範囲も IVION に合わせる(要件 REQ-920・REQ-921・REQ-924・AC-1344、機能設計・詳細設計 §53、UT-6319〜UT-6323、FT-3705) | 有り(REQ-920・REQ-924) | 有り(タスク §4.2) |
| [20261110-site-vantage-pano-model-depth-occlusion](../../tasks/done/20261110-site-vantage-pano-model-depth-occlusion.md) | パノラマの表示で写真の奥行きより奥の 3D モデルを IVION と同じく深度で隠し、再配置のモードからもパノラマの表示へ入れる(要件 REQ-310・REQ-316・AC-1620・AC-1621、機能設計 §20.3.1・§20.3.5、詳細設計 §21.4.19、UT-4353〜UT-4357、FT-2212・FT-2214) | 有り(REQ-310・REQ-316) | 有り(タスク §4.3) |
| [20261110-site-vantage-pano-library-drop](../../tasks/done/20261110-site-vantage-pano-library-drop.md) | パノラマの表示でライブラリのアイテムをドロップして置く(置き場所を隠した点群ではなく今のパノラマの奥行きの画像の面で拾う。要件 REQ-132・REQ-316・AC-1630、機能設計 §13.11.2・§13.19.1・§20.3.5、詳細設計 §14.6.3・§21.4.4、UT-1565・UT-1566、FT-2240) | 有り(REQ-132・REQ-316) | 有り(タスク §4) |
| [20261110-site-vantage-pano-hide-volume-gizmo](../../tasks/done/20261110-site-vantage-pano-hide-volume-gizmo.md) | パノラマの表示でスペースクリアのセッションの操作(ギズモの移動・回転、再配置の Ctrl + 左クリック・ダブルクリック、形状編集のハンドルと頂点の削除)を点群の表示と同じく受け、拾う位置を写真の奥行きの面にする(要件 REQ-1100・REQ-1101・REQ-316・AC-646・AC-1612〜AC-1614、機能設計 §20.3.5・§62.4.8・§62.12、詳細設計 §21.4.3・§21.4.4・§62.17.3・§62.18、UT-7493〜UT-7496、FT-2215〜FT-2217) | 有り(REQ-1100・REQ-1101・REQ-316) | 有り(タスク §4) |
| [20261115-site-vantage-hide-volume-orientation](../../tasks/done/20261115-site-vantage-hide-volume-orientation.md) | スペースクリアの立体に向き(3 軸の回転)を持たせた(mmview2 の pchv-ui-01。回転のモードの 3 リングと ±X・±Y・±Z、再配置の「水平にする」、向きを掛けた除去・表示・ピック・簡易物理の索引、保存の版 2。要件 REQ-1113〜REQ-1116・AC-1640〜AC-1649) | 有り(タスク §4) | 有り(タスク §4) |
| [20261115-site-vantage-physics-support-sweep-port](../../tasks/done/20261115-site-vantage-physics-support-sweep-port.md) | 簡易物理の計算の層に mmview2 の改修(支持面の探し方・足元のまばらな点・ドラッグ中の規則の使い回し)を取り込んだ | 無し | 有り(タスク §4) |
| [20261115-site-vantage-project-explorer-selection-sync](../../tasks/done/20261115-site-vantage-project-explorer-selection-sync.md) | プロジェクトエクスプローラーの行と 3D の選択を連動させ、狭い幅・スクロールを直した(mmview2 の pexp-rework-02 ほか) | 有り(タスク §4) | 有り(タスク §4) |
| [20261115-site-vantage-view-lock-mmview2-parity](../../tasks/done/20261115-site-vantage-view-lock-mmview2-parity.md) | ビューの固定にバード固定を足し、固定中の挙動を mmview2 にそろえ、視点操作をフローティングでも出した(mmview2 の pexp-rework-07・08) | 有り(タスク §4) | 有り(タスク §4) |
| [20261121-site-vantage-physics-ground-skip-embedded-move](../../tasks/done/20261121-site-vantage-physics-ground-skip-embedded-move.md) | 簡易物理に接地の除外範囲と接地の控え、当たったまま始まる水平の移動の規則(相手の側へ進まない・相手の層を数えない・支持を上げない・壁ずりしない)を取り込んだ(mmview2 の ST-155・AC-83) | 有り(タスク §4) | 有り(タスク §4) |
| [20261121-site-vantage-view-ops-lock-pair-buttons](../../tasks/done/20261121-site-vantage-view-ops-lock-pair-buttons.md) | 視点の操作のパネルの固定の段をなくし、鍵を向きの各ボタンの右に組で出し、段の見出しを消して幅を 280 px にした(mmview2 の view-ops-lock-pair-buttons) | 無し | 有り(タスク §4) |
| [20261115-site-vantage-hide-volume-corner-handles](../../tasks/done/20261115-site-vantage-hide-volume-corner-handles.md) | スペースクリアの形状編集を、底面と上面の隅・頂点・中点の 16 px の丸と、隅に載せると出る垂直変形・回転の取っ手(外れても 1 秒残る)にし、上面の中央の高さのハンドルと角の四角をなくした(mmview2 の pchv-ui-02。要件 REQ-990・REQ-1101・AC-1653・AC-1654、機能設計 §62.4.3・§62.14.8、詳細設計 §62.18.2、UT-8680〜UT-8686、FT-4844〜FT-4846) | 有り(タスク §4) | 有り(タスク §4) |
| [20261115-site-vantage-hide-volume-edit-cloud-view](../../tasks/done/20261115-site-vantage-hide-volume-edit-cloud-view.md) | スペースクリアの操作パネルに区画「点群の表示」を足し、作成・編集中の立体の外の点を描かない・中の点をマゼンタで描くを 2 つのチェックで選べるようにした(mmview2 の pchv-ui-04。値は設定 panels.hideVolume に覚え、パノラマの表示では押せない。要件 REQ-1117・AC-1655〜AC-1657、機能設計 §62.4.11、詳細設計 §62.26、UT-8690〜UT-8697、FT-4850〜FT-4852) | 有り(タスク §4) | 有り(タスク §4) |
| [20261115-site-vantage-physics-marks-port](../../tasks/done/20261115-site-vantage-physics-marks-port.md) | 簡易物理の表示を mmview2 にそろえた: 灰の上掛けを #e0e0e0 にし色を値のまま持つ、当たったまま始まった移動で動けた間は当たりを出さない、離した後も落とし直しで位置が変わらなければ箱の縁の判定を保つ、判定の行の当たりをダークでも読める組にする、節の本文を既定で畳み「詳細設定」の入切をスイッチの行にし「下に落とす」を常に入の押せないスイッチにした(機能設計 §65.4・§65.8・§65.9.1、詳細設計 §65.14・§65.24、UT-8791〜UT-8794、FT-4885・FT-4886) | 無し | 有り(タスク §4) |
| [20261115-site-vantage-hide-volume-gizmo-horizontal-rotate](../../tasks/done/20261115-site-vantage-hide-volume-gizmo-horizontal-rotate.md) | 移動のギズモに視点の側の象限の X-Y の面と水平の回転の円弧を添え、操作パネルの移動の欄の下に「水平の回転」(回転量・+Z / −Z)を出した(3D モデルとスペースクリア。mmview2 の cad-gizmo-move-with-horizontal-rotate・pchv-ui-06。3D モデルの設定「移動のギズモに水平の回転を出す」で切り替え、既定 ON。要件 REQ-1118・REQ-1100・AC-1658〜AC-1660、機能設計 §13.19.5・§62.4.5、詳細設計 §14.14.11・§62.17.4、UT-8698〜UT-8704、FT-4853〜FT-4854) | 有り(タスク §4) | 有り(タスク §4) |
| [20261115-site-vantage-measure-export](../../tasks/done/20261115-site-vantage-measure-export.md) | 計測の節に「書き出し」を足し、表示している計測を CSV(点ごとの行)・DXF(R12・種類ごとの画層)・PDF(3D 表示の図と表)に書き出せるようにした(IVION の書き出しに合わせる。共有リンクは持たない。要件 REQ-1119、機能設計 §12.14、詳細設計 §13.14、UT-8711〜UT-8721、FT-4855〜FT-4858) | 有り(タスク §4) | 有り(タスク §4) |
| [20261115-site-vantage-project-explorer-click-pick](../../tasks/done/20261115-site-vantage-project-explorer-click-pick.md) | プロジェクトエクスプローラーの「画面から拾う」を、候補の一覧のダイアログから、拾うモードで 3D 表示の POI の印・計測のラベル・3D モデルの形(と 2D フロアマップの POI の印)をクリックして取り込み先へ入れる方式にした(mmview2 の pexp-rework-05。要件 REQ-1011・REQ-1124・AC-1670・AC-1671、機能設計 §63.6.1、詳細設計 §63.5.2、UT-8731〜UT-8737、FT-4865・FT-4866) | 有り(REQ-1011・REQ-1124) | 有り(タスク §4) |
| [20261115-site-vantage-hide-volume-map-edit](../../tasks/done/20261115-site-vantage-hide-volume-map-edit.md) | 作成・編集中のスペースクリアを 2D フロアマップに上から見た形で描き、形状編集のモードでは隅・頂点・中点のハンドル、内側のドラッグ、回転の取っ手で地図の上でも変形・移動・回転できるようにした(垂直・傾けた立体は輪郭と移動・回転だけ。mmview2 の pchv-ui-05。地図のギズモは持たない。要件 REQ-995・AC-1415・AC-1700〜AC-1702、機能設計 §62.7、詳細設計 §62.27、UT-8821〜UT-8827、FT-4895〜FT-4897・FT-4446) | 有り(タスク §4) | 有り(タスク §4) |
| [20261115-site-vantage-view-preset](../../tasks/done/20261115-site-vantage-view-preset.md) | 右パネル「ビュープリセット」を足し、現在のビュー(点群 / パノラマ・クロップ・投影・カメラ)を名前・メモ・キャプチャのサムネイル付きでローカルに保存して行のクリックで再現・再設定・削除でき、保存・編集のパネルを埋め込みとフローティングで出し、プロジェクトエクスプローラーの「今の視点を足す」をビュープリセットにした(mmview2 の view-preset) | 無し | 有り(タスク §4) |
| [20261115-site-vantage-project-explorer-row-actions](../../tasks/done/20261115-site-vantage-project-explorer-row-actions.md) | プロジェクトエクスプローラーの 3D モデル・領域削除・ビュープリセット・計測の行に、各機能の一覧の行と同じ操作のボタン(表示・ロック・ジャンプ・除去・形状・再現・編集)と「⋮」の先頭の属性編集… / 編集を足し、「⋮」の全項目に絵を付けた(mmview2 の pexp-rework-03・04) | 無し | 有り(タスク §4) |
| [20261115-site-vantage-measure-in-panorama](../../tasks/done/20261115-site-vantage-measure-in-panorama.md) | パノラマの表示でも点群の表示と同じ計測の道具で測れるようにした(拾う所は今のパノラマの奥行きの画像の面と 3D モデル。道具を選んでいる間は印・POI・3D モデルのクリックを点の置きにし、Escape は計測が先。道具と置いている点は表示の行き来で保つ。拡大鏡を出す。IVION に合わせる。要件 REQ-1140・REQ-1141・AC-1710〜AC-1714、機能設計 §12.15・§20.3、詳細設計 §13.15、UT-8851〜UT-8854、FT-4905〜FT-4908) | 有り(タスク §4) | 有り(タスク §4) |
| [20261115-site-vantage-measure-ivion-tools](../../tasks/done/20261115-site-vantage-measure-ivion-tools.md) | 計測の種類とキー操作を IVION にそろえた(IVION の 13 種(距離・多角形・長方形・円形の横・縦を含む)と、その後ろに角度・方位角・断面・3 点の円。横・縦は面へ寄せて青の点線で示す。数字のキー 1〜6・Shift・Alt で種類を選び、Escape は 1 回で道具も外し、多角形は始点のクリックで閉じる。前の版の距離・高さ・面積はポリライン・直交・多角形(自由)へ読み替える。要件 REQ-1155〜REQ-1157・AC-1740〜AC-1746、機能設計 §12.4・§12.5・§12.7・§12.8・§12.16、詳細設計 §13.16、UT-8941〜UT-8963、FT-4935〜FT-4940) | 有り(タスク §4) | 有り(タスク §4) |
| [20261115-site-vantage-hide-volume-place-by-normal](../../tasks/done/20261115-site-vantage-hide-volume-place-by-normal.md) | スペースクリアを追加で置く向きを押した面の法線で決めるようにした(成す角 45° 未満は水平で床は上へ・天井は下へ 1 m、45° 以上は壁に沿って鉛直に立てて手前へ 1 m。面の向きが取れなければ床。法線は再配置の選択面に合わせると同じ取り方で、メニューは開いた時点で読む)。案内文を mmview2 の今の文に取り込んだ(mmview2 の pchv-ui-03。要件 REQ-1145・AC-1720〜AC-1723、機能設計 §62.15.5、詳細設計 §62.25.11、UT-8881〜UT-8886、FT-4915〜FT-4917) | 有り(タスク §4) | 有り(タスク §4) |
| [20261115-site-vantage-hide-volume-small-fixes](../../tasks/done/20261115-site-vantage-hide-volume-small-fixes.md) | スペースクリアの縞の面・水色の上面に polygonOffset(−3/−3)を付け、枠線の実線・点線の深度の比較を視点へ距離の 1% 寄せて、床と同じ高さの縞と底辺が点群・パノラマの深度に負けて欠けないようにした。一覧が空・該当なしでも埋め込みの操作パネルを区画の下端に置く一覧の場所 `.list-area` を足した(mmview2 の d2bcada78・043dbe6f7。機能設計 §62.14.3・§62.14.11・§62.4.2、詳細設計 §62.24.12・§62.21.3、UT-8971〜UT-8973、FT-4945〜FT-4947) | 無し | 有り(タスク §4) |
