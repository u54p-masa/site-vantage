<!-- detailed-design.md の分割パーツ(15. パノラマの物の切り出しと点群のラベル付けのうち 15.1〜15.5。構成・推論の部品との口・起動と停止・WSL2・導入)。§15.6〜§15.16 は ai-label-run.md、§15.17(推論の口)は ai-label-provider.md。目次: ../detailed-design.md -->

## 15. パノラマの物の切り出しと点群のラベル付け

上位は機能設計 §14([`functional-design/ai-label.md`](../functional-design/ai-label.md)・[`ai-label-run.md`](../functional-design/ai-label-run.md)・[`ai-label-provider.md`](../functional-design/ai-label-provider.md))で、方式の選択と理由・画面・状態・失敗の振る舞い・値の既定はそちらが正。ここには実装の契約と構造だけを書く。単体試験は `test-unit/ai-label-*.yml` の 6 パーツ(UT-1600〜1799・UT-W900〜)の `design_ref` が本章の § を指す。

本パーツは構成・推論の部品との口・起動と停止・WSL2・導入(§15.1〜§15.5)を、[ai-label-run.md](ai-label-run.md) はパノラマの幾何・点群への写し・保存・IPC・画面の部品・試験の口(§15.6〜§15.16)を、[ai-label-provider.md](ai-label-provider.md) は推論の口(§15.17)を持つ。

このブランチに無いものを名前で参照する。取り込みのときに次の名前でつなぐ。

| 参照する名前 | 置き場(ブランチ) | 使い方 |
|---|---|---|
| 全解像度の読み取り(機能設計 §10.6、詳細設計 §11.4 の `volume-reader.ts`) | site-vantage-volume | 交わりの判定を受ける形に切り出して共有する(§15.7.1) |
| 保存先の口(機能設計 §13.3) | site-vantage-model3d | ラベルの記録とファイルを置く(§15.8) |
| ディスクキャッシュと PIN(詳細設計 §8)・`PinSource.listImages` | site-vantage-cache | PIN したサイトの `.nvr` をキャッシュから読む(§15.6.1) |

### 15.1. ファイル構成

![AI のラベル付けのモジュールと境界](../diagrams/ai-label-modules.png)

#### 15.1.1. main `src/main/ai/`

アプリの側と local の部品の分け方と依存の向きは §15.17.1 に従う。`provider/` の 3 つのファイルは §15.17.1 の表に置く。

| ファイル | 責務(持たないもの) |
|---|---|
| `ai-service.ts` | `AiService`。`ai:*` の窓口。推論の口の能力と状態、local の管理(導入の記録・導入のジョブ・token)を合わせて `AiStatus` を作り、変われば `ai:changed` を送る。実行の世代と要求 ID の対応を持つ。推論は口(§15.17.3)だけを通して頼み、local の部品を import しない |
| `ai-judge.ts` | 調べの結果と記録と段の表から、判定・理由のコード・使える方式・選べる段・自動の段・使う段・自動へ戻した理由を求める純関数(§15.5.5)。local の能力の問い合わせが使う |
| `inference-process.ts` | `InferenceProcess`。1 個だけ。起動・相手の確かめ・読み込みの待ち・健康確認・無操作の停止・取り消しの期限・強制終了の状態機械(§15.3)。子プロセスの起動・時計・待ち受けの確かめは差し替えられる形で受ける |
| `inference-client.ts` | 推論の部品への HTTP の 1 要求。署名・時刻のずれの補正・応答の署名と形の確かめ・時間切れ(§15.2)。状態は持たない |
| `hmac.ts` | 正規の文字列と HMAC の計算・照合(§15.2.3)。推論の部品の Python と同じ試験ベクトルで確かめる |
| `frames.ts` | 画像とマスクを運ぶ本文の形の組み立てと読み(§15.2.1) |
| `listen-check.ts` | 待ち受けの表を読み、ポートの待ち受けが許すものだけかを判定する。Windows は PowerShell の `Get-NetTCPConnection`、Linux(開発と E2E)は `/proc/net/tcp{,6}` |
| `wsl.ts` | `wsl.exe` の引数の組み立てと出力の読み(§15.4)。引数は決まった文字列と、検証した版と段とポートだけ |
| `install-job.ts` | 導入・更新・戻し・取り除きのジョブの段取りと中止(§15.5.3)。同時に 1 つ |
| `install-detail.ts`・`install-log.ts` | 導入の子の標準エラーの行を段の中の細かい進みへ直す解釈と送りすぎの抑え、導入のジョブごとのログのファイル(§15.5.8) |
| `install-check.ts` | 導入の前の点検(機能設計 §14.2.2)。`nvidia-smi`・`wsl.exe --status`・OS の版・メモリ・空きを読み、uv を問う(§66.4) |
| `inference-record.ts` | 導入の記録・ジョブの控え・起動の控えの検証と読み書き(§15.5.1)。`json-file.ts` で書く |
| `inference-paths.ts` | 導入先の置き場と、版の文字列からのパス。版は `^\d{1,4}\.\d{1,4}\.\d{1,4}$` だけを受け、他はパスに使わない |
| `manifest.ts` | 配布物の `manifest.json` の検証(§15.5.2) |
| `bundled-package.ts` | 同梱の配布物の置き場と見つけ方・ガイドの置き場と開き方(§15.5.6) |
| `hf-token-store.ts` | Hugging Face の token。`token-store.ts` の `canEncrypt` を使い、`hf-token.json` に置く(§15.5.3) |
| `pano-source.ts` | 画像の一覧の取得と読み、`.nvr` の取得(§15.6.1)。`SiteSession` の署名付き URL と認証付きの要求を使う |
| `pano-worker.ts`・`pano-protocol.ts` | パノラマの worker thread の入口と、1 通の処理 `handlePanoMessage`(§15.6)。入口はそれを呼ぶだけ |
| `nvr.ts`・`image-decode.ts`・`equirect.ts`・`cube-faces.ts`・`face-merge.ts` | `.nvr` の分解(BE の core `nvr/nvr-archive.ts`・`nvr/layout.ts` を写す)、タイルの復号、正距円筒の組み立て、面の切り出し、戻しと結合(§15.6) |
| `cloud-version.ts` | 点群の版と、ETag と長さによる覚え(§15.8.3) |
| `label-repository.ts` | ラベルの記録の読み書きの契約と、保存先の口への当てはめ(§15.8)。置き換えの順を持つ |
| `ai-ipc.ts` | `ai:*`・`labels:*` の受け口の登録 `registerAiIpc`(§15.9)。`ipc.ts` の `createRegistrar` を使い、形と上限を `shared/ai-api.ts` の検証関数で確かめて `AiService` へ渡す。`registerModel3dIpc` と同じ形にし、`ipc.ts`(50KB の上限に近い)を太らせない |

#### 15.1.2. shared・renderer

| ファイル | 責務(持たないもの) |
|---|---|
| `shared/ai-api.ts` | `ai:*`・`labels:*` のチャネル・DTO・引数の検証関数・理由のコード(§15.9) |
| `shared/be-core.ts` | BE の core を読む口(§15.13)。core の幾何の入口 `packages/core/src/geometry.ts` から、SiteVantage が使う値と型だけを再 export する。core の幾何の入口を読むのはこのファイルだけ(bundle の読み取りプロセスが core の読むだけの入口を読む口は §72.2 の `main/bundle/reader/be-read.ts`) |
| `shared/pano-geometry.ts` | 方向と画素の式(BE の core `mask/projection.ts` の `equirectDirection`・`equirectPosition`・`cubeDirection`・`cubePosition`・`wrapEquirectPixel`・`wrapCubePixel`・`rotateByQuat`・`FACE` を `be-core.ts` から再 export する。写しは持たない)と、視野を広げた面の式(§15.6.2)。main の worker thread とラベルの worker が同じものを使う |
| `shared/label-codec.ts` | 点の指しの符号化と復号(§15.8.2) |
| `shared/bit-grid.ts` | 1 ビットの格子の読み書きと、行の区間(RLE)との行き来 |
| `renderer/ai/ai-run.ts` | `AiRun`。1 回の実行の段取り(準備・並び・先読み・点の読み込み・worker・合算・保存)と取り消し(§15.10.2)。Angular を知らない |
| `renderer/ai/pano-order.ts` | 対象のパノラマの並び(最も近い未済を次にする) |
| `renderer/ai/label.worker.ts`・`label-core.ts`・`depth-grid.ts`・`label-candidates.ts`・`work-files.ts`・`label-protocol.ts` | ラベルの worker の入口と、1 通の処理・点の保持・奥行きと見えの分類・候補と合算・作業の置き場(§15.7) |
| `renderer/ai/label-paint.ts`・`label-colors.ts` | ノードの点の色の置き換えの純関数と、12 色の並びと割り当て(§15.10.3) |
| `renderer/services/ai-status.service.ts` | `ai:changed` の写しの signal、導入の操作と進み、token の操作 |
| `renderer/services/ai-label.service.ts` | 節の状態(機能設計 §14.5.6)・条件・対象の選び・`AiRun` の生成と取り消し。状態は signal |
| `renderer/services/label.service.ts` | ラベルの一覧・読み込み・表示の入切・名前の変更・削除と、`CloudView` への色の当てはめ |
| `renderer/app/ai-label-section.ts`・`ai-label-list.ts`・`inference-dialog.ts` | 右パネルの節・一覧・設定の推論の部品のダイアログ。辞書の名前空間は `aiLabel` |
| `renderer/view/pano-markers.ts`・`pano-pick.ts` | パノラマの印の three のオブジェクトと、押した印の判定の純関数 `pickMarker` |

