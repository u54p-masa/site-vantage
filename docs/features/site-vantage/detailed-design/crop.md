<!-- detailed-design.md の分割パーツ(10. 点群のクロップ表示)。節番号(§)は本体の続き。目次: ../detailed-design.md -->

## 10. 点群のクロップ表示

上位は機能設計 §9。移植元は BE `src/renderer/view/crop-box.ts`・`crop-layer.ts` と、その `cloud-material.ts`・`lod-selector.ts`・`view-controller.ts` での使われ方。BE は箱を四元数で 3 軸に回し、クロップ中はオービットのカメラにし、箱を `CloudViewService` に持って保存しない。本機能は鉛直の軸の周りの角だけを持ち、一人称のカメラのまま、サイトごとに設定へ保存する。

### 10.1. ファイル構成

| ファイル | 移植元 | 変更点・責務 |
|---|---|---|
| `shared/crop.ts` | 新規 | 保存と IPC の形(箱・保存の行・書き込みの操作)、その検証、行の列へ操作を当てる純関数。main と renderer の両方が同じ関数で当てる(§10.3)。行の列への操作(書く・消す・読んで整える・インスタンスで絞る)は `shared/site-rows.ts`(§12.1)に箱の検証を渡して当てる |
| `renderer/view/crop-box.ts` | BE `crop-box.ts` | 四元数を角へ替え、角の四角と水平の円弧を足し、3 軸の円弧を除く。入れたときの箱(`cropBoxAt`)・ノードの行列の合成・ノードの有向の箱を足す。DOM・three・WebGL を持たない純関数だけ |
| `renderer/view/crop-layer.ts` | BE `crop-layer.ts` | 箱の辺と取っ手を three で描く。群を箱の中心に置き、形は中心からの相対で作る(§10.5)。角の四角を足す |
| `renderer/view/crop-controller.ts` | 新規。BE `view-controller.ts` の `#cropDown`・`#cropMove`・`#hoverCrop` | 表示中の箱とドラッグの状態を持ち、`CloudView`・`CropLayer` へ当て、変化を呼び手へ返す。Angular を知らない。ギズモの入切と頂点の回転の取っ手の出し入れ(§10.14) |
| `renderer/view/crop-handle-hover.ts` | 新規(2026-11-07) | 頂点の回転の取っ手の出し入れと 1 秒の猶予の純関数(§10.14.3)。時刻は呼び手が渡す |
| `renderer/services/crop.service.ts` | 新規 | クロップの状態の signal、入切・リセット(`CropService.reset()` は 2026-11-07 に UI から外れ、呼び手が無い(除去は別タスク))・保存、サイトの切り替えへの追従。2D フロアマップのドラッグの口(§10.12) |
| `renderer/view/map-crop.ts` | 新規(2026-11-06) | 2D フロアマップの箱の置き方・当たり・ドラッグの純関数(§10.12)。canvas を知らない |
| `renderer/app/floor-map.ts` | | 箱と取っ手の描画とポインタの振り分け(§10.12) |
| `renderer/view/cloud-material.ts` | BE `cloud-material.ts` の `uCrop` | 共有の `uCrop` とノードごとの `uCropMatrix` を足す(§10.5) |
| `renderer/view/cloud-view.ts` | BE `cloud-view.ts` の `setCrop` | `setCrop` を足し、ノードを足すときと箱を変えるときにノードの行列を書く。選択へ有向の箱を渡す |
| `renderer/view/lod-selector.ts` | BE `lod-selector.ts` の `crop` 引数と `nodeOriented` | `select` にクロップの有向の箱を足す(§10.6) |
| `renderer/view/cloud-camera.ts` | 新規の関数 | サイト座標の点を画面の px と奥行きへ写す純関数を足す(取っ手の置き方と当たりが使う) |
| `renderer/view/cloud-navigator.ts` | | ポインタを先に取る口(§10.4)と Escape を足す |
| `renderer/view/site-view-controller.ts` | | `CropController`・`CropLayer` を作って配線し、入れたときの箱を求める口と、箱の変化の通知を足す。`setCrop` に地図のドラッグの印 `live` を足す(§10.12) |
| `shared/bridge-api.ts` | | `AppSettings.crops`・`SettingsPatch.crop`・`settings:update` の値の形(§10.3) |
| `main/settings-store.ts`・`main/ipc.ts` | | 保存の行の読み込み・書き込み・インスタンスの削除との連動(§10.2・§10.3) |
| `renderer/services/settings.service.ts` | | 写しへ同じ操作を当て、保存できたかを返す |
| `renderer/app/settings-panel.ts`・`status-line.ts`・`viewport.ts`・`app.config.ts` | | スイッチとリセットのボタン、状態行の「クロップ中」、配線、`CropService` の提供(スイッチとリセットのボタンは 2026-11-05 に `clip-panel.ts` へ、2026-11-07 に `crop-popover.ts` へ移した。帯のクロップの塊は `viewport.ts`。§10.15.5) |
| `renderer/app/clip-panel.ts` | 削除(2026-11-07) | 右パネルの断面の区画(クロップのスイッチ・箱の編集・ギズモ・リセットと階の切り取り)。区画を除き、中身はクロップの設定のポップオーバーへ移した(§10.13.4・§10.15.5) |
| `shared/crop-mode.ts` | 新規(2026-11-07) | クロップのモードとフロア・奥行きの設定の形・既定・検証(§10.15.1) |
| `renderer/view/crop-mode.ts` | 新規(2026-11-07) | フロアの箱・階の既定・高さの既定・奥行きのスラブとノードの係数・切り取りの平面・ニアとファーの挟みの純関数(§10.15.2)。DOM・three・WebGL を持たない |
| `renderer/app/crop-popover.ts` | 新規(2026-11-07) | `<sv-crop-popover>`。帯のクロップの副ボタンで開くポップオーバー(§10.15.5) |
| `shared/test-probe.ts` | | レンダラの口に、今の箱と画面に写した取っ手の位置と、その位置が描く面の中(0 ≤ x ≤ 幅、0 ≤ y ≤ 高さ)にあるかの印 `onScreen` を足す(E2E が取っ手を掴む位置と結果を数値で読み、画面の外の取っ手を掴もうとしないため)。フロアマップの口 `floorMap().drawn.crop` に地図の箱の 4 隅と取っ手の px を足す(§10.12) |

`crop-layer.ts` はカバレッジの除外(§1.1)へ足す。判定と幾何は `crop-box.ts` に寄せ、`crop-controller.ts` は `CropLayer` と `CloudView` の口を差し替えて試す。

### 10.2. データ

#### 10.2.1. 箱

| 項目 | 内容 |
|---|---|
| `center` | 中心。サイト座標(m)の 3 つの有限の数 |
| `size` | 箱の x・y・z の辺の長さ(m)。どれも 0.1 以上 100,000 以下。z は鉛直 |
| `yaw` | 鉛直の軸の周りの角(ラジアン)。+z から見て反時計回り、0 で箱の x がサイトの x に沿う。−π より大きく π 以下 |

- 箱の局所の軸は x = (cos yaw, sin yaw, 0)、y = (−sin yaw, cos yaw, 0)、z = (0, 0, 1)。
- 逆の変換(サイト座標 → 中心を原点・局所の軸を座標軸・辺の半分を 1 とする座標)は倍精度の 3 × 4 で求める。内側は 3 軸とも絶対値が 1 以下(境界を含む。シェーダと同じ)。
- 角を正規化する所は `crop-box.ts` の 1 か所で、ドラッグの結果はいつも正規化してから外へ出す。

四元数を持たないのは、回転を鉛直の軸に限ると(機能設計 §9.1)3 軸の回転は保存の検証で拒むべき値になり、角 1 つなら範囲の検査が 1 つで済むためである。

#### 10.2.2. 保存の形

`settings.json`(§2.1)のキー `crops` に、行 `{instanceId, siteId, box}` の配列を書いた順に持つ。`instanceId` は文字列、`siteId` は `sites` の `id`(整数)、`box` は §10.2.1。`version` は 1 のまま(古い版はこのキーを読まない)。

- 不変条件: `(instanceId, siteId)` の組は列の中で 1 つ。行があることとそのサイトがクロップ中であることは同じ。
- 書く: 同じ組の行を除いて末尾へ足す。末尾ほど新しい。500 行を超えたら先頭から捨てる(機能設計 §9.7 の「最も古く書いたもの」を時刻を持たずに表す)。
- 消す: 同じ組の行を除く。無ければ何もしない。
- 読む: 形・範囲の合わない行、`instances` に無い `instanceId` の行は捨て、知らせない。同じ組が重なれば後ろを残し、500 行を超えれば後ろの 500 行を残す。`crops` が配列でなければ空とする。
- インスタンスを削除したら、その `instanceId` の行を同じ書き込みで消す(`SettingsStore.setInstances` が今の `instances` に無い行を落とす)。ログアウトでは消さない。

箱の列を `settings.json` に置くのは機能設計 §9.1 の判断による。別ファイルにしないので、設定の破損(§2.1)ではクロップの箱も既定(空)へ戻る。

### 10.3. I/F

#### 10.3.1. `settings:update`

- 引数 `SettingsPatch` に `crop?: {instanceId, siteId, box | null}` を足す。1 回に 1 組の書きか消しだけを運び、列の全体を運ばない(複数の変更が行き違っても、互いの組を上書きしないため)。`box` が null なら消す。
- `parseSettingsPatch` は形と §10.2.1 の範囲を確かめる。`ipc.ts` の `settingsUpdate` は `instanceId` が登録済みかを確かめ、無ければ `invalidArgument`。
- 値は `{settings, saved}` とする。`saved` はファイルへ書けたか。書けなくてもメインのメモリの値は新しいものにし(他の項目の保存の失敗と同じ)、次の書き込みで列の全体を書き直す。
- `settings:get` の `settings` は `crops` を含む。トークンも URL も含まないので §3.2 の不変条件に触れない。

列への操作の当て方は `shared/crop.ts` の 1 つの関数で、`SettingsStore.patch` と `SettingsService` の `mergeSettings` の両方が使う。写しをメインと同じ規則で先に動かし、応答で揃えるときに差が出ないためである。

#### 10.3.2. 知らせ

保存できなかったら(`saved` が偽、または `settings:update` の失敗)`CropService` が上端の帯の対象 `app:crop` に知らせを出し、次に保存できたら消す。他の設定の保存の失敗は今までどおり知らせない(機能設計 §9.8 が知らせを求めるのはクロップの箱だけ)。

### 10.4. 責務と構造

