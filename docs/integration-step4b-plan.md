# 統合の手順 4 の段 4b: プレビューと数え上げ — 実装の計画

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** bundle を開いた SiteVantage の区画「マスク」で、書き出す前に結果を見られるようにする(区画ごとの「写るパノラマの数」、パノラマのぼかしのプレビュー、当たる範囲の重ね表示、点群のプレビュー)。

**Architecture:** `sharp` を辿る処理は、main が同梱の Node で CLI の `mask-service`(マスクのヘルパー)を子プロセスとして起こして任せる。通信は core の `service-protocol.ts` のまま(1 行 1 JSON、バイト列は base64)。区画・地点・設定は要求ごとに渡し、ヘルパーは状態を持たない。パノラマのプレビューは、ヘルパーが返した「変わるタイル」を main が今の地点の分だけ覚え、パノラマの画像の IPC(`viewer:pano-image`)に添えて返す。レンダラは貼り合わせるときに上から描く。点群のプレビューは、core の `CloudPreviewJudge`(幾何の入口)をレンダラで使い、ノードごとに点の印を付けてシェーダで見る。

**Tech Stack:** Electron(main・preload・レンダラ)、Angular(signal)、three.js、vitest、Playwright。core と CLI は書き換えない。

**Spec:** [integration-step4-design.md](integration-step4-design.md) §5.7(4b)、§5.1、§5.4、§5.10、§6、§9 の 10・15。4a の作りは同 §10 と、SiteVantage の詳細設計 §73(`docs/features/site-vantage/detailed-design/mask.md`・`mask-export.md`)。

移す元(bundle-editor のアプリ。読んで写す。書き換えない): `packages/bundle-editor-app/src/reader/mask-service-host.ts`・`hit-ledger.ts`・`hit-counter.ts`、`src/shared/edit-keys.ts`、`src/renderer/services/{hit-count,preview,overlay,cloud-preview}.service.ts`、`src/renderer/view/{overlay-layer,cloud-preview-apply,cloud-view,cloud-material}.ts`、`src/renderer/edit/mask-list.ts`。試験は `packages/bundle-editor-app/test/` の同じ名前のファイル。

## Global Constraints

4a の「全体の決まり」([integration-step4a-plan.md](integration-step4a-plan.md))は、番号の行を除いてそのまま効く。要る所だけ写す。

- `packages/app` は独立した導入のまま。core は相対パスで読む。core から値で読む入口は `shared/be-core.ts`・`main/bundle/reader/be-read.ts`・`be-project.ts` の 3 つだけ。**`packages/core` と `packages/cli` のソースは変えない。**
- `sharp` を Electron のプロセス(main・レンダラ・読み取りプロセス・パノラマの worker)の束に入れない。ヘルパーは子プロセスの引数として CLI の入口を渡すだけで、Electron の側から import しない。
- IVION のサイトを開く動きを変えない。`capabilities.mask` が偽のとき、`mask:` で始まる IPC を 1 つも出さず、ヘルパーを起こさない。パノラマの画像の IPC の応えは、IVION のサイトでは今と 1 バイトも変わらない。
- スペースクリアの動き・見た目・保存の形・試験の ID を変えない。点群のシェーダと `CloudView` に足す所は、マスクのプレビューが切のとき、描く結果が今と同じ。ソースの文面を確かめる試験は、変えた所だけ書き直し、書き直した ID を報告に全部挙げる。
- レンダラからファイルのパスを受け取らない。レンダラへパスを渡さない。地点はレンダラの番号(`imageId`)でやり取りし、bundle の中の名前(データセットのフォルダ名)は main の中だけで使う。
- 子プロセスは `shell: false`、引数は配列。子が応えない・落ちる・止まらないときに、画面を止めない(編集・保存・書き出しは使える)。
- 持ち込まない操作(設計 §2.2)を足さない。パノラマの一覧・サムネイルは作らない。
- コードのコメントと設計書は日本語。コメントは設計書の節番号を指す。4b の詳細設計は **§73.12 から**(新しいファイル `docs/features/site-vantage/detailed-design/mask-preview.md`。50 KB を越えそうなら `mask-preview-2.md` へ分け、節番号は変えない)。機能設計は `functional-design/mask.md` の **§73.8 から**(§73.7 の試験の表は動かさず、行を足す)。
- 単体試験の番号は **UT-9500 から**、E2E は **FT-5056 から**、要件は **REQ-1224・AC-1854 から**。タスクの始めの番号は controller が渡す。足した単体試験は `docs/features/site-vantage/test-unit/mask-4.yml`(新規。50 KB を越えたら `mask-5.yml`)に載せる。
- 文言の鍵は `mask.` で始める(`ja.json` と `en.json` の両方)。
- タスクごとに、型検査・単体試験・ビルドを通してからコミットする。コミットのメッセージは日本語で `feat(site-vantage): …(統合の手順 4b)` の形。
- 作業ツリーは別のセッションと共有。`git add -A`・`git stash`・`git clean` を使わず、自分が変えたファイルを名指しで add する。`packages/app/inference/`・`docs/idea-*.md`・`.claude/`・`temp/` に触らない。E2E・配布物の組み立ては、依頼書が言うときだけ流す。

確かめのコマンド:

```bash
cd /workspace/packages/app && npm run typecheck && npx vitest run && npm run build
```

既に揺らぐと分かっている試験(直さない。落ちたら流し直す): `ivion-client.test.ts` の UT-18 b・c、`plate-csv.test.ts` の「書き込み・rename・open の失敗」、`pin-job.test.ts` の UT-477、`auth-flow` の UT-41、`tiled-service` の UT-2477 d、`model3d-backend` の UT-1311 b。

## Review Focus

設計が名指ししていないが、使う人が当たりそうな所。各行の試験は、持ち主のタスクに入れてある。

1. **ヘルパーの応えを待つ間に bundle を替える・閉じる・地点を移る。** 古い応えを新しい bundle・新しい地点に当てない。待ちの印(「プレビューを作っています」)が残らない。→ Task 2(世代と handle)、Task 4(`imageId` の突き合わせ)。
2. **書き出しの間。** ヘルパーと書き出しが同じ bundle を同時に読む。数え上げは書き出しの間は止め、終わったら続きから数える。プレビューと重ね表示は、書き出しの間も今の表示を保つ(新しく頼まない)。→ Task 3、Task 4。
3. **Node が無い・ヘルパーが続けて落ちた。** 入切が入のまま(設定に残っている)でも、IPC を出し続けない・誤りを出し続けない。行は「—」、入切は押せない姿で理由を出す。編集・保存は使える。→ Task 3、Task 4、Task 6、Task 7。
4. **応えないヘルパー。** 入切を切にする・区画を閉じる・パノラマを出ると、待ちが解けて、次の頼みが通る。→ Task 1(取り消し)、Task 4。
5. **表示していないパノラマ。** 隠したデータセット・点群の無いデータセットのパノラマも数に入り、一覧では「移れない行」として出る。データセットを表示に戻すと、移れる行になる。→ Task 3。

## 計画で決めた値