#### 15.1.3. 推論の部品 `packages/app/inference/`

アプリの npm パッケージの外の Python のパッケージとし、アプリの束には入れない。Windows の配布物(`package:win`)には、組み立てのときに作った推論の部品の配布物(zip)とガイドを resources に同梱する(§15.5.6。中の Python を展開して置かない)。

```text
packages/app/inference/
  pyproject.toml  requirements-win.lock  requirements-linux.lock
  src/sv_inference/
    __main__.py  server.py  auth.py  frames.py  protocol.py
    segment.py  boxes.py  translate.py  residency.py  llama_server.py
    models/sam.py  models/qwen.py
    sam_memory.py  sam_weights.py  torch_env.py
    probe.py  verify.py  fetch.py
  wsl/  setup-root.sh  setup-user.sh  setup-ocr.sh  serve  run  check-listen  stop-leftover
  install/  install.ps1  install-wsl.ps1  common.ps1  install.sh  (アプリの外からの導入。§15.5.7)
  install/tests/  (インストールスクリプトの試験。配布物に入れない)
  SETUP.md  (取得とセットアップのガイド。機能設計 §14.2.8)
  manifest-base.json  (manifest の基の値。§15.5.2)
  samples/  (見本の画像・指示・基準の結果)
  tests/  (pytest。tests/vectors/ は TS と共有する試験ベクトル)
```

| モジュール | 責務(持たないもの) |
|---|---|
| `__main__.py` | 下位のコマンド `serve`・`probe`・`verify`・`fetch` の振り分け。`serve` は鍵を標準入力の 1 行目から読み、待ち受けを開いて準備の行を書き、標準入力の終わりを見張る(見張りのスレッドは標準入力のファイル記述子を `os.read` で読み、`BufferedReader` の錠を持たない。持ったまま `/v1/shutdown` で終わると、インタプリタの終わりの処理が錠を取れずに異常終了するため) |
| `server.py` | `ThreadingHTTPServer` の受け手。拒否の確かめを機能設計 §14.3.4 の順に行い、アクセスログを出さない |
| `auth.py` | HMAC の照合・使い捨ての値の控え・時刻・試行の回数(§15.2.3)。鍵は自分の外へ出さない |
| `frames.py`・`protocol.py` | 本文の形(§15.2.1)と、要求・応答の検証 |
| `segment.py` | 1 要求の段取り。面ごとに Qwen3-VL → 箱 → SAM、または SAM に語。面の間と Qwen3-VL と SAM の間で取り消しを見る |
| `boxes.py` | Qwen3-VL の返答の読みと箱の扱い(機能設計 §14.7 の表)。純関数 |
| `residency.py` | 段に従うモデルの載せ方(1 つずつ・同時)と載せ替え。SAM は GPU と PC のメモリの間で退かして戻し、Qwen3-VL は llama-server を止めて起動し直すか GPU のメモリを空けさせる(どちらにするかは機能設計 §14.2.3 のとおり実装の段で測って決め、`residency.py` の中だけで切り替える) |
| `llama_server.py` | llama-server の子プロセスの起動の引数と環境・ポートと待ち受けの持ち主の確かめ・準備の待ち・親への結び付け・止め(下記)。モデルを持たないので偽の実行ファイルで試験する |
| `sam_memory.py` | SAM の GPU のメモリを抑える部品(機能設計 §14.2.3)。torch に依らず、注意の関数と連結の関数を外から受け取る。`query_slices` は行を空の区間なしに分け、`chunked_attention` は `scaled_dot_product_attention` と同じ引数で、問い合わせの行を 8 つ(`ATTENTION_CHUNKS`)に分けて計算する関数を作る。行が 2,048(`ATTENTION_MIN_TOKENS`)未満の呼び出し(窓の注意 576 行・問い合わせの注意 200 行)と、dropout・因果のマスク・追加の引数つきの呼び出しは分けずに流し、行ごとに違うマスクは区間に合わせて切る。`FunctionalProxy` は `torch.nn.functional` の代わりに置く口で、注意の関数だけを替える。`PhraseCache` は語(の組)ごとの値を、使った順に 64 個まで覚え、求めるのに失敗した語は覚えない |
| `sam_weights.py` | SAM 3.1 の重みの名前の対応づけ(機能設計 §14.2.3 の SAM の重みの名前)。torch に依らず、名前だけを見る。`image_model_state` は `detector.` を外し、`detector.backbone.vision_backbone.interactive_convs.` を `backbone.vision_backbone.sam2_convs.` へ、`tracker.model.` の `interactive_sam_mask_decoder.`・`interactive_sam_prompt_encoder.`・`interactive_obj_ptr_proj.`・`interactive_mask_downsample.`・`interactivity_no_mem_embed` を `inst_interactive_predictor.model.` の `sam_mask_decoder.`・`sam_prompt_encoder.`・`obj_ptr_proj.`・`mask_downsample.`・`no_mem_embed` へ直し、対応の無い重み(`propagation_convs` と、ほかの `tracker.model.*`)を捨てる。`check_missing` は、欠けた重みが、捨てる層(`backbone.vision_backbone.convs.3.`・`sam2_convs.3.`)と追跡の部品(`inst_interactive_predictor.model.` の `transformer.`・`maskmem_backbone.`・`obj_ptr_tpos_proj.`・`maskmem_tpos_enc`・`no_mem_pos_enc`・`no_obj_ptr`・`no_obj_embed_spatial`)だけで、余分が無いことを確かめ、違えば読み込みの失敗にする |
| `torch_env.py`・`__init__.py` | torch を読む前に決める環境変数(機能設計 §14.2.3 の実行時のコンパイル)。`torch_env.prepare` は `TORCH_DISABLE_NATIVE_JIT` を `1` にし(PC の側で入にする値が入っていても切る)、ほかの変数を変えない。PyTorch はこの変数を torch を読むときに 1 回だけ見るので、パッケージの入口 `__init__.py` が `os.environ` に対して呼ぶ(下位のコマンドと子プロセスのどの入口も、まずパッケージを読む)。torch に依らない。起動のスクリプトや Electron の側の環境変数には置かない(3 つの形で同じ 1 か所にする) |
| `models/sam.py`・`models/qwen.py` | 公式の実装の呼び出しの薄い包み。`sam.py` は重みのファイルを明示して読み(Hugging Face から自動で取らない。名前の対応づけと欠けてよいキーは `sam_weights.py`)、FP32 の重みに BF16 の autocast(`half()` を使わない)。読み込みのときに、SAM のコードの 3 つのモジュール(`sam3.model.vitdet`・`model_misc`・`decoder`)が見ている `torch.nn.functional` の名前を `sam_memory.py` の口へ替えて全体の注意を分け、語の特徴を求める口(`backbone.forward_text`)を、語の部分を求める間だけ GPU に置いて語ごとに覚えるものへ替える(公式の `set_text_prompt`・`add_geometric_prompt` の呼び方は変えない)。GPU へ置くときは語の部分を除き、PC のメモリへ退かすときは覚えた語の特徴を捨てる。`qwen.py` は llama-server の OpenAI 互換の口への問いと生成の設定(決まった手順・出力の長さの上限・2B の繰り返しの抑制)を持つ。Transformers の代わりの実装も `qwen.py` の同じ口の裏に置く |
| `probe.py`・`verify.py`・`fetch.py` | 調べ・確かめ(環境と見本)・モデルの取得。進みは標準出力の JSON の行(§15.5.3) |

llama-server(Qwen3-VL の既定の実行系。機能設計 §14.1・§14.3.1):

- 置き場: 版の環境の `versions/<版>/llama/`(Windows は `llama-server.exe` と CUDA の DLL、WSL2 は中の同じ置き場)。§15.5.3 の `env` の段で取る。
- 引数: `--host 127.0.0.1 --port <p>`、`-m <本体の GGUF>`・`--mmproj <mmproj の GGUF>`(`HF_HOME` の下の記録の revision のファイルを直接指す。取得の機能を使う引数は渡さない)、全層を GPU へ、文脈 4,096、`--image-min-tokens 1024`、`--no-webui`、並びの数 1。値は配布物の Python が持ち、アプリと manifest から受けない。
- 鍵: `secrets.token_hex(32)` で起動ごとに作り、子の環境変数 `LLAMA_API_KEY` で渡す(コマンド行・ファイルに出さない)。子の環境は §15.3.1 の許した変数にこれを足したものだけで、main の鍵を含めない。要求は `Authorization: Bearer` で鍵を付ける。
- ポート: `127.0.0.1:0` に bind して OS が決めたポートを読んで閉じ、そのポートで起動する。起動の後、待ち受けの持ち主が子の pid であることを `psutil.net_connections` で確かめ、違えば子を止めて別のポートで起動し直す(3 回まで。通らなければ読み込みの失敗)。
- 準備: `GET /health` が 200 になるまで 0.5 秒ごとに待つ。上限は推論の部品の読み込みの上限(§15.3.1 の 5 分)に含める。
- 親への結び付け: Windows は子を `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE` の Job Object に入れ、Linux は子の起動の前に `prctl(PR_SET_PDEATHSIG, SIGKILL)` を置く。推論の部品がどう終わっても子が残らない。
- 出力: 子の標準出力と標準エラーは読み捨てる(行の数だけを数える)。ログのファイルを持たせない。
- 時間切れ: 1 回の問いの HTTP の時間切れは既定 300 秒(`models/qwen.py` の `REQUEST_TIMEOUT_SEC`)。推論の部品の環境変数 `SV_QWEN_TIMEOUT_SEC` が 30〜1,800 の数なら、その秒を使う(範囲外・数でない値は既定。機能設計 §14.3.3)。
- 失敗: 子の終わり・HTTP の失敗・時間切れはその面の `modelFailed`・`timeout`(§15.2.2)とし、次の Qwen3-VL の要求で起動し直す。読み込みの GPU のメモリ不足は 503 `gpuMemory`。

