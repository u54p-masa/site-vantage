<!-- detailed-design.md の分割パーツ(17. 箱の中の点群のメッシュ化とパノラマによる修正のうち 17〜17.6。構成・データ・口・main・renderer・処理の流れ)。§17.7〜§17.13(推論の部品の側・合成の部屋と数え方・定数・構造の理由・単体試験・対応関係・既知の制約)は mesh-infer.md。目次: ../detailed-design.md -->

## 17. 箱の中の点群のメッシュ化とパノラマによる修正

上位は機能設計 §16([`functional-design/mesh.md`](../functional-design/mesh.md)・[`mesh-run.md`](../functional-design/mesh-run.md))で、方式の選択と理由・値・画面・状態・失敗の振る舞いはそちらが正。ここには実装の契約と構造だけを書く。単体試験は `test-unit/mesh-*.yml`(UT-2000〜2199・UT-W1100〜W1199)の `design_ref` が本章の § を指す。§17.7 以降は [mesh-infer.md](mesh-infer.md)。

1 回の面張り(§16 の段階 1〜8)は「1 つの箱」を単位にした部品の組で行い、タイル化メッシュ(機能設計 §18)はタイルごとに同じ部品を呼ぶ。そのため、箱・広げた範囲・ボクセルの原点・出力の原点・使うパノラマは実行の入力として受け、部品は §16 の箱かタイルかを知らない(§17.2.1・§17.5.2)。

このブランチに無いものを名前で参照する。取り込みのときに次の名前でつなぐ。

| 参照する名前 | 置き場(ブランチ) | 使い方 |
|---|---|---|
| 推論の口 `InferenceProvider`・`LocalProvider`・`REQUEST_KINDS`・`checkRequest`・`Capabilities`・`JobEvent`・`FailureKind`(詳細設計 §15.17)、HTTP の口・枠の形 `SVF1`・HMAC(§15.2)、`InferenceProcess`(§15.3)、導入の記録・点検・判定 `install-check.ts`・`inference-record.ts`・`ai-judge.ts`(§15.5)、推論の部品のパッケージ `sv_inference`(§15.1.3) | site-vantage-ai ブランチで設計中 | 要求の種類 3 つと入力を分けて送る操作を足す(§17.3.3)。CPU のみの形を足す(§17.7.12) |
| パノラマの `pano-source.ts`・`pano-worker.ts`・`pano-protocol.ts`・`nvr.ts`・`equirect.ts`・`cube-faces.ts`・`face-merge.ts`・`shared/pano-geometry.ts`(§15.6)、`ai:panoramas`・`AiStatus`(§15.9)、`node-decode.ts` の `indices`(§15.1.4)、全解像度の読み取り `full-res-reader.ts`(§15.7.1。§11.4 の `volume-reader.ts` を切り出したもの)、点群の版 `cloud-version.ts`(§15.8.3) | site-vantage-ai ブランチで設計中 | パノラマの準備(§17.4.2)、点の読み取り(§17.5.2) |
| 実行の錠 `main/ai/run-lock.ts`、通り道 `lanes`・`laneOf`・`sv_inference/lanes.py` | site-vantage-plate ブランチで設計中 | 錠の持ち主 `mesh`、通り道 `cpu`・`gpu` |
| 保存先の口 `StorageProvider`・`LocalStorageProvider`・`memory-storage.ts`(詳細設計 §14.2・§14.3)、ローダと重畳と拾う口(§14.5・§14.6)、入力の調停 `input-arbiter.ts`(§14.7)、`UnsavedGuardService`(§14.8.3)、ライブラリの追加ダイアログ | site-vantage-model3d ブランチで設計中 | 結果の記録とファイル(§17.2.4)、GLB の表示と面の拾い(§17.5.4)、未保存の確認、登録 |
| 進みの照会 `/v1/job-progress`・`sv_inference/progress.py` の `CancelToken`(詳細設計 §18.3.4・§18.7.3) | site-vantage-bim ブランチで設計中 | 同じ口と取り消しの印を使う。部材の当てはめの点の束は §17.3.3 の入力の操作へ寄せる(§17.13) |

### 17.1. ファイル構成

#### 17.1.1. main `src/main/mesh/`

| ファイル | 責務(持たないもの) |
|---|---|
| `mesh-service.ts` | `MeshService`。`mesh:*` の窓口。実行の状態と世代・実行 ID・作業(作業 ID → 作業の置き場と結果の控え)・錠を持ち、パノラマの準備・送り・結果の受け取りを段取りする(§17.4.1)。点の解釈・幾何・GLB の中身を持たない |
| `mesh-judge.ts` | `AiStatus` と能力から、判定のメッシュ化・穴の補完・写り込みのマスク・指摘の可否と理由のコードを求める純関数(機能設計 §16.2.4) |
| `mesh-plan.ts` | 準備の純関数。箱の検証、広げた範囲、使うパノラマの選び、段階の予定、深さの自動、一時ディスクと PC のメモリの見積もり、面張りの前提の確かめ `checkBuildInputs`(§17.4.1) |
| `mesh-pano.ts` | 1 枚のパノラマの準備(`.nvr` の読み・格子への写し・写り込みの切り出し・深度推定の投入・格子のファイル)の段取り(§17.4.2)。推論の口と `pano-source.ts` と worker thread を受けて使う |
| `mesh-input.ts` | `meshBuild` の見出しと入力の並び(塊の表)を作り、作業の置き場のファイルから 32 MiB の塊を順に読み出して SHA-256 を求める(§17.4.3) |
| `mesh-output.ts` | 推論の部品の結果(枠の形)の検証と、配列への読み出し(§17.4.3) |
| `mesh-arrays.ts` | 作業の置き場の正のメッシュ(頂点・色・面・印・距離)のファイルの読み書きと、削った面を除く作り直し `compactMesh`(§17.4.4) |
| `mesh-glb.ts`・`mesh-ply.ts` | GLB の書き出しと、自分が書いた GLB の読み戻し `readMeshGlb`。PLY の書き出しと、保存のダイアログ・一時のファイルからの置き換え(§17.4.4) |
| `mesh-repository.ts` | 結果の記録とファイルの保存・一覧・読み・削除。保存先の口だけに依り、保存先の種類を知らない(§17.4.5) |
| `mesh-work.ts` | 作業の置き場 `<userData>/mesh-work/<作業 ID>/` の作成・消去・起動のときの片付け(§17.2.5) |

