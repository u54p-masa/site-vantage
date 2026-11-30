# 統合の手順 4 の段 4c: パノラマに描く 2D のマスク — 実装の計画

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** bundle を開いた SiteVantage のパノラマの表示で、パノラマのマスク(`masks2d`。1 枚のパノラマの上の矩形か多角形)を描く・整える・消す。区画「マスク」の一覧に並べ、保存し、書き出しに当てる。

**Architecture:** パノラマのマスクは、3D の区画とは別のセッション(`MaskPanoSession`)で持つ。形は緯度・経度(core の `Mask2dShape`)のまま扱い、置き方は計測の状態機械に、整え方はスペースクリアの形状編集にそろえる。編集のセッションは「スペースクリアとマスクで同時に 1 つ」の決まりを保つため、`HideVolumeService` に「よそのセッション」の枠を 1 つ足し、操作パネルの宿(埋め込み・浮かせる窓)はその枠の中身を出す。データは main が持つ `masks2d` をレンダラへ渡し(データセットのフォルダ名を除き `imageId` を付ける)、保存で 3D の区画と一緒に書く。

**Tech Stack:** Electron(main・preload・レンダラ)、Angular(signal)、three.js、vitest、Playwright。core と CLI は書き換えない。

**Spec:** [integration-step4-design.md](integration-step4-design.md) §5.11(4c の画面。了承 2026-11-30)、§5.8、§2.2、§5.10、§6 の 4c の行。4a・4b の作りは同 §10 と、SiteVantage の機能設計 §73(`docs/features/site-vantage/functional-design/mask.md`)・詳細設計 §73(`detailed-design/mask*.md`)・§62.28(`detailed-design/hide-volume-guest.md`)。置き方の手本は機能設計 §12.7・§12.15(`functional-design/measure.md`)と `src/renderer/view/measure-tool.ts`。整え方の手本は機能設計 §62.4(`functional-design/hide-volume-session.md`)。

移す元(bundle-editor のアプリ。読んで値と判定を写す。操作は写さない): `packages/bundle-editor-app/src/renderer/edit/placement.ts`・`handles.ts`・`mask-ops.ts`・`pano-mask-raster.ts`、`src/renderer/view/edit-layer.ts`。試験は `packages/bundle-editor-app/test/renderer/edit/` の同じ名前のファイル。

## Global Constraints

4a・4b の「全体の決まり」([integration-step4b-plan.md](integration-step4b-plan.md))は、番号の行を除いてそのまま効く。要る所だけ写す。

- `packages/app` は独立した導入のまま。core は相対パスで読む。core から値で読む入口は `shared/be-core.ts`・`main/bundle/reader/be-read.ts`・`be-project.ts` の 3 つだけ。**`packages/core` と `packages/cli` のソースは変えない。** レンダラが値で読むのは core の `geometry` の入口だけ(`be-core.ts` に足す)。
- IVION のサイトを開く動きを変えない。`capabilities.mask` が偽のとき、`mask:` で始まる IPC を 1 つも出さない。
- スペースクリアの動き・見た目・保存の形・試験の ID を変えない。`HideVolumeService` と操作パネルの宿に足す所は、よそのセッションが無いとき、今と同じに動く。ソースの文面を確かめる試験は、変えた所だけ書き直し、書き直した ID を報告に全部挙げる。
- レンダラからファイルのパスを受け取らない。レンダラへパスとデータセットのフォルダ名を渡さない。パノラマはレンダラの番号(`imageId`)でやり取りし、`Mask2d.target`(`{ dataset: フォルダ名, index }`)は main の中だけで使う。
- 持ち込まない操作(設計 §2.2・§5.11 の「4c で作らないもの」)を足さない: 押してドラッグで矩形を描く、選ぶ道具、Ctrl+Z、写真の上のクリックでマスクを選ぶ、別のパノラマへ写す。
- 触っていないパノラマのマスクは、読んだ値をそのまま書き戻す(知らない項目も残す)。名前の無いマスクに、保存で名前を書かない(属性を触ったときだけ書く)。
- コードのコメントと設計書は日本語。コメントは設計書の節番号を指す。4c の詳細設計は **§73.18 から**(新しいファイル `docs/features/site-vantage/detailed-design/mask-pano.md`。50 KB を越えそうなら `mask-pano-2.md` へ分け、節番号は変えない)。機能設計は `functional-design/mask.md` の **§73.12 から**(§73.7 の試験の表は動かさず、行を足す。50 KB を越えそうなら `mask-2.md` へ分ける)。
- 単体試験の番号は **UT-9640 から**、E2E は **FT-5065 から**、要件は **REQ-1231・AC-1862 から**。タスクの始めの番号は controller が渡す。足した単体試験は `docs/features/site-vantage/test-unit/mask-7.yml`(新規。50 KB を越えたら `mask-8.yml`。`test-unit.yml` の `meta.parts` に足す)に載せる。
- 文言の鍵は `mask.` で始める(`ja.json` と `en.json` の両方)。
- タスクごとに、型検査・単体試験・ビルドを通してからコミットする。コミットのメッセージは日本語で `feat(site-vantage): …(統合の手順 4c)` の形。
- 作業ツリーは別のセッションと共有。`git add -A`・`git stash`・`git clean` を使わず、自分が変えたファイルを名指しで add する。`packages/app/inference/`・`docs/idea-*.md`・`.claude/`・`temp/` に触らない。E2E・配布物の組み立ては、依頼書が言うときだけ流す。

確かめのコマンド:

```bash
cd /workspace/packages/app && npm run typecheck && npx vitest run && npm run build
```

既に揺らぐと分かっている試験(直さない。落ちたら流し直す): `ivion-client.test.ts` の UT-18 b・c、`plate-csv.test.ts` の「書き込み・rename・open の失敗」、`pin-job.test.ts` の UT-477、`auth-flow` の UT-41、`tiled-service` の UT-2477 d、`model3d-backend` の UT-1311 b、UT-9293、`backend-bundle` の時間の試験。

