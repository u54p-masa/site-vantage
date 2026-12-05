<!-- detailed-design.md のパーツ(§73 マスクの続き。§73.7〜§73.11 の書き出しの道具・書き出し・書き出しの画面・配布物・E2E)。節番号(§)は通し番号。§73 の頭と §73.1〜§73.6 は mask.md。目次: ../detailed-design.md -->

### 73.7. 書き出しの道具の見つけ方

書き出しは core の `sharp`(native)を使うので、Electron のプロセスでは動かせない。bundle-editor のアプリ(手順 5 で消した)と同じく、CLI(`packages/cli`)を Electron の外の Node の子プロセスで起こす(統合の設計 §5.4)。その Node と CLI の入口を `MaskTools` が見つける。中身は bundle-editor の `node-locator.ts` を移し、見つけ方の段と結果の形だけを変えた。

#### 73.7.1. ファイル構成

| ファイル | 中身 |
|---|---|
| `src/main/mask/mask-tools.ts`(新規) | `MASK_NODE_ENV`(`SITE_VANTAGE_NODE`)・`MASK_NODE_MIN_VERSION`(22.18)・`MASK_TOOLS_DIR`(`bundle-tools`)・`VERSION_TIMEOUT_MS`(5 秒)、子の口 `ChildLike`・`SpawnLike`・`spawnChild`(`node:child_process` の `spawn` を包む)、型 `MaskToolsLocation`・`MaskToolsDeps`、`MaskTools` |
| `src/shared/mask-api.ts` | `MaskToolsStatus`(`{ ok, reason? }`) |
| `scripts/build.ts` | esbuild の前に `npx tsc -b ../cli` を流す(CLI の `dist` と、参照で core の `dist`)。失敗したらビルドを止める(UT-9464) |

#### 73.7.2. 見つけ方

| 起こし方 | Node | CLI の入口 |
|---|---|---|
| 配布物(`app.isPackaged`) | `<resourcesPath>/bundle-tools/node/node`(win32 は `node.exe`)だけ。`SITE_VANTAGE_NODE` も PATH も見ない(残った変数が同梱の Node を差し置いて書き出しを止めたり、名指しの別の実行ファイルを起こしたりしないため) | `<resourcesPath>/bundle-tools/cli/dist/main.js` |
| ソースから、`SITE_VANTAGE_NODE` がある(空でない) | そのファイルだけ(無ければ `nodeNotFound`。PATH は見ない) | `<appRoot>/../cli/dist/main.js`(`appRoot` は `main.ts` の `APP_ROOT`) |
| ソースから | PATH を順に(win32 は `PATHEXT` の拡張子を付ける。既定は `.COM;.EXE;.BAT;.CMD`)。シェルの `which`・`where` は使わない | 同上 |

- 見つけた Node を `--version`(`shell: false`、標準出力だけ)で起こし、版が 22.18 以上なら使う。22.18 未満は `nodeTooOld`。起こせない・読めない・5 秒で返らない(子を kill する)は `nodeNotFound`(UT-9442・UT-9443)。
- CLI の入口のファイルが無ければ `cliNotFound`(UT-9444)。
- 結果 `MaskToolsLocation` は `{ ok: true, node, cliEntry }` か `{ ok: false, reason }`。`locate()` は成功だけを覚える(確かめの途中の呼び出しは同じ結果を待つ)。失敗は覚えず、次の `locate()` で確かめ直す(Node や CLI を入れた後に、アプリを起こし直さずに通る)。
- レンダラへは `mask:tools` で `{ ok }` と `reason` だけを渡し、パスは渡さない(§73.8.2)。

### 73.8. 書き出し

#### 73.8.1. ファイル構成

| ファイル | 中身 |
|---|---|
| `src/main/mask/export-host.ts`(新規) | `ExportHost`(bundle-editor の `export-host.ts` を移したもの)。`EXPORT_ABORT_TIMEOUT_MS`(10 秒)・`EXPORT_PROCESS_EXITED`、main の中の出来事の型 `ExportEvent`(パスと `params` を含む)・`ExportStartArgs`・`ExportStartResult` |
| `src/main/mask/export-cleanup.ts`(新規) | kill・異常終了の後片付け `cleanupExport`(bundle-editor のものを移した。規則は CLI の `removeLeftoversSync` と同じ)。規則の値 `CLI_WORK_DIR_PREFIX`・`PARTIAL_NAME` |
| `src/main/mask/export-lines.ts`(新規) | `--progress-json` の行の読み手 `parseExportLine`・`LineSplitter`(bundle-editor の `shared/export-lines.ts` を移した) |
| `src/main/mask/progress-throttle.ts`(新規) | 進捗の間引き `ProgressThrottle`(100 ms に 1 回) |
| `src/main/mask/mask-backend.ts` | `MaskBackend` に書き出しの口(下)と `exportEvent`・`bundleClosed`、写しの関数 `toMaskExportEvent`。`registerMaskIpc` に 6 本 |
| `src/shared/mask-api.ts` | `MaskExportTarget`(`output`・`report`・`existing`・`confirmed`)・`MaskExportRejected`・`MaskExportPhase`・`MASK_EXPORT_PHASES`(core の `PROGRESS_PHASES` の写し。UT-9499)・`MaskExportEvent`・`MASK_EXPORT_EVENT`(`mask:export-event`)・`isMaskExportEvent` |
| `src/shared/bridge-api.ts` | `CHANNELS` の `maskTools`・`maskExportPick`・`maskExportStart`・`maskExportAbort`・`maskExportReveal`・`maskExportOpen` と、`SiteVantageBridge` の同じ名前の 6 つの関数と `onMaskExport` |
| `src/preload/preload.ts` | 6 つの関数は `handle` と `force` だけを渡す。`onMaskExport` は `isMaskExportEvent` で形を見て、`sender` を渡さない |
| `src/main/ipc.ts` | `Backend.bundleAddPath(path)`(`bundlesAdd` の「パスを決めた後」を出したもの)。`BackendDeps.bundleClosed` を `siteClose` のたびに呼ぶ(待たない) |
| `src/main/main.ts` | `MaskTools`(`appRoot: APP_ROOT`・`spawn: spawnChild`)・`ExportHost`(`send` を `mask.exportEvent` へ、`cleanup: cleanupExport`・`tmpDir: os.tmpdir()`)・`MaskBackend` を作り、`Backend` の `bundleClosed` と `before-quit` へつなぐ |
| `src/main/test-hooks.ts` | `TEST_MASK_OUTPUT_ENV`(`SITE_VANTAGE_TEST_MASK_OUTPUT`) |