- 箱の正は表示の側で 2 段に分ける。ドラッグの間は `CropController` が持ち、動くたびに `changed(box, done)` で `CropService` の signal へ写す。`done` は離した時だけ真で、`CropService` はこのときだけ保存する。`Viewport` の effect が signal を `SiteViewController.setCrop` へ渡すが、`CropController` は自分が出した箱と同じ参照なら何もしない(往復で選び直しが二重にならない)。
- `setCrop(box)` に別の箱が来たら、ドラッグ中でもドラッグを捨てて置き換える(サイトの切り替え・切ったとき。リセットのときも同じだが、`CropService.reset()` は 2026-11-07 に UI から外れ、呼び手が無い(除去は別タスク))。捨てたドラッグは保存しない。
- ポインタの振り分け: `CloudNavigator` は依存に任意の `pointerClaim` を受ける。どのボタンの押下も先に `pointerClaim.down(x, y, time, press)` を呼び(右のメニューも持ち手が判断する)、真なら以後の移動・離す・取り消しをそちらへ渡して自分のドラッグを始めない。`CropController.down` が真を返すのは、左ボタンで修飾キーが無い押下が取っ手の当たりにあるときと、右ボタンで修飾キーが無い押下が角の四角の当たりにあるとき(上下の変形。2026-11-07)。`down` は当たりの候補があれば真を返す(軸の線の候補が 2 本以上で軸が決まっていなくても真。§10.7.1)。押していない間の移動は `hover(x, y)` へ渡す。Shift + 左は取っ手の上でも平行移動とする(修飾キーを視点の操作の印とする BE と同じ)。
- Escape: `CloudNavigator` の `keydown` は、`pointerClaim` がドラッグ中なら入力欄のフォーカスによらず `cancel()` を呼んで既定の動作を止める。`cancel` は押した時の箱へ戻し、`changed(押した時の箱, false)` を出して保存しない(押した時の箱は保存済みのため)。
- `pointercancel` は Escape と同じく取り消し、押した時の箱へ戻して保存しない(OS やブラウザが入力を奪ったときに途中の箱で保存しないため。§10.7.2)。ダイアログが開いて入力を止めたとき(`setInputEnabled(false)`)も取り消す。
- カーソル: `CropController` は、取っ手に載せていれば `grab`、ドラッグ中は `grabbing`(角の四角の右ドラッグは `ns-resize`)、それ以外は既定を返し、`SiteViewController.attach` が canvas の style へ当てる。ホバーはポインタの移動の時だけ求め直す。

採らなかった構造:

| 案 | 採らなかった理由 |
|---|---|
| BE と同じく `ViewController` の 1 クラスにクロップを入れる | `SiteViewController` は配線だけを持つ(§1.5)。ドラッグの状態機械を分けると、DOM も Angular も無しにドラッグ・取り消し・置き換えを試せる |
| canvas に別の聞き手を先に付けて `stopImmediatePropagation` で奪う(BE) | 聞き手を付けた順に依存し、ポインタの捕捉も 2 か所になる。振り分けを `CloudNavigator` の 1 か所に置く |
| ドラッグの動きのたびに保存する | 設定のファイルの全体を書くので、動きの頻度で書くと重い。機能設計 §9.7 も離した時に書く |
| 箱の signal を `SiteService` に足す | サイトの開閉と準備の状態機械に、保存と取っ手の都合を混ぜない。`CropService` はサイトの識別だけを読む |

### 10.5. 切り取りの精度

ノードごとに、ノード基準の座標 `l`(§5.6 の段 3)からクロップの箱の座標への行列 `K = C × S × T` を倍精度で合成する。`C` は §10.2.1 の逆の変換、`S` はデータセットの `site_transform`、`T` はノードの最小の角への平行移動。`K` を `uCropMatrix` として渡し、頂点シェーダは `K × (l, 1)` の 3 軸のどれかの絶対値が 1 を超える点を描かない。`uCrop` が偽なら `K` を見ない。

- 合成は `crop-box.ts` の純関数で、three の行列を通さずに行優先の 12 項目を返す。`CloudView` が材質へ入れる。
- `K` の平行移動の成分はノードの角を箱の座標で表した値で、箱の近くのノードでは辺の半分の数倍に収まる。サイト座標の大きさ(原点から数百 km)は `K` に現れないので、32 ビットへ丸めても箱の座標の誤差は辺の長さに対して無視できる。
- 単体試験は、原点から遠いサイト座標で、`K` を 32 ビットへ丸めて当てた内外の判定が倍精度の判定と(境界のごく近くを除いて)一致することを見る。
- 書く時機: `setCrop` で全ノードの `K` を書き直し、`#addNode` で新しいノードの `K` を書く。カメラが動いても `K` は変わらない。点の配列と GPU の写しは作り直さない。
- 箱の辺と取っ手: `CropLayer` の群を箱の中心に置き、線と面の頂点を中心からの相対(m)で作る。three が `modelViewMatrix` を倍精度で掛けるので、点と同じく桁を落とさない(§5.6 の段 6)。

採らなかった案: BE の `uCropInverse × modelMatrix × position` は、サイト座標の大きな値を 32 ビットの行列どうしで掛けて数 cm の桁を落とす。カメラ基準で切る形は、カメラが動くたびに全ノードの行列を書き直すことになる。

コンテキストの喪失から戻ったときは、three が uniform を上げ直すので同じ箱で切れる。

### 10.6. LOD と入れたときの箱

`LodSelector.select` は任意の引数でクロップの有向の箱を受ける。判定の順は、上限の打ち切り → 段の上限 → 視錐台 → クロップ → proxy の振り分け(§5.5)。クロップと交わらないノードは選ばず、proxy でも読まず、子を候補に入れない。

- ノードの有向の箱: データセット座標の箱を `site_transform` で移す。中心は行列を当てた点、軸は 3 列を正規化したもの、半分の辺は箱の半分の辺 × 列の長さ(BE の `nodeOriented` と同じ)。
- 交わり: 両方の 3 軸とその外積の 9 軸での分離軸の判定(BE の `boxesIntersect`)。外積が 0 に近い軸は使わない。境界で接する箱は交わるとする。
- 選び直し: 入れた・切った・リセット(呼び手は無い。§10.8)・サイトの切り替えではすぐ、ドラッグの間(3D の取っ手と 2D フロアマップのどちらも)は `requestReselect` の間引き(§4.4)で行う。

入れたときの箱(`cropBoxAt(center)`): 中心を `center`、3 辺を `CROP_DEFAULT_SIZE`(10 × 10 × 3 m)、角を 0 にした箱(2026-11-06。それまでの視錐台とサイトの箱の共通部分を囲む `visibleCropBox` は除いた)。`SiteViewController.initialCropBox()` は、ナビゲータの状態がオービットなら注視点、一人称ならカメラの位置を `center` にする(機能設計 §9.4)。サイトの箱と交わるかは見ない。

サイトの箱のどれかの辺が 0.1 m に満たない(平らな点群)ときは、リセットの箱(と、視点がまだ無いときの入れたときの箱)のその辺を、中心を保ったまま 0.1 m へ広げる(100,000 m を超える辺も同じく 100,000 m へ縮める)。箱を辺の範囲(§10.2.1)の中に保ち、保存の検証で拒まれないためである。

サイトの箱は `SiteService.bounds`(§5.6 の視点と同じ箱)を使い、リセットも同じ箱で角を 0 にする。入れたときの箱を求める口 `SiteViewController.initialCropBox()` は、`CloudView.bounds()`(準備の済んだデータセットの `contentBox` を `site_transform` で移した和で、`SiteService.bounds` と同じ値)が無ければ null を返し、視点がまだ無ければその箱で角 0 の箱(`cropBoxFromBounds`)を返し、視点があれば上の `cropBoxAt` を返す。

### 10.7. 取っ手

#### 10.7.1. 置き方と当たり

取っ手の位置はすべてサイト座標で求め、`cloud-camera.ts` の写像で画面の px と奥行きへ写す。

| 取っ手 | 識別 | 置き方 |
|---|---|---|
| 角の四角 | 頂点の 3 つの符号 | 8 頂点 |
| 面の丸 | 軸と符号 | 6 面の中心 |
| 回転の円弧 | 1 つ | 中心は箱の中心(bundle-editor と同じ)。半径は画面で一定の px になる長さ。箱の局所の x・y のうちカメラの側を向く 2 つの向きの間の 90° を 16 の折れ線にする |
| 軸の線 | 軸 | 箱の中心を通り、両端の面の中心まで |

- 出さない取っ手: 点の取っ手は近平面より手前なら出さない。線の取っ手は近平面で切ってから写し、残りが無ければ出さない(箱の中から見るとき、軸の線の後ろ半分だけが消える)。円弧は、箱の中心からカメラへの向きと鉛直のなす角の余弦の絶対値が `EDGE_ON_COS` 未満なら出さず、箱の中心が近平面より手前でも出さない(半径を画面の px で決める奥行きが無いため)。2026-11-06 まで上面と底面のうちカメラの高さから遠い方に置いていたが、入れたときの箱が視点を中心にするため頭上(上面)や床(底面)に出て箱から離れて見え、実物レビューで分かりにくいと指摘されたので、箱の中心の高さへ改めた。
- 当たり: カーソルから種類ごとの距離(§10.9)の内にあるもの。種類の順は角の四角 > 面の丸 > 円弧 > 軸の線で、同じ種類なら画面で近い方、同じ距離なら置いた順の先。ホバーの表示はいつもこの 1 つを指す。
- 押した時の候補(`pickCropCandidates`): 当たりが角の四角・面の丸・円弧なら、その 1 つ。当たりが軸の線なら、距離の内にある軸の線をすべて置いた順(x・y・z)で返す。1 本ならそれで決まり、2 本以上なら押した時点では決めない。
- 軸の選び直し(`chooseAxisByDrag`): 候補が 2 本以上のとき、押した位置から今の位置までの画面の距離が `AXIS_DECIDE_PX` を超えた最初の移動で選ぶ。各候補の向きは、画面に写した線(近平面で切った後の最初の端から最後の端)の向きとし、ドラッグの向き(押した位置 → 今の位置)とのなす角の余弦の絶対値をそろい方とする(線の向きの正負は問わない。画面で長さ 0 の線は 0)。そろい方の最大から `AXIS_TIE_COS` の内にある候補のうち、置いた順の最後(上に描く軸)を選ぶ。`CropLayer` は軸の線を x・y・z の順に同じ描画順で足すので、three の透明の組の順(足した順)で z が上になる。
- 大きさ: §10.9 の px に、その点の奥行きでの 1 px の長さを掛けて m にする。
- 色は機能設計 §9.5 の値を `crop-box.ts` の定数の 1 か所に置き、`CropLayer` はそこから読む。

#### 10.7.2. ドラッグ

いつも押した時の箱と、押した時・今の光線(カメラの位置からカーソルの向き)から求め直す。結果の箱は辺を 0.1 m 以上 100,000 m 以下へ丸め、角を正規化する。