## Review Focus

設計が名指ししていないが、使う人が当たりそうな所。各行の試験は、持ち主のタスクに入れてある。

1. **±180° の継ぎ目と極の近く。** 継ぎ目を跨いで矩形を置く・隅を引く・形を動かすと、形が裏返らず(反対側の 360° − 幅の矩形にならず)、書き出しの当たりと画面の輪郭が合う。極に近い所で多角形の点を動かしても、極を囲む形は受けない。→ Task 2(継ぎ目・極の試験)、Task 6(輪郭の折り)。
2. **bundle-editor で作ったパノラマのマスク。** 名前が無い・知らない項目がある・描いたパノラマが bundle に無い。保存しても値が変わらない。見つからないマスクは行に出し、消せ、書き出しを押せない。→ Task 1、Task 7。
3. **セッションの途中で視点の表示を替える。** 置いている途中にパノラマを移る・点群へ戻る・サイトを替える・計測を始める・書き出しを始める。置いた点は捨て、置いた後の形は保ち、セッションの持ち手は外れたまま残らない。→ Task 3、Task 4、Task 6。
4. **スペースクリアとの排他。** パノラマのマスクのセッションの間に、スペースクリアの「追加」・行の編集・3D のマスクの「追加」を押せない。逆も同じ。片方を閉じたら、もう片方を始められる。→ Task 4。
5. **保存の誤り。** フォルダに書けない・main の確かめで断られた(頂点の数・形)。セッションを閉じず、知らせを出し、形を保つ。→ Task 1、Task 4。

## 計画で決めた値

| 項目 | 値 | なぜ |
|---|---|---|
| レンダラへ渡す形 | `MaskPanoView { id, mask: Mask2d から target を除いた値(知らない項目を含む), imageId: number \| null }`。`imageId` は main が `target` から引く(4b の `mask-panos.ts` と同じ決まり)。引けなければ null | フォルダ名をレンダラへ出さない |
| 保存で渡す形 | `MaskPanoSave { id, mask: target を除いた値, imageId: number \| null }`。main は、`id` が読んだマスクにあればその `target` を使い(`imageId` は見ない)、無ければ `imageId` から `target` を作る。どちらも引けなければ断る(`MASK_PANO_TARGET`) | 描いた後に描く先は替えない。レンダラが `target` を作れない |
| 保存の確かめ(main) | 件数 ≤ 10,000、`id` の重なり無し、core の `MaskProject.fromValue`(型)、各マスクの `normalizeMask2dShape`(自己交差・極)、多角形の頂点 3〜64、矩形の緯度と経度の幅 ≥ 0.2° | core は 64 と 0.2° を見ない(bundle-editor の画面だけの決まり) |
| 頂点の数 | 3〜64 | 設計 §5.11 |
| 最小の幅 | 矩形の緯度・経度とも 0.2° | bundle-editor の `MIN_MASK2D_SPAN_DEG` |
| クリック | 押して 3 px 以内で離す(`CLICK_MOVE_PX`) | 計測と同じ |
| ダブルクリック | 400 ms・3 px | 計測と同じ(`measure-tool.ts`) |
| 最初の点で閉じる | 3 点以上で、最初の点から 8 px 以内のクリック | 計測と同じ(設計 §5.11) |
| ハンドルの当たり | 12 px。順は 頂点・隅 → 辺の中点 → 形の中(移動のモードだけ) | スペースクリアと同じ |
| 辺の折り | 輪郭と置いている間の線は、緯度・経度で 1° ごとに折って球に載せる | bundle-editor と同じ |
| 球の半径 | 写真の球の内側(`PanoOverlay` の 0.9 倍と同じ置き方)。奥行きと比べない | 写真そのものに付く |
| 経度の取り方 | 置く: 1 つ目の点から短い方。整える: 押した時点からの移動を短い方で足し続けた連続の値で持ち、書くときに (−180, 180] へ戻す | 継ぎ目で裏返らない |
| 経度の幅の上限 | 矩形の経度の幅 < 360°。多角形の辺の経度の差は、連続の値で 180° 未満(越える移動は受けない) | core は辺の差を (−180, 180] に取る。越えると書き出しの当たりが画面とずれる |
| 新しいマスクの名前 | 「パノラマのマスク N」(N はスペースクリアと同じ決め方。パノラマのマスクの名前と、名前の無いマスクの表示の名前の中で使っていない最小の正の整数) | 設計 §5.11 |
| 名前の無いマスクの表示 | 「パノラマのマスク N」(一覧の順で 1 から)。保存で書かない | bundle-editor の `mask2dDisplayName` と同じ |
| 新しいマスクの処理 | core の `newMaskPanorama()`(ぼかす 1.0°) | 設計 §5.11 |
| 移動のモード | 形の中を押してドラッグで全体を動かす。緯度は形の全体が ±90° に収まる所で止める。経度は回り込む | 設計 §5.11 |
| 回転・再配置 | 押せない。理由「パノラマのマスクでは使えません」 | 設計 §5.11 |
| 矩形の隅・辺 | 対角(向かいの辺)を越えないよう、幅を 0.2° で止める | スペースクリアの 0.05 m と同じ扱い |
| 塗り(「当たる範囲」が入のとき) | レンダラで、正距円筒 1,024 × 512 の RGBA に core の `mask2dContains` で塗る。編集中は `[255,140,26]`、ほかは `[77,148,255]`。中の濃さ 0.35 | 4b の重ね表示の色と濃さ(見えている所)に合わせる。画面の球はキューブでも正距円筒 |
| プレビューに渡す形 | レンダラが、今のパノラマに付いたマスク(保存した値 + セッションの途中の形)を `maskPreview` に添える。main は `imageId` を確かめ、`target` を付けてヘルパーへ渡す | 4b は main の覚えた値だけを渡していた。セッションの途中の形を当てるため |
| セッションの枠 | `HideVolumeService` に `foreign: Signal<HideForeignSession \| null>` を足す。`canStart` は `foreign` があれば偽。§62.4.9 の終わる契機は `foreign` も閉じる | 「同時に 1 つ」を 1 か所で守る |
| 置いている途中のパノラマの移り | 置いた点を捨てて置く前に戻す。知らせ「パノラマを移ったので、置いた点を捨てました」 | 設計 §5.11 |
| 置いた後のパノラマの移り | セッションを続け、ハンドルと形を出さず、操作パネルに「このマスクは別のパノラマにあります」[そのパノラマへ戻る] | 設計 §5.11 |
| 一覧の行のパノラマの欄 | 「データセットの名前 #番号」(4b の `maskHitRows` と同じ書き方)。見つからない: 「(パノラマが見つかりません)」。開けない: 「(表示していないパノラマ)」 | 設計 §5.11 |
| 行のダブルクリックの向き | そのパノラマへ移り、形の中心(矩形は緯度・経度の中点、多角形は連続の経度で取った頂点の平均)を向く。視野角は今のまま | bundle-editor の `mask2dCenter` |
| 書き出しを押せない理由 | 見つからないマスクが 1 つでもあれば `mask2dTarget`「パノラマが見つからないマスクがあります」 | 設計 §5.11 |

