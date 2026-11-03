<!-- detailed-design.md の分割パーツ(12. 点群のドールハウス表示)。節番号(§)は本体の続き。目次: ../detailed-design.md -->

## 12. 点群のドールハウス表示

上位は機能設計 §11。切り取りの仕組みと保存の行の扱いはクロップ(§10)の作りに乗せる。オービットの量の計算は BE `cloud-camera.ts` の `orbit`・`wheelOrbit` を参考にするが、BE が `CloudCamera` に注視点と制御の種類を足して一人称と同じ組で持つのに対し、本機能は注視点・距離・方位・仰角の別の組で持つ(§12.4)。

### 12.1. ファイル構成

| ファイル | 移植元 | 変更点・責務 |
|---|---|---|
| `shared/site-rows.ts` | 新規。`shared/crop.ts` の行の列への操作を括り出す | `(instanceId, siteId)` の組ごとの行の列へ、書く・消す・読んで整える・インスタンスで絞る操作を当てる純関数。行の中身の検証を引数に取る。`shared/crop.ts` はこれを使う形にする(振る舞いは §10.2.2 のまま) |
| `shared/dollhouse.ts` | 新規 | 表示の状態と保存の行の形、その検証、行の列への操作(`site-rows.ts` を使う)。main と renderer の両方が同じ関数で当てる |
| `shared/bridge-api.ts` | | `site:model` のチャネルと `FloorView`、`AppSettings.dollhouses`、`SettingsPatch.dollhouse`(§12.2・§12.3) |
| `main/site-model.ts` | 新規 | `site_model` の応答を階の列へ読む純関数(§12.2.1) |
| `main/site-session.ts` | | `readSiteModel` を足す。サイトのセッションの中断の信号で取り消す |
| `main/ipc.ts`・`preload/preload.ts` | | `site:model` の受け口と公開。`settings:update` の `dollhouse` の `instanceId` が登録済みかを確かめる |
| `main/settings-store.ts` | | `dollhouses` の読み込み・書き込み・インスタンスの削除との連動 |
| `renderer/view/orbit-camera.ts` | 新規。BE `cloud-camera.ts` の `orbit`・`wheelOrbit`・`panMetersPerPx` | オービットの状態と量、ドールハウスの視点、動きの補間の純関数(§12.4) |
| `renderer/view/ceiling.ts` | 新規 | 階の高さ・既定の高さ・階との一致・スライダーとの対応・見せる範囲・ノードごとの係数・ノードの最も低い点の純関数(§12.5・§12.6) |
| `renderer/view/cloud-gesture.ts` | | `dragKind` に表示の種類を足し、オービットでは左を `orbit`、右・Shift + 左を `pan` にする。`keyAccepted` はオービットで偽 |
| `renderer/view/cloud-navigator.ts` | | 一人称とオービットの 2 つの状態、切り替えの動き、オービットのドラッグとホイール(§12.4)。依存に `orbitMaxDistance` を足す。今の `set(cam)` は `setFirstPerson(cam, false)` として残す |
| `renderer/view/cloud-material.ts` | | 共有の `uCeiling` とノードごとの `uCeilingPlane` を足す(§12.5) |
| `renderer/view/cloud-view.ts` | | `setCeiling` を足し、ノードを足すときと高さを変えるときにノードの係数を書く。選択へ高さを渡す |
| `renderer/view/lod-selector.ts` | | `select` に天井の高さを足す(§12.6) |
| `renderer/view/site-view-controller.ts` | | 表示の種類と天井の高さを受ける口、覚えた一人称の視点、表示の種類に応じた全体を表示・初期の視点(§12.7) |
| `renderer/services/dollhouse.service.ts` | 新規 | 表示の種類・天井の高さ・階の列の signal、サイトの切り替えへの追従、`site:model` の呼び出し、保存と知らせ |
| `renderer/services/site.service.ts` | | 開いているサイトの取り回し番号を signal `openHandle` で出す(`site:open` の応答で置き、閉じると null。`DollhouseService` が `site:model` に使う) |
| `renderer/services/settings.service.ts` | | `mergeSettings` で `dollhouse` の書きを `shared/dollhouse.ts` の同じ関数で写しへ先に当てる |
| `renderer/app/viewport.ts`・`settings-panel.ts`・`status-line.ts`・`app.config.ts`・`i18n/*.json` | | 表示の切り替えのボタン、右パネルの小見出し「ドールハウス」、状態行の添え書き、配線、`DollhouseService` の提供、文言 |
| `shared/test-probe.ts` | | レンダラの口に、表示の種類・天井の高さ・オービットの状態・階の数を足す(E2E が結果を数値で読むため) |

