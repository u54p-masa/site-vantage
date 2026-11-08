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
        M->>M: 作業の置き場の points.f32・kinds.u8 へ足す
    end
    B->>W: finish
    W-->>B: chunk(残り)・done
    B->>M: bim:fit
    M->>P: openInput(bimFit) → POST /v1/bim-open
    loop 32 MiB ごと
        M->>P: sendInputPart → POST /v1/bim-part
    end
    M->>P: closeInput → POST /v1/bim-close(子が動く)
    loop 1 秒ごと
        P->>P: POST /v1/job-progress
        P-->>M: JobEvent(stage、ratio)
        M-->>B: bim:progress
    end
    P-->>M: result({parts, totalBytes, sha256})
    loop 塊ごと
        M->>P: resultPart → GET /v1/bim-result
    end
    M->>M: 枠の見出しの形の確かめ、原点を足し戻す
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
| `schema.py` | `bimFit` の見出しの検証 `parse_fit_header`(未知のキー・塊の表の隙間・長さの不一致・上限の超えは `SchemaError`)。`input_job.py` の `PARSERS` が呼ぶ(§18.7.2) |
| `inputs.py` | ジョブの置き場の `input.bin` から塊の表で点と種類を読む(§18.7.2)。置き場の外へ書かない |
| `fit.py` | `bimFit` の子の入口 `run_job` と 1 要求の段取り(§18.7.3)。進みの行と取り消しの確かめを段の間に置き、結果を `result.svf` に書く。幾何の判定を持たない |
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

- 共通の部品はメッシュ化のものを使う: 入力のジョブと寿命は `input_job.py`、子の起動・取り消し・終わり方は `mesh/child.py`(§17.7.3)、要求 ID ごとの進みと取り消しの印 `CancelToken`・`Cancelled` は `progress.py`、通り道は `lanes.py`。`server.py`・`protocol.py` に §18.3.4 の口を足し、`probe.py` は IfcOpenShell・trimesh の版を返し、`verify.py` は下位のコマンド `verify bim`(§18.7.11)を足す。
- 部材の型は `params.py` の dataclass(`Wall`・`Opening`・`Slab`・`Column`・`Pipe`・`Evidence`・`FittedMember`)とし、JSON との行き来は `params.py` の 1 か所に置く。pydantic は使わない(依存を増やさず、検証の規則を TS の `checkParams` と同じ形の手書きにして試験ベクトルで突き合わせるため)。

#### 18.7.2. 入力のジョブと点の読み(`schema.py`・`inputs.py`)

- 置き場・開く・塊・閉じる・寿命・消し方は `input_job.py` の規則(§17.7.2)のまま。種類 `bimFit` の見出しは `schema.py` が検証し、点の数が 3,000 万を超える・`points.format` が 1 でない・`panoramas` が 10,000 件を超えるものも 400 にする。
- 閉じた後、`input_job.py` が `cpu` の席を取って子 `python -m sv_inference mesh-child --job <置き場> --threads <n> --mode bim-fit` を起動する(`--threads` は見出しの `threads`)。
- 読み: `inputs.py` は `input.bin` を塊の表の `positions`・`kinds` の位置で `np.memmap` し、float32 の (n, 3) と uint8 の (n,) を返す(点を float64 にしない。写しを作らずに前処理へ渡す)。
- 空きの不足の書き込みは `input_job.py` の 503 `disk`(開くときの「`totalBytes` + 2 GiB」の確かめを含む)。

#### 18.7.3. 当てはめの段取りと取り消し・進み(`fit.py`)

| 段(`stage`) | 呼ぶもの | 出力 |
|---|---|---|
| `segment` | `pre.prepare` → `planes.extract` → `planes.edge_points` → `cylinders.extract` | 間引いた点・法線・ラベル・占有の格子、面の塊、円柱の塊、残りの点 |
| `fit` | `classify.decide` → `slabs.fit` → `columns.fit` → `walls.fit` → `walls.absorb_slabs` → `openings.fit` → `pipes.fit` | 型ごとの部材(根拠を除く) |
| `evidence` | `evidence.measure` | 部材ごとの根拠と確度 |

- 型の順は床と天井を先にし(壁と柱の高さのそろえに床と天井の高さを使うため)、柱を壁の前にする(角柱にならなかった面を壁へ戻すため)。
- 取り消し: 子は標準入力の `cancel` の行で自分の `CancelToken` に印を付け(§17.7.3)、`CancelToken.check()` を、RANSAC の 100 反復ごと・塊ごと・部材ごと・前処理の 50 万点ごとに呼ぶ。印があれば `Cancelled` を投げて終わり方 12 で終わる。Open3D の 1 回の呼び出しの中では止まらないので、2 秒で終わらなければ親が子の木を終わらせる。
- 進み: 子は段が変わるたびと段の中の区切りで標準出力に `{stage, ratio}` の行を書く(`detail` を使わない)。段の中の進み具合は、`segment` は残りの点の割合と円柱の段の済んだ割合、`fit` と `evidence` は済んだ塊・部材の割合とする。
- 乱数: Open3D の乱数(`o3d.utility.random.seed`)と NumPy の `default_rng` に要求ごとに同じ種(条件の `seed`。§18.9)を与え、同じ入力と条件で同じ結果を返す。
- 誤り: `MemoryError` は終わり方 10(`failure` の `resource`・`memory`)、`OSError` の空きの不足は 11(`resource`・`disk`)、他の例外は `modelFailed`(例外の文を親へ渡さない)。間引いた後に面も円柱も取れないときは結果の `status` を `tooFewPoints`、部材が 0 は `ok` と空の列にして、どちらも終わり方 0 で結果を書く。
- 返す前に全部の部材を `params.py` の判定に通す。通らない部材(当てはめの誤りで寸法が範囲の外など)は捨てて統計の `dropped` に数える。
- `run_job(job_dir, threads, emit, token)` は終わり方の値を返し、例外を外へ出さない。`main` は `mesh-child --mode bim-fit` の本体で、`emit` を標準出力の行にする。
- 結果の見出し: `{status, members, stats, libs}`。`stats` は `{points, downsampled, planes, cylinders, counts: {wall, floor, ceiling, column, pipe}, unused, dropped, durationMs}`(`unused` は部材にしない円柱の塊の数)、`libs` は `open3d`・`numpy`・`scipy` の版。