## ファイルの構成

新しいファイル(`packages/app/src/`):

| ファイル | 持つもの | タスク |
|---|---|---|
| `shared/mask-pano.ts` | IPC の型(`MaskPanoView`・`MaskPanoSave`・`MaskPanoPreview`)、上限、形の確かめ(`maskPanoProblem`) | 1 |
| `shared/mask-pano-shape.ts` | 純粋な形の操作: 2 点からの矩形、ハンドルの位置、ドラッグ、多角形への変換、輪郭の折り、中心、名前 | 2 |
| `renderer/view/pano-mask-project.ts` | 画面の px ↔ 緯度・経度(カメラと `ViewPano` から) | 2 |
| `renderer/view/pano-mask-tool.ts` | 置き方の状態機械(純粋。`measure-tool.ts` の形) | 3 |
| `renderer/services/mask-pano-session.ts` | セッションの状態と操作(signal)。`HideForeignSession` を満たす | 4 |
| `renderer/app/mask-pano-ops.ts` | 操作パネルの中身(モードの欄・案内文・知らせ・形の欄・属性・[キャンセル][保存]) | 5 |
| `renderer/view/pano-mask-layer.ts` | 写真の上の輪郭・置いている線・ハンドル・塗り(three.js) | 6 |
| `renderer/view/pano-mask-input.ts` | パノラマの表示の持ち手(`PointerClaim`) | 6 |
| `renderer/app/mask-pano-rows.ts` | 一覧の行の純粋な組み立て(パノラマの欄・名前・要約・並び) | 7 |

変えるファイル(主なもの): `shared/be-core.ts`、`shared/mask-api.ts`、`shared/ipc.ts`(チャネル)、`preload/*`、`main/mask/mask-backend.ts`、`main/bundle/reader/project-ops.ts`・`reader-protocol.ts`、`main/mask/service-backend.ts`、`renderer/services/mask.service.ts`・`mask-preview.service.ts`・`hide-volume.service.ts`、`renderer/app/hide-volume-embed.ts`・`hide-volume-floating.ts`・`mask-panel.ts`・`viewport.ts`、`renderer/view/site-view-controller.ts`・`pano-view-controller.ts`、`i18n/ja.json`・`en.json`。

## タスク

### Task 1: データの通り道(読む・保存する・プレビューに渡す)

**Files:**
- Create: `src/shared/mask-pano.ts`、`test/shared/mask-pano.test.ts`
- Modify: `src/shared/be-core.ts`、`src/shared/mask-api.ts`、`src/main/mask/mask-backend.ts`、`src/main/bundle/reader/project-ops.ts`(と読み取りプロセスの通信の型)、`src/main/mask/service-backend.ts`、`src/shared/mask-service-api.ts`、preload、`src/renderer/services/mask.service.ts`、`src/renderer/services/mask-preview.service.ts`、それぞれの試験
- Docs: `detailed-design/mask-pano.md` §73.18(データの通り道)、`test-unit/mask-7.yml`

**Interfaces:**
- Produces:
  - `be-core.ts` から値で: `latLonOf`、`equirectDirection`、`rotateByQuat`、`normalizeMask2dShape`、`mask2dContains`、`unwrapLongitudes`、`enclosesPole`、`isSelfIntersecting`、`newMaskPanorama`(どれも core の `geometry` の入口にある)。型で: `Mask2d`、`Mask2dShape`、`Mask2dPanorama`、`Point2`。
  - `type MaskPanoValue = Omit<Mask2d, 'target'>`
  - `interface MaskPanoView { readonly id: string; readonly mask: MaskPanoValue; readonly imageId: number | null }`
  - `interface MaskPanoSave { readonly id: string; readonly mask: MaskPanoValue; readonly imageId: number | null }`
  - `type MaskPanoProblem = 'selfIntersect' | 'pole' | 'limit' | 'tooFew' | 'tooSmall' | 'lonSpan'`
  - `function maskPanoProblem(shape: Mask2dShape): MaskPanoProblem | null`(core の `normalizeMask2dShape` の誤りの符号を `selfIntersect`・`pole` に訳し、64・3・0.2° を足して見る。main とレンダラが同じものを使う)
  - `const MASK_PANO_MAX_POINTS = 64`、`MASK_PANO_MIN_SPAN_DEG = 0.2`、`MASK_MAX_MASKS2D = 10_000`
  - `MaskProjectView` の `ready` から `masks2dCount` を除き、`masks2d: readonly MaskPanoView[]` を足す
  - `mask:save` の引数を `(handle, volumes, masks2d: readonly MaskPanoSave[])` にする(断りの符号 `MASK_PANO_TARGET`・`MASK_PANO_INVALID`・`MASK_PANO_DUPLICATE`)
  - `maskPreview` の引数に `masks2d: readonly { id: string; shape: Mask2dShape; panorama: Mask2dPanorama }[]`(今のパノラマの分)を足す。main は `#extras` の `masks2d` をプレビューに使わない
  - `MaskService` に `readonly masks2d: Signal<readonly MaskPanoView[]>`、`savePano(next: readonly MaskPanoSave[]): Promise<boolean>`(3D の区画は今の値のまま一緒に送る)、`masks2dCount` は `masks2d().length` から作る。`exportBlock` に `'mask2dTarget'`(`imageId === null` のマスクがある)

