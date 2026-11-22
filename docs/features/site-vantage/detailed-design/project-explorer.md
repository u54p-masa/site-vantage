<!-- detailed-design.md のパーツ(§63 プロジェクトエクスプローラー)。節番号(§)は通し番号。目次: ../detailed-design.md -->

## 63. プロジェクトエクスプローラー

機能設計は functional-design.md §63。移植元は mmview2 の `ng-apps/projects/mmview2/src/app/features/project-explorer/` で、写すのはツリーの組み立て(`project-explorer-tree.ts` の考え方)、同じアイテムは 1 か所だけの規則(`itemKey`)、3D モデルの選択との連動と見せる要求の通し番号(`project-explorer-model-selection.service.ts`・`revealSerial`)、画面から拾うの形のクリックの受け手(`CadSceneService.registerPickClickReceiver`・`project-explorer-pin-click.service.ts`)、高さの変化での入れ直しと字下げの空き要素(`project-explorer-panel.ts`)、行の操作と「⋮」の並びの純関数とメニューの絵(`project-explorer-row-ops.ts`・`project-explorer-icons.ts`)、まとめての表示の切り替えの純関数(`project-explorer-bulk-visibility.ts`)。IVION の POI の customData・ゲート・ポート・SDK の口は写さない(機能設計 §63.10)。

### 63.1. ファイル構成

| ファイル | 区分 | 中身 |
|---|---|---|
| `src/shared/project-api.ts` | 新規 | 口の名前・文書の型・上限・検証 `parseProjectDoc`・`projectSummaries`・`ProjectBridge`(§63.2・§63.3) |
| `src/shared/project-tree.ts` | 新規 | ツリーの純関数(§63.4) |
| `src/shared/left-sections.ts` | 変更 | 節の ID に `project` を足す |
| `src/shared/bridge-api.ts` | 変更 | `SiteVantageBridge` が `ProjectBridge` を継ぐ |
| `src/main/project-store.ts` | 新規 | `ProjectStore`(§63.3.1) |
| `src/main/project-ipc.ts` | 新規 | `ProjectBackend` と `registerProjectIpc`(§63.3.2) |
| `src/main/ipc.ts` | 変更 | `Backend.localSite(handle)`・`Backend.selectedInstanceId()`、`BackendDeps.projects` とインスタンスの削除での `removeInstance` |
| `src/main/safe-log.ts` | 変更 | ログの事象 `projectReset`・`projectWriteFailed` |
| `src/main/main.ts` | 変更 | `ProjectStore` を作って `Backend` と `registerProjectIpc` へ渡す |
| `src/preload/preload.ts` | 変更 | `projectGet`・`projectPut`・`projectPeek` |
| `src/renderer/services/project.service.ts` | 新規 | `ProjectService`(§63.5)。選んだ行と 3D モデルの選択の連動と見せる要求の通し番号(§63.5.1)、拾うモード(§63.5.2)もここに持つ |
| `src/renderer/services/project-ports.ts` | 新規 | 他の機能のサービスから `ProjectSources`・`ProjectActions` を組む関数(§63.6)。3D モデルの選択を読む口と選ぶ口、行の操作の口 `projectRowPort` もここで組む |
| `src/renderer/services/project-row-ops.ts` | 新規 | 行の操作のボタンと「⋮」のメニューの並びの純関数と型(§63.5.3) |
| `src/renderer/services/project-bulk.ts` | 新規 | まとめての表示の切り替えと隠した POI の純関数(§63.5.4) |
| `src/renderer/services/poi.service.ts` | 変更 | 利用者が隠した POI の集合 `hiddenIds`・`setHidden`(§63.5.4) |
| `src/renderer/services/site.service.ts` | 変更 | `attachView` で受けた controller の視点の口 `lookPort`(§63.6) |
| `src/renderer/services/measure.service.ts` | 変更 | `created`(`add` で置き終えた計測)と `loaded`(列を読み終えた) |
| `src/renderer/services/placement-catalog.service.ts` | 変更 | `created`(`place` で置いた配置) |
| `src/renderer/services/volume.service.ts` | 変更 | `created`(新しく保存した記録) |
| `src/renderer/services/model3d-scene.service.ts` | 変更 | 形のクリックの受け手 `registerPickClickReceiver`・`offerPickClick`(§63.5.2) |
| `src/renderer/view/model3d/model3d-controller.ts` | 変更 | `#selectAt` が選ぶ前に `offerPickClick` へ渡す(§63.5.2) |
| `src/renderer/view/measure-controller.ts` | 変更 | `MeasureControllerEvents.labelClick`(ラベルのクリックの受け手。§63.5.2) |
| `src/renderer/app/viewport.ts` | 変更 | 拾うモードの案内の帯、POI の印と計測のラベルのクリックを `pickClick` へ(§63.6・§63.7) |
| `src/renderer/app/floor-map.ts` | 変更 | 2D フロアマップの POI の印のクリックを `pickClick` へ(§63.6) |
| `src/renderer/app.config.ts` | 変更 | `ProjectService` の提供と、サイト・各機能の `created`・POI の一覧・3D モデルの選択・拾うモードの形のクリックの受け手の配線(§63.6) |
| `src/renderer/app/left-toolbar-layout.ts` | 変更 | 節の名前のキーと絵柄、`project` を押せない条件(サイトを開いていない間) |
| `src/renderer/app/left-panel.ts` | 変更 | 区画 `left-section-project` に `<sv-project-explorer>`。区画を出さなくなる・部品が消えると拾うモードを抜ける(§63.6) |
| `src/renderer/app/project-explorer.ts` | 新規 | 区画の部品(§63.7)。行の字下げの空き要素と、見せる要求・ツリーの高さ・利用者の操作を `ProjectReveal` へ渡す配線、行のボタンと「⋮」のメニューの描画と属性編集の配置ダイアログ(§63.7.3) |
| `src/renderer/app/project-icons.ts` | 新規 | 行のボタンとメニューの絵の表 `PROJECT_ICONS`(§63.7.3) |
| `src/renderer/app/project-reveal.ts` | 新規 | `ProjectReveal`: 選んだ行を見える位置へ入れる・入れ直すかの判断(DOM を持たない。§63.7.2) |
| `src/renderer/app/project-add-dialog.ts` | 新規 | アイテムを足すダイアログ(§63.7) |
| `src/renderer/i18n/{ja,en}.json` | 変更 | `leftToolbar.section.project`・`project.*`・`notice.project*`(§63.8) |
| `e2e/project-explorer.spec.ts` | 新規 | 正常系の E2E(FT-4500〜FT-4504) |
| `e2e/project-explorer-pick.spec.ts` | 新規 | 画面から拾うの E2E(FT-4865・FT-4866) |
| `e2e/project-explorer-row-actions.spec.ts` | 新規 | 行の操作と「⋮」のメニューの絵の E2E(FT-4925〜FT-4927) |
| `e2e/project-explorer-show-hide-all.spec.ts` | 新規 | すべて表示 / すべて非表示と POI のピンの E2E(FT-4955〜FT-4957) |
| `e2e/support/app.ts` | 変更 | 左パネルの節の名前に `project` |
| `test/main/backend-harness.ts` | 変更 | `makeBackend` の `projects` の依存 |

