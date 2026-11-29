# 統合の手順 4 の段 4a の実装の計画: マスクの区画の編集と書き出し

> **エージェントで進めるとき:** superpowers:subagent-driven-development(推奨)か superpowers:executing-plans を使い、タスクごとに進める。手順はチェックボックス(`- [ ]`)で追う。

**目標:** SiteVantage で bundle を開いているとき、右のツールバーの区画「マスク」で 3D の区画を置く・整える・消すことができ、マスクを当てた bundle を書き出せる。配布物(Windows・Linux)でも書き出しが動く。

**作り:** 編集のセッションはスペースクリアのサービスに 1 つだけ持たせ、マスクは「客」として借りる(操作パネル・浮かせる窓・ハンドル・地図をそのまま使う)。プロジェクトのファイル(bundle の隣の `.mask.json`)は、手順 3 の読み取りプロセスに口を足して core で読み書きする。書き出しは、main が同梱の Node で CLI の `export` を子プロセスとして起こす。

**使うもの:** TypeScript 6、Electron 44、Angular 22、three 0.187、vitest 5、Playwright。core(`packages/core`)の `geometry` の入口・`project/mask-project.ts`・`pipeline/output-guard.ts`。CLI(`packages/cli`)の `export`。Node 22.23.4(配布物に同梱)。

**設計:** [integration-step4-design.md](integration-step4-design.md)(2026-11-29 に了承)。この計画は設計の 4a を前提にしている。作る人は両方を読む。

## 全体の決まり

- `packages/app` は独立した導入のまま。core は相対パスで読む(`@bundle-editor/core` を `packages/app` の依存に足さない)。
- `sharp` を Electron のプロセス(main・レンダラ・読み取りプロセス)の束に入れない。core から値で読むのは、`shared/be-core.ts`(幾何の入口)、`main/bundle/reader/be-read.ts`(読むだけの入口)、新しい `main/bundle/reader/be-project.ts`(プロジェクトの読み書き)の 3 つだけ。
- IVION のサイトを開く動きを変えない。`capabilities.mask` が偽のとき、マスクの IPC を 1 つも出さない。
- スペースクリアの動き・見た目・保存の形・試験の ID を変えない。スペースクリアの試験のうち、動きを確かめるものは直さずに通す。ソースの文面を確かめるもの(`test/renderer/app/hide-volume-sources.test.ts` ほか)は、形を変えた所だけ書き直してよい。書き直した試験の ID は、タスクの報告に全部挙げる。
- スペースクリアのファイルの名前と、設計書の節番号(§62)を変えない。
- レンダラからファイルのパスを受け取らない。bundle・プロジェクトのファイル・書き出しの出力先のパスは main だけが持ち、レンダラへは表示の文字列だけを渡す。
- プロジェクトのファイルは core の形(版 3)のまま。触っていない区画・2D のマスク・書き出しの設定・知らない項目を、保存で変えない。
- 子プロセスは `shell: false`、引数は配列。子が応えない・落ちる・止まらないときに、画面を止めない。
- 持ち込まない操作(設計 §2.2)を足さない: 取り消し・やり直し、行ごとの削除、数値の欄、「別名で保存」。
- コードのコメントと設計書は日本語。コメントは設計書の節番号を指す。SiteVantage の新しい節は**詳細設計 §73**(`docs/features/site-vantage/detailed-design/mask.md`。新規)。スペースクリアに足す所は、§62 の今の文書の末尾に小節を足す(空いている番号を使う)。
- 単体試験の番号は **UT-9357 から**、E2E は **FT-5044 から**、順に使う。core に試験を足すときは **UT-2082 から**。足した試験は `docs/features/site-vantage/test-unit/mask.yml`(新規)に、タスクごとに載せる。
- 文言の鍵は `mask.` で始める(日本語 `ja.json` と英語 `en.json` の両方)。
- タスクごとに、型検査・単体試験・ビルドを通してからコミットする。コミットのメッセージは日本語で、`feat(site-vantage): …` のように種類と対象を頭に付ける。
- 作業ツリーは別のセッションと共有している。`git add -A`・`git stash`・`git clean` を使わず、自分が変えたファイルを名指しで add する。`packages/app/inference/` と `docs/idea-*.md` に触らない。E2E などの重い処理は、流す前に controller に知らせる(controller が別のセッションへ連絡する)。

確かめのコマンド(どのタスクでも同じ):

```bash
# SiteVantage
cd /workspace/packages/app && npm run typecheck && npx vitest run && npm run build
# 直下(core・cli・bundle-editor のアプリ)。core か cli に触ったタスクだけ
cd /workspace && npm run typecheck && npm test && npm run build
```

既に揺らぐと分かっている試験(この計画では直さない。落ちたら流し直す): `test/main/ivion-client.test.ts` の UT-18 b、`test/main/plates/plate-csv.test.ts` の「書き込み・rename・open の失敗」、`pin-job.test.ts` の UT-477。

## 見落としやすい点(レビューで見る所)

設計が求めるが、ふつうに作ると試験が素通りしやすいもの。それぞれ、持ち主のタスクに試験を入れてある。

1. **bundle のフォルダに書けない**(読むだけの共有フォルダ、など): 保存は失敗し、セッションは閉じず、区画に知らせが出る。編集した形は消えない(タスク 2・3)。
2. **bundle-editor で作った垂直・自由の区画を開き、名前だけ変えて保存した**: 形の項目(`orientation`・`plane`・`shape`・`zBottom`・`zTop`)が 1 つも変わらない。ほかの区画と 2D のマスクも変わらない(タスク 2・3)。
3. **書き出しの途中で、アプリを終えた・bundle を閉じた・入口を切り替えた**: 子プロセスが止まり、書きかけのファイルと作業フォルダが残らない(タスク 5)。
4. **Node が見つからない・古い・CLI がビルドされていない**: 「書き出し…」が押せず、理由が出る。区画の編集と保存は使える(タスク 5・6)。
5. **bundle の隣に、別の bundle の `.mask.json` がある**: 読まず、書き換えず、知らせを出す。「新しく始める」と確認の後にだけ置き換える(タスク 2・4)。

## ファイルの構成

```
packages/app/src/
  shared/
    mask-volume.ts            区画の形の換算(core の Volume ⇔ SiteVantage の姿勢と形)。純粋
    mask-api.ts               IPC の型(プロジェクトの状態、書き出しの出来事、道具の状態)
    be-core.ts                (変更)core の幾何の入口から、区画の型と関数を足して出す
    bridge-api.ts             (変更)SiteCapabilities.mask、CHANNELS、SiteVantageBridge
    right-sections.ts         (変更)'mask'
  main/
    bundle/reader-protocol.ts (変更)projectLoad・projectSave・projectReset・checkOutput
    bundle/reader-client.ts   (変更)上の 4 つの口
    bundle/reader/be-project.ts   core のプロジェクトの読み書きを読む口
    bundle/reader/project-ops.ts  プロジェクトの 4 つの状態・保存・置き換え(bundle-editor の reader/project-ops.ts を移す)
    bundle/reader/bundle-reader.ts (変更)4 つの口を捌く
    mask/mask-backend.ts      マスクの IPC の中身(読み書き、書き出しの起動・中止・結果)
    mask/mask-tools.ts        Node と CLI の見つけ方(bundle-editor の main/node-locator.ts を移す)
    mask/export-host.ts       書き出しの子プロセス(bundle-editor の main/export-host.ts を移す)
    mask/export-cleanup.ts    書きかけの後片付け(同 export-cleanup.ts)
    mask/export-lines.ts      進み具合の行の読み(同 shared/export-lines.ts)
    mask/progress-throttle.ts 間引き(同 progress-throttle.ts)
    ipc.ts・main.ts           (変更)配線
  renderer/
    services/hide-volume.service.ts  (変更)客のセッション
    services/mask.service.ts         マスクの一覧・客としての編集・書き出しの状態
    view/hide-volume.ts・hide-volume-layer.ts  (変更)輪郭の層を色と名前を変えてもう 1 つ出せるようにする
    app/hide-volume-ops-panel.ts・hide-volume-floating.ts・hide-volume-panel.ts  (変更)客の文言と属性の差し込み
    app/mask-panel.ts         区画「マスク」(一覧・コマンド・埋め込みの操作パネル・書き出しの行)
    app/mask-attributes.ts    属性編集のモードに足す処理の欄
    app/mask-ui.ts            行の要約・書き出しの文言の小さな関数。純粋
    app/viewport.ts・right-panel.ts・right-toolbar-layout.ts・model3d/view-menu.ts・app.config.ts (変更)
packages/app/scripts/
  build.ts                    (変更)CLI をビルドする
  package/fetch-node.ts       Node の取得と確かめ
  package/bundle-tools.ts     bundle-tools の組み立てと確かめ
  package/stage.ts・verify.ts・builder-config.ts・linux-config.ts (変更)
packages/app/e2e/
  mask.spec.ts、support/mask.ts、fake-ivion/sample-bundle.ts(変更: 書き出しが通る見本)
```

---

### Task 1: 編集のセッションを客に貸せるようにする(設計 §5.6。スペースクリアの動きは変えない)

**ファイル:**
- 変更: `src/renderer/services/hide-volume.service.ts`、`src/renderer/view/hide-volume.ts`、`src/renderer/view/hide-volume-layer.ts`、`src/renderer/app/hide-volume-ops-panel.ts`、`src/renderer/app/hide-volume-floating.ts`、`src/renderer/app/hide-volume-panel.ts`、`src/renderer/app/viewport.ts`
- 試験: `test/renderer/services/hide-volume-guest.test.ts`(新規)、`test/renderer/view/hide-volume-layer-options.test.ts`(新規)、今の操作パネル・区画の部品の試験のファイルに足す
- 設計書: 詳細設計 §62 の末尾に小節「客のセッション」、`test-unit/mask.yml`(新規)

**口(作るもの):**

