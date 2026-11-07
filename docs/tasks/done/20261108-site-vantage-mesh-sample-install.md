---
id: 20261108-site-vantage-mesh-sample-install
type: bugfix
title: SiteVantage — CPU のみの形の導入が面張りの見本の確かめ(verify mesh-sample)で落ちるのを、見本の入力を導入先で作って直す
feature: site-vantage
target: site-vantage/inference/src/sv_inference/{verify.py,mesh/sample.py,mesh/mesh-room.json}、inference/samples/mesh/reference.json、inference/{pyproject.toml,SETUP.md}、inference/tests/{mesh_room,test_verify,test_mesh_room,test_mesh_probe_verify}.py、scripts/package-inference.ts、scripts/package/verify.ts、test/scripts/{package-inference.test.ts,package/verify.test.ts,package/inference-bundle.test.ts,package/fixtures.ts}、docs/features/site-vantage/{requirements/mesh.md,detailed-design/{mesh,mesh-infer,ai-label}.md,test-unit/ai-install-native.yml}
status: done
created: 2026-11-08
issue: "2026-11-07 ユーザー報告(Windows の実機の導入のログ): 「CPU のみで導入する」が requirements-cpu-win.lock(98 パッケージ)で環境を作り verify env に通った後、verify mesh-sample が 0.65 秒で error=sample で落ち、fail stage=verifySample reason=verifyFailed で未導入のまま終わる"
interactive: false
flow: design-first
---

# SiteVantage — CPU のみの形の導入の面張りの見本

## 1. 要望

- CPU のみの形の導入が、形の確かめ(`verify env`)に通った後の面張りの見本の確かめ(`verify mesh-sample`)で `sample` に落ちて未導入のまま終わる。最後まで導入できるように直す。

## 2. 前提・判断

### 2.1. 原因

- `verify mesh-sample` は版の環境の `samples/mesh/` の `reference.json`・`box-points.npy`・`job/header.json`・`job/input.bin` を読み、無ければ `sample` で落ちる。
- 詳細設計 §17.7.12 は「見本は git に置かず、配布物を作るときに `tests/mesh_room.py` の `dump_sample` で `samples/mesh/` に書く」としていたが、配布物を作る `scripts/package-inference.ts`(と `scripts/package/inference-bundle.ts` の `stageInference`)はこれを一度も行っていなかった。配布物に見本が無いので、どの PC でも必ず落ちる。

### 2.2. 「組み立てのときに作る」設計が成り立たなかった理由

- 配布物は Windows の組み立ての PC で Node だけで作る(ai-label 詳細設計 §15.5.6)。組み立ての PC に Python と Open3D の環境は無く、`dump_sample` を流せない。

### 2.3. 見本を git に置かない理由

- 作ると `job/input.bin` が 12 MB、`box-points.npy` が 2 MB(合わせて 14 MB)で、配布物(約 0.5 MB)が 30 倍近くになる。
- `package-inference.ts` の `WEIGHT_EXT` が `.bin` を「モデルの重み」として拒むので、そのままでは配布物を作れない(重みの混入の検査を緩めたくない)。

### 2.4. 採った形

- 基準 `samples/mesh/reference.json`(301 バイト)だけを git と配布物に置き、入力は導入先の確かめが作る。見本の生成は決定的(部屋の `seed` と入力の `seed` 0 の `default_rng`)で、開発の PC で 1 秒足らず(面張りを含む確かめ全体は約 21 秒)。
- 部屋の模型(`generate_room`・`build_input` とその依存)を `tests/mesh_room.py` から `src/sv_inference/mesh/sample.py` へ移し、`tests/mesh_room.py` は読み込んで同じ名前で出し直す(既存の単体試験の呼び方を変えない)。
- 部屋の定義は `src/sv_inference/mesh/mesh-room.json` に置き、`tests/fixtures/mesh-room.json` は残す。E2E の偽 IVION(`e2e/fake-ivion/mesh-room.ts`)が後者を読み、この作業では `e2e/` を触らないため。2 つが同じ中身であることを単体試験(UT-7962 c)で見る。
- `verify_mesh_sample` は入力の 3 つが `samples/mesh/` にそろえば今までどおりそれを使い、そろわなければ `work/` の下の一時フォルダに作って面張りし、成否を問わず消す。時間 `seconds` は面張りの子の分だけを測る。
- 生成の間の `progress` の行は足さなかった(生成が 1 秒足らずで、`install-job.ts` の読みを変えずに済むため)。
- 配布物を作るときに基準が無ければ止め(`buildManifest`)、組み立ての確かめ(`verifyInferenceBundle`)でも外れにする。GPU を使う形の配布物も CPU のみの形で入れうるので、両方の形で求める。
- 要件 REQ-1098・AC-1583 を足した。

