<!-- detailed-design.md の分割パーツ(18. 部材の当てはめによるモデル化のうち 18〜18.5。構成・データ・口・main・renderer)。§18.6〜§18.13(処理の流れ・推論の部品の側・合成の部屋・定数・構造の理由・単体試験・対応関係・既知の制約)は bim-infer.md。目次: ../detailed-design.md -->

## 18. 部材の当てはめによるモデル化

上位は機能設計 §17([`functional-design/bim.md`](../functional-design/bim.md)・[`bim-run.md`](../functional-design/bim-run.md))で、方式の選択と理由・値・画面・状態・失敗の振る舞いはそちらが正。ここには実装の契約と構造だけを書く。単体試験は `test-unit/bim-*.yml`(UT-2200〜2399・UT-W1200〜W1299)の `design_ref` が本章の § を指す。

他の機能の部品を名前で参照する。置き場が `site-vantage` のものは実装済みのコードの名前である。

| 参照する名前 | 置き場 | 使い方 |
|---|---|---|
| 推論の口(§15.17)、`InferenceProcess`・`inference-client.ts`・枠の形(§15.2・§15.3)、`sv_inference`(§15.1.3) | `site-vantage` | 要求の種類 3 つを足す(§18.3.3・§18.3.4) |
| `LabelRepository`・`decodeLabelPoints`・`CloudVersions`(§15.8)、`listPanoramas`(§15.6.1)、`ai:panoramas`・`AiStatus`(§15.9)、`node-decode.ts` の `indices`、`CloudView.setPaint`(§15.10.3) | `site-vantage` | ラベルの付与(§18.5.3)、証拠のパノラマ(§18.4.1)、残差の色(§18.5.5) |
| 全解像度の読み取り `FullResReader`(`renderer/volume/full-res-reader.ts`。§15.16.1) | `site-vantage` | 範囲の箱との交わりで読む(§18.5.2) |
| 保存先の口 `StorageProvider`・`LocalStorageProvider`・`memory-storage.ts`(詳細設計 §14.2・§14.3)、ギズモ `view/model3d/gizmo.ts`・入力の調停 `input-arbiter.ts`(§14.7)、`pickNearest`・`meshPickable`・`fitSphereView`(§14.6)、`UnsavedGuardService`(§14.8.3) | `site-vantage` | 部材の記録(§18.2.3)、移動と回転・拾う(§18.5.6)、未保存の確認 |
| 実行の錠 `RunLock`・`RunLease`・`busyOwner`・`RUN_OWNERS`(§16.1.4・§17.1.6)、通り道 `laneOf`・`lanes.py`(§16.4) | `site-vantage` | 持ち主 `bim`(§18.4.1・§18.4.4)、通り道 `cpu`(§18.3.3) |
| 入力を分けて送るジョブ(`input_job.py`・`mesh/child.py`・`progress.py`、main の `sendMeshInput`・`receiveMeshResult`・`MeshWork`)、調べの `ramMiB`・`workFreeBytes`、`ensureStarted`・`hold`(メッシュ化の詳細設計 §17) | `site-vantage` | 点の送り・子での当てはめ・結果の受け(§18.3.3・§18.3.4・§18.4.1)、可否(§18.3.2) |
| パノラマの表示 | 別の機能 | 証拠のパノラマを開いて向ける口(§18.5.7) |

### 18.1. ファイル構成

#### 18.1.1. main `src/main/bim/`

| ファイル | 責務(持たないもの) |
|---|---|
| `bim-service.ts` | `BimService`。`bim:*` の窓口。実行の状態と世代・実行の ID・原点・`RunLease`・ジョブの ID・保存に失敗した結果を持つ。錠を取って返し、推論の口へ投入し、取り消す(§18.4.1)。点の解釈・幾何・ファイルの書き込みを持たない |
| `bim-input.ts` | `<userData>/bim-work/<runId>/` の点のファイルへの追記、見出しと塊の表の組み立て、結果の枠の読み(§18.4.1)。送りと受けは `mesh-input.ts`・`mesh-output.ts` に任せる |
| `bim-judge.ts` | `AiStatus` と能力から、部材の当てはめの可否と理由のコードを求める純関数(§18.3.2) |
| `bim-range.ts` | 範囲の検証と原点の決定。クロップは保存の行と、階は site model の階の列と突き合わせる純関数(§18.4.1) |
| `bim-merge.ts` | 実行の結果を記録へ当てる純関数 `mergeRun`(機能設計 §17.10.3 の 4 段)。採番と実行の記録の追加を含む(§18.4.2) |
| `bim-repository.ts` | 部材の記録の読み・書き・削除と、競合のときの読み直しと当て直し(§18.4.3)。保存先の口だけに依り、保存先の種類を知らない |
| `bim-export.ts` | 出す部材と階の組み立て、階の割り当て `storeyOf`、保存のダイアログ、一時のファイルからの置き換え(§18.4.4) |
| `bim-ipc.ts` | `bim:*` の受け口の登録 `registerBimIpc`。`ai-ipc.ts` と同じく `ipc.ts` の `createRegistrar` を使い、`shared/bim-api.ts` の検証関数で確かめて `BimService` を呼ぶ(§18.3.1) |

#### 18.1.2. shared・preload

| ファイル | 責務(持たないもの) |
|---|---|
| `shared/bim-api.ts` | チャネル名、DTO、理由のコード、引数の検証関数、記録の検証 `parseBimRecord`、パラメータの受け付ける値の判定 `checkParams`(機能設計 §17.6.2)、確認の状態の遷移 `applyChange`(§18.2.2)。main と renderer が同じ関数を使う |
| `shared/bim-match.ts` | 同じ部材の判定 `sameMember`、部材の箱 `memberBox`、範囲の中の判定 `inRange`、輪郭の重なりの面積 `polygonOverlapArea`(§18.4.2)。main の突き合わせ、renderer の確認の件数、試験の数え方が使う |
| `shared/bim-geometry.ts` | 範囲の箱(鉛直の軸の周りに回した直方体)の点の内外、ノードの箱との交わりと体積の割合、部材の回転の中心と平行移動・回転の純関数 |
| `preload/preload.ts` | 口と `bim:progress`・`bim:changed` の聞き手 |

#### 18.1.3. renderer

