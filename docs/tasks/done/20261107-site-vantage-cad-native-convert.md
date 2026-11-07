---
id: 20261107-site-vantage-cad-native-convert
type: feature-modify
title: SiteVantage — STEP・IGES・BREP の表示用メッシュを wasm でなくネイティブ(OCP)で作る「CAD 変換の部品」(明示の導入、アプリに閉じた Python の環境)
feature: site-vantage
target: site-vantage/(main の CAD 変換の部品の導入と変換の子プロセス、renderer の変換の経路の切り替え、設定のダイアログ、変換スクリプト)
status: done
created: 2026-11-07
issue: "2026-11-07 のユーザー指示「STEP,IGES の 3D モデルについて wasm ではなくネイティブ版で表示用のメッシュデータを作成できるようにしたい」「ユーザが明示的に指定して入れるようにしたいが、推論の部品の導入とは別にしたい」「推奨で実装して。まずはインストールにネットが必要な状態で OK」"
interactive: false
upstream_model: opus
flow: impl-first
---

# SiteVantage — CAD 変換の部品(STEP・IGES・BREP のネイティブ変換)

## 1. やりたいこと

STEP・IGES・BREP の 3D モデルは今、renderer の worker で occt-import-js(OpenCASCADE の WebAssembly 版。単一スレッド・4 GB の上限)が変換している(機能設計 §13.17)。同じ OpenCASCADE をネイティブで動かす「CAD 変換の部品」を、利用者が明示的に導入したときだけ使い、速度とメモリの壁を外す。導入していない PC では今までどおり wasm で変換する。

## 2. 決定事項(推奨で確定。ユーザー指示「推奨で実装して」)

