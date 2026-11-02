<!-- detailed-design.md の分割パーツ(階名で選ぶフロアセレクタと複数の階の 2D 地図。1. ファイル構成 1.24. / 2. データ 2.23. / 4. プログラム 4.60.〜4.62. / 5. 処理フロー 5.46.)。目次: ../detailed-design.md -->

### 1.24. 階名で選ぶフロアセレクタで変えるファイル

機能設計 §2.7.1・§2.13 の、階名でまとめる選択と、同じ名の階すべての 2D 地図を受け持つ。設計の芯は「セレクタの状態は階名、使う側に渡すのは階の位置の配列」とすることで、地点の `floor`・`mapFloor`・サイト地図の鍵は階の位置のまま変えない。点群はフロアセレクタでは絞らない。

| 層 | ファイル | 役割 |
|---|---|---|
| reader | `reader/site-model.ts` | 階の `name` を階名だけにし、`building` を足す(§2.23) |
| reader | `reader/site-map.ts`・`reader-service.ts` | `SiteMapStore` の保持の数(§4.61) |
| shared | `shared/summary.ts` | `SummaryFloor.building` |
| shared | `shared/floors.ts` | 階名でまとめる判定と、選択の階を受ける判定(§4.60) |
| renderer | `services/floor.service.ts` | 選択を階名にし、`selectedFloors`・`displayFloorName`・`displayFloors` を出す(§4.60) |
| renderer | `app/view-bar.ts` | 選択肢の value と表示(§4.60) |
| renderer | `app/dataset-list.ts`・`panorama-list.ts`・`dataset-open.ts` | 薄めの判定を選択の階で行う(§4.46) |
| renderer | `map/map-model.ts`・`map/map-renderer.ts`・`map/site-map-layer.ts`・`app/map-panel.ts` | 複数の階の範囲・当たり・素材・タイルの要求(§4.62) |
| renderer | `view/view-controller.ts`・`view/cloud-hop.ts`・`app/viewport.ts` | マーカーと移動先の候補を選択の階で絞り、`refreshFloor` はマーカーだけを替える(§4.60) |
| renderer | `view/cloud-view.ts`・`cloud-material.ts`・`lod-selector.ts`・`point-pick.ts` | 点群の階の切り取りを消す(§4.60) |

### 2.23. 階名と選択の持ち方

要約の階(`SummaryFloor`):

- `name` は階名だけで、前後の空白を `String.prototype.trim` で除いた値(全角の空白も除く)。読み取りプロセスが作る時に揃えるので、レンダラの比較は完全一致でよい。`name` が文字列でない `FLOOR` の識別子への置き換えは今のまま。空文字も 1 つの名前。
- `building` は建物が 2 つ以上の bundle で、その階の建物名。ほかは null。使うのは警告の表示名(`floorLabel`)だけで、階名が同じでも警告の階を見分けられるように残す。
- 階の並びは `scs_z_min` の昇順(同じなら `site_model.json` の順)で、不変条件として `floorNames` はこの並びに頼る。

選択(`FloorService`。レンダラの状態で、プロジェクトに書かない):

| signal | 値 | 変わる時 |
|---|---|---|
| `selected` | 階名か、全階の null。階が 1 つ以下ならいつも null | 要約が替わる(既定へ戻す)・`select`・`follow` |
| `selectedFloors` | `selected` の名の階の位置の配列(昇順)か null | 要約か `selected` が替わった時だけ |
| `displayFloorName` | 表示中の階名か null(階の無い bundle) | 選択・今の地点の階の名前が替わった時 |
| `displayFloors` | `displayFloorName` の名の階の位置の配列か null | 要約か `displayFloorName` が替わった時だけ |

- 不変条件: `selected` が null でなければ、今の要約の階名のどれか。よって `selectedFloors` は null か 1 つ以上の要素を持つ。階名は空文字がありうるので、「全階か」の判定は必ず `=== null` で行う。
- `selectedFloors`・`displayFloors` は `computed` で、依存が変わらない間は同じ配列を返す。同じ名の別の建物へ移っても `displayFloorName` が変わらないので、`displayFloors` の同一性が「表示中の階名が変わった」の印になる(§5.46)。

