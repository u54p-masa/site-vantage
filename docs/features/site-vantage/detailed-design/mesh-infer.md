<!-- detailed-design.md の分割パーツ(17. 箱の中の点群のメッシュ化とパノラマによる修正のうち 17.7〜17.13。推論の部品の側・合成の部屋と数え方・定数・構造の理由・単体試験・対応関係・既知の制約)。§17〜§17.3 は mesh.md、§17.4〜§17.6 は mesh-main.md。目次: ../detailed-design.md -->

### 17.7. 推論の部品の側

値の正は機能設計 §16.5(仮置きの値)。ここには段の分け方、関数の入出力と前提、誤りの返し方を書く。値は見出しの条件と §17.9 の定数で受け、段の関数は既定値を持たない(同じ見出しで同じ結果を出し直せるため)。

段の関数は、部材の当てはめの側(オブジェクト化。site-vantage-bim ブランチで設計中)も塊ごとの面張りに使う。そのため、段の関数は見出し・作業の置き場・進みを知らず、配列と値だけを受けて返す。段取り(`build.py`)だけが見出しを読み、関数を順に呼ぶ。

![面張りの子プロセスの段とモジュール](../diagrams/mesh-detail-build.png)

#### 17.7.1. モジュールと依存

`sv_inference/mesh/` に置く。幾何は NumPy・SciPy と Open3D だけを使う(CPU のみの形に PyTorch が無いため)。

| モジュール | 責務(持たないもの) |
|---|---|
| `input_job.py`(`sv_inference/` の直下) | 入力を分けて送るジョブ(§17.7.2)。開く・塊・閉じる・結果の塊の受け渡し・寿命・作業の置き場。要求の種類の中身を知らない。`server.py` の `App.dispatch` の表に口を足して呼ぶ |
| `childproc.py`(同上) | 子プロセスの起動(許した環境変数だけ)・親への結び付け(Windows の Job Object、Linux の `PR_SET_PDEATHSIG`)・猶予の後の強制終了。`llama_server.py` の `_set_parent_death_signal`・`_WindowsJob` をここへ移して共有する。Linux では子を推論の部品の終わりまで生きるスレッドから起動する(`PR_SET_PDEATHSIG` は起動したスレッドの終わりで子を殺すため。§15.16.1) |
| `progress.py`(同上) | 要求 ID ごとの段・進み・取り消しの印の表と `CancelToken`・`Cancelled`(`segment.py` から移す。`App._current` の 1 つを置き換え、`/v1/cancel` と `/v1/job-progress` が引く) |
| `lanes.py`(同上) | 通り道 `gpu`・`cpu` の占有(プレートの読み取りの詳細設計 §16.4.2 の形)。`gpu` は 1 つ、`cpu` は能力の `concurrentMax` まで。使用中なら 409 `busy`。`read-text` の `ocr` も `cpu` の席を取るが、OCR の子は 1 つなので印 `solo` で 1 つずつにする |
| `mesh/child.py` | 面張りの子プロセスの親の側(§17.7.3)。起動・進みの行の読み・取り消しの伝え・2 秒の後の終了・終わり方の写し |
| `mesh/build.py` | 子の中の段取り(§17.7.4)。見出しを読み、段の関数を順に呼び、段の間で取り消しと進みを扱う。幾何の判定を持たない |
| `mesh/schema.py` | 見出し・条件・結果・統計の dataclass(`MeshHeader`・`BoxL`・`VoxelSpec`・`MeshConditions`・`PanoInput`・`BlobRef`・`MeshArrays`・`MeshStats`・`PanoUse`)と、JSON との行き来・検証 |
| `mesh/inputs.py` | 入力のファイルの塊を `np.memmap` で配列として見る(写さない)。格子は `PanoGrid`(奥行き・点の数・出どころ・マスク・推定・色)にまとめる |
| `mesh/stages.py` | 段の関数の入口(下表)。中身は下の各モジュールにあり、他の段取り(オブジェクト化)はこの入口だけを import する |
| `mesh/grid.py` | 格子の画素 ↔ 方向の式、3 × 3 の近傍、画素の分類(§17.7.5)。`shared/mesh-grid.ts` の対 |
| `mesh/normals.py`・`poisson.py`・`membrane.py`・`holes.py`・`clip.py`・`colorize.py` | §17.7.6〜§17.7.10 |
| `mesh/result.py` | 結果の枠の形の組み立て |
| `mesh/measure.py` | 膜の割合 `membrane_ratio` と点からの距離の中央値 `distance_median`。確かめ(§17.7.12)が配布物の中で使い、`tests/mesh_score.py` も同じ関数を使う(数える関数を 1 つにするため) |
| `mesh/compare.py`・`pano_depth.py`・`models/depth.py` | 見比べの指摘と深度推定の 1 要求(§17.7.11)。GPU の形でだけ読み込む |

段の関数(`mesh/stages.py`):

| 関数 | 受けるもの | 返すもの |
|---|---|---|
| `estimate_normals(points, v, fixed=None)` | 点(L、float64)、ボクセルの大きさ、法線の決まった点の印と法線(任意) | 法線。`fixed` の点は推定の近傍に入れず、受けた法線をそのまま返す |
| `orient_normals(points, normals, grids, fixed=None, fallback)` | 点と法線、パノラマの格子、決まった点(向けない)、どのパノラマにも写らない点の向け方(最も近いパノラマの側か、指定した点から離れる側) | 向けた法線、点ごとに写したパノラマの番号(無ければ −1) |
| `poisson(points, normals, depth)` と `trim_density(mesh, densities, percent)` | 点と法線、深さ。密度と下位の割合 | メッシュと頂点ごとの密度。削った後のメッシュと削った面の数 |
| `remove_membranes(mesh, marks, grids, rays=None, rounds)` | メッシュ、面ごとの印、パノラマの格子、パノラマごとに光線を出す画素の真偽の格子(任意。無ければ見えた画素と決められない画素。§17.7.8)、回数の上限 | 削った後のメッシュ・印・各面の元の面の番号、統計 |
| `fill_holes(mesh, points, grids, box, voxel)` | 膜を削ったメッシュ、代表の点、格子(推定と色を持つもの)、範囲、ボクセル | 補う点(位置・色・法線・元のパノラマ)、パノラマごとの使い方 |
| `clip_to_box(mesh, box)` | メッシュ(印を除く)、箱 | 切った後のメッシュと、各面の元の面の番号 `parent` |
| `colorize(mesh, points, colors)` と `distance_marks(mesh, reps, threshold)` | メッシュと色の元の点。面と距離の元の点(補った点を除く)と閾値 | 頂点の色。面ごとの距離と、閾値を超えた面の印 |

