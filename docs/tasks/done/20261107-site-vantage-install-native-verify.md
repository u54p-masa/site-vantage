---
id: 20261107-site-vantage-install-native-verify
type: bugfix
title: SiteVantage — Windows で直接の形の確かめの理由を画面に出し、llama.cpp の CUDA の実行時の部品と SAM 3.1 の triton を導入で取り、CPU のみの形の導入を直す
feature: site-vantage
target: site-vantage/src/main/ai/{install-job,manifest}.ts、src/shared/ai-api.ts、src/renderer/i18n/{ja,en}.json、scripts/package-inference.ts、inference/{manifest-base.json,requirements-win.lock,SETUP.md}、inference/src/sv_inference/{verify,__main__}.py、inference/wsl/setup-user.sh、inference/install/{install.sh,install.ps1}、docs/features/site-vantage/{requirements,functional-design,detailed-design}/{ai-label,ai-label-run,mesh,mesh-infer}.md、test-unit/{ai-install-native,mesh-shared}.yml
status: done
created: 2026-11-07
issue: "2026-11-07 ユーザー報告「Windows直接のインストールは不可?」(導入の「実行の環境を作っています」の後に「Windows で直接の形の確かめに通りませんでした。」と出て WSL2 で導入するかを訊かれ、理由の文が空)と、追加の報告「CPUのみで導入 が失敗している」"
interactive: false
flow: design-first
---

# SiteVantage — Windows で直接の形の確かめと CPU のみの形の導入

## 1. 要望

- Windows で直接の形の導入が確かめ(`verify env`)に通らず、WSL2 で続けるかの問いに理由が出ない。なぜ通らないかを画面に出し、通らない原因を直す。
- 追加の指示(同日): 導入の「CPU のみで導入する」が失敗する。原因を確かめて直す。

## 2. 前提・判断

### 2.1. 理由が空だった原因

- `install-job.ts` の `#verify` は子の失敗を握りつぶして真偽だけを返し、`askWsl` の進みに `failure` を付けていなかった。画面(`inference-dialog.ts` の `failureText`)は `failure` を `{reason}` に入れる作りなので、文が空になった。
- 直し: `#verify` が理由を返す形にし、`verify env` の子の種別(`torch`・`cuda`・`sam`・`llamaMissing`・`llamaTag`・`llamaCuda`、CPU のみの形の `manifest`・`meshDeps`)を `VERIFY_ENV_REASONS` で理由(`verifyTorch` …)へ写して `askWsl` の進みと失敗に載せる。`verify.py` の `llama` を 3 つに分けた(原因を見分けるため)。子の種別は `parseChildLine` が英字だけを受けるので、Open3D の失敗は `meshDeps` にした(`parseChildLine` は別の作業が触る範囲の近くなので広げなかった)。

### 2.2. 確かめに通らなかった原因の仮説と根拠

ユーザーの PC のログは無いので、実物の配布物とコードから次の 2 つを確かめた(どちらも Windows の実機での確認は未実施)。

1. **SAM 3.1 の import が必ず落ちる(確度: 高い)**: 固定したコミット f1647e8 の `sam3` の zip(SHA-256 が lock と一致)を取って import の連なりを辿ると、`sam3/__init__.py` → `model_builder`(先頭で `sam3_video_inference` を import)→ `sam3_tracker_utils` → `model/edt.py` の先頭の `import triton`(囲いなし)に至る。`requirements-linux.lock` は `triton==3.8.0` を持つが `requirements-win.lock` は持たず、公式の triton は Windows の配布物が無い。`verify_env` は llama.cpp より先に `import sam3` を見るので、Windows で直接の形は必ず `sam` で落ちていた。直し: `requirements-win.lock` に同じ版の `triton-windows==3.8.0.post29`(PyPI。cp312 の win_amd64 の wheel があることを PyPI の JSON で確かめた)を足した。
2. **llama.cpp が CUDA を認めない(確度: 高い)**: b12063 の Windows の本体の zip(SHA-256 が manifest と一致)の中身は `llama-server.exe`・`ggml-cuda.dll`(実行時に読む CUDA の部品)・CPU の部品で、`cudart64_12.dll`・`cublas64_12.dll`・`cublasLt64_12.dll` を含まない。CUDA Toolkit の無い PC では `ggml-cuda.dll` が読めず、`--list-devices` に CUDA が出ない。実行時の部品は別の資産 `cudart-llama-bin-win-cuda-12.4-x64.zip`(391,443,627 バイト、SHA-256 `8c79a9b226de4b3cacfd1f83d24f962d0773be79f1e7b75c6af4ded7e32ae1d6`。最上位にフォルダが無く DLL 3 つ)。Ubuntu の本体も `libggml-cuda.so` だけで cudart を含まず、WSL2 のディストリビューションも CUDA の実行時を入れないので、WSL2 にも `cudart-llama-b12063-bin-ubuntu-cuda-12.8-x64.tar.gz`(594,370,106 バイト、SHA-256 `2d6e5c5c2e9f20ebd030e1d1b7dd7deace25a849b4b601d3d5cf5fdfe19d11c1`)を渡す。SHA-256 は 2026-11-07 に実物を取って計算した。
- 否定できない他の候補: `torch.cuda.is_available()` が偽(ドライバ。点検の `oldDriver` で先に弾く)。今回の直しで理由が画面に出るので、実機で残った理由から切り分けられる。
- ついでに見つけたもの: `setup-user.sh` は llama.cpp の展開でファイルだけを写し、共有ライブラリの版の名前のシンボリックリンク(`libllama.so.0` → `libllama.so.0.8.0` など 10 個)を落としていた(Ubuntu の本体の tar.gz の一覧で確かめた)。リンクも写すよう直した。`#wslSetupUser` は `llama.wsl` が無いと `none none` を渡し、スクリプトが URL の形で止まっていたので、組を渡さない形にした。

