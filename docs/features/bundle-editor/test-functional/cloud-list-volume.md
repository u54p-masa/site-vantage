<!-- test-functional.md の続き(§2.24。50KB の上限を超えるため分けた)。目次: ../test-functional.md -->

## 2.24. 点群表示・一覧・ボリュームのケースの記号(FT-127 以降)

- 要素の指し方(data-testid): データセットの位置 k は上の枠の並び(`bundle_<serial>.json` の順)の 0 始まり。上の枠の行は `dataset-<k>`(選ぶのは `dataset-pick-<k>`、今いる印は `dataset-here-<k>`、点群の目は `dataset-cloud-<k>`、色の見本は `dataset-color-<k>`(属性 `data-color` が今の色)、「#」は `dataset-numbers-<k>`)。下の枠の行は `pano-<k>/<番号>`、見出しは `pano-list-title`、境目は `left-splitter`。中央の列のビューと地図の境目は `center-splitter`。押している状態は `aria-pressed`、薄くしている状態は `getComputedStyle` の `opacity` が 1 未満であることで見る。
- 点群表示の右下: 点数の表示は `cloud-counts`(「表示 n / 上限 m 点」。n・m は桁の区切りを除いて読む)、点の色 `cloud-color-mode`、エッジの強調 `cloud-edl`、点の大きさ `cloud-point-size-mode`・`cloud-point-size`、上限 `cloud-budget`。視点の欄は `cloud-view-bar`(`cloud-crop`・`cloud-perspective`・`cloud-ortho`・`cloud-orient-top|bottom|side|bird`)、回り込みの行は `cloud-orbit-row`(`cloud-orbit-slider`・`cloud-orbit-angle`・`cloud-orbit-ok`)。
- 準備を待つ: 点群を押し、`status-loading` から準備の進みが消えるまで待ち、続けて落ち着くのを待つ(上限 180 秒)。
- 落ち着くのを待つ: 視点を変えた後、n が 2 秒変わらず、2 秒おきに採るビューのスクリーンショットが「変わらない」になるまで待つ(上限 60 秒)。点群表示のスクリーンショットは、ケースが別に示さなければ落ち着いてから採る。ドラッグは動かし終えてから 200 ms 置いて離す(慣性を付けない。機能設計書 §2.10.1)。
- 手順 U2(覚えた設定を分ける): 手順 L の `args` に `--user-data-dir=<作業フォルダ>/ud` を足す。比率・データセットの色など、アプリが覚える値が前の実行から独立する。同じケースで起動し直すときも同じフォルダを渡す。
- 垂直の 2 点 a・b: a は c と c のまわりの 40 px おきの格子の点を c に近い順(同じ距離なら c の真上から時計回りの順)に試し、「矩形のボリューム」で候補から候補 + (160, 80) までドラッグして一覧に項目が足された最初の候補(上面の高さの条件は付けない。手順 V の矩形の s とは別に決める。VLX では c + (0, −40))。b は a + (dx, −dy) を dx が 160・0・−160、dy が 120・200・280 の順の組で試し、「垂直のボリューム」で a から b までドラッグして一覧に項目が足された最初の組(試し置きは Ctrl+Z で消す)。
- 色の画素数 N(S, c): スクリーンショット S のうち、3 チャネルとも色 c から ±16 に入る画素の数。
- 中の点の確認: 手順 V で置いた矩形のボリュームを選んだまま、toggle-highlight を入れて 2 秒待ってビューを採り、R(s と s + (160, 80) を対角とする矩形)の中に #ff2ec0(±16)の画素が 100 以上あることを確かめてから、toggle-highlight を切って 2 秒待つ。満たさないときは、その後の R の変化を判定せず、採ったビューを証跡に残して不合格とする。
- 道具の行: 道具は `tool-<道具>`(`select`・`volumeRect`・`volumePolygon`・`maskRect`・`maskPolygon`・`volumeVertical`)、知らせの行は `edit-notice`。ぼかしの設定は `blur-method-gaussian|mosaic|fill`・`blur-strength-range`・`blur-strength-input`・`blur-fill-color`、点群の処理は `cloud-process-cut|blur|mosaic|fill`・`cloud-process-strength-range`・`cloud-process-strength-input`・`cloud-process-fill-color`。色を選ぶ枠は `<接頭辞>-picker` で、見本 `<接頭辞>-swatch-<i>`(属性 `data-color` が色)・「その他の色…」`<接頭辞>-other`・「既定に戻す」`<接頭辞>-reset`。
- 幅を合わせる: 「ビューの幅を W にする」は、メインの evaluate で `BrowserWindow.getAllWindows()[0].setContentSize(窓の内側の幅 + W − view-canvas の幅, 1000)` を呼んで 600 ms 待つことを 3 回繰り返す(左右の枠の幅が窓の幅で変わるため)。「窓を最小幅にする」は `setContentSize(960, 1000)` を呼んで 800 ms 待つ(960 は `main/window.ts` の `minWidth`)。
- 手順 Z(道具の行の覆い): レンダラの evaluate で、道具の行(要素 `be-edit-toolbar`)の中の `button`・`input`・`select` のうち `offsetParent` が null でないものを集め、各要素の矩形の中心で `document.elementFromPoint` を取る。当たったものが要素自身・その子孫・要素を含む `label` のどれでもない要素を「覆われた操作」とし、data-testid(無ければ文字)と当たった要素を控える。`be-edit-toolbar`・`view-corner`・`view-canvas` の矩形と、集めた要素の data-testid の集合も読む。ケースが押すと示す要素は、矩形の中心の座標を `page.mouse.click` で押す。
- 属性の欄: 処理は `attr-panorama`・`attr-point-cloud`(選択欄)、強さは `attr-pano-strength-range|input`・`attr-cloud-strength-range|input`、色は `attr-pano-fill-color`・`attr-cloud-fill-color`、底面・上面の高さは `attr-z-bottom`・`attr-z-top`。マスクの一覧の項目は `mask-<id>`、削除のボタンは `mask-remove-<id>`。
- プレビューの札: `preview-busy`(パノラマ)・`cloud-preview-busy`(点群)、道具の列の回る印は `preview-busy-spin`・`cloud-preview-busy-spin`。
