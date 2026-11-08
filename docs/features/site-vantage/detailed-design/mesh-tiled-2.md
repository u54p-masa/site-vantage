<!-- detailed-design.md の分割パーツ(19. 広い範囲のタイル化メッシュのうち 19.5〜19.13。renderer・処理の流れ・推論の部品の側・合成の大きな部屋と継ぎ目の数え方・定数・構造の理由・単体試験・対応関係・既知の制約)。§19〜§19.4 は mesh-tiled.md。目次: ../detailed-design.md -->

### 19.5. renderer

#### 19.5.1. 状態の持ち方

| 状態 | 持ち主 | 備考 |
|---|---|---|
| 範囲の種類・選んだ階・タイル化の条件の写し | `mesh-tiled.service.ts` | 種類と階はサイトごとに保存しない |
| 計画・見積もりの確認の中身 | `mesh-tiled.service.ts` | `planId` は確かめを閉じたら捨てる |
| 実行 | `TiledRun` の 1 個 | 世代・今のタイルの `MeshRun`・指摘の待ち |
| 作業 ID・目録の写し・タイルの状態・進捗 | `mesh-tiled.service.ts` | `mesh-tiled:changed` で直す。正は main |
| タイルの選択・地図の強調・削った面(タイルごとの真偽)・元に戻す履歴(`{tile, faces}` の積み)・印の入切 | `mesh-tiled.service.ts` | 保存しない。履歴は閉じると消える |
| 段の選び・取り寄せ・GPU の配列 | `tile-loader.ts`・`tiled-layer.ts` | 目録の写しを持たない(`mesh-tiled.service.ts` から受ける) |

- §17 の `mesh.service.ts` と同じ節に出すが、状態は別に持つ。どちらかに結果か実行があるときは、もう一方の「この範囲をメッシュ化」を押せなくする(錠は main が正)。`mesh-tiled.service.ts` は依存の `meshBusy` で §17 の実行と結果を見て開始を `mesh` で止め、`mesh.service.ts` は依存の `tiledActive`(`mesh-tiled.service.ts` の `active`)を見て開始を `tiled` で止める。
- 保存が成り立ったら、`mesh-tiled.service.ts` は依存の `putSaved` で `mesh.service.ts` の一覧(`items`)に種類 `meshTiled` とタイルの数の行を足し(同じ ID の行は置き換える。面の数は細かい段の合計)、途中の結果の要約を読み直す(§19.3.1 の `mesh-tiled:work` が null を返すので帯が消える)。
- 見積もりの確認の範囲の行には、計画を作ったときに `mesh-tiled:plan` へ送った表示中のデータセットの名前(`planDatasets`。サイトのデータセットの行の `label`)を並べる。
- 進捗の状態ごとの数(`progressCounts`)は、目録の状態ごとの数のうち `wait` のタイルで `mesh-tiled:changed` の `running` に名前のあるものを実行中に移して数える(目録では実行中のタイルも `wait` のため)。済み・失敗・飛ばした・実行中・待ちの和はタイルの数になる。
- 範囲(クロップの箱か選んだ階の全体)の底面のどちらかの辺が閾値を超えるとき、または階の全体で階を選んでいないときは(`useTiled`)、節の §16 の範囲と「この範囲をメッシュ化」の代わりに `tiled-range.ts` の範囲とボタンを出し、押すと計画を作る。閾値以下の範囲は §16 の実行で流し、`singleRange`(クロップの箱はそのまま、階は区画を囲む角 0 の箱(床から上端)と階の ID)を `mesh.service.ts` の依存 `range` に渡す(機能設計 §18.2.1)。

#### 19.5.2. 準備の段取り(`TiledRun`)

