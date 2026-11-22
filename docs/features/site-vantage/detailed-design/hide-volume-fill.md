<!-- detailed-design.md のパーツ(§62.24〜 スペースクリアの塗り)。節番号(§)は通し番号。§62.1〜§62.14 は hide-volume.md、§62.15〜§62.23 は hide-volume-session.md、§62.25 は hide-volume-orientation.md。目次: ../detailed-design.md -->

### 62.24. 塗り(縞の面と塗る範囲)

機能設計 §62.14.10〜§62.14.12(塗りの見え方)・§62.3(トグル `hide-volume-fill`)・§62.8(`panels.hideVolume.fill`)・§62.9(口 `hideVolume().fill`)。移植元は mmview2 の `pc-hide-volume-scene.ts` の `createStripeFills`・`createTopFace` で、縞の色・幅・不透明度・テクスチャの描き方・側面の UV の決め方・水色の上面の材質は移植元と同じにする。違うのは、塗りを枠線の層 `HideVolumeLayer`(§62.14)の群に置くこと、隠れを自前の点群の深度と比べること、塗る範囲をアプリの設定に覚えることの 3 点。

#### 62.24.1. 責務の分割

| 置き場 | 持つもの |
|---|---|
| `src/shared/bridge-api.ts` | 型 `HideFillMode`(`'bottom' \| 'all'`)と `HIDE_FILL_MODES`・`isHideFillMode`、`HideVolumePanelSettings.fill`、既定値、`parseHideVolumePanelPatch` の受け |
| `src/main/settings-store.ts` | `readHideVolumePanel` の `fill` の読み |
| `src/renderer/view/hide-volume-fill.ts`(新規・純関数) | 縞の定数、縞の描き方 `drawHideStripes`、面の頂点と UV の配列 `hideFillFaces`、側面 `hideSideFaces`、縞の位相の原点 `hideStripeAnchor`、試験の口の数え方 `hideFillClipped`。WebGL とオブジェクトに触らない(三角形分割と向きの判定に three の `ShapeUtils` だけを使う) |
| `src/renderer/view/hide-volume-layer.ts` | 縞のテクスチャと材質の作成・面のメッシュの作り直しと使い回し・上面の垂直変形のドラッグ中の水色の上面・試験の口の値・解放 |
| `src/renderer/app/viewport.ts` | 塗る範囲を層の状態へ渡す effect、描く前の `setTopFill`、試験の口 `fill` |
| `src/renderer/app/hide-volume-panel.ts`・`hide-volume-ui.ts` | トグル `hide-volume-fill` と絵柄 `HIDE_VOLUME_ICONS.fillAll` |
| `src/shared/test-probe.ts` | `HideVolumeProbe.fill` と `parseHideVolumeProbe` の確かめ |
| `src/renderer/i18n/{ja,en}.json` | `hideVolume.command.fillAllFaces` |

- 塗りを枠線と別の層にしない: 描く対象(一覧の立体・ホバー・プレビュー)・原点・切り取りの平面・描き直しの契機・副ペインでの描き方(§62.14.7 の `pushView`)が枠線と全部同じで、層を分けると同じ状態を 2 か所で受けることになる。
- 塗る範囲をサービスの signal にしない: 書き手はトグル 1 つ、読み手は `viewport.ts` の effect と区画だけで、設定の写し(`SettingsService.settings`)がそのまま signal になる。mmview2 が専用のサービスを持つのは localStorage の読み書きを閉じ込めるためで、SiteVantage では設定の行がその役を持つ。

#### 62.24.2. 縞のテクスチャ

| 定数(`hide-volume-fill.ts`) | 値 |
|---|---|
| `HIDE_FILL_STRIPE_COLORS` | `[0xffd600, 0x000000]`(黄・黒。mmview2 `PC_HIDE_FILL_STRIPE_COLORS`) |
| `HIDE_FILL_STRIPE_WIDTH_M` | 0.1(1 本の帯の幅。現場の m) |
| `HIDE_FILL_OPACITY` | 0.3 |
| `HIDE_FILL_TEXTURE_PX` | 128(テクスチャの 1 辺の px) |
| `HIDE_FILL_PAIRS_PER_TILE` | 2(1 枚に入る黄黒の組の数) |
| `HIDE_FILL_TILE_M` | 1 枚の長さ = 幅 × √2 × 2 × 組の数(帯は x + y が一定の向きなので、x 方向の帯の長さは幅の √2 倍) |