- 印は段の関数の外で運ぶ: 面を消す・分ける関数は各面の元の面の番号を返し、呼び手が `marks[parent]` で写す。
- 段の中の区切り(パノラマごと・光線の束ごと)を持つ関数(`orient_normals`・`remove_membranes`・`fill_holes`)は、任意のキーワード `step(ratio)` を区切りごとに呼ぶ。段取り(`build.py`)はそこで取り消しを確かめて進みを出し、段の関数は取り消しも進みも知らない。`orient_normals` の `fixed`・`fallback` はキーワードで渡す。
- 点は L の float64 の配列で受ける(入力は float32 だが、計算の中で丸めを重ねないため)。メッシュは `MeshArrays`(頂点 float64・面 int32)で、Open3D の型は関数の中だけで使う。

#### 17.7.2. 入力のジョブ(`input_job.py`)

- 置き場: 作業の置き場(版の環境の `work/`)の `jobs/<requestId>/` に `header.json`・`input.bin`・`result.svf`。`requestId` は正の安全な整数(§17.3.4)だけを受ける。起動のときに `jobs/` の下を全部消す。
- 開く: 見出しを `schema.py` で検証し(未知のキー・塊の表の隙間・長さの不一致・上限の超え・奥行きのあるパノラマが 0 は 400)、空きが `totalBytes` + 2 GiB に満たなければ 503 `disk`。同じ `requestId` を同じ見出しでもう一度開くと同じ答えを返し、違う見出しなら 400。
- 塊: `seq` が最後の番号 + 1 なら `input.bin` の末尾に足して SHA-256 を進め、最後の番号と同じなら捨てて成功を返す。他の番号と、合計が `totalBytes` を超える塊は 400。
- 閉じる: 塊の数・合計・SHA-256 が合えば `cpu` の通り道(`lanes.py`)を取って子を起動する(取れなければ `queued`)。`gpu` の通り道とは独立に取り、モデルの読み込み中でも受ける。合わなければ 400 とし、ジョブと入力を消す。
- 寿命: 開いた後か最後の塊から 60 秒塊が届かないジョブは取り消し済みにして消す。結果は全部の塊を返してから 60 秒、受け取られなければ済んでから 10 分で消す。取り消し・失敗ではすぐ消す。
- 同時: 子は能力の `concurrentMax` まで(§16 の実行では main が 1 つずつ送る)。超えた分は `queued` で待つ。

#### 17.7.3. 子プロセスと取り消し(`mesh/child.py`)

- 起動: `python -m sv_inference mesh-child --job <置き場> --threads <n>` を `childproc.py` で起動し、環境に `OMP_NUM_THREADS` を n で足す。子の標準出力は進みの JSON の行(`{stage, ratio, detail}`)だけで、親は `progress.py` の要求 ID の行へ写す(`/v1/job-progress` が読む)。標準エラーは行の数だけを数えて捨てる。
- 取り消し: `/v1/cancel` で親の `CancelToken`(`progress.py`)に印が付くと、子の標準入力へ `cancel` の行を書く。子は読み取りの thread で自分の `CancelToken` に印を付け、段の間と段の中の区切り(パノラマごと・光線の束ごと・面の 50 万ごと)で確かめる。親は 2 秒待って子が終わらなければ、子のプロセスの木を終わらせる(Open3D の 1 回の呼び出しは中で止まらないため)。
- 終わり方: 0 は済み(`result.svf` がある)、10 は `memory`(`MemoryError`)、11 は `disk`(空きの不足の `OSError`)、12 は取り消し、他は `modelFailed`。例外の文を親へ渡さない。
- 時間の上限は main が持ち(§17.3.4)、超えたら取り消しを送る。
- 子の環境は許した変数(§15.3.1)に `OMP_NUM_THREADS`・`PYTHONUNBUFFERED`・`PYTHONPATH`(`sv_inference` のパッケージの親のフォルダ。秘密を含まない)を足したもの。子は版の環境の Python で `sv_inference` を import する。`PYTHONPATH` は動いている推論の部品のパッケージの位置から求めるので、導入した版では main が推論の部品へ渡す版の環境の `src`(§15.3.1)と同じになり、開発と試験では `inference/src` になる。部材の当てはめの孫(`bim/objworker.py`。§20.7.1)も同じ規則で渡す。

#### 17.7.4. 段取り(`mesh/build.py`)

| 段(`stage`) | 呼ぶもの | 出力 |
|---|---|---|
| `normals` | `inputs.load` → `estimate_normals` → `orient_normals`(向け方は最も近いパノラマ) | 点・法線・格子 |
| `poisson` | `poisson.depth_for`(条件が自動のとき)→ `poisson` → `trim_density` | メッシュ、面張りの直後と密度で削った面の数 |
| `membrane` | `remove_membranes`(`rays` なし、回数 3) | 膜を削ったメッシュ、塞いだ疑いの印 |
| `holes` | `fill_holes` → 補う点があれば、代表の点と補う点で `normals`〜`membrane` を 1 回(補う点は `fixed`) → 補完で足した面の印 | やり直したメッシュと印 |
| `clip` | `clip_to_box`(見出しの `box`)→ 印を `parent` で写す | 切ったメッシュ |
| `color` | `colorize`(代表の点と補う点)→ `distance_marks`(代表の点) | 色・距離・離れた面の印 |
| (結果) | `result.write` | `result.svf` |

