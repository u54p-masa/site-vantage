<!-- detailed-design.md の分割パーツ(12. 点群のドールハウス表示・オービット・階の切り取り・点の描き方)。節番号(§)は本体の続き。目次: ../detailed-design.md -->

## 12. 点群のドールハウス表示・オービット・階の切り取り・点の描き方

上位は機能設計 §11(ドールハウス・オービット・階の切り取り)と §2.5.2・§2.6(点の大きさの方式・背景色)。ドールハウスは法線による裏側の点の非表示(§12.12)、オービットは表示の種類と別の入切のカメラ(§12.4)、階の切り取りは以前「天井の除去」と呼んでいた高さの切り取り(§12.5・§12.6)である。**階の切り取りは 2026-11-07 に廃止し、クロップのフロアのモード(crop 機能設計 §9.14.4・詳細設計 §10.15)へ置き換えた。** ノードごとの天井の係数(`uCeiling`・`uCeilingPlane`)はクロップの奥行きのモードのスラブ(`uDepth`・`uDepthRange`・`uDepthPlane`。§10.15.4)へ置き換えた。§12.5・§12.6・§12.7 の階の切り取りの記述は廃止した旨と要約を残す(他の文書・コードのコメントが節番号を指すため)。切り取りの仕組みと保存の行の扱いはクロップ(§10)の作りに乗せる。オービットの量の計算は BE `cloud-camera.ts` の `orbit`・`wheelOrbit` を参考にするが、BE が `CloudCamera` に注視点と制御の種類を足して一人称と同じ組で持つのに対し、本機能は注視点・距離・方位・仰角の別の組で持つ(§12.4)。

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
| `renderer/view/orbit-camera.ts` | 新規。BE `cloud-camera.ts` の `orbit`・`wheelOrbit`・`panMetersPerPx` | オービットの状態と量、オービットの視点(`orbitView`)、動きの補間の純関数(§12.4) |
| `renderer/view/node-decode.ts`・`node-decoder.worker.ts` | | 入力の `normals` が真で属性 `normal_oct16`(か `normal` の float × 3)があれば、法線を `Int8Array`(× 127)で返す。worker はその配列も転送する(§12.12.1) |
| `renderer/view/dollhouse-cull.ts` | 新規 | 裏側の判定(シェーダと同じ式)と、試験の口が描いているノードの裏側の点を数える純関数(§12.12.2) |
| `renderer/view/pick-hidden.ts` | 新規 | 描画で描かない点を拾う側で判定する純関数(シェーダと同じ式。ドールハウスの裏側と範囲の奥行き。§12.12.3) |
| `renderer/view/pick.ts` | | `DrawnNode` に任意の `normals` を足し、`pickCloudPoint` の候補の点に `pick-hidden.ts` の判定を当てる。`cloudPickable` は `CloudView` の `dollhouse`・`rangeFar` を拾う時点で読む(§12.12.3) |
| `renderer/view/point-size.ts` | | 減衰の式と定数(IVION の attenuated にそろえる。§12.13) |
| `renderer/view/ceiling.ts` | 新規 | 階の高さ(`floorCeiling`)・階の選択欄の並び(`floorOptions`)・見せる範囲(`showBox(site, crop)`)の純関数。既定の高さ・階との一致・スライダーとの対応・ノードごとの係数・ノードの最も低い点(`defaultCeiling`・`matchFloor`・`sliderSteps`・`sliderToCeiling`・`ceilingToSlider`・`nodeCeilingPlane`・`nodeLowestZ`)は 2026-11-07 に階の切り取りとともに除いた(§12.5・§12.6) |
| `renderer/view/cloud-gesture.ts` | | `dragKind` に表示の種類を足し、オービットでは左を `orbit`、右・Shift + 左を `pan` にする。`keyAccepted` はオービットで偽 |
| `renderer/view/cloud-navigator.ts` | | 一人称とオービットの 2 つの状態、切り替えの動き、オービットのドラッグとホイール(§12.4)。依存に `orbitMaxDistance` を足す。今の `set(cam)` は `setFirstPerson(cam, false)` として残す |
| `renderer/view/cloud-material.ts` | | 共有の `uCeiling` とノードごとの `uCeilingPlane`(§12.5。2026-11-07 に除き、奥行きの `uDepth`・`uDepthRange`・`uDepthPlane` へ置き換えた。§10.15.4)。共有の `uDollhouse`・`uBackfaceDot` とノードごとの `uNormals`(§12.12)、共有の `uAttenuated`・`uAttenuatedSize`・`uViewportHeight`(§12.13) |
| `renderer/view/cloud-view.ts` | | `setCeiling` を足し、ノードを足すときと高さを変えるときにノードの係数を書く。選択へ高さを渡す(2026-11-07 に `setCeiling` と選択の高さを除き、奥行きの `setDepth` へ置き換えた。§10.15.4)。ノードを足すときに法線の属性 `normal` を置き、`setDollhouse`・`setPointSizeMode`・`syncViewport` を足す。`drawnNodes` に法線を添える(拾う側の判定にも使う。§12.12.3) |
| `renderer/services/site.service.ts`(復号の要求) | | 表示のノードの復号に `normals: true` を渡す(体積・AI の読み取りは渡さない) |
| `renderer/view/lod-selector.ts` | | `select` に天井の高さを足す(§12.6。2026-11-07 に除いた) |
| `renderer/view/site-view-controller.ts` | | ドールハウスの入切(`setDollhouse`)、カメラの種類(`setCamera`。以前の `setViewMode`)と切り取る高さを受ける口(`setCeiling`。2026-11-07 に除いた)、覚えた一人称の視点、カメラの種類に応じた全体を表示・初期の視点(§12.7)。描く前に描く面の高さを材質へ写す |
| `renderer/view/pano-view-controller.ts` | | パノラマへ入る前にオービットを切る(`cameraKind`・`setCamera` の名前の変更だけ) |
| `renderer/services/dollhouse.service.ts` | 新規 | 表示の種類・カメラの種類・階の切り取りの入切と高さ(2026-11-07 に除いた)・階の列の signal、サイトの切り替えへの追従、`site:model` の呼び出し、保存と知らせ |
| `renderer/services/site.service.ts` | | 開いているサイトの取り回し番号を signal `openHandle` で出す(`site:open` の応答で置き、閉じると null。`DollhouseService` が `site:model` に使う) |
| `renderer/services/settings.service.ts` | | `mergeSettings` で `dollhouse` の書きを `shared/dollhouse.ts` の同じ関数で写しへ先に当てる |
| `renderer/app/viewport.ts`・`settings-panel.ts`・`status-line.ts`・`app.config.ts`・`i18n/*.json` | | ドールハウスの入切とオービットのボタン、右パネルの小見出し「階の切り取り」(2026-11-07 に除いた)と点の大きさの方式・背景色、状態行の添え書き、配線、`DollhouseService` の提供、文言 |
| `shared/bridge-api.ts`・`main/settings-store.ts`・`renderer/services/settings.service.ts` | | 設定の `pointSizeMode`・`attenuatedPointSize`・`background`(§12.13・§12.14) |
| `shared/test-probe.ts` | | レンダラの口に、表示の種類・カメラの種類・階の切り取り・切り取る高さ・オービットの状態・階の数と、描いている点のうち法線を持つ点と裏側の点の数を足す(E2E が結果を数値で読むため) |

