<!-- detailed-design.md の分割パーツ(20. 部材の残りの点群のオブジェクト化のうち 20〜20.6。構成・データ・口・main・renderer・処理の流れ)。§20.7〜§20.13(推論の部品の側・合成の部屋と数え方・定数・構造の理由・単体試験・対応関係・既知の制約)は bim-residual-infer.md。目次: ../detailed-design.md -->

## 20. 部材の残りの点群のオブジェクト化

上位は機能設計 §19([`functional-design/bim-residual.md`](../functional-design/bim-residual.md)・[`bim-residual-run.md`](../functional-design/bim-residual-run.md))で、方式の選択と理由・値・画面・状態・失敗の振る舞いはそちらが正。本章は部材の当てはめの詳細設計 §18([bim.md](bim.md)・[bim-infer.md](bim-infer.md))の上に乗り、ファイル・型・口・モジュールの名前と形を受け継ぐ。ここに書かないことは §18 に従う。単体試験は `test-unit/bim-residual*.yml`(UT-2600〜2799・UT-W1400〜W1499)の `design_ref` が本章の § を指す。

本パーツは構成・データ・口・main・renderer・処理の流れ(§20.1〜§20.6)を、[bim-residual-infer.md](bim-residual-infer.md) は推論の部品の Python の側・合成の部屋と数え方・定数・構造の理由・単体試験の分け方・対応関係・既知の制約(§20.7〜§20.13)を持つ。

§18 の参照の表に次を加える。置き場の扱いは §18 と同じ。

| 参照する名前 | 置き場(ブランチ) | 使い方 |
|---|---|---|
| メッシュ化の段の関数の入口 `sv_inference/mesh/stages.py`(`estimate_normals`・`orient_normals`・`poisson`・`trim_density`・`remove_membranes`・`clip_to_box`・`colorize`・`distance_marks`。詳細設計 §17.7.1) | `site-vantage` | 塊ごとの面張り(§20.7.7) |
| 入力を分けて送るジョブ `input_job.py` と子の起動 `mesh/child.py`(§17.7.2・§17.7.3)、main の `sendMeshInput`・`receiveMeshResult`(§17.4.3) | `site-vantage` | 点を送ってオブジェクト化を要求の子で行い、結果を塊で受ける(§20.3.4・§20.7.2) |
| 点群の奥行きの格子 `DepthGridBuilder`・`DEPTH_NEAR_M`(`renderer/mesh/mesh-depth.ts`。§17.5.3)と画素の式(`shared/mesh-grid.ts`・`mesh/grid.py`。§17.7.5) | `site-vantage` | Python の対を持つ(§20.7.6) |
| ローダ `model-loader.ts`(詳細設計 §14.5.1)、拾う口 `pick.ts`(§14.6.3)、描く順(§14.6.2)、光源の組(§14.6.1)、準備・回収 `local-staging.ts` の `recover`(§14.3.5) | `site-vantage` | メッシュの読み込みと重ね(§20.5.3)、記録に属するファイル(§20.4.4) |

### 20.1. ファイル構成

#### 20.1.1. main `src/main/bim/`

| ファイル | 責務(持たないもの) |
|---|---|
| `bim-objects.ts` | オブジェクト化・つなぐ・分けるの要求の組み立て(固めた部材・ラベルの番号の表・パノラマの位置・条件を原点からの相対で)と、結果の形の確かめ・ID の振り・原点の足し戻し(§20.4.1・§20.4.2)。純関数。通信と保存を持たない |
| `bim-object-merge.ts` | 実行の結果を記録へ当てる `mergeObjects`(機能設計 §19.9.3 の 4 段)と、つなぐ・分けるの結果を当てる `applyJoin`・`applySplit`(§20.4.3)。純関数 |
| `bim-object-files.ts` | ファイル名の決定、GLB と印のファイルの形の確かめ `inspectGlb`・`parseMarks` の呼び出し、準備への書き込み、読み込みと照合(§20.4.4)。保存先の口だけに依る |

`bim-service.ts`・`bim-judge.ts`・`bim-repository.ts`・`bim-export.ts` は §20.1.5 のとおり広げる。

#### 20.1.2. shared・preload

| ファイル | 責務(持たないもの) |
|---|---|
| `shared/bim-object-api.ts` | オブジェクトの型・検証(`parseBimRecord` が呼ぶ)、変更の当て方 `applyObjectChange`(§20.2.2)、表示の名前 `objectDisplayName`、名前の受け付け、条件の既定と受け付ける値 `BIM_OBJECTS_DEFAULTS`・`checkObjectConditions`、定数 `BIM_OBJECTS_CONSTANTS`、ファイル名の規則、印のファイルの読み `parseMarks`、記録のオブジェクトのファイル名の列 `objectFilesOf`(§20.2.3)。`bim-api.ts` が読み込みの時点でこのファイルの値を使うので、`bim-api.ts` からは型だけを import する |
| `shared/bim-object-geometry.ts` | 外接箱(鉛直の軸の周りに回した直方体)の体積の重なり `boxOverlapVolume`、範囲の中の判定 `objectInRange`、つなぐ・分けるの読み取りの箱 `objectReadBox`、つなぐの大きさの判定に使う合わせた外接箱の最も長い辺 `joinedLongestEdge`(§20.4.1・§20.4.3・§20.5.2) |
| `preload/preload.ts` | `bim:objectify` と、広げた口の引数 |

#### 20.1.3. renderer