1. 計画: `full-res-reader.ts` の階層の段階を範囲の広げた箱(水平 w・上下 1 m)で行い、`tile-estimate.ts` でタイルごとの広げた範囲と芯の見積もりを求めて `mesh-tiled:plan` を呼ぶ。読み込みの間は取りやめを受ける。
2. タイルごと: `mesh-tiled:next` を呼び、受けたタイルの広げた範囲で階層の段階をやり直して(再開とやり直しでも同じに行えるよう、計画の段階の結果を持ち越さない)交わるノードと見積もりを求める。階層を読めなければ `tile-abort`(`failed`・`cloudUnreadable` と種別)。5,000 万を超えれば `tile-abort`(`failed`・`tooManyPoints`)で次へ進む。
3. `MeshRun` に目標を渡す。フレームは R(o = c、yaw)、箱は芯、範囲は広げた範囲、ボクセルの原点は 0、出力の原点は o_t、使うパノラマは受けた列。`depthReady` が真のパノラマは点群の奥行きを作らない。
4. `buildPort`: `boxPoints` が下限に満たなければ `tile-abort`(`skipped`・`tooFewPoints`)、満たせば `mesh-tiled:build` を呼んで次のタイルへ進む(結果を待たない)。
5. `MeshRun` の失敗(`cloudUnreadable`・`voxelMemory`。点の復号の失敗は `cloudUnreadable` の種別 `invalid`、worker の例外は `voxelMemory`)は `tile-abort`(`failed`)にして次へ進む。他の失敗(口の失敗)は実行を止める(`aborted` なら main が先に止めたとして終わり、他は `mesh-tiled:cancel` を送って失敗)。`MeshRun` へ渡す口は `mesh:build` を使わず、`mesh:cancel` を握り潰す(タイルの止め方は `tile-abort` と `mesh-tiled:cancel`)。
6. 指摘を行う実行では、`mesh-tiled:changed` で `done` になったタイルを指摘の待ちに積み、準備と並べて 1 つずつ、`tile-glb`(段 0)で面を受けて §17.5.6 の描画と `mesh:compare-pano`(作業 ID とタイルの名前で指す。要求に `tile` を足す)を行い、`mesh-tiled:pointed` で返す。指摘に使うパノラマは `mesh-tiled:next` で受けたそのタイルの列(`changed` は膜の判定の使い道を持たないので絞らない)。やり直しの失敗で前の世代を残した `done`(理由つき)は指摘しない。`gpuMemory` はそれまでの面を返して以後の指摘を行わない。準備が終わり、指摘の待ちが空で、指摘を行う実行では実行が `done`・`paused` になったときに `TiledRun` の実行が終わる。

- 取り消し: 世代を進め、今の `MeshRun` を §17.5.2 のとおり止め、指摘の待ちを捨てて `mesh-tiled:cancel` を送る。
- 点の読み込みの優先: 準備の読み込みは §17.5.2 の 256 MiB の予算と表示の後の順で行い、表示の点の上限と保持に数えない。

#### 19.5.3. 層と段の選び方(`tiled-layer.ts`・`tile-lod.ts`)

- 層: `Group` を c に置いて yaw で回し、タイルごとに段ごとの `Mesh` を子に持つ(描くのは 1 つの段だけ)。GLB の原点は全タイルで R の原点なので、タイルの `Mesh` には位置を持たせない。光源・材質の出力の符号化・描く順・表示の切り替えと不透明度は §17.5.4 と同じ。
- 枠: 全タイルの芯の底面の輪郭を 1 つの `LineSegments` にし、色を頂点の属性で持つ(状態・選択が変わったら色だけを書き換える)。
- `tile-lod.ts` の入力は、タイルごとの芯と細かい段の外接の箱(R)・今の段・読めるか・視野の錐台の中か(錐台との判定は three を持つ層が行う)・段ごとの面と頂点の数、カメラの位置(R へ移したもの)、予算、面の選択で固定したタイル。出力はタイルごとの段(0〜2 か描かない)と r。選んだ段を持たないタイルは粗い側、それも無ければ細かい側の持つ段を使う。
- 距離の比: r = カメラから細かい段の外接の箱までの最も近い距離 ÷ 芯の底面の長い辺。段の選びは細かい段の箱で代える(段の箱の差は芯の中に収まり、選びの差より小さい)。
- ヒステリシス: 細かい側から粗い側へ移るのは r が境 × 1.1 以上になったときで、粗い側から細かい側へは境未満になったとき。今の段を知らないタイル(初めて選ぶ)は境だけで決める。
- 予算: 段ごとの面の数と GPU の量(頂点 × 28 バイト + 面 × 12 バイト)の和が予算を超えるなら、r の大きい順に 1 段ずつ粗くする走査を、収まるか全部が段 2 になるまで繰り返す。段 2 だけで超えるなら、r の大きい順に視野の外のタイルを描かないにする。同じ r は名前の順で決め、入力が同じなら同じ出力にする。
- 面の選択のモードの間、カーソルが当たったタイルは段 0 に固定し、予算の調整でも粗くしない。
- 印の層は段 0 で出しているタイルにだけ作り、段が変わったら捨てる。

#### 19.5.4. 読み込みと入れ替え(`tile-loader.ts`)