判定と幾何は `orbit-camera.ts`・`ceiling.ts`・`dollhouse-cull.ts`・`point-size.ts`・`node-decode.ts`・`site-model.ts`・`dollhouse.ts` の純関数に寄せる。カバレッジの除外(§1.1)に足すファイルは無い。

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

`DollhouseState` は `{mode, camera?, cut?, ceiling?}`。

| 項目 | 内容 |
|---|---|
| `mode` | `'normal'` か `'dollhouse'`(ドールハウス = 裏側の点を描かない) |
| `camera` | `'orbit'` のときだけ持つ。無い = 一人称 |
| `cut` | (2026-11-07 に廃止。読むときに受け付けて捨て、書かない)`true` のときだけ持った。無い = 階の切り取りは切り |
| `ceiling` | (2026-11-07 に廃止。読むときに受け付けて捨て、書かない)切り取る高さ。無い = 利用者がまだ決めていない(既定を使う)。null = 切らない。数 = 高さ(サイト座標 m、有限の数) |

- 以前の形の行 `{mode, ceiling?}` は同じ検証で読め、オービットと階の切り取りは切りになる(機能設計 §11.8)。
- `camera` と `cut` を既定の値のときに書かないのは、以前の形の行と同じ形を保ち、行の大きさを抑えるためである。

(2026-11-07 より前の形)「決めていない」と「切らない」を分けるのは、階の情報が後から届いたとき・変わったときに既定を当て直すかどうかを行の有無だけで決められないためである(表示の種類だけを変えた行もあるため)。`ceiling` は `cut` が切りの間も覚えておく(入れ直すと同じ高さで始まる)。

#### 12.2.3. 保存の形

`settings.json` のキー `dollhouses` に、行 `{instanceId, siteId, state}` の配列を書いた順に持つ。規則は §10.2.2 のクロップの行と同じ(組は列の中で 1 つ、書くと末尾へ、500 行、読むときに捨てる行、インスタンスの削除で消す、ログアウトでは消さない)で、`site-rows.ts` の同じ関数で当てる。

- クロップと違い、消す操作を持たない(通常の表示へ戻しても行は残す。2026-11-07 までは切り取る高さを覚えておくためだった)。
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
| ホイール | `distance × 0.9 ^ (−deltaY ÷ 100)` を `[0.5, 上限]` に挟む。上限は `orbitMaxDistance`(今の見せる範囲のオービットの視点の距離 × 5)を依存から読む |
| オービットの視点 | `orbitView(box, aspect, yaw, fov)`(以前の `dollhouseView`): `target` は箱の中心、`pitch` は −35°(`ORBIT_VIEW_PITCH_DEG`)、`distance` は `site-fit.ts` の `fitView` と同じ外接球の式 |
| 入るときの視点 | `orbitKeeping(cam, center)`: `t = max(0.5, (center − 位置)・視線)` で `orbitThrough(cam, t)`(視点を変えない)。`cam.pitch > 0` なら `orbitThrough(cam, t, ORBIT_FREE_PITCH_MAX)`(機能設計 §11.4) |

注視点と距離を状態に持つのは、回すたびに位置から注視点を求め直すと丸めが溜まり、距離の上限と下限を 1 つの値の挟みで守れるためである。BE の `CloudCamera` に注視点を足す形は、一人称の操作の全関数が注視点を運ぶことになるので採らない。

#### 12.4.2. `CloudNavigator`