| 項目 | 値 | なぜ |
|---|---|---|
| ヘルパーの置き場 | main(`src/main/mask/`)。bundle を開いている間に 1 つ。最初の頼みで起こす | 設計 §5.7 |
| 起こし直し | 落ちたら起こし直す。応え(`res`)か数え上げの知らせ(`counted`)を 1 つも受けないまま続けて 2 回落ちたら、あきらめる | bundle-editor は `res` だけで数え直す。長い数え上げの途中の 2 回で止めないため、`counted` も数に入れる |
| あきらめた後 | 区画に知らせと「もう一度試す」を出す。押すと 1 回だけ起こし直す | 設計は知らせまで。bundle を開き直さずに戻れる道を足す |
| 止め方 | 標準入力を閉じて 2 秒待ち、止まらなければ SIGKILL | bundle-editor と同じ |
| 区画の形の鍵 | `maskShapeKey(volume, occlusion)`(bundle-editor の `volumeShapeKey` を写す) | 台帳と重ね表示の使い回しの鍵 |
| 地点の番号 | レンダラと main の間は `imageId`(`(データセットの位置 + 1) × 1,000,000 + info.list の番号`)。main がヘルパーの `{ dataset: フォルダ名, index }` に直す | レンダラへ bundle の中の名前を出さない |
| 数える地点 | `.nvr` のあるパノラマの全部(隠した地点・点群の無いデータセットを含む)。`index` が 1,000,000 以上・番号が重なる地点は除く(表示の一覧と同じ決まり) | 設計 §5.7。`imageId` を一意にするため |
| 数える順の中心 | 区画の 8 隅(`volumeCorners`)の水平の平均 | bundle-editor は垂直・自由の区画で局所の座標を使っていて、順が狂う(結果は同じ) |
| 数え上げの間引き | 500 ms(新しい形が出てから) | bundle-editor と同じ |
| 数え上げを進める条件 | 区画「マスク」を開いている・状態が `ready`・道具がある・書き出していない | 設計 §9 の 10 |
| 数える対象 | 保存してある区画だけ(セッションの途中の形は数えない) | 行に出す数だから |
| プレビューの出し直し | 区画・セッションの形・属性・地点・入切が変わって 400 ms 静かになったら | 設計は「ドラッグの間は出し直さず、離したら」。ドラッグは signal に出ていないので、静かになるのを待つ形にする |
| パノラマのプレビューの当て方 | ヘルパーの返す一番細かい段のタイル(変わる所だけ)を、main が今の地点の分だけ覚え、`viewer:pano-image` の応えに `patches` として添える。レンダラが土台のタイルの上に、見せている段のタイルの大きさへ縮めて描く | 設計 §5.7・§9 の 15。レンダラは貼り合わせた後のタイルを持たない |
| 覚えるプレビュー | 1 地点ぶんだけ。別の地点の頼みが来たら捨てる | メモリ(1 地点で最大 約 10 MB) |
| 先読みの棚 | 作り直さない。棚の画像(粗い段)はプレビューなしで、入った後にプレビューが届く | 設計は「作り直す」。地点ごとに数秒かかるヘルパーの処理を、入るかどうか分からない隣の地点に流さない |
| キューブのプレビュー | `patches` があるときは、パノラマの worker が一番細かい段を復号して差し替えてから正距円筒へ直す | 差し替えるタイルが一番細かい段のものだから |
| 重ね表示の段 | 落ち着いたら段 2(幅が 4,096 を越えるなら越えない一番細かい段)、セッションの途中は段 0・粗い隠れの判定で 100 ms に 1 回まで | bundle-editor と同じ。テクスチャを 4,096 × 2,048 までにする |
| 重ね表示の色 | 編集中の区画 `[255,140,26]`(マスクの輪郭の橙)、ほか `[77,148,255]`、パノラマが「なし」の区画 `[170,170,170]`(縁だけ)。濃さは、見えている所の中 0.35・縁 0.9、隠れている所の中 0.1・縁 0.5 | bundle-editor の決まり。選択の色だけマスクの色に合わせる |
| 点の印の属性 | `svMask`(`Uint8` × 4、正規化)。rgb = 塗る色、a = 255 そのまま / 128 塗る / 0 描かない | 属性の無いノードは WebGL の既定 (0,0,0,1) で「そのまま」になる |
| 点の印の順 | スペースクリアの除去の後。塗りは色のモード(データセット色・単色)より強く、編集中の点の強調(マゼンタ)より弱い | bundle-editor と同じ。編集の見せ方を消さない |
| 入切の既定 | パノラマのプレビュー 入、重ね表示 切、点群のプレビュー 切 | 設計 §5.7 |
| 設定の置き場 | `panels.mask = { panoPreview, overlay, cloudPreview }`(新規) | 設計 §8。操作パネルの置き場は `panels.hideVolume` のまま |
| 副の画面 | プレビューと重ね表示は主の画面だけを出し直す。副の画面のパノラマは、次に読むときにプレビューが乗る | 副の画面は自分で画像を読む |

## ファイルの構成

新しいファイル(`packages/app/src/`):

| ファイル | 役目 |
|---|---|
| `shared/mask-keys.ts` | `maskShapeKey`、`maskPaintKey`(純粋) |
| `shared/mask-service-api.ts` | ヘルパーの IPC の型・知らせの名前・値の確かめ |
| `main/mask/hit-ledger.ts`・`hit-counter.ts` | 数え上げの台帳と順(写し) |
| `main/mask/service-host.ts` | ヘルパーの起動・起こし直し・頼みの出し入れ(写し) |
| `main/mask/mask-panos.ts` | bundle の要約から、ヘルパーに渡す地点の一覧を作る(純粋) |
| `main/mask/service-backend.ts` | `MaskServiceBackend`: bundle ごとのヘルパーと台帳、IPC の受け口、プレビューの覚え |
| `renderer/services/mask-preview.service.ts` | 数え上げ・3 つのプレビューの状態と、頼むきっかけ |
| `renderer/app/mask-count-ui.ts` | 行の数の文言・当たるパノラマの行の組み立て(純粋) |
| `renderer/view/pano-overlay.ts`・`pano-overlay-pixels.ts` | 重ね表示の面と、区分から色の画素を作る関数 |
| `renderer/view/cloud-mask-preview.ts` | ノードの点の印を作る関数(純粋) |

手を入れる主なファイル: `shared/be-core.ts`・`bridge-api.ts`・`viewer-api.ts`・`test-probe.ts`、`preload/preload.ts`、`main/main.ts`・`ipc.ts`・`settings-store.ts`、`main/mask/mask-backend.ts`、`main/bundle/reader-protocol.ts`・`reader/bundle-reader.ts`・`reader/project-ops.ts`、`main/viewer/viewer-service.ts`、`main/ai/pano-protocol.ts`・`nvr.ts`、`renderer/app.config.ts`・`app/mask-panel.ts`・`mask-attributes.ts`・`viewport.ts`、`renderer/services/mask.service.ts`・`pano-view.service.ts`・`settings.service.ts`、`renderer/view/cloud-view.ts`・`cloud-material.ts`・`pano-view-controller.ts`。

1,000 行を越えているファイル(`viewport.ts`・`bridge-api.ts`・`ipc.ts`・`app.config.ts`・`test-probe.ts`・`site-view-controller.ts`)と、近いファイル(`cloud-view.ts` 958 行・`pano-view-controller.ts` 874 行)には、呼び出しと配線だけを足し、中身は新しいファイルに置く。`viewport.ts` のマスクの輪郭の effect は、本体を正規表現で確かめる試験があるので、**中に足さず、隣に新しい effect を足す**。

---

### Task 1: ヘルパーの土台(鍵・台帳・順・ホスト)

bundle-editor のアプリから、Electron に依らない 4 つを main へ写す。配線はしない。

