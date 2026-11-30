# 統合の手順 4 の段 4d: 点群の重なりの整理 — 実装の計画

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** bundle を開いた SiteVantage で、複数のデータセットの点群が重なる所を 5 cm の升ごとに 1 つのデータセットに決め、ほかのデータセットの点を描かない(表示だけ)。点群の表示の吹き出しのチェック「重なりの整理」で入切し、数えている間は進み具合(%)を出す。

**Architecture:** 数えるのは読み取りプロセス(utilityProcess)の中の `worker_threads` のスレッドで、bundle-editor の `overlap-engine`・`overlap-counts`・`overlap-cache`・`overlap-worker`・`overlap-host` と `shared/overlap-grid` を `packages/app` へ移して使う(core の `PotreeCloud`・`decodeNode` で解凍済みの potree を読む)。勝ちの表は、変わったときだけ読み取りプロセス → main へ送り、main は最後の 1 つを持ってレンダラへ「世代が進んだ」とだけ知らせ、レンダラが引く。点ごとの印(なし・勝ち・負け)はレンダラが付け、4b の `svMask` と同じく 1 コマあたりの点の数を区切って頂点の属性 `svOverlap` に置き、共有の uniform `uOverlapOn` で描き分ける。

**Tech Stack:** Electron(main・preload・レンダラ・utilityProcess)、Node の `worker_threads`、Angular(signal)、three.js、vitest、Playwright。core と CLI は書き換えない。

**Spec:** [integration-step4-design.md](integration-step4-design.md) §5.12(4d の作り。2026-11-30 に足した)と §5.9、§2.4、§5.10、§6 の 4d の行、§9 の 17〜19。4a〜4c の作りは同 §10 と、SiteVantage の詳細設計 §72(`docs/features/site-vantage/detailed-design/bundle-source.md`。読み取りプロセス §72.3)・§73.16(`detailed-design/mask-preview-2.md`。`svMask` の当て方)・§47(`detailed-design/cloud-settings.md`。点群の表示の設定)。

移す元(bundle-editor のアプリ): `packages/bundle-editor-app/src/reader/overlap-engine.ts`・`overlap-counts.ts`・`overlap-worker.ts`・`overlap-host.ts`・`overlap-marks.ts`・`overlap-cache.ts`、`src/shared/overlap-grid.ts`、`src/renderer/view/cloud-overlap.ts`、`src/renderer/services/cloud-overlap.service.ts`。試験は `packages/bundle-editor-app/test/reader/overlap-*.test.ts`・`test/shared/overlap-grid.test.ts`・`test/renderer/view/cloud-overlap.test.ts`・`test/renderer/services/cloud-overlap.service.test.ts`。決まりと値の正は bundle-editor の機能設計 `docs/features/bundle-editor/functional-design/20-cloud-overlap-winner.md`(§2.32)・詳細設計 `detailed-design/31-cloud-overlap-winner.md`(§4.73)。

## Global Constraints

4a〜4c の「全体の決まり」([integration-step4c-plan.md](integration-step4c-plan.md))は、番号の行を除いてそのまま効く。要る所だけ写す。

- `packages/app` は独立した導入のまま(直下の npm の workspace に入れない)。core は相対パスで読む。core から値で読む入口は `shared/be-core.ts`・`main/bundle/reader/be-read.ts`・`be-project.ts` の 3 つだけ。**`packages/core` と `packages/cli` のソースは変えない。**
- **`packages/bundle-editor-app` は触らない。** 移した先(`packages/app`)を正にし、bundle-editor のアプリの写しと試験は手順 5 でアプリごと消す。それまで bundle-editor のアプリは今のまま動き、試験も通る。
- IVION のサイトを開く動きを変えない。`capabilities.overlap` が偽のとき、`overlap:` で始まる IPC を 1 つも出さず、読み取りプロセスも worker も起こさない(IVION は読み取りプロセスを持たない)。
- 書き出しに効かない。マスクの区画・プレビュー・書き出し・スペースクリアの動きと試験の ID を変えない。ソースの文面を確かめる試験は、変えた所だけ書き直し、書き直した ID を報告に全部挙げる。
- レンダラからファイルのパスを受け取らず、レンダラへパスを渡さない。`.overlap.bin` のパスは読み取りプロセスの中だけで求める。
- `sharp` を Electron のプロセス(main・レンダラ・読み取りプロセスと、その worker)に読み込まない(設計 §2.4)。
- 決まりと値は bundle-editor のまま(設計 §5.12 の「決めの元にしたもの」): 5 cm の升(広げるときは 2 倍ずつ)、階ごとの四角柱、3 点未満と同数は勝ちなし、近所の多数決、1 m² 未満のまとまりの併合、高さ ±約 0.5 m、データセットは 254 まで、勝ちの点は 1.5 倍、送る間隔(進み具合 5 秒、決め直し 30 秒か前回の 10 倍)、`.overlap.bin` は版 4。
- コードのコメントと設計書は日本語。コメントは設計書の節番号を指す。4d の詳細設計は **§74**(新しいファイル `docs/features/site-vantage/detailed-design/overlap.md`。50 KB を越えそうなら `overlap-2.md` へ分け、節番号は変えない)、機能設計は §74(`functional-design/overlap.md`)、要件は §3.80・§5.80・§6.80(`requirements/overlap.md`)。移したファイルの頭のコメントは、bundle-editor の節(§2.32・§4.73)から SiteVantage の §74 へ指し替え、移した元を 1 行で書く。
- 単体試験の番号は **UT-9706 から**、E2E は **FT-5072 から**、要件は **REQ-1236・AC-1868 から**。移した試験も SiteVantage の新しい番号にし、試験の一覧の説明に bundle-editor の元の番号(例「bundle-editor の UT-1863 を移した」)を書く。足した単体試験は `docs/features/site-vantage/test-unit/overlap.yml`(新規。50 KB を越えたら `overlap-2.yml`。`test-unit.yml` の `meta.parts` に足す)に載せる。タスクの始めの番号は controller が渡す。
- 文言の鍵は `settings.cloudOverlap` で始める(`ja.json` と `en.json` の両方)。
- タスクごとに、型検査・単体試験・ビルドを通してからコミットする。コミットのメッセージは日本語で `feat(site-vantage): …(統合の手順 4d)` の形(試験は `test(site-vantage)`、文書は `docs:`)。末尾に `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` を付ける。
- 作業ツリーは別のセッションと共有。ブランチを替えない。`git add -A`・`git stash`・`git clean` を使わず、自分が変えたファイルを名指しで add する。`packages/app/inference/`・`docs/idea-*.md`・`.claude/`・`temp/` に触らない(`temp/rvc.main/` は読むだけ)。E2E・配布物の組み立ては、依頼書が言うときだけ流す。

確かめのコマンド:

```bash
cd /workspace/packages/app && npm run typecheck && npx vitest run && npm run build
```