- **中身**: Python 3.12 + `cadquery-ocp`(OCCT の公式相当の Python バインディング。PyPI に Windows / Linux の cp312 の wheel。Windows 48 MB・Linux 67 MB。版は実装で確かめて固定。候補 8.0.1.1.0、だめなら 7.9.3.1.1)+ 変換スクリプト `sv_cad`(`site-vantage/cad/src/`)。PyTorch・Open3D は含めない。
- **推論の部品とは独立**: 導入先は `%LOCALAPPDATA%\SiteVantage\cad\`(Ubuntu は `~/.local/share/SiteVantage/cad/`)。`install.json`・`versions/<版>/.venv`・`python/`・`uv-cache/`・`work/` を持ち、フォルダを消せば跡が残らない。環境の作り方は共通の仕組み §66(別タスク [20261107-site-vantage-python-env-closed](20261107-site-vantage-python-env-closed.md)。同梱の uv、`UV_PYTHON_INSTALL_DIR` 等)を使う。
- **導入はネット経由**(PyPI と Python の配布元。推論の部品と同じくプロキシの変数を写す)。同梱の配布物でのオフライン導入は後の拡張として設計に形だけ残す。
- **操作**: 設定に「CAD 変換の部品」の項を足し(3D モデルの区画の末尾。推論の部品の項と同じ型のダイアログ)、導入・更新・取り除きと進み・中止、導入の前の点検(OS・ディスクの空き・同梱の uv)。状態は「未導入 / 版・ディスクの使用量」。導入は配布物のファイル選択を持たず、アプリが持つ lock(`cad/requirements-win.lock`・`requirements-linux.lock`)と `sv_cad` の版で決まる(exe の版に紐づく。更新 = 入れ直し)。
- **変換の経路**: renderer は STEP・IGES・BREP のとき、`ModelLoader` の変換の口(`view/model3d/occt-convert-switch.ts` の `OcctConvertSwitch`。配置・プレビュー・表示の全経路が通る)で、CAD 変換の部品が「使える」なら IPC `cad:convert`(要求 ID・形式・バイト列。ファイル名は運ばない)で main に頼み、未導入・取り消し以外の失敗なら wasm の worker に落ちる(落ちたことは状態に出す。`ModelLoadService.convertOf(id)` がモデルごとの方式と時間を持つ)。main は `work/<実行の ID>/` に入力を書き、版の環境の Python で `python -m sv_cad convert --in <入力> --out <出力.glb> --format step|iges|brep --linear-deflection ... --angular-deflection ...` を子プロセスで流し(1 本ずつ。中止で kill)、できた GLB を読んで **wasm の結果と同じ形(`OcctReadResult`。ノードの木・メッシュ・色)に組み直して**返す。renderer の組み立て(`model-loader.ts`)と変換結果の再利用(§13.23 の `<名前>.json`)は変えない。
- **面の割り方**: wasm と同じ既定(`occt.worker.ts` の `deflectionParamsFor`: STEP は線 0.01 m・角 1.0、IGES・BREP は線 0.005 m・角 0.5、絶対値)を Python 側の `BRepMesh_IncrementalMesh`(並列)に渡す。GLB は `RWGltf_CafWriter`(XCAF の名前と色を保つ)で書く。
- **見せ方**: モデルの詳細のダイアログと状態に「変換: ネイティブ / wasm」を出す。変換の時間を状態に出す(詳細設計で決める)。
- **章番号**: 要件 3.67・4.67・5.67・6.67、機能設計 §67、詳細設計 §67(`cad-convert.md`)。番号の帯: REQ-1035〜REQ-1040、AC-1463〜AC-1475、ST-418〜ST-420、FT-4712〜FT-4719、UT-7120〜UT-7199・UT-W3025〜UT-W3049。
- **試験**: 単体は Python 側を pytest(合成の小さな STEP を OCP で作って変換し、三角形の数と範囲を見る)、Node 側は vitest(GLB → OcctReadResult の組み直し、導入のジョブ、IPC の検証、落ちる判断)。E2E は Linux の devcontainer で実際に導入(ネット経由)し、STEP の見本を開いて「変換: ネイティブ」になることと、取り除いて wasm に戻ることを見る。
- **mmview2 側**: 本タスクでは触らない(同じ変換を `im-proc-api` 等に載せる案は別に起票)。

## 3. 影響する層

- [x] 要件(requirements/cad-convert.md 新設)
- [x] 機能設計(functional-design/cad-convert.md 新設。§13.17 の表と §13.23 に 1 行ずつ参照)
- [x] 詳細設計(detailed-design/cad-convert.md 新設。§14 の model-load.service の該当節に参照)
- [x] 試験仕様(総合・機能・単体の各パーツ新設)

## 4. フェーズ(impl-first)

- [x] 1. 要件・機能設計・詳細設計の清書(同時。§66 の共通の仕組みの名前は契約として先に固定)
- [x] 2. 単体試験仕様 → 実装(§66 の実装と並行。結合は §66 の後)→ 単体試験
- [x] 3. 総合試験仕様・機能試験仕様(実物レビューは省略: interactive false。要件層を新設したが Codex の総合試験仕様レビューは通していない: カバレッジ(REQ-1035〜1040・AC-1463〜1475 ↔ ST-418〜420 の req_ref)はオーケストレータが数えた)
- [x] 4. 機能試験(E2E。8 件 pass)・総合試験(ST-420 pass、ST-418・419 は一部 blocked)
- [x] 5. 完了処理

## 5. 記録

### 5.1. 進め方

- 2026-11-07 に起票して着手。要件・機能設計・詳細設計・単体試験仕様の 4 人と、総合・機能試験仕様(§66 と共用)の 2 人を同時に起動し(opus)、詳細設計ができた時点で単体試験仕様の節番号を張り替えさせ、機能設計と詳細設計の食い違いはオーケストレータが決めて双方へ反映させた。実装者は §66 の実装と並行して起動した(§66 のファイルは触らず import だけ。結合は §66 の後)。

### 5.2. 決定(推奨で決めたもの)

- 切り替えの置き場所は `model-load.service.ts` でなく `ModelLoader` の変換の口 `OcctConvertSwitch`(配置・プレビュー・表示の全経路が通るため)。`ModelLoadService.convertOf(id)` はモデルごとの方式と時間を覚えるだけ。変換結果を読んだときは `{method:'reused', ms, fallback:null}`。
- wasm へ落ちる規則: 取り消し以外の失敗はすべて wasm へ。時間切れは置かない(止めるのは変換の札の「中止」だけで、それが `cad:convert-cancel` の唯一の入口)。
- 版が合わない(`updateOffered`)ときはネイティブを使わず wasm で変換し、設定の項で更新を勧める。
- 変換中・導入中の取り除きは busy として拒む。導入の前の点検は OS・ディスク・同梱の uv の 3 つ(ネットの点検は置かず、取得の失敗は env の段の理由で出す)。確かめの命令名は `verify`。使用量は `cad:status` のたびに測り直す。
- `cad:convert` はファイル名を運ばない(要求 ID・形式・バイト列 1〜4 GiB)。入力は `work/<ID>/in.<形式>`。`sv_cad` は wheel にせず `versions/<版>/app/` へ写して `PYTHONPATH` で動かす。
- 見せ方: 3D 表示の上端の変換の札(方式・経過秒・中止。終わったら 5 秒)と、属性編集の「CADモデル変換」の節。方式は native / wasm / reused / wasmFallback。記録が壊れているときの操作は入れ直しと取り除き。終了コード 0 で `result` の行が無いときは `convertFailed`。
- 性能要件は「子プロセスの起動を無視できる大きさ(wasm で 10 秒以上)のモデルで wasm より短い」に限り、小さなモデルは記録だけ。子プロセスには許した環境変数とアプリが決めたパスだけを渡す(要件に 1 行足した)。

### 5.3. 文書の差分

- 要件 `requirements/cad-convert.md`(新設。REQ-1035〜1040、AC-1463〜1475)と索引の行。
- 機能設計 `functional-design/cad-convert.md` §67(新設 約 20KB)、UI 図 `ui/cad-convert-dialog.drawio/.png`、`model3d-3.md` §13.17・§13.23、索引の行・§1.3 の 1 文・対応表。
- 詳細設計 `detailed-design/cad-convert.md` §67(新設 約 33KB。IPC・GLB→OcctReadResult の対応・段取り・testid の表が主)、`model3d-2.md` §14.5.2、索引の行。
- 試験仕様: `test-unit/cad-convert.yml`・`cad-convert-2.yml`(UT-7120〜UT-7175・UT-W3025〜UT-W3035)、`test-functional/cad-convert.yml`(FT-4712〜FT-4719)、`test-system/cad-convert.yml`(ST-418〜ST-420)、`test-system.md` §2.12 の共通の定義。

### 5.4. 実装と単体試験

- 実装(implementer、opus): Python `cad/`(`pyproject.toml`、`src/sv_cad/` の `convert.py`・`verify.py`・`__main__.py`、`tests/test_convert.py`、`requirements-win.lock`・`requirements-linux.lock`。`cadquery-ocp-novtk==8.0.1.1.0` に固定。本家の cadquery-ocp は vtk 9.6.2 を必須にするため)、shared(`occt-result.ts`・`cad-api.ts`・`result.ts` の種別 `cad`・`bridge-api.ts`・`test-probe.ts`)、main `src/main/cad/` 8 本と `main.ts`・`test-hooks.ts`・`preload.ts`、renderer(`occt-convert-switch.ts`・`cad-status.service.ts`・`cad-convert-badge.ts`・`cad-convert-dialog.ts`・`model-loader.ts`・`model-load.service.ts`・`viewport.ts`・`place-dialog.ts`・`model-preview.ts`・`model3d-settings.ts`・`right-panel.ts`・`app.config.ts`、i18n `cadConvert.*`・`errors.cad`)、組み立て(`builder-config.ts`・`stage.ts` の `stageCad`・`verify.ts` の `verifyCadBundle`・`package-win.ts`・`package-linux.ts`)、E2E の見本 `e2e/fixtures/cube-1m.{step,igs,brep}`、`.gitignore`(`/cad/.venv/`・`/cad/uv.lock`)。
- devcontainer の実測: wheel は win_amd64 47.7 MB・manylinux 66.8 MB。同梱の uv と §66 の環境変数で空の導入先への導入が約 9 秒(`python/` 104 MB・`uv-cache/` 380 MB)。辺 1 m の立方体の変換は STEP 3.6 秒・IGES 1.9 秒・BREP 2.2 秒(OCP の import が約 1.7 秒)。三角形 12 枚、Z 上・単位 m、mm の STEP は m に換算。`npm run build`(production)が通り、束に `SITE_VANTAGE_TEST_CAD_ROOT` は残らない。
- 単体試験(unit-test-runner、sonnet): 2026-11-07。vitest 20 ファイル 194 件・pytest 25 件がすべて pass。記録した対象は 67 ケース(UT-7120〜7175・UT-W3025〜3035)で pass 67 / fail 0 / blocked 0。初回は UT-W 5 件(cad-install-job 88.1%・glb-to-occt 93.6%・cad-service 89.1%・occt-convert-switch 97.6%・model-load.service 77.4%)が目標未達で fail だったため、実装者にテストだけ足させて再計測し(96.3% / 100% / 96.9% / 100% / 96.8%)pass にした。sv_cad は分岐を含めて 95%。
- 設計の追随: 実装の報告を受けて詳細設計 §67 に `model-preview.ts`、`stageCad`・`verifyCadBundle`、`work/verify/verify.glb`、`fallback: 'invalid'`、`runCadChild`、取り除きの部分失敗の扱いと終了時の子の扱い(既知の制約)、novtk の版を反映し、単体試験仕様の記録の形(`{method, ms, fallback}`)と UT-7172 の対象を実装に合わせた。

### 5.5. 機能試験(E2E)の 1 回目

- 2026-11-07、functional-test-runner(opus)。`e2e/cad-convert.spec.ts` を新設し、偽 IVION の Alpha 現場で流した(描画は SwiftShader。モデルの有無は口 project / pickAt で判定)。FT-4712〜4719 の 8 件で pass 2(FT-4717 変換の中止、FT-4719 uv 無しの点検)/ fail 6。
- 実測: CAD の導入は負荷の低い回で 12.3 秒(環境 9.5 秒・確かめ 2.5 秒。ディスクの使用量 847 MB)、ホストの load average が 2,000 を超えた回は 284 秒。立方体の STEP のネイティブの変換は 3.4〜5.2 秒(`lastEngine` native)。取り除いた後の開き直しは変換結果から(`reused`)。
- 不合格の内訳と対処:
  - FT-4712: サイトを開いていないと 3D モデルの区画が `model3d-no-site` だけで項に届かない(機能設計 §67.5 違反)→ 実装の直し。段階の名前が仕様と違う(「Python の本体」の段は無く「片付け」がある)→ 機能設計 §67.5 と FT の期待を詳細設計の 5 段(点検・環境・確かめ・記録・片付け)に合わせた。
  - FT-4713: 置いた直後の属性編集に「CADモデル変換」の節が出ない(置いたときに `convertOf(id)` の記録が入らない)→ 実装の直し。
  - FT-4714・FT-4715 手順 3: wasm の試し読みが CSP の `EvalError`('unsafe-eval')で失敗 → 今回の差分でなく前からの不具合(私家版 occt-import-js の embind が文字列の eval を要る。SiteVantage の E2E に STEP のケースが無く見つかっていなかった)。bugfix [20261107-site-vantage-occt-wasm-csp-eval](20261107-site-vantage-occt-wasm-csp-eval.md) として起票し、`-sDYNAMIC_EXECUTION=0` で tgz(4gb.2)を作り直して直す。
  - FT-4716: 中止の後に「失敗しました: 中止しました」が出る → 実装の直し(`failureText` が `cancelled` を失敗として出していた)。
  - FT-4718: ネイティブで置いても変換結果の json が書かれない(再表示の読み込みで書かれる)→ 実装の直し(置いたときにも §13.23 の書きを行う)。
  - FT-4719 の文言は実装(「導入の道具(同梱の uv)がありません」)を正とし、機能設計 §66.5 を辞書の文言に委ねる形に直した。

### 5.6. 機能試験(E2E)の 2 回目(直しの後)

- 2026-11-07、同じ実行者。直しを含む試験の口付きのビルドで FT-4712〜4716・4718 を流し直し、6 件とも pass。FT-4712〜4719 の 8 件は pass 8 / fail 0。
- 実測: 導入 14.2 秒(環境 9.5 秒・確かめ 4.3 秒。847 MB)。立方体の STEP はネイティブ 4.5 秒、wasm 0.7〜1.3 秒(小さなモデルでは子プロセスの起動の分だけネイティブが遅い。性能要件はこの大きさを対象外にしてある)。中止は環境の段で 0.5 秒後に送って跡が残らない。置いて 2 秒後に変換結果の json(`mmviewSourceVersion` 付き)が在り、再起動後は「変換: 変換結果」。
- ホストの load average が 1,000〜4,800 に上がった回(occt-import-js の Docker ビルドと並行)は操作が 120 秒の上限に掛かって止まり、判定には負荷が下がってからの回を使った。同時に走らせる実行者は以後 1 人にする。
- 気づき(判定の外): 行の属性編集を開くとダイアログのプレビューの読み込みで wasm の変換の札が出る(変換結果があるときも)。実物レビューで見る点として残す。

### 5.7. 総合試験

- 2026-11-07、system-test-runner(opus)、環境 F(devcontainer、SwiftShader)。不合格 0。
- ST-418(受入): CAD 側の 9 手順はすべて通った(未導入の wasm 1.4 秒、uv を退かすと点検が落ちる、中止で跡が残らない、導入 20 秒・847 MB・通信先は pypi.org / files.pythonhosted.org / releases.astral.sh だけ、ネイティブ 5.4 秒で名前と色が wasm と同じ、IGES・BREP もネイティブ、子は同時に 1 つ、中止で子・行・json・work が消える、python を消すと wasm に落ちて「壊れている」、版の違いで更新の勧め、更新中の強制終了から戻る、取り除きの確かめと後の再利用)。blocked は推論の部品の側(Windows 専用)と「動かして保存」(矢印キーで動かなかった)の 3 点。
- ST-419(性能、参考値): M-M(600 部品・2.2 MB)は wasm 中央値 21.6 秒、ネイティブ 8.8〜10.3 秒(4 回目だけ 24.7 秒)。M-S(小)はネイティブ 5〜6 秒・wasm 1.5〜2.6 秒(子の起動と OCP の読み込みの分)。導入 17.7 秒・受信 97 MB。視点の回転は導入中 53.6 fps、変換中 8.6〜9.8 fps(フレーム間隔の最大 383 ms)。判定は Windows の実機と M-L(wasm で 4 GB を超える STEP)が要るため blocked。
- ST-420(セキュリティ): pass。導入先の外に書かない、`work/` は毎回空、子の環境は PATH・PYTHON* と導入の子だけ UV_*、CSP は `'unsafe-eval'` なし、sandbox / contextIsolation 真、偽の値 16 通りは `invalidArgument`、別ウィンドウ・iframe からは呼べない。
- 未確認のまま残った要件: AC-1475 と要件 §4.67 の数値(Windows の実機)。

### 5.8. 完了処理

- 実施しなかった範囲: 実物レビュー(`interactive: false`。GPU の無い PC・Windows での導入の通しは実物レビューで見る)、Codex レビュー、全体回帰。
- 判定外で見つかった点(残件として起票): 配置 1 回で `cad:convert` が 2 回呼ばれる(試し読みと読み込み)、配置ダイアログが開いている間は変換の札の「中止」が幕に隠れる、更新中の強制終了の後に `sv_cad verify` の子が残る、変換結果の部品の木の節名がネイティブ(`=>[0:1:1:2]`)と wasm(BOX_RED)で違う、属性編集を開くとプレビューの読み込みで wasm の札が出る、`install.sh` が CPU のみの形を拒む、mmview2 の 4gb.2 への切り替え。[20261107-site-vantage-cad-convert-followups](../done/20261107-site-vantage-cad-convert-followups.md)。
- ドキュメント量: 機能フォルダは着手時 25,064 KB(§66 と同時着手)。増分は要件 1・機能設計 2(§66・§67)・詳細設計 2・試験仕様 7 パーツと UI 図で、いずれも規約 §5 の「書くもの」。lint の error は作業前からの 7 件だけ。
- 共有ファイル(`main.ts`・i18n・`builder-config.ts`・`verify.ts`・`package-*.ts`・結果ファイル・索引・README)はこのコミットに含めた。