捨てた案:

- 選択を階の位置の配列のまま持つ: 追従のたびに配列を作り直して比べることになり、セレクタの値(1 つの名前)と状態の形がずれる。
- `name` を「建物名 / 階名」のまま残して `floorName` を足す: 表示名の使い道が警告だけになるのに、`name` の方が特殊な形のまま残る。

### 4.60. 階名の判定(`shared/floors.ts`)と FloorService

`shared/floors.ts` の純関数:

| 関数 | 約束 |
|---|---|
| `floorNames(floors)` | 階名を重複なく、最初に現れた順に返す。階の並びの不変条件(§2.23)により、その名の階の `scs_z_min` の最小の昇順(同じなら階の並びで先の名)になる。`floorOptions` はこれを逆順にして出す |
| `floorsNamed(floors, name)` | その名の階の位置の配列(昇順) |
| `floorRangeOf(floors, positions)` | 位置の階の `zMin` の最小と `zMax` の最大の 1 つの範囲。positions が null か空なら null |
| `floorLabel(floor)` | 警告の表示名。`building` があれば「建物名 / 階名」、無ければ階名 |
| `initialFloor(floors, panoramas)` | 階が 2 つ以上なら `firstPanorama` の階の名前、その地点が無い・1 つ以下なら null |
| `floorOptions(floors, panoramas, pano)` | 階が 2 つ以上のときだけ、先頭に `name` が null の全階、続いて `floorNames` の順。パノラマ表示の間は、移れる地点(`isMarkerPoint`)を持つ階の名前のどれでもない名前を `disabled` にする。階が 2 つ以上で名前が 1 種類なら 2 項目 |
| `nearestOnFloor(from, panoramas, positions)` | `positions` の階の移れる地点のうち水平の距離が最小のもの(同じなら一覧の順で先)。無ければ null |
| `floorMarkerPoints(panoramas, positions)` | パノラマ表示・点群表示のマーカーに共通。移れる地点のうち、`positions` が null なら全部、そうでなければその階のもの |
| `followFloor(selected, destinationName)` | `selected` か `destinationName` が null なら `selected`、そうでなければ `destinationName` |
| `displayFloor(selected, pointFloor, floors)` | 表示中の階名。`selected` が null でなければそれ。null なら `pointFloor` の階の名前、それも無ければ先頭の階の名前、階が無ければ null |

`FloorService`:

- 既定: 要約が替わったら `initialFloor`。
- `select(name)`: `options` に無い・`disabled` の名前は無視する。`selected` を替え、パノラマ表示で名前を選び、今の地点の階が新しい `selectedFloors` に無ければ、`nearestOnFloor` の地点へ `moveTo` する。あれば(同じ名の階にいれば)移らない。全階・点群表示では移らない。
- `follow(destination)`: 引数は今までどおり地点(階の位置)で、位置を階名へ引いて `followFloor` に渡す。`moveTo` の呼び手と `ViewController` は階名を知らなくてよい。同じ名の別の建物へ移っても `selected` の値は変わらないので、signal は通知しない。

ViewBar:

- 選択肢の value は全階が `all`、階名は `FloorOption` の階名の中の位置(0 始まり)の文字列。階名は任意の文字列(`all` という階名もありうる)なので、value に階名を入れない。`data-testid` の `floor-option-<value>` も同じ値で、同じ名の階が無い bundle では階の位置と一致する。
- 表示は全階が `topBar.allFloors`、ほかは階名そのもの。`change` で value を `options` の項目へ戻して `select` を呼び、選べなかったときは今の `selected` の value へ戻す。

選択の階を受ける所(`selectedFloors` を読む):

- `ViewController`: `#cloudMarkerPoints`・パノラマ表示のマーカー(下)・矢印キーの候補・ダブルクリックの候補(`dblclickTarget`。§4.35)。依存の口は `Pick<FloorService, 'selectedFloors' | 'follow'>` にし、階名を持たない。
- `DatasetList`・`PanoramaList`: 薄めの判定(§4.46)。
- `Viewport`: `selectedFloors` の変化で `refreshFloor` を呼ぶ。