既に揺らぐと分かっている試験(直さない。落ちたら流し直す): `ivion-client.test.ts` の UT-18 b・c、`plate-csv.test.ts` の「書き込み・rename・open の失敗」、`pin-job.test.ts` の UT-477、`auth-flow` の UT-41、`tiled-service` の UT-2477 d、`model3d-backend` の UT-1311 b、UT-9293、`backend-bundle` の時間の試験。

スペースクリアの E2E で既に落ちているもの(直さない。main と比べて同じ所・同じ値で落ちることを見る): FT-4414・FT-4415・FT-4417〜FT-4420・FT-4423、揺らぐ FT-4447、参考の `hide-volume-3.spec.ts:520`。

## Review Focus

設計が名指ししていないが、使う人が当たりそうな所。各行の試験は、持ち主のタスクに入れてある。

1. **数えている途中に閉じる・切り替える・アプリを終える。** 閉じるのが main の待ち(3 秒)の内に終わり、worker が残らず、書きかけの `.overlap.bin.tmp` が残らない。次に同じ bundle を開くと、書けた段から続ける(書けていなければ最初から)。→ Task 2(閉じるときの保存の打ち切りと後片付け)。
2. **キャッシュが使えないとき。** 読むだけのフォルダ・別の bundle のキャッシュ(名前・大きさ・serial が違う)・壊れたファイル・bundle-editor が書いたキャッシュ。黙って数え直し(読めるなら続け)、知らせを出さない。書けなくても数えた結果で描く。→ Task 1(往復と壊れたファイル)、Task 2(書けないフォルダ)。
3. **データセットが 1 つ・点群の無いデータセットがある・1 つの解凍が失敗した。** 1 つなら数えずに `done`。点群の無いもの・解凍に失敗したものは候補から外し、残りで数える。チェックはどの場合も押せる。→ Task 2。
4. **入切とデータセットの表示を素早く替える。** 数えている途中の切 → 入、切の間にデータセットを隠す・戻す。数え直さず、`overlap:start` を 2 度送らず、最後の表と今の隠し方が合う。→ Task 3(main の 1 度だけ)、Task 5(サービス)。
5. **負けの点を拾う・副の画面・表が来る前に載ったノード。** 入の間、計測とクリックが負けの点に当たらない(切なら当たる)。副の画面でも同じに描き分ける。表が来る前に見せていたノードも、来た後の描画で印が付く。→ Task 4。

## 計画で決めた値