### 63.2. 文書の型と検証(`project-api.ts`)

```ts
export const PROJECT_CHANNELS = { get: 'project:get', put: 'project:put', peek: 'project:peek' } as const;
export const PROJECT_ITEM_KINDS = ['poi', 'model3d', 'hideVolume', 'viewPreset', 'viewpoint', 'measure', 'volume', 'related'] as const;
export const REF_ITEM_KINDS = ['poi', 'model3d', 'hideVolume', 'viewPreset', 'measure', 'volume'] as const;
export interface ProjectNode { readonly id: string; readonly parentId: string | null; readonly name: string; readonly createdAt: number }
export interface SavedView { readonly position: readonly [number, number, number]; readonly yaw: number; readonly pitch: number; readonly fov: number; readonly orthoMpp?: number; readonly orthoHeight?: number; readonly projection: CloudProjection; readonly nav: CameraKind }
export interface RelatedLink { readonly instanceId: string; readonly siteId: number; readonly projectId: string }
export type ProjectItem = RefItem | ViewpointItem | RelatedItem; // 共通は id・nodeId・name・createdAt と kind
export interface ProjectDoc { readonly nodes: readonly ProjectNode[]; readonly items: readonly ProjectItem[]; readonly selectedProjectId: string | null; readonly intakeId: string | null; readonly expanded: readonly string[] }
```

- `parentId` が null のノードがプロジェクト、それ以外がフォルダ。並び順は列の順(同じ親の中で列に現れた順)。
- 上限 `PROJECT_LIMITS`: ノード 2,000 件、アイテム 10,000 件、名前 100 字(コードポイント)、ID 64 字(`[0-9A-Za-z-]`)、`ref` 128 字、深さ 16 段、`expanded` 2,000 件、ファイル 16 MiB、座標の絶対値 1e8、`orthoMpp`(平行投影の縮尺 m/px)と `orthoHeight` は正。`orthoHeight` は縮尺を持つ前の版が書いた見える高さ(m)で、読むだけで書かない(§63.6 で縮尺へ直す)。
- `parseProjectDoc(v)`: 形・上限のどれかが合わなければ null。加えて、ID の重複、無い親・無いノードを指すアイテム、親の輪、16 段を超える深さ、同じ鍵(§63.4 の `itemKey`)のアイテムの重複、`selectedProjectId` がプロジェクトでない、`intakeId`・`expanded` が無いノードを指す、のどれかでも null。名前は前後の空白を除いて 1 字以上。
- `projectSummaries(doc)`: プロジェクトの `{ id, name }` の列(列の順)。
- `parseSavedView(v)`: 視点の形を確かめる(視点のアイテムとビュープリセットの点群の状態が共有する。§70.2)。
- `ProjectBridge`: `projectGet(handle): Promise<Result<ProjectLoaded>>`(`{ doc, loadFailed }`)、`projectPut(handle, doc): Promise<Result<ProjectSaved>>`(`{ saved }`)、`projectPeek(siteId): Promise<Result<readonly ProjectSummary[]>>`。

### 63.3. main

#### 63.3.1. `ProjectStore`

- 置き場は `userData/projects/<instanceId>/<siteId>.json`、中身は `{ version: 1, ...ProjectDoc }`。インスタンス ID は `[0-9A-Za-z-]{1,64}`、サイト ID は 0 以上の整数でなければ投げる(パスに入れる前に確かめる。`MeasureStore` と同じ)。
- `get(instanceId, siteId)`: 初回はファイルを読んでメモリに写す。無ければ空の文書。16 MiB を超える・JSON でない・版が 1 でない・`parseProjectDoc` が null のときは `.broken` へ 1 世代だけ退避して空で始め、最初の 1 回だけ `loadFailed: true` を返す。
- `put(instanceId, siteId, doc)`: メモリを置き換えてから `writeJsonAtomic` で全体を書く。書けなければ `saved: false`(メモリは新しいまま)。
- `peek(instanceId, siteId)`: `get` と同じ読み(退避の印は消費しない)で `projectSummaries` を返す。
- `removeInstance(instanceId)`: 写しを捨て、`projects/<instanceId>/` を消す。

#### 63.3.2. 口(`project-ipc.ts`)

- `ProjectBackend`: 依存は `store` と `site: { localSite(handle): { instanceId, siteId }; selectedInstanceId(): string | null }`。`get(handle)`・`put(handle, doc)` は `localSite` で引いた先へ、`peek(siteId)` は選択中のインスタンスへ。選択中が無ければ `aborted`。
- `registerProjectIpc(ipcMain, getApp, handlers, record?)`: `createRegistrar` で登録する。取り回し番号とサイト ID は 0 以上の整数、文書は `parseProjectDoc` を通ったものだけを渡し、違反は `invalidArgument`。
- `Backend.localSite(handle)` は計測の口と同じ引き方(開いているサイトの番号でなければ `aborted`)。`instancesRemove` は `deps.projects?.removeInstance(instanceId)` を呼ぶ。

### 63.4. ツリーの純関数(`project-tree.ts`)

