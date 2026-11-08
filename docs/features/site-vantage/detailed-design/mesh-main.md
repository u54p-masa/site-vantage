<!-- detailed-design.md の分割パーツ(17. 箱の中の点群のメッシュ化とパノラマによる修正のうち 17.4〜17.6。main・renderer・処理の流れ)。§17〜§17.3(構成・データ・口)は mesh.md、§17.7〜§17.13 は mesh-infer.md。目次: ../detailed-design.md -->

### 17.4. main

#### 17.4.1. 実行(`MeshService`)

状態は `idle`・`preparing`・`reading`・`building`・`comparing`・`done` とし、遷移は機能設計 §16.10.1 の図に従う。`done` は作業を持ち、実行の錠は持たない。

- `mesh:prepare` の順: 可否(`mesh-judge.ts`)→ 錠を取る(`mesh`)→ 箱の検証(`range` が無ければクロップの保存の行 `findCrop`、`floor` なら `SiteSession.readSiteModel` の階を `resolveFloorRange`(§19.4.2)で解いた区画・床・上端の角 0 の箱、`result` なら出している作業の箱と、各値の差 1e-9 以内で一致。合わない・階が無い・使えない階は `rangeMismatch`、階を読めなければその失敗)→ データセット(`SiteSession.datasetViews()` の `streamable` のものに限る。他は `datasetNotReady`。`listDatasets` は呼ばない)→ 使うパノラマ(`AiService.siteImages` の画像の一覧の控えから、控えたデータセットに属し `hidden` でなく、撮影位置が広げた範囲の中にあるもの。箱の中心からの距離で近い順。1 枚も無ければ `noPanoramas`。200 枚を超えたら近い 200 枚)→ 段階の予定 → 一時ディスク → PC のメモリ → 実行 ID・作業 ID を発番し作業の置き場を作る。どこかで拒めば錠を返す。推論の部品が止まっていれば `ensureReady` を待たずに起動を始める。
- 見積もり(`mesh-plan.ts`): 機能設計 §16.5.1 の式に、代表の点の数の見積もり(§17.9)を入れる。PC のメモリは係数 × 代表の点 + 係数 × 4^深さ(深さが自動なら `autoDepth` の値)とする。
- 世代: 実行ごとに世代を持ち、取り消し・サイトの切り替えで進める。遅れて届いた worker thread の通知・`onJob`・HTTP の応答は世代で捨てる。
- `mesh:points`: 今の実行で `seq` が前の番号 + 1 のときだけ `points.f32`・`colors.u8` へ足す。同じ番号の送り直しは捨てて成功を返し、他の番号は `badRange` で実行を止める。点の数の合計が `pointsMax` を超えれば `tooManyPoints` で実行を止める。
- `mesh:build`: `checkBuildInputs` で、塊の数と点の数が届いたものと一致し、すべてのパノラマが準備済みか飛ばした(どちらかが外れれば `inputIncomplete`)、`boxPoints` が 1,000 以上(満たなければ `tooFewPoints`)で、奥行きのあるパノラマが 1 枚以上(無ければ `noDepth`)であることを確かめる。§17.4.3 で送って結果を受け、`mesh.svf` と GLB を作って返す。`empty` は `emptyMesh` の失敗とする。
- `mesh:compare-pano`: 写真の面を worker thread の `meshFaces` で作り、`meshCompare` を投入する。結果の箱は 0〜1000 の整数の 4 つで x₀ < x₁・y₀ < y₁、文は 200 字まで、面あたり 16 個までに切り詰め、合わない項目は捨てて数える。指摘の ID(UUID)を振り、作業の指摘の列に足して返す。GPU のメモリの不足は段階 8 を飛ばす(以後のパノラマを送らない)。段階 8 の終わりを知らせる口は無いので、膜の判定に使ったパノラマを全部受けたとき・段階 8 を飛ばしたとき・最後の要求から 10 分(`MESH_COMPARE_IDLE_MS`)で `done` へ移る。
- 開き直した結果の `mesh:pano-image` は作業の置き場に写真が無いので、推論を使わない準備(マスクと深度推定なし)で `.nvr` を読み直して写真を作る。
- 取り消し: 世代を進め、`.nvr` の取得を切り、投入したジョブに `cancel` を呼び、送り途中の入力は送りを止めて `cancel` でジョブごと捨てる。`idle` へ戻して錠を返し、作業の置き場を消し始める。推論の部品が止まらないときの停止は `LocalProvider` の取り消しの期限と、推論の部品の子プロセスの 2 秒(§17.7.3)に任せる。
- 破棄: サイトの切り替え・`site:close`・インスタンスの選択の変更・ログイン状態の喪失で、実行を取り消し、出している作業も捨てる。未保存の確かめは renderer が先に行う。
- 推論の部品の `unavailable`・`badResponse` は実行の失敗(`inferenceDown`・`inferenceResponse`)とする。`resource` は、`gpu` の要求の理由 `gpuMemory` ならその段階を飛ばし、`meshBuild` の `memory`・`disk` なら実行を止める(AI のラベル付けの `resource` は実行を止める。機能設計 §16.3.1)。

