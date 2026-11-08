<!-- detailed-design.md の分割パーツ(17. 箱の中の点群のメッシュ化とパノラマによる修正のうち 17〜17.3。構成・データ・口)。§17.4〜§17.6(main・renderer・処理の流れ)は mesh-main.md、§17.7〜§17.13(推論の部品の側・合成の部屋と数え方・定数・構造の理由・単体試験・対応関係・既知の制約)は mesh-infer.md。目次: ../detailed-design.md -->

## 17. 箱の中の点群のメッシュ化とパノラマによる修正

上位は機能設計 §16([`functional-design/mesh.md`](../functional-design/mesh.md)・[`mesh-run.md`](../functional-design/mesh-run.md))で、方式の選択と理由・値・画面・状態・失敗の振る舞いはそちらが正。ここには実装の契約と構造だけを書く。単体試験は `test-unit/mesh-*.yml`(UT-2000〜2199・UT-W1100〜W1199)の `design_ref` が本章の § を指す。§17.4〜§17.6 は [mesh-main.md](mesh-main.md)、§17.7 以降は [mesh-infer.md](mesh-infer.md)。

1 回の面張り(§16 の段階 1〜8)は「1 つの箱」を単位にした部品の組で行い、タイル化メッシュ(機能設計 §18)はタイルごとに同じ部品を呼ぶ。そのため、箱・広げた範囲・ボクセルの原点・出力の原点・使うパノラマは実行の入力として受け、部品は §16 の箱かタイルかを知らない(§17.2.1・§17.5.2)。

他の機能の部品を次の名前で使う。足すものは §17.1.6。

| 参照する名前 | 置き場 | 使い方 |
|---|---|---|
| 推論の口 `InferenceProvider`・`LocalProvider`・`REQUEST_KINDS`・`checkRequest`・`Capabilities`・`ProviderLimits`・`JobEvent`・`JobResult`(詳細設計 §15.17)、HTTP の口・枠の形 `SVF1`・HMAC(§15.2)、`InferenceProcess`・`inference-client.ts`(§15.3)、導入 `install-job.ts`・`install-check.ts`・`inference-record.ts`・`manifest.ts`・`ai-judge.ts`(§15.5)、推論の部品 `sv_inference` の `server.py`・`protocol.py`・`residency.py`・`llama_server.py`・`segment.py` の `CancelToken`・`models/qwen.py`・`boxes.py`(§15.1.3) | AI のラベル付け(詳細設計 §15) | 要求の種類 3 つと入力を分けて送る操作を足す(§17.3.3)。CPU のみの形を足す(§17.7.12) |
| `AiService`(`siteImages`・`status`)・`ai-ipc.ts` の `registerAiIpc`、パノラマの `pano-source.ts`(`fetchNvr`・`PanoImage`)・`pano-worker.ts`・`pano-protocol.ts`・`cube-faces.ts`・`face-merge.ts`・`shared/pano-geometry.ts`(§15.6)、`SiteSession.datasetViews()`・`PinSource`、`node-decode.ts` の `indices`、全解像度の読み取り `renderer/volume/full-res-reader.ts` の `FullResReader`・`sphereFilter`、点群の版 `cloud-version.ts`(§15.8.3) | AI のラベル付け(詳細設計 §15) | パノラマの準備(§17.4.2)、点の読み取り(§17.5.2) |
| 保存先の口 `StorageProvider`・`local-storage.ts`・`local-staging.ts`・`memory-storage.ts`(詳細設計 §14.2・§14.3)、`ModelLoader` と `Model3dLayer` と拾う口 `Pickable`(§14.5・§14.6)、入力の調停 `input-arbiter.ts`(§14.7)、`UnsavedGuardService`、ライブラリの追加ダイアログ | 3D モデル(詳細設計 §14) | 結果の置き場(§17.2.4)、GLB の表示と面の拾い(§17.5.4)、未保存の確認、登録 |
| 実行の錠 `RunLock`・`RunLease`・`AiStatus.running`、通り道 `laneOf(request)`・`Capabilities.lanes`・`sv_inference/lanes.py`(詳細設計 §16.1.4・§16.4.1・§16.4.2)、JPEG の符号化器 `image-decode.ts` の `JpegEncoder`(§16.5.4) | プレートの読み取り(詳細設計 §16) | 持ち主 `mesh`・`meshTiled` と、`cpu` の通り道の席の数・要求の種類を足す(§17.1.6)。部材の当てはめは持ち主と種類を足すだけにする |
| 進みの照会 `/v1/job-progress`・`sv_inference/progress.py`(詳細設計 §18.3.4) | site-vantage-bim ブランチで設計中 | 本章の実装が先に作り、§17.3.4 の形を正とする(部材の当てはめが合わせる)。部材の当てはめの点の束は §17.3.3 の入力の操作へ寄せる(§17.13) |