- `drawHideStripes(ctx, size)`: 黒で塗りつぶし、x + y が帯の長さの偶数番目の区間を黄の平行四辺形で塗る(はみ出しは canvas が切る)。1 枚の x + y の範囲が 1 組の長さの倍数なので、縦横に並べても継ぎ目で色が食い違わない。移植元の `drawFillStripes` と同じ手順で、受けるのは描く口だけ(`fillStyle`・`fillRect`・`beginPath`・`moveTo`・`lineTo`・`closePath`・`fill`)なので、単体試験は偽の口で呼んだ順を見る。
- テクスチャは層が 1 つ持つ(`CanvasTexture`・`wrapS`/`wrapT` が `RepeatWrapping`・`repeat` が 1 / `HIDE_FILL_TILE_M`・`colorSpace` が `SRGBColorSpace`)。最初に塗りを作る時に作り、層の `dispose` で解放する。面のメッシュの作り直しでは解放しない。2D の文脈が取れない環境(単体試験の DOM)では何も描かない canvas のテクスチャになる。
- `colorSpace` を移植元と同じ `SRGBColorSpace` にする: SiteVantage の描画は IVION と同じく色の管理を切り(`ColorManagement.enabled` 偽)、出力を線形のまま書く(`view-engine.ts`)。描き方が同じなので、移植元と同じ指定で見える色が揃う。
- テクスチャを mmview2 のようにモジュールで 1 つにしない: 層は 3D 表示に 1 つで、層の解放と一緒に GPU の資源を返せる。単体試験で層を何度作っても、前の試験のテクスチャが残らない。

#### 62.24.3. 面の幾何(`hide-volume-fill.ts`)

`hideFillFaces(item, mode, origin)` は描く項目(§62.14.2 の `HideOutlineItem`)1 つから、底面・上面・側面ごとの三角形の頂点(原点からの相対 m の xyz)と UV の配列 `HideFillArrays`(`positions`・`uvs` の `Float32Array`。添字なし)を返す。返す形は `HideFillFaces` = `{ bottom, top, sides }`(どれも `HideFillArrays` か null)と側面の枚数 `sideCount`。面は局所の値で作り、頂点だけを `hideLocalToSite` で倍精度に写してから原点を引く(§62.25.6)。UV は局所の値から求めるので、傾けた面でも縞の幅は変わらない。

| 面 | 作る条件 | 頂点 | UV |
|---|---|---|---|
| 底面 | 頂点が 3 個以上 | 局所の多角形を `ShapeUtils.triangulateShape` で三角形に分け、局所の z = `bottom` に置く(凹形はへこみを塗らない) | 局所の x・y に、基準の点の x・y から `hideStripeAnchor(基準の点)` を引いた値を足した m |
| 上面 | 底面の条件に加えて `mode` が `'all'` で `top > bottom`(`hideOutlineHasTop`) | 底面と同じ三角形を局所の z = `top` に置く | 底面と同じ(縞が底面の真上にそろう) |
| 側面 | 上面と同じ | `hideSideFaces` の長方形(辺ごとに三角形 2 枚)を 1 つの配列にまとめる | u = 周に沿った長さ、v = 底面からの局所 Z の高さ(m) |

- 頂点が `HIDE_MAX_VERTICES` を超える分は捨てる(`hideOutlineSegments`・`packHideTable` と同じ)。自己交差・面積 0 の多角形は分割の結果に任せ、例外にしない。三角形が 0 枚なら底面と上面は null。
- `hideStripeAnchor(p)` は点の X・Y をそれぞれ `HIDE_FILL_TILE_M` の倍数へ切り下げた点。底面と上面の UV は倍精度で `(基準の点 − anchor) + 局所の値` を求めてから単精度に入れる。縞の位相は立体の姿勢と形だけで決まるので、群の原点が変わっても縞は動かない。回していない立体ではサイトの X・Y を `HIDE_FILL_TILE_M` で割った余りと同じ位相になり、隣り合う立体の縞も同じ格子に乗る。サイト座標をそのまま UV にしない理由は §62.14.2 の原点と同じ(単精度の桁落ち)。
- `hideSideFaces(vertices, bottom, top)` → `{ positions, uvs, count }`(xyz は局所の値。`hideFillFaces` が写して原点を引く):
  - 閉じた多角形の辺 i → i + 1 ごとに縦の長方形を立てる。辺の始点の u は前の辺の長さの和、終点は始点に辺の長さを足した値。最後の辺の終点は周の長さになり、最初の頂点の縦の辺だけで縞が食い違う(機能設計 §62.14.12 の継ぎ目)。
  - 局所 Z の正の側から見て時計回り(`ShapeUtils.isClockWise`)なら u の符号を反転する。外から見て u がいつも右へ増え、頂点の巡る向きによらず縞が同じ向きに傾く。
  - 長さ 0 の辺は面を作らず u も進めない。`count` は面を立てた辺の数で、検証を通った立体(§62.2)では頂点の数と同じ。凹形はへこみの辺にも面が立つ。
