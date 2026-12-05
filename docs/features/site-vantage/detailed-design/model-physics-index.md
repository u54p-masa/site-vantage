<!-- detailed-design.md のパーツ(§65.3〜§65.5 3D モデルの簡易物理の占有の索引 — 形・構築・キャッシュ)。節番号(§)は通し番号。§65〜§65.2・§65.6〜§65.13・§65.16〜§65.19 は model-physics.md、§65.14〜§65.15 は model-physics-ui.md、§65.20〜§65.23 は model-physics-ground.md。目次: ../detailed-design.md -->

§65 の索引の部分。全体は [detailed-design/model-physics.md](model-physics.md)。

### 65.3. データ(占有の索引)

#### 65.3.1. 座標と形

- 索引の座標 I: 原点 o = クロップの箱の中心(サイト座標)、軸はサイトの軸のまま(重力がサイトの z なので、箱の角 yaw で回さない)。代表点は o からの相対の単精度で持つ。モデルの姿勢も問い合わせの前に o を引いて I へ移す。
- 範囲: 箱の各面を `PHYSICS_INDEX_MARGIN_M` だけ外へ広げた有向の箱。粗いセルはその I での外接箱を一辺 cell の格子で切った nx × ny × nz 個(セルの数が `PHYSICS_CELLS_MAX` を超えるときは cell を倍にしていく)。
- `OccupancyIndex` は方式の札 `kind`(`points`・`bitmap`。§65.2.1 の `mode` と同じ値)を持つ判別の共用体にする。共通の項目は格子の原点(I。範囲の外接箱の最小の角)・cell・nx・ny・nz・o・箱・広げた幅・ボクセルの数 `count`・読めないノードの数。
- `points`: cell = `PHYSICS_CELL_M`。セルの番号順に並べた代表点 `positions`(3 × 点の数の `Float32Array`)と、セルごとの始まり `cellStart`(セルの数 + 1 の `Uint32Array`。セル c の点は `cellStart[c]` から `cellStart[c+1]` の手前まで)。`count` は点の数。
- `bitmap`: cell = v × ceil(`PHYSICS_CELL_M` / v)(v = 1 cm で 25 cm、3 cm で 27 cm、10 cm で 30 cm、20 cm で 40 cm)。割り算は浮動小数の誤差で整数を越えるので、ceil の前に 1e-9 を引く。1 辺のボクセルの数 m = cell / v(丸めた整数)、1 ブロックの語数 w = ceil(m³ / 32)。`cellBlock`(セルの数の `Int32Array`。セル c のブロックの番号、占有の無いセルは −1)と `bits`(ブロックの数 × w の `Uint32Array`。ブロック b はその語 b × w から)。セルの中のボクセルの番号 q = a + m × (b' + m × c')(a・b'・c' はセルの最小の角からの x・y・z のボクセルの番号。x が最も速く回る)で、ビットは語 q >>> 5 の位 q & 31。セルの番号は `points` と同じ(x が最も速く回る)。
- ボクセルの格子の原点は、どちらの方式も範囲の外接箱の最小の角。`bitmap` ではセルの一辺が v の整数倍なので、ボクセルはセルの境をまたがない(cell を倍にしても整数倍のまま)。
- 不変条件(両方式): 載るボクセルはどれも範囲の中にあり、入っているスペースクリアの立体のどれの中にも無く、その中の点の数が `occupancyMin` 以上。`points` は 1 つのボクセルに代表点が 1 つ(点の平均の位置)、`bitmap` は 1 つのボクセルにビットが 1 つ(位置はボクセルの中心)。`bitmap` の `count` は `bits` の立っているビットの数と等しく、`cellBlock` の −1 でない値はセルの番号の順に 0, 1, 2, … と並び、ビットの立たないブロックは持たない。`points` のセルの中の代表点の順は決めない(構築のタイルの切り方と読む順で替わりうる)。
- 読む側に方式を見せる口は数を返す `indexCount`(区画・統計)だけで、判定(§65.9〜§65.11)は §65.3.2 の 3 つの口しか使わない。

