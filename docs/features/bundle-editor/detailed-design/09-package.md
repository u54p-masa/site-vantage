<!-- detailed-design.md の分割パーツ(配布物 Windows x64。1. ファイル構成 1.11.〜1.12. / 2. データ 2.13.〜2.15. / 3. I/F 3.17.〜3.19. / 4. プログラム 4.30.〜4.31. / 5. 処理フロー 5.28.〜5.29.)。目次: ../detailed-design.md -->

### 1.11. 配布物の組み立てで足すファイル

機能設計 §1.6 の配布物(Node を同梱した自己展開の exe 1 本)を、devcontainer(Linux)で 1 コマンドで作る。組み立ての道具は `packages/bundle-editor-app/scripts/` の下に置き、アプリの実行時のコードとは分ける。アプリ側は Node の見つけ方(§4.31)と出自の記録の表示(§3.19)だけを変える。

```
packages/bundle-editor-app/scripts/
  package-win.ts             入口(下の部品を順に呼ぶ配線だけ。§5.28)
  package/options.ts         引数と環境変数の読み方(parsePackageOptions。§3.17)
  package/fetch.ts           取得と照合(SHASUMS256・キャッシュ)、Node・Electron の zip の中のファイルの取り出しと sha256(§4.30)
  package/stage.ts           作業フォルダへの配置(アプリ・CLI・core・本番の依存・Node)、出自の記録の作成(createBuildInfo)、子プロセスの口 RunLike
  package/builder-config.ts  electron-builder の設定を返す純粋な関数(§3.18)
  package/launcher.ts        書庫・版の識別・makensis の引数と呼び出し(§3.18.1)
  package/launcher.nsi       外側の exe の NSIS スクリプト(§5.28.1)
  package/verify.ts          出力の確かめ(PE ヘッダ・ELF/Mach-O の混入・依存の集合・大きさ・出自の記録)
packages/bundle-editor-app/src/
  shared/build-info.ts       出自の記録のファイル名・形・読み取り(parseBuildInfo。スクリプトとメインが共有)
  main/build-info-reader.ts  配布物のときだけ resources の出自の記録を読む
  main/node-locator.ts       同梱の Node の段を足す(§4.31)
  renderer/services/app-info.service.ts  開く前のビューに出す版の文言(§3.19)
  renderer/services/export-session.service.ts  Node の失敗の文言の選び方(nodeNoticeText・nodeShortText。§3.19)
bundle-editor/.gitignore     release/ と .package/ を足す
```

- `package-win.ts` は配線だけにして vitest のカバレッジの対象から外す(`vitest.config.ts` の `exclude` に足す。`main.ts` と同じ扱い)。判定は `package/` の部品に置き、部品は外の世界(ネットワーク・子プロセス・時計・git)を引数で受けて試験で差し替える。
- 実行は Node の型の剥がし(今の `build.ts` と同じ `node scripts/package-win.ts`)で行い、束を作らない。
- `shared/build-info.ts` は Node を import しない(`shared/` の規則。§1.8)。`parseBuildInfo` はファイルの文字列ではなく JSON を解いた後の値を受ける(JSON として読めないことの扱いは読む側が持つ)。スクリプトは書いた後にこの関数で読み直して確かめ、メインは同じ関数で読むので、形の食い違いが起きない。
- 依存の宣言: スクリプトが Node の zip を開くのに yauzl を使うので、`packages/bundle-editor-app/package.json` の `devDependencies` に core と同じ版の yauzl を書く(ルートで解決できても宣言を実物に合わせる。§1.8 の sharp と同じ規則)。exe に詰めた書庫を確かめる 7za は `7zip-bin` から取る(§1.12)。

### 1.12. 版の固定値と取得元

| もの | 版 | 置き場 | 取得元(照合に使う SHASUMS256) |
|---|---|---|---|
| electron-builder | 26.17.0 | app(dev) | npm(package-lock.json で固定) |
| 7zip-bin | 5.2.0 | app(dev) | npm(同上。確かめに使う Linux x64 の `7za`) |
| Electron | 44.7.2(app の devDependencies の `electron` の値を読む) | 取得物 | `https://github.com/electron/electron/releases/download/v44.7.2/` の `electron-v44.7.2-win32-x64.zip`・`SHASUMS256.txt` |
| Node | 22.23.4(`package/fetch.ts` の定数 `BUNDLED_NODE_VERSION`) | 取得物 | `https://nodejs.org/dist/v22.23.4/` の `node-v22.23.4-win-x64.zip`・`SHASUMS256.txt` |

- electron-builder は npm の依存なので §1.2 の規則(公開から 2 週間以上の確定版を完全一致)に従う。27 系は alpha なので 26 系を使う。
- Node は npm の依存ではなく、利用者の PC で動く実行ファイルなので、22 系 LTS の最新のパッチ版を採る(22.23.4 はセキュリティ修正の版)。上げるときは定数を変えて組み立て直す(取得物のキャッシュは版ごとのフォルダなので混ざらない)。
- `7zip-bin` の `7za` は実行の権限なしで入ることがあるので、入口は使う前に権限を 755 に付け直す(electron-builder も自分の 7za に同じことをしている)。
- `7zip-bin` は確かめのためだけに持つ。electron-builder 26 は自分の 7za を道具のキャッシュへ取るが、その置き場は electron-builder の内部なので頼らない。書庫を作る道具と確かめる道具を分ける意味もある。書庫と exe を作る道具(`archive`・`makensis`)は、`electron-builder` から `app-builder-lib` を解決して、その内部の口(`out/targets/archive.js`・`out/toolsets/windows.js`)で取る。版を完全一致で固定しているので内部の口でも動かない。devcontainer には `7z` が無い。
- Electron の版は 2 か所に持たない。スクリプトは `packages/bundle-editor-app/package.json` の `devDependencies.electron` を読み、完全一致の版(`^`・`~` の無い `x.y.z`)でなければ止める。