| ファイル | 責務(持たないもの) |
|---|---|
| `bim/bim-run.ts` | `BimRun`。1 回の実行の段取り(見積もり・準備・読み込み・worker・送り・当てはめ・保存)と取り消し(§18.5.2)。Angular を知らない |
| `bim/bim.worker.ts`・`bim-pack.ts`・`bim-protocol.ts` | 部材の worker の入口と、1 通の処理・範囲の切り取り・ラベルの付与・塊の詰め(§18.5.3)。入口は処理を呼ぶだけ |
| `bim/bim-shapes.ts` | パラメータから三角形の配列と縁の線分を作る純関数(§18.5.4)。three を import しない |
| `bim/bim-pick.ts` | 光線と部材の形の最も手前の交点の純関数と、拾う口 `bimPickable`(§18.5.6) |
| `bim/bim-residual.ts` | 選んだ部材の帯に入る点の符号付きの距離と色の純関数(§18.5.5) |
| `bim/bim-list.ts` | 絞り込み・並び・主な寸法・件数の純関数(機能設計 §17.9.3) |
| `bim/bim-fields.ts` | 数値の欄の表し方と読み(m・mm・度の変換と桁)、欄の値からパラメータを組む純関数(機能設計 §17.9.4) |
| `view/bim/bim-layer.ts` | three のオブジェクト。種類と確認の状態ごとにまとめた形・選んだ部材・縁・開口の枠・範囲の枠(§18.5.5) |
| `view/bim/bim-controller.ts` | 層・ギズモ・拾う口・調停の配線(§18.5.6)。Angular を知らない |
| `services/bim.service.ts` | 節の状態・記録の写し・選択・絞り込み・未保存・`BimRun` の生成と取り消し。状態は signal(§18.5.1) |
| `app/bim/bim-section.ts`・`bim-member-list.ts`・`bim-member-detail.ts`・`bim-legend.ts` | 右パネルの節・一覧・詳細と直し・残差の凡例。辞書の名前空間は `bim` |

#### 18.1.4. 推論の部品 `packages/app/inference/`

`src/sv_inference/bim/` に分割・当てはめ・書き出しのモジュールを、`tests/` に合成の部屋と数え方と `test_bim_<モジュール>.py` を、`tests/vectors/` に試験ベクトル(TS と Python が共有する `bim-match.json`・`bim-shapes.json` と、Python の `bim-params.json`)を置く。`tests/out/` は試験が書く一時の出力(web-ifc の試験が読む IFC と期待の数。§18.11)で、コミットしない。モジュールの責務は §18.7.1、試験の分け方は §18.11。

#### 18.1.5. 既存のファイルの変更

アプリの側:

| ファイル | 関数・型 | 変更 |
|---|---|---|
| `main/main.ts` | `start` | `BimService` に推論の口・錠・保存先の口・`LabelRepository`・`CloudVersions`・`listPanoramas`・作業の置き場を渡し、`registerBimIpc` を呼ぶ。起動のときに `bim-work/` を片付ける |
| `main/ipc.ts` | `BackendDeps`・`Backend` | `BackendDeps` に `bim`(`AiBackendHooks` と同じ 5 つの口)を足し、`siteOpen` の成功・`site:close`・ログイン状態の喪失・インスタンスの選択の変更を `BimService` へ伝える。`instanceRemoved` では記録を消さない |
| `main/ai/ai-service.ts`・`shared/ai-api.ts` | `AiStatus` | `bim`(可否と理由のコード)を足す |
| `main/ai/provider/*`・`inference-process.ts`・`inference-client.ts` | `REQUEST_KINDS`・`InputKind`・`InputOpenRequest`・`JobResult`・`CheckReason`・`laneOf`・`checkRequest`・`checkInputOpen`・`LocalProvider`・`InferenceOp`・`OP_TIMEOUT_MS`・`MeshInputKind` | §18.3.3・§18.3.4 |
| `main/mesh/mesh-input.ts`・`mesh-work.ts` | `sendMeshInput`・`MeshWork` | 開く種類と置き場のフォルダの名前を引数で受ける(既定 `meshBuild`・`mesh-work`)。他の規則は変えない |
| `main/ai/install-job.ts` | `verifySample` の段 | 見本の確かめの最後に `verify bim` を 1 回流す(§18.7.11) |
| `main/model3d/` の `storage-provider.ts`・`local-*.ts`・`memory-storage.ts`・`storage-registry.ts`・`faulty-storage.ts`、`shared/model3d-api.ts` | `StorageProvider`・`Area`・`FileRef`・`FileRole`・`StorageChange` | サイトの文書の 3 つの操作・記録に属するファイル・変更の知らせ(§18.2.3) |
| `main/settings-store.ts`・`shared/bridge-api.ts` | `AppSettings`・`DEFAULT_SETTINGS`・`parseSettingsPatch` | `bim`(§18.2.4) |
| `shared/result.ts` | `ERROR_KINDS` | 種別 `bim`(理由のコードを添える。§18.3.2) |
| `main/test-hooks.ts`・`shared/test-probe.ts` | `createTestHooks` | `bimRun()`(実行の状態・段・送った点の数・塊の数・統計)と `bimLayer()`(描いている部材の数・グループの数) |
| `renderer/view/site-view-controller.ts`・`app/viewport.ts` | | 部材の層・拾う口・凡例の配線(§18.5.6) |
| `renderer/view/model3d/model3d-controller.ts` | `#selectAt` | 部材の拾う口を選択の問い合わせに加え、選択をモデルと部材で 1 つにする(§18.5.6) |
| `renderer/services/unsaved-guard.service.ts` | `totalCount` | 部材の未保存の件数を加える |
| `renderer/app/model3d/right-tabs.ts`・`settings-panel.ts`・`ai-label-section.ts`・`i18n/{ja,en}.json` | | 右パネルの節・設定の「部材の当てはめ」の項・AI のラベル付けの状態の行(機能設計 §14.5.6)・文言 |
| `renderer/app.config.ts` | | `bim.worker.ts` の worker の作り方(`label.worker.ts` と同じ形)と `bim.service.ts` の配線 |
| `vitest.config.ts` | | 数えない対象(§18.11) |
| `test/main/ai/fake-provider.ts` | | 3 つの種類 |

推論の部品の側(`inference/src/sv_inference/` と `inference/`):

| ファイル | 関数・型 | 変更 |
|---|---|---|
| `server.py`・`protocol.py`・`input_job.py`・`mesh/child.py`・`__main__.py` | `JOB_ROUTES`・`BODY_LIMITS`・`parse_result_path`・`PARSERS`・`MODES`・`Mode` | 入力の口の接頭辞 `bim`(`bimFit`、子の `--mode bim-fit`)と `/v1/ifc-export`・`/v1/glb-export`(§18.3.4・§18.7.2) |
| `probe.py`・`verify.py` | | 調べの `ifcopenshell`・`trimesh` の版と `verify bim`(§18.7.11) |
| `pyproject.toml`・`requirements-*.lock`(両方の形) | `dependencies` | IfcOpenShell・trimesh(torch に依らない側) |

### 18.2. データ

#### 18.2.1. 部材(`shared/bim-api.ts`)

長さはすべて m、角はラジアン、座標はサイト座標(倍精度)で持つ。画面の mm と度は `bim-fields.ts` が変換する。