#### 18.7.4. 前処理(`pre.py`・`occupancy.py`)

- 間引き: ボクセルの番号(1 cm の床関数)で並べ替え、ボクセルごとに最初の点を代表、ラベルはボクセルの中の最頻(同数なら小さい番号)。Open3D の `voxel_down_sample` はラベルを運べないので使わない。
- 外れ値: 近い 16 点との距離の平均が、全体の平均 + 3 × 標準偏差を超える点を除く(SciPy の `cKDTree`)。しきい値はボクセルの一辺の 2 倍(`OUTLIER_FLOOR`)を下限にする。ボクセルの境と面の位置の重なりで面ごとの代表の点の密度が 2 倍ほど違い、ばらつきの小さい点群では平均 + 3 × 標準偏差が密度の低い面(合成の部屋の H 形鋼のウェブ)の点を外れ値にしてしまうため(Open3D の `remove_statistical_outlier` は下限を持たない)。
- 法線: Open3D の `estimate_normals`(半径 5 cm・最大 30 点の混合の探索)。向きは、点から最も近いパノラマの位置への向き(パノラマが無ければ範囲の中心)との内積が負なら反転する。最も近いパノラマは SciPy の `cKDTree` で引く。
- 占有の格子: 間引いた点のボクセル(5 cm)の集合。範囲の箱の外接箱に張った 3 次元の真偽の配列で持つ(3,000 万点の範囲でも 5 cm の格子は数百 MB に収まらないときがあるので、格子の数が 2 億を超えるときは占有のボクセルの番号の整列済みの配列と二分探索で持つ)。
- `blocked(p, q)`: 線分 p→q が通るボクセルを 3 次元の DDA で辿り、両端から 10 cm 以内を除いて占有のボクセルに当たれば真。`first_hit_many` は最初に当たったボクセルの入りと出の中点までの始点からの距離(当たらなければ inf)。

#### 18.7.5. 分割(`planes.py`・`cylinders.py`)

- 平面: 残りの点に `segment_plane`(距離・3 点・反復。反復は 100 回ずつに分けて当て、当たりの最も多い平面を採る)を当て、当たった点が下限に満たなくなるまで繰り返す。当たった点は束から外す(戻した点は円柱の段の入力で、平面の段には戻さない)。当たった点のうち法線が平面と 15° 以内の点を、Open3D の `cluster_dbscan`(eps 5 cm、最小 1 点)で塊に分ける。塊の面積は平面の上の 5 cm の格子の点のあるセルの数 × 0.0025 m² とし、0.1 m² 未満の塊と法線の外れた点は残りの点へ戻す。
- 曲面の帯: 塊の平面の中の 2 つの主軸のそれぞれで、点の法線の傾きを位置の一次式で当て、塊の広がりの中で法線が回る角(傾き × 広がり)の大きいほうが 15°(`PLANE_TURN_DEG`)を超える塊は、円柱の接する面の帯として残りの点へ戻す(向きの判定の前に当てる)。間引いた 1 cm の点では丸柱と配管の接する面の帯が下限の点の数を超え、壁や角柱の面になってしまうため。面の縁の法線の曲がりは塊の幅に比べて狭く、この角を超えない。
- 向き: 機能設計 §17.5.2 の 3 で分け、傾いた面は残りの点へ戻さずに捨てる(円柱の RANSAC に面の点を混ぜないため)。
- 表の向き: 塊の法線は、塊の見本(200 点まで)から面の表と裏のそれぞれの側のパノラマへの線分のうち、占有の格子で遮られない(両端から 7.5 cm(`SIDE_MARGIN`)を除く)ものの多い側へ向ける。点の法線は最も近いパノラマの側へそろえてあり、壁を両側から見たとき裏の面も近い側のパノラマへ向いてしまうため(厚み 12 cm の壁の裏の面に当てるので、除きを 10 cm より短くする)。
- 面の縁の点: `edge_points` は、残りの点のうち、ある塊の点から 5 cm 以内でその塊の平面から 1 cm 以内の点(稜線で法線が曲がった縁の点)に印を付け、`fit.py` は印の点を円柱の段へ渡さない(凸の稜線を細い円柱にしないため)。
- 円柱: 法線の付いた 2 点から軸(2 つの法線の外積)を、軸に直交する面へ写した 2 本の法線の直線の交点から中心と半径を決める。当たりは、軸からの距離が半径から 5 mm 以内で、法線が軸から外へ向く向きと 30°(`NORMAL_DEG`)以内の点とする(凹の角を円柱にしないため)。候補の数えは束から選んだ 2 万点までで行う。最も多い候補を SciPy の `least_squares` で当て直して当たりを数え直す(3 回。当て直しには幅 2 倍の帯の当たりを使う)。半径からの距離が 5 mm 以内の点(法線を問わない)を束から外し、`cluster_dbscan` で 5 cm の塊に分け、塊ごとに当て直して、長さと点の数の下限を満たし、軸の周りの角の広がり(360° から角の並びの最も大きい隙間を引いたもの)が 90°(`SPAN_DEG`)以上の塊を円柱の塊とする(平らな面の帯は 60° を超えない)。反復は 1 回の取り出しで 2,000 まで。
- 面の塊は `PlaneCluster`(点の番号・平面・法線・面積・水平の幅・ラベルの数え)、円柱の塊は `CylinderCluster`(点の番号・軸の点と向き・半径・軸の範囲・ラベルの数え)で持つ。