- 縞の角度: テクスチャの帯は u + v が一定の向きで、u・v とも m に同じ `repeat` を当てるので、どの面の上でも 45 度・底面と同じ幅になる。側面の縞を底面と同じ局所の X・Y に貼らない理由は機能設計 §62.14.12。

#### 62.24.4. 材質・描く順・深度

- 材質は層に 1 つの `MeshBasicMaterial` を全ての面で共有する: 色は白・`map` は縞のテクスチャ・`opacity` は `HIDE_FILL_OPACITY`・`transparent` 真・`side` は `DoubleSide`・`depthTest` 真(`LessEqualDepth`)・`depthWrite` 偽・`clippingPlanes` は枠線の材質と同じ配列(§62.14.5)。面ごとに違うのは geometry だけなので、色・不透明度・縞の幅・隠れが面で食い違わない。光を使わないので geometry に法線を持たせない。
- 描く順: 全ての面のメッシュの `renderOrder` を `HIDE_FILL_RENDER_ORDER`(`hide-volume-layer.ts`。`FRAME_RENDER_ORDER` − 1)にする。three の透過の列は群の順 → `renderOrder` → 奥行きで並ぶので、塗りは透過の 3D モデル(0 の段)・メッシュ(`MESH_RENDER_ORDER`)の後、枠線とバウンディングボックス・選択の枠(`FRAME_RENDER_ORDER`)の前に描かれる。線の上に塗りの色が乗らない。
- 深度を比べて書かない: 点群(エッジの強調の段が書く深度)・3D モデル・パノラマの深度の球の手前だけ塗り、奥は描かない。書かないので、面同士は隠し合わず重なった枚数ぶん濃く見え、枠線の奥の段(`GreaterDepth`。§62.14.4)の判定も変えない。除去で描かない点は深度を書かないので塗りを隠さない(§62.5)。
- 床と同じ高さの底面: 材質に `polygonOffset` を付けて深度を手前へずらす(§62.24.12)。深度の判定は切らず、底面の高さ(保存値)も変えない。
- ピックに掛けない: メッシュの `raycast` を空にし、`frustumCulled` を偽にする(§62.14.6 の線と同じ)。

#### 62.24.5. `HideVolumeLayer` への組み込み

- 状態: `HideVolumeLayerState` に `fill?: HideFillMode` を足す(無ければ `'bottom'`)。`hideOutlineItems` はこれを見ない。塗る対象は `hideOutlineItems` の項目全部(形状の表示が入っている立体・ホバーの立体・プレビュー。直している立体の保存した形は項目に入らないので塗られない)で、除去の入切とホバーでは塗りを変えない。
- 置き場: 層の `group` の下に子の群(名前 `HIDE_FILL_GROUP_NAME` = `sv-hide-volume-fill`)を置き、塗りのメッシュはそこへ足す。枠線の作り直し(`update` の中の解放)は子の群に触らない。
- 使い回し: 項目ごとに鍵 `[基準の点, 向き, vertices, bottom, top, mode, origin, preview]` を作り、前の `update` と同じ鍵の項目はメッシュをそのまま使う。鍵が無くなった項目のメッシュは geometry を解放して外す(材質とテクスチャは残す)。ホバー・除去の入切の変化は鍵を変えないので面を作り直さない。原点が変わると全部の鍵が変わり、全部作り直す。
- 1 項目のメッシュは底面・上面・側面の最大 3 つ(`hideFillFaces` が null の面は作らない)。側面を辺ごとのメッシュにしないのは、64 頂点の立体を多く塗ると描画の呼び出しが数千に増えるため。3 面を 1 つの geometry にしないのは、プレビューの上面だけを差し替える(§62.24.6)ため。
- `update` の早い戻り(§62.14.6 の鍵が同じなら何もしない)の鍵に `mode` を足す。塗る範囲を替えると次の描画で描き直す(セッション中・ドラッグ中も)。
- 群の `visible` は今どおり項目があるかで決める。項目が 0 個なら塗りのメッシュも持たない。
- `dispose` は塗りのメッシュの geometry・共有の材質・テクスチャを解放する。