- 待ち行列: 選びの結果と今の段の差から「(タイル, 段)の取り寄せ」を作る。初めは全部の済んだタイルの段 2 を先に、続けて r の小さい順にする。選び直しのたびに並べ直し、もう要らない取り寄せは取り消す。
- 同時: `tile-glb` は同時に 2 つまで(取り寄せと解析を合わせて 1 つに数える)。点群の表示の読み込みが待っている間は新しく始めない(次のフレームで見直す)。
- 解析: バイト列を `tile-glb.worker.ts` へ transfer し、`tile-glb-parse.ts` が自分が書いた形(§17.4.4)だけを受けて位置・色・添字の配列を取り出し、面積の重みの頂点の法線を求め、配列を transfer で返す。他の形は読めないとする。
- GPU へ送る量: 解析の済んだ配列から `BufferGeometry` を作り、1 フレームに新しく描き始める配列の合計が 32 MB を超えないだけを、そのフレームで前の段と入れ替える(three は初めて描くときに送るので、入れ替えを同じフレームで行えば消える間が無い)。残りは次のフレームへ回す。1 つの段の配列だけで 32 MB を超えるときは、そのフレームにその 1 つだけを入れる(分けて送る口が three に無く、待たせ続けると描けなくなるため)。表示はカメラが止まっていると描き直さず入れ替えも進まないので、解析が済んだときと、そのフレームに入れ切れない配列を残したときは、層が次のフレームを求める(`TileLoaderSink.pending`)。
- 外した段: GPU の配列はすぐ捨て、取り出した配列は予算の半分まで新しく使った順に持ち、選び直しで同じ段に戻ったら解析を飛ばす。
- 削った面: 段 0 は `mesh-marks.ts` の `visibleFaces` で添字を書き換え、段 1・2 は保存まで元のまま描く。
- 失敗: 取り寄せと解析の失敗はそのタイルを読めない印にして枠だけを出し、選びから外す。

#### 19.5.5. 地図・見比べ・面の削除

- 地図(`tile-map-geom.ts`): 範囲の底面を、サイトの北を上にして、yaw で回した格子を地図の枠に収める変換を作る。当たりは地図の点を R へ戻して `tileAt` で求め、矩形の選択は 4 隅を R へ戻した四角形と各芯の交わりで決める。1 辺が 12 px 未満になる大きさでは名前を描かない。
- 見比べ: パノラマの撮影位置を R へ移して `tileAt` で対象のタイルを決め、`tile-glb`(段 0)の面で §17.5.6 の見比べの画面を作る。対象が `done` でなければ写真だけを出す。写真は `mesh:pano-image` を作業 ID で呼ぶ。
- 面の削除: 拾う口は `tiled-layer.ts` の段 0 の `Mesh` だけを辿り、最初に当たったタイルの外の面を足さない。`mesh-select.ts` の隣接はタイルごとに worker で作り、そのタイルが段 0 から外れたら捨てる。削った面と元に戻すのたびに、そのタイルの今の全体を `mesh-tiled:delete-faces` で送る。

### 19.6. 処理フロー

1 回の実行(計画からタイルの表示まで):

```mermaid
sequenceDiagram
    participant S as mesh-tiled.service
    participant T as TiledRun
    participant R as MeshRun
    participant TS as TiledService
    participant Q as TileScheduler
    participant MS as MeshService
    participant P as LocalProvider
    S->>S: 階層の段階(範囲の広げた箱)と tile-estimate
    S->>TS: mesh-tiled:plan(範囲、条件、見積もり)
    TS->>TS: 範囲の解決・格子・パノラマ・N・見積もり
    TS-->>S: 計画
    S->>TS: mesh-tiled:start(planId)
    TS->>TS: 錠・目録を書く
    S->>T: start(runId)
    loop タイルごと
        T->>TS: mesh-tiled:next
        TS->>Q: next
        Q-->>TS: タイルを渡す
        TS->>MS: openTileRun
        TS-->>T: タイル(芯・範囲・o_t・パノラマ)
        T->>R: start(目標、buildPort)
        R->>MS: mesh:pano・mesh:pano-depth・mesh:points
        R->>TS: mesh-tiled:build(buildPort)
        TS->>Q: 準備済み
        Q-->>TS: 投入する(空きとメモリが足りるとき)
        TS->>P: openInput・sendInputPart・closeInput
        TS->>MS: closeTileRun
    end
    P-->>TS: JobEvent・結果の塊
    TS->>TS: 仕上げ(GLB 3 つ・印・目録)
    TS->>Q: 結果
    TS-->>S: mesh-tiled:changed
    S->>TS: mesh-tiled:tile-glb(段 2、続けて選んだ段)
```

取り消しと再開:

```mermaid
sequenceDiagram
    participant S as mesh-tiled.service
    participant T as TiledRun
    participant TS as TiledService
    participant P as LocalProvider
    S->>T: cancel
    T->>T: MeshRun を止める
    T->>TS: mesh-tiled:cancel
    TS->>P: cancel(面張り中の全部を並べて)
    TS->>TS: 仕上げ中を待つ・wait に戻す・目録・作業の置き場を消す
    TS-->>S: mesh-tiled:changed(paused)
    Note over S,TS: サイトを開き直す・アプリを起動し直す
    S->>TS: mesh-tiled:work
    TS-->>S: 要約(resumable)
    S->>TS: mesh-tiled:resume
    TS->>TS: 確かめ・failed を wait に
    TS-->>S: runId
    S->>T: start(runId)
```