`MaskBackendDeps` に足した依存: `tools`(`MaskTools.locate`)、`exportHost`(`start`・`abort`・`busy`・`whenIdle`)、`pickSave(defaultPath, kind)`(`dialog.showSaveDialog`。作りは `maskOutputDialog(defaultPath, platform, kind)`: 絞り込みは `kind` で決め、bundle は `.bundle`、NVD は `.nvd`(§75.2)、Linux 以外は `properties: ['showOverwriteConfirmation']` で `confirmed` 真、Linux は渡さず `confirmed` 偽。値は `{ path, confirmed }`(`PickedOutput`)、取りやめは null。試験の口の `SITE_VANTAGE_TEST_MASK_OUTPUT` は `confirmed` 偽。UT-9490)、`reveal(path)`(`shell.showItemInFolder`)、`addBundle(path)`(`Backend.bundleAddPath`)、`send(event)`(`MASK_EXPORT_EVENT` でレンダラへ)。

#### 73.8.2. 受け口

| チャネル | 引数 | 値 | 中身 |
|---|---|---|---|
| `mask:tools` | なし | `MaskToolsStatus` | `tools.locate()` の `ok` と `reason`(UT-9455) |
| `mask:export-pick` | `handle` | `MaskExportTarget`・`{ rejected }`・`null` | 保存のダイアログの既定は bundle と同じフォルダの `<bundle の名前(拡張子を除く)>_masked.bundle`(NVD は `_masked.nvd`、答えに `kind`。§75.2)。取りやめは null。選ばれたら `reader.checkOutput` を通し、通れば `{ handle, output, existing }` を覚えて `{ output, report, existing, confirmed }`(表示の値と、ダイアログの `confirmed`。§73.9.2)を返す。断られたら覚えずに `{ rejected: 符号 }`(パスを含まない。§73.2.4)。取りやめ・断られたときは前に選んだ出力先を残す。ダイアログの間に bundle が替わったら `aborted`(UT-9456・UT-9491) |
| `mask:export-start` | `handle`、`force`(真偽) | `'started'`・`'busy'`・`'unavailable'` | 覚えた出力先が無い(または別の `handle` のもの)・`existing` が空でないのに `force` が偽は `invalidArgument`。書き出し中は `'busy'`。`tools.locate()` が失敗なら `'unavailable'` で子を起こさない。プロジェクトは `reader.projectLoad()` が返す `path`。`exportHost.start({ input: bundle のパス, project, output, force })`(UT-9457)。道具の確かめ・`projectLoad` を待つ間に bundle が替わった・出力先を忘れたら `aborted` で子を起こさない(UT-9491) |
| `mask:export-abort` | なし | `null` | `exportHost.abort()`(書き出し中でなければ何もしない) |
| `mask:export-reveal` | なし | `null` | 最後に `done` になった書き出しの出力を `reveal`。無ければ何もしない(UT-9460) |
| `mask:export-open` | なし | `InstanceView`・`null` | 最後に `done` になった書き出しの出力で `addBundle`(入口の一覧に足す)。無ければ null(UT-9460) |

- `handle` は `isIntId`、`force` は真偽でなければ `invalidArgument`(UT-9461)。`handle` の守り(`unsupported`・`invalidArgument`)は §73.3.3 と同じ。
- 最後の出力は、`exportStart` が `'started'` を返したときに忘れ、その書き出しの `done` の `output`(CLI が改名の後に知らせたパス)で覚える。

#### 73.8.3. 子プロセス

- 引数は bundle-editor と同じ配列: `[cliEntry, 'export', bundle, '--project', project, '-o', output, '--json', '--progress-json']`、上書きなら末尾に `'--force'`。`shell: false`・`windowsHide: true`・標準入出力は 3 つとも pipe。同時に動く書き出しは 1 つ(UT-9445)。
- 終わりは `close` で決める(`exit` の後に届く残りの行も読む)。終了コード 0 は `done`、2 は標準エラーの `error` の行の符号の `failed`(行が無ければ `EXPORT_PROCESS_EXITED`)、130 は `aborted`。ほかのコード・シグナル・起こせないは、後片付けの後に、中止中なら `aborted`、それ以外は `failed`(`EXPORT_PROCESS_EXITED`)(UT-9446・UT-9448)。
- 中止は子の標準入力を閉じる(CLI は標準入力の終わりを 1 度目の SIGINT と同じ中断として扱う)。10 秒(`EXPORT_ABORT_TIMEOUT_MS`)で終わらなければ `SIGKILL` し、出力のフォルダと OS の一時フォルダから、その pid の `.partial` と `bundle-editor-<pid>-` の作業フォルダ、`renamed` で知らされたパスを消す(UT-9447・UT-9449・UT-9450)。
- 標準エラーの行は 1 行 1 JSON(`progress`・`warning`・`renamed`・`error`・`result`)。JSON でない行・形の違う行は捨てる。読み手は CLI の書き手 `ProgressJsonWriter` の出力で突き合わせる(UT-9452〜UT-9454)。

#### 73.8.4. 出来事の写し

`ExportHost` の出来事(main の中の形)を `MaskBackend.exportEvent` が受け、`toMaskExportEvent` でレンダラの形 `MaskExportEvent` に写して `mask:export-event` で送る(UT-9458)。