パノラマ表示のマーカー:

- `markers` の口と `markerCandidates` は階を見ないまま(距離と隠れだけ)で、`ViewController` が応答の地点を `#panoMarkers` に控え、`floorMarkerPoints` で選択の階に絞って `MarkerLayer` に渡す。先読みの対象(`prefetchTargets`)も絞った後の地点から決める。
- 読み取りプロセスで絞らないのは、選択をその都度渡す口が増え、選択を変えるたびに隠れの判定を求め直すことになるため。控えがあれば、同じ地点のまま階名を替えたときに読み取りプロセスへ問わずに出し直せる。
- `refreshFloor` はパノラマ表示のとき、控えを絞り直してマーカーと先読みを替える。控えは地点の移動で前の地点のマーカーを消すときに捨て、応答が来るまでは null で、その間の `refreshFloor` は何も出さない(前の地点の応答を出さないため)。
- 別の階へはマーカーでは移れない。移る手段はセレクタ・一覧・「全階」にしたときのマーカー(機能設計 §2.7.1)。隣の地点がすべて別の階なら、パノラマ表示のマーカーは 1 つも出ない。

点群は階で絞らない:

- 点群の描画・LOD のノードの選び方・押した点の取り方はフロアセレクタの選択を見ない。`#floorClip`・`CloudView.setClip` と `clip`・`FloorClip`・`boxMeetsClip`・`LodSelector.select` の階の範囲の引数・`PickNode.clip`・シェーダの `uZMin`・`uZMax`・`uClip` を持たない。クロップの箱の切り取り(§4.34)は別の経路で、そのまま残す。
- `refreshFloor` はどちらの表示でもマーカーを出し直して描くだけで、ノードを選び直さない(描く点が変わらないため)。
- 階名を選んでもカメラと最後のパノラマの地点は変えない。

同じ名の階が無い bundle(階ごとに名前が違う)では、`selectedFloors` がいつも 1 要素か null になり、選択肢は階ごとに 1 つ、絞り込み・移る先・追従・地図はどれもその 1 階だけで決まる。階が 1 つ以下の bundle では選択肢を出さず `selected` が null のままで、表示中の階はその階(無ければ null)。

### 4.61. 読み取りプロセスの解凍の保持の数

- `SiteMapStore` の保持の数は、`open` のときに一度だけ `siteMapCacheSize(floors)` で決める: サイト地図を持つ階を階名でまとめた最大の数と `SITE_MAP_CACHE_SIZE`(2)の多い方。まとめ方は選択肢と同じ階名(§2.23)。
- どの表示中の階名でも、その名の階の nvr は保持の数に収まるので、表示中の階どうしで追い出し合わない(追い出し合うと、タイルを求めるたびに nvr を解凍し直す)。
- 捨てた案: 表示中の階の数を `siteMapTiles` の引数で毎回受けて保持の数を変える: 読み取りプロセスに表示の状態を持ち込み、口が増えるわりに、減らせるのは小さい名前を見ている間の保持だけである。よって機能設計 §4.13 の「表示中の階の数」は、その bundle で表示しうる最大の数で満たす。
- `siteMapTiles` の口(階 1 つ・ノードの配列)は変えない。

### 4.62. 複数の階の 2D 地図(MapModel・MapRenderer・MapPanel・SiteMapLayer)

`MapModel`:

- 階は `setDisplayFloors(位置の配列か null)` で受ける。null は階の無い bundle だけで、全地点・全部の画像を出す。
- サイト地図の範囲は `setSiteMapBounds(階の位置 → 範囲)` で、サイト地図を出す階だけを持つ。`usesSiteMap(floor)` はその階を持つか。
- 階の判定は 1 つの口に寄せる: `isOnFloor`(地点の階が配列にある)・`isImageShown`(画像の階が配列にあり、その階がサイト地図を出していない)・`fanVisible`(高さの階が配列にある)・`floorBounds`(出す地点と出す画像と全部のサイト地図の範囲の和)。`screenMarkers` の `onFloor` と `hitMarker` は形を変えず、当たりは表示中の階すべての中で最も近いものになる。
- `mapSource`・`initialOccupancy`・`occupancyOnGiveUp` は 1 階ごとの判定のまま変えない。

