<!-- detailed-design.md の分割パーツ(20. 部材の残りの点群のオブジェクト化のうち 20.7〜20.13。推論の部品の側・合成の部屋と数え方・定数・構造の理由・単体試験・対応関係・既知の制約)。§20〜§20.6 は bim-residual.md。目次: ../detailed-design.md -->

### 20.7. 推論の部品の側

値の正は機能設計 §19.4・§19.12(仮置きの値)。モジュールは既定値を持たず、要求の `conditions`(設定の値と定数の写し)だけを使う(§18.7 と同じ理由)。

#### 20.7.1. モジュールと依存

`sv_inference/bim/` に置く。幾何は NumPy・SciPy と Open3D、ファイルは trimesh、書き出しは IfcOpenShell だけを使う。

| モジュール | 責務(持たないもの) |
|---|---|
| `objects.py` | `bimObjects` の子の入口 `run_job` と 1 要求の段取り(要求の子の中。§20.7.2)。モードごとの点の選び、段の間の取り消しと進み、結果の組み立て。幾何の判定を持たない |
| `explain.py` | 部材ごとの説明の域と、0.5 m の格子の索引 `GridIndex`(§20.7.3) |
| `clusters.py` | ボクセルの連結成分・捨てる塊・大きすぎる塊・並びと上限(§20.7.4) |
| `contact.py` | 接触を判定する面の列・接触の点・格子・足元の領域・補う点(§20.7.5) |
| `objview.py` | 膜の判定に使うパノラマの選びと、点群の奥行きの格子の作りと使い回し(§20.7.6) |
| `objmesh.py` | 塊ごとの面張り。メッシュ化の段の関数を入れ替えの値で呼び、簡略化と印の引き継ぎ・色・補完で足した面の印を行う(§20.7.7)。孫の中で動く |
| `objworker.py` | 塊の面張りの孫の入口と、子の側の呼び出し・時間切れ・作り直し(§20.7.2) |
| `naming.py` | 名前の候補・確度・根拠と、外接箱 `min_area_box`(§20.7.8)。純関数 |
| `objfiles.py` | GLB と印のファイルの書きと読み(§20.7.9)。`ifc.py`・`glb.py`・`objects.py` が使う |

- `schema.py` に `bimObjects` の見出しの検証 `parse_objects_header`(`points.format` が 2 でなければ拒む)を、`inputs.py` に形 2 の読み(float32 の (n, 3)・uint8 の (n, 3)・uint8 の (n,) と対象の GLB のバイト列)を足す。`params.py` に `bimObjects` の要求と結果の型と検証を足す。`server.py`・`protocol.py`・`input_job.py` に入力の口の接頭辞 `bim-objects` と子の `--mode bim-objects` を足す(§20.3.4)。
- 接触の面と説明の域は部材の型(`params.py` の dataclass)から作り、`shapes.py` の三角形を使わない(域は面からの距離で決まり、三角形にすると開口と折れ点で余計な縁ができるため)。

#### 20.7.2. 段取り・子と孫・取り消し・進み

| 段(`stage`) | 呼ぶもの | 出力 |
|---|---|---|
| `remove` | `explain.remove` | 残りの点の番号、部材の種類ごとの外した数 |
| `cluster` | `run`: `clusters.split`。`join`・`split`: 対象の点の選び(下記) | 塊の列(点の番号) |
| `mesh` | 塊ごとに `contact.supplement` → `objview.select` → 孫の `objmesh.build` → `naming.describe` | オブジェクトの列 |

- 要求の子: `objects.py` は入力のジョブの子(`python -m sv_inference mesh-child --mode bim-objects`。§17.7.3)の中で動く。親(`input_job.py`)は子の進みの行を進みの表へ写し、取り消しの印で子へ `cancel` の行を書き、2 秒で止まらなければ子と孫のプロセスの木を終わらせる。終わり方のコードは §17.7.3 のまま。
- 塊の面張りの孫: 子は `objworker.py` の孫を 1 つ持ち続け、塊を 1 つずつ渡す。点と補う点と奥行きの格子は作業の置き場のファイル(`np.save` と `np.memmap`)で渡し、孫は結果を同じ置き場に書く。孫が 1 つの塊の時間の上限(5 分)を超えたら終わらせて作り直し、その塊を理由 `timeout` で飛ばす。孫が例外で終わった塊は `failed`、面が 0 の塊は `empty` で飛ばす。孫は起動してライブラリ(Open3D・SciPy)を読み込んだら `ready` の 1 行を出し、子はそれを待ってから塊を渡す(読み込みの時間を塊の時間の上限に数えない)。子は孫を待つ間も 0.2 秒ごとに取り消しを確かめ、印があれば孫を終わらせて止まる。孫の環境は `childproc.child_env` に `OMP_NUM_THREADS=1` を足したもの。
- 試験の口: 孫の面張りは `mesh-child` の隠した引数 `--worker-build <ファイル>:<関数>`(孫の `--build`)で差し替えられ、`run_job` の `worker_factory` は孫の代わり(`run(task, check)`・`close()` を持つもの)を受ける。どちらも試験だけが使う。
- 対象の点(`join`・`split`): 残りの点のうち、対象の外接箱を各辺 0.1 m 広げた箱の中にあり、対象の GLB(`objfiles.read_glb`)の面からの距離(Open3D の `RaycastingScene.compute_distance`)がボクセルの大きさ以内の点。`join` は対象ごとの点の番号の和集合(同じ点は 1 つ)を 1 塊、`split` は平面の符号付きの距離が 0 以上を表、負を裏とし、どちらかが捨てる塊の点の数に満たなければ `splitTooSmall`。表と裏の点の数の多いほう(同じなら表)を `keep` にする。
- 取り消し: `CancelToken.check()` を、域の判定の部材ごと、連結の 100 万ボクセルごと、塊ごと、奥行きの格子ごとに呼ぶ。孫の中は止めない(親が終わらせる)。
- 進み: 子の進みの行 `{stage, ratio, detail}` で、`remove` は済んだ部材の割合、`cluster` は連結の済んだ割合、`mesh` は `ratio` を済んだ塊の数 ÷ 塊の総数、`detail` を塊の総数とする(§20.3.3)。
- 決まった結果: 子と孫は Open3D のスレッドの数を 1 に固定し、乱数の種を条件の `seed` と塊の通し番号から作る。点は受けた順、塊は §20.7.4 の順で処理する。
- 誤り: §18.7.3 の写しに従う。統計に飛ばした塊の数を理由ごとに残し、全部の塊を飛ばしても `ok`(空の列)で返す。

