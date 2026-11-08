<!-- detailed-design.md のパーツ(§65.3〜§65.5 3D モデルの簡易物理の占有の索引 — 形・構築・キャッシュ)。節番号(§)は通し番号。§65〜§65.2・§65.6〜§65.19 は model-physics.md。目次: ../detailed-design.md -->

§65 の索引の部分。全体は [detailed-design/model-physics.md](model-physics.md)。

### 65.3. データ(占有の索引)

#### 65.3.1. 座標と形

- 索引の座標 I: 原点 o = クロップの箱の中心(サイト座標)、軸はサイトの軸のまま(重力がサイトの z なので、箱の角 yaw で回さない)。代表点は o からの相対の単精度で持つ。モデルの姿勢も問い合わせの前に o を引いて I へ移す。
- 範囲: 箱の各面を `PHYSICS_INDEX_MARGIN_M` だけ外へ広げた有向の箱。粗いセルはその I での外接箱を一辺 cell の格子で切った nx × ny × nz 個(セルの数が `PHYSICS_CELLS_MAX` を超えるときは cell を倍にしていく)。
- `OccupancyIndex` は方式の札 `kind`(`points`・`bitmap`。§65.2.1 の `mode` と同じ値)を持つ判別の共用体にする。共通の項目は格子の原点(I。範囲の外接箱の最小の角)・cell・nx・ny・nz・o・箱・広げた幅・ボクセルの数 `count`・読めないノードの数。
- `points`: cell = `PHYSICS_CELL_M`。セルの番号順に並べた代表点 `positions`(3 × 点の数の `Float32Array`)と、セルごとの始まり `cellStart`(セルの数 + 1 の `Uint32Array`。セル c の点は `cellStart[c]` から `cellStart[c+1]` の手前まで)。`count` は点の数。
- `bitmap`: cell = v × ceil(`PHYSICS_CELL_M` / v)(v = 1 cm で 25 cm、3 cm で 27 cm、10 cm で 30 cm、20 cm で 40 cm)。割り算は浮動小数の誤差で整数を越えるので、ceil の前に 1e-9 を引く。1 辺のボクセルの数 m = cell / v(丸めた整数)、1 ブロックの語数 w = ceil(m³ / 32)。`cellBlock`(セルの数の `Int32Array`。セル c のブロックの番号、占有の無いセルは −1)と `bits`(ブロックの数 × w の `Uint32Array`。ブロック b はその語 b × w から)。セルの中のボクセルの番号 q = a + m × (b' + m × c')(a・b'・c' はセルの最小の角からの x・y・z のボクセルの番号。x が最も速く回る)で、ビットは語 q >>> 5 の位 q & 31。セルの番号は `points` と同じ(x が最も速く回る)。
- ボクセルの格子の原点は、どちらの方式も範囲の外接箱の最小の角。`bitmap` ではセルの一辺が v の整数倍なので、ボクセルはセルの境をまたがない(cell を倍にしても整数倍のまま)。
- 不変条件(両方式): 載るボクセルはどれも範囲の中にあり、入っているスペースクリアの立体のどれの中にも無く、その中の点の数が `occupancyMin` 以上。`points` は 1 つのボクセルに代表点が 1 つ(点の平均の位置)、`bitmap` は 1 つのボクセルにビットが 1 つ(位置はボクセルの中心)。`bitmap` の `count` は `bits` の立っているビットの数と等しく、`cellBlock` の −1 でない値はセルの番号の順に 0, 1, 2, … と並び、ビットの立たないブロックは持たない。
- 読む側に方式を見せる口は数を返す `indexCount`(区画・統計)だけで、判定(§65.9〜§65.11)は §65.3.2 の 3 つの口しか使わない。

#### 65.3.2. 問い合わせ(`occupancy-index.ts`)