#### 17.1.2. main のパノラマの worker thread(変更)

| ファイル | 変更 |
|---|---|
| `pano-protocol.ts` | 種類 `meshGrid`・`meshDepth`・`meshFaces` を足す(§17.4.2) |
| `axis-grid.ts`(新規) | パノラマの向きの正距円筒からサイトの軸にそろえた格子への写し(双線形・最近傍・最小)と、マスクの 2 画素の膨らませ。純関数 |
| `jpeg-encode.ts`(新規) | 4,096 × 2,048 の RGB を JPEG にする。復号と同じ libjpeg-turbo の wasm の圧縮の口を使う |
| `nvr-depth.ts`(新規) | `.nvr` の奥行きのタイルの有無と読み。形が確かめられるまで、どの `.nvr` にも「無い」を返す(§17.13) |

#### 17.1.3. shared・preload

| ファイル | 責務(持たないもの) |
|---|---|
| `shared/mesh-api.ts` | チャネル名、DTO、理由のコード、引数の検証、条件の範囲と検証 `checkMeshConditions`、印のビット、記録の検証 `parseMeshRecord`。main と renderer が同じ関数を使う |
| `shared/mesh-box.ts` | 箱の局所の座標とサイト座標の行き来(倍精度)、広げた範囲、ノードの箱との交わりと体積の割合 `boxFraction`、球との交わり、深さの自動 `autoDepth` |
| `shared/mesh-grid.ts` | 格子の画素 ↔ サイトの軸の方向の式、3 × 3 の近傍の引き方(横は輪、上下の端は反対の経度)、視野 110° の 6 面の方向(`shared/pano-geometry.ts` の `wideFaceDirection` を向きなしで呼ぶ)。renderer の worker・main の worker thread・試験ベクトルで Python と共有する |
| `preload/preload.ts` | 口と `mesh:progress` の聞き手 |

#### 17.1.4. renderer

| ファイル | 責務(持たないもの) |
|---|---|
| `mesh/mesh-run.ts` | `MeshRun`。1 つの箱の段階 1・2 と面張りの依頼・指摘のループの段取りと取り消し(§17.5.2)。Angular を知らない。準備(`mesh:prepare`)と階層の段階は呼び手が行う |
| `mesh/mesh.worker.ts`・`mesh-protocol.ts` | メッシュの worker の入口と、1 通の処理 `handleMeshMessage`。入口は処理を呼ぶだけ |
| `mesh/mesh-voxel.ts` | `VoxelAccumulator`。広げた範囲での切り取りと、0.1 mm の整数の和による間引き(§17.5.3) |
| `mesh/mesh-depth.ts` | 点群から作る奥行きの格子(§17.5.3) |
| `mesh/mesh-select.ts` | 面の隣接と、つながった面の選び(法線の差・距離)の純関数。worker の中で使う(§17.5.5) |
| `mesh/mesh-marks.ts` | 印のビット・入切・削った面から、描く面の番号の列と表示の面 → 元の面の写しを作る純関数(§17.5.4) |
| `mesh/mesh-pointed.ts` | 指摘の箱(面の 0〜1000 の座標)と面の番号の画像から、指摘の印の面を集める純関数 |
| `mesh/mesh-faces.ts` | 6 面のカメラの向き、読み戻した画素の上下の反転と RGBA → RGB・面の番号への変換の純関数 |
| `view/mesh/mesh-layer.ts` | three のオブジェクト。メッシュ・印の 4 層・選んだ面・使ったパノラマの印(§17.5.4) |
| `view/mesh/mesh-render.ts` | 画面外の描画先への 6 面の描画と面の番号の描画(§17.5.6)。WebGL を持つ |
| `view/mesh/mesh-compare-view.ts` | 見比べの画面の描画(写真の球・描画・重ね・指摘の枠)とカメラ(§17.5.6) |
| `view/mesh/mesh-controller.ts` | 層・拾う口・面の選択のモード・調停の配線。Angular を知らない |
| `services/mesh.service.ts` | 節の状態・条件・結果・削った面と元に戻す履歴・印の入切・指摘の列・`MeshRun` の生成と取り消し。状態は signal(§17.5.1) |
| `app/mesh/mesh-section.ts`・`mesh-results.ts`・`mesh-compare.ts` | 右パネルの節・保存した結果の一覧・見比べの画面の部品。辞書の名前空間は `mesh` |

#### 17.1.5. 推論の部品 `site-vantage/inference/`

`src/sv_inference/mesh/` に面張りの子プロセスの段取りと段の関数(入口は `mesh/stages.py`、子の起動は `mesh/child.py`)を、`src/sv_inference/input_job.py` に入力を分けて送るジョブを、`tests/` に合成の部屋と数え方を置く。モジュールの責務は §17.7.1。

#### 17.1.6. 既存のファイルの変更