### 17.1. ファイル構成

#### 17.1.1. main `src/main/mesh/`

| ファイル | 責務(持たないもの) |
|---|---|
| `mesh-service.ts` | `MeshService`。`mesh:*` の窓口。実行の状態と世代・実行 ID・作業(作業 ID → 作業の置き場と結果の控え)・錠を持ち、パノラマの準備・送り・結果の受け取りを段取りする(§17.4.1)。点の解釈・幾何・GLB の中身を持たない |
| `mesh-ipc.ts` | `registerMeshIpc`。§17.3.1 の口の引数の検証と `MeshService` への受け渡し(`ai-ipc.ts` の `registerAiIpc` と同じ形で、`main.ts` が並べて呼ぶ) |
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
| `pano-protocol.ts` | `PanoRequest`・`PanoResponse` に種類 `meshGrid`・`meshDepth`・`meshFaces` を足す(§17.4.2)。世代・`cancel`・1 通ずつの鎖・`failure` の理由(`panoCorrupt`・`responseShape`)は今の約束のまま |
| `axis-grid.ts`(新規) | パノラマの向きの正距円筒からサイトの軸にそろえた格子への写し(双線形・最近傍・最小)と、マスクの 2 画素の膨らませ。純関数 |
| `jpeg-encode.ts`(新規) | 見比べの写真(4,096 × 2,048 の RGB)の JPEG の設定 `PHOTO_JPEG_OPTIONS`(品質 90・progressive)。符号化はプレートの切り出しと同じ `image-decode.ts` の `JpegEncoder`(§16.5.4。`@jsquash/jpeg` の `mozjpeg_enc.wasm` を復号器と同じ置き場から読む)に、この設定を `encode` の `options` で渡して行う |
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
| `app/mesh/mesh-section.ts`・`mesh-results.ts`・`mesh-compare.ts` | 右パネルの節・保存した結果の一覧・見比べの画面の部品。辞書の名前空間は `mesh`。統計の行は `statsLines`(機能設計 §16.8.2 の統計の表。条件の欄は結果の §16.6 の値・使った深さ・データセットの名前・実行した日時・推論の部品の形) |

#### 17.1.5. 推論の部品 `site-vantage/inference/`

`src/sv_inference/mesh/` に面張りの子プロセスの段取りと段の関数(入口は `mesh/stages.py`、子の起動は `mesh/child.py`)と、確かめの見本の入力を作る合成の部屋の模型 `mesh/sample.py`・部屋の定義 `mesh/mesh-room.json`(§17.7.12)を、`samples/mesh/` に見本の基準 `reference.json` を、`src/sv_inference/input_job.py` に入力を分けて送るジョブを、`tests/` に合成の部屋と数え方を置く。モジュールの責務は §17.7.1。

#### 17.1.6. 他の部品に足すもの

AI のラベル付けと 3D モデルの部品に、次の名前で足す。既存の種類・項目の形は変えない(機能設計 §14.16.6)。

