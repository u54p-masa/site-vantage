<!-- detailed-design.md のパーツ(§67 CAD 変換の部品)。節番号(§)は通し番号。目次: ../detailed-design.md -->

## 67. CAD 変換の部品(STEP・IGES・BREP のネイティブ変換)

機能設計は functional-design.md §67(functional-design/cad-convert.md)、要件は REQ-1035〜REQ-1040。STEP・IGES・BREP の表示用のメッシュを、利用者が明示的に導入した「CAD 変換の部品」(Python 3.12 + cadquery-ocp + 変換スクリプト `sv_cad`)で main の子プロセスとして作り、wasm(§14.5.2)と同じ形 `OcctReadResult` に組み直して返す。導入していない・失敗したときは今までの wasm の worker で変換する。環境の作り方は §66(Python の環境の共通の作り方)を使い、推論の部品(§15.5)とは導入先・記録・ジョブ・IPC のどれも共有しない。単体試験は UT-7120〜UT-7199(このうち UT-7167〜UT-7171 が Python 側の `sv_cad` の pytest、他は Node 側)と WhiteBox(分岐)の UT-W3025〜UT-W3035 の `design_ref` が本章の § を指す。

### 67.1. ファイル構成

#### 67.1.1. main `src/main/cad/`

| ファイル | 中身 |
|---|---|
| `cad-paths.ts` | 導入先 `platformCadRoot`(`LOCALAPPDATA` があれば `<LOCALAPPDATA>\SiteVantage\cad`、Windows はなければ `<home>\AppData\Local\SiteVantage\cad`、他は `XDG_DATA_HOME`(絶対パスのときだけ)か `~/.local/share` の下の `SiteVantage/cad`)。`cadRoot` は差し込み口が有効で `SITE_VANTAGE_TEST_CAD_ROOT` があればその値。`cadPaths(root)` が §67.2.1 の木の各パスを返す。版の形の検査は `inference-paths.ts` の `isInferenceVersion` と同じ規則。同梱の置き場 `bundledCadDir`(組み立てたアプリは `process.resourcesPath` の `cad/`、開発のときは `packages/app/cad/`)と、その `pyproject.toml` の `version` を読む `readBundledCadVersion` |
| `cad-check.ts` | 導入の前の点検。OS(`win32`・`linux` の x64 だけ)・ディスクの空き(導入先のあるドライブに `CAD_LIMITS.diskBytes`)・uv(§66 の `checkUv`。外れは理由 `noUv`)。結果は項目ごとの `{item, ok, reason?}` の列 |
| `cad-install-job.ts` | 導入・更新・取り除きのジョブ(§67.4)。`job.json` の書き足しと未完の片付け、子プロセスの実行と中止。環境は §66 の `createVenv` で作る |
| `cad-record.ts` | `install.json` の読み書き(§67.2.2)。書き換えは `json-file.ts` の一時ファイルと rename の 1 回 |
| `cad-convert-run.ts` | 変換 1 本の実行(§67.5)。作業フォルダの用意 → 子プロセス → GLB の読み → 片付け。待ち行列で 1 本ずつ流す |
| `glb-to-occt.ts` | GLB のバイト列を `OcctReadResult` に組み直す純関数 `glbToOcct`(§67.5.2)。three も Electron も知らない |
| `cad-service.ts` | 状態 `CadStatus` の持ち主。ジョブと変換の排他、`cad:changed` の送出、使用量の測り、アプリの終了のときの子の停止 `shutdown`(§67.4.1) |
| `cad-ipc.ts` | `cad:*` の受け口の登録(`ipc.ts` の `createRegistrar` を使う。`ai-ipc.ts` と同じ形) |

- `main.ts` は起動の後に `CadService` を作って未完の片付けを流し、`registerCadIpc` を呼ぶ。`before-quit` では `cad.shutdown()` を他の部品の停止と同じ `Promise.all` で待つ。`AiService` とは互いに参照しない。
- 子プロセスは `cad-install-job.ts` の `runCadChild` で流し、導入のジョブと変換の実行(`cad-convert-run.ts`)が共有する。標準出力を行に切る処理は `ai/install-job.ts` の `LineReader` が export されていないので `runCadChild` が同じ処理を持ち、`parseChildLine`(1 行 `CHILD_LINE_MAX` = 4 KiB までの JSON の `progress`・`result`・`error`)・`PROXY_ENV_NAMES`・`SpawnLike` は `ai/install-job.ts` から import する。他の行と標準エラーは捨てる。

#### 67.1.2. shared・preload

| ファイル | 中身 |
|---|---|
| `shared/occt-result.ts`(新) | `OcctFormat`・`OcctMeshResult`・`OcctNodeResult`・`OcctReadResult` の型。`occt.worker.ts` から移し、`occt.worker.ts` は同じ名前で再び export する(既存の import を変えない) |
| `shared/cad-api.ts`(新) | `CAD_CHANNELS`・`CAD_EVENTS`、`CadStatus`・`CadInstallOp`・`CadInstallStage`・`CadInstallProgress`・`CadReason`・`CadEngine`(`native`・`wasm`)・`CadConvertMethod`(§67.6)、`CAD_LIMITS`、引数の検証関数(`isCadInstallOp`・`isCadRequestId`・`isCadFormat`・`acceptsCadBytes`)と、イベントの形の検査 `isCadStatus`・`isCadInstallProgress`。`CadBridge` |
| `shared/result.ts` | 種別 `cad` を足し、`reason` に `CadReason` を足す(`mesh`・`bim` と同じ形) |
| `shared/bridge-api.ts` | `SiteVantageBridge` に `CadBridge` を足す |
| `preload/preload.ts` | `cadStatus`・`cadInstall`・`cadInstallCancel`・`cadConvert`・`cadConvertCancel`・`onCadChanged`・`onCadInstallProgress`。イベントは形を検査してから渡す |

#### 67.1.3. renderer