| ファイル | 責務(持たないもの) |
|---|---|
| `bim/bim-object-mesh.ts` | ローダの結果から頂点・色・面の配列を取り出し、サイトの軸と層の原点へ移す。確認の状態ごとのまとめ、印の面の選び(§20.5.3)。three の `Mesh` を作らない |
| `bim/bim-split-plane.ts` | 分ける平面の既定・向きの選び・外接箱の中への切り詰め・外接箱で切った矩形・両側の頂点の数(§20.5.5)。純関数 |
| `bim/bim-object-progress.ts` | 段の重み 3 : 1 : 1 : 5 で全体の進み具合を求める純関数(機能設計 §19.11.1) |
| `view/bim/bim-object-layer.ts` | three のオブジェクト。状態ごとのメッシュ・選んだオブジェクト・外接箱の線・印の面(§20.5.3) |
| `view/bim/bim-split-view.ts` | 分ける平面の矩形とギズモの代理の配線(§20.5.5) |
| `app/bim/bim-objectify-section.ts`・`bim-object-detail.ts`・`bim-split-bar.ts` | 「オブジェクト化」の区画・オブジェクトの詳細・分ける平面の操作の帯。辞書の名前空間は `bim` |

#### 20.1.4. 推論の部品 `site-vantage/inference/`

`src/sv_inference/bim/` にオブジェクト化のモジュールを、`tests/` に箱を足した合成の部屋と数え方を置く。モジュールの責務は §20.7.1。

#### 20.1.5. 既存のファイルの変更

| ファイル | 関数・型 | 変更 |
|---|---|---|
| `main/bim/bim-service.ts` | `BimService` | 実行の種類 `fit`・`objects`・`join`・`split` を持ち、`bim:objectify` を受ける(§20.4.1)。結果を受けた時点でオブジェクトの ID を振る(§20.4.2) |
| `main/bim/bim-judge.ts` | | オブジェクト化の可否と理由(§20.3.2) |
| `main/bim/bim-merge.ts`・`shared/bim-match.ts` | `mergeRun`・`inRange`・`sameMember` | 部材の当てはめの保存はオブジェクトを範囲の候補として除かず、同じ部材の判定にも入れない |
| `main/bim/bim-repository.ts` | `update`・`loadedOf` | `update` に操作 ID の引数を足して `putSiteDoc` へ渡し、`outcomeUnknown` は `queryOperation` で確かめる(§20.4.4)。準備への書き込み・ファイルの読み込みと照合・準備の取りやめを `bim-object-files.ts` に任せる口を持つ。`loadedOf` に `files` と `unreadable` を足す |
| `main/bim/bim-export.ts` | | 確定した読めるオブジェクトを出す。`storeyOf` は外接箱の下端で当てる(§20.4.5) |
| `shared/bim-api.ts` | 口の引数・DTO・理由のコード・`parseBimRecord`・`applyChange`・実行の記録・`bimRecordFiles` | §20.2・§20.3。`members` の要素を部材とオブジェクトの判別の共用体 `BimRecordMember` にし、`kind` が `object` のものは `applyObjectChange` へ回す。`bimRecordFiles` は `parseBimRecord` と `objectFilesOf` で作る |
| `shared/result.ts` | `ResultError`・`err` | 失敗に統計 `stats` を添えられるようにする(`noClusters`。§20.3.2) |
| `main/model3d/storage-provider.ts`・`local-storage.ts`・`local-staging.ts`・`memory-storage.ts`・`storage-registry.ts`・`faulty-storage.ts`、`shared/model3d-api.ts` | `SITE_DOCS`・`Area`・`FileRef`・`FileRole`・`putSiteDoc`・`recover` | 記録に属するファイル(§18.2.3) |
| `main/ai/provider/*`・`main/ai/inference-process.ts`・`inference-client.ts`・`main/ai/ai-service.ts`・`main/ai/ai-judge.ts` | `REQUEST_KINDS`・`InputKind`・`InputOpenRequest`・`JobResult`・`JobEvent`・`MeshInputKind`・`AiStatus.bim`・調べの結果 | §20.3.3・§20.3.4(入力のジョブの種類 `bimObjects`)。調べの結果に `bimObjects`(§20.7.11) |
| `main/mesh/mesh-input.ts` | `sendMeshInput`・`InputPayload` | 種類 `bimObjects` と見出し `BimObjectsHeader` を受ける |
| `main/bim/bim-input.ts` | | 形 2 の点のファイルと、対象の GLB を足した塊の表(§20.3.4) |
| 推論の部品の `server.py`・`protocol.py`・`input_job.py`・`mesh/child.py`・`__main__.py` | `JOB_ROUTES`・`BODY_LIMITS`・`parse_result_path`・`PARSERS`・`MODES`・`Mode` | 入力の口の接頭辞 `bim-objects`(`bimObjects`)と子の `--mode bim-objects`(§20.3.4・§20.7.2) |
| `main/settings-store.ts`・`shared/bridge-api.ts` | `AppSettings`・`parseSettingsPatch` | `bim` の `objects`(§20.2.4) |
| `main/test-hooks.ts`・`shared/test-probe.ts`・`main/main.ts` | `bimRun()`・`bimLayer()` | 実行の種類、面張りの済んだ塊と総数、描いているオブジェクトの数と三角形の数。`bimLayer()` はメインの口が renderer の口(`RENDERER_BIM_LAYER_EXPRESSION`)を `meshLayer()` と同じ形で `executeJavaScript` で読み、`parseBimLayerProbe` で確かめる(配線していなければ null) |
| `renderer/bim/bim-run.ts` | `BimRun` | 実行の種類で準備の引数と最後の口(`bim:fit` か `bim:objectify`)を分け、形 2 で読む(§20.5.2) |
| `renderer/bim/bim-pack.ts`・`bim-protocol.ts` | `BimPacker`・`BimWorkerBegin`・`BimWorkerNode` | 形 2 の詰め(§20.3.4)。`begin` の `format` は 1 か 2、ノードの `colors` は元の RGB か null、形 2 のラベルの番号は 1〜255 |
| `renderer/volume/full-res-reader.ts` | `FullResOptions`・`FullResNode` | `colors` の指定で表示の写しを使わずに元の RGB を復号して添える(§20.5.2) |
| `renderer/bim/bim-pick.ts` | `bimPickable` | オブジェクトのメッシュの三角形を加える(§20.5.4) |
| `renderer/bim/bim-list.ts` | `visibleMembers`・`summaryOf` | 種類 `object`、外接箱の 3 辺の主な寸法 |
| `renderer/view/bim/bim-controller.ts`・`renderer/app/viewport.ts` | | オブジェクトの層・分ける平面の配線 |
| `renderer/services/bim.service.ts`・`settings.service.ts` | | §20.5.1。設定の `bim.objects` を項目ごとに当てる |
| `renderer/app/bim/bim-section.ts`・`bim-member-list.ts`・`settings-panel.ts`・`i18n/{ja,en}.json` | | 区画・一覧の「つなぐ」・設定の「オブジェクト化」の見出し・文言 |
| `vitest.config.ts` | | 数えない対象(§20.11) |