**Files:**
- Create: `src/shared/mask-keys.ts`、`src/main/mask/hit-ledger.ts`、`src/main/mask/hit-counter.ts`、`src/main/mask/service-host.ts`
- Modify: `src/shared/be-core.ts`(`resolveExportSettings`・`normalizeVolume` と、`service-protocol.ts` の型・`ProjectExport`・`Mask2d`・`ErrorCode` を足す)
- Test: `test/shared/mask-keys.test.ts`、`test/main/mask/hit-ledger.test.ts`・`hit-counter.test.ts`・`service-host.test.ts`
- Docs: `detailed-design/mask-preview.md`(新規。§73.12 の頭と §73.12.1〜§73.12.3)、`test-unit/mask-4.yml`(新規)

**Interfaces:**
- Consumes: `main/mask/mask-tools.ts` の `ChildLike`・`SpawnLike`・`MaskToolsLocation`、`main/mask/export-lines.ts` の `LineSplitter`。
- Produces:

```ts
// shared/mask-keys.ts
export function maskShapeKey(volume: Volume, occlusion: ProjectExport['occlusion']): string;
/** 点群の塗りの鍵(形 + 点群の方式と、強さ(cm)か色)。 */
export function maskPaintKey(volume: Volume): string;

// main/mask/hit-ledger.ts(写しのまま)
export type HitResult = 'hit' | 'miss' | 'unreadable';
export interface KeyStatus { readonly done: number; readonly total: number; readonly found: readonly number[] }
export class HitLedger {
  constructor(panos: readonly number[]);            // imageId の並び
  record(pano: number, key: string, result: HitResult): void;
  has(pano: number, key: string): boolean;
  status(key: string): KeyStatus;
}

// main/mask/hit-counter.ts
export interface CountPano { readonly imageId: number; readonly position: readonly [number, number, number] }
export interface CountVolume { readonly key: string; readonly center: readonly [number, number] }
export interface CountItem { readonly pano: number; readonly keys: readonly string[] }
export function volumeCenter(volume: Volume): readonly [number, number];   // volumeCorners の 8 隅の x・y の平均
export function countItems(panos: readonly CountPano[], volumes: readonly CountVolume[], ledger: Pick<HitLedger, 'has'>): CountItem[];

// main/mask/service-host.ts
export const MASK_SERVICE_STOP_MS = 2000;
export const MASK_SERVICE_MAX_CRASHES = 2;
export type MaskHostState = 'idle' | 'starting' | 'ready' | 'stopped' | 'unavailable';
export interface MaskHostPano { readonly imageId: number; readonly dataset: string; readonly index: number; readonly format: 'equirect' | 'cubemap'; readonly position: readonly [number, number, number] }
export interface MaskHostDeps {
  locate(): Promise<MaskToolsLocation>;
  readonly spawn: SpawnLike;
  readonly bundlePath: string;
  readonly panos: readonly MaskHostPano[];
  onState(state: MaskHostState): void;
  onCounted(request: number, statuses: readonly { readonly key: string; readonly status: KeyStatus; readonly hit: number | null }[]): void;
  readonly env?: NodeJS.ProcessEnv;
}
export type MaskHostError = { readonly code: string };       // ヘルパーの誤りの符号か 'MASK_SERVICE_UNAVAILABLE' | 'MASK_SERVICE_EXITED' | 'ABORTED'
export class MaskServiceHost {
  constructor(deps: MaskHostDeps);
  get state(): MaskHostState;
  /** 数え上げの台帳(このホストの bundle のもの。起こし直しても残る)。 */
  readonly ledger: HitLedger;
  get pid(): number | null;                                   // 試験の口
  kill(): boolean;                                            // 試験の口(SIGKILL。落ちたものとして数える)
  /** 止まっている(stopped)ときに、落ちた数を 0 に戻して起こし直せるようにする。 */
  retry(): void;
  overlay(args: { pano: number; volumes: readonly Volume[]; occlusion: ProjectExport['occlusion']; level: number; coarse: boolean }): MaskHostCall<OverlayValue>;
  preview(args: { pano: number; volumes: readonly Volume[]; masks2d: readonly unknown[]; export: ProjectExport }): MaskHostCall<readonly { readonly region: number; readonly mime: string; readonly bytes: Uint8Array }[]>;
  cloudPreview(args: { volumes: readonly { readonly id: string; readonly volume: Volume }[] }): MaskHostCall<CloudPreviewValue>;
  count(args: { volumes: readonly Volume[]; occlusion: ProjectExport['occlusion'] }): MaskHostCall<null>;
  shutdown(): Promise<void>;
}
/** promise は誤りのとき MaskHostError で reject する。cancel は、まだ送っていなければ捨て、送っていれば cancel の行を送る。 */
export interface MaskHostCall<T> { readonly id: number; readonly promise: Promise<T>; cancel(): void }
```

- [ ] **Step 1: 鍵・台帳・順の試験を書く**(移す元の `edit-keys.test.ts`・`hit-ledger.test.ts`・`hit-counter.test.ts` を写し、地点を数値にする)。足す場合: `maskShapeKey` は名前・処理・id を変えても同じ、形・高さ・向き・隠れの設定を変えると違う。`maskPaintKey` は点群の方式・強さ・色で違い、パノラマの設定では同じ。`volumeCenter` は、垂直に立てた区画(`plane` あり)で、局所の座標でなくサイトの座標の中心を返す。
- [ ] **Step 2: 落ちることを確かめ、3 つのファイルを作る。** 通す。
- [ ] **Step 3: ホストの試験を書く**(移す元の `mask-service-host.test.ts` の 15 件を、上の口に合わせて写す。子は作り物の `ChildLike`)。足す・変える場合:
  - 最初の頼みで起こす(`idle` のうちは子を起こさない)。`locate()` が `ok: false` なら `unavailable` になり、頼みは `MASK_SERVICE_UNAVAILABLE` で断る。次の頼みで `locate()` をもう一度試す。
  - `ready` の前の頼みは溜め、`ready` で送る。
  - 落ちたら起こし直し、待っている頼みを送り直す(数え上げは、台帳に無い分だけ)。
  - `counted` の行だけを受けた後に落ちても、落ちた数は 0 に戻っている(2 回目で止まらない)。`res` も `counted` も無いまま 2 回落ちると `stopped` になり、待っている頼みは `MASK_SERVICE_UNAVAILABLE`。
  - `retry()` の後の頼みは、もう一度起こす。
  - `cancel()`: 送る前は送らずに `ABORTED`、送った後は `{t:'cancel'}` を送って `ABORTED`。数え上げを取り消した後に届いた `counted` は台帳に入る。
  - `shutdown()`: 標準入力を閉じ、2 秒で止まらなければ SIGKILL。待っている頼みは `ABORTED`。`shutdown()` の後は起こさない。
  - 数十 MB の 1 行(重ね表示)を、かけらに分けて渡しても 1 つの応えになる。
  - プレビューの `tiles[].index` を `region`(正距円筒 32・キューブ 48 で割った余り)に直す。
- [ ] **Step 4: 落ちることを確かめ、`service-host.ts` を作る。** `spawn(node, [cliEntry, 'mask-service', bundlePath], { windowsHide: true, shell: false, stdio: ['pipe','pipe','pipe'], env })`。標準エラーは読み捨てる。通す。
- [ ] **Step 5: 詳細設計 §73.12.1〜§73.12.3 と `mask-4.yml` を書き、確かめのコマンドを通してコミットする。** `feat(site-vantage): マスクのヘルパーの土台を main へ移す(統合の手順 4b)`

