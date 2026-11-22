<!-- detailed-design.md のパーツ(§63 プロジェクトエクスプローラー)。節番号(§)は通し番号。目次: ../detailed-design.md -->

## 63. プロジェクトエクスプローラー

機能設計は functional-design.md §63。移植元は mmview2 の `ng-apps/projects/mmview2/src/app/features/project-explorer/` で、写すのはツリーの組み立て(`project-explorer-tree.ts` の考え方)、同じアイテムは 1 か所だけの規則(`itemKey`)、3D モデルの選択との連動と見せる要求の通し番号(`project-explorer-model-selection.service.ts`・`revealSerial`)、高さの変化での入れ直しと字下げの空き要素(`project-explorer-panel.ts`)。IVION の POI の customData・ゲート・ポート・SDK の口は写さない(機能設計 §63.10)。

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
| `src/renderer/services/project.service.ts` | 新規 | `ProjectService`(§63.5)。選んだ行と 3D モデルの選択の連動と見せる要求の通し番号(§63.5.1)もここに持つ |
| `src/renderer/services/project-ports.ts` | 新規 | 他の機能のサービスから `ProjectSources`・`ProjectActions` を組む関数(§63.6)。3D モデルの選択を読む口と選ぶ口もここで組む |
| `src/renderer/services/site.service.ts` | 変更 | `attachView` で受けた controller の視点の口 `lookPort`(§63.6) |
| `src/renderer/services/measure.service.ts` | 変更 | `created`(`add` で置き終えた計測)と `loaded`(列を読み終えた) |
| `src/renderer/services/placement-catalog.service.ts` | 変更 | `created`(`place` で置いた配置) |
| `src/renderer/services/volume.service.ts` | 変更 | `created`(新しく保存した記録) |
| `src/renderer/app.config.ts` | 変更 | `ProjectService` の提供と、サイト・各機能の `created`・POI の一覧・3D モデルの選択の配線(§63.6) |
| `src/renderer/app/left-toolbar-layout.ts` | 変更 | 節の名前のキーと絵柄、`project` を押せない条件(サイトを開いていない間) |
| `src/renderer/app/left-panel.ts` | 変更 | 区画 `left-section-project` に `<sv-project-explorer>` |
| `src/renderer/app/project-explorer.ts` | 新規 | 区画の部品(§63.7)。行の字下げの空き要素と、見せる要求・ツリーの高さ・利用者の操作を `ProjectReveal` へ渡す配線 |
| `src/renderer/app/project-reveal.ts` | 新規 | `ProjectReveal`: 選んだ行を見える位置へ入れる・入れ直すかの判断(DOM を持たない。§63.7.2) |
| `src/renderer/app/project-add-dialog.ts` | 新規 | アイテムを足すダイアログ(§63.7) |
| `src/renderer/i18n/{ja,en}.json` | 変更 | `leftToolbar.section.project`・`project.*`・`notice.project*`(§63.8) |
| `e2e/project-explorer.spec.ts` | 新規 | 正常系の E2E(FT-4500〜FT-4504) |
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
  newId(): string;
  now(): number;
  t(key: string, params?: Readonly<Record<string, string | number>>): string;
}
```

- 状態: `doc`(null は開いていない・読み込み中)、`state`(`closed`・`loading`・`ready`)、`selectedRow`(行の ID。ノードかアイテムの ID)、`revealSerial`(見せる要求の通し番号。§63.5.1)、`lastIntake`(`{ itemId, name }`)。計算: `projects`・`selectedProject`・`rows`(`treeRows`)・`intakePath`。
- `siteChanged(handle, siteId)`: 世代を進めて写しと控えを捨て、`projectGet` を読む。違う世代の応答は捨てる。`loadFailed` なら `notice.projectLoadFailed`。関連プロジェクトから開いた先のサイトなら、読んだ後にそのプロジェクトを選ぶ(無ければ `notice.projectRelatedMissing`)。
- 書き: 文書を替える操作はどれも写しを先に替えてから `#save()`。送っている間は最新の文書だけを控えて応答の後に送る。失敗は `notice.projectSaveFailed`(`app:` の対象)、成功で消す。`aborted` は知らせない。
- 操作: `createProject(name)`・`createFolder(parentId, name)`・`rename(id, name)`・`removeNode(id)`・`removeItem(id)`・`move(id, dir)`・`setIntake(id)`・`selectProject(id)`・`toggle(id)`・`select(rowId)`(行のクリック。§63.5.1)・`addRefs(nodeId, kind, refs)`・`addViewpoint(nodeId)`・`addRelated(nodeId, link, name)`・`undoIntake()`・`open(itemId)`。`addRefs` の戻りは足した数と、入らなかった最初の 1 件の道筋(区画が「すでに入っています」を出す)。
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

