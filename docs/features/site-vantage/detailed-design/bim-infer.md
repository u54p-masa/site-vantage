<!-- detailed-design.md の分割パーツ(18. 部材の当てはめによるモデル化のうち 18.6〜18.13。処理の流れ・推論の部品の側・合成の部屋と数え方・定数・構造の理由・単体試験・対応関係・既知の制約)。§18〜§18.5 は bim.md。目次: ../detailed-design.md -->

### 18.6. 処理フロー

当てはめの実行(読み取りから保存まで):

```mermaid
sequenceDiagram
    participant S as bim.service
    participant B as BimRun
    participant W as bim.worker
    participant M as BimService
    participant R as bim-repository
    participant P as LocalProvider
    S->>B: start(範囲、ラベル)
    B->>B: full-res-reader の階層の段階(見積もり)
    B->>M: bim:prepare
    M->>M: 可否・錠・範囲・見積もり・空き・ラベルの版
    M-->>B: runId、origin
    B->>W: begin
    loop 範囲と交わるノード
        B->>B: cloud:read-node → 復号
        B->>W: node
        W-->>B: chunk(200 万点ごと)
        B->>M: bim:points
        M->>P: sendBimPoints → POST /v1/bim-points
    end
    B->>W: finish
    W-->>B: chunk(残り)・done
    B->>M: bim:fit
    M->>P: submit(bimFit)
    loop 1 秒ごと
        P->>P: POST /v1/job-progress
        P-->>M: JobEvent(stage、ratio)
        M-->>B: bim:progress
    end
    P-->>M: result(部材の列)
    M->>M: 形の確かめ、原点を足し戻す
    M-->>B: stats
    B->>M: bim:commit
    M->>R: update(mergeRun)
    R-->>M: 版
    M-->>B: 件数、版
    B->>S: 記録を読み直す
```

操作ごとの保存(承認・直し・移動・削除):

```mermaid
sequenceDiagram
    participant S as bim.service
    participant M as BimService
    participant R as bim-repository
    S->>S: applyChange で仮に当てて描き直す
    S->>M: bim:update(changes、version、opId)
    M->>R: update(当て直しは 1 回)
    alt 書けた
        R-->>M: 新しい版
        M-->>S: 版と部材
        S->>S: 未保存の印を外す
    else 競合・失敗
        M-->>S: 種別
        S->>S: 未保存の印を付けて変更を残す
    end
```

書き出し:

```mermaid
sequenceDiagram
    participant S as bim.service
    participant M as BimService
    participant X as bim-export
    participant P as LocalProvider
    S->>S: 未保存が無いこと
    S->>M: bim:export(format、requestId、kindNames)
    M->>X: 出す部材を集める
    X->>X: 保存のダイアログ
    M->>M: 錠を取る
    X->>X: storeys と storeyOf、GlobalId の UUID
    M->>P: submit(ifcExport か glbExport)
    P-->>M: 結果(バイト列)
    X->>X: 一時のファイル → rename
    M->>M: 錠を返す
    M-->>S: count
```

取り消しは §18.4.1 と §18.5.2、段ごとの止め方の正は機能設計 §17.11 の表とする。

### 18.7. 推論の部品の側

値の正は機能設計 §17.5(仮置きの値)。ここには段の分け方、モジュールの入出力と前提、誤りの返し方を書く。値は §18.9 の条件として要求で受け、モジュールは既定値を持たない(実行の記録に残した条件で同じ結果を出し直せるため)。

![部材の当てはめの段とモジュール](../diagrams/bim-detail-fit.png)

#### 18.7.1. モジュールと依存

`sv_inference/bim/` に置く。幾何は NumPy・SciPy と Open3D、書き出しは IfcOpenShell と trimesh だけを使う。

| モジュール | 責務(持たないもの) |
|---|---|
| `bundle.py` | 点の束の受け取り・検証・読み・消去(§18.7.2)。作業の置き場の外へ書かない |
| `fit.py` | `bimFit` の 1 要求の段取り(§18.7.3)。進みと取り消しの確かめを段の間に置く。幾何の判定を持たない |
| `progress.py`(`sv_inference/` の直下) | 要求 ID ごとの段と進み具合、取り消しの印 `CancelToken`・`Cancelled`(切り出しの `segment.py` から移し、切り出しと共有する)。`/v1/job-progress` と `/v1/cancel` が読む |
| `pre.py` | 間引き・外れ値・法線・占有の格子(§18.7.4) |
| `occupancy.py` | 5 cm の占有の格子と、線分が遮られるかの判定 `blocked(p, q)` |
| `planes.py` | 平面の RANSAC の繰り返し・領域成長・向きの分類(§18.7.5) |
| `cylinders.py` | 円柱の RANSAC・最小二乗の当て直し・塊への分け(§18.7.5) |
| `classify.py` | ラベルの割合と種類の決定(機能設計 §17.5.3 の表)。純関数 |
| `walls.py`・`openings.py`・`slabs.py`・`columns.py`・`pipes.py` | 型ごとの当てはめ(§18.7.7) |
| `evidence.py` | 残差・被覆・ラベルの一致・証拠のパノラマ・確度(§18.7.8) |
| `geom.py` | 平面の当てはめ(SVD)、面からの距離、多角形の単純化と自己交差の判定、格子の境界の追跡。純関数 |
| `shapes.py` | 部材から三角形を作る(`bim-shapes.ts` の対。§18.7.10) |
| `ifc.py` | IFC4 の組み立てと検証(§18.7.9) |
| `glb.py` | GLB の組み立て(§18.7.10) |
| `params.py` | 部材の型と受け付ける値の判定(`checkParams` の対)、要求と結果の JSON の検証。dataclass で持つ |