#### 18.7.6. 種類の決定(`classify.py`)

`decide(planes, cylinders, panoramas, conditions)` は塊ごとに種類と根拠のラベルの一致の割合を返す純関数で、機能設計 §17.5.3 の表を上の行から当てる。

- 床か天井かの「最も近いパノラマ」は、塊の重心から水平の距離で最も近いもの。パノラマが無ければ範囲の中心の高さで分ける。
- 「床から天井までの 80%」の床と天井は、水平の面の塊を床・天井に決めた後の、柱の軸の位置の真下と真上にある床と天井の塊の高さ。無ければ 2 m の条件だけで決める。
- 幅 1.2 m 以下の鉛直の面は、壁のラベルの割合に関わらず角柱の面の候補として `columns.fit` へ渡し、`decide` の段では壁にしない(角柱として組めるかは組んでみるまで分からないため)。ラベルはこの面の種類を変えない。
- 角柱の面の候補で角柱にならなかったものは、`columns.fit` が戻しとして返し、`walls.fit` が壁の面に加えて受ける。戻した面のラベルの一致の割合は、壁としての割合を `walls.fit` の側で求め直す。

#### 18.7.7. 型ごとの当てはめ

入力は種類の決まった塊と前処理の結果、出力は部材(`params` と、根拠に要る使った点の番号・既定値の印・凸包の印)。値と規則の正は機能設計 §17.5.4〜§17.5.8 とし、ここには手順の分け方と前提だけを書く。

- `walls.fit`: 面ごとに SVD で平面を当て直して法線を水平に直す(塊の表の向きの側)→ 点を u へ写し 5 cm の格子で区間をつなぐ → 最も長い区間を壁、他の区間は同じ面の別の壁の候補として同じ手順へ → 高さの分位点と床・天井へのそろえ → 2 面の組(向き・距離・重なり。2 面の裏どうしが向き合う並びだけ)を総当たりで探し、重なりの大きい順に 1 対 1 で組む → 基準線。組めなかった面は既定の厚みと既定値の印。区間のつなぎの切れ目は点どうしの間で測る。最後に、短い壁から順に、点の 90% 以上が長い壁の箱(基準線の矩形と下端〜上端を 5 cm 広げたもの)に入るものをその壁の使った点に吸って壁にしない(開口の側面・壁の厚みの中の小さな面)。`absorb_slabs` は同じ条件で壁の箱に入る床・天井の部材(開口の上と下の縁)を壁に吸う。吸いの 5 cm と 90% は条件の `prismAbsorbMargin`・`prismAbsorbRatio` を使う。
- `openings.fit`: 壁ごとに u・v の格子(5 cm)を埋まったセルで作る → 埋まっていないセルの中心から、15 m 以内のパノラマ(近い順に 8 つまで。`OPENING_PANORAMAS`)のどれかへの線分(始点はそのパノラマの側の面の上)が `blocked` で遮られなければ抜けのセルとする → `bridge_gaps` で行と列のそれぞれの抜けのセルの間の隙間を閉じる(埋まっていないセルに限る。幅は機能設計 §17.5.5。遮りの広がりはセルを遮ったパノラマごとに `first_hit_many` の距離から求めた最大)→ SciPy の `ndimage.label`(4 近傍)でつなぐ → 外接の矩形の大きさと抜けの割合 → 壁の面へ切り詰め、重なりは大きいほうを残す → ラベルで種類(矩形を 5 cm 広げた中で、壁の中心の面から ±(厚み/2 + 5 cm)の点。ラベルの付いた点が 10% に満たなければ opening)。`v` は壁の下端からの相対で返す。開口の `id` は壁の順番と開口の順番から決めた UUIDv5(`OPENING_NAMESPACE`)で、同じ入力で同じ値になる(部材の中で重ならない。GlobalId の名前空間は部材の ID なので、部材をまたいで同じ値でも重ならない)。
- `slabs.fit`: 点を水平へ写して 5 cm の格子 → 最大の 8 近傍のつながり → 穴を埋める(`ndimage.binary_fill_holes`)→ 境界のセルの外周を辿って多角形 → Douglas–Peucker で 5 cm に単純化 → 自己交差なら SciPy の `ConvexHull` に替えて印 → 厚みの組(重なりは穴を埋めたセルの、小さいほうに対する割合)。床を面積の大きい順に先に当て、次に天井を当てる。厚みを測った相手の面はその部材の使った点に入れ、別の部材にしない。
- `columns.fit`: 丸柱は円柱の塊から、角柱は角柱の面の候補の組から断面を作る。候補の面を、直交(5° 以内)で水平の線分の間が 10 cm 以内のもの、平行で同じ向きで線分の間が 10 cm 以内のもの、平行で逆向きで裏どうしが向き合い(間に中身がある並び)面の距離が 1.2 m 以内で水平の広がりが重なるものでつなぎ(どれも点の高さの範囲が長いほうの 50%(`PRISM_HEIGHT_OVERLAP`)以上重なる面に限る)、つながりごとに最も幅の広い面の法線を軸 a、直交する向きを軸 b とする。±a・±b の 4 つの向きごとに最も外の面を選んで組(2〜4 面)とし、a と b の両方の向きの面が無ければ角柱にしない。断面は組の点の a・b の外接の矩形(H 形鋼の柱では両フランジとウェブの組が外接の矩形になる)、向きは a の水平の角(−π/2 より大きく π/2 以下)→ 組めた角柱ごとに、機能設計 §17.5.7 の吸いの条件に当たる残りの候補の面をその角柱の使った点に吸う → 吸われず組めなかった面を壁へ戻す。吸いは組の大きい(面の多い)角柱から先に当て、1 つの面は 1 つの角柱にだけ吸う。
- `pipes.fit`: 円柱の塊を区間にし、同じ直線の区間をまとめ、端の近さで折れ線にまとめる。3 本以上が会う点は折れ線にしない。まとめは区間を頂点とするグラフの次数で判定する。