---

### Task 2: main の配線と IPC(ヘルパーの状態・数え上げ)

**Files:**
- Create: `src/shared/mask-service-api.ts`、`src/main/mask/mask-panos.ts`、`src/main/mask/service-backend.ts`
- Modify: `src/main/bundle/reader-protocol.ts`(`BundleSummaryDataset` に `folder: string` と `panoramaFormat: 'equirect' | 'cubemap' | null`、`ReaderProjectState` の `ready`・`none` に `extras`)、`src/main/bundle/reader/bundle-reader.ts`・`reader/project-ops.ts`、`src/main/mask/mask-backend.ts`(`extras()` と `MaskBundle.panos`)、`src/main/ipc.ts`(`#maskBundle` に `panos`)、`src/main/main.ts`、`src/shared/bridge-api.ts`(`CHANNELS`)、`src/preload/preload.ts`、`src/main/test-hooks.ts`
- Test: `test/main/mask/mask-panos.test.ts`・`service-backend.test.ts`、`test/main/bundle/` の読み取りプロセスの試験、`test/main/ipc.test.ts`・`test/preload/preload.test.ts`(一覧の直し)、`test/shared/mask-service-api.test.ts`
- Docs: §73.12.4〜§73.12.6

**Interfaces:**
- Consumes: Task 1 の `MaskServiceHost`・`HitLedger`・`countItems`・`maskShapeKey`。
- Produces:

```ts
// shared/mask-service-api.ts
export type MaskServiceState = 'idle' | 'starting' | 'ready' | 'stopped' | 'unavailable';
export interface MaskCountRow { readonly id: string; readonly done: number; readonly total: number; readonly found: readonly number[] }   // found は imageId
export type MaskServiceEvent =
  | { readonly kind: 'state'; readonly state: MaskServiceState }
  /** full が真なら、この頼みの区画の今の全部。偽なら、1 地点ぶんの足し(found は当たったときだけその地点)。 */
  | { readonly kind: 'count'; readonly request: number; readonly full: boolean; readonly rows: readonly MaskCountRow[] };
export const MASK_SERVICE_EVENT = 'mask:service-event';
export function isMaskServiceEvent(v: unknown): v is MaskServiceEvent;

// bridge(preload)に足す口
/** request はレンダラが付ける番号(知らせに同じ番号が返る)。数え終わったら応える。途中は知らせ。 */
maskCount(handle: number, request: number, volumes: readonly Volume[]): Promise<Result<null>>;
maskCountCancel(): Promise<Result<null>>;
maskServiceRetry(handle: number): Promise<Result<null>>;
onMaskService(listener: (event: MaskServiceEvent) => void): () => void;

// main/mask/mask-panos.ts
export function maskPanosOf(summary: BundleSummary): MaskHostPano[];   // .nvr のある地点。index >= 1,000,000 と重なる番号を除く

// main/mask/mask-backend.ts
export interface MaskProjectExtras { readonly masks2d: readonly unknown[]; readonly export: ProjectExport }
// MaskBundle に readonly panos: readonly MaskHostPano[] を足す
// MaskBackend に extras(handle: number): MaskProjectExtras | null を足す(最後の load・reset の結果。mismatch・invalid は null)

// main/mask/service-backend.ts
export interface MaskServiceBackendDeps {
  current(): MaskBundle | null;
  extras(handle: number): MaskProjectExtras | null;
  createHost(bundle: MaskBundle, hooks: Pick<MaskHostDeps, 'onState' | 'onCounted'>): MaskServiceHost;
  exportBusy(): boolean;
  send(event: MaskServiceEvent): void;
}
export class MaskServiceBackend {
  constructor(deps: MaskServiceBackendDeps);
  count(handle: number, request: unknown, volumes: unknown): Promise<null>;
  countCancel(): Promise<null>;
  retry(handle: number): Promise<null>;
  /** bundle を閉じた・替えた。ヘルパーを止め、台帳を捨てる。 */
  bundleClosed(): Promise<void>;
  /** 試験の口: 今のヘルパーの状態と pid、kill。 */
  probe(): { readonly state: MaskServiceState; readonly pid: number | null };
  kill(): boolean;
}
export function registerMaskServiceIpc(ipcMain, getApp, handlers, record?): void;
```

- [ ] **Step 1: 読み取りプロセスの試験を足す。** 要約のデータセットに `folder`(bundle の中のフォルダ名)と `panoramaFormat` が入る。`projectLoad` の `ready` は `extras`(ファイルの `masks2d` と `export` そのまま)、`none` は空のプロジェクト(`MaskProject.createEmpty`)の `extras` を返す。`MaskBackend.load` がレンダラへ返す値(`MaskProjectView`)は今と同じ(`extras` を渡さない)。
- [ ] **Step 2: `maskPanosOf` と `MaskServiceBackend` の試験を書く**(ホストは作り物)。
  - `count`: `request` が 0 以上の整数でない・区画が配列でない・`MASK_MAX_VOLUMES` を越える → `invalidArgument`。handle が今の bundle と違う・bundle でない → 4a と同じ誤り。`extras` が null → `invalidArgument`。
  - 最初に `full: true` の知らせ(台帳の今)を送り、`counted` のたびに `full: false` を送る。鍵が同じ区画が 2 つあれば、両方の id の行を送る。
  - 新しい `count` は前の `count` を取り消す(前の頼みは `aborted`)。`countCancel` も同じ。
  - 書き出しが動いている間(`exportBusy()`)の `count` は、ヘルパーへ送らずに `aborted`。
  - ヘルパーの応えを待つ間に bundle が替わったら、応えを新しい bundle の台帳に入れず、`aborted`(Review Focus 1)。
  - `bundleClosed()`: ホストの `shutdown()` を待ち、台帳を捨てる。次の bundle では新しいホストと台帳。
  - 状態の知らせは、変わったときだけ送る。bundle を閉じると `idle`。
- [ ] **Step 3: 落ちることを確かめ、実装する。** `main.ts`: `MaskServiceBackend` を組み立て、`Backend` の `bundleClosed` から `mask.bundleClosed()` と並べて呼ぶ。終了のときは、今の `maskDown` と同じ待ち方(上限つき)で `Promise.all` に足す(`before-quit` の塊の目印の行は動かさない)。`createHost` は `new MaskServiceHost({ locate: () => maskTools.locate(), spawn: spawnChild, bundlePath: bundle.path, panos: bundle.panos, … })`。試験の口 `maskService()`(状態・pid)と `maskServiceKill()` を `test-hooks.ts` に足す。
- [ ] **Step 4: IPC の一覧の試験を直す**(`ipc.test.ts` のマスクのチャンネルの一覧、`preload.test.ts` の知らせの鍵の一覧)。書き直した ID を報告に挙げる。
- [ ] **Step 5: 手で確かめる。** `node scripts/build.ts --production --test-hooks` の後、見本の bundle を開いて、試験の口から `maskCount` を呼び、知らせが届いて数が出ること・bundle を閉じると子が残らないこと(`pgrep -f mask-service`)を見る。結果を報告に書く。
- [ ] **Step 6: 詳細設計・`mask-4.yml` を書き、確かめを通してコミットする。** `feat(site-vantage): マスクのヘルパーを main から起こし、数え上げの口を足す(統合の手順 4b)`

---

### Task 3: 数え上げの画面(行の数・当たるパノラマの一覧・設定)