| 名前 | 中身 |
|---|---|
| `itemKey(item)` | 参照の種類は `<kind>#<ref>`、関連プロジェクトは `related#<instanceId>/<siteId>/<projectId>`、視点は null(鍵を持たない) |
| `refKey(kind, ref)` | `<kind>#<ref>` |
| `findItemByKey(doc, key)` | その鍵のアイテム(無ければ undefined) |
| `projectsOf(doc)` | プロジェクトの列 |
| `childNodes(doc, parentId)`・`childItems(doc, nodeId)` | 直下のフォルダ・アイテム(列の順) |
| `projectOf(doc, nodeId)` | そのノードのプロジェクトの ID |
| `depthOf(doc, nodeId)` | プロジェクトを 1 とする深さ |
| `nodePath(doc, nodeId)` | プロジェクトからそのノードまでの名前の列 |
| `subtree(doc, nodeId)` | そのノードと下のノードの ID の集合と、その中のアイテムの数 |
| `subtreeItems(doc, nodeId)` | そのノードの下(深さを問わない)のアイテムを、展開によらず `treeRows` と同じ順(各ノードの直下はフォルダの下を先、アイテムを後)で。無いノードは空 |
| `defaultName(base, count)` | `<base> <count + 1>`(100 字で切る) |
| `addNode(doc, node)` | 親が無い・17 段目・件数の上限なら `err('invalidArgument')`。プロジェクトを足したらそれを選ぶ。親のフォルダを展開する |
| `renameNode(doc, id, name)`・`renameItem(doc, id, name)` | 名前を替える(空・100 字超は替えない) |
| `removeNode(doc, id)` | 下のノードと中のアイテムを消し、取り込み先・展開から外す。選んだプロジェクトを消したら残りの先頭(無ければ null)を選ぶ |
| `addItems(doc, nodeId, items)` | 鍵が既にある(または同じ呼び出しの中で重なる)ものは足さずに `skipped` に `{ item, existing }` で返す。件数の上限で止めた分も `skipped`(`existing` は null) |
| `removeItem(doc, id)` | アイテムを消す |
| `moveSibling(doc, id, dir)` | 同じ親のフォルダ同士・同じノードのアイテム同士で 1 つ前(−1)・後ろ(+1)と入れ替える。プロジェクトと端は動かさない(`canMoveSibling` が偽) |
| `setIntake(doc, id)`・`selectProject(doc, id)`・`toggleExpanded(doc, id)` | 無いノード・プロジェクトでない ID は替えない |
| `expandTo(doc, nodeId)` | そのノードと祖先を展開に足す(アイテムを入れた先が見えるように。`ProjectService` が足した後に当てる) |
| `modelItemIn(doc, projectId, modelId)` | そのモデルを指す 3D モデルのアイテムが、そのプロジェクトの下(深さを問わない)にあればそれ、無ければ undefined。鍵 `model3d#<modelId>` で引くので、見つかるのは多くても 1 件(機能設計 §63.3.3) |
| `treeRows(doc, projectId)` | 表示行の列 `{ type: 'node' \| 'item', id, depth, ... }`。ノードの直下はフォルダを先、アイテムを後に並べ、展開していないフォルダの下は出さない。深さは直下を 0 |

文書を替える関数は新しい文書を返し、引数を書き換えない。

### 63.5. `ProjectService`

```ts
export interface ProjectServiceDeps {
  readonly bridge: Pick<SiteVantageBridge, 'projectGet' | 'projectPut' | 'projectPeek'>;
  readonly notices: Pick<NoticeService, 'report' | 'clear'>;
  readonly sources: ProjectSources;
  readonly actions: ProjectActions;
  /** 行の操作の口(§63.5.3)。無ければどの行も種類ごとの操作を持たない。 */
  readonly rows?: ProjectRowPort;
  newId(): string;
  now(): number;
  t(key: string, params?: Readonly<Record<string, string | number>>): string;
}
```

- 状態: `doc`(null は開いていない・読み込み中)、`state`(`closed`・`loading`・`ready`)、`selectedRow`(行の ID。ノードかアイテムの ID)、`revealSerial`(見せる要求の通し番号。§63.5.1)、`lastIntake`(`{ itemId, name }`)、`picking`(拾うモード。§63.5.2)。計算: `projects`・`selectedProject`・`rows`(`treeRows`)・`intakePath`。
- `siteChanged(handle, siteId)`: 世代を進めて写しと控えを捨て、`projectGet` を読む。違う世代の応答は捨てる。`loadFailed` なら `notice.projectLoadFailed`。関連プロジェクトから開いた先のサイトなら、読んだ後にそのプロジェクトを選ぶ(無ければ `notice.projectRelatedMissing`)。
- 書き: 文書を替える操作はどれも写しを先に替えてから `#save()`。送っている間は最新の文書だけを控えて応答の後に送る。失敗は `notice.projectSaveFailed`(`app:` の対象)、成功で消す。`aborted` は知らせない。
- 操作: `createProject(name)`・`createFolder(parentId, name)`・`rename(id, name)`・`removeNode(id)`・`removeItem(id)`・`move(id, dir)`・`setIntake(id)`・`selectProject(id)`・`toggle(id)`・`select(rowId)`(行のクリック。§63.5.1)・`addRefs(nodeId, kind, refs)`・`addViewpoint(nodeId)`・`addRelated(nodeId, link, name)`・`undoIntake()`・`open(itemId)`・`setPicking(on)`・`pickClick(kind, ref)`(§63.5.2)・`rowState(item)`・`rowOps(item)`・`menuHead(item)`・`runOp(item, op)`(§63.5.3)・`runBulk(nodeId, direction)`(§63.5.4)。`addRefs` の戻りは足した数と、入らなかった最初の 1 件の道筋(区画が「すでに入っています」を出す)。
- `notifyCreated(kind, ref, name)`: 取り込み先があり、その鍵がどこにも無ければ取り込み先へ足して `lastIntake` を置く。各機能の `created`(スペースクリアの `HideVolumeService.created` を含む。§62.7)が呼ぶ。
- `poisChanged(pois)`: POI の一覧(ID とタイトル)の写し。世代の最初の一覧は基準にするだけ、以後は基準に無い ID を `notifyCreated('poi', …)` に回して基準を替える。
- 名前の表示 `displayName(item)`: `sources.nameOf(kind, ref)` があればそれ、無ければ控えた名前。参照切れ `isBroken(item)`: `sources.known(kind)` が null でなく、その中に `ref` が無い。
- `open(itemId)`: 参照の種類(領域削除を含む)は `actions.open(kind, ref)`、視点は `actions.goToView(view)`、関連プロジェクトは `actions.openSite(link)` が偽なら `notice.projectSiteUnavailable`。
- `currentViewName()` の既定の名前は `project.defaultView`(文書の中の視点の数 + 1)。

#### 63.5.1. 選んだ行と 3D モデルの選択

機能設計 §63.3.3 の連動をサービスに置く。3D モデルの選択の正は `Model3dSceneService.selectedId` で、サービスは `ProjectSources.selectedModel()` で読み、`ProjectActions.selectModel(id)` で書く(§63.6)。写しとして持つのは、選択が外れたときに「外れる前のモデル」を知るための直前の値 `#model` だけ。

