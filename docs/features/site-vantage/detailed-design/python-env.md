<!-- detailed-design.md のパーツ(§66 Python の環境(共通の作り方))。節番号(§)は通し番号。目次: ../detailed-design.md -->

## 66. Python の環境(共通の作り方)

機能設計は functional-design.md §66(functional-design/python-env.md)、要件は REQ-1034。Python で動く部品(推論の部品 §15、CAD 変換の部品 §67)の環境を、同梱の uv で導入先の木の中に作る共通の仕組みを置く。部品は導入先・venv・lock を渡すだけで、uv の決め方・環境変数・手順・失敗の扱いはここに閉じる。単体試験は UT-7100〜UT-7119(TS)・UT-W3020〜UT-W3024(シェル)の `design_ref` が本章の § を指す。

### 66.1. ファイル構成

| ファイル | 新規・変更 | 責務(持たないもの) |
|---|---|---|
| `src/main/python-env/pyenv-paths.ts` | 新規 | uv と Python の置き場の決め方(§66.2)。純関数(在るかの確かめは注入) |
| `src/main/python-env/pyenv-builder.ts` | 新規 | `createVenv`・`uvEnv`(§66.3)。子の起こし方・プロキシ・中止は持たない |
| `src/main/python-env/pyenv-check.ts` | 新規 | `checkUv`(§66.4)。点検の行の組み立ては持たない |
| `scripts/fetch-uv.ts`・`scripts/package/uv-bundle.ts` | 新規 | uv の取得・照合・展開 `ensureUv` と CLI、同梱 `stageUv`・確かめ `verifyUvBundle`(§66.5) |
| `scripts/package/uv-license/` | 新規 | uv の `LICENSE-MIT`・`LICENSE-APACHE`(固定の版のタグの原文。uv の配布物に入っていないためコミットする) |
| `src/main/ai/install-job.ts` | 変更 | `#envNative` と `#ocrEnv` の native の枝が `createVenv` を呼ぶ。取り除きの消す物に `python/`・`uv-cache/` を足す |
| `src/main/ai/install-check.ts` | 変更 | native の形で行 `uv`(`checkUv`。理由 `noUv`)を足す。`CheckDeps` に `uv` |
| `src/main/ai/inference-paths.ts` | 変更 | `InferencePaths` の `uvCache` を `pythonEnvDirs` から取り、`python` を足す |
| `src/main/main.ts`・`ai/provider/local-provider.ts` | 変更 | `uvCommand` を求めて推論の口の文脈から `InstallJobDeps.uvCommand` へ渡す |
| `src/shared/ai-api.ts` | 変更 | `AI_INSTALL_REASONS` に `noUv`(§15.9.2)。文言は辞書の `aiLabel` |
| `scripts/package-win.ts`・`package-linux.ts`・`package/builder-config.ts` | 変更 | 配置の段で `stageUv`、`extraResources` に `uv`、確かめに `verifyUvBundle`(§1.6・§29.2・§29.3) |
| `inference/install/install.ps1`・`inference/wsl/setup-user.sh`・`setup-ocr.sh` | 変更 | §66.6 |
| `package.json`・`.gitignore` | 変更 | `fetch-uv` の script。`tools/uv/` を除外 |

`python-env/` を `ai/` の外に置くのは、CAD 変換の部品(§67)が推論の部品の module を import せずに使えるようにするためである。`ai/` の側は `python-env/` を import し、逆向きの import は持たない。

### 66.2. 置き場と uv の決め方(`pyenv-paths.ts`)

| 関数 | 入力 | 返す |
|---|---|---|
| `bundledUvPath` | `{packaged, resourcesPath, appRoot, platform}` | 組み立て済みなら `<resourcesPath>/uv/uv(.exe)`、開発なら `<appRoot>/tools/uv/<platform>/uv(.exe)`(`fetch-uv` が置く)。`.exe` は `platform === 'win32'` のとき |
| `uvCommand` | `bundledUvPath` の入力 + `exists?`(既定 `existsSync`) | 組み立て済みなら `bundledUvPath` を常に返す(無くても PATH に落ちない。無いことは点検が `noUv` で捉える)。開発なら在れば `bundledUvPath`、無ければ `'uv'`(PATH) |
| `pythonEnvDirs` | `root`(部品の導入先) | `{python: <root>/python, uvCache: <root>/uv-cache}` |
| `venvPython` | `venv`・`platform` | Windows は `<venv>\Scripts\python.exe`、他は `<venv>/bin/python` |

`main.ts` は `bundledPlace` と同じ所・同じ `appRoot` で `uvCommand` を 1 回求める。試験の差し込み口は uv の決め方を変えない(単体試験は `InstallJobDeps.uvCommand` に偽の命令を入れる)。

### 66.3. 環境の作成(`pyenv-builder.ts`)

`createVenv({uv, root, venv, lock, run, platform?, afterVenv?})`:

1. `env = uvEnv(root)`(下表)。`cwd = dirname(venv)`。
2. `run(uv, ['venv', '--python', '3.12', venv], {cwd, env})`。終了コードが 0 でなければ `{ok: false, reason: 'envFailed'}`。
3. `afterVenv?.()`(進みの報告に使う)。
4. `run(uv, ['pip', 'sync', lock, '--python', venvPython(venv, platform ?? process.platform)], {cwd, env})`。0 でなければ `{ok: false, reason: 'envFailed'}`。
5. `{ok: true}`。

| 環境変数 | 値 |
|---|---|
| `UV_PYTHON_INSTALL_DIR` | `pythonEnvDirs(root).python` |
| `UV_CACHE_DIR` | `pythonEnvDirs(root).uvCache` |
| `UV_NO_CONFIG` | `1` |
| `UV_PYTHON_PREFERENCE` | `only-managed` |

- `run` の契約: `(command, args, {cwd, env}) => Promise<number | null>`(終了コード。起こせなければ null を返すか reject)。`env` は足す分だけで、呼び手が許した変数(§15.3.1)・プロキシ(§15.5.3)と合わせる。中止は呼び手が `run` の reject で表し、`createVenv` はそれを包まずに通す。
- `lock` は絶対パス。`--cache-dir` と `--python-preference` の引数は使わない(置き場は環境変数だけで決める。機能設計 §66.1)。
- 既に `venv` が在っても消さない(`uv venv` が作り直す)。作りかけの片付けは呼び手(§15.5.4 の `.incomplete`)が持つ。

`install-job.ts` は `run` を `#runChild` の終了コードに当て(環境は `#baseEnv(uv, true)` に `env` を重ねる)、`{ok: false}` を `StageFail('envFailed')` にする。進みは `afterVenv` で `env` の 1/3 を送る。`uv venv`・`uv pip sync` の標準エラーの行は `#runChild` が導入のログに書き、段の中の細かい進み(Python の本体の取得・依存の解決・取っているパッケージと取得の数・入れている数)にして送る(§15.5.8)。

### 66.4. uv の点検(`pyenv-check.ts`)

`checkUv({uv, run, timeoutMs?})`: `run(uv, ['--version'])`(install-check の `RunLike`)が `timeoutMs`(既定 `UV_CHECK_TIMEOUT_MS` = 10,000)のうちに終了コード 0 で返れば null、起こせない・0 以外・時間切れは `'noUv'`。例外を外へ出さない。版の値は見ない(開発の PATH の uv は版を問わないため)。

`runInstallCheck` は `input.form === 'native'` のときだけ、行 `disk` の後に行 `uv` を足す(WSL2 の形はディストリビューションの中の uv を使い、アプリの uv を使わない)。理由のコードは 1 つ(`noUv`)で、組み立て済みと開発を分けない。
- 時間切れは待つのをやめるだけで子は止めない(`RunLike` に中止の口が無いため。`uv --version` は通常すぐ終わる)。

### 66.5. uv の同梱(`scripts/fetch-uv.ts`・`uv-bundle.ts`)

| 定数 | 値 |
|---|---|
| `UV_VERSION` | `0.13.7` |
| `UV_ASSETS` | `win32` → `uv-x86_64-pc-windows-msvc.zip`、`linux` → `uv-x86_64-unknown-linux-gnu.tar.gz` |
| 取得元 | `https://github.com/astral-sh/uv/releases/download/<UV_VERSION>/<資産>` と、同じ名前に `.sha256` を付けたもの |

`ensureUv({appRoot, platform, fetchFn, run, log})`:

1. `tools/uv/<platform>/` の印のファイル `.uv-version`(`<版> <資産の SHA-256>`)が今の定数と合い、実行ファイルが在れば何もしない。
2. `.sha256`(sha256sum の形。`parseShasums` で読む)と資産を、Electron の取得と同じキャッシュの根の下の `uv/<版>/` へ取る(`.part` に書いて rename)。資産の SHA-256(`sha256File`)が合わなければ `PackageError`。キャッシュに在る資産も照合する。
3. zip は `extractZipEntries` で `uv.exe` だけを、tar.gz は `tar -xzf` で一時フォルダへ開いて `uv-x86_64-unknown-linux-gnu/uv` だけを取り、`tools/uv/<platform>/` に置く(Linux は 0755)。`uvx` などは置かない。
4. 印のファイルを最後に書く(途中で止まったら 1 で取り直す)。

CLI: `node scripts/fetch-uv.ts [--platform win32|linux]`(既定は動いている OS)。終了コード 0 は置いた・置いてあった、1 は取得・照合・展開の失敗(標準エラーに 1 行)。