**Files:**
- Create: `src/renderer/services/mask-preview.service.ts`、`src/renderer/app/mask-count-ui.ts`
- Modify: `src/shared/bridge-api.ts`(`panels.mask`)、`src/main/settings-store.ts`、`src/renderer/services/settings.service.ts`、`src/renderer/services/pano-view.service.ts`(`all` を読める signal にする)、`src/renderer/app.config.ts`、`src/renderer/app/mask-panel.ts`・`mask-attributes.ts`、`src/shared/test-probe.ts`、`src/renderer/app/viewport.ts`(`#probeMask`)、i18n
- Test: `test/renderer/services/mask-preview.service.test.ts`、`test/renderer/app/mask-count-ui.test.ts`・`mask-panel.test.ts`・`mask-attributes.test.ts`、設定の試験、`test/shared/test-probe.test.ts`
- Docs: §73.13、機能設計 §73.8

**Interfaces:**
- Consumes: Task 2 の bridge の口と `MaskServiceEvent`。`MaskService` の `status`・`volumes`・`tools`・`exportState`・`editing`、`HideVolumeService.session`。
- Produces:

```ts
// shared/bridge-api.ts
export interface MaskPanelSettings { readonly panoPreview: boolean; readonly overlay: boolean; readonly cloudPreview: boolean }
// DEFAULT_SETTINGS.panels.mask = { panoPreview: true, overlay: false, cloudPreview: false }

// renderer/services/mask-preview.service.ts
export const MASK_COUNT_DEBOUNCE_MS = 500;
export type MaskCount =
  | { readonly kind: 'counting'; readonly done: number; readonly total: number; readonly found: readonly number[] }
  | { readonly kind: 'done'; readonly found: readonly number[] };
export type MaskPreviewBlock = 'notReady' | 'stopped' | NonNullable<MaskToolsStatus['reason']>;
export class MaskPreviewService {
  readonly serviceState: Signal<MaskServiceState>;
  /** プレビューと数え上げを使えない理由(使えるなら null)。 */
  readonly block: Signal<MaskPreviewBlock | null>;
  readonly counts: Signal<ReadonlyMap<string, MaskCount>>;      // 区画の id → 数
  readonly countFailed: Signal<boolean>;
  /** 区画「マスク」を開いている間だけ真にする(app.config の effect が入れる)。 */
  setSectionOpen(open: boolean): void;
  retry(): void;
  serviceEvent(event: MaskServiceEvent): void;
}

// renderer/app/mask-count-ui.ts
export type MaskCountText = { readonly key: string; readonly params?: Readonly<Record<string, number>> };
export function maskCountText(count: MaskCount | undefined, block: MaskPreviewBlock | null, failed: boolean): MaskCountText;
export interface MaskHitRow { readonly imageId: number; readonly label: string; readonly index: number; readonly navigable: boolean }
export function maskHitRows(found: readonly number[], datasets: readonly { readonly id: number; readonly label: string }[], shown: ReadonlySet<number>): MaskHitRow[];
```

行の文言(鍵は実装で決める): 「写る N 枚」「写らない」「数え中 k / M」「—」(使えない)「数えられません」(失敗)。パノラマの方式が「なし」の区画には「(パノラマ: なし)」を添える。

- [ ] **Step 1: 設定の試験を書く。** `panels.mask` の既定、patch の受け口(知らない鍵・型違いを断る)、保存の読み戻し(鍵ごとに既定へ落とす)、古い設定(`panels.mask` が無い)が既定で読めること。実装する。
- [ ] **Step 2: `MaskPreviewService` の数え上げの試験を書く**(bridge は作り物、時計は偽)。
  - 区画を開いていない間は `maskCount` を呼ばない。開くと、状態が `ready`・道具がある・書き出していないときに、500 ms の後で 1 回呼ぶ。
  - 新しい形の区画が保存されると数え直す。名前だけ・処理だけの変更では呼ばない。区画を消すと、その id の数を捨てる。
  - `full` の知らせで置き換え、足しの知らせで `done` と `found` を足す。`done === total` で `done` の姿になる。前の頼み(`request` が違う)の知らせは捨てる。
  - 区画を閉じる・書き出しが始まると `maskCountCancel` を呼ぶ。書き出しが終わる・開き直すと、続きから数える(Review Focus 2)。
  - `capabilities.mask` が偽・状態が `ready`/`none` でない・道具が無い・ヘルパーが `stopped` のとき、IPC を出さない。`block` に理由が入り、設定の入切が入でも誤りを出さない(Review Focus 3)。
  - `maskCount` の失敗(`aborted` のほか)で `countFailed` が真になり、次の変更で試し直す。
  - bundle を替えると、数と状態を捨てる(Review Focus 1)。
- [ ] **Step 3: `mask-count-ui.ts` の試験を書く。** `maskHitRows`: 並びは `found` の順。ラベルは「データセット名 #番号」。表示していないデータセットの地点・一覧に無い地点は `navigable: false`。データセットを表示に戻すと `true`(Review Focus 5)。
- [ ] **Step 4: 落ちることを確かめ、実装する。** 行の 2 行目(処理の要約)の下に数(`data-testid="mask-count"`)を出す。属性編集のモードの部品(`mask-attributes.ts`)に、編集中の区画の当たるパノラマの一覧(`mask-attr-panos`、行は `mask-attr-pano`。移れない行は押せない姿で理由を出す)を足す。行を押すと `PanoViewService.open(imageId)`。追加のセッション(まだ保存していない区画)では「保存すると数えます」。あきらめた後の知らせ(`mask-service-notice`)と「もう一度試す」(`mask-service-retry`)を区画に出す。
- [ ] **Step 5: 試験の口。** `MaskProbe` に `service: MaskServiceState`、`counts: readonly { id: string; kind: 'counting' | 'done'; done: number; total: number; found: readonly number[] }[]` を足す(鍵の一覧・`parseMaskProbe`・`#probeMask`・単体試験)。
- [ ] **Step 6: 文書と確かめ、コミット。** `feat(site-vantage): マスクの行に写るパノラマの数を出す(統合の手順 4b)`

---

### Task 4: パノラマのプレビュー(正距円筒)

**Files:**
- Modify: `src/shared/mask-service-api.ts`、`src/shared/viewer-api.ts`(`ViewPanoImage` の `tiles` に `patches?`)、`src/shared/bridge-api.ts`・`src/preload/preload.ts`、`src/main/mask/service-backend.ts`、`src/main/viewer/viewer-service.ts`、`src/main/main.ts`、`src/renderer/app.config.ts`(`decodePanoImage`)、`src/renderer/services/pano-view.service.ts`、`src/renderer/services/mask-preview.service.ts`、`src/renderer/services/mask.service.ts`(`effectiveVolumes`)、`src/renderer/app/mask-panel.ts`、`src/shared/test-probe.ts`、i18n
- Create: `src/renderer/view/pano-patches.ts`(土台の上にタイルを描く関数。`decodePanoImage` から呼ぶ)
- Test: `test/main/mask/service-backend.test.ts`、`test/main/viewer/viewer-service*.test.ts`、`test/renderer/view/pano-patches.test.ts`、`test/renderer/services/pano-view.service.test.ts`・`mask-preview.service.test.ts`・`mask.service.test.ts`、`test/renderer/app/mask-panel.test.ts`
- Docs: §73.14.1〜§73.14.4、機能設計 §73.9

**Interfaces:**
- Produces:

```ts
// shared/viewer-api.ts — tiles の応えに足す(無ければ今と同じ)
readonly patches?: readonly { readonly region: number; readonly bytes: Uint8Array }[];   // region は columns × rows の行優先。一番細かい段のタイル

// bridge に足す口
maskPreview(handle: number, imageId: number, volumes: readonly Volume[]): Promise<Result<{ readonly changed: number }>>;   // changed = 変わるタイルの数
maskPreviewClear(handle: number): Promise<Result<null>>;

// main/mask/service-backend.ts
preview(handle: number, imageId: unknown, volumes: unknown): Promise<{ changed: number }>;
previewClear(handle: number): Promise<null>;
/** ViewerService が読む。今覚えているプレビューが、この handle・地点のものなら返す。 */
panoPatches(handle: number, imageId: number): readonly { readonly region: number; readonly bytes: Uint8Array }[] | null;

// main/viewer/viewer-service.ts の deps に足す
readonly panoPatches?: (handle: number, imageId: number) => readonly { readonly region: number; readonly bytes: Uint8Array }[] | null;

// renderer/services/mask.service.ts
/** 保存してある区画に、今のセッションの形と属性を当てたもの(追加のセッションで置いた区画を含む)。 */
readonly effectiveVolumes: Signal<readonly Volume[]>;

// renderer/services/pano-view.service.ts
/** 今の地点の画像を、今の段でもう一度読んで載せ直す。地点が変わっていたら何もしない。 */
refreshImage(): Promise<void>;

// renderer/services/mask-preview.service.ts に足す
export const MASK_PREVIEW_DEBOUNCE_MS = 400;
readonly panoPreview: Signal<boolean>;             // 設定の値
readonly panoPreviewBusy: Signal<boolean>;
readonly panoPreviewFailed: Signal<boolean>;
setPanoPreview(on: boolean): void;                 // 設定に書く
```

- [ ] **Step 1: main の試験を書く。**
  - `preview`: `imageId` が一覧に無い → `invalidArgument`。パノラマの方式が「なし」の区画は送らない。`masks2d` と `export` は `extras` から。応えのタイルを覚え、`changed` を返す。
  - 覚えは 1 地点ぶん。別の地点の `preview` が始まると前の覚えを捨てる。同じ地点の新しい応えは置き換える(届くまでは前の覚えが残る)。`previewClear`・`bundleClosed` で捨てる。
  - `panoPatches(handle, imageId)`: handle か地点が違えば null。
  - 応えを待つ間に bundle が替わると、覚えずに `aborted`(Review Focus 1)。新しい `preview` は前の `preview` を取り消す(Review Focus 4)。
  - `ViewerService.panoImage`: 正距円筒で `panoPatches` が値を返すと、応えに `patches` が付く。null・deps が無い・IVION のサイトでは、応えが今と同じ(`patches` の鍵が無い)。
- [ ] **Step 2: レンダラの試験を書く。**
  - `pano-patches.ts`: 土台のタイル(8 × 4)の上に、`region` の場所へ、土台のタイルの大きさに縮めて描く(作り物の canvas で `drawImage` の引数を確かめる)。壊れたタイルは飛ばす。
  - `PanoViewService.refreshImage()`: 今の段で `viewerPanoImage` を呼び、`setImage` する。応えの前に地点が変わったら捨てる。
  - `MaskService.effectiveVolumes`: セッションが無ければ `volumes` と同じ参照。編集のセッションでは、その区画だけ形と属性が替わる。追加のセッションでは、置いた後に 1 つ増える。
  - `MaskPreviewService`: パノラマの表示・入切が入・使える、のときだけ頼む。`effectiveVolumes`・地点・入切が変わって 400 ms 静かになったら `maskPreview` → 応えの後に `refreshImage()`。続けて変わる間(ドラッグ)は頼まない。入切を切・パノラマを出る・bundle を替える → `maskPreviewClear`(切のときは `refreshImage()` で元の画像に戻す)、待ちの印を消す(Review Focus 4)。書き出しの間は新しく頼まない(Review Focus 2)。応えが別の地点のものなら `refreshImage()` を呼ばない。
- [ ] **Step 3: 落ちることを確かめ、実装する。** 区画のコマンドの並びの下に、入切の行(`mask-toggle-pano-preview`。押せないときは理由のツールチップ)と、待ちの印(`mask-preview-busy`)を足す。
- [ ] **Step 4: 試験の口。** `MaskProbe` に `panoPreview: { on: boolean; busy: boolean; imageId: number | null; changed: number | null }` を足す。
- [ ] **Step 5: 手で確かめる。** 見本の bundle(`panoLevels: 'doubling'`)で、パノラマの方式を「べた塗り」にした区画を置き、当たる地点に入ると画素が変わること・入切を切にすると戻ることを見る(結果と所要時間を報告に書く)。
- [ ] **Step 6: 文書と確かめ、コミット。** `feat(site-vantage): パノラマにマスクのプレビューを出す(統合の手順 4b)`

---

### Task 5: パノラマのプレビュー(キューブ)

**Files:**
- Modify: `src/main/ai/pano-protocol.ts`(`viewPano` の頼みに `replace?`)、`src/main/ai/nvr.ts`、`src/main/viewer/viewer-service.ts`(`#cubemapImage`)
- Test: `test/main/ai/pano-protocol*.test.ts`・`nvr*.test.ts`、`test/main/viewer/viewer-service*.test.ts`
- Docs: §73.14.5

**Interfaces:**
- Consumes: Task 4 の `panoPatches`。
- Produces: worker の頼み `{ type: 'viewPano', …, replace?: readonly { readonly region: number; readonly bytes: Uint8Array }[] }`(`region` は 0〜47)。`replace` があるときは、一番細かい段を復号し、その段の項目を差し替えてから `buildEquirect(level, width)`。

- [ ] **Step 1: 試験を書く。** `isPanoRequest` が `replace` の形を確かめる(配列・`region` が 0〜47 の整数・`bytes` が `Uint8Array`。違えば断る)。`replace` があると一番細かい段を選び、名指しのタイルだけが差し替わる(作り物の復号器で、渡ったバイト列を確かめる)。`replace` が無い・空のときは、選ぶ段も結果も今と同じ。`ViewerService` はキューブで `panoPatches` が値を返すと worker へ `replace` を渡し、null なら渡さない。
- [ ] **Step 2: 実装し、確かめを通してコミットする。** キューブの見本は E2E に無いので、単体試験だけで確かめる(このことを報告と §73.14.5 に書く)。`feat(site-vantage): キューブのパノラマにもマスクのプレビューを当てる(統合の手順 4b)`

---

### Task 6: 当たる範囲の重ね表示

**Files:**
- Create: `src/renderer/view/pano-overlay-pixels.ts`、`src/renderer/view/pano-overlay.ts`
- Modify: `src/shared/mask-service-api.ts`、`src/shared/bridge-api.ts`・`src/preload/preload.ts`、`src/main/mask/service-backend.ts`、`src/renderer/services/mask-preview.service.ts`、`src/renderer/view/pano-view-controller.ts`(面を 1 つ持ち、口を足す)、`src/renderer/app/viewport.ts`(新しい effect)、`src/renderer/app/mask-panel.ts`、`src/shared/be-core.ts`(要れば `cubeDirection` ほか。今ある)、`src/shared/test-probe.ts`、i18n
- Test: `test/renderer/view/pano-overlay-pixels.test.ts`・`pano-overlay.test.ts`、`test/main/mask/service-backend.test.ts`、`test/renderer/services/mask-preview.service.test.ts`
- Docs: §73.15、機能設計 §73.10