### 63.6. 配線(`project-ports.ts`・`app.config.ts`)

- `ProjectSources` は、POI(`PoiService.rows` と `state`・表示の木で出しているもの `shownPois`)、3D モデル(`Model3dSceneService.rows`・表示中の行・`PlacementCatalogService.listState`)、計測(`MeasureService.measurements`・`visible`・`loaded`)、体積(`VolumeService.records`)、領域削除(`HideVolumeService.volumes`。画面から拾うは入っている立体だけ。§62.13)から候補・名前・既知の集合を返す。`known` は POI は `state` が `ready`、3D モデルは `listState` が `ready`、計測は `loaded` が真のときだけ集合を返し、他の種類は null。`selectedModel()` は `ProjectPortDeps.scene.selectedId()`(`Model3dSceneService.selectedId`)をそのまま返す。
- `ProjectActions.open(kind, ref)`: POI は `PoiService.open(id)`。3D モデルは `Model3dSceneService.select(id)` と右パネルの `models`。計測は `MeasureService.select(id)`・`fit(id)` と右パネルの `measure`。体積は右パネルの `volume` を出し、`records` に無ければ `loadList()` の後に探して `openRecord(item)`。領域削除は右パネルの `hideVolume` を出して `HideVolumeService.focus(id)`(除去を入りにして立体を見る視点へ移る。選んだ状態は作らない。§62.7)。ビュープリセットは右パネルを替えずに `ViewPresetService.restore(id)`(§70.5)。右パネルは `SettingsService.patch({ panels: { right: { open: true, section } } })`。
- `ProjectActions.selectModel(id)`: `scene.select(id)` だけを呼ぶ。3D モデルの一覧の行の押下(`Model3dPanel` の `pick`)と同じ口で、表示していない・ロック中のモデルも区別しない。`open` の 3D モデルと違って右パネルを出さない(機能設計 §63.3.3)。
- `saveView()`: `ViewPresetService.saveQuick()`(§70.5)を呼び、保存できれば `{ id, name }`、できなければ null。`ProjectService.addViewpoint(nodeId)` はこれを待ち、その間にサイトが替わっていなければ `addRefs(nodeId, 'viewPreset', [{ ref: id, name }])` で足す。
- ビュープリセットの候補・名前・既知の集合は `ViewPresetService.presets`(画面から拾うの候補にはしない)と `state`(`ready` のときだけ集合を返す)。`ViewPresetService.created` を `notifyCreated('viewPreset', id, name)` へ渡す。
- `goToView(view)`(前の版の視点のアイテムを開く): パノラマの表示なら `PanoViewService.back()`、設定の `projection` が違えば `patch`、`DollhouseService.setCamera(view.nav)`、2 フレーム待ってから `lookPort.setLook(cam)`(投影とカメラの種類の切り替えが視点を置き直した後に当てるため)。cam の縮尺は `savedViewMpp(view, lookPort.viewSize?.().height ?? null)`: `orthoMpp` があればその値、`orthoHeight` だけならその時の描く面の高さ(px)で割った値、どちらも無い・高さが分からなければ持たせない。`SiteViewController.setLook` は平行投影の間はその縮尺で一人称を置く(詳細設計 §53.6)。
- `openSite(link)`: 選択中のインスタンス ID が違う、またはサイトの一覧に無ければ偽。あれば `ProjectService` に開いた後に選ぶプロジェクトを控え、`SiteService.openSite(site)`。
- `SiteService.attachView(view)` の引数を `SiteViewPort & Partial<LookPort>` にし、`setLook` と `navigator` があれば `lookPort` として持つ(`detachView` で捨てる)。`LookPort` は `{ readonly navigator: { readonly camera: CloudCamera | null }; setLook(cam: CloudCamera): void; viewSize?(): { width; height } }`(`viewSize` は `SiteViewController.viewSize`)。
- `app.config.ts`: `ProjectService` を作り、`effect` で `SiteService.openHandle` の変化を `siteChanged`、各機能の `created` を `notifyCreated`、`PoiService.list` を `poisChanged` へ、`Model3dSceneService.selectedId` を `modelSelectionChanged` へ渡す(`untracked` で呼ぶ)。

### 63.7. 部品