| ファイル | 中身 |
|---|---|
| `services/cad-status.service.ts`(新) | `cad:changed` の写し `status`、導入の進み、直前の操作の失敗、ダイアログの開閉、直前の変換 `lastConvert`、変換の札の状態 `badge`(§67.6・§67.8.1)。`ai-status.service.ts` と同じ形 |
| `view/model3d/occt-convert-switch.ts`(新) | `OcctConvertSwitch`。ネイティブ → wasm の切り替え(§67.6)。three・Angular を知らない |
| `view/model3d/model-loader.ts` | `ModelLoaderDeps.occt` を `OcctConvertSwitch` の口にし、`ModelLoadOptions` に札に出す名前 `label` を、`ModelLoadResult` に変換の記録 `convert`(`{method, ms, fallback}` か null)を足す。組み立て(`buildOcctGroup`)は変えない |
| `app/viewport.ts` の `Model3dBuilder`・`services/model-load.service.ts` | `build` の戻りに `convert` を通し、`ModelLoadService` がモデルの ID ごとに覚える(`convertOf(id)`。変換結果を読んだときは `{method: 'reused', ms, fallback: null}`(§67.6 の記録と同じ形。`ms` は読み込みの時間)、変換しない形式・未表示は null)。`release`・`setSite` で消す。再利用の流れは変えない |
| `app/model3d/cad-convert-dialog.ts`(新) | `<sv-cad-convert-dialog>`(§67.8) |
| `app/model3d/cad-convert-badge.ts`(新) | `<sv-cad-convert-badge>`。`viewport.ts` の `<sv-load-badge />` の隣に置く。札の入れ物 `.cards` の層は `viewport.ts` の styles に置く(§67.8.1) |
| `app/model3d/place-dialog.ts` | 「CADモデル変換」の節に方式と時間の行(§67.8.2)。試し読みで組み立てたモデルを置くときに渡す(§67.6)。属性編集のプレビューに変換結果を渡す(§67.8.2) |
| `app/model3d/model-preview.ts` | プレビューの読み込みで受けた変換の記録 `convert` と変換結果 `occtResult` を signal に持つ(配置のダイアログの変換の行が読む。読み直しで null に戻す)。`PreviewSource.converted`(変換結果)を受けたときは変換せずに組み立てる(§67.8.2) |
| `services/placement-catalog.service.ts` | `PlaceRequest.converted`(プレビューの変換結果と記録)を `ModelLoadService.adopt(id, object, source, converted)` へ渡す |
| `services/model-load.service.ts` の `adopt` | 記録を `convertOf(id)` に入れ、STEP・IGES・BREP なら置いた元の版を調べて `<名前>.json` を条件 `absent`(無いときだけ)で書く(§13.23 の表示の読み込みと同じ書き方。ネイティブでも wasm でも同じ) |
| `app/model3d/model3d-settings.ts` | 末尾に「CAD 変換の部品」の行と「管理」のボタン |
| `app/right-panel.ts` | `<sv-inference-dialog />` の隣に `<sv-cad-convert-dialog />` |
| `app.config.ts` | `ModelLoader` を `OcctConvertSwitch`(ネイティブの口 = `CadStatusService`、wasm = `OcctLoader`)で作る |

#### 67.1.4. Python `packages/app/cad/`

| ファイル | 中身 |
|---|---|
| `pyproject.toml` | `name = "sv-cad"`・`version`(`^\d+\.\d+\.\d+$`。CAD 変換の部品の版の正)・`requires-python = "==3.12.*"`・依存は `cadquery-ocp-novtk` だけ(版を固定)。試験の依存に pytest |
| `src/sv_cad/__main__.py` | 引数の解析と `convert`・`verify` の振り分け。結果と失敗は標準出力の 1 行の JSON。OCP の import の失敗は `{"event":"error","kind":"env"}` |
| `src/sv_cad/convert.py` | 読み → 面の割り → GLB の書き出し(§67.7) |
| `tests/test_convert.py` | OCP で箱と円柱を作って STEP・IGES・BREP に書き、変換して三角形の数・範囲・色・名前を見る |
| `requirements-win.lock`・`requirements-linux.lock` | `uv pip compile pyproject.toml --python-version 3.12 --python-platform <x86_64-pc-windows-msvc / x86_64-manylinux_2_28> --generate-hashes` の出力(ハッシュ付き)。OCP は `cadquery-ocp-novtk` 8.0.1.1.0 に固定する(本家の cadquery-ocp は VTK を必須の依存に引くため、VTK を持たない novtk を使う) |

#### 67.1.5. 組み立て

- 配置: `scripts/package/stage.ts` の `stageCad` が、作業フォルダの `resources/cad/` へ `CAD_BUNDLE_FILES`(`pyproject.toml`・2 つの lock)と `src/sv_cad/` を写す(`tests/` と `__pycache__` は写さない)。`package-win.ts`・`package-linux.ts` が `stageUv` の隣で呼ぶ。`builder-config.ts` の `extraResources` に `resource('cad', 'cad')` を足す。Linux の組み立て(`linux-config.ts`)も同じ。
- 確かめ: `scripts/package/verify.ts` の `verifyCadBundle`(項目「CAD 変換の部品」。`verifyUnpacked` とは別の関数)が、置き場に `CAD_BUNDLE_FILES` と `src/sv_cad/` だけがあり、`pyproject.toml` の版が読めることを確かめる。

### 67.2. データ

#### 67.2.1. 導入先の木

```text
cad/
  install.json        導入の記録(§67.2.2)
  job.json            進行中のジョブの控え(未完の片付けに使う)
  versions/<版>/      .venv/ と app/sv_cad/(作りかけは .incomplete の印のファイル)
  python/             uv が取った Python の本体(§66 の pythonEnvDirs)
  uv-cache/           uv のキャッシュ(§66 の pythonEnvDirs)
  work/<実行の ID>/   変換 1 本の作業フォルダ(in.<拡張子>・out.glb)
```