```ts
// services/hide-volume.service.ts
export type HideGuestText = 'titleCreate' | 'titleEdit' | 'guideBeforePlace' | 'pointsInsideOnly' | 'pointsHighlight';
/** HideGuestText → スペースクリアの鍵。 */
export const HIDE_TEXT_KEYS: Readonly<Record<HideGuestText, string>> = {
  titleCreate: 'hideVolume.editor.titleCreate',
  titleEdit: 'hideVolume.editor.titleEdit',
  guideBeforePlace: 'hideVolume.editor.guide.beforePlace',
  pointsInsideOnly: 'hideVolume.editor.pointDisplay.insideOnly',
  pointsHighlight: 'hideVolume.editor.pointDisplay.highlight',
};
export interface HideGuest {
  /** 機能の名前('mask')。 */
  readonly key: string;
  /** 操作パネルを埋め込む右の区画。 */
  readonly section: RightSectionId;
  /** 機能ごとに替える文言の鍵(無いものはスペースクリアの鍵)。 */
  readonly textKeys: Partial<Record<HideGuestText, string>>;
  /** 属性編集のモードで、名前の欄の下に出す部品(無ければ null)。 */
  readonly attributes: Type<unknown> | null;
  /** [保存]。真を返したらセッションを終える。偽なら終えない(知らせは客が出す)。 */
  save(session: HideSession): Promise<boolean>;
  /** セッションが終わった(保存・キャンセル・サイトの切り替え)。 */
  ended?(): void;
}
class HideVolumeService {
  /** 客のセッションの持ち主(スペースクリアのセッションと、セッションが無いときは null)。 */
  readonly guest: Signal<HideGuest | null>;
  /** 客のセッションを始める。canStart() が偽なら何もせず偽。真なら beforeStart() を呼んで session と guest を入れる。 */
  startGuest(guest: HideGuest, session: HideSession): boolean;
  /** 今のセッションの文言の鍵(客の鍵があればそれ、無ければ HIDE_TEXT_KEYS)。 */
  textKey(name: HideGuestText): string;
  /** その形を見る視点へ移す(今の #viewShape を公開の口にする。客が行のダブルクリックで使う)。 */
  viewShape(shape: HideShape): void;
}

// view/hide-volume.ts
/** 輪郭の層が描く立体(HideVolume はこの形を含む)。 */
export type HideOutlineVolume = HidePose & { readonly id: string; readonly vertices: readonly Vec2[]; readonly bottom: number; readonly top: number };
export interface HideVolumeLayerState { readonly volumes: readonly HideOutlineVolume[]; /* ほかは今のまま */ }
/** viewport の輪郭の effect が使う: セッションの形(置く前・セッション無し・客のセッションは null)。 */
export function hideOutlineSession(session: HideSession | null, guest: boolean): HideOutlineSession | null;

// view/hide-volume-layer.ts
export interface HideVolumeLayerOptions { readonly groupName?: string; readonly fillGroupName?: string; readonly color?: number }
export class HideVolumeLayer { constructor(scene?: Scene, options?: HideVolumeLayerOptions) }
```

決めたこと:
- セッション(`session`)は今までどおり `HideVolumeService` が 1 つだけ持つ。客のセッションの間も `editing()`・`placing()`・`session()` は真の値を返すので、操作パネル・浮かせる窓・ハンドル・地図・点の強調・排他(§62.4.9)は、書き換えずにそのまま働く。
- `save()`: 客がいるときは、`saveBlock` が null なら `guest.save(session)` を呼ぶ。待つ間の 2 度目の `save()` は何もしない。真が返り、`session()` が呼んだときと同じ物なら、`session` と `guest` を null にして `ended` を呼ぶ。客のセッションでは `volumes`・設定・`created` に触らない。
- `cancel()` と `follow()`(サイトの切り替え)は、客がいれば `guest` を null にして `ended` を呼ぶ。
- `shapes`(描かない立体)・`removeMany`・`viewVolume` などスペースクリアの一覧の口は変えない。
- 操作パネルと浮かせる窓: 題・置く前の案内・点の見せ方の 2 つのチェックの文言を `hide.textKey(...)` で引く。属性編集のモードの名前の欄の下に、`hide.guest()?.attributes` があれば `NgComponentOutlet` で出す。ほかは変えない。
- スペースクリアの区画(`hide-volume-panel.ts`): 埋め込みの操作パネルは `hide.guest() === null` のときだけ出す。
- viewport: スペースクリアの輪郭の層へ渡す `session` を `hideOutlineSession(session, guest !== null)` にする(客の形は、タスク 4 でマスクの層が描く)。試験の口(`#probeHideVolume`)の `shown` の区画の名前は `guest?.section ?? 'hideVolume'`。
- 輪郭の層の `color` を渡すと、立体の線・ホバーの線・塗りの縞・高さのドラッグ中の上面に、その色を使う。プレビュー(セッションの形)の線の色と太さの決まりは今のまま。渡さなければ今と同じ。

- [ ] **手順 1: 落ちる試験を書く**

```ts
// test/renderer/services/hide-volume-guest.test.ts(今の hide-volume.service の試験の組み立て方に合わせる)
// UT-9357 startGuest: canStart が偽(サイト無し・箱無し・busy・セッション中)なら偽を返し、session・guest・beforeStart の回数が変わらない
// UT-9358 startGuest: 真のとき beforeStart を 1 回呼び、session が渡した物、guest が渡した物、editing() が真、canStart() が偽
// UT-9359 save(客): guest.save を session で 1 回呼び、真なら session と guest が null、ended を 1 回、settings.patch を呼ばず、volumes と created が変わらない
// UT-9360 save(客): guest.save が偽なら session と guest はそのまま、ended を呼ばない
// UT-9361 save(客): 待つ間の 2 度目の save は guest.save を呼ばない。待つ間に cancel されたら、真が返っても何もしない(ended は cancel の 1 回だけ)
// UT-9362 save(客): saveBlock があれば(名前が空)guest.save を呼ばない
// UT-9363 cancel と follow(別のサイト)は guest を null にして ended を 1 回呼ぶ
// UT-9364 textKey: 客がいなければ HIDE_TEXT_KEYS の値。客の textKeys にある名前はその鍵、無い名前は HIDE_TEXT_KEYS の値
// UT-9365 客のセッションの間、shapes() は除去が入っている立体を全部含む(客の targetId で外さない)。viewShape(形) は視点の口の placeViewAt を 1 回呼ぶ
expect(HIDE_TEXT_KEYS.guideBeforePlace).toBe('hideVolume.editor.guide.beforePlace');

// test/renderer/view/hide-volume-layer-options.test.ts
// UT-9366 options 無し: group.name と probe() の色が今の値(HIDE_OUTLINE_GROUP_NAME・HIDE_OUTLINE_COLOR)
// UT-9367 options { groupName: 'sv-mask-outline', fillGroupName: 'sv-mask-fill', color: 0x00a0ff }: 名前が替わり、立体の線の probe の色が 0x00a0ff
// UT-9368 hideOutlineSession: (null, false) → null、置く前 → null、置いた後・客でない → 形、置いた後・客 → null
// UT-9369 hideOutlineItems は { id, origin, orientationDeg, vertices, bottom, top } だけの volumes を受ける(HideVolume の残りの項目を読まない)

// 操作パネル・区画の部品の試験(今のファイルに足す)
// UT-9370 客の attributes があるとき、属性編集のモードにその部品が名前の欄の下に出る。無いとき、属性編集のモードの DOM は今と同じ
// UT-9371 客の textKeys.titleCreate があるとき、浮かせる窓の題がその鍵の文言になる
// UT-9372 客のセッションの間、スペースクリアの区画は埋め込みの操作パネルを出さず、「追加」と行の編集が押せない
```

- [ ] **手順 2: 落ちることを確かめる** — `cd /workspace/packages/app && npx vitest run test/renderer/services/hide-volume-guest.test.ts test/renderer/view/hide-volume-layer-options.test.ts`
- [ ] **手順 3: 上の口を作る。** スペースクリアの動きを確かめる今の試験は直さない。ソースの文面を確かめる試験が落ちたら、変えた行に当たる期待だけを書き直し、ID を控える。
- [ ] **手順 4: 全部の確かめを流す。** 期待: 今の件数 + 足した件数が通る。
- [ ] **手順 5: 設計書を直す**(詳細設計 §62 に「客のセッション」の小節、機能設計 §62.4.9 に「マスクのセッションとの排他」を 1 行、`test-unit/mask.yml` に UT-9357〜)。
- [ ] **手順 6: コミット** — `refactor(site-vantage): スペースクリアの編集のセッションを、ほかの機能に貸せるようにする(統合の手順 4a)`

---

### Task 2: 区画の形の換算と、読み取りプロセスのプロジェクトの口(設計 §5.3)

**ファイル:**
- 新規: `src/shared/mask-volume.ts`、`src/main/bundle/reader/be-project.ts`、`src/main/bundle/reader/project-ops.ts`、`test/shared/mask-volume.test.ts`、`test/main/bundle/project-ops.test.ts`
- 変更: `src/shared/be-core.ts`、`src/main/bundle/reader-protocol.ts`、`src/main/bundle/reader-client.ts`、`src/main/bundle/reader/bundle-reader.ts`、`test/main/bundle/` の読み取りプロセスの試験(`reader-harness.ts` を使う)
- 設計書: 詳細設計 §73.1(形の換算)・§73.2(プロジェクトの口)、§72.3 の通信の型の表に 4 行、`test-unit/mask.yml`

**口(使うもの):** core の `geometry` の入口の `frameOf`・`fromLocal`・`volumeCorners`・`volumeOrientation`・`newVolumeProcesses` と、型 `Volume`・`VolumeShape`・`VolumePanorama`・`VolumePointCloud`・`MaskProjectData`。`be-core.ts` にこれらを足して出す。幾何の入口に無い関数(例: `localPolygon`・`rectPolygon`)が要るなら、core の `geometry.ts` に足し、core の出すものの数の試験(UT-550)を合わせる。`shared/hide-volume.ts` の `hideRectVertices`・`isHideLocalRect`・`hidePolygonCentroid`、`shared/hide-volume-pose.ts`。

**口(作るもの):**

```ts
// shared/mask-volume.ts — three・DOM・Node に触らない
/** 編集の形(HideSessionShape と同じ並び)。 */
export interface MaskShape extends HidePose { readonly kind: 'rect' | 'polygon'; readonly vertices: readonly HideVertex[]; readonly bottom: number; readonly top: number }
/** core の区画 → 編集の形。向きに合う plane が無いなど読めなければ null。 */
export function maskShapeOf(volume: Volume): MaskShape | null;
/** 形の項目(orientation・plane・shape・zBottom・zTop)だけを置き換えた区画。ほかの項目は元の物をそのまま持つ。 */
export function applyMaskShape(volume: Volume, shape: MaskShape): Volume;
/** 2 つの形が同じか(数値は ===)。保存で「形を触っていない」を見分ける。 */
export function sameMaskShape(a: MaskShape, b: MaskShape): boolean;
/** 新しい区画(処理は core の newVolumeProcesses() を既定に、渡した値で上書き)。 */
export function newMaskVolume(id: string, name: string, shape: MaskShape, processes?: { readonly panorama?: VolumePanorama; readonly pointCloud?: VolumePointCloud }): Volume;
/** 編集のセッションを始めるための立体(startEditSession へ渡す。version 2、enabled は偽)。 */
export function maskEditTarget(id: string, name: string, shape: MaskShape): HideVolume;

// main/bundle/reader-protocol.ts
export type ReaderProjectState =
  | { readonly kind: 'none' }
  | { readonly kind: 'ready'; readonly data: unknown; readonly migrated: boolean }   // data は core の MaskProjectData
  | { readonly kind: 'mismatch'; readonly fields: readonly ('fileName' | 'size' | 'serial')[] }
  | { readonly kind: 'invalid'; readonly code: string };                             // core の ErrorCode
export interface ReaderOutputCheck { readonly output: string; readonly report: string; readonly existing: readonly ('bundle' | 'report')[] }
// ToReader に足す
  | { readonly t: 'projectLoad'; readonly id: number }
  | { readonly t: 'projectSave'; readonly id: number; readonly volumes: unknown }
  | { readonly t: 'projectReset'; readonly id: number }
  | { readonly t: 'checkOutput'; readonly id: number; readonly output: string }
// FromReader に足す
  | { readonly t: 'project'; readonly id: number; readonly path: string; readonly state: ReaderProjectState }
  | { readonly t: 'saved'; readonly id: number }
  | { readonly t: 'outputChecked'; readonly id: number; readonly check: ReaderOutputCheck }
// ReaderErrorKind に 'denied' を足す(書けない: EACCES・EPERM・EROFS)

// main/bundle/reader-client.ts
class BundleReaderClient {
  projectLoad(): Promise<{ readonly path: string; readonly state: ReaderProjectState }>;
  projectSave(volumes: unknown): Promise<void>;
  projectReset(): Promise<void>;
  checkOutput(output: string): Promise<ReaderOutputCheck>;
}
```