#### 65.3.2. 問い合わせ(`occupancy-index.ts`)

- 3 つの口 `forEachPointInBox`・`columnTop`・`rangeOutwardNormal` を両方式で実装し、読む側(contact・sweep・drop)は方式を知らない。
- 走査の共通の形: 問いの箱からセルの範囲を求めて k・j・i の順(`columnTop` は k を上から)に辿り、セルの中の列挙だけを方式で分ける。`points` はそのセルの代表点の並び、`bitmap` は `cellBlock[c]` が −1 のセルを飛ばし、ブロックの語を 0 でないものだけ読んで立っているビットの番号からボクセルの中心を求める。中心は格子の原点・セルの番号・ボクセルの番号から倍精度で出す。
- 箱の中の走査 `forEachPointInBox(index, box, visit)`: 受け手は `visit(x, y, z, h)`。h はボクセルの半幅で、`points` は 0、`bitmap` は v/2。`points` は箱(境を含む)の中の代表点を、`bitmap` は包む球の外接箱(中心 ± h√3。§65.9 の距離と同じ球で見るので、球がクリアランスの中に入るボクセルを落とさない)が問いの箱と重なる(境を含む)ボクセルの中心を渡す。中心は倍精度のまま比べ、丸めで境ちょうどが外れないよう重なる側へ 1e-9 の許しを置く(拾いすぎは手前に止まる側なので安全)。`bitmap` のセルの範囲は問いの箱を h√3 だけ広げて求める。受け手が偽を返したら止める(当たりの判定の早い打ち切り)。
- 柱の最も高い点 `columnTop(index, minX, minY, maxX, maxY, H)`: 柱の中で H より下の最も高い支持の z を返す(無ければ null)。`points` は z < H の最も高い代表点の z。`bitmap` は xy の箱が矩形と重なり球の頂(中心の z + h√3)< H のボクセルのうち最も高いものの球の頂(§65.9 の距離がボクセルを包む球で見るので、頂に底を置けば接地した位置の距離がちょうどクリアランスになり当たりにならない。床はボクセルの中のどこかにあるので沈まない)。返す値はどちらも H より小さい(§65.10 の手順 4 が H をその下へ下げて進むため)。z の上から順にセルの段を辿り、見つかった段で止める。
- 境の比べ: 代表点は単精度なので、`points` では走査の箱と柱の矩形・H の境を `Math.fround` で丸めた値と比べる(境に載る点の内外が丸めで揺れないため)。`bitmap` の中心は倍精度のまま比べる。
- 範囲の外向きの法線 `rangeOutwardNormal`: 箱(`CropBox`)と広げた幅だけから求めるので、方式によらない。

#### 65.3.3. メモリの見積り

- `points`: 1 点 12 バイトとセルの始まり 4 バイト × セルの数で、点の数は箱の中の表面積 ÷ v²(機能設計 §65.1)。10 m × 10 m × 3 m の部屋で v = 1 cm なら約 400 万点・約 48 MB。構築の途中はタイル 1 つ分の間引きの表(1 項目 36 バイト)が最も大きい。表が `PHYSICS_VOXEL_TABLE_LIMIT_BYTES` を超えたら `memory`、代表点の合計が `PHYSICS_POINTS_MAX` を超えたら `tooMany` で構築を止める。
- `bitmap`: 占有のあるセルごとに w × 4 バイトと、`cellBlock` 4 バイト × セルの数。同じ部屋で v = 1 cm なら、表面にかかる約 5,000 セル × 約 2 KB で約 10 MB。100 m × 100 m × 3 m(表面 約 25,000 m²)なら約 800 MB。構築の途中はタイルの中の占有のあるセルごとに数えの配列 m³ バイト(1 B/ボクセル。10 m のタイルで数十 MB)。タイルの数えの配列の合計が `PHYSICS_VOXEL_TABLE_LIMIT_BYTES` を超えたら `memory`、`bits` + `cellBlock` のバイト数が `PHYSICS_INDEX_MAX_BYTES`(1 GiB)を超えたら、そのタイルの終わりで `tooLarge` で止める。点の数の上限 `PHYSICS_POINTS_MAX` は当てない。