#### 18.7.8. 確度と根拠(`evidence.py`)

- 残差: 部材の使った点(吸った面の点を除く)の、`shapes.py` の面(壁・床・天井・角柱は平面、丸柱と配管は円柱)からの距離の RMS と 95 パーセンタイル(mm)。
- 被覆: 部材の見える面(壁は 2 面のうち点のある面、床は上面、天井は下面、柱と配管は側面)に 5 cm の格子を張り、使った点(吸った面の点を除く)の写ったセルの割合。壁の開口の矩形の中のセルは数えない。
- 証拠のパノラマ: 見える面の格子のセルの中心から、等間隔に 200 点までを見本にし(点の写ったセル。無ければ全部のセル)、見本への最短の距離が 15 m 以内のパノラマごとに `blocked` で遮られない見本の割合を求める。値と並べ方は機能設計 §17.5.9。
- 確度は機能設計 §17.5.9 の式。ラベルの一致の割合が null のときはラベルなしの式。

#### 18.7.9. IFC(`ifc.py`)

`build_ifc(request) -> (bytes, invalid_member_ids, counts)`。IfcOpenShell の `api`(`root.create_entity`・`aggregate.assign_object`・`spatial.assign_container`・`geometry.*`・`feature.add_feature`・`feature.add_filling`・`pset.add_pset`・`pset.edit_pset`)で組み、STEP の文を直接書かない。

- 単位は `unit.assign_unit` でメートルとラジアン。表現の文脈は `Model/Body/MODEL_VIEW` と `Model/Axis/GRAPH_VIEW`。
- 形: 壁は `IfcRectangleProfileDef` を基準線の中点に置いて `IfcExtrudedAreaSolid` で高さ分押し出し、`Axis` は基準線の `IfcPolyline`。開口は壁の局所の座標に置いた矩形を厚み + 2 cm で押し出し、ドアと窓は同じ矩形の 5 cm の板。床と天井は `IfcArbitraryClosedProfileDef`、柱は矩形か `IfcCircleProfileDef`、配管の区間は円の断面を区間の向きへ押し出す(配置の z 軸を区間の向きにする)。
- 置き方: 各要素の `ObjectPlacement` は階の配置からの相対(`IfcLocalPlacement`)。座標はサイト座標のまま(階の配置は z = Elevation だけを持つ)。
- GlobalId: 要求の `guids` のキーは `project`・`site`・`building:<建物名>`・`storey:<階の key>`・`<部材の ID>`・`<部材の ID>/opening:<開口の ID>`・`<部材の ID>/fill:<開口の ID>`(door・window だけ)・`<部材の ID>/segment:<区間の番号>` で、階の key は main が振る `s<階の番号>`。その UUID を `ifcopenshell.guid` の `compress` で 22 文字にする。要求に無い要素の GlobalId を作らない(`guids` が足りなければ 400)。関係とプロパティセットは §18.2.5 の決め方で親の UUID から導き、`api` が付けた乱数の GlobalId を組んだ後(検証の前)に置き換える。
- 検証: 組んだ後に `ifcopenshell.validate` を走らせ、誤りの出た実体を属する部材の ID へ引き当てて `invalid` に入れる。1 件でもあれば `schemaInvalid` でバイト列を返さない。
- 名前: `Name` は要求の `names`(配管の区間は部材の名前)、`Description` は書かない。`SiteVantage_Member` は `MemberId`・`State`・`Confidence`・`ThicknessSource`(`measured` か `default`)・`PlateRecordId`・`EquipmentKey`・`PoiId`(空の外部のキーは空の文字列)、配管の区間は `SegmentIndex` を足す。配管は部材の ID の要素を作らず、区間ごとの `IfcPipeSegment` だけを作る。
- 結果の `counts` は `IfcWall`・`IfcSlab`・`IfcCovering`・`IfcColumn`・`IfcPipeSegment`・`IfcOpeningElement`・`IfcDoor`・`IfcWindow` の数。検証の誤りは `ifcopenshell.validate` の `json_logger` の `error` の行の実体で、部材ごとに作った実体の番号の範囲で引き当てる。
- 口(`server.py`): 本文 `{requestId, payload}` を受け、`cpu` の席を取れなければ 409 `busy`。応答の見出しは `ifcExport` が `{status, invalid, counts}`(`ok` のとき塊 1 つ)、`glbExport` が `{count}` と塊 1 つ。取り消しは 503 `cancelled`、`MemoryError` は 503 `memory`、他は 503 `modelFailed`。`payload` の形の誤りと `guids` の欠けは 400。