## 2. データ詳細設計(配布物)

### 2.13. 配布物の中身の置き場

exe の展開先(electron-builder の `win-unpacked` と同じ中身。§3.18.1 の印を除く)の置き場。`resources/` は Electron の `process.resourcesPath`。

| パス | 中身 | 作り方 |
|---|---|---|
| `bundle-editor.exe` ほか最上位 | Electron の win32-x64 の zip の中身(`electron.exe` を改名。バイト列は変えない) | electron-builder |
| `resources/app/` | `package.json`(組み立て用に作ったもの)・`dist/main/`・`dist/preload/`・`dist/reader/`・`dist/renderer/browser/` | アプリのビルドの成果を写す。`node_modules` は置かない |
| `resources/cli/` | `package.json`・`dist/`(CLI のビルドの成果) | 写す。CLI の入れ子の依存があれば `resources/cli/node_modules/` |
| `resources/node_modules/` | 本番の依存(Windows x64 用 sharp を含む)と `@bundle-editor/core/`(`package.json`・`dist/`) | §5.28 の 3 |
| `resources/node/node.exe`・`resources/node/LICENSE` | 同梱の Node と使用許諾 | Node の zip から取り出す |
| `resources/build-info.json` | 出自の記録(§2.14) | 組み立てのときに書く |

- CLI の入口はアプリから見て `../cli/dist/main.js` で、ワークスペース(`packages/bundle-editor-app` から `../cli/dist/main.js`)と同じ。`NodeLocator` の入口の規則を変えずに済む(機能設計 §4.27)。
- 本番の依存は `resources/node_modules/` の 1 か所に置く。`resources/app/dist/reader/reader.mjs`(yauzl・zod・fast-png を外部として読む)と `resources/cli/dist/main.js` のどちらからも、Node の解決が親のフォルダを辿ってここに届く。core は CLI が `@bundle-editor/core` の名前で読むので、`node_modules/@bundle-editor/core/` に実物を写す(ワークスペースのような `packages/core` へのリンクにしない。自己展開の書庫と Windows はシンボリックリンクを保てない)。
- `resources/app/package.json` は `name`(`bundle-editor`)・`productName`・`version`(アプリのパッケージの版)・`type: module`・`main`(`dist/main/main.mjs`)だけを持つ。アプリの `dependencies`(Angular・three など)はレンダラの束に入っていて実行時に要らないので、electron-builder に集めさせない。
- 置かないもの: ソースマップ(`*.map`)・型定義(`*.d.ts`)・`*.tsbuildinfo`・`.bin`・`.package-lock.json`・開発用の依存・`expectedPackages` の集合に無いパッケージ。`*.map`・`*.d.ts`・`*.tsbuildinfo` はアプリ・CLI・core の成果だけでなく、写す依存の中でも除く。

### 2.14. 出自の記録(`build-info.json`)

UTF-8 の JSON 1 つ。キーは次の 8 つで、`parseBuildInfo` は全部が下の型で在るときだけ値を返し、それ以外は null を返す(知らないキーは無視する)。

| キー | 型 | 値 |
|---|---|---|
| `name` | string | `bundle-editor` |
| `version` | string | アプリのパッケージの版(`packages/bundle-editor-app/package.json` の `version`) |
| `commit` | string | 組み立てたときの `git rev-parse HEAD`(40 桁の 16 進) |
| `dirty` | boolean | リポジトリの根を cwd にした `git status --porcelain -- packages/core packages/cli packages/bundle-editor-app package.json package-lock.json` が空でなければ真(リポジトリ全体ではなく、bundle-editor の 3 つのパッケージと直下の package.json・package-lock.json だけを見る。共有の作業ツリーには他の作業の変更が同居するため) |
| `builtAt` | string | 組み立てた時刻(ISO 8601 の UTC。`2026-10-31T03:04:05.000Z` の形) |
| `electron` | string | 同梱した Electron の版 |
| `node` | string | 同梱した Node の版(`v` を付けない) |
| `target` | string | `win32-x64` |

- git が使えない(コマンドが無い・リポジトリの外)ときは組み立てを止める(出自の分からない配布物を作らない)。
- アプリは版を `app.getVersion()` から取り、記録は `commit` と `builtAt` を表示に使う(§3.19)。

### 2.15. キャッシュと作業フォルダ

| もの | パス(リポジトリの直下から) | 消す時 |
|---|---|---|
| Electron の取得物 | `.package/cache/electron/v44.7.2/`(`SHASUMS256.txt`・`electron-v44.7.2-win32-x64.zip`) | 消さない(利用者が手で消す) |
| Node の取得物 | `.package/cache/node/v22.23.4/`(`SHASUMS256.txt`・`node-v22.23.4-win-x64.zip`) | 同上 |
| electron-builder の道具(NSIS など) | `.package/cache/electron-builder/`(`ELECTRON_BUILDER_CACHE`) | 同上 |
| 作業フォルダ | `.package/work/`(`app/`・`resources/`・`deps/`・`out/`・`check/`) | 毎回の始めと終わり(成否を問わない)。`--keep-work` のときだけ終わりに残す |
| 展開済みフォルダ | `.package/work/out/win-unpacked/`(electron-builder の dir の出力で、書庫に詰める前の中身) | 作業フォルダと同じ |
| exe に詰めた書庫 | `.package/work/check/bundle-editor-<版>-x64.nsis.7z`(`packArchive` が作って makensis が exe に詰める 7z そのもの) | 作業フォルダと同じ |
| 出力 | `release/bundle-editor-<版>-win-x64.exe` | 同じ名前があれば確かめを通った新しいもので置き換える |