- 状態は `{kind: 'firstPerson', cam}` か `{kind: 'orbit', orbit}` のどちらか。`camera` は今描いている `CloudCamera` を返す(オービットなら `orbitToCamera` の結果)。依存の `changed(cam, byUser)` も同じ `CloudCamera` を渡すので、LOD・遠平面・クロップの取っ手は表示の種類を知らない。
- `setFirstPerson(cam, animate)`・`setOrbit(orbit, animate)`: 状態を置き換える。`animate` が真なら、今の `CloudCamera` から行き先の `CloudCamera` へ 500 ms で動かす。状態の種類は動きの始めに替える(動きの間の入力は行き先の種類で受ける)。
- 動き: `onBeforeRender` で `interpolateCamera(a, b, t)` を当てる。`t` は `set*` を呼んだ時刻からの経過 ÷ 500 ms。位置は線形、方位は短い側へ、仰角は線形で、`t` に smoothstep を掛ける。印と世代で古いフレームを捨てる(慣性と同じ)。`down`・`wheel`・`set*`・`clear`・受けた移動のキーを受けたら、動きを捨てて行き先の状態を置いてから処理する(動きの間の `set*(…, true)` は、前の行き先から新しい行き先へ動かす)。動きのフレームの `changed` は `byUser` を偽にする。
- ドラッグ: `dragKind(button, mods, kind)` が `orbit` なら回す、`pan` なら状態の種類に応じて一人称の平行移動かオービットの平行移動にする。オービットは慣性を持たない。
- クロップの取っ手の先取り(§10.4)は、左ボタンで修飾キーが無い押下(`look` か `orbit`)で行う。
- キー: オービットの間は `keyAccepted` が偽なので移動のキーを受けない。クロップのドラッグ中の Escape(§10.4)は表示の種類によらず受ける。

### 12.5. 階の切り取りの精度(2026-11-07 に廃止)

階の切り取りは 2026-11-07 に廃止した(機能設計 §11.5)。それまでは、ノードごとにノード基準の座標 `l` から「サイト座標の高さ − 天井の高さ」を求める係数 `P = (a, b, c, d)`(`S` の 3 行目と、ノードの最小の角の高さと天井の高さの差)を倍精度で求めて `uCeilingPlane` として渡し、頂点シェーダが `uCeiling` が真で `dot(P.xyz, l) + P.w > 0` の点を描かなかった(`ceiling.ts` の `nodeCeilingPlane`、`CloudView.setCeiling`)。

この「ノードごとの係数で 1 つの距離を求めて閾値で捨てる」作りは、クロップの奥行きのモードのスラブ(共有の `uDepth`・`uDepthRange` とノードごとの `uDepthPlane`。§10.15.4)に置き換えた。係数がノードの角からの差だけを持ち、サイト座標の大きさが現れないので 32 ビットへ丸めても桁を落とさない考え方は同じ。上と下を切る表示はクロップのフロアのモード(§10.15.3 の `viewBox`)が、クロップの箱と同じ `uCrop`・`uCropMatrix`(§10.5)で行う。

### 12.6. LOD(2026-11-07 に階の切り取りの分を廃止)

2026-11-07 まで `LodSelector.select` は任意の引数で天井の高さを受け、天井より上だけのノード(データセット座標の箱の 8 頂点を `S` の 3 行目で移した最も低い点が天井の高さより上のノード。`ceiling.ts` の `nodeLowestZ`)を選ばず、子も候補に入れなかった。この引数は除いた。フロアのモードの LOD の絞り込みはクロップの箱の判定(§10.6)で行い、奥行きのモードは LOD に当てない(§10.15.4)。

### 12.7. 流れと状態

#### 12.7.1. `DollhouseService`

- signal: `mode`(`ViewMode`)、`camera`(`{value: 'firstPerson' | 'orbit', byUser}`。その変化が利用者の切り替えかを添える)、`floors`(`FloorView[]` か null。クロップのフロアのモードが読む。§10.15.3)、`floorsState`(`none`・`loading`・`ready`・`failed`)。`isDollhouse` は `mode` がドールハウス、`isOrbit` は `camera` がオービット。`canToggle` はサイトを開いていてサイトの箱があるとき真。階の切り取りの `cut`・`ceiling`・`effectiveCeiling` は 2026-11-07 に除いた。
- サイトの切り替え(`follow(key)`): 選択中のインスタンスの ID とサイトの ID の組が変わった時だけ、写しの `dollhouses` からその組の状態を引いて置く(無ければ `{mode: 'normal'}`)。閉じた(null)ときも `{mode: 'normal'}` に戻す。`camera` の `byUser` は偽にする。`app.config.ts` の effect が組の変化を渡す(クロップと同じ)。
- 階の読み込み(`handleChanged(handle)`): `SiteService.openHandle` が変わった時に呼ぶ。`floors` を null に戻し、番号があれば `floorsState` を `loading` にして `site:model` を 1 回呼び、結果が届いた時に番号が変わっていれば捨てる。null(閉じた・開く途中)なら呼ばず `floorsState` を `none` にする。`site:open` の応答の前は番号が無いので、組の変化と番号の変化を別の口にする。
- 表示の切り替え(`setMode`)・オービットの入切(`setCamera`。`byUser` を真): 値を替えて保存する。同じ値なら何もしない。
- 階の切り取りの入切(`setCut`)・階の選択・スライダー・既定の当て直しは 2026-11-07 に除いた(クロップのフロアのモードの `setFloor`・`previewFloorHeight`・`commitFloorHeight` と `floorHeight` の既定。§10.15.3)。
- 保存の行: `{mode, ...(camera が orbit なら {camera: 'orbit'})}`。読んだ行の `cut`・`ceiling` は捨てる(§12.2.2)。