#### 18.7.10. GLB(`glb.py`・`shapes.py`)

- `shapes.py` は `bim-shapes.ts`(§18.5.4)と同じ作り方を Python で持つ。両者のずれは試験ベクトル `inference/tests/vectors/bim-shapes.json`(`{cases: [{name, member, expect: {vertices, triangles, bbox: {min, max}, volume}}]}`。`member` は `{kind, params}`、外接箱は原点 0 の頂点の、体積は三角形の符号付きの体積の和(外向きの巻きで正)。5 種類・開口のある壁・角柱と丸柱を含む)を vitest と pytest が両方読んで見つける。形の数え方は両者で次にそろえる: 箱は頂点 8・三角形 12(壁は開口の u と v の境で切った格子の矩形ごとに 1 つ)、円柱の 1 区間は頂点 64(32 の輪を 2 つ。中心の頂点を置かない)・三角形 124(側面 64 と、端の面ごとに扇の 30)、床と天井は輪郭の頂点 n で頂点 2n・三角形 2(n − 2) + 2n。
- trimesh の `Scene` に部材ごとに 1 つのノード(名前は `names`、`extras` は `{memberId, kind}`)を、根のノード `SiteVantage` の子として置く。`payload` は `{members, names, colors}`。頂点は出す部材の外接箱の中心からの相対、根のノードの平行移動にその中心を持たせ、Z-up から Y-up へ x 軸の周りに −90° 回す。
- 色は要求の `colors`(種類 → `#rrggbb`)の不透明の材質。ドアと窓は出さない。

#### 18.7.11. 能力・確かめ・導入

- 能力: `probe.py` の出力の `open3d`(§17.7.12)と、足す `ifcopenshell`・`trimesh`(読み込めなければ null)の版が互換の表(機能設計 §14.2.2・§16.2.2)の組にあれば、`LocalProvider` は `requestKinds` に 3 つを入れる。CPU のみの形(`variant` が `cpu`)でも GPU を使う形でも同じ判定とする。
- `workFreeBytes`・`ramMiB`: `probe.py` が返す作業の置き場(`work/`)の空きと PC のメモリの総量(§17.7.12)を使う。`workFreeBytes` はディスクの確かめ(§18.4.1)、`ramMiB` は可否の `cpuFormUnusable`(§18.3.2)に使う。
- 確かめ(`verify bim`): 合成の部屋(§18.8)の小さい形(壁 2 枚の角と 1 本の配管、間隔 2 cm)を `bimFit` の子と同じ入口で当てはめ、壁 2・配管 1 が組めることと、それを IFC に書き出して検証に通ることを見る。段とモデルを使わない。出力は `verify sample` と同じ結果の行(通れば `{event: 'result', ok: true, kind: 'bim', walls, pipes, seconds}`、通らなければ `{event: 'error', kind}` で、`kind` は数が違えば `bimMismatch`、IFC の検証の誤りは `bimInvalid`、子の終わり方は `memory`・`disk`・`bimFailed`)。点は `verify.py` の `bim_sample_points` が作り(配布物に試験の部品を入れないため)、条件は `BIM_SAMPLE_CONDITIONS`(§18.9 の既定)。`install-job.ts` は見本の確かめの最後(GPU を使う形は段ごとの `verify sample` の後、CPU のみの形は `verify mesh-sample` の後)にこれを 1 回流し、通らなければ導入の確かめの失敗(`verifyFailed`)。前の見本が失敗したときは流さない。
- 配布物: `pyproject.toml` の `dependencies`(torch に依らない側)と、両方の形の `requirements-*.lock`(CPU のみの形の `requirements-cpu-*.lock` を含む)に IfcOpenShell・trimesh を足す。配布物と `manifest.json` の扱いは §15.5.2・§17.7.12 のまま。

### 18.8. 合成の部屋と数え方

単体試験(pytest)と E2E が同じ部屋を使う。部屋の正は 1 つの定義のファイルに置き、点を作る関数と数える関数は Python に 1 つだけ持つ。