### 2.5. 後回しにしたもの

- E2E の実行・UI 画像の撮り直し・機能試験 / 総合試験仕様の更新はユーザー指示で後回し。
- Windows の実機での「CPU のみで導入する」の通しは未確認。手順は §4.3。

## 3. 変更

- 要件 `requirements/mesh.md`: REQ-1098(CPU のみの形の導入で面張りの見本を確かめられる)と AC-1583。
- 詳細設計 `detailed-design/mesh-infer.md` §17.7.12(見本の置き方・`verify_mesh_sample` の分岐・`mesh/sample.py`・配布物の検査)と §17.8 のファイル表、`detailed-design/mesh.md` §17.1.5、`detailed-design/ai-label.md` §15.5.6 の確かめの項目。
- 単体試験仕様 `test-unit/ai-install-native.yml`: UT-7962〜UT-7966。
- 推論の部品: `mesh/sample.py`(新規。部屋の模型と `build_sample`)、`mesh/mesh-room.json`(新規)、`verify.py` の `verify_mesh_sample`・`build_mesh_sample`・`MESH_SAMPLE_INPUTS`、`samples/mesh/reference.json`(新規)、`pyproject.toml` の package-data、`SETUP.md` の `verify mesh-sample` の説明。
- 試験: `tests/mesh_room.py` は `sv_inference.mesh.sample` から読み込む形に、`test_verify.py`・`test_mesh_room.py`・`test_mesh_probe_verify.py` にケースを足した。
- 配布物: `scripts/package-inference.ts` の `MESH_SAMPLE_REFERENCE` と `buildManifest` の検査、`scripts/package/verify.ts` の `verifyInferenceBundle` の項目。vitest の配布物の試験の元に基準を足した。

## 4. 確認

### 4.1. 単体試験

- pytest(Open3D 0.19 の環境): `test_verify.py`・`test_mesh_room.py`・`test_mesh_build.py`・`test_mesh_probe_verify.py`・`test_mesh_room_tiled.py`・`test_mesh_room_quality.py` が通る。
- vitest: `test/scripts`・`test/main/ai` の 54 ファイル 569 件が通る。`tsc --noEmit`(`tsconfig.node.json`・`tsconfig.test.json`)が通る。

### 4.2. 版のフォルダの形での確かめ

- 一時の版のフォルダ(`src/` の写しと `samples/mesh/reference.json` だけ)で `python -m sv_inference verify mesh-sample` を流し、入力を作って面張りし基準に通ることを見た。結果は `ok: true`・面の数 215,867(基準と一致)・膜の割合 0.000935・距離の中央値 0.001347、面張りの子 16.3 秒・コマンド全体で約 21 秒・子の PC のメモリのピーク 732 MiB(開発の PC・Open3D 0.19)。終わった後、`work/` は空で `samples/mesh/` は `reference.json` だけだった。

### 4.3. Windows の実機で確かめる手順(未実施)

1. この版で `package:win` を作り、GPU の無い PC(か点検で GPU とドライバだけを満たさない PC)で設定の「推論の部品」から同梱の配布物を導入し、「CPU のみで導入する」を押す。
2. 導入のログで `verify env` の後の `verify mesh-sample` が `result ok` で終わり(数十秒以内)、導入が済むことを見る。
3. 版の環境の `work/` に `verify-` のフォルダが残っていないこと、`samples/mesh/` が `reference.json` だけであることを見る。
4. メッシュ化を 1 回流して結果が出ることを見る。