- `<版>` は同梱の `pyproject.toml` の `version`。CAD 変換の部品の版は exe の版に紐づき、利用者は選ばない。
- `sv_cad` は wheel にせず、`resources/cad/src/sv_cad/` を `versions/<版>/app/sv_cad/` へ写して、子の環境の `PYTHONPATH` に `versions/<版>/app` を置いて動かす。

#### 67.2.2. `install.json`

`{version: 1, current: {version, pythonVersion, ocpVersion, installedAt}, verification: {at, triangles, ms}}`。`pythonVersion`・`ocpVersion` は `verify` の結果の値。前の版は持たない(戻しの操作が無い)。

- 読めない・形が違う・`version` が 1 より新しいときは、状態を「壊れている」(理由 `recordBroken`)にして記録に触れない。書き換えるのは入れ直し(操作 `install`。`record` の段で新しい記録に置き換える)と取り除きだけとする。
- `current.version` の版のフォルダに `.venv` の Python が無いときも `recordBroken` とする。

#### 67.2.3. `job.json`

`{op, version, startedAt, created}`。`version` は取り除きのとき null を許す。`created` はジョブが作るもの(版のフォルダ)の列で、作る前に書き足す。`python/`・`uv-cache/` は版をまたいで使うので `created` に入れない(消すのは取り除きだけ)。

#### 67.2.4. `CadStatus`

| キー | 中身 |
|---|---|
| `installed` | `install.json` が読めて、`current` の版の環境が在る |
| `version`・`pythonVersion`・`ocpVersion` | `current` の値か null |
| `bundledVersion` | 同梱の版か null |
| `updateOffered` | 導入済みで `version` と `bundledVersion` が違う |
| `diskBytes` | 導入先の木の使用量か null(未導入)。`cad:status` を問うたびと、ジョブの終わりに測り直す(覚えておかない。木は小さく走査が軽いため) |
| `broken` | `recordBroken`・`envBroken`(変換で環境が壊れているのが分かった)か null |
| `job` | 進行中のジョブ `{op, stage}` か null |
| `converting` | 変換の子プロセスが動いている |

- renderer がネイティブを使ってよいのは `installed && !updateOffered && broken === null && job === null` のときだけ(`cadUsable(status)`。shared に置く)。版が合わない(`updateOffered`)ときは wasm で変換し、設定の項で更新を勧める(機能設計 §67.4.4)。main も変換を受ける前に同じ関数で確かめ、外れは `notInstalled` で返す。
- `envBroken` はメモリにだけ持ち、導入・更新・アプリの再起動で消える。

### 67.3. IPC の口の値の形と検証

送り手の検査と `Result` は §3.2・§3.3 のとおり。失敗は種別 `cad` と `reason`(§67.4.3)で返す。

| チャネル | 引数の検証 | 成功の値 |
|---|---|---|
| `cad:status`・`cad:changed` | なし | `CadStatus` |
| `cad:install` | 操作が `install`・`update`・`remove` のどれか | なし。ジョブの終わりで返す。他のジョブか変換が動いていれば `busy` |
| `cad:install-cancel` | なし | なし。ジョブが無ければ何もしない |
| `cad:convert` | 要求 ID(`^[A-Za-z0-9_-]{1,64}$`、未完了と重ならない)・形式(`step`・`iges`・`brep`)・バイト列(`ArrayBuffer` か `Uint8Array`、1 バイト以上 `CAD_LIMITS.maxBytes`(4 GiB)以下) | `OcctReadResult`(`position`・`normal` は `Float32Array`、`index` は `Uint32Array`) |
| `cad:convert-cancel` | 要求 ID | なし。待ちなら列から外し、実行中なら子を終わらせる。返るのは終わらせた後 |

- `cad:install-progress` は M→R のイベントで `{stage, done, total, checks?, failure?}` を運ぶ。子の出力の原文・パスを載せない。
- ファイル名は運ばない。作業フォルダの入力の名前は形式から決め(`in.step`・`in.iges`・`in.brep`)、利用者のファイル名をパスにも引数にも使わない。
- 不変条件: どの戻りにも導入先のパス・子の出力の原文を載せない。

### 67.4. 導入のジョブ

#### 67.4.1. 段取り

各段は `cad:install-progress` を送る。段の名前は `check`・`env`・`verify`・`record`・`cleanup`。

| 操作 | 段 |
|---|---|
| 導入 | `check`(§67.1.1 の `cad-check.ts`。外れがあれば `checks` を載せて止める)→ `job.json`(`created` に版のフォルダ)→ `env`(`versions/<版>/` と `.incomplete` を作り、§66 の `createVenv` で `.venv` を作り、lock(Windows は `requirements-win.lock`、Linux は `requirements-linux.lock`)を同梱の置き場から渡し、`sv_cad` を `app/` へ写す)→ `verify`(`python -m sv_cad verify`)→ `record`(`install.json` を書き、`.incomplete` を消す)→ `cleanup`(`job.json` を消し、使用量を測る) |
| 更新 | 導入と同じ段。`record` の後の `cleanup` で、新しい `current` でない版のフォルダを消す |
| 取り除き | 変換を受けない状態にし(`job` を立てる)→ `install.json` を消す → `versions/`・`python/`・`uv-cache/`・`work/` を消す → `job.json` を消す → 導入先のフォルダが空なら消す。一部を消せなかったときも成功として返し、`job.json` を残して次の片付け(§67.4.2)で消す(理由のコードは足さない) |