| 項目 | 形と不変条件 |
|---|---|
| `id` | 小文字の UUID。main の `mergeRun` だけが採番し、どの操作でも変えない |
| `kind` | `wall`・`floor`・`ceiling`・`column`・`pipe` |
| `seq` | 種類ごとの通し番号(1 以上)。名前は表示の時に「種類の名前 + 通し番号」で作り、記録に名前を持たない |
| `params` | 種類ごとの判別の共用体(下表) |
| `state` | `candidate`・`approved`・`edited`・`rejected` |
| `fitted` | 作った時の `params` の写し。変えない |
| `defaultThickness` | 厚みに既定値を使ったか |
| `evidence` | `confidence`(0〜1)・`points`・`rmsMm`・`p95Mm`・`coverage`(0〜1)・`labelRatio`(0〜1 か null)・`hullOutline`(輪郭を凸包にしたか)・`panoramas`(`{imageId, visibleRatio, distance}` の 5 件まで) |
| `external` | `plateRecordId`・`equipmentKey`・`poiId`。どれも文字列(256 字まで)か null。今は null だけを書く |
| `runId` | 作った実行の ID |
| `changedAt`・`changedBy` | ISO 8601 と、`fit`・`approve`・`reject`・`revert`・`edit`・`move` |

| 種類 | `params` | 受け付ける値(`checkParams`) |
|---|---|---|
| `wall` | `start`・`end`(x・y)、`thickness`、`bottom`・`top`、`openings` | 機能設計 §17.6.2。開口は 100 件まで |
| 開口 | `id`(UUID)・`kind`(`door`・`window`・`opening`)・`u`(始点からの距離)・`v`(壁の下端からの高さ)・`width`・`height` | 0 ≤ u、u + width ≤ 長さ、0 ≤ v、v + height ≤ top − bottom、開口どうしの矩形の内部が重ならない(辺が接するのは許す) |
| `floor`・`ceiling` | `outline`(x・y の列)、`height`、`thickness` | 頂点 3〜500、自分と交差しない(隣でない辺の交わりの総当たり)、面積 0.01 m² 以上 |
| `column` | `position`(x・y)、`section`(`{shape: 'rect', width, depth, angle}` か `{shape: 'circle', diameter}`)、`bottom`・`top` | 寸法 0.01 m 以上 |
| `pipe` | `axis`(x・y・z の列)、`diameters`(区間ごと) | 頂点 2〜100、区間の長さ 0.01 m 以上、外径 0.005〜2 m、`diameters` の数 = 頂点の数 − 1 |

- 数値はすべて有限。座標の絶対値は 1e7 m まで。輪郭の向きは問わず、`checkParams` は向きを変えない。
- 開口の `v` を壁の下端からの相対で持つのは、壁の下端を直しても開口が壁の中に留まるためである。

#### 18.2.2. 確認の状態と変更の当て方

`applyChange(member, change, now)` は機能設計 §17.6.3 の図を当て、新しい部材か拒否の理由を返す純関数。main(`bim:update` の当て)と renderer(すぐ描き直す仮の当て)が同じものを使う。

| 変更 | 受ける状態 | 結果 |
|---|---|---|
| `approve` | `candidate` | `approved` |
| `reject` | `candidate`・`edited` | `rejected` |
| `revert` | `approved`・`rejected`・`edited` | `candidate`。`edited` からは `params` ← `fitted` |
| `edit`・`move`(新しい `params`) | `candidate`・`approved`・`rejected`・`edited` | `edited`。`checkParams` を通らなければ拒否 |

- 受けない遷移(`edited` の `approve` など)は拒否とする。まとめての操作で、renderer は受けない部材を先に除いてから送る。
- 開口の変更は壁の `params` の変更として送る(壁が `edited` になる)。開口の `id` は変えない。

#### 18.2.3. 部材の記録と保存先の口

記録は JSON(UTF-8)の 1 文書で、`parseBimRecord` が検証する。

| キー | 中身 |
|---|---|
| `format` | `"sv-bim"` |
| `version` | 形式の版。今は 1 |
| `members` | §18.2.1 の列(10,000 件まで)。ID は重ならない |
| `nextSeq` | 種類ごとの次の通し番号 |
| `runs` | 実行の記録の列(新しい順に 100 件まで) |

実行の記録は `runId`・`at`・`range`(`{kind: 'crop', box}` か `{kind: 'floor', building, name, floor, zMin, zMax}`。`box` は §10.2.1 の `CropBox` の形)・`labels`(`{id, name, kind}` の列)・`datasets`(`{id, version}` の列)・`conditions`(§18.9 の値の写しと既定の厚み)・`inference`(推論の部品の版と使ったライブラリの版)・`stats`・`counts`(新しい候補・置き換えた候補・重なりで作らなかった数)を持つ。トークン・署名付き URL・鍵・パスを持たない。

- 読めない記録: JSON として読めない・形が合わない・ID が重なる・件数の上限を超えるは `corrupt`、`format` が合い `version` が 1 より大きいは `newerFormat`。
- 記録 1 件は 16 MiB まで。`bim-repository.ts` は書く前に UTF-8 の長さで確かめ、超えれば書かずに `tooLarge` を返す。

保存先の口(詳細設計 §14.2)に、範囲(`PlacementScope`)ごとの「サイトの文書」を足す。部材の記録はその名前 `bim` の 1 件とする。

| 操作 | 渡すもの | 返すもの |
|---|---|---|
| `getSiteDoc` | 範囲、文書の名前 | `{version, bytes}`。無ければ `notFound` |
| `putSiteDoc` | 範囲、文書の名前、バイト列、条件(`absent` か読んだ版)、操作 ID か null | 新しい版。条件が合わなければ `conflict` |
| `removeSiteDoc` | 範囲、文書の名前、読んだ版 | `{filesLeft: boolean}`(文書は消え、ファイルの一部を消せずに残したとき真。残りは回収が消す)。条件が合わなければ `conflict` |
| `prepare`(§14.2 のもの) | 操作 ID、置き場の区分 `{kind: 'siteDoc', scope, name}`、役割 `docFile`、ファイル名、大きさ | 書き込みの手 |
| `statFile`・`readFile`(§14.2 のもの) | `FileRef` の `{area: 'siteDocFile', scope, name, file}` | §14.2 と同じ |