| main の中 | レンダラへ |
|---|---|
| `progress`(`phase`・`done`・`total`・`entry`) | `{ kind: 'progress', phase, done, total }`。100 ms に 1 回に間引く(`ProgressThrottle`。終わりの前に保留中の最後のものを送る。UT-9451)。`entry`(bundle の中のパス)は渡さない。段が `open`・`aggregate`・`transform`・`write`・`verify` のどれでもなければ捨てる |
| `warning`(`code`・`params`) | `{ kind: 'warning', code }` |
| `done`(`output`・`report`・`elapsedMs`) | `{ kind: 'done', outputName: 出力のファイル名(フォルダを含まない), elapsedMs }` |
| `aborted` | `{ kind: 'aborted' }` |
| `failed`(`code`・`params`) | `{ kind: 'failed', code }` |

- `params` はパスを含みうるので、レンダラへも記録(試験の口の IPC の記録)へも出さない。preload は `isMaskExportEvent` で形を見て、違うものを落とす(UT-9463)。

#### 73.8.5. 閉じるとき・終えるとき

- `MaskBackend.bundleClosed()`: 選んだ出力先・最後の出力を忘れ、閉じた後に届く `done` を覚えないようにしてから、`exportHost.abort()` し、`whenIdle()` で止まるまで待つ(UT-9459)。
- `Backend.siteClose` が毎回 `BackendDeps.bundleClosed` を呼ぶ(待たない)。入口の選び替え(`instancesSelect`)・行の削除(`instancesRemove`)・別のサイトを開く(`siteOpen`)は `siteClose` を通る(UT-9465)。
- アプリを終えるとき(`before-quit`)は、ほかの仕事と同じ `Promise.all` に `bundleClosed()` を入れ、最長で `EXPORT_ABORT_TIMEOUT_MS` + 2 秒だけ待つ。

#### 73.8.6. 試験の口

`SITE_VANTAGE_TEST_MASK_OUTPUT`: 試験の口つきのビルドで試験の口が有効なときだけ、値があれば `pickSave` はダイアログを出さずにその値を `confirmed` 偽で返す(ダイアログが確かめていないので、既にある出力にはアプリが確かめる。`SITE_VANTAGE_TEST_BUNDLE_PICK` と同じ作り。偽のビルドでは分岐ごと落ちる)。試験の口が有効なとき、`reveal` は OS のフォルダを開かず、`mask:export-reveal` の出来事(`{ revealed: true }`。パスを含まない)を記録に残す。

#### 73.8.7. 単体試験の区分

| 範囲 | 中身 | 組み立て |
|---|---|---|
| UT-9442〜UT-9444 | `MaskTools`(§73.7) | 環境変数・在るファイルの集合・platform を差し替え、`--version` は偽の子 |
| UT-9445〜UT-9449 | `ExportHost`(§73.8.3) | 偽の `spawn`(pid 700。標準入力の `end`・`kill` を記録し、行を流す) |
| UT-9450 | `cleanupExport` と CLI の `removeLeftoversSync`(§73.8.3) | 一時フォルダに同じ配置を 2 つ作り、app の規則と、CLI の原文から読んだ値(core の `WORK_DIR_PREFIX`・CLI の `PARTIAL_NAME`)で組んだ CLI の規則を当てる。判定の行が CLI の原文と同じことも見る。`.partial` は core の `tempSiblingPath` で作る。CLI の入口(`@bundle-editor/core` を `dist` から読む)は import しない |
| UT-9451 | `ProgressThrottle`(§73.8.4) | 偽の時計 |
| UT-9452〜UT-9454 | 行の読み手と CLI の書き手(§73.8.3) | CLI の `ProgressJsonWriter` の原文を型を辿らせずに読む |
| UT-9455〜UT-9461・UT-9491 | `MaskBackend` の書き出しの口と `registerMaskIpc`(§73.8.2・§73.8.4・§73.8.5。UT-9491 は待つ間に bundle が替わったときの `aborted`) | 作り物の読み取りプロセス・道具・`ExportHost`・ダイアログ |
| UT-9490 | `maskOutputDialog`(platform ごとの `showOverwriteConfirmation` と `confirmed`。§73.8.1) | 純関数 |
| UT-9499 | `MASK_EXPORT_PHASES` と core の `PROGRESS_PHASES`(§73.8.1) | core の `pipeline/progress.ts` を相対パスで読む(`dist` に頼らない) |
| UT-9462 | `BundleReaderClient.checkOutput` の `rejected`(§73.2.4) | 手で応える偽の子 |
| UT-9463 | preload の 6 つの関数と `onMaskExport`(§73.8.1・§73.8.4) | 偽の `ipcRenderer` |
| UT-9464 | `scripts/build.ts` の CLI のビルド(§73.7.1) | `spawnSync` を偽物にする |
| UT-9465 | `Backend` の `bundleClosed`・`bundleAddPath` と、本物の読み取りプロセスの出力先の確かめ(§73.8.2・§73.8.5) | `backend-bundle.test.ts` の本物の BundleReader |

### 73.9. 書き出しの画面(レンダラ)

統合の手順 4 の設計 §5.5 の「書き出し」。区画「マスク」に「書き出し…」・進み具合の行・結果の行を足し、§73.8 の口を `MaskService` から呼ぶ。進み具合の行の作り(段の名前・棒・取り消し)は AI のラベル付けの区画(機能設計 §14.5.2)に合わせる。

#### 73.9.1. ファイル構成と状態

| ファイル | 中身 |
|---|---|
| `src/renderer/services/mask.service.ts` | 型 `MaskExportState`・`MaskExportBlock`・`MaskOverwrite`、`maskOverwriteAsk`。`MaskService` の `tools`・`exportState`・`exportBlock`・`exportRun`・`exportAbort`・`exportReveal`・`exportOpen`・`exportDismiss`・`exportEvent`。`MaskServiceDeps` の `confirmOverwrite(what, paths)`・`openInstance(row)` と、`bridge` の `maskTools`・`maskExport*` |
| `src/renderer/services/instance.service.ts` | `openBundleRow(row)`(`addBundle` の「行が返った後」を出したもの: 一覧に足して(同じ行なら置き換えて)`select`) |
| `src/renderer/app.config.ts` | `confirmOverwrite`(`ConfirmRequests`。題と押すボタンは `mask.export.overwrite.*`、本文は上書きするものの鍵 `MASK_OVERWRITE_BODY_KEYS`(`mask-ui.ts`。レポートだけは前からの `mask.export.overwrite.body`、bundle は `bodyBundle`、両方は `bodyBoth`)、本文の下にそのパス)、`openInstance: (row) => instances.openBundleRow(row)`、`bridge.onMaskExport((event) => mask.exportEvent(event))` |
| `src/renderer/app/mask-ui.ts` | `MASK_EXPORT_ERROR_CODES`・`MASK_EXPORT_WARNING_CODES`・`maskExportErrorKey`・`maskExportWarningKey`・`elapsedParts`・`MASK_EXPORT_PHASE_KEYS` |
| `src/renderer/app/mask-panel.ts` | 「書き出し…」・進み具合の行・結果の行(§73.9.3) |
| `src/renderer/i18n/ja.json`・`en.json` | `mask.export.*` |