| ファイル | 関数・型 | 変更 |
|---|---|---|
| `main/main.ts` | `start` | `MeshService` を作り、推論の口・錠・保存先の口・`pano-source.ts`・パノラマの worker thread・`cloud-version.ts` を渡す。起動のときに作業の置き場を片付ける |
| `main/ipc.ts` | `registerIpc`・`Backend` | §17.3.1 の口。`siteOpen` の成功・`site:close`・ログイン状態の喪失・インスタンスの選択の変更を `MeshService` へ伝える |
| `main/ai/run-lock.ts` | 持ち主 | `mesh` を足す |
| `main/ai/ai-service.ts` | `AiStatus` | `mesh`(推論の部品の形と 4 つの判定・理由のコード)を足す。`running` に `mesh` が入る |
| `main/ai/provider/inference-provider.ts`・`local-provider.ts`・`inference-client.ts` | `REQUEST_KINDS`・`payload`・`JobEvent`・`Capabilities` と入力の操作 | §17.3.3・§17.3.4 |
| `main/ai/install-check.ts`・`inference-record.ts`・`ai-judge.ts`・`manifest.ts` | 点検・記録の `form`・判定 | CPU のみの形(§17.7.12) |
| `main/model3d/storage-provider.ts`・`local-storage.ts`・`memory-storage.ts` | `PlacementRecord`・`FileRole` | 記録の種類 `meshResult` と、ファイルの役割 `marks`(§17.2.4) |
| `main/settings-store.ts`・`shared/bridge-api.ts` | `AppSettings`・`parseSettingsPatch` | `mesh`(§17.2.2) |
| `shared/result.ts` | `ERROR_KINDS` | 種別 `mesh`(理由のコードを添える。§17.3.2) |
| `main/test-hooks.ts`・`shared/test-probe.ts` | | `meshRun()`(状態・段階・読んだ点の数・代表の点の数・段階の予定)と `meshLayer()`(描いている面の数・印の種類ごとの数) |
| `renderer/view/site-view-controller.ts`・`app/viewport.ts` | | メッシュの層・見比べの画面の切り替え・拾う口の配線 |
| `renderer/services/unsaved-guard.service.ts` | `confirm` | 保存していないメッシュ化の結果を加える |
| `renderer/app/app-shell.ts`・`i18n/{ja,en}.json` | | 節と文言 |
| `scripts/build.ts`・`angular.json`・`vitest.config.ts` | | `mesh.worker.ts` の入口、数えない対象(§17.11) |

### 17.2. データ

#### 17.2.1. 座標の約束

- フレーム L: 1 回の面張りの座標。サイト座標から、鉛直の軸の周りに −yaw 回して原点 o を引いたもの(Z が鉛直、単位 m)。§16 の箱では o は箱の中心、yaw は箱の角。推論の部品へ送る点・パノラマの位置・箱は L で表す。
- 箱 `box` と広げた範囲 `range`: L の軸にそろった直方体(中心と半分の辺)。§16 では `box` の中心が 0、`range` は `box` の各辺を 1 m ずつ広げたもの。
- ボクセル: L の点 p のボクセルの番号は ⌊(p − `voxelOrigin`) ÷ v⌋(3 軸とも)。§16 では `voxelOrigin` は 0。
- パノラマの格子はサイトの軸にそろえる(機能設計 §16.4.3)。L での方向は格子の方向を −yaw 回したもの。推論の部品は yaw を見出しで受けて回し、格子の約束は 1 つのままにする。
- o・yaw・パノラマの位置は倍精度、代表の点・結果の頂点・GLB の頂点は L の単精度で持つ(原点が箱の中心なので、辺 100 m 以内で丸めは 0.01 mm より細かい)。

#### 17.2.2. 条件と設定

`settings.json` に `mesh: {voxelSize, depth, densityPercent, distanceThreshold, holeFill, opacity}` を足す(長さは m、割合は % と 0〜1)。範囲と刻みは機能設計 §16.6 で、`checkMeshConditions` が刻みを 1e-9 の幅で確かめる。読んだ値が範囲の外なら項目ごとに既定へ戻し、`settings:update` の範囲の外は `invalidArgument` とする。

- `mesh:prepare` は条件を受けて検証し、実行の控えに写す。実行の間に設定が変わっても、控えた条件で行う(要件 REQ-218)。
- 推論の部品へ渡す条件は、控えた条件に子プロセスのスレッドの数と乱数の種(§17.9)を足したもの。

#### 17.2.3. 印・統計・パノラマの使い方

- 印のビット(面ごとの 1 バイト): 1 点群から離れた面、2 補完で足した面、4 塞いだ疑い、8 指摘。描く順(上に出す順)はこの値の小さい順で、指摘が最も上。
- 距離: 面ごとの単精度(m)。補った点だけの所でも代表の点までの距離で、閾値を変えた印の付け直しは renderer が距離から行わず、結果の印のまま出す(閾値は条件に含まれ、やり直しで変える)。
- 統計 `MeshStats`: 点の数(広げた範囲・箱の中・代表・補った点)、面の数(面張りの直後・密度・膜・人が削った・補完・今)、印の種類ごとの数、膜の回数と見えた画素・決められない画素の割合、飛ばした段階と理由、写り込みを外したか、使い道ごとの飛ばしたパノラマの理由ごとの枚数、深さと自動か、所要時間。人が削った数だけは renderer が今の削った面から数え、保存のたびに記録の値へ足す。
- パノラマの使い方: 使ったパノラマごとに、膜の判定・穴の補完・指摘のそれぞれについて `used`・`skipped`(理由のコード)・`notPlanned`。奥行きの出どころ(`tile`・`cloud`)を添える。

#### 17.2.4. 結果の記録と保存先の口

記録は保存先の口の配置の置き場の記録(範囲はインスタンスの URL とサイト ID の組)とし、種類 `meshResult` で置く。JSON の形は `parseMeshRecord` が検証する。

| キー | 中身 |
|---|---|
| `format`・`version` | `"sv-mesh"`・形式の版(今は 1) |
| `name` | 1〜100 字(前後の空白を除いた NFC) |
| `box` | `CropBox` の形(中心・辺・角。§10.2.1) |
| `conditions` | §17.2.2 の値と、使った深さと自動か |
| `datasets` | `{id, name, version}` の列 |
| `panoramas` | `{imageId, datasetId, position, uses}` の列(§17.2.3) |
| `stats` | §17.2.3 |
| `pointed` | 指摘の列 `{id, imageId, face, box, text}`(`box` は面の 0〜1000 の 4 つの整数、`text` は 200 字まで) |
| `ranAt`・`savedAt` | ISO 8601 |
| `inference` | 推論の部品の形と版、使ったモデルとライブラリの名前と版 |
| `files` | `{mesh: "mesh.glb", marks: "marks.bin"}` と面の数・頂点の数 |

