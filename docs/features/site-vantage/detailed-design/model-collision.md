<!-- detailed-design.md のパーツ(§61 3D モデルと点群の干渉チェック)。節番号(§)は通し番号。目次: ../detailed-design.md -->

## 61. 3D モデルと点群の干渉チェック

機能設計は functional-design.md §61。移植元は mmview2 の `carryin-route/point-cloud-collision/point-judge.ts`(`createPointJudge`・`reservoirPush`)・`point-cloud-collision.service.ts`(`applyMarginToLocalBox`・`getTightBoundingBoxLocal`)・`collision-check-config.ts`(`COLLISION_CHECK_CONFIG`)・`interfaces/point-cloud-metadata.interface.ts`(`DEFAULT_GROUND_MARGIN_METERS`)・`model-collision-settings-store.service.ts`(`DEFAULT_MODEL_COLLISION_SETTINGS`)と、`carryin-route/model-collision-panel.ts` の操作と文言。単体試験は `test-unit/model-collision.yml`(UT-6800〜UT-6849)の `design_ref` が本章の § を指す。

### 61.1. ファイル構成

| ファイル | 区分 | 中身 |
|---|---|---|
| `src/renderer/model-collision/collision-judge.ts` | 新規 | 条件の既定値と定数、数値の受け方、箱の余裕、判定の箱、ノードの交わり、点の判定、抽出の保持(§61.2〜§61.4)。three も Angular も知らない |
| `src/renderer/model-collision/collision-run.ts` | 新規 | 1 回の判定の実行 `runCollision`(§61.5)。`FullResReader` を判定の箱の交わりで走らせ、読めないノードを数える。Angular を知らない |
| `src/renderer/model-collision/collision-summary.ts` | 新規 | 結果の要約の行 `collisionSummaryLines`(§61.8) |
| `src/renderer/services/model-collision.service.ts` | 新規 | 干渉チェックの状態と操作、結果を捨てる契機、層への写し(§61.6) |
| `src/renderer/view/model3d/collision-points.ts` | 新規 | 干渉した点の組の three のオブジェクト(§61.7) |
| `src/renderer/view/model3d/model3d-layer.ts` | 変更 | 干渉した点の組の差し替えと表示、「モデルを非表示」の隠し(§61.7) |
| `src/renderer/app/model3d/model-collision-panel.ts` | 新規 | 区画の「干渉チェック」の枠(§61.8) |
| `src/renderer/app/model3d/model3d-panel.ts` | 変更 | 操作パネルの下に枠を置く |
| `src/renderer/app.config.ts` | 変更 | `ModelCollisionService` の生成と、場面・サイトの変化を渡す effect(§61.6.3) |
| `src/renderer/i18n/{ja,en}.json` | 変更 | 名前空間 `model3d.collision`(§61.8) |
| `src/main/**`・`src/shared/bridge-api.ts`・`src/preload/**` | 変更なし | 点は既存の `cloud:read-hierarchy`・`cloud:read-node` で読む(機能設計 §61.1) |
| `e2e/model-collision.spec.ts` | 新規 | 正常系の E2E(偽 IVION) |

### 61.2. 定数と条件(`collision-judge.ts`)

値の出所は mmview2 の次の定数で、写した値を変えない。

| 名前 | 値 | 出所 |
|---|---|---|
| `DEFAULT_COLLISION_CONDITIONS.groundMargin` | 0.05 | mmview2 `DEFAULT_GROUND_MARGIN_METERS`(`DEFAULT_MODEL_COLLISION_SETTINGS.groundMargin`) |
| `DEFAULT_COLLISION_CONDITIONS.boxMargin` | 0 | mmview2 `DEFAULT_MODEL_COLLISION_SETTINGS.bboxMargin` |
| `DEFAULT_COLLISION_CONDITIONS.excludeBottom` | false | mmview2 `DEFAULT_MODEL_COLLISION_SETTINGS.excludeBottom` |
| 地面の余裕を当てる | 常に当てる(0 でも底面ちょうどの点を除く) | mmview2 `COLLISION_CHECK_CONFIG.ignoreGroundBandEnabled: true` |
| `COLLISION_DRAW_MAX` | 200,000 | 2026-11-06 の前提(mmview2 の `maxPointsPerRequest: 600` は写さない) |
| `COLLISION_BUDGET_BYTES` | 256 MiB | 体積の読み取りの既定 `VOLUME_IN_FLIGHT_BYTES` と同じ |
| ノードの上限 | なし | 2026-11-06 の前提(mmview2 の `maxNodesPerDataset: 256` は写さない) |