#### 20.7.3. 説明済みの点の除去(`explain.py`)

- 索引: 範囲の点を 0.5 m の立方体のセルの番号(原点からの床関数を 1 つの int64 に詰めたもの)で並べ替え、セルごとの始まりと終わりの番号を持つ。部材ごとに、部材の箱を τ だけ広げた箱が覆うセルを数え上げ、そのセルの点だけを判定する。
- 判定は部材の局所の座標で行う。値と域の正は機能設計 §19.4.3。

| 部材 | 局所の座標と判定 |
|---|---|
| 壁 | u(基準線の向き、始点から)・w(厚みの向き、基準線から)・z。−τ ≤ u ≤ 長さ + τ、下端 ≤ z ≤ 上端で、w が厚みの中か、見えた面から外へ τ 以内。見えた面が片側の壁はその側だけを広げる。door・window の矩形の中は同じ判定、opening の矩形の中は w が厚みの中の点だけを外す |
| 床・天井 | 輪郭の中(偶奇の判定)で、z が厚みの中か、部屋の側へ τ 以内 |
| 角柱 | `angle` で回した断面の矩形からの距離が τ 以内(内は 0)、下端 ≤ z ≤ 上端 |
| 丸柱 | 中心からの水平の距離が径の半分 + τ 以内、下端 ≤ z ≤ 上端 |
| 配管 | 区間ごとに軸への射影が 0〜区間の長さ、軸からの距離が外径の半分 + τ 以内 |

- 見えた面(既定値の壁): 基準線の中点から水平に最も近いパノラマの位置が w の正の側にあるか(無ければ範囲の中心。`join`・`split` は対象の外接箱を各辺 0.1 m 広げた箱を合わせた箱の中心)で決める。w の正の側は基準線の向きを +90° 回した向き。接触の判定(§20.7.5)も同じ側を使う。
- 外した点は残りの点から除くが、占有の格子と奥行きの格子(§20.7.6)は範囲の全点で作る。

#### 20.7.4. 塊の分割(`clusters.py`)

- ボクセル: 残りの点の (x, y, z) をボクセルの大きさで割った床関数の 3 つの整数を 1 つの int64 に詰め、並べ替えて重ねを除く。
- 連結: 26 近傍のうち向きの半分(13 個)のずらしごとに、ずらした番号を `np.searchsorted` で引いて辺を作り、`scipy.sparse.csgraph.connected_components` で成分にする。密な 3 次元の配列は作らない。
- 塊: 成分ごとの点の数(全解像度)が捨てる塊の点の数に満たないものを捨てる。外接箱(軸にそろえたもので足りる)の最も長い辺が 20 m を超えるもの、間引いた代表の点の見積もり(2 cm のボクセルの数)が 200 万を超えるものは `tooLarge` で飛ばす。
- 並び: 点の数の多い順、同じなら最も小さいボクセルの番号の順。200 番目より後は作らずに数える。

#### 20.7.5. 接触の判定と補う点(`contact.py`)

- 面の列: 固めた部材から平面の面を作る。面は 2 次元の座標の原点と 2 軸・部屋の側の法線・外形(多角形の列。壁は矩形から opening の矩形を除いたものを、矩形の列と除く矩形の列で持つ)と、根拠の `face` の名前(`wall+`・`wall-`・`floor`・`ceiling`・`column0`〜`column3`)を持つ。丸柱と配管の面は作らない。
- 接触の点: 塊の点ごとに面の法線の向きの距離 d が 0 < d ≤ 接触の距離で、面への射影が外形の中のもの。面の外接矩形で先に絞る。
- 格子と足元の領域: 射影を補う点の格子の間隔のセルに落とし、`scipy.ndimage.binary_closing`(3 × 3 を 1 回。隙間 2 セルまでを閉じる)の後に `scipy.ndimage.label`(8 近傍)でつなぐ。つながりごとに、そのセルに入る射影の凸包(SciPy の `ConvexHull`)を求め、中心が凸包の中かつ外形の中にあるセルを足元とする。射影が 3 点未満か一直線に並ぶつながりは、閉じた後のセルをそのまま足元とする。
- 補う点: 足元のセルの中心を面の上に置き、法線を部屋の側の逆にする。印「補った点」を付け、色を持たない。
- 返す値: 補う点の位置と法線、接している部材の ID の列(面の接触の点が接触の点の数以上の部材)、面ごとの補った点の数。

#### 20.7.6. 膜の判定のパノラマと奥行き(`objview.py`)