決めたこと(形の換算):

| core の向き | 姿勢(`orientationDeg`) | 形 |
|---|---|---|
| 水平 | `[0, 0, z]`。矩形は z = `rotationDeg`、多角形は z = 0 | 基準の点は (中心か面積の重心, `zBottom`)。`bottom` = 0、`top` = `zTop − zBottom` |
| 垂直 | `[90, 0, headingDeg]` | 局所の x = u、y = v − 基準の点の z、押し出し(`bottom`・`top`)= `zBottom`・`zTop`。基準の点は (`plane.origin`, 形の v の最小) |
| 自由 | `canonicalHideOrientation`(列が `u`・`w × u`・`w` の行列) | 局所の x = u、y = v。基準の点は `plane.origin` |

- 書くときの見分け: 姿勢の X・Y の角がどちらも 0 なら水平。X の角が 90 で Y の角が 0 なら垂直(`headingDeg` = Z の角)。ほかは自由(`u` と `w` は姿勢の行列の 1 列目と 3 列目)。角は `canonicalHideOrientation` の値(1e-4° に丸めてある)を `===` で比べる。
- 水平の矩形(`kind: 'rect'`)は `type: 'rect'`(`center`・`width`・`depth`・`rotationDeg`)で書き、多角形は `type: 'polygon'` で書く。垂直・自由も、矩形は `rect`(局所の中心と大きさ、`rotationDeg` は 0)で書く。
- 読んだ形の `orientationDeg` は `canonicalHideOrientation`、`origin` は `roundHideOrigin` を通す(スペースクリアのセッションの決まりに合わせる)。

決めたこと(プロジェクトの口):
- プロジェクトのファイルのパスは core の `defaultProjectPath(bundle のパス)`。bundle の同一性は、ファイル名(`basename`)・開いたときの大きさ・`summary.serial`。
- `projectLoad`: ファイルが無ければ `none`。読めて 3 つが合えば `ready`(版 1・2 を読み替えたら `migrated` が真)。どれかが合わなければ `mismatch`。読めない・形が違えば `invalid`(core の誤りの符号)。`path` は表示のためのパス。
- 読み取りプロセスは、最後に読んだ・書いた `MaskProjectData` を「土台」として持つ。`projectSave` は、土台(`none` なら `MaskProject.createEmpty(同一性).data`)の `volumes` だけを渡された値に替え、`MaskProject.fromValue` で検査してから `save(path, { inputPath: bundle のパス })` で書く。2D のマスク・書き出しの設定・知らない項目は土台のまま。
- 状態が `mismatch`・`invalid` のときの `projectSave` は書かずに `failed`(`kind: 'invalid'`、`code: 'PROJECT_NOT_LOADED'`)。`projectReset` は、状態によらず空のプロジェクトで置き換えて書く。
- まだ `projectLoad` をしていないときの `projectSave` は、先に同じ読みをしてから上の決まりに従う。
- `checkOutput` は core の `checkExportOutput({ input: bundle, project: プロジェクトのパス, output })`。入力と同じ・プロジェクトと同じ・フォルダが無い、は `failed`(`kind: 'invalid'`、`code` は core の符号)。
- `be-project.ts` は `packages/core/src/project/mask-project.ts` と `pipeline/output-guard.ts` を相対パスで読む。`sharp` を辿らないことを試験で縛る(`be-read.ts` の UT-9280 と同じやり方)。

- [ ] **手順 1: 落ちる試験を書く**

```ts
// test/shared/mask-volume.test.ts — 見本は 4 つ: 水平の矩形(rotationDeg 30)、水平の多角形(5 頂点)、垂直(headingDeg 40、矩形)、自由(u・w が斜め、多角形)。
// どれも core の validateProject を通る値にし、知らない項目(volume.x-note、shape.x-tag、panorama.x-keep)を持たせる。
const corners = (v: Volume) => volumeCorners(v);                        // core の正解
const shapeCorners = (s: MaskShape) => s.vertices.flatMap(([x, y]) => [hideLocalToSite(s, [x, y, s.bottom]), hideLocalToSite(s, [x, y, s.top])]);
// UT-9373 maskShapeOf: 4 つの見本で、shapeCorners(maskShapeOf(v)) が corners(v) と同じ並びで 1e-6 m 以内
// UT-9374 maskShapeOf: 矩形の見本は kind 'rect' で isHideLocalRect(vertices) が真。多角形は kind 'polygon'
// UT-9375 maskShapeOf: 姿勢は、水平 [0, 0, z]、垂直 [90, 0, 40]、自由は canonicalHideOrientation を通した値
// UT-9376 applyMaskShape(v, maskShapeOf(v)): 向きが元と同じ(水平は orientation と plane を持たないか 'horizontal'、垂直は headingDeg が 1e-4 以内、自由は u·w の絶対値 < 1e-9 で長さ 1)。corners が 1e-5 m 以内
// UT-9377 applyMaskShape: id・name・panorama・pointCloud と知らない項目(volume.x-note・panorama.x-keep)が元の物と toBe で同じ
// UT-9378 applyMaskShape: 姿勢 [0,0,z] → 水平、[90,0,h] → 垂直で headingDeg === h、[10,20,30] → 自由
// UT-9379 applyMaskShape: 矩形を多角形にした形(kind 'polygon')は type 'polygon' で書く。水平の矩形は width・depth が元と 1e-9 以内
// UT-9380 sameMaskShape: maskShapeOf(v) どうしは真。頂点を 1e-9 動かすと偽
// UT-9381 newMaskVolume: 処理を省くと core の newVolumeProcesses() と同じ(パノラマ gaussian 1.0°、点群 cut 5 cm)。validateProject を通る
// UT-9382 maskEditTarget の値で startEditSession → toSavedVolume を通した形が、元の MaskShape と sameMaskShape で真
// UT-9383 垂直の plane が無い区画は maskShapeOf が null(投げない)

// test/main/bundle/project-ops.test.ts(一時フォルダに bundle の代わりのファイルと .mask.json を置く)
// UT-9384 ファイル無し → none。path は <名前>.mask.json
// UT-9385 3 つが合う版 3 → ready、migrated 偽。版 2 → ready、migrated 真
// UT-9386 serial 違い・大きさ違い・ファイル名違い → mismatch で、fields がその項目
// UT-9387 JSON でない・版 99 → invalid(code は core の符号)。投げない
// UT-9388 projectSave(none から): ファイルができ、source が同一性の 3 つ、volumes が渡した値、validateProject を通る
// UT-9389 projectSave(ready から): masks2d・export・知らない項目(トップ・volume の中)が元のまま。volumes だけ替わる
// UT-9390 projectSave: 検査を通らない volumes(頂点 2 つ)は failed invalid で、ファイルは元のまま
// UT-9391 projectSave: mismatch・invalid の状態では書かずに failed(code 'PROJECT_NOT_LOADED')。ファイルは元のまま
// UT-9392 projectSave: 書けないフォルダ(chmod 0o555。root で流すときは飛ばす)は failed denied。書きかけ(.tmp)が残らない
// UT-9393 projectReset: mismatch のファイルを、volumes・masks2d が空で source が同一性のプロジェクトで置き換える
// UT-9394 checkOutput: 出力もレポートも無ければ existing が空。両方在れば ['bundle','report']。入力と同じパスは failed invalid
// UT-9395 be-project.ts から値の import で辿れるモジュールは sharp を import しない
// 読み取りプロセスの試験(reader-harness): UT-9396 open の前の projectLoad は failed。open の後の 4 つの口が上の結果を返し、close の後は failed
```

- [ ] **手順 2: 落ちることを確かめる** — `npx vitest run test/shared/mask-volume.test.ts test/main/bundle/project-ops.test.ts`
- [ ] **手順 3: `mask-volume.ts` を作る。** `be-core.ts` に要る型と関数を足す。
- [ ] **手順 4: `be-project.ts`・`project-ops.ts` を作り、通信の型・`BundleReader`・`BundleReaderClient` に 4 つの口を足す。** bundle-editor の `reader/project-ops.ts` と `test/reader/project-ops.test.ts` を元にする(core の入口は `be-project.ts` に替える)。
- [ ] **手順 5: 全部の確かめを流す。** `npm run build` で `dist/main/bundle-reader.mjs` に zod が束ねられ、`sharp` の文字列が入らないことを `grep -c "sharp" dist/main/bundle-reader.mjs` で見る(0 か、core の誤りの文言だけ)。
- [ ] **手順 6: 設計書を直す**(§73.1・§73.2、§72.3 の表、`test-unit/mask.yml`)。
- [ ] **手順 7: コミット** — `feat(site-vantage): マスクの区画の形の換算と、読み取りプロセスのプロジェクトの読み書きを足す(統合の手順 4a)`

---

### Task 3: 機能の口・IPC・`MaskService`(設計 §5.2・§5.3)

**ファイル:**
- 新規: `src/shared/mask-api.ts`、`src/main/mask/mask-backend.ts`、`src/renderer/services/mask.service.ts`、`test/main/mask/mask-backend.test.ts`、`test/renderer/services/mask.service.test.ts`
- 変更: `src/shared/bridge-api.ts`、`src/preload/preload.ts`、`src/main/ipc.ts`、`src/main/main.ts`、`src/main/bundle/bundle-session.ts`(機能の口)、`src/renderer/services/bundle-entry.ts`(`siteCapabilities`)、`src/renderer/app.config.ts`
- 設計書: 詳細設計 §73.3(IPC)・§73.4(`MaskService`)、§72 の機能の口の表、`test-unit/mask.yml`

**口(使うもの):** タスク 1 の `HideGuest`・`startGuest`、タスク 2 の `mask-volume.ts` と `BundleReaderClient` の 4 つの口。`startCreateSession(name, at, normal)`・`startEditSession(volume)`(`view/hide-volume-session.ts`)。

**口(作るもの):**