- `<sv-project-explorer>`(`data-testid="project-explorer"`): 見出しの `project-add`、ドロップダウン `project-select`、プロジェクトの「⋮」`project-menu`、取り込み先の帯 `project-intake`(道筋の文字 `project-intake-path`・`project-pick`・`project-intake-clear`)、知らせ `project-intaken` と `project-intake-undo`、行 `project-row`(`data-kind` は `folder` かアイテムの種類、`data-id`、`aria-selected`)、行の矢印 `project-toggle`、参照切れの札 `project-broken`、行の「⋮」`project-row-menu`、メニューの項目 `project-cmd-<名前>`(`addFolder`・`addItems`・`addView`・`setIntake`・`rename`・`up`・`down`・`remove`・`open`・`unlink`)、名前のダイアログ `project-name-dialog`(入力 `project-name-input`・`project-name-ok`)、すでに入っているの知らせ `project-already`。メニューは `row-menu.ts` の `rowMenuAnchor` で置く。削除の確認は `ConfirmRequests.ask`。行の押下は `ProjectService.select`、ダブルクリックは従来どおり(フォルダは `toggle`、アイテムは `open`)。開閉の矢印と「⋮」は押下を行へ伝えない(`stopPropagation`)。
- `<sv-project-add-dialog>`(`data-testid="project-add-dialog"`): 種類のタブ `project-add-tab-<kind>`、絞り込み `project-add-filter`、未所属だけ `project-add-unassigned`、候補の行 `project-add-row`(チェック `project-add-check`)、関連プロジェクトのサイト `project-add-site`、入れる `project-add-ok`、キャンセル `project-add-cancel`。

#### 63.7.1. 行の幅と字下げ

- 字下げは行の `padding-left` でなく、行の先頭の空き要素(`class="indent"`)の幅 8 px + 深さ × 16 px で作る。`padding` は flex の縮みの対象にならず、深い行で「⋮」が区画の外へ押し出されるため(機能設計 §63.3.1)。
- 縮む順(種類の文字 → 名前 → 字下げ)は `flex-shrink` の重みで作る: 種類の文字に大きな重み、名前に普通の重み、字下げにごく小さな重みを持たせ、3 つとも `min-width: 0` にする。最小幅に当たった要素は縮みから外れ、残りが次の要素へ回るので、名前が 0 になった後に字下げが詰まる。開閉の矢印・絵柄・札・「⋮」は `flex: none`。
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


### 63.8. 辞書

`leftToolbar.section.project` と、名前空間 `project` の `title`・`add`・`menu`・`empty`・`treeEmpty`・`noSite`・`loading`・`intakeNone`・`intakeLabel`・`intakeTag`・`intakeClear`・`pick`・`intaken`・`undo`・`broken`・`already`・`defaultProject`・`defaultFolder`・`defaultView`・`ok`・`nameNewProject`・`nameNewFolder`・`nameRename`・`removeTitle`・`removeBody`・`cmd.*`(10 個)・`kind.*`(8 個)・`dialog.*`(`addTitle`・`pickTitle`・`filter`・`unassigned`・`add`・`none`・`site`・`noProjects`・`relatedName`)。知らせは `notice.projectSaveFailed`・`notice.projectLoadFailed`・`notice.projectSiteUnavailable`・`notice.projectRelatedMissing`(領域削除を開けないことの知らせは 2026-11-06 にスペースクリアと結んで除いた)。

### 63.9. 単体試験の方針

- 純関数(`project-api.ts`・`project-tree.ts`)は値を直接渡す。`ProjectStore` は一時フォルダ、口は `fakeIpcMain` と `ProjectBackend` の偽の `site` で試す。
- `ProjectService` は偽の `bridge`・`sources`・`actions` で、読み込み・保存の列・取り込み・開くを試す。選んだ行と 3D モデルの選択の連動(§63.5.1)は、偽の `sources.selectedModel` と、呼ばれた `actions.selectModel` を控える偽で、表の契機ごとに `selectedRow`・`expanded`・`revealSerial`・保存の有無を見る。`project-ports.ts` は偽のサービスで試す(`selectedModel`・`selectModel` が `scene` の口へつながり、`selectModel` が右パネルを出さないこと)。
- `modelItemIn` は、別のプロジェクトにあるモデル・深いフォルダの中のモデル・無いモデルを値で渡す。
- `ProjectReveal` は偽のスクロールの関数で、§63.7.2 の表の出来事を順に渡し、スクロールした行と回数を見る。
- 部品は原文と辞書の照合(テストの ID と辞書キーが ja / en にあること、行が `padding-left` で字下げしないこと、`ProjectReveal` と `select` への配線)だけを見て、振る舞い(実際のスクロール・狭い幅の見え方)は E2E(`e2e/project-explorer.spec.ts`)で見る。
- `app.config.ts` は原文の照合で、`Model3dSceneService.selectedId` を `modelSelectionChanged` へ渡す `effect` があることを見る。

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
| §63.7 | §63.5・§63.6 |
| §63.8 | §63.2・§63.3 |
| §63.9 | §63.8 |