- [ ] **Step 1: 失敗する試験を書く。** `maskPanoProblem` の表(矩形の幅 0.1° は `tooSmall`、0.2° は null、継ぎ目を跨ぐ `lonMin: 170, lonMax: -170` は null、多角形 65 点は `limit`、2 点は `tooFew`、蝶の形は `selfIntersect`、緯度 80° で経度を一周する形は `pole`)。main の保存: 読んだマスクを触らずに渡すと、ファイルの `masks2d` が読んだときと同じ(知らない項目を含めて `toEqual`)。新しいマスクは `imageId` から `target` が付く。引けない `imageId` は `MASK_PANO_TARGET` で断り、ファイルを書かない。読んだ `id` に違う `imageId` を付けても `target` は変わらない。レンダラへ渡す値に `target` が無い(`'target' in mask` が偽)。プレビュー: 添えた `masks2d` が `target` 付きでヘルパーへ渡り、別のパノラマの `imageId` のときは渡さない。
- [ ] **Step 2: 流して落ちるのを見る。**
- [ ] **Step 3: 作る。** 読むとき main が `target` → `imageId` を `mask-panos.ts` の一覧で引く。保存は読み取りプロセスの `ProjectFile.save` を「土台の `volumes` と `masks2d` を替えて書く」に広げる(`export` と知らない項目は土台のまま)。`MaskService` は `masks2d` を持ち、行・数・書き出しの理由に使う。区画の 2D の件数の行は Task 7 で替えるまで今の文のまま `masks2d().length` で出す。
- [ ] **Step 4: 試験を流して通るのを見る。** 4a・4b の試験(`mask-backend`・`project-ops`・`service-backend`・`mask.service`)を通す。
- [ ] **Step 5: 詳細設計 §73.18 と試験の一覧を書き、コミット。**

### Task 2: 形の操作と、画面 ↔ 緯度・経度

**Files:**
- Create: `src/shared/mask-pano-shape.ts`、`src/renderer/view/pano-mask-project.ts`、それぞれの試験
- Docs: §73.19(形の操作)

**Interfaces:**
- Consumes: Task 1 の `maskPanoProblem`・上限・`be-core` の値。
- Produces(どれも純粋。経度は度):
  - `rectFromCorners(a: Point2, b: Point2): Mask2dShape | null`(短い方の経度。幅が 0.2° 未満なら null。継ぎ目を跨げば `lonMin > lonMax`)
  - `type MaskPanoHandle = { kind: 'corner' | 'edge'; index: number } | { kind: 'vertex' | 'midpoint'; index: number } | { kind: 'body' }`
  - `maskPanoHandles(shape: Mask2dShape): readonly { handle: MaskPanoHandle; at: Point2 }[]`(矩形: 隅 0..3 = (latMin,lonMin)・(latMin,lonMax)・(latMax,lonMax)・(latMax,lonMin)、辺 i は隅 i と i+1 の間。多角形: 頂点と、閉じる辺を含む辺の中点)
  - `dragMaskPano(start: Mask2dShape, handle: MaskPanoHandle, from: Point2, to: Point2): { shape: Mask2dShape; inserted?: number } | { rejected: MaskPanoProblem }`(`from`→`to` の経度の差は呼ぶ側が連続の値で渡す。中点は頂点を足して `inserted` を返す。隅・辺は 0.2° で止める。`body` は緯度を ±90° に収まる所で止める)
  - `removeVertex(shape, index): Mask2dShape | { rejected: 'tooFew' }`、`rectToPolygon(shape): Mask2dShape`(隅 0..3 の順)
  - `outlineOf(shape): readonly Point2[]`(閉じた線。1° ごとに折る。矩形の経度の辺は `lonMin` から東へ)
  - `centerOf(shape): Point2`、`maskPanoDisplayName(index: number, name: string | undefined, t): string`、`nextMaskPanoNumber(names: readonly string[], prefix: string): number`
  - `screenToLatLon(cam: CloudCamera, pano: Pick<ViewPano, 'quaternion'>, x, y, w, h): Point2`、`latLonToScreen(cam, pano, p: Point2, w, h): [number, number] | null`(カメラの後ろは null)。`screenRayDir` と共役の四元数と `latLonOf` で作る

- [ ] **Step 1: 失敗する試験を書く。** 継ぎ目: `rectFromCorners([0,175],[10,-175])` が `lonMin 175, lonMax -175`(幅 10°)。隅のドラッグで継ぎ目を越えても幅が連続に変わり、反対側の 350° にならない。辺を対角の向こうへ引くと幅 0.2° で止まる。中点のドラッグで 64 点を越えると `limit`。頂点を動かして蝶の形になると `selfIntersect`。極に近い多角形の `body` を緯度 +5° 動かして極を囲めば `pole`。辺の経度の差が連続で 180° を越える移動は `lonSpan`。`outlineOf` の矩形 10° × 10° が 1° おきの点を持つ。`screenToLatLon` と `latLonToScreen` の往復が 1e-6° で戻る(向きを付けた四元数で)。画面の真ん中は、カメラの向きを局所へ回した緯度・経度。
- [ ] **Step 2: 流して落ちるのを見る。**
- [ ] **Step 3: 作る。** 判定と値は bundle-editor の `placement.ts`・`handles.ts`・`mask-ops.ts` から写し、連続の経度と 0.2° の止め方だけ変える。
- [ ] **Step 4: 試験を流して通るのを見る。**
- [ ] **Step 5: §73.19 と試験の一覧を書き、コミット。**