| 項目 | 値 | なぜ |
|---|---|---|
| bundle-editor のアプリの写し | 手順 5 まで触らない。`packages/app` の側を正にし、直すのはそちらだけ | 手順 5 でアプリごと消す。それまで bundle-editor のアプリを動かしておく |
| 移す先 | 格子 `shared/overlap-grid.ts`、勝ちの表 `shared/overlap-table.ts`(`overlap-counts.ts` の `WinnerTable`・`WinnerTableWire` と探索の関数を切り出す)、数え `main/bundle/reader/overlap-counts.ts`・`overlap-engine.ts`・`overlap-cache.ts`・`overlap-worker.ts`・`overlap-host.ts`、点の印と描き方 `renderer/view/cloud-overlap.ts` | 勝ちの表は読み取り側(作る)とレンダラ(引く)の両方が使う。レンダラは `main/` を読めない |
| `overlap-marks.ts` | 移さない。同じ式をレンダラの `overlapPointMarks`(単精度の位置 + ノードの隅 + データセットの行列)で書き直す。試験(高さの判定)は移す | 印はレンダラで付ける(設計 §5.12) |
| core から | `be-read.ts` に `PotreeCloud`(core の `read.ts`)と `decodeNode`(core の `potree/node-codec.ts` を直に。`read.ts` に無く、core を変えないため)を足す | 入口は `be-read.ts` だけ。`node-codec.ts` は `node:zlib` と誤りの型だけを読み、`sharp` を辿らない |
| worker の束 | `src/main/bundle/reader/overlap-worker.ts` → `dist/main/overlap-worker.mjs`(`scripts/build.ts` に読み取りプロセスと同じ設定で 1 行)。起こすのは `new Worker(new URL('./overlap-worker.mjs', import.meta.url))`(束ねた `bundle-reader.mjs` の隣)。`scripts/package/verify.ts` の `APP_FILES` に足す | 配布物は `asar: false` なので隣のファイルを読める。`verify` の「Electron の束が書き出しの道具を読まない」の確かめは `dist/main/*.mjs` の全部に効く |
| 読み取りプロセスの通信 | ToReader `{ t: 'overlapStart' }`・`{ t: 'overlapHidden'; datasets: readonly number[] }`(要約の位置)。FromReader `{ t: 'overlap'; generation; state; percent; levelsDone; levelsTotal; table: OverlapTableView \| null }`。どれも `id` を持たない(返事を待たない。`extract` と同じ頼まれない知らせ) | 始めると隠すは何度送ってもよく、失敗を返す相手がいない |
| 状態 | `OverlapState = 'preparing' \| 'counting' \| 'done' \| 'stopped' \| 'tooMany'`。`preparing` は解凍を待つ間(0 %)、`stopped` は worker が起こせない・落ちた(最後の表のまま) | 設計 §5.12 の「守り」 |
| 勝ちの表の形 | `OverlapTableView { generation: number; grid: OverlapGrid; table: WinnerTableWire }`。`WinnerTableWire` は bundle-editor のハッシュの形のまま(`keys: Uint32Array`・`values: Uint8Array`・`heights: Uint32Array`・`size`・`survivors: { position; keys: Uint32Array; size }[]`。枠の数は 2 のべき乗で、件数の 2 倍以上)。読み取りプロセスは `SharedArrayBuffer` から普通の `ArrayBuffer` へ写して送る | レンダラは作り直さずにそのまま引ける。プロセスの間は `SharedArrayBuffer` を渡せない |
| 勝ちの表の大きさ | 1 枠 9 バイト(キー 4・勝ち 1・高さ 4)+ 残す格子 1 枠 4 バイト。競る升 1 件あたり約 18〜36 バイト(床 1,000 m² が全部競って約 40 万件・約 9 MB)。上限 `OVERLAP_TABLE_MAX_SLOTS = 2 ** 26`(1 つの配列の枠)。越える・形が合わない表は main が捨てて前の表のまま(記録 `overlapTableRejected`) | 大きなサイトでも IPC の写しを数百 MB までに抑える。読み取りプロセスの壊れた値で main を落とさない |
| 届け方 | 読み取りプロセス → main は、表が変わったときだけ `table` を添える(変わらなければ null)。main は handle ごとに最後の表だけを持つ。main → レンダラは知らせ `overlap:event` だけ(表を添えない)。レンダラは知らせの世代が持っている世代より新しければ `overlap:table` で引く(途中の表は飛ぶ) | 30 秒ごとの決め直しで大きな表を溜めない。レンダラが後から始まっても最後の表を引ける |
| IPC | `overlap:start`(`handle`)→ `Result<null>`、`overlap:hidden`(`handle`, `datasetIds: readonly number[]`)→ `Result<null>`、`overlap:table`(`handle`)→ `Result<OverlapTableView \| null>`、知らせ `OVERLAP_EVENT = 'overlap:event'`(`OverlapEvent { handle; generation; state; percent; levelsDone; levelsTotal }`)。handle が開いている bundle でなければ `aborted` | 4b の `mask:` の口と同じ作り |
| 始める | main は handle ごとに `overlapStart` を 1 度だけ読み取りプロセスへ送る。読み取りプロセスも 2 度目は何もしない。切にしても止めない。閉じると止める | 設計 §5.12 |
| 隠したデータセット | レンダラは `SiteService.datasets()` の `visible` が偽の行の id を送る(変わるたび。切の間も)。main は id − 1 を位置にして送る。読み取りプロセスは覚えて、worker があれば渡す。**隠すだけでは始めない**(bundle-editor の `setHidden` は始めていた) | 「入のときだけ数える」を守る |
| 階と行列 | 階は格子(`OverlapGrid.floors`。要約の `floors` の `zMin`・`zMax`・`polygon`)に入れて表と一緒に送る。行列はレンダラが持つデータセットの `AffineMatrix12`(`DatasetOpened.matrix`。要約の `siteTransform` から作る。読み取り側の回転・平行移動と同じ値)。表の勝ちの値は「位置 + 1」で、レンダラの `datasetId`(`datasetIdOf`)と同じ | 要約が両方を持っている。広げた格子もそのまま届く |
| 点群が 2 つ未満 | worker を起こさず、すぐ `done`(100 %)。キャッシュを書かない | 候補が 1 つでは勝ちの表が空(bundle-editor と同じ結果)。全部の点を読む無駄を省く |
| 254 を超える | 起こさず `tooMany`。知らせ「データセットが 254 を超えるので、重なりを整理できません」 | 設計 §5.12 |
| 数える材料 | 解凍が済んだデータセット(`CloudState.ready`)。解凍に失敗したものは外す。全部の解凍が決まるのを待ってから起こす。箱は要約の点群の `metadata.json` の `boundingBox`、`hierarchy` は作業フォルダから読み、`octree` は作業フォルダのパスを worker が開く | bundle-editor の `prepare` と同じ材料 |
| キャッシュ | パスは `overlapCachePath(defaultProjectPath(bundle のパス))` = `<bundle の名前>.overlap.bin`。識別は `ProjectFile` と同じ(ファイル名・開いたときの大きさ・serial)。書くのは、数え終えたときと閉じるときで、どちらも「数え終えた段が、読んだキャッシュの段(無ければ 0)より多い」ときだけ。書けないときは黙る(記録だけ) | 全部読んだキャッシュを書き直さない |
| 閉じるとき | 読み取りプロセスの `close` で、待っている要求を終えた後、bundle を閉じる前に `OverlapHost.shutdown()`: 保存(要るとき)→ `stop` → 終わりを待つ。全部で `OVERLAP_CLOSE_MS = 2000` を越えたら `terminate`。書きかけの `.tmp` は消す | main の `READER_CLOSE_TIMEOUT_MS`(3,000 ms)の内に閉じる |
| 点の印の属性 | `svOverlap`(`Uint8Array` × 点の数、項目 1、正規化しない。0 なし・1 勝ち・2 負け。`OVERLAP_MARK` のまま)。属性の無いノードは材質の既定 `[0]` | `svMask` と並べる。描く結果は切のとき今と同じ |
| シェーダ | 共有の uniform `uOverlapOn`(`createSharedUniforms`)。頂点のシェーダで、マスクの切り取り(`svMask.a < 0.25`)の後に `uOverlapOn && svOverlap > 1.5` を描かない。点の大きさを決めた後に `uOverlapOn && svOverlap > 0.5 && svOverlap < 1.5` なら 1.5 倍 | 描かない点の判定の並び(クロップ → スペースクリア → マスク)の後ろに置く |
| 当てる量 | 1 回の描画の前に `OVERLAP_SYNC_POINTS_PER_FRAME = 1_000_000` 点まで(見せる前のノードは必ず当てる)。新しい表が来ても前の印を外さず、当て直すまで前の印で描く。切の間は印を作らない(入にしたとき、今の世代でないノードを順に当てる) | `svMask` と同じ区切り。30 秒ごとの決め直しでちらつかない |
| 拾う | `DrawnNode` に `drops?: Uint8Array \| null`(入で印のあるノードだけ)。`pickCloudPoint`・`pickCloudPointOrtho` は `drops[i] === OVERLAP_MARK.drop` の点を飛ばす。`volumeDrawnNodes`・`cullNodes` は変えない | 計測とクリックで当てる所は `drawnNodes` を通る |
| 設定 | `AppSettings.cloudOverlap: boolean`(上の段。既定 `CLOUD_OVERLAP_DEFAULT = true`)。読むとき真偽でなければ既定(書き戻さない)。`PaneDisplay` に入れない | アプリ全体で 1 つ(設計 §5.12) |
| 機能の口 | `SiteCapabilities.overlap`(bundle は真、IVION は偽) | 設計 §5.12 |
| チェックの置き場 | 点群の表示の吹き出し(`sv-display-panel`)の、ドールハウス表示の行の後・「エッジの強調」の前。`data-testid="cloud-overlap"`。入力 `overlap: OverlapRow \| null`(null なら出さない)と出力 `overlapChange`。主の画面(`viewport.ts`)とペインの帯(`view-toolbar.ts`)の吹き出しの両方に同じ行を渡す | 設計 §5.12 の「EDL の近く」。ドールハウスの行と同じ出し方 |
| 進み具合と知らせ | チェックの横(`data-testid="cloud-overlap-status"`)。`preparing`・`counting` の間は入切によらず「数え中 37 %」、`tooMany` は上の知らせ、`stopped` は「途中で止まりました」、`done` は何も出さない | 数えている間は切でも数えが進むため |
| 文言 | `settings.cloudOverlap`「重なりの整理」/ "Overlap cleanup"、`settings.cloudOverlapTitle`(ツールチップ)「データセットの点群が重なる所で、点の多いデータセットだけを描きます(表示だけ。書き出しには効きません)」、`settings.cloudOverlapCounting`「数え中 {percent} %」、`settings.cloudOverlapTooMany`、`settings.cloudOverlapStopped` | — |
| 試験の口 | レンダラ `overlap(): CloudOverlapProbe \| null`、`CloudOverlapProbe { on; state: OverlapState \| 'off'; percent; generation; resumedLevels: number \| null; levelsTotal; applied: boolean; marked: number; dropped: number }`。`resumedLevels` は最初の `counting`・`done` の知らせの `levelsDone`、`marked`・`dropped` は見えているノードの印の数(CloudView)。main は `parseOverlapProbe`(`shared/test-probe.ts`)を通して読む | 4a の `mask()` と同じ作り |
| E2E の見本 | `makeSampleBundle({ overlap: true })` で 2 つ目のデータセット `map-room-b`(点群だけ。パノラマ・地図なし。`site_transform` は 1 つ目と同じ。`panorama_visibility.json` は空の配列)を足す。点は同じ部屋で、横は 0.1 m おき。壁の点だけ縦 0.3 m おき・0.05 m から・白(実装の値。`roomPoints(step, partitionX?, wall?)` の `wall` に縦の間隔・始めの高さ・色を渡し、`OVERLAP_ROOM_WALL` と `overlapRoomCloud()` を `pano-map-site.ts` から出す)。1 つ目の壁の四角柱は 1 本に 31 点、2 つ目は 10 点で、1 つ目が勝ち、2 つ目の −x・−y の壁の点が負ける(+x・+y の壁は格子の上の端の外で印が付かない)。今の見本(データセット 1 つ)は変えない | 同じ点数だと同数で勝ちが無い。床は四角柱 1 本に 1 点で 3 点に届かず勝ちなし。0.05 m ずらして白で塗るのは、負けの点が描かれないことを画素で見るため(Task 6 で足した。設計 §10 の段 4d の行) |