#### 17.4.2. パノラマの準備(`mesh-pano.ts`)

1 枚ごとに次の順で行う。`gpu` の要求は 1 つずつ順に投入する(機能設計 §16.3.3)。

1. `.nvr` を読む(`pano-source.ts` の `fetchNvr`。PIN したサイトはキャッシュ)。読めなければ理由で飛ばす。
2. worker thread の `meshGrid`(`.nvr` と `PanoImage.quaternion` を送る): 正距円筒を組み立て、写り込みのマスクが予定にあれば 6 面(`cutFaces`)も返し(`.nvr` の復号を 1 回にする)、サイトの軸の 4,096 × 2,048 の写真を作って JPEG にし、`nvr-depth.ts` で奥行きのタイルを読み、穴の補完を行うなら写真の色の格子(2,048 × 1,024、双線形)と深度推定に渡すパノラマの向きの 2,048 × 1,024 の RGB を返す。
3. 写り込みのマスク(段階の予定にあるとき): 面 6 枚(§15.6.4)を語ごとに `segment` で投入し(確からしさ 0.5)、既存の `merge` で正距円筒の和の格子(`merged.union`)にし、語の間の論理和を `axis-grid.ts` で格子へ最近傍で写して 2 画素広げる。
4. 深度推定(予定にあるとき): `panoDepth` を投入し、返った奥行きを `meshDepth` で格子へ双線形で写す(0 の画素は補わず 0 のまま)。
5. `pano-<n>.grid` と `pano-<n>.jpg` を書き、奥行きのタイルがあったかを返す。無ければ renderer が点群の奥行きを作って `mesh:pano-depth` で送り、main は同じ格子のファイルへ足す。

- 格子のファイルは同じ作業の中で画像 ID ごとに 1 つで、2 回目の `mesh:pano` は書いた格子を使い回して同じ答えを返す(タイル化メッシュで重なりのパノラマを使い回すため)。
- 奥行きの画素が 1 つも無い格子(タイルも点群も)は、そのパノラマを `noDepthPixels` で膜の判定から外す。
- worker thread の `failure`(`panoCorrupt`・`responseShape`)と `error`・`exit` はそのパノラマを同じ理由で飛ばし、worker は次の要求で作り直す(§15.16.1)。取り消しでは `cancel` で世代を進める。

#### 17.4.3. 入力の送りと結果の受け取り(`mesh-input.ts`・`mesh-output.ts`)

- 見出しは `mesh-plan.ts` の控え(箱・範囲・条件・パノラマの L の位置)と、作業の置き場のファイルの大きさから作る。ファイルの読み出しは塊の表の順に 32 MiB ずつで、塊の境とファイルの境は合わせない。SHA-256 は読み出しながら足していく。
- 送りは `openInput` → `sendInputPart` を 1 つずつ(応答を待ってから次)→ `closeInput`。`sendInputPart` の失敗は同じ番号で 2 回まで送り直し、それでも失敗すれば `inferenceDown` で止める。
- 結果は `resultPart` を順に受けて `result.svf` へ書き、全体の SHA-256 を照合してから `mesh-output.ts` で読む。確かめるもの: 枠の形、塊の長さが件数と合う、面の頂点の番号が頂点の数の内、数値が有限、印のビットが 15 以下、頂点が箱(L)の各辺の半分 + 0.1 mm の内。外れたら `inferenceResponse`。

#### 17.4.4. 正のメッシュ・GLB・PLY(`mesh-arrays.ts`・`mesh-glb.ts`・`mesh-ply.ts`)