- 選び: 固めたパノラマのうち塊の外接箱から 15 m 以内のものを候補にし、塊の代表の点から等間隔に 200 点までを見本とし、`occupancy.py` の `blocked` で見えの割合を求める。値と並べ方は機能設計 §19.4.6。
- 占有の格子: 範囲の全点で 1 回だけ作る(§18.7.4 の `occupancy.py`)。
- 奥行きの格子: パノラマごとに、範囲の全点から機能設計 §16.4.3 の向きの約束の 2,048 × 1,024 の格子に、画素ごとの最も近い距離(float32、無い画素は 0)と点の数(u8、255 で頭打ち)を作る。作り方はメッシュ化の `DepthGridBuilder` と同じで、パノラマの位置から `DEPTH_NEAR_M`(0.5 m)未満と、上限の距離を超える点を使わず、距離は float32 に丸めた値で比べる。画素の式は `mesh/grid.py` を使う。上限の距離はパノラマの位置から範囲の箱の最も遠い角までの距離とし、範囲の点を遠さで落とさない(メッシュ化の球の 15 m は読むノードを絞るためで、オブジェクト化は範囲の点を既に全部受けているため)。最初に使う塊が出た時に子の作業の置き場へ `np.memmap` で書き(パノラマごとに 1 つのファイル `depth-<番号>.bin`。距離の float32 の後に点の数の u8)、実行の終わりまで使い回す。孫へはファイルのパスを渡す。
- 作り方のずれは、試験ベクトル `inference/tests/vectors/bim-object-depth.json`(例ごとにパノラマの位置・上限の距離・点と、画素ごとの最も近い距離と点の数の期待。上限の距離の外の点・0.5 m 未満の点・同じ画素の同じ距離の 2 点・256 点を超える画素を含む)を vitest(`DepthGridBuilder` に上限の距離をそのまま渡す)と pytest(`objview.py`)が両方読んで見つける。
- 見えるパノラマが無い塊は、孫へ膜の削除をしない旨を渡し、根拠の `membrane` を null にする。

#### 20.7.7. 塊ごとの面張り(`objmesh.py`)

入れ替えの値の正は機能設計 §19.4.6。メッシュ化の段の関数を次の順で呼ぶ。

1. 箱: 外接箱(§20.7.8)を各辺 0.1 m 広げた箱の局所の座標へ、塊の点と補う点を移す。
2. 間引きと法線: 塊の点を代表の点のボクセルで代表にし、法線を推定して向ける(写したパノラマは選んだパノラマ。どれにも写らない点は塊の重心から離れる向き)。補う点は推定に入れず、後で足す(補う点のあるボクセルにも代表の点を残す)。
3. Poisson 法と密度による削除: 深さは広げた箱の最も長い辺で決める。
4. 膜の削除: 選んだパノラマの奥行きの格子で、広げた箱へ向かう画素だけの光線を出す。
5. 切り落とし: 広げた箱の 6 面で切る。切った面の元の面の番号を受け、印を運ぶ。
6. 簡略化: 面が 3,000 を超えれば Open3D の `simplify_quadric_decimation` で 3,000 以下にする。塞いだ疑いの印は、簡略化した面の重心から最も近い元の面の印を写す。
7. 色と距離の印: 頂点の色は代表の点(補う点を除く)の最も近いもの、距離の印は面の重心から代表の点まで。
8. 補完で足した面: 面の 3 頂点それぞれの最も近い点(代表の点と補う点)がすべて補う点である面。

- 近さの探索は SciPy の `cKDTree` を代表の点と、代表と補う点の和の 2 本で持つ。
- 返す値: 頂点(外接箱の中心からの相対)・頂点の色・面・面ごとの印と距離・使った深さ・簡略化したか・膜の削除で削った面の数。

#### 20.7.8. 名前の候補・確度・外接箱(`naming.py`)

- `min_area_box(points_xy, z)`: 塊の点と補う点の水平の凸包の辺ごとに、その辺に沿った矩形の面積を求めて最小のものを採る。角を 0 以上 90° 未満に収めるときは x と y の辺を入れ替える。高さは z の最小と最大。
- 名前の候補: 塊の点のラベルの番号を `np.bincount` で数え(0 を除く)、割合が最大のものが閾値以上なら `{no, ratio}`。同じ割合なら番号の小さいほう。
- 確度と根拠: 機能設計 §19.4.7 の式と表。補った面の割合は印の付いた面の面積の和 ÷ 全体の面積。

#### 20.7.9. ファイルの組み立て(`objfiles.py`)

- `write_glb(vertices, colors, faces)`: §20.2.3 の約束の GLB を struct で書く(trimesh の書き出しは材質を持たせられず添字の幅も選べないため)。材質は白の基本色 1 つ(頂点の色を掛ける)、`COLOR_0` は正規化の u8 の 4 成分(4 成分目は 255)、添字は u16(頂点が 65,535 を超えれば u32)。頂点を併合せず、面の順を保つ。
- `write_marks(flags, distances)`: §20.2.3 の印のファイル。
- `read_glb(bytes)`: つなぐ・分けると書き出しが受けた GLB を、サイトの軸の外接箱の中心からの相対の頂点・色・面に戻す。§20.2.3 の約束(シーン・ノード・メッシュ・プリミティブが 1 つずつで三角形、ノードに変換が無い、材質 1 つまで、テクスチャなし、属性が `POSITION` と `COLOR_0` だけ、面 1〜3,000、頂点が面の 3 倍まで、添字が頂点の数より小さい、座標が有限)を確かめ、外れたら `GlbError`。`byteStride` は要素の大きさ以上を受ける(3 成分の u8 の色は 4 バイトの境に詰めて並ぶため)。`read_marks(bytes)` は TS の `parseMarks` の対。
- TS の `inspectGlb`・`parseMarks` とのずれは、試験ベクトル `inference/tests/vectors/bim-object-files.json`(小さな GLB と印のファイルの Base64 と、面の数・読めるか)を vitest と pytest が両方読んで見つける。