| 契機 | 入口 | 振る舞い |
|---|---|---|
| モデルの選択が変わった | `modelSelectionChanged(id)` | 直前の値と同じなら何もしない。null になったら、選んだ行が直前のモデルの 3D モデルのアイテムなら `selectedRow` を null にする。モデルなら `modelItemIn(doc, 選んだプロジェクト, id)` を引き、あれば `expandTo` でその親まで開き(変わったときだけ保存)、`selectedRow` をその行にして `revealSerial` を進める。無ければ何もしない |
| 行のクリック | `select(rowId)` | 参照切れでない 3D モデルのアイテムなら、`selectedRow` を先に置いてから `selectModel(ref)`。それ以外の行は、`selectedModel()` が null でなければ `selectModel(null)` の後に `selectedRow` を置く。文書に無い ID は無視する。どちらも `revealSerial` は進めない |
| 選んだプロジェクトが変わった | `#apply` | `selectedRow` を null にし、`selectedModel()` のアイテムが新しいプロジェクトにあれば、同じ文書へ `expandTo` を重ねてから保存し、`selectedRow` をその行にして `revealSerial` を進める |
| 選んだ行が文書から消えた | `#apply` | 展開を変えず、新しい文書の表示行(`treeRows`)に `selectedModel()` の 3D モデルのアイテムの行があればそれを選ぶ。無ければ null。`revealSerial` は進めない |

- 不変条件: `selectedRow` は null か、今の文書にあって選んだプロジェクトの下にあるノード・アイテムの ID。強調は `selectedRow` の 1 行だけで、部品は選択中のモデルを別の強調で示さない。
- 往復が止まる理由: 行のクリックでは `selectedRow` を先に置くので、続いて来る `modelSelectionChanged` が見つける行は今の `selectedRow` と同じになる。その時は `revealSerial` を進めるだけで選んだ行は変わらず、`selectModel` を呼び返さない(サービスから選択を書くのは `select` だけ)。
- 選んだプロジェクトの変化は `selectProject` だけでなく、`createProject`(作ったプロジェクトを選ぶ)・`removeNode`(選んだプロジェクトを消すと残りの先頭を選ぶ)・関連プロジェクトを開いた先(`#selectRelated`)も含む。どれも `#apply` を通るので、`#apply` の中で前後の `selectedProjectId` を比べて 1 か所で扱う。`siteChanged` の読み込みは `#apply` を通らないので対象外(読み終えた時点では選んだ行は無い)。
- `revealSerial` は文書を置いた後に進める(部品が描いた後にその行を探すため)。区画を出していない間も進む。
- 選択を外す確認は挟まない(SiteVantage は 3D モデルの選択を外すときに確認しない。機能設計 §63.10)。

採らなかった案:

- mmview2 のように別のサービス(`ProjectExplorerModelSelection`)に分けること: mmview2 は store が cad を知らない形を保つために分けたが、SiteVantage の `ProjectService` は他の機能を `ProjectSources`・`ProjectActions` の口越しにしか知らないので、分けても境界は増えない。選んだ行を書く所を 1 つのクラスに閉じるほうが不変条件を守りやすい。
- 選択の見張りを `ProjectService` の中の `effect` にすること: `ProjectService` は Angular の DI に依らない(試験で直接作る)ので、`poisChanged` と同じく `app.config.ts` の `effect` から呼ぶ。
- 選んだ行が変わったことを見せる合図にすること: 3D モデル以外の行のクリックでもツリーが動き、同じ行への見せる要求(連動で同じ行が選ばれたとき)では動かない。合図を通し番号に分けたのは mmview2 の `revealSerial` と同じ理由。

#### 63.5.2. 画面から拾う

```ts
export type PickKind = 'poi' | 'measure' | 'model3d';
export const PICK_ORDER: readonly PickKind[] = ['poi', 'measure', 'model3d'];
setPicking(on: boolean): void;
pickClick(kind: PickKind, ref: string): boolean;
```

- `setPicking(on)`: `picking` を「`on` で、文書があり取り込み先がある」にする。偽になったら、まだ決めていない拾い(`#pickBatch`)を捨てる。
- `picking` を偽にする契機: `siteChanged`、`#apply` で取り込み先が null になった文書(`setIntake(null)`・取り込み先のノードの `removeNode`)、部品からの `setPicking(false)`(§63.6・§63.7)。別のノードを取り込み先にしても偽にしない。
- `pickClick(kind, ref)`: `picking` が偽なら偽を返して何もしない(呼び手は今の動作を続ける)。真なら `{ kind, ref }` を `#pickBatch` に足して真を返す(呼び手は選ばない)。`#pickBatch` が空から始まったときだけ `queueMicrotask` で決める処理を 1 回予約する。1 回のクリックの POI の印・計測のラベル・形の通知は同じ同期の処理の中で来るので、同じ組にまとまる。
- 決める処理: 組を空にし、`picking` が偽・取り込み先が無ければ何もしない。組のうち `PICK_ORDER` で先の 1 件(同じ種類なら先に来たもの)を、名前 `sources.nameOf(kind, ref)`(無ければ種類の名前。`#name`)のアイテムとして `#items(intakeId, [item])` で取り込み先へ足す。足せたら `lastIntake` を置き(区画の「入れました」と「取り消す」)、すでに入っていれば `#items` が `already` を置く(足さない)。
- 移植元(mmview2)の 250 ms の保留(`stepPickClick`)は写さない。移植元はピンの通知と形のクリックが IVION の別々の口から順も間隔も約束されずに来るためで、SiteVantage では同じクリックの当たりが同じ同期の処理の中で来る(機能設計 §63.10)。
- 形のクリックの受け手(`Model3dSceneService`): `registerPickClickReceiver(receiver: (id: string) => boolean): () => void` は受け手を 1 つ持ち(後の登録が前を置き換える)、外す関数は自分が登録中のときだけ外す。`offerPickClick(id)` は受け手が無ければ偽、あれば呼んで戻り値を返し、例外は `console.warn` して偽とする。
- `Model3dController.#selectAt`: POI の印の上(`poiAt`)は今までどおり何もしない。メッシュの当たり(パノラマの表示で隠れるものを除いた `hit`)があれば、部材の判定と `scene.select` より先に `scene.offerPickClick(hit.id)` を呼び、真なら選ばずに描き直しを頼んで終える(移植元の `handleSelectionClick` と同じく受け手を選択と選択クリックの委譲より先に置く)。再配置のモードの普通のクリックも調停の時間切れの後に `#selectAt` へ来るので拾う。
- ラベルのクリックの受け手(`MeasureController`): `MeasureControllerEvents.labelClick?(id): boolean`。`click` で道具を選んでいない(ラベルを見る)ときに `labelAt` が ID を返し、`labelClick` が真を返したら状態機械へ渡さずに終える(計測を選ばない)。

#### 63.5.3. 行の操作

機能設計 §63.3.4 の行のボタンと「⋮」の先頭の項目を、純関数(`project-row-ops.ts`)と口(`ProjectRowPort`。§63.6)に分ける。純関数は状態から並びを返すだけで、状態は口が各機能の signal から読む。部品は並びを描いて押下を ID で返す(§63.7.3)。

