<!-- detailed-design.md の分割パーツ(13. 点をピックして測る計測)。節番号(§)は本体の続き。目次: ../detailed-design.md -->

## 13. 点をピックして測る計測

上位は機能設計 §12。ピックの移植元は BE `src/renderer/view/point-pick.ts` の `pickFloorPoint`。BE は点ごとに three の `Vector3.project` を通し、オルソのカメラとクロップ・重なりの印を見る。本機能は一人称の透視のカメラだけで、ノードごとに行列を倍精度で合成してから点を写し、拾える形状を `Pickable` の口にまとめる。

### 13.1. ファイル構成

| ファイル | 責務 |
|---|---|
| `shared/measure.ts` | 新規。種類・保存と IPC の形・上限、その検証(`parseMeasurement`)、1 サイトの列へ書き・消しを当てる純関数。main と renderer が同じ関数を使う |
| `main/measure-store.ts` | 新規。サイトごとのファイルの読み書きとメモリの写し、インスタンスの削除での片付け(§13.3) |
| `renderer/view/pick.ts` | 新規。`Pickable`・`PickQuery`・`PickHit`、点群のピックの純関数、複数の `Pickable` から最も手前を選ぶ関数(§13.5) |
| `renderer/view/measure-math.ts` | 新規。種類ごとの値か理由を求める純関数(§13.6) |
| `renderer/view/measure-format.ts` | 新規。桁と単位での文字列化の純関数 |
| `renderer/view/measure-draw.ts` | 新規。計測の列とカメラから、画面の px の線・面・印・ラベルの描画の列を作る純関数。近平面での切り取りを持つ(§13.8) |
| `renderer/view/measure-overlay.ts` | 新規。描画の列を SVG とラベルの要素へ書くだけの DOM の層 |
| `renderer/view/measure-tool.ts` | 新規。操作の状態機械の純関数(§13.9)と数字のキーの割り当て(§13.16.4) |
| `renderer/view/measure-plane.ts` | 新規。横・縦の種類の点の寄せ方、長方形の 4 隅、円形の面の純関数(§13.16.2) |
| `renderer/view/map-measure.ts` | 新規。2D フロアマップの計測のカメラ・描き方・置き方の純関数(§13.17) |
| `renderer/view/measure-controller.ts` | 新規。状態機械・ピック・描画・断面の走査の配線と、ポインタとキーの受け口。Angular を知らない |
| `renderer/view/measure-section.ts` | 新規。断面の走査と図の割り付けの純関数(§13.7) |
| `renderer/services/measure.service.ts` | 新規。今のサイトの計測の列・選択・道具の signal、読み込みと保存、知らせ(§13.10) |
| `renderer/app/measure-panel.ts` | 新規。右パネルの「計測」の節(機能設計 §12.4) |
| `renderer/app/measure-section-band.ts` | 新規。中央パネルの下端の断面の帯と図(2D の canvas) |
| `renderer/view/cloud-view.ts` | 描いているノードの読み取りの口 `drawnNodes` と、その組の版 `drawnVersion` を足す(§13.5.2) |
| `renderer/view/cloud-navigator.ts` | ポインタとキーを先に取る口 `pointerClaim`、クリックの判定、`moving` を足す(§13.9.2) |
| `renderer/view/site-fit.ts` | 向きを保って点の列を収める視点の関数を足す(「見る」) |
| `renderer/view/site-view-controller.ts` | `MeasureController` の配線、描く前の描画の列の書き直し、カーソル、点の列へ視点を当てる口 |
| `shared/bridge-api.ts`・`preload/preload.ts`・`main/ipc.ts`・`main/main.ts`・`renderer/services/bridge.service.ts` | 計測の 3 つの口(§13.4)。`instancesRemove` から `MeasureStore.removeInstance` を呼ぶ |
| `shared/bridge-api.ts`・`main/settings-store.ts`・`renderer/services/settings.service.ts` | 設定の `measureDigits`(§13.3.2)と `measureUnits`(§13.19.1) |
| `renderer/app/app-shell.ts`・`viewport.ts`・`confirm-dialog.ts`・`app.config.ts`・`i18n/*.json` | 節と帯の配置、SVG の層の要素と配線、削除の確認、`MeasureService` の提供、文言 |
| `shared/test-probe.ts` | レンダラの口に計測を足す(§13.10) |
| `vitest.config.ts` | カバレッジの除外に `measure-overlay.ts` を足す |
| `shared/measure-export-api.ts` | 新規。書き出しの 2 つの口の形・上限・検証(§13.14.4) |
| `renderer/view/measure-export.ts` | 新規。CSV・DXF のバイト列と PDF の表の行を作る純関数(§13.14.1〜§13.14.3) |
| `renderer/services/measure-export.service.ts` | 新規。書き出しの流れと結果の 1 行の signal(§13.14.6) |
| `main/measure-export.ts` | 新規。保存の画面・写し・PDF の HTML・書き込みと口の登録(§13.14.5)。`main.ts` が Electron の部品を渡す |
| `renderer/view/pano-magnifier.ts` | 新規。パノラマの表示の拡大鏡の置き場と写す範囲の純関数と、拡大鏡の canvas へ描く DOM の部品(§13.15.3) |
| `renderer/view/pano-view-controller.ts`・`renderer/view/measure-controller.ts` | パノラマの表示の計測の入力の振り分けと拡大鏡の配線、道具を選んでいるかの読み取り `active`(§13.15.2) |

単体試験しやすい分け方: 値・ピック・描画の列・状態機械・断面・保存の列の操作は DOM と three の無い純関数に置き、カメラは行列と位置の数値で受ける。`MeasureController` は `Pickable`・描画の書き手・フレームの口を差し替えて試す。DOM に触れるのは `measure-overlay.ts` と `app/` の部品だけである。

### 13.2. 計測のデータ

| 項目 | 内容 |
|---|---|
| `id` | レンダラが `crypto.randomUUID()` で発番する文字列 |
| `kind` | 17 の種類のキー(§13.16.1)。前の版の `distance`・`height`・`area` は読むときに読み替える |
| `name` | 1〜100 字(コードポイントで数える。`Array.from` の長さ)。作ったときの言語の既定の名前を文字列で持ち、言語を替えても変えない |
| `visible` | 表示の入切 |
| `points` | サイト座標(m)の倍精度の 3 つの有限の数の列。絶対値は 10⁸ 以下 |
| `width` | `section` だけ。帯の全幅(m)、0.05〜50。`section` 以外の種類が持つ行は不正として拒む |
| `createdAt` | 作った時刻(UNIX ミリ秒の 0 以上の整数)。負の行は不正として拒む |