- 段の予定は見出しの条件とパノラマの `estimate` の有無で決まる。`holes` を飛ばすのは条件で切った・推定のあるパノラマが無いときで、補う点が 0 なら「補う所が無かった」として `normals` からのやり直しをしない。
- 決まった結果: 段に入る前に `o3d.utility.random.seed` と NumPy の `default_rng` に見出しの種を与える。点は受けた順(ボクセルの番号の順)、パノラマは見出しの順に処理する。
- 補完で足した面: やり直した後の面の 3 頂点それぞれの最も近い点(代表の点と補う点の `cKDTree`)がすべて補う点である面。
- 返す前に、頂点が箱の各辺の半分 + 0.1 mm の内にあることを確かめ、外れれば `modelFailed`(段の関数の誤りなので結果を返さない)。面が 0 なら `empty`。

#### 17.7.5. 格子と画素の分類(`mesh/grid.py`)

- 式: 機能設計 §16.4.3。方向はサイトの軸で求め、L へは見出しの yaw で −yaw 回す。逆の写し(方向 → 画素)は床を取り、列は輪で、行は 0〜1,023 に収める。
- 近傍: 3 × 3。横は輪、上の端の外は同じ行の経度を半周ずらした画素(`wrapEquirectPixel` と同じ)。`near`(近傍の正の奥行きの最小)・`far`(最大)・`count3`(点の数の和)を格子ごとに一度求める。
- 分類: 機能設計 §16.5.5 の順に、`near` が無い・点群から作った格子で `count3` < 3・`far − near` > max(0.3 m, near × 5%)・マスクの画素なら決められない、他は見えた(d = `near`)。d < 0.5 m の画素は光線を出さない。
- 格子の値は単精度なので、格子の値との比べ(分類の幅・写したかの幅・塞いだかの幅・穴の画素の幅)には 1e-5 m の幅を足す(閾値の上の値が単精度の丸めで外れないため)。
- 試験ベクトル `inference/tests/vectors/mesh-grid.json`(画素 ↔ 方向、近傍、分類の例)を vitest と pytest が両方読む。

#### 17.7.6. 法線(`normals.py`)

- 推定: Open3D の `estimate_normals`(半径 3v・最大 30 点の混合の探索)。`fixed` の点は探索の木に入れず、受けた法線を返す。
- 向け: 点ごとに、近い順に 16 枚までのパノラマ(SciPy の `cKDTree`)を順に見て、点の方向の画素の `near` が正で d ≤ `near` + max(0.1 m, d × 1%) のものを写したパノラマとする。法線とそのパノラマへの向きの内積が負なら反転する。どれにも写らない点は `fallback` に従う。
- 16 枚の候補を順位ごとに全部の点へまとめて当て、点の数 × パノラマの数の総当たりを避ける。

#### 17.7.7. 面張りと密度(`poisson.py`)

- 深さ: `depth_for(range, v)` = ⌈log₂(1.1 × 範囲の最も長い辺 ÷ v)⌉ を 9〜12 に収めた値。`shared/mesh-box.ts` の `autoDepth` と試験ベクトル `mesh-depth.json` を共有する。
- Poisson 法: `create_from_point_cloud_poisson`(scale 1.1・linear_fit 偽・`n_threads` は 1)。Open3D 0.19 の Poisson 法は 2 スレッド以上では同じ入力でも頂点の値が呼ぶたびに変わり、密度で削る面と切り落とした後の面の数が 1〜2 ずれる(1 スレッドでは一致する)ので、見出しのスレッドの数を渡さない(機能設計 §16.3.4 の決まった結果)。
- 密度: 割合 q が 0 なら削らない。他は密度を昇順に並べた q × 頂点の数(床)番目の値を閾値とし、閾値より小さい頂点とそれを持つ面を削る。閾値は q について減らないので、削る集合は q を上げると広がるだけである(要件 AC-432)。

#### 17.7.8. 膜(`membrane.py`)

- 場: Open3D の `RaycastingScene` に今のメッシュを入れ、光線を 262,144 本ずつ当てて当たりの距離 t と面を受ける。
- 画素: パノラマごとに §17.7.5 の分類を 1 回求め、見えた画素と決められない画素から光線を出す。`rays` があれば、その真偽の格子が真の画素だけにする。
- 面ごとに、塞いだ(見えた画素で t < d − max(0.1 m, d × 1%))・見えた(|t − d| がその幅以内)・決められない画素の当たり、の数を数える(`np.bincount`)。
- 回: 全部のパノラマを当てた後に塞いだ面を削って場を作り直し、新しく塞いだ面が無くなるか回数の上限で終える。塞いだ疑いの印は最後の回の数えで、塞いだ・見えたが 0 で決められない当たりがある面に付ける。
- 返す各面の元の面の番号は、最初のメッシュの面の番号で、削った面を除いた並び。統計はパノラマごとの塞いだ面の数、1 回目の見えた・決められない画素の割合、行った回数。

#### 17.7.9. 穴の補完(`holes.py`)

- 尺度と偏り: 見えた画素でマスクの外かつ推定が正の画素の組 (d, e) から、最小二乗で始めて Huber の重みの最小二乗を 3 回(残差の尺度は 1.4826 × 残差の絶対値の中央値、下限 1 mm、閾値はその 1.345 倍)で a・b を求める。組の数・a の範囲・残差の中央値の判定は機能設計 §16.5.7 で、外れたパノラマは `scaleMismatch`。
- 穴の画素: 機能設計 §16.5.7 の条件。メッシュの当たりは膜を削った後の場で求める。
- 補う点: 穴の画素の e' の点を L に置き、写真の色と、元のパノラマへ向く法線を付ける。見出しのボクセルの番号で、代表の点のあるボクセルの点を捨て、同じボクセルの点は位置と色を平均する(画素の順の float64 の和)。

#### 17.7.10. 切り落とし・色・距離(`clip.py`・`colorize.py`)

- 切り落とし: 箱の 6 つの面を 1 つずつ当てる。面からの符号付きの距離 s で、全頂点が s ≤ 0 の面は残し、s ≥ 0 で 1 つでも正の面は捨て、他は三角形を切って 1 つか 2 つの面にする。辺の上の新しい頂点は、その座標を面の値にそろえ、(辺の両端の番号, 箱の面)で 1 つにする(隣の面と頂点を共有し、切り口に隙間を作らない)。面積が 1e-12 m² 未満の面は捨てる。切り口を閉じる面は足さない。
- `parent` は分けた面にも元の面の番号を持たせる。最後に使われない頂点を除く。
- 色: 頂点ごとに、代表の点と補う点の最も近い点の色。距離: 面の重心から最も近い代表の点(補う点を除く)まで。