- 正のメッシュ: 作業ごとに `mesh.svf`(L の頂点・色・面・印・距離)を 1 つ持つ。GLB・PLY・印のファイルは、どれもここから作る。保存した結果を開くときは `readMeshGlb` で GLB と印のファイルから作り直す。
- `compactMesh(mesh, deleted)`: 削った面を除き、残った面の順を保ち、使われる頂点だけを元の順のまま番号を振り直す。印・距離・指摘の面の番号を同じ写しで付け替える。指摘の面が全部消えた指摘は列から除く。
- GLB: glTF 2.0 の 1 メッシュ 1 プリミティブ。`POSITION`(float32)・`COLOR_0`(u8 の正規化 VEC4、α は 255)・添字(u32)だけを持ち、法線と材質の画像を持たない。材質は基本色 白・金属 0・粗さ 1。頂点は L から箱の底面の中心を引き(z に半分の高さを足す)、(x, y, z) → (x, z, −y) で Y を上にする。
- `readMeshGlb` は自分が書いた形だけを受け、他の形は `corrupt` とする。
- PLY: 機能設計 §16.9.4 の形で、頂点は L から yaw で回して o を足したサイト座標の倍精度、面は `list uchar uint`。選んだ先と同じフォルダの一時のファイルに書いて `fsync` し、`rename` する(失敗と取りやめでは消す)。

#### 17.4.5. 保存・開き直し・削除(`mesh-repository.ts`)

- 保存: `compactMesh` → GLB と印のファイルを作る → 保存先の状態の 1 ファイルの上限を超えれば `tooLarge` → 同じ名前の記録を一覧から探し、あって `overwrite` が偽なら `nameTaken` を返す → 操作 ID(UUID)で `prepare`(`results` の区画に、`model` の `mesh.glb`、`marks` の `marks.bin`)に書く → `putResult`(`files` は 2 つの名前。上書きは読んだ版を添える。競合は保存の失敗)。成功したら作業の正のメッシュを作り直した結果に置き換え、統計の人が削った面を足して返す。
- 一覧: `listResults` の記録のうち `format` が `sv-mesh` のもの(タイル化は §19.4.7)を、保存した日時の新しい順に返す。`unreadable` と `format` を読めない記録は読めない行にする。
- 開き直す: `getResult` → `parseMeshRecord` → `readFile`(`FileRef` の `result`)で GLB と印のファイルを 16 MiB ずつ読む → 面の数を照合 → 新しい作業 ID の置き場へ写す。データセットやパノラマが今のサイトに無くても出す。
- 削除: `removeResult`(読んだ版を添える)。ファイルが残れば `filesLeft` を返す。
- 結果の置き場は監視しない。renderer は戻りの値で一覧を直す。

### 17.5. renderer

#### 17.5.1. 状態の持ち方

| 状態 | 持ち主 | 備考 |
|---|---|---|
| 可否・推論の部品の形と状態・錠の持ち主 | `ai-status.service.ts`(`AiStatus.mesh`・`running`) | |
| 節の状態・条件・段階の予定・進捗 | `mesh.service.ts` | 条件は設定の写し |
| 実行 | `MeshRun` の 1 個 | 世代・`AbortController`・進捗。終われば捨てる |
| 出している結果(作業 ID・記録の写し・使ったデータセットの名前と推論の部品の形・印・距離・指摘の列) | `mesh.service.ts` | サイトの世代ごと。名前と形は、実行の結果では実行の時点のデータセットの行の名前と状態の形、開き直した結果と保存の後は記録の値 |
| 削った面(面ごとの真偽)・元に戻す履歴(削った面の番号の列の積み)・選んだ面・印の入切・表示の切り替えと不透明度 | `mesh.service.ts` | 保存しない。保存で削った面と履歴を空にする |
| 保存した結果の一覧 | `mesh.service.ts` | `mesh:list` の写し |
| three のオブジェクト | `mesh-layer.ts`・`mesh-compare-view.ts` | 記録・版を持たない |

#### 17.5.2. 実行の段取り(`MeshRun`)