```ts
// shared/bridge-api.ts
export interface SiteCapabilities { /* 今の 8 つ */ readonly mask: boolean }   // IVION は偽、bundle は真
CHANNELS: maskLoad: 'mask:load', maskSave: 'mask:save', maskReset: 'mask:reset'
interface SiteVantageBridge {
  maskLoad(handle: number): Promise<Result<MaskProjectView>>;
  maskSave(handle: number, volumes: readonly Volume[]): Promise<Result<null>>;
  maskReset(handle: number): Promise<Result<null>>;
}

// shared/mask-api.ts
export type MaskProjectView =
  | { readonly kind: 'none'; readonly path: string }
  | { readonly kind: 'ready'; readonly path: string; readonly volumes: readonly Volume[]; readonly masks2dCount: number; readonly migrated: boolean }
  | { readonly kind: 'mismatch'; readonly path: string; readonly fields: readonly ('fileName' | 'size' | 'serial')[] }
  | { readonly kind: 'invalid'; readonly path: string; readonly code: string };
/** 区画の数の上限(IPC の引数の守り)。 */
export const MASK_MAX_VOLUMES = 10_000;

// main/mask/mask-backend.ts
export interface MaskBundle { readonly handle: number; readonly path: string; readonly reader: Pick<BundleReaderClient, 'projectLoad' | 'projectSave' | 'projectReset' | 'checkOutput'> }
export interface MaskBackendDeps { current(): MaskBundle | null }   // タスク 5 で書き出しの依存を足す
export class MaskBackend {
  constructor(deps: MaskBackendDeps);
  load(handle: number): Promise<MaskProjectView>;
  save(handle: number, volumes: unknown): Promise<null>;
  reset(handle: number): Promise<null>;
}

// renderer/services/mask.service.ts
export type MaskStatus = 'off' | 'loading' | 'none' | 'ready' | 'mismatch' | 'invalid' | 'error';
export interface MaskRow { readonly id: string; readonly name: string; readonly shape: MaskShape | null; readonly panorama: VolumePanoramaMethod; readonly pointCloud: CloudProcess }
export type MaskNotice = { readonly kind: 'migrated' } | { readonly kind: 'saveFailed'; readonly reason: 'denied' | 'other' } | { readonly kind: 'unreadable'; readonly count: number };
export interface MaskServiceDeps {
  readonly bridge: Pick<SiteVantageBridge, 'maskLoad' | 'maskSave' | 'maskReset'>;
  readonly hide: Pick<HideVolumeService, 'canStart' | 'startGuest' | 'guest' | 'session' | 'viewShape'>;
  nameFor(n: number): string;
  confirmRemoveMany(count: number): Promise<boolean>;
  confirmReset(): Promise<boolean>;
  newId?(): string;
}
export class MaskService {
  readonly status: Signal<MaskStatus>;
  readonly path: Signal<string | null>;
  readonly volumes: Signal<readonly Volume[]>;
  readonly rows: Signal<readonly MaskRow[]>;
  readonly masks2dCount: Signal<number>;
  readonly mismatch: Signal<readonly string[]>;        // 合わなかった項目
  readonly invalidCode: Signal<string | null>;
  readonly notice: Signal<MaskNotice | null>;
  readonly outlined: Signal<ReadonlySet<string>>;
  readonly hoverId: Signal<string | null>;
  /** 編集中の区画の処理の欄(客のセッションの間だけ)。 */
  readonly draft: Signal<{ readonly panorama: VolumePanorama; readonly pointCloud: VolumePointCloud } | null>;
  /** 編集中か(客が自分)。 */
  readonly editing: Signal<boolean>;
  /** 追加・編集・削除を始められるか(status が none か ready、hide.canStart() が真、locked が偽)。 */
  readonly canEdit: Signal<boolean>;
  /** 書き出しの間の錠(タスク 6 が使う)。 */
  readonly locked: WritableSignal<boolean>;
  follow(site: { readonly handle: number; readonly mask: boolean } | null): void;
  startCreate(at: Vec3 | null, normal?: Vec3 | null): void;
  startEdit(id: string): void;
  setPanorama(patch: Partial<VolumePanorama>): void;
  setPointCloud(patch: Partial<VolumePointCloud>): void;
  removeMany(ids: readonly string[]): Promise<boolean>;
  reset(): Promise<void>;
  setOutlined(id: string, on: boolean): void;
  setOutlinedMany(ids: readonly string[], on: boolean): void;
  setHover(id: string | null): void;
  viewVolume(id: string): void;
}
```

決めたこと:
- `Backend`(`ipc.ts`)は、bundle を開いたときのパスを `#bundle` の隣に持ち、閉じるときに消す。`MaskBackend` へは `current()` で `{ handle, path, reader }` を渡す。`handle` が今の bundle のものでなければ、IPC は `badArgument`。IVION のサイトでは `unsupported`。
- `save` の引数の守り: 配列で、件数が `MASK_MAX_VOLUMES` 以下。中身の検査は読み取りプロセス(core)が行う。
- 誤りの返し方は、手順 3 の bundle の IPC と同じ道(`IvionError` の種類)。読み取りプロセスの `denied` は、レンダラで `saveFailed` の `reason: 'denied'` になる。
- `MaskService.follow`: `mask` が偽か null なら `status` を `off` にして IPC を出さない。真なら `loading` にして `maskLoad` を呼ぶ。応えが届く前に別の `follow` が走っていたら捨てる(世代で見る)。`maskLoad` が失敗したら `error`。
- `rows` の `shape` は `maskShapeOf(volume)`。null(読めない形)の行は一覧に出し、編集は押せない。件数を `notice` の `unreadable` で知らせる。
- `startCreate`: `canEdit()` が真なら、`hide.startGuest(客, startCreateSession(次の名前, at, normal))`。次の名前は、`nameFor(n)` で今の名前に無い最小の n(スペースクリアの `nextHideName` と同じ決まり)。`draft` は core の `newVolumeProcesses()`。
- `startEdit(id)`: `shape` が null でなければ、`hide.startGuest(客, startEditSession(maskEditTarget(id, name, shape)))`。`draft` はその区画の `panorama`・`pointCloud`(省いた強さと色は core の `resolveVolumePanorama`・`resolveVolumePointCloud` で埋める)。
- 客の `save(session)`: 追加は `newMaskVolume(newId(), name, shape, draft)` を末尾に足す。編集は、名前と `draft` を当て、セッションの形が始めたときの形と `sameMaskShape` で同じなら形の項目に触らず、違えば `applyMaskShape`。処理の項目は、`draft` が始めたときと変わった項目だけを置き換える(省いてあった強さと色を、触っていないのに書き足さない)。`maskSave` が成功したら `volumes` を替えて真を返す。失敗したら `notice` に `saveFailed` を入れて偽を返す(`volumes` は変えない)。
- 客の `ended`: `draft` を null にする。
- 客の定数: `key: 'mask'`、`section: 'mask'`、`textKeys` は 5 つとも `mask.editor.*`、`attributes` はタスク 4 が入れる(このタスクでは null を渡せる形にしておく)。
- `viewVolume(id)`: その行の `shape`(編集中の区画ならセッションの形)で `hide.viewShape` を呼ぶ。`shape` が null なら何もしない。
- `removeMany`: 編集中の区画は外し、`confirmRemoveMany` が真なら、残りを消した一覧を `maskSave` する。
- `reset`: `confirmReset` が真なら `maskReset` を呼び、`follow` と同じ読み直しをする。

- [ ] **手順 1: 落ちる試験を書く**

```ts
// test/main/mask/mask-backend.test.ts(reader は作り物)
// UT-9397 load: reader の none・ready・mismatch・invalid を MaskProjectView へ写す。ready は volumes と masks2d の件数、path
// UT-9398 load・save・reset: current() が null(IVION)は unsupported、handle 違いは badArgument。reader を呼ばない
// UT-9399 save: 配列でない・件数が MASK_MAX_VOLUMES + 1 は badArgument。reader を呼ばない
// UT-9400 save: reader の failed denied はその種類のまま返る。reader が落ちていても(failed internal)投げ返すだけで待ち続けない
// test/main の ipc の試験に足す: UT-9401 bundle を開いた後 maskLoad が通り、閉じた後・IVION のサイトでは unsupported。SiteOpened.capabilities.mask が bundle で真、IVION で偽

// test/renderer/services/mask.service.test.ts(bridge と hide は作り物。hide は本物の HideVolumeService を使ってもよい)
// UT-9402 follow(mask 偽)・follow(null): status 'off'、bridge を 1 度も呼ばない
// UT-9403 follow(mask 真): loading → none / ready(rows が volumes の順)/ mismatch(mismatch() に項目)/ invalid / error。migrated なら notice が migrated
// UT-9404 follow を続けて 2 回: 先の応えを捨てる(後のサイトの値だけが入る)
// UT-9405 canEdit: none・ready で真。loading・mismatch・invalid・error・off、hide.canStart() 偽、locked 真で偽
// UT-9406 startCreate: hide.startGuest を、名前「マスク 1」(nameFor)・客の key 'mask' で呼ぶ。「マスク 1」が在れば「マスク 2」。draft が newVolumeProcesses()
// UT-9407 追加の保存: maskSave に、元の volumes + 新しい 1 件(id は newId、形は applyMaskShape 相当)。成功で volumes が増え、真
// UT-9408 編集で名前だけ変えて保存: maskSave へ渡る区画の orientation・plane・shape・zBottom・zTop が元の物と toBe で同じ。ほかの区画も toBe で同じ(垂直と自由の見本で)
// UT-9409 編集で形を動かして保存: 形の項目が替わり、id・知らない項目・触っていない処理の項目はそのまま
// UT-9410 編集で強さを省いてある区画の方式だけを変えて保存: strengthDeg・fillColor が書き足されない
// UT-9411 保存の失敗(denied): 偽を返し、notice が saveFailed/denied、volumes は元のまま
// UT-9412 読めない形の行: shape が null、startEdit は何もしない、notice が unreadable/1
// UT-9413 removeMany: 確認が偽なら何もしない。真なら残りを maskSave。編集中の区画は消さない
// UT-9414 reset: 確認が真なら maskReset の後に読み直す。偽なら呼ばない
```

- [ ] **手順 2: 落ちることを確かめる。**
- [ ] **手順 3: `SiteCapabilities.mask`、`mask-api.ts`、CHANNELS・preload・ipc の配線、`MaskBackend` を作る。** `SiteCapabilities` を作っている所(`IVION_CAPABILITIES`・`BUNDLE_CAPABILITIES`、`bundle-entry.ts` の `siteCapabilities`、試験の見本)を全部合わせる。
- [ ] **手順 4: `MaskService` を作り、`app.config.ts` で組み立てる。** サイトが変わったら `follow` を呼ぶ(`HideVolumeService.follow` を呼んでいる所の隣)。`confirmRemoveMany`・`confirmReset` は `ConfirmRequests` で出す(文言の鍵は `mask.dialog.*`)。`HideVolumeService` の `busy` はそのまま(マスクは同じセッションを使うので足さない)。
- [ ] **手順 5: 全部の確かめを流す。**
- [ ] **手順 6: 設計書を直す**(§73.3・§73.4、`test-unit/mask.yml`)。
- [ ] **手順 7: コミット** — `feat(site-vantage): マスクの機能の口・IPC・MaskService を足す(統合の手順 4a)`

---

### Task 4: 区画「マスク」の画面(設計 §5.5 の書き出しを除く)