- 文書の名前は口の表 `SITE_DOCS` のキー(今は `bim`)だけを受け、パスに直接入れない。表は名前ごとに「文書のバイト列から参照するファイル名の列を返す関数」(`bim` は `bimRecordFiles`。詳細設計 §20.2.3)を持ち、読めない文書には null を返す。保存先は文書の中身をこの関数でしか解釈しない。
- 記録に属するファイル: `putSiteDoc` に操作 ID を渡すと、その操作の準備のファイルを文書のファイルの置き場へ移してから条件付きで文書を書く。ファイル名は中身で決まる(§20.2.3)ので、移しを先にしても前の文書の参照を壊さず、`conflict` の後に同じ操作 ID で書き直せる。書けたら、前の文書が参照し新しい文書が参照しないファイルを消す(消せなければ回収に任せる)。成立した操作 ID の 2 回目は前の結果を返す(§14.3.5 の `done` の控え)。`removeSiteDoc` はファイルの置き場ごと消す。
- ローカル(§14.3): 文書は `placements/<インスタンスの鍵>/records/<サイト ID>/site-<名前>.json`、ファイルは `placements/<インスタンスの鍵>/models/<サイト ID>/site-<名前>/<ファイル名>`。配置の一覧は `<UUID>.json` の形の名前だけを読むので、この文書は配置の一覧に出ない。版・原子的な書き込み・直列化・置き場の外へ出ない守りは配置の記録と同じ。回収(§14.3.5 の 4)は `site-<名前>/` を配置の置き場として扱わず、24 時間より古く、今の文書の `SITE_DOCS` の関数が返す列に無いファイルを消す(文書が無ければ全部、関数が null なら何も消さない)。
- 変更の知らせ: `StorageChange` に `{area: 'siteDoc', scope, name}` を足す。ローカルの監視は名前の形で配置の知らせと分ける。`BimService` は開いているサイトの `bim` の知らせを `bim:changed` にする。
- メモリの実装(`memory-storage.ts`)にも同じ操作を足し、口の共通の試験(§14.11.2)に加える。

#### 18.2.4. 設定

`settings.json` に `bim: {wallThickness, slabThickness}`(m。既定 0.15・0.2、範囲 0.01〜1.0 で 0.01 刻み)を足す。キーが無い・範囲の外なら既定にし、`settings:update` の範囲の外は `invalidArgument`。`BimService` は `bim:prepare` の時点の値を条件に写し、実行の間に変わっても条件を変えない。

#### 18.2.5. GlobalId

UUID の決め方は機能設計 §17.7.2。名前空間と名前の文字列を次で固定する(UUIDv5、SHA-1)。

| 要素 | 名前空間 | 名前 |
|---|---|---|
| サイトの名前空間 | 定数 `SV_IFC_NAMESPACE`(コードに置く固定の UUID) | `<インスタンスの鍵>/<サイト ID>`(インスタンスの鍵は §13.5.1 の 32 桁) |
| プロジェクト・サイト | サイトの名前空間 | `project`・`site` |
| 建物 | サイトの名前空間 | `building:` + 建物名(建物の無い階と階の情報の無いサイトは空の文字列) |
| 階 | サイトの名前空間 | `storey:` + 建物名 + U+0000 + 階名 + U+0000 + 床の高さを mm に丸めた整数の 10 進 |
| 開口・ドア・窓・配管の区間 | 部材の ID | `opening:<開口の ID>`・`fill:<開口の ID>`・`segment:<区間の番号>`(0 から) |
| 関係(`IfcRel*`) | 親の要素の UUID。親は、1 つの親に子が並ぶ関係(集約・空間への包含)では親の側、1 対 1 の関係(開口・埋め・プロパティの定義)では子の側 | `rel:` + IFC の型名(プロパティの定義は `rel:IfcRelDefinesByProperties:` + プロパティセットの名前) |
| プロパティセット | 属する要素の UUID | `pset:` + プロパティセットの名前 |

- 22 文字への縮めは IfcOpenShell の `guid` モジュールの圧縮で行う(§18.7.9)。名前空間の計算は main が行い、要求に UUID のまま載せる(推論の部品は鍵とサイト ID を受けない)。関係とプロパティセットの UUID は要求に載せず、`ifc.py` が親の UUID から導く(鍵を要さないため)。
- 同じ記録と同じ要求からの 2 回の書き出しで、すべての GlobalId(関係とプロパティセットを含む)が一致する。
- site model の階に変わらない ID が無いので、階と建物は名前と高さで決める。名前か床の高さを IVION で変えると GlobalId が変わる(§18.13)。

### 18.3. I/F

#### 18.3.1. IPC

口の一覧と役割の正は機能設計 §17.8。送り手の検査と `Result` は §3.2・§3.3 のとおりで、送り手の検査で拒んだ要求は `Result`(理由のコード)を返さず `invoke` を拒否で終える(`createRegistrar`)。取り回し番号が開いているサイトでなければ `aborted`。

| チャネル | 引数の検証 | 成功の値 |
|---|---|---|
| `bim:load` | 取り回し番号 | `{state: 'ok', version, writable, members, runs}`、`{state: 'empty'}`、`{state: 'unreadable', reason: 'corrupt' \| 'newerFormat', version}` |
| `bim:prepare` | 取り回し番号、`range`(`{kind: 'crop', box}` か `{kind: 'floor', floorIndex, box}`。`box` は §10.2.1 の形で、辺は `CROP_MIN_SIZE`〜`CROP_MAX_SIZE`)、`labels`(`{labelId, kind}` の列、16 件まで。`kind` は 1〜7)、`estimate`(0 以上の安全な整数) | `{runId, origin}`(`origin` はサイト座標の 3 つの数値) |
| `bim:points` | `runId`、`seq`(0 から順)、`count`(1〜2,000,000)、`bytes`(長さ `count` × 13) | なし |
| `bim:fit` | `runId`、`requestId`(UUID) | `{stats}`(部材が 0 のときも成功で、`stats.members` が 0) |
| `bim:commit` | `runId` | `{version, added, replaced, skipped}` |
| `bim:cancel`・`bim:discard` | `runId` | なし |
| `bim:update` | 取り回し番号、`changes`(`{id, op, params?, basis}` の列、10,000 件まで。`basis` は renderer が見た `changedAt`)、`version`、`opId`(UUID) | `{version, members}`(変えた部材の新しい値) |
| `bim:delete` | 取り回し番号、`ids`(列)か `all: true`、`version` | `{version}`。`all` で記録を消したときは `version` が null |
| `bim:export` | 取り回し番号、`format`(`ifc`・`glb`)、`requestId`(UUID)、`kindNames`(5 種類の表示名、各 1〜32 字) | `{count}`。保存のダイアログを取りやめたら `aborted` |
| `bim:progress`(M→R) | | `{runId \| requestId, stage, ratio}`。`stage` は `segment`・`fit`・`evidence`・`save`・`export` |
| `bim:changed`(M→R) | | `{handle, version}` |

- `bim:prepare` は条件を受けない。条件は main が §18.9 の値と設定の既定の厚みから作る(条件は利用者が変えられる値でなく、設定は main が持つため)。
- 読み取りの段の進み(送った点の数 ÷ 見積もり)は renderer の中で求め、main を通さない。
- `bim:update` の `opId` は main が開いているサイトの間 256 件まで覚え、同じ `opId` の 2 回目には前の結果を返す(「保存し直す」で、応答を失った先の書き込みを 2 度当てないため)。
- 不変条件: どの戻りにも、ファイルのパス・鍵・ポート・推論の部品の中のパスを載せない。書き出す先のパスは main の保存のダイアログの中だけにある。

#### 18.3.2. 理由のコード