#### 15.1.4. 既存のファイルの変更

| ファイル | 関数・型 | 変更 |
|---|---|---|
| `main/main.ts` | `start` | 同梱の配布物の置き場(§15.5.6)を求めて推論の口の文脈へ渡し、ガイドを開く口を `AiService` へ渡す。設定の `aiLabel.provider` で推論の口を作り(§15.17.3)、`AiService` を作って配線し、`ai:changed`・`ai:install-progress` を送る。`before-quit` で推論の部品を止める(§15.3.3)。起動の後に、残ったプロセスと作業の置き場の片付けを待たずに始める |
| `main/ipc.ts` | `Backend` | §15.9 の口は `ai/ai-ipc.ts` の `registerAiIpc` が登録する。`Backend` は`siteOpen` の成功で取り回し番号とインスタンスとサイトの組を `AiService` へ渡し、`site:close`・ログイン状態の喪失で実行を取り消す。`instancesRemove` でそのインスタンスのラベルを消す |
| `main/site-session.ts` | `ApiKind` | `readApi` の種類に `images` を足すだけにする(ファイルが 50KB を超えているため)。画像の一覧の読みと `.nvr` の取得は `pano-source.ts` が `PinSource` の `readApi('images')`・`probe`・`fetchTo`(`{storagePath}`)で行い(§15.6.1)、署名付き URL を外へ出さない |
| `main/settings-store.ts`・`shared/bridge-api.ts` | `AppSettings`・`parseSettingsPatch` | `aiLabel`(方式・距離・割合・しきい値・段・推論の口の種類。§15.9.3) |
| `main/test-hooks.ts`・`shared/test-probe.ts` | | §15.11 |
| `shared/result.ts` | `ErrorKind`・理由 | 種別 `inference`(実行を止める)・`skipped`(そのパノラマを飛ばす)と、AI の理由のコード(§15.9.2) |
| `renderer/view/node-decode.ts` | `DecodedNode` | マスクで点を落としたとき、残した点の元の番号の列 `indices` を返す(落とさなければ null) |
| `renderer/view/cloud-view.ts` | | ノードの色の置き換えの受け手 `setPaint`・載っているノードの塗り直し(§15.10.3)。色の元の配列を持ち続ける(§4.3 の CPU の写し) |
| `renderer/view/site-view-controller.ts`・`app/viewport.ts` | | パノラマの印の層と、押して離した位置の判定の配線 |
| `renderer/app/app-shell.ts`・`settings-panel.ts`・`i18n/{ja,en}.json` | | 節・設定の項・文言 |
| `scripts/build.ts` | | `pano-worker.ts` の入口(`dist/main/pano-worker.mjs`)と、復号器の `.wasm` の写し |
| `scripts/package/verify.ts` | `verifyUnpacked` | `.wasm` が配布物にあること、推論の部品の Python とモデルの重みが展開されて置かれていないこと(要件 REQ-159)。同梱の配布物の確かめ `verifyInferenceBundle`(§15.5.6) |
| `scripts/package-win.ts`・`scripts/package/builder-config.ts` | `main`・`builderConfig` | 配置の段で `stageInference`(新規 `scripts/package/inference-bundle.ts`)を呼び、`resources/inference/` を `extraResources` に足す(§15.5.6)。uv は §66.5 |
| `preload/preload.ts`・`shared/ai-api.ts`・`inference-dialog.ts`・`ai-status.service.ts` | `AiBridge` | `aiInstall(op, source?)`・`aiOpenGuide()`(§15.9.1)、同梱の版の操作・古さの問い・ガイドのリンク(機能設計 §14.5.7) |
| `scripts/package-inference.ts` | 新規 | 推論の部品の配布物(§15.5.2)を作る。`manifest.json` のハッシュの一覧を書く |
| `vitest.config.ts`・`package.json` | | 数えない対象(§15.14)。`test:inference`(`uv run pytest`) |

### 15.2. 推論の部品との HTTP の口

本節の口を使うのは推論の口の local の実装(§15.17.4)だけとする。

#### 15.2.1. 本文の形

| 要求 | 要求の本文 | 応答の本文 |
|---|---|---|
| `POST /v1/hello` | JSON `{challenge}`(16 バイトの 16 進) | JSON `{apiVersion, port, pid, form, challenge, serverTime}` |
| `GET /v1/health` | なし | JSON `{state, tier, precision, form, models: [{id, revision, place}], gpuMemoryUsedMiB}`。`state` は `loading`・`idle`・`busy`・`failed`、`place` は `gpu`・`cpu`・`none`(`none` は llama-server を止めたなど GPU にも PC のメモリにも無い)。`gpuMemoryUsedMiB` は推論の部品の起動の直後(モデルを読む前)の空きからの減り(CUDA の空きの量で測り、llama-server の分を含む) |
| `POST /v1/translate` | JSON `{text}` | JSON `{phrase}` |
| `POST /v1/segment` | 枠の形(下記) | 枠の形(下記) |
| `POST /v1/cancel` | JSON `{requestId}` | JSON `{found}` |
| `POST /v1/shutdown` | なし | JSON `{}` |

- JSON の本文は UTF-8 で `Content-Type: application/json`。未知のキーは拒む(形の不正)。
- 枠の形(`Content-Type: application/x-sv-frames`): 印 `SVF1`(ASCII 4 バイト)、見出しの長さ(u32 LE)、見出し(UTF-8 の JSON)、塊の連なり。見出しの `blobs` は塊ごとの `{offset, length}`(塊の連なりの先頭から)で、重ならず隙間なく並び、本文の終わりで尽きる。読み手は印・長さ・並びが合わなければ形の不正とする。
- 切り出しの要求の見出し: `requestId`(正の安全な整数)、`method`(`word`・`sentence`)、`text`、`threshold`、`faceSize`(1,008)、`faces`(面の番号 0〜5 と塊の番号)。塊は面の画像の RGB 8 ビットの行優先の画素(1,008 × 1,008 × 3 バイト)。画像を符号化しないのは、ループバックでは運ぶ量より復号の時間と画質の劣化が効くためである。
- 切り出しの応答の見出し: `requestId`、`tier`、`precision`、`faces`(面ごとに `{face, status, objects, boxesInvalid, boxesOverLimit}`)。`status` は `ok`・`badFormat`・`timeout`・`modelFailed`。`objects` は物ごとに `{score, box?, mask}` で、`box` は文の指示の箱(0〜1000 の正規化)、`mask` は塊の番号。塊は面のマスクの 1 ビットの格子(行優先・上位ビットが先・1 が物。127,008 バイト)。
- 1 面の物は 64 個までとし、超えた分は確からしさの低い順に捨てて `objects` の外に数える(応答の上限 64 MiB に収めるため)。
- 推論の部品は塊の画像をファイルとログに書かない(要件 AC-355)。

#### 15.2.2. 状態のコードとエラー

認証の前の拒否(機能設計 §14.3.4 の表)は署名を付けずに返す。認証が通った要求の応答は、成功も失敗もすべて署名する。

| 状態 | 本文 | 署名 | main の扱い |
|---|---|---|---|
| 200 | 上の応答 | あり | 応答の形を確かめる(機能設計 §14.3.3) |
| 400 | `{error: "badRequest"}` | あり | 実行を止め、推論の部品を異常にする(main の不具合か口の版の食い違い) |
| 409 | `{error: "busy"}` | あり | 実行を止める(main は同時に 1 つしか送らないので、起きれば異常) |
| 503 | `{error: "loading"}`・`{error: "gpuMemory"}`・`{error: "cancelled"}`・`{error: "modelFailed"}` | あり | 読み込み中は待つ。`gpuMemory` は理由 `gpuMemory` で実行を止める。`cancelled` は取り消しの完了 |
| 401・403・413・421・429 | 空 | なし | 署名の無い応答として、推論の部品を止めて異常にする |