`exportState`:

| `kind` | とき | 持つ値 |
|---|---|---|
| `idle` | 始める前・× で消した後・サイトが替わった後 | なし |
| `running` | `maskExportStart` を呼ぶ直前から、`done`・`aborted`・`failed` が届くまで | `phase`(届くまで null)・`done`・`total`・`aborting`・`format`(入力の種類。§75.2) |
| `done` | `done` の出来事 | `outputName`・`elapsedMs`・`warnings`・`format`(入力の種類。§75.2) |
| `aborted` | `aborted` の出来事 | なし |
| `failed` | `failed` の出来事、出力先を断られた(`rejected`)、`maskExportStart` が `'busy'`・`'unavailable'`・失敗 | `code`・`warnings` |

- `locked` は `running` の間だけ真(追加・編集・削除・読み直し・新しく始めるを受けない。§73.4.3・§73.4.4)。`done`・`aborted`・`failed`・`idle` で偽。`exportRun` の始めから `maskExportStart` の応えまでの間も、同じ操作を受けない(`canEdit` が偽。§73.4.2)。
- `warnings` は `running` の間に届いた `warning` の符号を、届いた順に持つ(次の `running` で空にする)。
- `tools`: `follow` が `mask` が真のサイトを受けたとき、`mask:tools` を 1 度だけ引く。失敗(Result の失敗・reject)なら null のままにし、次の `follow` で引き直す。null の間は押せない理由にしない(道具が無ければ `maskExportStart` が `'unavailable'` を返す)。
- `exportBlock`(押せない理由。押せれば null。理由の文はボタンのツールチップに出す): `status` が `none`・`ready` 以外は `notReady`、区画が 0 件で `masks2dCount` も 0 なら `empty`、編集のセッションの間は `editing`、`exportRun` の途中か `running` なら `running`、`tools` が `ok: false` ならその `reason`(`nodeNotFound`・`nodeTooOld`・`cliNotFound`)。この順に見る。

#### 73.9.2. 操作

- `exportRun()`: `exportBlock` が null のときだけ。毎回 `mask:export-pick` から始める(`done` の後は main が覚えた出力先の `existing` が古いので、選び直さずに `mask:export-start` を呼ばない)。
  1. `maskExportPick(handle)`。null(取りやめ)なら何もしない。約束の reject は `failed`(`code` は `other`)。`{ rejected }` なら始めず、`failed`(`code` はその符号)。Result の失敗は、`aborted`(ダイアログの間に bundle が替わった)なら何もせず、ほかは `failed`(`code` は失敗の種別)。
  2. `maskOverwriteAsk(target)` が null でなければ、`confirmOverwrite(what, paths)` で確かめる(偽なら何もせず `idle` のまま)。`what` は `existing` が `'bundle'` と `'report'` の両方なら `both`、片方ならその方で、`paths` はその表示のパス(`output`・`report`)。聞かないのは、既にあるものが無いときと、`'bundle'` を含み `confirmed` が真(保存のダイアログの `showOverwriteConfirmation` が確かめた。Windows・macOS)のときだけ。Linux は GTK のダイアログが確かめた後に Electron が絞り込みの拡張子を名前に足すことがあり、足した名前の bundle は確かめていないので、`confirmed` が偽でアプリが聞く(ダイアログには確かめを出させず、1 度だけ聞く。UT-9492)。
  3. `running`(`phase` null)にしてから `maskExportStart(handle, existing が空でない)`。応えが `'busy'`・`'unavailable'`・失敗なら `failed`(`code` は `'busy'`・`'unavailable'`・失敗の種別。約束の reject は `other`)で、錠を外す(UT-9493)。
  - どの待ちの後も、待つ間に `follow` が走った(世代が進んだ)なら、応えを捨てて何もしない。
- `exportEvent(event)`: `running` でなければ捨てる(サイトの切り替えで main が止めた書き出しの `aborted` が、`idle` に戻した後に届くため)。`progress` は `phase`・`done`・`total` を写し(`aborting` は残す)、`warning` は控え、`done`・`aborted`・`failed` でその状態にする。
- `exportAbort()`: `running` で `aborting` が偽なら、`aborting` を真にして `maskExportAbort()` を 1 回呼ぶ。頼めなかった(reject・Result の失敗)ときは、同じ書き出し(`running` に入った回数で見分ける)の `running` のままなら `aborting` を偽に戻す(もう一度押せる。UT-9496)。
- `exportReveal()`: `done` のときだけ `maskExportReveal()`。
- `exportOpen()`: `done` のときだけ `maskExportOpen()`。行が返れば `openInstance(row)`(「bundle を開く」と同じ道。入口を選び替えるので、未保存の確認を通ってサイトを閉じ、書き出した bundle を開く)で開いて、その行を返す。返らなければ null。
- `exportDismiss()`: 結果の行の ×。`running` でなければ `idle` に戻す。
- `follow` でサイトが替わったら `idle` に戻し、錠を外す(main はその前に `bundleClosed` で書き出しを止めている。§73.8.5)。

#### 73.9.3. 区画の行と文言