#### 20.7.10. IFC と GLB の書き出し(`ifc.py`・`glb.py`)

- IFC: オブジェクトごとに `root.create_entity` で `IfcBuildingElementProxy`(PredefinedType NOTDEFINED)を作り、`IfcLocalPlacement` を階の配置からの相対で外接箱の中心に置く。形は `IfcCartesianPointList3D`(置き場所からの相対)と `IfcTriangulatedFaceSet`(添字は 1 から)を要素の生成(`file.create_entity`)で組み、`IfcShapeRepresentation`(`Body`・`Tessellation`)を `geometry.assign_representation` で付ける。
- Closed: 面の辺を向きを問わずに数え、どの辺もちょうど 2 つの面に属するときだけ真。
- 色: 面ごとに 3 頂点の色の平均を各色 16 段に丸め(round(平均 ÷ 255 × 15) ÷ 15)、出てきた色の列を `IfcColourRgbList`(0〜1)、面ごとの番号(1 から)を `IfcIndexedColourMap` の `ColourIndex` にする。
- 属性・GlobalId・検証の扱い(誤りの出た実体をオブジェクトの ID へ引き当てて `invalid`)は §18.7.9 と同じ。`SiteVantage_Member` のプロパティは `MemberId`・`State`・`Confidence`・`PointCount`・`TouchingMembers`(カンマでつなぐ)・`LabelName`(無ければ空の文字列)・`PlateRecordId`・`EquipmentKey`・`PoiId`。GlobalId は要求の `guids` にオブジェクトの ID の鍵があればその UUID、無ければオブジェクトの ID。`payload` の `objects` は持たなくてよい(部材だけの要求は今の形のまま)。
- GLB: `glb.py` は `read_glb` の頂点を、外接箱の中心と出す要素の箱の中心の差だけ移し、ノード 1 つ(名前は `name`、`extras` は `{memberId, kind: 'object'}`)で加える。頂点の色を `COLOR_0` に持ち、根のノードの回しは §18.7.10 と同じ。

#### 20.7.11. 能力と確かめ

- 能力: `probe.py` が trimesh の版(`trimesh`)と、メッシュ化の面張りの子プロセスが使えるか(`bimObjects`。真偽)を返す。`LocalProvider` は trimesh の版が互換の表(`local-provider.ts` の `BIM_OBJECTS_TRIMESH`。今は 5.2.0)にあり `bimObjects` が真のときだけ `requestKinds` に `bimObjects` を入れる(`bimObjects` を返さない古い版は使えないとする)。
- 確かめ(`verify.py`): §18.7.11 の見本に、床の上の 0.3 m の立方体を 1 つ足した小さい形(間隔 2 cm)でオブジェクト化し、オブジェクトが 1 つできて底に補完で足した面があることを見る。

### 20.8. 合成の部屋と数え方

| ファイル | 中身 |
|---|---|
| `inference/tests/fixtures/bim-room-objects.json` | `bim-room.json` への足し分。機能設計 §19.13.1 の箱 A・B・C(中心・3 辺・角・接する面)、面ごとの色、箱 A のラベル名 cabinet、足すパノラマ `panoramas`(`imageId` と origin からの相対の `position`) |
| `inference/tests/bim_room.py` | `generate_room` に `boxes`(足し分)と `object_labels` を受ける引数を足す。E2E のための書き出し `dump` は `--objects` で足し分を渡し、`colors.bin`(u8 × 3)と `objectLabels.bin`(u8)も書き、`meta.json` の `panoramas` に足し分のパノラマを足して `objectLabels`(`{no, name}[]`)を載せる |
| `inference/tests/bim_object_score.py` | 数える `score_objects` |
| `inference/tests/bim_object_vectors.py` | 試験ベクトル `bim-object-files.json`・`bim-object-depth.json` を書く道具(期待値は試される関数を通さずに作る。§20.11) |
| `inference/tests/fakes/objbuild.py` | 孫の面張りの差し替え(眠る・例外・面 0・小さな閉じた形)と、孫の代わりに同じプロセスで面張りする `Inline` |

`generate_room` の足し分:

- 箱の面: 接する面(A・B の底、C の西の面)を除く面に間隔の格子で点を置き、面ごとの色を付ける。
- 隠れ: 箱の下の床と、C の裏の壁の点を作らない。他の要素と箱の面の点は、`bim-room.json` の 2 つと足し分の `panoramas` を合わせたパノラマ(`objects_panoramas(spec, boxes)`)のどれかからの線分が箱(と既存の柱)に解析的に遮られないものだけを残す。足し分を渡さないときは 2 つのパノラマだけで見る(§18.8 のまま)。
- ラベル: `object_labels` が真なら、箱 A の点にラベルの番号 1(名前 cabinet)を付け、他の点は 0。部材の種類のラベル(§18.8)とは別の列として返す。
- 足し分を渡したときは、点の色(箱は面ごとの色、他は定義の `elementColor`)と箱の面の番号の列も返す。渡さないときはどちらも持たない。
- 部材の当てはめの試験(§18.8)は足し分を渡さないので、今の部屋のまま。
- 精度の試験はオブジェクト化の要求の `panoramas` にも `objects_panoramas(spec, boxes)` を渡す。