### Task 3: 置き方の状態機械

**Files:**
- Create: `src/renderer/view/pano-mask-tool.ts`、試験
- Docs: §73.20(置き方)

**Interfaces:**
- Consumes: Task 2 の `rectFromCorners`・`maskPanoProblem`。
- Produces:
  - `type PanoMaskDraft = { kind: 'rect'; phase: 'before' } | { kind: 'rect'; phase: 'corner'; first: Point2 } | { kind: 'polygon'; points: readonly Point2[] }`
  - `type PanoMaskToolEvent = { type: 'click'; at: Point2; onFirst: boolean; time: number; x: number; y: number } | { type: 'dblclick' } | { type: 'key'; code: 'Enter' | 'Backspace' | 'Escape' } | { type: 'panoChanged' }`
  - `stepPanoMaskTool(draft: PanoMaskDraft, e: PanoMaskToolEvent, last: { time: number; x: number; y: number } | null): { draft: PanoMaskDraft; placed?: Mask2dShape; rejected?: MaskPanoProblem; quit?: true; discarded?: true }`
  - `PANO_MASK_CLOSE_PX = 8`(最初の点で閉じる)、`DOUBLE_CLICK_MS = 400`・`DOUBLE_CLICK_PX = 3` は `measure-tool.ts` のものを使う

- [ ] **Step 1: 失敗する試験を書く。** 矩形: 2 回のクリックで `placed`。2 回目が 0.2° 未満なら `rejected: 'tooSmall'` で `corner` のまま。多角形: 3 点の後の `onFirst` クリックで閉じる、2 点では閉じない。ダブルクリックの 2 回目は点を足さずに閉じる(3 点以上)。Enter で閉じる。Backspace で最後の点を消し、0 点で `before` の形(多角形は空の点)に戻る。Esc は `quit`。65 点目は `limit` で足さない。自己交差の点は `selfIntersect` で足さない。閉じたら極を囲むときは `pole` で閉じない。`panoChanged` は点があれば `discarded` で置く前に戻し、点が無ければ何も起きない。
- [ ] **Step 2: 流して落ちるのを見る。**
- [ ] **Step 3: 作る。**
- [ ] **Step 4: 試験を流して通るのを見る。**
- [ ] **Step 5: §73.20 と試験の一覧を書き、コミット。**

### Task 4: セッションと排他

**Files:**
- Create: `src/renderer/services/mask-pano-session.ts`、試験
- Modify: `src/renderer/services/hide-volume.service.ts`、`src/renderer/app/hide-volume-embed.ts`・`hide-volume-floating.ts`、`src/renderer/services/mask.service.ts`、試験
- Docs: §73.21(セッション)。スペースクリアの詳細設計 §62.28 に「よそのセッション」の段を足す(`hide-volume-guest.md`)

**Interfaces:**
- Consumes: Task 1 の `MaskService.masks2d`・`savePano`、Task 2・3 の関数。
- Produces:
  - `hide-volume.service.ts`: `interface HideForeignSession { readonly key: string; readonly section: RightSectionId; readonly title: Signal<string>; readonly body: Type<unknown>; cancel(): void; view(): void }`、`HideVolumeService.foreign: Signal<HideForeignSession | null>`、`startForeign(s: HideForeignSession): boolean`(`canStart()` が偽なら偽)、`endForeign(s: HideForeignSession): void`。`canStart` は `foreign() !== null` で偽。§62.4.9 の終わる契機(計測を始める・道具を選ぶ・サイトの切り替え・閉じる・インスタンスの切り替え)で `foreign()?.cancel()` を呼ぶ。`editing` は替えない(スペースクリアの見せ方を変えないため)
  - 宿: `session() !== null` の代わりに「`session()` か `foreign()`」で出す。`foreign` のときは、題を `foreign.title()`、中身を `foreign.body`(`placeGuestAttributes` と同じ置き方)、× を `foreign.cancel()`、題のダブルクリックを `foreign.view()` にする
  - `class MaskPanoSession`(signal): `kind: 'create' | 'edit'`、`imageId: Signal<number | null>`(描く先。1 つ目の点で決める)、`draft: Signal<PanoMaskDraft>`、`shape: Signal<Mask2dShape | null>`、`mode: Signal<'move' | 'shape' | 'attributes'>`(既定 `shape`)、`name`、`panorama: Signal<Mask2dPanorama>`、`selected: Signal<number | null>`、`notice: Signal<MaskPanoProblem | 'panoChanged' | 'saveFailed' | null>`、`away: Signal<boolean>`(置いた後で今のパノラマが描く先でない)、`saveBlock: Signal<'notPlaced' | 'invalid' | 'nameEmpty' | 'nameTooLong' | null>`
  - `MaskService.startPanoCreate(kind: 'rect' | 'polygon'): boolean`(パノラマの表示でないときは偽)、`startPanoEdit(id: string): Promise<boolean>`(描く先のパノラマへ `PanoViewService.open` してから始める。開けなければ偽)、`panoSession: Signal<MaskPanoSession | null>`、`effectiveMasks2d: Signal<readonly MaskPanoView[]>`(保存した値 + セッションの途中の形。プレビューと塗りが読む)
  - パノラマが替わったとき(`PanoViewService.kind`・`current().imageId`): 置いている途中なら `stepPanoMaskTool(…, { type: 'panoChanged' })`。置いた後なら `away` を立てる。戻れば下ろす
  - [保存]: 名前は前後の空白を除いて 1〜100 文字(スペースクリアと同じ)。編集は名前・形・処理のうち変えた項目だけを読んだ値へ当て、ほかの項目は残す。断られたら `notice: 'saveFailed'` でセッションを続ける