- 読めない記録: JSON として読めない・形が合わない・ファイルが無い・GLB の面の数と印のファイルの面の数が合わないは `corrupt`、`format` が合い `version` が 1 より大きいは `newerFormat`。
- トークン・署名付き URL・ファイルの URL・パス・推論の部品の鍵を持たない(要件 §4.16.4)。
- 印のファイル `marks.bin`: 印 `SVMK`、形式の版(u32)、面の数 m(u32)、指摘の数 k(u32)、面ごとの印のビット(m バイト、4 の倍数へ 0 で詰める)、面ごとの距離(float32 × m)、指摘ごとに面の数(u32)と面の番号(u32 の列)。すべて little-endian。面の順は GLB の面の順と同じ。
- 保存先の口に足すもの: 配置の記録に種類(`model`・`meshResult`)を、ファイルの役割に `marks` を足す。3D モデルのタブの一覧は `model` だけを出す。版・原子的な書き込み・準備と公開・回収は配置の記録と同じ。

#### 17.2.5. 作業の置き場

`mesh-work.ts` が `<userData>/mesh-work/<作業 ID>/` を作る。作業 ID は main の UUID で、IVION の値・名前をパスに入れない。

| ファイル | 中身 | 作る時 |
|---|---|---|
| `points.f32`・`colors.u8` | 代表の点の L の位置(float32 × 3)と色(u8 × 3)。届いた塊の順に足す | `mesh:points` |
| `pano-<n>.grid` | パノラマ n(使うパノラマの列の番号)の格子。枠の形で奥行き・点の数・出どころ・マスク・深度推定・写真の色 | `mesh:pano`・`mesh:pano-depth` |
| `pano-<n>.jpg` | サイトの軸にそろえた 4,096 × 2,048 の写真 | `mesh:pano`・`mesh:pano-image` |
| `result.svf` | 推論の部品の結果の写し | `mesh:build` |
| `mesh.svf` | 正のメッシュ(頂点・色・面・印・距離。§17.4.4) | `mesh:build`・`mesh:load`・`mesh:save` |

- 閉じる・捨てる・サイトを閉じる・止める失敗・取り消しで消し(終わりを待たない)、起動のときに `mesh-work/` の下を全部消す。
- 作業はどの時点でも 2 つまで(実行中の 1 つと、画面に出している 1 つ)。やり直しは、確かめの後に出している作業を捨ててから実行を作る。

### 17.3. I/F

#### 17.3.1. IPC

口の一覧と役割の正は機能設計 §16.7。送り手の検査と `Result` は §3.2・§3.3 のとおり。取り回し番号が開いているサイトでなければ `aborted`。実行 ID と作業 ID は UUID の形だけを受け、今の実行・作業でなければ `aborted`。

| チャネル | 引数の検証 | 成功の値 |
|---|---|---|
| `mesh:prepare` | 取り回し番号、`box`(`CropBox`。辺は `CROP_MIN_SIZE`〜`CROP_MAX_SIZE`)、`datasets`(ID の列、1 件以上)、`conditions`(`checkMeshConditions`)、`estimate`(広げた範囲の点の数の見積もり。0 以上の安全な整数) | `{runId, panoramas: {imageId, datasetId, position}[], plan: {stage, state: 'run' \| 'skip', reason?}[], mask: {state, reason?}}` か、`mesh` の拒否の理由 |
| `mesh:pano` | `runId`、`imageId`(使うパノラマの列にあるもの)、`requestId`(UUID) | `{index, depthSource: 'tile' \| null, mask, depthEstimate}`(`mask`・`depthEstimate` は `{state: 'ok' \| 'skipped' \| 'notPlanned', reason?}`)。読めないパノラマは `{index, skipped: reason}` |
| `mesh:pano-depth` | `runId`、`index`、`depth`(float32 × 2,048 × 1,024、有限で 0 以上)、`count`(u8 × 2,048 × 1,024) | なし |
| `mesh:points` | `runId`、`seq`(0 から順)、`count`(1〜1,000,000)、`positions`(長さ `count` × 12)、`colors`(長さ `count` × 3) | なし |
| `mesh:build` | `runId`、`representatives`、`chunks`、`rangePoints`・`boxPoints` | `{glb, marks, distances, stats, panoramas, depth}` |
| `mesh:progress`(M→R) | | `{runId, stage, ratio, detail?}` |
| `mesh:compare-pano` | `runId`、`imageId`、`faces`(6 枚の RGB、各 1,008 × 1,008 × 3)、`requestId` | `{faces: {face, status, items: {box, text}[]}[]}` |
| `mesh:cancel` | `runId` | なし |
| `mesh:pano-image` | `workId`、`imageId`(その作業の使ったパノラマ) | JPEG のバイト列 |
| `mesh:list` | 取り回し番号 | `{items: {id, name, faces, savedAt, readable}[]}` |
| `mesh:load` | 取り回し番号、`resultId` | `{workId, record, glb, marks, distances, pointed}` |
| `mesh:save` | 取り回し番号、`workId`、`name`、`deleted`(面の番号の昇順の列)、`pointed`(指摘 ID → 面の番号の列)、`overwrite` | `{state: 'saved', resultId, version, glb, marks, distances, pointed}` か `{state: 'nameTaken'}` |
| `mesh:delete` | 取り回し番号、`resultId` | `{filesLeft}` |
| `mesh:glb` | `workId`、`deleted` | GLB のバイト列 |
| `mesh:export-ply` | `workId`、`deleted`、`suggestedName` | `{written: boolean}`(ダイアログを取りやめたら偽) |
| `mesh:discard` | `workId` | なし |