`score_objects(truth_boxes, objects, truth_members)`:

- 組: オブジェクトの外接箱の中心が真の箱(回した直方体)の中にあるものを組む。1 つの真の箱に 2 つ以上組めたもの、組めないオブジェクトを数える。
- 外接箱: 真の箱の水平の 2 辺と高さを、組んだオブジェクトの `box.size` と比べる(水平は長い辺どうし・短い辺どうし)。
- 接触面: 補完で足した面の印の付いた面のうち、3 頂点とも真の接する面を各辺から `CONTACT_EDGE`(0.03 m。説明済みの点の閾値 `explainWall` の既定と同じ)内側へ縮めた矩形に射影が落ちる面の頂点から、真の接する面までの距離の最大。数える面が無ければ null。
- 体積: 境界の辺(1 つの面だけに属する辺)を逆向きにたどって閉じた輪に分け、輪ごとに重心の頂点から扇で塞いだ後の符号付きの体積と真の体積の差の割合。1 つの頂点から境界の辺が 2 本以上出るときは、頂点ごとに出る辺の列を持ち、使った辺を除きながらたどる(どの頂点も出る辺と入る辺の数が等しいので、辺は全部どれかの輪に入る)。trimesh の `fill_holes` は networkx を要り、推論の部品の依存に無いため使わない。
- 返す値: 組・見逃し・余り、寸法の差、接触面の距離、体積の割合、記録だけ取る値(接している部材、名前の候補、深さ、面の数 `faceCount`、時間)。合否の判定は試験の側に置く。

- IFC の書き出しの試験(合成の部屋のオブジェクトを承認して書き出す)は、1 回目の IFC を `inference/tests/out/bim-room-objects.ifc` に書く。vitest がこれを web-ifc で読む(§20.11)。
- 精度の試験は数えた値と記録だけ取る値を `inference/tests/out/bim-room-objects-score.json` に書く。
- pytest の精度の試験は、真の要素をそのまま固めた部材として渡してオブジェクト化する(当てはめの誤差を混ぜない)。部材の当てはめから続けて流す形(機能設計 §19.13.1 の手順)は E2E で、`dump` に足し分を渡して作ったサイトで行う。E2E の見本(`e2e/bim-residual.spec.ts`)は `--spacing 0.02` の部屋で、箱ごとに 1 つ組めることと外接箱の寸法(±6 cm)を見る。箱の外の余りの塊(開口の側面の点・2 cm で拾わなかった細い配管・H 形鋼の柱の残り)もオブジェクトになりうる(2026-11-04 の E2E の実測で箱の 3 つに加えて 3 つ)。

### 20.9. 定数

条件の既定は `BIM_OBJECTS_DEFAULTS`、他の値は `BIM_OBJECTS_CONSTANTS`(どちらも `shared/bim-object-api.ts`)が持ち、両方を要求の `conditions` に写す。値の正は機能設計 §19.4・§19.9.1・§19.12。プログラムの構造で決めた値は次のとおり。

| 定数 | 値 | 置き場 |
|---|---|---|
| 説明の域の索引の格子 | 0.5 m | `BIM_OBJECTS_CONSTANTS` |
| 足元の閉じ | 3 × 3 を 1 回 | `contact.py` |
| 見えの見本 | 200 点 | `BIM_OBJECTS_CONSTANTS` |
| 塊の面張りの時間の上限 | 5 分 | `BIM_OBJECTS_CONSTANTS` |
| 子の取り消しの猶予 | 2 秒 | `objects.py` |
| 印のファイルの形式の版 | 1 | `shared/bim-object-api.ts`・`objfiles.py` |
| ファイル名のハッシュの桁 | 16 | `shared/bim-object-api.ts` |
| `bim:load` の `known` の上限 | 20,000 | `shared/bim-api.ts` |
| つなぐの対象 | 2〜20 | `shared/bim-api.ts` |
| ディスクの見積もり | 見積もり × 16 × 3 + 2 GiB、上限 10 GiB | `bim-service.ts` |
| IFC の色の段 | 各色 16 | `ifc.py` |

要求の `conditions` のキーは次のとおりとする(長さは m、割合は 0〜1、時間は秒)。`BIM_OBJECTS_DEFAULTS` の 10 個は設定の `bim` の `objects` と同じキーで、`BIM_OBJECTS_CONSTANTS` とキーが重ならない。