- `server.py`(`App.dispatch` の道の表)・`protocol.py` に §18.3.4 の 6 つの口を足し、`lanes.py` の `cpu` を取る。`probe.py` は Open3D・IfcOpenShell・trimesh の版を返し、`verify.py` は下位のコマンド `verify bim`(§18.7.11)を足す。
- 部材の型は `params.py` の dataclass(`Wall`・`Opening`・`Slab`・`Column`・`Pipe`・`Evidence`・`FittedMember`)とし、JSON との行き来は `params.py` の 1 か所に置く。pydantic は使わない(依存を増やさず、検証の規則を TS の `checkParams` と同じ形の手書きにして試験ベクトルで突き合わせるため)。

#### 18.7.2. 点の束(`bundle.py`)

- 置き場: 作業の置き場の `bim/<bundleId>/<seq>.bin`。`bundleId` は UUID の形だけを受ける。
- 受け取り: `seq` が今の最後の番号 + 1 なら書き、最後の番号と同じなら捨てて成功を返し(送り直し)、他は 400。長さが `count` × 13 でなければ 400。合計が 3,000 万点を超えたら 400。
- 閉じる: `bim-fit` の受け取りで束を閉じ、以後の `bim-points` は 400。読みは塊ごとに `np.fromfile` で float32 の (n, 3) と uint8 の (n,) にし、連結する(点を float64 にしない)。
- 消す: 要求の終わり・取り消し・失敗・`bim-drop` で `bim/<bundleId>/` を消す。起動のときに `bim/` の下を全部消す。最後の受け取りから 10 分たった開いたままの束も消す(main が落ちたときの残り)。
- 空きが足りない書き込みは 503 `disk` を返し、書きかけの塊を消す。

#### 18.7.3. 当てはめの段取りと取り消し・進み(`fit.py`)

| 段(`stage`) | 呼ぶもの | 出力 |
|---|---|---|
| `segment` | `pre.prepare` → `planes.extract` → `cylinders.extract` | 間引いた点・法線・ラベル・占有の格子、面の塊、円柱の塊、残りの点 |
| `fit` | `classify.decide` → `slabs.fit` → `columns.fit` → `walls.fit` → `openings.fit` → `pipes.fit` | 型ごとの部材(根拠を除く) |
| `evidence` | `evidence.measure` | 部材ごとの根拠と確度 |

- 型の順は床と天井を先にし(壁と柱の高さのそろえに床と天井の高さを使うため)、柱を壁の前にする(角柱にならなかった面を壁へ戻すため)。
- 取り消し: `CancelToken.check()` を、RANSAC の 100 反復ごと・塊ごと・部材ごと・前処理の 50 万点ごとに呼び、印があれば `Cancelled` を投げる。`fit.py` が受けて束を消し、503 `cancelled` を返す。
- 進み: 段の中の進み具合は、`segment` は残りの点の割合と円柱の段の済んだ割合、`fit` と `evidence` は済んだ塊・部材の割合とする。
- 乱数: Open3D の乱数(`o3d.utility.random.seed`)と NumPy の `default_rng` に要求ごとに同じ種(条件の `seed`。§18.9)を与え、同じ入力と条件で同じ結果を返す。
- 誤り: `MemoryError` は 503 `memory`、`OSError` の空きの不足は 503 `disk`、間引いた後に面も円柱も取れないときは 200 の `tooFewPoints`、部材が 0 は 200 の `ok` と空の列。他の例外は 503 `modelFailed`(本文に例外の文を載せない)。
- 返す前に全部の部材を `params.py` の判定に通す。通らない部材(当てはめの誤りで寸法が範囲の外など)は捨てて統計の `dropped` に数える。

#### 18.7.4. 前処理(`pre.py`・`occupancy.py`)