#### 62.24.6. 上面の垂直変形のドラッグ中の上面

- 水色の上面(機能設計 §62.14.10)は塗りの子の群に置く 1 つのメッシュ `#plainTop` で描く。材質は層に 1 つの `MeshBasicMaterial`(色 `HIDE_OUTLINE_COLOR`・不透明度 `HIDE_TOP_FACE_OPACITY` 0.3・`transparent` 真・`DoubleSide`・`depthTest` 真(`LessEqualDepth`)・`depthWrite` 偽・縞なし・縞と同じ `polygonOffset`(§62.24.12)・`clippingPlanes` は枠線と同じ配列)で、`renderOrder` は `HIDE_FILL_RENDER_ORDER`。mmview2 の `createTopFace` と同じく点群・3D モデル・パノラマに隠れる。
- geometry はプレビューの項目の底面の三角形を局所の上面の高さに置いて写したもの(`hideFillFaces` の上面と同じ位置)で、プレビューの鍵が変わったときだけ作り直す。プレビューが無ければ持たない。
- 口 `setTopFill(on)`: 上面の垂直変形のドラッグ中かを受け、`#plainTop` の `visible` を `on`、プレビューの縞の上面の `visible` を `!on` にする(全面のときに縞の上面の代わりに描く)。geometry は作り直さない。値は試験の口(§62.24.9)にも使う。
- `viewport.ts` は描く前の同期(§62.14.7)で `setTopFill(input.topFill)` を呼ぶ。ドラッグの状態 `HideSessionInput.topFill` は signal でなく持ち手のフィールドなので、effect でなく描く直前に読む。
- 水色の上面をハンドルの層に置かない: ハンドルの層は深度を比べずいつも手前に描くので、点群に隠れる見え方(機能設計 §62.14.10)にならない。塗りの層は同じ隠れ方・切り取り・描く順をすでに持つ。

#### 62.24.7. 設定 `panels.hideVolume.fill`

- `HideVolumePanelSettings.fill: HideFillMode`。既定 `DEFAULT_SETTINGS.panels.hideVolume.fill` は `'bottom'`。
- `parseHideVolumePanelPatch`: 知るキーに `fill` を足す。`fill` があって `isHideFillMode` でなければ null(変更の全体を拒む。§62.21.1 の他のキーと同じ)。
- `readHideVolumePanel`: `fill` が `'all'` か `'bottom'` ならその値、無い・ほかの値は `'bottom'`(読み直しで既定へ落とし、書き戻さない)。
- `settings-store.ts` の当てと `settings.service.ts` の重ね(`mergeSettings`)は `panels.hideVolume` を浅く重ねる今の形のままで `fill` も通る。
- 書く時機はトグルを押した時だけ(effect では書かない。押していない利用者に既定値を書かない)。ファイルへ書けなかったときも main の写しは当てた値を返す(`saved` 偽)ので、画面の塗る範囲はそのまま効く。

#### 62.24.8. 右パネルのトグル(`hide-volume-panel.ts`)

- 並び: 「選択した形状を非表示」(`hide-volume-hide-outline-selected`)の後に `group-gap` を置き、ボタン `hide-volume-fill`(class `cmd-btn cmd-fill`)1 つのグループにする。まとめての削除・追加のグループはその後で、削除を出さないときは追加の左に来る。
- 部品の `fillAll`(`computed`。`settings().panels.hideVolume.fill === 'all'`)で、全面のとき class `fill-all-active` を付け、`aria-pressed` に `fillAll()` を出す。`.cmd-btn.fill-all-active` は並べ替えの `title-sort-active` と同じ規則(文字色と枠線をアクセント色)を部品の `styles` に足す。
- `aria-label` とツールチップ(`svTooltip`。`title` 属性は付けない。§62.10)は `hideVolume.command.fillAllFaces`(オンとオフで変えない)。`aria-disabled` は付けない(いつも押せる)。
- 押下 `toggleFill()`: `settings.patch({ panels: { hideVolume: { fill: fillAll() ? 'bottom' : 'all' } } })` を呼ぶだけで、チェック・並べ替え・絞り込み・入切・セッションに触れない。
- 絵柄 `HIDE_VOLUME_ICONS.fillAll`: mmview2 の `PC_HIDE_FILL_ALL_ICON`(`pc-hide-volume-icons.ts`。立方体の線画の手前の面に斜線)の 3 本の path の d をそのまま写す(24 × 24 の座標が同じ)。