- 「書き出し…」: コマンドバーの右端(追加の後ろ)の文字のボタン。`exportBlock()` が null でなければ `aria-disabled` で淡く描き、ツールチップに `mask.export.block.<理由>` を出し、押下を捨てる。押すと `exportRun()`。
- 進み具合の行(コマンドバーの下。`running` のとき): 「書き出し中 — <段>」(段が届く前は「書き出し中」)、棒(`done / total`。`total` が 0 なら不定の棒)、`total` が 0 でなければ「done / total」、[取り消し](`aborting` の間は押せない)。段の名前は `open` 開く・`aggregate` 色の集計・`transform` 変換・`write` 書き込み・`verify` 確かめ。
- 結果の行(`done`・`aborted`・`failed` のとき。× で消せる):
  - `done`: 「書き出しました: <ファイル名>(m 分 s 秒)」(`elapsedParts`。秒は切り捨て)と、[フォルダを開く](`exportReveal`)・[この bundle を開く](`exportOpen`)。NVD は [この NVD を開く] と注記(§75.2)。[この bundle を開く] で開けなかった(reject・Result の失敗・main が行を足せない null)ら、その結果の行に「書き出した bundle を開けませんでした」(`mask.export.openFailed`)を出す。押したときの状態の間だけ出し、× で消す・次の書き出しで消える(UT-9497)。
  - `aborted`: 「書き出しを取りやめました」。
  - `failed`: `maskExportErrorKey(code)` の文(知らない符号は「書き出しに失敗しました(<符号>)」)。
  - 注意があれば(`done`・`failed`)、たたんだ「注意 N 件」の下に、1 件ずつ `maskExportWarningKey(code)` の文(知らない符号は「注意(<符号>)」)。
- 誤りの文を持つ符号(`MASK_EXPORT_ERROR_CODES`): core の `ERROR_CODES` のうち書き出しで出るもの(`OUTPUT_SAME_AS_INPUT`・`OUTPUT_SAME_AS_PROJECT`・`OUTPUT_DIR_NOT_FOUND`・`OUTPUT_EXISTS`・`PROJECT_SOURCE_MISMATCH`・`PROJECT_BUNDLE_NOT_FOUND`・`PROJECT_NOT_FOUND`・`PROJECT_VERSION`・`PROJECT_INVALID`、読めないエントリの `ZIP_CORRUPT`・`NVR_FORMAT`・`NVR_HASH`・`TILE_FORMAT`・`POTREE_FORMAT`・`POTREE_NODE`、`VOLUME_SELF_INTERSECT`・`VOXEL_LIMIT`、`INTERNAL`)と、アプリの `EXPORT_PROCESS_EXITED`・`busy`・`unavailable`。空きの不足と書き込みの権限が無いこと(読み取りだけのフォルダへの書き出しなど)は core に符号が無く、CLI は `INTERNAL` で知らせるので、`INTERNAL` の文で両方に触れる。
- 注意の文を持つ符号(`MASK_EXPORT_WARNING_CODES`): core の `WARNING_CODES` のうち書き出しで出るもの(`PROJECT_SOURCE_NAME_DIFFERS`・`PROJECT_SOURCE_SIZE_DIFFERS`・`PROJECT_LEGACY_MIGRATED`・`DUPLICATE_ENTRY_NAME`・`PANO_NVR_MISSING`・`PANO_INFO_MISSING`・`NVR_NOT_LISTED`・`VISIBILITY_MISSING`・`MASK2D_NVR_MISSING`・`MASK2D_NOT_VISIBLE`・`VOLUME_NOT_VISIBLE`・`VOLUME_NO_POINTS`・`VOLUME_NO_POINTS_GRAY`)。レンダラには `params` が届かないので(§73.8.4)、文は差し込みを持たない。文は bundle-editor・CLI の辞書を元に、SiteVantage の言い方(「点群マスク」は「マスク」、「Panoマスク」は「パノラマに描いたマスク」)にした。

#### 73.9.4. 単体試験の区分

| 範囲 | 中身 | 組み立て |
|---|---|---|
| UT-9466〜UT-9473・UT-9492・UT-9493・UT-9496 | `MaskService` の書き出し(§73.9.1・§73.9.2。UT-9492 は上書きの確かめ、UT-9493 は失敗の道、UT-9496 は取り消しの失敗) | `mask.service.test.ts` の作り物の bridge(pick と start は試験が応える)と本物の `HideVolumeService` |
| UT-9474・UT-9475 | 符号の鍵・辞書・`elapsedParts`(§73.9.3) | 純関数と辞書、core の `errors.ts` の原文 |
| UT-9476・UT-9477 | 区画のボタン・進み具合の行・結果の行(§73.9.3) | `mask-panel.test.ts` の作り物で部品を作り、原文で出す条件を見る |
| UT-9478 | `app.config.ts` の配線と `openBundleRow`(§73.9.1) | 原文 |

### 73.10. 配布物(書き出しの道具の同梱)

配布物(Windows の exe と Ubuntu の AppImage・.deb)は、§73.7 の見つけ方が配布物で探す Node と CLI と、その依存を `resources/bundle-tools/` に同梱する(統合の設計 §5.4)。`sharp` はここにだけ置き、Electron のプロセス(main・レンダラ・読み取りプロセス)の束には入れない。Electron のプロセスは子プロセスの引数にパスを渡すだけで、`bundle-tools` の中を読まない。

```
resources/bundle-tools/
  node/          node(Windows は node.exe)、LICENSE
  cli/           package.json、dist/
  node_modules/  @bundle-editor/core(package.json と dist/)、sharp、@img/sharp-<その OS>、ほかの依存
```

CLI は `cli/dist/main.js` から親へ辿って `bundle-tools/node_modules` の依存を読む。`cli/node_modules` は作らない。

#### 73.10.1. ファイル構成