- 間引き: ボクセルの番号(1 cm の床関数)で並べ替え、ボクセルごとに最初の点を代表、ラベルはボクセルの中の最頻(同数なら小さい番号)。Open3D の `voxel_down_sample` はラベルを運べないので使わない。
- 外れ値: Open3D の `remove_statistical_outlier`(近傍 16、標準偏差 3)。
- 法線: Open3D の `estimate_normals`(半径 5 cm・最大 30 点の混合の探索)。向きは、点から最も近いパノラマの位置への向き(パノラマが無ければ範囲の中心)との内積が負なら反転する。最も近いパノラマは SciPy の `cKDTree` で引く。
- 占有の格子: 間引いた点のボクセル(5 cm)の集合。範囲の箱の外接箱に張った 3 次元の真偽の配列で持つ(3,000 万点の範囲でも 5 cm の格子は数百 MB に収まらないときがあるので、格子の数が 2 億を超えるときは占有のボクセルの番号の整列済みの配列と二分探索で持つ)。
- `blocked(p, q)`: 線分 p→q が通るボクセルを 3 次元の DDA で辿り、両端から 10 cm 以内を除いて占有のボクセルに当たれば真。

#### 18.7.5. 分割(`planes.py`・`cylinders.py`)

- 平面: 残りの点に `segment_plane`(距離・3 点・反復)を当て、当たった点が下限に満たなくなるまで繰り返す。当たった点のうち法線が平面と 15° 以内の点を、Open3D の `cluster_dbscan`(eps 5 cm、最小 1 点)で塊に分ける。塊の面積は平面の上の 5 cm の格子の点のあるセルの数 × 0.0025 m² とし、0.1 m² 未満の塊と法線の外れた点は残りの点へ戻す。
- 向き: 機能設計 §17.5.2 の 3 で分け、傾いた面は残りの点へ戻さずに捨てる(円柱の RANSAC に面の点を混ぜないため)。
- 円柱: 法線の付いた 2 点から軸(2 つの法線の外積)を、軸に直交する面へ写した 2 本の法線の直線の交点から中心と半径を決める。距離 5 mm で当たった点を数え、最も多い候補を SciPy の `least_squares` で当て直す。軸の向きの範囲で長さを求め、`cluster_dbscan` で 5 cm の塊に分け、長さと点の数の下限を満たす塊を円柱の塊とする。反復は 1 回の取り出しで 2,000 まで。
- 面の塊は `PlaneCluster`(点の番号・平面・法線・面積・水平の幅・ラベルの数え)、円柱の塊は `CylinderCluster`(点の番号・軸の点と向き・半径・軸の範囲・ラベルの数え)で持つ。

#### 18.7.6. 種類の決定(`classify.py`)

`decide(planes, cylinders, panoramas, conditions)` は塊ごとに種類と根拠のラベルの一致の割合を返す純関数で、機能設計 §17.5.3 の表を上の行から当てる。

- 床か天井かの「最も近いパノラマ」は、塊の重心から水平の距離で最も近いもの。パノラマが無ければ範囲の中心の高さで分ける。
- 「床から天井までの 80%」の床と天井は、水平の面の塊を床・天井に決めた後の、柱の軸の位置の真下と真上にある床と天井の塊の高さ。無ければ 2 m の条件だけで決める。
- 幅 1.2 m 以下の鉛直の面は、壁のラベルの割合に関わらず角柱の面の候補として `columns.fit` へ渡し、`decide` の段では壁にしない(角柱として組めるかは組んでみるまで分からないため)。ラベルはこの面の種類を変えない。
- 角柱の面の候補で角柱にならなかったものは、`columns.fit` が戻しとして返し、`walls.fit` が壁の面に加えて受ける。戻した面のラベルの一致の割合は、壁としての割合を `walls.fit` の側で求め直す。

#### 18.7.7. 型ごとの当てはめ

入力は種類の決まった塊と前処理の結果、出力は部材(`params` と、根拠に要る使った点の番号・既定値の印・凸包の印)。値と規則の正は機能設計 §17.5.4〜§17.5.8 とし、ここには手順の分け方と前提だけを書く。