### 20.2. データ

#### 20.2.1. オブジェクト(`shared/bim-object-api.ts`)

`members` の要素のうち `kind` が `object` のもの。§18.2.1 の `id`・`seq`・`state`・`external`・`runId`・`changedAt` はそのまま持ち、`params`・`fitted`・`defaultThickness` を持たない。長さは m、角はラジアン。

| 項目 | 形と不変条件 |
|---|---|
| `seq` | `nextSeq.object` から振る |
| `name` | 1〜100 字(コードポイントで数える。前後の空白を除いた後)の文字列か null。空白だけの入力は null にする |
| `nameCandidate` | `{labelId, name, ratio}` か null。`name` はラベルの名前の写し(ラベルを後で消しても残る) |
| `box` | `center`(サイト座標、倍精度)・`size`(3 辺、各 > 0。x・y は回した軸の長さ、z は高さ)・`yaw`(0 以上 π/2 未満) |
| `mesh`・`marks` | 記録に属するファイルの参照 `{file, size, sha256}`(§20.2.3) |
| `touching` | 接している部材の ID の列(重ならない。100 件まで)。消えた部材の ID も残す |
| `points` | 塊の点の数(全解像度) |
| `meshing` | `depth`(整数)・`voxel`(m)・`simplified`(真偽) |
| `evidence` | `confidence`(0〜1)・`repPoints`・`labelRatio`(0〜1 か null)・`filledRatio`(0〜1)・`filled`(`{memberId, face, points}` の列)・`membrane`(`{panoramas, removed}` か null。null は判定しなかった) |
| `changedBy` | §18.2.1 の値に `objectify`・`rename`・`join`・`split` を足す |

- `nextSeq` に `object` を足す。`object` を持たない記録(オブジェクト化の前に書いた記録)は `parseBimRecord` が `object: 1` として読む(`corrupt` にしない)。部材の 10,000 件と 16 MiB は部材とオブジェクトを合わせた `members` で数える(ファイルは数えない)。
- 表示の名前 `objectDisplayName(object, objectWord)` は `name` → `nameCandidate.name` → `objectWord + ' ' + seq` の順。`objectWord` は呼び手が言語ごとに渡し、記録に持たない。

#### 20.2.2. 確認の状態と変更

`applyObjectChange(object, change, now)` は §18.2.2 の `applyChange` と同じ形の純関数で、オブジェクトに次を当てる。`applyChange` は `kind` が `object` ならこれへ回す。

| 変更 | 受ける状態 | 結果 |
|---|---|---|
| `approve` | `candidate` | `approved` |
| `reject` | `candidate`・`edited` | `rejected` |
| `revert` | `approved`・`rejected`・`edited` | `candidate`。`edited` からは `name` ← null(形とファイルは変えない) |
| `rename`(新しい `name`) | 全部 | `edited`。名前の規則を通らなければ拒否 |
| `edit`・`move` | — | 拒否(オブジェクトはパラメータを持たない) |

- つなぐ・分けるは変更として送らず、実行の結果として `applyJoin`・`applySplit` が当てる(§20.4.3)。

#### 20.2.3. 記録に属するファイル

オブジェクトごとに 2 つのファイルを部材の記録のファイルの置き場(§18.2.3)に置く。推論の部品が作り、main が名前を付けて準備へ書く。

- 名前: `<オブジェクトの ID>-<中身の SHA-256 の先頭 16 桁>.glb` と、同じ形で拡張子が `.svm` の印のファイル。中身が同じなら同じ名前で、名前が同じなら中身が同じ(上書きが起きない)。規則は `bimRecordFiles` と保存先の名前の規則(§14.3.4 の 2)の両方を通る形に限る。
- `bimRecordFiles(bytes)`: 記録を `parseBimRecord` で読み、すべてのオブジェクトの `mesh` と `marks` の `file` を返す。読めない記録には null。

GLB の形(推論の部品が書き、`inspectGlb` が確かめる):

| 項目 | 約束 |
|---|---|
| 構成 | シーン 1・ノード 1・メッシュ 1・プリミティブ 1(三角形)。テクスチャを持たない。材質は頂点の色を使う 1 つ |
| 属性 | `POSITION`(float32 の 3 成分)・`COLOR_0`(8 ビットの正規化の 3 か 4 成分)・添字(16 か 32 ビット) |
| 座標 | 外接箱の中心からの相対で、サイトの (x, y, z) を glTF の (x, z, −y) に置く。角で回さない |
| 面 | 添字の 3 つ組の順が面の順。面は 1〜3,000、頂点は面の 3 倍まで |

印のファイル(`.svm`、little-endian):