- [ ] **Step 1: 失敗する試験を書く。** パノラマのマスクのセッションの間、`HideVolumeService.canStart()` が偽で、スペースクリアの「追加」とマスクの 3D の「追加」が始まらない。スペースクリアのセッションの間、`startPanoCreate` が偽。計測の道具を選ぶと `foreign.cancel()` が呼ばれる。置いている途中にパノラマが替わると点が捨てられ、`notice` が `panoChanged`。置いた後に替わると `away` が真で形は残る。編集の保存で、名前を触らなかった名前の無いマスクに `name` が書かれない。知らない項目が残る。保存の失敗でセッションが残る。スペースクリアの試験(`hide-volume.service`・宿)は直さずに通る。
- [ ] **Step 2: 流して落ちるのを見る。**
- [ ] **Step 3: 作る。**
- [ ] **Step 4: 試験を流して通るのを見る。**
- [ ] **Step 5: §73.21・§62.28 の段と試験の一覧を書き、コミット。**

### Task 5: 操作パネルの中身

**Files:**
- Create: `src/renderer/app/mask-pano-ops.ts`、試験
- Modify: `src/renderer/app/mask-attributes.ts`(パノラマの処理の欄を部品として切り出し、3D の区画とパノラマのマスクで共有する。3D の見た目は変えない)、`i18n/ja.json`・`en.json`
- Docs: §73.22(操作パネル)

**Interfaces:**
- Consumes: Task 4 の `MaskPanoSession`。
- Produces: `sv-mask-pano-ops`(`HideForeignSession.body` に渡す部品)。上から、モードの欄(スペースクリアの `HIDE_MODE_SHORTCUTS`・アイコン・文言をそのまま使う。回転・再配置は押せない姿で理由「パノラマのマスクでは使えません」。置く前は 5 つとも押せず「形を置くと選べます」)、案内文、知らせの行、形の欄(矩形で形状編集のとき「領域をポリゴンにする」、多角形で形状編集のとき「選んだ点を削除」)、属性編集のとき名前とパノラマの処理(方式は「ぼかす / モザイク / べた塗り」だけ)、`away` のとき「このマスクは別のパノラマにあります」と[そのパノラマへ戻る]、[キャンセル][保存](押せない理由はツールチップ)
- 文言(日本語): 題「パノラマのマスクを追加」「パノラマのマスクを編集」。案内文(置く前・矩形)「パノラマの上で、矩形の 1 つ目の隅をクリックし、続けて対角の隅をクリックします。Esc でやめます。」、(置く前・多角形)「パノラマの上で、頂点を順にクリックします。最初の点のクリック・ダブルクリック・Enter で閉じます。Backspace で最後の点を消します。」、(置いた後)「ハンドルで形を整えます。移動のモードでは形の中をドラッグして動かします。」。知らせ: `selfIntersect`「辺が交わる形にはできません」、`pole`「極を囲む形にはできません」、`limit`「頂点は 64 個までです」、`tooFew`「頂点は 3 個より少なくできません」、`tooSmall`「幅が狭すぎます(0.2° 以上)」、`lonSpan`「辺が長すぎます(経度の差を 180° 未満にしてください)」、`panoChanged`「パノラマを移ったので、置いた点を捨てました」、`saveFailed`「保存できませんでした」。英語は同じ意味で書く

- [ ] **Step 1: 失敗する試験を書く。** 置く前はモードが 5 つとも押せない。置いた後、回転・再配置だけが押せず、理由がツールチップに出る。矩形で「領域をポリゴンにする」が出て、押すと 4 点の多角形になる。属性編集で方式が 3 つ。`away` で戻るボタンが出て、押すと描く先のパノラマを開く。[保存]の押せない理由の順(置く前 → 形 → 名前)。3D の区画の属性の欄の試験は直さずに通る。
- [ ] **Step 2: 流して落ちるのを見る。**
- [ ] **Step 3: 作る。** 見た目は `hide-volume-ops-panel.ts` のクラスと値を使い、新しい色・大きさを足さない。
- [ ] **Step 4: 試験を流して通るのを見る。**
- [ ] **Step 5: §73.22 と試験の一覧を書き、コミット。**

### Task 6: 写真の上の見せ方と入力

**Files:**
- Create: `src/renderer/view/pano-mask-layer.ts`、`src/renderer/view/pano-mask-input.ts`、試験
- Modify: `src/renderer/view/site-view-controller.ts`(パノラマの持ち手の列に載せる口)、`src/renderer/view/pano-view-controller.ts`(層の置き場、拡大鏡を出す条件)、`src/renderer/app/viewport.ts`(配線)
- Docs: §73.23(見せ方と入力)