判定と幾何は `orbit-camera.ts`・`ceiling.ts`・`site-model.ts`・`dollhouse.ts` の純関数に寄せる。カバレッジの除外(§1.1)に足すファイルは無い。

### 12.2. データ

#### 12.2.1. 階

`site:model` の値は `{floors: FloorView[]}`。`FloorView` は次の 6 項目。

| 項目 | 内容 |
|---|---|
| `name` | 階の `name`。文字列でなければ空。200 字で切る |
| `building` | 親の建物の `name`。建物の無い階は null |
| `floor` | `scs_z_min`(サイト座標の高さ m) |
| `top` | `scs_z_max`。有限の数で `floor` より大きいときだけ値を持ち、他は null |
| `id` | 階の `id` を文字列にしたもの(数か空でない文字列のとき。200 字まで)。201 字以上の文字列と他の値は null。201 字以上のときは切らない(切った ID が別の階と同じになりうるため) |
| `region` | 区画 `{xMin, yMin, xMax, yMax}`(サイト座標 m)。階の `scs_polygon` の頂点を囲む矩形で、階が持たなければ階の `children` の要素の `scs_polygon` の頂点の全部を囲む矩形。どちらも無い・幅か奥行きが 0 なら null。`id` が 201 字以上で null になった階も null(区画を使わない) |

`parseSiteModel` の規則(機能設計 §11.5):

- 応答が配列でなければ `invalid`。
- 最上位の要素で `children` が空でない配列のものは建物とし、`children` の要素のうち `scs_z_min` が有限の数のものを階にする。孫(階の `children`)は区画の頂点を読むだけで階にせず、それより深い要素は読まない。
- `scs_polygon` の頂点は `[x, y, …]` の数の配列か `{x, y}` を受け、有限の数でない頂点は捨てる。1 つの階で読む頂点(捨てた頂点を含む)は 100,000 個までとする。階の `scs_polygon` に受ける頂点が 1 つも無ければ `children` の頂点を読む。
- 最上位の要素で `children` を持たない・空のものは、`scs_z_min` が有限の数なら建物の無い階とする。
- 列は応答の順(建物の順、その中の階の順)のまま返す。並べ替えはレンダラが行う。1,000 件で打ち切る。
- `type`・`scs_center`・`attributes`・`area`・`volume` は読まない。

#### 12.2.2. 表示の状態

`DollhouseState` は `{mode, ceiling?}`。

| 項目 | 内容 |
|---|---|
| `mode` | `'normal'` か `'dollhouse'` |
| `ceiling` | 無い = 利用者がまだ決めていない(既定を使う)。null = 切らない。数 = 天井の高さ(サイト座標 m、有限の数) |

「決めていない」と「切らない」を分けるのは、階の情報が後から届いたとき・変わったときに既定を当て直すかどうかを行の有無だけで決められないためである(表示の種類だけを変えた行もあるため)。

#### 12.2.3. 保存の形

`settings.json` のキー `dollhouses` に、行 `{instanceId, siteId, state}` の配列を書いた順に持つ。規則は §10.2.2 のクロップの行と同じ(組は列の中で 1 つ、書くと末尾へ、500 行、読むときに捨てる行、インスタンスの削除で消す、ログアウトでは消さない)で、`site-rows.ts` の同じ関数で当てる。

- クロップと違い、消す操作を持たない(通常の表示へ戻しても行は残す。天井の高さを覚えておくため)。
- `crops` と別のキーにするのは、クロップの行の有無がクロップ中であることと同じという不変条件(§10.2.2)を崩さないためである。

### 12.3. I/F

#### 12.3.1. `site:model`