点の数は機能設計 §12.5(`polyline` 2〜200、多角形の 3 種 3〜200、他は固定)。数が種類に合わない計測と知らないキーを持つ計測は検証で拒み、置いている途中の計測は保存しない。`id` は 1〜64 字の文字列。列への書き・消しの純関数(`putMeasurement`・`removeMeasurement`)は元の列を書き換えずに新しい列を `Result` で返し、上限を超える新しい `id` と無い `id` は `invalidArgument` とする。値は保存せず、点からいつも求め直す。座標はデータセットに結び付けないので、データセットの表示を切っても計測は残る。

### 13.3. 保存

#### 13.3.1. 計測のファイル

置き場は `userData/measurements/<instanceId>/<siteId>.json`、形は `{version: 1, measurements: [...]}`。書くのは `MeasureStore` だけで、`json-file.ts` の一時ファイルと rename で書く。

- 列の順は作った順。書きは同じ `id` を置き換え、無ければ末尾へ足す。新しい `id` で 1,000 件を超えるなら `invalidArgument`(レンダラは先に種類のボタンを止める)。
- 読む: 32 MiB を超えるファイルと、JSON として読めない・`version` が新しい・最上位の形が合わない(`measurements` が配列でないなど)ファイルは `<siteId>.json.broken` へ退避し(1 世代)、空の列で `loadFailed` を真にする。形の合わない行と重なる `id` の後ろの行は捨てて知らせない。1,000 件を超える分は後ろを捨てる。
- 写し: 読んだサイトの列はメモリに持ち、書きはメモリへ当ててから全体を書く。`loadFailed` は読んだ後の最初の `measure:list` でだけ真を返す。書けなくてもメモリの値は新しいものにし、`saved` を偽で返す(次の書きで全体を書き直す)。
- インスタンスの削除で `measurements/<instanceId>/` を消し、写しも捨てる。ログアウトとサイトの切り替えでは消さない。
- パスは登録済みの `instanceId`(メインが発番した UUID)と整数の `siteId` だけで組み、レンダラの文字列を入れない。

1 ファイルにまとめないのは、1 サイトの書き込みで他のサイトの計測を書き直さず、壊れたときの巻き込みをそのサイトに留めるためである。

#### 13.3.2. 桁の設定

`settings.json`(§2.1)に `measureDigits: {length, area, angle}` を足す。値は小数の桁数の整数で、`length` 1〜4・`area` 1〜3・`angle` 0〜2、既定は 3・2・1。範囲の外の値は読むときに項目ごとに既定へ戻し、`settings:update` では拒む。`settings:update` の `measureDigits` は 3 項目を全部そろえて渡し、一部だけ・知らないキーを含むものは `invalidArgument` で拒む(レンダラは今の 3 項目に変えた 1 項目を重ねて渡す)。`version` は 1 のまま。

### 13.4. I/F

すべて `ipcRenderer.invoke` で、戻りは §3.3 の `Result`。サイトは `site:open` の `handle` で指し、メインが選択中のインスタンスと `SiteSession` のサイト ID に引く。閉じたサイトの `handle` は `aborted`。計測が `parseMeasurement` を通らないときは `invalidArgument`。

| チャネル | 引数 | 成功の値 |
|---|---|---|
| `measure:list` | `handle` | `{measurements, loadFailed}` |
| `measure:put` | `handle`・計測 1 件 | `{measurement, saved}`。`measurement` は検証の後にメインが持つ 1 件 |
| `measure:remove` | `handle`・`id` | `{saved}`。そのサイトに無い `id` は `invalidArgument` |

- メインは `site:open` のときに開いたサイトの ID を控え、`handle` を照合してから選択中のインスタンスと組にする。
- 1 回に 1 件だけを運び、列の全体を運ばない。置き換えと削除が行き違っても、互いの計測を上書きしないためである。
- `saved` が偽でも成功で返す。保存の失敗は操作の拒否ではなく、メモリの値は新しいもののため(機能設計 §12.11)。

### 13.5. ピック

#### 13.5.1. 拾える形状の口

`Pickable` は `pick(query)` だけを持ち、当たりが無ければ null を返す。`PickQuery` はカーソルと半径の px・視線の行列(射影 × ビュー、倍精度)・カーソルの光線・点を受けるかの判定 `accept`(任意)を持ち、`PickHit` はサイト座標の点・奥行き(視線の向きの成分)・形状の種類を持つ。

- `pickNearest(pickables, query)` は全部の当たりのうち奥行きが最小のものを返す。同じ奥行きなら列の先。
- 点群は `cloudPickable(view)` が `CloudView.drawnNodes` から作る。3D モデルは、光線とメッシュの面の最も手前の交点を返す `Pickable` を足せばよく(半径を使わない)、呼び手と計測は変えない。
- `accept` はクロップの外の点(と天井より上の点)を落とす口で、描くときと同じ判定を渡す。ドールハウスの裏側と範囲より奥の点は、`cloudPickable` が拾う時点の `CloudView` の状態で `pick-hidden.ts` の判定を当てて落とす(詳細設計 §12.12.3)。非表示の点(IVION の表示フラグ)は復号のマスク(§2.4)で配列に無く、消したデータセットは `drawnNodes` に入らないので、どちらも判定は要らない。

#### 13.5.2. 描いているノード

`CloudView.drawnNodes()` は今見せているノードごとに、`site_transform`・ノードの最小の角(倍精度)・箱・`positions`(Float32、ノード基準)・`colors` を返す。配列は写さず参照を渡し、読む側は書かない。

`drawnVersion` は見せているノードの組が変わるたび(選び直し・載せる・捨てる・データセットの表示の切り替え・`reset`)に進む整数で、断面の「表示が変わりました」の判定に使う。

#### 13.5.3. 点群のピック

`pickCloudPoint(nodes, query)` の順序は次のとおり。

1. ノードの箱をサイト座標の外接球(中心は `S` で移した箱の中心、半径は半分の対角 × `S` の列の長さの最大)にし、カーソルの光線を軸・半角を `atan(半径 px × 1.5 ÷ 焦点距離 px)` とする円錐に入り得ないノードを飛ばす(BE と同じ判定)。
2. 残ったノードごとに `M = 視線の行列 × S × T`(`T` は最小の角への平行移動)を倍精度で合成し、各点の `(l, 1)` を `M` で写す。`w` が近平面より手前の点と、カーソルから半径の px を超える点を飛ばす。
3. 残りのうち `w`(透視の射影では視線の向きの奥行き)がそれまでの最小より小さい点だけ、`S × (最小の角 + l)` を倍精度で求めて `accept` に問い、通れば最小を置き換える。