| ファイル | 中身 |
|---|---|
| `scripts/package/fetch-node.ts`(新規) | `BUNDLED_NODE_VERSION`(`22.23.4`。bundle-editor の配布物と同じ)・`ToolsTarget`(`'win32'`・`'linux'`)・`nodeArtifact`・`nodeCacheDir`(`.package/cache/node/v<版>`)・`readTarGzEntries`・`archiveNodeSha256`・`ensureNode` |
| `scripts/package/bundle-tools.ts`(新規) | `BUNDLE_TOOLS_DIR`(`bundle-tools`。`MASK_TOOLS_DIR` と同じ)・`BUNDLE_TOOLS_NPM_CI_ARGS`・`ALLOWED_SHARP_NATIVE`・`expectedToolPackages`・`stageBundleTools`・`verifyBundleTools` |
| `scripts/package/fetch.ts` | `findShasum`(SHASUMS256 の行から値を引き、無ければ null)を足し、`parseShasums` はそれの無ければ止める形にした |
| `scripts/package/stage.ts` | `copyTree` に写さない相対パスの集合 `skip` を足す。`createBuildInfo` の汚れの確かめに `packages/cli` と直下の `package-lock.json` を足す |
| `scripts/package/builder-config.ts` | `extraResources` に `bundle-tools` と `bundle-tools/node_modules` の 2 項目を足す(Linux の設定も引き継ぐ)。electron-builder は写し元の直下の `node_modules` を `filter` に関わらず落とすので、`node_modules` はそれ自体を写し元にした項目で写す |
| `scripts/package/verify.ts` | 項目「書き出しの道具」を足す。`verifyUnpacked` の「依存」の決まりを §73.10.4 のとおりに変える |
| `scripts/package-win.ts`・`scripts/package-linux.ts` | 配置の段で `stageBundleTools`、確かめの段で `verifyBundleTools` の違反を項目「書き出しの道具」で集める |

#### 73.10.2. Node の取得(`fetch-node.ts`)

- `nodeArtifact(target, version?)`: 取得元は `https://nodejs.org/dist/v<版>/`。win32 は `node-v<版>-win-x64.zip`(中の `node-v<版>-win-x64/node.exe` と `LICENSE`)、linux は `node-v<版>-linux-x64.tar.gz`(中の `node-v<版>-linux-x64/bin/node` と `LICENSE`)。照合の元は同じフォルダの `SHASUMS256.txt`。
- `ensureNode(target, dest, options?)`: Electron と同じ `ensureVerified`(§1.6)で書庫を `.package/cache/node/v<版>/` に取り(在ればそれを)、sha256 を `SHASUMS256.txt` と比べる。合わないキャッシュは取り直さずに止める。合えば `node`(か `node.exe`)と `LICENSE` だけを `dest` へ出す。win32 は出した `node.exe` を `SHASUMS256.txt` の `win-x64/node.exe` の行とも比べる。linux は実行の印(0755)を付ける。返すのは 2 つのパスと node の sha256。`options` は試験の口(`cacheDir`・`fetchFn`・`version`・`log`)。
- tar.gz は子プロセスを使わず `readTarGzEntries` で読む(gunzip して ustar の見出しを辿る。GNU の長い名前 `L` と pax の `path` を読む)。確かめも同じ読み方を使う。

#### 73.10.3. 依存の入れ方と置き方(`bundle-tools.ts` の `stageBundleTools`)

1. `<resources>/bundle-tools` を作り直し、`ensureNode` で `node/` を置く。
2. 作業フォルダ(`<work>/bundle-tools-deps`)に、直下の `package-lock.json` と `package.json`、`packages/core`・`packages/cli` の `package.json` だけを写し、`npm ci --workspace=@bundle-editor/cli --omit=dev --os=<win32|linux> --cpu=x64 --ignore-scripts --no-audit --no-fund` を流す(linux は `--libc=glibc` を足す)。0 以外で止める。
3. `expectedToolPackages` の集合のパッケージだけを作業フォルダから `bundle-tools/node_modules/<置き場>` へ写す(パッケージの中の入れ子の `node_modules` は集合の別の項目として写す)。`@bundle-editor/core` は作業フォルダのリンクを写さず、リポジトリの `packages/core` の `package.json` と `dist/` を写す。集合の外で入ったもの(今は `tslib`)は写さず、名前を出す。
4. `cli/` へ `packages/cli` の `package.json` と `dist/` を写す。
- 写すときは `.map`・`.d.ts`・`.tsbuildinfo` を外し(`isExcludedFile`)、シンボリックリンクがあれば止める。集合のパッケージを npm ci が入れていなければ止める。

`expectedToolPackages(lockfile, target)`: lockfile の `packages` の `packages/cli` から `dependencies` と `optionalDependencies` を Node の解決と同じく親へ辿り、`dev` を除き、`os`・`cpu`・`libc`(否定の `!` を含む)が対象(x64。linux は glibc。win32 は `libc` の指定があれば外す)に合うものだけを集める。ワークスペースのリンクは先を辿る。置き場は `bundle-tools/node_modules` からの相対パス(`node_modules/x` は `x`、`packages/core` は `@bundle-editor/core`、`packages/core/node_modules/x` は `@bundle-editor/core/node_modules/x`)。`packages/cli/node_modules/x` は置けないので止める。lockfile に無い必須の依存も止める。並べて返す。

#### 73.10.4. 確かめ

`verifyUnpacked`(項目「依存」):

- `resources/` の下の `node_modules` は `resources/bundle-tools/node_modules`(とその中の入れ子)だけを許す。ほかの場所(`resources/app/node_modules`・`resources/bundle-tools/cli/node_modules` など)は今までどおり外れ。
- `resources/app/dist/main/*.mjs` に `bundle-tools/node_modules` か `@img/sharp`(sharp の作り済みの部品の名前)の文字列があれば外れ(`ELECTRON_BUNDLE_FORBIDDEN`。パスの組み立ての `'bundle-tools'` は在ってよい)。
- 今ある native の決まり(win32 は ELF・Mach-O・リンク、linux は PE・Mach-O・リンクを置かない)と `.map`・`.d.ts` の決まりは `resources/` の全体に掛かるので、`bundle-tools` にもそのまま掛かる。

`verifyBundleTools({ target, resourcesDir, repoRoot, nodeCacheDir? })`(項目「書き出しの道具」。違反の文の配列を返し、投げない):