| 位置 | 中身 |
|---|---|
| 0 | `SVMK`(4 バイト) |
| 4 | 形式の版(uint32、今は 1) |
| 8 | 面の数 n(uint32。GLB の面の数と同じ) |
| 12 | 面ごとの印(uint8 × n。ビット 0 点群から離れた面・1 補完で足した面・2 塞いだ疑いが残る面。他のビットは 0) |
| 12 + n | 4 バイトの境までの 0 の詰め |
| その後 | 面ごとの点群からの距離(float32 × n、m、有限で 0 以上) |

- `parseMarks` は長さ・版・面の数・ビットと距離の値を確かめ、外れたら読めないとする。renderer と main が同じものを使う。

#### 20.2.4. 実行の記録と設定

- 実行の記録(§18.2.3)に `kind`(`fit`・`objects`・`join`・`split`)を足す。`objects` は機能設計 §19.9.1 の項目を持ち、`labels` は `{id, name}`、`members` は使った部材の数、`conditions` は条件と定数の写し、`counts` は新しい候補・置き換えた候補・同じ物で作らなかった数。`join`・`split` は対象の ID の列(分けるは平面も)と統計を持つ。
- 設定: `settings.json` の `bim` に `objects`(機能設計 §19.12 の 10 項目。長さは m、割合は 0〜1)を足す。`checkObjectConditions` が範囲・刻み(値 ÷ 刻みが整数から 1e-9 以内)・接触の距離が 2 つの閾値の大きいほうより大きいこと、を確かめる。`parseSettingsPatch` は今の値に当てた後の組で確かめ、外れたら `invalidArgument`。読んだ値が外れたら項目ごとに既定へ戻し、組の規則が外れたら `objects` を全部既定にする。

### 20.3. I/F

#### 20.3.1. IPC

§18.3.1 の表を次のように広げる。送り手の検査・`Result`・取り回し番号の扱いは §18.3.1 と同じ。

| チャネル | 広げる引数の検証 | 広げる成功の値 |
|---|---|---|
| `bim:prepare` | `kind` で分ける。`fit` は §18.3.1。`objects` は `range`・`estimate`(ラベルを受けない)。`join` は `ids`(2〜20、UUID、重ならない、チェックした順)・`box`・`estimate`。`split` は `id`・`plane`(`{point, normal}`。有限、法線の長さ 1e-6 以上)・`box`・`estimate`。`box` は §10.2.1 の形 | `objects`・`join`・`split` は `labels`(`{no, labelId, name}` の列。`no` は 1〜255)を足す |
| `bim:points` | `bytes` の長さが `count` × 13 か `count` × 16。どちらかは main が実行の種類で決め、合わなければ `badRange`(§18.4.1)。形 2 は作業の置き場の `points.f32`・`colors.u8`・`labels.u8` へ分けて足す | |
| `bim:objectify` | `runId`、`requestId`(UUID)。形は `bim:fit` と同じで同じ検証を通す | `{stats}` |
| `bim:commit` | | `objects` は `{version, added, replaced, skipped}`、`join`・`split` は `{version, changed}`(変えた・足した ID) |
| `bim:load` | `known`(renderer が持つファイル名の列、20,000 件まで) | `ok` に `files`(ファイル名 → バイト列。`known` に無く、照合を通ったものだけ)と `unreadable`(オブジェクトの ID → `fileMissing`・`fileMismatch`・`meshInvalid`)を足す |
| `bim:update` | 変更 `{id, op: 'rename', name, basis}`(`name` は文字列か null) | |
| `bim:export` | `kindNames` に `object`(1〜32 字)を足す | `skipped`(形を読めずに出さなかったオブジェクトの数)を足す |
| `bim:progress`(M→R) | | `stage` に `remove`・`cluster`・`mesh` を足し、`mesh` では `done`・`total`(塊) |

- 見積もりの下限(1 万)は `objects` にだけ当て、`join`・`split` は上限だけを見る。
- `bim:objectify` は実行の種類が `objects`・`join`・`split` で `reading` のとき、送った点が `objects` は 1 万以上、`join`・`split` は 1 以上のときだけ受ける。下限に満たなければ投入せずに `tooFewPoints`(§18.3.2 のコード)で終える(`bim:fit` と同じ扱い。§18.4.1)。
- メッシュのバイト列は main → renderer の向きだけに流れる。renderer から main へファイルの中身を送る口は無い。

#### 20.3.2. 理由のコード

§18.3.2 の表に次を足す。文言は辞書の `bim` にだけ置く。

| 区分 | コード |
|---|---|
| 可否 | `objectsUnsupported`(導入した版が `bimObjects` を持たない) |
| 準備の拒否 | `noMembers`(`objects` の範囲に使う部材が無い。`join`・`split` は部材が無くても拒まない)・`objectMissing`(対象が記録に無い・却下)・`objectUnreadable`(対象の形を読めない)・`joinTooLarge`(外接箱を合わせた最も長い辺が 20 m を超える)。`box` が `objectReadBox` と合わなければ `rangeMismatch` |
| 実行の失敗 | `tooFewPoints`(§18.3.2 と同じコード。送った点が `bim:objectify` の下限に満たない)・`noClusters`(塊が 1 つもできない。統計を `ResultError` の `stats` に添える)・`splitTooSmall`(分けた片側が捨てる塊の点の数に満たない) |
| 保存の失敗 | `objectMissing`(つなぐ・分けるの当ての時点で対象が消えた・却下) |

- `bim-judge.ts`: 部材の当てはめが使えて、`requestKinds` に `bimObjects` が無ければオブジェクト化だけ `objectsUnsupported`。`AiStatus.bim` に `objects: {available, reasons}` を足す。部材の当てはめが使えないときは `objects` も同じ理由で使えない。
- `bim:objectify` の投入の前の `checkInputOpen` が `requestKind` を返したら `objectsUnsupported`、他は `tooManyPoints` にする。

#### 20.3.3. 推論の口に足すもの