- `verify` は OCP で箱を作って `work/verify/verify.glb` に書かせ、`glbToOcct` で三角形があることを見る。子の `{"event":"result","python","ocp"}` を記録に写す。子の失敗 `{"event":"error","kind":"verify"}`(と終了コードの失敗)は `verifyFailed`。
- `env` と `verify` の子は §66 の環境変数で流す。取得する子(uv)にだけ、アプリの環境の `HTTPS_PROXY`・`HTTP_PROXY`・`NO_PROXY` と小文字の形を写す(`ai/install-job.ts` の `PROXY_ENV_NAMES`)。`verify` と変換には写さない。
- 導入・更新の版が今の `current` と同じでも入れ直す(壊れた環境を直す手段を兼ねる)。そのときは版のフォルダを `<版>.new` で作り、`record` の直前に rename で入れ替える。
- 中止: 動いている子の木を終わらせ(Windows は `taskkill /T /F`、Linux は `SIGKILL`)、§67.4.2 の片付けを流してから返す。`record` の後は中止を受けない。待つ段は無いので時間切れも置かない。
- アプリの終了: `CadService.shutdown()` が、導入のジョブ(`CadInstallJobs`)の動いている子と変換(`CadConvertRunner`)の実行中の子を `killCadChild` で木ごと止める。ジョブは走っている実行を中止の印にして次の段の子を起こさず、変換は閉じた印を立てて待ち行列を `cancelled` で返し、以後の `convert` で子を起こさない。中止と違い `record` の後・取り除きでも子がいれば止め、待つのは `killCadChild` の完了だけで、ジョブの片付けと `work/` の削除は待たない(`job.json` を残し、次の起動の §67.4.2 で前の状態へ戻す)。止められなかった子の失敗は捨てる。閉じた後は走っていた実行の失敗の処理(`#install` の catch)でも片付けをせず、`job.json` と作りかけの版は次の起動の片付け(§67.4.2)に任せる(終了の途中で片付けが走ると `job.json` の有無が定まらないため)。`cad-service.ts` は 2 つの終了の口をそれぞれ `.catch` で包んで `Promise.all` し、片方が失敗しても他方を呼び、失敗は捨てて resolve する。終了の口で止めた実行中の変換は呼び手に `cancelled` を返す(中止と同じ)。
- 確かめるべき振る舞い(終了): `verify` の子が動いている状態と変換の子が動いている状態(ジョブと変換は排他なので別々に)で `shutdown` を呼ぶとその子に `killCadChild` が届き、`job.json` が残ったまま返ること。待ち行列の変換は `cancelled` で返って子を起こさず、子が無いときは何もせずに返ること。

#### 67.4.2. 未完の片付け

アプリの起動の後と、初回の `cad:status` で行う。

1. `work/` の下を全部消す(変換はアプリをまたがない)。
2. `job.json` が無ければ、`.incomplete` の印のある版のフォルダだけを消して終わる。
3. `job.json` があれば、`created` のうち `install.json` の `current` が指さないものを消す。操作が `remove` なら取り除きを最後まで流し直す。
4. 消し終えたら `job.json` を消す。消せないものは残して次に回す。

#### 67.4.3. 理由のコード

`shared/cad-api.ts` の `CadReason` に限る。文言は辞書の `cadConvert` にだけ置く。

| 区分 | コード |
|---|---|
| 点検 | `unsupportedOs`・`noDisk`・`noUv` |
| 導入 | `envFailed`(uv の失敗。ネットの失敗を含む)・`verifyFailed`・`recordBroken`・`cancelled` |
| 変換 | `notInstalled`・`envBroken`・`readFailed`・`empty`・`meshFailed`・`writeFailed`・`convertFailed`・`glbInvalid`・`spawnFailed`・`cancelled` |

### 67.5. 変換

#### 67.5.1. 段取り

```mermaid
sequenceDiagram
  participant R as renderer(OcctConvertSwitch)
  participant M as main(CadService / cad-convert-run)
  participant P as python -m sv_cad
  R->>M: cad:convert(要求 ID, 形式, バイト列)
  M->>M: 使えるかを確かめる(cadUsable)、待ち行列へ
  M->>M: work/<実行の ID>/in.<形式> を書く
  M->>P: convert --in --out --format --linear-deflection --angular-deflection
  P-->>M: {"event":"result","meshes","triangles"} と終了コード 0
  M->>M: out.glb を読み glbToOcct
  M->>M: work/<実行の ID>/ を消す
  M-->>R: OcctReadResult
  R->>M: (取り消し)cad:convert-cancel(要求 ID)
  M->>P: 子を終わらせる
```

- 実行の ID は main が `randomUUID` で作る(要求 ID をパスに使わない)。
- 1 本ずつ流し、他は待ち行列で待つ。時間切れは置かない(大きなモデルは長くかかるため。止めるのは取り消しだけ)。
- 子は `versions/<版>/.venv` の Python で、環境に `PYTHONPATH`(§67.2.1)・`PYTHONNOUSERSITE=1`・`PYTHONDONTWRITEBYTECODE=1`・`PYTHONUTF8=1` を渡し、他の Python の変数(`PYTHONHOME` など)は渡さない。作業フォルダを cwd にする。
- 終わり方の写し: 終了コード 0 と `result` の行 → GLB を読む。`error` の行 → その `kind`(`env` → `envBroken`、`read` → `readFailed`、`empty`、`mesh` → `meshFailed`、`write` → `writeFailed`)。JSON の行なしで 0 以外 → `envBroken`。終了コード 0 だが `result` の行が無い → `convertFailed`(環境は壊れていないとみなし `broken` を立てない。renderer は wasm へ落ちる)。起動できない → `spawnFailed`。取り消し → `cancelled`。
- `envBroken` は `CadStatus.broken` に立てて `cad:changed` を送る(以後の変換を renderer が頼まなくなる)。
- 片付けは成否・取り消しにかかわらず `finally` で作業フォルダを消す。
- GLB の大きさが `CAD_LIMITS.maxBytes` を超えるときは読まずに `glbInvalid`。

#### 67.5.2. GLB → `OcctReadResult`

`buildOcctGroup`(§14.5.2)は `meshes` だけを読み、ノードの変換を見ない(occt-import-js の結果は位置が焼き込み済みのため)。`glbToOcct` はこれに合わせて、ノードの木の変換をメッシュの頂点へ焼き込む。

