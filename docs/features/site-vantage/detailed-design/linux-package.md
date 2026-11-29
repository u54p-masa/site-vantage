<!-- detailed-design.md のパーツ(§29 Ubuntu 向けの実行形式)。節番号(§)は通し番号。目次: ../detailed-design.md -->

## 29. Ubuntu 向けの実行形式

機能設計 §28 を実装の単位へ落とす。要件は §3.28(REQ-480〜REQ-486)。Windows の組み立て(§1.6)の部品を OS の引数で使い回し、Linux に固有のもの(electron-builder の Linux の設定・起動の包み・AppImage と .deb の確かめ)を足す。

### 29.1. ファイル構成

| ファイル | 新規・変更 | 役割 |
|---|---|---|
| `scripts/package-linux.ts` | 新規 | 入口(`npm run package:linux`)。配線だけで、判定は `scripts/package/` の部品に置く。終了コード 0 は `release/` に AppImage と .deb を置いた、1 はそれ以外 |
| `scripts/package/linux-config.ts` | 新規 | `linuxBuilderConfig`(electron-builder の Linux の設定)・`appImageName`・`debName`・`LINUX_ARTIFACT_EXTRAS` |
| `scripts/package/linux-launcher.ts` | 新規 | 起動の包みを展開済みフォルダの写しへ入れる `installLauncher`(`site-vantage` → `site-vantage-bin` の改名と包みの書き込み) |
| `scripts/package/site-vantage-launcher.sh` | 新規 | 起動の包みの本体(POSIX sh。機能設計 §28.2) |
| `scripts/package/fetch.ts` | 変更 | `electronArtifact` に OS の引数(`'win32'`・`'linux'`、既定 `'win32'`)を足す |
| `scripts/package/stage.ts` | 変更 | `createBuildInfo` の入力に `target`(既定 `win32-x64`)を足す |
| `scripts/package/verify.ts` | 変更 | `readElfMachine` を足し、`verifyUnpacked` に `platform`(既定 `'win32'`)を足す。`verifyAppImage`・`verifyDeb` を足す |
| `src/main/ai/inference-paths.ts` | 変更 | 導入先の既定を `platformInferenceRoot` に集め、`inferenceRoot` と `main.ts` がこれを使う |
| `src/main/main.ts` | 変更 | `defaultInferenceRoot` を `platformInferenceRoot` に替える |
| `inference/install/install.sh` | 変更 | native の導入先の既定を §29.5 と同じ順にする |
| `inference/SETUP.md` | 変更 | Ubuntu での使い方(起動・FUSE・サンドボックス・同梱の取り出し・`install.sh`)の節を足す |
| `package.json` | 変更 | `package:linux`・`package:all` |

### 29.2. 組み立ての段取り(`package-linux.ts` の `main`)

1. `process.platform === 'linux'` かつ `process.arch === 'x64'` でなければ `PackageError`。`parsePackageOptions`(Windows と同じ)。`readElectronVersion`。`createBuildInfo({ …, target: 'linux-x64' })`。
2. 作業フォルダ `.package/work-linux/` を作り直し、`scripts/build.ts --production` を流す。
3. `ensureVerified(electronArtifact(cacheRoot, 版, 'linux'))`。
4. `stageApp`・`stageResources`・`stageUv(…, 'linux')`・`stageCad`・`stageBundleTools({ target: 'linux', … })`・`stageInference`(Windows と同じ。uv は §66.5、cad は §67.1.5、書き出しの道具は §73.10.3)。
5. `builderEnv` を当て、`build({ targets: Platform.LINUX.createTarget('dir', Arch.x64), config: linuxBuilderConfig(…) })` で `out/linux-unpacked` を作る。
6. `out/linux-unpacked` を `out/appimage-dir` へ写し(`cpSync`、リンクを保つ)、`installLauncher(out/appimage-dir, 包みのパス)`。
7. `build({ targets: Platform.LINUX.createTarget('AppImage', Arch.x64), prepackaged: out/appimage-dir, … })`、続けて `build({ targets: …('deb', …), prepackaged: out/linux-unpacked, … })`。
8. `verifyUnpacked({ platform: 'linux', unpacked: out/linux-unpacked, … })`・`verifyInferenceBundle`・`verifyUvBundle`(§66.5)・`verifyCadBundle`(§67.1.5)・`verifyBundleTools`(§73.10.4)・`verifyAppImage`・`verifyDeb` の外れを全部集め、1 件でもあれば `PackageError`(`release/` を変えない)。
9. `release/` へ AppImage と .deb を移し、パス・大きさ・Electron の版・コミット・所要時間を出す。`--keep-work` が無ければ作業フォルダを消す(中断でも消す)。