| キー | 中身 | 値 | 置き場 |
|---|---|---|---|
| `explainWall` | 説明済みの点の閾値(壁・床・天井) | 0.03(0.01〜0.10、0.005 刻み) | `BIM_OBJECTS_DEFAULTS` |
| `explainColumn` | 説明済みの点の閾値(柱) | 0.03(0.01〜0.10、0.005 刻み) | `BIM_OBJECTS_DEFAULTS` |
| `explainPipeRatio` | 説明済みの点の閾値(配管の外径の割合) | 0.1(0.05〜0.5、0.05 刻み) | `BIM_OBJECTS_DEFAULTS` |
| `explainPipeMin` | 説明済みの点の閾値(配管の下限) | 0.01(0.005〜0.05、0.005 刻み) | `BIM_OBJECTS_DEFAULTS` |
| `voxel` | 塊の分割のボクセルの大きさ | 0.05(0.02〜0.20、0.01 刻み) | `BIM_OBJECTS_DEFAULTS` |
| `minClusterPoints` | 捨てる塊の点の数 | 500(100〜100,000、100 刻み) | `BIM_OBJECTS_DEFAULTS` |
| `contactDistance` | 接触の距離 | 0.05(0.01〜0.20、0.005 刻み) | `BIM_OBJECTS_DEFAULTS` |
| `contactPoints` | 接触の点の数 | 50(10〜1,000、10 刻み) | `BIM_OBJECTS_DEFAULTS` |
| `fillGrid` | 補う点の格子の間隔 | 0.02(0.01〜0.05、0.005 刻み) | `BIM_OBJECTS_DEFAULTS` |
| `nameRatio` | 名前の候補のラベルの割合 | 0.5(0.3〜0.9、0.05 刻み) | `BIM_OBJECTS_DEFAULTS` |
| `seed` | 乱数の種 | 0 | `BIM_OBJECTS_CONSTANTS` |
| `indexGrid` | 説明の域の索引の格子 | 0.5 | `BIM_OBJECTS_CONSTANTS` |
| `boxMargin` | 外接箱を広げる幅(面張りの範囲・つなぐと分けるの読み取り・使う部材の箱) | 0.1 | `BIM_OBJECTS_CONSTANTS` |
| `tooLargeEdge` | 大きすぎる塊の最も長い辺 | 20 | `BIM_OBJECTS_CONSTANTS` |
| `tooLargePoints` | 大きすぎる塊の代表の点の数 | 2,000,000 | `BIM_OBJECTS_CONSTANTS` |
| `maxObjects` | 1 回の実行のオブジェクトの上限 | 200 | `BIM_OBJECTS_CONSTANTS` |
| `repVoxel` | 代表の点のボクセル | 0.02 | `BIM_OBJECTS_CONSTANTS` |
| `densityQuantile` | 密度による削除の下位の割合 | 0.01 | `BIM_OBJECTS_CONSTANTS` |
| `markDistance` | 距離の印の閾値 | 0.05 | `BIM_OBJECTS_CONSTANTS` |
| `maxFaces` | 面の数の上限 | 3,000 | `BIM_OBJECTS_CONSTANTS` |
| `membraneRange` | 膜の判定の候補のパノラマの距離 | 15 | `BIM_OBJECTS_CONSTANTS` |
| `visibilitySamples` | 見えの見本 | 200 | `BIM_OBJECTS_CONSTANTS` |
| `visibleRatio` | 使うパノラマの見えの割合の下限 | 0.2 | `BIM_OBJECTS_CONSTANTS` |
| `membranePanoramas` | 使うパノラマの上限 | 8 | `BIM_OBJECTS_CONSTANTS` |
| `occupancyCell` | 占有の格子 | 0.05 | `BIM_OBJECTS_CONSTANTS` |
| `occupancySkip` | 見本の側の数えない長さ | 0.1 | `BIM_OBJECTS_CONSTANTS` |
| `depthNear` | 奥行きに使わない近さ | 0.5 | `BIM_OBJECTS_CONSTANTS` |
| `clusterTimeout` | 塊の面張りの時間の上限 | 300 | `BIM_OBJECTS_CONSTANTS` |

### 20.10. なぜその構造か

方式の選択の理由は機能設計 §19.1。ここにはプログラムの構造の判断だけを書く。

| 判断 | 採らなかった案と理由 |
|---|---|
| オブジェクトの ID を結果を受けた時点で main が振る(部材は `mergeRun` で振る) | ファイル名が ID を含むので、当ての時点で振ると競合の当て直しのたびに名前が変わり、準備を書き直すことになる。推論の部品が振ると §18.10 と同じ問題が起きる |
| ファイル名を ID と中身のハッシュで決め、移しを文書の書き込みの前に行う | 固定の名前(`<ID>.glb`)は、つなぐ・分けるで同じ名前を差し替えることになり、成立の前に古い記録が新しいファイルを指す(§14.3.5 の更新の順が要る)。中身で名前を変えれば上書きが起きず、新規と同じ順で足りる |
| 参照するファイル名を `SITE_DOCS` の関数で保存先に教える | 保存先が `bim` の JSON を解くと、文書の種類ごとに保存先の実装が増える。呼び手が参照の列を毎回渡すと、回収(起動の後に呼び手なしで走る)が参照を知れない |
| GLB を推論の部品が書き、main は見出しだけを確かめる | main で GLB を組むと、書き出しで推論の部品が同じ形を読む側と書く側が 2 つの言語に分かれる。main は保存の前の形の確かめだけで足りる |
| 印を独自のバイナリにする | JSON は面ごとの数値の列が大きく、読みで写しが要る。4 バイトの境にそろえた float32 の列は TS と NumPy で写しなしに読める |
| 塊の面張りを孫で行う | Open3D の 1 回の呼び出しは中で止められないので、1 つの塊の時間切れでその塊だけを捨てるには、その呼び出しを持つプロセスを終わらせるしかない。塊ごとに起動すると 200 回の起動の時間がかかるので、孫は持ち続けて時間切れのときだけ作り直す |
| 連結を整列した番号と疎なグラフで求める | 密な 3 次元の配列の `ndimage.label` は、階の全体(100 m 四方・5 cm)で数億のセルになる。点のあるボクセルの数に比例する形にする |
| 説明の域を部材の箱で引いた格子のセルで判定する | 点の KD 木は域が距離の球でなく箱と帯なので絞りが粗い。部材の箱は既に持っている |
| `bim:load` で renderer が持つファイル名を受ける | 記録の変更の知らせのたびに全オブジェクトの GLB を送り直すことになる。名前が中身で決まるので、名前が同じなら写しは正しい |
| つなぐ・分けるの読み取りの箱を renderer が求め、main が照合する | 見積もりは renderer が箱から求めるので、main が箱を返す形では準備が 2 往復になる。照合は §18.4.1 のクロップの照合と同じ形 |
| つなぐ・分けるの対象の GLB と結果を枠の形の塊で運び、書き出しのオブジェクトの GLB だけを JSON の Base64 にする | 入力と結果は入力を分けて送るジョブの塊の表に載せられ、Base64 の 3 分の 4 倍を避けられる。書き出しは JSON の 1 本の要求(§18.3.4)で、塊の表を持たない |
| pytest で真の要素を部材として渡す | 当てはめの見逃し・誤差がオブジェクトの数え方に混ざり、失敗の原因を分けられない |