## ファイルの構成

新しいファイル(`packages/app/src/`):

| ファイル | 持つもの | 移した元 | タスク |
|---|---|---|---|
| `shared/overlap-grid.ts` | 格子・升の番号・高さの区間・広げ方・印の値・上限 | `shared/overlap-grid.ts` | 1 |
| `shared/overlap-table.ts` | `WinnerTable`・`WinnerTableWire`・`plainWinnerWire` | `reader/overlap-counts.ts` の一部 | 1 |
| `shared/overlap-api.ts` | IPC と読み取りプロセスの通信の型、`OVERLAP_EVENT`、形の確かめ(`parseOverlapTableView`)、`OVERLAP_TABLE_MAX_SLOTS` | (新規) | 1・3 |
| `main/bundle/reader/overlap-counts.ts` | `SparseCounts`・`decideWinners`・`LevelCoverage` | `reader/overlap-counts.ts` の残り | 1 |
| `main/bundle/reader/overlap-engine.ts` | 段ごとに数え、送る | `reader/overlap-engine.ts` | 1 |
| `main/bundle/reader/overlap-cache.ts` | `.overlap.bin`(版 4) | `reader/overlap-cache.ts` | 1 |
| `main/bundle/reader/overlap-worker.ts` | worker の入口 | `reader/overlap-worker.ts` | 2 |
| `main/bundle/reader/overlap-host.ts` | worker を起こし、知らせを作り、保存し、止める | `reader/overlap-host.ts` | 2 |
| `main/bundle/overlap-backend.ts` | main の中継(最後の表、IPC、知らせ) | (新規) | 3 |
| `renderer/view/cloud-overlap.ts` | 点の印、属性の付け外し、GLSL の断片、描画ごとの区切り | `renderer/view/cloud-overlap.ts` と `reader/overlap-marks.ts` | 4 |
| `renderer/services/cloud-overlap.service.ts` | 入切・始める・隠す・表を引く・進み具合と知らせ・吹き出しの行・試験の口 | `renderer/services/cloud-overlap.service.ts` | 5 |

変えるファイル(主なもの): `main/bundle/reader/be-read.ts`・`bundle-reader.ts`、`main/bundle/reader-protocol.ts`・`reader-client.ts`、`main/ipc.ts`・`main.ts`・`settings-store.ts`・`test-hooks.ts`、`shared/bridge-api.ts`・`test-probe.ts`、`preload/preload.ts`、`renderer/view/cloud-material.ts`・`cloud-view.ts`・`pick.ts`、`renderer/app/display-panel.ts`・`display-popover.ts`・`viewport.ts`・`view-toolbar.ts`、`renderer/app.config.ts`、`i18n/ja.json`・`en.json`、`scripts/build.ts`・`scripts/package/verify.ts`、`e2e/fake-ivion/sample-bundle.ts`・`pano-map-site.ts`。`cloud-view.ts` は 1,000 行に収める(足す分は `cloud-overlap.ts` に置き、CloudView は口と呼び出しだけを持つ。収まらなければ `drawnNodes`・`cullNodes` の組み立てを別のファイルへ出す)。

## タスク

### Task 1: Move the counting core (grid, winner table, counts, engine, cache)

**Files:**
- Create: `src/shared/overlap-grid.ts`、`src/shared/overlap-table.ts`、`src/shared/overlap-api.ts`(型だけ。確かめは Task 3)、`src/main/bundle/reader/overlap-counts.ts`・`overlap-engine.ts`・`overlap-cache.ts`
- Test: `test/shared/overlap-grid.test.ts`、`test/shared/overlap-table.test.ts`、`test/main/bundle/overlap-counts.test.ts`・`overlap-engine.test.ts`・`overlap-cache.test.ts`(bundle-editor の同じ名前の試験を移す)
- Docs: `detailed-design/overlap.md` §74.1(ファイルと移した元、格子・勝ちの表・数え・キャッシュ)、`test-unit/overlap.yml`、`test-unit.yml` の `meta.parts`

**Interfaces:**
- Produces(値と署名は bundle-editor のまま。違うのは置き場と次の 3 つ):
  - `shared/overlap-grid.ts`: `OVERLAP_BASE_INTERVAL_M = 0.05`、`OVERLAP_MAX_CELLS`、`OVERLAP_MAX_DATASETS = 254`、`OVERLAP_MARK = { none: 0, winner: 1, drop: 2 }`、`OVERLAP_HEIGHT_SLOT_M`・`OVERLAP_HEIGHT_REACH`・`OVERLAP_HEIGHTS_ALL`、`interface OverlapFloor`・`interface OverlapGrid`、`planOverlapGrid`・`overlapCell`・`overlapHeightSlot`・`overlapNearMask`・`sameOverlapGrid`・`widenOverlapGrid`・`widenedCell`。型は `shared/node-box.ts` の `Box3`・`Vec3` を使う
  - `shared/overlap-table.ts`: `interface WinnerTableWire`、`class WinnerTable`(`build`・`get`・`heightsAt`・`keeps`・`forEach`・`wire`・`equals`・`size`)、新しく `plainWinnerWire(wire: WinnerTableWire): WinnerTableWire`(どの配列も普通の `ArrayBuffer` の写しにする)
  - `main/bundle/reader/overlap-counts.ts`: `SparseCounts`・`countsCapacity`・`OverlapSource`・`decideWinners`・`LevelCoverage` と値の定数(`OVERLAP_MIN_POINTS = 3` ほか)。`WinnerTable` は `shared/overlap-table.ts` から読む
  - `overlap-engine.ts`: `OverlapEngine`・`OverlapDataset`・`OverlapUpdate`・`siteBoxOf`・送る間隔の定数
  - `overlap-cache.ts`: `OVERLAP_CACHE_VERSION = 4`、`OverlapSourceId`、`encodeOverlapCache`・`decodeOverlapCache`・`overlapCachePath`
  - `shared/overlap-api.ts`: `type OverlapState`、`interface OverlapTableView`、`interface OverlapEvent`、`type ReaderOverlapMessage`(上の表の形)、`OVERLAP_TABLE_MAX_SLOTS = 2 ** 26`