#### 17.7.11. 深度推定と見比べの指摘(`pano_depth.py`・`mesh/compare.py`)

- 深度推定: 大きさを確かめ、`gpu` の通り道を取り、`residency.py` の 1 つずつ載せる段で深度推定のモデルを載せ(SAM・Qwen3-VL を退かす。どの段でも 1 つずつ)、`models/depth.py` の包みで m の奥行きを求める。モデルの候補と切り替えは機能設計 §16.2.3・§16.13。GPU のメモリの不足は 503 `gpuMemory`、時間切れ・失敗は 200 の中の `status`。
- 指摘: 面の組ごとに写真と描画の 2 枚を 1 つの問いで Qwen3-VL(`models/qwen.py` の llama-server の口)に見せ、決まった英語の指示で `[{box_2d, label}]` の JSON を温度 0 で返させる。読みは §14.7 の箱の JSON の扱い(`boxes.py`)に従い、読めない箱は捨てて `dropped` に数え、面あたり 16 個・文 200 字で切る。

#### 17.7.12. 能力・確かめ・CPU のみの形

CPU のみの形は導入の記録の版ごとの `variant`(`gpu`・`cpu`)で表す。推論の部品の置き方の `form`(`native`・`wsl`)とは別の軸で、どちらの置き方とも組める。

| 置き場 | 足すもの |
|---|---|
| `inference-record.ts` の `InstalledVersion` | `variant`。無い記録(今までの記録)は `gpu` と読む |
| `manifest.ts` の `Manifest` | `variant`。`cpu` の配布物は `models`・`tiers` が空で `llama` が null、`compat` は CPU のみの列(機能設計 §16.2.2)。配布物の名前は `site-vantage-inference-cpu-<版>.zip` |
| `scripts/package-inference.ts` | `--variant cpu` で `requirements-cpu-win.lock`・`requirements-cpu-linux.lock`(PyTorch・SAM 3.1・llama.cpp を含まない)から作る。両方の形の lock に同じ版の Open3D を入れる。GPU を使う形の配布物にも CPU のみの形の lock 2 本を入れ(GPU の点検を満たさない PC で同じ配布物から CPU のみの形で入れるため)、欠ければ止める |
| `install-check.ts` の `runInstallCheck` | `CheckInput.variant`。`gpu` で `gpu` の行だけが満たされないとき、`CheckResult` に CPU のみの形の申し出を立てる。`cpu` では `gpu` の行を作らない |
| `install-job.ts` | 申し出を出す段 `askCpu`(`askWsl` と同じ待ち方)と操作 `continueCpu`。`cpu` ではモデルの選択・同意・取得の段を飛ばし、確かめを `verify mesh-sample` にする。lock は配布物の `variant` でなくジョブの形(`continueCpu` の後は `cpu`)で選ぶ(`requirements-cpu-win.lock`。WSL2 の形は `setup-user.sh` が `manifest.json` の `variant` で `requirements-cpu-linux.lock` を選び、llama.cpp の組を受けない)。`continueCpu` で GPU を使う形の配布物を `cpu` で入れるときは、版の環境の `manifest.json` の `variant` を `cpu` に書き換えて保存する(`markCpuVariant`。`files` に `manifest.json` 自身は入らないのでハッシュの確かめは変わらない。推論の部品の `variant_of` が読む形と記録の `variant` を揃える)。`verify env` は `cpu` の中身(`manifest.json` と NumPy・Open3D の import)を見て、通らなければ `askWsl` を出さずにその理由で止める(WSL2 にしても CPU のみの形は変わらないため。§15.5.9) |
| `ai-judge.ts` | `cpu` の記録では AI のラベル付けを `unusable`(理由 `cpuOnly`)とし、段・方式を空にする |
| `renderer/app/inference-dialog.ts` | 段 `askCpu` を待つ間(進みの `stage` が `askCpu` かつ busy)、`askWsl` と同じ型の知らせの枠(data-testid `inference-ask-cpu`)に `aiLabel.install.askCpu`(GPU とドライバの点検を満たさないこと、CPU のみの形ではメッシュ化だけが使え AI のラベル付けは使えないこと)と、主のボタン「CPU のみで導入する」(`inference-continue-cpu`、`ai.install('continueCpu')`)・「やめる」(`inference-stop-cpu`、`ai.cancelInstall()`)を出す。同意は押すこと自体で得て、別の確かめの欄は置かない。待つ間は失敗文を出さない(`askWsl` と同じ)。待ちの判定は単体試験で引ける純な口にする |