#### 12.7.2. `SiteViewController`

- `setCamera(kind, animate)`(以前の `setViewMode`): オービットへは、一人称の視点 `cam` から `orbitKeeping(cam, center)` を `setOrbit(…, false)`(視点は動かないので動きは使わない。`center` は `pickAt(画面の中央)` の点、無ければ `showBox` の中心)。一人称へは `orbitToCamera(今のオービット)` を `setFirstPerson(…, false)`。視点を覚えない(2026-11-05 に改めた。`animate` は呼び手との契約のため残す)。ナビゲータがまだ視点を持たない(最初のデータセットの前)ときは種類だけを覚え、最初の視点を決めるときにその種類の視点を置く。`cameraKind` で今の種類を返す。
- `setDollhouse(on)`: `CloudView.setDollhouse` で共有の uniform を替え、描き直しを頼む。視点と LOD の選択は変えない。
- `setCeiling(height)`: 2026-11-07 に除いた(§12.5)。奥行きのモードの口は `setDepthCrop`(§10.15.4)、フロアのモードはクロップの箱の口 `setCrop`。
- 全体を表示と当て直し: オービットの間は `orbitView` を今の方位で置く(初期の視点は方位 `FIT_YAW_DEG`)。`#userMoved` の扱いは §5.6 のまま(切り替えの動きは利用者の操作に数えない)。
- 計測(体積)の始めと終わり: 始める前のナビゲータの状態とカメラの種類を控え、終えたときに種類が同じならその状態へ戻す(以前の表示の種類の控えをカメラの種類へ読み替える)。
- `setDatasets`(サイトの切り替え)で覚えた視点を捨てる。
- 見せる範囲: `ceiling.ts` の `showBox(siteBox, cropBox)`(2026-11-07 に高さの引数を除いた)。クロップの箱(`CropService.viewBox`。奥行きのモードでは null)の 8 頂点を囲む軸に沿った箱とサイトの箱の共通部分を取り、箱が無いか空ならサイトの箱を返す。
- 描く前(`beforeRender`): 画素比と一緒に描く面の高さ(CSS px)を `CloudView.syncViewport` で材質へ写す(減衰の式が使う。§12.13)。
- `Viewport` の effect が `DollhouseService` の `camera`・`isDollhouse` を `setCamera`・`setDollhouse` へ渡す(`effectiveCeiling` を `setCeiling` へ渡す effect は 2026-11-07 に除いた)。利用者の切り替えは `animate` を真、サイトの切り替えで届いた種類は偽で渡す(`setDatasets` の後なので、視点を決める前の種類として覚えられる)。
- パノラマの表示へ入ると(§21)、`PanoViewController` が `setCamera('firstPerson', false)` を呼び、`Viewport` の effect がサービスの `camera` も一人称へ戻す。

#### 12.7.3. 右パネルと状態行

- (2026-11-07 に廃止)右パネルの断面の区画の「階の切り取り」(スイッチ・階の選択欄・高さのスライダー)と状態行の「{height} m より上を除く」(辞書の `view` の `floorCut`)は、断面の区画とともに除いた。階の選択欄の並び `floorOptions(floors)` はクロップのフロアのモードの選択欄(§10.15.5)が使う。以下の 3 項目は 2026-11-07 より前の形。
- 階の選択欄の並びは `ceiling.ts` の `floorOptions(floors)`(建物の順、その中で床の高い順。建物が 1 つなら建物名を付けない)。今の値に合う項目は `matchFloor(ceiling, floors)`(1 cm 未満の差)で選び、無ければ「任意の高さ」を出す。
- スライダーの範囲はサイトの箱の z、刻み 0.1 m、右の端の値を null(切らない)へ対応させる(`sliderToCeiling`・`ceilingToSlider`)。範囲の外の高さは端に置く。スライダーの値は段の番号 0〜N(`sliderSteps`。N = ⌈(上面 − 下面) ÷ 0.1⌉、1 以上)で持ち、段 i は 下面 + 0.1 × i m、N 段目が「切らない」とする(下面が刻みに載らない箱でも右の端を必ず作るため)。
- 階の選択欄とスライダーは `cut` が偽の間は押せない。
- 状態行は `isDollhouse`・`isOrbit` から添え書き(「ドールハウス」「オービット」)を作る(2026-11-07 までは `effectiveCeiling` から「12.3 m より上を除く」も作った)。
- (2026-11-07 に改めた)ドールハウスは帯に置かず、表示設定のパネル(`display-panel.ts`)の「エッジの強調」の上のチェックボックス `view-dollhouse-toggle`(名前 `view.dollhouseDisplay`)で入切する。`DisplayPanel` の入力 `dollhouse: DollhouseRow | null`(`{ on, disabled }`。null なら行を出さない)と出力 `dollhouseChange: boolean` を `DisplayPopover` が通し、プライマリは `Viewport.dollhouseRow`(`on: isDollhouse()`、`disabled: !canToggle() || viewLock() !== 'none'`)を渡して `setMode($event ? 'dollhouse' : 'normal')` を呼ぶ。オービット・平行投影は帯の「視点の操作」のパネルの選択肢(center-layout 詳細設計 §58.17)、クロップは帯のクロップの塊(§10.15.5。2026-11-07)。次の記述は 2026-11-07 より前の形。
- (2026-11-07 より前)中央パネルの点群の表示の道具の組(`viewport.ts`): `@if (panoView.kind() === 'cloud')` の中に `<div class="modes cloud-tools" data-testid="view-cloud-tools" role="group">`(aria-label は `view.cloudToolsLabel`)を置き、`button.btn.icon-toggle` を `view-dollhouse-toggle`・`view-orbit`・`view-projection`(projection 詳細設計 §53.10)・`view-crop` の順に並べる。中身はどれもインライン SVG、`title` と `aria-label` は同じ名前(`view.dollhouse`・`view.orbit`・`view.projectionTitle`・`settings.crop`)。組の 2 つ目からは `margin-left: -1px` で境目を重ね、中のボタンの角を丸めない(向きのボタンの組と同じ)。ドールハウスは `[class.on]`・`aria-pressed` が `isDollhouse()`、押すと `setMode(isDollhouse() ? 'normal' : 'dollhouse')`、`disabled` は `!canToggle()`。オービットは `[class.on]`・`aria-pressed` が `isOrbit() || crop.active() || ortho()`、`disabled` は `!canToggle() || ortho() || crop.active()`(2026-11-06。以前は `view-mode-normal`・`view-mode-dollhouse` の 2 つの文字のボタンで、パノラマの表示の間は `disabled` にしていた。テスト ID の `-toggle` は状態行の添え書き `view-dollhouse` と分けるため)。

