<!-- detailed-design.md のパーツ(§73 マスクの続き 4。§73.17 のプレビューと数え上げの E2E(統合の手順 4b))。節番号(§)は通し番号。§73.12〜§73.13 は mask-preview.md、§73.14〜§73.16 は mask-preview-2.md。目次: ../detailed-design.md -->

### 73.17. プレビューと数え上げの E2E

段 4b(§73.12〜§73.16)を、作ったアプリと本物のヘルパー(`packages/cli/dist` の `mask-service` を Electron の外の Node で起こす)で通して見る(機能試験 FT-5056〜FT-5064、`test-functional/mask-preview.yml`)。書き出しの E2E(§73.11)と同じ見本・同じ前提で流す。

| ファイル | 中身 |
|---|---|
| `packages/app/e2e/mask-preview.spec.ts`(新規) | FT-5056〜FT-5064 |
| `packages/app/e2e/support/mask.ts` | 段 4b の部品(§73.17.2)を足す |
| `packages/app/e2e/packaged/mask-export.spec.ts` | 配布物で行に数が出ること・ヘルパーが同梱の Node で動くことを足す(§73.17.4) |

#### 73.17.1. 見本と前提

- 見本はどのケースも `makeSampleBundle({ panoLevels: 'doubling' })`(§73.11.1。地点 3 つ、正距円筒、データセット 1 つ)。キューブのパノラマを持たないので、キューブのプレビュー(§73.14.5)とキューブの重ね表示の面(§73.15.4)は単体試験だけで確かめる。
- 区画はケースの始めに隣の `.mask.json` へ書く(`projectOf(…)`)。パノラマの区画 PW は +x の壁(赤 (220, 40, 40))の一部を包み、パノラマはべた塗りの緑 `#00ff00`(3 つの地点のどれにも写る)。点群の区画 CW は赤い壁を丸ごと包み、点群は切り取り、パノラマは処理なし。
- 画素はべた塗りの色で見る(見本の壁は単色で、ぼかし・モザイクを当てても色が変わらない)。点が消えたことは、描いた点の数(`drawnPoints`。シェーダが捨てる点も数に入る)でなく、写しの赤い画素の数で見る。
- プレビューと数え上げは区画「マスク」を開いている間と、マスクの編集のセッションの間だけ動く(§73.13.2・§73.14.4)。画素を見る間は区画を開いたままにし、閉じるのは右パネルの別の区画を開くことで行う(右パネルを閉じると 3D ビューの幅が替わり、中央の画素が動くため)。
- 前提は書き出しの E2E と同じ: リポジトリの `packages/cli/dist`(SiteVantage のビルドが作る)と、PATH の Node(22.18 以上)。ヘルパーの子は `e2e/support/processes.ts` の `processesMatching` で、型 `mask-service.*<そのケースの bundle の完全なパス>` で数える(ほかのセッションのヘルパーを数えない)。書き出しの子(`mask.spec.ts` の FT-5053・FT-5054)も同じ部品で型 `export.*<出力先の完全なパス>` で数える。Linux・macOS は `pgrep -f`、Windows は PowerShell の `Get-CimInstance Win32_Process` の `ProcessId`・`ParentProcessId`・`CommandLine` を JSON で読み、コマンドラインを正規表現で見る(親子の木でなくコマンドラインで探すのは、アプリを終えた後に親を失って残った子も数えるため。UT-10009)。

#### 73.17.2. 試験の部品(`e2e/support/mask.ts`)

| 口 | 中身 |
|---|---|
| `maskService(a)`・`maskServiceKill(a)` | main の試験の口(§73.12.6)。状態と子の pid、子の SIGKILL |
| `helperChildren(bundlePath)` | 上の型で `processesMatching`(`e2e/support/processes.ts`。`escapeRe` もそこ)が見つける pid(Windows も数える) |
| `projectOf(...volumes)` | `launchMaskBundle` の `project` に渡す、区画の列の版 3 のプロジェクト |
| `countText(a, row)`・`recordCountTexts(a)`・`countTexts(a)`・`countTextTimes(a)` | 行の数の文。「数え中」は 1 秒ほどしか出ないので、ページの中の `MutationObserver` で文の替わりを覚えて後で読む |
| `panoView(a)`・`enterPano(a)`・`turnTo(a, yaw, pitch)` | パノラマの表示の口(§43)、上部の切り替えで入る、口の向きと画角から割り戻したドラッグで向きを変える |
| `viewImage`・`centerColor`・`colorDistance`・`countPixels`・`changedPixels` | 3D ビューの写しと画素の数え方(中央は 5 × 5 の平均) |
| `setToggle(a, id, on)` | プレビューの入切を `aria-pressed` で合わせる |

#### 73.17.3. ケースの作り