```ts
export type ProjectRowState =
  | { kind: 'model3d'; visible: boolean; locked: boolean; writable: boolean; blocked: boolean; canWrite: boolean }
  | { kind: 'hideVolume'; enabled: boolean; outlined: boolean; editing: boolean; canStart: boolean }
  | { kind: 'viewPreset'; saving: boolean }
  | { kind: 'measure'; visible: boolean }
  | { kind: 'poi'; shown: boolean };
export type ProjectOpId = 'visible' | 'lock' | 'jump' | 'hide' | 'outline' | 'restore' | 'edit' | 'pin';
export interface ProjectRowOp { id: ProjectOpId; icon: ProjectIconName; labelKey: string; pressed: boolean | null; on: boolean; enabled: boolean }
export type ProjectMenuId = 'attributes' | 'edit' | 'open' | 'rename' | 'addFolder' | 'addItems' | 'addView' | 'setIntake' | 'up' | 'down' | 'showAll' | 'hideAll' | 'unlink' | 'remove';
export interface ProjectMenuEntry { id: ProjectMenuId; labelKey: string; icon: ProjectIconName; danger: boolean; enabled: boolean }
```

| 関数 | 中身 |
|---|---|
| `projectRowOps(state)` | null なら空。3D モデルは `visible`(`pressed` = 表示中、押せるのは `blocked` でないとき)・`lock`(表示中で `writable` のときだけ。`on` = アンロック中、押せるのは `blocked` でないとき)・`jump`。領域削除は `hide`(`pressed` = 除去中)・`outline`(`pressed` = 形状を表示中)・`jump`(`hide`・`outline` は `editing` のあいだ押せない)。ビュープリセットは `restore`・`edit`(`saving` のあいだ押せない)。計測は `visible`・`jump`。POI は `pin`(`pressed` = 出している。絵と文言は出しているあいだ `eye`・`project.op.hidePin`、隠しているあいだ `eyeOff`・`project.op.showPin`) |
| `projectMenuHead(state)` | 3D モデルは `writable` のときだけ `attributes`(押せるのは `canWrite` で `blocked` でないとき)。領域削除は `edit`(押せるのは `canStart` で `editing` でないとき)。ほかは null |
| `itemMenuEntries(head, { rename, up, down })` | 先頭の項目(あれば)・`open`・`rename`・`up`・`down`・`unlink` |
| `nodeMenuEntries(kind, { addFolder, addView, up, down, bulk })` | `addFolder`・`addItems`・`addView`・`setIntake`・`rename`、フォルダだけ `up`・`down`・`showAll`・`hideAll`(押せるのは `bulk` のとき)、末尾に `remove` |
| `isRowDblclickIgnored(target)` | 発生元が `.ops` か `.more` とその内側なら真(mmview2 と同じ) |

- 文言のキー・絵・赤かは表 `PROJECT_MENU_ITEMS`(項目の ID ごと)で持つ。赤は `unlink` と `remove` だけ。
- `blocked` は 3D モデルの行の読み込み中(`load` が `loading`)か競合のあいだ。`writable` は `Model3dStorageService.status().placementsWritable` と行の `writable` の両方が真(3D モデルの一覧の行の `[writable]` と同じ)。`canWrite` は `Model3dBusyService.canWrite`。`editing` はスペースクリアのセッションの `targetId` がその立体のとき、`canStart` は `HideVolumeService.canStart`、`saving` はビュープリセットのセッションの `saving`。
- `ProjectService.rowState(item)`: 視点・関連プロジェクト・`rows` が無い・参照切れ(`isBroken`)なら null、それ以外は `rows.state(kind, ref)`。`rowOps`・`menuHead` はこれを純関数へ渡す。
- `ProjectService.runOp(item, op)`: 今の状態から並びを求め直し、`op` が並びにあって押せるとき(領域削除の `edit` は先頭の項目が押せるとき)だけ `rows.run(kind, ref, op)`。`selectedRow` は変えない。属性編集…(`attributes`)はダイアログを開く部品が受け持つので渡さない(§63.7.3)。
- mmview2 の権限の判定(POI を書けるか・編集の役割)は写さない。SiteVantage は権限を持たず、3D モデルは保存先に書けるかを一覧の行と同じに見る(機能設計 §63.10)。

#### 63.5.4. まとめての表示の切り替えと POI のピン

機能設計 §63.3.5 を、純関数(`project-bulk.ts`)・口(`ProjectBulkPort`。§63.6)・`ProjectService.runBulk` に分ける。隠した POI の集合の正は `PoiService.hiddenIds`。

| 関数(`project-bulk.ts`) | 中身 |
|---|---|
| `collectBulkTargets(doc, nodeId, isBroken)` | `subtreeItems` の順に、参照切れでない POI の ID を `poiIds`、3D モデル・領域削除・計測を `items` へ |
| `judgeBulkItem(...)` | 上から: 目的と同じなら `keep`、押せなければ `blocked`、領域削除の `show` で上限なら `limited`、ほかは `switch` |
| `nextHiddenPois`・`pruneHiddenPois(hidden, doc)` | 集合の次の値。刈り込みは文書の POI のアイテムに無い ID を外し、外すものが無ければ同じ値 |
| `bulkEndNotice(...)` | 失敗は `project.bulkFailed`、上限は `hideVolume.notice.hideLimit`、両方なら前者の `next` に後者、どちらも無ければ null |

- `runBulk(nodeId, direction)`: 実行中・文書や `bulk` が無い・無いノードなら何もしない。POI の集合を置き換え、`items` が空なら終わる。1 巡目で `itemState` を判定し(null は 3D モデルと計測だけ失敗)、計測は `setMeasureVisible`、有効にする領域削除は数えながら控えて最後に `setHideEnabled` 1 回、3D モデルは 2 巡目で順に `await setModelVisible`(偽か例外で失敗)。待つたびに世代を比べ、違えば知らせを置かずに抜ける。`bulkProgress` は済むごとに書き直し、最後に `bulkEndNotice`、`finally` で `bulkRunning` を偽にする。
- `siteChanged` は `bulkNotice` を消す。`#apply` は文書を替えた後に `pruneHiddenPois` が違う値を返せば `setHiddenPois` する。
- `projectBulkPort(d)`: `itemState` の `blocked` は 3D モデルの読み込み中か競合、直している立体。`setModelVisible` は `setVisible` を待った後の行が目的の `visible` で `load` が `failed` でなければ真。`setHideEnabled` は上限に収まる分だけを `HideVolumeService.setEnabled` へ渡す(断られない)。
- 行の目: `projectRowPort` の `state('poi', ref)` は一覧にある POI なら `{ kind: 'poi', shown }`、`run(…, 'pin')` は集合へ足す・除く。
- `PoiService.setHidden(ids)` は中身が同じなら何もせず、違えば置いて `#syncView()`。`shownPois`(2D フロアマップ)と 3D 表示の印は、表示の木の判定が真で `hiddenIds` に無い POI だけ。`#advance` で空に戻す。