| 取っ手 | 求め方 |
|---|---|
| 面の丸 | 面の中心を通り面の法線に沿う直線と、光線の最も近い点の移動量 Δ を求める。その辺を `長さ + Δ` にし、中心を `(新しい長さ − 長さ) ÷ 2` だけ法線へ動かす(向かいの面は動かない) |
| 軸の線 | 同じ求め方の Δ だけ中心を軸に沿って動かす |
| 角の四角 | 左: 光線とその頂点の高さの水平面の交点を、押した時と今とで求め、差を頂点に足す。対角の鉛直の辺を固定し、局所の x・y で新しい頂点までの長さを辺にし、中心をその間の真ん中へ置く。z と角は変えない。差が局所の軸を越えて裏返る分は下限で止める。右(`dragCropBox` の `vertical`。2026-11-07): 頂点を通る鉛直線(向きは頂点の側の符号)と光線の最も近い点の移動量 Δ を面の丸と同じ求め方で出し、z の辺を `長さ + Δ` にして中心を `(新しい長さ − 長さ) ÷ 2` だけその側へ動かす(向かいの面は動かない)。`Drag.vertical` が真の間だけ |
| 回転の円弧 | 光線と箱の中心の高さの水平面の交点を、押した時と今とで求め、鉛直線の周りの方位の差を角に足す。中心は動かさない |

- 軸の線の候補が 2 本以上で軸が決まっていない間は、`CropController` は移動で箱を変えず、`changed` も出さない。決まった移動から先は、決まった軸の行のとおり押した時の箱と押した時の光線から求める(決まるまでの 3 px の分も動きに含める)。決まる前に離したら箱は変わっていないので保存せず、Escape は押した時の箱へ戻す(同じ箱)。
- 定まらない間は純関数が null を返し、`CropController` は直前の箱のまま置く(押した時の箱へ跳ばさない): 直線と光線の向きの余弦の絶対値が `PARALLEL_COS` を超える、水平面と光線の向きの鉛直成分の絶対値が `EDGE_ON_COS` 未満、交点がカメラの後ろ、交点が鉛直線から 1 mm 未満。
- 回転を画面の角で求めず水平面の交点で求めるのは、円弧の上でカーソルと箱の角が一致し、上から見ても斜めから見ても回る向きが変わらないためである(BE は画面の角とカメラの側で符号を決めていた)。
- 取り消し: ドラッグ中の Escape・`pointercancel`・入力の停止は `CropController.cancel` で押した時の箱へ戻し、`changed(押した時の箱, 偽)` を出す(保存しない)。計測の持ち手も `pointercancel` では取り消す(§13.9.2)。
- カーソル: 取っ手のホバーとドラッグの間は `grab`・`grabbing`(角の四角の右ドラッグは `ns-resize`)を当て、計測の点の掴む形より先にする(計測の道具の十字と POI の印のホバーでは形を変えない。§21.4.11)(`SiteViewController` がまとめて当てる)。

### 10.8. 流れと状態

- サイトの切り替え: `CropService` は、選択中のインスタンスの ID とサイトの ID の組が変わった時だけ(設定の写しの変化では動かない)、写しの `crops` からその組の箱を引いて signal に置く。無ければ null。サイトを閉じたら null。
- 入れる: サイトの箱が無ければ何もしない(スイッチは押せない)。`SiteViewController` の入れたときの箱を求める口(§10.6)で今の位置を中心にした既定の大きさの箱を作り、signal に置いて保存する。
- 切る: signal を null にし、`box: null` で保存する(行を消す)。
- リセット: サイトの箱で角 0 の箱を signal に置いて保存する。`CropService.reset()` は 2026-11-07 に UI から外れ、呼び手が無い(除去は別タスク)。
- 箱を当てる: `SiteViewController.setCrop(box)` → `CropController` が持ち、`CloudView.setCrop` で材質と選択の箱を書き、`CropLayer` を出し入れし、選び直す。サイトの準備を待たず、最初の選択から箱が効く。
- 描く前: `beforeEachRender` で、箱があれば今のカメラで取っ手を置き直して `CropLayer` を書き換える(取っ手の px の大きさがカメラで変わるため)。
- 「全体を表示」と遠平面・移動の倍率はクロップの箱でなくサイトの箱を使う(機能設計 §9.6)。
- POI(機能設計 §9.6): POI の描画は `CropService` の箱から `crop-box.ts` の内外の関数で絞る。POI の層を持つ版で配線する。

保存の書き込みの順は `settings:update` の呼び出しの順で、メインは同期で書く。応答を待たずに次を出してよい(写しの巻き戻しは `SettingsService` の既存の数え方に従う)。

### 10.9. 定数

置き場は `crop-box.ts`(保存の範囲は `shared/crop.ts`、件数は `shared/site-rows.ts` の `MAX_SITE_ROWS` で、`shared/crop.ts` の `MAX_CROP_ROWS` はその別名)。値は実物レビューで決め直す。

| 定数 | 値 |
|---|---|
| 辺の長さ | 0.1〜100,000 m |
| `CROP_DEFAULT_SIZE` | 10 × 10 × 3 m(入れたときの箱の x・y・高さ。IVION と同じ) |
| 保存の行 | 500 |
| 角の四角 | 一辺 10 px、当たり 8 px |
| 面の丸 | 直径 14 px、当たり 10 px |
| 回転の円弧 | 半径 70 px の 90°、16 の折れ線、当たり 6 px |
| 軸の線 | 当たり 6 px |
| `AXIS_DECIDE_PX` | 3 px(軸の線の候補が 2 本以上のとき、これを超えて動いた時点で軸を選ぶ) |
| `AXIS_TIE_COS` | 0.001(軸の選び直しで、そろい方の差がこの内なら同じとみなす) |
| `PARALLEL_COS` | 0.995(直線と視線がほぼ平行) |
| `EDGE_ON_COS` | √(1 − 0.995²)(円弧の水平面を真横から見る) |

### 10.10. 対応関係

単体試験のケースは単体試験仕様のパーツ `test-unit/crop.yml`(保存の形・IPC・箱の幾何・取っ手とドラッグの純関数)と `test-unit/crop-view.yml`(ドラッグの状態・ポインタの振り分け・描画と LOD・サービスと画面)、`test-unit/map-crop.yml`(2D フロアマップの箱の純関数とサービスの口)、`test-unit/crop-modes.yml`(クロップのモード。§10.15)の `design_ref` から引く。

| 機能設計 § | 実装対象 |
|---|---|
| §9.3 | `viewport.ts`・`view-toolbar.ts`(帯のクロップの塊。2026-11-07 までは `clip-panel.ts` のスイッチ)・`status-line.ts`・`crop.service.ts` |
| §9.4 | `crop-box.ts`(`cropBoxAt`・リセットの箱)・`site-view-controller.ts`(`initialCropBox`)・`crop.service.ts` |
| §9.5 | `crop-box.ts`(置き方・当たり・ドラッグ)・`crop-controller.ts`・`crop-layer.ts`・`cloud-navigator.ts`・`cloud-camera.ts` |
| §9.6 | `cloud-material.ts`・`cloud-view.ts`・`lod-selector.ts`・`crop-box.ts`(ノードの行列・有向の箱・交わり)・`site-view-controller.ts` |
| §9.7 | `shared/crop.ts`・`shared/bridge-api.ts`・`settings-store.ts`・`ipc.ts`・`settings.service.ts`・`crop.service.ts` |
| §9.8 | `crop.service.ts`・`settings-store.ts` |
| §9.11 | `map-crop.ts`・`floor-map.ts`・`crop.service.ts`(`mapDrag`・`mapLive`)・`crop-controller.ts`(`setCrop` の `live`)・`floor-map.service.ts`(`FloorMapDrawn.crop`)・`test-probe.ts` |
| §9.12 | `crop.service.ts`(`edit`・`setEdit`)・`crop-controller.ts`(`setEditable`)・`viewport.ts`(配線)・`crop-popover.ts`(`crop-edit`。2026-11-07 までは `clip-panel.ts`)・`floor-map.ts`(`drawCropHandles`・`#cropHit`)・`test-probe.ts`(`edit`) |
| §9.13 | `crop-layer.ts`(辺の実線と点線・ホバーの取っ手の描画)・`crop-box.ts`(`placeRotateHandle`・`placeVerticalHandle`・`isCropGizmo`・`isCornerHoverHandle`・当たりの順・`dragCropBox` の `rotate`・`vertical`)・`crop-handle-hover.ts`・`crop-controller.ts`(`setGizmo`・`rotateCorner`)・`map-crop.ts`(回転の取っ手の定数を共有)・`shared/bridge-api.ts`・`settings-store.ts`・`settings.service.ts`(`cropGizmo`)・`crop-popover.ts`(`crop-gizmo-toggle`。2026-11-07 までは `clip-panel.ts`)・`viewport.ts`(配線) |
| §9.14 | `shared/crop-mode.ts`・`shared/bridge-api.ts`・`settings-store.ts`・`settings.service.ts`(設定)・`view/crop-mode.ts`(純関数)・`crop.service.ts`(`viewBox`・`mapBox`・`depth` ほか)・`cloud-material.ts`・`cloud-view.ts`(`setDepth`)・`site-view-controller.ts`(`setDepthCrop`)・`crop-popover.ts`・`viewport.ts`・`view-toolbar.ts`・`view-ops-menu.ts`(クロップの選択肢を除く)・`ceiling.ts`(階の切り取りの関数を除く) |

### 10.11. 既知の制約

- 境界の点: シェーダの判定は 32 ビットなので、箱の面の上にちょうど載る点は、丸めで描かれたり描かれなかったりする。リセットの箱(サイトの箱)の面の上の点も同じ。
- 表示点数(機能設計 §9.10)は箱と交わるノードの点数で、シェーダで捨てた点を含む。

### 10.12. 2D フロアマップの箱

上位は機能設計 §9.11。純関数は `view/map-crop.ts`、描画とポインタの振り分けは `app/floor-map.ts`。地図の画面の座標は `siteToScreenAffine`(`floor-map-geom.ts`)で写し、カーソルは `screenToPlan`(`plan-camera.ts`)でサイト座標へ戻す。ドラッグの式はサイト座標の x・y で持ち、px を知らない。

#### 10.12.1. `map-crop.ts`

```ts
export type MapCropHandle =
  | { readonly kind: 'corner'; readonly sx: 1 | -1; readonly sy: 1 | -1 }
  | { readonly kind: 'edge'; readonly axis: 0 | 1; readonly sign: 1 | -1 }
  | { readonly kind: 'rotate' }
  | { readonly kind: 'inside' };
export interface PlacedMapCropHandle { readonly handle: MapCropHandle; readonly id: string; readonly x: number; readonly y: number }
export interface MapCropLayout {
  /** 箱の 4 隅の px(局所の (−,−)・(+,−)・(+,+)・(−,+) の順)。 */
  readonly corners: readonly (readonly [number, number])[];
  /** 取っ手(描く順: 辺の中点 4・隅 4・回転)。 */
  readonly handles: readonly PlacedMapCropHandle[];
  /** 回転の取っ手と結ぶ +y の辺の中点の px。 */
  readonly rotateBase: readonly [number, number];
}
export function mapCropHandleId(h: MapCropHandle): string;           // corner:+-・edge:x+・rotate・inside
export function layoutMapCrop(box: CropBox, toScreen: (x: number, y: number) => readonly [number, number], rotationDeg?: number): MapCropLayout; // rotationDeg は地図の回転(度。既定 0)
export function pickMapCrop(layout: MapCropLayout, x: number, y: number): MapCropHandle | null;
export function dragMapCrop(start: CropBox, handle: MapCropHandle, from: readonly [number, number], to: readonly [number, number]): CropBox | null;
```