```ts
export interface CollisionConditions {
  readonly groundMargin: number; // m、0 以上
  readonly boxMargin: number;    // m、有限
  readonly excludeBottom: boolean;
}
```

- `parseGroundMargin(raw: string): number | null`: `Number.parseFloat` が有限で 0 以上なら値(−0 は 0)、他は null(mmview2 `setGroundMargin`)。
- `parseBoxMargin(raw: string): number | null`: 有限なら値、他は null(mmview2 `setBboxMargin`)。

### 61.3. 判定の箱

```ts
export interface CollisionPose {
  readonly position: Vec3;
  readonly quaternion: readonly [number, number, number, number]; // x, y, z, w
  readonly scale: Vec3;
}
export interface JudgeBox {
  readonly origin: Vec3;          // J の原点 = 外側の位置 t(サイト座標)
  readonly rotation: readonly number[]; // 3×3 の行優先。サイト − t = R · J
  readonly box: Box3;             // J の箱(余裕を当てた後)
  readonly groundTop: number;     // J の z がこれ以下の点を除く(= box.min[2] + groundMargin)
}
```

- `applyBoxMargin(box, margin, excludeBottom): Box3`: mmview2 `applyMarginToLocalBox` の写し。margin が有限でないか 0 なら写しをそのまま返す。x・y の両側と z の上に margin を足し、`excludeBottom` でなければ z の下にも足す。最小が最大を越えた軸は両方を中点にする。
- `scaledBox(local: Box3, scale: Vec3): Box3`: 成分ごとに `local × scale` の 2 つの値の小さいほうを最小、大きいほうを最大にする。
- `quaternionMatrix(q): number[]`: 単位化したクォータニオンの回転行列(行優先 9 項)。長さが 0 なら単位行列。
- `judgeBox(local, pose, cond): JudgeBox | null`: local が null か空(どれかの軸で最小 > 最大)か非有限なら null。`applyBoxMargin(scaledBox(local, pose.scale), cond.boxMargin, cond.excludeBottom)` を J の箱とし、`groundTop = box.min[2] + cond.groundMargin`。
- `boxSize(judge): Vec3`: J の箱の 3 辺の長さ。

### 61.4. 交わりと点の判定

- `judgeCorners(judge): Vec3[]`: J の箱の 8 隅のサイト座標(`t + R · c`)。
- `boxFilter(judge): NodeFilter`: ノードの箱をサイトへ移した外接箱 A(`FullResReader` が渡す)について、(1) 判定の箱の 8 隅の外接箱と A が重ならない、(2) A の 8 隅を J へ移した値が J の箱のどれかの軸で完全に外にある、のどちらかなら null、そうでなければ 1 を返す。境で接するだけなら交わるとする。
- `nodeToJudge(judge, matrix: AffineMatrix12, nodeMin: Vec3): number[]`: ノードの相対の位置 l から J への 3×4 の行列 `Rᵀ · (S · (nodeMin + l) − t)` を倍精度で合わせた 12 項(行優先)。S はデータセット → サイトの行列。
- `judgePoints(positions, toJudge, judge, sampler): number`: 3 つずつ l を読み、`j = toJudge · [l, 1]` が J の箱の中(境を含む)で `j.z > groundTop` の点を干渉とし、`R · j`(t からの相対のサイト座標)を `sampler.push` に渡す。干渉した点の数を返す。順は mmview2 `createPointJudge` と同じ(内包 → 地面の余裕 → 保持)。
- `HitSampler`(mmview2 `reservoirPush` の写し。保持の上限 k、乱数 `random(): number` を受ける): `push(x, y, z)` は数を 1 足し、保持が k 未満なら末尾へ、そうでなければ `j = floor(random() × 数)` が k 未満のとき j 番目を置き換える。保持は `Float32Array(3k)` に詰める。`count` は押した数、`positions()` は保持した分の写し(長さ `3 × min(count, k)`)、`sampled` は `count > k`。