段ごとの止め方の正は機能設計 §16.10.3 と §18.9.4、推論の部品の中は §17.7.3。

### 19.7. 推論の部品の側

§17.7 の段の関数と段取りにタイルの分を足す。段の関数は見出しを知らない配列の関数のままとし(§17.7.1)、タイルの名前と出力の原点は段取りの統計にだけ使う。

#### 19.7.1. 段 `lod`(`build.py`)

| 段(`stage`) | 呼ぶもの | 出力 |
|---|---|---|
| `lod` | `color` の後に、見出しに `tile.lod` があるとき `decimate_lod`(細かい段・色・芯の箱・比の列・スレッドの数) | 粗さの段 2 つと `counts` の `lod` |

- 粗さの段はどちらも細かい段から作り、1 つ目から 2 つ目を作らない(段 1 の誤差が段 2 へ重ならないため)。
- 進みの知らせは §17.7.4 の段に `lod` を足し、`ratio` は段ごとに 0〜1。
- 取り消しは段の間で確かめる。Open3D の減らしの 1 回は中で止まらないので、§17.7.3 の 2 秒の後の終了に任せる。

#### 19.7.2. 粗さの段の関数(`mesh/lod.py`)

`decimate_lod(mesh, box, ratios, threads)` は細かい段(`MeshArrays`、頂点の色を持つ)と芯の箱(L)を受け、比ごとに `MeshArrays` と統計を返す。

1. 目標: 面の数 F に比を掛けて四捨五入した値(1 以上)。
2. 減らし: Open3D の `simplify_quadric_decimation` に目標と、縁を保つ重み(`boundary_weight`、§19.9)を渡す。縁は 1 つの面だけが持つ辺で、芯で切った面の上の辺を含む。
3. 許容: 結果の面の数 F' が目標の ±10% の外なら、目標 × 目標 ÷ F' を新しい目標にして 1 回だけ作り直す(`retargeted` に数える)。それでも外なら作り直した方を使い `outOfTolerance` に数える。
4. 芯へ寄せる: 芯の各辺の半分 + 0.1 mm の外にある頂点の座標を、外れた軸ごとに芯の面の値へ寄せる(`snapped` に数える)。寄せた後に面積が 1e-12 m² 未満になった面と、使われない頂点を除く。
5. 色の付け直し: 細かい段の頂点の `cKDTree` で、各頂点の最も近い細かい段の頂点の色を付ける(Open3D が色を保つかに依らない)。