**Interfaces:**
- Produces:

```ts
// shared/mask-service-api.ts
export interface MaskOverlayRect { readonly face: number; readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly classes: Uint8Array }   // 0 当たらない・1 見えている・2 隠れている
export interface MaskOverlayValue { readonly imageId: number; readonly format: 'equirect' | 'cubemap'; readonly width: number; readonly height: number; readonly volumes: readonly { readonly id: string; readonly rects: readonly MaskOverlayRect[] }[]; readonly invalid: readonly string[] }
// bridge
maskOverlay(handle: number, imageId: number, volumes: readonly Volume[], coarse: boolean): Promise<Result<MaskOverlayValue>>;

// renderer/view/pano-overlay-pixels.ts(純粋)
export interface OverlayPaint { readonly id: string; readonly rgb: readonly [number, number, number]; readonly edgeOnly: boolean }
/** 面ごと(正距円筒は 1 面、キューブは 6 面)の RGBA。重なった所は濃い方。 */
export function overlayPixels(value: MaskOverlayValue, paints: readonly OverlayPaint[]): Uint8ClampedArray[];

// renderer/view/pano-overlay.ts
export const PANO_OVERLAY_RENDER_ORDER = -9;
export class PanoOverlay {
  constructor(scene: Pick<Scene, 'add' | 'remove'>);
  setPano(quaternion: QuatTuple): void;
  place(position: Vec3Tuple, radius: number): void;
  update(value: MaskOverlayValue | null, paints: readonly OverlayPaint[]): void;
  get visible(): boolean;
  dispose(): void;
}

// renderer/services/mask-preview.service.ts に足す
export const MASK_OVERLAY_DRAG_MS = 100;
readonly overlay: Signal<boolean>;
readonly overlayLayer: Signal<{ readonly value: MaskOverlayValue; readonly editingId: string | null } | null>;
setOverlay(on: boolean): void;
```

段は main が決める。`coarse` のときは段 0 と粗い隠れの判定。落ち着いたときは段 2 で頼み、応えの幅が 4,096 を越えたら 1 つ粗い段で頼み直して、そのデータセットで使う段として覚える(次からは覚えた段で頼む)。

- [ ] **Step 1: `overlayPixels` の試験を書く**(移す元の `overlay-layer.ts` の色の決まり)。見えている所の中 0.35・縁 0.9、隠れている所の中 0.1・縁 0.5(縁 = 上下左右の隣と区分が違う画素)。`edgeOnly` は縁だけ(濃さ 0.8)。2 つの区画が重なる画素は濃い方。範囲の外は透明。キューブは面ごと。
- [ ] **Step 2: main とレンダラのサービスの試験を書く。**
  - main: `imageId`・区画の確かめは `preview` と同じ。`classes` を `Uint8Array` に直して返す。新しい `overlay` は前を取り消す。bundle が替わったら `aborted`。
  - レンダラ: パノラマの表示・入切が入・使える、のときだけ頼む。地点に入った・区画の形かパノラマの方式が変わった(名前・強さ・色では頼まない)→ 400 ms の後に `coarse: false`。編集のセッションで形が動いている間は、応えを待っていなければ 100 ms に 1 回まで `coarse: true`。応えの `imageId` が今の地点と違えば捨てる。切・パノラマを出る・bundle を替える → 面を消す。`invalid` の id は描かない。
- [ ] **Step 3: `PanoOverlay` の試験を書く。** 正距円筒は球 1 つ(パノラマの球と同じ経度・緯度の決まり)、キューブは 6 面(隅は `cubeDirection` から)。`renderOrder` は −9、`depthTest: false`・`depthWrite: false`・透明。`update(null, …)` で見えなくなり、テクスチャを捨てる。`dispose()` で全部捨てる。
- [ ] **Step 4: 実装する。** `PanoViewController` が面を持ち、`setOverlay(value, paints)` の口を足す(パノラマの球と同じ場所・向きに置く。パノラマを出るとき消す)。`viewport.ts` には新しい effect を 1 つ足すだけにする(`this.controller()` を読むこと)。入切は `mask-toggle-overlay`。`pano-model-depth.test.ts` が確かめる行は変えない。
- [ ] **Step 5: 試験の口**(`MaskProbe.overlay: { on: boolean; imageId: number | null; coarse: boolean | null; volumes: number }`)、手での確かめ(重ね表示を入れると当たる所に色が乗り、切で消える)、文書、確かめ、コミット。`feat(site-vantage): パノラマにマスクの当たる範囲を重ねて出す(統合の手順 4b)`

---

### Task 7: 点群のプレビュー

**Files:**
- Create: `src/renderer/view/cloud-mask-preview.ts`
- Modify: `src/shared/be-core.ts`(`CloudPreviewJudge`・`localCloudPaint`・`needsCloudCollect`・`CLOUD_PREVIEW_KEEP`・`CLOUD_PREVIEW_CUT`・`toSite` と型)、`src/shared/mask-service-api.ts`、`src/shared/bridge-api.ts`・`src/preload/preload.ts`、`src/main/mask/service-backend.ts`、`src/renderer/view/cloud-view.ts`・`cloud-material.ts`、`src/renderer/services/mask-preview.service.ts`、`src/renderer/app/viewport.ts`(新しい effect)、`src/renderer/app/mask-panel.ts`、`src/shared/test-probe.ts`、i18n
- Test: `test/renderer/view/cloud-mask-preview.test.ts`・`cloud-view*.test.ts`・`cloud-material.test.ts`、`test/main/mask/service-backend.test.ts`、`test/renderer/services/mask-preview.service.test.ts`、`test/shared/be-core*.test.ts`(`sharp` に届かないことの確かめ)
- Docs: §73.16、機能設計 §73.11

**Interfaces:**
- Produces:

```ts
// shared/mask-service-api.ts
export type MaskCloudPaint =
  | { readonly key: string; readonly kind: 'color'; readonly rgb: readonly [number, number, number] }
  | { readonly key: string; readonly kind: 'voxel'; readonly grid: VoxelGrid; readonly capacity: number; readonly keys: Float64Array; readonly colors: Uint32Array };
// bridge
maskCloudPreview(handle: number, volumes: readonly { readonly key: string; readonly volume: Volume }[]): Promise<Result<{ readonly paints: readonly MaskCloudPaint[]; readonly invalid: readonly string[] }>>;

// renderer/view/cloud-mask-preview.ts(純粋)
export const CLOUD_MASK_KEEP = 255;
export const CLOUD_MASK_PAINT = 128;
export const CLOUD_MASK_CUT = 0;
/** ノードの点ごとの svMask(rgba × 点の数)。どの点も「そのまま」なら null。 */
export function cloudMaskAttribute(positions: ArrayLike<number>, nodeMin: Vec3, matrix: AffineMatrix12, judge: Pick<CloudPreviewJudge, 'judge'>): Uint8Array | null;

// renderer/view/cloud-view.ts に足す
setMaskJudge(judge: CloudPreviewJudge | null): void;
get maskJudgeApplied(): boolean;

// renderer/services/mask-preview.service.ts に足す
readonly cloudPreview: Signal<boolean>;
readonly cloudPreviewBusy: Signal<boolean>;
readonly cloudJudge: Signal<CloudPreviewJudge | null>;
setCloudPreview(on: boolean): void;
```