### 61.5. 実行(`collision-run.ts`)

```ts
export interface CollisionRunInput {
  readonly sources: readonly FullResSource[];
  readonly judge: JudgeBox;
}
export interface CollisionResult {
  readonly hits: number;               // 干渉した点の数
  readonly shown: Float32Array;        // 描く点(t からの相対のサイト座標)
  readonly origin: Vec3;               // = judge.origin
  readonly sampled: boolean;
  readonly size: Vec3;                 // boxSize(judge)
  readonly nodes: number;              // 読んだノード(読めないノードを含まない)
  readonly points: number;             // 判定した点の数
  readonly unreadable: number;         // 読めない・復号できないノード
  readonly elapsedMs: number;
}
export type CollisionOutcome =
  | { readonly ok: true; readonly result: CollisionResult }
  | { readonly ok: false; readonly reason: 'hierarchy' | 'invalid' | 'aborted' };
export interface CollisionProgress { readonly stage: 'hierarchy' | 'points'; readonly done: number; readonly total: number; readonly points: number }
export interface CollisionRunDeps {
  readonly loadProxy: FullResDeps['loadProxy'];
  readonly readNodeBytes: FullResDeps['readNodeBytes'];
  readonly decode: FullResDeps['decode'];
  readonly sleep: FullResDeps['sleep'];
  readonly now: () => number;
  readonly random: () => number;
}
export function runCollision(input, deps, signal, progress: (p: CollisionProgress) => void, drawMax = COLLISION_DRAW_MAX): Promise<CollisionOutcome>;
```

- `FullResReader` を `boxFilter(judge)`・`budgetBytes: COLLISION_BUDGET_BYTES` で作り、`retained` は常に null(表示の写しを使わない)、共有の予算は持たない(`reserve` は常に真)。
- 読めないノードの扱い: `readNodeBytes` の結果が失敗で種別が `aborted`・`busy` でなければ、読めないノードに数えて長さ 0 の印のバイト列を成功として返す。`decode` は印のバイト列なら点 0 の復号を返し、失敗(`aborted` を除く)も読めないノードに数えて点 0 を返す。点 0 のノードは受け手で数えない(`nodes` に足さない)。
- 受け手 `sink(node)`: `nodeToJudge(judge, sources[node.dataset].matrix, node.nodeMin)` を求めて `judgePoints` を呼び、`nodes`・`points` を足す。判定の後に `await` を挟まず真を返す(読み取りの待ち行列が次のノードを進める)。
- 進み具合: 読み取りの進捗を、階層の段階は塊の数(`chunksDone`・`chunksTotal`)、点の段階は渡した点の数と見積もり(`pointsSent`・`estimate`)で返す。`points` は判定した点の数。
- 失敗: `plan` と `read` が投げる `ReadFailure` を `failureOf` で読み、`aborted` は `aborted`、`invalid` は `invalid`、`read`(proxy の読み込みの失敗)は `hierarchy` とする。
- 処理の時間は `now()` の差。

### 61.6. 状態(`model-collision.service.ts`)

#### 61.6.1. 口

```ts
export type CollisionState = 'idle' | 'running' | 'done' | 'failed';
export type CollisionBlocked = 'hidden' | 'loading' | 'noShape' | 'preparing' | null;
export interface CollisionLayerPort {
  localBox(id: string): { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } } | null;
  setCollisionPoints(origin: Vec3 | null, positions: Float32Array | null): void;
  setCollisionPointsVisible(visible: boolean): void;
  setCheckHidden(id: string | null): void;
}
export interface ModelCollisionDeps {
  readonly selected: () => SceneRow | null;
  readonly layer: () => CollisionLayerPort | null;
  readonly sources: () => FullResSource[];
  readonly ready: () => boolean;
  readonly run: typeof runCollision 相当(input, signal, progress) => Promise<CollisionOutcome>;
}
```

signal: `conditions`・`state`・`progress`・`result`・`failure`(`'hierarchy' | 'invalid' | null`)・`targetId`・`showPoints`(既定 真)・`hideModel`(既定 偽)。`blocked` は computed で、選んだ行が無ければ `hidden`、`!visible` で `hidden`、`load !== 'ready'` で `loading`、層の `localBox` が null で `noShape`、`!ready()` で `preparing`、それ以外 null。