- 引数は `handle`。開いているサイトの番号でなければ `aborted`。
- メインは `SiteSession.readSiteModel` で `GET /api/site/{siteId}/site_model` を `authorizedFetch` で読み、`MAX_API_RESPONSE_BYTES` で受信を打ち切り、`parseSiteModel` で読む。サイトを閉じると取り消す。
- 404 は成功の `{floors: []}` で返す。それ以外の失敗は §3.3 の種別で返す。
- キャッシュから開いたサイト(オフライン)では IVION へ問い合わせず、PIN の `site_model` の記録を同じ `parseSiteModel` で読む。PIN が `site_model` を持たない(PIN の時に 404)なら `{floors: []}`、記録が読めなければ `invalid`(§8.10.4)。
- メインは結果を持たない。レンダラが 1 つの `handle` につき 1 回呼ぶ。
- 不変条件: 応答の本文と URL をレンダラへ渡さない(返すのは §12.2.1 の 6 項目だけ。多角形そのものは返さない)。

`site:open` の中で読まず別の口にするのは、`site_model` の遅れや失敗をデータセットの一覧と点群の表示の開始に持ち込まないためである。

#### 12.3.2. `settings:update`

- `SettingsPatch` に `dollhouse?: {instanceId, siteId, state}` を足す。1 回に 1 組の書きだけを運ぶ(§10.3.1 と同じ理由)。
- `parseSettingsPatch` は形と §12.2.2 の範囲を確かめ、`ipc.ts` は `instanceId` が登録済みかを確かめる。値は §10.3.1 の `{settings, saved}`。
- 保存できなかったら `DollhouseService` が上端の帯の対象 `app:dollhouse` に知らせを出し、次に保存できたら消す。

### 12.4. カメラ

#### 12.4.1. オービットの状態と量

`OrbitState` は `{target, distance, yaw, pitch, fov}`。`yaw`・`pitch` はカメラの向き(`CloudCamera` と同じ定義)で、カメラの位置は `target − direction(yaw, pitch) × distance`。`orbitToCamera` がこの式で `CloudCamera` を返し、`CloudNavigator` は描くたびにこれを `writeCloudCamera` へ渡す。

| 操作 | 純関数の求め方 |
|---|---|
| 回す | `k = −360 ÷ 幅`。`yaw += dx × k`、`pitch += dy × k` を `[−89.9, 0]` に挟む。押した時の状態から求め直す |
| 平行移動 | 押した時に `mPerPx = metersPerPx(fov, distance, 高さ)` を決め、`target` を `−(dx × 右 − dy × 上) × mPerPx` だけ動かす。右と上は `cloud-camera.ts` の `rightAxis`・`upAxis` |
| ホイール | `distance × 0.9 ^ (−deltaY ÷ 100)` を `[0.5, 上限]` に挟む。上限は `orbitMaxDistance`(今の見せる範囲のドールハウスの視点の距離 × 5)を依存から読む |
| ドールハウスの視点 | `dollhouseView(box, aspect, yaw, fov)`: `target` は箱の中心、`pitch` は −35°、`distance` は `site-fit.ts` の `fitView` と同じ外接球の式 |

注視点と距離を状態に持つのは、回すたびに位置から注視点を求め直すと丸めが溜まり、距離の上限と下限を 1 つの値の挟みで守れるためである。BE の `CloudCamera` に注視点を足す形は、一人称の操作の全関数が注視点を運ぶことになるので採らない。

#### 12.4.2. `CloudNavigator`