| ファイル | 関数・型 | 足すもの |
|---|---|---|
| `main/main.ts` | `start` | `MeshService` を作り、推論の口・錠・保存先の口・`AiService`(`siteImages`)・パノラマの worker thread・`cloud-version.ts` を渡し、`registerMeshIpc` を `registerAiIpc` と並べて呼ぶ。起動のときに作業の置き場を片付ける |
| `main/ipc.ts` | `Backend` | `siteOpen` の成功(取り回し番号と `SiteSession`)・`site:close`・ログイン状態の喪失・インスタンスの選択の変更を `MeshService` へ伝える |
| `main/ai/run-lock.ts`・`shared/ai-api.ts` | `RunLock`・`RUN_OWNERS`・`busyOwner` | 実行の錠はプレートの読み取りの詳細設計 §16.1.4 の `RunLock`(`acquire` は `RunLease` か null、返しは `RunLease.release` だけ)。持ち主の列挙 `RUN_OWNERS` を `shared/ai-api.ts` に置いて `label`・`plate`・`mesh`・`meshTiled`・`bim` にし(`shared/plate-api.ts` はこの型を出し直す)、`MeshService` の `mesh:prepare` と `TiledService` の開始が持ち主 `mesh`・`meshTiled` で取り、実行の終わり・取り消し・失敗で返す。取れなければ `busy` に今の持ち主を添える(`busyOwner`。`AiService` の `ai:prepare`・`ai:segment-pano` の `busy` にも添える)。AI のラベル付けの錠の返し方は §16.1.4 のとおり(保存の成功・その切り出しの取り消し・止める失敗・サイトを閉じる・ログイン状態の喪失と、`ai:*` の要求が 120 秒 `LABEL_LEASE_MS` 来ないとき) |
| `main/ai/ai-service.ts`・`shared/ai-api.ts` | `siteImages(handle)`・`capabilities()`・`status()`・`AiStatus` | 開いたサイトの画像の一覧の控え(`#images`。`listPanoramas` の結果)と、実行の前の能力を main の中へ出す口。`AiStatus` に `running`(錠の持ち主か null)と `mesh`(§17.3.2 の判定)を足す |
| `shared/ai-api.ts` | `AiStatus`・`AI_JUDGE_REASONS`・`AiInstallOp`・`AiInstallStage` | `mesh: {variant, meshing, holes, mask, pointing, reasons}`、理由 `cpuOnly`(CPU のみの形では AI のラベル付けを使えない)、操作 `continueCpu` と段 `askCpu`(§17.7.12) |
| `main/ai/provider/inference-provider.ts` | `REQUEST_KINDS`・`JobRequest`・`JobResult`・`InferenceProvider`・`ProviderLimits`・`JobEvent`・`CheckReason`・`checkRequest`・`laneOf` | §17.3.3 |
| `main/ai/provider/local-provider.ts` | `LocalProvider` | 通り道ごとの待ち行列(今の `queue`・`running` を `laneOf` の通り道ごとに持ち、`Capabilities.lanes` の数まで送る)、入力の操作と結果の塊、`job-progress` の照会から `JobEvent` へ、`toResult` の新しい種類(§17.3.4)。`cpu` の要求は `ensureReady(tier)` の段の載せ替えをせず、推論の部品の起動だけを待つ |
| `main/ai/inference-process.ts`・`inference-client.ts` | `InferenceOp`・`OP_TIMEOUT_MS`・`ClientErrorKind`・`InferenceClient`・`InferenceProcess` | §17.3.4 の口、503 の `memory`・`disk`。段を問わない起動待ち `ensureStarted`、`cpu` の仕事の間に待機の停止を止める `hold`、状態を変えない送り(`mesh-*`・`job-progress`・`cancel`) |
| `main/ai/install-job.ts`・`install-check.ts`・`inference-record.ts`・`manifest.ts`・`ai-judge.ts` | `runInstallCheck`・`CheckResult`・`InstalledVersion`・`VersionVerification`・`Manifest`・判定 | CPU のみの形 `variant`(§17.7.12)。申し出 `CheckResult.cpuOffer`、記録の `variant`(無い記録は `gpu` と読む)と見本の確かめの結果 `meshSample` |
| `main/model3d/storage-provider.ts`・`local-storage.ts`・`local-paths.ts`・`local-staging.ts`・`memory-storage.ts`・`faulty-storage.ts`・`storage-registry.ts` | `StorageProvider`・`Area`・`FileRef`・`recover` | 結果の置き場(§17.2.4)。使えない保存先(`storage-registry.ts`)は結果の口も `storageUnavailable` で拒む |
| `main/settings-store.ts`・`shared/bridge-api.ts` | `AppSettings`・`parseSettingsPatch` | `mesh`(§17.2.2) |
| `shared/result.ts` | `ERROR_KINDS`・`ResultError` | 種別 `mesh`(理由のコードを添える。§17.3.2)。`ResultError` に `busy` の錠の持ち主 `owner` と、`cloudUnreadable` の読み込みの失敗の種別 `cause` を足す |
| `main/test-hooks.ts`・`shared/test-probe.ts` | renderer の口(`aiRun()` と同じ形) | `meshRun()`(状態・段階・読んだ点の数・代表の点の数・段階の予定)と `meshLayer()`(描いている面の数・印の種類ごとの数)。main は renderer の値を `readRendererMesh` で読む |
| `renderer/view/site-view-controller.ts`・`app/viewport.ts`・`view/cloud-view.ts` | `CloudView.retainedColors` | メッシュの層・見比べの画面の切り替え・拾う口の配線。表示が保持しているノードの色の写し(§17.5.2) |
| `renderer/services/unsaved-guard.service.ts` | `UnsavedGuardDeps`・`confirm` | 保存していないメッシュ化の結果の数を確認の数に足し、確定で捨てる(`mesh.service.ts` の口)。ログアウトと更新の拒否では確認の数にメッシュ化の結果を数えず、確かめずに捨てる(`mesh:discard`。機能設計 §16.10.1) |
| `renderer/app/model3d/right-tabs.ts`・`i18n/{ja,en}.json` | | 節(AI のラベル付けの節と同じ右パネル)と文言 |
| `scripts/build.ts`・`angular.json`・`vitest.config.ts` | | `mesh.worker.ts` の入口、`mozjpeg_enc.wasm` の写し、数えない対象(§17.11) |
| `scripts/package-inference.ts`・`inference/requirements-*.lock` | | CPU のみの形の配布物と、両方の形の Open3D(§17.7.12) |
| `inference/src/sv_inference/` の `server.py`・`protocol.py`・`segment.py`・`__main__.py`・`probe.py`・`verify.py`・`llama_server.py`・`residency.py`・`models/qwen.py` | `App.dispatch`・`App._gpu_slot`・`App._current`・下位のコマンド・`Residency`・`QwenModel` | §17.3.4 の口、深度推定を 1 つずつ載せる段 `Residency.use_depth` と口 `DepthModel`、見比べの問い `ask_compare`(写真と描画の 2 枚)、通り道 `lanes.py`(形はプレートの読み取りの詳細設計 §16.4.2。`_gpu_slot` を `gpu` の通り道に置き換え、`cpu` の席の数を論理コアの数にする)、進みと取り消しの表 `progress.py`(`segment.py` の `CancelToken`・`Cancelled` を移し、`_current` の 1 つを要求 ID ごとの表にする)、`mesh-child`・`verify mesh-sample`、Open3D の調べ、結び付けの `childproc.py` への切り出し(OCR の子 `ocr_proc.py`(§16.4.5)も使う。§17.7.1) |
| `e2e/fake-inference/install.ts` | | E2E の導入の記録に形と `variant` を選べるようにし、推論の部品の命令を本物の面張りへ向ける(§17.8) |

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