- [ ] **Step 1: 試験を移して、落ちるのを見る。** bundle-editor の `overlap-grid`・`overlap-counts`・`overlap-engine`・`overlap-cache` の試験を、import の先だけ替えて移し、新しい番号を振る(中身と期待の値は変えない)。足す: `plainWinnerWire` の結果のどの配列も `buffer instanceof SharedArrayBuffer` が偽で、`new WinnerTable(plain)` が元と `equals`。`decodeOverlapCache` が bundle-editor の試験の見本のバイト列(bundle-editor の試験が作るもの)をそのまま読める。
- [ ] **Step 2: 流して落ちるのを見る。** `npx vitest run test/shared/overlap-grid.test.ts test/shared/overlap-table.test.ts test/main/bundle/overlap-*.test.ts` が「モジュールが無い」で落ちる。
- [ ] **Step 3: 移す。** 中身は写し、頭のコメントと節の参照を §74 へ替える。`overlap-counts.ts` から `WinnerTable` と探索の関数を `shared/overlap-table.ts` へ切り出す。
- [ ] **Step 4: 試験を流して通るのを見る。** 確かめのコマンドを通す。
- [ ] **Step 5: §74.1 と試験の一覧を書き、コミット。**

```bash
git add packages/app/src/shared/overlap-grid.ts packages/app/src/shared/overlap-table.ts packages/app/src/shared/overlap-api.ts packages/app/src/main/bundle/reader/overlap-counts.ts packages/app/src/main/bundle/reader/overlap-engine.ts packages/app/src/main/bundle/reader/overlap-cache.ts packages/app/test/shared/overlap-grid.test.ts packages/app/test/shared/overlap-table.test.ts packages/app/test/main/bundle/overlap-counts.test.ts packages/app/test/main/bundle/overlap-engine.test.ts packages/app/test/main/bundle/overlap-cache.test.ts docs/features/site-vantage/detailed-design/overlap.md docs/features/site-vantage/test-unit/overlap.yml docs/features/site-vantage/test-unit.yml
git commit -m "feat(site-vantage): 重なりの整理の数える本体を bundle-editor から移す(統合の手順 4d)"
```

### Task 2: Count in the reader process (host, worker, build entry, close)

**Files:**
- Create: `src/main/bundle/reader/overlap-worker.ts`・`overlap-host.ts`、`test/main/bundle/overlap-host.test.ts`
- Modify: `src/main/bundle/reader/be-read.ts`、`src/main/bundle/reader/bundle-reader.ts`、`src/main/bundle/reader-protocol.ts`、`scripts/build.ts`、`scripts/package/verify.ts`、`test/main/bundle/bundle-reader.test.ts`、`test/build-reader.test.ts`、`test/scripts/package/verify.test.ts`
- Docs: §74.2(読み取りプロセスの数え・worker・キャッシュの書き時・閉じ方)

**Interfaces:**
- Consumes: Task 1 の全部。
- Produces:
  - `reader-protocol.ts`: ToReader に `{ t: 'overlapStart' }`・`{ t: 'overlapHidden'; datasets: readonly number[] }`、FromReader に `ReaderOverlapMessage`(`{ t: 'overlap'; … }`)
  - `overlap-host.ts`: `interface OverlapHostOptions { bundlePath; floors: readonly OverlapFloor[]; source: OverlapSourceId; datasetCount: number; clouds: readonly { position; rotation; translation }[]; prepare(position: number): Promise<{ box: Box3; metadataText: string; hierarchyBytes: Uint8Array; octreePath: string }>; send(message: ReaderOverlapMessage): void; spawn(data: OverlapWorkerData): OverlapWorkerLike; closeMs?: number }`、`class OverlapHost { start(): Promise<void>; setHidden(positions: readonly number[]): void; shutdown(): Promise<void> }`、`spawnOverlapWorker`。`warn` は持たない(254 を超えるのは `state: 'tooMany'` で知らせる)
  - worker との通信は bundle-editor の `OverlapToWorker`・`OverlapFromWorker` のまま
  - `bundle-reader.ts`: `overlapStart` で `OverlapHost` を作って始める(2 度目は何もしない)、`overlapHidden` で `setHidden`、`#close` で `shutdown` を待ってから bundle を閉じる。`BundleReader` の作り口に試験用の `overlapSpawn?: OverlapHostOptions['spawn']`
  - `be-read.ts`: `PotreeCloud`、`decodeNode`

- [ ] **Step 1: 失敗する試験を書く。** ホスト(bundle-editor の `overlap-host.test.ts` を移し、次を足す・替える): 点群が 1 つなら起こさず `{ state: 'done', percent: 100, table: null }` を 1 度送る。255 個で起こさず `tooMany`。準備に失敗したデータセットを外す。`setHidden` だけでは起こさない(始めた後なら worker へ渡す)。worker の `update` を受けると、表が変わったときだけ世代を進め、`table` の配列が `SharedArrayBuffer` でない。`counting: false` の更新で、数え終えた段が読んだ段より多ければ `save` を 1 度送り、多くなければ送らない。`shutdown` は保存が要れば `save` → `stop` の順に送り、`closeMs` を越えると `terminate` し、その後に `<bundle の名前>.overlap.bin.tmp` が残らない。`save` の失敗(書けないフォルダ)は投げずに続ける。worker の `exit` で `stopped` を送る。読み取りプロセス: `overlapStart` の前は worker を起こさない、2 度の `overlapStart` で 1 度だけ起こす、`close` で `shutdown` が bundle を閉じる前に呼ばれる、閉じるのが 3 秒の内に `closed` を送る(作り物の worker が止まらないとき)。束: `overlap-worker.ts` を束ねると `sharp` が入らず、`potree-cloud.ts` と `node-codec.ts` が入る。`verify` の `APP_FILES` に `dist/main/overlap-worker.mjs` がある。
- [ ] **Step 2: 流して落ちるのを見る。**
- [ ] **Step 3: 作る。** `prepare` は `CloudState.ready` を待ち、要約の点群の `metadata`(utf8)の `boundingBox` を箱に、作業フォルダの `hierarchy` のファイルを読み、`octree` のパスを渡す。`floors` は要約の `floors`、識別は `ProjectFile` と同じ 3 つ。キャッシュのパスは `be-project.ts` の `defaultProjectPath` から `overlapCachePath` で求める。worker の書き方(一時ファイル → 置き換え、失敗で一時ファイルを消す)は bundle-editor のまま。`bundle-reader.ts` に足すのは口と呼び出しだけにし、中身は `overlap-host.ts` に置く。
- [ ] **Step 4: 試験を流して通るのを見る。** 手順 3・4a〜4c の読み取りプロセスの試験(`bundle-reader`・`reader-client`・`project-ops`)と `build-reader`(UT-9280・UT-9336・UT-9339)を直さずに通す。`npm run build` で `dist/main/overlap-worker.mjs` ができる。
- [ ] **Step 5: §74.2 と試験の一覧を書き、コミット。**