保存の書き込みの順と写しの巻き戻しは §10.8 と同じ。

### 12.8. 定数

置き場は `orbit-camera.ts`・`ceiling.ts`(保存の件数は `shared/site-rows.ts`、階の件数と名前の長さは `main/site-model.ts`)。値は実物レビューで決め直す。

| 定数 | 値 |
|---|---|
| ドールハウスの閾値(内積) | 0.1(IVION は 0。§12.12) |
| 法線の量子化 | `Int8Array` の × 127(GPU では正規化して −1〜1) |
| 減衰の大きさ | 0.01〜1、0.01 刻み、既定 0.7。点の幅 = 値 ÷ 23 m(§12.13) |
| 減衰の px の範囲 | 2〜50 px(CSS px × 画素比) |
| 背景色の既定・プリセット | `#000000`・`#202020`・`#808080`・`#ffffff`(§12.14) |
| オービットの視点の仰角 | −35° |
| 切り替えの動き | 500 ms、smoothstep |
| 回す量 | 画面の幅で 360° |
| 仰角の範囲 | −89.9°〜0° |
| ホイール | 0.9 ^ (−deltaY ÷ 100) |
| 距離 | 0.5 m〜オービットの視点の距離 × 5 |
| 階の高さ | 床 + 2.5 m(上端が低ければ上端) |
| スライダーの刻み | 0.1 m(2026-11-07 に階の切り取りのスライダーを除いた。クロップのフロアの高さのスライダーも同じ刻み。§10.15.1) |
| 階との一致 | 1 cm 未満(2026-11-07 から `pickCropFloor` が使う。§10.15.2) |
| 保存の行 | 500 |
| 階の件数・名前 | 1,000 件・200 字 |

### 12.9. 単体試験の分け方

| 対象 | 試し方 |
|---|---|
| `orbit-camera.ts`・`ceiling.ts`・`main/site-model.ts`・`shared/dollhouse.ts`・`shared/site-rows.ts` | 純関数の入出力(`shared/dollhouse.ts` は 2026-11-07 から前の版の `cut`・`ceiling` を捨てて読むこと。精度は §12.5 の廃止に伴い奥行きの係数の §10.15.2 へ移した) |
| `node-decode.ts` | 八面体の符号化の復号(本物の kke の 2 バイトの例を含む)、`normal_oct16` を持つノードと持たないノード、`normals` の偽、マスク |
| `dollhouse-cull.ts`・`point-size.ts` | 裏側の判定の境界と法線の無い点、ノードの変換、減衰の px の式と挟み |
| `pick-hidden.ts`・`pick.ts`(描かない点を拾わない) | 純関数の入出力: 上から見た屋根(法線 +z)と壁(法線が視線に直交)、平行投影の視線の向き、法線の無い点・ノード、ドールハウスの切、範囲の奥行き(透視だけ)。`pickCloudPoint` で屋根の点の下の床の点が拾われること |
| `cloud-material.ts` | シェーダの文字列が判定・減衰の式と同じ定数を使うこと、uniform の初期値 |
| `cloud-gesture.ts` | 表示の種類ごとの割り当て |
| `cloud-navigator.ts` | `frames`・`camera` を偽物にし、時刻を進めて切り替えの動き・動きの間の入力・オービットのドラッグとホイールを見る |
| `lod-selector.ts` | (2026-11-07 に廃止)回った `S` の木で、天井より上だけのノードとその子が選ばれないこと |
| `site-view-controller.ts` | 偽のエンジンで、覚えた視点・全体を表示・最初の視点の種類、ドールハウスの入切で視点が動かないことを見る |
| `dollhouse.service.ts` | 偽の橋で、サイトの切り替え・古い `handle` の結果の破棄・保存の失敗の知らせ・2 つの入切が互いの状態を変えないことを見る(既定の高さの当て直しと階の切り取りの入切は 2026-11-07 に除いた) |
| `site-session.ts`・`ipc.ts`・`settings-store.ts` | 偽の `fetch` と一時ディレクトリで、404・打ち切り・閉じたサイト・行の読み書きを見る |

### 12.10. 対応関係

単体試験のケースは単体試験仕様のパーツ `test-unit/dollhouse.yml` の `design_ref` から引く。