記録は保存先の口の結果の置き場(範囲はインスタンスの URL とサイト ID の組。3D モデルの配置の記録とは別の置き場)に置く。JSON の形は `parseMeshRecord` が検証する。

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
- 保存先の口に足す結果の置き場: `listResults(scope)`・`getResult(scope, id)`・`putResult(scope, id \| null, content, files, expected, op)`・`removeResult(scope, id, expected)`(`expected` は版か、読めない記録の削除に限り null)、準備の `Area` の `{kind: 'results', scope}`、読みの `FileRef` の `{area: 'result', scope, id, name}`。中身 `content` は JSON の値のまま持ち(形は呼び手の `parseMeshRecord`・`parseTiledManifest` が確かめる)、`files` は記録が参照するファイルの名前の列。版・原子的な書き込み・準備と公開・`prepareCopy`・回収(参照は `files` で数える)・1 ファイルの上限は配置の記録と同じ規則とする。ローカルの置き場は `results/<インスタンスの鍵>/records/<サイト ID>/<ID>.json` と `files/<サイト ID>/<ID>/<名前>`。
- 準備のファイルの役割は GLB と目録が `model`、印のファイルが `marks`。`marks` は main の中の型だけに足し、IPC の `isFileRole` は受けない(renderer は結果の置き場へ書かない)。
- 結果の置き場は 3D モデルのタブの一覧・監視の知らせ・インスタンスの削除で消す対象に入らない(機能設計 §16.9.1)。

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
| `mesh:prepare` | 取り回し番号、`box`(`CropBox`。辺は `CROP_MIN_SIZE`〜`CROP_MAX_SIZE`)、`datasets`(ID の列、1 件以上)、`conditions`(`checkMeshConditions`)、`estimate`(広げた範囲の点の数の見積もり。0 以上の安全な整数)、任意の `range`(箱の出どころ。`{kind: 'floor', floorId}`(閾値以下の階の全体。`floorId` は 1〜200 字)か `{kind: 'result', workId}`(出している結果のやり直し)。無ければクロップの箱) | `{runId, panoramas: {imageId, datasetId, position}[], plan: {stage, state: 'run' \| 'skip', reason?}[], mask: {state, reason?}}` か、`mesh` の拒否の理由 |
| `mesh:pano` | `runId`、`imageId`(使うパノラマの列にあるもの)、`requestId`(UUID) | `{index, depthSource: 'tile' \| null, mask, depthEstimate}`(`mask`・`depthEstimate` は `{state: 'ok' \| 'skipped' \| 'notPlanned', reason?}`)。読めないパノラマは `{index, skipped: reason}` |
| `mesh:pano-depth` | `runId`、`index`、`depth`(float32 × 2,048 × 1,024、有限で 0 以上)、`count`(u8 × 2,048 × 1,024) | なし |
| `mesh:points` | `runId`、`seq`(0 から順)、`count`(1〜1,000,000)、`positions`(長さ `count` × 12)、`colors`(長さ `count` × 3) | なし |
| `mesh:build` | `runId`、`representatives`、`chunks`、`rangePoints`・`boxPoints` | `{glb, marks, distances, stats, panoramas, depth}` |
| `mesh:progress`(M→R) | | `{runId, stage, ratio, detail?}` |
| `mesh:compare-pano` | `runId`、`imageId`、`faces`(6 枚の RGB、各 1,008 × 1,008 × 3)、`requestId` | `{faces: {face, status, items: {id, box, text}[]}[]}`(`id` は main が振る指摘の ID) |
| `mesh:cancel` | `runId` | なし |
| `mesh:pano-image` | `workId`、`imageId`(その作業の使ったパノラマ) | JPEG のバイト列 |
| `mesh:list` | 取り回し番号 | `{items: {id, name, faces, savedAt, readable}[]}` |
| `mesh:load` | 取り回し番号、`resultId` | `{workId, record, glb, marks, distances, pointed}` |
| `mesh:save` | 取り回し番号、`workId`、`name`、`deleted`(面の番号の昇順の列)、`pointed`(指摘 ID → 面の番号の列)、`overwrite` | `{state: 'saved', resultId, version, record, glb, marks, distances, pointed}`(`record` は保存した記録。一覧の行と統計の作り直しに使う)か `{state: 'nameTaken'}` |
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
- 能力の `notices` の `samSlow`(機能設計 §14.2.3 の SAM の速さの段)は写り込みのマスクの可否を変えない。`AiStatus.mesh` に写し、節の状態の行に AI のラベル付けと同じ知らせを出す。
- `AiStatus.mesh.variant` は導入の記録の `variant`(`gpu`・`cpu`。§17.7.12)で、記録に無ければ `gpu` とする。推論の部品の置き方の `form`(`native`・`wsl`)とは別の軸である。