| GLB | `OcctReadResult` |
|---|---|
| 形(ヘッダ) | 魔法の語 `glTF`・版 2・長さがバイト列と一致・最初のチャンクが JSON、2 つ目が BIN(無くてもよい)。外れは `glbInvalid` |
| `extensionsRequired` | 空でなければ `glbInvalid`(Draco などの圧縮を読まない)。`uri` を持つ外部の buffer も `glbInvalid` |
| シーン | `scene`(無ければ 0)の `nodes` を根の子にする。`root` は `{name: シーンの名前 ?? '', meshes: [], children}`(シーンに名前が無ければ空。wasm の occt-import-js の根の名前と同じにし、部品の木の節名の並びを両経路でそろえる) |
| ノード | `OcctNodeResult` を 1 つ。`name` はノードの名前 ?? メッシュの名前。ワールド行列は親 × 自分(`matrix` か TRS) |
| ノードの `mesh` の 1 回の出現 | `meshes` に 1 件足し、そのノードの `meshes` に添字を入れる(同じメッシュを指すノードが複数あれば件数分に展開する。occt-import-js と同じ) |
| プリミティブ | `mode` が 4(三角形)のものだけを読み、他は飛ばす。1 つのメッシュのプリミティブは 1 件にまとめ、`index` は頂点の数だけずらして足す |
| `POSITION` | float の VEC3。ワールド行列を掛けて `Float32Array`。`byteStride` を守って読む。sparse は `glbInvalid` |
| `NORMAL` | 法線の行列(左上 3×3 の逆の転置)を掛けて正規化。まとめるプリミティブのうち 1 つでも無ければ、そのメッシュの `normal` を省く(組み立てが計算する)。行列が退化していても省く |
| `indices` | 5121・5123・5125 を `Uint32Array` に広げる。無ければ 0〜n−1 |
| 材質の `pbrMetallicRoughness.baseColorFactor` | 最初のプリミティブの RGB を `color` に(線形の値をそのまま。アルファは捨てる)。材質が無ければ `color` を省く(組み立ての既定の色) |
| プリミティブごとの色 | プリミティブが 2 つ以上で色が 1 つでも違えば、プリミティブごとに `brep_faces: {first, last, color}` を足す(三角形の番号、`last` は含む) |
| メッシュの名前 | メッシュの名前 ?? ノードの名前。どちらも無ければ省く |
| 三角形が 1 つも無い | `empty` |

- `success` は常に真(失敗は例外 `GlbError(kind)` で返す)。

### 67.6. renderer の切り替え

`OcctConvertSwitch.convert(bytes, format, signal, options)` は `ModelLoader` の唯一の STEP・IGES・BREP の入口で、表示の読み込み・プレビュー・配置のダイアログの試し読みの全部が通る。

1. ネイティブの口が「使える」(`cadUsable(CadStatusService.status())`)なら、要求 ID を作って `cadConvert` を呼ぶ。`signal` が切れたら `cadConvertCancel` を送る。
2. 成功 → 結果を返し、記録 `{method: 'native', ms, fallback: null}`。
3. 失敗の種別が `aborted`、または理由が `cancelled` → 取り消しとして `ModelLoadAbortedError` を投げる(wasm へ落ちない)。
4. 他の失敗(理由を問わない。`invalidArgument`・`busy` を含む。IPC が reject したときは記録の `fallback` を `'invalid'` にする)→ 同じバイト列で wasm の `OcctLoader.convert` を呼び、記録 `{method: 'wasmFallback', ms, fallback: <理由か種別>}`。
5. 使えないとき → 初めから wasm。記録 `{method: 'wasm', ms, fallback: null}`。

- 方式 `CadConvertMethod` は `native`・`wasm`・`reused`(変換結果を読んで変換を省いた。`ModelLoadService` だけが付ける)・`wasmFallback` の 4 つ。札と属性の窓の表示の区分はこの値で引く。

- バイト列: IPC は写しを送るので、呼び手が `transfer: true` を頼んでいても、ネイティブを試した後に同じバイト列を wasm へ渡せる。wasm へ渡すときだけ呼び手の `transfer` に従う。
- `ms` は切り替えに入ってから結果を返すまで(IPC と組み直しを含む)。
- 記録は `ModelLoadResult.convert` に載り、`CadStatusService.lastConvert` にも写る。切り替えは変換の始めと終わりを `CadStatusService` の札の口(§67.8.1)へ知らせる。読み取りの失敗も wasm へ落とす(OCCT の版の違いで読めることがあるため)。

配置と属性編集で切り替えを通る回数(機能設計 §67.6 の「配置 1 回につき変換は 1 回」):

- 配置のダイアログが読み込んだモデルは、置いた後の表示にそのまま使う。`PlaceRequest` に `object`(組み立てたモデル)と `converted`(`occtResult` と記録)を載せ、`PlacementCatalogService.place` は `ModelLoadService.adopt` を呼んで `show` を呼ばない。
- ダイアログの読み込みは 2 つの経路のどちらかで、どちらも `object` と `converted` を渡す。プレビュー(自動プレビューが ON か「プレビュー」を押した)は `ModelPreview.takeContent()` と `occtResult`・`convert` を渡す。試し読み(自動プレビューが OFF のまま「読込」を押した。`PlaceDialog` の `#trialLoad`)は組み立てたモデルを捨てずに `occtResult`・`convert` と一緒にダイアログが持ち、置くときに渡す。
- 試し読みのモデルは「置くときに渡す」か「`discardModelObject` で捨てる」のどちらかを一度だけ行う。捨てるのは、判定が `passed` でない・置かずに閉じた・ファイルを替えて読み直したとき。プレビューの中身があるときはプレビューを優先し、試し読みのモデルは捨てる。
- 置いた後に `show`(表示の読み込み)へ落ちるのは、ダイアログが読み込みをしなかったとき(ライブラリのアイテムを自動プレビューが OFF のまま置いた)だけで、そのときの変換は表示の読み込みの 1 回になる。
- 属性編集のプレビューは、変換結果(`<名前>.json`)がある行では切り替えを通らない(§67.8.2)。
- 確かめるべき振る舞い(配置): 自動プレビューが OFF のローカルの STEP を置くと `ModelLoader.load` が 1 回だけ呼ばれ、`place` に `object` と `converted` が渡ること。プレビューから置いたときも 1 回で、置かずに閉じたときは試し読みのモデルが捨てられること。