- `walls.fit`: 面ごとに SVD で平面を当て直して法線を水平に直す → 点を u へ写し 5 cm の格子で区間をつなぐ → 最も長い区間を壁、他の区間は同じ面の別の壁の候補として同じ手順へ → 高さの分位点と床・天井へのそろえ → 2 面の組(向き・距離・重なり)を総当たりで探し、重なりの大きい順に 1 対 1 で組む → 基準線。組めなかった面は既定の厚みと既定値の印。
- `openings.fit`: 壁ごとに u・v の格子(5 cm)を埋まったセルで作る → 埋まっていないセルの中心から最も近いパノラマ(15 m 以内)への線分を `blocked` で確かめて抜けのセルを決める → SciPy の `ndimage.label`(4 近傍)でつなぐ → 外接の矩形の大きさと抜けの割合 → 壁の面へ切り詰め、重なりは大きいほうを残す → ラベルで種類。`v` は壁の下端からの相対で返す。
- `slabs.fit`: 点を水平へ写して 5 cm の格子 → 最大の 8 近傍のつながり → 穴を埋める(`ndimage.binary_fill_holes`)→ 境界のセルの外周を辿って多角形 → Douglas–Peucker で 5 cm に単純化 → 自己交差なら SciPy の `ConvexHull` に替えて印 → 厚みの組。
- `columns.fit`: 丸柱は円柱の塊から、角柱は角柱の面の候補の組(直交か平行・1.2 m 以内)から断面を作る → 組めた角柱ごとに、機能設計 §17.5.7 の吸いの条件に当たる残りの候補の面をその角柱の使った点に吸う → 吸われず組めなかった面を壁へ戻す。吸いは組の大きい(面の多い)角柱から先に当て、1 つの面は 1 つの角柱にだけ吸う。
- `pipes.fit`: 円柱の塊を区間にし、同じ直線の区間をまとめ、端の近さで折れ線にまとめる。3 本以上が会う点は折れ線にしない。まとめは区間を頂点とするグラフの次数で判定する。

#### 18.7.8. 確度と根拠(`evidence.py`)

- 残差: 部材の使った点の、`shapes.py` の面(壁・床・天井・角柱は平面、丸柱と配管は円柱)からの距離の RMS と 95 パーセンタイル(mm)。
- 被覆: 部材の見える面(壁は 2 面のうち点のある面、床は上面、天井は下面、柱と配管は側面)に 5 cm の格子を張り、使った点の写ったセルの割合。
- 証拠のパノラマ: 見える面の格子のセルの中心から、等間隔に 200 点までを見本にし、部材から 15 m 以内のパノラマごとに `blocked` で遮られない見本の割合を求める。値と並べ方は機能設計 §17.5.9。
- 確度は機能設計 §17.5.9 の式。ラベルの一致の割合が null のときはラベルなしの式。

#### 18.7.9. IFC(`ifc.py`)

`build_ifc(request) -> (bytes, invalid_member_ids, counts)`。IfcOpenShell の `api`(`root.create_entity`・`aggregate.assign_object`・`spatial.assign_container`・`geometry.*`・`feature.add_feature`・`feature.add_filling`・`pset.add_pset`・`pset.edit_pset`)で組み、STEP の文を直接書かない。

- 単位は `unit.assign_unit` でメートルとラジアン。表現の文脈は `Model/Body/MODEL_VIEW` と `Model/Axis/GRAPH_VIEW`。
- 形: 壁は `IfcRectangleProfileDef` を基準線の中点に置いて `IfcExtrudedAreaSolid` で高さ分押し出し、`Axis` は基準線の `IfcPolyline`。開口は壁の局所の座標に置いた矩形を厚み + 2 cm で押し出し、ドアと窓は同じ矩形の 5 cm の板。床と天井は `IfcArbitraryClosedProfileDef`、柱は矩形か `IfcCircleProfileDef`、配管の区間は円の断面を区間の向きへ押し出す(配置の z 軸を区間の向きにする)。
- 置き方: 各要素の `ObjectPlacement` は階の配置からの相対(`IfcLocalPlacement`)。座標はサイト座標のまま(階の配置は z = Elevation だけを持つ)。
- GlobalId: 要求の `guids` の UUID を `ifcopenshell.guid` の `compress` で 22 文字にする。要求に無い要素の GlobalId を作らない(`guids` が足りなければ 400)。関係とプロパティセットは §18.2.5 の決め方で親の UUID から導き、`api` が付けた乱数の GlobalId を組んだ後(検証の前)に置き換える。
- 検証: 組んだ後に `ifcopenshell.validate` を走らせ、誤りの出た実体を属する部材の ID へ引き当てて `invalid` に入れる。1 件でもあれば `schemaInvalid` でバイト列を返さない。
- 名前: `Name` は要求の `names`、`Description` は書かない。`SiteVantage_Member` の値は機能設計 §17.7.1(空の外部のキーは空の文字列)。

#### 18.7.10. GLB(`glb.py`・`shapes.py`)

- `shapes.py` は `bim-shapes.ts`(§18.5.4)と同じ作り方を Python で持つ。両者のずれは試験ベクトル `inference/tests/vectors/bim-shapes.json`(部材の入力と、頂点の数・三角形の数・外接箱・体積の期待)を vitest と pytest が両方読んで見つける。
- trimesh の `Scene` に部材ごとに 1 つのノード(名前は `names`、`extras` は `{memberId, kind}`)を置く。頂点は出す部材の外接箱の中心からの相対、根のノードの平行移動にその中心を持たせ、Z-up から Y-up へ x 軸の周りに −90° 回す。
- 色は要求の `colors`(種類 → `#rrggbb`)の不透明の材質。ドアと窓は出さない。