- 半径は 6 px(`PICK_RADIUS_PX`)で、CSS の px で数える。半径ちょうどの点を行列の丸めで落とさないよう、比較は半径の 2 乗 × (1 + 10⁻⁹) で行う(印の当たりの 8 px も同じ)。
- 点を 1 つずつ three の `Vector3` で写さないのは、走査が描いている点の数に比例し、確保と行列の積の回数を減らすためである。`M` を倍精度で合成するので、サイト座標が原点から遠くても画面の位置の誤差は px の桁に入らない。
- 拾った点の誤差は、データの量子化(`metadata.scale`)と `l` の Float32 の丸め(ノードの辺 × 2⁻²⁴)の和である。辺 1 km のノードでも丸めは 0.06 mm で、長さの最も細かい桁 0.0001 m に届かない。

#### 13.5.4. 呼ぶ時機

クリックと点のドラッグは、そのたびにピックする。ホバー(候補の輪と仮の線)は最新のカーソルだけを控えて描画を 1 回求め、描く前(`beforeEachRender`)に、カーソルが動いていて `CloudNavigator.moving` が偽のときだけピックする。ピックの結果はその描画の同じフレームで書くので、結果が変わっても描画を重ねて求めない。カーソルが動かず描き直しだけのときは前の結果を使い、視点が動いている間は輪を消す。

### 13.6. 値の計算

`measure-math.ts` の `measureValues(measurement)` が、形の組(§13.16.1)ごとの値(機能設計 §12.5 の表)か、値ごとの理由(`overlap`・`selfIntersecting`・`collinear`・`notHorizontal`)を返す。パネル・ラベル・試験の口が同じ結果を使う。計測は不変のオブジェクトで、結果は参照ごとに `WeakMap` で覚える。

- 式と求められない条件の正は機能設計 §12.5。すべて倍精度で、最初の点を引いた相対の座標で計算する。サイト座標は原点から数百 km になり得て、外積・面積の式で絶対の座標どうしを掛けると、桁落ちが 0.01 m² の桁へ届くためである。
- 辺の交差: Newell のベクトル `N` に垂直な平面の 2 軸を作り(`N` が 0 なら x・y)、投影した 2D で辺の組をすべて調べる。隣り合う辺は共有する端の他で重なる(折り返す)ときだけ、隣り合わない辺は端の接触と一直線上の重なりも交差とする。判定は向きの符号の積で行い、符号の 0 の許しは辺の長さの積 × 10⁻¹² とする。
- 円の判定は `|a × b| ≤ |a| |b| × sin 0.1°` で、中心と半径の式の分母が 0 に近づく前に止める。

### 13.7. 断面

#### 13.7.1. 走査

`SectionScan` は帯(機能設計 §12.9)の中の点を、始めに取った `drawnNodes` の列から少しずつ集める。`step(budget)` が走査した点の数で止まり、終わったら結果を返す。

- 始めに、サイト座標のノードの外接箱と帯の長方形が x・y で交わるノードだけを残す(長方形の 2 軸と x・y の 4 軸の分離軸の判定)。ノードの配列は参照で持ち、走査の途中で `CloudView` がノードを捨てても読み終えるまで持つ。
- 点ごとに §13.5.3 の 3 と同じくサイト座標を倍精度で求め、`accept` を通り、帯の中なら `t`・`z`・色を集める。
- 間引き: 帯の中の点が 50 万点を超えたら、乱数の種を固定した貯留抽出(Algorithm R)で 50 万点を一様に残す。全体の数は数え続け、図の上に「N 点のうち 50 万点」を出す。種を固定するのは、同じ表示から同じ図が出て試験で比べられるためである。
- 終えたら `t` の昇順に並べる(添字の配列を並べ、同じ `t` は集めた順を保つ)。
- 走査の始めに `drawnVersion` を控え、図を出している間に値が変われば `stale` を真にする(機能設計 §12.9 の「表示が変わりました」)。自動では求め直さない。

`MeasureController` は `onBeforeRender` で 1 フレームに 200 万点ずつ `step` を回し、終わるまで描画を続けさせる。同じ断面で求め直す・帯の幅を変える・断面を閉じる・サイトを替えると、走っている走査を捨てる。

#### 13.7.2. 図

- 表示の変換: 横は `t`、縦は `z` で、全体を収める変換を点の範囲(点が無ければ 0〜`L` と 2 点の高さ)に 5% の余白を足して求める。縦横をそろえるときは 1 m の px を縦横の小さい方に合わせる。
- 目盛り: 約 80 px に当たる生の間隔以上で最も小さい 1・2・5 × 10ⁿ m を選ぶ(切り上げ)。文字は長さの桁。
- 最寄りの点: `t` で並んでいるので、カーソルの横の位置 ± 8 px に当たる `t` の範囲を二分探索で切り出し、その中で画面の距離が最小の点を返す。50 万点でもカーソルの移動ごとに全点を走査しない。

### 13.8. 描き方

線と点の印は canvas の上に重ねた 1 枚の SVG に、ラベルは同じ層の HTML の要素に描く。層は `pointer-events: none` で、three のシーンに入れない。

- `measure-draw.ts` の `drawList` が計測ごとに画面の px の形とラベルを返す(形の種類は機能設計 §12.8)。`measure-overlay.ts` は要素を計測の `id` ごとに使い回して書く。
- 写像は §13.5.3 と同じ視線の行列で倍精度に行う。線分は同次座標で近平面に切ってから写し、多角形は近平面で切る(Sutherland–Hodgman の 1 面)。印とラベルは近平面より手前なら出さない。画面の外の要素も書く(SVG が切る)。
- 円は 3 点の平面の上の 128 の折れ線、角度と方位角の円弧は 32 の折れ線を 3D で作ってから写す。円弧の半径は 2 本の腕の短い方の 1/4 とする。
- 断面の帯の外形は、2 点の高さの平均の水平面の上の長方形。
- ラベルの当たり: クリックが当たったかは、`measure-overlay.ts` が書いたラベルの要素の矩形で `labelAt(x, y)` が答える(最後に書いたものが上)。ラベルに聞き手を付けないのは、ラベルの上で始めたドラッグも視点の操作にするためである。
- `beforeEachRender` で描画の列を作り直す。計測・選択・桁・言語・ホバーの結果が変わったら `requestRender` する。