### 67.7. 面の割り方と単位

wasm(`occt.worker.ts` の `deflectionParamsFor`)と同じ値を、`OcctConvertSwitch` でなく main の `cad-convert-run.ts` が形式から決めて引数に渡す(renderer からは運ばない)。

| 形式 | `--linear-deflection` | `--angular-deflection` |
|---|---|---|
| STEP | 0.01 | 1.0 |
| IGES・BREP | 0.005 | 0.5 |

`convert.py` の契約:

- 読み: STEP は `STEPCAFControl_Reader`、IGES は `IGESCAFControl_Reader` で XCAF の文書へ(名前と色を保つ)。BREP は `BRepTools.Read_s` で形を読み、文書の形の道具に 1 つ足す。
- 単位: STEP・IGES は文書の長さの単位をメートルに置いてから読み、座標と面の割りの値をメートルで扱う(occt-import-js の `linearUnit: 'meter'` と同じ)。BREP は単位を持たないので値をそのまま使う。
- 面の割り: 文書の自由な形ごとに `BRepMesh_IncrementalMesh(形, 線, False, 角, True)`(線は絶対値、並列あり)。角の値は occt-import-js と同じくそのまま渡す。
- 書き出し: `RWGltf_CafWriter(出力, True)`(GLB)。座標の変換器の入力の座標系を出力と同じにして軸を替えず(Z 上のまま。wasm の結果と同じ向き)、入力の長さの単位を 1(メートル)にする。
- 名前: 書き出しの前に `SetNodeNameFormat(RWMesh_NameFormat_ProductOrInstance)` と `SetMeshNameFormat(RWMesh_NameFormat_Product)` を置き、ノードとメッシュの名前を製品名にする(製品名が空のノードだけインスタンスの名前)。既定の名前の付け方ではインスタンスの自動名(`=>[0:1:1:2]` の形)がノードの名前になり、製品名を使う occt-import-js と部品の木の節名が分かれる(REQ-1039)。`glbToOcct` の名前の規則(§67.5.2)は変えない。
- 確かめるべき振る舞い(名前): 製品名が `BOX_RED` の STEP を変換した GLB のノードとメッシュの名前が `BOX_RED` で、`=>[` を含む名前が無いこと。
- 一致の確かめ: 同じ見本を wasm とネイティブで変換し、バウンディングボックスが線の値の範囲で一致することを E2E で見る(§67.11 の制約の確かめ)。

### 67.8. 見せ方と設定のダイアログ

#### 67.8.1. 変換の札

`<sv-cad-convert-badge>` は 3D 表示の上端の中央(`<sv-load-badge>`・`<sv-busy-card>` と同じ場所)に出す。ネイティブでも wasm でも、`OcctConvertSwitch` を通る変換なら出す(変換結果の再利用は変換しないので出さない)。

- 状態の持ち主は `CadStatusService.badge`: `null` / `{phase: 'running', label, engine, startedAt}` / `{phase: 'done', label, method, ms}`。`engine` は今動いている側(`native`・`wasm`。ネイティブから落ちたら `wasm` に替える)。
- 切り替えは変換を始めるときに `badgeStart(label, engine, cancel)`、wasm へ落ちるときに `badgeEngine('wasm')`、終わったら `badgeDone(method, ms)` を呼ぶ。取り消し・失敗で終わったときは札を消す(`badgeClear`)。
- 変換が重なったときは、後に始まったものが札を取る。前のものの終わりの知らせは、札の持ち主の変換でなければ捨てる(変換ごとの番号で見分ける)。
- 5 秒の消し方: `badgeDone` が `setTimeout` を 1 つ置き、5 秒後に `phase: 'done'` のままなら `null` にする。次の `badgeStart` はその時計を止めてから札を取る。
- 経過の秒は部品が `running` のあいだだけ 1 秒ごとの時計で `startedAt` からの差を出す(サービスに秒を持たない)。
- 「中止」: `running` のときだけ出す。押すと `badgeStart` で預かった `cancel` を呼ぶ。`cancel` はその変換の `AbortController` を切り、ネイティブなら `cad:convert-cancel` を送り、wasm なら `OcctLoader` の取り消し(worker の `terminate`)になる。利用者が変換を止める入口はこのボタンだけで、行を外す・サイトを閉じるときの取り消しは呼び手の `signal` から同じ口を通る。止めた変換は呼び手に取り消しとして返り、結果は表示も保存もしない。
- 札は「中止」のボタンだけ押下を受ける(他は `pointer-events: none`)。
- 層: 札はモーダルの幕と枠より上に出す。`viewport.ts` の札の入れ物 `.cards`(`<sv-busy-card>`・`<sv-load-badge>`・`<sv-cad-convert-badge>` を縦に並べる)に `z-index: calc(var(--z-modal) + 3)` を置く(幕は `--z-modal-backdrop`、枠は `--z-modal`、重ねたダイアログは `poi-format-dialog.ts` の `+1`・`+2`)。札の `.card` でなく入れ物に置くのは、`.cards` が `transform` で重なりの文脈を作り、中の `z-index` が外へ効かないため。入れ物と札は `pointer-events: none` のままにし、幕の上に出てもダイアログの押下を妨げない。これで配置のダイアログが開いている間も「中止」が押せ、中止の入口を札だけに保つ(ダイアログに中止を置かない)。
- 確かめるべき振る舞い(層): `viewport.ts` の styles の `.cards` が `z-index: calc(var(--z-modal) + 3)` と `pointer-events: none` を持ち、札の中で押下を受けるのが「中止」だけであること。
- `label` は `ModelLoadOptions.label`(表示の読み込みは行のタイトル、配置のダイアログはファイル名)。無ければ形式の名前。