描く値と順:

- `MapDrawState` の `siteTiles` を `floorLayers`(表示中の階の並びの順。各項目は階の位置と、サイト地図のタイルか null)に替える。`MapRenderer` は項目の順に、タイルがあれば `source-over` で、null なら `isImageShown` のその階の画像を `lighten` で描き、後の階を上にする。階の無い bundle は階が null の 1 項目で、全部の画像を描く。
- 輪郭は全部の階の画像の後に描く。`polygons` は表示中の階すべて。その後の描く順(§5.33)は変えない。

`MapPanel`:

- `displayFloors` の変化を effect で受け、モデルの配列と同一でなければ `#applyFloors` と `fit` を行う(§5.46)。`#applyFloors` は階ごとに `mapSource` で素材を決め、サイト地図の階の `treeBounds` をモデルへ渡す。
- `#siteTargets` は描き直しのたびに、サイト地図の階ごとに段(`chooseLevel`)と対象(`visibleTargets`)を決めて、まとめて `SiteMapLayer.want` に渡す。段は階ごとに決まる(`tile_size` が階で違うため)。
- 諦め(`#onGiveUp`)は、その階の占有図を求め、表示中の階なら `#applyFloors` で範囲を取り直す。ほかの階の素材は変えない。
- ボリュームの高さの範囲は `floorRangeOf(floors, displayFloors)` の 1 つの範囲を `mapVolumeFigures` に渡す(機能設計 §2.29)。

`SiteMapLayer`:

- `want` は階とノードの組の配列を受ける(空なら何も求めない)。走っている要求の階が配列に無ければ取り消し、配列にあれば残す。諦めた階は配列から除く。
- 要求は全階で同時に 1 本のまま(読み取りプロセスの地図の枠は 1 つ。§4.21)。次の要求は、前に求めた階の次の階から順に見て、足りないノードのある最初の階を選ぶ。前に求めた階が配列から外れたら配列の先頭から始める。1 階の中の順と 32 ノードの区切りは変えない。階の順に回すのは、1 つの階の読み込みが済むまで別の建物の地図が出ない状態を避けるため。
- ImageBitmap の上限 256 枚は階をまたいで共有する。1 階あたりの対象は画面の大きさとタイルの大きさで決まる数十枚なので、同じ名の階が数階の範囲では追い出し合わない。
- 鍵(階 / ノード)・失敗の控え・諦めと警告(1 階 1 回)は階ごとのまま。警告の表示名は `floorLabel`。

### 5.46. 階名を選ぶ・同じ名の階を移る流れ

1. セレクタで階名を選ぶ: `select` が `selected` を替え、`selectedFloors` と(全階からでなくても)`displayFloorName` が替わる。一覧の薄めと、パノラマ表示・点群表示のマーカーが替わる。パノラマ表示で今の地点がその名の階に無ければ、最も近い地点へ移る。点群の表示は変わらない。
2. 表示中の階名が替わると: `MapPanel` の effect が `#applyFloors` と `fit` を行い、描き直しで `want` が新しい階の要求を出す。外れた階の走っている要求は取り消す。新しい表示中の階の要求は残す。
3. 同じ名の階へ移る(別の建物を含む): `follow` しても `selected` は変わらず、全階でも `displayFloorName` は変わらないので、`displayFloors` は同じ配列のまま。範囲は取り直さず、今の地点が画面の外へ出たときだけ `ensureVisible` で中央へ動かす。
4. 範囲を全部が入る大きさに取り直すのは、要約が替わったとき、表示中の階名が変わったときと、占有図の画像が届いたとき(開いた直後に画像が順に届いて範囲が広がるため)だけ。サイト地図を諦めた階の占有図もこの経路で入る。
5. 階の 1 つのサイト地図が失敗: その階だけを占有図へ替える。同じ名のほかの階はサイト地図のまま。