`Result` の種別 `bim` の `reason` と、`AiStatus.bim.reasons` は、`shared/bim-api.ts` の次のコードに限る。文言は辞書の `bim` にだけ置く。

| 区分 | コード |
|---|---|
| 可否(`bim-judge.ts`) | `notInstalled`・`cpuFormUnusable`(PC のメモリが足りない)・`bimUnsupported`(導入した版が要求の種類を持たない)・`probing` |
| 準備の拒否 | `busy`(錠。使っている機能の名前を添える)・`rangeMismatch`(クロップの行・階と合わない)・`tooManyPoints`・`tooFewPoints`・`disk`(要る空きを添える)・`labelVersion`(版の合わないラベルの ID を添える)・`recordReadOnly` |
| 点の受け取りの拒否 | `badRange`(`bim:points` の `runId`・`seq`・長さが合わない) |
| 実行の失敗 | `tooFewPoints`・`cloudUnreadable`(§2.10 の種別を添える)・`inputIncomplete`(作業の置き場の点のファイルを読めない)・`inferenceDown`・`inferenceResponse`・`memory`・`disk`・`timeout` |
| 保存の失敗 | 保存先の種別(§13.3.3)・`tooLarge`(16 MiB か 10,000 件) |
| 書き出しの失敗 | `nothingToExport`・`schemaInvalid`(通らなかった部材の ID を添える)・`writeFailed`(権限・空き・名前)・`tooLarge`(応答の上限) |

- `bim-judge.ts`: 導入していなければ `notInstalled`、調べの途中なら `probing`、調べの `ramMiB`(PC のメモリの総量)が `CHECK_MIN_MEMORY_BYTES`(機能設計 §16.2 の 16 GB)に満たなければ `cpuFormUnusable`、能力の `requestKinds` に `bimFit`・`ifcExport`・`glbExport` の 3 つがそろわなければ `bimUnsupported`。GPU の有無・`variant`・AI のラベル付けの判定(`cpuOnly`)を見ない。
- `ResultError` の `busy` には `owner`、`cloudUnreadable` には `cause` を添える(§17.1.6)。

#### 18.3.3. 推論の口に足すもの

メッシュ化が足した口(§17.3.3)の上に、次を足す。

| 足すもの | 中身 |
|---|---|
| `REQUEST_KINDS` | `bimFit`・`ifcExport`・`glbExport`。`laneOf` は 3 つとも `cpu`。3 つの要求は `tier` を持たない |
| 入力の操作 | `bimFit` は `InputKind` に入れ、`openInput` → `sendInputPart` → `closeInput` で送る(約束は §17.3.3 のまま)。`ifcExport`・`glbExport` は `submit` |
| 見出しの `bimFit` | `{version, origin, range: {center, size, yaw}, labelKinds, conditions, panoramas: {imageId, position}[], threads, points: {count, format: 1}, blobs: {name, offset, length}[]}`。`range.center` と `position` は `origin` からの相対、`labelKinds` は種類の番号 1〜7 の意味の固定表(機能設計 §17.4.3)、`threads` は子のスレッドの数(論理コアの数)。未知のキーは拒む |
| 結果の `bimFit` | `result(jobId)` の `{parts, totalBytes, sha256}` と `resultPart` で受ける枠の形(§15.2.1)。見出し `{status: 'ok' \| 'tooFewPoints', members, stats, libs}`、塊なし。`members` は §18.2.1 の `kind`・`params`(`origin` からの相対)・`defaultThickness`・`evidence` で、`id`・`seq`・`state` を持たない |
| `payload` の `ifcExport` | `{members, storeys, siteName, guids, names}`。`members` はサイト座標と ID と状態と確度と外部のキー、`storeys` は `{key, building, name, elevation}`、`guids` は §18.2.5 の UUID(要素の鍵 → UUID)、`names` は部材の ID → 表示名、部材ごとに `storeyKey` |
| 結果の `ifcExport` | `{status: 'ok' \| 'schemaInvalid', bytes, invalid: memberId[], counts}` |
| `payload` の `glbExport`・結果 | `{members, colors}` → `{bytes, count}` |
| `JobEvent` | §17.3.3 の `stage`・`ratio` を使い、`stage` の値に `segment`・`fit`・`evidence`・`export` を足す |
| `CheckReason` | `bimInput` |

- `checkInputOpen` は `bimFit` が能力に無ければ `requestKind`、点が 3,000 万・`panoramas` が 10,000 件を超えれば `bimInput`。`checkRequest` は書き出しの部材が 10,000 件を超えれば `bimInput`。
- 失敗の種別の写しは §15.17.3・§17.3.3 に従う。`resource` の `reason` は `memory`・`disk`。
- 3 つの種類は段とモデルを使わない。`LocalProvider` は `ensureReady(tier)` を呼ばず(段の載せ替えをせず)、`ensureStarted` で起動だけを待ち、仕事の間は `hold` で待機の停止を止める(§17.1.6)。推論の部品はモデルの読み込み中と CPU のみの形でも受ける(`App._not_ready` を当てない)。

#### 18.3.4. HTTP の口

| 要求 | 本文 | 応答 | 時間の上限(main) |
|---|---|---|---|
| `POST /v1/bim-open`・`/v1/bim-part`・`/v1/bim-close` | `mesh-open`・`-part`・`-close` と同じ(§17.3.4。`kind` は `bimFit`) | 同じ | 5 秒・60 秒・30 秒 |
| `POST /v1/job-progress` | JSON `{requestId}` | JSON `{state, stage, ratio, detail?, result?, failure?}`(§17.3.4 の形) | 5 秒 |
| `GET /v1/bim-result/<requestId>/<seq>` | なし | 結果の塊(32 MiB まで) | 60 秒 |
| `POST /v1/ifc-export`・`/v1/glb-export` | JSON(`payload` と `requestId`) | 枠の形。見出しは結果の `bytes` を除いたもの、塊はファイルのバイト列 1 つ | 5 分 |

- 入力のジョブの規則・本文の上限(`bim-part` は 32 MiB + 64 KiB)・進みの表の行の状態・表に無い要求 ID の答え `{stage: "", ratio: 0}`・取り消し(子へ `cancel`、2 秒で子の木を終わらせる)は `mesh-*` と同じ(§17.3.4・§17.7.2・§17.7.3)。口の接頭辞が種類を固定する(`bim` → `bimFit`)。
- 入力の並び: 塊の表 `blobs` の順に `positions`(float32 × 3 × 点の数、little-endian、`origin` からの相対)、`kinds`(u8 × 点の数、ラベルの種類の番号 0〜7。4 の倍数へ 0 で詰める)。長さが点の数と合わなければ開くときに 400。
- 時間と大きさ: `bimFit` の 30 分は閉じてから数え、超えれば取り消して `timeout`。結果の `totalBytes` が 64 MiB を超えれば受けずに `inferenceResponse`。書き出しの要求と応答は 64 MiB まで(超えれば `tooLarge`)。
- 進み: `LocalProvider` は `bim-close` の後と書き出しの間 1 秒ごとに `job-progress` を `JobEvent` にする。書き出しの行は `running`・`stage: 'export'`。
- 通り道: `bimFit` の子は閉じた時に `cpu` の席を取り(取れなければ `queued`)、書き出しは受けた時に取る(取れなければ 409 `busy`)。`gpu` とは独立で、モデルの読み込み中も受ける。書き出しの取り消しは要素の組み立ての間に確かめる。
- 状態のコードは §15.2.2・§17.3.4。`tooFewPoints`・`schemaInvalid` は結果の `status`。
- 推論の部品は点・部材・書き出した内容を `jobs/<requestId>/` の外とログに書かない。