#### 18.7.11. 能力・確かめ・導入

- 能力: `probe.py` が返す Open3D・IfcOpenShell・trimesh の版が互換の表(機能設計 §14.2.2・§16.2.2)の組にあれば、`LocalProvider` は `requestKinds` に 3 つを入れる。CPU のみの形でも GPU を使う形でも同じ判定とする。
- `workFreeBytes`: `LocalProvider` が作業の置き場のボリュームの空きを `statfs` で求める。WSL2 の形では中の作業の置き場を `probe.py` が返す。
- 確かめ(`verify bim`): 合成の部屋(§18.8)の小さい形(壁 2 枚の角と 1 本の配管、間隔 2 cm)を当てはめ、壁 2・配管 1 が組めることと、それを IFC に書き出して検証に通ることを見る。出力は `verify sample` と同じ結果の行。`install-job.ts` は `verifySample` の段の最後にこれを流し、通らなければ導入の確かめの失敗(`verifyFailed`)。
- 配布物: `pyproject.toml` の `dependencies`(torch に依らない側)と `requirements-*.lock` に IfcOpenShell・trimesh を足す(Open3D・SciPy はメッシュ化が足す)。配布物と `manifest.json` の扱いは §15.5.2 のまま。

### 18.8. 合成の部屋と数え方

単体試験(pytest)と E2E が同じ部屋を使う。部屋の正は 1 つの定義のファイルに置き、点を作る関数と数える関数は Python に 1 つだけ持つ。

| ファイル | 中身 |
|---|---|
| `inference/tests/fixtures/bim-room.json` | 機能設計 §17.14.1 の真の要素を §18.2.1 の `params` の形で、パノラマの位置、原点、点の間隔、雑音、誤ったラベルの割合、乱数の種 |
| `inference/tests/bim_room.py` | 点とラベルを作る `generate_room`、点の束の塊にする `to_chunks`、E2E のための書き出し `dump`(コマンド行 `python -m tests.bim_room dump <出力>`) |
| `inference/tests/bim_score.py` | 数える `score_members` と、同じ部材の判定 `same_member`(`shared/bim-match.ts` の対) |
| `inference/tests/vectors/bim-match.json` | 部材の対と `sameMember` の期待。vitest と pytest が両方読む |
| `inference/tests/vectors/bim-params.json` | 部材の `params` と `checkParams` の可否の期待。vitest(`shared/bim-api.ts`)と pytest(`params.py`)が両方読む |

`generate_room(spec, *, labels, spacing=None, seed=None)`:

- 入力: 定義のファイルを読んだ値。`labels` はラベルを付けるか、`spacing` は点の間隔(既定は定義の 5 mm。速さの要る試験は 2 cm を渡す)。
- 出力: サイト座標の点(float64 の (n, 3))、ラベルの番号(uint8。`labels` が偽なら全部 0)、点の出どころ(真の要素の番号。数え方の確かめに使う)、真の要素の列。
- 面: 要素ごとに見える面(壁の内側の面、東の壁の外側の面、床の上面、天井の下面、柱と配管の側面。H 形鋼の柱はフランジ 2 枚とウェブ 1 枚の箱の外面のすべて)に間隔の格子で点を置き、ドアと窓の矩形の中の壁の点を除く。開口の側面(壁の厚みの縁)にも点を置く。
- 見え: 点ごとに、2 つのパノラマのどちらかからの線分が他の要素の形(柱・配管の円柱と角柱の箱、H 形鋼の柱の 3 つの箱)に解析的に遮られないものだけを残す。東の壁の外側の面は見えの判定をしない(廊下から見えた形)。
- 雑音: 面の法線の向きに、`default_rng(seed)` の正規分布(標準偏差は定義の値)を足す。
- ラベル: 点の出どころの要素の種類(H 形鋼の柱は定義のファイルが持つ種類。§17.14.1 では wall)にし、開口の側面と開口の縁から 5 cm の点を door・window にする。定義の割合の点を、同じ乱数で選んだ別の種類へ置き換える。

`score_members(truth, members)`:

- 組: 種類ごとに、`same_member` が真の対の費用を誤差(壁は下の基準線の誤差、他は中心の距離)、偽の対を無限大とした表を SciPy の `linear_sum_assignment` で 1 対 1 に解く。費用が無限大の組は組まない。
- 開口: 組んだ壁の中で、矩形の重なりの面積 ÷ 小さいほうの面積が 0.5 以上のものを同じく 1 対 1 で組む。
- 壁の基準線の誤差: 真の基準線の両端から、当てはめた基準線を延ばした直線への距離の大きいほう。
- H 形鋼の柱: 定義のファイルで数えの対象の外の印を持たせ、種類ごとの組には入れない。代わりに、点の出どころから H 形鋼の柱の点が使った点の過半を占める部材の列と、その中の角柱が外接の矩形と同じ部材にあたるか(残差に残ったかを含む)を返す。
- 返す値: 種類ごとの組・見逃し・偽陽性、開口の組と種類の一致、壁の誤差の列、配管の区間ごとの外径の差の列、記録だけ取る値(機能設計 §17.14.2 の「記録だけ取るもの」)。合否の判定(目標の値)は試験の側に置き、この関数は持たない。

E2E は `dump` が書いた点とラベルを `e2e/fake-ivion/catalog.ts` が `potree-encode.ts` で Potree 2 のノードに組んでサイトとして配り、数え方は E2E の終わりに書き出した記録を `bim_score.py` に渡して行う。

### 18.9. 定数

条件(`conditions`)は main の `BIM_FIT_DEFAULTS`(`shared/bim-api.ts`)が持ち、値の正は機能設計 §17.5。他は次のとおり。

| 定数 | 値 | 置き場 |
|---|---|---|
| 乱数の種 `seed` | 0 | `BIM_FIT_DEFAULTS` |
| 塊の点の上限 | 2,000,000 | `shared/bim-api.ts` |
| 送り途中の塊の上限 | 2 | `bim-run.ts` |
| 部材の読み込みの予算 | 256 MiB | `bim-run.ts` |
| worker の取り消しの猶予 | 2 秒 | `bim-run.ts` |
| 見積もりの上限・下限 | 3,000 万点・1 万点 | `shared/bim-api.ts` |
| ディスクの見積もり | 見積もり × 13 × 3 + 2 GiB、上限 10 GiB | `bim-service.ts` |
| 記録の上限 | 16 MiB・部材 10,000・実行の記録 100 | `shared/bim-api.ts` |
| `opId` の覚え | 256 件 | `bim-service.ts` |
| 円柱の分割 | 32 | `bim-shapes.ts`・`shapes.py` |
| 重なりの面積の格子の一辺 | max(0.02 m, √(面積 ÷ 250,000)) | `shared/bim-match.ts` |
| 開いたままの束の消去 | 10 分 | `bundle.py` |
| 円柱の RANSAC の反復 | 1 回の取り出しで 2,000 | `cylinders.py`(条件で受ける) |

### 18.10. なぜその構造か

方式の選択(場所・ライブラリ・意味分割・点の渡し方・表示・置き場・IFC の生成)の理由は機能設計 §17.1。ここにはプログラムの構造の判断だけを書く。

| 判断 | 採らなかった案と理由 |
|---|---|
| 部材の ID と通し番号を main の `mergeRun` だけが振る | 推論の部品が振ると、再実行で同じ部材に別の ID が付き、保存の失敗のやり直しでも ID が変わる |
| 記録を 1 文書にし、操作ごとに全体を版の条件で書く | 部材ごとの文書は実行の保存が数百回の書き込みになり、成立点が 1 つにならない(機能設計 §17.1)。当て直しを部材の `changedAt` で判定するので、別の部材への同時の変更は競合にならない |
| 当て直しの判定を部材の `changedAt` で行う | main が読んだ記録の写しを覚えて中身を比べる形は、main のメモリにサイトごとの写しを持ち続けることになる |
| 保存先の口にサイトの文書の 3 つの操作を足す | 部材の当てはめ専用の 3 つの操作は、次に同じ形の文書を足すたびに口が増える。配置の記録の形に押し込むと、配置の一覧と mmview2 の POI への写しに混ざる |
| 条件を main が作り、renderer から受けない | 条件の値は利用者が変えられず、既定の厚みは main の設定にある。renderer から受けると全部の値の範囲の検証が要る |
| 階の割り当てを main で行い、推論の部品は受けた階に置くだけ | 階の規則を TS の純関数で試せる。推論の部品が site model を解釈しなくて済む |
| 部材の形を TS と Python の 2 つに持ち、試験ベクトルでそろえる | GLB を renderer で作ると、書き出しが推論の部品の口(実行の枠・取り消し・書き出す先の扱い)と別の経路になる。IFC と GLB を同じ口で扱うため、形の作り方だけを 2 つにする |
| 同じ部材の判定を TS(本番)と Python(数え方)の 2 つに持つ | 数え方は推論の部品の単体試験で Node 無しに回したい。判定のずれは `bim-match.json` で見つける |
| 合成の部屋の点を Python だけで作り、E2E は書き出したファイルを読む | 雑音と見えの判定を 2 つの言語で同じにするのは難しい。E2E は推論の部品(Python)を必ず使うので、Python を前提にしてよい |
| 点の塊を x・y・z の列とラベルの列に分けて詰める | 1 点 13 バイトを交互に並べると float32 が 4 バイトの境にそろわず、NumPy で写しなしに読めない |
| 進みを 1 秒ごとの照会で取る | 1 要求の HTTP の中で進みを流すと、応答の署名(本文全体の SHA-256。§15.2.3)を終わりまで出せない |
| 選択をモデルと部材で 1 つにする | ギズモは 1 つで、2 つの選択があると数値の欄とギズモの対象がずれる |