値の文字列は `measure-format.ts` で、単位系(§13.19)で換えた値の `toFixed(桁)` の結果に空白と単位(m・m²・ft・ft²)を付ける(° は空白を置かない)。桁区切りは付けず、−0 は 0 と書く。一覧の行とラベルの主な値は `mainValue`、3D のラベルの文字列(種類ごとの接頭辞と理由)は `createLabelFormatter(桁と単位系, 文言を引く関数)` が作り、`Viewport` が言語と桁と単位系の変化のたびに `MeasureController.setFormatter` へ渡す。

### 13.9. 操作

#### 13.9.1. 状態機械

状態と遷移の正は機能設計 §12.7。`measure-tool.ts` の `step(state, event)` は、次の状態と呼び手が行う命令(計測の追加・更新・選択の変更・削除の確認を出す)の列を返す。時刻と座標とピックの結果は事象が運び、内部で時計とカメラを読まない。

- 事象: 種類の選び(null で外す)・クリック(座標・時刻・当たり・ラベルの当たり)・ホバー・取っ手の押下・ドラッグの移動・離す・Enter・Backspace・Escape・Delete・止める(サイトの切り替え・データセットの表示の切り替え・`setInputEnabled(false)`)。
- ダブルクリック: 前のクリックから 400 ms 以内・3 px 以内のクリック。点を足さずに終える(下限に満たなければ何もしない)。決まった数で終えた直後のダブルクリックの 2 回目は捨て、次の計測を始めない。
- 点の数の上限(200)に達したら、その点で終える。
- `dragging` は戻り先(`idle`・`armed`・`placing`)を持つ。離したら更新を 1 回出し、`placing` の中の点のドラッグは置いている計測を変えるだけで保存しない。Escape は押した時の点へ戻す。押したまま 3 px を超えて動かさずに離したとき、戻り先が `armed`・`placing` なら離した位置のクリックとして扱い(離す事象がクリックの座標・時刻・当たり・新しい id と名前を運ぶ。ダブルクリックの判定もクリックと同じ)、選んだ計測の印の上でも点を置く。戻り先が `idle` なら何もしない。持ち手の `up` は離した時刻も受ける。
- ドラッグ中のピックが外れたら直前の点に留める(押した時の点へ跳ばない)。
- ラベルの当たりで選ぶのは `idle` のクリックだけで、当たりも無ければ選びを解く。`armed`・`placing` のクリックはラベルの上でも点を置く(ラベルは点群の上に重なるので、選びに取ると置けない位置ができる)。
- 止める事象は置いている計測とドラッグを捨て、道具を外す。Escape も `placing`・`armed` から 1 回で `idle` へ戻す(§13.16.3)。
- `armed` に入るのは、そのサイトの件数が上限未満のときだけ。

#### 13.9.2. ポインタとキーの振り分け

`CloudNavigator` は依存に任意の `pointerClaim` を受ける。複数の持ち手を受けるときは `SiteViewController` が `combineClaims` で列にまとめ、先の持ち手から問う(列は下の「他の機能との取り合い」。他の持ち手は依存の `pointerClaims` で渡す)。`down` は先から問い、取った持ち手へ以後の移動・離す・取り消しを渡す。`hover` と `click` は全部へ、`key` は先から問って最初に真を返したところで止め、`lookDelayPx` は最大を取る。

- 口の形: `down(x, y, time, press)`・`move(x, y)`・`up(x, y, time)`・`cancel()`・`hover(x, y)`・`click(x, y, time, press)`・`key(code)`・`lookDelayPx()` と任意の `dragging`。`press` は押下のボタン・Shift・Ctrl(Meta を含む)・Alt・ポインタの番号で、3D モデルの持ち手が使う(§14.7.1。3D モデルの取り込みでこの形にそろえた。2026-11-03)。
- どのボタン・修飾キーの押下も先に `down` を問う。計測とクロップの取っ手は左ボタンで修飾キー(Shift・Ctrl)の無い押下だけを取り(`isPlainLeft`。Alt は見ない)、他は偽を返す。真(選んだ計測の印から 8 px の中)なら以後の移動・離す・取り消しをそちらへ渡し、見回しを始めない。押していない間の移動は `hover(x, y)`、canvas を出たら `hover(null)`。
- クリック: 取らなかった押下から離すまでの動きが 3 px 以内なら、どのボタンでも離した位置で `click(x, y, time, press)` を呼ぶ(計測は修飾なしの左のクリックだけで点を置き・選び、他は受けない。3D モデルは右のクリックでメニューを開く)。持ち手の `lookDelayPx()`(道具を選んでいる間は 3、他は 0)の分を超えて動くまで見回しを始めない(3 px ちょうどでは向きを変えない)。道具を選んでいないときは見回しが 0 px から始まるので、クリックの間に視点がわずかに回ることがある(選びを解くだけなので害が無い)。
- キー: Enter・Backspace・Escape・Delete は `key(code)` に先に渡し、真なら既定の動作を止める(`key` の真は「受けた」の意味で、状態が変わらなくても受けたなら真を返す。例: 置いている途中の固定の数の種類での Enter)。受けるかは `keyAccepted` に従う(入力欄・選択欄・スライダのフォーカスとダイアログの間は受けない)。
- 印の当たりは、選んだ計測と置いている計測の点だけを見て、画面で近い方を取る。
- 他の機能との取り合い(プレビュー版の取り込みで決めた。2026-11-03): 持ち手の列は `[3D モデルの先(ギズモ・再配置), クロップの取っ手(CropController), 計測, 他, 3D モデルの後(選択・メニュー)]` の順で、ギズモ > 再配置 > 取っ手のドラッグ > 計測 > 選択 > 右クリックのメニュー > 視点の操作とする(3D モデルの持ち手は `SiteViewController.useModel3d` が足す。§14.7.1)。計測の道具を選んでいる間は 3D モデルのギズモを隠して当たりを無効にし、選択とメニューも取らない(§14.7.3)。`CropController` もこの口を実装し、`click` は受けず、`key` は取っ手のドラッグ中の Escape だけを受け、`lookDelayPx` は 0 を返す。列は取った持ち手の `dragging`(クロップだけが持つ任意の項目)を返し、取っ手のドラッグ中の Escape は入力欄のフォーカスによらず取り消す(詳細設計 §10.4)。
- pointercancel: 取った持ち手は 3D モデルのギズモ・再配置でも、クロップの取っ手でも計測でも `cancel` を呼び、押す前の状態へ戻す(ギズモは押した時の変形へ戻し、再配置はしない。§14.7.3)。クリックにしない(詳細設計 §10.7.2)。
- ピックと断面の `accept` は `SiteViewController` が渡し、クロップの箱の外と階の切り取りの高さより上の点を拾わない。POI の印も同じ判定で出さない(要件 REQ-52・REQ-72)。
- 計測の拾う源は点群と、3D モデルを載せていればそのメッシュ(`SiteViewController.pickables`。要件 REQ-118)。3D モデルはクロップの箱と天井で隠さないので(§14.13)、メッシュの当たりには `accept` を当てない。3D モデルのメニュー・ドロップ・再配置の `pickAt` も同じ `accept` を点群に当てる。
- POI のクリック: 持ち手が取った押下は POI のクリックにせず、その間は POI のホバーを外す。計測の道具を選んでいる間のクリックは計測の点を置くだけで POI を選ばない。
- カーソル: `SiteViewController.#applyCursor` がクロップの取っ手と 3D モデルのギズモ(ホバーは `grab`、ドラッグは `grabbing`。同じ段で取っ手が先)> 計測の点の掴む形(`grab`・`grabbing`)の順で canvas へ当て、計測の道具の `crosshair` と POI の印のホバーでは形を変えない(§21.4.11。計測の `cursor` の事象は控えて当て直す。ギズモの持ち手は各操作の後に当て直す包みで列に入れる)。
- 体積の平面図との行き来: `beginMeasure` はナビゲータの状態(一人称かオービット)とカメラの種類を控え、3D へ戻すときに同じ種類ならその状態へ戻す(オービットならオービットのまま)。計測の間にカメラの種類を替えたら、`setCamera` が置いた視点を残す。Escape はクロップの取り消し > 計測のキー > POI の選択の解除の順に渡す。

