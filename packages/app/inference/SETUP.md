# SiteVantage の推論の部品 — 取得とセットアップのガイド

SiteVantage の AI のラベル付け(SAM 3.1 と Qwen3-VL によるパノラマの物の切り出し)とプレートの読み取り(Qwen3-VL と PaddleOCR)は、利用者の PC に別に入れる「推論の部品」で動きます。このガイドは、推論の部品を取得して使えるようにするまでの手順を 1 か所にまとめたものです。

推論の部品は 3 つから成ります。

- 推論の部品のプログラム(配布物 `site-vantage-inference-<版>.zip`、約 0.5 MB): Python のソース、版を固定した依存の一覧、導入と確かめのスクリプト、見本の画像、このガイド。Windows のアプリ(exe)と Ubuntu のアプリ(AppImage・.deb)に 1 つ同梱しています。
- 実行の環境(Python 3.12・PyTorch の CUDA 版・llama.cpp・PaddleOCR、数 GB): 同梱しません。導入のときに公式の配布元から取り、ハッシュを確かめて置きます。
- モデルの重み(SAM 3.1・Qwen3-VL・PaddleOCR のモデル): 同梱しません。導入のときに Hugging Face の公式のリポジトリから、固定した版(revision)で取ります。SAM 3.1 は利用条件への同意と Hugging Face の token が要ります。

値(版・取得先・ハッシュ・段の閾値)の正は、配布物の最上位の `manifest.json` です。このガイドの値は版 0.1.0 の配布物のもので、配布物が新しくなると変わることがあります。

## 目次

- 1. 必要な PC
- 2. アプリの画面から入れる
- 3. インストールスクリプトで入れる
- 4. 手作業で入れる
- 5. モデルの取得
- 6. 確かめ
- 7. 更新・戻し・取り除き
- 8. よくある問題
- 9. Ubuntu の PC で使う

## 1. 必要な PC

| 項目 | 条件 |
|---|---|
| OS | Windows 10 22H2 か Windows 11(x64) |
| GPU | NVIDIA の GPU で、計算能力 7.5 以上(Turing の世代(RTX 20 系)以降)。動作を確かめた範囲は下の「対応する GPU」 |
| ドライバ | CUDA 12.6 以上に対応する NVIDIA のドライバ(560 以上) |
| VRAM | 8 GB 以上を推奨。6 GB でも SAM は通常の速さで動く(RTX 2060 で確かめた。下表) |
| PC のメモリ | 16 GB 以上 |
| ディスク | 導入先のドライブに、実行の環境の見積もり 6 GB と一時ファイル 1 GB に、選んだモデルの大きさ(下表)を足した空き |
| WSL2(使うときだけ) | WSL 2.x。Windows 側の NVIDIA のドライバが WSL2 へ GPU を渡すこと(WSL2 の中に Linux 用の NVIDIA のドライバを入れない) |

段は、使う Qwen3-VL の大きさです。アプリは調べのときに測る実際の空き VRAM(CUDA の空きの量)と PC のメモリで、使える段を決めます。

| 段 | Qwen3-VL | 実際の空き VRAM | PC のメモリ |
|---|---|---|---|
| 1 | 2B(Q8_0) | 3.5 GB 以上 | 16 GB 以上 |
| 2 | 4B(Q4_K_M) | 4.5 GB 以上 | 16 GB 以上 |
| 3 | 8B(Q4_K_M) | 7 GB 以上 | 16 GB 以上 |

- SAM 3.1 は重みが 3.4 GB で、GPU に置くのは待機のとき約 2.2 GB、使うときのピークが約 3.9 GB です(全体の注意を分けて計算し、語の部分は語の特徴を求める間だけ GPU に置きます)。実際の空き VRAM が 4.5 GB 未満の GPU でも使えますが、GPU のメモリから共有メモリへはみ出して遅くなります(1 枚に十数秒)。アプリはこのとき「この GPU では SAM が遅くなります」と知らせます。
- SAM と Qwen3-VL は 1 つずつ GPU に載せるので、必要な VRAM は和ではなく大きいほうです。
- RTX 2060(6 GB)は段 2 まで、段 3 は空きが足りず選べません。

対応する GPU(版 0.1.0、2026-11-29 の時点):