- `bundle-editor/.gitignore` に `release/` と `.package/` を足す。
- 展開済みフォルダと書庫の写しは、スクリプトが確かめに使った後は作業フォルダごと消える。手で調べる(機能試験で中身を見る)ときは `--keep-work` を付けて流し、上の 2 つのパスを見る。大きい(合わせて数百 MB)ので既定では残さない。`release/` には exe だけを置く。
- 取得の途中のファイルは `<名前>.part` に書き、照合が合ってから改名する。キャッシュに在る `.part` は無いものとして扱い、上書きする。
- キャッシュはリポジトリの中に置く(devcontainer の再構築で `~/.cache` が消えても残り、ワークスペースごとに分かれるため)。

## 3. I/F 詳細設計(配布物)

### 3.17. 組み立てのコマンド

- 呼び方: リポジトリの直下で `npm run package:win`(ルートの `package.json` の script が `npm run package:win -w @bundle-editor/app` を呼び、app の script が `node scripts/package-win.ts` を呼ぶ)。
- 任意指定: `--keep-work`(作業フォルダを残す。調べるとき用)。ほかの引数は誤りとして止める。
- 環境変数: `BUNDLE_EDITOR_PACKAGE_MAX_MB`(exe の大きさの上限。MiB の正の整数で、上限のバイト数はこの値 × 1,048,576。既定 250 = 262,144,000 バイト。整数でない・0 以下なら何も始めずに止める)。機能試験が上限を下げて「超えたら止まる」を確かめるための口。
- 終了コード: 0 は出力を `release/` に置いた。1 はそれ以外のすべて(取得・照合・ビルド・npm・electron-builder・確かめの失敗、引数と環境変数の誤り)。1 のとき `release/` は変えない。失敗は `process.exit(1)` で明示して終える(`process.exitCode` に入れるだけでは、electron-builder を読み込んだ後はその依存の終了時の処理が 0 へ戻す)。
- 引数と `BUNDLE_EDITOR_PACKAGE_MAX_MB` の読み方は `options.ts` の `parsePackageOptions` が持ち(入口から切り出して試せるようにする)、誤りは何も始めずに止める。
- 標準出力: 段ごとの進み(ビルド・取得・配置・組み立て・確かめ)、配置で写さなかったパッケージの名前(§4.30 の `stageResources`)、終わりに出力のパス・大きさ・Electron と Node の版・コミット。標準エラー: 失敗の理由。確かめの失敗は外れた項目を全部並べる(最初の 1 つで打ち切らない)。
- キャッシュの照合: キャッシュに在る取得物も、組み立てのたびに SHASUMS256 で照合し直す。合わないときは取り直さずに止め、合わないファイルのパスと「このファイル(か版のフォルダ)を消してから流し直してください」を出す。キャッシュが壊れた・すり替えられたのを、黙って取り直して隠さないため。
- ネットワーク: 出るのは取得(SHASUMS256・zip)と、electron-builder の道具の初回の取得と、`npm ci` だけ。

### 3.18. electron-builder の設定

`builder-config.ts` が返す設定を JS の API(`build`)へ渡す(設定ファイルを置かない)。要点だけを書く(値の正はコード)。

| 項目 | 値 | 理由 |
|---|---|---|
| 対象 | `win` の `dir`・`x64` だけ | 展開済みフォルダまでを作らせる。portable はテンプレート `portable.nsi` の読み先が固定で、起動のたびに展開する形を変えられない。外側の exe は §3.18.1 |
| `projectDir` / `directories.app` | `.package/work/app/` | 組み立て用の `package.json` を使い、ワークスペースの依存を集めさせない |
| `directories.output` | `.package/work/out/` | 確かめを通る前に `release/` へ出さない |
| `asar` | false | Electron の外の Node から CLI・core を読むので、アプリも同じくフォルダで置く(機能設計 §1.6.2) |
| `extraResources` | `resources/cli` → `cli`、`resources/node_modules` → `node_modules`、`resources/node` → `node`、`resources/build-info.json` → `build-info.json`(いずれも `filter: ['**/*']`) | §2.13。既定の除外で `node_modules` が落ちないよう `filter` を明示する |
| `win.signAndEditExecutable` | false | 版の情報・アイコンの書き換えと署名を外し、wine を要らなくする |
| `forceCodeSigning` | false | 同上 |
| `electronVersion` / `electronDist` | Electron の版 / `.package/cache/electron/v<版>/`(照合した zip の在るフォルダ) | electron-builder に Electron を取りに行かせない |
| `npmRebuild`・`nodeGypRebuild`・`buildDependenciesFromSource` | false | ネイティブの依存を Linux で作り直させない(Windows 用は §5.28 の 3 で得る) |
| `executableName`・`productName` | `bundle-editor` | 中の exe の名前(機能設計 §1.6.2) |
| `publish` | null | 公開しない |
| `electronFuses` | 設定しない | 設定すると electron-builder が exe の fuse を書き換える。`bundle-editor.exe` を公式の `electron.exe` と名前以外バイト一致に保つ |
| `afterPack`・`afterSign`・`electronLanguages` | 設定しない | 展開済みフォルダを Electron の zip と書いた置き場のままにする |