採らなかった構造:

| 案 | 採らなかった理由 |
|---|---|
| 計測の線と印を three のシーンに入れる | WebGL の線は 1 px で太さを持てず、文字はテクスチャが要る。SVG なら太さ・破線・縁が CSS で決まり、描画の列を純関数で試せる |
| ブラウザの `dblclick` で終える | 見回しの閾値とクリックの判定がずれ、2 回目のクリックが点を足す。判定を `CloudNavigator` の 1 か所に置き、時刻を事象で渡して状態機械で試す |
| 断面を同期に 1 回で求める | 帯の中のノードの点の数は描く点の上限まで増え、主スレッドを数百 ms 止める。フレームごとに分ける |
| 断面の走査を worker で行う | 描いているノードの配列を worker へ写すか transfer することになり、描画から外れる |

### 13.10. 状態と流れ

- `MeasureService` は `SiteService` の `handle` が変わった時だけ `measure:list` を読み、`handle` の違う応答は捨てる(`SiteService.setHandleListener` でサイトを開いた・閉じたときに受ける)。サイトを閉じたら列を空にし、止める事象を出す(signal `stops` の通し番号を進め、`Viewport` が `MeasureController.stop` へ渡す)。
- 既定の名前: `MeasureService.nameFor(kind)` が作る。種類の名前は作った時の言語のもので、番号は種類ごとに、今ある同じ形の名前の番号の最大 + 1 とし、削除しても詰めない。
- 書き: 置き終えた・点を動かした・名前・表示の入切・幅の変更は、写しへすぐ当ててから `measure:put` を出す。同じ `id` の書きが出ている間は最新の 1 件だけを控え、応答の後に出す(古い書きが新しい書きを追い越さない)。応答の `measurement` で写しを置き換える。
- 削除: Delete と一覧の「削除」は `MeasureService` の確認待ちの signal に計測を置き、`ConfirmDialog` が計測の文言で出す。`put` の応答を待つ間にその計測を消したら消すほうを勝たせる: 写しからすぐ消して `measure:remove` を出し、控えた書きを捨て、`put` が戻った後でもう一度 `measure:remove` を出す(先の remove で消えていれば `invalidArgument` が返るが知らせない)。写しには戻さない。`Viewport` の入力の止めは、インスタンスの確認と同じくこの signal も見る。
- 知らせ: 保存の失敗(`saved` が偽か失敗)は上端の帯の対象 `app:measure-save` に出し、次に保存できたら消す。読めないファイル(`loadFailed`)は `app:measure-load` に 1 回出す。写しは巻き戻さない。
- `MeasureController` は `setMeasurements(list, selectedId)` で写しを受け、命令をイベントで返す。点を動かしている間は自分の写しの点を使い、離して更新を出すまで外からの列で上書きしない。
- 見る: `SiteViewController.fitPoints(points)` が、今の向きのまま点の外接箱の外接球を縦横の画角の狭い方に収める距離へ視点を移す。半径の下限は 1 m(点 1 つでも寄りすぎない)。`site-fit.ts` の `fitPointsView` は外接球を求めて 3D モデルの `fitSphereView`(§14.6.4)へ渡す。
- 断面の帯: 選んだ計測が断面で表示が入っていれば開き、`MeasureController` に走査を求める。帯の開閉は `Viewport` の高さを変えるだけで、描画の大きさの更新は §2.7 の大きさの変化の扱いに乗る。
- 試験の口(§3.4): 計測の列と値・各点の画面の px・道具の状態、指定した px のピック、断面の点の数と `stale`・`truncated` を読めるようにする。E2E が点を置く位置と結果を数値で読むためである。口は `shared/test-probe.ts` のレンダラの口に次の 2 つを足す(3D 表示ができる前はどちらも null)。
    - `measure()`: `{items, selectedId, tool, section}`。`items` は計測ごとの `{id, kind, name, visible, points, value, screen}` で、`value` は `measureValues` と同じ値、`screen` は各点の画面の px(`{x, y}`、近平面より手前は null)。`tool` は `{mode, kind, placing}`(`placing` は置いている途中の点の列か null)。`section` は `{id, status, total, drawn, stale, truncated}` か null で、`total` は帯の中の点の全体、`drawn` は図に描く点の数(求めている間は null)。
    - `measurePick(x, y)`: 描く面の左上からの CSS の px のピック。`{point, depth}` か null。

### 13.11. 定数

置き場は `pick.ts`(ピック)・`measure-tool.ts`(操作)・`measure-section.ts`(断面)・`shared/measure.ts`(保存)。値は実物レビューで決め直す。

| 定数 | 値 |
|---|---|
| ピックの半径 | 6 px |
| クリックの閾値・見回しを遅らせる量 | 3 px |
| ダブルクリック | 400 ms・3 px |
| 印の当たり | 8 px |
| 断面の点の上限・1 フレームの走査 | 50 万点・200 万点 |
| 保存の上限 | 1 サイト 1,000 件、1 件 200 点、名前 100 字、ファイル 32 MiB |

