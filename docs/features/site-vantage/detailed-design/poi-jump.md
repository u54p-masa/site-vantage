<!-- detailed-design.md のパーツ(39. POI のダブルクリックで見えるパノラマへ移る)。節番号(§)は通し番号。目次: ../detailed-design.md -->

## 39. POI のダブルクリックで見えるパノラマへ移る

上位は機能設計 §39(functional-design/poi-jump.md)。値と振る舞いの正はそちらで、ここにはファイル・関数・配線だけを書く。POI の当たり(`poi-pick.ts` の `pickPoi`)・パノラマを開く口(`PanoViewService.open` の `target`)は §9・§21 のものをそのまま使う。

### 39.1. ファイル構成

| ファイル | 変更 | 責務 |
|---|---|---|
| `src/renderer/view/poi-sight.ts` | 新規(純関数) | 候補の並べ方(`poiPanoCandidates`)・線分の遮りの判定(`sightLine`)・見えるパノラマを選ぶ(`choosePoiPano`)と定数 |
| `src/renderer/services/poi-jump.ts` | 新規 | 移る段取り(`jumpToPoi`)。依存は deps で受ける(three と Angular を持たない) |
| `src/renderer/services/poi.service.ts` | 変更 | `setJump`・`jump` を足す(受け口の 2 か所から同じ処理を呼ぶ) |
| `src/renderer/app/poi-tools.ts` | 変更 | 行のダブルクリック(`onDouble`)を `poi.jump` にする |
| `src/renderer/view/site-view-controller.ts` | 変更 | `poiIdAt(x, y)`(その位置の POI の ID。`poiAt` はこれを使う) |
| `src/renderer/view/pano-view-controller.ts` | 変更 | パノラマの表示の間のダブルクリックを `events.poiDouble` へ渡す |
| `src/renderer/app/viewport.ts` | 変更 | `#startPoiJump`(点群の表示のダブルクリックの受け口と `poi.setJump` の配線) |
| `src/renderer/i18n/{ja,en}.json` | 変更 | `notice.poiJumpNoPano`・`notice.poiJumpNotVisible` |

### 39.2. `poi-sight.ts`

```ts
export type SightVerdict = 'clear' | 'blocked' | 'unknown';
export type SightNode = Pick<DrawnNode, 'transform' | 'box' | 'min' | 'count' | 'positions'>;
export function poiPanoCandidates<T extends Pick<ViewPano, 'imageId' | 'position'>>(panos: readonly T[], poi: Vec3): T[];
export function sightLine(nodes: readonly SightNode[], from: Vec3, to: Vec3): SightVerdict;
export function choosePoiPano<T extends Pick<ViewPano, 'imageId' | 'position'>>(panos: readonly T[], poi: Vec3, judge: (from: Vec3, to: Vec3) => SightVerdict): { readonly pano: T; readonly verdict: 'clear' | 'unknown' } | null;
```

- `poiPanoCandidates`: 撮影位置と `poi` の 3 次元の距離が `POI_JUMP_MAX_M` 以内のものを、距離の昇順(同じなら `imageId` の昇順)に並べ、先頭の `POI_JUMP_CANDIDATES` 件を返す。入力の配列は変えない。
- `sightLine`: 線分 from → to の長さ L と単位ベクトル u を求める。L ≤ `SIGHT_SKIP_FROM_M` + `SIGHT_SKIP_TO_M` なら `clear`(数える区間が無い)。各ノードは `nodeSphere`(§13.5 の `pick.ts`)の外接球と線分の距離が 半径 + `SIGHT_TUBE_M` を超えれば飛ばす。残ったノードの点をサイト座標 `transform ×(min + 位置)` へ写し、t =(P − from)・u が `SIGHT_SKIP_FROM_M` 以上 L − `SIGHT_SKIP_TO_M` 以下で、線分からの距離が `SIGHT_TUBE_M` 以下の点を数える。`SIGHT_BLOCK_POINTS` に達したらその場で `blocked` を返す。飛ばさなかったノードが 1 つも無ければ `unknown`、あれば `clear`。
- `choosePoiPano`: `poiPanoCandidates` の順に `judge(撮影位置, poi)` を呼び、`blocked` でない最初のものを `verdict` と組で返す。全部 `blocked`(または候補が無い)なら null。`judge` は見つけた時点で呼ぶのをやめる。

定数(値の正は機能設計 §39.3):

| 名前 | 値 |
|---|---|
| `POI_JUMP_MAX_M` | 30 |
| `POI_JUMP_CANDIDATES` | 12 |
| `SIGHT_TUBE_M` | 0.2 |
| `SIGHT_SKIP_FROM_M` | 0.3 |
| `SIGHT_SKIP_TO_M` | 0.5 |
| `SIGHT_BLOCK_POINTS` | 3 |

### 39.3. `poi-jump.ts`