**ファイル:**
- 新規: `src/renderer/app/mask-panel.ts`、`src/renderer/app/mask-attributes.ts`、`src/renderer/app/mask-ui.ts`、`test/renderer/app/mask-panel.test.ts`、`test/renderer/app/mask-attributes.test.ts`、`test/renderer/app/mask-ui.test.ts`
- 変更: `src/shared/right-sections.ts`、`src/renderer/app/right-toolbar-layout.ts`、`src/renderer/app/right-panel.ts`、`src/renderer/app/model3d/view-menu.ts`、`src/renderer/app/viewport.ts`、`src/renderer/services/mask.service.ts`(客の `attributes`)、`src/renderer/i18n/ja.json`・`en.json`、`src/main/test-hooks.ts`(試験の口が要れば)
- 設計書: 詳細設計 §73.5(区画と属性の欄)・§73.6(輪郭とメニュー)、`test-unit/mask.yml`

**口(使うもの):** タスク 3 の `MaskService`。タスク 1 の `HideVolumeLayer` の `options` と、埋め込みの操作パネル `<sv-hide-volume-ops-panel />`。`hide-volume-ui.ts` の並べ替え・絞り込み・チェック・埋め込みの高さの関数。core の `STRENGTH_DEG_MAX`(5)・`STRENGTH_CM_MIN`(1)・`STRENGTH_CM_MAX`(30)・`FILL_SECRET`。

**口(作るもの):**

```ts
// shared/right-sections.ts: RIGHT_SECTIONS に 'mask' を、'hideVolume' のすぐ後ろに足す
// right-toolbar-layout.ts: 群は [models, library, hideVolume, mask, viewPreset]。disabledRightSections は capabilities.mask が偽なら 'mask' を含める
// app/mask-ui.ts
/** 行の処理の要約の鍵の組(パノラマ, 点群)。例: ['mask.method.gaussian', 'mask.cloud.cut'] */
export function maskRowSummary(row: Pick<MaskRow, 'panorama' | 'pointCloud'>): readonly [string, string];
/** パノラマの強さの欄の値(0.1〜5.0、0.1 刻み)。範囲の外は寄せる。 */
export function clampStrengthDeg(value: number): number;
/** 点群の強さの欄の値(1〜30 の整数)。 */
export function clampStrengthCm(value: number): number;
/** 色の見本(11 色)。bundle-editor の pano-blur-settings.ts の並びを写す。 */
export const MASK_SWATCHES: readonly string[];
// app/mask-panel.ts: selector 'sv-mask-panel'。入力なし(MaskService・HideVolumeService・SettingsService を inject)
// app/mask-attributes.ts: selector 'sv-mask-attributes'。入力なし(MaskService を inject)。客の attributes に渡す
// viewport.ts
export const MASK_OUTLINE_GROUP_NAME = 'sv-mask-outline';
export const MASK_FILL_GROUP_NAME = 'sv-mask-fill';
// view-menu.ts: ViewMenuItem に 'mask'、入力 addMask = input(false)
```

決めたこと:
- 区画の作りは `hide-volume-panel.ts` に合わせる: コマンドの並び(「追加」、まとめての表示・隠す・削除、絞り込み、並べ替え)、一覧、埋め込みの操作パネル(`hide.guest()?.key === 'mask'` で、設定の `panels.hideVolume.dock` が `'embed'` のとき)。埋め込みの高さは `panels.hideVolume.embedHeight` を共有する。浮かせる窓は、今の `<sv-hide-volume-floating />` が客のセッションでもそのまま出る。
- 行: チェック、名前、処理の要約(`maskRowSummary` の 2 つを「 / 」でつなぐ)、輪郭の目、編集のボタン。ダブルクリックで `viewVolume`、載せると `setHover`。スペースクリアの「除去」の入切に当たる列は無い。
- 一覧の下: `masks2dCount() > 0` のとき、「パノラマに描いたマスク N 件(書き出しには当たります)」を 1 行。
- 状態ごとの姿: `loading` は読み込み中の行。`mismatch` は「別の bundle のプロジェクトです」と合わなかった項目、「新しく始める」。`invalid`・`error` は誤りの行と「新しく始める」(`error` は「読み直す」も)。これらの間は「追加」が押せない。
- 知らせの行: `migrated`(古い版を読み替えた。次の保存で新しい版になる)、`saveFailed`(`denied` は「bundle のあるフォルダに書けません」)、`unreadable`。
- 属性の欄(`sv-mask-attributes`): パノラマの方式(ぼかす / モザイク / べた塗り / なし)、点群の方式(切り取り / ぼかす / モザイク / べた塗り)。強さは、方式がぼかす・モザイクのとき、スライダーと数値(パノラマ 0.1〜5.0°、点群 1〜30 cm)。べた塗りのときは色(`MASK_SWATCHES`、「平均の色」= `'average'`、任意の色。パノラマだけ「㊙ の模様」= `FILL_SECRET`)。「なし」と「切り取り」では強さも色も出さない。変えるたびに `mask.setPanorama`・`mask.setPointCloud`。
- 輪郭: viewport に `HideVolumeLayer` をもう 1 つ(`groupName: MASK_OUTLINE_GROUP_NAME`、`fillGroupName: MASK_FILL_GROUP_NAME`、`color` はスペースクリアと見分けがつく色)。渡す状態は、`volumes` が `rows` の `shape` が null でないもの、`outlined`・`hoverId` は `MaskService` の値、`session` は客が `'mask'` のときのセッションの形、`fill` はスペースクリアと同じ設定。描く直前の `setView`・`setTopFill`、サブの 3D ペイン(`pane-3d.ts`)での描き方も、スペースクリアの層と同じにする。
- 右クリックのメニュー: 「マスクを追加」を「スペースクリアを追加」の下に出す。出す条件は、スペースクリアの項目と同じ当たり(`clear`)があり、`mask.canEdit()` が真のとき。選ぶと `mask.startCreate(点, 法線)`。操作パネルが埋め込みなら右の区画 `mask` を開く。
- 区画の「追加」は `mask.startCreate(null)`(置く前のセッション。次のクリックで置かれるのは、スペースクリアの今の道)。
- 文言: `rightToolbar.section.mask` = 「マスク」、`mask.defaultName` = 「マスク {n}」、`mask.editor.titleCreate` = 「マスクを追加」、`mask.editor.titleEdit` = 「マスクを編集」、`mask.editor.guide.beforePlace` はスペースクリアの文の「スペースクリア」を「マスク」に替えたもの、`mask.editor.pointDisplay.insideOnly` = 「マスクの中の点群のみ描画」、`mask.editor.pointDisplay.highlight` = 「マスクの中の点群をハイライト表示」、IVION のサイトでのツールチップ = 「マスク — bundle を開くと使えます」。ほかは bundle-editor の `ja.json` を元に、SiteVantage の言い回しにそろえる。

- [ ] **手順 1: 落ちる試験を書く**

```ts
// test/renderer/app/mask-ui.test.ts
// UT-9415 maskRowSummary: ('gaussian','cut') → ['mask.method.gaussian','mask.cloud.cut']。4 × 4 の全部の組が鍵を返し、ja.json と en.json にその鍵がある
// UT-9416 clampStrengthDeg: 0 → 0.1、5.04 → 5.0、1.26 → 1.3、NaN → 1.0。clampStrengthCm: 0 → 1、31 → 30、5.6 → 6、NaN → 5
// test/renderer/app/right-toolbar-layout の今の試験に足す
// UT-9417 disabledRightSections: mask 偽 → 'mask' を含む。真 → 含まない。RIGHT_SECTIONS で 'mask' は 'hideVolume' のすぐ後ろ
// test/renderer/app/mask-panel.test.ts(MaskService と HideVolumeService は作り物)
// UT-9418 ready: 行が rows の順に出て、名前・要約・目・編集がある。絞り込みと並べ替えが効く
// UT-9419 「追加」は canEdit 偽で disabled。押すと startCreate(null)。編集のボタンは startEdit(id)。shape が null の行の編集は disabled
// UT-9420 チェックを付けて「削除」→ removeMany(ids)。「表示」「隠す」→ setOutlinedMany
// UT-9421 mismatch: 知らせと「新しく始める」が出て、押すと reset()。「追加」は disabled
// UT-9422 masks2dCount 2 → 件数の行が出る。0 → 出ない
// UT-9423 客が 'mask' で dock が 'embed' → 区画の中に <sv-hide-volume-ops-panel> が出る。客がいない・客が別・dock が 'float' → 出ない
// UT-9424 notice saveFailed/denied → 「bundle のあるフォルダに書けません」の行
// test/renderer/app/mask-attributes.test.ts
// UT-9425 draft の方式が gaussian → 強さの欄(0.1〜5.0)が出て色は出ない。fill → 色が出て強さは出ない。none → どちらも出ない
// UT-9426 方式のボタン → setPanorama({ method })。強さ 1.26 → setPanorama({ strengthDeg: 1.3 })。色の見本 → setPanorama({ fillColor })。㊙ → fillColor 'secret'(パノラマだけに出る)
// UT-9427 点群: cut → 強さも色も出ない。blur → 強さ(1〜30)。fill → 色(㊙ は出ない)
// viewport(式を純粋な関数に出して試験する。手順 3)
// UT-9428 マスクの輪郭の層へ渡す状態: shape が null の行を含まない。session は客が 'mask' のときだけ形
// UT-9429 メニューの「マスクを追加」は、当たりがあり canEdit 真のときだけ出る
```

- [ ] **手順 2: 落ちることを確かめる。**
- [ ] **手順 3: 区画の登録(右の区画・並び・アイコン・文言・`right-panel.ts`)、`mask-ui.ts`、`mask-panel.ts`、`mask-attributes.ts` を作る。** viewport に足す式は、`mask-ui.ts` か `view/` の純粋な関数に出して試験する。
- [ ] **手順 4: viewport に輪郭の層とメニューを足す。** 試験の口(E2E が輪郭と行を見るためのもの)が要れば、スペースクリアの試験の口の隣に足す。
- [ ] **手順 5: 全部の確かめを流す。** その後、試験の口つきのビルド(`node scripts/build.ts --production --test-hooks`)で起こし、見本の bundle を開いて、追加 → クリック → 保存で行が増え、bundle の隣に `.mask.json` ができることを手で確かめる(E2E はタスク 8)。
- [ ] **手順 6: 設計書を直す**(§73.5・§73.6、`test-unit/mask.yml`)。
- [ ] **手順 7: コミット** — `feat(site-vantage): 区画「マスク」を足す(統合の手順 4a)`

---

### Task 5: Node と CLI の見つけ方、書き出しの子プロセス(設計 §5.4)

**ファイル:**
- 新規: `src/main/mask/mask-tools.ts`・`export-host.ts`・`export-cleanup.ts`・`export-lines.ts`・`progress-throttle.ts`、`test/main/mask/` に同じ名前の試験
- 変更: `src/main/mask/mask-backend.ts`、`src/shared/mask-api.ts`、`src/shared/bridge-api.ts`、`src/preload/preload.ts`、`src/main/ipc.ts`、`src/main/main.ts`、`scripts/build.ts`
- 設計書: 詳細設計 §73.7(道具の見つけ方)・§73.8(書き出し)、`test-unit/mask.yml`