### 13.12. 対応関係

単体試験のケースは単体試験仕様のパーツ `test-unit/measure.yml`・`test-unit/measure-tool.yml`・`test-unit/measure-data.yml`・`test-unit/measure-ivion.yml`・`test-unit/measure-map.yml` の `design_ref` から引く。

| 機能設計 § | 実装対象 |
|---|---|
| §12.4 | `measure-panel.ts`・`measure.service.ts`・`confirm-dialog.ts`・`site-fit.ts` |
| §12.5 | `measure-math.ts`・`shared/measure.ts` |
| §12.6 | `pick.ts`・`cloud-view.ts`・`measure-controller.ts` |
| §12.7 | `measure-tool.ts`・`measure-controller.ts`・`cloud-navigator.ts`・`site-view-controller.ts` |
| §12.8 | `measure-draw.ts`・`measure-format.ts`・`measure-overlay.ts`・`settings-store.ts`・`settings.service.ts` |
| §12.9 | `measure-section.ts`・`measure-section-band.ts`・`measure-controller.ts` |
| §12.10 | `shared/measure.ts`・`measure-store.ts`・`ipc.ts`・`bridge-api.ts`・`measure.service.ts` |
| §12.11 | `measure-store.ts`・`measure.service.ts` |
| §12.14 | `measure-export.ts`(renderer・main)・`measure-export.service.ts`・`measure-export-api.ts`・`measure-edit.ts`(`MEASURE_DEFAULT_COLOR`)・`measure-panel.ts`・`main.ts`・`preload.ts` |
| §12.15 | `site-view-controller.ts`・`measure-controller.ts`・`pano-view-controller.ts`・`pano-magnifier.ts`・`viewport.ts`・`test-probe.ts` |
| §12.16 | `shared/measure.ts`・`measure-plane.ts`・`measure-tool.ts`・`measure-controller.ts`・`measure-draw.ts`・`measure-panel.ts`・`measure.service.ts`・`viewport.ts`(§13.16) |
| §12.17 | `map-measure.ts`・`measure-controller.ts`・`measure.service.ts`・`viewport.ts`・`floor-map.ts`・`floor-map.service.ts`・`test-probe.ts`(§13.17) |

### 13.13. 既知の制約

- 丸め: `toFixed` は倍精度の値を丸めるので、桁のちょうど半分に見える値は切り上げにも切り捨てにもなる。
- 断面の間引き: 50 万点を超えた断面は乱数で残す点を選ぶので、細い形(手すりなど)の点が図から抜けることがある。
- 閉じたサイトの書き: 同じ計測の前の書きの応答を待って控えていた `measure:put` は、その間にサイトを替えると `aborted` になり保存されない。

### 13.14. 書き出し

上位は機能設計 §12.14。中身はレンダラの純関数で作り、メインは保存の画面・3D 表示の写し・PDF の印刷・書き込みだけを持つ。

#### 13.14.1. 対象と名前

- `exportTargets(list)`: `visible` が真の計測を一覧の順で返す。
- `exportFileName(now, extension)`: `measurements_<YYYYMMDD>-<HHmmss>.<extension>`。年月日と時刻は `Date` の現地時刻の値で 0 埋めする。
- `mainNumber(values)`: 主な値の数と単位(値の形の組で分ける)。`distance` は `total`(`m`)、`orthogonal` は `slope`(`m`)、`angle`・`azimuth` は度(`deg`)、`area`・`rectangle` は `area`(`m2`)、`circle` は `radius`(`m`)、`section` は `horizontal`(`m`)。`point` と、値を求められない形(値が null・`reason` を持つ)は null。
- `valueText(m, digits, t)`: 一覧と同じ主な値の文字(`mainValue`)。理由を持てば `measure.reason.<理由>` の文言。
- `effectiveColor(m)`: `m.color`、無ければ `MEASURE_DEFAULT_COLOR`(`#f57c00`。`measure-edit.ts`)。

#### 13.14.2. CSV と DXF

- `measureCsv(list)`: 先頭に BOM(`EF BB BF`)、行は CRLF で区切り末尾にも CRLF。見出しは `CSV_HEADER`。計測ごとに点の数だけ行を出し、数は `formatNumber(値, 4)`(`CSV_DIGITS`。−0 は 0)。`csvField(value, text)` は、`text` が真で値が `=`・`+`・`-`・`@`・タブ・CR で始まれば `'` を前に付け、`"`・`,`・CR・LF を含めば `"` で囲んで `"` を二重にする。名前と、`csvAttrs(m)` のフォルダ・説明を `text` で通し、数とキーと色はそのまま書く。
- `csvAttrs(m)`: `[effectiveColor(m), csvField(folder ?? ''), csvField(note ?? '')]`。`measureCsv` は各行の `z` の後へこの 3 欄を足す。
- `measureDxf(list, label)`: 組(グループコードを 3 桁の右寄せ、値)を CRLF で並べる。順は HEADER(`$ACADVER` = `AC1009`)、TABLES(LTYPE の `CONTINUOUS`、LAYER は `list` に現れる種類だけを現れた順に `dxfLayer(kind)`(`SV_` と、キーの大文字の前に `_` を入れて大文字にしたもの)・色 `DXF_LAYER_COLORS[shapeOf(kind)]`)、ENTITIES、`EOF`。座標は `formatNumber(値, 6)`(`DXF_DIGITS`)。
- `dxfShapes(m, values)`(形の組で分ける): `point` は POINT、`polyline`・`angle` は POLYLINE(`66`=1、`70`=8)と点ごとの VERTEX(`70`=32)と SEQEND、`area` は `70`=9 の閉じた POLYLINE、`rectangle` は値の 4 隅の閉じた POLYLINE、`circle` は中心が求まれば `circlePoints`(128 分割)の閉じた POLYLINE と中心の POINT、求まらなければ 3 点の開いた POLYLINE、`disc` は `ringPoints`(128 分割)の閉じた POLYLINE と中心の POINT(面が決まらなければ LINE)、`distance`・`orthogonal`・`azimuth`・`section` は 1 点目から 2 点目への LINE。
- 色: `dxfColored(m, pairs)` は、`m.color` があれば図形と TEXT の組のうち画層(`8`)の直後に `62` = `nearestAci(m.color)` を入れ、無ければそのまま返す(BYLAYER)。LAYER の表の色は変えない。`aciRgb(n)` は色番号の標準の RGB(1〜9・250〜255 は固定、10〜249 は色相 15° 刻み × 明度 5 段 × 彩度 2 段の HSV を切り捨て)、`nearestAci(hex)` は 1〜255 のうち RGB の差の 2 乗の和が最小の番号(同じなら小さい番号)。
- 文字: 計測ごとに 1 点目へ TEXT(`40` = `DXF_TEXT_HEIGHT` 0.1、`1` = `dxfText(label(m))`)を置く。`label` は `dxfLabel`(名前 + 空白 + `valueText`)。`dxfText` は U+0020 未満と U+007F を空白、U+0080〜U+FFFF を `\U+` と 4 桁の大文字の 16 進、それより上を `?` にする。