- `mesh:prepare` が見積もりを受けるのは、一時ディスクと PC のメモリの見積もり(機能設計 §16.5.1)に点の数が要るためである。renderer は階層の段階を `mesh:prepare` の前に行い、見積もりが 5,000 万を超えれば口を呼ばずに止める。
- `mesh:build`・`mesh:load`・`mesh:save` の `glb` は §17.4.4 の GLB で、`marks`・`distances` は同じ面の順。
- `pointed` は指摘の ID ごとに renderer が面の番号の画像から集めたもの(§17.5.6)。main は面の数の内であることだけを確かめ、印のファイルに書く。
- `deleted` と `pointed` はその作業の今の面の順で指す。保存の後は順が変わるので、戻りの値で層を作り直す。
- 不変条件: どの戻りにも、ファイルのパス・鍵・ポート・推論の部品の中のパスを載せない。書き出す先のパスは main の保存のダイアログの中だけにある。

#### 17.3.2. 理由のコード

`Result` の種別 `mesh` の `reason`、段階とパノラマを飛ばした理由、`AiStatus.mesh.reasons` は `shared/mesh-api.ts` の次のコードに限る。文言は辞書の `mesh` にだけ置く。

| 区分 | コード |
|---|---|
| 可否(`mesh-judge.ts`) | `notInstalled`・`probing`・`meshUnsupported`(Open3D が読めない・要求の種類が無い) |
| 段階を飛ばす | `noGpu`・`noDepthModel`・`gpuMemory`・`conditionOff`・`noSam`・`noSentenceTier`・`noDepthEstimate`(深度推定が 1 枚も成り立たなかった) |
| 準備の拒否 | `busy`(錠。使っている機能の名前を添える)・`rangeMismatch`(クロップの行と合わない)・`datasetNotReady`・`noPanoramas`・`tooManyPoints`・`disk`・`memory`(要る量を添える) |
| パノラマを飛ばす | `panoNetwork`・`panoNotFound`・`panoCorrupt`・`faceFormat`・`faceTimeout`・`faceModel`・`responseShape`・`gpuMemory`・`scaleMismatch`・`noDepthPixels` |
| 実行の失敗 | `badRange`(`mesh:points` の seq の飛び)・`inputIncomplete`・`tooFewPoints`・`tooManyPoints`・`voxelMemory`・`noDepth`・`cloudUnreadable`(§2.10 の種別を添える)・`inferenceDown`・`inferenceResponse`・`memory`・`disk`(要る量を添える)・`timeout`・`buildFailed`・`emptyMesh` |
| 保存・書き出しの失敗 | 保存先の種別(機能設計 §13.3.3)・`tooLarge`(保存先の 1 ファイルの上限)・`writeFailed`・`noSpace` |

- `mesh-judge.ts` は能力の `requestKinds` で決める: `meshBuild` が無ければ `meshUnsupported`、`panoDepth` が無ければ穴の補完を `noGpu`・`noDepthModel`・`gpuMemory`(調べの理由から)、`segment` の語の指示が無ければ `noSam`、`meshCompare` が無ければ `noSentenceTier`。条件で穴の補完を切ったときは `conditionOff`。

#### 17.3.3. 推論の口に足すもの

| 足すもの | 中身 |
|---|---|
| `REQUEST_KINDS` | `meshBuild`・`panoDepth`・`meshCompare`。`laneOf` は `meshBuild` が `cpu`、他は `gpu` |
| 入力の操作 | `openInput({requestId, kind, header, totalBytes})` → `{jobId}`、`sendInputPart(jobId, seq, bytes)`、`closeInput(jobId, {parts, totalBytes, sha256})`。`submit` を使わない種類は `meshBuild` だけで、`checkRequest` は `openInput` の見出しにも当てる |
| 結果の塊 | `result(jobId)` の `meshBuild` の `value` は `{parts, totalBytes, sha256}` で、中身は `resultPart(jobId, seq)` で順に受ける |
| `payload` の `panoDepth` | `{rgb, width: 2048, height: 1024}`(パノラマの向きの正距円筒、行優先の RGB) |
| 結果の `panoDepth` | `{status: 'ok' \| 'badFormat' \| 'timeout' \| 'modelFailed', depth, model, precision}`(`depth` は float32 × 2,048 × 1,024、m) |
| `payload` の `meshCompare` | `{faceSize: 1008, faces: {face, photo, render}[]}`(各 RGB) |
| 結果の `meshCompare` | `{faces: {face, status, items: {box, text}[], dropped}[], model, tier}` |
| `JobEvent` | `stage` と `ratio` に、`detail`(今のパノラマの番号)を任意で足す |
| `Capabilities.limits` | `meshBuild: {inputBytesMax, pointsMax, panoramasMax, concurrentMax}`、`workFreeBytes` |
| `FailureKind` の `resource` | `reason` に `gpuMemory`・`memory`・`disk` を添える |

- `checkRequest` に、`meshBuild` の点の数・パノラマの数・入力の大きさが上限を超える、`meshCompare` の面が 6 を超える・大きさが 1,008 でない、`panoDepth` の大きさが違う、を足す。
- 失敗の種別から理由のコードへの写しは §15.17.3 の表に従い、`resource` の `reason` をそのまま理由のコードにする。
- 見出し(`MeshHeader`): `version`、`yaw`、`box`・`range`(L の中心と半分の辺)、`voxel: {size, origin}`、`conditions`(深さは `auto` か 9〜12、密度の下位の割合、距離の閾値、穴の補完、スレッドの数、乱数の種)、`points: {count}`、`panoramas: {index, position, depthSource, mask, estimate}[]`、`blobs: {name, offset, length}[]`。未知のキーは拒む。タイル化メッシュ(§19.3.3)は見出しのキーと結果の塊を足し、それを受ける版の推論の部品だけが能力に `meshLod` を入れる。