### 18.4. main

#### 18.4.1. 実行(`BimService`)

状態は `idle`・`preparing`・`reading`・`fitting`・`fitted`(結果を持ち保存を待つ)・`saving`・`saveFailed`・`exporting` とし、遷移は機能設計 §17.11 の図に従う。`BimService` は 1 つの実行と 1 つの書き出しの控えだけを持つ(錠で同時に 1 つ)。

- `bim:prepare` の順: 能力(`bim-judge.ts`)→ 錠を取る(`acquire('bim')`。null なら `busy` に `busyOwner` を添える)→ `bim-range.ts` で範囲を確かめて原点(範囲の箱の中心)を決める → 見積もりの上限と下限 → ディスク(`userData` の空きと `workFreeBytes` の小さいほう。null は数えない)→ 記録が `newerFormat` でないこと → ラベルの版(選んだラベルの `LabelRecord.datasets` の版が `CloudVersions` の今の版とすべて一致。記録の版が null のもの・今の版を求められないものは一致としない)→ 条件を作る → `runId` を発番し、作業の置き場を作る。どこかで拒めば `RunLease.release` で錠を返す。
- `bim-range.ts`: クロップは保存の行(`findCrop`)と箱が一致(各値の差 1e-9 以内)すること。階は `floorIndex` が site model の階の列にあり、`box` の z の範囲が機能設計 §17.4.1 の式(床 − 0.05 m から、上端か次に高い床 + 0.05 m)と 1 mm 以内で一致すること。上端も次の階も無い階は、z の上側を受けた値のままとする(サイトの箱は renderer が持つため)。水平の範囲は受けた値を使う。
- `bim:points`: 今の `runId` で `seq` が前の番号 + 1、長さが合う塊だけを、位置を `points.f32`、種類を `kinds.u8` の末尾へ足して点の数を数える。同じ番号の送り直しは書かずに成功を返す。合わない塊は書かずに `badRange` を返し、実行の状態は変えない。空きの不足は `disk` で実行を止める。
- `bim:fit`: 送った点の数が 1 万未満なら `tooFewPoints` で終える。パノラマは `listPanoramas` の一覧から、範囲の箱を水平に 15 m、高さを上下に 1 m 広げた中にあり、非表示でないものを原点からの相対にする(高さを絞るのは、上下の階のパノラマを根拠に混ぜないため)。一覧を読めない(IVION に接続していない)ときはパノラマ 0 件で投入する。`bim-input.ts` で見出しと塊の表を組んで `sendMeshInput`(種類 `bimFit`)で送り、`onJob` を `bim:progress` へ写す。済んだら `receiveMeshResult` で `result.svf` へ受け、見出しの形を確かめ(数値の有限・`checkParams`・件数。外れたら `inferenceResponse`)、原点を倍精度で足し戻して持ち、`fitted` にする。2 つの関数の種別 `mesh` の失敗は同じ理由の種別 `bim` に写す。
- `bim:commit`: `fitted` か `saveFailed` の結果を §18.4.2 で記録へ当てる。成功で結果を捨て、錠を返す。失敗で `saveFailed` にし、錠は持ったままにする(機能設計 §17.9.8 の「選ぶまで実行を押せない」)。`bim:discard` で結果を捨てて錠を返す。
- 取り消し: 世代を進め、開いたジョブ(送りの途中を含む)に `cancel` を呼び、`idle` へ戻して錠を返す。錠は子の止まりを待たずに返し、次の実行の子は前の子が `cpu` の席を返すまで `queued` で待つ。
- 破棄: サイトの切り替え・`site:close`・インスタンスの選択の変更・ログイン状態の喪失で、実行と書き出しを取り消し、`fitted`・`saveFailed` の結果も捨てる。
- 作業の置き場 `bim-work/<runId>/`(`points.f32`・`kinds.u8`・`result.svf`)は結果を受けた時・取り消し・失敗・破棄で消し始め、起動のときに全部消す。

#### 18.4.2. 結果と記録の突き合わせ(`bim-match.ts`・`bim-merge.ts`)

`mergeRun(record, run, fitted, newId, now)` は機能設計 §17.10.3 の 4 段を当てた新しい記録と件数を返す。

- 範囲の中: `inRange(member, range)` は `rangePoint(member)`(`memberBox` の中心。床・天井の z は `params.height`)が `range` の中(境を含む)。`memberBox` は軸にそろえた箱: 壁は基準線を厚みで広げた矩形と高さ、床・天井は輪郭と高さ ± 厚み、柱は断面と高さ、配管は折れ線の外接箱 ± 半径。
- 同じ部材: `sameMember(a, b)` は種類が同じで、機能設計 §17.10.3 の表を満たすこと。壁と配管の「重なり」は、一方の線分を他方の直線へ写した区間どうしの重なりの長さ。床と天井の輪郭の重なりは `polygonOverlapArea` で求める。
- `polygonOverlapArea(a, b)`: 2 つの外接矩形の共通部分に格子を張り、格子の中心が両方の内(偶奇の判定)にある格子の面積を足す。格子の一辺は max(0.02 m, √(共通部分の面積 ÷ 250,000))。凹の輪郭でも同じ手順で求まり、誤差は格子の一辺 × 周の長さ程度である。
- 新しい部材の中で、確定・却下の部材と同じものは作らない。新しい部材どうしの同じの判定はしない(推論の部品の中で 1 つにまとめてある)。
- 採番: `seq` は `nextSeq[kind]` から振って進める。`runs` の先頭に実行の記録を足し、100 件を超えた古いものを捨てる。

#### 18.4.3. 操作ごとの保存(`bim-repository.ts`)