- 面ごとの失敗(`badFormat`・`timeout`・`modelFailed`)は 200 の中の `status` で返し、main はそのパノラマを理由 `faceFormat`・`faceTimeout`・`faceModel` で飛ばす。
- 署名が合わない・無い・本文が上限を超える・JSON が読めない・形が合わない応答は、状態のコードに関わらず推論の部品を止めて異常にする(理由 `inferenceResponse`)。
- 例外の文・スタック・指示・画像は本文に載せない。

#### 15.2.3. HMAC

鍵は main が `crypto.randomBytes(32)` で起動ごとに作り、16 進 64 字と改行で標準入力の 1 行目へ書く。

要求のヘッダ:

| ヘッダ | 値 |
|---|---|
| `X-SV-Time` | 時刻(UNIX エポックからのミリ秒、10 進の整数) |
| `X-SV-Nonce` | 使い捨ての値。16 バイトの乱数の 16 進(小文字 32 字) |
| `X-SV-Signature` | 下の署名の 16 進(小文字 64 字) |

要求の正規の文字列は、次の 7 つを改行(`\n`、0x0A)でつないだもの(末尾に改行を付けない)を UTF-8 にしたもの。署名は鍵による HMAC-SHA256。

1. `SV1-REQ`
2. メソッド(大文字)
3. パス(要求の行のままの文字列。クエリを持つ要求は形の不正として 400)
4. `Host` のヘッダの値(送ったままの文字列)
5. `X-SV-Time` の値
6. `X-SV-Nonce` の値
7. 本文の SHA-256 の 16 進(小文字。本文が無ければ空のバイト列の SHA-256)

応答のヘッダは `X-SV-Signature` だけで、正規の文字列は次の 4 つを同じくつないだもの。

1. `SV1-RES`
2. 要求の `X-SV-Nonce` の値
3. 状態のコード(3 桁の 10 進)
4. 応答の本文の SHA-256 の 16 進

- 照合は両側とも時間の一定な比較(Node は `timingSafeEqual`、Python は `hmac.compare_digest`)。16 進の形と長さが違えば比較する前に不一致とする。
- 推論の部品は、HMAC が合ったときだけ使い捨ての値を控える(合わない要求で控えを埋められないため)。控えは直近 60 秒。
- 時刻のずれの補正: `hello` だけは時刻のずれを確かめない(使い捨ての値と HMAC は確かめる)。応答の `serverTime` から main が差を求め、以後の `X-SV-Time` は main の時刻に差を足した値にする。WSL2 の中の時計は休止の後に Windows とずれうるので、ずれで正しい要求が 401 になるのを避けるためである。
- 試験ベクトル `inference/tests/vectors/hmac.json`(鍵・要求の要素・本文・期待する署名、応答も同じ)を、vitest と pytest の両方が読む。片側だけの思い違いを互いの試験で見つけるためで、TS の偽の推論の部品が `hmac.ts` を使い回しても、ベクトルとの照合でずれが出る。

#### 15.2.4. main の送り方

- Node の `http.request` で `127.0.0.1` へ直接送り、`agent: false`(要求ごとに接続)、`Host: 127.0.0.1:<ポート>` を明示する。Electron の `net` と通信専用セッションを通さない(プロキシの設定と `OriginAllowlist` の外にあるループバックで、要求ごとの接続が要るため)。
- 応答の本文の上限は、切り出し 64 MiB、他は 1 MiB。超えたら読みを切って `inferenceResponse` とする。
- 時間切れは、相手の確かめ 5 秒、健康確認 5 秒、訳 60 秒、切り出し 5 分、取り消し 5 秒、停止 5 秒。
- 時間の上限で諦めた要求には、`inference-process.ts` が同じ要求 ID で `/v1/cancel` を送る(応答は待たない。機能設計 §14.3.3)。
- 切り出しは同時に 1 つで、`LocalProvider` がジョブの控えに HTTP の要求 ID を持つ(§15.17.4)。実行の世代は `AiService` が控える。健康確認・取り消しは並べて送る。

### 15.3. 起動・相手の確かめ・停止

状態と遷移の正は機能設計 §14.3.7 の図で、ここには状態ごとの時計と受け付けるもの、遷移の決めごとを書く。

#### 15.3.1. 状態ごとの決めごと

| 状態(`InferenceState`) | 持つもの | 時計 | 受け付けるもの |
|---|---|---|---|
| `stopped` | なし | なし | 要求が要ると `starting` |
| `starting` | 子プロセス・鍵・標準入力 | 準備の行 30 秒、待ち受けの確かめ 5 秒 | なし(要求は待たせる) |
| `hello` | ポート・pid | 5 秒 | なし |
| `loading` | 時刻の差 | 健康確認 1 秒ごと、上限 5 分 | なし |
| `idle` | | 無操作 10 分 | 切り出し・訳 |
| `busy` | 要求 ID | 健康確認 5 秒ごと(2 回続けて応答なしで異常) | 取り消し |
| `cancelling` | 要求 ID | 10 秒 | なし |
| `stopping` | | 停止の応答 5 秒、その後 `kill` | なし |
| `failed` | 理由 | なし | 次の要求で `starting` |

- 子プロセスの `exit` はどの状態でも受け、`stopping` なら `stopped`、他なら `failed` にする。`failed` へ入るときは子プロセスを必ず終わらせ、標準入力を閉じる。
- 段の変更・記録の読み直し・導入のジョブの開始では、`idle` なら止め、`busy` なら実行の後に止める。導入のジョブは推論の部品が `stopped` か `failed` になってから始める。
- 状態が変わるたびに `AiService` が `ai:changed` を送る。renderer へは状態の名前だけを渡し、ポート・pid・鍵を渡さない。
- 子プロセスの環境は許した変数だけで作る(`SystemRoot`・`TEMP`・`TMP`・`PATH`(版の環境の `Scripts` を先頭)・`HF_HOME`・`HF_HUB_OFFLINE=1`・`TRANSFORMERS_OFFLINE=1`・`HF_HUB_DISABLE_TELEMETRY=1`・`PYTHONUNBUFFERED=1`・`PYTHONPATH`(main が版の環境の `src` から組み立てる。アプリの環境の値は使わない)・`CUDA_VISIBLE_DEVICES`・`SV_QWEN_TIMEOUT_SEC`(アプリの環境に在る 1〜5 桁の数字だけ写す。§15.1.3))。アプリの環境を引き継がないので、token や他の資格情報が子に渡らない。WSL2 の形には `SV_QWEN_TIMEOUT_SEC` が渡らず(`WSLENV` を付けない。§15.4)、既定の 300 秒になる。
- 起動したら、導入先の `runtime.json` に pid・形・版・起動の時刻を書き、止めたら消す(§15.3.3 の片付けに使う)。

#### 15.3.2. 起動の順

```mermaid
sequenceDiagram
    participant S as AiService
    participant P as InferenceProcess
    participant C as 子プロセス
    participant L as listen-check
    S->>P: ensureReady(段)
    P->>C: spawn(python -m sv_inference serve --tier n、窓なし)
    P->>C: stdin: 鍵の16進 + 改行(閉じない)
    C-->>P: stdout 1行目: {"sv":"ready","api":1,"port":p,"pid":q}
    P->>L: ポート p の待ち受けを確かめる
    L-->>P: 子の 127.0.0.1:p の1つだけ
    P->>C: POST /v1/hello(challenge、HMAC)
    C-->>P: {port,pid,form,challenge,serverTime}(応答の HMAC)
    P->>P: 署名・port・pid・challenge を照合、時刻の差を控える
    loop 1 秒ごと(上限 5 分)
        P->>C: GET /v1/health
        C-->>P: loading / idle
    end
    P-->>S: idle
```

- 準備の行は 1 行目の 256 バイトまでの JSON で、`api` が配布物の口の版と一致し、`port` が 1024〜65535、`pid` が正の整数でなければ起動の失敗とする。2 行目以降と標準エラーは、行の数だけを数えて捨てる。
- 推論の部品は準備の行を書いた直後に、標準出力の記述子を標準エラーへ付け替える(ライブラリの出力が準備の行の後に混ざっても main が読まないが、Windows のパイプの詰まりを避けるため)。
- Windows で直接の形の待ち受けの確かめは、`Get-NetTCPConnection -State Listen -LocalPort <p>` の結果が `LocalAddress` = `127.0.0.1` で `OwningProcess` = 子の pid の 1 行だけであること。`netstat` は状態の文字列が OS の言語で変わるので使わない。
- 推論の部品は待ち受けの前に、Windows では `SO_EXCLUSIVEADDRUSE` を付け、Linux では `SO_REUSEADDR`・`SO_REUSEPORT` を付けずに `127.0.0.1:0` へ bind する。

#### 15.3.3. 停止と残ったプロセス