| 機能設計 § | 実装対象 |
|---|---|
| §11.3 | `viewport.ts`・`status-line.ts`・`site-view-controller.ts`(`setDollhouse`)・`cloud-material.ts`・`cloud-view.ts`・`dollhouse-cull.ts`・`dollhouse.service.ts` |
| §11.4(オービット) | `viewport.ts`・`site-view-controller.ts`(`setCamera`)・`orbit-camera.ts`(`orbitView`・`interpolateCamera`)・`cloud-navigator.ts`・`ceiling.ts`(`showBox`)・`dollhouse.service.ts` |
| §11.4 | `orbit-camera.ts`・`cloud-navigator.ts`・`cloud-gesture.ts` |
| §11.5 | (2026-11-07 に階の切り取りを廃止)`ceiling.ts`(階の高さ・並び)・`dollhouse.service.ts`(階の読み込み)・`main/site-model.ts`。置き換えのフロアのモードは crop 詳細設計 §10.15 |
| §11.6 | `node-decode.ts`・`node-decoder.worker.ts`・`site.service.ts`・`cloud-material.ts`・`cloud-view.ts`・`lod-selector.ts`・`pick-hidden.ts`・`pick.ts`(描かない点を拾わない。§12.12.3) |
| §11.7 | `cloud-material.ts`・`lod-selector.ts`・`cloud-navigator.ts`(取っ手の先取り) |
| §11.8 | `shared/dollhouse.ts`・`shared/site-rows.ts`・`shared/bridge-api.ts`・`settings-store.ts`・`ipc.ts`・`settings.service.ts`・`dollhouse.service.ts` |
| §11.9 | `dollhouse.service.ts`・`settings-store.ts`・`site-session.ts` |
| §11.10 | `node-decode.ts`(法線の属性)・`cloud-material.ts`(IVION と同じ判定)・`site-session.ts`・`main/site-model.ts`・`ipc.ts`・`preload.ts` |
| §2.5.2・§2.6(点の大きさの方式・背景色) | `point-size.ts`・`cloud-material.ts`・`cloud-view.ts`・`site-view-controller.ts`・`display-panel.ts`・`viewport.ts`・`shared/bridge-api.ts`・`settings-store.ts`・`settings.service.ts` |

### 12.11. 既知の制約

- 境界の点: シェーダの判定は 32 ビットなので、内積が閾値にちょうど載る点は、丸めで描かれたり描かれなかったりする。
- 減衰の点の幅はノードの段に依らない(IVION の attenuated と同じ)。粗い段の点の間の隙間は埋めない(段に応じて大きくする IVION の adaptive は持たない)。
- 切り替えの動き: 位置を線形に補間するので、動きの間に建物の中を通り抜けて見えることがある。
- `scs_` の座標: `site_model` の高さをサイト座標の z として扱う(点群のサイト座標と同じ系であることを前提とする)。

### 12.12. ドールハウスの判定と法線

#### 12.12.1. 法線の復号

- `NodeDecodeInput.normals` が真のとき、`attributes` の名前を小文字で比べて `normal_oct16`(1 点 2 バイト)か、`normal`・`normals`(size 12、float32 × 3 の little-endian)を探す。前者を優先する。無ければ `DecodedNode.normals` は null。
- 位置は Morton の 16 バイト、色は 8 バイトだが、法線の属性は点の順にそのまま並ぶ(機能設計 §11.10.1)。属性の先頭は、それより前の属性の `attributeBytes × points` の和。
- `decodeOct16(u, v)`: `x = u / 255 × 2 − 1`、`y = v / 255 × 2 − 1`、`z = 1 − |x| − |y|`。`z < 0` なら `(x, y) ← ((1 − |y|) × sgn(x), (1 − |x|) × sgn(y))`(sgn は 0 を正とする)。最後に長さ 1 にする。Potree の `NORMAL_OCT16` の復号(BSD-2。potree/potree の BinaryDecoderWorker の考え方)と同じ。
- 出力は `Int8Array(points × 3)`(マスクの後の点の順)で、成分 × 127 を丸めた値。float × 3 の属性で長さが 0 か有限でない成分を持つ点は (0, 0, 0)(法線なし)にする。
- worker は `normals` の配列も転送する。`site.service.ts` の表示のノードの復号だけが `normals: true` を渡す。

#### 12.12.2. 判定

- 材質(`cloud-material.ts`)の頂点シェーダは、共有の `uDollhouse` が真で、ノードの `uNormals` が真で、`normal` の長さが 0.5 以上のとき、`nv = normalize(normalMatrix × normal)`・`pv = modelViewMatrix × (position, 1)` から、`v` を透視(`projectionMatrix[3][3] != 1`)では `pv.xyz`、平行投影では視線の向き `(0, 0, −1)`(視点の座標)として `dot(nv, normalize(v)) > uBackfaceDot` の点を、クロップの外の点と同じ形で描かない(平行投影の `v` は 2026-11-06 に視線の向きへ改めた。以前は `pv.xyz` で、視点の 10 km 後ろの描画のカメラ(§53.5)の位置から求めていた)。`normalMatrix` は three が物ごとに渡す(サイトへの変換とカメラの向きの逆転置)。
- `uBackfaceDot` は `DOLLHOUSE_BACKFACE_DOT`(0.1)。IVION の Web のビューワ 12.1.6 の `camera_normal_filtering` は同じ式で閾値 0(`> 0.0`)。
- `geometry` の `normal` は `BufferAttribute(Int8Array, 3, normalized = true)`。法線の無いノードは属性を置かず `uNormals` を偽にする(属性の無い頂点の既定の値に頼らない)。
- `dollhouse-cull.ts` の `isBackfacing(n, p, eye, dot)` はシェーダと同じ式(n が 0.5 未満の長さなら偽)で、`countBackfacing(nodes, eye)` は `drawnNodes()` の各点を `transform × (min + position)` でサイトへ移し、法線を `transform` の 3 × 3 の逆転置で回して数える(試験の口の `backfacing`・`withNormals`)。数えるのは試験の口が呼んだ時だけ。