**口(使うもの):** bundle-editor の `packages/bundle-editor-app/src/main/node-locator.ts`・`export-host.ts`・`export-cleanup.ts`・`progress-throttle.ts`、`src/shared/export-lines.ts` と、その試験(`test/main/node-locator.test.ts`・`export-host.test.ts`・`export-cleanup.test.ts`・`progress-throttle.test.ts`)。中身をそのまま移し、型の import と下の違いだけを直す。タスク 2 の `checkOutput`。

**口(作るもの):**

```ts
// main/mask/mask-tools.ts
export const MASK_NODE_ENV = 'SITE_VANTAGE_NODE';
export const MASK_NODE_MIN_VERSION = [22, 18] as const;
export const MASK_TOOLS_DIR = 'bundle-tools';
export type MaskToolsLocation =
  | { readonly ok: true; readonly node: string; readonly cliEntry: string }
  | { readonly ok: false; readonly reason: 'nodeNotFound' | 'nodeTooOld' | 'cliNotFound' };
export interface MaskToolsDeps { readonly env: NodeJS.ProcessEnv; readonly platform: NodeJS.Platform; readonly packaged: boolean; readonly resourcesPath: string; readonly appRoot: string; readonly spawn: SpawnLike; isFile?(path: string): boolean }
export class MaskTools { constructor(deps: MaskToolsDeps); locate(): Promise<MaskToolsLocation> }   // 結果は覚える(成功だけ)

// shared/mask-api.ts
export interface MaskToolsStatus { readonly ok: boolean; readonly reason?: 'nodeNotFound' | 'nodeTooOld' | 'cliNotFound' }
export interface MaskExportTarget { readonly output: string; readonly report: string; readonly existing: readonly ('bundle' | 'report')[] }   // 表示のため
export type MaskExportPhase = 'open' | 'aggregate' | 'transform' | 'write' | 'verify';
export type MaskExportEvent =
  | { readonly kind: 'progress'; readonly phase: MaskExportPhase; readonly done: number; readonly total: number }
  | { readonly kind: 'warning'; readonly code: string }
  | { readonly kind: 'done'; readonly outputName: string; readonly elapsedMs: number }
  | { readonly kind: 'aborted' }
  | { readonly kind: 'failed'; readonly code: string };
export const MASK_EXPORT_EVENT = 'mask:export-event';

// shared/bridge-api.ts
CHANNELS: maskTools: 'mask:tools', maskExportPick: 'mask:export-pick', maskExportStart: 'mask:export-start', maskExportAbort: 'mask:export-abort', maskExportReveal: 'mask:export-reveal', maskExportOpen: 'mask:export-open'
interface SiteVantageBridge {
  maskTools(): Promise<Result<MaskToolsStatus>>;
  maskExportPick(handle: number): Promise<Result<MaskExportTarget | null>>;      // null は取りやめ
  maskExportStart(handle: number, force: boolean): Promise<Result<'started' | 'busy' | 'unavailable'>>;
  maskExportAbort(): Promise<Result<null>>;
  maskExportReveal(): Promise<Result<null>>;                                      // 最後の出力をフォルダで見せる
  maskExportOpen(): Promise<Result<InstanceView | null>>;                         // 最後の出力を入口に足す
  onMaskExport(listener: (event: MaskExportEvent) => void): () => void;
}

// main/mask/mask-backend.ts に足す依存と口
export interface MaskBackendDeps {
  current(): MaskBundle | null;
  readonly tools: Pick<MaskTools, 'locate'>;
  readonly exportHost: Pick<ExportHost, 'start' | 'abort' | 'busy' | 'whenIdle'>;
  pickSave(defaultPath: string): Promise<string | null>;
  reveal(path: string): void;
  addBundle(path: string): Promise<InstanceView | null>;
}
class MaskBackend {
  tools(): Promise<MaskToolsStatus>;
  exportPick(handle: number): Promise<MaskExportTarget | null>;
  exportStart(handle: number, force: boolean): Promise<'started' | 'busy' | 'unavailable'>;
  exportAbort(): Promise<null>;
  exportReveal(): Promise<null>;
  exportOpen(): Promise<InstanceView | null>;
  /** bundle を閉じる・入口を替える・アプリを終えるとき。書き出しを中止し、選んだ出力先と最後の出力を忘れる。 */
  bundleClosed(): Promise<void>;
}
```

決めたこと:
- Node の見つけ方: `SITE_VANTAGE_NODE` があればそれだけ。無ければ、配布物は `<resourcesPath>/bundle-tools/node/node`(Windows は `node.exe`)、ソースからは PATH の `node`(Windows は PATHEXT を見る)。`node --version` を 5 秒の時間切れで流し、22.18 以上を要る。
- CLI の入口: 配布物は `<resourcesPath>/bundle-tools/cli/dist/main.js`、ソースからは `<appRoot>/../cli/dist/main.js`。ファイルが無ければ `cliNotFound`。
- 書き出しの引数は bundle-editor と同じ: `[cliEntry, 'export', bundle, '--project', project, '-o', output, '--json', '--progress-json']` + 上書きなら `'--force'`。`project` は `projectLoad` が返した `path`。
- `exportPick`: 既定のパスは bundle と同じフォルダの `<bundle の名前(拡張子を除く)>_masked.bundle`。`pickSave` は `dialog.showSaveDialog`(絞り込みは `.bundle`、`properties: ['showOverwriteConfirmation']`)。選ばれたら `reader.checkOutput` を通し、結果を main が覚えて、表示の値を返す。`checkOutput` が `failed invalid` のときは、その符号の誤りを返す(入力と同じ、など)。
- `exportStart`: 覚えた出力先が無ければ `badArgument`。`tools.locate()` が失敗なら `'unavailable'`。`existing` が空でないのに `force` が偽なら `badArgument`。
- 出来事の写し: `progress` は 100 ms に 1 回に間引く。`warning` と `failed` は符号だけをレンダラへ渡す(パスを含む `params` は渡さず、記録にも出さない)。`done` は出力のファイル名(フォルダを含まない)と掛かった時間。
- `bundleClosed()` を、`Backend` の `siteClose`・入口の選び替え・行の削除と、アプリを終える所から呼ぶ。アプリを終えるときは、書き出しが止まるまで待つ(最長で `EXPORT_ABORT_TIMEOUT_MS` = 10 秒 + 2 秒)。
- 試験の口: `SITE_VANTAGE_TEST_MASK_OUTPUT`(試験の口つきのビルドのときだけ。値があれば `pickSave` はダイアログを出さずにその値を返す。`SITE_VANTAGE_TEST_BUNDLE_PICK` と同じ作り)。
- `scripts/build.ts`: esbuild の前に `npx tsc -b ../cli` を流す(core の `dist` も参照で一緒にできる)。失敗したらビルドを止める。

- [ ] **手順 1: bundle-editor の 4 つの試験を `test/main/mask/` へ移し、番号を UT-(続き)に振り直す。** 足す・変える場合:

```ts
// mask-tools.test.ts
// UT: SITE_VANTAGE_NODE があれば PATH も配布物も見ない。配布物は <resourcesPath>/bundle-tools/node/node(win32 は node.exe)。ソースからは PATH
// UT: v22.17.9 → nodeTooOld。v22.18.0・v24.17.0 → ok。--version が 5 秒で返らない → nodeNotFound(子を kill する)
// UT: cliEntry は配布物 <resourcesPath>/bundle-tools/cli/dist/main.js、ソース <appRoot>/../cli/dist/main.js。無ければ cliNotFound
// export-host.test.ts
// UT: 引数の並びが上のとおり(force で末尾に --force)。shell が false
// UT: 終了コード 0 → done、2 → failed(error の行の符号。無ければ EXPORT_PROCESS_EXITED)、130 → aborted
// UT: abort は標準入力を閉じ、10 秒で終わらなければ SIGKILL して cleanup を呼ぶ
// mask-backend.test.ts に足す
// UT: exportPick の既定のパスが <dir>/<name>_masked.bundle。取りやめ → null。checkOutput の existing をそのまま返す
// UT: exportStart: 出力先を選んでいない → badArgument。existing があって force 偽 → badArgument。道具が無い → 'unavailable' で子を起こさない
// UT: warning・failed の出来事に params もパスも含まれない。done の outputName にフォルダが含まれない
// UT: bundleClosed: 動いている書き出しを abort し、止まるまで待つ。その後の exportReveal・exportOpen は何もしない
// UT: exportOpen: 最後の出力のパスで addBundle を呼ぶ。書き出しが done でなければ null
```

- [ ] **手順 2: 落ちることを確かめる。**
- [ ] **手順 3: 5 つのファイルを移して直す。`MaskBackend` に書き出しの口を足し、ipc・preload・main を配線する。** `main.ts` では、`MaskTools` の `appRoot` に今の `APP_ROOT`、`spawn` に `node:child_process` の `spawn` を包んだものを渡す。`addBundle` は、`Backend.bundlesAdd` の「パスを決めた後」の部分を関数に出して使う。
- [ ] **手順 4: `scripts/build.ts` に CLI のビルドを足す。**
- [ ] **手順 5: 全部の確かめを流す。** その後、本物の CLI で通ることを 1 度確かめる: 一時フォルダで、区画の無いプロジェクトと小さな bundle(E2E の見本)を使い、`MaskTools` と `ExportHost` を Node からじかに呼ぶ小さなスクリプトを流して、`done` が届き出力ができること(スクリプトはコミットしない。結果を報告に書く)。
- [ ] **手順 6: 設計書を直す**(§73.7・§73.8、`test-unit/mask.yml`)。
- [ ] **手順 7: コミット** — `feat(site-vantage): マスクの書き出しを、同梱の Node の子プロセスで動かす(統合の手順 4a)`

---

### Task 6: 書き出しの画面(設計 §5.5 の書き出し)

**ファイル:**
- 変更: `src/renderer/services/mask.service.ts`、`src/renderer/app/mask-panel.ts`、`src/renderer/app/mask-ui.ts`、`src/renderer/app.config.ts`、`src/renderer/i18n/ja.json`・`en.json`、試験の 3 ファイル
- 設計書: 詳細設計 §73.9(書き出しの画面)、`test-unit/mask.yml`

**口(使うもの):** タスク 5 の `maskTools`・`maskExport*`・`onMaskExport`。`ConfirmRequests`。`InstanceService` の、足した行を選んで開く道(「bundle を開く」が使っているもの)。

**口(作るもの):**