- `layoutMapCrop`: 4 隅と 4 辺の中点はサイト座標の x・y(`cropAxes` の局所の x・y)を `toScreen` で写す。回転の取っ手は、+y の辺の中点の px から、局所の +y を画面へ写した向き(箱の中心の px から +y の辺の中点の px へ。長さが 1e−9 px 未満なら局所の +y を画面へ写した向き (−sin(yaw + φ), −cos(yaw + φ)) で代える。φ は地図の回転 `rotationDeg` のラジアン)へ `MAP_CROP_ROTATE_OFFSET_PX` 離す。地図は 2026-11-07 から画面の中心のまわりに回る(pano-map 詳細設計 §21.4.6)。`toScreen` は呼び手が回した写しを渡すので、4 隅・辺の中点・回転の取っ手はそのまま一緒に回る。箱の yaw は地図の回転と独立。
- `pickMapCrop`: 回転 → 隅 → 辺の中点の順に、丸の中心から `MAP_CROP_HIT_PX`(回転は `MAP_CROP_ROTATE_HIT_PX`)の内のものを取り、同じ種類なら近い方、同じ距離なら置いた順の先。どれでもなく 4 隅の多角形の内(境界を含む)なら `inside`、外なら null。
- `dragMapCrop`(`from`・`to` は押した位置・今の位置のサイト座標の x・y。押した時の箱 `start` から求め直す):
  - `inside`: 中心の x・y に `to − from` を足す。
  - `corner`: 動かす隅 = 押した時の隅 + (`to − from`)。向かいの隅を固定し、局所の x・y で測った長さを `clampCropSize` で丸めて辺にし(裏返る分は下限で止める)、中心を向かいの隅から局所の軸で辺の半分ずつ進めた所に置く(3D の角の四角の §10.7.2 と同じ式)。
  - `edge`: 法線 n = sign × 局所の軸 `axis`。Δ = (`to − from`)・n とし、辺を `clampCropSize(長さ + Δ)`、中心を n × (新しい長さ − 長さ) ÷ 2 だけ動かす(向かいの辺は動かない)。
  - `rotate`: 角を `normalizeYaw(start.yaw + atan2(to − 中心) − atan2(from − 中心))` にする。`from` か `to` が中心から `PIVOT_MIN_M`(1 mm)未満なら null(直前の箱のまま置く)。中心と辺は変えない。
  - どれも中心の z・高さの辺は `start` のまま。結果は `normalizeYaw` と `clampCropSize` を通した値。

#### 10.12.2. `CropService` と 3D への届け方

```ts
readonly mapLive: Signal<boolean>;            // 地図のドラッグの途中(読むだけ)
mapDrag(box: CropBox, done: boolean): void;   // 地図のドラッグで箱が変わった・離した
mapCancel(start: CropBox): void;              // 地図のドラッグを取り消した(押した時の箱へ戻す。保存しない)
```

- `mapDrag(box, false)`: `mapLive` を真にして `viewChanged(box, false)`。`mapDrag(box, true)`: `mapLive` を偽にして `viewChanged(box, true)`(保存)。`mapCancel(start)`: `mapLive` を偽にして `viewChanged(start, false)`。サイトを開いていない・クロップ中でない間はどれも何もしない。
- `Viewport` のクロップの effect は、`box` を読んだ時の `mapLive` を(追わずに)添えて `SiteViewController.setCrop(box, live)` を呼ぶ。`setCrop` はそれを `CropController.setCrop(box, live)` へ渡し、`live` が真なら `reselectNow` の代わりに `requestReselect`(3D のドラッグと同じ間引き)で選び直す。ほかは今までどおり(3D のドラッグは捨てる。両方を同時にドラッグすることは無い)。
- 3D の取っ手で変えた箱は `viewChanged` から `box` の signal に載り、`<sv-floor-map>` の描く effect が `box` を追うので、その場で描き直す。

#### 10.12.3. `<sv-floor-map>` の配線

- 描く: `#draw` は、`CropService.box()` が null でなければ `layoutMapCrop(box, 画面への写し, 地図の回転)` を求め(写しと、押した位置・今の位置のサイト座標はどちらも地図の回転を通したもの。pano-map 詳細設計 §21.4.7)、地図の後・パノラマの印の前に線と塗り、視点の印の後に取っ手を描き、`drawn.crop`(試験の口)に `{corners, handles: [{id, x, y}], hover}` を置く。null なら `drawn.crop` は null。描く effect は `CropService.box()` も追う。
- 押す(`pointerdown`、左ボタン): クロップ中なら `pickMapCrop` を見る。取っ手か `inside` なら `#cropDrag = {handle, start: box, from: 押した位置のサイト座標, moved: false}` を置いて地図のパンを始めない。どちらも `CLICK_MOVE_PX` を超えて動くまでは箱を変えない(`#moveCrop`。2026-11-06 に取っ手にも当てた)。null なら今までどおり。
- 動かす: `#cropDrag` があれば `dragMapCrop(start, handle, from, 今の位置のサイト座標)` を求め、null でなく今の箱と違えば `mapDrag(box, false)`。地図はパンしない。ドラッグの間に `CropService.box()` が `#cropDrag` で出した箱でも押した時の箱でもなくなった(切った・サイトが替わった・リセット)ら、`#cropDrag` を捨てる(保存も戻しもしない)。
- 離す: 箱を変えていれば `mapDrag(今の箱, true)`、変えていなければ `mapLive` を偽に戻すだけ。動かさずに離したときは、`inside` なら `#click`、取っ手なら離した位置に POI の印(`hitMapPoi`)かパノラマの印(`#hit`)があるときだけ `#click`(2026-11-06。取っ手に重なった印で移れるようにする。機能設計 §9.11)。
- 取り消し: `#cropDrag` がある間は window の `keydown`(捕捉の段)で Escape を受けて `mapCancel(start)` を呼び、既定の動作と伝播を止める。`pointercancel` も `mapCancel(start)`。どちらも `#cropDrag` を捨てる。
- カーソル: 押していない間の移動で `pickMapCrop` を見て、取っ手なら `grab`、`inside` なら `move`、ドラッグの間は `grabbing`、それ以外は既定(canvas の style の `cursor`)。ホバーした取っ手は描き直して白の縁を付ける。
- POI の印・パノラマの印のホバーは、取っ手か内側の上でも今までどおり求める(内側のクリックは印を選べるため)。

#### 10.12.4. 定数(`map-crop.ts`)

| 定数 | 値 |
|---|---|
| `MAP_CROP_DOT_PX` | 6 px(隅と辺の中点の丸の半径) |
| `MAP_CROP_HIT_PX` | 9 px(隅と辺の中点の当たり) |
| `MAP_CROP_ROTATE_PX` | 10 px(回転の取っ手の丸の半径) |
| `MAP_CROP_ROTATE_HIT_PX` | 12 px(回転の取っ手の当たり) |
| `MAP_CROP_ROTATE_OFFSET_PX` | 30 px(+y の辺の中点から回転の取っ手の中心まで) |
| `MAP_CROP_ROTATE_COLOR` | `#f2994a`(橙) |
| `MAP_CROP_FILL_OPACITY` | 0.12 |
| `MAP_CROP_LINE_PX` | 2 px |

線・塗り・隅と辺の丸の黄は `crop-box.ts` の `CROP_EDGE_COLOR`、丸の縁は `CROP_CORNER_BORDER`。

#### 10.12.5. 試験の口

`FloorMapDrawn`(`floor-map.service.ts`)と `FloorMapProbe.drawn`(`test-probe.ts`)に `crop: { corners: [x, y][]; handles: { id: string; x: number; y: number }[]; hover: string | null } | null` を足す。`id` は `mapCropHandleId` の形(`corner:+-`・`edge:x+`・`rotate`)。座標は `floor-map-canvas` の左上からの CSS px。E2E はこの位置を押して動かし、結果の箱は口 C(§10.1)の `box` で読む。

### 10.13. 箱の編集の入切

上位は機能設計 §9.12。状態は `CropService` の signal、3D は `CropController` のフラグ、2D は `<sv-floor-map>` の描画と当たりで切る。箱の signal と `CloudView.setCrop` には触らない(点群の切り取りと LOD は続く)。

#### 10.13.1. `CropService`

```ts
readonly edit: Signal<boolean>;          // 箱の編集が入っているか(既定は真。保存しない)
readonly canEdit: Signal<boolean>;       // 入切できるか(= active)
setEdit(on: boolean): void;              // クロップ中でなければ何もしない
```

- `enable()` は箱を置けた時だけ `edit` を真へ戻す(`reset()` は変えない)。`follow(key)` は組が変わった時(サイトを開いた・替えた・閉じた)に真へ戻す。
- `disable()` では `edit` を変えない(クロップしていない間は使わず、次に入れた時に真へ戻る)。

#### 10.13.2. `CropController`

```ts
get editable(): boolean;
setEditable(on: boolean): void;
```

- `setEditable(false)`: ドラッグ中なら先に `cancel()`(押した時の箱へ戻し、`changed(押した時の箱, 偽)`。保存しない)。`#hover` を null にし、`layer.update(null)` で辺と取っ手を隠し、カーソルを既定へ戻して描き直しを頼む。同じ値なら何もしない。
- `setEditable(true)`: フラグを立てて描き直しを頼む(次の `prepareFrame` が層を書く)。
- 切っている間: `handles()` は空を返す。したがって `down` は候補が無く偽(押下は `CloudNavigator` の視点の操作になる)、`hover` は null、`prepareFrame` は層を書かない。`setCrop` は今までどおり箱を `CloudView` へ当てて選び直す(層は箱が null のときだけ `update(null)`)。
- `Viewport` の effect が `CropService.edit()` を追い、`controller.crop.setEditable(edit)` を呼ぶ(サイトを開き直して `SiteViewController` を作り直したときも effect が今の値を当てる)。

#### 10.13.3. `<sv-floor-map>`

- 描く: `#draw` は `CropService.edit()` を読み、偽なら箱の線と塗りだけを描いて `drawCropHandles` を呼ばない。`drawn.crop` は `{corners, handles: [], hover: null}`(`corners` は残す)。描く effect は `edit()` も追う。
- 当たり: `#cropHit` は `edit()` が偽なら null を返す(押す・カーソル・ホバーのどれも地図の既定の扱いになる)。
- ドラッグの途中で切った: `#moveCrop` と `up` は `edit()` が偽なら `#cancelCropDrag()`(押した時の箱へ戻して保存しない)にして、その押下を終える。

#### 10.13.4. ポップオーバーと辞書