| `data-testid` | 中身 |
|---|---|
| `cad-convert-badge` | 札。属性 `data-phase`(`running`・`done`)と `data-method`(終わったときの方式) |
| `cad-convert-badge-cancel` | 中止 |

#### 67.8.2. 属性編集のダイアログ

`place-dialog.ts` の「CADモデル変換」の節(§13.12.2)に、`attr-cad-convert` の行で「変換: <方式>(<時間>)」を出す。属性編集(`type: 'edit'`)は `ModelLoadService.convertOf(id)` を、配置(プレビューで変換したとき)はダイアログが自分の読み込みで受けた `ModelLoadResult.convert` を使う。値が null なら行を出さない。方式の文言は §67.6 の 4 つの値で引く。変換結果(§13.23)は置いたとき(`adopt`)と表示の読み込みのどちらでも書くので、配置のプレビューで変換したモデルも次の表示では変換を省ける。

- 属性編集のプレビュー: ダイアログは元のファイルを読めた置き場(配置の置き場 → 元のアイテムの順で最初に読めたもの)の兄弟 `<名前>.json` を読み、`usableOcctResult(json, 元のファイルの版)` が値を返せば `PreviewSource.converted` に載せる。判定は表示の読み込みの再利用(`ModelLoadService` の `#loadConvertible`)と同じく、記録された元の版と読んだ元のファイルの版の一致で見る。
- `ModelPreview.load` は `converted` があれば `ModelLoader` を通さず `buildOcctGroup`(形式は元のファイルの拡張子)で組み立てる。切り替えを通らないので札は出ず、プレビューの `convert`・`occtResult` は null のまま。
- `<名前>.json` が無い・読めない・形が違う・版が違うとき、または STEP・IGES・BREP でないときは、従来どおり `ModelLoader.load` で読む(変換するので札が出る)。属性編集は変換結果を書かない。
- 変換の行(`attr-cad-convert`)は従来どおり `convertOf(id)` を出し、プレビューの組み立て方では変わらない。
- 確かめるべき振る舞い(属性編集): 版の合う `<名前>.json` がある行で属性編集を開くと `ModelLoader.load` が呼ばれずにプレビューが `loaded` になり、札の口(`badgeStart`)が呼ばれないこと。json が無い・版が違うときは `ModelLoader.load` で読むこと。

#### 67.8.3. 設定のダイアログ

`<sv-cad-convert-dialog>` は `inference-dialog.ts` と同じ型(`_base.scss` の `.modal`、Escape と枠の外の押下で閉じる)で、値の正は main(`cad:changed`・`cad:install-progress`)、ここは写しを出して操作を送るだけ。

| `data-testid` | 中身 |
|---|---|
| `model3d-settings-cad` | 3D モデルの設定の末尾の「CAD 変換の部品 [管理]」のボタン |
| `cad-convert-dialog` | ダイアログの枠 |
| `cad-convert-status` | 未導入 / 版・ディスクの使用量 / 壊れている(理由)/ 更新を勧める |
| `cad-convert-install`・`cad-convert-update`・`cad-convert-remove` | 操作。未導入は導入だけ、導入済みは更新と取り除き(更新は `updateOffered` のとき主のボタン)、記録が壊れている(`broken` が `recordBroken`)ときは入れ直し(操作 `install`)と取り除きの 2 つ |
| `cad-convert-remove-confirm` | 取り除きの確かめ(はい / いいえ) |
| `cad-convert-progress`・`cad-convert-cancel` | 段の名前と進み、中止 |
| `cad-convert-checks` | 点検の外れの項目 |
| `cad-convert-failure` | 直前の操作の失敗の理由 |
| `cad-convert-last` | 直前の変換(方式・時間・落ちた理由) |
| `cad-convert-close` | 閉じる |

- 文言は札と属性の窓の行も含めて辞書の名前空間 cadConvert の下に置き、見出し・状態・操作・段・点検・理由(§67.4.3 のコード)・方式(§67.6 の 4 つ)・札の区分を持つ。ja・en の両方に置く。
- ジョブが動いている間は閉じても続き、開き直すと進みを出す。
- 入口: サイトを開いていないときも、右パネルの 3D モデルの区画に設定のボタン `model3d-settings-open` と `<sv-model3d-settings>` を出し、「CAD 変換の部品 [管理]」からこのダイアログへ届く。
- 失敗の文 `failureText` は理由 `cancelled` を出さない(利用者が自分で止めたため)。

### 67.9. 試験の口

本体 §3.4 の 3 つの条件がそろうときだけ置く。

| 口 | 内容 |
|---|---|
| 環境変数 `SITE_VANTAGE_TEST_CAD_ROOT` | 導入先を替える(`cadRoot`) |
| レンダラの `globalThis.__siteVantageTestRenderer.cadConvert()` | `{installed, lastEngine, lastMethod, lastMs, fallback, badge, count}`。`installed` は `cadUsable` の値、`lastEngine`(`native`・`wasm`。`wasmFallback` は `wasm`)・`lastMethod`・`lastMs`・`fallback` は `lastConvert` の値(変換がまだ無ければ null)、`badge` は札の `phase`(出ていなければ null)、`count` は起動してから変換を始めた回数(`CadStatusService.convertCount`。ネイティブ・wasm とも `badgeStart` で 1 増え、変換結果の再利用では増えない) |
| main の `cadConvert()`(`test-hooks.ts`) | レンダラの口を `executeJavaScript` で読み、形を確かめて返す(`aiRun()` と同じ作り。式は `shared/test-probe.ts` の `RENDERER_CAD_CONVERT_EXPRESSION`) |

- 導入先のフォルダの中身(版のフォルダ・`work/` が空か)は E2E が直接見て確かめ、口を足さない。
- `verify.ts` の束に無いことを見る文字列に `SITE_VANTAGE_TEST_CAD_ROOT` を足す。