- 調べ(`probe.py`): 出力に `open3d`(読み込めた版か null)、作業の置き場(`work/`)の空き `workFreeBytes`、深度推定の重みの有無 `depthWeights`(記録のモデルの表の `depth-any-panoramas`・`depthmaster`・`moge` のどれかの取るファイルがそろうか)を足す。`LocalProvider` は Open3D の版が互換の表にあるとき `meshBuild` を、§17.3.2 の判定を満たすとき `panoDepth`・`meshCompare` を `requestKinds` に入れる。
- 確かめ(`verify.py`): 下位のコマンド `verify mesh-sample`(段を取らない)。合成の部屋(§17.8)を間隔 2 cm・パノラマ 1 枚・ボクセル 5 cm に縮めた見本を面張りの子で面張りし、面の数が基準の ±1%、膜の割合と距離の中央値が基準以下であることを見る。時間と子の PC のメモリのピークを記録の確かめの結果に残す。
- 見本は基準だけを git と配布物に置き、入力は導入先の確かめが作る(2026-11-08 のユーザーの報告で、CPU のみの形の導入が見本の無さで `sample` に落ちた。要件 REQ-1098)。基準は `inference/samples/mesh/reference.json`(`faces`・`facesTolerance` 0.01・`membraneRatioMax`・`distanceMedianMax` は要件 §4.16.7 の合格線、`rect` は開口の矩形、`measured` は作ったときの実測の控えで判定には使わない)。作り直すときは `tests/mesh_room.py` の `dump_sample`(`python tests/mesh_room.py <出力>`)の `reference.json` を写す。
- 入力(`job/header.json`・`job/input.bin`、箱の中の点 `box-points.npy`)は合わせて約 14 MB あり(`input.bin` は `package-inference.ts` の重みの拡張子 `.bin` にも当たる)git に置かない。配布物は組み立ての PC で Node だけで作る(`ai-label` 詳細設計 §15.5.6。Python が無い)ので、組み立てのときにも作らない。
- `verify_mesh_sample(sample_dir, work_dir, *, build=None)`: `reference.json` が無い・読めなければ `sample`。`sample_dir` に入力の 3 つ(`MESH_SAMPLE_INPUTS`)がそろえばそれを使い(今までの形)、そろわなければ `work_dir` の下の作業のフォルダ(`verify-` の一時フォルダ)に `build_mesh_sample`(`mesh/sample.py` の `build_sample`)で入力を作り、箱の中の点を受け取る。作業のフォルダは面張りの後に成否を問わず消す。時間 `seconds` は面張りの子の分だけを測る(生成の数秒〜十数秒を含めない)。進みの行は今までどおり段 `verifySample` の 0/1 と 1/1(生成の間の行は足さない。`install-job.ts` の読みを変えないため)。
- `mesh/sample.py`: 合成の部屋の模型(§17.8 の `generate_room`・`build_input` とその依存)と見本の入力 `build_sample(job_dir, spec=None)`(間隔 2 cm `SAMPLE_SPACING`・パノラマの 2 番 `SAMPLE_PANORAMA`・ボクセル 5 cm `SAMPLE_VOXEL`・スレッド 2)。部屋の定義は同じフォルダの `mesh-room.json`(`pyproject.toml` の package-data)で、`tests/fixtures/mesh-room.json` と同じ中身にする(E2E の偽 IVION が後者を読むため 2 つ置き、単体試験が一致を見る)。生成は部屋の `seed` と入力の `seed` 0 の `default_rng` で決まり、同じ定義なら同じバイトになる。
- 配布物の検査: `package-inference.ts` の `buildManifest` は `samples/mesh/reference.json` が無ければ止める(どちらの形でも CPU のみの形で入れうるので `verify mesh-sample` が流れるため)。`verify.ts` の `verifyInferenceBundle` も zip の中にそれが無ければ外れにする。
- 確かめ(`verify.py` の `verify_env`): `__main__.py` が `variant_of` の形を渡す。`cpu` は PyTorch・SAM 3.1・llama.cpp を見ず、`manifest.json` が読めること(種別 `manifest`)と NumPy・Open3D の import(種別 `meshDeps`)だけを見る。
- CPU のみの形(`manifest.json` の `variant` が `cpu`)の `serve` は `--tier` を要さず、モデルを読まずに `idle` になり(PyTorch を import しない)、健康確認の `tier`・`precision`・`gpuMemoryUsedMiB` は null(読み込み中と同じ扱い)、`models` は空。
- アプリの外からの導入(§15.5.7 の `install.sh`)は GPU を使う形の配布物だけを入れる。`variant` が `cpu` の配布物を渡されたときは、アプリの設定の「推論の部品」から導入するよう案内して何も作らない(CPU のみの形の申し出 `askCpu` はアプリの導入にだけある)。

### 17.8. 合成の部屋と数え方

単体試験(pytest)と E2E が同じ部屋を使う。部屋の正は 1 つの定義のファイルに置き、点を作る関数と数える関数は Python に 1 つだけ持つ。

| ファイル | 中身 |
|---|---|
| `inference/tests/fixtures/mesh-room.json` | 機能設計 §16.11 の部屋(床 6 m × 4 m・高さ 3 m)、開口と開口の先の壁、点の抜け、面ごとの色、パノラマの位置 3 つ、点の間隔と雑音、乱数の種、クロップの箱、偽の深度推定の尺度・偏り・雑音、偽のマスクの範囲 |
| `inference/src/sv_inference/mesh/sample.py`・`mesh-room.json` | 部屋の模型(下の `generate_room` から `build_input` まで)と見本の入力 `build_sample`。導入先の確かめが使うので配布物に入る(§17.7.12)。`mesh-room.json` は上の定義と同じ中身 |
| `inference/tests/mesh_room.py` | `sv_inference.mesh.sample` の模型(点を作る `generate_room`、正解の奥行き `truth_depth`、点群から作る格子 `cloud_depth_grid`(`mesh-depth.ts` の対)、間引き `voxelize`(`mesh-voxel.ts` の対。0.1 mm の丸めは §17.10 の関数)、偽の推定とマスク、main が作る入力の再現 `build_input`)を読み込んで同じ名前で出し直し、タイル化の入力の再現(§19.8)、E2E のための書き出し `dump`(サイト座標の点・色・パノラマの位置と、定義のクロップの箱をサイト座標の中心・辺・yaw で。§19.8 の底面の中心と辺の形の箱は中心を辺の高さの半分だけ上げる)、基準を作り直す `dump_sample` を足す |
| `inference/tests/mesh_score.py` | 数える関数(下記) |
| `inference/tests/vectors/mesh-grid.json`・`mesh-voxel.json`・`mesh-depth.json` | 格子・ボクセルの番号(負の座標と境、丸めの .5 と負の値の組を含む)・深さの自動の期待。vitest と pytest が両方読む |
| `inference/tests/fakes/` | E2E の偽の深度推定 `depth.py`(R の値 ÷ 25.5 を m とする)・偽の指摘と写り込みのマスク `models.py`(写真と描画の差の大きい画素を囲む箱、マゼンタの画素のマスク)。どれも色で決め、`e2e/fake-inference/` と同じ筋書き。それを差し込んで `sv_inference` の `main` を呼ぶ起動の包み `run.py`(下位のコマンドの前の引数 `--variant` で `gpu`・`cpu`、`--root` で版の環境の置き場、`--log` で標準エラーの控えのファイルを受ける。推論の部品の子の環境は main が許した変数だけなので、環境変数では渡らない)。子プロセスの試験の偽の子 `child.py`。配布物は `tests/` を含まないので本番では差し込めない |

