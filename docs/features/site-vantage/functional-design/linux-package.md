<!-- functional-design.md のパーツ(§28 Ubuntu 向けの実行形式)。節番号(§)は通し番号。目次: ../functional-design.md -->

## 28. Ubuntu 向けの実行形式

要件 §3.28(REQ-480〜REQ-486)を実現する。Windows の exe の組み立て(§1.5)と同じ部品(ビルド・取得と照合・配置・確かめ)を使い、electron-builder の Linux の形(AppImage と .deb)で包む。アプリの本体(main・preload・renderer)は OS で分けない。

### 28.1. 形式と作り方

| 項目 | AppImage | .deb |
|---|---|---|
| 成果物 | `release/site-vantage-<版>-linux-x86_64.AppImage` | `release/site-vantage_<版>_amd64.deb` |
| 使い方 | 実行の権限を付けてそのまま起動する。置き場所は自由 | `sudo apt install ./site-vantage_<版>_amd64.deb`。`/opt/site-vantage/` に入り、メニューと `/usr/bin/site-vantage` から起動する |
| 中身 | 展開済みフォルダ + 起動の包み(§28.2) | 展開済みフォルダそのまま |
| FUSE | 静的にリンクした runtime(electron-builder の `toolsets.appimage` 1.0.3)。`libfuse2` に頼らない | 使わない |
| サンドボックス | 起動の包みが起動のたびに判定する(§28.2) | 入れるときに electron-builder の postinst が決める(§28.2) |

コマンド:

- `npm run package:linux`: AppImage と .deb を作る。引数は `package:win` と同じく `--keep-work` だけを受け、大きさの上限は `SITE_VANTAGE_PACKAGE_MAX_MB`(既定 250 MiB)を両方に当てる。
- `npm run package:all`: `package:win` の後に `package:linux` を流す。前が失敗したら後を流さない。

流れ(図は [diagrams/linux-package.drawio](../diagrams/linux-package.drawio)):

![Ubuntu 向けの実行形式の組み立てと起動の包み](../diagrams/linux-package.png)

1. 動く環境を確かめる(Linux の x64 でなければ止める)。引数・版・git の出自を読む。
2. 本番の設定でビルドする(試験の口を入れない)。
3. Electron の `linux-x64` の zip を取り、公式の SHASUMS256 で照合する(Windows と同じ版のフォルダのキャッシュを使う)。
4. 作業フォルダに app・出自の記録(`target` は `linux-x64`)・推論の部品の配布物とガイドを置く。
5. electron-builder の `dir` で展開済みフォルダ(`linux-unpacked`)を作り、確かめる(§28.5)。
6. 展開済みフォルダの写しに起動の包みを入れ、AppImage を作る。展開済みフォルダからそのまま .deb を作る。どちらも electron-builder に作り済みのフォルダ(`prepackaged`)として渡す。
7. AppImage と .deb を確かめ(§28.5)、外れが無ければ `release/` へ移す。

作業フォルダは `.package/work-linux/`(Windows の `.package/work/` と分け、続けて流しても互いに消さない)。取得物のキャッシュ(`.package/cache/`)は共有する。

### 28.2. 起動の包みとサンドボックス

Chromium のサンドボックスは、Linux では利用者の名前空間(user namespace)か、root が持ち SUID の付いた `chrome-sandbox` を使う。AppImage は FUSE の上で `nosuid` で開かれる(展開しても利用者の持ち物になる)ので SUID の形を使えない。Ubuntu 24.04 は AppArmor で利用者の名前空間の capability を落とす(`kernel.apparmor_restrict_unprivileged_userns=1`)ので、名前空間の形も使えない。どちらも使えないと Electron は起動の直後に止まる。electron-builder の AppRun は `unshare -Ur true` が通るかだけを見るので、24.04 の制限(名前空間は作れるが capability が無い)を見分けられない。

そこで AppImage では、Electron の実行ファイルを `site-vantage-bin` へ改名し、元の名前 `site-vantage` に起動の包み(sh のスクリプト)を置く。AppRun は `site-vantage` を起こすので、包みが必ず間に入る。包みは次の順に決める。

1. `ELECTRON_RUN_AS_NODE` を外す(端末やエディタから起こしたときに Electron が Node として動き、画面が出ないのを防ぐ)。
2. 引数に `--no-sandbox` が既にあれば、そのまま `site-vantage-bin` を起こす。
3. root で動いていれば `--no-sandbox` を足す(Chromium は root でサンドボックスを使えない)。
4. `unshare -Ur` の中で `/proc/self/status` の `CapEff` を読み、0 でなければサンドボックスを使える(足さない)。`unshare` が無い・失敗した・0 なら使えないとして `--no-sandbox` を足し、標準エラーに「サンドボックスを使えないので外して起動する」旨と、ガイドの節を出す。