- `bundle-tools/` の直下は `node`・`cli`・`node_modules` だけで、3 つとも在る。
- `node/` は実行ファイルと `LICENSE` だけ。実行ファイルは対象の OS の x64(win32 は PE、linux は ELF)で、linux は実行の印が付いている。sha256 が照合の元と同じ: win32 は `SHASUMS256.txt` の `win-x64/node.exe` の値、linux は `SHASUMS256.txt` の値と合う書庫の中の `bin/node` の値(linux の `SHASUMS256.txt` は `bin/node` だけの行を持たない)。照合の元はキャッシュの `SHASUMS256.txt` と書庫で、無い・合わないも違反。
- `cli/` は `package.json` と `dist/` だけで、`cli/dist/main.js` が在る。
- `node_modules/` のパッケージの集合が `expectedToolPackages` とちょうど同じ。`@img/sharp-*` は対象の OS のものだけ(win32 は `sharp-win32-x64`、linux は `sharp-linux-x64` と `sharp-libvips-linux-x64`。別の OS のものは「集合に無い」でなくこの違反 1 件にする)。
- `bundle-tools` の下にシンボリックリンク・`.map`・`.d.ts` が無い。

AppImage と .deb の中身が展開済みのフォルダと同じ、という確かめ(§29.6)はそのまま `bundle-tools` を含めて当たる。

#### 73.10.5. 大きさ

展開済みのフォルダは Node の実行ファイルと sharp の native(libvips)の分だけ増える。上限の既定(250 MiB。§1.6 の `SITE_VANTAGE_PACKAGE_MAX_MB`)は変えない。2026-11-29 の実測:

| 配布物 | `bundle-tools` の全体(うち `node/`・`node_modules/`) | 展開済みのフォルダ(前 → 後) | 外側の成果物 |
|---|---|---|---|
| Windows | 110.1 MiB(83.1・26.9) | 417.3 → 527.4 MiB | exe 141.7 MiB |
| Linux | 145.6 MiB(119.3・26.2) | 338.3 → 483.8 MiB | AppImage 180.9 MiB |

#### 73.10.6. 単体試験の区分

| 範囲 | 中身 | 組み立て |
|---|---|---|
| UT-9479〜UT-9481 | `nodeArtifact`・`findShasum`・`ensureNode`・`readTarGzEntries`(§73.10.2) | 偽の `fetch`・一時フォルダのキャッシュに合成の zip と tar.gz |
| UT-9482 | `expectedToolPackages`(§73.10.3) | 本物の直下の `package-lock.json` と、合成の lockfile |
| UT-9483 | `verifyUnpacked` の「依存」の決まり(§73.10.4) | `verify.test.ts` の合成の展開済みフォルダ |
| UT-9484・UT-9485 | `verifyBundleTools`(§73.10.4) | 一時フォルダに合成した置き場の木(集合は本物の lockfile から)と Node のキャッシュ |
| UT-9486 | `stageBundleTools`(§73.10.3) | 偽の `run`(npm ci の代わりにパッケージ・余分・リンクを作る)とキャッシュの合成の書庫 |
| UT-9487 | `builderConfig`・`linuxBuilderConfig` の `extraResources`(§73.10.1) | 設定の値 |

### 73.11. 機能試験(E2E)の見本と手順

区画「マスク」の E2E(FT-5044〜FT-5055。機能試験の一覧は `test-functional/mask.yml`)の見本の bundle と共通の手順。どれも試験の側のコードで、製品には入らない。

#### 73.11.1. ファイル構成

| ファイル | 中身 |
|---|---|
| `e2e/mask.spec.ts`(新規) | FT-5044〜FT-5055 |
| `e2e/packaged/mask-export.spec.ts`(新規) | 配布物からの書き出しの手での確かめ(§73.11.4。`SITE_VANTAGE_PACKAGED_APP` があるときだけ流れる) |
| `e2e/support/mask.ts`(新規) | `launchMaskBundle`・`openMaskSection`・`addMaskAtCenter`・`saveMaskSession`・`maskRows`・`maskJsonPath`・`readMaskJson`・`runExport`・`maskProbe`、環境変数の名前 `TEST_MASK_OUTPUT_ENV`・`MASK_NODE_ENV`(製品のコードを読まないので写す) |
| `e2e/fake-ivion/sample-bundle.ts` | `makeSampleBundle` の `panoLevels`(下) |
| `e2e/fake-ivion/pano-map-site.ts` | `panoMapSite` の `levels` に `'doubling'` を足す |
| `e2e/support/bundle.ts` | `launchWithBundle` の `beforeLaunch(path)`(bundle を書いた後・起こす前に呼ぶ。隣に `.mask.json` を置く) |
| `e2e/support/app.ts` | `RightSectionName` に `'mask'` |

#### 73.11.2. 書き出しが通る見本(`panoLevels: 'doubling'`)

- core のマスクの書き出しは、パノラマの 4 つの段のタイルの大きさが段ごとに 2 倍であることを要る(`pano-mask.ts` の `assumeBaseTile`・`levelOf`)。今の見本(§72.9)の `.nvr` は段 0 だけが中身(横 4,096、一辺 512 px のタイル 8 × 4)で、ほかの段は 1 バイトの空なので、書き出すとパノラマで止まる。
- `makeSampleBundle({ panoLevels: 'doubling' })` は、段 0〜3 を一辺 64・128・256・512 px のタイル 8 × 4(横 512・1,024・2,048・4,096。上の段の写真を 1/k に縮めたもの)にした `.nvr` を使う。奥行きの段(エントリ 128〜159)と、点群・地図・階は今の見本と同じ。省けば今の見本のまま(手順 3 の E2E は変わらない)。`panoMapSite` の結果は段の形ごとにプロセスの中で 1 度だけ作る。
- 本物の CLI での確かめ(2026-11-29): 区画 1 つ(水平の矩形 2 m × 2 m、パノラマはぼかす 1.0°、点群は切り取り)のプロジェクトで `node packages/cli/dist/main.js export … --json` が終了コード 0 で、約 5 秒。レポートの `volumes` が 1 件(点 441 を除いた)、`panoramas` が 3 件。

#### 73.11.3. 手順と口