| 足すもの | 中身 |
|---|---|
| `REQUEST_KINDS` | `bimObjects`。`laneOf` は `cpu`。`InputKind` に入れ、`openInput` → `sendInputPart` → `closeInput` で送り、結果を `resultPart` で受ける(§18.3.3 の `bimFit` と同じ) |
| 見出しの `bimObjects` | `{version, origin, mode, range?, targets?, plane?, members, labels, conditions, panoramas, threads, points: {count, format: 2}, blobs}`。`mode` は `run`・`join`・`split`。`range` は `run` だけ(§18.3.3 の形)。`targets` は `join`・`split` の `{id, box, blob}`(`blob` は対象の GLB の塊の名前 `glb-<n>`)、`plane` は `split` だけ。`members` は固めた部材の `{id, kind, params, defaultThickness}`、`labels` は `{no, name}`、`panoramas` は `{position}`。座標はすべて `origin` からの相対。`threads` は 1(§20.7.2 の決まった結果のため) |
| 結果の `bimObjects` | 枠の形の見出し `{status: 'ok' \| 'tooFewPoints' \| 'splitTooSmall', objects, stats, libs}` と塊。`objects` の要素は §20.2.1 の `box`(中心は相対)・`touching`・`points`・`meshing`・`evidence`、名前の候補 `{no, ratio}` か null、`role`(分けるだけ。`keep`・`new`)、GLB と印のファイルの塊の番号。塊はファイルのバイト列。`id`・`seq`・`state`・ファイル名を持たない |
| `payload` の `ifcExport`・`glbExport` | `objects` を足す。`{id, name, state, confidence, points, touching, labelName, external, box, storeyKey, glb}`(`glb` は Base64。`glbExport` は `id`・`name`・`box`・`glb`) |
| `JobEvent` | `stage` の値に `remove`・`cluster`・`mesh` を足す。`mesh` の段は `detail` を塊の総数、`ratio` を済んだ塊の数 ÷ 総数とし、main は済んだ数を round(`ratio` × `detail`) で戻す |

- 見出しの細部: `range` は `run` だけに、`plane` は `split` だけに置き、他のモードでは持たない。`targets` の `box` は §20.2.1 の形、`plane` の `normal` は長さ 1e-6 以上(推論の部品が単位にする)。`labels` の `no` は 1〜255 で重ならない。塊の表は `positions`・`colors`・`labels` の後に、`targets` の `blob` の名前を `targets` の順に並べる。
- 結果の `objects` の要素のキー: `{box: {center, size, yaw}, touching, points, meshing: {depth, voxel, simplified}, evidence: {confidence, repPoints, labelRatio, filledRatio, filled, membrane}, nameCandidate: {no, ratio} | null, role, glb, marks}`。`role` は `split` で `keep`・`new`、他は null。`glb`・`marks` はその要素の GLB と印のファイルの枠の塊の番号(0 から)。
- 結果の `stats`: `{points, removed: {wall, floor, ceiling, column, pipe}, remaining, clusters, discarded: {clusters, points}, skipped: {tooLarge, timeout, failed, empty}, overLimit, supplemented: {clusters, points}, noMembrane, objects, durationMs}`(機能設計 §19.11.1 の統計。`clusters` は捨てる前の塊の数、`objects` は作ったオブジェクトの数)。
- `checkInputOpen`: `bimObjects` が能力に無ければ `requestKind`。`points.format` が 2 でない、`run` に `range` が無い、`join` の `targets` が 2〜20 件でない、`split` の `targets` が 1 件でない・`plane` が無い、`members` が 10,000 件を超える、`labels` が 255 件を超える、点の数が 3,000 万を超えるは `bimInput`。書き出しの要求の本文が 64 MiB を超えるときは投入せずに `tooLarge`。
- 塊が 1 つもできないときは `ok` で `objects` を空にして返し、main が `noClusters` にする。
- 段とモデルを使わないこと・`tier` を持たないこと・起動の待ち方・通り道は §18.3.3・§18.3.4 を `bimObjects` にも当てる。
- `mesh` の段の済んだ数と総数を `job-progress` の形(§17.3.4)の `detail` と `ratio` で運ぶのは、メッシュ化と共有する答えの形にキーを足さないためである(`detail` の意味は種類ごとに決まる)。

#### 20.3.4. HTTP の口と点の形 2

| 要求 | 本文 | 応答 | 時間の上限(main) |
|---|---|---|---|
| `POST /v1/bim-objects-open`・`-part`・`-close` | §18.3.4 の `bim-*` と同じ(`kind` は `bimObjects`) | §18.3.4 | 5 秒・60 秒・30 秒 |
| `GET /v1/bim-objects-result/<requestId>/<seq>` | なし | 結果の塊 | 60 秒 |
| `POST /v1/job-progress` | | §18.3.4 の形。`mesh` の段で `detail` を持つ | 5 秒 |

- 形 2 の入力の並び: 塊の表 `blobs` の順に `positions`(float32 × 3 × 点の数)、`colors`(u8 × 3 × 点の数)、`labels`(u8 × 点の数、ラベルの番号。0 = なし)、`join`・`split` は対象ごとの `glb-<n>`(対象の GLB)。u8 の塊と GLB は 4 の倍数へ 0 で詰める。推論の部品は開くときに、塊が隙間なく並び長さが見出しから決まる値と合うこと(GLB は長さが正であること)を確かめ、合わなければ 400。
- 時間の上限 `run` 45 分、`join`・`split` 5 分は main が閉じてから数え、超えれば取り消しを送って `timeout` にする。
- 結果の大きさ: 面 3,000・頂点 9,000 の上限でオブジェクト 1 つのファイルは 0.2 MiB ほどに収まり、200 個でも 64 MiB の内にある。main は結果の `totalBytes` が 64 MiB を超える答えを塊を受けずに `inferenceResponse` にする。