- 呼ぶ前の環境変数は `builder-config.ts` の純粋な関数 `builderEnv`(今の環境変数とキャッシュの根を受け、新しい組を返す)で組む: `ELECTRON_BUILDER_CACHE` と `ELECTRON_CACHE` を `.package/cache/` の下(§2.15)へ向け、`CSC_IDENTITY_AUTO_DISCOVERY=false` にし、`CSC_LINK`・`WIN_CSC_LINK`・`CSC_KEY_PASSWORD`・`WIN_CSC_KEY_PASSWORD` を外す(手元の署名の設定で署名を試みないため)。受けた環境変数の組は書き換えない。
- 中の `bundle-editor.exe` のアイコン・版の情報は Electron の既定のまま(機能設計 §1.6.1)。

#### 3.18.1. 外側の exe

`launcher.ts` と `launcher.nsi` が受け持つ。

| 項目 | 値 | 理由 |
|---|---|---|
| 書庫 | `archive('7z', <check の書庫>, <win-unpacked>, { withoutDir: true, compression: 'normal', installTimeDecodable: true })` | `installTimeDecodable` は必須。これが無いと 7za が exe・DLL に BCJ2 をかけ、NSIS 側の Nsis7z がそれを黙って飛ばして exe・DLL が展開されない |
| makensis | `getMakeNsisPath()` が返すパスと環境変数(`NSISDIR`) | 道具のキャッシュは §2.15 のまま |
| makensis の引数 | `-WX -INPUTCHARSET UTF8`、§5.28.1 の定義の `-D`、`-X!addplugindir /x86-unicode <getNsisPluginsPath()>/x86-unicode`、`launcher.nsi` | 警告を誤りとして止める。Nsis7z・StdUtils のプラグインは electron-builder の道具から取る |
| 版の識別 `APP_ID` | 書庫の sha256 の先頭 16 桁(`launcherId`) | コミットでは未コミットの変更を含む組み立てを見分けられない。組み立て直すと書庫の時刻で変わるが、展開し直すだけで害は無い |
| `APP_FILE_COUNT`・`APP_BYTES` | 展開済みフォルダのファイルの数と大きさの合計(`payloadStats`) | Nsis7z は失敗を返さないので、展開の後に同じ値と比べる |
| 圧縮 | `SetCompressor zlib`・書庫だけ `SetCompress off` | 書庫を圧縮し直さない。exe の中に書庫がバイト列のまま在ることを §5.28 の 6 が前提にする |
| `CRCCheck off` | | 起動のたびに exe 全体を読むのを避ける |
| `SPLASH_IMAGE` | `packages/bundle-editor-app/scripts/package/splash.bmp` | 展開の間に出す画像(機能設計 §1.6.1)。NSIS の BgImage が読む 24 ビットの BMP で、`tools/make_splash.py` で作ってコミットする |
| 版の情報 | `ProductName`・`ProductVersion`・`FileDescription`・`FileVersion`・`LegalCopyright` と `VIProductVersion`(`version4`) | makensis は `-WX` のとき標準のキーが欠けると止まる。外側の exe は NSIS の stub(x86)で、x64 の Windows でそのまま動く |