### 20.11. 単体試験の分け方

| 単位 | 対象 | 入力の作り方 |
|---|---|---|
| 型と検証 | `shared/bim-object-api.ts`(記録の検証・`applyObjectChange`・名前・条件・`parseMarks`・`bimRecordFiles`) | 値を直接渡す。`bim-object-files.json` を読む |
| 幾何 | `shared/bim-object-geometry.ts` | 外接箱を直接渡す |
| 突き合わせと確かめ | `bim-object-merge.ts`・`bim-objects.ts` | 記録と結果を直接渡す |
| ファイルと保存 | `bim-object-files.ts`・`bim-repository.ts`・保存先の記録に属するファイル | メモリの保存先と、ローカルの保存先の一時のフォルダ。準備・移し・競合の書き直し・成立の後の削除・回収・操作 ID の 2 回目。口の共通の試験(§14.11.2)に足す |
| 実行 | `bim-service.ts`・`bim-judge.ts`・`bim-export.ts` | 偽の推論の口・偽の錠・メモリの保存先 |
| renderer | `bim-object-mesh.ts`・`bim-split-plane.ts`・`bim-object-progress.ts`・`bim-pack.ts`(形 2)・`bim-pick.ts`・`bim-list.ts`・`bim-run.ts` | 小さな GLB(ベクトルのもの)と外接箱を直接渡す |
| 推論の部品 | `explain.py`・`clusters.py`・`contact.py`・`objview.py`・`objmesh.py`・`objworker.py`・`naming.py`・`objfiles.py`・`objects.py`・`schema.py`・`inputs.py`(形 2)・`ifc.py`・`glb.py`・`server.py` の足した口 | pytest。型ごとの小さな形(壁 1 面と床の上の箱、角柱に接する箱、opening の前の点)と、箱を足した合成の部屋(§20.8)。孫の時間切れは上限を短くした条件で見る |

- カバレッジの目標(分岐): `shared/bim-object-api.ts`・`bim-object-geometry.ts`、`main/bim/bim-objects.ts`・`bim-object-merge.ts`、`renderer/bim/bim-object-mesh.ts`・`bim-split-plane.ts`・`bim-object-progress.ts` は 100%、`main/bim/bim-object-files.ts` は 90% 以上。推論の部品は `explain.py`・`clusters.py`・`contact.py`・`objview.py`・`objmesh.py`・`objworker.py`・`objects.py` を `sv_inference/bim/` の 90% 以上に含め、`naming.py`・`objfiles.py` は 100%。
- カバレッジの除外(vitest): `bim-object-layer.ts`・`bim-split-view.ts`・`app/bim/*.ts`(§18.11 と同じ扱い)。
- 奥行きの格子の TS の側は、メッシュ化の `test/renderer/mesh/mesh-depth.test.ts`(`mesh-depth.ts` の試験のファイル)にオブジェクト化の `describe` を足して `bim-object-depth.json` を読む。メッシュ化の自動の深さの試験ベクトル `mesh-depth.json` とは別のファイルである。
- 2 つの試験ベクトルは推論の部品の側(pytest の道具)が書いてコミットし、TS の側は読むだけとする。形は次のとおり(JSON。数値の配列は平らな列)。
  - `bim-object-files.json`: `{comment, glb: [...], marks: [...]}`。`glb` の要素は `{name, base64, ok, faces}` で、`ok` が真のものは `index`(16 か 32)・`colorComponents`(3 か 4)・`positions`(glTF の POSITION の値のまま)・`colors`(COLOR_0 の RGB の 0〜255。4 成分目を除く)・`indices` を持つ。`ok` が偽のものの `faces` は null。`marks` の要素は `{name, base64, ok, faces}`(`ok` が偽なら `faces` は null)。読めるものに、POSITION に (1, 2, 3) を含む GLB、添字 16 と 32 ビット、色 3 と 4 成分を含める。
  - `bim-object-depth.json`: `{comment, cases: [...]}`。要素は `{name, position, radius, points, pixels}` で、`position` は (x, y, z)、`points` は (x, y, z) を並べた列、`pixels` は点の入った画素だけを `{index, depth, count}`(`index` は `gridIndex` の値、`depth` は float32 の値を倍精度で書いたもの)で挙げる。挙げない画素は距離 0・点の数 0 とする。
- web-ifc の試験: pytest が書いた `inference/tests/out/bim-room-objects.ifc`(§20.8)を vitest が読む。部材の当てはめと同じ段取りで、ファイルが無ければ skip でなく失敗にし、流す順(pytest の後に vitest)は単体試験仕様の `command` に書く(§18.11)。
- 精度の試験(機能設計 §19.13.2)は pytest で、間隔 5 mm の部屋をラベルありとなしで流して `score_objects` で数える。

### 20.12. 対応関係