- 3 つの口 `forEachPointInBox`・`columnTop`・`rangeOutwardNormal` を両方式で実装し、読む側(contact・sweep・drop)は方式を知らない。
- 走査の共通の形: 問いの箱からセルの範囲を求めて k・j・i の順(`columnTop` は k を上から)に辿り、セルの中の列挙だけを方式で分ける。`points` はそのセルの代表点の並び、`bitmap` は `cellBlock[c]` が −1 のセルを飛ばし、ブロックの語を 0 でないものだけ読んで立っているビットの番号からボクセルの中心を求める。中心は格子の原点・セルの番号・ボクセルの番号から倍精度で出す。
- 箱の中の走査 `forEachPointInBox(index, box, visit)`: 受け手は `visit(x, y, z, h)`。h はボクセルの半幅で、`points` は 0、`bitmap` は v/2。`points` は箱(境を含む)の中の代表点を、`bitmap` は包む球の外接箱(中心 ± h√3。§65.9 の距離と同じ球で見るので、球がクリアランスの中に入るボクセルを落とさない)が問いの箱と重なる(境を含む)ボクセルの中心を渡す。中心は倍精度のまま比べ、丸めで境ちょうどが外れないよう重なる側へ 1e-9 の許しを置く(拾いすぎは手前に止まる側なので安全)。`bitmap` のセルの範囲は問いの箱を h√3 だけ広げて求める。受け手が偽を返したら止める(当たりの判定の早い打ち切り)。
- 柱の最も高い点 `columnTop(index, minX, minY, maxX, maxY, H)`: 柱の中で H より下の最も高い支持の z を返す(無ければ null)。`points` は z < H の最も高い代表点の z。`bitmap` は xy の箱が矩形と重なり球の頂(中心の z + h√3)< H のボクセルのうち最も高いものの球の頂(§65.9 の距離がボクセルを包む球で見るので、頂に底を置けば接地した位置の距離がちょうどクリアランスになり当たりにならない。床はボクセルの中のどこかにあるので沈まない)。返す値はどちらも H より小さい(§65.10 の手順 4 が H をその下へ下げて進むため)。z の上から順にセルの段を辿り、見つかった段で止める。
- 境の比べ: 代表点は単精度なので、`points` では走査の箱と柱の矩形・H の境を `Math.fround` で丸めた値と比べる(境に載る点の内外が丸めで揺れないため)。`bitmap` の中心は倍精度のまま比べる。
- 範囲の外向きの法線 `rangeOutwardNormal`: 箱(`CropBox`)と広げた幅だけから求めるので、方式によらない。

#### 65.3.3. メモリの見積り

- `points`: 1 点 12 バイトとセルの始まり 4 バイト × セルの数で、点の数は箱の中の表面積 ÷ v²(機能設計 §65.1)。10 m × 10 m × 3 m の部屋で v = 1 cm なら約 400 万点・約 48 MB。構築の途中は間引きの表(1 項目 36 バイト)が最も大きく、数百 MB に達する。表が `PHYSICS_VOXEL_TABLE_LIMIT_BYTES` を超えたら `memory`、代表点が `PHYSICS_POINTS_MAX` を超えたら `tooMany` で構築を止める。
- `bitmap`: 占有のあるセルごとに w × 4 バイトと、`cellBlock` 4 バイト × セルの数。同じ部屋で v = 1 cm なら、表面にかかる約 5,000 セル × 約 2 KB で約 10 MB。構築の途中は占有のあるセルごとに数えの配列 m³ バイト(1 B/ボクセル。同じ部屋で約 80 MB)。数えの配列の合計が `PHYSICS_VOXEL_TABLE_LIMIT_BYTES` を超えたら `memory`、出来上がりの `bits` + `cellBlock` のバイト数が `PHYSICS_INDEX_MAX_BYTES` を超えたら `tooLarge` で止める。点の数の上限 `PHYSICS_POINTS_MAX` は当てない。

### 65.4. 索引の構築

#### 65.4.1. 実行(`index-run.ts`)

- `FullResReader` を、ノードの箱が範囲(有向の箱)と交わるかの `NodeFilter`(§61.4 の `boxFilter` と同じ判定を、角 yaw の箱で行う)で作る。表示の写し(`retained`)は使わず、共有の予算も持たない(§61.5 と同じ)。可視性で隠した点は読み取りの口のマスクで落ちる。クロップのフロア・奥行きのモードとドールハウスは読み取りに効かないので、その点は索引に入る。範囲はモードによらず矩形の箱(`CropService.settled`)から作る。
- 入力 `IndexRunInput` に方式 `mode` を持ち、`begin` へそのまま渡す。読み取りの流れは方式によらない。
- 受け手 `sink(node)`: ノードの位置・`nodeMin`・データセットの番号を worker へ `node` として送り(位置のバッファは移す)、送った時点で真を返す。
- 読めないノードは §61.5 と同じく点 0 のノードとして流し、数を結果に添える(失敗にしない)。
- 進み具合: 読み取りの進捗と、`finish` の後の「間引く」の段階を返す。
- 取り消し: `AbortSignal` で読み取りを止め、worker へ `cancel` を送る。worker は世代の違う通をすべて捨てる。
- 結果: 成功は索引と統計(読んだノード・点・ボクセルの数・読めないノード・処理の時間)、失敗 `IndexRunFailure` は `hierarchy`(proxy の読み込みの失敗)・`invalid`・`tooMany`(`points` の点の数の上限)・`tooLarge`(`bitmap` の索引のバイト数の上限)・`memory`(途中の表か数えの配列の上限、または worker の異常終了)・`aborted`。