`stageUv(appRoot, work, platform)`: `ensureUv` の後、`tools/uv/<platform>/uv(.exe)` と `uv-license/` の 2 つの文を `<work>/resources/uv/` へ写す。`builderConfig` の `extraResources` に `resource('uv', 'uv')` を足し、`linuxBuilderConfig` は同じ値を継ぐ。

`verifyUvBundle`(項目 `uv`): 展開済みの `resources/uv/` に在るのが実行ファイル 1 つとライセンスの 2 つだけ、実行ファイルが OS の形(Windows は `readPeMachine` が x64、Linux は `readElfMachine` が x64 で実行の権限あり)で、SHA-256 が `tools/uv/<platform>/` の物と一致する。外れは他の項目と一緒に集める。
- CLI の入口は `fetchUvCli(argv, deps)`(`--platform win32|linux`。省くと動いている OS。取得の口を注入でき、終了コードを返す)。`package.json` の script `fetch-uv` がこれを呼ぶ。

### 66.6. アプリの外と WSL2

| スクリプト | uv | 変更 |
|---|---|---|
| `install.ps1`(native) | PATH の `uv` | `uv` を流す前に `$env:UV_PYTHON_INSTALL_DIR`・`UV_CACHE_DIR`・`UV_NO_CONFIG`・`UV_PYTHON_PREFERENCE` を §66.3 の値(`<Root>\python`・`<Root>\uv-cache`)で置き、`--cache-dir` を外す。冒頭の「要るもの」の文はそのまま |
| `setup-user.sh`・`setup-ocr.sh`(WSL2 と `install.sh` の native) | `$SV_INFERENCE_BASE/uv-env/bin/uv`(今までどおり。`uv==0.13.7` を pip で入れる) | 既にある `UV_CACHE_DIR` に並べて `UV_PYTHON_INSTALL_DIR="$base/python"`・`UV_NO_CONFIG=1`・`UV_PYTHON_PREFERENCE=only-managed` を export する |

`install.sh` は環境を `setup-user.sh`・`setup-ocr.sh` に任せるので自身は変えない。`uv-env/` は uv を入れるための venv で、PC の `python3` を参照するが、版の環境はそれを参照しない。

### 66.7. 共存と取り除き

- 既に在る版の環境(`pyvenv.cfg` が uv の既定の置き場の Python を指すもの)は作り直さず、`install.json` の形も変えない。判定は今までどおり `probe`・`verifyEnv` が見る。新しい版の環境を作るときから `python/` を参照する。
- uv の既定の置き場(`%APPDATA%\uv`・`~/.local/share/uv`・`~/.cache/uv`)にアプリは触れない。
- 取り除き(§15.5.3)は消す物の列を `versions/`・`models/`・`downloads/`・`python/`・`uv-cache/` にする。機能設計 §66.8 の「導入先の中の物を消す」を満たすためで、今までは `uv-cache/` が残っていた。更新で古い版を消すときは `versions/<版>/` だけを消す。
- 導入先を動かすと版の環境は `python/` を見失う。`probe` の失敗として判定に出るので別の検出は足さない。

### 66.8. 捨てた案

- `--cache-dir` などの引数で置き場を渡す: `uv venv` が Python の本体を取る先を引数で変えられず、環境変数で揃えるほうが漏れが無い。
- uv をアプリの導入の段で PC へ取る: 取得元の照合をアプリの実行時に持つことになり、オフラインの PC で導入できない。組み立てで固定の版を照合して同梱する。
- 部品ごとに `pyenv-*` を写す: CAD 変換の部品と推論の部品で環境変数と手順が食い違う元になるため、`src/main/python-env/` に 1 つ置く。

### 66.9. 対応関係

| 機能設計 | 実装 | 単体試験 |
|---|---|---|
| §66.1・§66.3 | `pyenv-paths.ts`(`pythonEnvDirs`・`venvPython`)・`pyenv-builder.ts`(`createVenv`・`uvEnv`)・`install-job.ts` | UT-7100〜UT-7119 |
| §66.2 | `pyenv-paths.ts`(`bundledUvPath`・`uvCommand`)・`scripts/fetch-uv.ts`・`uv-bundle.ts`・`builder-config.ts` | UT-7100〜UT-7119 |
| §66.5 | `pyenv-check.ts`・`install-check.ts`・`shared/ai-api.ts` | UT-7100〜UT-7119 |
| §66.6 | `install.ps1`・`setup-user.sh`・`setup-ocr.sh` | UT-W3020〜UT-W3024 |
| §66.7・§66.8 | `install-job.ts`(取り除き) | UT-7100〜UT-7119 |

### 66.10. 既知の制約

- `fetch-uv` の照合は同じ所から取る `.sha256` との突き合わせで、取得の壊れは見るが配布物の出所は保証しない(Electron の取得 `ensureVerified` と同じ扱い)。
- 同梱の uv の分だけ exe・AppImage・.deb が大きくなる(上限 `SITE_VANTAGE_PACKAGE_MAX_MB` の内に収める)。