```ts
// services/mask.service.ts に足す
export type MaskExportState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'running'; readonly phase: MaskExportPhase | null; readonly done: number; readonly total: number; readonly aborting: boolean }
  | { readonly kind: 'done'; readonly outputName: string; readonly elapsedMs: number; readonly warnings: readonly string[] }
  | { readonly kind: 'aborted' }
  | { readonly kind: 'failed'; readonly code: string; readonly warnings: readonly string[] };
class MaskService {
  readonly tools: Signal<MaskToolsStatus | null>;        // follow(mask 真)で 1 度引く
  readonly exportState: Signal<MaskExportState>;
  /** 「書き出し…」を押せない理由(押せれば null)。 */
  readonly exportBlock: Signal<'notReady' | 'empty' | 'editing' | 'running' | MaskToolsStatus['reason'] | null>;
  exportRun(): Promise<void>;       // 選ぶ → 上書きの確かめ → 始める
  exportAbort(): void;
  exportReveal(): void;
  exportOpen(): Promise<InstanceView | null>;
  exportEvent(event: MaskExportEvent): void;             // app.config.ts が onMaskExport からつなぐ
}
// app/mask-ui.ts に足す
/** CLI の誤りの符号 → 文言の鍵(知らない符号は 'mask.export.error.other')。 */
export function maskExportErrorKey(code: string): string;
/** CLI の注意の符号 → 文言の鍵(知らない符号は 'mask.export.warning.other')。 */
export function maskExportWarningKey(code: string): string;
/** 掛かった時間の表示(例: 192000 → { minutes: 3, seconds: 12 })。 */
export function elapsedParts(ms: number): { readonly minutes: number; readonly seconds: number };
```

決めたこと:
- `exportBlock`: `status` が `none`・`ready` 以外 → `notReady`。区画が 0 件で `masks2dCount` も 0 → `empty`。編集のセッションの間 → `editing`。動いている → `running`。`tools` が失敗 → その理由。理由はボタンのツールチップに出す。
- `exportRun`: `maskExportPick` → null なら終わり。`existing` が `['report']` だけのときは、アプリが上書きを確かめる(`ConfirmRequests`)。`'bundle'` を含むときは、保存のダイアログが既に確かめているので、重ねて聞かない。`existing` が空でなければ `force` を真にして `maskExportStart`。`'busy'`・`'unavailable'` は `failed` の行にする。
- 動いている間は `locked` を真にする(追加・編集・削除が押せない)。`done`・`aborted`・`failed` で偽に戻す。
- `follow` でサイトが変わったら、`exportState` を `idle` に戻す(main がその前に書き出しを止めている)。
- 進み具合の行: 段の名前(開く / 色の集計 / 変換 / 書き込み。`verify` は「確かめ」)、棒(`done / total`。`total` が 0 なら不定の棒)、[取り消し]。取り消しを押したら `aborting` を真にしてボタンを押せなくする。
- 結果の行: `done` は「書き出しました: <ファイル名>(m 分 s 秒)」と [フォルダを開く] [この bundle を開く]、注意があれば件数と中身(たたんである)。`aborted` は「書き出しを取りやめました」。`failed` は `maskExportErrorKey` の文言。行は × で消せる(`idle` に戻す)。
- 「この bundle を開く」: `exportOpen()` で足した行を、今の「bundle を開く」と同じ道で選んで開く。
- 誤りの符号の訳: core の `ERROR_CODES` のうち書き出しで出るもの(`OUTPUT_SAME_AS_INPUT`・`OUTPUT_SAME_AS_PROJECT`・`OUTPUT_DIR_NOT_FOUND`・`OUTPUT_EXISTS`・`PROJECT_SOURCE_MISMATCH`・`PROJECT_BUNDLE_NOT_FOUND`・`EXPORT_PROCESS_EXITED` と、空きの不足・読めないエントリに当たるもの)に文言を用意し、ほかは「書き出しに失敗しました(<符号>)」。注意は `PROJECT_SOURCE_NAME_DIFFERS`・`PROJECT_SOURCE_SIZE_DIFFERS`・`PROJECT_LEGACY_MIGRATED` と、core の `WARNING_CODES` のうち書き出しで出るもの。文は bundle-editor の `ja.json` を元にする。

- [ ] **手順 1: 落ちる試験を書く**

```ts
// mask.service.test.ts に足す
// UT: exportBlock: loading → notReady、区画 0 件・2D 0 件 → empty、2D だけ 2 件 → null、編集中 → editing、tools { ok:false, reason:'nodeNotFound' } → 'nodeNotFound'
// UT: exportRun: pick が null → start を呼ばない。existing [] → start(handle, false)。['bundle','report'] → 確認を出さず start(handle, true)。['report'] → 確認を出し、偽なら start を呼ばない
// UT: running の間 locked が真で canEdit が偽。done・aborted・failed で locked が偽
// UT: progress → running の phase・done・total。warning を 2 つ受けて done → warnings が 2 件
// UT: exportAbort → maskExportAbort を 1 回、aborting が真。2 度目は呼ばない
// UT: follow(別のサイト)で exportState が idle、locked が偽
// mask-ui.test.ts に足す
// UT: maskExportErrorKey('OUTPUT_SAME_AS_INPUT') が 'mask.export.error.OUTPUT_SAME_AS_INPUT'、知らない符号は 'mask.export.error.other'。返す鍵は全部 ja.json と en.json にある
// UT: elapsedParts(192000) → { minutes: 3, seconds: 12 }、elapsedParts(999) → { minutes: 0, seconds: 0 }
// mask-panel.test.ts に足す
// UT: 「書き出し…」は exportBlock が null のときだけ押せ、押せないときツールチップに理由。押すと exportRun()
// UT: running → 段の名前・棒・[取り消し]。done → ファイル名・時間・2 つのボタン・注意の件数。failed → 誤りの文言
```

- [ ] **手順 2: 落ちることを確かめる。**
- [ ] **手順 3: `MaskService` に書き出しの状態を足し、`app.config.ts` で `onMaskExport` をつなぐ。区画に「書き出し…」・進み具合の行・結果の行を足す。**
- [ ] **手順 4: 全部の確かめを流す。** その後、試験の口つきのビルドで起こし、見本の bundle(点群だけに当たる区画: パノラマの方式を「なし」にする。今の見本はパノラマへの処理が通らない。タスク 8 で通る見本を足す)で、書き出し → 結果の行 → 「この bundle を開く」までを手で確かめる。
- [ ] **手順 5: 設計書を直す**(§73.9、`test-unit/mask.yml`)。
- [ ] **手順 6: コミット** — `feat(site-vantage): マスクの書き出しの画面を足す(統合の手順 4a)`

---

### Task 7: 配布物に Node・CLI・依存を同梱する(設計 §5.4 の配布物)

**ファイル:**
- 新規: `scripts/package/fetch-node.ts`、`scripts/package/bundle-tools.ts`、その試験(今の配布のスクリプトの試験の置き場に合わせる)
- 変更: `scripts/package/stage.ts`、`scripts/package/verify.ts`、`scripts/package/builder-config.ts`、`scripts/package/linux-config.ts`、`scripts/package-win.ts`・`package-linux.ts`(要れば)
- 設計書: 詳細設計 §73.10(配布物)、SiteVantage の配布物の節(`node_modules` の決まりを書いてある所)を直す、`test-unit/mask.yml`

**口(使うもの):** bundle-editor の `packages/bundle-editor-app/scripts/package/fetch.ts`(`nodeArtifact`・`parseShasums`・`ensureVerified`)、`stage.ts`(依存の入れ方と写し方)、`verify.ts`(`expectedPackages`)。SiteVantage の `scripts/fetch-uv.ts`・`package/uv-bundle.ts`(外から取った実行ファイルを同梱する前例)。

**口(作るもの):**

```ts
// scripts/package/fetch-node.ts
export const BUNDLED_NODE_VERSION = '22.23.4';
export type ToolsTarget = 'win32' | 'linux';
/** win32: node-v22.23.4-win-x64.zip(中の node.exe と LICENSE)。linux: node-v22.23.4-linux-x64.tar.gz(中の bin/node と LICENSE)。 */
export function nodeArtifact(target: ToolsTarget, version?: string): { readonly url: string; readonly file: string; readonly shasumsUrl: string; readonly entries: { readonly node: string; readonly license: string } };
/** 取って sha256 を SHASUMS256.txt と比べ、node と LICENSE を dest へ出す。合わなければ止める(取り直さない)。 */
export function ensureNode(target: ToolsTarget, dest: string): Promise<{ readonly node: string; readonly license: string; readonly sha256: string }>;

// scripts/package/bundle-tools.ts
/** lockfile から決まる、bundle-tools/node_modules に入るパッケージの集合(対象の OS の @img/sharp-* を含む)。 */
export function expectedToolPackages(lockfile: unknown, target: ToolsTarget): readonly string[];
/** <resources>/bundle-tools/{node,cli,node_modules} を組み立てる。 */
export function stageBundleTools(input: { readonly target: ToolsTarget; readonly resourcesDir: string; readonly repoRoot: string; readonly workDir: string }): Promise<void>;
/** 確かめ。違反の文の配列(無ければ空)。 */
export function verifyBundleTools(input: { readonly target: ToolsTarget; readonly resourcesDir: string; readonly repoRoot: string }): Promise<readonly string[]>;
```

決めたこと:
- 置き場は `resources/bundle-tools/` の下の `node/`(`node` か `node.exe`、`LICENSE`)、`cli/`(`package.json`、`dist/`)、`node_modules/`。
- 依存の入れ方: 作業フォルダに直下の `package-lock.json` と、直下・core・cli の `package.json` を写し、`npm ci --workspace=@bundle-editor/cli --omit=dev --os=<win32|linux> --cpu=x64 --ignore-scripts --no-audit --no-fund` を流す(linux は `--libc=glibc` を足す)。そこから `expectedToolPackages` の集合だけを写す。`@bundle-editor/core` は `package.json` と `dist/` を写す。`.map`・`.d.ts`・`.tsbuildinfo` は写さない。リンクがあれば止める。
- 確かめ(`verify.ts`)の決まり: `resources/` の下の `node_modules` は `resources/bundle-tools/node_modules` の 1 つだけを許す。その中のパッケージの集合が `expectedToolPackages` とちょうど同じ。`@img/sharp-*` は対象の OS のものだけ(win32 は `sharp-win32-x64`、linux は `sharp-linux-x64` と `sharp-libvips-linux-x64`)。`node/` は実行ファイルと `LICENSE` だけで、実行ファイルの sha256 が SHASUMS256 の値と同じ(linux は実行の印が付いている)。`cli/dist/main.js` が在る。`bundle-tools` の下に `.map`・`.d.ts` が無い。今ある native の決まり(win32 に ELF・Mach-O・リンクを置かない、linux に PE・Mach-O・リンクを置かない)は `bundle-tools` にもそのまま掛ける。
- Electron の束(`resources/app/dist`)が `bundle-tools` を import していないこと: `resources/app/dist/main/*.mjs` に `bundle-tools/node_modules` の文字列が無いことを見る(パスの組み立ての `'bundle-tools'` は在ってよい)。
- AppImage と .deb の中身が展開済みのフォルダと同じ、という今の確かめはそのまま通す。

- [ ] **手順 1: 落ちる試験を書く**