#### 17.3.4. HTTP の口と本文の形

| 要求 | 本文 | 応答 | 時間の上限(main) |
|---|---|---|---|
| `POST /v1/mesh-open` | JSON `{jobId, kind, header, totalBytes}` | JSON `{jobId}` | 5 秒 |
| `POST /v1/mesh-part` | 枠の形。見出し `{jobId, seq}`、塊 1 つ(32 MiB まで) | JSON `{received}`(受けた最後の番号) | 60 秒 |
| `POST /v1/mesh-close` | JSON `{jobId, parts, totalBytes, sha256}` | JSON `{started: true}` | 30 秒 |
| `POST /v1/job-progress` | JSON `{requestId}` | JSON `{state, stage, ratio, detail?, result?, failure?}` | 5 秒 |
| `GET /v1/mesh-result/<jobId>/<seq>` | なし | 結果の塊(`application/octet-stream`、32 MiB まで) | 60 秒 |
| `POST /v1/pano-depth` | 枠の形。見出し `{requestId, width, height}`、RGB の塊 | 枠の形。見出し `{requestId, status, model, precision}`、float32 の塊 | 2 分 |
| `POST /v1/mesh-compare` | 枠の形。見出し `{requestId, faceSize, faces: {face, photo, render}[]}`(塊の番号) | JSON `{requestId, faces, model, tier}` | 5 分 |

- 入力の並び: 塊の表 `blobs` の順に、`positions`(float32 × 3 × 点の数)、`colors`(u8 × 3 × 点の数、4 の倍数へ 0 で詰める)、パノラマごとに `depth-<n>`(float32 × 2,048 × 1,024)・`count-<n>`(u8 × 同じ)・`mask-<n>`(1 ビット × 同じ、行優先・上位ビットが先)・`estimate-<n>`(float32)・`rgb-<n>`(u8 × 3)。`estimate`・`rgb` は穴の補完を行い深度推定が成り立ったパノラマだけ。推論の部品は開くときに、塊が隙間なく並び長さが見出しから決まる値と合うことを確かめ、合わなければ 400。
- `job-progress` の `state` は `queued`・`running`・`done`・`failed`・`cancelled`。`done` のとき `result: {parts, totalBytes, sha256}`、`failed` のとき `failure: {kind: 'resource' \| 'modelFailed' \| 'timeout', reason?}`。部材の当てはめの `{stage, ratio}` の形を広げたもので、`state` を持たない要求には今までどおり答える。
- 結果の並び: 枠の形(§15.2.1)で、見出しは `{status: 'ok' \| 'empty', depth: {value, auto}, stats, panoramas, libs, counts: {vertices, faces}}`、塊は `vertices`(float32 × 3、L)・`colors`(u8 × 3)・`faces`(u32 × 3)・`marks`(u8)・`distances`(float32)。結果の全体を 32 MiB の塊に分けて `mesh-result` で返す。
- 進み: `LocalProvider` は `mesh-close` の後 1 秒ごとに `job-progress` を送り、`JobEvent` にする。`/v1/job-progress` と `/v1/mesh-result` は通り道を取らない。
- 状態のコードは §15.2.2 に従い、503 の本文に `memory`・`disk` を足す。`empty`(切り落とした後に面が残らない)は 200 の中の `status` で返す。

### 17.4. main

#### 17.4.1. 実行(`MeshService`)

状態は `idle`・`preparing`・`reading`・`building`・`comparing`・`done` とし、遷移は機能設計 §16.10.1 の図に従う。`done` は作業を持ち、実行の錠は持たない。

- `mesh:prepare` の順: 可否(`mesh-judge.ts`)→ 錠を取る(`mesh`)→ 箱の検証(クロップの保存の行 `findCrop` と各値の差 1e-9 以内で一致。§18 の階の範囲はその章の検証を足す)→ データセット(開いているサイトの準備できたものに限る。他は `datasetNotReady`)→ 使うパノラマ(`ai:panoramas` の写しから、控えたデータセットに属し非表示でなく、撮影位置が広げた範囲の中にあるもの。箱の中心からの距離で近い順。1 枚も無ければ `noPanoramas`。200 枚を超えたら近い 200 枚)→ 段階の予定 → 一時ディスク → PC のメモリ → 実行 ID・作業 ID を発番し作業の置き場を作る。どこかで拒めば錠を返す。推論の部品が止まっていれば `ensureReady` を待たずに起動を始める。
- 見積もり(`mesh-plan.ts`): 機能設計 §16.5.1 の式に、代表の点の数の見積もり(§17.9)を入れる。PC のメモリは係数 × 代表の点 + 係数 × 4^深さ(深さが自動なら `autoDepth` の値)とする。
- 世代: 実行ごとに世代を持ち、取り消し・サイトの切り替えで進める。遅れて届いた worker thread の通知・`onJob`・HTTP の応答は世代で捨てる。
- `mesh:points`: 今の実行で `seq` が前の番号 + 1 のときだけ `points.f32`・`colors.u8` へ足す。同じ番号の送り直しは捨てて成功を返し、他の番号は `badRange` で実行を止める。点の数の合計が `pointsMax` を超えれば `tooManyPoints` で実行を止める。
- `mesh:build`: `checkBuildInputs` で、塊の数と点の数が届いたものと一致し、すべてのパノラマが準備済みか飛ばした(どちらかが外れれば `inputIncomplete`)、`boxPoints` が 1,000 以上(満たなければ `tooFewPoints`)で、奥行きのあるパノラマが 1 枚以上(無ければ `noDepth`)であることを確かめる。§17.4.3 で送って結果を受け、`mesh.svf` と GLB を作って返す。`empty` は `emptyMesh` の失敗とする。
- `mesh:compare-pano`: 写真の面を worker thread の `meshFaces` で作り、`meshCompare` を投入する。結果の箱は 0〜1000 の整数の 4 つで x₀ < x₁・y₀ < y₁、文は 200 字まで、面あたり 16 個までに切り詰め、合わない項目は捨てて数える。指摘の ID(UUID)を振り、作業の指摘の列に足して返す。GPU のメモリの不足は段階 8 を飛ばす(以後のパノラマを送らない)。
- 取り消し: 世代を進め、`.nvr` の取得を切り、投入したジョブに `cancel` を呼び、送り途中の入力は送りを止めて `cancel` でジョブごと捨てる。`idle` へ戻して錠を返し、作業の置き場を消し始める。推論の部品が止まらないときの停止は `LocalProvider` の取り消しの期限と、推論の部品の子プロセスの 2 秒(§17.7.3)に任せる。
- 破棄: サイトの切り替え・`site:close`・インスタンスの選択の変更・ログイン状態の喪失で、実行を取り消し、出している作業も捨てる。未保存の確かめは renderer が先に行う。
- 推論の部品の `unavailable`・`badResponse` は実行の失敗(`inferenceDown`・`inferenceResponse`)とする。`resource` は、`gpu` の要求の `gpuMemory` ならその段階を飛ばし、`meshBuild` の `memory`・`disk` なら実行を止める。