呼び手(`mesh.service.ts`)が箱を固め(「この範囲をメッシュ化」は依存の `range` の箱。クロップの箱か、閾値以下の階の全体を角 0 の箱にしたものと階の ID で、`mesh:prepare` の `range` に `floor` を添える。「やり直す」は出している結果の箱で、`range` に `result` と作業 ID を添えるので、クロップを切っていても作り直せる)、`FullResReader`(`renderer/volume/full-res-reader.ts`)の階層の段階で、広げた範囲の `NodeFilter` と交わるノードを選んで見積もり(ノードの点数 × `boxFraction` の和)を求め、`mesh:prepare` を呼んでから、`MeshRun` に実行の目標(実行 ID・フレーム・箱・範囲・ボクセルの原点・使うパノラマ・段階の予定)を渡す。ボクセルの表の上限は `MeshRun` の構築の引数で差し替えられる(既定 2 GiB)。`MeshRun` は次を行う。

1. メッシュの worker に `begin`(世代・フレームの o と yaw・箱と範囲・ボクセルの大きさと原点・データセットごとの行列 12 項・ボクセルの表の上限)を送る。
2. 点の段階: 選んだノードを読み、色を作って復号し(`FullResReader` の復号の口を包んで色ありで復号する)、`node`(行き先 `voxel`)で worker へ渡す。表示が保持しているノードは位置の写しと `CloudView.retainedColors` の色の写しを使い、色が無ければ読み直す。読み込みの経路・可視性・proxy・同時数・`busy` の待ちは §11.4 のとおりで、予算はメッシュ化だけの 256 MiB を使う。表示が保持しているノードは写しを使う。
3. パノラマの段階(点の段階と並べて、1 枚ずつ): `mesh:pano` を呼び、奥行きのタイルが無ければ、パノラマの位置を中心とする球(`sphereFilter`。15 m。見積もりが点の保持の上限を超えれば 0.8 倍ずつ縮める)と交わるノードを読み、`depthBegin` → `node`(行き先 `depth`)→ `depthEnd` で格子を受けて `mesh:pano-depth` で送る。
4. 全部の後に `finish` を送り、worker が返す代表の点の塊ごとに `mesh:points` を待ってから次の塊を受ける。worker は `finish` で 2 つの塊を送り、残りは renderer が `mesh:points` の答えのたびに送る `next` ごとに 1 つずつ送って、最後の塊の後に `done` を送る。renderer が持つ塊は送り途中の 2 つまで。
5. `mesh:build` を呼び、`mesh:progress` を進捗にする。
6. 段階 8 が予定にあれば、使ったパノラマ(膜の判定に使ったもの)を §17.4.1 の順に、§17.5.6 の描画を作って `mesh:compare-pano` を呼び、指摘の印の面を集める。

- 取り消し: 世代を進め、`AbortController` を切り(`cloud:cancel`)、worker に 2 秒の猶予で `terminate`、`mesh:cancel` を送る。両方がそろったら「実行の前」へ戻す。
- 失敗: 読み込みの失敗(§2.10 の自動の再試行の後)は `mesh:cancel` を送ってから、`cloudUnreadable` と種別を出す。worker の `voxelMemory` も同じに止める。
- タイル化メッシュは手順 1〜6 をタイルごとに、タイルの実行 ID と目標で呼び、手順 5 の口だけを差し替える(呼び手の注入 `buildPort`。§19.5.2)。

#### 17.5.3. worker(間引きと奥行きの格子)

| 向き | 種類 | 中身 |
|---|---|---|
| → | `begin` | §17.5.2 の 1 |
| → | `node` | 世代、行き先(`voxel` か `depth`)、データセット、`nodeMin`(倍精度)、点数、位置、色(transfer) |
| → | `depthBegin`・`depthEnd` | 世代、パノラマの番号と位置(サイト座標・倍精度)・球の半径 |
| ← | `depth` | パノラマの番号、奥行き(float32)と点の数(u8)の格子(transfer) |
| → | `finish` | 世代 |
| → | `next` | 世代(次の塊を 1 つ求める) |
| ← | `chunk` | 塊の番号、点数、位置(float32 × 3)と色(u8 × 3)(transfer) |
| ← | `ack`・`done` | 受けたノードの数。`done` は塊の数・代表の点の数・広げた範囲の点の数・箱の中の点の数 |
| ← | `failure` | 理由(`voxelMemory`・`invalid`) |