```ts
// UT: nodeArtifact('win32') の url が https://nodejs.org/dist/v22.23.4/node-v22.23.4-win-x64.zip、'linux' が …/node-v22.23.4-linux-x64.tar.gz。shasumsUrl が …/SHASUMS256.txt
// UT: parseShasums(移した関数): 見本の SHASUMS256.txt から、zip・tar.gz・win-x64/node.exe の値を引く。無い名前は null
// UT: expectedToolPackages(直下の package-lock.json, 'linux') が、sharp・@img/sharp-linux-x64・@img/sharp-libvips-linux-x64・@img/colour・commander・yauzl・zod・fast-png・@bundle-editor/core を含み、@img/sharp-win32-x64 を含まない。'win32' は逆
// UT: verify(作り物のフォルダ): resources/bundle-tools/node_modules は通る。resources/app/node_modules と resources/bundle-tools/cli/node_modules/x は落ちる
// UT: verifyBundleTools: 集合に余分なパッケージ・足りないパッケージ・別の OS の @img/sharp-*・.map の 1 つずつで、それぞれ違反が 1 件。そろっていれば空
// UT: verifyBundleTools: node の sha256 が違うと違反。linux で実行の印が無いと違反
```

- [ ] **手順 2: 落ちることを確かめる。**
- [ ] **手順 3: `fetch-node.ts` と `bundle-tools.ts` を作り、`stage.ts`・`verify.ts`・2 つの config に組み込む。**
- [ ] **手順 4: 全部の確かめを流す。**
- [ ] **手順 5: Linux の配布物で確かめる**(重い。流す前に controller に知らせる)。`npm run package:linux` を流し、確かめ(`verify`)が通ること(.deb はコンテナに `ar` が無く作れない。今までどおり)。展開済みのフォルダで、同梱の Node と CLI をじかに流す:

```bash
cd <展開済みのフォルダ>/resources/bundle-tools
./node/node cli/dist/main.js --version                                  # 版が出る
./node/node -e "require('sharp'); console.log('sharp ok')"              # node_modules から sharp が読める(cli/ の下で流す)
./node/node cli/dist/main.js export <見本の bundle> --project <区画 1 つ・パノラマ「なし」のプロジェクト> -o <一時フォルダ>/out.bundle --json   # 終了コード 0
```

展開済みのフォルダの大きさが、この変更の前後でどれだけ増えたかを測って報告に書く。

- [ ] **手順 6: Windows の配布物を組み立てる** — `npm run package:win` を流し、確かめ(`verify`)が通ること。実際に動かす確かめはコンテナではできない(報告に書く)。
- [ ] **手順 7: 設計書を直す**(§73.10、配布物の節、`test-unit/mask.yml`)。
- [ ] **手順 8: コミット** — `feat(site-vantage): 配布物に書き出し用の Node・CLI・sharp を同梱する(統合の手順 4a)`

---

### Task 8: E2E・設計書のまとめ・計画書の書き換え

**ファイル:**
- 新規: `e2e/mask.spec.ts`、`e2e/support/mask.ts`、`docs/features/site-vantage/requirements/mask.md`、`functional-design/mask.md`、`test-functional/mask.yml`
- 変更: `e2e/fake-ivion/sample-bundle.ts`(と、パノラマを作っている `e2e/fake-ivion/pano-map-site.ts`)、`docs/features/site-vantage/detailed-design/mask.md`(通して読み直す)、`docs/features/site-vantage/` の一覧(`INDEX.md` ほか)、`docs/integration-plan.md`、`docs/integration-step4-design.md`(§10「実装で変わったこと」を足す)

**口(作るもの):**

```ts
// e2e/fake-ivion/sample-bundle.ts
/** panoLevels: 'doubling' は、パノラマの 4 つの段のタイルの大きさが 2 倍ずつ(core の書き出しが通る形)。省けば今の形(手順 3 の E2E が使う)。 */
export async function makeSampleBundle(opts?: { readonly serial?: string; readonly nvd?: boolean; readonly omit?: readonly string[]; readonly panoLevels?: 'doubling' }): Promise<SampleBundle>;
// e2e/support/mask.ts
export async function openMaskSection(a: AppHandle): Promise<void>;
export async function addMaskAtCenter(a: AppHandle): Promise<void>;          // 追加 → 3D ビューの中央をクリック → 保存
export async function maskRows(a: AppHandle): Promise<{ readonly id: string; readonly name: string; readonly summary: string }[]>;
export function readMaskJson(bundlePath: string): Promise<unknown>;           // 隣の .mask.json
export async function runExport(a: AppHandle, output: string): Promise<void>; // SITE_VANTAGE_TEST_MASK_OUTPUT を使い、done か failed の行を待つ
```

- [ ] **手順 1: 書き出しが通る見本を足す。** `panoLevels: 'doubling'` の見本を作り、本物の CLI で確かめる: 区画 1 つ(パノラマはぼかす 1.0°、点群は切り取り)のプロジェクトで `node packages/cli/dist/main.js export … --json` が終了コード 0 で、レポートの `volumes` が 1 件、`panoramas` が 1 件以上。手順 3 の E2E(`bundle-open.spec.ts`)は見本を変えずに通ること。
- [ ] **手順 2: E2E を書く**(`e2e/mask.spec.ts`。流す前に controller に知らせる)

```
FT-5044 bundle を開くと区画「マスク」が押せ、空の一覧が出る。IVION のサイトでは押せず、ツールチップに「bundle を開くと使えます」
FT-5045 追加 → 点群をクリック → 保存で行が 1 つ増え、bundle の隣に <名前>.mask.json ができる(version 3、volumes 1 件、source.serial が見本の serial)
FT-5046 アプリを開き直すと行が残っている。編集で名前を変え、パノラマをモザイク・点群をべた塗りにして保存すると、ファイルの name・panorama.method・pointCloud.method が替わり、形の項目は替わらない
FT-5047 スペースクリアのセッションの間は、マスクの「追加」と編集が押せない。マスクのセッションの間は、スペースクリアの「追加」と編集が押せない
FT-5048 チェックを付けて「削除」→ 確認 → 行が消え、ファイルの volumes が 0 件になる
FT-5049 bundle-editor の形の見本(水平の矩形・垂直・自由の 3 つ)を隣に置いて開くと、3 行が出て輪郭が描かれる。垂直の区画の名前だけ変えて保存すると、3 つとも形の項目が元のまま
FT-5050 別の serial の .mask.json を隣に置いて開くと、「別の bundle のプロジェクトです」が出て「追加」が押せず、ファイルは元のまま。「新しく始める」→ 確認で空の一覧になり、ファイルの source が見本のものになる
FT-5051 書き出し(panoLevels: 'doubling' の見本、区画 1 つ): 進み具合の行が出て、結果の行にファイル名が出る。出力とレポートができ、レポートの volumes が 1 件。書き出しの間、「追加」が押せない
FT-5052 結果の行の「この bundle を開く」で、書き出した bundle が入口に足されて開き、データセットの一覧が出る
FT-5053 書き出しの途中で [取り消し]: 「書き出しを取りやめました」が出て、出力・レポート・出力先のフォルダの .partial が残らない
FT-5054 書き出しの途中でアプリを終える: 出力・.partial が残らず、子プロセス(node … export)が残っていない
FT-5055 SITE_VANTAGE_NODE に無いパスを入れて起こす: 「書き出し…」が押せず、ツールチップに理由。追加と保存は使える
```

- [ ] **手順 3: E2E を流す。** `mask.spec.ts` の全部と、近い spec(`bundle-open.spec.ts`、スペースクリアの spec 全部)を流す。スペースクリアの spec は、このブランチの前(main の `e3679517`)と、通る・落ちるの組が同じこと(main の側の結果は、`git worktree` で別のフォルダに出して流す。`temp/` の下に作り、終わったら消す)。
- [ ] **手順 4: 設計書をまとめる。** 要件(`requirements/mask.md`。§73)、機能設計(`functional-design/mask.md`。§73: 設計 §5 の 4a の所を、できた物に合わせて書く。画面の絵を含む)、詳細設計(各タスクが足した §73.1〜§73.10 を通して読み直し、食い違いを直す)、試験の一覧(`test-unit/mask.yml`・`test-functional/mask.yml`)。一覧を作り直す: `python3 /home/dev/.claude/plugins/cache/rvc-dev-model/rvc-dev-model/0.2.56/scripts/build_doc_index.py docs/features/site-vantage`。
- [ ] **手順 5: 計画書を書き換える。** [integration-plan.md](integration-plan.md) の §3(手順 4 の状態: 4a が済み)、§4 に「手順 4 の段 4a」の節、§6(次は 4b。4a から残したもの)。[integration-step4-design.md](integration-step4-design.md) の状態の行と、§10「実装で変わったこと」。
- [ ] **手順 6: 全部の確かめを流してコミット** — `test(site-vantage): マスクの E2E を足し、設計書と計画書をまとめる(統合の手順 4a)`

---

## 設計との対応

| 設計の節 | タスク |
|---|---|
| §5.2 機能の口 | 3(口)・4(区画を押せなくする) |
| §5.3 置き場と 4 つの状態、保存 | 2(読み取りプロセス)・3(`MaskService`)・4(画面) |
| §5.3 形の換算、触っていない区画を書き換えない | 2・3 |
| §5.4 Node と CLI の見つけ方、書き出し | 5 |
| §5.4 配布物 | 7 |
| §5.5 区画・セッション・属性の欄・輪郭・メニュー | 1・4 |
| §5.5 書き出しの画面 | 6 |
| §5.6 部品を共通にする | 1 |
| §5.10 守り | 2(検査)・3(パス)・5(子プロセス) |
| §6 確かめ方 | 各タスクの試験・7(配布物)・8(E2E) |

## 計画で決めた値(設計 §8 が作る人に任せたもの)

| 項目 | 値 |
|---|---|
| 部品を共通にするやり方 | セッションは `HideVolumeService` が持ち、マスクは客(`HideGuest`)として借りる。操作パネル・浮かせる窓・地図は書き換えずに働く |
| 操作パネルの置き場・大きさ・点の見せ方のチェック | スペースクリアの設定(`panels.hideVolume`)を共有する。`panels.mask` は作らない |
| 地図 | スペースクリアと同じく、編集中の形だけを出す(保存した区画の輪郭は地図に出さない) |
| IPC のチャンネル | `mask:load`・`mask:save`・`mask:reset`・`mask:tools`・`mask:export-pick`・`mask:export-start`・`mask:export-abort`・`mask:export-reveal`・`mask:export-open`、知らせは `mask:export-event` |
| 読み取りプロセスに足す口 | `projectLoad`・`projectSave`・`projectReset`・`checkOutput` |
| 区画の数の上限(IPC の守り) | 10,000 |
| 上書きの確かめ | 出力の bundle は OS の保存のダイアログが聞く。レポートだけが在るときはアプリが聞く |
| Node を指す環境変数 | `SITE_VANTAGE_NODE` |
| 配布物の置き場 | `resources/bundle-tools/{node,cli,node_modules}` |
| 試験の口 | `SITE_VANTAGE_TEST_MASK_OUTPUT`(保存のダイアログの代わり) |
| 姿勢から向きを選ぶ許し | 丸めた角(1e-4°)を `===` で比べる。X・Y が 0 → 水平、X が 90 で Y が 0 → 垂直、ほかは自由 |