**Interfaces:**
- Consumes: Task 2 の `screenToLatLon`・`latLonToScreen`・`outlineOf`・`maskPanoHandles`・`dragMaskPano`、Task 3 の `stepPanoMaskTool`、Task 4 の `MaskPanoSession`・`MaskService.effectiveMasks2d`、4b の重ね表示の入切(`MaskPreviewService` の `overlay`)。
- Produces:
  - `SiteViewController.usePanoMask(input: PointerClaim & { active(): boolean }): () => void`(パノラマの表示の持ち手の列の先頭に入れる。外す関数を返す)
  - `PanoMaskLayer.update(state: { pano: ViewPano | null; masks: readonly { id: string; shape: Mask2dShape; editing: boolean; outlined: boolean; hover: boolean }[]; draft: { points: readonly Point2[]; cursor: Point2 | null; invalid: boolean } | null; handles: readonly { at: Point2; selected: boolean; kind: MaskPanoHandle['kind'] }[]; fill: boolean })`
  - 持ち手: 置く前と置いている間は、左のクリック(3 px 以内)を `stepPanoMaskTool` へ渡し、ダブルクリック・Enter・Backspace・Esc を受ける。置いた後は、形状編集のモードでハンドル(12 px)、移動のモードで形の中の押下を取り、ドラッグで `dragMaskPano` を当てる(移動は描画のフレームごとに高々 1 回。Esc でそのドラッグを取り消す。pointercancel で押した時の形へ戻す)。ハンドル・形の中に当たらない押下は取らない(見回し・印のクリックのまま)。Delete / Backspace は選んだ頂点を消す。`away` の間は何も取らない
  - 拡大鏡: 置く前と置いている間も出す(計測の道具を選んでいる間と同じ)
  - 輪郭: 今のパノラマに付いたマスクだけ。線は 3D の区画の輪郭と同じ橙・太さ。行に載せたマスクと編集中のマスクは強調。行の目が切のマスクは出さない(編集中は出す)。置いている間の線は、置いた辺を実線、最後の点 → カーソル と カーソル → 最初の点 を破線、受け付けない位置なら赤。最初の点で閉じられる位置なら最初の点のハンドルを大きく出す
  - 塗り: `fill` が真のとき、正距円筒 1,024 × 512 の RGBA を `mask2dContains` で作り、写真の球の内側の面(`PanoOverlay` と同じ半径の比・renderOrder −9・depthTest 切)に貼る。形が替わったら作り直す(ドラッグの間は描画のフレームごとに高々 1 回)

- [ ] **Step 1: 失敗する試験を書く。** 持ち手: 置く前の 3 px 以内のクリックで 1 つ目の点が置かれ、4 px 動いた押下は取らない。ハンドルの 12 px の内で押下を取り、外では取らない。移動のモードで形の外の押下を取らない。Esc でドラッグ前の形へ戻る。`away` の間は押下を取らない。`usePanoMask` の外す関数で列から消える。層: 輪郭の点が `outlineOf` を四元数で回した向きに載る。塗りの画素が `mask2dContains` と合う(継ぎ目を跨ぐ矩形の両端の列)。`fill` が偽なら塗りの面を出さない。
- [ ] **Step 2: 流して落ちるのを見る。**
- [ ] **Step 3: 作る。** 輪郭の層は `PanoOverlay` の置き方(`setPano`・`place`)に合わせる。`pano-view-controller.ts` と `site-view-controller.ts` に足すのは口と配線だけにし、中身は新しいファイルに置く。
- [ ] **Step 4: 試験を流して通るのを見る。** スペースクリアのパノラマの表示の試験と、計測の試験は直さずに通る。
- [ ] **Step 5: §73.23 と試験の一覧を書き、コミット。**

### Task 7: 区画「マスク」(追加のメニュー・一覧・書き出しの理由)

**Files:**
- Create: `src/renderer/app/mask-pano-rows.ts`、試験
- Modify: `src/renderer/app/mask-panel.ts`、`src/renderer/app/mask-ui.ts`、`i18n/ja.json`・`en.json`、試験
- Docs: §73.24(区画)

**Interfaces:**
- Consumes: Task 1 の `masks2d`・`exportBlock`、Task 4 の `startPanoCreate`・`startPanoEdit`、4b の `maskHitRows` のパノラマの書き方、`PanoViewService.open(imageId, { look })`・`panos()`・`all()`。
- Produces:
  - 「追加 ▾」: `mask-add` を押すとメニューを開き、`mask-add-volume`(「区画(3D)」。今の `add()`)、`mask-add-pano-rect`(「パノラマに描く(矩形)」)、`mask-add-pano-polygon`(「パノラマに描く(多角形)」)を出す。パノラマの 2 つは、点群の表示では押せず「パノラマの表示で使えます」。メニューの見た目は SiteVantage の今のドロップダウン(区画のコマンドバーにあるもの。無ければ `sv-view-menu` の項目の見た目)に合わせる
  - `maskPanoRows(masks: readonly MaskPanoView[], ctx): readonly MaskPanoRow[]`、`MaskPanoRow { id; name; summary; pano: { kind: 'ok'; label: string } | { kind: 'missing' } | { kind: 'hidden' }; canOpen: boolean }`
  - 一覧: 3D の区画の後に見出し「パノラマのマスク」(1 件以上のときだけ)。行はチェック・名前・要約(「ぼかす 1.0°」「べた塗り」など)・パノラマの欄・輪郭の目・編集のボタン。`data-testid` は `mask-pano-row`。今の件数の 1 行(`mask-masks2d`)は消す
  - 行のダブルクリック: `canOpen` なら描く先を開き、`centerOf` の向き(四元数で回した向きの yaw・pitch)を向く。編集のボタン: `startPanoEdit(id)`。`canOpen` が偽なら、ダブルクリックと編集を押せない
  - 名前の絞り込み・並び・すべて・表示・隠す・削除は、3D の区画とパノラマのマスクを合わせた全体に効く。削除の確認の件数も合わせた数。削除は `savePano` と 3D の区画の保存を 1 回の `mask:save` にまとめる
  - 書き出しの理由 `mask2dTarget` のツールチップ「パノラマが見つからないマスクがあります」

- [ ] **Step 1: 失敗する試験を書く。** メニューの 3 項目と、点群の表示でパノラマの 2 つが押せないこと。見出しは 0 件で出ない。名前の無いマスクの表示の名前が「パノラマのマスク 1」。見つからない・表示していない行の欄の文と、ダブルクリック・編集が押せないこと(チェックと削除はできる)。絞り込みが両方に効く。まとめての削除で、両方が 1 回の保存で消える。見つからないマスクがあると「書き出し…」が押せない。
- [ ] **Step 2: 流して落ちるのを見る。**
- [ ] **Step 3: 作る。**
- [ ] **Step 4: 試験を流して通るのを見る。** 4a・4b の区画の試験を通す(件数の行を消した所だけ書き直し、ID を報告に挙げる)。
- [ ] **Step 5: §73.24 と試験の一覧を書き、コミット。**