#### 13.14.3. PDF の表と HTML

- `measurePdfRows(list, digits, t)`: 計測ごとに `[名前, measure.kind.<種類のキー>, valueText, 点, フォルダ, 説明]`。点は `<1 から>: X, Y, Z` を長さの桁の `formatNumber` で作り、`\n` でつなぐ。フォルダと説明は無ければ空の文字。
- `measurePdfSwatches(list)`: 計測ごとの `effectiveColor`。要求の `swatches` に入れる。
- 題は `measure.export.pdfTitle`(`site`)、副題は `measure.export.pdfSubtitle`(`date` は `localStamp` の `YYYY-MM-DD HH:mm`、`count` は件数)、見出しは `measure.export.column.{name,kind,value,points,folder,note}`。
- `measurePdfHtml(request, image)`(メイン): 題・見出し・欄・言語を `escapeHtml`(`&`・`<`・`>`・`"`・`'`)で通し、欄の改行を `<br>` にする。CSP は `default-src 'none'; img-src data:; style-src 'unsafe-inline'`。`@page` は A4 縦・余白 12 mm、行は `break-inside: avoid`。`image` があれば JPEG を `data:` の URL で表の前に置き、幅は版面、高さは 120 mm まで。各行の 1 列目の欄の先頭に `<span class="sw" style="background:<色>"></span>`(3 mm の四角)を置く。色は `isMeasureColor` に通るものだけを使い、通らなければ見本を置かない。

#### 13.14.4. I/F

チャネルは `MEASURE_EXPORT_CHANNELS`。戻りは §3.3 の `Result`。検証に通らない引数は `invalidArgument`、書けない・PDF を作れないは `storage`。

| チャネル | 引数 | 成功の値 | 検証 |
|---|---|---|---|
| `measure:export-file` | `{name, extension, bytes}` | 保存したファイルの名前か null | `name` は 1〜200 字で `/`・`\` を含まない。`extension` は `csv`・`dxf`。`bytes` は `Uint8Array` で 64 MiB 以下 |
| `measure:export-pdf` | `{name, lang, title, subtitle, columns, rows, swatches, capture}` | 同上 | `name` は上と同じ。`lang` は BCP 47 の形(`ja`・`en-US` など)。`title`・`subtitle`・欄は 20,000 字以下の文字列。`columns` と各行は 6 つ、行は 1,000 まで。`swatches` は行と同じ数の配列で、どれも `isMeasureColor`(`#rrggbb` の小文字)。`capture` は null か、0 以上の整数の `x`・`y` と 1 以上の整数の `width`・`height`(各 16,384 以下) |

#### 13.14.5. メインの処理

`MeasureExportDeps` は `pickSave(defaultName, format)`・`write(path, bytes)`・`capture(rect)`・`renderPdf(html)` で、`main.ts` が Electron の部品を渡す。

- 保存のパス: `pickSave` が null か空なら null を返して書かない。選んだパスの拡張子(大文字小文字を問わない)が形式と違えば `.<形式>` を足す(`withExtension`)。返すのはパスの最後の名前だけ。
- `saveMeasurePdf`: `capture` が null でなければ先に写し(例外と null は図なし)、次に保存の画面、その後で `renderPdf(measurePdfHtml(...))`、書き込みの順にする。写しを先にするのは、保存の画面を待つ間に視点や表示が変わっても、書き出しを選んだ時点の絵にするためである。
- `main.ts` の `capture` は `win.webContents.capturePage(rect)` を JPEG(品質 85)にし、空の画像は null。`renderPdf` は `show: false`・`javascript: false`・`sandbox: true` の `BrowserWindow` に HTML を `data:text/html;base64` で読ませ、`printToPDF`(A4・背景あり・CSS の用紙の大きさを優先)の後に窓を破棄する。外への要求は §4.3 の遮断を通る(`data:` だけが読まれる)。
- 保存の画面は `dialog.showSaveDialog(win, {defaultPath, filters: [<形式の大文字>]})`。

#### 13.14.6. レンダラの流れ

`MeasureExportService`(`app.config.ts` が提供)は `busy`・`status` の signal を持つ。

- `run(format)`: `busy` の間と対象が 0 件のときは何もしない。対象・桁・時刻を取り、`busy` を真にして `status` を消す。CSV・DXF は `measureExportFile`、PDF は `measureExportPdf`(写す範囲は `captureRect()`)を呼ぶ。`ok` で値が名前なら `{kind: 'done', file}`、null なら `status` を出さず、失敗と例外は `{kind: 'failed'}`。`busy` は必ず偽に戻す。
- `captureRect()`: `view-canvas` の `getBoundingClientRect()` を整数の px にそろえ(左上は 0 以上に寄せる)、幅か高さが 1 未満なら null。
- `reset()`: `MeasureService.stops`(サイトの切り替え・閉じる)が変わるたびに呼び、`status` を消す。
- 計測の節(`measure-panel.ts`): 「書き出し」(`measure-export`)は表示を入れた計測が無いか `busy` の間は押せず、`title` は `measure.export.none` か `measure.export.hint`。押すと `measure-export-menu`(`role="menu"`、項目は `measure-export-{csv,dxf,pdf}`)を開閉する。項目を押す・メニューの中で Escape・節の書き出しの行の外での `pointerdown` で閉じる。結果は `measure-export-status` に `measure.export.done`(`file`)か `measure.export.failed` で出す。

#### 13.14.7. 定数

| 名前 | 値 | 置き場 |
|---|---|---|
| `CSV_DIGITS` | 4 | `renderer/view/measure-export.ts` |
| `DXF_DIGITS` | 6 | 同上 |
| `DXF_TEXT_HEIGHT` | 0.1 m | 同上 |
| `DXF_LAYER_COLORS` | 形の組ごと: point 7・distance と polyline 30・orthogonal 3・angle 5・area と rectangle 4・circle と disc 6・azimuth 2・section 1 | 同上 |
| `MEASURE_EXPORT_LIMITS` | 名前 200 字・バイト列 64 MiB・行 1,000・列 6・欄 20,000 字・範囲の辺 16,384 | `shared/measure-export-api.ts` |
| `MEASURE_DEFAULT_COLOR` | `#f57c00` | `renderer/view/measure-edit.ts` |