- (2026-11-07 から)スイッチ `crop-edit` はクロップの設定のポップオーバー `<sv-crop-popover>`(`crop-popover.ts`)の矩形のモードの先頭に置く(`role="switch"`、`[checked]="crop.edit()"`、`(change)` で `setEdit`。§10.15.5)。ポップオーバーはクロップ中だけ開くので `[disabled]` は付けない。名前は「クロップ領域表示」(`cropMode.area`)、題は `cropMode.areaTitle`(「箱の枠と取っ手を出して箱を変形する」の趣旨)。
- (2026-11-07 より前)`clip-panel.ts` の、クロップのスイッチと箱をリセットの間の同じ形のスイッチ(`[disabled]="!crop.canEdit()"`)。辞書の `settings` の `cropEdit`(「箱の編集」)・`cropEditTitle` は 2026-11-07 に断面の区画とともに除いた。

#### 10.13.5. 試験の口

- 口 C(`crop()`)に `edit: boolean`(`CropController.editable`)を足す。切っている間の `handles` は空。
- 口 M(`floorMap().drawn.crop`)は §10.13.3 のとおり、切っている間は `handles` が空で `corners` を持つ。

### 10.14. 隠れた辺の点線・頂点の回転と垂直変形の取っ手・ギズモの表示

上位は機能設計 §9.13。幾何と当たりは `crop-box.ts`、出し入れの状態は `crop-handle-hover.ts`(純関数)、時刻とタイマーと配線は `CropController`、描画は `CropLayer`。

#### 10.14.1. ホバーの取っ手の置き方(`placeRotateHandle`・`placeVerticalHandle`)

```ts
export type CropHandle = ... | { readonly kind: 'rotate'; readonly corner: number } | { readonly kind: 'vertical'; readonly corner: number };
export interface PlacedCropHandle { ...; readonly base?: Px }   // ホバーの取っ手と結ぶ線の根(頂点の px)
export function placeRotateHandle(box: CropBox, corner: number, v: CropViewport): PlacedCropHandle | null;    // 30 px
export function placeVerticalHandle(box: CropBox, corner: number, v: CropViewport): PlacedCropHandle | null;  // 58 px(2026-11-07 追加)
export function isCornerHoverHandle(h: CropHandle): boolean;    // rotate・vertical なら真
export function isCropGizmo(h: CropHandle): boolean;            // axis・arc・face なら真(face は 2026-11-07 に足した)
```

2 つの置き方は内部の `placeHoverHandle(box, handle, offset, v)` を共有し、離れ(`ROTATE_HANDLE_OFFSET_PX` か `VERTICAL_HANDLE_OFFSET_PX`)だけが違う。どちらも `base` は頂点の px(結ぶ線は頂点から引く。垂直変形の結ぶ線は回転の丸の下を通り、丸が上に描かれる)。

- 頂点 `p = cropCorners(box)[corner]` の奥行き `depth`(視線の向きへの成分)が `near` 未満か、`corner` が 0〜7 の外なら null。
- `base` = `p` の画面の px。向き `(dx, dy)` は、箱の中心の奥行きが `near` 以上で、中心の px から `base` への長さが 1e−9 px 以上ならその単位の向き、そうでなければ画面の上 `(0, −1)`。
- 取っ手の px = `base + ROTATE_HANDLE_OFFSET_PX × (dx, dy)`。サイト座標 = `p + right × (ox × m) + up × (−oy × m)`(`m = cameraMetersPerPx(cam, depth, height)`、`right`・`up` はカメラの右と上の軸、`(ox, oy)` は px のずれ)。視線に垂直な面の上でずらすので、透視・平行投影のどちらでも写すと取っ手の px に重なり、奥行きは頂点と同じ `depth`。
- 識別は `rotate:<頂点の 3 つの符号>`・`vertical:<頂点の 3 つの符号>`(`cropHandleId`)。`sameHandle` は種類と頂点の番号で比べる。色は `cropHandleColor` がいつも `ROTATE_HANDLE_COLOR`・`VERTICAL_HANDLE_COLOR`(載せた時の強調は縁で示す)。

#### 10.14.2. 当たりとドラッグ

- `pickCropHandle` の種類の順を `rotate` = `vertical` > `corner` > `face` > `arc` > `axis` にする(`PICK_ORDER`。2 つは 28 px 離れていて当たり 12 px が重ならないので同じ順位でよい)。どちらの当たりも `ROTATE_HANDLE_HIT_PX`。`pickCropCandidates` はどちらもその 1 つを返す。
- `dragCropBox(start, {kind: 'vertical', corner}, startRay, ray)`: `corner` の分岐の `vertical` の式(角の四角の右ドラッグ。§10.7.2)をそのまま使う(第 5 引数によらない)。
- `dragCropBox(start, {kind: 'rotate', corner}, startRay, ray)`: `arc` と同じ式で、水平面の高さだけを `cropCorners(start)[corner]` の z にする(箱の中心の高さではない。頂点の上でカーソルとつまみの向きがそろう)。光線と水平面の交点を押した時と今とで求め、箱の中心を通る鉛直線の周りの方位の差を角に足して `normalizeYaw`。中心と辺は `start` のまま。定まらない間(水平面を真横から見る・交点がカメラの後ろ・交点が鉛直線から 1 mm 未満)は null。

#### 10.14.3. 出し入れ(`crop-handle-hover.ts`)

```ts
export const ROTATE_GRACE_MS = 1000;
export interface RotateHoverState { readonly corner: number | null; readonly leftAt: number | null }
export const ROTATE_HOVER_IDLE: RotateHoverState;
export type RotateHoverTarget = { kind: 'corner'; corner: number } | { kind: 'rotate' | 'vertical'; corner: number } | null;
export function nextRotateHover(s: RotateHoverState, target: RotateHoverTarget, time: number): RotateHoverState;
export function rotateHoverCorner(s: RotateHoverState, time: number): number | null;
export function rotateHoverDeadline(s: RotateHoverState): number | null;
```

- `rotateHoverCorner`: `corner` が null なら null。`leftAt` が null か `time − leftAt < ROTATE_GRACE_MS` なら `corner`、そうでなければ null。
- `nextRotateHover`: 頂点を指せば `{corner: その頂点, leftAt: null}`(今出している頂点で外れていなければ同じ状態を返す)。今出していなければ(猶予が過ぎたものを含む)`ROTATE_HOVER_IDLE`。出している頂点の回転か垂直変形の取っ手を指せば `{corner, leftAt: null}`(2 つの取っ手は 1 つの状態で一緒に出し入れする)。それ以外(他の取っ手・何も無い・canvas の外)は、`leftAt` が null ならその時刻を `leftAt` に、数えている間は同じ状態を返す(始まりを延ばさない)。
- `rotateHoverDeadline`: `corner` と `leftAt` があれば `leftAt + ROTATE_GRACE_MS`、なければ null。

`CropController` の扱い:

- 依存に任意の `now()`(既定 `performance.now`)と `schedule(fn, ms)`・`unschedule(handle)`(既定 `setTimeout`・`clearTimeout`)を足す(試験で時計を差し替える)。
- `hover(x, y)`: 今の取っ手(ホバーの取っ手を含む)で `pickCropHandle` を求め、それが `corner`・`rotate`・`vertical` ならその取っ手、それ以外は null を `nextRotateHover` に渡して状態を替える。状態が替わったら描き直しを頼み、`rotateHoverDeadline` があればその時刻に、状態がそのままなら `ROTATE_HOVER_IDLE` にして描き直すタイマーを掛け直す(載せているカーソルの強調がホバーの取っ手なら外してカーソルを戻す)。
- `down`: 候補が `rotate`・`vertical` なら状態を `{corner, leftAt: null}` にしてドラッグを始める(`Drag.handle` がその取っ手。`vertical` は `Drag.vertical` を真にし、カーソルを右ドラッグと同じ `ns-resize` にする)。`up`・`cancel`: ドラッグがそのどちらかなら `{corner, leftAt: 今}` にする(離した後 1 秒は出し、次の移動で載せ直せば出し続ける)。
- `rotateCorner()`: ドラッグが `rotate`・`vertical` ならその頂点、そうでなければ `rotateHoverCorner(状態, 今)`。`handles()` は `rotateCorner()` が null でなければ今の箱で `placeRotateHandle`・`placeVerticalHandle` を求めてこの順に末尾に足す(回している間はつまみが箱と一緒に回り、高さを変えている間は頂点と一緒に動く)。
- 角の四角の右ドラッグ(`down` の右ボタンの分岐)は今までどおり残す。
- `setCrop(null)`・`setEditable(false)` は状態を `ROTATE_HOVER_IDLE` にする。
- 回している間はポインタを `CropController` が持つ(`down` が真)ので、`CloudNavigator` は視点を動かさない(§10.4)。

#### 10.14.4. ギズモの表示

- 設定: `AppSettings.cropGizmo: boolean`(既定 false)と `SettingsPatch.cropGizmo?: boolean`。`parseSettingsPatch` は真偽値だけを受け、`normalizeSettings` は真のときだけ真で読み、`SettingsStore.patch` と `mergeSettings` は与えた時だけ替える。範囲を持たないので `SETTINGS_LIMITS` には足さない。
- `CropController`: `get gizmo()`・`setGizmo(on)`。既定は偽。`handles()` は偽の間 `isCropGizmo` の取っ手(軸の線・回転の円弧・面の丸)を除く(したがって当たり・ホバー・描画のどれにも出ない)。`setGizmo(false)` はドラッグ中の取っ手がギズモ(か軸の線の候補の未決)なら先に `cancel()`、ホバーがギズモなら外す。同じ値なら何もしない。
- `Viewport` の effect が `SettingsService.settings().cropGizmo` を追い、`controller.crop.setGizmo(gizmo)` を呼ぶ(`setEditable` の effect と同じ形)。
- (2026-11-07 から)スイッチ `crop-gizmo-toggle` はクロップの設定のポップオーバーの矩形のモードで、クロップ領域表示のスイッチの下に置く(`role="switch"`、`[checked]="settings.settings().cropGizmo"`、`[disabled]="!crop.edit()"`、`(change)` で `settings.patch({ cropGizmo })`。§10.15.5)。名前は「座標軸の編集ギズモ表示」(`cropMode.gizmo`)、題は `cropMode.gizmoTitle`(「箱を動かす XYZ 軸の線、回す回転の円弧、面を動かす XYZ の丸を 3D 表示に出す(箱の辺と頂点の取っ手はいつも出す)」の趣旨)。
- (2026-11-07 より前)`clip-panel.ts` の、箱の編集のスイッチとリセットのボタンの間の同じ形のスイッチ(`[disabled]` なし)。辞書の `settings` の `cropGizmo`(「ギズモを表示」)・`cropGizmoTitle` は 2026-11-07 に除いた。
- 試験の口 C(`crop()`)の `handles` は `CropController.handles()` をそのまま写すので、ギズモを隠している間は `face`・`arc`・`axis` を含まず、ホバーの取っ手を出している間は `rotate`・`vertical` を含む。E2E が面の丸・軸の線・円弧を掴むケースは、先に設定 `cropGizmo` を真にする。

#### 10.14.5. 描画(`CropLayer`)