- 起こし方: `launchMaskBundle(caseId, { output?, panoLevels?, project?, extraEnv? })` が見本を作業フォルダの `bundles/sample-office.bundle` に書き、`project` があれば隣に `sample-office.mask.json` を書き(引数は見本の `{ fileName, size, serial }`)、`SITE_VANTAGE_TEST_BUNDLE_PICK` と `SITE_VANTAGE_TEST_MASK_OUTPUT`(既定は作業フォルダの `out/masked.bundle`)を入れて起こし、「bundle を開く」で開く。main は `SITE_VANTAGE_TEST_MASK_OUTPUT` を起動のときに読むので(§73.8.6)、出力先は起動ごとに 1 つ。`runExport(a, output)` は起動のときの値と違う `output` を受けない。
- 区画の編集はスペースクリアの客のセッションなので、操作パネルの `data-testid` はスペースクリアと同じ `hide-volume-*`。追加は「追加」→ 3D 表示の中央(当たらなければ中央から外へ格子に探した最初の点群の当たり)をクリック → 操作パネルの保存。保存の終わりは口 `mask()` の `editing` が偽になることで待つ。操作パネルの題(`hide-volume-ops-title`)は、マスクのセッションで「マスクを追加」「マスクを編集」、スペースクリアのセッションで「スペースクリアを追加」を見る(§62.28.2 の客の文言。埋め込みの姿だけで、浮かせた窓の題は見ない)。
- 口: マスクの状態は main の口 `mask()`(§73.6.3)、セッションはスペースクリアの renderer の口 `hideVolume()` の `session`、IPC の記録は `ipcLog()`。
- 書き出しの子の確かめ: 型 `export.*<出力のパス>` に合うコマンドラインの子(CLI の引数に出力のパスが入る。`e2e/support/processes.ts` の `processesMatching`。Linux・macOS は `pgrep -f`、Windows は `Get-CimInstance Win32_Process`。§73.17.1)。アプリを終えた後・取り消した後に 0 件になるまで待つ。
- Node が無いとき(FT-5055)は `SITE_VANTAGE_NODE` に無いパスを入れて起こす(§73.7.2。PATH も見ないので必ず `nodeNotFound`)。
- 書き出しのケースは、リポジトリの `packages/cli/dist`(SiteVantage のビルドが作る。§73.7.1)と PATH の Node(22.18 以上)を使う。

#### 73.11.4. 配布物からの書き出しの確かめ(`e2e/packaged/mask-export.spec.ts`)

組み立てた配布物で書き出しが通ることを 1 回通して見る、手での確かめ(番号の付いた FT ではない。統合の手順 4 の設計 §6 の「配布物」)。環境変数 `SITE_VANTAGE_PACKAGED_APP` に実行形式のパスを置いたときだけ流れ、無ければ飛ばす(ふだんの `npx playwright test` では skipped の 1 件)。

- 配布物には試験の口が無い(`__SV_TEST_HOOKS__` が偽)ので、`SITE_VANTAGE_TEST_BUNDLE_PICK`・`SITE_VANTAGE_TEST_MASK_OUTPUT` と口 `mask()` は使えない。起こした後に main の `dialog.showOpenDialog`・`dialog.showSaveDialog` を `electronApp.evaluate` で、見本の bundle と出力先を返すものに差し替え、画面は `data-testid` だけで操作する。置けたことは操作パネルの[保存]が押せるようになる(`aria-disabled` が外れる。`saveBlock` が `notPlaced` でなくなる)ことで見る。
- 流れ: `makeSampleBundle({ panoLevels: 'doubling' })` を開く → 区画「マスク」→「追加」→ 3D 表示の中央から外へ格子にクリック → 保存 → 行の要約が「ぼかす / 切り取り」→「書き出し…」→ 結果の行が `done`。出力とレポートが在り、レポートの区画が置いた 1 つで、FT-5051 と同じ効き目(`removedPoints` > 0・`panoramas` > 0、`VOLUME_NO_POINTS`・`VOLUME_NOT_VISIBLE` が無い)。
- 同梱の Node が書き出したことの確かめ: `SITE_VANTAGE_*` を外し、PATH から `node`(Windows は `node.exe`)の在るフォルダを除いて起こす(その PATH で `node --version` が `ENOENT` になることを先に確かめる)。Linux では書き出しの間に `pgrep -af 'export.*<出力のパス>'` で子のコマンド行を拾い、`<resourcesPath>/bundle-tools/node/node ` で始まることを確かめる(Windows では見ない)。
- 作業フォルダは `temp/site-vantage-ft/packaged-mask-export/`。Linux は `HOME`・`XDG_CONFIG_HOME` をその下へ向ける。Windows の userData は利用者の `%APPDATA%` のままなので、SiteVantage を閉じてから流す(多重起動は 1 つに絞られる)。
- Linux(コンテナ。`npm run package:linux -- --keep-work` の後。.deb の段で止まっても展開済みのフォルダと AppImage はできている):

  ```
  cd packages/app
  SITE_VANTAGE_PACKAGED_APP=$PWD/.package/work-linux/out/linux-unpacked/site-vantage xvfb-run -a npx playwright test e2e/packaged/mask-export.spec.ts --reporter=list
  SITE_VANTAGE_PACKAGED_APP=$PWD/.package/work-linux/out/site-vantage-0.1.0-linux-x86_64.AppImage xvfb-run -a npx playwright test e2e/packaged/mask-export.spec.ts --reporter=list
  ```

  AppImage は FUSE が無ければ `APPIMAGE_EXTRACT_AND_RUN=1` を付けて起こす(試験が付ける)。
- Windows(リポジトリで `npm ci` を直下と `packages/app` で流した後。外側の exe は中の exe を `ExecWait` で起こすだけで Playwright が中の出力を読めないので、外側の exe を 1 度起こして展開された中の exe を指す。PowerShell):

  ```
  cd packages\app
  $env:SITE_VANTAGE_PACKAGED_APP = "$env:LOCALAPPDATA\site-vantage\app-<ID>\site-vantage.exe"
  npx playwright test e2e/packaged/mask-export.spec.ts --reporter=list
  ```