#### 17.4.2. パノラマの準備(`mesh-pano.ts`)

1 枚ごとに次の順で行う。`gpu` の要求は 1 つずつ順に投入する(機能設計 §16.3.3)。

1. `.nvr` を読む(`pano-source.ts`。PIN したサイトはキャッシュ)。読めなければ理由で飛ばす。
2. worker thread の `meshGrid`: 正距円筒を組み立て、サイトの軸の 4,096 × 2,048 の写真を作って JPEG にし、`nvr-depth.ts` で奥行きのタイルを読み、穴の補完を行うなら写真の色の格子(2,048 × 1,024、双線形)と深度推定に渡すパノラマの向きの 2,048 × 1,024 の RGB を返す。
3. 写り込みのマスク(段階の予定にあるとき): 面 6 枚(§15.6.4)を語ごとに `segment` で投入し(確からしさ 0.5)、`merge` で正距円筒の和の格子にし、語の間の論理和を `axis-grid.ts` で格子へ最近傍で写して 2 画素広げる。
4. 深度推定(予定にあるとき): `panoDepth` を投入し、返った奥行きを `meshDepth` で格子へ双線形で写す(0 の画素は補わず 0 のまま)。
5. `pano-<n>.grid` と `pano-<n>.jpg` を書き、奥行きのタイルがあったかを返す。無ければ renderer が点群の奥行きを作って `mesh:pano-depth` で送り、main は同じ格子のファイルへ足す。

- 格子のファイルは同じ作業の中で画像 ID ごとに 1 つで、2 回目の `mesh:pano` は書いた格子を使い回して同じ答えを返す(タイル化メッシュで重なりのパノラマを使い回すため)。
- 奥行きの画素が 1 つも無い格子(タイルも点群も)は、そのパノラマを `noDepthPixels` で膜の判定から外す。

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

- 保存: `compactMesh` → GLB と印のファイルを作る → 保存先の状態の 1 ファイルの上限を超えれば `tooLarge` → 同じ名前の記録を一覧から探し、あって `overwrite` が偽なら `nameTaken` を返す → 操作 ID(UUID)で `prepare`(`model` の `mesh.glb`、`marks` の `marks.bin`)に書く → `putPlacement`(上書きは読んだ版を添える。競合は保存の失敗)。成功したら作業の正のメッシュを作り直した結果に置き換え、統計の人が削った面を足して返す。
- 一覧: `listPlacements` の種類 `meshResult` の記録だけを、保存した日時の新しい順に返す。`unreadable` は読めない行にする。
- 開き直す: `getPlacement` → `parseMeshRecord` → `readFile` で GLB と印のファイルを 16 MiB ずつ読む → 面の数を照合 → 新しい作業 ID の置き場へ写す。データセットやパノラマが今のサイトに無くても出す。
- 削除: `removePlacement`(読んだ版を添える)。ファイルが残れば `filesLeft` を返す。
- 自分の書き込みの変更の知らせを renderer へ送らない(§13.3.6)。renderer は戻りの値で一覧を直す。

### 17.5. renderer

#### 17.5.1. 状態の持ち方

| 状態 | 持ち主 | 備考 |
|---|---|---|
| 可否・推論の部品の形と状態・錠の持ち主 | `ai-status.service.ts`(`AiStatus.mesh`・`running`) | |
| 節の状態・条件・段階の予定・進捗 | `mesh.service.ts` | 条件は設定の写し |
| 実行 | `MeshRun` の 1 個 | 世代・`AbortController`・進捗。終われば捨てる |
| 出している結果(作業 ID・記録の写し・印・距離・指摘の列) | `mesh.service.ts` | サイトの世代ごと |
| 削った面(面ごとの真偽)・元に戻す履歴(削った面の番号の列の積み)・選んだ面・印の入切・表示の切り替えと不透明度 | `mesh.service.ts` | 保存しない。保存で削った面と履歴を空にする |
| 保存した結果の一覧 | `mesh.service.ts` | `mesh:list` の写し |
| three のオブジェクト | `mesh-layer.ts`・`mesh-compare-view.ts` | 記録・版を持たない |

#### 17.5.2. 実行の段取り(`MeshRun`)

呼び手(`mesh.service.ts`)が箱を固め、`full-res-reader.ts` の階層の段階で広げた範囲と交わるノードを選んで見積もり(ノードの点数 × `boxFraction` の和)を求め、`mesh:prepare` を呼んでから、`MeshRun` に実行の目標(実行 ID・フレーム・箱・範囲・ボクセルの原点・使うパノラマ・段階の予定)を渡す。ボクセルの表の上限は `MeshRun` の構築の引数で差し替えられる(既定 2 GiB)。`MeshRun` は次を行う。