- 辺: 同じ 24 点の `LineSegments` を 2 つ作る。実線は `LineBasicMaterial({ transparent: true, depthTest: true, depthWrite: false, depthFunc: LessEqualDepth })`、点線は `LineDashedMaterial({ transparent: true, depthTest: true, depthWrite: false, depthFunc: GreaterDepth, dashSize: CROP_HIDDEN_DASH_M, gapSize: CROP_HIDDEN_GAP_M, scale: 1 })` で `computeLineDistances()` を呼ぶ。どちらも描画順 20。点群は不透明の組で深度を書く(エッジの強調の間も、点群を除いたシーンを点群の深度の上に重ねる。§47)ので、同じシーンの透明の組として後に描けば点群の深度と比べられる。
- 取っ手は今までどおり `depthTest: false`。面は `side: DoubleSide`(回転の取っ手の三角形の巻きの向きによらず描く)。
- ホバーの取っ手(`#addHoverHandle`。回転と垂直変形で共有し、丸の色と中の絵だけが違う): 取っ手のサイト座標に、カメラの向き(`camera.quaternion`)へ向けて `m`(取っ手の奥行きの 1 px の長さ)倍した面を重ねる。形は px の単位で作り、局所の y は上(canvas の y を反す)。描画順は結ぶ線 24・丸 25・縁 26・中の絵 27。
  - 結ぶ線: 取っ手から頂点への px の差 `(bx, by)` を局所の `(bx, −by)` にした線分を、太さ 1.5 px の 2 つの三角形で描く(`CROP_EDGE_COLOR`)。
  - 丸: `CircleGeometry(ROTATE_HANDLE_PX)`、色 `ROTATE_HANDLE_COLOR`。縁: 半径 10 px を中心に太さ 1 px(`CROP_CORNER_BORDER`)か、載せた時は 2 px(白)の `RingGeometry`。
  - 矢印: 半径 5 px・太さ 1.5 px の `RingGeometry` の、canvas の角で −π/4 から 5π/4(局所の角で −5π/4 から 3π/2 の長さ)。矢じり: canvas の終わりの点 `e` からの 3 点 `(e.x + 3, e.y)`・`(e.x, e.y − 3)`・`(e.x − 1.5, e.y + 2)`。どちらも白。
  - 垂直変形の丸は `VERTICAL_HANDLE_COLOR`、中の絵は白の上下の矢印(太さ 1.5 px の縦の棒 ±3 px と、先が ±6.5 px・幅 6 px の上下の矢じりの 4 つの三角形)。
  - 丸・縁・矢印・矢じり・上下の矢印の形は層が 1 組持って使い回し、`dispose` で捨てる。結ぶ線は描くたびに作って捨てる。

`crop-layer.ts` はカバレッジの除外のままとし、材質と形は three の群(WebGL なし)で単体試験する。

#### 10.14.6. 定数(`crop-box.ts`)

| 定数 | 値 |
|---|---|
| `ROTATE_HANDLE_PX` | 10 px(丸の半径。`map-crop.ts` の `MAP_CROP_ROTATE_PX` はこれを指す) |
| `ROTATE_HANDLE_HIT_PX` | 12 px(当たり。`MAP_CROP_ROTATE_HIT_PX`) |
| `ROTATE_HANDLE_OFFSET_PX` | 30 px(頂点からの離れ。`MAP_CROP_ROTATE_OFFSET_PX`) |
| `ROTATE_HANDLE_COLOR` | `#f2994a`(`MAP_CROP_ROTATE_COLOR`) |
| `VERTICAL_HANDLE_OFFSET_PX` | 58 px(= 回転の 30 px + 28 px。丸の半径と当たりは回転と同じ) |
| `VERTICAL_HANDLE_COLOR` | `#bb6bd9`(紫。回転の橙・軸の赤緑青・辺の黄・他のペインの水色と見分ける) |
| `CROP_HIDDEN_DASH_M`・`CROP_HIDDEN_GAP_M` | 0.07 m・0.05 m(mmview2 の `PC_HIDE_HIDDEN_DASH_SIZE`・`PC_HIDE_HIDDEN_GAP_SIZE` と同じ) |
| `ROTATE_GRACE_MS`(`crop-handle-hover.ts`) | 1000 ms |

#### 10.14.7. mmview2 との差

- 隠れた辺の材質: mmview2 は `LineSegments2` + `LineMaterial`(画面の px の太さ。解像度を canvas の寸法で合わせる)で描く。本機能は辺の線の太さ(1 px)を変えないので、`LineSegments` + `LineBasicMaterial` / `LineDashedMaterial` にした(深度の比べ方・破線の寸法・不透明度・`computeLineDistances` の扱いは同じ)。解像度を合わせる口(副ペインの差し替え)が要らない。
- SiteVantage のスペースクリアの立体(`hide-volume-layer.ts`)は隠れた分を不透明度 0.35 の実線で描いている(破線は使っていない)。クロップの箱はユーザー指示どおり点線にし、スペースクリアの立体の描き方は変えない。

### 10.15. クロップのモード

上位は機能設計 §9.14。設定の形と検証は `shared/crop-mode.ts`、幾何は `view/crop-mode.ts` の純関数、状態は `CropService`、奥行きの描画は `cloud-material.ts`・`CloudView`・`SiteViewController`、画面は `crop-popover.ts` と帯(`viewport.ts`・`view-toolbar.ts`)。

#### 10.15.1. 設定の形と検証(`shared/crop-mode.ts`)

```ts
export type CropMode = 'box' | 'floor' | 'depth';
export interface CropFloorSetting { readonly floor: number | null; readonly height: number | null }
export interface CropDepthSetting { readonly near: number; readonly far: number }
```

| 設定の項目(`AppSettings`) | 型 | 既定 | 範囲と意味 |
|---|---|---|---|
| `cropMode` | `CropMode` | `'box'` | クロップのモード。アプリ全体で 1 つ |
| `cropFloor` | `CropFloorSetting` | `{ floor: null, height: null }` | `floor` は選んだ階の床の z(サイト座標 m、有限の数)で、null は既定の階。`height` は 0.1〜1,000 m の有限の数で、null は既定の高さ |
| `cropDepth` | `CropDepthSetting` | `{ near: 0, far: 20 }` | どちらも 0〜10,000 m の有限の数で、`far − near ≥ 0.1` |

- `SettingsPatch` に同じ名前の任意の項目を足す。`parseSettingsPatch` は、`cropMode` は 3 つのどれか、`cropFloor` は `floor` と `height` の 2 項目、`cropDepth` は `near` と `far` の 2 項目をそろえて上の範囲に入るものだけを受け、欠け・範囲の外・型の違いは拒む(形の違い)。片方の項目だけの書き換えは運ばず、呼び手がいつも全体を渡す。
- `normalizeSettings`(読み)は形の合わない値を既定に落とし、知らせない(機能設計 §9.14.2)。`SettingsStore.patch` と `mergeSettings` は与えた時だけ置き換える。
- 範囲の数(0.1 m・1,000 m・10,000 m・差 0.1 m・刻み 0.1 m)はこのファイルの定数に置き、`view/crop-mode.ts` とポップオーバーが同じ値を使う。
- サイトごとに持たないので `crops` の行(§10.2.2)には足さない。クロップの入切は今までどおり行の有無で、モードを替えても行の箱は変えない。

#### 10.15.2. 純関数(`view/crop-mode.ts`)

| 関数 | 中身 |
|---|---|
| `floorCropBox(site, floor, height)` | フロアの箱。サイトの箱 `site`(サイト座標の軸に沿った箱)の水平の中心と幅・奥行き、高さは `floor` から `floor + height` までの箱(中心の z は `floor + height ÷ 2`、角 0)。辺は §10.2.1 の範囲(0.1〜100,000 m)に挟む(平らなサイトでも保存の検証の範囲に入れるため。§10.6 のリセットの箱と同じ) |
| `pickCropFloor(floors, floor)` | 選ぶ階。`floors`(`DollhouseService.floors`。null か空なら null)のうち床 `floor` との差が 1 cm 未満の階、`floor` が null か合う階が無ければ床の最も低い階 |
| `defaultFloorHeight(f, floors)` | 高さの既定。同じ建物(`building` が同じ)で床が `f.floor` より高い階のうち最も低い床までの差、無ければ `floorCeiling(f) − f.floor`(`ceiling.ts`。床 + 2.5 m か上端)。0.1 m を下回れば 0.1 m |
| `depthSlab(cam, depth)` | 奥行きのスラブ `{ origin, dir, near, far }`(`depth` は `CropDepthSetting`)。`origin` は視点のカメラ(`CloudCamera`)の位置、`dir` は視線の単位の向き(サイト座標) |
| `slabContains(slab, p)` | サイト座標の点 `p` の奥行き `d = dir · (p − origin)` が `near ≤ d ≤ far` なら真(境界を含む。シェーダと同じ) |
| `depthNodePlane(slab, transform, min)` | ノードごとの係数 `P`(4 項目)。`transform` は `site_transform` の 12 項目(回転 `R` と平行移動 `t`)、`min` はノードの最小の角 `m`。`P.xyz = Rᵀ dir`、`P.w = dir · (R m + t − origin)` を倍精度で求め、ノード基準の座標 `l` で `dot(P.xyz, l) + P.w` がその点の奥行き `d` になる |
| `depthClipPlanes(slab)` | 切り取りの平面 2 枚(サイト座標の法線と定数で、法線の側を残す)。ニアの面は法線 `dir`・定数 `−(dir · origin + near)`、ファーの面は法線 `−dir`・定数 `dir · origin + far`。スペースクリアの枠線の切り取り(`hideClipPlanes(box, slab)`)が使う |
| `clampDepth(depth, moved)` | ニアとファーの挟み。両方を 0〜10,000 m の 0.1 m 刻みに丸め、差が 0.1 m を割れば動かした側(`moved` は `near` か `far`)が他方を同じ向きに押し出す。押し出した側が範囲の外へ出るときは、動かした側を差 0.1 m を保つ所で止める(スライダーの右端はサイトの箱の対角線の長さ `depthMax` なので、ふつうは 10,000 m に届かない) |
| `slabDistance(slab, p)` | 奥行き `d = dir · (p − origin)` |
| `sameSlab(a, b)` | 視点・視線・ニア・ファーが全部同じか(null 同士は真)。描く前ごとの書き直しを、変わった時だけにする |
| `clampFloorHeight(h)` | 高さを 0.1〜1,000 m の 0.1 m 刻みへ丸める |
| `floorHeightMax(site)`・`depthMax(site)` | スライダーの右端。高さはサイトの箱の高さ(箱が無ければ 10 m)、奥行きはサイトの箱の対角線の長さを 0.1 m 刻みで切り上げ 1〜10,000 m に挟んだ値(箱が無ければ 100 m) |

- `P.w` はノードの角のカメラからの奥行きなので、サイト座標の大きさ(原点から数百 km)は `P` に現れず、32 ビットへ丸めても奥行きの誤差は mm より十分小さい(`uCropMatrix` の §10.5、以前の `uCeilingPlane` と同じ考え方)。
- 単体試験は、原点から遠いサイト座標で、`P` を 32 ビットへ丸めて当てた判定が `slabContains` の倍精度の判定と(境界から 1 mm より遠い点で)一致することを見る。