#### 12.12.3. 拾う側の判定(描かない点を拾わない)

点を拾う処理(`pick.ts` の `pickCloudPoint`。詳細設計 §13.5.3・§53.7)は、描画(頂点シェーダ)が描かない点を候補から外す。判定の式はシェーダと二重に書かず、拾う側は `pick-hidden.ts` の純関数にまとめ、閾値の定数は `dollhouse-cull.ts` の `DOLLHOUSE_BACKFACE_DOT`・`MIN_NORMAL_LENGTH` の 1 か所(シェーダは `uBackfaceDot` に同じ定数を入れ、法線の長さの 0.5 はシェーダの文字列に書く。UT-1067 が文字列と定数の一致を見る)を使う。

```ts
export interface DrawState { readonly dollhouse: boolean; readonly rangeFar: number | null; readonly volumes?: readonly HideShape[] }
export interface HideView { readonly dollhouse: boolean; readonly rangeFar: number | null; readonly volumes: readonly HideShape[]; readonly eye: Vec3 | null; readonly viewDir: Vec3 | null }
export function isPointHiddenFixed(p: Vec3, volumes: readonly HideShape[]): boolean;
export function hideViewOf(query: Pick<PickQuery, 'ray' | 'ortho'>, state: DrawState): HideView;
export function siteNormal(normals: Int8Array, index: number, rotate: readonly number[]): Vec3 | null;
export function isPointHidden(p: Vec3, n: Vec3 | null, depth: number, view: HideView): boolean;
```

| 描画で描かない条件(シェーダ・材質の外) | シェーダの式 | 拾う側 |
|---|---|---|
| ドールハウスの裏側 | `uDollhouse && uNormals && length(normal) >= 0.5 && dot(normalize(normalMatrix × normal), normalize(v)) > uBackfaceDot`(`v` は §12.12.2) | `isPointHidden` の裏側: `dollhouse` が真で `n` が null でなく、`isBackfacingDir(n, d)`(`d` は透視で `p − eye`、平行投影で `viewDir`)。`n` は `siteNormal` が `transform` の 3 × 3 の逆転置で回した法線で、Int8 の長さ ÷ 127 が `MIN_NORMAL_LENGTH` 未満なら null(シェーダの `length(normal) >= 0.5` と同じ)。`normals` の無いノード(`uNormals` が偽)は判定しない |
| スペースクリアの立体の中(§62) | `uHideCount > 0 && svHidden(uHideMatrix × position)` | `isPointHiddenFixed`: `volumes` が空でなく `hiddenByShapes(volumes, p)`(`hide-volume.ts`。シェーダと同じ順と式)。`isPointHidden` が最初に見る。視点に依らないので、断面の走査は `CloudView.hiddenAt`(同じ関数)を計測の `accept` で当てる |
| 階の切り取り(天井より上) | `uCeiling && dot(uCeilingPlane.xyz, position) + uCeilingPlane.w > 0` | 既存の `accept`(`SiteViewController.#shownAt` の `p.z <= ceiling`) |
| クロップの箱の外 | `uCrop && any(abs(uCropMatrix × position) > 1)` | 既存の `accept`(`cropContains`) |
| 範囲より奥 | `uRangeFar > 0 && projectionMatrix[3][3] != 1 && −pv.z > uRangeFar` | `isPointHidden` の範囲: 透視(`eye` が null でない)で `rangeFar` が正のとき `depth > rangeFar`(`depth` は `pickCloudPoint` の透視の `w` = `−pv.z`) |
| データセットの非表示・選ばれていないノード | 物の `visible` が偽 | 既存。`drawnNodes()` が見せているノードだけを返す |
| IVION の表示フラグ | 復号のマスク | 既存。配列に無い |
| 点の不透明度 | 描く(混ぜて描く) | 当てない(透けている点も拾う) |