### 20.4. main

#### 20.4.1. 実行(`BimService` の広げ)

状態は §18.4.1 のまま使い、`fitting` を「推論の部品の段の実行中」と読み替え、実行の種類を持つ。錠・取り消し・破棄・`bim:commit` と `bim:discard` の扱いは §18.4.1 と同じ。

- `bim:prepare`(`objects`)の順: 能力(`bimObjects`)→ 錠 → 範囲と原点(`bim-range.ts`)→ 見積もり → ディスク(見積もり × 16 × 3 + 2 GiB。10 GiB を超えれば拒む)→ 記録が `newerFormat` でない → 使う部材を固める(機能設計 §19.4.2。部材の箱が範囲を各辺 0.1 m 広げた箱と交わる候補・承認・人が直した部材。0 件なら `noMembers`)→ ラベルの番号の表(開いているサイトの保存済みのラベルのうち、記録の `datasets` の版が `cloud-version.ts` の今の版とすべて一致するものを一覧の順に 255 件まで。一覧を読めないときはラベルなしとして続ける)→ 条件(設定の `bim` の `objects` と `BIM_OBJECTS_CONSTANTS`)→ `runId` と作業の置き場 `bim-work/<runId>/`(§18.4.1 と同じ)。
- `join`・`split`: 記録から対象を引き、無い・却下は `objectMissing`、ファイルが読めないもの(§20.4.4 の照合)は `objectUnreadable`、合わせた外接箱の最も長い辺(`joinedLongestEdge`)が 20 m を超えれば `joinTooLarge`、`objectReadBox(対象)` と受けた `box` が合わなければ(各値 1e-9)`rangeMismatch` の順に確かめる。部材は受けた箱を各辺 0.1 m 広げた箱で同じ規則で固める。GLB を記録のファイルから読んで持つ。対象の消失と却下は保存の時点に `applyJoin`・`applySplit` が記録から確かめる(§20.4.3)。
- `bim:objectify`: パノラマは §18.4.1 と同じ規則で固め、`bim-input.ts` で形 2 の点のファイルと対象の GLB から塊の表を組み、`sendMeshInput`(種類 `bimObjects`)で送る。時間の上限は `run` 45 分、`join`・`split` 5 分(§20.3.4)。結果は `receiveMeshResult` で受けて §20.4.2 で確かめて持ち、作業の置き場を消して `fitted` にする。

#### 20.4.2. 結果の確かめと ID(`bim-objects.ts`)

- 確かめ: 件数(`run` 200 まで、`join` 1、`split` 2 で `keep` と `new` が 1 つずつ)・数値の有限・`box.size` が正・`yaw` の範囲・`touching` が固めた部材の ID・名前の候補の番号がラベルの表にあること・`inspectGlb` と `parseMarks` を通り面の数が一致すること。外れたら `inferenceResponse`。
- ID: 結果を受けた時点で、`run` の全オブジェクトと `split` の `new` に新しい UUID を振る(`join` と `split` の `keep` は対象の ID)。原点を倍精度で足し戻し、名前の候補の番号をラベルの ID と名前に引き当てる。
- ファイル名: ID と中身から §20.2.3 の名前を作る。結果を持つ間は名前もバイト列も変えない。

#### 20.4.3. 記録との突き合わせ(`bim-object-merge.ts`)

`mergeObjects(record, run, box, objects, now)` は機能設計 §19.9.3 の 4 段を当てた新しい記録と件数を返す。`box` は実行の範囲の箱で、範囲が階でもクロップの箱でもこの箱で判定する。

- 範囲の候補を除く: `objectInRange(object, range)` は `box.center` が範囲の箱の中(境を含む)。`state` が `candidate` のオブジェクトだけを除き、部材には触れない。
- 同じ物: `boxOverlapVolume(a, b)` は、2 つの外接箱を水平に写した回した矩形どうしの共通部分の面積(凸多角形の切り取り)× 高さの重なり。これが小さいほうの体積の 0.5 以上なら同じ物とする。新しいオブジェクトどうしは比べない。
- 採番と実行の記録は §18.4.2 と同じ。`changedBy` は `objectify`。
- `applyJoin(record, ids, object, run, now)`: `run` はつなぐの実行の記録。対象のどれかが無い・却下なら `objectMissing`。最初の ID のオブジェクトの `seq`・`name`・`external` を残し、形・外接箱・接している部材・名前の候補・根拠・ファイルを結果に替え、`runId` を `run` のものに、`edited`・`join` にし、他の対象を除く。`run` を実行の記録の先頭に足す。変えた ID は最初の ID。
- `applySplit(record, id, keep, other, run, now)`: 対象が無い・却下なら `objectMissing`。`keep` を元の ID に当て(`seq`・`name`・`external` を残す)、`other` を結果で振った新しい ID・`nextSeq.object` の通し番号・名前 null・`runId` は `run` のもので足す。両方を `edited`・`split` にし、`run` を実行の記録の先頭に足す。変えた ID は元の ID と新しい ID。

#### 20.4.4. 記録に属するファイルの書き込み・読み込み・回収(`bim-object-files.ts`)

保存先の口の契約は §18.2.3(準備・操作 ID での成立・参照されないファイルの削除・回収)。