`generate_room(spec, *, spacing=None, seed=None)`:

- 面: 床・天井・4 つの壁の内側に間隔の格子で点を置き、開口と点の抜けの矩形の中を除く。開口の側面(壁の厚み)と、開口の先 3 m の壁にも点を置く。
- 見え: 開口の先の壁の点は、どれかのパノラマからの線分が開口の矩形を通るものだけを残す(部屋の中の点は凸の部屋なので全部見える)。
- 雑音: 面の法線の向きに `default_rng(seed)` の正規分布を足す。
- 出力: サイト座標の点(float64)、色、点の出どころ(面の名前)、パノラマの位置、正解の面の列。
- 奥行きのタイルのある版は `truth_depth` を格子にしたもの、無い版は `cloud_depth_grid` で作ったもの。

数える関数(合否の判定の値は試験の側に置き、ここには持たない):

| 関数 | 数えるもの |
|---|---|
| `membrane_ratio(mesh, rect)` | 重心が、矩形を壁の厚みの分だけ外へ伸ばした角柱の中(壁の内の面の −2 cm から外の面の +2 cm まで。点の抜けは厚みの無い壁なので内の面の ±2 cm)にあり、開口の側面でない面の面積の和 ÷ 矩形の面積。側面は、重心が矩形の辺から 2 cm 以内で法線がその辺の軸と 45° 以内の面(開口の両脇・床・まぐさの真の面)。開口と点の抜けに当てる(開口が開いたままか)。膜は内の面にも外の面にも張りうり、側面の面は矩形の縁に重心が来ても膜ではないため |
| `distance_median(points, mesh)` | 箱の中の全解像度の点からメッシュまでの距離の中央値(`RaycastingScene.compute_distance`) |
| `backface_ratio(mesh, panos)` | どれかのパノラマから最初に当たる面のうち、最も近い見えたパノラマへの向きと法線の内積が負の面の割合 |
| `outside_vertices(mesh, box)` | 箱の外(各辺の半分 + 0.1 mm)の頂点の数 |
| `cut_edges(mesh, box)` | 境界の辺(1 つの面だけが持つ辺)を、両端が同じ箱の面の上(0.1 mm 以内)にある辺と他に分けた数と、他の辺の中点の列(試験が開口と点の抜けの縁の上にあることを確かめる。切り口の一致) |
| `filled_distance(points, plane)` | 補った点から正解の壁の面までの距離の中央値 |

E2E は `e2e/fake-ivion/mesh-room.ts` が部屋の定義(既定は定義のまま、見本は点の間隔だけを粗くした写し)を作業フォルダに書いて `inference/.venv` の Python で `dump` を呼び、書いた点を Potree 2 のノード(1 ノード 200,000 点を超えると箱を半分ずつに分けた八分木。親は 8 点に 1 点を持つ)に組んでサイトとして配る。パノラマは各位置から部屋の内側の面へ光線を飛ばした正距円筒で、R の値を距離 × 25.5(偽の深度推定の筋書き)、G・B を面の色にし、開口に当たる光線は開口の先の壁まで進める。`site_model` は建物 1・階 1(床の矩形と床・天井の高さ)。終わりに書き出した PLY を `mesh_score.py` に渡して数える。推論の部品は本物の面張りを使うので、`e2e/fake-inference/install.ts` が `SITE_VANTAGE_TEST_INFERENCE_COMMAND` を `inference/.venv` の Python と `tests/fakes/run.py` に向け、導入の記録の `variant` を筋書きで選ぶ(`cpu` では写り込みのマスク・穴の補完・指摘が飛ぶことを見る)。`run.py` の標準エラーは導入の置き場の `inference-sidecar.log` に控え、`e2e/support/mesh.ts` がケースの落ちたときに末尾を出す。同じファイルが、定義のクロップの箱を `settings.json` の `crops` に置いて開き直す手順を持つ。

見本は `e2e/mesh.spec.ts`(Mesh 部屋、点の間隔 3 cm・ボクセル 5 cm で、実行・層・見比べ・保存・開き直し)と `e2e/mesh-tiled.spec.ts`(§19.8 の Mesh 大部屋、点の間隔 5 cm・ボクセル 5 cm・既定の条件で 2 × 2 に分け、4 タイルの実行・層・`.svtiles` の保存・開き直し)。

### 17.9. 定数

条件の既定と範囲は `shared/mesh-api.ts`、値の正は機能設計 §16.5・§16.6。他は次のとおり。

| 定数 | 値 | 置き場 |
|---|---|---|
| 乱数の種 | 0 | `mesh-plan.ts` |
| 子のスレッドの数 | 論理コアの数(§16。タイルは機能設計 §18.3.3) | `mesh-plan.ts` |
| 広げる幅 | 各辺 1 m | `shared/mesh-box.ts` |
| 代表の点の塊 | 1,000,000 点(`mesh:points` は 16 MiB まで) | `shared/mesh-api.ts` |
| 送り途中の塊 | 2 | `mesh-run.ts` |
| 入力・結果の塊 | 32 MiB | `mesh-input.ts`・`input_job.py` |
| メッシュ化の読み込みの予算 | 256 MiB | `mesh-run.ts` |
| worker の取り消しの猶予・子の取り消しの猶予 | 2 秒 | `mesh-run.ts`・`child.py` |
| ボクセルの表 | 36 バイト × 項目、負荷率 0.9、上限 2 GiB。1 ボクセルの点の上限 2²² | `mesh-voxel.ts` |
| 球の半径と縮め | 15 m、0.8 倍 | `mesh-run.ts` |
| 使うパノラマの上限 | 200 | `mesh-plan.ts` |
| 代表の点の見積もり | min(見積もり, 範囲の表面積 × 3 ÷ v²) | `mesh-plan.ts` |
| PC のメモリの係数 | 測って決める(機能設計 §16.11) | `mesh-plan.ts` |
| 写真の JPEG の品質 | 90 | `jpeg-encode.ts` |
| 向けの候補のパノラマ | 16 | `normals.py` |
| Poisson 法のスレッドの数 | 1(§17.7.7) | `poisson.py` |
| 光線の束 | 262,144 本 | `membrane.py` |
| Huber の閾値・尺度の下限 | 1.345・1 mm | `holes.py` |
| ジョブの寿命 | 塊の間 60 秒、結果は返してから 60 秒・済んでから 10 分 | `input_job.py` |
| 面の選択の幅 | 20°・2 m、ドラッグの 4 px | `mesh-select.ts`・`mesh-controller.ts` |