### 29.3. electron-builder の設定(`linuxBuilderConfig`)

Windows の `builderConfig` と同じ値(`directories`・`asar: false`・`extraResources`(`build-info.json`・`inference`・`uv`・`cad`・`bundle-tools`・`bundle-tools/node_modules`。uv は §66.5、cad は §67.1.5、書き出しの道具は §73.10)・`electronVersion`・`electronDist`・依存の作り直しをしない・`executableName`・`productName`・`publish: null`)に、次を足す。

| キー | 値 | 理由 |
|---|---|---|
| `linux.target` | `[{ target: 'dir', arch: ['x64'] }]`(5 の段。7 の段は `targets` の引数で替える) | 展開済みフォルダを確かめてから包むため |
| `linux.category`・`linux.synopsis`・`linux.maintainer` | `Graphics`・`SiteVantage`・`LINUX_MAINTAINER` | .deb の制御情報とメニューの分類 |
| `linux.executableArgs` | `[]` | 既定の `--no-sandbox` を `.desktop` に書かせない(包みと postinst が決める) |
| `toolsets.appimage` | `'1.0.3'` | 静的にリンクした runtime(`libfuse2` に頼らない)。道具の取得は electron-builder が版とハッシュを固定して照合する |
| `appImage.artifactName` | `site-vantage-${version}-linux-x86_64.${ext}` | 成果物の名前(`appImageName`) |
| `deb.artifactName` | `site-vantage_${version}_amd64.${ext}` | Debian の決まりの名前(`debName`) |
| `extraMetadata` | `description`・`homepage`・`author`(`LINUX_METADATA`) | .deb は `homepage` と `author` が無いと作れない |

### 29.4. 起動の包み

`site-vantage-launcher.sh` の決め方は機能設計 §28.2 の 1〜4 で、次を決めごととする。

- 自分の置き場は `$(dirname "$(readlink -f "$0")")`。起こすのは同じフォルダの `site-vantage-bin` で、`exec` で置き換える(プロセスを残さない)。
- 名前空間の確かめは `unshare -Ur cat /proc/self/status` の `CapEff:` の行の値。値が空(`unshare` が無い・失敗)か全部 0 なら使えない。root の判定は `id -u` が 0。
- 外すときに標準エラーへ出す文は 1 行で、`site-vantage:` で始め、理由(`root` / `userns`)とガイドの節(`SETUP.md §9`)を含む。
- 試験のために、`unshare` と `id` は `PATH` から引く(絶対パスにしない)。

`installLauncher(dir, script)` は、`dir/site-vantage` が在って `dir/site-vantage-bin` が無いことを確かめ(違えば `PackageError`)、改名してから包みを `dir/site-vantage` へ 0755 で写す。

### 29.5. 推論の部品の導入先の既定(`platformInferenceRoot`)

`platformInferenceRoot({ platform, env, home })` は次の順で決める(`install.sh` も同じ順)。

1. `env.LOCALAPPDATA` が空でなければ `<LOCALAPPDATA>/SiteVantage/inference`(今までの値。Windows と試験)。
2. `platform === 'win32'` なら `<home>/AppData/Local/SiteVantage/inference`。
3. `env.XDG_DATA_HOME` が `/` で始まれば `<XDG_DATA_HOME>/SiteVantage/inference`、それ以外は `<home>/.local/share/SiteVantage/inference`。

Python の本体とキャッシュはこの置き場の下の `python/`・`uv-cache/`(§66.3)で、uv の既定の置き場(`~/.local/share/uv`)を使わない。`install.sh` の native の形は `setup-user.sh` が同じ環境変数を置く(§66.6)。

`inferenceRoot` は差し込み口の置き場が無いときにこれを `process.platform`・`homedir()` で呼ぶ。`main.ts` の既定もこれを呼ぶ(試験の環境変数の名前を持つ `inferenceRoot` は今までどおり試験の分岐の中だけで呼ぶ)。

### 29.6. 確かめ