- 読む: `getSiteDoc` → `parseBimRecord`。`notFound` は空の記録(版 null)とする。
- 書く: `update(scope, fn)` は「読んだ版を条件に `putSiteDoc`」を行い、`conflict` なら読み直して `fn` を当て直す。`bim:update`・`bim:delete` は当て直しを 1 回、`bim:commit` は 3 回まで行う。部材の当てはめの `bim:commit`・`bim:update`・`bim:delete` は記録に属するファイルを持たないので、操作 ID を null で渡す(操作 ID で書くのはオブジェクト化の `bim:commit` だけ。§20.4.4)。
- `bim:update` の当て直し: 変更ごとに、読み直した記録の同じ ID の部材の `changedAt` が `basis` と一致すれば当て、一致しない(先に誰かが変えた)・部材が無いものが 1 つでもあれば、何も書かずに `conflict` を返す。まとめての操作は全部か無しかで当てる。
- `bim:delete` の `all`: 読める記録は `members` を空、`nextSeq` を 1 に戻して `runs` を残して書く。`corrupt` の記録は `removeSiteDoc` で消す。`newerFormat` は `readOnly` で拒む。
- 書いた後の版を控え、自分の書き込みの知らせを `bim:changed` にしない(保存先は自分の書き込みを知らせない。§13.3.6)。renderer へは戻りの版で知らせる。

#### 18.4.4. 書き出し(`bim-export.ts`)

順: 錠が空いていること(持たれていれば `busy` に `busyOwner` を添える)→ 記録を読み、`approved`・`edited` の部材を集める(無ければ `nothingToExport`)→ 保存のダイアログ(既定の名前は機能設計 §17.9.7。取りやめたら `aborted`)→ 錠を取る(`acquire('bim')`。ダイアログの間に取られていれば `busy`)→ 階を組む → 投入 → 結果 → ファイルへ書く → `RunLease.release` で錠を返す。

- 階: site model の階の列(`site:model` と同じ読み)から `{key, building, name, elevation}` を作る。階の無いサイトは「階 1」(`elevation` は出す部材の下端の最小)の 1 つ。
- `storeyOf(member, storeys)`: 部材の下端(壁と柱は `bottom`、床と天井は `height`、配管は折れ線の最も低い z)+ 0.05 m 以下に床がある階のうち床が最も高いもの。無ければ床の最も低い階。
- 書き込み: 選んだ先と同じフォルダに `.<名前>.<UUID>.tmp` で書いて `fsync` し、選んだ名前へ `rename` する。失敗・取り消しでは一時のファイルを消す。`rename` の失敗(開いているファイルなど)は `writeFailed`。
- `schemaInvalid` のときは書かず、部材の ID を理由に添えて返す(renderer が名前にする)。

### 18.5. renderer

#### 18.5.1. 状態の持ち方

| 状態 | 持ち主 | 備考 |
|---|---|---|
| 可否・推論の部品の状態・錠の持ち主 | `ai-status.service.ts` の写し(`AiStatus.bim`・`running`) | |
| 記録の写し(部材・版・読めるか・書けるか)・実行の記録 | `bim.service.ts` | サイトの世代ごと。`bim:changed` と自分の保存の戻りで更新する |
| 未保存 | `bim.service.ts` | 部材の ID → 保存に失敗した変更。描き直しはこの値で行う |
| 選択・絞り込み・並び・確度の下限・ギズモのモード・残差の入切 | `bim.service.ts` | 保存しない。サイトを閉じると捨てる |
| 範囲とラベルの選び | `bim.service.ts` | サイトを開いている間だけ |
| 実行 | `BimRun` の 1 個 | 世代・`AbortController`・進捗。終われば捨てる |
| three のオブジェクト | `bim-layer.ts` | 記録・版を持たない |

- `bim:changed` で記録を読み直すとき、未保存の部材は読んだ値に未保存の変更を重ねて描く(保存し直すまで利用者の値を見せる)。
- 未保存があるときの書き出しは renderer が止める(機能設計 §17.10.2)。サイトの選択・閉じるは `UnsavedGuardService.confirm` が部材の未保存の件数を含めて確かめる。

#### 18.5.2. 実行の段取り(`BimRun`)

1. 範囲の箱を固め、`FullResReader.plan`(階層の段階。`NodeFilter` は範囲の箱との `boxFraction`)で読むノードを選んで見積もる。見積もりはノードの点数 × `boxFraction`(§18.1.2 の `bim-geometry.ts`。ノードの箱をサイトへ移した外接箱と範囲の箱の共通部分の体積 ÷ 外接箱の体積)の和。
2. `bim:prepare`。拒否なら理由を出して終わる。
3. 部材の worker に `begin`(原点・範囲・データセットの行列・ラベルの種類の表)を送る。選んだラベルは `labels:load` → `decodeLabelPoints`(`streamZip`)で復号し、(データセット・ノード)→ ラベルごとの番号の列にしておく。
4. 点の段階: `FullResReader.read` の受け手 `sink` が受けたノード(色を作らずに復号した位置・`nodeMin`・`indices`)を、そのノードのラベルの番号の列(ラベルの一覧の順)と `node` で worker へ渡す。worker が返す塊ごとに `bim:points` を待ってから次の塊を受ける。renderer が持つ塊は送り途中の 2 つまでで、2 つあるうちは `sink` の解決を待たせる。
5. 全部の後に `finish` → 残りの塊を送る → `bim:fit` → `bim:commit`。
6. 保存の失敗は結果の行に「保存し直す」(`bim:commit`)と「捨てる」(`bim:discard`)を出す。

- 読み込みの経路・可視性・proxy・同時数・予算・`busy` の待ちは §11.4 のとおりで、体積だけの予算の代わりに部材だけの 256 MiB(`FullResOptions.budgetBytes`)を使う。表示が保持しているノードは写しを使う。
- 進み: 全体の棒の値と段の名前は `bim-run.ts` が求める。読み取りの段は送った点の数 ÷ 見積もり、分割は `bim:progress` の `segment`、当てはめは `fit` と `evidence`(前半と後半に等分)の `ratio` で、重みは機能設計 §17.11 の 3 : 4 : 3。`save` は棒を満たしたまま段の名前だけを替える。
- 取り消し: 世代を進め、`AbortController` を切り(`cloud:cancel`)、worker に 2 秒の猶予で `terminate`、`bim:cancel` を送る。`bim:cancel` の戻りと worker の終わりがそろったら待機へ戻す。
- 失敗: 読み込みの失敗(§2.10 の自動の再試行の後)は `bim:cancel` を送ってから結果の行に理由と「やり直す」(最初から)を出す。

#### 18.5.3. 範囲・切り取り・詰め(worker)

`bim-pack.ts` の `BimPacker` が worker の状態を持ち、`bim-protocol.ts` の `handleBimMessage` が 1 通を処理する。

| 向き | 種類 | 中身 |
|---|---|---|
| → | `begin` | 世代、原点(倍精度)、範囲の箱(原点からの相対)、データセットごとの行列 12 項 |
| → | `node` | 世代、データセット、`nodeMin`(倍精度)、点数、位置、`indices`(null 可)、ラベル(種類の番号と昇順の元の番号の列の、優先の順の列)(transfer) |
| → | `finish` | 世代 |
| ← | `chunk` | 塊の番号、点数、§18.3.4 の形のバイト列(transfer) |
| ← | `ack` | 受けたノードの数(累計)と、そのノードで範囲の中に残した点の数 |
| ← | `done` | 塊の数、点の合計 |
| ← | `failure` | 理由(`invalid`) |

