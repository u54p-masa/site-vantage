---
id: 20261108-site-vantage-e2e-env-i
type: regression
title: SiteVantage — 環境 I(推論の部品の venv)を作り、メッシュ化・タイル化メッシュ・部材の当てはめ・オブジェクト化の E2E の見本を初めて流す
feature: site-vantage
target: site-vantage/inference/.venv(コミットしない)、docs/features/site-vantage/test-functional.md
status: done
created: 2026-11-08
issue: "2026-11-08 ユーザー指示「E2E をすすめて」。mesh・mesh-tiled・bim・bim-residual の spec は環境 I(inference/.venv)が無く、一度も流れていなかった"
interactive: false
flow: test-only
---

# SiteVantage — E2E の環境 I と、メッシュ化・BIM の見本

## 1. 要望

- 環境 I(推論の部品の venv `site-vantage/inference/.venv`)を devcontainer に作り、`mesh.spec.ts`・`mesh-tiled.spec.ts`・`bim.spec.ts`・`bim-residual.spec.ts` を 1 本ずつ流す。落ちたら spec と機能試験仕様を今の UI に合わせる。

## 2. 前提・判断

- venv の置き場は `e2e/fake-inference/install.ts` の `MESH_INFERENCE_PYTHON` で `site-vantage/inference/.venv` に固定されているので、worktree ではなく `/workspace` 本体で作った。
- 入れたのは CPU のみの形の固定 `requirements-cpu-linux.lock`(98 パッケージ。torch・torchvision・nvidia-* を含まない)。メッシュ化・部材の当てはめ・オブジェクト化は機械学習のモデルを使わず(GPU の形の SAM・Qwen3-VL・深度は `tests/fakes/run.py` が偽を差し込む)、torch は要らない。`uv` は無いが lock は pip の `-r` でそのまま読めた。
- `tests/fakes/run.py` は `tests/` だけを import の先に足し、`sv_inference` は読み込める状態を前提にするので、`pip install --no-deps -e .` で推論の部品そのものも入れた(依存は lock で入れ済み)。
- `.venv/` と `*.egg-info/` は `site-vantage/inference/.gitignore` で既に除外されていた(`git check-ignore -v` で確認)ので、`site-vantage/.gitignore` は変えていない。
- 4 本の spec は FT ケースそのものではなく、各節の正常系を 1 本でなぞる見本(spec の冒頭のコメントに「ケース全部の実装と結果の記録は試験実行者の担当」とある)。FT-1100〜FT-1108・FT-1200〜FT-1209・FT-1300〜FT-1309・FT-1400〜FT-1409 を ID で名乗る spec はまだ無い。
- `test-functional-results.yml` は触らない(調整役が書く)。

## 3. 変更

- 機能試験仕様 `test-functional.md` §2 の環境 I の段に、devcontainer での作り方(コマンド・所要時間・容量・版)と、試験の口なしのビルドとぶつかったときの落ち方を足した。
- spec・機能試験仕様のケース・コードは変えていない(4 本とも今の UI のまま通った)。

## 4. 結果

- 環境 I: `python3.12 -m venv .venv` → `pip install -r requirements-cpu-linux.lock` → `pip install --no-deps -e .` で約 63 秒、`.venv` は 2.0 GB。Open3D 0.19.0(install.ts の `FAKE_OPEN3D_VERSION` と同じ)・IfcOpenShell 0.9.0.post1・trimesh 5.2.0・numpy 2.5.4。
- `node scripts/build.ts --production --test-hooks` の後、xvfb で 1 本ずつ:
  - `mesh.spec.ts` 1 passed(1.2 分)。meshRun は done、読んだ点 127,915・代表の点 67,111、穴埋めは noGpu・指摘は noSentenceTier で飛ばし、meshLayer の面 235,916。
  - `mesh-tiled.spec.ts` 1 passed(3.3 分)。2 × 2 の 4 タイル(A1・A2・B1・B2)が済み、面の合計 148,974。
  - `bim.spec.ts` 1 passed(1.0 分。当てはめ 25 秒)。壁 6・床 1・天井 1・柱 2・配管 1、南北の壁に開口 1 つずつ。IFC は IFCWALL 6・IFCCOLUMN 2・IFCPIPESEGMENT 1・IFCOPENINGELEMENT 2・IFCSLAB 0・IFCCOVERING 0。
  - `bim-residual.spec.ts` 1 回目は起こし直し(`relaunchAndOpen`)で「試験の口がありません」で落ちた。原因は別のセッションが同じ `/workspace/site-vantage/dist` を試験の口なしで組み直したこと(`dist/main/main.mjs` が実行中の 07:30 に書き換わり、`__siteVantageTest` を含まなくなっていた)で、製品の不具合ではない。`--test-hooks` で組み直して流し直し、1 passed(1.9 分。オブジェクト化 54 秒、箱 A〜C に 1 つずつ組め、承認が起こし直し後に戻る)。
- 実 IVION(kke)にログインする spec は流していない。

## 5. 残した課題

- FT-1100〜FT-1108・FT-1200〜FT-1209・FT-1300〜FT-1309・FT-1400〜FT-1409 の各ケースを ID で名乗る spec が無い。見本が正常系の一部をなぞるだけで、ケースごとの判定はまだできない(印のスイッチ・見比べの割合・削る・上書きの確かめ・取り消しと再開・アプリを閉じての再開・LOD の入れ替え・タイルのやり直し・PLY の書き出し・絞り込み・数値の欄・残差の色分け・名前の直し・つなぐ・分ける・GLB など)。
- 試験の口つきの `dist/` は作業ツリーで 1 つしかないので、同じ作業ツリーで並行して試験の口なしのビルドを走らせると、起こし直す spec が落ちる。spec ごとに別の出力先へ組めるようにするか、並行のセッションは worktree で組むのが望ましい。