### 67.10. なぜその構造か

- 切り替えを `model-load.service.ts` でなく `ModelLoader` の変換の口に置く: 変換は表示の読み込みのほかにプレビューと配置のダイアログの試し読みでも走り、配置したモデルはそのオブジェクトがそのまま表示に使われる(§13.20.1)。サービスで切り替えると配置の経路だけ wasm に残る。`ModelLoadService` は変換の記録を受け取って覚えるだけにする。
- 結果を GLB でなく `OcctReadResult` で返す: 組み立て(`buildOcctGroup`)と変換結果の JSON(§13.23)を 1 本に保ち、ネイティブで作った変換結果を wasm だけの PC でも読めるようにするため。GLB をそのまま `GLTFLoader` で読む案は、材質・名前・面ごとの色の扱いが wasm と分かれ、変換結果の形式も 2 つになるので捨てた。
- 組み直しを main に置く: renderer が GLB と組み直した結果の 2 つを同時に持たないため。
- 推論の部品のジョブ(`install-job.ts`)を広げない: 配布物・WSL2・モデルの取得・同意を持たず、共通なのは環境の作り方(§66)だけである。
- 時間切れを置かない: 変換の長さはモデルの大きさで桁が変わり、wasm にも無い。止めるのは取り消しだけとする。
- 試し読みのモデルを置く: 置いた直後に変換結果を書いてから `show` で読み直す案は、書き込みと読み込みの順を待つ処理が要り、書き込みに失敗すると変換し直すので捨てた。補正は表示の層(`Model3dLayer.add`)が掛けるので、試し読みで組み立てた素のモデルをそのまま置ける。
- 属性編集のプレビューを変換結果から組み立てる: 札を出さないだけにする案は、変換の子と時間を無駄に使い、ネイティブの待ち行列で表示の読み込みを待たせるので捨てた。
- 札をダイアログの幕の上に出す: ダイアログに中止を置く案は、中止の入口が 2 つになり、配置以外のモーダルの間は押せないままになるので捨てた。

### 67.11. 既知の制約と後の拡張

- `cad:convert` のバイト列は IPC の写しで運ぶので、大きなモデルでは renderer と main が一時に同じバイト列を持つ。約 2 GiB を超えるバイト列は Electron の IPC が運べないことがあり、そのときは失敗として wasm に落ちる。
- アプリの終了(`before-quit`)では子を止める(§67.4.1)が、OS による強制終了(SIGKILL・タスクマネージャ)では main が動かないので子が残りうる。残った `work/` と途中の版のフォルダは次の起動の片付け(§67.4.2)で消す。
- ネイティブと wasm は同じ OCCT でも版が違いうるので、面の割りの結果(三角形の数)は完全には一致しない。形と向きと単位が一致することだけを契約にする。
- 後の拡張(オフライン導入): 同梱の配布物(wheel の束と Python の本体の束)から入れる形。`cad:install` の操作に源を足し、`env` の段で uv に `--offline` と `--find-links` を渡す。導入先の木と記録の形は変えない。

### 67.12. 対応関係

| 機能設計 | 本章 | 単体試験 |
|---|---|---|
| §67 の導入・更新・取り除き・点検 | §67.2・§67.4 | `cad-install-job.ts`・`cad-check.ts`・`cad-record.ts`・`cad-paths.ts` |
| §67.10 アプリを閉じるときの子の停止 | §67.4.1 | `cad-service.ts` の `shutdown`・`cad-install-job.ts`・`cad-convert-run.ts`(終了の口) |
| §67 の変換の経路と落ちる規則 | §67.3・§67.5.1・§67.6 | `cad-convert-run.ts`・`cad-ipc.ts`・`occt-convert-switch.ts` |
| §67.6 配置 1 回につき変換 1 回・属性編集のプレビュー | §67.6・§67.8.2 | `place-dialog.ts`(試し読みのモデルの受け渡し・変換結果の読み)・`model-preview.ts`(`converted` からの組み立て)・`placement-catalog.service.ts` |
| §67 の同じ結果の形(§67.7 の名前と色) | §67.5.2・§67.7 | `glb-to-occt.ts`、Python の `test_convert.py`(ノードとメッシュの名前を含む) |
| §67.8 見せ方 | §67.6・§67.8.1・§67.8.2 | `cad-status.service.ts`(札の状態と 5 秒)・`cad-convert-badge.ts`・`viewport.ts`(札の入れ物の層)・`place-dialog.ts` の追加分 |
| §67.5 設定の画面 | §67.8.3 | `cad-convert-dialog.ts`(テンプレートの原文と辞書の照合) |
| §67 の試験の口 | §67.9 | `test-hooks.ts` の追加分 |

### 67.13. 単体試験の分け方

- main と shared: 偽の spawn(決めた行と終了コードを返す)・偽の `createVenv`・実際の一時フォルダで試す。`glb-to-occt.ts` は試験の中で組んだ小さな GLB を渡す。`cad-ipc.ts` は `ipc.ts` の既存の試験の作りに足す。`CadService.shutdown` は終わらない偽の子(`verify` と `convert`)と `killPid` の記録で試す。`main.ts` の `before-quit` に `cad.shutdown()` が入ったことは原文の照合で見る。
- renderer: `occt-convert-switch.ts` は偽のネイティブと wasm の口で、ダイアログはテンプレートの原文と辞書の照合で試す。配置のダイアログの変換の回数は偽の `ModelLoader`(呼ばれた回数を数える)と偽のカタログ(`place` の引数を記録する)で、属性編集のプレビューは偽の置き場(`<名前>.json` の有無と版を替える)で試す。札の層は `viewport.ts` の styles の原文で見る。
- Python: pytest で、OCP で作った箱と円柱を各形式で書いて変換する(製品名を付けた形でノードとメッシュの名前も見る)。実際の導入と見本の変換は E2E(Linux の devcontainer)で見る。