| GPU | 扱い |
|---|---|
| RTX の系列で VRAM 6 GB 以上(RTX 2060 以上) | 対応。下限の RTX 2060(6 GB)で確かめています(WSL2 の形) |
| GTX 16 系の 6 GB(GTX 1660・1660 SUPER・1660 Ti) | 未確認。導入はできますが、切り出しの結果が正しいかを実機で確かめていません |
| VRAM 4 GB 以下の GPU(GTX 1650 など)、計算能力 7.5 未満の GPU(GTX 10 系以前) | 対象外 |

- GTX 16 系は計算能力が 7.5 なので、アプリの導入の前の点検と起動のたびの調べを通ります。ただし、半精度(fp16)の計算で結果が崩れる報告のある系列で、SAM 3.1 は BF16 で計算するため、実機で結果を確かめるまで対応に入れていません。試すときは、導入の後に §6 の `verify sample` を流し、基準の結果と合うかを見てください。
- VRAM 4 GB 以下の GPU は、アプリの調べを通ることがあっても、動作を確かめていません。

モデルの大きさ(取る量):

| モデル | 取得先 | 大きさ | 申請 |
|---|---|---|---|
| SAM 3.1 | `facebook/sam3.1`(`sam3.1_multiplex.pt`) | 3.5 GB | 要(同意と token) |
| Qwen3-VL-2B | `Qwen/Qwen3-VL-2B-Instruct-GGUF`(本体 Q8_0 と mmproj Q8_0) | 2.3 GB | 不要 |
| Qwen3-VL-4B | `Qwen/Qwen3-VL-4B-Instruct-GGUF`(本体 Q4_K_M と mmproj Q8_0) | 3.0 GB | 不要 |
| Qwen3-VL-8B | `Qwen/Qwen3-VL-8B-Instruct-GGUF`(本体 Q4_K_M と mmproj Q8_0) | 5.8 GB | 不要 |
| PaddleOCR(プレートの読み取り) | `PaddlePaddle/PP-OCRv5_mobile_det`・`PP-OCRv5_server_rec`・`PP-LCNet_x1_0_textline_ori` | 合わせて約 0.1 GB | 不要 |

推論の部品は、Windows で直接動かす形を第一にします。Windows で直接の形の確かめに通らないとき(SAM 3.1 の公式の実装が Windows で動かないなど)は、WSL2 の中に専用のディストリビューション `SiteVantage-Inference` を作って動かします。

## 2. アプリの画面から入れる

アプリの設定の「推論の部品」の「管理」を押すと、推論の部品のダイアログが出ます。このガイドは、ダイアログの「導入のガイドを開く」からも開けます。

### 2.1. 同梱の版で入れる(ふつうはこちら)

1. ダイアログの「同梱の版で導入(<版>)」を押します。ファイルを選ぶ必要はありません。
2. アプリが同梱の配布物を展開し、中身のハッシュを確かめ、導入の前の点検(OS・GPU とドライバ・PC のメモリ・ディスク・WSL2)を行います。満たさない項目があれば、その項目が出て導入は始まりません。
3. 実行の環境(Python 3.12・PyTorch・llama.cpp と CUDA の実行時の部品)を作り、確かめます。Windows で直接の形の確かめに通らないときは、通らなかった理由と一緒に「WSL2 で導入する」「やめる」を訊かれます(理由ごとの対処は §8)。点検で GPU とドライバだけを満たさないときは「CPU のみで導入する」が出ます。押すと同じ配布物から PyTorch・SAM 3.1・llama.cpp を含まない環境を作り、Open3D が読み込めるかだけを確かめます(WSL2 へ切り替えるかは訊きません)。
4. 取るモデルの一覧が出ます。モデルごとに取得先・ライセンスの名前と原文の URL・大きさを確かめ、同意するモデルにチェックを入れて「同意して取得」を押します。同意しないモデルは取りません。
5. SAM 3.1 を取るときは、先にダイアログの「Hugging Face の token」に token を入れて「保存」を押しておきます(token の作り方は §5.2)。token は OS の仕組みで暗号化して保存され、画面に出ません。
6. モデルを取った後、見本の画像で推論を試し、結果を記録して終わります。

アプリを新しい版にしたときに、同梱の版が導入済みの版より新しければ「同梱の版に更新(<版>)」が出ます。

### 2.2. 配布物のファイル(zip)で入れる

アプリより新しい推論の部品の配布物を受け取ったときや、差し替えるときに使います。