#### 61.6.2. 操作

- `run()`: 判定中か `blocked` が null でなければ何もしない。前の結果を捨て(§61.6.3 の `discard`)、選んだ行の `transformOf(working)` と層の `localBox` から `judgeBox` を作る(null なら `noShape` として何もしない)。行の署名(§61.6.3)を控え、`AbortController` を作って `state = running` にし、`deps.run` を待つ。応答の時点で世代が替わっていれば捨てる。成功なら `result` を置き、層へ `setCollisionPoints(origin, shown)`・`setCollisionPointsVisible(showPoints)`・`setCheckHidden(hideModel ? id : null)` を写して `done`。失敗は `failure` を置いて `failed`、`aborted` は `idle`。
- `cancel()`: 判定中なら世代を進めて中止し、`idle` へ。
- `clear()`: `discard()`。
- `setGroundMargin(raw)`・`setBoxMargin(raw)`・`setExcludeBottom(b)`: 受けた値だけ条件へ入れ、`discard()`(判定中なら中止)。
- `setShowPoints(b)`・`setHideModel(b)`: signal を替え、結果があれば層へ写す。`hideModel` は結果が無い間は層へ写さない。

#### 61.6.3. 結果を捨てる契機

- 行の署名: `selectedId`・行の `visible`・`load`・`JSON.stringify(transformOf(working))`・層の中身が替わったことを表す読み込みの回数(`load` の遷移で足りる)。
- `sceneChanged()`: 判定中か結果ありのとき、今の署名が控えた署名と違えば `discard()`。`app.config.ts` の effect が `Model3dSceneService.rows()` と `selectedId()` の変化で呼ぶ。
- `siteChanged()`: `discard()`。effect が `SiteService.openHandle()` の変化で呼ぶ。
- `discard()`: 判定中なら中止し、`result`・`failure`・`progress` を null にし、層へ `setCollisionPoints(null, null)`・`setCheckHidden(null)` を写して `idle`。`hideModel` は偽に戻す。`showPoints` は保つ。

### 61.7. 干渉した点の描画

- `collision-points.ts`: `COLLISION_POINTS_NAME = 'sv-model3d-collision'`、`COLLISION_POINT_COLOR = 0xff0000`、`COLLISION_POINT_SIZE_PX = 4`、`COLLISION_RENDER_ORDER = 1100`(`OVERLAY_RENDER_ORDER` より後)。`createCollisionPoints(origin, positions)`: `BufferGeometry` の位置へ positions を入れた `Points`(`PointsMaterial`: 色・大きさ・`sizeAttenuation` 偽・`transparent` 真・`depthTest` 偽・`depthWrite` 偽)、位置を origin、`raycast` を空、`frustumCulled` 偽。
- `Model3dLayer`:
  - `setCollisionPoints(origin, positions)`: 前の組を外して解放し、positions が null か長さ 0 なら置かない。組は層の根の直下(`models` の外。拾う口と遠平面の箱は辿らない)に置き、表示は `#collisionVisible` に従う。描き直しを頼む。
  - `setCollisionPointsVisible(visible)`: 覚えて、組があれば `visible` を替える。
  - `collisionPointCount()`: 置いている組の点の数(無ければ 0)。`collisionPointsShown()`: 組を置いていて見えるか。区画の `data-drawn`(見えていれば点の数、そうでなければ 0)と単体試験が読む。
  - `setCheckHidden(id)`: 隠すモデルを 1 つ覚える(null で解く)。モデルの見え方は `outer.visible = 表示の要求 ∧ id でない` とし、`setVisible` は表示の要求を覚えてから同じ式で当てる。補助の表示も同じ。遠平面の箱を求め直させる。`clear()`・`remove(id)` で覚えた id が消えたら解く。

### 61.8. 区画(`model-collision-panel.ts`)