#### 62.24.9. 試験の口 `hideVolume().fill`

- `HideVolumeProbe.fill` = `HideFillProbe`(`shared/test-probe.ts`): `mode`(`HideFillMode`)と `faces` の列。`faces` は描く順の項目ごとに `{ id, preview, bottom, top, sides }`: `bottom` は底面の枚数(0 か 1)、`top` は `'none' \| 'stripe' \| 'plain'`(`'plain'` は高さのドラッグ中の水色の面)、`sides` は側面の枚数(`sideCount`)。
- プレビューの `top`: `setTopFill` の値が真なら塗る範囲によらず `'plain'`(水色の上面を描くので)、偽なら縞の上面があれば `'stripe'`、無ければ `'none'`。プレビューでない項目は `'stripe'` か `'none'`。
- 描かない立体を数えない: `hideFillClipped(item, planes)` がプライマリの切り取りの平面(`setView` の値)のどれか 1 枚の残さない側に、項目の底面と上面の頂点(写したサイト座標)が全部入るときに真で、その項目を `faces` から除く。平面ごとに見るだけなので、角の外にかかる立体のように平面の交わりの外にあってどの 1 枚の外にも収まらない場合は数えたままになる(試験で使う切り取りは箱か奥行きの片側で、この差は出ない)。
- 口は層の `probeFill()` で、`viewport.ts` の `#probeHideVolume` が `fill` に入れる。`parseHideVolumeProbe` は `fill` の形・`mode` と `top` の名前・数の型を確かめ、合わなければ全体を null にする。縞の色そのものは口に出さず、E2E が描いた画素で見る(機能設計 §62.9)。

#### 62.24.10. 境界と既知の制約

- 頂点が 3 個未満の項目は塗らない(`faces` には `bottom` 0 で載る)。`top > bottom` でなければ上面と側面を作らない。
- 側面の継ぎ目は最初の頂点の縦の辺の 1 か所だけに残る(周の長さが縞の 1 組の長さの倍数でない限り)。
- パノラマの表示でもパノラマの深度と比べて塗る。副ペインは枠線と同じ群を描くので、ペインのクロップの外は塗らない(§62.14.7)。
- 塗るのは形状の表示を入れた立体とホバー・プレビューだけで、三角形は入れた数に比例する(64 頂点の立体 64 個を全面で塗っても数千枚)。カメラの移動では作り直さない。

#### 62.24.11. 対応関係と単体試験の帯

| 機能設計 | 詳細設計 | 単体試験 |
|---|---|---|
| §62.14.11 | §62.24.2・§62.24.3・§62.24.4・§62.24.5 | UT-7250〜UT-7265 |
| §62.14.12 | §62.24.3・§62.24.5 | UT-7254〜UT-7259・UT-7262〜UT-7265 |
| §62.14.10 | §62.24.6 | UT-7266〜UT-7267 |
| §62.8 | §62.24.7 | UT-7268〜UT-7271 |
| §62.3 | §62.24.8 | UT-7272〜UT-7275 |
| §62.9 | §62.24.9 | UT-7276〜UT-7279 |
| §62.14.3・§62.14.11 | §62.24.12 | UT-8971〜UT-8972 |

単体試験は UT-7250〜UT-7279 の帯に置く(置き場のファイルは単体試験仕様で決める)。