#### 10.15.3. `CropService` の足し分

```ts
readonly mode: Signal<CropMode>;                      // settings().cropMode
readonly floorSetting: Signal<CropFloorSetting>;      // 高さのスライダーを動かす間はその高さ、他は settings().cropFloor
readonly depthSetting: Signal<CropDepthSetting>;      // スライダーを動かす間はその値、他は settings().cropDepth
readonly floorChoice: Signal<FloorView | null>;       // pickCropFloor(dollhouse.floors(), floorSetting().floor)
readonly floorHeight: Signal<number | null>;          // floorSetting().height ?? 既定(サイトの箱も無ければ null)
readonly viewBox: Signal<CropBox | null>;             // 3D 表示で切る箱
readonly mapBox: Signal<CropBox | null>;              // 2D フロアマップに描く箱
readonly depth: Signal<CropDepthSetting | null>;      // 奥行きで切る範囲
readonly boxEditable: Signal<boolean>;                // mode() === 'box' && edit()
setMode(mode: CropMode): void;
setFloor(floor: number | null): void;
previewFloorHeight(height: number): void;
commitFloorHeight(): void;
previewDepth(range: CropDepthSetting): void;
commitDepth(): void;
resetPaneBox(slot: PaneSlot): void;
```

- `floorHeight`: `floorSetting().height`(動かす間はその値)、null なら `floorChoice` があれば `defaultFloorHeight(floorChoice, floors)`、無ければサイトの箱の高さ。
- `viewBox`: `box()` が null(クロップしていない)なら null。`mode` が `box` なら `box()`、`floor` なら `floorCropBox(サイトの箱, floorChoice の床(無ければサイトの箱の下面), floorHeight())`(サイトの箱がまだ無ければ null)、`depth` なら null。
- `mapBox`: `mode` が `box` のときだけ `box()`、他は null。`depth`: `box()` があって `mode` が `depth` のときだけ `depthSetting()`、他は null。
- `box()`(矩形の箱)は今までどおり保存の行の箱で、モードによらない。簡易物理の索引の範囲(§65)・メッシュ化・部材の当てはめ・タイル化のクロップの範囲など `box()` を読む機能は矩形の箱のまま(機能設計 §9.14.2)。
- `setMode(m)`: 今と同じなら何もしない。`settings.patch({ cropMode: m })`。
- `setFloor(z)`: `settings.patch({ cropFloor: { floor: z, height: null } })`(階を替えると高さはその階の既定に戻す。階ごとに階の高さが違い、前の階の高さを持ち越すと上の階が混じる・欠けるため)。動かす間の値は捨てる。
- `previewFloorHeight(h)`: 動かす間の値(`clampFloorHeight(h)`)だけを置く(保存しない)。`commitFloorHeight()`: 動かす間の値があれば `settings.patch({ cropFloor: { floor: 保存した floor, height: 動かす間の値 } })` を 1 回呼んで動かす間の値を捨てる(無ければ何もしない)。
- `previewDepth(r)`・`commitDepth()`: 同じ形で `cropDepth` を扱う。挟み(`clampDepth`)は呼び手(ポップオーバー)が済ませた値を渡す。
- `resetPaneBox(slot)`: そのペインの自分の箱をサイトの箱で角 0 の箱(§10.6 のリセットの箱)にして保存する(`setPaneBox` と同じ書き込み)。サイトの箱が無ければ何もしない。 2026-11-07 の追加指示で副ペインのポップオーバーのリセットを除いたので、今は画面から呼ばない(口は残す)。
- モード・フロア・奥行きの保存の失敗は、クロップの箱の保存と同じ上端の帯(§10.3.2 の `app:crop` の `cropSaveFailed`)で知らせ、次に保存できたら消す。
- 配線(`Viewport` の effect): `SiteViewController.setCrop` へ `box()` の代わりに `viewBox()` を渡す。`controller.crop.setEditable(boxEditable())`。`controller.setDepthCrop(depth())`。`<sv-floor-map>` は `box()` の代わりに `mapBox()` を読む(フロア・奥行きの間は地図に箱を描かず、地図の操作は箱が無いときのまま)。
- フロアの箱は `CropController.setCrop` に置くが、編集を切っているので取っ手の当たりもドラッグも無く、`changed` は出ない(保存の行は矩形の箱のまま)。

#### 10.15.4. 奥行きの描き方

- `cloud-material.ts`: 階の切り取りの共有の `uCeiling` とノードごとの `uCeilingPlane` を除き、共有の `uDepth`(bool)・`uDepthRange`(vec2: near, far)とノードごとの `uDepthPlane`(vec4)を足す。頂点シェーダは `uDepth` が真のとき `d = dot(uDepthPlane.xyz, position) + uDepthPlane.w` を求め、`d < uDepthRange.x` か `d > uDepthRange.y` の点を、クロップの箱の外の点と同じ形で描かない。
- `CloudView.setDepth(slab | null)`: null なら `uDepth` を偽にするだけ。そうでなければ `uDepthRange` を書き、全ノードの `uDepthPlane` を `depthNodePlane` で書き直す。`#addNode` で新しいノードの係数を書く。`setCeiling` と、`select` へ渡していた天井の高さは除く(奥行きは LOD の選択に当てない。選択へ渡すのは今までどおりクロップの箱だけ)。
- `SiteViewController.setDepthCrop(range | null)`: 範囲を覚え、null なら `CloudView.setDepth(null)` を呼ぶ。描く前ごと(`beforeEachRender`)に、範囲があって、カメラの位置か向きか範囲が前に書いた時から変わっていれば、視点のカメラ(`CloudCamera`。平行投影の間も描画のカメラでなく視点)から `depthSlab` を作り直して `CloudView.setDepth(slab)` を呼ぶ。ノードの数 × 4 項目の書き直しで、点の配列と GPU の写しは作り直さない。
- 拾う側: `#shownAt`(計測・POI の印の出し方)と点を拾う判定(`pickAt` の `accept`)は、今のスラブがあれば `slabContains` の外を拾わない・出さない。スペースクリアの立体の枠線の切り取りは `hideClipPlanes(box, slab)` に今のスラブを渡し、`depthClipPlanes(slab)` の 2 枚を足す。
- クロップのオービットの注視点・向きのボタンの中心・全体を表示・ビューの固定の中心は箱(`viewBox`)が null のときと同じに求める(機能設計 §9.14.5)。
- 副ペイン: 副ペインの描画の間(`Pane3d` の `before` から `after` まで)は `CloudView.pushDepth(そのペインのスラブ | null)` でそのペインのスラブへ差し替え、`popDepth()` でプライマリのスラブへ戻す(§10.15.8。`pushCrop`・`popCrop`(§58.15)と同じ形)。

今までの階の切り取り(ドールハウス 詳細設計 §12.5・§12.6)の仕組みは、この奥行きのスラブへ置き換えた。`ceiling.ts` には `floorCeiling`・`floorOptions`・`showBox(site, crop)`(高さの引数を除いた)だけを残し、`defaultCeiling`・`matchFloor`・スライダーの 3 関数(`sliderSteps`・`sliderToCeiling`・`ceilingToSlider`)・`nodeCeilingPlane`・`nodeLowestZ` を除く。`LodSelector.select` の天井の引数も除く。

#### 10.15.5. `<sv-crop-popover>` と帯

- `CropPopover`(`src/renderer/app/crop-popover.ts`、`sv-crop-popover`): 表示設定のポップオーバー(`display-popover.ts`)と同じ作り。入力に id の前置き `prefix`(既定 `''`)と、副ペインのときのペインの位置と今の当て方(プライマリでは渡さない)、出力に `closed` と副ペインの当て方の変更。`:host` は塊の `.split` の中で `top: 34px; right: 0` の絶対位置(右端を塊にそろえる)、`.popover` は `role="dialog"`・testid `prefix + 'crop-popover'`・aria-label `cropMode.panelTitle`。`document:pointerdown` で外(自分の中と `[data-crop-toggle]` を除く)なら `closed`、`document:keydown.escape` で `closed`。
- 中身(プライマリ):
  - `.grid`(3 列で横幅いっぱい。見出しは出さず `aria-label` に `cropMode.modeLabel`。2026-11-07 ユーザー指示)に `button.shortcut` を 3 つ(testid `prefix + 'crop-mode-<box | floor | depth>'`、`[class.active]` と `aria-pressed` は `crop.mode() === モード`、題と aria-label は `cropMode.<モード>Title`、中は絵柄(16 × 16 の線画のインラインの SVG。矩形は今のクロップの絵)と `<span>{{ i18n.t('cropMode.<モード>') }}</span>`)。押すと `crop.setMode(モード)`。意匠は視点の操作のパネルの `.shortcut`(center-layout 詳細設計 §58.17)と同じ。
  - 矩形: `crop-edit`(§10.13.4)・`crop-gizmo-toggle`(§10.14.4)。スイッチは行の右端に寄せ、名前は折り返さない。リセットのボタンは 2026-11-07 のユーザー指示で除いた(副ペインの自分の箱の `crop-reset` も同日の追加指示で除いた。`CropService.reset()`・`resetPaneBox` は呼び手が無い。除去は別タスク)。
  - フロア: `select` `crop-floor`(名前 `cropMode.floorSelect`。項目は `floorOptions(dollhouse.floors())` の並びで値は項目の番号、選ばれているのは `crop.floorChoice()` の項目、`(change)` でその項目の床の z を `crop.setFloor(z)`)。階が無い・未着(`floors` が null か空)ときは `select` を `disabled` にして項目 `cropMode.noFloors` の 1 つだけを出し、読めなかった(`floorsState` が `failed`)ときは下に `crop-floor-failed`(`cropMode.floorsFailed`)も出す。高さは `input type=range` `crop-floor-height`(名前 `cropMode.height`、`min` 0.1・`max` サイトの箱の高さ・`step` 0.1、値 `crop.floorHeight()`、`(input)` で `previewFloorHeight`、`(change)` で `commitFloorHeight`、高さが定まらない(サイトの箱が無い)間は `disabled`)と数値の欄 `crop-floor-height-value`(`input type="number"`、小数 1 桁、右に `cropMode.unit`。`(change)` で `previewFloorHeight` → `commitFloorHeight`)。
  - 奥行き: `crop-depth-near`・`crop-depth-far`(名前 `cropMode.near`・`cropMode.far`、`min` 0・`max` サイトの箱の対角線の長さ(10,000 m で頭打ち)・`step` 0.1、`(input)` で `clampDepth` した値を `previewDepth` してつまみを丸めた値へ戻し、`(change)` で `commitDepth`)と数値の欄 `crop-depth-near-value`・`crop-depth-far-value`(`input type="number"`、同じ `min`・`max`・`step`、値は小数 1 桁、右に `cropMode.unit`。`(change)` で `onDepth` → `commitDepth`。2026-11-07)。フロアの高さも同じく `crop-floor-height-value` を数値の欄にし、`(change)` で `previewFloorHeight` → `commitFloorHeight`。ポップオーバーの幅は 320 px。