### 13.15. パノラマの表示での計測

上位は機能設計 §12.15。計測の部品(`MeasureController`)は 1 つのまま、拾う源と入力の入口だけをパノラマの表示に合わせて替える。

#### 13.15.1. 拾う源と表示の行き来(`SiteViewController`)

- `MeasureController` の依存 `pickables` は、`panoOn` の間は `[groundPickable]`(3D モデルの層があれば `[groundPickable, model3d.pickable]`。`groundPickAt` と同じ列。§21.4.4)を、他は今までどおり `pickables()` を返す。`groundPickable` はパノラマの表示の間は奥行きの画像の面を `source: 'pano'` で返し、問いの `accept` を見ない(クロップと天井の判定を当てない)。半径を使わず、カーソルの画素の面だけを返す。
- `setPanoMode(on)` は入るときに `measure?.stop()` ではなく `measure?.cancel()` を呼ぶ(点のドラッグだけを取りやめ、道具と置いている計測を保つ)。戻るときは何もしない。パノラマからパノラマへの移動は `setPanoMode` を通らない(§21.4.3)ので、計測の状態は変わらない。
- 描く前の `measure.render()`(§13.5.4)は表示によらず呼ぶ。パノラマの表示の視点は `CloudNavigator` の一人称の視点なので、`#measureCamera` はそのまま使える(パノラマの表示は透視で描く。§53.6)。

#### 13.15.2. 入力の振り分け(`PanoViewController`)

`PanoViewDeps.site` に `measure`(`SiteViewController.measure`。無ければ null)を足す。`MeasureController` に読み取り `get active(): boolean`(状態が `idle` でない)を足す。パノラマの表示の間(`current !== null`)の入力を次のとおり振り分ける(点群の表示の間は今までどおり `CloudNavigator` が受ける。§13.9.2)。

- 押下: `site.panoClaim.down` が取らなかった押下を、右ボタンの `menuPress` より先に `measure.down(x, y, time, press)` に問う。真なら押下を `claimed` に持ち、以後の移動・離す・取り消しを渡す(点のドラッグ。§21.4.3 の持ち手と同じ扱い)。
- ホバー: 押していない間の canvas の上の `pointermove` で `measure.hover(x, y)`、canvas の外では `measure.hover(null, null)` を呼ぶ。`measure.active` の間は印をホバーの当たり(`#targetAt`)にしない。
- クリック(左の押下を 3 px 以内で離した): `measure.active` なら `measure.click(x, y, performance.now(), press)` だけを呼び、印・`site.panoClick`・`events.surfaceClick`・`events.poiPointer` を呼ばない。`active` でなければ、印のクリックを先に見て、印の外なら `site.panoClick` の後に `measure.click` を呼び(ラベルの選び・選びの解除)、続けて今までどおり `surfaceClick`・`poiPointer` を呼ぶ。`press` は離した事象のボタン・Shift・Ctrl(Meta を含む)・Alt。
- ダブルクリック: `measure.active` なら事象を止めるだけで、`site.panoClaim.dblclick` と `events.poiDouble` を呼ばない(終える判定はクリックの時刻で `measure-tool.ts` が行う)。
- キー: Escape は、取った持ち手のドラッグの取り消し > メニューを閉じる > `measure.key('Escape')`(真なら終わり) > `events.escape()` > `events.back()` の順。Delete・Backspace は `site.panoClaim.key` の後に `measure.key`、Enter は `measure.key` に渡し、真なら既定の動作を止める。
- 押下・離すの時刻は `performance.now()` で、ダブルクリックの判定(400 ms・3 px)は点群の表示と同じ。

#### 13.15.3. 拡大鏡(`pano-magnifier.ts`)

```ts
export const MAGNIFIER_SIZE_PX = 140;   // 丸の直径(CSS px)
export const MAGNIFIER_ZOOM = 3;        // 倍率
export const MAGNIFIER_OFFSET_PX = 100; // カーソルから丸の中心までの右・上のずれ
export const MAGNIFIER_DOT_PX = 6;      // 中央の赤い点の直径
export const MAGNIFIER_DOT_COLOR = '#f80945';
export interface MagnifierLayout { readonly cx: number; readonly cy: number; readonly source: { readonly x: number; readonly y: number; readonly size: number } }
export function magnifierLayout(x: number, y: number, width: number, height: number): MagnifierLayout;
export class PanoMagnifier {
  constructor(canvas: HTMLCanvasElement);
  draw(source: HTMLCanvasElement, at: MagnifierLayout, pixelRatio: number): void;
  hide(): void;
  get shown(): MagnifierLayout | null;    // 試験の口
}
```

- `magnifierLayout`: 中心は `cx = x + OFFSET`(`cx + SIZE / 2 > width` なら `x − OFFSET`)、`cy = y − OFFSET`(`cy − SIZE / 2 < 0` なら `y + OFFSET`)。写す範囲はカーソルを中心にした一辺 `SIZE / ZOOM` の正方形(CSS px。左上 `x − size / 2`、`y − size / 2`)。3D 表示の外にかかる分は写さない(描く側で切れる)。
- `draw`: canvas の大きさを `SIZE × pixelRatio` にそろえ、丸で切り取って `source`(3D 表示の canvas。`preserveDrawingBuffer` なので描いた後いつでも読める)の写す範囲を `pixelRatio` 倍の画素で全体へ描き、白の 2 px の縁と中央の赤い点を描き、style の `left`・`top` を `cx − SIZE / 2`・`cy − SIZE / 2` にして出す。`hide` は `display: none`。
- 配線: `PanoViewController` はパノラマの表示の canvas の上の最新のカーソルを持ち、`engine.afterEachRender` で `current !== null && measure.active && カーソルが canvas の上` なら `draw`、他は `hide` する。カーソルが動いたら `engine.requestRender()` を求める(道具を選んでいる間の `measure.hover` も求める)。`exit` で `hide`。canvas は `Viewport` のテンプレートに `data-testid="pano-magnifier"`(`position: absolute; pointer-events: none; border-radius: 50%`)で置き、`PanoViewDeps.magnifier` で渡す(無ければ拡大鏡を出さない)。
- 試験の口: `PanoViewProbe.magnifier` に `{ x: cx, y: cy, size: SIZE, zoom: ZOOM }` か null を返す。