| ファイル | 中身 |
|---|---|
| `inference/tests/fixtures/bim-room.json` | 機能設計 §17.14.1 の真の要素を §18.2.1 の `params` の形で、パノラマの位置、原点、点の間隔、雑音、誤ったラベルの割合、乱数の種 |
| `inference/tests/bim_room.py` | 点とラベルを作る `generate_room`、`bimFit` のジョブの置き場(`header.json`・`input.bin`)を書く `write_job`、E2E のための書き出し `dump`(コマンド行 `python -m tests.bim_room dump <出力> [--spacing <m>] [--objects]`。`points.bin`(float64 × 3、サイト座標、LE)・`labels.bin`(u8)・`meta.json`(`{count, origin, panoramas: {imageId, position}[], labelKinds}`、位置はサイト座標)。`--spacing` は点の間隔(既定は定義の 5 mm)、`--objects` は §20.8 の箱の足し分) |
| `inference/tests/bim_score.py` | 数える `score_members` と、同じ部材の判定 `same_member`(`shared/bim-match.ts` の対) |
| `inference/tests/vectors/bim-match.json` | 部材の対と `sameMember` の期待 `{pairs: [{name, a, b, same}]}`(`a`・`b` は `{kind, params}`)。5 種類と真偽の両方を含む。vitest と pytest が両方読む |
| `inference/tests/vectors/bim-params.json` | 部材の `params` と `checkParams` の可否の期待 `{cases: [{name, kind, params, valid, case?}]}`(`case` は境の値の元の単体試験の ID。数値の欄の文字列 `"NaN"`・`"Infinity"`・`"-Infinity"` は読む側がその浮動小数に替える)。pytest(`params.py`)が読む |

`generate_room(spec, *, labels, spacing=None, seed=None)`:

- 入力: 定義のファイルを読んだ値。`labels` はラベルを付けるか、`spacing` は点の間隔(既定は定義の 5 mm。速さの要る試験は 2 cm を渡す)。
- 出力: サイト座標の点(float64 の (n, 3))、ラベルの番号(uint8。`labels` が偽なら全部 0)、点の出どころ(真の要素の番号。数え方の確かめに使う)、真の要素の列。
- 面: 要素ごとに見える面(壁の内側の面、東の壁の外側の面、床の上面、天井の下面、柱と配管の側面。H 形鋼の柱はフランジ 2 枚とウェブ 1 枚の箱の外面のすべて)に間隔の格子で点を置き、ドアと窓の矩形の中の壁の点を除く。開口の側面(壁の厚みの縁)にも点を置く。
- 見え: 点ごとに、2 つの部屋のパノラマのどちらかから、面の表から見え(法線との内積が正)、線分が他の要素の形(柱・配管の円柱と角柱の箱、H 形鋼の柱の 3 つの箱。H 形鋼の柱の点は点の乗る箱を除いた 2 つの箱)に解析的に遮られないものだけを残す。開口の側面は、線分が壁の内側の面を開口の矩形の中で横切ることも求める。東の壁の外側の面は見えの判定をしない(廊下から見えた形)。H 形鋼の柱のウェブとフランジの接する面には点を置かない。
- パノラマ: 定義のファイルは部屋の 2 つ(`panoramas`)と、東の壁の外側の面を見た廊下のパノラマ(`corridorPanoramas`、(9.5, 3.0, 1.5))を持つ。廊下のパノラマは見えの判定に使わず、`write_job` と `dump` が `bimFit` に部屋のパノラマと一緒に渡す(実データで廊下の面を写したパノラマが範囲の 15 m 以内にあるのと同じ形にし、面の表の向き(§18.7.5)を決められるようにする)。
- 揺らしと雑音: 点を面の上で間隔の半分まで一様にずらし(格子とボクセルの境の重なりで面ごとの点の密度が偏らないように)、面の法線の向きに `default_rng(seed)` の正規分布(標準偏差は定義の値)を足す。
- ラベル: 点の出どころの要素の種類(H 形鋼の柱は定義のファイルが持つ種類。§17.14.1 では wall)にし、開口の側面と開口の縁から 5 cm の点を door・window にする。定義の割合の点を、同じ乱数で選んだ別の種類へ置き換える。

`score_members(truth, members)`:

- 組: 種類ごとに、`same_member` が真の対の費用を誤差(壁は下の基準線の誤差、他は中心の距離)、偽の対を無限大とした表を SciPy の `linear_sum_assignment` で 1 対 1 に解く。費用が無限大の組は組まない。
- 開口: 組んだ壁の中で、矩形の重なりの面積 ÷ 小さいほうの面積が 0.5 以上のものを同じく 1 対 1 で組む。
- 壁の基準線の誤差: 真の基準線の両端から、当てはめた基準線を延ばした直線への距離の大きいほう。
- H 形鋼の柱: 定義のファイルで数えの対象の外の印を持たせ、種類ごとの組には入れない。代わりに、点の出どころから H 形鋼の柱の点が使った点の過半を占める部材の列と、その中の角柱が外接の矩形と同じ部材にあたるか(残差に残ったかを含む)を返す。この判定は書き出しの試験が `tests/out/bim-room-expect.json` の `hBeamPrism` に書き、web-ifc の試験が読む(§18.11)。
- 返す値: 種類ごとの組・見逃し・偽陽性、開口の組と種類の一致、壁の誤差の列、配管の区間ごとの外径の差の列、記録だけ取る値(機能設計 §17.14.2 の「記録だけ取るもの」)。合否の判定(目標の値)は試験の側に置き、この関数は持たない。