- 停止の順: `POST /v1/shutdown`(推論の部品は llama-server を止めてから終わる)→ 5 秒待つ → `kill`(Windows は `taskkill /T /F /PID <pid>`。llama-server を含む子のプロセスの木ごと)→ WSL2 の形は §15.4 の残りの片付け。どの段でも、子の `exit` を見たら `stopped` にする。
- 取り消しの期限: `cancelling` で 10 秒たっても `cancelled` の応答が無ければ停止の順へ進む。プロセスが終われば GPU のメモリが空くので、要件 AC-330 の 30 秒はこの順(10 + 5 秒と片付け)で守る。
- アプリの終了(`before-quit`): 実行を取り消し、停止の順を最大 5 秒だけ待って終わる。終わり切らなくても、推論の部品は標準入力の終わりで自分で止まる。
- 残ったプロセスの片付け(アプリの起動のとき): `runtime.json` があれば、その pid のプロセスが在り、実行ファイルのパスが導入先の版の環境の下にあるときだけ終わらせる(pid の使い回しで別のプロセスを止めないため)。WSL2 の形は §15.4 の `stop-leftover` を流す。終えたら `runtime.json` を消す。

### 15.4. WSL2 の形の起動

決まったスクリプトはディストリビューションの中の `/home/sv/inference/bin/` に置き、導入のとき配布物の `wsl/` から写す。`wsl.exe` には環境変数 `WSL_UTF8=1` を付ける(`wsl.exe` 自身の出力が既定では UTF-16LE になるため)。`WSLENV` は付けない。

| 段取り | コマンド | 確かめ |
|---|---|---|
| 1. 形の判定 | `wsl.exe -d SiteVantage-Inference --exec wslinfo --networking-mode` | 出力が `nat` か `mirrored`。他・失敗は起動を拒む(理由 `wslNetwork`) |
| 2. 起動 | `wsl.exe -d SiteVantage-Inference --cd /home/sv --exec /home/sv/inference/bin/serve <版> <段>` | 準備の行(§15.3.2) |
| 3. 中の待ち受け | `wsl.exe -d SiteVantage-Inference --exec /home/sv/inference/bin/check-listen <ポート>` | 出力が `127.0.0.1:<ポート>` の 1 行だけ(`ss -Hltn` を読む) |
| 4. 外の待ち受け | `listen-check.ts` | NAT の形: そのポートの待ち受けの持ち主が `wslrelay.exe` で、アドレスが `127.0.0.1`・`::1` だけ。ミラーの形: Windows の表にそのポートの待ち受けが無い。転送の待ち受けが現れるまで 0.5 秒ごとに 5 秒まで読み直す |
| 5. 相手の確かめ | `POST /v1/hello` | §15.3.2。`form` が `wsl` |
| 下位のコマンド(`probe`・`verify`・`fetch`) | `wsl.exe -d SiteVantage-Inference --cd /home/sv --exec /home/sv/inference/bin/run <版> <下位のコマンド>…` | `run` が環境を許した変数(`PYTHONPATH`・`HF_HOME`・`fetch` 以外はオフライン、`fetch` だけプロキシ)だけにして版の環境の Python で `sv_inference` を `exec` する |
| 残りの片付け | `wsl.exe -d SiteVantage-Inference --exec /home/sv/inference/bin/stop-leftover` | 推論の部品のプロセス(利用者 `sv` の `sv_inference serve`)と、版の環境の `llama/` の下の `llama-server` を止める |

- 段 4 で他のプロセスの待ち受けが見つかったら、子を止めて段 2 からやり直す(推論の部品は毎回 OS にポートを決めさせるので別のポートになる)。3 回で通らなければ起動の失敗(理由 `portConflict`)。
- `serve` の引数の版は記録の今の版で、`inference-paths.ts` の形の検証を通したものだけを渡す。`serve` は版の環境の Python で `sv_inference serve` を `exec` する。
- main は `wsl.exe` のプロセスを子とし、鍵は `wsl.exe` の標準入力へ書く。`wsl.exe` が終わると中のプロセスの標準入力が閉じ、推論の部品が止まる。
- 停止の `kill` は `wsl.exe` に当て、その後に必ず残りの片付けを流す。

### 15.5. 導入のジョブ

#### 15.5.1. 導入先と記録

置き場は `%LOCALAPPDATA%\SiteVantage\inference`(試験では §15.11 の環境変数で替える)。Windows でない OS(Ubuntu)の既定は `${XDG_DATA_HOME:-~/.local/share}/SiteVantage/inference`(決め方は §29.5 の `platformInferenceRoot`)。

```text
inference/
  install.json   導入の記録
  job.json       進行中のジョブの控え(未完の片付けに使う)
  runtime.json   起動中の推論の部品の控え(§15.3.3)
  versions/<版>/ 配布物の中身と .venv/(作りかけは .incomplete の印のファイル)
  models/        Hugging Face のキャッシュ(HF_HOME)。版をまたいで共有
  wsl/           専用のディストリビューションのディスク
  downloads/     WSL のイメージの一時置き
  python/ uv-cache/  Python の本体と uv のキャッシュ(§66.3)
```

`install.json`(`version: 1`):

| キー | 中身 |
|---|---|
| `current`・`previous` | `{version, form, apiVersion}`(`form` は `native`・`wsl`)。`previous` は null を許す |
| `distro` | `SiteVantage-Inference` か null |
| `models` | モデルの ID → `{revision, licenseName, licenseUrl, consentAt}`。取り終えたモデルだけ |
| `verification` | 版 → `{at, tiers: {段: {precision, secondsPerFace, peakGpuMiB, peakRamMiB}}}`(`peakGpuMiB` は実際の空き VRAM の待機時からの減りの最大) |

`job.json`: `{op, version, form, startedAt, created}`。`created` はジョブが作ったもの(版のフォルダ・ディストリビューション・取り始めたモデル)の列で、作る前に書き足す。

- 記録が読めない・形が違う・`version` が新しいときは、判定を「記録と口」の不成立(理由 `recordBroken`)にし、記録に触れない。消すのは取り除きの操作だけとする。
- 版の切り替えは `install.json` の書き換え 1 回だけで行う(`json-file.ts` の一時ファイルと rename)。

#### 15.5.2. 配布物

配布物は `site-vantage-inference-<版>.zip` の 1 ファイル。`manifest.json` を最上位に持つ。