- 書き込み: `bim:commit` の初回に保存の操作 ID を 1 つ発番し、結果の全オブジェクトのファイルをその ID の準備へ書く(16 MiB ずつ)。同じ実行の「保存し直す」は同じ操作 ID で、準備を書き直さない。`bim-repository.ts` の `update` は記録を読み → 当て → `putSiteDoc(…, 操作 ID)` を行い、`conflict` なら読み直して当て直す(当て直しで作らなくなったオブジェクトのファイルは参照されずに残り、回収が消す)。`bim:discard` は `abortOperation`。
- 保存先の種別が `outcomeUnknown` のときは `queryOperation` で成立を確かめてから結果に従う(§14.9.1 と同じ)。
- 削除・名前の直し・承認と却下は操作 ID を null で `putSiteDoc` する。消えたオブジェクトのファイルは保存先が成立の後に消す。
- 読み込み(`bim:load`): 記録を読んだ後、`known` に無い参照のファイルを `readFile` で読み(2 つのファイルの名前が両方とも `known` にあるオブジェクトは読み直さない)、大きさと SHA-256 を照合し、GLB を `inspectGlb`、印を `parseMarks` で確かめて面の数を比べる。ファイルが無い・照合が合わない・形が合わないオブジェクトは `unreadable` に入れ、そのファイルは返さない。`readFile` が `notFound` 以外の保存先の種別の失敗(§13.3.3)を返したオブジェクトも `unreadable`(コードは `fileMissing`)に入れ、`bim:load` 全体を失敗にしない。オブジェクトごとに独立に判定し、1 つの失敗で記録全体を読めないとしない。
- `inspectGlb(bytes)`: GLB の見出しと JSON の塊だけを読み、§20.2.3 の構成・属性の型・面と頂点の上限を確かめて面の数を返す。three を使わない。

#### 20.4.5. 書き出し(`bim-export.ts`)

- 出すオブジェクト: `approved`・`edited` で、`bim:load` と同じ照合を通るもの。照合を通らないものは出さず、件数を数える(書き出しの結果の行に出す)。
- 階: `storeyOf` は外接箱の下端(`center.z − size.z / 2`)で当てる。GlobalId はオブジェクトの ID の UUID。名前は `objectDisplayName` に `kindNames.object` を渡したもの。
- 要求の本文の大きさを投入の前に見積もり、64 MiB を超えれば `tooLarge`。

### 20.5. renderer

#### 20.5.1. 状態

§18.5.1 の表に次を加える。

| 状態 | 持ち主 | 備考 |
|---|---|---|
| ファイルのバイト列の写し(名前 → バイト列)と、解いたメッシュ(名前 → 配列) | `bim.service.ts` | 名前は中身で決まるので作り直さない。記録から参照されなくなった名前は読み直しのたびに捨てる。サイトを閉じると捨てる |
| 形を読めないオブジェクトの ID と理由 | `bim.service.ts` | `bim:load` の `unreadable` |
| オブジェクト化の範囲・結果の行・進捗 | `bim.service.ts` | 当てはめの区画と別に持つ |
| 印の入切 | `bim.service.ts` | 選んだオブジェクトに付く。選び直すと全部切に戻す。保存しない |
| 分ける平面 | `bim.service.ts` | `{objectId, orientation, offset, angle}` か null。実行の間は変えられない。実行の外で選び直すと消す |
| つなぐの対象 | `bim.service.ts` | チェックした順の ID の列 |

#### 20.5.2. 実行の段取りと詰め

- 再実行の確かめ: 「残りをオブジェクト化」を押したとき、範囲の確定・却下のオブジェクトの数(`confirmedObjectsInRange`)が 1 以上なら、`bim-objectify-section.ts` の `run` が辞書 `bim.object.replaceBody` の文と件数で 1 回だけ確かめ、了承したら `runObjects` を呼ぶ。`runObjects` は確かめを行わない(部材の当てはめの確かめの口 `confirmReplace` は `run` だけが使う)。
- `BimRun` は実行の種類(`fit`・`objects`・`join`・`split`。`join` は ID の列、`split` は ID と平面を添える)を受ける。種類 `objects` で、範囲・見積もり・読み込み・送りを §18.5.2 のとおり行い、最後に `bim:objectify` → `bim:commit` を呼ぶ。`join`・`split` は `objectReadBox(対象)` をクロップの箱の範囲として同じ経路で読む。部材が 0 の結果の扱い(§18.5.2)は `fit` だけに当てる。
- 復号: 形 2 では、読み取りに `colors` を指定し、点群の元の色の属性(表示の色付けではない RGB)を復号して `node` に添える。
- ラベル: `bim:prepare` の返すラベルの表を `no` の順に並べ、その順に `labels:load` → `label-codec.ts` で点の指しを作り、§18.5.3 の優先の順の列(番号の小さいほうが先)として worker へ渡す。種類の番号の代わりにラベルの番号を詰める。
- worker(`BimPacker`): `begin` に形の番号(1 か 2。他は失敗)を足し、`BimPacker` は形を受けて作る。形 2 では位置・色・ラベルの番号の 3 つの配列を 200 万点で持ち、満ちたら §20.3.4 の並びの 1 つのバイト列にして `chunk` で返す。
- 進捗: 読み取りは送った点 ÷ 見積もり、他は `bim:progress` の `ratio` を `bim-object-progress.ts` で全体の棒へ写す。

#### 20.5.3. 重ねと印(`bim-object-layer.ts`・`bim-object-mesh.ts`)