- 部品 `sv-model-collision-panel`。入力は無く、`ModelCollisionService` と `I18nService` を読む。宿の中身 `model3d-ops-host.ts`(§64.4。区画と浮いた窓の両方が置く)の中で、競合の下書きでないときに操作パネルの後に置く。
- テスト ID: 枠 `model-collision`、`model-collision-run`・`model-collision-cancel`・`model-collision-clear`・`model-collision-ground`・`model-collision-margin`・`model-collision-exclude-bottom`・`model-collision-show-points`・`model-collision-hide-model`・理由 `model-collision-blocked`・進み具合 `model-collision-progress`・結果 `model-collision-result`(`data-hits` に干渉した点の数、`data-drawn` に層が描いている点の数)・要約の行 `model-collision-summary`・失敗 `model-collision-failure`。
- 数値の欄は `(input)` で打った都度サービスへ渡し、欄の文字は書き換えない(mmview2 と同じ)。初めの表示だけ条件の値を入れる。
- 辞書 `model3d.collision`: `title`・`run`・`cancel`・`clear`・`groundMargin`・`boxMargin`・`excludeBottom`・`showPoints`・`hideModel`・`hit`(`{count}`)・`clearResult`・`boxSize`(`{x}`・`{y}`・`{z}`)・`readStats`(`{nodes}`・`{points}`)・`elapsed`(`{seconds}`)・`unreadable`(`{count}`)・`sampled`(`{shown}`)・`stageHierarchy`・`stagePoints`(`{points}`)・`blocked.hidden`・`blocked.loading`・`blocked.noShape`・`blocked.preparing`・`failed.hierarchy`・`failed.invalid`。
- 純関数 `collisionSummaryLines(result, t)`(`src/renderer/model-collision/collision-summary.ts`): 機能設計 §61.6 の行(箱の大きさ・読んだノードと点・処理の時間・読めないノード・間引き)を辞書から組む。数の桁区切りは `toLocaleString('en-US')`。

### 61.9. なぜその構造か

- 判定をレンダラに置いた: 全解像度の読み取り(`FullResReader`)・階層の木・復号の worker はレンダラにある(§11.4)。メインで判定するには階層の展開と復号をメインにも持つことになり、§4.1 の「階層の持ち主はレンダラの 1 か所」に反する。新しい IPC の口も要らない。
- 判定を worker に出さなかった: 1 点あたりの計算は 3×4 の行列の積と 6 つの比較で、体積のような格子の保持も分位の選択も無い。ノードの点は多くても数十万で、ノードごとの判定は数 ms に収まる。
- 読めないノードを失敗にしない: 2026-11-06 の前提。`FullResReader` は最初の失敗で全体を止めるので、口の包みで読めないノードを点 0 のノードにして流す(読み取りの部品を変えない)。
- 尺度を箱へ掛けた: 余裕を m のまま当てるため(機能設計 §61.5.1)。
- 簡易物理(§65)は `FullResReader` の同じ口でクロップの箱の点を読むが、判定(占有の索引とメッシュの BVH)と状態は別に持ち、本章の結果を使わない。

### 61.10. 対応関係

| 機能設計 | 詳細設計 |
|---|---|
| §61.1・§61.2 | §61.1・§61.9 |
| §61.4 | §61.6・§61.8 |
| §61.5 | §61.2・§61.3・§61.4・§61.5 |
| §61.6 | §61.5・§61.8 |
| §61.7 | §61.7 |
| §61.8 | §61.5・§61.6 |
| §61.9 | §61.6.3 |

### 61.11. 単体試験の分け方

- `collision-judge.ts`: 値を直接渡す(`test/renderer/model-collision/collision-judge.test.ts`)。
- `collision-run.ts`: 偽の読み取りの口(木・proxy・ノードのバイト列・復号)で走らせる(`test/renderer/model-collision/collision-run.test.ts`)。
- `model-collision.service.ts`: 偽の行・層・実行で状態と契機を見る(`test/renderer/services/model-collision.service.test.ts`)。
- `Model3dLayer` の追加分と `collision-points.ts`: WebGL を持たない three の `Scene` で見る(`test/renderer/view/model3d/model3d-layer-collision.test.ts`)。
- 区画: テンプレートの原文と辞書の照合(`test/renderer/app/model-collision-panel.test.ts`)。見た目は E2E(`e2e/model-collision.spec.ts`)で見る。