### 2.3. CPU のみの形の導入が失敗した原因(追加の指示)

- `#envNative` が lock を配布物の `manifest.variant` で選んでいたので、同梱の GPU を使う形の配布物で `continueCpu` しても GPU の lock(torch cu126・sam3 を含む)を入れていた。しかも GPU を使う形の配布物は CPU のみの形の lock を入れていなかった(`package-inference.ts` の `VARIANT_LOCKS`)。
- その後の `verify env` は形を問わず torch・CUDA・sam3・llama.cpp を見るので、GPU の無い PC では必ず落ち、意味の無い `askWsl` か失敗になっていた。さらに推論の部品の `variant_of` は版の環境の `manifest.json` を見るので、記録が cpu でも推論の部品は gpu として動こうとした。UT-2028 は偽の `verify env` が通る harness だったので気づけなかった。
- 直し: GPU を使う形の配布物にも CPU のみの形の lock 2 本を入れる(欠ければ作るのを止める)。lock はジョブの形で選ぶ。`continueCpu` で版の環境の `manifest.json` の `variant` を `cpu` に書き換える(`files` に `manifest.json` 自身は入らないのでハッシュの確かめに触れない。§17.7.12 の「`manifest.json` の `variant`」に揃う。`--variant` を python に渡す案より 1 か所で済む)。WSL2 の `setup-user.sh` は `manifest.json` の `variant` で lock を選ぶ。`verify env` は形で分け、cpu は `manifest.json` と NumPy・Open3D の import だけを見る。cpu の `verifyEnv` が落ちたら `askWsl` を出さずに理由付きで止める。

### 2.4. 後回しにしたもの

- E2E・UI の画像の撮り直し・機能試験と総合試験の仕様の更新はユーザー指示で後回し(2026-11-07)。
- Windows の実機での確かめが要る: (1) 同梱の版で Windows で直接の形を導入し、`verify env` が通ること(cudart の DLL が `versions\<版>\llama\` に並び、`llama-server.exe --list-devices` に `CUDA0` が出ること、版の環境の Python で `import sam3` が通ること)。(2) 通らなければ問いの文に出た理由を記録する。(3) GPU の無い PC(か点検で GPU の行を満たさない PC)で「CPU のみで導入する」が通り、メッシュ化を実行できること。(4) WSL2 の形で `llama-server --list-devices` に CUDA が出ること。
- `triton-windows` の版の追従: torch の版を上げるときは Linux の lock の `triton` と同じ版の `triton-windows` を選ぶ(UT-7959 が版の一致を見る)。
- 配布物の `disk.env` の見積もりは cudart(約 0.4 GB の zip、展開で約 0.55 GB)の分を足していない(今の 6 GB の見積もりの余裕に収まる見込み。実測で見直す)。

## 3. 変更

- 要件: REQ-1095(確かめに通らない理由を出す)・REQ-1096(CUDA の実行時の部品を導入で取る)・AC-1580・AC-1581(ai-label.md)、REQ-1097(GPU を使う形の配布物から CPU のみの形で入れる)・AC-1582(mesh.md)。
- 機能設計: ai-label.md §14.2.2 の SAM 3.1 と llama.cpp の行、§14.2.5 の「確かめに通らないとき」の箇条。mesh.md §16.2.1 の段取り。
- 詳細設計: ai-label.md §15.5.2(`llama` の `cudart`)・§15.5.3(導入と WSL2 の行、「確かめは 2 つに分ける」の箇条)・新しい §15.5.9。ai-label-run.md §15.9.2 の導入の理由。mesh-infer.md §17.7.12(`package-inference.ts`・`install-job.ts` の行と確かめの箇条)。
- 単体試験仕様: `test-unit/ai-install-native.yml`(UT-7950〜UT-7961)を足して `test-unit.yml` の `meta.parts` に載せ、UT-2028(mesh-shared.yml)の期待を直した。
- コード: 上の target のとおり。`inference/SETUP.md` の §2.1・§4.4・§8 を書き換えた。

## 4. 確認

- `npx tsc --noEmit`(renderer・node・test)、`node scripts/build.ts`、`npx vitest run test/renderer test/shared test/main`、`npx vitest run test/scripts`、pytest の `inference/tests/test_verify.py`、`bash inference/install/tests/install-sh.test.sh`・`install-ps1.test.sh`、リポジトリ直下の文書の検査(結果はコミットの報告に記す)。