### Task 3: Relay in main, IPC, setting and capability

**Files:**
- Create: `src/main/bundle/overlap-backend.ts`、`test/main/bundle/overlap-backend.test.ts`
- Modify: `src/shared/overlap-api.ts`(確かめ)、`src/main/bundle/reader-client.ts`、`src/main/ipc.ts`、`src/main/main.ts`、`src/main/settings-store.ts`、`src/shared/bridge-api.ts`、`src/preload/preload.ts`、それぞれの試験(`reader-client`・`backend-bundle`・`settings-store`・`bridge-api`・`ipc`)
- Docs: §74.3(main の中継・IPC・設定・機能の口)

**Interfaces:**
- Consumes: Task 2 の通信の型。
- Produces:
  - `shared/overlap-api.ts`: `parseOverlapTableView(v: unknown): OverlapTableView | null`(格子の値が有限・`interval > 0`・`dims` が 1 以上の整数で積が `OVERLAP_MAX_CELLS` 以下・`floors` の形、配列の型、`keys.length` が 16 以上の 2 のべき乗で `OVERLAP_TABLE_MAX_SLOTS` 以下、`values`・`heights` の長さが `keys` と同じ、`size` ≤ `keys.length / 2`、`survivors` の各 `keys` も同じ決まり)
  - `reader-client.ts`: `overlapStart(): void`、`overlapHidden(positions: readonly number[]): void`、作り口の 4 つ目に `onOverlap: (message: ReaderOverlapMessage) => void = () => undefined`(閉じている間は渡さない。`onExtract` と同じ)。`ipc.ts` の `openReader` の hooks に `onOverlap`
  - `overlap-backend.ts`: `interface OverlapBackendDeps { current(): { handle: number; reader: Pick<BundleReaderClient, 'overlapStart' | 'overlapHidden'>; datasetCount: number } | null; send(event: OverlapEvent): void }`、`class OverlapBackend { received(handle: number, message: ReaderOverlapMessage): void; start(handle: number): null; hidden(handle: number, datasetIds: readonly number[]): null; table(handle: number): OverlapTableView | null; bundleClosed(): void }`、`registerOverlapIpc(ipcMain, getApp, handlers, record?)`
  - `bridge-api.ts`: `CHANNELS.overlapStart = 'overlap:start'`・`overlapHidden = 'overlap:hidden'`・`overlapTable = 'overlap:table'`、`OVERLAP_EVENT` の再 export、ブリッジの `overlapStart(handle)`・`overlapHidden(handle, datasetIds)`・`overlapTable(handle)`・`onOverlap(listener)`、`SiteCapabilities.overlap`、`AppSettings.cloudOverlap`・`CLOUD_OVERLAP_DEFAULT`、設定の差分の `cloudOverlap?: boolean`(真偽でなければ断る)

- [ ] **Step 1: 失敗する試験を書く。** `parseOverlapTableView`: 正しい表を受け、`keys` の長さが 2 のべき乗でない・`values` の長さが違う・枠が上限を越える・格子の `dims` が 0・`floors` の多角形が数の組でない、をどれも null。中継: 2 度の `start` で読み取りプロセスへ 1 度だけ送る。開いていない handle は `aborted`。`hidden([1, 3])` が位置 `[0, 2]` で送られ、範囲の外の id・整数でない id は `badArgument`。`received` は表のある知らせで最後の表を替え、表の無い知らせでは替えない。形の合わない表は捨てて前の表のまま、知らせ(世代は前のまま)は送る。`table(handle)` は最後の表を返し、閉じた後は null。`bundleClosed` で表を捨てる。設定: 既定が真、ファイルの値が `"yes"` なら既定、差分の `cloudOverlap: 1` は断る。機能の口: `BUNDLE_CAPABILITIES.overlap` が真、`IVION_CAPABILITIES.overlap` が偽。
- [ ] **Step 2: 流して落ちるのを見る。**
- [ ] **Step 3: 作る。** `main.ts` で `OverlapBackend` を `current: () => backend.maskBundle()`(と要約のデータセットの数)・`send: (e) => send(OVERLAP_EVENT, e)` で作り、`bundleClosed` の束に足し、`registerOverlapIpc` を登録する。`ipc.ts` は opened の前に届く知らせを `early` と同じく控える。
- [ ] **Step 4: 試験を流して通るのを見る。** 機能の口を `toEqual` で比べる今の試験は、`overlap` を足した所だけ直し、ID を報告に挙げる。
- [ ] **Step 5: §74.3 と試験の一覧を書き、コミット。**

### Task 4: Per-point marks, drawing and picking in the renderer view

**Files:**
- Create: `src/renderer/view/cloud-overlap.ts`、`test/renderer/view/cloud-overlap.test.ts`(bundle-editor の `cloud-overlap.test.ts` と `overlap-marks-height.test.ts` を移す)、`test/renderer/view/cloud-view-overlap.test.ts`
- Modify: `src/renderer/view/cloud-material.ts`、`src/renderer/view/cloud-view.ts`、`src/renderer/view/pick.ts`、`test/renderer/view/cloud-material.test.ts`、`test/renderer/view/pick.test.ts`
- Docs: §74.4(点の印・描き方・拾い方)

**Interfaces:**
- Consumes: Task 1 の `WinnerTable`・`OverlapGrid`・`overlapCell`・`overlapHeightSlot`・`overlapNearMask`・`OVERLAP_MARK`。
- Produces:
  - `interface OverlapJudge { readonly generation: number; readonly grid: OverlapGrid; readonly table: WinnerTable }`
  - `overlapPointMarks(judge: OverlapJudge, datasetId: number, matrix: AffineMatrix12, positions: ArrayLike<number>, nodeMin: Vec3): Uint8Array | null`(サイト座標 = 行列 ×(位置 + 隅)を倍精度で求め、bundle-editor の `overlapNodeMarks` と同じ判定。表が空・全部なしなら null)
  - `OVERLAP_ATTRIBUTE = 'svOverlap'`、`OVERLAP_WINNER_POINT_SCALE = 1.5`、`OVERLAP_SYNC_POINTS_PER_FRAME = 1_000_000`、`OVERLAP_GLSL`(`uOverlapOn` と `svOverlap` の宣言と `overlapDrops()`・`overlapPointScale()`)
  - `syncNodeOverlap(points: Points, judge: OverlapJudge, place: { datasetId: number; min: Vec3; matrix: AffineMatrix12 } | null): void`(世代を `userData` に押す。済んでいれば何もしない。属性はノードごとに 1 つを使い直す)、`syncOverlapNodes(nodes, generation, perFrame, sync): boolean`、`disposeNodeOverlap(points: Points): void`、`nodeOverlapDrops(points: Points): Uint8Array | null`
  - `CloudView.setOverlapJudge(judge: OverlapJudge | null): void`(null は全ノードの印を外す)、`CloudView.setOverlapOn(on: boolean): void`(共有の uniform を書く)、`get overlapStats(): { applied: boolean; marked: number; dropped: number }`(見えているノード)。`DrawnNode.drops?: Uint8Array | null`