E2E は `dump` が書いた点を `e2e/fake-ivion/bim-room.ts` が `potree-encode.ts` で Potree 2 のノード(根と子)に組み、パノラマを `meta.json` の位置に置いたサイトとして配る(機能試験仕様 §2.11)。E2E の見本(`e2e/bim.spec.ts`)は時間を抑えるため `--spacing 0.02` で作った部屋(約 50 万点)を使い、5 mm の部屋(約 780 万点)で見る精度の合格線は単体試験に置く。2 cm の部屋では径 50 mm の鉛直の配管を拾わず、H 形鋼の柱が壁の候補になりうる(2026-11-04 の実測。壁の候補が 5〜6 枚)。数え方は E2E の終わりに書き出した記録を `bim_score.py` に渡して行う。

### 18.9. 定数

条件(`conditions`)は main の `BIM_FIT_DEFAULTS`(`shared/bim-api.ts`)が持ち、値の正は機能設計 §17.5。見出しの `conditions` は数値だけの平らな JSON の値で、キーは次の 57 個に限る(長さは m、名前が `Deg` で終わるものは度、`Mm` は mm。欠け・未知のキーは 400): `seed` 0、`voxel` 0.01、`outlierNeighbors` 16、`outlierStd` 3、`normalRadius` 0.05、`normalMaxNeighbors` 30、`occupancy` 0.05、`planeDistance` 0.01、`planeIterations` 1000、`planeMinPoints` 2000、`regionDistance` 0.05、`regionNormalDeg` 15、`regionMinArea` 0.1、`orientationDeg` 10、`cylinderDistance` 0.005、`cylinderRadiusMin` 0.005、`cylinderRadiusMax` 0.5、`cylinderMinLength` 0.2、`cylinderMinPoints` 300、`cylinderIterations` 2000、`prismFaceWidth` 1.2、`labelMinRatio` 0.1、`labelMajority` 0.5、`columnAxisDeg` 5、`columnRadiusMin` 0.1、`columnHeightRatio` 0.8、`columnMinLength` 2.0、`pipeRadiusMax` 0.3、`wallGrid` 0.05、`wallGapFill` 0.5、`heightPercentile` 1(下端は 1、上端は 100 − 1 のパーセンタイル)、`snapDistance` 0.1、`pairAngleDeg` 5、`pairDistanceMin` 0.03、`pairDistanceMax` 0.6、`pairOverlap` 0.5、`openingGrid` 0.05、`openingPanoramaRange` 15、`openingMinSize` 0.3、`openingFillRatio` 0.7、`openingLabelRatio` 0.3、`openingBand` 0.05、`slabGrid` 0.05、`slabSimplify` 0.05、`prismAngleDeg` 5、`prismAbsorbMargin` 0.05、`prismAbsorbRatio` 0.9、`pipeMergeDeg` 2、`pipeMergeGap` 0.5、`pipeCornerFactor` 2、`evidenceSamples` 200、`evidenceRange` 15、`evidenceVisibleRatio` 0.5、`evidencePanoramas` 5、`residualScaleMm` 10 と、設定の既定の厚み `wallThickness`・`slabThickness`。他は次のとおり。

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
| 点の数の上限(入力のジョブ) | 3,000 万 | `bim/schema.py`・`inference-provider.ts` |
| 円柱の RANSAC の反復 | 1 回の取り出しで 2,000 | `cylinders.py`(条件で受ける) |
| 平面の RANSAC の 1 回の当て(取り消しの確かめの区切り) | 100 反復 | `planes.py` の `RANSAC_BATCH` |
| 曲面の帯の法線の回る角 | 15° | `planes.py` の `PLANE_TURN_DEG` |
| 面の表の向きの見本・線分の両端の除き | 200 点・7.5 cm | `planes.py` の `SIDE_SAMPLES`・`SIDE_MARGIN` |
| 外れ値のしきい値の下限 | ボクセルの一辺の 2 倍 | `pre.py` の `OUTLIER_FLOOR` |
| 円柱の当たりの法線の角・塊の角の広がり・当て直しの回数 | 30°・90°・3 回 | `cylinders.py` の `NORMAL_DEG`・`SPAN_DEG`・`REFINE_ROUNDS` |
| 開口の抜けを確かめるパノラマ | 近い順に 8 つ | `openings.py` の `OPENING_PANORAMAS` |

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
| 点をメッシュ化の入力のジョブ(開く・塊・閉じる)で送り、main の作業の置き場に一度ためる | 専用の点の束の口(束の ID で塊を送り、当てはめの投入で閉じる)は、受け取り・寿命・送り直し・ディスクの確かめ・結果の塊の受け渡しをもう 1 組持つことになる。入力のジョブは開くときに全体の大きさが要るので、読み取りの間は main がためる |
| `bimFit` を要求ごとの子プロセスで当てはめる | 担い手の thread で当てはめると、Open3D の 1 回の呼び出しの中で取り消しが効かず、止めるには推論の部品ごと止めるしかない。子なら 2 秒で子の木だけを終わらせられ、メモリの不足も子の終わり方で分かる |
| 書き出しは子にせず 1 回の投入の要求のまま | 入力は部材の列(数 MiB)で塊に分ける要が無く、時間も 5 分に収まる |
| 部材の記録をサイトの文書(§18.2.3)に置き、メッシュ化の結果の置き場を使わない | 結果の置き場は記録を UUID で並べる一覧で、変更の知らせを出さない(監視の対象外)。部材の記録はサイトごとに 1 件で、別の窓の変更を `bim:changed` で知らせ、競合を当て直す |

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
| 推論の部品 | `schema.py`・`inputs.py`・`fit.py`・`pre.py`・`occupancy.py`・`planes.py`・`cylinders.py`・`classify.py`・型ごとの当てはめ・`evidence.py`・`ifc.py`・`glb.py`・`shapes.py`・`params.py`・`server.py` の足した口 | pytest。合成の部屋(§18.8)と、型ごとの小さな形(壁 1 面、2 面の組、開口のある壁、角柱、配管の折れ線)。IFC は IfcOpenShell の検証と web-ifc(Node の試験から読む)の両方 |