### 18.11. 単体試験の分け方とカバレッジの除外

| 単位 | 対象 | 入力の作り方 |
|---|---|---|
| 型と検証 | `shared/bim-api.ts`(`checkParams`・`applyChange`・`parseBimRecord`・口の引数) | 値を直接渡す。`params.py` と共有の試験ベクトル `bim-params.json`(§18.8)を含む |
| 突き合わせ | `shared/bim-match.ts`・`bim-merge.ts`・`bim-range.ts`・`shared/bim-geometry.ts` | 部材と範囲を直接渡す。`bim-match.json` を読む |
| 保存 | `bim-repository.ts` | メモリの保存先(段 A と段 B)と失敗の差し込み。競合の当て直しの両方の分岐 |
| 実行と書き出し | `bim-service.ts`・`bim-judge.ts`・`bim-export.ts` | 偽の推論の口(`fake-provider.ts`)、偽の錠、一時のフォルダ、偽のダイアログ |
| worker | `bim-pack.ts`・`bim-protocol.ts` | 復号の出力の形の配列とラベルの列を直接渡す。原点から遠い座標と近い座標で同じ結果 |
| 段取り | `bim-run.ts` | 偽の読み取り・worker・bridge。取り消しと保存の失敗、進みの重み |
| 節の状態 | `services/bim.service.ts` | 偽の bridge と偽の `BimRun`。`bim:changed`・自分の保存の戻り・サイトの世代の切り替え |
| 形と拾う・残差・一覧・欄 | `bim-shapes.ts`・`bim-pick.ts`・`bim-residual.ts`・`bim-list.ts`・`bim-fields.ts` | 部材を直接渡す。`bim-shapes.json` を読む |
| 推論の部品 | `bundle.py`・`fit.py`・`pre.py`・`occupancy.py`・`planes.py`・`cylinders.py`・`classify.py`・型ごとの当てはめ・`evidence.py`・`ifc.py`・`glb.py`・`shapes.py`・`params.py`・`server.py` の足した口 | pytest。合成の部屋(§18.8)と、型ごとの小さな形(壁 1 面、2 面の組、開口のある壁、角柱、配管の折れ線)。IFC は IfcOpenShell の検証と web-ifc(Node の試験から読む)の両方 |

- カバレッジの目標(分岐): 純関数(`shared/bim-*.ts`・`bim-judge.ts`・`bim-range.ts`・`bim-merge.ts`・形・拾う・残差・一覧・欄・`bim-pack.ts`)は 100%、段取りと I/O を持つもの(`bim-service.ts`・`bim-repository.ts`・`bim-export.ts`・`bim-run.ts`・`bim-protocol.ts`・`services/bim.service.ts`)は 90% 以上。推論の部品は pytest-cov で 90% 以上(`classify.py`・`geom.py`・`params.py` は 100%)。値の正は単体試験仕様の `coverage_target`。
- カバレッジの除外(vitest): `bim.worker.ts`(入口)・`bim-layer.ts`・`bim-controller.ts`・`app/bim/*.ts`。除外したものの振る舞いは E2E で見る。
- pytest: Python 3.12 で、試験のファイルは `inference/tests/test_bim_<モジュール>.py`。試験用の依存は `pyproject.toml` の extra `test` に置き、torch と GPU に依らない。流し方は `npm run test:inference`(`inference/.venv`)。
- web-ifc の試験: pytest(合成の部屋の書き出し)が `inference/tests/out/bim-room.ifc` に書き、vitest がそれを読む。ファイルが無ければ skip でなく失敗にする(skip だと pytest を流し忘れた回が緑になるため)。流す順(pytest の後に vitest)は単体試験仕様の `command` に書く。`tests/out/` はコミットしない。
- 精度の試験(機能設計 §17.14.2 の見つけと誤差)は pytest で、間隔 5 mm の合成の部屋をラベルありとなしの 2 回当てはめて `score_members` で数える。

### 18.12. 対応関係