- **FT-5056**: 開く前の 2 秒、`maskService()` の pid が null(区画を開くまで起こさない)。開いた後の文の列に「数え中」が「写る N 枚」より前に出て、同じ区画で書き出したレポートの `volumes[0].panoramas` が N。見本では「数え中…」→「数え中 0 / 3」→ 1 / 3 → 2 / 3 →「写る 3 枚」(開いてから約 1.7 秒)。
- **FT-5057**: 属性編集のモードの一覧の `data-image-id` の並びが口の `found` と同じ。押すと `panoView().currentId` がその地点。左パネルの節 dataset でデータセットを隠すと全部の行が `aria-disabled`(見本のデータセットは 1 つなので点群も隠れる)、戻すと押せる。
- **FT-5058**: パノラマの表示で +x の壁へ向け、中央が緑になる・切で赤・入で緑。続けて区画の開閉の門(§73.13.2): 区画 hideVolume を開くと赤(入切は入のまま)、区画 mask を開き直すと緑。
- **FT-5059**: プレビューを切にして重ね表示を入れ、口の `overlay` が `{ on, imageId, coarse: false, volumes: 1, failed: false }` になってから、落ち着いた写し(500 ms おきの 2 枚の差が無くなるまで待つ)と控えの差の画素の数・外接矩形を見る。切で差が無くなる。
- **FT-5060**: CW で、入にして口の `cloudPreview` が `{ on: true, busy: false, failed: false, applied: true }` になってから赤い画素を数える(4,535 → 0)。べた塗りの色は操作パネルの任意の色の欄(`mask-attr-cloud-color-other`)で `#00ffff` を入れて保存する。
- **FT-5061**: 起こし直しとあきらめ(§73.12.3)。1 回目は区画を開いて子の pid が出たらすぐ止める(まだ何も数えていない)。起こし直した子の pid が出た時に、口の `counts` がどれも `counting` で `done < total`、行が「数え中 k / M」(k < M)であることを見る(数えている途中で起こし直したことを確かめる。数え終えた後の起こし直しでは通らない)。数え終えた後に続けて 2 回止めるときは、止めた後に起こし直した子(状態 `starting`)を、何も応えないうちに止める。数え終えているので新しい子へ送る頼みは無く、パノラマの表示に入っていないのでプレビューの頼みも無いため、2 回の間に `res`・`counted` が届いて落ちた数が戻ることは無い(状態を pid の替わりで待つので、時機に頼らない)。「もう一度試す」の後、新しく置いた区画も数え終わる。
- **FT-5062**: bundle を閉じるのは左パネルの節 site の行を外すこと(`siteClose` を通る)。アプリの終わりは `AppHandle.close()`(終了の `before-quit` の待ち。§73.12.6)。
- **FT-5063**: 道具が無いと分かる前の頼みも出さないことを、パノラマの表示に入った後の `ipcLog()` で見る(`mask:tools`・`mask:save` は在り、数え上げ・プレビューのチャネルは無い)。
- **FT-5064**: 見本の 1 地点を数えるのは 0.1〜0.3 秒なので、Playwright から待って押すと数え終えてしまうことがある。ページの中で行の文が「数え中 k / M」(k ≥ 1)になったのと同じ時に「書き出し…」を `click()` する仕掛けを置いてから区画を開く。書き出しの間は口の `counts` を 100 ms おきに見て、標本が 1 つ以上あり、どれも `counting` で `done` が始めの数 + 1(取り消しの前に届いた 1 地点ぶん)を越えない(標本が無いまま通らない)。終わると文の k が下がらずに数え終える(見本では書き出しの後、2 / 3 から続く)。

#### 73.17.4. 配布物での確かめ(`e2e/packaged/mask-export.spec.ts`)

§73.11.4 の手での確かめに、段 4b の分を足した。配布物には試験の口が無いので、数は画面の文で、ヘルパーの子はコマンド行で見る。

- 区画を保存した後、行の `mask-count` が「写る N 枚」になり、N が書き出したレポートのその区画の `panoramas` と同じ。
- Linux では、数えた後の `pgrep -af mask-service.*<bundle>` の子が 1 つで、コマンド行が `<resourcesPath>/bundle-tools/node/node <resourcesPath>/bundle-tools/cli/dist/main.js mask-service <bundle>` で始まる(同梱の Node と CLI。AppImage では `resourcesPath` が展開先の下)。Windows では `pgrep` が無いので見ない(数が出ることだけを見る)。
- 流し方は §73.11.4 と同じ(`SITE_VANTAGE_PACKAGED_APP` を置いたときだけ流れる)。

#### 73.17.5. E2E で見ないこと(単体試験だけ)

| 見ないこと | なぜ | 確かめている単体試験 |
|---|---|---|
| キューブのプレビュー(worker の差し替え)・キューブの重ね表示の面 | 見本にキューブのパノラマが無い | UT-9555 c・UT-9573〜UT-9577、UT-9585 a・UT-9586 b・UT-9587 a |
| 「(読めないパノラマ N 枚)」 | 見本のパノラマはどれもヘルパーが読める | UT-9503・UT-9514・UT-9544 |
| 重ね表示の段の決め方(上限を越えたら下げる段を 1 度に決める)・応えの形の確かめ | 見本の段 2 の幅は 2,048 で、上限を越えない。ヘルパーは形の違う応えを返さない | UT-9579・UT-9624・UT-9625 |
| セッションの間の粗い追従(100 ms)・ドラッグの間の出し直しの待ち(400 ms) | 時機は時計の差し替えで見る | UT-9559 b・UT-9590 |
| 平均色・ぼかす・モザイクの点群のプレビュー | 色の値は core の計算のまま。手で見た(§73.16.4) | UT-9611・UT-9612 |
| 書き出しの前の取りやめ(`aborted`)の後の 1 回の頼み直し | main がほかの理由で取りやめる場合を起こせない | UT-9615 |
| 重ね表示・点群のプレビューの失敗の印、パノラマのプレビューの失敗の後の読み直し | 見本ではヘルパーが失敗しない | UT-9626・UT-9630〜UT-9632・UT-9636 |
| 子の形の合わない行 | 同梱の CLI は形の合う行だけを書く | UT-9623 |
| 閉じた区画で浮かせた枠の編集の間も頼む | 浮かせた枠の操作は単体試験で見る | UT-9633 |
| IVION のサイトで入切が入のまま `mask:` の IPC を出さない | 見本の IVION のサイトと bundle を同じ実行で行き来しない | UT-9540・UT-9616 |
