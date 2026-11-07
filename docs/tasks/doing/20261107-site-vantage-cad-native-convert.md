---
id: 20261107-site-vantage-cad-native-convert
type: feature-modify
title: SiteVantage — STEP・IGES・BREP の表示用メッシュを wasm でなくネイティブ(OCP)で作る「CAD 変換の部品」(明示の導入、アプリに閉じた Python の環境)
feature: site-vantage
target: site-vantage/(main の CAD 変換の部品の導入と変換の子プロセス、renderer の変換の経路の切り替え、設定のダイアログ、変換スクリプト)
status: doing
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
- **変換の経路**: renderer の `model-load.service.ts` は STEP・IGES・BREP のとき、CAD 変換の部品が導入済みなら IPC `cad:convert`(バイト列・形式・ファイル名)で main に頼み、未導入・失敗(導入が壊れている等)なら wasm の worker に落ちる(落ちたことは状態に出す)。main は `work/<実行の ID>/` に入力を書き、版の環境の Python で `python -m sv_cad convert --in <入力> --out <出力.glb> --format step|iges|brep --linear-deflection ... --angular-deflection ...` を子プロセスで流し(1 本ずつ。中止で kill)、できた GLB を読んで **wasm の結果と同じ形(`OcctReadResult`。ノードの木・メッシュ・色)に組み直して**返す。renderer の組み立て(`model-loader.ts`)と変換結果の再利用(§13.23 の `<名前>.json`)は変えない。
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

- [ ] 1. 要件・機能設計・詳細設計の清書(同時。§66 の共通の仕組みの名前は契約として先に固定)
- [ ] 2. 単体試験仕様 → 実装(共通の仕組み §66 の実装が入ってから)→ 単体試験
- [ ] 3. 総合試験仕様・機能試験仕様(実物レビューは省略: interactive false)
- [ ] 4. 機能試験(E2E)・総合試験
- [ ] 5. 完了処理

## 5. 記録