- 状態は `{kind: 'firstPerson', cam}` か `{kind: 'orbit', orbit}` のどちらか。`camera` は今描いている `CloudCamera` を返す(オービットなら `orbitToCamera` の結果)。依存の `changed(cam, byUser)` も同じ `CloudCamera` を渡すので、LOD・遠平面・クロップの取っ手は表示の種類を知らない。
- `setFirstPerson(cam, animate)`・`setOrbit(orbit, animate)`: 状態を置き換える。`animate` が真なら、今の `CloudCamera` から行き先の `CloudCamera` へ 500 ms で動かす。状態の種類は動きの始めに替える(動きの間の入力は行き先の種類で受ける)。
- 動き: `onBeforeRender` で `interpolateCamera(a, b, t)` を当てる。`t` は `set*` を呼んだ時刻からの経過 ÷ 500 ms。位置は線形、方位は短い側へ、仰角は線形で、`t` に smoothstep を掛ける。印と世代で古いフレームを捨てる(慣性と同じ)。`down`・`wheel`・`set*`・`clear`・受けた移動のキーを受けたら、動きを捨てて行き先の状態を置いてから処理する(動きの間の `set*(…, true)` は、前の行き先から新しい行き先へ動かす)。動きのフレームの `changed` は `byUser` を偽にする。
- ドラッグ: `dragKind(button, mods, kind)` が `orbit` なら回す、`pan` なら状態の種類に応じて一人称の平行移動かオービットの平行移動にする。オービットは慣性を持たない。
- クロップの取っ手の先取り(§10.4)は、左ボタンで修飾キーが無い押下(`look` か `orbit`)で行う。
- キー: オービットの間は `keyAccepted` が偽なので移動のキーを受けない。クロップのドラッグ中の Escape(§10.4)は表示の種類によらず受ける。

### 12.5. 天井の切り取りの精度

ノードごとに、ノード基準の座標 `l`(§5.6 の段 3)から `h(l) = サイト座標の高さ − 天井の高さ` を求める係数 `P = (a, b, c, d)` を倍精度で求める。`S` の 3 行目を `(r31, r32, r33, tz)`、ノードの最小の角を `m` として、`(a, b, c) = (r31, r32, r33)`、`d = r31 × m.x + r32 × m.y + r33 × m.z + tz − 天井の高さ`。`P` を `uCeilingPlane` として渡し、頂点シェーダは `uCeiling` が真で `dot(P.xyz, l) + P.w > 0` の点を、クロップの外の点と同じ形で描かない。

- `d` はノードの角の高さと天井の高さの差なので、サイト座標の大きさは `P` に現れず、32 ビットへ丸めても高さの誤差は mm より十分小さい(`uCropMatrix` の §10.5 と同じ考え方)。
- 合成は `ceiling.ts` の `nodeCeilingPlane` で、`site_transform` の 12 項目とノードの最小の角と高さから 4 項目を返す。`CloudView` が材質へ入れる。
- 書く時機: `setCeiling` で全ノードの `P` を書き直し(高さが null なら `uCeiling` を偽にするだけ)、`#addNode` で新しいノードの `P` を書く。カメラが動いても `P` は変わらない。
- クロップと両方が効くときは、シェーダが両方の条件で捨てる。`uCropMatrix` と `uCeilingPlane` を 1 つにまとめないのは、半空間を箱で表すとクロップの無い間にも箱の大きさの決めごとが要り、クロップの箱の検証の範囲(§10.2.1)とも合わないためである。
- 単体試験は、原点から遠いサイト座標で、`P` を 32 ビットへ丸めて当てた判定が倍精度の判定と(境界から 1 mm より遠い点で)一致することを見る。

### 12.6. LOD

`LodSelector.select` は任意の引数で天井の高さを受ける。判定の順は、上限の打ち切り → 段の上限 → 視錐台 → クロップ → 天井 → proxy の振り分け(§5.5)。天井より上だけのノードは選ばず、proxy でも読まず、子を候補に入れない。

- ノードの最も低い点: データセット座標の箱の 8 頂点を `S` の 3 行目で移した高さの最小(`ceiling.ts` の `nodeLowestZ`)。アフィンなので頂点の最小で正しい。
- 判定: 最も低い点が天井の高さより大きいときだけ外す(等しいノードは選ぶ)。
- 選び直し: 表示の切り替え・階の選択・サイトの切り替え・スライダーを動かす間のどれでも、`SiteViewController.setCeiling` が高さを受けるたびにすぐ選び直す(`setCeiling` は高さの出どころを知らないため。選択は木の大きさに比例する軽い処理で、スライダーの `input` の頻度で回しても描画を妨げない)。

`CloudView` が `select` に渡す高さは、ドールハウスの間で天井を除いているときの高さで、他は null。

### 12.7. 流れと状態

#### 12.7.1. `DollhouseService`