### 63.6. 配線(`project-ports.ts`・`app.config.ts`)

- `ProjectSources` は、POI(`PoiService.rows` と `state`)、3D モデル(`Model3dSceneService.rows`・`PlacementCatalogService.listState`)、計測(`MeasureService.measurements`・`loaded`)、体積(`VolumeService.records`)、領域削除(`HideVolumeService.volumes`。§62.13)、ビュープリセット(`ViewPresetService.presets`。§70.5)から候補(`candidates(kind)`。表示の入切によらず全部を名前で並べる)・名前・既知の集合を返す。`known` は POI は `state` が `ready`、3D モデルは `listState` が `ready`、計測は `loaded` が真のときだけ集合を返し、他の種類は null。`selectedModel()` は `ProjectPortDeps.scene.selectedId()`(`Model3dSceneService.selectedId`)をそのまま返す。
- `ProjectActions.open(kind, ref)`: POI は `PoiService.open(id)`。3D モデルは `Model3dSceneService.select(id)` と右パネルの `models`。計測は `MeasureService.select(id)`・`fit(id)` と右パネルの `measure`。体積は右パネルの `volume` を出し、`records` に無ければ `loadList()` の後に探して `openRecord(item)`。領域削除は右パネルの `hideVolume` を出して `HideVolumeService.focus(id)`(除去を入りにして立体を見る視点へ移る。選んだ状態は作らない。§62.7)。ビュープリセットは右パネルを替えずに `ViewPresetService.restore(id)`(§70.5)。右パネルは `SettingsService.patch({ panels: { right: { open: true, section } } })`。
- `ProjectActions.selectModel(id)`: `scene.select(id)` だけを呼ぶ。3D モデルの一覧の行の押下(`Model3dPanel` の `pick`)と同じ口で、表示していない・ロック中のモデルも区別しない。`open` の 3D モデルと違って右パネルを出さない(機能設計 §63.3.3)。
- `saveView()`: `ViewPresetService.saveQuick()`(§70.5)を呼び、保存できれば `{ id, name }`、できなければ null。`ProjectService.addViewpoint(nodeId)` はこれを待ち、その間にサイトが替わっていなければ `addRefs(nodeId, 'viewPreset', [{ ref: id, name }])` で足す。
- ビュープリセットの候補・名前・既知の集合は `ViewPresetService.presets`(画面から拾うの候補にはしない)と `state`(`ready` のときだけ集合を返す)。`ViewPresetService.created` を `notifyCreated('viewPreset', id, name)` へ渡す。
- `goToView(view)`(前の版の視点のアイテムを開く): パノラマの表示なら `PanoViewService.back()`、設定の `projection` が違えば `patch`、`DollhouseService.setCamera(view.nav)`、2 フレーム待ってから `lookPort.setLook(cam)`(投影とカメラの種類の切り替えが視点を置き直した後に当てるため)。cam の縮尺は `savedViewMpp(view, lookPort.viewSize?.().height ?? null)`: `orthoMpp` があればその値、`orthoHeight` だけならその時の描く面の高さ(px)で割った値、どちらも無い・高さが分からなければ持たせない。`SiteViewController.setLook` は平行投影の間はその縮尺で一人称を置く(詳細設計 §53.6)。
- `openSite(link)`: 選択中のインスタンス ID が違う、またはサイトの一覧に無ければ偽。あれば `ProjectService` に開いた後に選ぶプロジェクトを控え、`SiteService.openSite(site)`。
- `SiteService.attachView(view)` の引数を `SiteViewPort & Partial<LookPort>` にし、`setLook` と `navigator` があれば `lookPort` として持つ(`detachView` で捨てる)。`LookPort` は `{ readonly navigator: { readonly camera: CloudCamera | null }; setLook(cam: CloudCamera): void; viewSize?(): { width; height } }`(`viewSize` は `SiteViewController.viewSize`)。
- `projectRowPort(d: ProjectRowDeps): ProjectRowPort`(§63.5.3): `state(kind, ref)` は 3D モデル(`Model3dSceneService.rows`・`Model3dStorageService.status`・`Model3dBusyService.canWrite`)、領域削除(`HideVolumeService.volumes`・`outlined`・`session`・`canStart`)、ビュープリセット(`ViewPresetService.presets`・`session`)、計測(`MeasureService.measurements`)から状態を組み、一覧に無い実体と他の種類は null。`run(kind, ref, op)` は各機能の一覧の行と同じ口を呼ぶ: 3D モデルの `visible` は `PlacementCatalogService.setVisible(ref, !visible)`、`lock` は `Model3dSceneService.setLocked(ref, !locked)`、`jump` は `select(ref)` と `Model3dUiState.focus(ref)`(一覧の行のダブルクリック)。領域削除の `hide` は `toggle(ref, !enabled)`、`outline` は `setOutlined(ref, !outlined)`、`jump` は `viewVolume(ref)`、`edit` は右パネルの `hideVolume` を出して `startEdit(ref)`。ビュープリセットの `restore` は `restore(ref)`、`edit` は右パネルの `viewPreset` を出して `openEdit(ref)`。計測の `visible` は `setVisible(ref, !visible)`、`jump` は `fit(ref)`(選ばない)。一覧に無い実体では何もしない。
- `projectBulkPort(d)`(§63.5.4)は 3D モデル・スペースクリア・計測・POI のサービスの口を `ProjectBulkDeps` で Pick して受ける。
- `app.config.ts`: `ProjectService` を作り(`rows` に POI の口を足した `projectRowPort`、`bulk` に `projectBulkPort` を渡す)、`effect` で `SiteService.openHandle` の変化を `siteChanged`、各機能の `created` を `notifyCreated`、`PoiService.list` を `poisChanged` へ、`Model3dSceneService.selectedId` を `modelSelectionChanged` へ渡す(`untracked` で呼ぶ)。もう 1 つの `effect` で、`picking` が真のあいだだけ `Model3dSceneService.registerPickClickReceiver((id) => service.pickClick('model3d', id))` を登録し、`onCleanup` で外す。
- 画面のクリックの口(§63.5.2): `Viewport` の `#poiPointer` の `click` は、ID があり `pickClick('poi', String(id))` が真なら `PoiService.select` を呼ばない(点群の表示とパノラマの表示の両方がこの口を通る)。`SiteViewController` へ渡す計測の `events.labelClick` は `pickClick('measure', id)`。`FloorMap` の `#click` の POI の印は、`pickClick('poi', String(id))` が偽のときだけ `PoiService.select`。
- 拾うモードを抜ける部品の口: `LeftPanel` の `effect` が出している節(`shown`)が `project` でなくなったら、`DestroyRef.onDestroy`(左パネルを閉じた)でも `setPicking(false)`。