- [ ] **Step 1: 失敗する試験を書く。** 印: bundle-editor の `overlap-marks-height` の 4 つ(0.5 m の内は消す・離れた高さは残す・勝ちは高さによらず勝ち・8 m の折り返し)を `overlapPointMarks` で。勝ちの表の値が `datasetId` と同じなら 1、別で残す格子でなければ 2。平行移動の大きい行列(`tx = 30000`)で、倍精度の式と升が合う。属性: `syncNodeOverlap` の後に `svOverlap` の長さが点の数、同じ世代で 2 度呼んでも作り直さない、印が全部なしなら属性を外す。描き分け: 材質の既定の `svOverlap` が `[0]`、頂点のシェーダに `svOverlap > 1.5` の捨てと 1.5 倍があり、`uOverlapOn` が共有の uniform に在る(既定は偽)。CloudView: 新しい判定を置いても前の印を外さず、次の描画で 1,000,000 点ずつ当て直す。`setOverlapOn(false)` の間は印を作らず、`true` にすると今の世代でない見えているノードを当てる。表が来る前に見せていたノードに、来た後の描画で印が付く。隠したデータセットのノードは数えない。拾う: 入で `drops` の 2 の点は当たらず、切(`drops` が null)なら当たる。平行投影の拾いも同じ。
- [ ] **Step 2: 流して落ちるのを見る。**
- [ ] **Step 3: 作る。** 当て方と付け外しは `cloud-mask-preview.ts`(`syncNodeMask` ほか)の形に合わせる。`#disposePoints` で `disposeNodeOverlap` を呼ぶ。`cloud-view.ts` に足すのは口と呼び出しだけ。
- [ ] **Step 4: 試験を流して通るのを見る。** マスクの点群のプレビュー(`cloud-view-mask`)・スペースクリア・ドールハウス・拾いの今の試験を直さずに通す。
- [ ] **Step 5: §74.4 と試験の一覧を書き、コミット。**

### Task 5: Renderer service, display popover checkbox and test probe

**Files:**
- Create: `src/renderer/services/cloud-overlap.service.ts`、`test/renderer/services/cloud-overlap.service.test.ts`
- Modify: `src/renderer/app.config.ts`、`src/renderer/app/display-panel.ts`・`display-popover.ts`・`viewport.ts`・`view-toolbar.ts`、`src/shared/test-probe.ts`、`src/main/test-hooks.ts`、`src/renderer/i18n/ja.json`・`en.json`、試験(`right-split-sources` の UT-3030 ほか、`test-probe`)
- Docs: §74.5(サービス・吹き出し・試験の口)

**Interfaces:**
- Consumes: Task 3 のブリッジの口と `OverlapEvent`・`OverlapTableView`、Task 4 の `OverlapJudge`・`CloudView.setOverlapJudge`・`setOverlapOn`・`overlapStats`、`SiteService.capabilities`・`datasets`・`handle`、設定のサービス。
- Produces:
  - `interface OverlapRow { readonly on: boolean; readonly status: { kind: 'counting'; percent: number } | { kind: 'tooMany' } | { kind: 'stopped' } | null }`
  - `class CloudOverlapService`: `enabled: Signal<boolean>`(設定の `cloudOverlap`)、`state: Signal<OverlapState | null>`、`percent: Signal<number>`、`judge: Signal<OverlapJudge | null>`、`row: Signal<OverlapRow | null>`(`capabilities().overlap` が偽なら null)、`setEnabled(on: boolean): void`(設定へ書く)、`probe(): Omit<CloudOverlapProbe, 'applied' | 'marked' | 'dropped'>`
  - 動き: `capabilities().overlap` で handle があり `enabled()` のとき、handle ごとに 1 度 `overlapStart`。隠した行の id が変わるたび(handle があれば入切によらず)`overlapHidden`。知らせの世代が持っている世代より新しければ `overlapTable` で引き、`new WinnerTable(view.table)` で判定を作る(引いている間に次が来たら、引き終えた後にもう 1 度だけ引く)。handle が替わると判定・状態を捨てる
  - `viewport.ts`: effect で `controller()?.view.setOverlapJudge(judge)`・`setOverlapOn(enabled())` と描き直し。吹き出しへ `[overlap]="overlap.row()"`・`(overlapChange)="overlap.setEnabled($event)"`。`view-toolbar.ts` も同じ行を渡す
  - 試験の口: `shared/test-probe.ts` の `CloudOverlapProbe`・`parseOverlapProbe`、レンダラの `overlap()`、`test-hooks.ts` の `overlap()`

- [ ] **Step 1: 失敗する試験を書く。** IVION(`overlap` が偽)では `row()` が null で、ブリッジの `overlap*` を 1 度も呼ばない。bundle を開いて入なら `overlapStart` を 1 度、切なら呼ばず、切 → 入で 1 度、入 → 切 → 入でも 1 度だけ。切の間もデータセットを隠すと `overlapHidden` を送る。世代 1 の知らせで `overlapTable` を 1 度引き、同じ世代の知らせ(進み具合だけ)では引かない。引いている間に世代 3 が来ると、終わった後に 1 度だけ引き直す。`counting` 37 % の行が `{ kind: 'counting', percent: 37 }` で切でも出る。`done` で `status` が null。別の handle の知らせは捨てる。吹き出し: `overlap` が null ならチェックを出さず、行を渡すとドールハウスの行の後・`cloud-edl` の前に `cloud-overlap` と `cloud-overlap-status` が出る(UT-3030 の並びを書き直す)。試験の口の形の確かめ(`parseOverlapProbe` が足りない項目を null にする)。
- [ ] **Step 2: 流して落ちるのを見る。**
- [ ] **Step 3: 作る。** 見た目は「エッジの強調」のチェックと同じ class にし、新しい色・大きさを足さない。進み具合の文は `settings.cloudOverlapCounting`。
- [ ] **Step 4: 試験を流して通るのを見る。** 点群の表示の設定の試験(`cloud-settings`・`center-layout-sources`)を通す。
- [ ] **Step 5: §74.5 と試験の一覧を書き、コミット。**

### Task 6: E2E, design documents and plan updates

**Files:**
- Create: `e2e/overlap.spec.ts`、`docs/features/site-vantage/functional-design/overlap.md`、`docs/features/site-vantage/requirements/overlap.md`、`docs/features/site-vantage/test-functional/overlap.yml`
- Modify: `e2e/fake-ivion/sample-bundle.ts`・`pano-map-site.ts`、`test/main/bundle/sample-bundle.test.ts`、`docs/features/site-vantage/requirements/cloud-settings.md`(35 行目)、`functional-design/cloud-settings.md`(17 行目・44 行目)、索引(`detailed-design.md`・`functional-design.md`・`requirements.md`・`test-functional.yml`)、`docs/integration-step4-design.md`(状態の行と §10 に「段 4d」の行)、`docs/integration-plan.md`(§3・§4.13・§6)、この計画書の最後(「設計との対応」の番号)
- E2E を流す(この依頼書が言う): `e2e/overlap.spec.ts`、`e2e/bundle-open.spec.ts`、`e2e/cloud-settings.spec.ts`、`e2e/mask*.spec.ts`、スペースクリアの E2E(main と比べて変わらないこと)