- signal: `mode`(その変化が利用者の切り替えかを添える)、`ceiling`(§12.2.2 の値)、`floors`(`FloorView[]` か null)、`floorsState`(`none`・`loading`・`ready`・`failed`)。`effectiveCeiling` は `mode` がドールハウスで、`ceiling` が数ならその値、決めていなければ既定(`defaultCeiling(floors)`)、他は null。`canToggle` はサイトを開いていてサイトの箱があるとき真。
- サイトの切り替え(`follow(key)`): 選択中のインスタンスの ID とサイトの ID の組が変わった時だけ、写しの `dollhouses` からその組の状態を引いて置く(無ければ `{mode: 'normal'}`)。閉じた(null)ときも `{mode: 'normal'}` に戻す。`app.config.ts` の effect が組の変化を渡す(クロップと同じ)。
- 階の読み込み(`handleChanged(handle)`): `SiteService.openHandle` が変わった時に呼ぶ。`floors` を null に戻し、番号があれば `floorsState` を `loading` にして `site:model` を 1 回呼び、結果が届いた時に番号が変わっていれば捨てる。null(閉じた・開く途中)なら呼ばず `floorsState` を `none` にする。`site:open` の応答の前は番号が無いので、組の変化と番号の変化を別の口にする。
- 表示の切り替え: `mode` を替えて保存する。
- 階の選択: `ceiling` を `floorCeiling(floor)`(「切らない」は null)にして保存する。
- スライダー: 動かす間は `ceiling` を `sliderToCeiling(v, siteBox)` にするだけ、離した時に保存する。
- 既定の当て直し: `ceiling` が無い間は、`floors` が届くと `effectiveCeiling` が既定に変わる(状態は書かない)。

#### 12.7.2. `SiteViewController`

- `setViewMode(mode, animate)`: ドールハウスへは、今の一人称の `CloudCamera` を覚え、`dollhouseView(showBox, aspect, 今の方位)` へ `setOrbit(…, animate)`。通常へは、覚えた視点があればそれへ、無ければ `fitView` の初期の視点へ `setFirstPerson(…, animate)`。ナビゲータがまだ視点を持たない(最初のデータセットの前)ときは種類だけを覚え、最初の視点を決めるときにその種類の視点を置く。
- `setCeiling(height)`: `CloudView.setCeiling` で係数と選択の高さを書き、選び直す。視点は動かさない。
- 全体を表示と当て直し: ドールハウスの間は `dollhouseView` を今の方位で置く(初期の視点は方位 `FIT_YAW_DEG`)。`#userMoved` の扱いは §5.6 のまま(表示の切り替えの動きは利用者の操作に数えない)。
- `setDatasets`(サイトの切り替え)で覚えた視点を捨てる。
- 見せる範囲: `ceiling.ts` の `showBox(siteBox, height, cropBox)`。サイトの箱の上面を高さまで下げ(下面より下には下げない)、クロップの箱の 8 頂点を囲む軸に沿った箱との共通部分を取り、空ならサイトの箱を返す。
- `Viewport` の effect が `DollhouseService` の `mode` と `effectiveCeiling` を `setViewMode`・`setCeiling` へ渡す。高さの effect を先に置き、入るときの視点を天井で下げた見せる範囲で決める。利用者の切り替えは `animate` を真、サイトの切り替えで届いた `mode` は偽で渡す(`setDatasets` の後なので、視点を決める前の種類として覚えられる)。

#### 12.7.3. 右パネルと状態行

- 階の選択欄の並びは `ceiling.ts` の `floorOptions(floors)`(建物の順、その中で床の高い順。建物が 1 つなら建物名を付けない)。今の値に合う項目は `matchFloor(ceiling, floors)`(1 cm 未満の差)で選び、無ければ「任意の高さ」を出す。
- スライダーの範囲はサイトの箱の z、刻み 0.1 m、右の端の値を null(切らない)へ対応させる(`sliderToCeiling`・`ceilingToSlider`)。範囲の外の高さは端に置く。スライダーの値は段の番号 0〜N(`sliderSteps`。N = ⌈(上面 − 下面) ÷ 0.1⌉、1 以上)で持ち、段 i は 下面 + 0.1 × i m、N 段目が「切らない」とする(下面が刻みに載らない箱でも右の端を必ず作るため)。
- 状態行は `mode` と `effectiveCeiling` から添え書きを作る。