1. 配布物 `site-vantage-inference-<版>.zip` を、配る側の決めた経路(社内の配布の場所など)から受け取ります。
2. ダイアログの「配布物を選んで導入」(導入済みなら「配布物を選んで更新」)を押し、zip を選びます。
3. 選んだ zip の版がアプリに同梱の版より古いときは、両方の版と「同梱の版を勧めます」が出ます。「この配布物で続ける」か「やめる」を選びます。
4. 以後は §2.1 の 2〜6 と同じです。

配布物のハッシュの一覧は中身の壊れを見るもので、配布物の出所を保証しません。配る側の経路を信じられる配布物だけを使ってください。

## 3. インストールスクリプトで入れる

アプリの画面を使えない場面(管理者がまとめて入れる・アプリを開く前に入れておく・WSL2 を手で整えたい)のための、アプリの外から入れるスクリプトです。配布物の `install\` にあります。アプリと同じ導入先(`%LOCALAPPDATA%\SiteVantage\inference`)・同じ導入の記録の形で入れるので、入れた後はアプリが導入済みとして扱います。

配布物の zip は、受け取ったものか、アプリに同梱のもの(アプリを一度起動した後の `%LOCALAPPDATA%\site-vantage\app-<番号>\resources\inference\site-vantage-inference-<版>.zip`)を使います。zip を任意のフォルダへ展開し、展開したフォルダの中で流します。

共通の決まり:

- 既定は、何をするか(版・導入先・形・取るモデルと取得先とライセンス・llama.cpp やイメージの URL)を出して、続けるかを訊きます。`-Yes`(`install.sh` は `--yes`)で訊かずに進めます。
- `-DryRun`(`--dry-run`)は、何をするかを出すだけで、何も書かず、通信もしません。初めに一度流して計画を確かめてください。
- 取るモデルは `-Models <ID,...>`(`--models`)で書きます。書いた ID は、計画に出すライセンスへの同意とみなします。書かなければモデルごとに訊きます(`-Yes` だけのときはモデルを取らず、環境だけを作ります)。ID は `sam3.1`・`qwen3-vl-2b`・`qwen3-vl-4b`・`qwen3-vl-8b` です。
- プレートの読み取りの OCR も入れるときは `-Ocr`(`--ocr`)を付けます。
- SAM 3.1 は、同意(ID を書くか対話で y)と Hugging Face の token の両方があるときだけ取ります。token は画面に出さない入力で訊くか、`-HfTokenStdin`(`--hf-token-stdin`)で標準入力の 1 行目から読みます。token はファイル・環境変数・ログに書きません。token が無ければ SAM 3.1 は取らずに続けます。
- アプリが推論の部品を動かしている・アプリの導入が進んでいるときは何もせずに止まります。アプリを閉じてから流してください。途中で止まった導入の残りは、アプリの設定の「推論の部品」を開くと片付きます。

### 3.1. Windows で直接(install.ps1)

要るもの: [uv](https://docs.astral.sh/uv/)(PATH に在ること)。Windows の `curl.exe` と `tar.exe` は Windows 10 以降に入っています。

```powershell
cd C:\work\site-vantage-inference-0.1.0
# 計画を確かめる
powershell -ExecutionPolicy Bypass -File .\install\install.ps1 -Models qwen3-vl-4b,sam3.1 -Ocr -DryRun
# 入れる(token は画面に出さない入力で訊かれる)
powershell -ExecutionPolicy Bypass -File .\install\install.ps1 -Models qwen3-vl-4b,sam3.1 -Ocr
```

### 3.2. WSL2 で(install-wsl.ps1 と install.sh)

`install-wsl.ps1` は、専用のディストリビューション `SiteVantage-Inference` を作るところまで(Ubuntu 24.04 の WSL のイメージを取って SHA-256 を確かめ、`wsl.exe --import` し、中に利用者 `sv` を作る)を Windows の側で行い、中の段取り(版の環境・確かめ・モデルの取得・記録)は `install.sh` を `sv` で流して任せます。既定のディストリビューションにはしません。

```powershell
powershell -ExecutionPolicy Bypass -File .\install\install-wsl.ps1 -Models qwen3-vl-4b,sam3.1 -DryRun
powershell -ExecutionPolicy Bypass -File .\install\install-wsl.ps1 -Models qwen3-vl-4b,sam3.1
```

- `-HfTokenStdin` は `-Yes` と一緒に使います(確認を標準入力で受けられないため)。例: `Get-Content .\token.txt | powershell -File .\install\install-wsl.ps1 -Models sam3.1 -HfTokenStdin -Yes`(token のファイルは使い終えたら消してください)。
- Ubuntu の PC では、`install.sh` を直接流します(§9.4)。

## 4. 手作業で入れる

スクリプトが使えない環境のための手順です。スクリプトと同じことを順に行います。どこかで失敗したら、作りかけの `versions\<版>\` を消してからやり直してください。

### 4.1. 導入先のフォルダの形

```text
%LOCALAPPDATA%\SiteVantage\inference\
  install.json      導入の記録(アプリが読む)
  versions\<版>\    配布物の中身・.venv\・llama\・ocr\.venv\
  models\           モデルの重み(Hugging Face のキャッシュの形。HF_HOME)
  wsl\              WSL2 の専用のディストリビューションのディスク(WSL2 の形のときだけ)
  uv-cache\         uv のキャッシュ