- `hideViewOf`: `state` の `dollhouse`・`rangeFar`・`volumes`(省けば空)を写し、平行投影(`query.ortho` が在る)なら `eye` を null・`viewDir` を `query.ray.direction`、透視なら `eye` を `query.ray.origin`(透視の光線の起点は視点の位置。§53.6 の `pickQuery`・`#measureCamera`)・`viewDir` を null とする。
- `hidesNothing(view)`: ドールハウスが切で、範囲が効かず(透視で `rangeFar` が正でない)、`volumes` が空なら真(走査の前に判定を省く)。
- `isPointHidden(p, n, depth, view)`: 立体の中(`isPointHiddenFixed`)→ 範囲 → 裏側の順に見て、どれかに当たれば真。法線の長さ・向きの長さが 0 なら裏側にしない(`isBackfacingDir` が偽)。
- `pickCloudPoint(nodes, query, state)`: `state` は省けば `{ dollhouse: false, rangeFar: null }`(判定しない)。`hideViewOf` を 1 回求め、ドールハウスの間で `normals` を持つノードだけ逆転置を 1 回求める。候補の点(画面の半径の内側で、透視は今の最小より手前)ごとに、サイト座標 `p` を求めてから `isPointHidden` と `accept` の両方を通った点だけを最小の候補にする。判定は画面の半径の内側の点だけに当てるので、走査の手間はほぼ変わらない。
- `cloudPickable(view)`: `view.drawnNodes()` と、拾う時点の `view.dollhouse`・`view.rangeFar` と `hideShapes`(`CloudView` の getter。シェーダの `uDollhouse`・`uRangeFar`・`uHideTable` と同じ値。`hideShapes` を持たない view は空)で `pickCloudPoint` を呼ぶ。`SiteViewController`・`MeasureController` の口(`pickQuery`・`pickAt`)は変えない。
- 効く操作: `pickNearest` に `cloudPickable` を渡すすべて(計測の点・ドラッグ・候補の輪、POI の置き場所、3D モデルの置き場所とメニュー、オービットの注視点、`#poiHidden` の当たり、試験の口 `pickAt`)。計測の断面(`SectionScan`)・3D モデルの面の当てはめ(`drawnNodes` を直に読む)には当てない(視点に依らない処理のため。機能設計 §11.12)。
- 点群の立面のペイン(§58)は `uDollhouse` を描く間だけ偽にして裏側の点も描くが、ペインは点を拾わない(箱の取っ手だけを当てる)ので、拾う側の判定はプライマリビューの状態だけを見ればよい。

### 12.13. 点の大きさの方式

- 設定 `pointSizeMode` は `'fixed'`・`'attenuated'`(既定 `'attenuated'`。値が無い・範囲の外なら既定)。固定の大きさは `pointSize`(1〜5 の整数、既定 2)、減衰の大きさは `attenuatedPointSize`(0.01〜1、0.01 刻み、既定 0.7)と別に持つ。
- 出典: IVION の Web のビューワ 12.1.6 の点群の材質(`pointSizeType` の FIXED・ATTENUATED・ADAPTIVE、透視の既定は ATTENUATED・大きさ 0.7、減衰の選択欄は 0.01〜1 を 0.01 刻み)と、その元の Potree(BSD-2。potree/potree の `PointCloudMaterial.js` と `pointcloud.vs` の `attenuated_point_size`)。式の考え方を写し、コードは写さない。
- IVION の式: 材質の `size` を「大きさ ÷ 根の spacing ÷ 23」にし、シェーダで `pointSize = size × spacing × projFactor`、`projFactor = −0.5 × screenHeight ÷ (tan(fov ÷ 2) × mvPosition.z)`、`clamp(pointSize, 2, 50)`。spacing は打ち消し合うので、点の幅は「大きさ ÷ 23」m で段に依らない。
- 本機能の式(`point-size.ts` の `attenuatedPointPx` とシェーダ): `px = (大きさ ÷ 23) × 0.5 × H × P[1][1] ÷ (−mv.z)` を `[2, 50] × 画素比` に挟む。`H` は描く面の高さ(CSS px × 画素比)、`P[1][1]` は投影の行列の (1, 1) 成分(= 1 ÷ tan(fov ÷ 2))。固定は `uFixedPx × 画素比`。
- 平行投影(`projectionMatrix[3][3] == 1`。点群の平行投影と体積の計測の平面図)の減衰は、奥行きで割らず `px = (大きさ ÷ 23) × 0.5 × H × P[1][1]` を同じ範囲に挟む(`P[1][1] = 2 ÷ 見える高さ` なので 幅 ÷ 画面の 1 px の長さ になる。`point-size.ts` の `orthoAttenuatedPointPx`。IVION の平行投影の減衰と同じ。§53.11)。固定は透視と同じ。2026-11-06 まで方式によらず固定の式で描いていた。
- 共有の uniform: `uAttenuated`(真偽)・`uAttenuatedSize`(大きさ ÷ 23 の m)・`uViewportHeight`(CSS px)。`CloudView.setPointSizeMode(mode, attenuatedSize)` と `syncViewport(heightPx)` が書く。`Viewport` の effect が設定の変化で `SiteViewController.setPointSize(px, mode, attenuatedSize)` を呼ぶ。
- 右パネルのスライダーは方式に応じて範囲と値を替え、固定は「N px」、減衰は小数 2 桁で出す。変えた時点で保存する。

### 12.14. 背景色

- 設定 `background` は `#rrggbb`(小文字の 16 進 6 桁)で、既定 `#000000`。値が無い・形が合わないなら既定。`settings:update` の `background` も同じ形だけを受ける。
- `Viewport` の effect は `ThemeService.background` でなく設定の `background` を `SiteViewController.setBackground` へ渡す(テーマを替えても 3D の背景は変わらない)。パノラマの表示は同じ Scene の背景を使うので、写真の外側も同じ色になる。
- 右パネル: `input type=color`(値は設定の `background`)、プリセットのボタン 4 つ(黒 `#000000`・濃い灰 `#202020`・灰 `#808080`・白 `#ffffff`。今の色のボタンを押した見た目)、「既定に戻す」(`#000000`)。色の選択は `change` の時に保存する(`input` の間は保存しない)。
- 重ねる文字と印: 状態行・計測のラベル・POI のツールチップ・パノラマの表示の名前・凡例はパネルの色の地の札で、印は縁取りつきなので、文字の色は背景色で替えない。E2E の見本で黒・白の背景の画面を残して確かめる。