```ts
export const POI_JUMP_NOTICE = `${APP_TARGET_PREFIX}poi-jump`;
export type PoiJumpOutcome = 'pano' | 'focus' | 'none';
export interface PoiJumpDeps {
  location(id: number): Vec3 | null;        // 一覧に無い・位置未登録なら null
  panos(): readonly ViewPano[];              // PanoViewService.panos
  canEnter(): boolean;                       // PanoViewService.canEnter
  inPano(): boolean;                         // PanoViewService.kind() === 'pano'
  open(imageId: number, target: Vec3): Promise<boolean>;  // PanoViewService.open(imageId, { target })
  back(): void;                              // PanoViewService.back
  focus(id: number): void;                   // PoiService.focus(§9.4.6 の視点の移動)
  judge(from: Vec3, to: Vec3): SightVerdict; // sightLine(view.drawnNodes(), from, to)
  readonly notices: Pick<NoticeService, 'report' | 'clear'>;
}
export async function jumpToPoi(deps: PoiJumpDeps, id: number): Promise<PoiJumpOutcome>;
```

`jumpToPoi` の順序(機能設計 §39.2):

1. `location(id)` が null なら `none`。
2. `canEnter()` が偽なら、`panos()` が空のときだけ `report(POI_JUMP_NOTICE, 'poiJumpNoPano')` を呼び、`focus(id)` して `focus`。
3. `choosePoiPano(panos(), loc, judge)` が null なら `report(POI_JUMP_NOTICE, 'poiJumpNotVisible')`、`inPano()` なら `back()`、`focus(id)` して `focus`。
4. `await open(imageId, loc)` が真なら `clear(POI_JUMP_NOTICE)` して `pano`。偽なら `inPano()` が偽のときだけ `focus(id)` して `focus`(パノラマの表示のまま別のパノラマを開けなかったときは今のパノラマに留まる)。

`report` は件数を渡さない(同じ知らせを重ねると件数が増える §5.7 の動き)。選択は呼ぶ側(`PoiService.jump`)が行う。

### 39.4. 受け口

`PoiService`:

- `setJump(fn: ((id: number) => void) | null)`: 移る処理を置く(Viewport が置き、破棄で null に戻す)。
- `jump(id)`: `select(id)` の後、置いてあれば `fn(id)`、無ければ `focus(id)`(ビューが無い間の今までの動き)。

`PoiTools.onDouble(id, unregistered)`: 位置未登録なら `poi.select(id)`、そうでなければ `poi.jump(id)`。

`SiteViewController.poiIdAt(x, y)`: 印を出していなければ null、出していれば `pickPoi` の結果。パノラマの表示の間も印を描いているので同じ当たりで引ける。`poiAt` は `poiIdAt(x, y) !== null`。

`PanoViewController`: `events` に省略可の `poiDouble(x: number, y: number): void` を足す。`dblclick` の聞き手は、パノラマの表示の間は今までどおり止めたうえで `poiDouble(x, y)` を呼ぶ。点群の表示の間は今までどおりパノラマの印に当たったときだけ止める(当たらなければ下の聞き手へ流す)。

`Viewport.#startPoiJump(controller, canvas)`:

- `poi.setJump((id) => void jumpToPoi(deps, id))`。deps は `PoiService.list` から位置を引き(`isUnregistered` なら null)、`PanoViewService` の口と `controller.view.drawnNodes()` を使う。
- canvas に `dblclick` の聞き手を(泡立ちの段で)置く。`controller.panoOn` の間・入力を止めている間(`controller.inputEnabled` が偽)・計測の道具を選んでいる間・位置登録モードの間は何もしない。それ以外で `controller.poiIdAt(x, y)` が null でなければ `poi.jump(id)`。
- パノラマの表示の口の `poiDouble` も同じく `poiIdAt` を引いて `poi.jump` を呼ぶ(`#startPano` の `events` に足す)。
- 破棄で聞き手を外し `poi.setJump(null)`。

### 39.5. 単体試験の方針

| 単位 | 見るもの | 入力の作り方 |
|---|---|---|
| `poi-sight.ts` | 候補の並べ・絞り、遮りの 3 値と境界(筒の半径・端の除き・3 点)、ノードの飛ばし、変換、選び方 | 単位行列と平行移動の `transform` の偽のノード(点を Float32Array で直接置く) |
| `poi-jump.ts` | §39.3 の 4 段の分かれ道と知らせ・戻る・寄せる | deps をすべて偽にして呼んだ口を記録する |
| `poi.service.ts` の `jump` | 選択の後に置いた処理を呼ぶ・無ければ寄せる | 既存の `poi.service` の試験の偽のビュー |
| 受け口の原文 | `onDouble` が `poi.jump` を呼ぶ、`pano-view-controller.ts` が `poiDouble` を呼ぶ、viewport が `setJump` を置く、辞書の 2 つの鍵 | 原文の照合(`join(process.cwd(), …)` で読む) |

DOM と WebGL の配線(`viewport.ts`・`pano-view-controller.ts` のダブルクリック)は機能試験(test-functional/poi-jump.yml)が見る。

### 39.6. E2E の見本

`e2e/poi-jump.spec.ts`。地図棟(`e2e/fake-ivion/pano-map-site.ts`、§21.7)に `fake.setPois(140, …)` で POI を置く。部屋の中の (4.8, 4, 1.0)(データセット座標。パノラマ 2 が最も近い)と、+x の壁の外の (13.5, 4, 1.5)(どのパノラマからも壁が遮る)の 2 件。