### 65.4. 索引の構築

#### 65.4.1. 実行(`index-run.ts`)

- 読み方: 表示の写し(`retained`)は使わず、共有の予算も持たない(§61.5 と同じ)。可視性で隠した点は読み取りの口のマスクで落ちる。クロップのフロア・奥行きのモードとドールハウスは読み取りに効かないので、その点は索引に入る。範囲はモードによらず矩形の箱(`CropService.settled`)から作る。
- 入力 `IndexRunInput` に方式 `mode` とタイルの一辺の目安 `tileM`(サービスが持つ値。既定 `PHYSICS_TILE_M`)を持つ。`mode` は `begin` へそのまま渡す。読み取りの流れは方式によらない。
- タイルの切り方 `physicsTiles`(純関数): 単位 u は `points` が v、`bitmap` が cell。一辺のボクセルの数 k = (u / v) × max(1, round(`tileM` / u))(整数)、タイルの一辺は k × v(`points` の v 1 cm で 10 m・3 cm で 9.99 m、`bitmap` の v 1 cm で 10 m・3 cm で 9.99 m)。範囲の I での外接箱を格子の原点からボクセルの番号で切り、タイルは各軸のボクセルの番号の半開区間 [lo, lo + k) を受け持つ。各軸のタイルの数は ceil(外接箱の幅 / v / k)(幅 / v の割り算は §65.3.1 と同じく 1e-9 を引いてから)。範囲(有向の箱)と交わらないタイル(yaw で外接箱の隅にだけかかるもの)は除き、残りに z・y・x の順(x が最も速く回る)で 0 からの通し番号を振る。
- 単位を方式で分けるのは、ボクセルとセルがタイルの境をまたがないため。`points` の代表点はボクセルの点の平均なので、ボクセルが 2 つのタイルに割れると代表点が 2 つになる(セルは最後の並べ替えでしか使わないので揃えなくてよい)。`bitmap` はセルごとの数えの配列をタイルの終わりでビットへ落とすので、セルに揃える(cell は v の整数倍なのでボクセルも揃う)。
- タイルごとの読み取り: タイルごとに `FullResReader` を作り、`NodeFilter` は `tileNodeFilter`(ノードの箱がタイルの箱をサイトへ移した軸に沿った箱と交わり(境を含む)、かつ範囲の `boxFilter`(§61.4 と同じ判定を角 yaw の箱で)を通れば割合 1)。I の軸はサイトの軸なので、タイルの箱は原点 o を足すだけで移る。一度に 1 タイルだけ読み、並列にしない(読み取りの予算と worker のメモリを増やさないため)。
- 流れ: `begin` → タイルごとに `tileBegin` → `node`(複数)→ `tileEnd` → 全部のタイルを終えたら `finish`。受け手 `sink(node)` はノードの位置・`nodeMin`・データセットの番号を `node` として送り(位置のバッファは移す)、送った時点で真を返す。
- 重なりの整理の負けの点: 入力 `IndexRunInput.overlap`(判定。無い・null なら除かない)があれば、受け手は送る前に `withoutOverlapLosers`(AI のラベル付けなどと同じ helper。§72.10.5)で負けの点を除き、残った点だけを `node` で送る。統計の読んだ点の数にも負けの点を数えない。判定は実行の初めに渡された 1 つを使い通す(鍵の `overlap` と同じ判定。§65.5.1)。
- タイルの間で、取り消しと worker の早い答え(`tileEnd` で返る失敗)を見て、どちらかがあれば次のタイルへ進まない。
- worker の早い答えは `awaitResponse` の `onAnswer` でその場で受け、読みの途中でも止める。`tileEnd` を送った後はマイクロタスクを 1 回譲ってから次のタイルを決める(早い失敗を取りこぼさないため)。
- 読めないノードは §61.5 と同じく点 0 のノードとして流す。タイルの境をまたぐノードは複数のタイルで読まれるので、読めないノードの数は (データセット, ノードの名) で重ねずに数える。統計の読んだノード・点の数は延べ。
- 「点 0 のノードとして流す」は、worker へ点 0 の `node` の通を送ること(共有の空の配列は移さない。統計の「読んだノード」には数えず「読めないノード」に数える)。
- 進み具合 `IndexRunProgress`: `stage`・`done`・`total` は今のタイルの中の値(`hierarchy` は塊の数、`points` は送った点の数とそのタイルの見積り)で、`tile: {done, total}` は終えたタイルの数とタイルの数。タイルの点の数は読む前に分からないので、全体の % はタイルの数で等分して出す(区画の式は §65.14)。`finish` の後は今までどおり `voxel` の段(`tile` を持たない)。
- 取り消し: `AbortSignal` で止める。タイルの途中は読み取りが止まり、タイルの間は次のタイルを読まない。どちらも worker へ `cancel` を送り、worker は世代の違う通をすべて捨てる。
- 結果: 成功は索引と統計(読んだノード・点・ボクセルの数・読めないノード・処理の時間)、失敗 `IndexRunFailure` は `hierarchy`(proxy の読み込みの失敗)・`invalid`・`tooMany`(`points` の点の数の上限)・`tooLarge`(`bitmap` の索引のバイト数の上限 `PHYSICS_INDEX_MAX_BYTES` = 1 GiB)・`memory`(タイル 1 つ分の途中の表か数えの配列の上限、または worker の異常終了)・`aborted`。