#### 17.3.3. 推論の口に足すもの

| 足すもの | 中身 |
|---|---|
| `REQUEST_KINDS` | `meshBuild`・`panoDepth`・`meshCompare`。`laneOf(request)` は `meshBuild` が `cpu`、`panoDepth`・`meshCompare` と既存の `segment`・`translate` が `gpu` |
| 入力の操作(`InferenceProvider` に足す) | `openInput({requestId, kind, header, totalBytes})` → `{jobId}`、`sendInputPart(jobId, seq, bytes)`、`closeInput(jobId, {parts, totalBytes, sha256})`。`requestId` と `jobId` の約束は `submit` と同じ(同じ `requestId` には同じ `jobId`)。`submit` を使わない種類は `meshBuild` だけで、`checkRequest` は `openInput` の見出しにも当てる |
| 結果の塊 | `result(jobId)` の `meshBuild` の `value` は `{parts, totalBytes, sha256}` で、中身は `resultPart(jobId, seq)`(`InferenceProvider` に足す)で順に受ける。控えは最後の塊を受けたら消す |
| `payload` の `panoDepth` | `{rgb, width: 2048, height: 1024}`(パノラマの向きの正距円筒、行優先の RGB) |
| 結果の `panoDepth` | `{status: 'ok' \| 'badFormat' \| 'timeout' \| 'modelFailed', depth, model, precision}`(`depth` は float32 × 2,048 × 1,024、m) |
| `payload` の `meshCompare` | `{faceSize: 1008, faces: {face, photo, render}[]}`(各 RGB) |
| 結果の `meshCompare` | `{faces: {face, status, items: {box, text}[], dropped}[], model, tier}` |
| `JobEvent` | 任意の `stage`(段の名前)・`ratio`(0〜1)・`detail`(今のパノラマの番号)を足す。`done`・`total` は `meshBuild` では 0・1 で、済んだら 1・1 |
| `ProviderLimits`(`Capabilities.limits`) | `meshBuild: {inputBytesMax, pointsMax, panoramasMax, concurrentMax} \| null`(`meshBuild` が無ければ null)、`workFreeBytes`(推論の部品の作業の置き場の空き。調べの時点) |
| `Capabilities` | `variant`(導入の記録の形。無ければ `gpu`)、`depthReason`(`panoDepth` を入れなかった理由 `noGpu`・`noDepthModel`・`gpuMemory`)、`lanes`(通り道ごとに同時に投入してよい数。`gpu` 1・`cpu` は `concurrentMax`) |
| `checkInputOpen` | `openInput` の確かめ。`meshBuild` が能力に無い・上限が null なら `requestKind`、点の数・パノラマの数・入力の大きさが上限を超えれば `meshInput` |
| `JobResult` の失敗の `reason` | `resource` に既存の理由のコード `gpuMemory`・`memory`・`disk` を添える(`FailureKind` は変えない)。`reason` の型は `AiReason` とメッシュ化の理由のコードの和。`job-progress` の `failed` は `resource` → `resource` と理由、`timeout` → `unavailable` と `timeout`、`modelFailed` → `unavailable` と `buildFailed` に写す。入力の操作の失敗は `InputError`(`failure`・`reason`)を投げる |