項目の名前(`VerifyItem`)に `site-vantage`・`PE・Mach-O・リンク`・`AppImage`・`deb` を足す。機能設計 §28.5 の表を次の関数で見る。

| 関数 | 入力 | 見ること |
|---|---|---|
| `readElfMachine(head)` | 先頭のバイト | `\x7fELF`・64 ビット(EI_CLASS 2)・リトルエンディアンで e_machine(0x12)が 0x3e なら `'x64'`、他の ELF は `'other'`、ELF でなければ `null` |
| `verifyUnpacked({ platform: 'linux', … })` | 展開済みフォルダ・照合した zip・出自の記録 | `site-vantage` が ELF の x64 で zip の `electron` と一致。混入は PE(`readPeMachine` が null でない)・Mach-O・リンクを外れにし、ELF は外れにしない。他の項目は Windows と同じ |
| `verifyAppImage({ appImage, maxBytes, appDir, checkDir, launcher, run })` | AppImage・包みを入れたフォルダ・包みの原本 | ELF の x64・上限以下。`run(appImage, ['--appimage-extract'], { cwd: checkDir })` で開いた `squashfs-root/` の中身を `appDir` と(パス・大きさ・CRC32)で比べ、`appDir` に無いものは `LINUX_ARTIFACT_EXTRAS`(`AppRun`・`site-vantage.desktop`・`site-vantage.png`・`.DirIcon`・`usr/` の下)だけ許す。`site-vantage` が包みの原本とバイト一致し実行の権限を持つ |
| `verifyDeb({ deb, maxBytes, unpacked, version, run })` | .deb・展開済みフォルダ | 上限以下。`dpkg-deb -f <deb> Package Version Architecture` が `site-vantage`・版・`amd64`。`dpkg-deb -c` の `./opt/site-vantage/` の下の通常のファイルの集合が展開済みフォルダと(パス・大きさで)一致。`./usr/share/applications/site-vantage.desktop` が在る |

`dpkg-deb` が無ければ `deb` の外れとする(devcontainer の Ubuntu には在る)。

### 29.7. 定数

| 名前 | 値 | 置き場 |
|---|---|---|
| `LINUX_TARGET` | `linux-x64` | `scripts/package/linux-config.ts`(出自の記録の `target`) |
| `APPIMAGE_TOOLSET` | `1.0.3` | 同上 |
| `LINUX_MAINTAINER` | `SiteVantage <umeda@kke.co.jp>` | 同上 |
| `LAUNCHER_BIN` | `site-vantage-bin` | `scripts/package/linux-launcher.ts` |
| 作業フォルダ | `.package/work-linux/` | `scripts/package-linux.ts` |

### 29.8. 単体試験の対象

| 単位 | 対象 | 入力の作り方 |
|---|---|---|
| `linux-config.ts` | 設定のキーと名前 | `linuxBuilderConfig` を作って読む |
| `linux-launcher.ts`・`site-vantage-launcher.sh` | 改名・包みの判定の枝 | 一時フォルダに偽の `site-vantage-bin`(引数を書き出す sh)と、`PATH` の先頭に偽の `unshare`・`id` を置いて sh を流す |
| `verify.ts` | `readElfMachine`・`verifyUnpacked`(linux)・`verifyAppImage`・`verifyDeb` | 一時フォルダの偽の ELF と、偽の `run`(`--appimage-extract` と `dpkg-deb` の応答を返す) |
| `fetch.ts`・`stage.ts` | OS の引数・`target` | 値を読む |
| `inference-paths.ts` | `platformInferenceRoot` | 環境変数の組を渡す |
| `install.sh` | native の既定の置き場 | `install-sh.test.sh` に `--dry-run` で `XDG_DATA_HOME` の有無を足す |

入口の `package-linux.ts` は Windows の入口と同じく単体試験の対象にせず、機能試験(実際の組み立て)で見る。

### 29.9. 既知の制約

- 起動の包みは `unshare` の結果で決めるので、AppArmor が `unshare` と Electron に別のプロファイルを当てる構成では判定が外れうる(そのときは利用者が `--no-sandbox` を付けるか .deb を使う)。
- .deb の AppArmor のプロファイルとサンドボックスは electron-builder の postinst に任せる。Ubuntu 24.04 の実機での確かめは利用者が行う。
- Ubuntu ではアプリの画面から推論の部品を入れられない(要件 §6.28.2)。