#### 65.4.2. worker の中(`index-build.ts`)

- `begin`(`physics-protocol.ts` の `PhysicsBegin`: 世代・方式 `mode`・o・箱・v・`occupancyMin`・データセットごとの行列・入っているスペースクリアの立体の形・途中の表の上限・代表点の上限・索引のバイト数の上限 `indexBytesLimit`)で `IndexBuildParams` を作り、`IndexBuilder` を作る。格子は §65.3.1 の cell で `indexGrid` から作る。`begin` はタイルの一辺を持たない(タイルは `tileBegin` が運ぶ)。
- `tileBegin`(`PhysicsTileBegin`: 世代・`tile: {index, lo, size}`。`lo` はタイルの最小の角のボクセルの番号の 3 つ組、`size` は一辺のボクセルの数 k)でそのタイルの溜め先を作り、`tileEnd`(`PhysicsTileEnd`: 世代)で片付ける。タイルを浮動小数の箱で運ばないのは、境の点の内外を溜め先と同じ番号の式で決め、丸めで 2 つのタイルに入ったりどちらにも入らなかったりしないため。
- 順の検証: タイルを開いていない間の `node`・`tileEnd`、開いている間の `tileBegin`・`finish` は `invalid`。
- `node`(両方式で共通): 点ごとに l → サイト(行列 S と `nodeMin` を倍精度で合わせる)→ I とし、まずタイルの外の点を捨て、次に範囲の外の点(`insideOrientedBox`。面ちょうどの点は中)と立体のどれかの中の点(`view/hide-volume.ts` の `hiddenByShapes`。§62.6 と同じ順と式)を捨て、残りを溜め先へ足す。タイルの内外はボクセルの番号 floor((I − 格子の原点) / v) を外接箱を覆う番号の範囲へ端を寄せた値で決める(面ちょうどの点は最後のタイルに入る)。溜め先が `memory` を返したら、そのタイルの以後の `node` を捨てて `tileEnd` で `memory` を返す。
- `points` の溜め先: タイルごとに `VoxelAccumulator` を、ボクセルの原点 = 格子の原点(I)、上限 `tableLimitBytes` で作って `add` する(色は 0)。`tileEnd` で `finish(塊の大きさ, occupancyMin)` の代表点を全体の並びへ足し、溜め先を手放す。足した数の合計が代表点の上限を超えたら `tooMany`。
- `bitmap` の溜め先: `cellBlock`(セルの数の `Int32Array`、−1 で埋める)を `begin` で作る。タイルごとに `BitmapAccumulator`(セルの番号 → m³ の数えの配列。セルに最初の点が来たときに確保し、合計が `tableLimitBytes` を超えるなら確保せず `memory`。数えは 255 で止める)を作る。`tileEnd` でタイルのセルを番号の昇順に辿り、数えが `occupancyMin` 以上のボクセルのビットを立てたブロックを `bits` の末尾へ足し、`cellBlock` に足した順の番号を書き、立つビットの無いセルは −1 のままにして、数えの配列を手放す。`bits` は伸ばせる `ArrayBuffer`(`maxByteLength` は索引のバイト数の上限から `cellBlock` の分を引いた値)に置き、足す分だけ `resize` で伸ばす(写し直さない)。`bits` + `cellBlock` が上限を超えるなら `tooLarge`。
- `finish`: `points` は全体の代表点をセルの番号で数え上げの並べ替え(`sortIntoCells`。一時に positions の写しがもう 1 本要る)をして `positions`・`cellStart` を作る。`bitmap` はタイルの順に振ったブロックの番号を、`cellBlock` をセルの番号の順に辿った順へ振り直し、`bits` のブロックをその場で巡回の置換で並べ替える(一時の量はブロック 1 つ分とブロックの数の印)。これで §65.3.1 の不変条件(−1 でない値がセルの番号の順に 0, 1, 2, …)が保たれ、タイルの切り方によらず 1 タイルで作った索引と等しくなる(`points` の代表点はセルの中の順だけが違いうる。§65.3.1)。
- 失敗の返し方: `tileEnd` の失敗(`memory`・`tooMany`・`tooLarge`)はその場で `PhysicsFailure` を返し、以後の通を受けない(`index-run.ts` が次のタイルへ進まないため)。`finish` の結果 `IndexFinishResult` の成功は索引の配列のバッファを移して `PhysicsDone` で返す。
- 1 つの世代の間に別の世代の `begin` が来たら前を捨てる。