### 63.7. 部品

- `<sv-project-explorer>`(`data-testid="project-explorer"`): 見出しの `project-add`、ドロップダウン `project-select`、すべて表示 / すべて非表示 `project-show-all`・`project-hide-all`(`class="op"` の絵のボタン。`bulkRunning` のあいだ `aria-disabled`。押下は `runBulk(p.id, …)`)、プロジェクトの「⋮」`project-menu`、取り込み先の帯 `project-intake`(道筋の文字 `project-intake-path`・`project-pick`(`setPicking(!picking)`。拾うモードのあいだ `class.on` と `aria-pressed`)・`project-intake-clear`)、知らせ `project-intaken` と `project-intake-undo`、まとめての切り替えの知らせ `project-bulk-notice`(`role="status"`。`bulkNotice` の文に `next` の文を空白で続け、「×」で null)、行 `project-row`(`data-kind` は `folder` かアイテムの種類、`data-id`、`aria-selected`)、行の矢印 `project-toggle`、参照切れの札 `project-broken`、行の「⋮」`project-row-menu`、行のボタン `project-op-<ID>`(§63.7.3)、メニューの項目 `project-cmd-<ID>`(`ProjectMenuId` の 14 個。`showAll`・`hideAll` は `runBulk(m.id, …)`。部品の `runBulk` は `bulkRunning` のあいだ捨てる)、名前のダイアログ `project-name-dialog`(入力 `project-name-input`・`project-name-ok`)、すでに入っているの知らせ `project-already`。メニューは `row-menu.ts` の `rowMenuAnchor` で置く。削除の確認は `ConfirmRequests.ask`。行の押下は `ProjectService.select`、ダブルクリックは従来どおり(フォルダは `toggle`、アイテムは `open`。発生元が行のボタンか「⋮」なら `isRowDblclickIgnored` で捨てる)。開閉の矢印・行のボタンの欄・「⋮」は押下を行へ伝えない(`stopPropagation`)。document の Escape はメニューと名前のダイアログを閉じ、拾うモードなら、対象が文字の入力欄(`isTextEntry`: 文字の種類の `input`・`textarea`・`select`・contenteditable)でなければ `setPicking(false)`。
- 拾うモードの案内(`Viewport` の `.cards` の先頭): `picking` のあいだ `project-pick-banner`(`role="status"`。文言 `project.pickBanner` の `path` は `intakePath`)と `project-pick-end`(`setPicking(false)`)。`.cards` は押せないので帯だけ `pointer-events: auto` にする。
- `<sv-project-add-dialog>`(`data-testid="project-add-dialog"`): 種類のタブ `project-add-tab-<kind>`、絞り込み `project-add-filter`、未所属だけ `project-add-unassigned`、候補の行 `project-add-row`(チェック `project-add-check`)、関連プロジェクトのサイト `project-add-site`、入れる `project-add-ok`、キャンセル `project-add-cancel`。題は `project.dialog.addTitle` だけで、拾う口(表示中だけの候補)は持たない。

#### 63.7.1. 行の幅と字下げ

- 字下げは行の `padding-left` でなく、行の先頭の空き要素(`class="indent"`)の幅 8 px + 深さ × 16 px で作る。`padding` は flex の縮みの対象にならず、深い行で「⋮」が区画の外へ押し出されるため(機能設計 §63.3.1)。
- 縮む順(種類の文字 → 名前 → 字下げ)は `flex-shrink` の重みで作る: 種類の文字に大きな重み、名前に普通の重み、字下げにごく小さな重みを持たせ、3 つとも `min-width: 0` にする。最小幅に当たった要素は縮みから外れ、残りが次の要素へ回るので、名前が 0 になった後に字下げが詰まる。開閉の矢印・絵柄・札・行のボタンの欄(`.ops`)・「⋮」は `flex: none`。
- mmview2 の形(名前の `flex-basis` を 0 にし、余りが負になって初めて字下げが縮む)は採らない。種類の文字を名前より先に縮められないため。

#### 63.7.2. 見える位置へのスクロール

判断は `ProjectReveal`(`project-reveal.ts`)に置き、部品は DOM の出来事を渡してスクロールするだけにする。`ProjectReveal` は「入れた行」`revealed`(null か行の ID)と、直前に見たツリーの箱の高さを持ち、スクロールする関数を受け取る。

| 出来事(部品が渡す) | `ProjectReveal` の振る舞い |
|---|---|
| `ProjectService.revealSerial` が進んだ(部品の `effect`。描いた後に `afterNextRender` で渡す)と、部品を作ったときの最初の実行 | `revealed` を今の `selectedRow` にし、null でなければスクロールする |
| ツリーの箱の高さが変わった(`ResizeObserver`) | 直前が 0(または未観測)で今が正なら、区画を出したとみなして上の行と同じに扱う。それ以外は、`revealed` が null でなく今の `selectedRow` と同じならスクロールする |
| 利用者の操作(ツリーの箱の `wheel`・`pointerdown`・`touchstart`・`keydown`) | `revealed` を null にする |
| `selectedRow` が `revealed` と違う値になった | `revealed` を null にする |

- スクロールは、ツリーの箱(`ul.rows`。スクロールする要素)の中の `[data-id]` の行の `scrollIntoView({ block: 'nearest' })`。行が描かれていなければ何もしない。
- 左パネルを閉じると部品は消え、開くと作り直される(`app-shell.ts` の `@if`)。左パネルの中で区画を替えたときは部品が残って `[hidden]` で隠れる(`left-panel.ts`)。前者は部品を作ったときの最初の実行で、後者は高さが 0 から正に変わることで、どちらも「区画を出したとき」の見せる要求になる。
- ツリーの箱は行が 1 つ以上ある間だけ在るので、`viewChild` で引き直し、箱が替わるたびに `ResizeObserver` と出来事の受け手を付け替える(消えたら外す)。
- 判断を部品の外へ出したのは、SiteVantage の部品の単体試験が原文の照合だけで振る舞いを見ないため(§63.9)。


#### 63.7.3. 行のボタンとメニューの絵