```

### 4.2. 配布物を置く

1. zip を `versions\<版>\` へ展開します(`tar.exe -x -f site-vantage-inference-<版>.zip -C <導入先>\versions\<版>`)。
2. 中身を確かめます: `manifest.json` の `files` の全ファイルが在り、`Get-FileHash -Algorithm SHA256` の値が `files` の値と一致し、余分なファイルが無いこと。`install.ps1 -DryRun` を流すと同じ確かめを行います。

### 4.3. Python の環境(uv・Python 3.12・PyTorch の CUDA 版)

```powershell
cd <導入先>\versions\<版>
uv venv --python 3.12 --cache-dir <導入先>\uv-cache .venv
uv pip sync requirements-win.lock --python .venv\Scripts\python.exe --cache-dir <導入先>\uv-cache
```

`requirements-win.lock` は PyTorch 2.14.1 の CUDA 12.6 向けの公式の配布物(SHA-256 付き)と、SAM 3.1 の公式のコード(GitHub の facebookresearch/sam3 のコミット f1647e8 のアーカイブ、SHA-256 付き。git は要りません)を含み、版を固定しています。WSL2 と Linux では `requirements-linux.lock` を使います。

### 4.4. llama.cpp

`manifest.json` の `llama.native`(WSL2 と Linux は `llama.wsl`)の `url` から公式の配布物を取り、`sha256` と一致することを確かめてから `versions\<版>\llama\` へ展開します。

```powershell
curl.exe --fail --location --proto =https --output llama.zip <manifest の llama.native.url>
(Get-FileHash llama.zip -Algorithm SHA256).Hash.ToLower()   # manifest の llama.native.sha256 と比べる
tar.exe -x -f llama.zip -C <導入先>\versions\<版>\llama
curl.exe --fail --location --proto =https --output cudart.zip <manifest の llama.native.cudart.url>
(Get-FileHash cudart.zip -Algorithm SHA256).Hash.ToLower()   # manifest の llama.native.cudart.sha256 と比べる
tar.exe -x -f cudart.zip -C <導入先>\versions\<版>\llama
```

版 0.1.0 では、Windows は `llama-b12063-bin-win-cuda-12.4-x64.zip`(SHA-256 `e259b36002d9f20c8ac4238f0a043e614c43d32f533888c61bf0da34cba4924f`)、WSL2 と Linux は `llama-b12063-bin-ubuntu-cuda-12.8-x64.tar.gz`(SHA-256 `ae079baa6b9707fca197641080d365d6b5022218c8ea84b3edf726dcf89bff57`)です。公式の CUDA の配布物は、本体と CUDA の実行時の部品(`cudart-...`。cudart・cuBLAS)に分かれています。`manifest.json` の `llama.<形>.cudart` が実行時の部品を持ち、アプリの導入とインストールスクリプトは本体と一緒に取って同じ `llama` のフォルダへ展開します(CUDA Toolkit の無い PC でも GPU を使えます)。版 0.1.0 の実行時の部品は、Windows が `cudart-llama-bin-win-cuda-12.4-x64.zip`(SHA-256 `8c79a9b226de4b3cacfd1f83d24f962d0773be79f1e7b75c6af4ded7e32ae1d6`。最上位にフォルダが無く DLL が並ぶ)、WSL2 と Linux が `cudart-llama-b12063-bin-ubuntu-cuda-12.8-x64.tar.gz`(SHA-256 `2d6e5c5c2e9f20ebd030e1d1b7dd7deace25a849b4b601d3d5cf5fdfe19d11c1`。最上位のフォルダの中身を `llama` の直下へ平らに置く)です。導入の確かめで「llama.cpp が CUDA の GPU を認めません」と出たときは、`llama` のフォルダに `cudart64_12.dll`・`cublas64_12.dll`・`cublasLt64_12.dll`(Linux は `libcudart.so.12` など)があるかを見てください。

### 4.5. PaddleOCR(プレートの読み取りを使うときだけ)

```powershell
cd <導入先>\versions\<版>
uv venv --python 3.12 --cache-dir <導入先>\uv-cache ocr\.venv
uv pip sync ocr\requirements-win.lock --python ocr\.venv\Scripts\python.exe --cache-dir <導入先>\uv-cache
```

版は paddlepaddle 3.2.2(CPU 版)・paddleocr 3.7.0・paddlex 3.7.2 です。

### 4.6. 導入の記録(install.json)

モデルを取り(§5)、確かめ(§6)に通ったら、`<導入先>\install.json` を次の形で UTF-8 で書きます。アプリはこれを読んで導入済みとして扱います。形が違うと、アプリは「記録を読めない」として扱い、記録に触れません。

```json
{
  "version": 1,
  "current": { "version": "0.1.0", "form": "native", "apiVersion": 1 },
  "previous": null,
  "distro": null,
  "models": {
    "qwen3-vl-4b": { "revision": "1cd86afb9a95c410a6038ab3b40d8b578c892266", "licenseName": "Apache-2.0", "licenseUrl": "https://huggingface.co/Qwen/Qwen3-VL-4B-Instruct-GGUF", "consentAt": "2026-11-04T00:00:00.000Z" }
  },
  "verification": {
    "0.1.0": { "at": "2026-11-04T00:00:00.000Z", "tiers": { "2": { "precision": "bf16", "secondsPerFace": 1.5, "peakGpuMiB": 4000, "peakRamMiB": 9000 } } }
  },
  "ocr": null
}
```

- `form` は `native`(Windows で直接)か `wsl`。WSL2 の形では `distro` を `"SiteVantage-Inference"` にします。
- `models` は取り終えたモデルだけを書き、`revision`・`licenseName`・`licenseUrl` は `manifest.json` の `models` の行の値、`consentAt` は同意した日時(ISO 8601)です。
- `verification` の値は `verify sample` の結果の行(§6)の値です。
- OCR を入れたら `"ocr": { "version": "<版>", "models": ["PP-OCRv5_mobile_det", "PP-OCRv5_server_rec", "PP-LCNet_x1_0_textline_ori"] }` とし、3 つのモデルを `models` にも書きます。

## 5. モデルの取得

### 5.1. Qwen3-VL・PaddleOCR

推論の部品の取得のコマンドで、`manifest.json` の `models` の行の `repo`・`revision`・`include` を渡して取ります。token は標準入力の 1 行目で渡します(申請の要らないモデルは空の行)。

```powershell
cd <導入先>\versions\<版>
$env:HF_HOME = "<導入先>\models"
$env:PYTHONPATH = "<導入先>\versions\<版>\src"
"" | .venv\Scripts\python.exe -m sv_inference fetch --repo Qwen/Qwen3-VL-4B-Instruct-GGUF --revision 1cd86afb9a95c410a6038ab3b40d8b578c892266 --include Qwen3VL-4B-Instruct-Q4_K_M.gguf --include mmproj-Qwen3VL-4B-Instruct-Q8_0.gguf
```

進みと結果は標準出力の JSON の行(`{"event":"progress",...}`・`{"event":"result",...}`・`{"event":"error","kind":...}`)で出ます。第三者が量子化した GGUF は使いません。

### 5.2. SAM 3.1(利用条件への同意と token)

SAM 3.1 の重みは、Hugging Face で利用の申請をして承認されたアカウントでだけ取れます。

1. Hugging Face のアカウントを作り、サインインします。
2. https://huggingface.co/facebook/sam3.1 を開き、ライセンス(https://huggingface.co/facebook/sam3.1/blob/main/LICENSE)を読んで、ページの申請の欄から利用を申請します。承認されると、そのページからファイルが見えるようになります。
3. Hugging Face の設定の「Access Tokens」で、読み取り(Read)の token を作ります。
4. token をアプリのダイアログの「Hugging Face の token」に保存するか、インストールスクリプトに渡します。手作業では、取得のコマンドの標準入力の 1 行目に渡します(`--repo facebook/sam3.1 --revision daa63191845a41281374e725f4c9e51c7a824460 --include sam3.1_multiplex.pt`)。token をコマンド行・環境変数(`HF_TOKEN` を含む)・ファイルに置かないでください。

承認が無いアカウントでは、取得のコマンドが `{"event":"error","kind":"gated"}` を返し、アプリとスクリプトは SAM 3.1 を取らずに承認が要ることを出します。

### 5.3. オフラインの PC へ重みを持ち込む

モデルの重みは Hugging Face のキャッシュの形(`models\hub\models--<組織>--<名前>\snapshots\<revision>\<ファイル>`)で置きます。

1. インターネットにつながる PC で、同じ版の配布物で §5.1・§5.2 の取得を流します(`HF_HOME` を持ち出すフォルダにします)。
2. `HF_HOME` の下の `hub\models--...` のフォルダを、そのままオフラインの PC の `<導入先>\models\hub\` へ写します。
3. 実行の環境(§4.3〜§4.5)の導入には、PyTorch・llama.cpp・PaddleOCR の公式の配布元への通信が要ります。オフラインの PC は、環境を作る間だけつなぐか、プロキシ(§8)を通してください。モデルを取らずに環境だけを作るには、インストールスクリプトを `-Yes` だけで(`-Models` を書かずに)流します。
4. §6 の確かめを流し、§4.6 の記録を書きます(スクリプトで環境を作ったときは、記録はスクリプトが書いています。持ち込んだモデルの行を `models` に足してください)。

導入を終えた PC は、インターネットから切り離しても推論の部品を使えます(実行の間は外へ通信しません)。

## 6. 確かめ

推論の部品の確かめのコマンドを、取得の機能を止めて流します。

```powershell
cd <導入先>\versions\<版>
$env:HF_HOME = "<導入先>\models"; $env:HF_HUB_OFFLINE = "1"; $env:PYTHONPATH = "<導入先>\versions\<版>\src"
.venv\Scripts\python.exe -m sv_inference verify env
.venv\Scripts\python.exe -m sv_inference verify sample --tier 2
.venv\Scripts\python.exe -m sv_inference verify ocr
```

- `verify env`: モデルを読まずに、PyTorch と SAM のコードの import・CUDA の小さな計算・`llama-server --version` が固定したタグ(b12063)を返し GPU を認めることを確かめます。
- `verify sample --tier <段>`: 同梱の見本の画像(1,008 × 1,008 px の面 6 枚)を、その段の載せ方と精度で切り出し、基準の結果と比べます(物ごとの切り出しの IoU 0.95 以上、物の数と箱の数の一致)。結果の行に精度・1 面の時間・ピークの GPU のメモリ・PC のメモリが出ます。取ったモデルの段ごとに流します。
- `verify ocr`: 見本のプレートを OCR で読み、期待の文字列がそろうかを確かめます。
- `verify mesh-sample`: 合成の部屋の見本の入力をその場で作り(版の環境の `work` に一時に作り、終わったら消します)、面張りして同梱の基準 `samples/mesh/reference.json` と比べます(面の数が基準の ±1%、膜の割合と距離の中央値が上限以下)。CPU のみの形の導入では `verify sample` の代わりにこれが流れます。数十秒かかります。
- アプリでは、起動のたびに調べ(GPU・ドライバ・PyTorch・llama.cpp・モデルのそろい)が流れ、設定の画面と AI のラベル付けの節に判定と理由が出ます。

## 7. 更新・戻し・取り除き

- 更新: アプリの「同梱の版に更新」か「配布物を選んで更新」。新しい版の環境を別に作り、足りないモデルだけを取り、確かめに通ってから切り替えます。途中で失敗しても前の版のまま使えます。インストールスクリプトで新しい版を流しても同じく更新になります(今の版が 1 つ前の版になります)。
- 戻し: アプリの「前の版に戻す」。今の版と 1 つ前の版を入れ替えて確かめ、通らなければ元に戻します。戻せるのは 1 つ前の版までです。
- 取り除き: アプリの「取り除く」。推論の部品を止め、記録・版の環境・モデルの重み・WSL2 の専用のディストリビューション(`wsl.exe --unregister SiteVantage-Inference`)を消します。ラベルと Hugging Face の token は残ります(token はダイアログの「消す」で別に消せます)。
- 手作業で取り除くときは、アプリを閉じてから `<導入先>` のフォルダを消し、WSL2 の形なら `wsl.exe --unregister SiteVantage-Inference` を流します。

## 8. よくある問題

- WSL2 の中の `nvidia-smi` が「ほとんど使っていない」と出るのに、段が下がる・SAM が遅いと出る: WSL2 の中の `nvidia-smi` は Windows 側の使用を出しません。開発の PC(RTX 2060、6,143 MiB)の実測では、`nvidia-smi` の使用が 14 MiB でも CUDA の空きは 5,105 MiB でした。アプリの段と SAM の速さの判定は CUDA の空きの量で行います。ブラウザや他の GPU を使うアプリを閉じると空きが増えます。
- 確かめの理由ごとの対処: 「PyTorch を読み込めません」は版の環境の作り直し(導入し直し)、「CUDA で計算できません」は次の項目のドライバの確かめ、「SAM 3.1 のコードを読み込めません」は版の環境の `triton-windows`(Windows)・`triton`(Linux)が入っているかの確かめ、「llama.cpp が CUDA の GPU を認めません」は §4.4 の CUDA の実行時の部品が `llama` のフォルダにあるかの確かめ、「Open3D(メッシュ化の部品)を読み込めません」は CPU のみの形の版の環境の作り直しです。
- `verify env` が通らない: 多くは CUDA とドライバの組み合わせの問題です(コンテナの中の Codex のサンドボックス `bwrap` の失敗とは別の話です)。Windows の `nvidia-smi` の右上の「CUDA Version」が 12.6 以上で、ドライバが 560 以上かを確かめ、古ければ NVIDIA のドライバを更新します。WSL2 の形では、Windows 側のドライバだけを入れ、WSL2 の中に Linux 用の NVIDIA のドライバや CUDA のドライバを入れないでください(WSL2 の中で `nvidia-smi -L` が GPU を返すことを確かめます)。
- WSL2 の形で、SAM 3.1 の箱からの切り出しのマスクに小さな穴が残る: 専用のディストリビューションを、C コンパイラを入れない前の版(2026-11-29 より前の配布物)で作った PC です。動作はしますが、穴を埋める処理が省かれます。アプリを閉じてから、PowerShell で `wsl.exe -d SiteVantage-Inference -u root -- apt-get update` と `wsl.exe -d SiteVantage-Inference -u root -- apt-get install -y --no-install-recommends gcc libc6-dev` を流すと入ります(外への通信が要ります)。取り除いて入れ直しても入ります。
- Qwen3-VL の問いが時間切れになる: 1 回の問いの時間切れは既定 300 秒です。遅い PC では、アプリを起動する前に環境変数 `SV_QWEN_TIMEOUT_SEC` に 30〜1,800 の秒を置くと延ばせます(範囲の外の値は無視されます)。WSL2 の形では中へ渡らず、既定の 300 秒になります。llama-server の初回の読み込みは 1〜2 分かかることがあります。
- プロキシの内側の PC: アプリを起動するシェル(または Windows のユーザーの環境変数)に `HTTPS_PROXY`(と `HTTP_PROXY`・`NO_PROXY`)を設定します。アプリの画面からの導入とインストールスクリプトは、取得する子(uv・curl.exe・WSL2 の準備のスクリプト・モデルの取得)にだけプロキシの変数を渡します(WSL2 へは `WSLENV` で名前を足して渡します)。推論の部品の実行(推論)には渡しません。
- 「申請の承認が要ります」と出る: §5.2 の申請が承認されていないか、別のアカウントの token です。承認の後に流し直すか、アプリの画面から取り直します。
- 「推論の部品が動いています」「途中で止まった導入があります」でスクリプトが止まる: アプリを閉じます。途中で止まった導入の残りは、アプリの設定の「推論の部品」を開くと片付きます。
- 配布物の中身がハッシュの一覧と合わない: 配布物の zip を展開し直すか、取り直してください。展開したフォルダにファイルを足したり書き換えたりしても合わなくなります。

## 9. Ubuntu の PC で使う

SiteVantage は Ubuntu 22.04 / 24.04(x64)でも動きます。配布物は AppImage(1 ファイル)と .deb の 2 つで、中身は同じです。

### 9.1. 起動する(AppImage)

```bash
chmod +x site-vantage-0.1.0-linux-x86_64.AppImage
./site-vantage-0.1.0-linux-x86_64.AppImage
```

- FUSE 2(`libfuse2`)は要りません(FUSE 2 に頼らない形で作っています)。カーネルの FUSE が使えない環境(コンテナ・一部の仮想マシン)では「Cannot mount AppImage」と出て止まります。そのときは `--appimage-extract-and-run` を付けて起動するか(一時フォルダへ展開して起動し、終わると消します)、`--appimage-extract` で `squashfs-root/` へ展開して `squashfs-root/AppRun` を起動します。
- 設定やキャッシュは `~/.config/site-vantage/` に置かれます。
- 端末やエディタ(VS Code など)から起動して環境変数 `ELECTRON_RUN_AS_NODE` が残っていても、起動の包みが外すので画面が出ます。

### 9.2. 起動する(.deb)

```bash
sudo apt install ./site-vantage_0.1.0_amd64.deb
site-vantage            # またはアプリのメニューの site-vantage
```

`/opt/site-vantage/` に入ります。取り除くときは `sudo apt remove site-vantage` です。

### 9.3. サンドボックスと「--no-sandbox で起動します」の知らせ

Chromium(アプリの画面の部品)は、画面のプロセスを OS の機能で閉じ込める「サンドボックス」を使います。Ubuntu 24.04 は、AppArmor の設定(`kernel.apparmor_restrict_unprivileged_userns=1`)でこの機能を制限しているため、AppImage はそのままではサンドボックスを使えません。

- AppImage は起動のたびにサンドボックスを使えるかを確かめ、使えないときだけ外して起動し、端末に「site-vantage: この環境では Chromium のサンドボックスを使えないので --no-sandbox で起動します」と出します。アプリの側の守り(画面から OS の機能に触れさせない・外部のページを開かない・決めた通信先にだけ通信する)は変わりません。root で起動したときも外します。
- 外さずに使うには、.deb を使ってください。.deb は入れるときに AppArmor のプロファイル(`/etc/apparmor.d/site-vantage`)を置き、サンドボックスを使えるようにします。
- AppImage のままで外さずに使うには、管理者が AppImage の置き場のパスに対して名前空間を許す AppArmor のプロファイルを置くか、`kernel.apparmor_restrict_unprivileged_userns=0` にします(PC 全体の守りが弱まるので、管理者の判断で行ってください)。
- 自分で `--no-sandbox` を付けて起動したときは、確かめずにそのまま起動します。

### 9.4. 推論の部品を入れる

Ubuntu では、アプリの画面からは推論の部品を入れられません(「この OS では導入できません」と出ます)。インストールスクリプト `install.sh` で入れます。入れた後はアプリが導入済みとして扱います。

要るもの:

- GPU を使うとき: NVIDIA の GPU と、Ubuntu の NVIDIA のドライバ(`nvidia-smi` が GPU を返すこと。§1 の計算能力とドライバの条件)。
- `python3-venv` と `curl`(`sudo apt install python3-venv curl`)。Python 3.12 は導入のときに uv が取ります。
- `gcc` と `libc6-dev`(`sudo apt install gcc libc6-dev`)。SAM 3.1 が、箱から切り出したマスクの小さな穴を埋める処理を、初めて使うときに PC の上でコンパイルします。無くても動きますが、穴埋めが省かれ、マスクに小さな穴が残ります。

同梱の配布物の取り出し:

```bash
# AppImage から
./site-vantage-0.1.0-linux-x86_64.AppImage --appimage-extract 'resources/inference/*'
ls squashfs-root/resources/inference/            # site-vantage-inference-<版>.zip と SETUP.md
# .deb を入れた PC では
ls /opt/site-vantage/resources/inference/
```

入れる:

```bash
mkdir -p ~/work/sv-inference && cd ~/work/sv-inference
unzip <上の置き場>/site-vantage-inference-0.1.0.zip
bash install/install.sh --models qwen3-vl-4b,sam3.1 --ocr --dry-run   # 計画を確かめる
bash install/install.sh --models qwen3-vl-4b,sam3.1 --ocr             # 入れる
```

- 導入先の既定は `~/.local/share/SiteVantage/inference`(`XDG_DATA_HOME` を設定していればその下)で、アプリも同じ場所を見ます。`--root` で替えるとアプリからは見えなくなるので、ふつうは替えません。
- 引数・確認・token の扱いは §3 の共通の決まりと同じです。§4.1 の導入先のフォルダの形・§6 の確かめは、パスの区切りを `/`、Python を `.venv/bin/python` に読み替えます。