### 65.5. キャッシュ(`index-cache.ts`・`physics-index-store.ts`)

#### 65.5.1. 鍵

- renderer が組む鍵 `PhysicsIndexKey`: 形式の版 `PHYSICS_INDEX_FORMAT`(4)・方式 `mode`・箱(中心・3 辺・yaw)・v・`occupancyMin`・`PHYSICS_INDEX_MARGIN_M`・セルの一辺・索引に使ったデータセットの ID の列・入っているスペースクリアの立体の形(局所)・基準の点・向きの列・点群の補助の指紋・重なりの整理の要約 `overlap`。
- 版が 3 以下の控えは鍵の版が合わず「無い」になり、作り直して版 4 で置き換える(版 4 で `overlap` を足した。IVION のサイトの索引も一度だけ作り直しになる)。方式を替えた後に戻すと、置き場は最後に書いた 1 つだけ(§65.5.3)なので作り直しになる。
- 重なりの整理の要約 `overlap`(`physics/overlap-key.ts`): 重なりの整理が入で判定(`OverlapJudge`)があれば、判定の表と格子の中身のバイト列 `overlapKeyBytes` の SHA-256 の 16 進 64 字(`overlapKeyDigest`)、判定が null(切・表が無い)なら null。バイト列は格子(原点・間隔・格子の数・階)の文字列と、升の番号の昇順の (升, 勝ち, 高さのビット)、持ち主の位置の順の残す格子(升の番号の昇順)で、表の枠の並び(作りの順で変わりうる)にも判定の世代の番号(セッションをまたいで同じ表を指さない)にも依らない。鍵の検証は null か小文字の 16 進 64 字だけを受ける。
  - 判定が決まるまで待つ: 重なりの整理が入で判定がまだ決まっていない間(`CloudOverlapService.pending` が真: 数え終えていない(知らせが無い・`preparing`・`counting`)か、表を引いている途中か、開いた handle をまだ追い直していない。§74.5.1)は鍵を組まず、キャッシュも読まず構築もしない(走っている構築と古い索引はそのまま)。数えている間の世代ごとの表で作り直しを繰り返さないため、また bundle を入のまま開き直したときに表の届く前の `overlap` null の鍵で負けを含む索引を作って置き場を上書きしないため。数え終えた(`done`)・止まった(`stopped`・`tooMany`)・始められなかった後は、そのときの判定(描画と同じ。null もある)で鍵を組む。切・IVION(機能の口 `overlap` が偽)では待たず、判定 null で鍵を組む。
  - サービスは同じ判定の要約を 1 度だけ求め(判定ごとに覚える)、求めている間も鍵を組まない(求め終えたら `refresh` し直す)。求められなければ `DIGEST_RETRY_MS`(1 秒)後に `refresh` して求め直す。この待ちは 1 つだけ持ち、切にしたとき・サイトが替わったとき(索引を捨てる `#dropAll`)に消す。`#dropAll` は求めている途中の印(`#digesting`)も外すので、その後に求め終えても失敗しても `refresh` も待ちも作らない(求め終えた値は判定ごとの覚えに残る。UT-9975)。SHA-256 は `app.config.ts` が `crypto.subtle` で渡す。
  - 待っている間の「作り直す」(`rebuild`)は捨てず、鍵が組めたときに(キャッシュを消してから)作り直す。
  - 判定が変わったとき(重なりの整理の入切・表の更新)の扱いは、スペースクリアの立体が変わったときと同じ(鍵が替わり、キャッシュ → 構築の順に用意し直す。§65.12.3)。切 → 入 → 切と戻すと鍵は最初と同じになる。ただし置き場はサイトごとに最後に書いた 1 つだけ(§65.5.3)なので、入の間に書いた後は切に戻しても作り直しになる(立体の入切と同じ)。
  - 構築には鍵の要約を求めたのと同じ判定を渡す(`IndexRunInput.overlap`。§65.4.1)。