| 機能設計 | 実装対象 | 本章 |
|---|---|---|
| §17.1 | 全体の構成 | §18.1・§18.10 |
| §17.2 | `bim-run.ts`・`bim-service.ts`・`fit.py` | §18.4.1・§18.5.2・§18.6・§18.7.3 |
| §17.3 | `inference-provider.ts`・`local-provider.ts`・`server.py`・`protocol.py`・`bundle.py`・`progress.py` | §18.3.3・§18.3.4・§18.7.2・§18.7.3 |
| §17.4.1 | `bim-range.ts`・`shared/bim-geometry.ts` | §18.4.1 |
| §17.4.2 | `bim-run.ts`・`full-res-reader.ts`・`bim-service.ts` | §18.4.1・§18.5.2 |
| §17.4.3 | `bim-pack.ts`・`bim-protocol.ts` | §18.5.3 |
| §17.5.1 | `pre.py`・`occupancy.py` | §18.7.4 |
| §17.5.2 | `planes.py`・`cylinders.py` | §18.7.5 |
| §17.5.3 | `classify.py` | §18.7.6 |
| §17.5.4〜§17.5.8 | `walls.py`・`openings.py`・`slabs.py`・`columns.py`・`pipes.py` | §18.7.7 |
| §17.5.9 | `evidence.py` | §18.7.8 |
| §17.6.1・§17.6.2 | `shared/bim-api.ts`・`params.py` | §18.2.1 |
| §17.6.3 | `applyChange` | §18.2.2 |
| §17.7.1 | `ifc.py`・`bim-export.ts` | §18.4.4・§18.7.9 |
| §17.7.2 | `bim-export.ts`・`ifc.py` | §18.2.5 |
| §17.7.3 | `glb.py`・`shapes.py` | §18.7.10 |
| §17.8 | `shared/bim-api.ts`・`ipc.ts`・`preload.ts`・`bim-service.ts` | §18.3.1・§18.3.2 |
| §17.9.2・§17.9.8 | `bim-section.ts`・`bim.service.ts`・`bim-judge.ts` | §18.3.2・§18.5.1 |
| §17.9.3 | `bim-member-list.ts`・`bim-list.ts` | §18.5.7 |
| §17.9.4 | `bim-member-detail.ts`・`bim-fields.ts` | §18.5.7 |
| §17.9.5 | `bim-layer.ts`・`bim-shapes.ts`・`bim-residual.ts`・`bim-legend.ts` | §18.5.4・§18.5.5 |
| §17.9.6 | `bim-controller.ts`・`bim-pick.ts`・`model3d-controller.ts` | §18.5.6 |
| §17.9.7 | `bim-export.ts` | §18.4.4 |
| §17.10.1 | `bim-repository.ts`・`storage-provider.ts`・`local-storage.ts` | §18.2.3 |
| §17.10.2 | `bim-repository.ts`・`bim.service.ts` | §18.4.3・§18.5.1 |
| §17.10.3 | `bim-merge.ts`・`shared/bim-match.ts` | §18.4.2 |
| §17.10.4 | `bim-repository.ts` | §18.4.3 |
| §17.11・§17.11.1 | `bim-service.ts`・`bim-run.ts`・`bim-export.ts`・`run-lock.ts` | §18.4.1・§18.4.4・§18.5.2 |
| §17.12 | `bim-service.ts`(ディスク)・`bim-run.ts`(メモリ) | §18.9 |
| §17.13 | `settings-store.ts`・`settings-panel.ts` | §18.2.4 |
| §17.14 | `bim_room.py`・`bim_score.py`・`catalog.ts` | §18.8・§18.11 |
| §17.15 | 本表 | §18.12 |
| §17.16 | 本章の既知の制約 | §18.13 |

### 18.13. 既知の制約

- 点の送り方(`/v1/bim-points` と `sendBimPoints`、`bim-fit` の投入で束を閉じる形)は、取り込みのときにメッシュ化の「入力を分けて送るジョブ」(機能設計 §16.3.2 の開く・塊を送る・閉じる。site-vantage-mesh ブランチで設計中)へそろえる。そろえると `sendBimPoints`・`dropBimPoints`・`/v1/bim-points`・`/v1/bim-drop` と `bundle.py` の受け取りは共通の入力の操作に置き換わり、塊の形(§18.3.4)と束の消し方は残る。
- 階と建物の GlobalId は名前と床の高さで決まるので、IVION で階の名前・建物の名前・床の高さを変えると、次の書き出しから GlobalId が変わる。
- 輪郭の重なりの面積は格子で求めるので、輪郭の周の近くで格子の一辺ほどの誤差がある。同じ部材の判定の 50% の境にちょうど載る対は、判定が揺れうる。
- 部材の形・同じ部材の判定・`params` の判定は TS と Python に 2 つあり、試験ベクトルに無い形のずれは見つからない。
- WebGL の線の太さは 1 px に固定されるので、太い縁は選んだ部材だけを `LineSegments2` で描く。
- 残差の色・証拠のパノラマ・開口の抜けの判定の近似は機能設計 §17.16 のとおり。