- 中身(副ペイン): 2 つのタイル `crop-apply-own`(名前 `cropMode.applyOwn`、題 `layout.crop.own`)・`crop-apply-linked`(名前 `cropMode.applyLinked`、題 `layout.crop.linked`)を `.grid.apply`(2 列で横幅いっぱい、群の aria-label は `cropMode.apply`。見出しは出さない)に置く。押すとその当て方を出力する。`own` ならその下に、プライマリと同じモードのタイルと各モードの項目(上の「中身(プライマリ)」と同じテンプレート)を、境界線で区切って出す。読み書きの先は `CropService.paneTarget(slot)`(§10.15.8)。`linked` なら `crop-linked-note`(`cropMode.linkedNote`)。リセットは置かない。
- プライマリの帯(`viewport.ts`): 右寄せの道具の `<sv-view-ops-menu>` の前に、点群の表示の間で平面図の間でないとき(`panoView.kind() === 'cloud'` かつ平面図でない)だけ `.split`(`position: relative`)を置く。主ボタン `button.btn.icon-toggle`(testid `view-crop`、`[class.on]`・`aria-pressed` は `crop.active()`、`[disabled]` は `!crop.canToggle()`、題 `settings.cropTitle`、aria-label `settings.crop`、押すと `crop.setEnabled(!crop.active())`、絵柄は今までの `view-crop` の SVG)と副ボタン `button.btn.caret`(testid `view-crop-settings`、`data-crop-toggle`、`aria-haspopup="dialog"`、`aria-expanded` と `[class.open]` は `cropOpen() && crop.active()`、`[class.on]` は `crop.active()`、`[disabled]` は `!crop.active()`、題と aria-label は `cropMode.panelTitle`、押すと `cropOpen` を反転)。`@if (cropOpen() && crop.active())` で `<sv-crop-popover (closed)="cropOpen.set(false)" />` を同じ `.split` の中に置く。クロップが切れたら effect で `cropOpen` を偽に戻す。CSS は点群の塊(pano-adjust 詳細設計 §68.10)の `.split`・`.caret`・`.caret.on`・`.caret:not(.on)`・`.caret.on.open` と同じ規則を使う。
- 視点の操作(center-layout 詳細設計 §58.17): カメラの段から `view-crop`(プライマリ)と `view-crop-<own | linked>`(副ペイン)を除き、`ViewOpsIcon` から `'crop' | 'crop-own' | 'crop-linked'` を除く。プライマリの `viewOp` の `view-crop` の分岐と、副ペインの `cropModes` と、辞書の `view` の `ops` の下の `crop`(`own`・`linked`)の名前を除く。
- 副ペインの帯(`ViewToolbar`): 同じ並びで testid は `id('view-crop')`・`id('view-crop-settings')`。主ボタンの `[class.on]` は `s().crop !== 'off'`、`[disabled]` は `!s().ready`、押すと `{ kind: 'crop', crop: s().crop !== 'off' ? 'off' : (プライマリがクロップ中なら 'linked' でなければ 'own') }` を出す(`ViewToolbarState` にプライマリがクロップ中かを足す)。副ボタンは `s().crop !== 'off'` の間だけ押せ、ポップオーバーには `[prefix]="prefix()"` と位置と当て方を渡し、当て方の変更を `{ kind: 'crop', crop }` で出す(`Pane3d` は今までどおり違うときだけ `cropChange` を出す)。

#### 10.15.6. 辞書

- 除くキー(2026-11-07。消えたキーを文書が名前空間付きで指すと i18n の検査が落ちるので、名前空間と名前を分けて書く): 名前空間 `settings` の `clipTitle`・`cropReset`・`cropResetTitle`・`cropEdit`・`cropEditTitle`・`cropGizmo`・`cropGizmoTitle`・`floorCut`・`floorCutTitle`・`floor`・`ceiling`・`noCut`・`customHeight`・`ceilingValue`・`floorsFailed`、名前空間 `view` の `floorCut`(状態行の「{height} m より上を除く」)と `ops` の下の `crop`(`own`・`linked`)、名前空間 `rightToolbar` の `section` の下の `clip`。
- 残すキー: `settings.crop`(主ボタンの aria-label)・`settings.cropTitle`(主ボタンの題。文を「点群を切り取って表示する」の趣旨へ改める)・`layout.crop.*`(副ペインの当て方の題)・`view.cropping`(状態行の「クロップ中」)。
- 足すキー(名前空間 `cropMode`。ja / en の両方): `panelTitle`(クロップの設定)・`modeLabel`(クロップモード)・`box`(矩形)・`floor`(フロア)・`depth`(奥行き / Depth)・`boxTitle`・`floorTitle`・`depthTitle`・`area`(クロップ領域表示)・`areaTitle`・`gizmo`(座標軸の編集ギズモ表示)・`gizmoTitle`・`floorSelect`(フロア)・`height`(高さ)・`floorsFailed`(階の情報を読めません。)・`noFloors`(階がありません)・`near`(ニア)・`far`(ファー)・`meters`({value} m)・`apply`(当て方)・`applyOwn`(クロップ(独自) / Crop (own))・`applyLinked`(プライマリ連動 / Follow primary)・`linkedNote`(プライマリのクロップの設定に従います)。en は ja の英訳。
- 2026-11-07 の追加指示で、名前空間 `cropMode` の `ownNote`・`reset`・`resetTitle` を除き(リセットのボタンと「矩形だけ」の注記を除いたため)、`layout.crop.own`・`layout.crop.linked` の題を「クロップ(独自): このビューだけの設定で切る」「プライマリ連動: プライマリのクロップの設定に従う」に改めた。
- 「奥行き」の名前は `cropMode.depth` の 1 か所だけで決める(機能設計 §9.14.7)。

#### 10.15.7. 試験の口

- 単体試験は `test-unit/crop-modes.yml`(UT-7500〜UT-7599)に置く: `shared/crop-mode.ts` の検証と読み直し、`view/crop-mode.ts` の純関数(フロアの箱・階と高さの既定・スラブの内外・ノードの係数の精度・切り取りの平面・ニアとファーの挟み)、`CropService` の `viewBox`・`mapBox`・`depth` とモードの保存、`crop-popover.ts` と帯(`viewport.ts`・`view-toolbar.ts`)の原文と辞書の照合、視点の操作のパネルからクロップの選択肢が無いこと、右パネルの区画に `clip` が無いこと。
- 試験の口 C(`crop()`)の `box` は今までどおり矩形の箱(`CropService.box`)を写す。E2E のクロップの spec(`openSection('clip')` で断面の区画を開いていたもの)は、2026-11-08 に帯の `view-crop`・`view-crop-settings` を押す形へ直した。

#### 10.15.8. 副ペインのクロップ(独自)

上位は機能設計 §9.14.6。

- 保存の形(`shared/crop.ts`): `PaneCropRow` と `PaneCropPatch` に任意の項目 `mode?: 'floor' | 'depth'`・`floor?: CropFloorSetting`・`depth?: CropDepthSetting`(`PaneCropModeFields`)を足す。`mode` が無ければ矩形(`box` は書かない)、`floor`・`depth` が無ければ既定(`DEFAULT_CROP_FLOOR`・`DEFAULT_CROP_DEPTH`)。2026-11-07 より前の行は箱だけなので矩形・既定として読む。
  - `parsePaneCropPatch`(書き)は形の違う項目があれば null(形の違い)で拒み、`box: null`(消す)にモードの項目を添えたものも拒む。`readPaneCropRows`(読み)は形の違う項目だけを捨て、箱は残す(`parsePaneCropModeFields(v, strict)`)。`applyPaneCropPatch` は与えた項目を行に写す(行の全体を置き換える)。
- `CropService`:
  - `#paneModes`(位置 → `PaneCropModeFields`)を `follow` で開いたサイトの行から読み、`clearPaneBox` で捨てる。高さ・奥行きのスライダーを動かす間の値は `#paneLive`、クロップ領域表示は `#paneEdit`(保存しない。既定は真。サイトを替えると真に戻す)に持つ。
  - 読み: `paneMode(slot)`・`paneFloorSetting(slot)`・`paneDepthSetting(slot)`・`paneFloorChoice(slot)`・`paneFloorHeight(slot)`(プライマリと同じ規則。§10.15.3)・`paneViewBox(slot)`(自分の箱が無ければ null。矩形は自分の箱、フロアは `floorCropBox`、奥行きは null)・`paneDepth(slot)`(自分の箱があって奥行きのときだけ範囲)・`paneEdit(slot)`・`paneBoxEditable(slot)`(矩形で領域表示が入っている)。
  - 書き: `#setPaneFields(slot, change)` が項目を替え、自分の箱があれば `#savePane` で箱と並べて行ごと保存する(今と同じなら何もしない)。`#savePane` はいつも今のモードの項目を添えて書く(箱のドラッグの保存でモードを落とさない)。
  - `CropTarget`(ポップオーバーが読み書きする口): `mode`・`floorSetting`・`depthSetting`・`floorChoice`・`floorHeight`・`edit`・`canEdit` の signal と、`setMode`・`setFloor`・`previewFloorHeight`・`commitFloorHeight`・`previewDepth`・`commitDepth`・`setEdit`。プライマリは `CropService` そのもの、副ペインは `paneTarget(slot)`(位置ごとに 1 つを作って使い回す。`canEdit` は自分の箱があること)。
- `CropPopover`: `t = computed(() => slot() === null ? crop : crop.paneTarget(slot()))` で読み書きの先を決め、モードのタイルと項目は同じテンプレートで `t()` を読む。ギズモのスイッチの押せる条件は `t().edit()`。
- `Pane3d`:
  - `#cropBox()`(切り取りの箱): `own` は `paneViewBox(slot)`、`linked` は `undefined`(プライマリの箱のまま)、`off` は null。LOD の選び直しとサイドの固定の中心も同じ箱を使う。
  - `#depthRange()`: `own` は `paneDepth(slot)`、`linked` はプライマリの `CropService.depth()`、`off` は null。描く前にこのペインの視点のカメラ(`PaneView.cloudCamera`)から `depthSlab` を作り、`before` で `CloudView.pushDepth(slab)`、`after` で `popDepth()`。スペースクリアの枠線の切り取りも `hideClipPlanes(c.view.crop, slab)`。
  - 線と取っ手は、`own` でモードが矩形のときの自分の箱だけ。取っ手の出し入れと当たりは `paneBoxEditable(slot)`。
  - 描き直しの effect は `paneViewBox`・`paneDepth`・`paneBoxEditable` とプライマリの `depth()` も追う。
- `CloudView.pushDepth(slab | null)`・`popDepth()`: 今当てているスラブ(`#depthApplied`)を積んで描く間だけ替え、`popDepth` で戻す(同じ値なら書き直さない)。`setDepth` は積みを捨てる。`depth` の getter(プライマリの拾う側が使う)は替えない。シェーダの係数は `#depthApplied` で書く。
- 単体試験: `test-unit/crop-modes.yml` の UT-7513・UT-7524・UT-7525・UT-7532・UT-7545。