- 補助の指紋: データセットごとの `metadata` の `points`・`boundingBox`・`firstChunkSize`・サイトへの行列・可視性の `firstChunkSize`(無ければ null)。手元の値だけで作る。
- main が足す値: 鍵のデータセットの ID ごとに、開いているサイトのセッションが持つ点群の版(§7.3。`dataset:open` で求めた値)。renderer は版を見ない。版が求まっていない(null)データセットが 1 つでもあれば、読むときは「無い」、書くときは書かない。
- タイルの一辺と塊の大きさは鍵に入れない(どちらで作っても同じ索引になり、同じバイト列を読み書きするため。§65.4.2)。
- 鍵の形は `shared/model-physics.ts` の 1 つの検証(`mode` は `points`・`bitmap` のどちらか)で、main の口が形と大きさを確かめる。一致は鍵の全項目と版の全部が等しいこと。

#### 65.5.2. 口(main の IPC)

どの口も値は `Result`。`handle` は開いているサイトの番号で、main がインスタンスとサイトの ID を引く(§11.9 と同じ)。バイト列は `ArrayBuffer` のまま渡す。口の名と preload の口は `bridge-api.ts` の `CHANNELS` と `SiteVantageBridge` の `physicsIndexOpen`・`physicsIndexRead`・`physicsIndexPutBegin`・`physicsIndexPutChunk`・`physicsIndexPutEnd`・`physicsIndexDelete`。