- 決まった結果: 入力の順と見出しのスレッドの数が同じなら同じ出力になることを pytest で確かめる。Open3D の減らしは乱数を使わないが、版を固めるときに確かめ直す(§19.13)。
- `boundary_weight` が固定する版に無いときの差し替えは、芯の面の上の頂点を減らしの対象から外す形(芯の面の上の頂点を持つ面をそのまま残し、残りの面だけを目標 − 残した面の数へ減らして並べる)とし、関数の外の形は変えない。減らしは `simplify`(Open3D の呼び出しの薄い包み)を通し、名前付きの値 `boundary_weight` を受けない版の `TypeError` で差し替えに入る。
- 減らした結果が 0 面のときは作り直さずに `outOfTolerance` に数える(目標 × 目標 ÷ F' が求まらないため)。

#### 19.7.3. `meshLod` のジョブ

- `input_job.py` の種類に `meshLod` を足し、`/v1/mesh-lod-*` は種類を固定した同じ処理へ振り分ける。見出しの検証は `schema.py` の `LodHeader`(未知のキー・塊の長さ・面の頂点の番号の範囲・`facesMax` の超えは 400)。
- 子プロセスは `mesh-child --mode lod` で起動し、`decimate_lod` だけを呼んで結果の枠を書く。終わり方の写しは §17.7.3 と同じ。
- 入力の細かい段は main が作り直した後のもの(削った面と使わない頂点を除いたもの)で、頂点の色を持つ。結果の色は入力の色から付け直す。

#### 19.7.4. 同時に流す数

- `input_job.py` の子の同時の数は能力の `concurrentMax`(論理コアの数)までで、`meshBuild` と `meshLod` を合わせて数える。超えた分は `queued`。推論の部品は起動のときに `cpu` の通り道の席の数を `os.cpu_count()` にし、`LocalProvider` の `concurrentMax` も同じ PC の論理コアの数にする。
- 通り道 `cpu` の同時の数を `concurrentMax` にし、`meshBuild`・`meshLod` は同じ通り道の席を 1 つずつ取る(`lanes.py` の通り道ごとの席の数。§19.13)。`read-text` の `ocr` も `cpu` の席を取るが、OCR の子は 1 つなので 1 つずつ(プレートの読み取りの詳細設計 §16.4.2)。`gpu` の通り道は 1 つのままで、あるタイルの準備の `segment`・`panoDepth` と別のタイルの `meshCompare` は順に流れる。
- 子ごとの `OMP_NUM_THREADS` は見出しのスレッドの数で、計画が論理コアの数 ÷ N に固めた値を渡す。

### 19.8. 合成の大きな部屋と継ぎ目の数え方

§17.8 の部屋の作り方と数える関数を使い、部屋の定義と、タイルに分けて流す試験の段取りと、継ぎ目の数えを足す。

| ファイル | 中身 |
|---|---|
| `inference/tests/fixtures/mesh-room-tiled.json` | 機能設計 §18.11 の部屋(床 18 m × 14 m・高さ 3 m)、クロップの箱(部屋を各辺 0.5 m 囲む 19 m × 15 m、角 0)、継ぎ目をまたぐ壁の開口(幅 0.9 m × 高さ 2.0 m)、別のタイルの壁の点の抜け(1 m × 1 m)、パノラマ(各タイルの芯に 3 か所と重なりの中に 1 か所、高さ 1.5 m)、閾値 15 m・タイル 10 m・重なり 1 m、点の間隔と雑音と乱数の種 |
| `inference/tests/tile_grid.py` | 試験の側の格子(`shared/tile-grid.ts` の対)。製品のコードではない |
| `inference/tests/vectors/tile-grid.json` | 格子・名前・蛇行の順・`tileAt` の境・出力の原点の丸め・回した箱の例。vitest と pytest が両方読む |
| `inference/tests/mesh_room.py` | `build_tile_inputs(spec)`: 部屋の点を R に置き、タイルごとに広げた範囲で切り、R の原点からの間引きと o_t の差し引きで main と同じ入力を作る |
| `inference/tests/mesh_score.py` | `seam_gap`・`seam_overlap`・`capping_faces`・`tile_outside_vertices`・`lod_ratio`・`lod_color_error` を足す |

部屋の置き方: 箱の角 (−9.5, −7.5) から 10 m で区切るので、継ぎ目は R の x = 0.5 と y = 2.5 にあり、4 つの芯の角 (0.5, 2.5) は部屋の床の中に来る。継ぎ目 x = 0.5 は床・天井・南北の壁を、y = 2.5 は床・天井・東西の壁を横切る。開口は南の壁の x ∈ [0.05, 0.95](継ぎ目 x = 0.5 をまたぐ)、点の抜けは西の壁の A2 の芯の中に置く。重なりの中のパノラマは (0.5, −3.0, 1.5) で、A1 と B1 の両方の広げた範囲に入る。開口の 2 つの側面は、その面を芯に持つタイルの使うパノラマのうち最も近いものが面の表の側に来るように置く(B1 の芯のパノラマを (4.0, −4.0, 1.5) に置く)。裏の側のパノラマが最も近いと、§17.7.6 の向けで側面の法線が裏へ向き(写ったかの幅 0.1 m の中で壁の角の裏の点を写ったとし、どれにも写らない点は最も近いパノラマの側へ向けるため)、面張りが開口の縁に壁に沿う膜を残す。

数える関数:

| 関数 | 数えるもの |
|---|---|
| `seam_gap(a, b, plane, step=0.001, reach=0.05)` | 2 つのタイルの細かい段の、共有の面(芯の面、0.1 mm 以内)の上の境界の辺を集め、1 mm ごとの点に分け、片側の点ごとに反対側の境界の線分までの最も近い距離を求める。反対側が `reach` より遠い点(開口のように反対側に面が無い所)は除き、両向きの最大を返す。除いた点の数も返す |
| `seam_overlap(meshes, planes)` | 3 頂点がすべて共有の面の上にある面を、違うタイルの組ごとに共有の面へ投影し、三角形どうしの交わりの面積(凸の切り取り)が 1e-8 m² を超える組の数 |
| `tile_outside_vertices(mesh, core)` | §17.8 の `outside_vertices` を芯の箱で段ごとに |
| `capping_faces(mesh, axis, value)` | 3 頂点がすべて共有の面の上(0.1 mm 以内)にあり、法線が面の軸に沿う(\|n\| の軸の成分 > 0.999)面の数。切り落としが面の 0.1 mm 以内の元の頂点と切り口の頂点で作る、面に垂直に立つ細い三角形は数えない |
| `lod_ratio(l0, lk)`・`lod_color_error(l0, lk)` | 面の数の比と、段 k の頂点の色と細かい段の最も近い頂点の色の差の最大。結果の頂点は単精度なので、最も近い距離から 1e-6 m 以内の頂点は同点とし、そのどれかの色との差の最小を使う |

- 境界の辺の上の点の最も近い距離は、反対側の線分を `cKDTree` に載せた 1 mm の点で候補を絞り、候補の線分との正確な距離で求める(総当たりを避ける)。
- 継ぎ目の共有の面は、隣り合う 2 つの芯の X か Y の等しい面だけとする(4 つの芯の角の鉛直の線は両方の面の端として数える)。
- 点群との距離・膜・面の表裏は、4 タイルの細かい段を 1 つの配列に並べて §17.8 の関数で数える(頂点をつながない)。
- 再開の一致と並行の一致は、同じ入力を 2 回流してタイルごとの面の数を比べる pytest(子を N = 2 で同時に動かす版を含む)と、main の偽の推論の口で取り消しと再開の後に同じ入力が送られることを見る vitest に分ける。

### 19.9. 定数

条件の既定と範囲は `shared/mesh-tiled-api.ts`、値の正は機能設計 §18.2.4・§18.3〜§18.6。他は次のとおり。

| 定数 | 値 | 置き場 |
|---|---|---|
| タイルの数の上限 | 400 | `tiled-plan.ts` |
| 並行の数の設定の上限・実行のときの抑え | 32・論理コアの数 − 1(1 以上) | `shared/mesh-tiled-api.ts`・`tiled-plan.ts` |
| 階の上端の床からの最小 | 0.5 m | `tiled-plan.ts` |
| 広げた範囲の上下 | 1 m | `shared/tile-grid.ts` |
| 出力の原点の丸め | 0.1 mm | `shared/tile-grid.ts` |
| アプリと OS の分の PC のメモリ | 4 GiB | `tiled-plan.ts`・`tile-scheduler.ts` |
| 時間の係数 a〜e | 測って決める(機能設計 §18.11。それまでは仮置きの値) | `tiled-plan.ts` |
| 1 タイルの結果の量・一時の上限・余裕 | 150 MB・10 GiB・2 GiB | `tiled-plan.ts` |
| 計画の寿命 | 10 分 | `tiled-service.ts` |
| 通信の失敗の連続 | 3 | `tile-scheduler.ts` |
| 置き場の書き込みの余裕 | 64 MiB | `tiled-store.ts` |
| 容量の警告 | 20 GiB | `mesh-tiled.service.ts` |
| 粗さの段の比・許容 | 1/4・1/16、±10%、作り直し 1 回 | `shared/mesh-tiled-api.ts`・`lod.py` |
| 縁を保つ重み | 測って決める(それまでは Open3D の既定値 1.0) | `lod.py` |
| `meshLod` の入力の上限・面の数の上限(`ProviderLimits.meshLod`) | 4 GiB・2,000 万面 | `schema.py`・`local-provider.ts` |
| `meshLod` の時間の上限 | 10 分 | `local-provider.ts` |
| 段の境・ヒステリシス | 1.0・3.0、× 1.1 | `tile-lod.ts` |
| 描く面と GPU の量の予算 | 2,000 万面・1 GiB。外した段の配列はその半分 | `tile-lod.ts`・`tile-loader.ts` |
| 選び直しの間隔 | 動いている間 200 ms | `tiled-layer.ts` |
| 取り寄せの同時の数・1 フレームの GPU の量 | 2・32 MB | `tile-loader.ts` |
| 全体の PLY の警告 | 2,000 万面 | `tiled-ply.ts` |
| 地図の名前を描く最小 | 12 px | `tile-map-geom.ts` |

### 19.10. なぜその構造か

方式の選択(統合の形・管理の場所・並行の単位・ボクセルの基準・粗さの段・結果の形式・段の選び方)の理由は機能設計 §18.1。ここにはプログラムの構造の判断だけを書く。

| 判断 | 採らなかった案と理由 |
|---|---|
| タイルの準備は §17 の `MeshRun` と `MeshService` の控えをそのまま呼び、口だけを差し替える | タイル専用の準備を持つと、点の読み・間引き・パノラマの準備が 2 つになり、片方だけ直る(§17.10 の 1 行目と同じ理由) |
| 間引きを範囲の局所の座標 R で行い、出力の原点を 0.1 mm の整数で引く | タイルの L で間引くと、芯の中心が 0.1 mm の格子に乗らないとき丸めが 1 ずれ、重なりの中の点が隣のタイルと違うボクセルに入る。継ぎ目の両側の代表の点がそろわない |
| 待ち行列と失敗の数えを IO の無い状態機械 `TileScheduler` に置く | `TiledService` に混ぜると、並行・取り消し・N の減らし・連続の失敗の組み合わせを偽の推論の口と時計で試すことになり、順の決まらない試験になる |
| 階の範囲を main が `site_model` を読み直して決める | renderer が区画を送ると、main は受けた幾何を確かめる手段を持たず、目録に信じていない範囲が残る |
| 目録を状態が変わるたびに一時のファイルから置き換える | 終わりにまとめて書くと、アプリの終了と停電で済んだタイルを再開に使えない。追記のログにすると読むたびに畳む処理が要る |
| 途中の結果の置き場を作業の置き場(`mesh-work/`)と分ける | `mesh-work/` は起動のときに全部消す約束(§17.2.5)で、再開に使う結果を置けない。点とパノラマの格子は再開で作り直せるので `mesh-work/` に残す |
| 保存した結果を開いたとき、ファイルを写さず `base` で指す | 1 フロアで 10 GB を開くたびに写すことになる。変わったタイルだけを `work` に置けば保存し直しも変わった分だけになる |
| 粗さの段を推論の部品で作り、面を削った後も `meshLod` で作り直す | main で減らすと quadric decimation を TS で持つことになり、色と縁の扱いを 2 か所に持つ |
| タイルの GLB を専用の worker で解析し、§14.5 のローダを通さない | ローダは任意の GLB の材質・補正・包み方を扱い、主スレッドで `GLTFLoader` を回す。数百の GLB を入れ替えるたびに主スレッドが止まる |
| 1 フレームの GPU の量で入れ替えを区切り、新しい段を描き始めるフレームで前の段を外す | 先に前の段を外すとタイルが消える。両方を残して 1 フレーム重ねると同じ面が重なってちらつく |
| `.svtiles` のローダが層を返す | `Object3D` 1 つを返す形では段の入れ替えと予算が外から効かない |
| アイテムと記録に `files` を持たせる | 保存先が `.svtiles` を読んで参照を決めると、保存先がこの形式を知ることになる |

### 19.11. 単体試験の分け方とカバレッジの除外

| 単位 | 対象 | 入力の作り方 |
|---|---|---|
| 格子と型 | `shared/tile-grid.ts`・`shared/mesh-tiled-api.ts`(条件・口の引数・`parseTiledManifest`) | 値を直接渡す。`tile-grid.json` を読む |
| 計画 | `tiled-plan.ts` | 範囲・階の列・パノラマの列・見積もり・論理コアの数・空きのメモリとディスクを直接渡す |
| 待ち行列 | `tile-scheduler.ts` | 出来事の列を渡して行いの列を比べる。並行・空きの不足・N の減らし・連続の失敗・取り消しの組み合わせ |
| 置き場 | `tiled-store.ts`・`pano-pool.ts` | 一時のフォルダ。書きかけの残り・起動のときの片付け・空きの不足の差し込み |
| 仕上げと作り直し | `tiled-finish.ts`・`tiled-rebuild.ts`・`tiled-ply.ts` | 小さなメッシュの配列と偽の `meshLod`。GLB は three の `GLTFLoader` で読み戻して R の位置を比べる |
| 保存 | `tiled-repository.ts` | メモリの保存先(§14.11.2)と失敗の差し込み。`base` と `work` の写し方 |
| 実行 | `tiled-service.ts` | 偽の推論の口・偽の錠・偽の `MeshService`・一時のフォルダ。取り消し・再開・実行を止める失敗・サイトの切り替え |
| renderer の段取り | `tiled-run.ts`・`tile-estimate.ts` | 偽の bridge と偽の `MeshRun` |
| 表示の判定 | `tile-lod.ts`・`tile-glb-parse.ts`・`tile-map-geom.ts`・`tile-loader.ts` の待ち行列と 1 フレームの量の区切り | カメラと箱・段の列を直接渡す。GLB は `mesh-glb.ts` が書いたもの |
| 推論の部品 | `lod.py`・`build.py` の段 `lod`・`input_job.py` の `meshLod`・同時の数 | pytest。合成の大きな部屋(§19.8)と小さな形(平面 1 枚・芯で切った箱) |

- カバレッジの除外(vitest): `tile-glb.worker.ts`(入口)・`view/mesh-tiled/tiled-layer.ts`(three)・`app/mesh-tiled/*.ts` の部品(`tile-map-geom.ts` を除く)。除外したものの振る舞いは E2E で見る。
- 品質の数え(機能設計 §18.11 の継ぎ目・切り落とし・粗さの段)は pytest で、§19.8 の部屋を 4 タイルで面張りして数える。

### 19.12. 対応関係

| 機能設計 | 実装対象 | 本章 |
|---|---|---|
| §18・§18.1 | 全体の構成 | §19・§19.1・§19.10 |
| §18.2.1 | `tiled-plan.ts`・`site-model.ts`・`tiled-range.ts` | §19.2.1・§19.4.2 |
| §18.2.2 | `shared/tile-grid.ts` | §19.2.1 |
| §18.2.3 | `tiled-plan.ts`・`tiled-run.ts`・`tiled-service.ts` | §19.4.2・§19.4.4・§19.5.2 |
| §18.2.4 | `shared/mesh-tiled-api.ts`・`settings-store.ts` | §19.2.2 |
| §18.3.1・§18.3.5 | `tiled-service.ts`・`tiled-run.ts`・`tile-scheduler.ts` | §19.4・§19.5.2・§19.6 |
| §18.3.2 | `tiled-run.ts`・`mesh-run.ts`・`mesh.worker.ts`・`tiled-finish.ts` | §19.2.1・§19.5.2・§19.4.6 |
| §18.3.3 | `tile-scheduler.ts`・`pano-pool.ts`・`tiled-plan.ts` | §19.4.2・§19.4.3 |
| §18.3.4 | `tiled-plan.ts`・`tile-estimate.ts` | §19.2.3・§19.4.2 |
| §18.4.1 | `mesh-input.ts`・`mesh-output.ts`・`schema.py` | §19.3.3 |
| §18.4.2 | `lod.py`・`build.py` | §19.7.1・§19.7.2 |
| §18.4.3 | `inference-provider.ts`・`local-provider.ts`・`input_job.py`・`lanes` | §19.3.3・§19.7.3・§19.7.4 |
| §18.5.1〜§18.5.5 | `shared/mesh-tiled-api.ts`・`tiled-store.ts`・`tiled-finish.ts`・`mesh-glb.ts` | §19.2.4〜§19.2.6・§19.4.6 |
| §18.5.6 | `tiled-finish.ts`・`tiled-repository.ts` | §19.3.4・§19.4.6・§19.4.7 |
| §18.6.1 | `tiled-layer.ts` | §19.5.3 |
| §18.6.2 | `tile-lod.ts` | §19.5.3 |
| §18.6.3 | `tile-loader.ts`・`tile-glb-parse.ts` | §19.5.4 |
| §18.7 | `shared/mesh-tiled-api.ts`・`ipc.ts`・`preload.ts`・`tiled-service.ts`・`mesh-service.ts` | §19.1.5・§19.3.1・§19.3.2 |
| §18.8.1〜§18.8.3 | `tiled-range.ts`・`tiled-confirm.ts`・`mesh-tiled.service.ts` | §19.5.1・§19.5.2 |
| §18.8.4 | `tile-map.ts`・`tile-map-geom.ts` | §19.5.5 |
| §18.8.5・§18.8.7 | `mesh-section.ts`・`mesh-tiled.service.ts` | §19.5.1 |
| §18.8.6 | `mesh-compare.ts`・`tiled-layer.ts`・`mesh-select.ts`・`tiled-service.ts` | §19.5.5・§19.4.7 |
| §18.9.1 | `tiled-service.ts` | §19.4.1 |
| §18.9.2 | `tile-scheduler.ts`・`tiled-store.ts` | §19.2.4・§19.4.4 |
| §18.9.3 | `tiled-progress.ts`・`tiled-service.ts` | §19.3.1・§19.4.2 |
| §18.9.4・§18.9.5 | `tiled-service.ts`・`tiled-store.ts`・`tiled-run.ts` | §19.2.5・§19.4.6・§19.6 |
| §18.9.6 | `tile-scheduler.ts`・`tiled-service.ts` | §19.3.2・§19.4.5 |
| §18.10.1 | `tiled-repository.ts`・`tiled-rebuild.ts` | §19.3.4・§19.4.7 |
| §18.10.2 | `tiled-repository.ts`・`model-loader.ts`・`storage-provider.ts` | §19.3.4・§19.4.7 |
| §18.10.3 | `tiled-ply.ts` | §19.4.7 |
| §18.11 | `mesh_room.py`・`mesh_score.py`・`tile_grid.py` | §19.8・§19.11 |
| §18.12 | 本表 | §19.12 |
| §18.13 | 本章の既知の制約 | §19.7.2・§19.13 |

### 19.13. 既知の制約

- 指摘は `done` の後に renderer が行うので、指摘の途中で取り消したタイルは指摘の無いまま残り、再開でもやり直さない。やり直すにはタイルを選んでやり直す。
- 段の選びは細かい段の外接の箱で代えるので、粗さの段の箱が細かい段より小さく縮んだタイルでは r が少し小さく出る。
- ライブラリから置いたタイル化したモデルの配置は、全タイルの段 1 を 1 つの `Group` で描き、段の入れ替え(§19.5.3)はしない。
- Open3D の `boundary_weight` の有無・頂点の色を保つか・減らしが決まった結果を返すかは、固定する版で確かめる(機能設計 §18.13)。無いときは §19.7.2 の差し替えにする。
- 時間の係数・縁の重み・段の境・予算は測るまでの仮置きで、見積もりの時間は実際と大きく違いうる。
- `lanes.py` の `cpu` の同時の数を 1 より大きくするのは本機能だけで、プレートの読み取りの OCR は `cpu` を 1 つずつ使う(同じ実行の錠の下なので重ならない)。