#### 65.4.2. worker の中(`index-build.ts`)

- `begin`(`physics-protocol.ts` の `PhysicsBegin`: 世代・方式 `mode`・o・箱・v・`occupancyMin`・データセットごとの行列・入っているスペースクリアの立体の形・索引のバイト数の上限 `indexBytesLimit`。`index-run.ts` の `IndexRunDeps.indexBytesLimit?` から `pointsMax` と同じ扱いで運ぶ)で `IndexBuildParams` を作り、`IndexBuilder` が方式ごとの溜め先を 1 つ持つ。格子は §65.3.1 の cell で `indexGrid` から作る。
- `node`(両方式で共通): 点ごとに l → サイト(行列 S と `nodeMin` を倍精度で合わせる)とし、範囲の外の点(`insideOrientedBox`。面ちょうどの点は中)と、立体のどれかの中の点(`view/hide-volume.ts` の `hiddenByShapes`。§62.6 の拾わない判定と同じ順と式)を捨て、残りを I へ移して方式の溜め先へ足す。溜め先が `memory` を返したら以後の `node` を捨て、`finish` に `memory` を返す。
- `points` の溜め先: `VoxelAccumulator` を、ボクセルの原点 = 範囲の外接箱の最小の角(I)、上限 `PHYSICS_VOXEL_TABLE_LIMIT_BYTES` で作り、`add` する(色は 0)。`finish(塊の大きさ, occupancyMin)` で代表点を得る。並べるのは下限を満たして書き出された分だけで、表の空きの番地(点の数 0)は並べない。数が `PHYSICS_POINTS_MAX` を超えれば `tooMany`。セルの番号で数え上げの並べ替え(`sortIntoCells`)をして `positions`・`cellStart` を作る。
- `bitmap` の溜め先: セルの番号 → 数えの配列(m³ の `Uint8Array`)の対応を持ち、セルに最初の点が来たときに確保する。確保で合計が `PHYSICS_VOXEL_TABLE_LIMIT_BYTES` を超えるなら確保せず `memory`。点はセルとボクセルの番号(格子の外・セルの外は端へ寄せる)を求めて数えを 1 足し、255 で止める(`occupancyMin` の上限 100 より大きいので飽和しても判定は変わらない)。`occupancyMin` が 1 でも同じ経路で数える。
- `bitmap` の `finish`: 確保したセルをセルの番号の昇順に辿ってブロックの番号を振り、数えが `occupancyMin` 以上のボクセルのビットを立て、`count` を数える。立つビットが 1 つも無いセルはブロックを持たず −1 にする。`bits` + `cellBlock` のバイト数が索引のバイト数の上限(`IndexBuildParams.indexBytesLimit`。既定 `PHYSICS_INDEX_MAX_BYTES`。単体試験が小さい値で `tooLarge` を起こすために差し替えられる。`tableLimitBytes` と同じ扱い)を超えれば `tooLarge`。数えの配列は書き終えたセルから手放す。
- `finish` の結果 `IndexFinishResult` の失敗は `memory`・`tooMany`・`tooLarge`。成功は索引の配列(`points` は `positions`・`cellStart`、`bitmap` は `cellBlock`・`bits`)のバッファを移して `PhysicsDone` で返す。`PhysicsFailure` の理由にも `tooLarge` を足す。
- 1 つの世代の間に別の世代の `begin` が来たら前を捨てる。

### 65.5. キャッシュ(`index-cache.ts`・`physics-index-store.ts`)

#### 65.5.1. 鍵