| 帯 | 対象 | 試し方 |
|---|---|---|
| UT-7250〜UT-7253 | 縞の定数・`drawHideStripes` の手順・`hideStripeAnchor` | 偽の描く口、値を直接渡す |
| UT-7254〜UT-7259 | `hideFillFaces`・`hideSideFaces`(底面のみ / 全面の面、凹形の三角形分割、上面の高さと UV、u の累積と継ぎ目、時計回りの反転、v、長さ 0 の辺、3 点未満・高さ 0、頂点の上限) | 純関数の値と境界 |
| UT-7260〜UT-7265 | `HideVolumeLayer` の塗り(材質の設定と共有、描く順、子の群、使い回しと解放、塗る範囲の切り替え、`dispose`) | WebGL なしの Scene の上の実物の層 |
| UT-7266〜UT-7267 | `setTopFill`(縞の上面の差し替え、底面のみのときの口の `'plain'`)と `viewport.ts` の描く前の同期 | 実物の層と原文 |
| UT-7268〜UT-7271 | `isHideFillMode`・`parseHideVolumePanelPatch` の `fill`・`readHideVolumePanel` の落とし方・既定値・重ね | 値を直接渡す |
| UT-7272〜UT-7275 | トグルの並び・`aria-pressed`・アクセントの class・押下の patch・絵柄・辞書の ja / en | 部品の原文と辞書の照合、偽の設定 |
| UT-7276〜UT-7279 | `probeFill` の `faces`(切り取りで除く・プレビューの `top`)、`parseHideVolumeProbe` の `fill` | 実物の層、値を直接渡す |
| UT-8971〜UT-8972 | 深度のずらし(縞の面・水色の上面の `polygonOffset`、枠線の手前寄せの頂点シェーダ)。置き場は test-unit/hide-volume-11.yml | 実物の層と素の `LineMaterial` |

#### 62.24.12. 深度のずらし(縞の面・水色の上面・枠線)

機能設計 §62.14.3・§62.14.11 の「床と同じ高さでも遠く・浅い角度まで出る」を実現する。値と仕組みは mmview2 の `pc-hide-volume-scene.ts`(`FILL_DEPTH_OFFSET`・`applyLineDepthPull`。pointcloud-hide-volume 詳細設計 §4.4.5)と同じにする。

- 縞の面と水色の上面: 共有の材質に `polygonOffset` 真・`polygonOffsetFactor` `HIDE_FILL_POLYGON_OFFSET_FACTOR`・`polygonOffsetUnits` `HIDE_FILL_POLYGON_OFFSET_UNITS`(どちらも −3。`hide-volume-layer.ts`)を足す。ずれは面の深度の傾き(浅い角度ほど大きい)に比例するので、同一平面の床の点・パノラマの深度に浅い角度でも勝ち、カメラを向いた面(壁・家具)の裏は units の分しかずれず透けない。
- 枠線の実線・点線: 両方の `LineMaterial` に `applyHideLineDepthPull` を掛ける。頂点シェーダ(`vertexShader`)の、線の幅を足した `gl_Position` を決めた後の `vec4 mvPosition = …` の行(`HIDE_LINE_PULL_ANCHOR`)の後に、視点の空間の位置 `mvPosition` を視点へ向けて `HIDE_OUTLINE_DEPTH_PULL`(0.01 = 距離の 1%)だけ寄せた点を投影し、その深度で `gl_Position.z` だけを置き換える文を差し込む。割合は uniform `svHideDepthPull` で渡す。xy と w は変えないので画面上の位置・太さ・破線は変わらない。実線と点線に同じ値を入れるので比較の排他(§62.14.4)は保つ。`vertexShader` を直に書き換えるので `customProgramCacheKey` は要らない。
- 理由: SiteVantage の点群は点の中心の深さで画面を向いた四角(`gl_PointSize`)を描き、エッジの強調の段がその深度を書く(`cloud-edl.ts`)ので、点が密な所では深度の面が床より手前に来る。パノラマの表示の深度の球(`pano-depth-sphere.ts`)は奥行きの画像(NearestFilter)の距離 + `PANO_MODEL_OCCLUDE_BIAS_M` を書くので、浅い角度では 1 画素の中の距離の変化が余裕を食う。どちらも IVION と同じ仕組みで、床と同じ高さの縞と辺が点群・パノラマに負けて欠ける。
- 試験の値: 偽 IVION の部屋の床(SwiftShader)で、床にじかに置いた底面の縞と底辺の水色が、0.1 m 浮かせたときの 8 割以上出ることと、5 cm 下の縞が隠れたままであることを E2E で見る。距離ごとの割合(mmview2 の実機の測定)は偽の部屋の大きさでは再現しない。
- 縞の `polygonOffset`(角度で変わる)と線の手前寄せ(距離で変わる)は仕組みが違うので、縞と底辺の境目が 1 画素も食い違わないことまでは保証しない。`LineMaterial` の `polygonOffset` は採らない(線は画面を向いた帯で深度の傾きが小さく、factor がほとんど効かない。mmview2 と同じ)。