- 切り取り: 点ごとに `nodeMin` を足して行列を倍精度で当ててサイト座標にし、原点を引き、範囲の中心からの差を −yaw で回して、3 軸とも辺の半分以内(境を含む)なら残す。three の行列を通さない(§11.2 と同じ理由)。
- ラベル: 残した点の元の番号(`indices` があればその値、無ければ並びの番号)を、ラベルの番号の列と昇順の突き合わせで引き、最初に当たった(優先の高い)ラベルの種類にする。当たらなければ 0。
- 詰め: 200 万点の配列を 1 つ持ち、満ちたら `chunk` で transfer して新しい配列を作る。`finish` で残りを短い塊で返す。
- 世代の違う通知は捨てる。worker の例外・`error` イベントは実行の失敗とし、`BimRun` が `terminate` する。

#### 18.5.4. 部材の形(`bim-shapes.ts`)

`memberMesh(member, origin)` は三角形(位置 float32・番号)と縁の線分を返し、`bim-layer.ts`(重ね)・`bim-pick.ts`(拾う)・GLB の書き出しの対(§18.7.10)が同じ作り方に従う。

| 種類 | 作り方 |
|---|---|
| 壁 | 壁の局所の座標(u: 基準線の向き、w: 厚みの向き、z)で、[0, 長さ] × [bottom, top] の矩形から開口の矩形を除いた残りを、開口の u と v の境で切った格子の矩形の組に分け、矩形ごとに厚みの箱にする(ブール演算を使わない)。開口の枠は開口の矩形の 4 辺を壁の両面に描く線分 |
| 床 | 輪郭を `height` から下へ `thickness` だけ押し出す。上下の面は three の `ShapeUtils.triangulateShape` で三角形にする |
| 天井 | 輪郭を `height` から上へ `thickness` だけ押し出す |
| 柱 | 矩形は `angle` で回した箱、円は 32 分割の円柱を `bottom` から `top` まで |
| 配管 | 区間ごとに外径の 32 分割の円柱(端の面あり)。折れ点の継ぎ目は埋めない |

- 縁の線分は箱と押し出しの稜線、円柱は上下の円と 4 本の母線。
- 頂点は `origin` からの相対の float32。origin は呼び手が決める(重ねは描くまとまりの外接箱の中心を 1 m に丸めた点)。

#### 18.5.5. 重ね(`bim-layer.ts`)と残差

- 種類 × 確認の状態の 20 のまとまりごとに 1 つの `Mesh` と 1 つの `LineSegments` を持ち、選んだ部材は別の `Mesh` と太い縁(three の `LineSegments2`)で描く。まとまりは中の部材が変わったときだけ作り直す。却下のまとまりは表示の入切が入のときだけ作る。
- 材質: `transparent` 真・`depthWrite` 偽・`depthTest` 真。候補の縁は `LineDashedMaterial`。描く順は §14.6.2 の透過のモデルと同じ列で、`renderOrder` は透過のモデルと同じ値。不透明度と色は機能設計 §17.9.5。
- 範囲の枠: 範囲を選んでいる間、破線の 12 本の稜線を `depthTest` 偽で描く。
- 部材の形は `CloudView` の点の上限と保持の数えに入れない。サイトを閉じると層を捨て、GPU の資源を返す。
- 残差: `bim-residual.ts` の `residualPaint(member, nodes)` が、`CloudView.drawnNodeEntries()` のうち帯の外接箱と交わるノードの点について、部材の面からの符号付きの距離(面の外向きの法線の側が正)を求め、帯(面からの距離の絶対値が 5 cm 以下で、面に沿った外形の中。壁の開口の矩形の中は外形から除く)の点の番号と色をノードごとに返す。色は −2 cm 以下を青、0 を白、+2 cm 以上を赤とする線形の補い。`CloudView.setPaint` の受け手は、ラベルの色の後に残差の色を重ねる(帯の点だけ置き換える)。選択・パラメータ・色分けの入切・ノードの載せ替えで塗り直す。
- 符号付きの距離の面: 壁は 2 つの面(基準線 ± 厚み/2)のうち近いほう、床は上面、天井は下面、角柱は 4 つの側面のうち近いほう、丸柱と配管は円柱の面。

#### 18.5.6. 選択・ギズモ・視点

- 拾う口: `bimPickable(layer)` は `Pickable`(§13.5)を満たし、表示中の部材の三角形と光線の最も手前の交点を返す(外接球で絞ってから三角形を総当たりで見る)。奥行きは `meshPickable` と同じ尺度。
- 選択: `Model3dController` の選択の問い合わせを `pickNearest([meshPickable, bimPickable])` にし、当たった側を選ぶ。選択はモデルと部材で 1 つとし、片方を選ぶと他方の選択を外す(ギズモが 1 つのため)。点群には当てない。何も無い所で両方を外す。
- 視点: 一覧から選んだときは `fitSphereView` に `memberBox` の外接球を渡す。3D 表示で選んだときは動かさない。
- ギズモ: `gizmo.ts` を回転の中心(`bim-geometry.ts` の `pivotOf`: 壁は基準線の中点、床と天井は輪郭の重心、柱は位置、配管は折れ線の外接箱の中心)に置いた代理の `Object3D` に付ける。回転のモードは z 軸だけを出し、移動は 3 軸。開口は代理を壁の向きに回し、u と z の 2 軸だけを出し、ドラッグのたびに壁の面の内へ切り詰める。
- ドラッグの間は `bim-geometry.ts` の `translateMember`・`rotateMember` で仮の `params` を作って選んだ部材だけを描き直し、離した時点で `move` の変更を 1 回送る。持ち手の調停(ハンドルを掴む間は視点を動かさない)は §14.7 の `gizmo` の状態のまま使う。

#### 18.5.7. 一覧と詳細

- 一覧: `bim-list.ts` の `visibleMembers(members, filter, sort)` が絞り込みと並びを、`summaryOf(member)` が主な寸法を返す。小札の種類と確認の状態は 3D の重ねの入切に同じ値を渡し、確度の下限は一覧だけに当てる。
- 1,000 行を超える一覧は仮想スクロール(Angular CDK の `cdk-virtual-scroll-viewport`)で描く。
- 詳細の欄: `bim-fields.ts` の `fieldsOf(member)` が欄の列(値・単位・桁・当てはめた時の値)を、`paramsFromFields(member, edits)` が新しい `params` か受け付けない理由を返す。理由は `checkParams` のコードで、文言は辞書にある。
- 証拠のパノラマ: 行を押すと、パノラマの表示の口があればそれで開いて部材の中心へ向け、無ければ `SiteViewController` の視点をパノラマの位置へ置いて部材の中心へ向ける。パノラマの位置は `ai:panoramas` の写しから引き、一覧に無いものは行を押せない。