- 座標: 点ごとに `nodeMin` を足して行列を倍精度で当ててサイト座標にし、o を引いて −yaw で回して L にする。three の行列を通さない(§11.2 と同じ理由)。
- 間引き(`VoxelAccumulator`): 範囲の中(境を含む)の点について、q = L の位置 × 10,000 を 0 から遠い側へ四捨五入した 0.1 mm の整数(§17.10)を求め、ボクセルの番号 k = ⌊(q − 原点の q) ÷ (v × 10,000)⌋ とボクセルの角からの差 q − 角の q を求め、ボクセルごとに差の和(u32 × 3)・色の和(u32 × 3)・点の数(u32)を足す。どれも整数の足し算なので、点の届く順に関わらず同じ和になる(要件 AC-428)。1 ボクセルの点の数が 2²² に達したら、そのボクセルへは足さない(和の桁あふれを避ける)。
- ボクセルの表: 番号(3 軸それぞれ 21 ビットを詰めた 64 ビット)を鍵とする開番地の表を型付きの配列で持ち、1 項目 36 バイト、負荷率 0.9 で広げる。確保したバイト数が `begin` の上限に達したら `voxelMemory` を返して表を捨てる。番号が 21 ビット(±2²⁰)に収まらない点も `voxelMemory` とする(箱を小さくするかボクセルを大きくする)。
- 代表の点: `finish` で番号を (x, y, z) の符号付きの辞書順に並べ、各ボクセルの角 + 差の和 ÷ 点の数を L の単精度の位置、色の和 ÷ 点の数を四捨五入した 8 ビットの色とし、1,000,000 点ごとの塊で返す。
- 奥行きの格子(`mesh-depth.ts`): `depthBegin` で 2,048 × 1,024 の float32(0 で初期化)と u8 を作り、行き先 `depth` の点ごとに、サイト座標の差 v = p − パノラマの位置、d = |v| が 0.5 m 以上で球の半径以下なら、`shared/mesh-grid.ts` で v の画素を求め、最小の d と点の数(255 で頭打ち)を残す。格子はサイトの軸なので、パノラマの向きを使わない。
- どの応答にも世代を載せ、世代の違う通知は捨てる(ラベルの worker と同じ約束)。worker の例外は実行の失敗とする。結果を出した後、`mesh.service.ts` は作り直した worker に結果の頂点と面を渡し、面の選択(§17.5.5)の計算をさせる。

#### 17.5.4. メッシュの層と印(`mesh-layer.ts`・`mesh-marks.ts`)

- 置き方: GLB を §14.5 のローダで読み、`Group` を記録の箱の底面の中心(サイト座標)に置いて yaw で回す。頂点の色に §14.6 の光源で陰を付ける。材質は頂点色を線形へ戻して出力で sRGB へ符号化する(`applyLitOutputEncoding` を `decodeVertexColors` 真で当てる。§14.6.1)。法線は面の法線(平らな陰)にする。クロップの切り取りを当てない。
- 描く面: 元の添字(全部の面)を保ち、`mesh-marks.ts` の `visibleFaces(deleted)` が描く面の添字と、表示の面の番号 → 元の面の番号の写しを作る。面の削除・元に戻すでは添字を書き換えるだけで、GLB を読み直さない。
- 印: 種類ごとに 1 つの `Mesh`(同じ位置の属性を共有し、その種類の印の面で削っていないものの添字、単色の材質)を、ビットの小さい順に描く(`depthFunc` は以下等しい、`polygonOffset` で本体より手前)。入切は層の表示だけを替える。
- 表示の切り替え: 「重ねる」はメッシュを点群の後に描き、`transparent` 真・`depthWrite` 偽・`depthTest` 真・不透明度は条件の値。「メッシュ」は不透明で `depthWrite` 真、点群を描かない(`CloudView` の根の表示を切る)。「点群」はメッシュの層を出さない。
- 使ったパノラマの印: §15.10.4 の印の形を使い、飛ばしたパノラマ(膜の判定に使っていない)を薄く描く。押した印は `pickMarker` で決める。
- 層は結果を出したときに 1 回作り、閉じると捨てる。点群の点の上限と保持の数えに入れない。

#### 17.5.5. 面の選択と削除