.deb には包みを入れない。electron-builder の postinst が、名前空間が使えなければ `chrome-sandbox` に SUID を付け、AppArmor が使えれば `/etc/apparmor.d/site-vantage` に名前空間を許すプロファイルを入れる(Ubuntu 24.04 の決まり)。プロファイルは実行ファイルのパス `/opt/site-vantage/site-vantage` に結び付くので、ここに包み(スクリプト)を置かない。

サンドボックスを外して起動しても、アプリの側の守り(§1.4 のコンテキストの分離・レンダラの `sandbox: true` の設定・CSP・通信先の遮断)は変えない。外れるのは OS がレンダラのプロセスに掛ける閉じ込めだけである。ガイドには、外さずに使う方法(.deb を使う、または管理者が AppArmor のプロファイルを入れる)を書く。

### 28.3. FUSE の無い PC

静的な runtime は `libfuse2` を要らないが、カーネルの FUSE(`/dev/fuse` と `fusermount`)は使う。使えない環境では runtime が「FUSE を使えない」と出して止まる。そのときは次のどちらかで起動する(ガイドに書く)。

- `./site-vantage-<版>-linux-x86_64.AppImage --appimage-extract-and-run`: 一時フォルダへ展開して起動し、終わったら消す。
- `./site-vantage-<版>-linux-x86_64.AppImage --appimage-extract` で `squashfs-root/` へ展開し、`squashfs-root/AppRun` を起動する。

### 28.4. 推論の部品

- 同梱は Windows と同じ(機能設計 §14.2.1): `resources/inference/` に配布物 `site-vantage-inference-<版>.zip` とガイド `SETUP.md` を置く。環境を作る uv も Windows と同じく `resources/uv/uv` に同梱する(§66.2)。配布物は OS に依らない(Linux の lock と `install.sh` を含む)。
- Ubuntu でのアプリの画面からの導入は持たない。導入の前の点検(機能設計 §14.2.2)が Windows でない OS を「この OS では導入できません」で止めるのを変えない。導入は `install.sh` の native の形で行う(機能設計 §14.2.8。uv は PATH のものを使い、Python の本体とキャッシュは導入先の中に置く。§66.6)。入れた後は、アプリが導入済みとして版の環境の Python で推論の部品を起こす(native の形。Linux の起動・待ち受けの確かめ・止め方は既に持つ)。
- 同梱の配布物の取り出し方: AppImage は `--appimage-extract 'resources/inference/*'`、.deb は `/opt/site-vantage/resources/inference/`。ガイドの「設定の画面からガイドを開く」は Ubuntu でも同梱の `SETUP.md` を既定のアプリで開く。
- 導入先の既定(要件 REQ-486): 環境変数 `LOCALAPPDATA` があればその下(今までどおり)、Windows は `%USERPROFILE%\AppData\Local`、他は `XDG_DATA_HOME`(絶対パスのときだけ)か `~/.local/share` の下の `SiteVantage/inference`。アプリと `install.sh` は同じ順で決める。

### 28.5. 確かめ

Windows の exe の確かめ(§1.5)と同じく、外れた項目を全部集めてから止める。

| 項目 | 見ること |
|---|---|
| site-vantage | 展開済みフォルダの `site-vantage` が ELF の x86-64 で、照合した zip の `electron` とバイト一致する |
| app の置き場・依存・map・d.ts・試験の口・出自の記録・推論の部品 | Windows と同じ(出自の記録の `target` は `linux-x64`) |
| PE・Mach-O・リンク | 展開済みフォルダに Windows・macOS の実行形式とシンボリックリンクが無い(Linux の ELF は在ってよい) |
| AppImage | ELF の x86-64 で上限以下。`--appimage-extract` で開いた中身が、起動の包みを入れたフォルダと(パス・大きさ・CRC32 で)一致し、それ以外は AppRun・`.desktop`・アイコン・`usr/` だけ。`site-vantage` が包みで実行の権限を持ち、`site-vantage-bin` が在る |
| deb | 上限以下。制御情報の Package・Version・Architecture が `site-vantage`・版・`amd64`。`/opt/site-vantage/` の下のファイルが展開済みフォルダと(パス・大きさで)一致し、`/usr/share/applications/site-vantage.desktop` が在る |

### 28.6. 試験の方針

- 単体試験: 設定・起動の包み(偽の `unshare` で判定の枝を回す)・確かめの関数・置き場の既定を試す。
- 機能試験: devcontainer で `npm run package:linux` を流し、AppImage を `--appimage-extract` で展開して xvfb の上で起動し、窓が開くことと出自の記録・同梱を確かめる。`--appimage-extract-and-run` でも起動を確かめる。Ubuntu の実機での起動(FUSE・GPU・24.04 の制限)は利用者が確かめる。