| `manifest.json` のキー | 中身 |
|---|---|
| `format`・`version`・`apiVersion` | 形式の版(1)・配布物の版・口の版 |
| `files` | 相対パス → SHA-256。`manifest.json` 自身を除く全ファイル |
| `compat` | `native`・`wsl` ごとの互換の表の版(機能設計 §14.2.2) |
| `models` | モデルの表(機能設計 §14.2.3)の行。`id`・`repo`・`revision`・`licenseName`・`licenseUrl`・`gated`・`quant`・`include`・`sizeBytes`。`licenseUrl` は `https://huggingface.co/` か `https://github.com/` で始まるものだけを受ける。`include` は取るファイルの名前の列(GGUF の本体と mmproj。名前に `/`・`\`・`..` を含まない。無ければ全部を取る) |
| `llama` | `native`・`wsl` ごとの llama.cpp の実行ファイル `{tag, url, sha256, cudart?}`。`url` は `https://github.com/ggml-org/llama.cpp/releases/download/` で始まるものだけを受ける。`cudart` は同じリリースの CUDA の実行時の部品 `{url, sha256}`(取得先の規則は `url` と同じ。無ければ取らない。§15.5.9)。`wsl` は null を許す(公式の配布物が無い間。機能設計 §14.15) |
| `samFastMiB` | SAM の速さの段の閾値(実際の空き VRAM、MiB。機能設計 §14.2.3)。配布物の値は 4,608(4.5 GB)。無ければ 7,680(7.5 GB。メモリを抑える前の配布物の値) |
| `tiers` | 段の表。`tier`・`qwen`(モデルの ID)・`residency`(`swap`・`together`)・`gpuMiB`(実際の空き VRAM の閾値)・`ramMiB`(PC のメモリの閾値) |
| `disk` | 環境と一時ファイルの見積もりのバイト数 |
| `wslImage` | Ubuntu 24.04 の WSL のイメージの URL と SHA-256 |

- 基の値: `files`・`version` 以外の値の正は `inference/manifest-base.json`(版は `pyproject.toml` の `[project]` の `version`)。revision・大きさ・llama.cpp と WSL のイメージの URL と SHA-256 は公式の公開の情報(Hugging Face の API・GitHub のリリースの digest・Ubuntu の `SHA256SUMS`)から写す。未定の段 4 と、どの段にも使わないモデル(30B-A3B)は載せない(SAM と見分けられないため)。`disk.env` は lock の wheel の和の 2 倍と llama.cpp の 2 倍を GB に切り上げた値。
- 段の閾値を配布物に持たせ、アプリに持たせない。閾値は実測(機能設計 §14.2.4)で決まり、測り直すたびにアプリを出し直さずに済むためである。今の値は仮置き。
- 展開は Windows の `tar.exe`(System32)に決まった引数で行い、展開の後に、全ファイルが `files` にあり、`files` の全ファイルが在り、ハッシュが合うことを確かめる。余分なファイル・合わないファイルが 1 つでもあれば理由 `packageHash` で止める。
- ハッシュの一覧は中身の壊れを見るだけで、配布物の出所を保証しない(§15.16)。

#### 15.5.3. 段取り

各段は `ai:install-progress` で `{stage, done, total, checks?, models?, versions?, failure?}` を送る。段の名前は `select`・`askOlder`・`extract`・`hash`・`check`・`askCpu`・`env`・`verifyEnv`・`askWsl`・`wslImage`・`wslImport`・`wslSetup`・`selectModels`・`consent`・`fetch`・`verifySample`・`record`・`cleanup`。

| 操作 | 段 |
|---|---|
| 導入 | `select`(源が `file` なら OS のファイルの選択、`bundled` なら同梱の配布物。§15.5.6)→ 源が `file` で選んだ版が同梱の版より古ければ `askOlder` で答えを待つ → `job.json` → `extract`・`hash` → `check`(§15.1.1 の `install-check.ts`)→ `cpuOffer` なら `askCpu` で答えを待ち、`continueCpu` なら版の環境の `manifest.json` の `variant` を `cpu` にする(§17.7.12)→ `env`(§66.3 の `createVenv`(形の lock。GPU を使う形は `requirements-win.lock`、CPU のみの形は `requirements-cpu-win.lock`)、GPU を使う形は `llama.native` と `llama.native.cudart` を `curl.exe` で取って SHA-256 を確かめ `llama/` へ展開。§15.5.9)→ `verifyEnv` → 通らなければ、GPU を使う形は理由を添えて `askWsl` で答えを待ち、CPU のみの形はその理由で止める → `selectModels`・`consent` で答えを待つ → `fetch` → `verifySample` → `record` |
| WSL2 へ切り替え | `askWsl` の答えが WSL2 なら `wslImage`(`curl.exe` で取り、SHA-256 を確かめる)→ `wslImport`(`wsl.exe --import SiteVantage-Inference <導入先>\wsl <イメージ> --version 2`)→ `wslSetup`(`setup-root.sh` を root で、`setup-user.sh` を `sv` で流す。`setup-user.sh` は `llama.wsl` と `llama.wsl.cudart` を取り、SHA-256 を確かめて置く。§15.5.9)→ `verifyEnv` → 以下は導入と同じ |
| 更新 | `select`(導入と同じ)→ 古ければ `askOlder` → `job.json` → `extract`・`hash` → `check` → 今の形で `env` → `verifyEnv` → 足りないモデルだけ `selectModels`・`consent`・`fetch` → `verifySample` → `record`(`current` を新しい版へ、`previous` を旧の版へ) |
| 戻し | `record`(`current` と `previous` を入れ替える)→ `verifyEnv` → 通らなければ入れ替えを戻す |
| 取り除き | 推論の部品を止める → `job.json` → `install.json` を消す → 版のフォルダ・`models/`・`downloads/`・`python/`・`uv-cache/`・`wsl.exe --unregister SiteVantage-Inference` → `job.json` を消す |

- 確かめは 2 つに分ける。`verifyEnv` はモデルを読まずに、import・CUDA の小さな計算と、`llama-server --version` が固定したタグを返し GPU を認めることまでを見る(モデルを取る前に形の可否を決めるため。CPU のみの形は manifest.json と NumPy・Open3D の import だけを見る。§17.7.12)。通らなかったときは子の種別を理由へ写し、`askWsl` の進みと失敗に載せる(§15.5.9)。`verifySample` は機能設計 §14.2.4 の 3・4 を、取ったモデルの段ごとに流し、結果を `verification` に書く。
- 答えを待つ段は `ai:install` の操作 `continueWsl`(WSL2 で続ける)・`continueOlder`(古い配布物で続ける)・`continueCpu`(CPU のみの形で続ける。§17.7.12)と `ai:install-consent`(取るモデルと同意)で進め、`ai:install-cancel` でやめる(§15.9.1)。待つ間に時間切れは置かない。
- `askOlder`: 送る進みは `{stage: 'askOlder', done: 0, total: 1, versions: {picked, bundled}}`。`job.json` を書く前・展開の前に待つので、やめても作った物は無い(片付けの対象が無い)。版の比べ方は `compareInferenceVersions`(数として左から比べる)。
- 源と版の決まり: 源が `bundled` で同梱の配布物が無いときは、ジョブを始めずに `invalidArgument` を返す。版は源に関わらずファイル名から取り、今の版・1 つ前の版と同じなら理由 `manifest` で止める。
- 子プロセスの進みは標準出力の 1 行 4 KiB までの JSON(`{"event":"progress","stage","done","total"}`・`{"event":"result",...}`・`{"event":"error","kind"}`)を読む。標準出力の他の行と標準エラーの行は画面へ渡さず、導入のログにだけ書き、標準エラーの行は段の中の細かい進み(`detail`)の解釈にも通す(§15.5.8)。画面へは `kind` と `detail` の種別と引数だけを渡す。
- token: `fetch.py` を `--repo <repo> --revision <revision>`(`include` があれば続けて `--include <名前>` を名前ごとに)で起動し、token を標準入力の 1 行目で渡して閉じる。`fetch.py` は `huggingface_hub.snapshot_download` の `token` 引数に渡すだけで(`--include` の名前は `allow_patterns` に渡す)、`HF_TOKEN` に置かず、ファイルに書かない。403 は `{"event":"error","kind":"gated"}` で返り、ジョブは SAM 3.1 の取得を止めて理由 `gated` を出す。
- `hf-token.json` は `{version: 1, token: <base64>}` で、値は `safeStorage.encryptString` の結果。暗号化できない環境では書かずメモリにだけ持ち、すでにあるファイルは読まずに消す(§2.2 と同じ扱い)。
- プロキシ: 取得する子(`uv`・`curl.exe`、`wsl.exe` の `setup-*.sh`・`fetch`)にだけ、アプリの環境の `HTTPS_PROXY`・`HTTP_PROXY`・`NO_PROXY` と小文字の形を写す。`wsl.exe` へは `WSLENV` にその名前(`/u`)だけを足して中へ渡す。`serve`・`probe`・`verify` には渡さない。
- 中止: 実行中の子プロセスの木を終わらせ(Windows は `taskkill /T /F`)、§15.5.4 の片付けを流す。`record` の後は中止を受けない。

#### 15.5.4. 未完の片付け

設定の推論の部品の画面を開いたとき(`ai:status` の初回)と、アプリの起動の後に行う。

1. `job.json` が無ければ、`.incomplete` の印のある版のフォルダだけを消して終わる。
2. `job.json` があれば、`created` のうち `install.json` の `current`・`previous` が指さないものを消す(ディストリビューションは `distro` が null のときだけ `--unregister`)。`models` に無いモデルの取りかけも消す。
3. 消し終えたら `job.json` を消す。消せないものは残して次に回す。

#### 15.5.5. 調べと判定

- 調べは `python -m sv_inference probe` を子プロセスで流し(上限 60 秒。WSL2 の形は `wsl.exe` 経由)、標準出力の最後の JSON の行を読む。中身は機能設計 §14.2.7 の列で、`devices`(機器ごとに `{index, name, totalMiB, freeMiB, capability}`。`freeMiB` は `torch.cuda.mem_get_info` の空き)・`driverCuda`・`torch`・`cudaAvailable`・`llama`(`{tag, ok}`)・`ramMiB`・`models`(ID → `{revision, complete}`)。
- `ai-judge.ts` は、調べの結果・`install.json`・`manifest.json` の段の表・設定の段から、機能設計 §14.2.7 の表の順に判定する。理由のコードは §15.9.2。
- 知らせ: 判定が `usable` で、使う機器の `freeMiB` が `samFastMiB` 未満なら、知らせ `notices` に `samSlow` を入れる(判定と理由のコードは変えない)。知らせは能力の問い合わせの `notices`(§15.17.2)を通って `AiStatus.notices` に写る。
- 段の閾値(`tiers` の `gpuMiB`)と比べるのは `freeMiB` で、`totalMiB` と `nvidia-smi` の値は使わない(WSL2 では Windows 側の使用が `nvidia-smi` に出ないため)。
- 使う GPU は `freeMiB` の最も大きい機器で、その番号を `CUDA_VISIBLE_DEVICES` に入れる。
- 調べは、アプリの起動・記録の書き換え・段の設定の変更のときに流す。実行中は流さない。推論の部品が `stopped`・`failed` のときだけ流し(空きを推論の部品の分で減らさないため)、それ以外は止まるのを待ってから流す。`idle` の段の変更と記録の読み直しは §15.3.1 のとおり先に止める。

#### 15.5.6. 同梱の配布物とガイド

組み立て(`package:win`): `scripts/package/inference-bundle.ts` の `stageInference` が、`pyproject.toml` の版と `manifest-base.json` から `packageInference` で zip を作業フォルダの `resources/inference/` に作り、`inference/SETUP.md` を隣へ写す。`builderConfig` の `extraResources` がこれを exe の `resources/inference/` へ置く。

確かめ(`verify.ts` の `verifyInferenceBundle`、項目 `推論の部品`): 置き場に在るのが `site-vantage-inference-<版>.zip`(版は pyproject の版)と `SETUP.md` だけ。zip の `manifest.json` が `parseManifest` に通って版が一致し、`manifest.json` 以外の項目の集合が `files` と一致して各 SHA-256 が合う。重みの拡張子のファイルが無く、`SETUP.md` が zip の中のものとバイト一致する。面張りの見本の基準 `samples/mesh/reference.json` が zip に在る(導入先の `verify mesh-sample` が使う。入力は導入先で作るので組み立てでは作らない。`mesh-infer` の詳細設計 §17.7.12)。

実行のとき(`bundled-package.ts`):

| 置き場 | 同梱の配布物の置き場 | ガイド |
|---|---|---|
| 組み立てた exe(`app.isPackaged`) | `process.resourcesPath` の `inference/` | 同じ置き場の `SETUP.md` |
| 開発のビルド | 無し | `packages/app/inference/SETUP.md` |
| 差し込み口が有効で `SITE_VANTAGE_TEST_INFERENCE_BUNDLE` があるとき(§15.11) | その値 | その値の `SETUP.md` |

- `findBundledPackage(dir)`: 名前が `site-vantage-inference-<版>.zip` のファイルがちょうど 1 つなら `{path, version}`、他は null。`InstallJobDeps.bundled` は呼ぶたびにこれを流し、`AdminInfo.bundledVersion`・`AiStatus.bundledVersion` に版を写す。
- 源が `bundled` の導入・更新は、`select` でファイルの選択を出さずに同梱の配布物を使う。以後の段は源が `file` と同じ。
- `openGuide`: ガイドが無ければ `notFound`。`shell.openPath` が失敗(空でない文字列)なら `shell.showItemInFolder` で在るフォルダを開く。成功の値は `{opened: 'file' | 'folder'}`。差し込み口が有効なときは開かずに試験の記録へ残す。
- renderer の `bundledOffer(installed, current, bundled)`(`shared/ai-api.ts`): 同梱なしは null、未導入は `install`、同梱の版が今の版より新しければ `update`、他は null。

#### 15.5.7. インストールスクリプト

置き場は配布物の `install/`(機能設計 §14.2.8)。配布物を展開した中から流す(1 つ上を配布物とみなす)。引数は `-Models`・`-Ocr`・`-HfTokenStdin`・`-Root`・`-Yes`・`-DryRun`(`install.sh` は `--models` などの同じ名前と、`--form native|wsl`・`--record <install.json>`・`--continue-job`)。PowerShell の 2 つは `common.ps1` を読み込み、5.1 と 7 の両方で動く書き方に限る。

| スクリプト | 段取り |
|---|---|
| `install.ps1` | 共通の 1〜4 → `versions\<版>\` へ写して `.incomplete` → `uv venv`・`uv pip sync requirements-win.lock`(§66.6)→ `llama.native` を取り SHA-256 を確かめて展開 → 共通の 5〜7 |
| `install-wsl.ps1` | 共通の 1〜3 → `job.json`(作るなら `distro` を含む)→ `versions\<版>\` へ写す → 無ければ `wslImage` を取って確かめ、`wsl.exe --import`、`setup-root.sh` を root で → `install.sh --form wsl --record <Windows の install.json> --continue-job` を `sv` で |
| `install.sh` | 共通の 1〜4 → `wsl/setup-user.sh`(`llama.wsl`)→ 共通の 5〜7 |

1. 配布物の確かめ(`verifyPackageFiles` と同じ規則)。外れたら何もしない。`variant` が `cpu` の配布物(§17.7.12)は画面から入れる旨を出して止める。
2. 導入先: `runtime.json`・`job.json`(`--continue-job` で同じ版と形のものを除く)があれば止める。`install.json` が読めなければ止め、在れば更新(今の版・1 つ前の版と同じ版なら止める)。
3. 計画(版・導入先・形・取るモデルとライセンス・URL)を出す。`--dry-run` はここで終わる(書かず通信しない)。`--yes` が無ければ訊く(既定は「いいえ」)。
4. `job.json` を §15.5.1 の形で書き、作る物を作る前に `created` へ足す。
5. `verify env`。通らなければ止める。OCR は `uv`(PowerShell)か `wsl/setup-ocr.sh` で作る。
6. モデルごとに `fetch`(token は標準入力の 1 行目)。`gated` は SAM だけを諦める。取ったモデルの段ごとに `verify sample --tier <n>`、続けて `verify bim` を 1 回(§18.7.11)、OCR は `verify ocr`。
7. `install.json` を §15.5.1 の形で置き換えて書き(`current` の `variant` は `gpu`、`previous` は前の `current`)、`.incomplete` と `job.json` を消す。途中で止まれば残し、§15.5.4 の片付けに任せる。

- モデルは `--models` の ID だけを取り、同意とみなす(無ければ対話、`--yes` だけなら取らない)。token は `--hf-token-stdin` の 1 行目か画面に出さない入力で受け、変数にだけ持つ。
- 子の環境とプロキシはアプリと同じ(§15.3.1・§15.5.3)。
- 導入先の既定はアプリと同じ。`setup-user.sh`・`setup-ocr.sh` は `SV_INFERENCE_BASE`(既定 `/home/sv/inference`)を置き場にする。
- 試験は `install/tests/` の bash(偽の `setup-user.sh` と Python。記録は `readInstallRecord` で読む)。

#### 15.5.8. 段の中の進み・経過・導入のログ

要件 REQ-1090、機能設計 §14.2.5 の進みの見せ方とログ。部品は `main/ai/install-detail.ts`(標準エラーの行の解釈と送りすぎの抑え)・`main/ai/install-log.ts`(ログのファイル)と、`install-job.ts` の `#runChild`・`#emit`・`installLogPath`。

- 進みの形: `AiInstallProgress` に任意の `detail?: {kind, name?, sizeMiB?, done?, total?, percent?}` を足す。`kind` は `AI_INSTALL_DETAIL_KINDS`(下表)。`name` は 1〜80 字の英数字・`.`・`_`・`-`・`+`、`sizeMiB` は 0 以上の有限の数(小数 1 桁)、`done`・`total` は 0 以上の整数で `done ≤ total`、`percent` は 0〜100。preload の `isAiInstallProgress` は `detail` があれば `isAiInstallDetail` で形を確かめ、知らない鍵・形の違う値の知らせを渡さない。
- 送り方: `detail` 付きの進みは、今の段(`run.stage`)と最後に送った `done` / `total` に添えて送る(段は変えない)。段の進み(`#emit`)は `detail` を持たない(画面は細かい進みの行を消す)。
- 子の種類(`installToolOf(command, args)`): コマンドの名前が `uv`・`uv.exe` なら uv、`curl.exe` なら curl、`tar.exe` なら tar、`wsl.exe` で引数に `setup-<英小文字>.sh` があれば script、他は other(推論の部品の下位のコマンドなど。細かい進みを作らない)。
- 起こした直後(`startDetail`): tar は `{kind: 'extract'}`、curl は `{kind: 'fetchFile', percent: 0}`、script は `{kind: 'script', name: <スクリプトの名前>}`(パスは載せない)。
- 標準エラーの読み: 標準出力と同じく 1 行 4 KiB までで、`\n` に加えて `\r` でも区切る(curl の進みのため)。空の行は捨てる。子ごとに `InstallDetailReader` と `DetailThrottle` を 1 つ作る。
- curl.exe の引数: `--silent` を外して `--progress-bar` にし、`--show-error` は残す(`--fail --location --progress-bar --show-error --proto =https --output <先> <URL>`)。

| 子 | 読む行(uv 0.13 の端末の無いときの形) | `detail` |
|---|---|---|
| uv(`uv venv`) | `Downloading cpython-<…> (download) (<数><単位>)` | `python`(`name` は cpython の名前、`sizeMiB`) |
| uv | `Using CPython <版>`・`Creating virtual environment at: <パス>` | `venv`(パスは載せない) |
| uv(`uv pip sync`) | `Resolved <n> package(s) in …` | `resolve`(`total: n`) |
| uv | `Downloading <名前> (<数><単位>)` | `download`(`name`・`sizeMiB`・`done` = 取り終えた数・`total` = 取り始めた数) |
| uv | ` Downloaded <名前>` | `download`(取っている物が残ればいちばん新しく始めた物の名前と大きさ、無ければ取り終えた物の名前。始めていない物は数えない) |
| uv | `Building <名前> …` | `prepare`(`name`) |
| uv | `Prepared <n> package(s) in …` | `install`(`total: n`。これから入れる) |
| uv | `Installed <n> package(s) in …` | `installDone`(`done`・`total` = n) |
| curl | `\r` で区切った 1 区切りの末尾の `<数>%`(`,` の小数も読む) | `fetchFile`(`percent` は切り下げた整数) |
| script | uv の行(スクリプトの中の uv が出せば) | uv と同じ |

- 単位は `B`・`KiB`・`MiB`・`GiB`(と `KB`・`MB`・`GB`)を MiB へ直す。色の印(ESC `[` …)は外して読む。表に無い行(`Uninstalled …`・` + <名前>==<版>`・`error: …`・curl の `curl: (n) …` など)は細かい進みにしない。
- 送りすぎの抑え(`DetailThrottle`): 直前に送った物と同じ `detail` は送らない。`fetchFile` は、直前に送った `percent` より 1 以上大きく、かつ 250 ms 以上たったときだけ送る。100 は必ず送る。
- 経過: renderer の `AiStatusService` が、段の変わった進みを受けた時刻を `stageSince` に覚え(同じ段の進み・細かい進みでは変えない。導入・更新を始めると消す)、`InferenceDialog` が 1 秒ごとの時計との差を `formatElapsed`(mm:ss、1 時間からは h:mm:ss)で出す。main は時刻を送らない。
- 画面: 進みの行は `aiLabel.install.running`(段・done・total)・`aiLabel.install.elapsed`(`inference-elapsed`)・「ログを開く」(`inference-log-open`)。その下に `detail` があれば `aiLabel.install.detail.<kind>`(`inference-progress-detail`。引数は `detailMessage` が作る `name`・`size`(小数 1 桁)・`done`・`total`・`percent`、欠けた引数は `?`・0)。導入の進行中でなく失敗の文があるときは、その下に「ログを開く」を出す。
- ログのファイル(`InstallLog`): 導入のジョブ(導入・更新・戻し・取り除き)を始めるときに、導入先の `logs/install-<yyyyMMdd-HHmmss>.log`(その PC の時刻)を追記で開く。開く前に `logs/` の `install-*.log` を名前の順で古い物から消し、新しい 1 本を含めて 10 本までにする。開けなければログ無しで続ける(書けなくなったら以後は書かない)。
- ログの行: `<ISO 8601 の時刻> <見出し> <本文>`。見出しは `job`(操作と源)・`stage`(段と `done/total`。段が変わったとき・0 と終わりのとき・`total` が 100 以下のとき。`hash` のファイルごとの進みは書かない)・`spawn`(コマンドと引数を空白でつないだもの。標準入力に渡す token は書かない)・`stdout`(JSON の事象でない行)・`stderr`(標準エラーの行。curl の進みの区切りは書かない)・`exit`(`code=<終了コード>` と `error=<kind>`、起こせなければ `spawn failed`)・`fail`(失敗の段と理由のコード)・`end`。本文の改行は空白にし、4 KiB を超えれば切り、`hf_[A-Za-z0-9]{10,}` の形は `hf_***` に伏せる。合計が 8 MiB に届くと打ち切りの 1 行を書いて以後は書かない。
- 開く口: `ai:open-install-log`(引数なし。`AiBridge.aiOpenInstallLog(): Promise<Result<void>>`、preload は `ipcRenderer.invoke` するだけ)。`AiService.openInstallLog` は `LocalAdmin.installLogPath()`(この起動で最後に開いたログが在ればそれ、無ければ `logs/` の最も新しい `install-*.log`、無ければ null)を問い、null なら `notFound`、在れば `AiServiceDeps.showInstallLog(path)`(main.ts が `shell.showItemInFolder` を渡す。試験の差し込み口では開かずに `ai:open-install-log` の事象を記録する)。LocalAdmin が場所を返せない・`showInstallLog` が無ければ `unsupported`。
- 範囲の外: アプリの外のインストールスクリプト(§15.5.7)の進みとログは変えない。

#### 15.5.9. 確かめの理由と CUDA の実行時の部品

Windows で直接の形の確かめ(`verify env`)に通らないとき、画面にその理由を出す。理由を出さないと、利用者は WSL2 へ切り替えるかを判断できず、開発者も原因を切り分けられない(2026-11-07 のユーザーの報告で、問いの文の理由が空だった)。あわせて、確かめに通らない主な原因だった CUDA の実行時の部品と SAM 3.1 の依存を導入で取る。

| 子の種別(`verify.py` の `verify_env`) | 見るもの | 理由のコード | 文言の例(`aiLabel.reason.*`) |
|---|---|---|---|
| `torch` | PyTorch の import | `verifyTorch` | PyTorch を読み込めません。 |
| `cuda` | `torch.cuda.is_available()` と小さな計算 | `verifyCuda` | CUDA で計算できません(GPU のドライバを確かめてください)。 |
| `sam` | `import sam3` | `verifySam` | SAM 3.1 のコードを読み込めません。 |
| `llamaMissing` | `llama/llama-server(.exe)` が在り、`--version` が動いて版を返す | `verifyLlamaMissing` | llama.cpp の llama-server が無いか、動きません。 |
| `llamaTag` | `manifest.json` の `llama.<形>.tag` が読め、`--version` の版と一致する | `verifyLlamaTag` | llama.cpp の版が配布物の固定した版と合いません。 |
| `llamaCuda` | `--list-devices` に `CUDA` がある | `verifyLlamaCuda` | llama.cpp が CUDA の GPU を認めません(CUDA の実行時の部品を確かめてください)。 |
| `manifest`(CPU のみの形) | `manifest.json` が読める | `manifest` | 配布物の目録を読めません。 |
| `meshDeps`(CPU のみの形) | NumPy と Open3D の import | `verifyOpen3d` | Open3D(メッシュ化の部品)を読み込めません。 |

- 写し方: `install-job.ts` の `VERIFY_ENV_REASONS` が種別を理由へ写し(`verifyEnvReason`)、表に無い種別は、理由のコードそのもの(`manifest`)ならそのまま、他(`failed` など)は `verifyFailed` にする。子の種別は `parseChildLine` の形(英字だけ、32 字まで)に合わせる(`open3d` は数字を含むので `meshDeps` にした)。`#sidecar` は写しの表を任意で受け、`verifyEnv` の子にだけ渡す(他の子の種別の写しは変えない)。
- `#verify` は通れば null、通らなければ理由を返す。導入で GPU を使う形の native が通らなければ `{stage: 'askWsl', done: 0, total: 1, failure}` を送って答えを待つ。画面(`inference-dialog.ts`)は今までどおり `failure` を `aiLabel.reason.<コード>` で引いて `aiLabel.install.askWsl` の `{reason}` に入れる(理由が無ければ文は句点で終わる)。WSL2 へ切り替えた後・更新・戻し・CPU のみの形の失敗は、`verifyFailed` でなくその理由で止まる(CPU のみの形は WSL2 にしても中身が変わらないので `askWsl` を出さない。§17.7.12)。
- CUDA の実行時の部品: llama.cpp の CUDA 向けの公式の配布物は、本体と CUDA の実行時の部品(`cudart-…`。cudart・cuBLAS・cuBLASLt)に分かれる。Windows の本体の `ggml-cuda.dll` は実行時に読み込まれる CUDA の部品で、CUDA Toolkit の無い PC では `cudart64_12.dll`・`cublas64_12.dll`・`cublasLt64_12.dll` を見つけられずに読み込めず、`--list-devices` に `CUDA` が出ない(`llamaCuda`)。b12063 の資産で確かめた形: Windows の `cudart-llama-bin-win-cuda-12.4-x64.zip`(391,443,627 バイト。名前にタグが無い)は最上位にフォルダが無く DLL 3 つが並ぶ。Linux の `cudart-llama-b12063-bin-ubuntu-cuda-12.8-x64.tar.gz`(594,370,106 バイト)は最上位に 1 つのフォルダを持ち `libcudart.so.12`・`libcublas.so.12`・`libcublasLt.so.12` が入る。Ubuntu の本体の tar.gz は `libggml-cuda.so` を持つが cudart を含まず、WSL2 のディストリビューション(`setup-root.sh`)も CUDA の実行時を入れないので、WSL2 の形にも渡す。
- `#envNative`: 本体を展開した後、`cudart` があれば `downloads/cudart-<タグ>.zip` へ同じ `#download`(`curl.exe` と SHA-256)で取り、同じ `tar.exe` の引数で `llama/` へ展開して zip を消す。`env` の段の進みは 0〜3 / 3 のまま(取得と展開は 2 と 3 の間)。ハッシュが合わなければ `envFailed`。
- `#wslSetupUser`: `setup-user.sh` に `<本体の URL> <SHA-256>` と `<cudart の URL> <SHA-256>` の 2 組を渡す(スクリプトは組をいくつでも受け、どれも最上位のフォルダを外して `llama/` の直下へ平らに置く)。CPU のみの形と `llama.wsl` の無い配布物は組を渡さない(以前は `none none` を渡していて、スクリプトが URL の形で止まっていた)。`setup-user.sh` は共有ライブラリの版の名前のシンボリックリンク(`libllama.so.0` → `libllama.so.0.8.0` など)もファイルと一緒に写す(以前は `-type f` だけを写していて、`llama-server` が SONAME の `libllama.so.0` などを見つけられない恐れがあった。実機では未確認)。
- アプリの外からの導入: `install.ps1` は本体の後に `cudart` を取って同じ `llama\` へ展開する。`install.sh` は manifest の `llama.wsl` と `cudart` の 2 組を `setup-user.sh` に渡す。
- SAM 3.1 の依存: 固定したコミットの `sam3` は `import sam3` のときに `model_builder` → `sam3_video_inference` → `sam3_tracker_utils` → `model/edt.py` と辿って `import triton` を行う(`edt.py` の先頭。囲いの無い import)。公式の `triton` は Windows の配布物を持たないので、`requirements-win.lock` に Linux の lock の `triton==3.8.0` と同じ版の `triton-windows==3.8.0.post29`(PyPI。`triton` の名前で import できる)を足す。足さなければ Windows で直接の形は必ず `sam` で落ちる。
- 試験: 単体試験は `test-unit/ai-install-native.yml`(UT-7950〜)。Windows の実機での確かめ(cudart を足した native の `verify env` が通ること、`triton-windows` で `import sam3` が通ること)は E2E とあわせて後で行う(タスク 20261107-site-vantage-install-native-verify の §2)。