- 拾う: 拾う口(§14.6.3)を満たす `meshPickable` が、表示の面の添字のジオメトリへの最も手前の当たりの面を返し、表示の面の番号を元の面の番号へ写す。選択のモードの間はメッシュの層だけを拾う。
- クリックの選択(`mesh-select.ts`): 面の隣接(辺を共有する面。3 つ以上の面が共有する辺も隣とする)を 1 回作り(今は初めのクリックのときに主スレッドで作る。大きなメッシュで初めのクリックが止まるなら worker へ移す)、当たった面から幅優先でたどって、法線の差が 20° 以内で、面の重心が当たった点から 2 m 以内の面を集める。削った面はたどらない。
- 矩形の選択: `mesh-render.ts` で今の視点から面の番号の画像を描き、矩形の中の画素の面の番号を集める(見えている面だけになる)。
- 削る: 選んだ面を削った面にし、その番号の列を元に戻す履歴に積む。元に戻すは最後の列を戻す。選んだ面は別の `Mesh` に明るい色で描く。

#### 17.5.6. 見比べの画面と指摘の描画

- 6 面のカメラ(`mesh-faces.ts`): パノラマの位置に置いた視野 110° の正方形の透視投影で、面 f の向きと上の向きを `wideFaceDirection` の面の中心と上端の方向から決める。描いた面の画素 (a, b) の方向が `wideFaceDirection(1008, f, a, b)` と一致することを試験で確かめる(main の写真の面と同じ画素の並びにするため)。
- 描画(`mesh-render.ts`): 1,008 × 1,008 の画面外の描画先に、頂点の色と陰で描いた面(印は重ねない)と、面の番号 + 1 を RGBA の 32 ビットに入れた単色の面の番号の画像を描く。面の番号の画像は面ごとの番号を頂点に持つ添字なしのジオメトリで、要るときに作って捨てる。読み戻しは上下を反転して上の行から並べる。1 面ごとに描画のフレームを 1 つ空ける。
- 指摘の印(`mesh-pointed.ts`): 項目の箱を面の画素へ写し(×1,008 ÷ 1,000、端を含む)、面の番号の画像の箱の中の 0 でない値を集める。指摘の ID と面の番号の列を対で持ち、印のビット 8 を立てる。
- 見比べの画面(`mesh-compare-view.ts`): 写真は `mesh:pano-image` の JPEG を、パノラマの位置を中心とする内向きの球に、方向から `shared/mesh-grid.ts` と同じ式で経緯度を求めるシェーダで貼る(three の球の UV の約束に依らないため)。描画は同じカメラでメッシュの層を描く。「並べる」は描画先を左右に分けて同じカメラで 2 回描き、「重ねる」は写真の上に描画を割合で混ぜる。指摘の枠は面の箱の 4 隅の方向をカメラへ写した四角形を HTML の層に描く。

### 17.6. 処理フロー

1 回の実行(準備から結果まで):

```mermaid
sequenceDiagram
    participant S as mesh.service
    participant R as MeshRun
    participant W as mesh.worker
    participant M as MeshService
    participant T as パノラマの worker thread
    participant P as LocalProvider
    S->>S: full-res-reader の階層の段階(見積もり)
    S->>M: mesh:prepare(箱、データセット、条件、見積もり)
    M->>M: 可否・錠・箱・パノラマ・予定・ディスク・メモリ
    M-->>S: runId、パノラマ、予定
    S->>R: start(目標)
    R->>W: begin
    par 点
        loop 範囲と交わるノード
            R->>W: node(voxel)
        end
    and パノラマごと(順に)
        R->>M: mesh:pano
        M->>T: meshGrid
        M->>P: segment(語ごと)・panoDepth
        M-->>R: タイルの有無
        opt タイルが無い
            R->>W: depthBegin・node(depth)・depthEnd
            W-->>R: depth
            R->>M: mesh:pano-depth
        end
    end
    R->>W: finish
    loop 代表の点の塊
        W-->>R: chunk
        R->>M: mesh:points
    end
    R->>M: mesh:build
    M->>P: openInput・sendInputPart・closeInput
    loop 1 秒ごと
        P-->>M: JobEvent(stage、ratio)
        M-->>R: mesh:progress
    end
    M->>P: resultPart(順に)
    M->>M: 検証、mesh.svf と GLB
    M-->>R: GLB、印、距離、統計
    opt 指摘
        loop パノラマごと
            R->>R: 6 面と面の番号の画像を描く
            R->>M: mesh:compare-pano
            M->>T: meshFaces
            M->>P: meshCompare
            M-->>R: 箱と文
            R->>R: 箱の中の面に指摘の印
        end
    end
    R-->>S: 結果
```

取り消しは §17.4.1 と §17.5.2、推論の部品の中は §17.7.3。段ごとの止め方の正は機能設計 §16.10.3 の表とする。