**Interfaces:**
- Consumes: Task 1〜5 の全部。試験の口 `overlap()`。
- Produces: `makeSampleBundle(opts: { …; overlap?: boolean })`、`pano-map-site.ts` の `overlapRoomCloud(): MaterializedCloud`。

- [ ] **Step 1: 見本を作り、単体試験で負けが出るのを先に確かめる。** `sample-bundle.test.ts` に足す: `makeSampleBundle({ overlap: true })` を core で開くとデータセットが 2 つで、2 つ目にパノラマが無い。2 つの点群を `OverlapEngine` に通す(要約の階で格子を作る)と、勝ちの表が空でなく、2 つ目の壁の点に `overlapPointMarks` で 2 が付き、1 つ目の点に 2 が付かない。付かなければ 2 つ目の縦の間隔を広げる(値を計画の表と §74 に書く)。
- [ ] **Step 2: E2E を書く(FT-5072 から)。** (a) 重なる見本を開くと、吹き出しの `cloud-overlap` が入で、試験の口が `done`・100 %・`dropped > 0`、bundle の隣に `.overlap.bin` ができる。(b) 切にすると `applied` が偽になり、`overlap:start` が出直さず世代が変わらない。入に戻すと `dropped > 0` に戻る。(c) 1 つ目のデータセットを隠すと、`done`・100 % のまま世代が進み `dropped` が 0。戻すと `dropped > 0`。(d) 閉じて開き直すと `resumedLevels === levelsTotal` で `done`。(e) 設定を切にして開くと `overlap:start` が IPC の記録に無く、入にすると出て `done` になる。(f) IVION のサイトでは吹き出しに `cloud-overlap` が無く、`overlap:` の IPC が 1 つも無い。(g) 今の見本(データセット 1 つ)では、チェックが出て `done` になり、`.overlap.bin` を書かない。
- [ ] **Step 3: E2E を流す。** スペースクリアの E2E は、main で落ちる組(Global Constraints の一覧)と同じ所・同じ値で落ちるほかは通ること。`mask*.spec.ts`・`bundle-open.spec.ts`・`cloud-settings.spec.ts` は通ること。
- [ ] **Step 4: 機能設計・要件・試験の一覧・設計の §10・計画書の §3/§4/§6 を書く。** 機能設計 §74(画面・入切・進み具合・キャッシュ・守り。試験の表に FT-5072〜)、要件 §3.80・§5.80・§6.80(REQ-1236〜・AC-1868〜)。`cloud-settings` の 2 つのファイルは「bundle では §74 の重なりの整理を出す。IVION のサイトは IVION の可視性の印を使うので出さない」に書き替える。設計の §10 には、§5.12 と違えた所(点群が 2 つ未満で数えない、隠すだけでは始めない、表は知らせの後にレンダラが引く、切の間は印を作らない、閉じるときの 2,000 ms の打ち切り、ほか実装で変えた所)を「段 4d」の行で足す。`integration-plan.md` は §3 の手順 4 の行を「4a〜4d は済み」にし、§4.13(段 4d の記録とタスクごとのコミット)を足し、§6 の「次」を手順 5 の前の確かめ(NVD)へ替える。この計画書の「設計との対応」の単体試験の番号を埋める。
- [ ] **Step 5: 型検査・単体試験・ビルドを通し、コミット。**

## 設計との対応

単体試験の番号は Task 6 で埋めた。

| 設計 §5.12 の段落 | タスク | 単体試験 | 機能試験 |
|---|---|---|---|
| 決めの元にしたもの(bundle-editor の決まりと値、読み取りプロセスは点を解かない、`svMask` の前例) | 1・4 | 移した格子・数え・キャッシュ・印の試験(UT-9706〜UT-9742・UT-9770) | FT-5072 |
| 数える所(読み取りプロセスの `worker_threads`、移した先を正にする、`PotreeCloud`・`decodeNode`) | 1・2 | ホスト・束(`sharp` が入らない)・`verify`(UT-9743・UT-9753・UT-9756〜UT-9758) | FT-5072 |
| 勝ちの表を送る(変わったときだけ、送る間隔) | 1・2・3・5 | `plainWinnerWire`、ホストの世代、中継の最後の表、サービスの引き方(UT-9730・UT-9741・UT-9747・UT-9759・UT-9762・UT-9763・UT-9785) | FT-5072・FT-5074 |
| 点ごとの印はレンダラ(1 コマの区切り、升の境の食い違いを受ける) | 4 | `overlapPointMarks`・`syncNodeOverlap`・CloudView の区切り(UT-9770・UT-9771・UT-9773〜UT-9777・UT-9781) | FT-5072 |
| 頂点の属性と uniform(切で読み直さない、負けを描かない、勝ち 1.5 倍、拾いで飛ばす) | 4・5 | シェーダ・材質・拾い(UT-9772・UT-9778〜UT-9780、UT-252 を書き直し) | FT-5073 |
| 入切(吹き出しのチェック、bundle だけ、既定は入、アプリ全体で 1 つ) | 3・5 | 設定・機能の口・吹き出し(UT-9767・UT-9768・UT-9782・UT-9789〜UT-9791) | FT-5072・FT-5077 |
| 数える時機(入のときだけ、開いたとき・切 → 入で始める、切で止めない、閉じると止める) | 2・3・5 | 中継の 1 度だけ・サービスの始め方・閉じ方(UT-9754・UT-9755・UT-9760・UT-9783・UT-9787・UT-9788) | FT-5073・FT-5076 |
| 進み具合(%) | 5 | 吹き出しの行(UT-9732・UT-9786) | FT-5072 |
| 隠したデータセットは数え直さずに決め直す | 2・3・5 | 隠すだけでは始めない・位置の写し(UT-9724・UT-9746・UT-9761・UT-9784) | FT-5074 |
| キャッシュ(版 4、`<bundle>.overlap.bin`、数え終えたときと閉じるとき、書けなければ黙る、続きから) | 1・2 | キャッシュの往復・書く条件・閉じるときの打ち切り(UT-9727・UT-9728・UT-9734・UT-9736〜UT-9742・UT-9748〜UT-9751・UT-9758) | FT-5072・FT-5075・FT-5078 |
| 守り(書き出しに効かない、IVION で何も走らない、落ちたら最後の表、254 を超えたら知らせ) | 2・3・5 | `tooMany`・`stopped`・IVION で IPC を出さない(UT-9744・UT-9745・UT-9752・UT-9764〜UT-9766・UT-9769・UT-9782) | FT-5077、`mask*.spec.ts` |
| 確かめ(§6 の 4d の行: 重なる 2 つのデータセットの見本で点が減る) | 6 | 見本の点群で負けが出る(UT-9794) | FT-5072〜FT-5078 |