- アイテムの行は、札の後・「⋮」の前に `projects.rowOps(r.item)` が空でなければ `<span class="ops">`(`flex: none`・`gap: 2px`。`click` と `dblclick` を `stopPropagation`)を置き、並びの順に `<button class="op">` を描く: `data-testid="project-op-<ID>"`・`data-op`・`class.on`(`on`)・`aria-pressed`(`pressed`。null なら付けない)・`aria-disabled`(押せないとき)・`title` と `aria-label`(`labelKey`)。22 × 22 px、絵は 15 px の `<svg aria-hidden="true">`。押下は押せるときだけ `ProjectService.runOp(item, id)`。
- 「⋮」のメニューは開いた対象から並びを求める `computed`(アイテムは `itemMenuEntries(projects.menuHead(item), { rename: 視点のとき, up, down: canMove })`、ノードは `nodeMenuEntries(kind, { addFolder: canAddFolder, addView: canAddView, up, down, bulk: !bulkRunning })`)を 1 つの `@for` で描く。項目は `data-testid="project-cmd-<ID>"`・`class.danger`・`disabled`(押せないとき)で、先頭に 16 px の `<svg class="menu-icon" aria-hidden="true">`、文字との間は 8 px(`display: flex; gap: 8px`)。`.danger` は文字も絵も `--danger` の赤。
- 押下(`run(m, id)`): `attributes` は、先頭の項目が押せるときに `Model3dSceneService.row(ref)` と `SiteService.openContext.handle` から `{ type: 'edit', row, handle }` を作り、部品の中の `<sv-place-dialog>` で開く(3D モデルの一覧の `openEdit` と同じ要求。右パネルは替えない)。`edit` は `ProjectService.runOp(item, 'edit')`。ほかは従来どおり。
- 絵は `PROJECT_ICONS`(`project-icons.ts`)。各機能の区画と同じ絵はその表の値を使い、本機能だけの絵は mmview2 の `project-explorer-icons.ts` の図形を写す(無いものは本機能で描く)。

### 63.8. 辞書

`leftToolbar.section.project` と、名前空間 `project` の `title`・`add`・`menu`・`empty`・`treeEmpty`・`noSite`・`loading`・`intakeNone`・`intakeLabel`・`intakeTag`・`intakeClear`・`pick`・`pickBanner`・`pickEnd`・`intaken`・`undo`・`broken`・`already`・`defaultProject`・`defaultFolder`・`defaultView`・`ok`・`nameNewProject`・`nameNewFolder`・`nameRename`・`removeTitle`・`removeBody`・`cmd.*`(11 個。`attributes` を含む)・`op.*`(`show`・`jump`・`restore`・`hidePin`・`showPin`)・`showAll`・`hideAll`・`bulkProgress`・`bulkFailed`・`kind.*`(8 個)・`dialog.*`(`addTitle`・`filter`・`unassigned`・`add`・`none`・`site`・`noProjects`・`relatedName`)。行のボタンとメニューの先頭の項目は、各機能の一覧の行の同じボタンの文言(`model3d.row.show`・`hide`・`lock`・`unlock`、`hideVolume.row.hideOn`・`hideOff`・`showOutline`・`hideOutline`・`edit`、`viewPreset.edit`)も使う。知らせは `notice.projectSaveFailed`・`notice.projectLoadFailed`・`notice.projectSiteUnavailable`・`notice.projectRelatedMissing`(領域削除を開けないことの知らせは 2026-11-06 にスペースクリアと結んで除いた)。

### 63.9. 単体試験の方針

- 純関数(`project-api.ts`・`project-tree.ts`)は値を直接渡す。`ProjectStore` は一時フォルダ、口は `fakeIpcMain` と `ProjectBackend` の偽の `site` で試す。
- `ProjectService` は偽の `bridge`・`sources`・`actions` で、読み込み・保存の列・取り込み・開くを試す。選んだ行と 3D モデルの選択の連動(§63.5.1)は、偽の `sources.selectedModel` と、呼ばれた `actions.selectModel` を控える偽で、表の契機ごとに `selectedRow`・`expanded`・`revealSerial`・保存の有無を見る。`project-ports.ts` は偽のサービスで試す(`selectedModel`・`selectModel` が `scene` の口へつながり、`selectModel` が右パネルを出さないこと)。
- `modelItemIn` は、別のプロジェクトにあるモデル・深いフォルダの中のモデル・無いモデルを値で渡す。
- `ProjectReveal` は偽のスクロールの関数で、§63.7.2 の表の出来事を順に渡し、スクロールした行と回数を見る。
- 部品は原文と辞書の照合(テストの ID と辞書キーが ja / en にあること、行が `padding-left` で字下げしないこと、`ProjectReveal` と `select` への配線)だけを見て、振る舞い(実際のスクロール・狭い幅の見え方)は E2E(`e2e/project-explorer.spec.ts`)で見る。
- `app.config.ts` は原文の照合で、`Model3dSceneService.selectedId` を `modelSelectionChanged` へ渡す `effect` があることを見る。
- 行の操作(§63.5.3)は、純関数を状態の値で直接試し、`projectRowPort` は偽の各機能の口で `state` の組み立てと `run` が呼ぶ口を、`ProjectService.rowOps`・`menuHead`・`runOp` は偽の `rows` で試す。部品の描画・絵の表・辞書・配線は原文の照合と値の比較で見て、押下の結果は E2E(`e2e/project-explorer-row-actions.spec.ts`)で見る。
- まとめての切り替え(§63.5.4)の `runBulk` は偽の `bulk` で、呼ばれた口の順・知らせ・実行中・世代での打ち切りを見る。
- 拾うモード(§63.5.2)は、`ProjectService` を偽の `sources.nameOf` で作り `pickClick` の後に待ってから文書・`lastIntake`・`already` を見る。同じクリックの組は種類を混ぜて採る順を見る。`registerPickClickReceiver` は実物の `Model3dSceneService`、`#selectAt` は実物の `SiteViewController` と組んだ `Model3dController`(印の上・当たり無し・引き取らない受け手)、`labelClick` は偽の書き手の `labelAt` で試す。`Viewport`・`FloorMap`・`LeftPanel`・区画の部品の配線と辞書は原文の照合で見る。

### 63.10. 対応関係

| 機能設計 | 詳細設計 |
|---|---|
| §63.1 | §63.1 |
| §63.3 | §63.4・§63.7 |
| §63.3.1 | §63.7・§63.7.1 |
| §63.3.3 | §63.4・§63.5.1・§63.6・§63.7・§63.7.2 |
| §63.4 | §63.5・§63.6 |
| §63.5 | §63.5・§63.6 |
| §63.6 | §63.6・§63.7 |
| §63.6.1 | §63.5.2・§63.6・§63.7・§63.8 |
| §63.3.2 | §63.5.3・§63.7・§63.7.3・§63.8 |
| §63.3.4 | §63.5.3・§63.6・§63.7.3・§63.8 |
| §63.3.5 | §63.4・§63.5.4・§63.6・§63.7・§63.8 |
| §63.7 | §63.5・§63.6 |
| §63.8 | §63.2・§63.3 |
| §63.9 | §63.8 |