- `checkRequest` に、`meshBuild` の点の数・パノラマの数・入力の大きさが上限を超える(`CheckReason` の `meshInput`)、`meshCompare` の面が 6 を超える・大きさが 1,008 でない(既存の `faceCount`・`faceSize`)、`panoDepth` の大きさが違う(`depthSize`)、を足す。
- 失敗の種別から理由のコードへの写しは §15.17.3 の表に従い、`resource` の `reason` をそのまま理由のコードにする。
- 通り道: `LocalProvider` は通り道ごとに待ち行列を持ち、`gpu` は同時に 1 つ、`cpu` は `meshBuild` に限り `concurrentMax` まで(§19.7.4)送る。GPU のモデルは `residency.py` の 1 つずつ載せる段に従う(機能設計 §14.2.3)。`cpu` の要求はモデルの読み込み中(`App._not_ready`)でも受け、GPU の段の載せ替えをしない(部材の当てはめの CPU の種類と同じ扱い)。
- 見出し(`MeshHeader`): `version`、`yaw`、`box`・`range`(L の中心と半分の辺)、`voxel: {size, origin}`、`conditions`(深さは `auto` か 9〜12、密度の下位の割合、距離の閾値、穴の補完、スレッドの数、乱数の種)、`points: {count}`、`panoramas: {index, position, depthSource, mask, estimate}[]`、`blobs: {name, offset, length}[]`。未知のキーは拒む。タイル化メッシュ(§19.3.3)は見出しのキーと結果の塊を足し、それを受ける版の推論の部品だけが能力に `meshLod` を入れる。

#### 17.3.4. HTTP の口と本文の形