| 機能設計 | 実装対象 | 本章 |
|---|---|---|
| §19 | 全体 | §20 |
| §19.1 | 全体の構成 | §20.1・§20.10 |
| §19.2 | `bim-run.ts`・`bim-service.ts`・`objects.py` | §20.4.1・§20.5.2・§20.6・§20.7.2 |
| §19.3 | `inference-provider.ts`・`local-provider.ts`・`bim-input.ts`・`server.py`・`input_job.py`・`schema.py`・`inputs.py`・`objects.py`・`objworker.py` | §20.3.3・§20.3.4・§20.7.2・§20.7.11 |
| §19.4.1 | `bim-run.ts`・`bim-pack.ts`・`bim-service.ts` | §20.4.1・§20.5.2 |
| §19.4.2 | `bim-service.ts`・`bim-objects.ts` | §20.4.1 |
| §19.4.3 | `explain.py` | §20.7.3 |
| §19.4.4 | `clusters.py` | §20.7.4 |
| §19.4.5 | `contact.py` | §20.7.5 |
| §19.4.6 | `objview.py`・`objmesh.py` | §20.7.6・§20.7.7 |
| §19.4.7 | `naming.py` | §20.7.8 |
| §19.5.1 | `shared/bim-object-api.ts`・`params.py` | §20.2.1 |
| §19.5.2 | `naming.py`・`objfiles.py`・`bim-object-mesh.ts` | §20.2.3・§20.5.3・§20.7.8・§20.7.9 |
| §19.5.3 | `applyObjectChange` | §20.2.2 |
| §19.6.1 | `objects.py`・`shared/bim-object-geometry.ts` | §20.5.2・§20.7.2 |
| §19.6.2 | `bim-object-merge.ts`・`bim-member-list.ts` | §20.4.3・§20.5.6 |
| §19.6.3 | `bim-object-merge.ts`・`objects.py` | §20.4.3・§20.7.2 |
| §19.7 | `shared/bim-api.ts`・`ipc.ts`・`preload.ts`・`bim-service.ts` | §20.3.1・§20.3.2 |
| §19.8.1・§19.8.2 | `bim-objectify-section.ts`・`bim.service.ts`・`bim-object-progress.ts` | §20.5.1・§20.5.2 |
| §19.8.3 | `bim-member-list.ts`・`bim-list.ts` | §20.5.6 |
| §19.8.4 | `bim-object-detail.ts` | §20.5.6 |
| §19.8.5 | `bim-object-layer.ts`・`bim-object-mesh.ts`・`bim-pick.ts` | §20.5.3・§20.5.4 |
| §19.8.6 | `bim-split-plane.ts`・`bim-split-view.ts`・`bim-split-bar.ts` | §20.5.5 |
| §19.8.7 | `bim-section.ts`・`bim-judge.ts` | §20.3.2 |
| §19.9.1 | `shared/bim-object-api.ts`・`storage-provider.ts` | §18.2.3・§20.2.3・§20.2.4 |
| §19.9.2 | `bim-object-files.ts`・`local-storage.ts`・`local-staging.ts` | §18.2.3・§20.4.4 |
| §19.9.3 | `bim-object-merge.ts`・`shared/bim-object-geometry.ts` | §20.4.3 |
| §19.9.4 | `bim-repository.ts`・`applyObjectChange` | §20.2.2・§20.4.4 |
| §19.10.1 | `ifc.py`・`bim-export.ts` | §20.4.5・§20.7.10 |
| §19.10.2 | `glb.py` | §20.7.10 |
| §19.11.1 | `objects.py`・`bim-object-progress.ts` | §20.5.2・§20.7.2 |
| §19.11.2 | `bim-service.ts`・`bim-run.ts`・`objects.py` | §20.4.1・§20.6・§20.7.2 |
| §19.12 | `settings-store.ts`・`bim/bim-settings.ts`・`shared/bim-object-api.ts` | §20.2.4・§20.9 |
| §19.13 | `bim_room.py`・`bim_object_score.py` | §20.8・§20.11 |
| §19.14 | 本表 | §20.12 |
| §19.15 | 本章の既知の制約 | §20.13 |

### 20.13. 既知の制約

- オブジェクト化は、メッシュ化の段の関数の、切り落としが切った面の元の面の番号を返すこと(`clip_to_box`)、法線の推定と向けが受けた法線の点を固定して呼べること(`fixed`)、膜の削除が光線を出す画素を絞れること(`rays`)に依る。これらの形を変えるときは塊ごとの面張り(§20.7.7)も合わせる。
- 点群の奥行きの格子の作り方は TS(`mesh-depth.ts`)と Python(`objview.py`)の 2 つにあり、試験ベクトルに無い形のずれは見つからない。
- 書き出しの要求はオブジェクトの GLB を Base64 で載せるので、上限の大きさのオブジェクトでおよそ 250 個を超えると本文の 64 MiB に収まらず `tooLarge` になる。
- 簡略化の後の塞いだ疑いの印は最も近い元の面から写すので、簡略化で大きく形の変わった所では印の範囲がずれうる。
- 足元の領域の凸包が作れないつながり(3 点未満・一直線)は、閉じたセルだけを補うので底が細くなる。
- 名前の文字数はコードポイントで数えるので、結合文字を含む名前は見た目より多く数える。
- ラベルを 255 件まで読むので、ラベルの多いサイトでは renderer の点の指しのメモリが増える。
- 機能設計 §19.15 の制約(足元の凸包・丸柱と配管・ラベルの数え方・つなぐと分けるの点の決め方・面の数の上限・回収の 24 時間・奥行きの範囲)はそのまま受ける。