### Task 8: E2E・設計書と計画書のまとめ

**Files:**
- Create: `e2e/mask-pano.spec.ts`、`docs/features/site-vantage/test-functional/mask-pano.yml`
- Modify: `docs/features/site-vantage/functional-design/mask.md`(§73.12 から、§73.7 の表に行を足す)、`requirements/mask.md`(REQ-1231・AC-1862 から)、試験の一覧の索引、`docs/integration-step4-design.md`(状態の行と §10 に段 4c の行)、`docs/integration-plan.md`(§3・§4・§6)、この計画書の最後(「設計との対応」)
- E2E を流す(この依頼書が言う): `e2e/mask-pano.spec.ts`、`e2e/mask.spec.ts`、`e2e/mask-preview.spec.ts`、スペースクリアの E2E(main と比べて変わらないこと)

**Interfaces:**
- Consumes: Task 1〜7 の全部。4a の見本の bundle(段が 4 つで大きさが 2 倍ずつのもの)。

- [ ] **Step 1: E2E を書く(FT-5065 から)。** 見本の bundle をパノラマの表示で開き、(a) 「追加 ▾」→「パノラマに描く(矩形)」で 2 回クリックし、名前を替えて保存すると行が出る。開き直しても残る。(b) 多角形を 4 点置いて Enter で閉じ、保存する。(c) 行のダブルクリックで描く先のパノラマへ移る。(d) 書き出して、レポートの `masks2d` に 2 件が載り、`panoramas` が 1。(e) 置いている途中に別のパノラマへ移ると、点が捨てられ知らせが出る。(f) パノラマのマスクのセッションの間、スペースクリアの「追加」が押せない。(g) 点群の表示では「パノラマに描く」が押せない。
- [ ] **Step 2: E2E を流す。** スペースクリアの E2E は、main(`a8a7a509` の時点)で落ちていた 7 件と同じ所・同じ値で落ちるほかは通ること。
- [ ] **Step 3: 機能設計・要件・試験の一覧・設計の §10・計画書の §3/§4/§6 を書く。** 設計の §10 には、§5.11 と違えた所(あれば)を「段 4c」の行で足す。
- [ ] **Step 4: 型検査・単体試験・ビルドを通し、コミット。**

## 設計との対応

| 設計 §5.11 の段落 | タスク | 単体試験 | 機能試験 |
|---|---|---|---|
| 決めの元にしたもの(持ち込まない操作・正距円筒の 1 枚に載せる) | 2・6 | UT-9656・UT-9693 | — |
| 入口(「追加 ▾」の 3 項目、パノラマの表示だけ、右クリックは変えない、押せない条件) | 7 | UT-9699 | FT-5065・FT-5066・FT-5071 |
| 置き方(2 回のクリックの矩形、多角形の閉じ方、3 px・400 ms、Backspace・Esc、受け付けない点、拡大鏡、置いた後は形状編集) | 2・3・6 | UT-9649・UT-9657〜UT-9660・UT-9683・UT-9684・UT-9690・UT-9692・UT-9696 | FT-5065・FT-5066 |
| 整える(移動・回転と再配置を押せない・形状編集・属性編集、12 px、ドラッグ中の受け付けない形と Esc、裏返らない、地図と点群に出さない) | 2・5・6 | UT-9650〜UT-9653・UT-9670・UT-9677・UT-9679・UT-9680・UT-9685〜UT-9689・UT-9697 | FT-5065(属性編集の名前) |
| パノラマを移ったとき(置いている途中は捨てて知らせ、置いた後は away と[そのパノラマへ戻る]、描く先は 1 つ目の点) | 3・4・5・6 | UT-9660・UT-9664・UT-9681・UT-9688 | FT-5069 |
| 一覧(見出しと行、ダブルクリックで中心を向く、編集は移ってから、見つからない・表示していない行、全体に効く操作、名前の無いマスク) | 2・4・7 | UT-9654・UT-9655・UT-9669・UT-9698・UT-9700〜UT-9702・UT-9704 | FT-5065・FT-5067 |
| 属性(方式 3 つ、強さと色は 3D と同じ、既定の名前と処理、写るパノラマの一覧を出さない) | 4・5 | UT-9663・UT-9666・UT-9680 | FT-5065(既定の名前・ぼかす) |
| 画面での見せ方(輪郭・行の目・強調、塗り、プレビューにセッションの途中の形) | 1・4・6 | UT-9648・UT-9668・UT-9674・UT-9675・UT-9690〜UT-9693・UT-9695 | FT-5066(頂点が押した位置に写る) |
| データ(imageId と target、触っていないマスクをそのまま、main の確かめ、見つからないマスクで書き出しを押せない) | 1・7 | UT-9640〜UT-9647・UT-9665〜UT-9667・UT-9703 | FT-5065(ファイルの masks2d と起こし直し)・FT-5068(レポートの masks2d) |
| 同時に 1 つ(スペースクリア・3D の区画との排他、終わる契機、宿) | 4 | UT-9661〜UT-9663・UT-9671〜UT-9673・UT-9676 | FT-5070 |
| 4c で作らないもの | (作っていない) | — | — |
| 確かめ(E2E・スペースクリアが変わらないこと) | 8 | — | FT-5065〜FT-5071、`mask.spec.ts`・`mask-preview.spec.ts`・`hide-volume*.spec.ts`(`docs/integration-plan.md` §4.12) |

計画と違えた所は、設計 §10 の「段 4c」の行(操作パネルの並び R10、領域をポリゴンにする R8、プレビューを出す間 R9、行のダブルクリックの視野角ほか)。