| 要求 | 本文 | 応答 | 時間の上限(main) |
|---|---|---|---|
| `POST /v1/mesh-open` | JSON `{requestId, kind, header, totalBytes}` | JSON `{requestId}` | 5 秒 |
| `POST /v1/mesh-part` | 枠の形。見出し `{requestId, seq}`、塊 1 つ(32 MiB まで) | JSON `{received}`(受けた最後の番号) | 60 秒 |
| `POST /v1/mesh-close` | JSON `{requestId, parts, totalBytes, sha256}` | JSON `{started: true}` | 30 秒 |
| `POST /v1/job-progress` | JSON `{requestId}` | JSON `{state, stage, ratio, detail?, result?, failure?}` | 5 秒 |
| `GET /v1/mesh-result/<requestId>/<seq>` | なし | 結果の塊(`application/octet-stream`、32 MiB まで) | 60 秒 |
| `POST /v1/pano-depth` | 枠の形。見出し `{requestId, width, height}`、RGB の塊 | 枠の形。見出し `{requestId, status, model, precision}`、float32 の塊 | 2 分 |
| `POST /v1/mesh-compare` | 枠の形。見出し `{requestId, faceSize, faces: {face, photo, render}[]}`(`photo`・`render` は塊の番号) | JSON `{requestId, faces, model, tier}` | 切り出しと同じ |

- `requestId` は `LocalProvider` が振る HTTP の要求 ID(正の安全な整数。§15.2.1)で、取り消しは既存の `POST /v1/cancel {requestId}` で送る。推論の部品は入力のジョブも通り道の占有もこの番号で引く。
- 入力の並び: 塊の表 `blobs` の順に、`positions`(float32 × 3 × 点の数)、`colors`(u8 × 3 × 点の数、4 の倍数へ 0 で詰める)、パノラマごとに `depth-<n>`(float32 × 2,048 × 1,024)・`count-<n>`(u8 × 同じ)・`mask-<n>`(1 ビット × 同じ、行優先・上位ビットが先)・`estimate-<n>`(float32)・`rgb-<n>`(u8 × 3)。`mask` は写り込みのマスクを行わなかったパノラマにも置き(全 0)、見出しのパノラマの `mask` は推論の部品がその中身を使うかだけを決める。`estimate`・`rgb` は穴の補完を行い深度推定が成り立ったパノラマだけ。推論の部品は開くときに、塊が隙間なく並び長さが見出しから決まる値と合うことを確かめ、合わなければ 400。
- `job-progress` の `state` は `queued`・`running`・`done`・`failed`・`cancelled`。`done` のとき `result: {parts, totalBytes, sha256}`、`failed` のとき `failure: {kind: 'resource' \| 'modelFailed' \| 'timeout', reason?}`。この形を `/v1/job-progress` の正とし、部材の当てはめの答えもこれに合わせる。`state` を持たない要求にも同じ形で答える。
- 結果の並び: 枠の形(§15.2.1)で、見出しは `{status: 'ok' \| 'empty', depth: {value, auto}, stats, panoramas, libs, counts: {vertices, faces}}`(`stats` は `{points: {representatives, filled}, faces: {initial, density, membrane, filled, current}, marks: {far, filled, suspect}, membrane: {rounds, visibleRatio, undecidedRatio}, skippedStages: {stage, reason}[], durationMs}` で、点の数の範囲と箱・人が削った面・指摘・写り込み・飛ばしたパノラマは main が足す。`panoramas` は見出しのパノラマごとの `{index, membrane, holes}`(どちらも `{state, reason?}`)、`libs` は `open3d`・`numpy`・`scipy` の版)、塊は `vertices`(float32 × 3、L)・`colors`(u8 × 3)・`faces`(u32 × 3)・`marks`(u8)・`distances`(float32)。結果の全体を 32 MiB の塊に分けて `mesh-result` で返す。
- `mesh-part` の本文の上限は、塊の上限 32 MiB に枠の見出しの分 64 KiB を足したもの(枠の見出しが塊の外にあるため)で、超えれば 413。塊が 32 MiB を超えれば 400。
- 表に無い要求 ID の `job-progress` は `state` を持たない `{stage: "", ratio: 0}` で答える。
- 進み: `LocalProvider` は `mesh-close` の後 1 秒ごとに `job-progress` を送り、`JobEvent` にする。`/v1/job-progress`・`/v1/mesh-result`・`/v1/mesh-part`・`/v1/cancel` は通り道を取らない。
- 状態のコードは §15.2.2 に従い、503 の本文に `memory`・`disk` を足す(`ClientErrorKind` に同じ名前を足し、`toResult` が `resource` と理由に写す)。同じ通り道が使用中なら 409 `busy`。`empty`(切り落とした後に面が残らない)は 200 の中の `status` で返す。