展開先の置き場(`%LOCALAPPDATA%\bundle-editor\` の下。アプリの作業領域とは別で、アプリはここへ書かない):

| 名前 | 中身 | 消す時 |
|---|---|---|
| `app-<APP_ID>/` | §2.13 の中身と印 `.extracted`(中身は `APP_ID`)。`.extracted` と `bundle-editor.exe` の両方が在るものを展開済みとする | 別の版の起動のときに、改名できれば消す |
| `tmp-<pid>/` | 展開の途中。`.lock`(展開の間ずっと開いている)と書庫の写し `.payload.7z`。終わると `app-<APP_ID>` へ改名する | 起動のときに、改名できれば消す(落ちた起動の残り) |
| `del-<pid>-<n>/` | 消すために改名したもの | 起動のときに消す |

- Windows では、中のファイルを開いている(`.lock`・実行中の exe)か cwd にしているフォルダは改名できない。掃除は必ず改名を先に試し、失敗したら中身に触らない。`RMDir /r` を直接かけると、実行中のアプリの開いていないファイル(`resources/` の JS など)だけが消えて壊れる。

### 3.19. 版の表示の口と辞書に足すもの

- preload の口に `appInfo(): Promise<AppInfo>` を足す(チャネル `be:app:info`)。`AppInfo` は `{ version, build }` で、`build` は配布物から起こして記録を読めたときだけ `{ commit, builtAt }`、ほかは null。メインは起動時に 1 度だけ作る。
- `build-info-reader.ts` は `app.isPackaged` が偽なら読まずに null を返す(ソースから起こしたときは配布物の記録が無い)。真なら `process.resourcesPath` の `build-info.json` を読み、無い・読めない・`parseBuildInfo` が null なら null(表示は版だけになる。起動は止めない)。
- `NodeStatus` の失敗の形に `packaged?: true` を足す。`NodeLocator` は `app.isPackaged` のとき失敗に付ける。レンダラは付いていれば配布物向けの文言を出す(機能設計 §2.27。どの段で失敗したかではなく、起こし方で文言を選ぶ)。
- 開く前のビューの版: bundle が開いていない間(`summary` が null)、ビューの文言の下に小さく出す。`build` があり `builtAt` を日付として読めれば `view.appBuild`(`v{version} · {commit} · {date}`)、`build` が無い・`builtAt` を日付として読めなければ `view.appVersion`(`v{version}`)。`commit` は先頭 7 桁、`date` は `builtAt` を PC の地方時に直した `YYYY-MM-DD`。
- 辞書(`renderer/i18n/ja.json`)に足すキー:

| キー | 文言 |
|---|---|
| `view.appVersion` | `v{version}` |
| `view.appBuild` | `v{version} · {commit} · {date}` |
| `edit.nodeBundledUnusable` | 同梱の Node.js を使えないため、投影の重ね表示・写るパノラマの数え上げ・ぼかしのプレビュー・書き出しは使えません。配布物の exe を置き直して、アプリを起動し直してください |
| `edit.nodeBundledShort` | 同梱の Node.js を使えません |

- `edit.nodeTooOld`・`edit.nodePath` は両方の文言に続けて添える(今のまま)。状態の欄は `edit.nodeNotFound` と `edit.nodeBundledUnusable`、上のバーの「書き出し」と道具の列のプレビューの説明は `edit.nodeShort` と `edit.nodeBundledShort` を `packaged` で選ぶ。
- 選び方は `export-session.service.ts` の `nodeNoticeText`(状態の欄)・`nodeShortText`(短い理由)の 2 つの関数に置き、状態の欄・上のバー・道具の列はこれを呼ぶだけにする。どちらも Node が使える・まだ確かめていないときは null を返す。道具の列は、Node が使えるのにヘルパーを待っている間は従来どおり `edit.nodeShort` を出す。

## 4. 関数・クラス等プログラムレベル設計(配布物)

### 4.30. 組み立ての部品(scripts/package/)

| 名前 | 受け持ち |
|---|---|
| `fetch.ts` の `parseShasums` | SHASUMS256 の行を読む(`<64 桁の 16 進> <名前>` と `<64 桁> *<名前>` の両方。Node と Electron で区切りが違う)。求める名前が無ければ止める |
| `fetch.ts` の `ensureVerified` | 版のフォルダに `SHASUMS256.txt` が無ければ取る。zip が在れば照合し、合わなければ止める(§3.17)。無ければ `.part` へ取り、照合が合えば改名、合わなければ `.part` を消して止める。取り直しは試みない |
| `stage.ts` の `stageApp` | `.package/work/app/` に組み立て用の `package.json` と `dist/` の 4 つを写す(§2.13 の除外を当てる) |
| `stage.ts` の `installWinDeps` | `.package/work/deps/` に、ルートの `package.json`・`package-lock.json` と 3 つのパッケージの `package.json` だけを同じ相対位置で写し、`npm ci --workspace=@bundle-editor/cli --omit=dev --os=win32 --cpu=x64 --ignore-scripts --no-audit --no-fund` を流す(子プロセスは引数で受ける) |
| `stage.ts` の `stageResources` | 入れた依存のうち `expectedPackages` の集合に在るパッケージだけを §2.13 の置き場へ写す(`node_modules/` → `resources/node_modules/`、`packages/cli/node_modules/` → `resources/cli/node_modules/`、`packages/core/node_modules/` → `resources/node_modules/@bundle-editor/core/node_modules/`)。写さなかったパッケージの名前を返し、入口が標準出力に出す。`node_modules/@bundle-editor/` のリンクは写さず、core の実物を写す。CLI の `dist`、Node の 2 ファイル、出自の記録を置く |
| `stage.ts` の `createBuildInfo` | §2.14 の記録を作る。git(`rev-parse HEAD`・`status --porcelain -- packages/core packages/cli packages/bundle-editor-app package.json package-lock.json`)はリポジトリの根を cwd にして `RunLike` で流し、時計は引数で受ける。git が起こせない・0 以外・コミットが 40 桁の 16 進でなければ止める |
| `stage.ts` の `RunLike` | 子プロセスの口(コマンド・引数・cwd を受け、終了コードと標準出力を返す)。npm・git・7za を同じ口で流し、試験で差し替える |
| `fetch.ts` の `extractZipEntries`・`zipEntrySha256` | zip の中の指名したファイルを取り出す・中のファイルの sha256 をストリームで取る(Node の zip の `node.exe`・`LICENSE`、Electron の zip の `electron.exe`) |
| `builder-config.ts` の `builderConfig` | §3.18 の設定を返す(パスと版を引数で受ける) |
| `launcher.ts` の `packArchive` | 展開済みフォルダを check/ の書庫にする(書庫を作る口は引数で受ける)。書庫ができなければ止める |
| `launcher.ts` の `launcherId`・`payloadStats` | §3.18.1 の版の識別と、ファイルの数・大きさの合計 |
| `launcher.ts` の `makensisArgs`・`buildLauncher`・`version4` | §3.18.1 の引数を作り、makensis を `RunLike` で流す。0 以外・exe が無ければ止める。`version4` は版を 4 つの数にそろえる |
| `verify.ts` の `readPeMachine` | 先頭の `MZ`・`e_lfanew` の先の `PE\0\0`・machine を読み、`x64`(0x8664)・`x86`(0x14c)・`arm64`(0xaa64)・`other` か、PE でなければ null |
| `verify.ts` の `nativeKind` | 先頭のバイトで ELF(`7F 45 4C 46`)・Mach-O(32/64 の両エンディアンと fat)を見分ける |
| `verify.ts` の `expectedPackages` | `package-lock.json` の `packages` から、CLI の `dependencies` を起点に `dependencies` と `optionalDependencies` を辿った本番の依存の集合を求める(`dev` の項目は除く。`os`・`cpu` を持つ項目は win32・x64 に合うものだけ。workspace のリンクは先の `packages/core` を辿り、core 自身も集合に含める)。ロックのパスを §2.13 の置き場のパスへ写して返す。配置(`stageResources`)と確かめの両方が同じ集合を使う |
| `verify.ts` の `findEmbedded` | exe のバイト列の中で書庫の写しのバイト列が現れる位置を探す(7z の signature で候補を絞り、全体を比べる)。無ければ null |
| `verify.ts` の `listArchive` | `7za l -slt` の出力から、書庫の各ファイルのパス・大きさ・CRC32 を読む(子プロセスは引数で受ける)。フォルダは `Attributes` の先頭の `D` で見分けて除く(`Folder` の欄は zip などにしか無く、7z の書庫には出ない)。`7za t` で書庫の検査も流す |
| `verify.ts` の `verifyUnpacked` / `verifyArtifact` | §5.28 の 6 の確かめを全部行い、外れた項目の一覧を `{ item, detail }`(`item` は §5.28 の 6 の箇条の名前、`detail` は外れの中身)の列で返す(投げない)。`verifyUnpacked` は照合した Electron の zip を受け、中の `electron.exe` の sha256 と `bundle-editor.exe` の sha256 を比べる |

- 照合の hash は `node:crypto` の sha256 をストリームで取る(zip は 100 MB を超えるので、全体を 1 度に読まない)。
- `installWinDeps` で `npm ci` を workspace の絞り込み付きで流すのは、ワークスペースのロックの版をそのまま使い(推移的な依存の版が動かない)、アプリのビルドだけに要る依存(Angular など)を入れないため。空のフォルダで `npm install` する案は推移的な依存の版がロックから外れるので採らない。electron-builder に依存を集めさせる案は、Linux 用の sharp と app のビルド用の依存を集めるので採らない。
- 期待する依存の集合をロックから求めて実物と完全一致で比べるのは、npm の絞り込みや os・cpu の指定の振る舞いが変わったときに、余分・欠けのどちらも出力の前に止めるため。
- `npm ci` は CLI の本番の依存に無いパッケージも入れる。例: `@img/sharp-*-wasm32` → `@emnapi/runtime`(optional)→ `tslib` で、ロック上 `tslib` は app の必須の依存なので optional の印が無く、`--os`・`--cpu` の指定でも外れない。npm の入れる集合を直す口は無いので、配置で集合に在るものだけを写して余分を落とす。落とした名前を出すのは、何を落としたかを組み立ての記録に残し、集合の求め方の誤りで要るものを落としたときに気づけるようにするため。確かめの完全一致は残す(配置の絞り込みと独立に、欠けを止める)。

### 4.31. Node の見つけ方(配布物)

`NodeLocator` の見つけ方を機能設計 §4.27 の 3 段にする。`NodeLocatorDeps` に `isPackaged`(`app.isPackaged`)と `resourcesPath`(`process.resourcesPath`)を足し、`main.ts` が渡す。

1. `BUNDLE_EDITOR_NODE` が空でなければ、そのパスだけを見る(今のまま)。
2. `isPackaged` が真のときだけ、同梱の Node(`<resourcesPath>/node/node.exe`。win32 以外は `<resourcesPath>/node/node`)を見る。在るファイルなら候補に決め、版の確かめが外れたら `PATH` へ回らずに失敗を返す。無ければ 3 へ。
3. `PATH` を順に探す(今のまま)。

- 版の確かめと CLI の入口の確かめは、どの段で見つけた候補にも同じく当てる(同梱の Node も 22.18 以上を確かめる)。
- 失敗の `NodeStatus` には、`isPackaged` が真なら `packaged: true` を付ける(§3.19)。
- 試験用の口(`BUNDLE_EDITOR_TEST_HOOKS`)と開発者ツール(`BUNDLE_EDITOR_DEVTOOLS`)は、`isEnabledByEnv` が `app.isPackaged` が真なら常に偽を返すので、配布物では環境変数を立てても有効にならない。配布物のための変更は要らない。

## 5. 主要な処理のプログラムレベル処理フロー(配布物)

### 5.28. 組み立ての流れ

1. 引数と `BUNDLE_EDITOR_PACKAGE_MAX_MB` を読み、Electron の版(§1.12)とアプリの版と git のコミット・汚れを読む。どれかが読めなければ止める。
2. 作業フォルダを消して作り直す。`node scripts/build.ts --production` を流し(core・CLI・アプリ)、0 以外ならその時点で止める。
3. Electron と Node の取得物を `ensureVerified` で揃える。Node の zip から `node.exe` と `LICENSE` を取り出し、`node.exe` の sha256 を同じ SHASUMS256 の `win-x64/node.exe` の行とも照合する。
4. `stageApp`・`installWinDeps`・`stageResources`(`package-lock.json` から求めた `expectedPackages` の集合を渡す)で作業フォルダに置き、写さなかったパッケージの名前を出す。`createBuildInfo` で作った出自の記録を書く。
5. `builderConfig` の設定と `builderEnv` の環境変数(§3.18)で electron-builder の `build` を呼んで展開済みフォルダを作り、`packArchive`・`launcherId`・`payloadStats`・`buildLauncher`(§3.18.1)で外側の exe を作る。
6. 確かめる(外れた項目を全部集める):
   - 外側の exe: 在り、PE(machine は x86 か x64)で、大きさが上限以下。
   - `win-unpacked/bundle-editor.exe`: PE の x64 で、照合した Electron の zip の `electron.exe` とバイト一致(版の確かめと、書き換えをしていないことの確かめを兼ねる)。
   - `resources/node/node.exe`: PE の x64 で、sha256 が SHASUMS256 の `win-x64/node.exe` と一致。
   - `resources/app/`: §2.13 のファイルが在り、`node_modules` が無い。`resources/cli/dist/main.js` が在る。
   - `resources/node_modules/` ほかの依存の集合が `expectedPackages` と完全一致し、`@img/` の下の `sharp-*` は `sharp-win32-x64` だけ。依存の中の `.node`・`.dll` は全部 PE の x64。
   - `win-unpacked/` の全体に ELF・Mach-O・シンボリックリンクが無く、`resources/` の下(依存を含む)に `*.map`・`*.d.ts` が無い。
   - 書庫(`7za` は使う前に実行の権限を付け直す。§1.12): `.package/work/check/` に写しがちょうど 1 つ在り、`findEmbedded` で外側の exe の中に見つかる。`7za t` が通り、`listArchive` のファイルの集合(パス・大きさ・CRC32)が展開済みフォルダのファイルの集合(パス・大きさ・`zlib.crc32`)と完全一致する。これで、展開済みフォルダに当てた下の確かめが exe の中身にも当たる。
   - `resources/build-info.json` を `parseBuildInfo` で読め、`version`・`commit`・`electron`・`node`・`target` が 1 で読んだ値と一致する。
7. 全部通ったら exe を `release/` へ改名して置き、結果を出す。外れたら一覧を出して `process.exit(1)` で終わる(`release/` は変えない。§3.17)。
8. 成否を問わず、終わりに作業フォルダを消す(`--keep-work` を除く)。取得物のキャッシュは消さない。

- 中断(Ctrl+C)でも 8 を通す。electron-builder の途中で止めたときの `.package/work/out/` も作業フォルダごと消える。
- 外側の exe(NSIS)そのものは開かない(devcontainer に NSIS の書庫を開ける道具が無い)。代わりに、exe に詰めた 7z の書庫が exe にバイト列のまま含まれることと、その書庫の中身が展開済みフォルダと一致することで、中身を展開済みフォルダで確かめてよいことを示す。展開した後に起こせることは Windows の実機で見る(機能設計 §1.6.5)。

#### 5.28.1. 外側の exe の起動の流れ

`launcher.nsi` の流れ。`-D` で受ける定義は `APP_ID`・`APP_VERSION`・`APP_VERSION4`・`APP_ARCHIVE`・`APP_FILE_COUNT`・`APP_BYTES`・`SPLASH_IMAGE`・`OUT_FILE`・`STDUTILS_NSH`。

1. `.onInit`: 64 ビットでなければ知らせて終了コード 1。`$INSTDIR` を `$LOCALAPPDATA\bundle-editor\app-<APP_ID>` にする。展開済み(§3.18.1)なら `SetSilent silent` にする。silent では `.onGUIInit` が呼ばれないので、窓も画像も出ない。
2. `.onGUIInit`(展開するときだけ): `splash.bmp` を `BgImage` で出す。セクションの頭で本体の窓を隠す。
3. 展開済みでなければ展開する:
   1. `$INSTDIR` が印なしで在れば(手で消しかけたものなど)改名してどける。
   2. `tmp-<pid>` を消して作り、`.lock` を開いたままにする。別の起動の掃除の改名はこれで失敗する。cwd も `tmp-<pid>` になる。
   3. 書庫を `.payload.7z` として書き出し(`SetOverwrite try`)、`Nsis7z::Extract` で展開し、`.payload.7z` を消す。書き出せなければ失敗へ。
   4. `GetSize` でファイルの数(`.lock` の分で `APP_FILE_COUNT` + 1)と大きさの合計(`APP_BYTES`)を比べる。違えば失敗へ。
   5. 印 `.extracted` を書き、`.lock` を閉じて消し、cwd を `$EXEDIR` へ戻し、`tmp-<pid>` を `$INSTDIR` へ改名する。
   6. 改名が失敗したとき: 別の起動が先に終えていれば(`$INSTDIR` が展開済み)、自分の分を消してそれを使う。そうでなければ 500 ミリ秒あけて 20 回までやり直す(ウイルス対策が新しいファイルを掴んでいる間は失敗する)。それでもだめなら `tmp-<pid>` からそのまま起こす(次の起動の掃除が消す)。
   7. 失敗: 画像を消し、`tmp-<pid>` を消し、ディスクの空きを確かめる知らせを出して終了コード 1。
4. 掃除: `%LOCALAPPDATA%\bundle-editor\` の直下のフォルダのうち、`$INSTDIR` 以外の `app-*`・`tmp-*` を `del-<pid>-<n>` へ改名できたら消し、`del-*` は消す。改名できないものは黙って飛ばす。ほかの名前には触らない。
5. 環境変数 `PORTABLE_EXECUTABLE_DIR`・`PORTABLE_EXECUTABLE_FILE`・`PORTABLE_EXECUTABLE_APP_FILENAME` を electron-builder の portable と同じ値で立てる(アプリは今は読まないが、形を変えない)。`StdUtils.GetAllParameters` で引数をそのまま取る。画像を消す。
6. cwd を `$INSTDIR` にして `"$INSTDIR\bundle-editor.exe" <引数>` を `ExecWait` で起こす(パスの空白のため引用符で囲む)。起こせなければ知らせて終了コード 1。終わったら、その終了コードで終わる。展開先は消さない。

- 違う版を 2 つ同時に起こすと、片方の掃除が、もう片方の改名の直後で起こす前の `app-*` をどけることがある。そのときは 6 が失敗の知らせを出し、起こし直せば動く(まれなので閉じない)。

### 5.29. 単体試験の観点(配布物)

組み立ての部品は外の世界を引数で受けるので、ネットワークにも Windows にも触れずに試す。合成するものはいずれも試験の中で一時フォルダに作る。

| 対象 | 差し替えるもの | 見ること |
|---|---|---|
| `parseShasums`・`ensureVerified` | `fetch` を偽物にし、キャッシュは一時フォルダ | 2 つの区切りの書式、名前が無い行、キャッシュの一致(取得を呼ばない)、キャッシュの不一致(取得を呼ばずに止め、パスと案内を出す)、取得の不一致(`.part` を消して止める)、取得の失敗 |
| `readPeMachine`・`nativeKind` | 合成したヘッダのバイト列 | x64・x86・arm64・`PE\0\0` の無いもの・短すぎるもの、ELF・Mach-O の各 magic |
| `expectedPackages` | 合成した `package-lock.json` | os・cpu の絞り込み、`dev` の除外、入れ子の置き場、workspace のリンクの先の依存、置き場のパスの写し方 |
| `verifyUnpacked`・`verifyArtifact` | 一時フォルダに合成した `win-unpacked` の木 | 正しい木で外れ 0、項目ごとに 1 つ壊した木でその項目だけが外れる(Linux 用 sharp の混入・ELF の混入・依存の過不足・`node.exe` の sha256 違い・`bundle-editor.exe` の不一致・大きさの超過・書庫の写しが無い / exe に含まれない / 中身が展開済みフォルダと違う・出自の記録の不一致) |
| `builderConfig` | なし(純粋な関数) | §3.18 の要点の値(`asar`・`signAndEditExecutable`・`electronFuses` の無いこと・対象・`electronDist`・`extraResources` の対応) |
| `packArchive`・`launcherId`・`payloadStats`・`makensisArgs`・`buildLauncher`・`version4` | 書庫を作る口と `RunLike` の偽物、一時フォルダ | 書庫の指定(`installTimeDecodable`)、書庫ができないときに止める、版の識別、数と大きさ、引数の完全一致、`launcher.nsi` が参照する定義と渡す定義の集合の一致、makensis の失敗で止める |
| `launcher.nsi` | なし(スクリプトの原文を読む) | §5.28.1 の順と、展開先・印・`.lock`・改名を先にする掃除・環境変数・引数・終了コード。スクリプトの実行は devcontainer で流せないので Windows の実機で見る(FT-124・FT-222) |
| `builderEnv` | なし(純粋な関数) | 2 つのキャッシュの向き先、`CSC_IDENTITY_AUTO_DISCOVERY=false`、署名の 4 つの環境変数を外すこと、ほかの環境変数を残すこと、受けた組を書き換えないこと |
| `parsePackageOptions` | 引数の列と環境変数の組 | `--keep-work`、知らない引数で止める、上限の既定・整数でない・0 以下で止める、MiB からバイト数への換算 |
| `createBuildInfo` | git の `RunLike` と時計の偽物 | 8 つのキーの値、git の cwd と引数、汚れの真偽、git が起こせない・0 以外・コミットの形の誤りで止める |
| `findEmbedded`・`listArchive` | 合成したバイト列、`7za` の偽物の出力 | 先頭・途中・末尾に在る、1 バイト違い・途中で切れたものは無い、`-slt` の出力の読み方とフォルダの行(`Attributes` の先頭の `D`・`Folder = +`)の除外 |
| `stageApp`・`installWinDeps`・`stageResources` | 子プロセス(npm)を偽物にし、入力の木は一時フォルダ | 写す・写さないファイル(依存の中の `*.map`・`*.d.ts`・`*.tsbuildinfo` を含む)、集合に無いパッケージを写さずその名前を返すこと、組み立て用の `package.json` の中身、npm の引数、リンクを写さず core の実物を置くこと |
| `extractZipEntries`・`zipEntrySha256` | 一時フォルダに合成した zip | 指名したファイルの取り出しと sha256、指名したファイルが無い zip で止める |
| `parseBuildInfo` | なし | 8 つのキーがそろう値、欠け・型違い、知らないキーの無視 |
| `build-info-reader.ts` | ファイルの読み取り | パッケージでなければ読まない、無い・壊れた記録で null |
| `NodeLocator` | `isFile`・`spawn` の偽物 | §4.31 の 3 段の順、同梱の段はパッケージのときだけ、同梱が在って使えなければ `PATH` へ回らない、同梱が無ければ `PATH` へ回る、`BUNDLE_EDITOR_NODE` が同梱より先、失敗の `packaged` |
| `AppInfoService` | bridge の偽物とタイムゾーンを固定した日時 | 版だけ、版・7 桁・地方時の日付、`builtAt` を日付として読めないときの版だけ、文言のキーの選び方 |
| `nodeNoticeText`・`nodeShortText` | `NodeStatus` の値 | `packaged` の有無で配布物向けとソース向けを選ぶ、使える・未確認で null |

- 実際に組み立てて exe を作ること、取得と照合の実物、`release/` への出力は機能試験(devcontainer で確かめる範囲。機能設計 §1.6.5)で見る。