保存の書き込みの順と写しの巻き戻しは §10.8 と同じ。

### 12.8. 定数

置き場は `orbit-camera.ts`・`ceiling.ts`(保存の件数は `shared/site-rows.ts`、階の件数と名前の長さは `main/site-model.ts`)。値は実物レビューで決め直す。

| 定数 | 値 |
|---|---|
| ドールハウスの視点の仰角 | −35° |
| 切り替えの動き | 500 ms、smoothstep |
| 回す量 | 画面の幅で 360° |
| 仰角の範囲 | −89.9°〜0° |
| ホイール | 0.9 ^ (−deltaY ÷ 100) |
| 距離 | 0.5 m〜ドールハウスの視点の距離 × 5 |
| 階の高さ | 床 + 2.5 m(上端が低ければ上端) |
| スライダーの刻み | 0.1 m |
| 階との一致 | 1 cm 未満 |
| 保存の行 | 500 |
| 階の件数・名前 | 1,000 件・200 字 |

### 12.9. 単体試験の分け方

| 対象 | 試し方 |
|---|---|
| `orbit-camera.ts`・`ceiling.ts`・`main/site-model.ts`・`shared/dollhouse.ts`・`shared/site-rows.ts` | 純関数の入出力。精度は §12.5 |
| `cloud-gesture.ts` | 表示の種類ごとの割り当て |
| `cloud-navigator.ts` | `frames`・`camera` を偽物にし、時刻を進めて切り替えの動き・動きの間の入力・オービットのドラッグとホイールを見る |
| `lod-selector.ts` | 回った `S` の木で、天井より上だけのノードとその子が選ばれないこと |
| `site-view-controller.ts` | 偽のエンジンで、覚えた視点・全体を表示・最初の視点の種類を見る |
| `dollhouse.service.ts` | 偽の橋で、サイトの切り替え・古い `handle` の結果の破棄・既定の当て直し・保存の失敗の知らせを見る |
| `site-session.ts`・`ipc.ts`・`settings-store.ts` | 偽の `fetch` と一時ディレクトリで、404・打ち切り・閉じたサイト・行の読み書きを見る |

### 12.10. 対応関係

単体試験のケースは単体試験仕様のパーツ `test-unit/dollhouse.yml` の `design_ref` から引く。

| 機能設計 § | 実装対象 |
|---|---|
| §11.3 | `viewport.ts`・`status-line.ts`・`site-view-controller.ts`・`orbit-camera.ts`(`dollhouseView`・`interpolateCamera`)・`cloud-navigator.ts`・`ceiling.ts`(`showBox`)・`dollhouse.service.ts` |
| §11.4 | `orbit-camera.ts`・`cloud-navigator.ts`・`cloud-gesture.ts` |
| §11.5 | `settings-panel.ts`・`ceiling.ts`(階の高さ・既定・一致・スライダー)・`dollhouse.service.ts`・`main/site-model.ts` |
| §11.6 | `cloud-material.ts`・`cloud-view.ts`・`lod-selector.ts`・`ceiling.ts`(係数・最も低い点) |
| §11.7 | `cloud-material.ts`・`lod-selector.ts`・`cloud-navigator.ts`(取っ手の先取り) |
| §11.8 | `shared/dollhouse.ts`・`shared/site-rows.ts`・`shared/bridge-api.ts`・`settings-store.ts`・`ipc.ts`・`settings.service.ts`・`dollhouse.service.ts` |
| §11.9 | `dollhouse.service.ts`・`settings-store.ts`・`site-session.ts` |
| §11.10 | `site-session.ts`・`main/site-model.ts`・`ipc.ts`・`preload.ts` |

### 12.11. 既知の制約

- 境界の点: シェーダの判定は 32 ビットなので、天井の高さにちょうど載る点は、丸めで描かれたり描かれなかったりする。
- 切り替えの動き: 位置を線形に補間するので、動きの間に建物の中を通り抜けて見えることがある。
- `scs_` の座標: `site_model` の高さをサイト座標の z として扱う(点群のサイト座標と同じ系であることを前提とする)。