1. メッシュの worker に `begin`(世代・フレームの o と yaw・箱と範囲・ボクセルの大きさと原点・データセットごとの行列 12 項・ボクセルの表の上限)を送る。
2. 点の段階: 選んだノードを読み、色を作って復号し、`node`(行き先 `voxel`)で worker へ渡す。読み込みの経路・可視性・proxy・同時数・`busy` の待ちは §11.4 のとおりで、予算はメッシュ化だけの 256 MiB を使う。表示が保持しているノードは写しを使う。
3. パノラマの段階(点の段階と並べて、1 枚ずつ): `mesh:pano` を呼び、奥行きのタイルが無ければ、パノラマの位置を中心とする球(15 m。見積もりが点の保持の上限を超えれば 0.8 倍ずつ縮める)と交わるノードを読み、`depthBegin` → `node`(行き先 `depth`)→ `depthEnd` で格子を受けて `mesh:pano-depth` で送る。
4. 全部の後に `finish` を送り、worker が返す代表の点の塊ごとに `mesh:points` を待ってから次の塊を受ける。renderer が持つ塊は送り途中の 2 つまで。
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
| ← | `chunk` | 塊の番号、点数、位置(float32 × 3)と色(u8 × 3)(transfer) |
| ← | `ack`・`done` | 受けたノードの数。`done` は塊の数・代表の点の数・広げた範囲の点の数・箱の中の点の数 |
| ← | `failure` | 理由(`voxelMemory`・`invalid`) |

- 座標: 点ごとに `nodeMin` を足して行列を倍精度で当ててサイト座標にし、o を引いて −yaw で回して L にする。three の行列を通さない(§11.2 と同じ理由)。
- 間引き(`VoxelAccumulator`): 範囲の中(境を含む)の点について、q = L の位置 × 10,000 を 0 から遠い側へ四捨五入した 0.1 mm の整数(§17.10)を求め、ボクセルの番号 k = ⌊(q − 原点の q) ÷ (v × 10,000)⌋ とボクセルの角からの差 q − 角の q を求め、ボクセルごとに差の和(u32 × 3)・色の和(u32 × 3)・点の数(u32)を足す。どれも整数の足し算なので、点の届く順に関わらず同じ和になる(要件 AC-428)。1 ボクセルの点の数が 2²² に達したら、そのボクセルへは足さない(和の桁あふれを避ける)。
- ボクセルの表: 番号(3 軸それぞれ 21 ビットを詰めた 64 ビット)を鍵とする開番地の表を型付きの配列で持ち、1 項目 36 バイト、負荷率 0.9 で広げる。確保したバイト数が `begin` の上限に達したら `voxelMemory` を返して表を捨てる。
- 代表の点: `finish` で番号を (x, y, z) の符号付きの辞書順に並べ、各ボクセルの角 + 差の和 ÷ 点の数を L の単精度の位置、色の和 ÷ 点の数を四捨五入した 8 ビットの色とし、1,000,000 点ごとの塊で返す。
- 奥行きの格子(`mesh-depth.ts`): `depthBegin` で 2,048 × 1,024 の float32(0 で初期化)と u8 を作り、行き先 `depth` の点ごとに、サイト座標の差 v = p − パノラマの位置、d = |v| が 0.5 m 以上で球の半径以下なら、`shared/mesh-grid.ts` で v の画素を求め、最小の d と点の数(255 で頭打ち)を残す。格子はサイトの軸なので、パノラマの向きを使わない。
- 世代の違う通知は捨て、worker の例外は実行の失敗とする。結果を出した後、`mesh.service.ts` は作り直した worker に結果の頂点と面を渡し、面の選択(§17.5.5)の計算をさせる。

#### 17.5.4. メッシュの層と印(`mesh-layer.ts`・`mesh-marks.ts`)

- 置き方: GLB を §14.5 のローダで読み、`Group` を記録の箱の底面の中心(サイト座標)に置いて yaw で回す。頂点の色に §14.6 の光源で陰を付ける。法線は面の法線(平らな陰)にする。クロップの切り取りを当てない。
- 描く面: 元の添字(全部の面)を保ち、`mesh-marks.ts` の `visibleFaces(deleted)` が描く面の添字と、表示の面の番号 → 元の面の番号の写しを作る。面の削除・元に戻すでは添字を書き換えるだけで、GLB を読み直さない。
- 印: 種類ごとに 1 つの `Mesh`(同じ位置の属性を共有し、その種類の印の面で削っていないものの添字、単色の材質)を、ビットの小さい順に描く(`depthFunc` は以下等しい、`polygonOffset` で本体より手前)。入切は層の表示だけを替える。
- 表示の切り替え: 「重ねる」はメッシュを点群の後に描き、`transparent` 真・`depthWrite` 偽・`depthTest` 真・不透明度は条件の値。「メッシュ」は不透明で `depthWrite` 真、点群を描かない。「点群」はメッシュの層を出さない。
- 使ったパノラマの印: §15.10.4 の印の形を使い、飛ばしたパノラマ(膜の判定に使っていない)を薄く描く。押した印は `pickMarker` で決める。
- 層は結果を出したときに 1 回作り、閉じると捨てる。点群の点の上限と保持の数えに入れない。

#### 17.5.5. 面の選択と削除

- 拾う: 拾う口(§14.6.3)を満たす `meshPickable` が、表示の面の添字のジオメトリへの最も手前の当たりの面を返し、表示の面の番号を元の面の番号へ写す。選択のモードの間はメッシュの層だけを拾う。
- クリックの選択(`mesh-select.ts`): 面の隣接(辺を共有する面。3 つ以上の面が共有する辺も隣とする)を worker の中で 1 回作り、当たった面から幅優先でたどって、法線の差が 20° 以内で、面の重心が当たった点から 2 m 以内の面を集める。削った面はたどらない。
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