| 口 | 値 | 検証と失敗 |
|---|---|---|
| `physics:index-open(handle, key)` | 一致するファイルの本体のバイト数。無い・鍵か版が違う・壊れていれば null | 鍵の形が違えば `invalidArgument`。壊れたファイルは消す。読みの控えをサイトに 1 つ持つ(次の `-open` で替わる) |
| `physics:index-read(handle, offset, length)` | その範囲の本体の `ArrayBuffer`。`-open` の後にファイルが替わった・読めなければ null | 控えが無い・`offset`・`length` が整数でない・`length` が 1〜`PHYSICS_INDEX_CHUNK_BYTES` の外・`offset + length` が本体のバイト数を超えれば `invalidArgument` |
| `physics:index-put-begin(handle, key, bytes)` | 一時のファイルを作れたか(版が求まっていなければ偽) | 鍵の形が違う・`bytes` が 1〜`PHYSICS_INDEX_MAX_BYTES` の外なら `invalidArgument`。前の書きかけは捨てる |
| `physics:index-put-chunk(handle, offset, chunk)` | 書けたか(書けなければ書きかけを捨てて偽) | 書きかけが無い・`chunk` が `ArrayBuffer` でないか長さが 1〜`PHYSICS_INDEX_CHUNK_BYTES` の外・`offset` が書いた長さと違う(順に送る)・`offset + 長さ` が `bytes` を超えれば `invalidArgument` |
| `physics:index-put-end(handle)` | 置き換えたか(書いた長さが `bytes` に足りなければ書きかけを捨てて偽) | 書きかけが無ければ `invalidArgument` |
| `physics:index-delete(handle)` | なし | そのサイトの索引と、そのサイトの書きかけを消す(「作り直す」で使う) |

- 長さの検証(塊・全体)は `shared/model-physics.ts` の受け方(`acceptsPhysicsIndexBytes` と塊の長さの受け方)に置き、`ipc.ts` の登録で使う。
- 書きかけの片付け: 次の `-put-begin`・`-delete`・サイトを閉じる(`siteClose`)・アプリの終了(`before-quit`)で、`-put-end` の来ていない一時のファイルを消す。

#### 65.5.3. 置き場(`physics-index-store.ts`)

- `<userData>/model-physics/<インスタンス ID>/<サイトの鍵>.bin`。サイトの鍵はサイト ID のハッシュ(`volume-store.ts` と同じ)。インスタンス ID とサイト ID の組ごとに 1 ファイルで、最後に書いた索引だけを持つ。書きかけは同じ名に `.tmp` を足した一時のファイル。
- パスに入れるインスタンス ID は `volume-store.ts` と同じ検査(英数字と `-` の 1〜64 字)を通し、通らなければ読み書きせず null・偽を返す。
- ファイル: 識別の 4 バイト `SVPI`・版・鍵の長さ・鍵の JSON(UTF-8。main が版を足したもの)・4 バイト境界まで詰める・本体。本体の中身の並びは `index-cache.ts` が決め(§65.5.5)、main は解かない。ファイルの形は塊にしても変わらない。
- 口: `open`(先頭と鍵だけを読んで照合し、本体の先頭の位置・バイト数・ファイルの大きさと書いた時刻を控える。本体が `PHYSICS_INDEX_MAX_BYTES` を超えるか先頭が壊れていればファイルを消して null)、`read`(呼ぶたびにファイルを開いて `fs.read` で範囲を読み、控えた大きさか時刻が違えば null)、`beginPut`(版が求まっていなければ偽。一時のファイルに先頭と鍵を書き、書いた長さ 0 の書きかけを控える)・`putChunk`(順に足す)・`endPut`(長さが揃えば名前を替えて置き換え、全体の上限を見る)・`abortPut`(書きかけを消す)。控えは読み・書きそれぞれ 1 つで、組が違う呼び出しは控えが無いのと同じに扱う。
- 照会 `openedBytes(handle)`・`putProgress(handle)`: ipc が範囲(offset + length ≤ bytes、`-put-chunk` の offset = 書いた長さ)を置き場を呼ぶ前に確かめるための控えの読み出し。置き場の `read`・`putChunk` 自身も同じ誤りを `PHYSICS_STORE_INVALID` で返す(二重に守る)。
- 本体の中身の壊れ(長さは合うが並びが違う)は main では見つけられない。renderer の `decodeIndex` が null にして作り直し、書き直した索引で置き換わる。
- 消す: `removeInstance(instanceId)`(インスタンスの削除)、`removeSite`(キャッシュの削除 §35 のサイト単位と `-delete`。その組の書きかけも消す)。書き終えた後に全体が `PHYSICS_CACHE_LIMIT_BYTES` を超えていれば、書いた時刻の古いファイルから消す。その見直しで、書きかけでない `.tmp`(異常終了の残り)も消す。
- 読み書きの失敗は `safeLog` に事象名だけを残し、null・偽を返す。簡易物理は止めず知らせない(機能設計 §65.9.2)。