### 17.10. なぜその構造か

方式の選択(場所・ライブラリ・点の渡し方・パノラマの幾何の場所・判定の単位・結果の形)の理由は機能設計 §16.1。ここにはプログラムの構造の判断だけを書く。

| 判断 | 採らなかった案と理由 |
|---|---|
| 1 つの箱を単位にし、箱・範囲・ボクセルの原点・パノラマを目標として受ける | タイル化メッシュ専用の段取りを別に持つと、点の読み・間引き・パノラマの準備が 2 つになり、片方だけ直る |
| 段の関数を見出しを知らない配列の関数にし、印を `parent` で呼び手が写す | 段の関数が印や見出しを持つと、オブジェクト化の塊ごとの面張りが使えない。印の種類が増えるたびに段の関数を直すことになる |
| GLB と PLY を main が正のメッシュの配列から書く | 推論の部品で書くと、推論の部品が無い PC で保存した結果の作り直し・登録・書き出し(機能設計 §16.8.7)ができない。glTF の軸と原点の約束も TS の 1 か所に置ける |
| 間引きを renderer の worker で 0.1 mm の整数の和で行う | Open3D の間引きは浮動小数の和で点の順に依り、全解像度の点を送ることにもなる |
| 0.1 mm の丸めを TS と Python の両側で「0 から遠い側への四捨五入」(符号 × ⌊abs(x) + 0.5⌋)の自前の関数にする | `Math.round` は負の .5 を 0 の側へ、Python の `round` は偶数へ丸めるので、両側で番号と差が食い違う |
| 格子をサイトの軸に置き、yaw を見出しで渡す | 格子を L の軸に置くと、見比べの写真(サイトの軸)と格子で式が 2 つになり、タイルの間で格子を使い回せない |
| 見出しを開く要求に載せ、入力は塊の表の決まった並びにする | 入力の全体を枠の形 1 本にすると、能力の確かめに 4 GiB の先頭を読む必要がある。並びを見出しの長さから決めれば、開く時点で検証できる |
| 面張りを要求ごとの子プロセスで行う | thread では Open3D の呼び出しを止められず、取り消しで GPU の要求の担い手ごと止めることになる。子なら終わらせればメモリも返る |
| 結果を照会と塊の受け取りで渡す | 1 要求の応答で返すと、応答の署名(本文全体の SHA-256)を作るまで返せず、64 MiB の上限も超える |
| 指摘の箱を面へ写すのを renderer が面の番号の画像で行う | 推論の部品や main で描くと見比べと描き方が食い違う。面の番号の画像は大きいので main へ送らない |
| 印を種類ごとの添字の層で描く | 頂点が面で共有されるので、面ごとの色を頂点の属性で持つには添字なしにする必要があり、メモリが 3 倍になる |
| 写真の球の経緯度をシェーダで同じ式から求める | three の球の UV の約束(経度の起点と向き)に合わせると、格子の式と別の式を持つことになる |
| `mesh:prepare` が点の数の見積もりを受ける | 準備の後に見積もりを送る口を足すと、拒否の理由が 2 か所に分かれる |

### 17.11. 単体試験の分け方とカバレッジの除外

| 単位 | 対象 | 入力の作り方 |
|---|---|---|
| 型と検証 | `shared/mesh-api.ts`(条件・口の引数・`parseMeshRecord`)・`shared/mesh-box.ts`・`shared/mesh-grid.ts` | 値を直接渡す。`mesh-grid.json`・`mesh-depth.json` を読む |
| 準備と判定 | `mesh-plan.ts`・`mesh-judge.ts` | `AiStatus`・能力・パノラマの列・空きを直接渡す |
| 入出力 | `mesh-input.ts`・`mesh-output.ts`・`mesh-arrays.ts`・`mesh-glb.ts`・`mesh-ply.ts` | 小さなメッシュの配列。GLB は three の `GLTFLoader` で読み戻して頂点・色・面を比べる |
| 保存 | `mesh-repository.ts` | メモリの保存先と失敗の差し込み |
| 実行 | `mesh-service.ts`・`mesh-pano.ts` | 偽の推論の口・偽の錠・偽の worker thread・一時のフォルダ。取り消しと失敗の写し |
| main の worker thread | `axis-grid.ts`・`nvr-depth.ts` | 向きの既知の正距円筒 |
| renderer の worker | `mesh-voxel.ts`・`mesh-depth.ts`・`mesh-protocol.ts` | 復号の出力の形の配列。点の順を入れ替えて同じ代表になること。`mesh-voxel.json` を読む |
| 段取り | `mesh-run.ts` | 偽の読み取り・worker・bridge |
| 面と印 | `mesh-marks.ts`・`mesh-select.ts`・`mesh-pointed.ts`・`mesh-faces.ts` | 面を直接渡す |
| 推論の部品 | `input_job.py`・`childproc.py`・`child.py`・`schema.py`・`grid.py`・各段の関数・`build.py`・`compare.py`・`pano_depth.py`・`server.py` の足した口 | pytest(`inference/.venv`。Open3D を入れ、PyTorch は入れない)。合成の部屋(§17.8)と小さな形(平面 1 枚、閉じた箱、1 つの膜)。子の取り消しは止まらない偽の子で 2 秒の終了を確かめる。GPU のモデルは偽 |

- カバレッジの除外(vitest): `mesh.worker.ts`(入口)・`view/mesh/*.ts`(three と WebGL)・`app/mesh/*.ts`。除外したものの振る舞いは E2E で見る。
- カバレッジの除外(pytest): `models/depth.py`(GPU)と、`__main__.py` の `mesh-child` の振り分け。
- 品質の数え(機能設計 §16.11 の測る値)は pytest で、合成の部屋を奥行きのタイルのある版と無い版で面張りし、`mesh_score.py` で数える。

