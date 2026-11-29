---
feature: bundle-editor
title: NavVis bundle 編集ツール
updated: 2026-11-02
---

# 詳細設計書 — NavVis bundle 編集ツール

> V字の下段。上位: [`functional-design.md`](functional-design.md) / 対になる試験仕様: [`test-unit.md`](test-unit.md)(単体試験)。
>
> この文書は地図であり、正はコードとテスト。コードから読めないこと(責務の境界・データと I/F の契約・状態遷移と不変条件・エラー方針・なぜその構造か)だけを書く。

## 本文の分割(目次)

本文は下表のファイルへ分けてある(規約: rvc-dev-model の `docs/writing-conventions.md` §4)。節番号(§)は通しで振ってあるので、「detailed-design.md §n.m」への参照は下表で該当ファイルを引いてから § を辿る。節を追加・修正するときは該当ファイル側を編集する(このファイルへ書き戻さない)。

| 節 | ファイル |
|---|---|
| 1. ファイル構成設計(1.1.〜1.4.) | [01-02-files-data.md](detailed-design/01-02-files-data.md) |
| 2. データ詳細設計(2.1.〜2.7.) | [01-02-files-data.md](detailed-design/01-02-files-data.md) |
| 3. I/F 詳細設計(3.1.〜3.7.) | [03-interface.md](detailed-design/03-interface.md) |
| 1. ファイル構成設計のうちデスクトップアプリ(1.5.〜1.7.)/ 2. データ詳細設計のうちデスクトップアプリ(2.8.〜2.10.)/ 3. I/F 詳細設計のうちデスクトップアプリ(3.8.〜3.11.) | [01-03-app.md](detailed-design/01-03-app.md) |
| 4. 関数・クラス等プログラムレベル設計(4.1.〜4.11.) | [04-05-program-flow.md](detailed-design/04-05-program-flow.md) |
| 5. 主要な処理のプログラムレベル処理フロー(5.1.〜5.7.) | [04-05-program-flow.md](detailed-design/04-05-program-flow.md) |
| 4. 関数・クラス等プログラムレベル設計のうちマスクの適用(4.12.〜4.19.)/ 5. 処理フローのうちマスクの適用(5.8.〜5.10.) | [04-05-mask-apply.md](detailed-design/04-05-mask-apply.md) |
| 4. 関数・クラス等プログラムレベル設計のうちデスクトップアプリ(4.20.〜4.25.)/ 5. 処理フローのうちデスクトップアプリ(5.11.〜5.18.) | [04-05-app.md](detailed-design/04-05-app.md) |
| デスクトップアプリの編集: 1. ファイル構成(1.8.〜1.10.・1.37. core の読むだけの入口)/ 2. データ(2.11.〜2.12.)/ 3. I/F(3.12.〜3.16.)/ 4. プログラム(4.26.〜4.29.)/ 5. 処理フロー(5.19.〜5.27.) | [08-app-edit.md](detailed-design/08-app-edit.md) |
| 配布物(Windows x64): 1. ファイル構成(1.11.〜1.12.)/ 2. データ(2.13.〜2.15.)/ 3. I/F(3.17.〜3.19.)/ 4. プログラム(4.30.〜4.31.)/ 5. 処理フロー(5.28.〜5.29.) | [09-package.md](detailed-design/09-package.md) |
| 点群表示のカメラ・地点の移動・投影と向きのボタン・回り込み・クロップ: 1. ファイル構成(1.13.)/ 2. データ(2.16.)/ 4. プログラム(4.32.〜4.35.)/ 5. 処理フロー(5.30.〜5.32.) | [10-cloud-camera.md](detailed-design/10-cloud-camera.md) |
| データセットの色とパノラマの番号: 1. ファイル構成(1.14.)/ 2. データ(2.17.)/ 4. プログラム(4.36.〜4.37.)/ 5. 処理フロー(5.33.) | [11-dataset-style.md](detailed-design/11-dataset-style.md) |
| パノラマの正距円筒の表示: 1. ファイル構成(1.15.)/ 2. データ(2.18.)/ 4. プログラム(4.38.〜4.40.)/ 5. 処理フロー(5.34.〜5.36.) | [12-pano-equirect.md](detailed-design/12-pano-equirect.md) |
| ぼかしの設定とべた塗りの色(道具の行・書き出しのダイアログ・版 1 の知らせ): 1. ファイル構成(1.16.)/ 2. データ(2.19.)/ 4. プログラム(4.41.〜4.42.)/ 5. 処理フロー(5.37.) | [13-blur-settings.md](detailed-design/13-blur-settings.md) |
| 点群表示のボリュームの見え方(点群の裏の判定・描画先と描く順)とエッジの強調(Eye-Dome Lighting): 1. ファイル構成(1.17.)/ 4. プログラム(4.43.)/ 5. 処理フロー(5.38.) | [14-volume-occlusion.md](detailed-design/14-volume-occlusion.md) |
| データセットごとの点群の表示(目のボタン・LOD と床の点・強調からの外し方・すべて消したときの文言): 1. ファイル構成(1.18.)/ 4. プログラム(4.44.〜4.45.)/ 5. 処理フロー(5.39.) | [15-cloud-dataset-visibility.md](detailed-design/15-cloud-dataset-visibility.md) |
| データセットとパノラマの一覧(左の列の上下 2 枠・選ぶデータセット・境目の比率): 1. ファイル構成(1.19.)/ 2. データ(2.20.)/ 4. プログラム(4.46.〜4.47.)/ 5. 処理フロー(5.40.) | [16-dataset-list.md](detailed-design/16-dataset-list.md) |
| 点群の点の色の選び方(カラー / データセットの色・色の表の当て方・選び口): 1. ファイル構成(1.20.)/ 4. プログラム(4.48.)/ 5. 処理フロー(5.41.) | [17-cloud-color-mode.md](detailed-design/17-cloud-color-mode.md) |
| ボリュームごとの処理の方式・強さ・色(値の解決と重なりの規則・属性の欄・強さの入力・一覧の表記): 1. ファイル構成(1.21.)/ 2. データ(2.21.)/ 4. プログラム(4.49.) | [18-per-volume-settings.md](detailed-design/18-per-volume-settings.md) |
| 点群の処理の切り替えとプレビュー(点の判定・塗り方の集計・状態・ノードへの当て方・道具の行): 1. ファイル構成(1.22.)/ 4. プログラム(4.50.〜4.54.)/ 5. 処理フロー(5.43.) | [19-cloud-process-preview.md](detailed-design/19-cloud-process-preview.md) |
| 垂直のボリューム(向きと面・局所座標の判定・置く・ハンドル・描き方と 2D 地図・一覧と属性・正対して寄る): 1. ファイル構成(1.23.)/ 2. データ(2.22.)/ 3. I/F(3.20.)/ 4. プログラム(4.55.〜4.59.)/ 5. 処理フロー(5.44.〜5.45.) | [20-vertical-volume.md](detailed-design/20-vertical-volume.md) |
| 階名で選ぶフロアセレクタと複数の階の 2D 地図(階名でまとめる判定・選択の持ち方・サイト地図の読み方): 1. ファイル構成(1.24.)/ 2. データ(2.23.)/ 4. プログラム(4.60.〜4.62.)/ 5. 処理フロー(5.46.) | [21-floor-by-name.md](detailed-design/21-floor-by-name.md) |
| 点群の品質(preset・詳細度・範囲・最小ノードサイズ・遠平面の当て方): 1. ファイル構成(1.25.)/ 2. データ(2.24.)/ 4. プログラム(4.63.)/ 5. 処理フロー(5.47.) | [22-cloud-quality.md](detailed-design/22-cloud-quality.md) |
| 2D 地図の回転(角度の持ち方・変換・右ドラッグとボタン): 1. ファイル構成(1.26.)/ 2. データ(2.25.)/ 4. プログラム(4.64.)/ 5. 処理フロー(5.48.) | [23-map-rotate.md](detailed-design/23-map-rotate.md) |
| 点群表示のマーカーの遮蔽と高さ: 1. ファイル構成(1.29.)/ 2. データ(2.28.)/ 4. プログラム(4.68.)/ 5. 処理フロー(5.51.) | [26-marker-occlusion.md](detailed-design/26-marker-occlusion.md) |
| 点群表示と 2D 地図の背景色: 1. ファイル構成(1.30.)/ 2. データ(2.29.)/ 4. プログラム(4.69.)/ 5. 処理フロー(5.52.) | [27-view-background.md](detailed-design/27-view-background.md) |
| 左右の列の大きさとパノラマの全周: 1. ファイル構成(1.31.)/ 2. データ(2.30.)/ 4. プログラム(4.70.)/ 5. 処理フロー(5.53.) | [28-panel-layout.md](detailed-design/28-panel-layout.md) |
| 自由の点群マスク: 1. ファイル構成(1.32.)/ 2. データ(2.31.)/ 4. プログラム(4.71.)/ 5. 処理フロー(5.54.) | [29-free-volume.md](detailed-design/29-free-volume.md) |
| パノラマ表示での点群マスクの遮蔽: 1. ファイル構成(1.33.)/ 4. プログラム(4.72.)/ 5. 処理フロー(5.55.) | [30-pano-depth-occlusion.md](detailed-design/30-pano-depth-occlusion.md) |
| 点群の重なりの整理: 1. ファイル構成(1.34.)/ 2. データ(2.32.)/ 4. プログラム(4.73.)/ 5. 処理フロー(5.56.) | [31-cloud-overlap-winner.md](detailed-design/31-cloud-overlap-winner.md) |
| マスクのサムネイル・Panoマスクの名前・全周の見えている範囲: 1. ファイル構成(1.35.)/ 2. データ(2.33.)/ 4. プログラム(4.74.)/ 5. 処理フロー(5.57.) | [32-mask-thumbnails.md](detailed-design/32-mask-thumbnails.md) |
| NVD(入力の種類の判定・サイトへの写像・書き出しと注記・既定の名前・地図の代わりの上面図): 1. ファイル構成(1.36.)/ 2. データ(2.34.)/ 3. I/F(3.21.)/ 4. プログラム(4.75.)/ 5. 処理フロー(5.58.) | [33-nvd.md](detailed-design/33-nvd.md) |
| 6. 対応関係 | [06-07-mapping-constraints.md](detailed-design/06-07-mapping-constraints.md) |
| 7. 既知の制約 | [06-07-mapping-constraints.md](detailed-design/06-07-mapping-constraints.md) |