- 解く: ファイルのバイト列を `model-loader.ts` の GLB の経路(`GLTFLoader.parseAsync`)で読み、`bim-object-mesh.ts` が唯一のメッシュから頂点・色・添字を取り出し、glTF の (x, y, z) をサイトの (x, −z, y) に戻して外接箱の中心を足し、層の原点(描くまとまりの外接箱の中心を 1 m に丸めた点。§18.5.4 と同じ考え方)からの float32 にする。添字の順を変えない(印の面の順と合わせるため)。
- まとまり: 候補・確定(承認と人が直した)・却下の 3 つにそれぞれ 1 つの `Mesh`(頂点の色、陰は §14.6.1 の光源。材質は §14.6.1 の `applyLitOutputEncoding` を `decodeVertexColors` 真で当てる)を持ち、中のオブジェクトが変わったときだけ作り直す。選んだオブジェクトはまとまりから抜いて別の `Mesh` で描く。形を読めないオブジェクトは描かない。
- 材質と順: 確定と選んだものは不透明の列(`depthWrite` 真)。候補(不透明度 0.6)と却下(灰色、0.2)は §18.5.5 の透過の列と同じ設定。値の正は機能設計 §19.8.5。
- 外接箱: 選んだオブジェクトの 12 本の稜線を `LineSegments2`(#1a73e8、2 px)で描く。
- 印: 選んだオブジェクトの入にした種類の面を、`bim-object-mesh.ts` の `markFaces(marks, enabled, indices)` が色ごとの添字の列にする(`indices` はメッシュの添字)。1 つの面に複数の印があるときは機能設計 §16.8.4 の表の下の行の色を採る。印の `Mesh` は選んだオブジェクトの頂点を共有し、`polygonOffset` で手前に出す。
- メッシュの三角形は `CloudView` の点の上限と保持に数えない。サイトを閉じると層を捨てる。

#### 20.5.4. 選ぶ・視点

- `bimPickable` は部材の形に加えて、表示中のオブジェクトの三角形を見る(外接箱の外接球で絞ってから三角形を総当たり)。選択の調停(モデルと部材とオブジェクトで 1 つ)は §18.5.6 のまま。
- 一覧から選んだときの視点は、外接箱の外接球を `fitSphereView` に渡す。詳細の「接している部材」から部材を選ぶときも同じ扱い。

#### 20.5.5. 分ける平面(`bim-split-plane.ts`・`bim-split-view.ts`)

- 平面の持ち方: 外接箱の局所の座標で、向き(`long`・`short`・`horizontal`)・中心からの法線の向きのずれ `offset`・縦の平面の鉛直の軸の周りの回し `angle` の 3 つ。サイト座標の `{point, normal}` は送る時に作る。
- 既定は `long`(外接箱の長い水平の辺に直交)・`offset` 0・`angle` 0。向きを変えると `offset` と `angle` を 0 に戻す。
- 切り詰め: `offset` は平面が外接箱の中心を通る平面から、法線の向きに外接箱の頂点の最も遠いものまでの範囲に収める。`angle` は ±90° に収める。
- 矩形: 平面と外接箱の 12 本の稜線の交点を、平面の上の角で並べた凸多角形とする。
- 両側の頂点の数: 選んだオブジェクトの頂点を法線との内積の符号で数える(0 は表とする)。片側が 0 なら「ここで分ける」を押せない。
- ギズモ: §14.7 のギズモを代理の `Object3D` に付け、移動は法線の 1 軸、回転は縦の平面だけ z 軸を出す。ドラッグのたびに切り詰め、離したら両側の数を求め直す。調停は §18.5.6 のギズモと同じ。

#### 20.5.6. 一覧と詳細

- 一覧: `summaryOf` はオブジェクトに外接箱の水平の長い辺・短い辺・高さを返す。「つなぐ」はチェックしたものがオブジェクトだけで 2〜20 個、却下と形を読めないものを含まないときだけ押せる。
- 詳細: 名前の欄の確定の時機と受け付けない値の扱いは §18.5.7 の欄と同じで、受け付けの判定は `shared/bim-object-api.ts` の名前の規則を使う。外接箱の欄は `box` を m(小数 3 桁)・度(小数 1 桁)で出す。
- 形を読めないオブジェクトは一覧に理由を添えて出し、詳細の「分ける」と印の行を出さない。

### 20.6. 処理フロー

オブジェクト化の実行(読み取りから保存まで。点の読み取りの繰り返しは §18.6 と同じ):

```mermaid
sequenceDiagram
    participant S as bim.service
    participant B as BimRun
    participant M as BimService
    participant F as bim-object-files
    participant R as bim-repository
    participant P as LocalProvider
    S->>B: start(objects、範囲)
    B->>M: bim:prepare(objects、範囲、見積もり)
    M->>M: 可否・錠・範囲・空き・使う部材・ラベルの表・条件
    M-->>B: runId、origin、labels
    B->>B: ラベルを読み、ノードを読んで形 2 で詰めて送る(§18.6)
    B->>M: bim:objectify
    M->>P: submit(bimObjects、run)
    P-->>M: JobEvent(remove・cluster・mesh n / N)
    M-->>B: bim:progress
    P-->>M: 結果(枠の形)
    M->>M: 確かめ、ID を振る、原点を足し戻す
    M-->>B: stats
    B->>M: bim:commit
    M->>F: 操作 ID の準備へ GLB と印を書く
    M->>R: update(mergeObjects、操作 ID)
    R->>R: putSiteDoc(移し → 条件付きの書き込み → 参照されないファイルを消す)
    R-->>M: 版
    M-->>B: 件数、版
    B->>S: 記録を読み直す(bim:load、known)
```

つなぐ・分ける:

```mermaid
sequenceDiagram
    participant S as bim.service
    participant B as BimRun
    participant M as BimService
    participant P as LocalProvider
    S->>S: objectReadBox(対象)、見積もり
    S->>B: start(join か split)
    B->>M: bim:prepare(ids か id と plane、box、見積もり)
    M->>M: 対象の確かめ、box の照合、部材を固める、GLB を読む
    M-->>B: runId、origin、labels
    B->>M: bim:points(形 2)
    B->>M: bim:objectify
    M->>P: submit(bimObjects、join か split、targets)
    P-->>M: 結果
    B->>M: bim:commit
    M->>M: applyJoin か applySplit(対象の消失・却下は objectMissing)
    M-->>B: 変えた ID、版
```

取り消し・失敗の止め方は §18.4.1・§18.5.2 と同じで、段の正は機能設計 §19.11 とする。