### 17.12. 対応関係

| 機能設計 | 実装対象 | 本章 |
|---|---|---|
| §16・§16.1 | 全体の構成 | §17・§17.1・§17.10 |
| §16.2.1・§16.2.2 | `install-check.ts`・`inference-record.ts`・`manifest.ts`・配布物 | §17.7.12 |
| §16.2.3・§16.2.4 | `probe.py`・`verify.py`・`mesh-judge.ts`・`local-provider.ts` | §17.3.2・§17.7.12 |
| §16.3.1 | `inference-provider.ts`・`schema.py` | §17.3.3 |
| §16.3.2 | `local-provider.ts`・`mesh-input.ts`・`input_job.py` | §17.3.3・§17.3.4・§17.4.3・§17.7.2 |
| §16.3.3 | `run-lock.ts`・`lanes`・`mesh-service.ts` | §17.4.1・§17.4.2 |
| §16.3.4 | `server.py`・`child.py`・`childproc.py`・`build.py` | §17.3.4・§17.7.3・§17.7.4 |
| §16.4.1・§16.4.2 | `mesh-run.ts`・`mesh-service.ts`・`build.py` | §17.4.1・§17.5.2・§17.6・§17.7.4 |
| §16.4.3 | `shared/mesh-grid.ts`・`axis-grid.ts`・`grid.py` | §17.2.1・§17.4.2・§17.7.5 |
| §16.5.1 | `mesh-plan.ts`・`shared/mesh-box.ts` | §17.4.1 |
| §16.5.2 | `mesh-run.ts`・`mesh-pano.ts`・`mesh-depth.ts` | §17.4.2・§17.5.2・§17.5.3 |
| §16.5.3 | `mesh-voxel.ts`・`normals.py` | §17.5.3・§17.7.6 |
| §16.5.4 | `poisson.py` | §17.7.7 |
| §16.5.5 | `membrane.py`・`grid.py` | §17.7.5・§17.7.8 |
| §16.5.6 | `mesh-pano.ts`・`axis-grid.ts` | §17.4.2 |
| §16.5.7 | `mesh-pano.ts`・`holes.py`・`pano_depth.py` | §17.4.2・§17.7.9・§17.7.11 |
| §16.5.8 | `clip.py`・`colorize.py`・`mesh-glb.ts` | §17.4.4・§17.7.10 |
| §16.5.9 | `mesh-render.ts`・`mesh-faces.ts`・`mesh-pointed.ts`・`compare.py` | §17.4.1・§17.5.6・§17.7.11 |
| §16.6 | `shared/mesh-api.ts`・`settings-store.ts` | §17.2.2 |
| §16.7 | `shared/mesh-api.ts`・`ipc.ts`・`preload.ts`・`mesh-service.ts` | §17.3.1・§17.3.2 |
| §16.8.2・§16.8.7 | `mesh-section.ts`・`mesh-results.ts`・`mesh.service.ts` | §17.5.1 |
| §16.8.3・§16.8.4 | `mesh-layer.ts`・`mesh-marks.ts` | §17.2.3・§17.5.4 |
| §16.8.5 | `mesh-compare.ts`・`mesh-compare-view.ts` | §17.5.6 |
| §16.8.6 | `mesh-controller.ts`・`mesh-select.ts`・`mesh-render.ts` | §17.5.5 |
| §16.9.1 | `mesh-repository.ts`・`storage-provider.ts` | §17.2.4 |
| §16.9.2 | `mesh-repository.ts`・`mesh-arrays.ts`・`mesh-work.ts` | §17.2.5・§17.4.4・§17.4.5 |
| §16.9.3 | `mesh-glb.ts`・`mesh.service.ts` | §17.4.4 |
| §16.9.4 | `mesh-ply.ts` | §17.4.4 |
| §16.10.1〜§16.10.3 | `mesh-service.ts`・`mesh-run.ts`・`child.py` | §17.4.1・§17.5.2・§17.7.3 |
| §16.10.4 | `shared/mesh-api.ts`・`mesh-service.ts` | §17.3.2・§17.4.1 |
| §16.10.5 | `mesh.worker.ts`・`mesh-layer.ts`・`mesh-render.ts` | §17.5.3・§17.5.4・§17.5.6 |
| §16.11 | `mesh_room.py`・`mesh_score.py`・`catalog.ts` | §17.8・§17.11 |
| §16.12 | 本表 | §17.12 |
| §16.13 | 本章の既知の制約 | §17.13 |

### 17.13. 既知の制約

- `.nvr` の奥行きのタイルの形が確かめられていないので、`nvr-depth.ts` はいつも「無い」を返し、膜の判定はいつも点群から作った奥行きで行う(機能設計 §16.13)。
- 法線の向けは近い 16 枚のパノラマだけを見るので、それより遠いパノラマだけが写した点は最も近いパノラマの側へ向く。
- 準備の PC のメモリの確かめは代表の点の見積もり(表面積からの上限)によるので、家具の多い箱では少なめに、がらんとした箱では多めに出る。実際の点の数は `mesh:build` で上限と照らす。
- Open3D の Poisson 法がスレッドの数を固定して同じ面を返すかは確かめていない(機能設計 §16.13)。
- 部材の当てはめの点の束(`/v1/bim-points` と `sendBimPoints`。site-vantage-bim ブランチで設計中)は、取り込みのときに §17.3.3 の入力の操作へ寄せる。`/v1/job-progress` の `state` を持つ答えは、部材の当てはめの答えの形を広げたものとしてそろえる。
- パノラマの位置と向きは `pano-source.ts` の `parseImageRow` が読む画像の一覧の `scs_location`・`scs_orientation` に依る(kke の実物で項目名と座標系を確かめた。§15.16.1)。
- 写真の球の経緯度の式はシェーダと `shared/mesh-grid.ts` に 2 つあり、シェーダの側は E2E の画素の比べでしか確かめない。
- 面の番号の画像は 32 ビットなので、面の数は 2³² − 1 まで。