#### 65.5.4. 使う順(`index-cache.ts` の `PhysicsIndexCache`)

- 読む `read(handle, key, chunkBytes)`: 簡易物理が入っていて確定した箱があり、メモリに一致する索引が無いときに呼ぶ。`-open` で本体のバイト数を得て `ArrayBuffer` を確保し、`chunkBytes`(サービスが持つ値。既定 `PHYSICS_INDEX_CHUNK_BYTES`)ごとに `-read` を先頭から順に呼んで詰め、`decodeIndex` する。途中の null・失敗・例外(確保できない場合を含む)は「無い」として null を返し、サービスが構築する。一致すれば構築しない。「作り直す」は `-delete` の後に構築する。
- 書く `write(handle, key, index, chunkBytes)`: 構築に成功したら待たずに呼ぶ。`encodedIndexBytes` の長さで `-put-begin`、`encodeIndexRange` で切った塊を `-put-chunk` で順に送り、`-put-end` で終える。どこかで偽・失敗なら黙って止める(知らせない)。
- 書き込みは 1 つずつ順に行う。新しい `write` が来たら前の書き込みに印を付け、前は次の塊の手前で止まり、新しい書き込みは前が止まってから `-put-begin` を呼ぶ(前の書きかけはその `-put-begin` で捨てられる)。前の塊が新しい書きかけへ紛れ込まないためである。

#### 65.5.5. 本体のバイト列(`index-cache.ts` の `encodeIndex`・`encodedIndexBytes`・`encodeIndexRange`・`decodeIndex`)

- little-endian。先頭の固定の長さに、識別・版(`PHYSICS_INDEX_FORMAT`)・格子の原点・cell・nx・ny・nz・読めないノードの数・方式(0 = `points`、1 = `bitmap`)・`count`・続く 2 つの配列の要素の数を置く。続きは `points` なら `cellStart`・`positions`、`bitmap` なら `cellBlock`・`bits`。
- `encodeIndexRange(index, offset, length)` は、`encodeIndex` が返すバイト列のその範囲を、先頭と 2 つの配列から直に写して返す(全体の写しを作らない。継げば `encodeIndex` と等しい)。`encodedIndexBytes` はその全体の長さ。
- 復号は方式の札で読み分ける。識別・版が違う、方式が鍵の `mode` と違う、全体の長さが固定の長さ + 2 つの配列と合わないときは null。2 つの配列は受けたバッファの view で作り、写さない(先頭の固定の長さは 4 の倍数なので揃う。GB 級の索引で写しを 2 本持たないため)。
- `points` の検査: `cellStart` の長さがセルの数 + 1、先頭が 0、末尾が `count`、`positions` の長さが 3 × `count`。
- `bitmap` の検査: `cellBlock` の長さがセルの数、cell / v が整数(1e-9 の許し)、`bits` の長さがブロックの数 × w、`cellBlock` の −1 でない値がセルの番号の順に 0, 1, 2, … と並ぶ(その数がブロックの数)、立っているビットの数が `count`。
- 箱・原点・広げた幅は本体に持たず、鍵から戻す。