- [ ] **Step 1: `cloudMaskAttribute` の試験を書く**(移す元の `cloud-preview-apply.test.ts`)。サイトの座標 = 行列 ×(位置 + ノードの隅)。切り取りは a = 0、塗りは a = 128 と色、ほかは a = 255。全部そのままなら null。
- [ ] **Step 2: シェーダと `CloudView` の試験を書く。**
  - 頂点シェーダに `attribute vec4 svMask;` があり、a < 0.25 の点は描かない(スペースクリアの除去の後)、0.25〜0.75 の点は `svMask.rgb`(色のモードより強く、編集中の強調のマゼンタより弱い)。今あるソースの文面の試験(色のモードの行、除去と編集の塊の順、`uCrop` の塊)が直さずに通る。
  - `setMaskJudge(judge)`: 載っているノードは見えたときに印を付ける(世代で 1 回だけ)。ノードの箱が `judge.intersects` に当たらなければ属性を付けない。ノードを新しく載せたときも付ける。`setMaskJudge(null)` で全部の属性を外す。属性の無いノードは今と同じに描かれる。
- [ ] **Step 3: サービスの試験を書く**(移す元の `cloud-preview.service.test.ts`)。集めが要らない区画(切り取り・決まった色のべた塗り)だけなら、ヘルパーを呼ばずに判定を作る。平均色・ぼかし・モザイクは `maskPaintKey` ごとにヘルパーへ頼み、届いた塗りを鍵で覚える。足りない鍵だけを頼む。全部そろうまで前の見え方を保つ。使わなくなった鍵を捨てる。入切が切・bundle を替える → 判定を外し、覚えを捨てる。頼むのは `effectiveVolumes` が 400 ms 静かになってから。使えないとき(Review Focus 3)は頼まず、集めの要らない区画だけで判定を作る。
- [ ] **Step 4: 実装する。** `cloud-view.ts` には口と呼び出しだけを足し、印の計算は `cloud-mask-preview.ts` に置く。`viewport.ts` には新しい effect を 1 つ(`controller()` と `cloudJudge()` を読んで `view.setMaskJudge`、`requestRender`)。`be-core.ts` に足した値が `sharp` と `node:` に届かないことを、今ある確かめの試験に足す。入切は `mask-toggle-cloud-preview`。
- [ ] **Step 5: 試験の口**(`MaskProbe.cloudPreview: { on: boolean; busy: boolean; applied: boolean }`)、手での確かめ(切り取りの区画の中の点が消え、切で戻る。べた塗りで色が変わる)、文書、確かめ、コミット。`feat(site-vantage): 点群にマスクのプレビューを出す(統合の手順 4b)`

---

### Task 8: E2E・配布物の確かめ・設計書と計画書のまとめ

**Files:**
- Create: `e2e/mask-preview.spec.ts`、`docs/features/site-vantage/test-functional/mask-preview.yml`
- Modify: `e2e/support/mask.ts`、`e2e/packaged/mask-export.spec.ts`(数が出ることを足す)、`docs/features/site-vantage/requirements/mask.md`・`functional-design/mask.md`(§73.7 の表)・`detailed-design/mask-preview.md`(§73.17)、目次と `INDEX.md`、`docs/integration-plan.md`(§3・§4.11・§6)、`docs/integration-step4-design.md`(状態の行と §10)

**E2E(見本は `makeSampleBundle({ panoLevels: 'doubling' })`)**

| ID | 題 |
|---|---|
| FT-5056 | 区画「マスク」を開くと、置いてある区画の行に「数え中」の後「写る N 枚」が出る。N は、同じ区画で書き出したレポートの `volumes[0].panoramas` と同じ |
| FT-5057 | 編集の属性のモードに当たるパノラマの一覧が出て、行を押すとそのパノラマへ移る。データセットを隠すと、行が移れない姿になる |
| FT-5058 | パノラマの方式を「べた塗り」にした区画が当たる地点に入ると、区画の所の画素が塗りの色になる。プレビューを切にすると元の色に戻り、入れ直すとまた変わる |
| FT-5059 | 重ね表示を入れると、区画の当たる所に色が乗る。切にすると消える |
| FT-5060 | 点群のプレビューを入れると、切り取りの区画の中の点が描かれなくなる。切にすると戻る。点群の方式をべた塗りにすると、中の点がその色になる |
| FT-5061 | 数え上げの途中でヘルパーを止めても(試験の口)、起こし直して数え終わる。続けて 2 回止めると知らせが出て、「もう一度試す」で戻る |
| FT-5062 | bundle を閉じる・アプリを終えると、ヘルパーの子プロセスが残らない |
| FT-5063 | `SITE_VANTAGE_NODE` に無いパスを入れて起こすと、行の数が「—」で、3 つの入切が押せず理由が出る。追加と保存は使える。`mask:` の数え上げ・プレビューの IPC が出ない |
| FT-5064 | 書き出しの間は数え上げが止まり、終わると続きから数える |

- [ ] **Step 1: E2E を書いて流す**(`node scripts/build.ts --production --test-hooks`、`xvfb-run -a npx playwright test e2e/mask-preview.spec.ts e2e/mask.spec.ts e2e/bundle-open.spec.ts`)。画素の確かめは、単色の壁にぼかしを当てても変わらないので、べた塗りの色で見る。点が消えたことは、描いた点の数でなく画素の数で見る。
- [ ] **Step 2: スペースクリアの E2E**(`hide-volume*.spec.ts`)の通過・失敗の組が main(`15dfb9c1`)と同じことを確かめる(4a の Task 8 と同じやり方。落ちる 9 件は落ちる行と値まで比べる)。
- [ ] **Step 3: 配布物。** `npm run package:linux`(.deb の段で止まるのは既知)の後、`SITE_VANTAGE_PACKAGED_APP` で `e2e/packaged/mask-export.spec.ts` を、展開済みのフォルダと AppImage で流す。足す確かめ: 区画を保存した後に行に数が出る(ヘルパーが同梱の Node で動く。子のコマンド行が `resources/bundle-tools/node/node … mask-service …` で始まる)。
- [ ] **Step 4: 設計書。** 要件(REQ・AC)、機能設計 §73.7 の表、`test-functional/mask-preview.yml`、詳細設計 §73.12〜§73.17 の読み直し(コードと合っていること)、目次、`INDEX.md` の作り直し。
- [ ] **Step 5: 計画書。** `integration-plan.md` の §3(手順 4 の行)・§4.11(4b の記録)・§6(次は 4c。4b から残したもの)、`integration-step4-design.md` の状態の行と §10(先読みの棚を作り直さない、出し直しのきっかけ、起こし直しの数え方、副の画面、ほか実装で変わった点)。
- [ ] **Step 6: 確かめを通してコミットする。** `test(site-vantage): マスクのプレビューと数え上げの E2E を足し、設計書と計画書をまとめる(統合の手順 4b)`

## 設計との対応

| 設計 §5.7 | タスク |
|---|---|
| マスクのヘルパー(起こす・止める・起こし直す・あきらめる) | 1・2 |
| 写るパノラマの数え上げ(行、属性の一覧、区画を開いている間だけ、台帳) | 2・3 |
| パノラマのぼかしのプレビュー(正距円筒 → キューブ、入切、出し直し) | 4・5 |
| 当たる範囲の重ね表示(入切、セッションの間の粗い追従) | 6 |
| 点群のプレビュー(判定、集めの要る色、点の印、入切) | 7 |
| 確かめ(§6 の 4b の行) | 各タスクの単体試験、8 |