- renderer が組む鍵 `PhysicsIndexKey`: 形式の版 `PHYSICS_INDEX_FORMAT`(2)・方式 `mode`・箱(中心・3 辺・yaw)・v・`occupancyMin`・`PHYSICS_INDEX_MARGIN_M`・セルの一辺・索引に使ったデータセットの ID の列・入っているスペースクリアの立体の形の列・点群の補助の指紋。
- 版が 1 の控えは鍵の版が合わず「無い」になり、作り直して版 2 で置き換える。方式を替えた後に戻すと、置き場は最後に書いた 1 つだけ(§65.5.3)なので作り直しになる。
- 補助の指紋: データセットごとの `metadata` の `points`・`boundingBox`・`firstChunkSize`・サイトへの行列・可視性の `firstChunkSize`(無ければ null)。手元の値だけで作る。
- main が足す値: 鍵のデータセットの ID ごとに、開いているサイトのセッションが持つ点群の版(§7.3。`dataset:open` で求めた値)。renderer は版を見ない。版が求まっていない(null)データセットが 1 つでもあれば、読むときは「無い」、書くときは書かない。
- 鍵の形は `shared/model-physics.ts` の 1 つの検証(`mode` は `points`・`bitmap` のどちらか)で、main の口が形と大きさを確かめる。一致は鍵の全項目と版の全部が等しいこと。

#### 65.5.2. 口(main の IPC)

- `physics:index-get(handle, key)`: 一致するファイルがあれば本体のバイト列(`ArrayBuffer`)、無い・鍵が違う・壊れていれば null。値は `Result`。壊れたファイルは消す。
- `physics:index-put(handle, key, bytes)`: 本体を書く(一時のファイルに書いて名前を替える)。前のファイルを置き換える。`bytes` が `PHYSICS_INDEX_MAX_BYTES` を超える・鍵の形が違えば `invalidArgument`。値は書けたか。
- `physics:index-delete(handle)`: そのサイトの索引を消す(「作り直す」で使う)。
- `handle` は開いているサイトの番号で、main がインスタンスとサイトの ID を引く(§11.9 と同じ)。バイト列は `ArrayBuffer` のまま渡す。

#### 65.5.3. 置き場(`physics-index-store.ts`)

- `<userData>/model-physics/<インスタンス ID>/<サイトの鍵>.bin`。サイトの鍵はサイト ID のハッシュ(`volume-store.ts` と同じ)。インスタンス ID とサイト ID の組ごとに 1 ファイルで、最後に書いた索引だけを持つ。
- パスに入れるインスタンス ID は `volume-store.ts` と同じ検査(英数字と `-` の 1〜64 字)を通し、通らなければ読み書きせず null・偽を返す。
- ファイル: 識別の 4 バイト `SVPI`・版・鍵の長さ・鍵の JSON(UTF-8。main が版を足したもの)・4 バイト境界まで詰める・本体。本体の中身の並びは `index-cache.ts` が決め(§65.5.5)、main は解かない。方式を足しても置き場の作りは変わらない。
- 消す: `removeInstance(instanceId)`(インスタンスの削除)、`removeSite`(キャッシュの削除 §35 のサイト単位。インスタンス単位は `removeInstance`)。書いた後に全体が上限を超えていれば、書いた時刻の古いファイルから消す。上限は §65.2.2。
- 読み書きの失敗は `safeLog` に事象名だけを残し、null・偽を返す。簡易物理は止めず知らせない(機能設計 §65.9.2)。

#### 65.5.4. 使う順

- 読む: 簡易物理が入っていて確定した箱があり、メモリに一致する索引が無いときに `index-get` を引く。一致すれば構築しない。「作り直す」は `index-delete` の後に構築する。
- 書く: 構築に成功したら本体をバイト列にして `index-put` を呼ぶ(待たない)。

#### 65.5.5. 本体のバイト列(`index-cache.ts` の `encodeIndex`・`decodeIndex`)

- little-endian。先頭の固定の長さに、識別・版(`PHYSICS_INDEX_FORMAT`)・格子の原点・cell・nx・ny・nz・読めないノードの数・方式(0 = `points`、1 = `bitmap`)・`count`・続く 2 つの配列の要素の数を置く。続きは `points` なら `cellStart`・`positions`、`bitmap` なら `cellBlock`・`bits`。
- 復号は方式の札で読み分ける。識別・版が違う、方式が鍵の `mode` と違う、全体の長さが固定の長さ + 2 つの配列と合わないときは null。
- `points` の検査: `cellStart` の長さがセルの数 + 1、先頭が 0、末尾が `count`、`positions` の長さが 3 × `count`。
- `bitmap` の検査: `cellBlock` の長さがセルの数、cell / v が整数(1e-9 の許し)、`bits` の長さがブロックの数 × w、`cellBlock` の −1 でない値がセルの番号の順に 0, 1, 2, … と並ぶ(その数がブロックの数)、立っているビットの数が `count`。
- 箱・原点・広げた幅は本体に持たず、鍵から戻す。