- カバレッジの目標(分岐): 純関数(`shared/bim-*.ts`・`bim-judge.ts`・`bim-range.ts`・`bim-merge.ts`・形・拾う・残差・一覧・欄・`bim-pack.ts`)は 100%、段取りと I/O を持つもの(`bim-service.ts`・`bim-repository.ts`・`bim-export.ts`・`bim-run.ts`・`bim-protocol.ts`・`services/bim.service.ts`)は 90% 以上。推論の部品は pytest-cov で 90% 以上(`classify.py`・`geom.py`・`params.py` は 100%)。値の正は単体試験仕様の `coverage_target`。
- カバレッジの除外(vitest): `bim.worker.ts`(入口)・`bim-layer.ts`・`bim-controller.ts`・`app/bim/*.ts`。除外したものの振る舞いは E2E で見る。
- pytest: Python 3.12 で、試験のファイルは `inference/tests/test_bim_<モジュール>.py`。試験用の依存は `pyproject.toml` の extra `test` に置き、torch と GPU に依らない。流し方はメッシュ化と同じく `inference/.venv` の pytest(`.venv` は `npm run test:inference` が作る。絞った実行とカバレッジは `.venv/bin/pytest` を直に呼ぶ)。子の入口(`fit.run_job`)は試験の中で直に呼び、子プロセスの起動と取り消しはメッシュ化の `childproc.py`・`mesh/child.py` の試験に任せる。
- web-ifc の試験: pytest(合成の部屋の書き出し)が `inference/tests/out/bim-room.ifc` と、その回の期待の数 `inference/tests/out/bim-room-expect.json`(`{columns, pipeSegments, hBeamPrism}`。`hBeamPrism` は `score_members` が H 形鋼の柱を外接の矩形の角柱と見たか、`columns` はそれを含めた `IfcColumn` の数)を書き、vitest が両方を読む。H 形鋼の柱が角柱になるかは当てはめの結果で決まるので、vitest は期待の数を自分で決めず pytest の書いた値と比べる。どちらかが無ければ skip でなく失敗にする(skip だと pytest を流し忘れた回が緑になるため)。流す順(pytest の後に vitest)は単体試験仕様の `command` に書く。`tests/out/` はコミットしない。
- 精度の試験(機能設計 §17.14.2 の見つけと誤差)は pytest で、間隔 5 mm の合成の部屋をラベルありとなしの 2 回当てはめて `score_members` で数える。

### 18.12. 対応関係

| 機能設計 | 実装対象 | 本章 |
|---|---|---|
| §17.1 | 全体の構成 | §18.1・§18.10 |
| §17.2 | `bim-run.ts`・`bim-service.ts`・`fit.py` | §18.4.1・§18.5.2・§18.6・§18.7.3 |
| §17.3 | `inference-provider.ts`・`local-provider.ts`・`inference-client.ts`・`bim-input.ts`・`server.py`・`protocol.py`・`input_job.py`・`schema.py`・`inputs.py` | §18.3.3・§18.3.4・§18.4.1・§18.7.2・§18.7.3 |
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
| §17.13 | `settings-store.ts`・`bim/bim-settings.ts` | §18.2.4 |
| §17.14 | `bim_room.py`・`bim_score.py`・`catalog.ts` | §18.8・§18.11 |
| §17.15 | 本表 | §18.12 |
| §17.16 | 本章の既知の制約 | §18.13 |

### 18.13. 既知の制約

- 点は main の作業の置き場と推論の部品のジョブの置き場の両方に一度ずつ置かれるので、同じ PC ではディスクを点の大きさの 2 倍使う(ディスクの見積もりの 3 倍に含める)。
- 階と建物の GlobalId は名前と床の高さで決まるので、IVION で階の名前・建物の名前・床の高さを変えると、次の書き出しから GlobalId が変わる。
- 輪郭の重なりの面積は格子で求めるので、輪郭の周の近くで格子の一辺ほどの誤差がある。同じ部材の判定の 50% の境にちょうど載る対は、判定が揺れうる。
- 部材の形・同じ部材の判定・`params` の判定は TS と Python に 2 つあり、試験ベクトルに無い形のずれは見つからない。
- WebGL の線の太さは 1 px に固定されるので、太い縁は選んだ部材だけを `LineSegments2` で描く。
- 残差の色・証拠のパノラマ・開口の抜けの判定の近似は機能設計 §17.16 のとおり。
