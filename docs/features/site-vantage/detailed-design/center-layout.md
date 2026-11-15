<!-- detailed-design.md のパーツ(§58 中央パネルの分割レイアウトとペインの選択)。節番号(§)は通し番号。目次: ../detailed-design.md -->

## 58. 中央パネルの分割レイアウトとペインの選択

機能設計は functional-design.md §58。移植元は無い(bundle-editor の中央パネルの上下の分け方 §21.4.11 を一般化したもの)。

### 58.1. ファイル構成

| ファイル | 区分 | 中身 |
|---|---|---|
| `src/shared/bridge-api.ts` | 変更 | `CenterLayout` の型・`AppSettings.center`・`SettingsPatch.center`(§58.2) |
| `src/shared/center-layout.ts` | 新規 | レイアウトの既定・読み・検証・操作・表示の大きさの純関数(§58.3)。main と renderer が使う |
| `src/main/settings-store.ts` | 変更 | `center` の読み・保存・既定の差し替え(§58.4) |
| `src/main/test-hooks.ts`・`src/main/main.ts` | 変更 | 試験の設定の種 `SITE_VANTAGE_TEST_CENTER_LAYOUT`(§58.12) |
| `src/renderer/app/splitter.ts` | 変えない | 境目のドラッグは `trackSplitDrag` を使う。`fitMapHeight`・`dragMapHeight` は使われなくなるが残す(§21.4.11) |
| `src/renderer/app/viewport.ts` | 変更 | ペインの並び・境目・メニューの配線・地図の開閉の写し・立面の口(§58.5) |
| `src/renderer/app/pane-menu.ts` | 新規 | ペインのメニューの部品(§58.6) |
| `src/renderer/app/elevation-pane.ts` | 新規 | 点群の立面のペインの部品(§58.9) |
| `src/renderer/app/floor-map.ts` | 変更 | 閉じる・開くの除去、見出しの行のメニューの置き場(§58.11) |
| `src/renderer/view/view-engine.ts` | 変更 | 副ペインのパス `addSubView`(§58.7) |
| `src/renderer/view/cloud-edl.ts` | 変更 | 描画先の大きさの引数(§58.7) |
| `src/renderer/view/elevation-camera.ts` | 新規 | 立面のカメラ・範囲・操作・視点の印の純関数(§58.8) |
| `src/renderer/view/lod-selector.ts`・`cloud-view.ts`・`site-view-controller.ts` | 変更 | 複数のカメラの LOD(§58.10) |
| `src/shared/test-probe.ts` | 変更 | 試験の口 `layout()`・`elevation()`(§58.12) |
| `src/renderer/i18n/{ja,en}.json` | 変更 | 名前空間 `layout`。`view.ops`・`view.dollhouseDisplay`(§58.17) |
| `src/renderer/app/hover-menu.ts` | 新規 | 副ペインの「視点の操作」のポップオーバーの開閉 `HoverMenu`(§58.17) |
| `src/renderer/app/view-ops-menu.ts` | 新規 | 段の型と組み立て、ボタンの絵柄 `ViewOpsGlyph`、副ペインのボタンとポップオーバー `ViewOpsMenu`(§58.17) |
| `src/renderer/app/view-ops-panel.ts` | 新規 | 「視点の操作」のパネルの中身 `ViewOpsPanel`(§58.17) |
| `src/renderer/app/view-ops-floating.ts` | 新規 | プライマリの「視点の操作」のフローティング `ViewOpsFloating` と位置の純関数(§58.17) |
| `src/shared/bridge-api.ts`・`src/main/settings-store.ts`・`src/renderer/services/settings.service.ts` | 変更 | 設定 `panels.viewOps` の型・既定・読み・検証・合わせ方(§58.17.4) |
| `e2e/support/app.ts` | 変更 | 子の環境に `SITE_VANTAGE_TEST_CENTER_LAYOUT=legacy`(既定) |

`mark-composite.ts` は変えない(合成はプライマリビューの描画だけで行う。立面は印の合成を使わない)。

### 58.2. 設定の型(`bridge-api.ts`)

```ts
export const PANE_KINDS = ['view3d', 'map', 'elevation'] as const;
export type PaneKind = (typeof PANE_KINDS)[number];
export const ELEVATION_FACINGS = ['north', 'east', 'south', 'west'] as const;
export type ElevationFacing = (typeof ELEVATION_FACINGS)[number];
export const PANE_CROPS = ['linked', 'own', 'off'] as const;
export type PaneCrop = (typeof PANE_CROPS)[number];
export interface PaneSetting { readonly kind: PaneKind; readonly facing: ElevationFacing; readonly crop: PaneCrop }
export interface RowLayout { readonly split: boolean; readonly ratio: number; readonly left: PaneSetting; readonly right: PaneSetting }
export interface CenterLayout { readonly split: boolean; readonly ratio: number; readonly top: RowLayout; readonly bottom: RowLayout }
```

- `AppSettings.center: CenterLayout`、`SettingsPatch.center?: CenterLayout`(全体を渡す。一部だけの変更は受けない)。
- `facing` と `crop` は種類が立面でなくても持つ(立面に替えたときに使う)。`crop` の既定は `linked`(読みで欠けていれば `linked`。§58.15)。
- `panels.map` の型と `SETTINGS_LIMITS.mapPanel` は残す(読み書きはするが画面は使わない)。

### 58.3. `center-layout.ts`(純関数)

定数:

| 名前 | 値 |
|---|---|
| `CENTER_RATIO` | `{ min: 0.1, max: 0.9 }` |
| `DEFAULT_CENTER_RATIO` / `DEFAULT_ROW_RATIO` | 0.6 / 0.5 |
| `MIN_PANE_PX` | 120 |
| `LAYOUT_SPLITTER_PX` | 5 |
| `DEFAULT_CENTER_LAYOUT` | 上下に分け 0.6。上: 分けない 0.5、左 view3d・北、右 elevation・東。下: 分ける 0.5、左 map・北、右 elevation・北 |
| `LEGACY_CENTER_LAYOUT` | 上下に分け 0.66。上は既定と同じ。下: 分けない 0.5、左 map・北、右 elevation・北 |
| `PANE_SLOTS` | `['top-left', 'top-right', 'bottom-left', 'bottom-right']`(型 `PaneSlot`) |

関数:

- `readCenterLayout(v: unknown, fallback: CenterLayout): CenterLayout` — 寛容な読み。`split` が真偽でなければ fallback の値、`ratio` が有限の数でなければ fallback の値で、数なら `CENTER_RATIO` に挟む。段・ペインも同じく項目ごとに fallback で埋め、最後に `fixCenterLayout` を通す。
- `parseCenterLayout(v: unknown): CenterLayout | null` — 厳しい検証(`settings:update` の引数)。知らないキー・型の違い・比の範囲外・上の段の左の種類が `view3d` でない・`view3d` が他の位置にある・`map` が 2 つ以上なら null。
- `fixCenterLayout(l)`: 上の段の左の種類を `view3d` にし、他の位置の `view3d` を `elevation` にし、`PANE_SLOTS` の順で 2 つ目以降の `map` を `elevation` にする。
- `paneAt(l, slot)`: その位置の `PaneSetting`。`visibleSlots(l)`: 出ている位置(上の段の左は常に、上の右は上の段を分けているとき、下の左は上下に分けているとき、下の右は上下に分けて下の段も分けているとき)。`isPrimary(slot)` は `slot === 'top-left'`。
- `paneChoices(slot)`: `top-left` は `['view3d']`、他は `['map', 'elevation']`。
- `setPaneKind(l, slot, kind)`: 選べない種類なら l をそのまま返す。`map` を選ぶと他の位置の `map` を `elevation` にする(向きは保つ)。`setPaneFacing(l, slot, facing)`。
- `setRowSplit(l, row: 'top' | 'bottom', split)`、`setCenterSplit(l, split)`、`setRatio(l, which: 'center' | 'top' | 'bottom', ratio)`(`CENTER_RATIO` に挟む)、`resetRatio(l, which)`(既定の比)。
- `mapShown(l)`: 出ている位置に `map` があるか。`elevationSlots(l)`: 出ている立面の位置。
- `splitPx(total, ratio)`: 境目を除いた長さ `avail = max(0, total − LAYOUT_SPLITTER_PX)` を比で分けた前の長さ(丸めて整数)。`avail < 2 × MIN_PANE_PX` なら `avail / 2` の丸め、そうでなければ `[MIN_PANE_PX, avail − MIN_PANE_PX]` に挟む。
- `ratioFromPx(px, total)`: `px ÷ avail` を `CENTER_RATIO` に挟む(ドラッグの比)。

### 58.4. 設定の保存(`settings-store.ts`)

- `normalizeSettings(o, instanceIds, centerDefault = DEFAULT_CENTER_LAYOUT)` は `center: readCenterLayout(o['center'], centerDefault)` を足す。`readView` は `display` を `readPaneDisplay`(`pane-display.ts`。項目ごとに寛容、無ければ既定)で読み、`parseView` は `isPaneDisplay`(8 項目がそろって正しい)で拒む(2026-11-07)。
- `SettingsStore` の構築の引数に `centerDefault?: CenterLayout` を足し、読み込み(ファイルが無い・読めない場合を含む)の既定に使う。
- `parseSettingsPatch` は `center` を `parseCenterLayout` で確かめ、null なら引数全体を拒む。反映は `center` を丸ごと置き換える。

### 58.5. `Viewport` のペインの並び

- 中央パネルの部品(`sv-viewport`)は `.layout`(縦の flex)を持ち、上の段(`.row.top`)・上下の境目・下の段(`.row.bottom`)を置く。段は横の flex で、左のペイン・左右の境目・右のペインを置く。ペインは `data-testid="layout-pane-<位置>"`・`data-kind`・`data-slot` を持つ。
- 大きさ: `ResizeObserver` で `sv-viewport` の幅と高さを追い、上の段の高さ = `split ? splitPx(高さ, ratio) : 高さ`、左のペインの幅 = `row.split ? splitPx(幅, row.ratio) : 幅` を px で当てる。下の段・右のペインは残りを使う(`flex: 1`)。
- プライマリビューのペインは常に同じ DOM の位置に置き(`@if` で包まない)、中に今の `.stage`(`view-canvas`・`mark-canvas`・重ねの層・道具・状態行)と断面の帯を置く。WebGL の canvas は作り直さない。道具の帯(`.tools`)は左の余白をメニューのボタンの分(32 px)空ける。
- 他のペインは種類で `<sv-floor-map>`(`class="in-pane"`)か `<sv-elevation-pane>` を置き、サイトを開いていなければ案内(`layout-pane-guide`)を出す。
- 境目のドラッグ: `trackSplitDrag` で、動かす間は `#dragLayout`(表示のための仮のレイアウト)を替え、離したら `settings.patch({ center })`。ダブルクリックは `resetRatio` を保存する。
- 地図の開閉の写し: effect で `FloorMapService.syncOpen(mapShown(layout))`(`setOpen` は呼ばない)。
- 立面の口(`ElevationHost`): `engine()`(`ViewEngine | null`)・`controller()`(`SiteViewController | null` の signal)・`aspect()`(プライマリビューの縦横比)・`cropBox()`(クロップの箱かnull)・`theme`(強調色)を渡す。

### 58.6. `PaneMenu`(`pane-menu.ts`)

- 入力: `slot: PaneSlot`、`layout: CenterLayout`。出力: `changed: CenterLayout`(新しいレイアウト)。
- ボタン `pane-menu-<位置>`(三本線の SVG、title と aria-label は `layout.menu` に種類の名前を添える)。`.menu-btn` は 32 × 30 px、SVG 18 px・stroke 1.4(3D の `.btn.icon-btn` と同じ寸法)。ホストは `top: 8px; left: 8px`(2D マップも同じ。見出しの行に置く `in-head` の変種は 2026-11-07 に除いた)。メニューは `top: 34px`。押すとメニュー(`role="menu"`)を開き、項目(`role="menuitemradio"` / `menuitem`)は機能設計 §58.4 の順と testid。プライマリビューの種類の項目は `aria-disabled="true"`。
- 項目を押したら center-layout.ts の操作の結果を `changed` へ出して閉じる。外のクリック(`document:pointerdown` で自分の外)と Escape で閉じる。

### 58.7. 副ペインのパス(`view-engine.ts`・`cloud-edl.ts`)

```ts
export interface SubViewFrame {
  readonly camera: OrthographicCamera | PerspectiveCamera;
  /** ペインの CSS px。 */
  readonly width: number;
  readonly height: number;
  /** 描くシーンの直下の子(他の子は描く間だけ隠す。隠れている子も描く間だけ出す)。 */
  readonly only: readonly Object3D[];
  /** 描く直前(scale は canvas に収める縮尺 0〜1)と直後に呼ぶ。uniform の差し替えと戻し。 */
  before?(scale: number): void;
  after?(): void;
  /** エッジの強調を掛ける点群の根(§47.6)。 */
  readonly edlCloud?: Object3D | null;
  /** 点群の後に描くロケーションマーカー(省けば描かない。2026-11-07)。 */
  readonly marks?: SubViewMarks;
}
/** 副ペインのロケーションマーカーの層。 */
export interface SubViewMarks {
  readonly scene: Scene;
  /** 点群の深度で隠す(プライマリの遮蔽の合成 §21.4.16 と同じ)。 */
  readonly occlude: boolean;
  before(heightPx: number): void;
  after(): void;
}
export interface SubView {
  /** 描かないときは null。 */
  prepare(): SubViewFrame | null;
  /** canvas の bitmap の (sx, sy, sw, sh)(device px、上が 0)に描いた。 */
  present(source: HTMLCanvasElement, sx: number, sy: number, sw: number, sh: number): void;
}
```

- `ViewEngine.addSubView(sub): () => void` — 登録と解除。`#draw` はプライマリビューを描く前に、登録順に各副ペインを描く。
- 1 つの副ペイン: `scale = min(1, cssW ÷ width, cssH ÷ height)`(cssW・cssH は `setSize` に渡した大きさ)、`vw = floor(width × scale)`、`vh = floor(height × scale)`。どちらかが 1 未満なら描かない。`before(scale)` → シーンの子の `visible` を控えて `only` だけを出す → `setViewport(0, 0, vw, vh)`・`setScissor(0, 0, vw, vh)`・`setScissorTest(true)` → 副ペインごとの `CloudEdlPass`(`setEdl` は主の描き方と同じ根)で `render(renderer, scene, camera, null, { width: vw × 画素比, height: vh × 画素比 })` → `marks` があれば印を描く(`marks.occlude` なら `render` の描く先を副ペインごとの `MarkComposite` の描画先(dw × dh)にし、`drawSolids(renderer, scene, 登録された根, camera)` で `only` に入っている置いた物の根だけを深度だけの描画先へ描き(pano-map 詳細設計 §21.4.16)、`compose(renderer, { scene: marks.scene, before: () => marks.before(vh) }, camera)` で色と寄せた深度を写してから印を深度の比較付きで描く(§21.4.16 と同じ)。違えば `marks.before(vh)` の後に `marks.scene` を地なし・消さずに重ねる。どちらも `marks.after()`)→ `visible` を戻す → `setScissorTest(false)`・`setViewport(0, 0, cssW, cssH)` → `after()` → `present(canvas, 0, canvas.height − dh, dw, dh)`(dw・dh は `floor(vw × 画素比)`・`floor(vh × 画素比)`)。
- `CloudEdlPass.render` の第 5 引数 `size?: { width; height }`(device px): 渡せば描画先の大きさと `uSize` に使う(無ければ今までどおり描画バッファの大きさ)。画面へ描くときの `gl_FragCoord` は副ペインの原点が (0, 0) なので式は変えない。
- 解除した副ペインの `CloudEdlPass` は捨てる。`dispose` で全部を捨てる。
- 副ペインを登録している間も、`renderMarks`・`pickMarks` はプライマリビューの合成の描画先だけを使う(変えない)。

### 58.8. `elevation-camera.ts`(純関数)

- `ElevationView = { cu: number; cz: number; height: number; cd?: number }`(画面の右の向きの座標・高さの中心、見せる高さ m、視線の向きの座標 cd。省けば 0)。
- `ElevationYaw = ElevationFacing | number`(方位の度。東 0・北 90)。`FACING_YAW = { north: 90, east: 0, south: −90, west: 180 }`。
- `facingDir(f)`: 北 (0, 1, 0)・東 (1, 0, 0)・南 (0, −1, 0)・西 (−1, 0, 0)、方位なら (cos, sin, 0)。`facingRight(f)` = `facingDir(f) × (0, 0, 1)`(北なら (1, 0, 0))。
- `ELEVATION_HEIGHT = { min: 0.5, max: 50_000 }`、`ELEVATION_WHEEL_RATE = 0.001`(`height × exp(deltaY × rate)`)、`ELEVATION_FIT_MARGIN = 1.1`、`SIGHT_PX = 60`、`SIGHT_MIN_RATIO = 0.02`。
- `sideView(center, yaw, height): ElevationView` — `cu = center · right`、`cz = center.z`、`cd = center · dir`、見せる高さを挟む(2026-11-06 にサイドビュー固定へ改め、`centerOn`・`initialView`・`fitView`・`panElevation`・`zoomElevation` を除いた)。
- `rotateElevation(yaw, dx, widthPx)`: `view-lock.ts` の `lockRotate(lockOrbit('side', …, yaw, …), dx, widthPx).yaw`(§60 のサイドの固定と同じ量)。`zoomHeight(height, deltaY)`: `height × exp(deltaY × rate)` を挟む。
- `fitHeightAbout(points, center, yaw, aspect)`: `2 × max(|z − cz|, |u − cu| ÷ aspect) × ELEVATION_FIT_MARGIN` を挟む(中心を動かさずに収める)。
- `projectElevation(view, facing, w, h, p)`: `k = h ÷ height`、`x = w/2 + (p·right − cu) × k`、`y = h/2 − (p.z − cz) × k`。`unprojectElevation(view, facing, w, h, x, y)`: `{ u, z }`。
- `sightMarks(cam: { position; yaw; pitch; fov }, aspect, facing, view, w, h)`: `{ at: { x, y }, rays: { kind: 'center' | 'edge'; x; y }[] }`。3 つの向き(`direction(yaw, pitch)` と、水平の半画角 `atan(aspect × tan(fov/2))` だけ yaw を左右へずらした 2 つ)を (右の成分, z の成分) へ写し、長さが `SIGHT_MIN_RATIO` 未満なら除き、他は正規化して `SIGHT_PX` 延ばした端点。
- `writeElevationCamera(camera: OrthographicCamera, view, facing, aspect)`: 注視 = `right × cu + dir × cd + (0, 0, cz)`、位置 = 注視 − `dir × ORTHO_DEPTH_M`、上 = +z、範囲 = `±height/2 × aspect` と `±height/2`、近い面 `ORTHO_NEAR_M`・遠い面 `ORTHO_FAR_M`(注視の手前 300 m から奥 19.7 km を描く。点群の平行投影と同じ。cd を持たなかった版は原点のまわりだけを描き、原点から遠いサイトで真っ黒になった)。

### 58.9. `ElevationPane`(`elevation-pane.ts`)

- 入力: `slot`・`facing`・`host: ElevationHost`。テンプレートは `<canvas data-testid="elevation-canvas">` と向きの札(`elevation-facing`)。`:host` は `data-testid="elevation-pane"`・`data-facing`。
- 状態: `#yaw`(方位)・`#height`(見せる高さ)・`#center`(サイトの箱の中心)・`#view`・`#facingSeen`、`renders`(描いた回数)、`#marks`(最後に描いた視点の印)。
- `#sync()`: サイトの箱(`view.bounds()`。表示していないデータセットも含む)が無ければ偽。中心 = 効いているクロップの箱(`#effectiveBox()`: `linked` は `CropService.box()`、`own` は `paneBox(slot)`、`off` は null)があればその中心、無ければサイトの箱の中心(`view-lock.ts` の `boxCenter`)。ただし箱のドラッグの間(このペインの own の取っ手、`linked` でプライマリの `CropController.dragging` か `CropService.mapLive()`)は前の中心を保ち、離した後の描画で追う。向きが替わった・`#yaw` が null なら `FACING_YAW[facing]`。`#height` が null なら `fitHeightAbout(箱の 8 隅, 中心, yaw, aspect)`。`#view = sideView(中心, yaw, height)`。
- 副ペイン(`engine.addSubView`): `prepare` は `#sync()` の後に `writeElevationCamera` し、`only = [view.root]`。`before(scale)` は `uViewportHeight = height`・`uPixelRatio = 画素比 × scale`・`uDollhouse = false` を控えて当て、`after` で戻す。`present` は 2D の canvas(大きさ = CSS px × 画素比)へ `drawImage` で広げて写し、`sightMarks` を描き、`renders` を増やす。
- LOD の口(`controller.addLodView`): `#sync()` の後のカメラと `{ camera, height }` を返す(出ていなければ null)。
- 操作: `pointerdown`(左)で捕まえ、`pointermove` の横の動きで `rotateElevation`(押した時の方位から。縦の動きは使わない)、ホイールで `zoomHeight`(`preventDefault`)、ダブルクリックで `fitHeightAbout`(効いているクロップの箱があればその 8 隅とその中心、無ければサイトの箱とその中心)。どれも `engine.requestRender()` と `controller.requestReselect()`。own の箱の既定(§58.15)はサイトの箱の中心の `cropBoxAt`。
- 試験の口 `elevation()` の各要素に `yaw`(方位)と `center`(サイトの箱の中心)を足す。
- 大きさの変化(`ResizeObserver`)で canvas を合わせて描き直しと選び直しを求める。破棄で副ペインと LOD の口を解除する。

### 58.10. 複数のカメラの LOD

- `LodSelector.select(view: LodCamera | readonly LodCamera[], …)`: 配列を受ける。各候補は全部のカメラで今の式を求め、`priority` と `pixels` は最大、`inFrustum` はどれか 1 つで真。範囲(`maxDistance`)は透視のカメラごとに当てる(平行投影は今までどおり当てない)。カメラが 1 つなら今の結果と同じ。
- `CloudView.updateViews(views: readonly LodCamera[])` を足し、`update(camera, height)` は `updateViews([{ camera, height }])` にする。範囲は `limits` に `maxDistance` を入れて渡し、選ぶ側がカメラごとに判定する。
- `SiteViewController.addLodView(fn: () => LodCamera | null): () => void` を足す。`reselectNow` は、点群の表示の間(平面図・平行投影を含む)は今のカメラと足した口の和、パノラマの表示の間は足した口だけ(無ければ今までどおり選び直さない)で `updateViews` する。

### 58.11. `FloorMap`

- 見出しの行の閉じる・開くのボタンを除く。`.head` は canvas の上に重ねる帯(`position: absolute; top: 8px; left: 48px; right: 8px`。左端はペインのメニュー(8 + 32 px)の右に他のボタンと同じ 8 px の隙間。帯の `.tools` も同じ 48 px。2026-11-07、`pointer-events: none`、子は `auto`)で、`.floor`(高さ 30 px、`.btn` と同じ地・枠)と `.legend`(`.spacer` の右、高さ 30 px のチップ)を置く。題は出さない。`.body` は `inset: 0`(`.reason` は帯の下から)。2D マップの閉じるボタン `pane-close-<位置>` は `viewport.ts` の `.btn.icon-btn.pane-close`(`top: 8px; right: 8px`、SVG 18 px)。
- `FloorMapService.open` は Viewport の写し(§58.5)だけが替える。`saveOpen`(`panels.map.open` の保存)は呼ばれなくなる。

### 58.12. 試験の口と試験の設定の種

- `TestOptions.centerLayout: 'legacy' | 'default' | null`(環境変数 `SITE_VANTAGE_TEST_CENTER_LAYOUT`)。main は `legacy` のとき `SettingsStore` の `centerDefault` に `LEGACY_CENTER_LAYOUT` を渡す。`e2e/support/app.ts` の `childEnv` は既定で `legacy` を入れ、`extraEnv` で `default` に替えられる。
- `CenterLayoutRendererProbe`:
  - `layout(): { layout: CenterLayout; panes: { slot; kind; facing; x; y; width; height }[] }`(画面の CSS px。出ている位置だけ)。
  - `elevation(): { slot; facing; size: [w, h]; view: ElevationView | null; renders: number; at: { x; y } | null; rays: { kind; x; y }[]; dir: Vec3 }[]`。

### 58.13. 単体試験の対象とカバレッジの除外

- 対象: `hover-menu.ts` の `HoverMenu`、`view-ops-menu.ts` の `orientOps`・`lockOps`・`parseViewOp`、`view-ops-floating.ts` の位置の純関数、`panels.viewOps` の読みと検証(§58.17)、`center-layout.ts` の全関数、`settings-store.ts` の `center` の読みと検証、`elevation-camera.ts` の全関数、`lod-selector.ts` の複数のカメラ、`cloud-view.ts` の `updateViews`、`SiteViewController` の `addLodView` と `reselectNow`、`cloud-edl.ts` の `size` の引数、部品の原文(testid・辞書の鍵)。
- 除外: `Viewport`・`PaneMenu`・`ElevationPane`・`ViewOpsMenu`・`ViewOpsFloating` の DOM の配線と描画(フローティングのドラッグと既定の位置は E2E で見る)、`ViewEngine.addSubView` の WebGL の描画は E2E(`e2e/center-layout.spec.ts`)で見る。

### 58.14. 対応関係

| 機能設計 | 詳細設計 |
|---|---|
| §58.1 | §58.2・§58.3 |
| §58.3 | §58.3・§58.5 |
| §58.4 | §58.6・§58.11 |
| §58.5 | §58.7 |
| §58.6 | §58.8・§58.9 |
| §58.7 | §58.8・§58.9 |
| §58.8 | §58.9・§58.10 |
| §58.9 | §58.2・§58.4・§58.12・§58.16 |
| §58.10 | §58.12 |
| §58.13 | §58.15 |
| §58.14 | §58.16 |
| §58.15 | §58.17 |

### 58.15. 立面のペインのクロップ

- 保存(`src/shared/crop.ts`・`bridge-api.ts`・`settings-store.ts`): `PaneCropRow = { instanceId; siteId; pane: PaneSlot; box: CropBox }`、`AppSettings.paneCrops: readonly PaneCropRow[]`、`SettingsPatch.paneCrop?: { instanceId; siteId; pane; box: CropBox | null }`。`readPaneCropRows(v, instanceIds)`(形・範囲の合わない行と知らない位置・インスタンスの行を捨て、同じ組は後ろを残し、後ろの 500 行)、`parsePaneCropPatch(v)`、`applyPaneCropPatch(rows, patch)`(同じ組を除いて末尾へ。box が null なら消すだけ)、`findPaneCrop(rows, instanceId, siteId, pane)`。インスタンスの削除で行を消すのは `crops` と同じ。
- レイアウト(`center-layout.ts`): `readCenterLayout` は `crop` が `PANE_CROPS` に無ければ fallback の値(既定は `linked`)、`parseCenterLayout` は欠けた・知らない `crop` を拒む。`setPaneCrop(l, slot, crop)` を足す(プライマリビューの位置は替えない)。
- `CropService`: `paneBoxes: Signal<ReadonlyMap<PaneSlot, CropBox>>`(開いたサイトの `paneCrops` を `follow` で読む)、`paneBox(slot)`、`setPaneBox(slot, box, done)`(done のときだけ `paneCrop` を保存)、`ensurePaneBox(slot, fallback: () => CropBox | null)`(無ければ primary の箱か fallback の箱を置いて保存)。
- `CloudView.pushCrop(box: CropBox | null)`・`popCrop()`: 共有の `uCrop` と載っているノードの `uCropMatrix` を box に替え、`popCrop` で元の箱へ戻す(元と同じ参照なら何もしない)。選び直しの箱(`#cropOriented`)は替えない。
- LOD: `LodCamera.crop?: OrientedBox | null`(undefined はクロップの箱の引数を使う)。`LodSelector.select` は候補ごとにカメラのクロップの箱で判定し、どのカメラでも「視野に入りかつ箱と交わる」でなければ選ばない(子も探さない)。
- `CropLayerState.edgeColor?: string`(無ければ黄)。線だけを描くときは `handles: []`。
- `ElevationPane`:
  - `crop` が `own` のとき、箱を `CropLayer`(取っ手なし・黄)の線で描き、`CropService.edit()` が真なら `elevation-camera.ts` の `elevationBoxRect`・`elevationBoxHandles` で求めた辺の中点の四角(`ELEVATION_HANDLE_PX` = 10)を写した後の 2D の canvas に描く(プライマリビューがクロップしていなくても効く)。
  - 純関数(`elevation-camera.ts`): `elevationBoxRect(box, facing, view, w, h)`(8 隅を写した矩形)、`elevationBoxHandles(rect)`(`top`・`bottom`・`left`・`right` の位置)、`pickElevationBoxHandle(rect, x, y)`(半径 `ELEVATION_HANDLE_HIT_PX` = 8 の内の最も近い辺、無ければ矩形の中は `move`、外は null)、`dragElevationBox(start, handle, facing, view, h, dx, dy)`(1 px = 見せる高さ ÷ 高さ m。`top`・`bottom` は向かいの面を保って z の辺を、`left`・`right` は画面の右の向きとの余弦の絶対値が大きい箱の軸の辺を余弦(下限 0.2)で割った量だけ変えて向かいの面を保ち、`move` は中心を右の向きと z へ動かす。辺は 0.1〜100,000 m に挟む)。
  - `own` に替わったら `ensurePaneBox(slot, …)`(fallback は §58.13 のペインの見ている中心の `cropBoxAt`)。
  - 押下: 修飾キーの無い左ボタンで `pickElevationBoxHandle` が当たればドラッグは箱(動かす間は `setPaneBox(…, false)`、離したら箱が変わっていれば `setPaneBox(…, true)`)、当たらなければ平行移動。ホバーは `grab`、ドラッグ中は `grabbing`。Escape は押した時の箱へ戻す(保存しない)。
  - 描く: 副ペインの `before` で `CloudView.withCrop` 相当で `pushCrop`(`linked` は今の箱のまま、`own` はペインの箱、`off` は null)、`after` で `popCrop`。`only` に点群の根・ペインの取っ手の層・線だけの層を入れる(層は描く間だけ出す)。
  - 線だけの層: `off` のとき、プライマリビューの箱(黄)と、他の `own` のペインの箱(水色 `#7fd3ff`)。
  - LOD の口の `crop`: `linked` は undefined、`own` はペインの箱の `cropOriented`、`off` は null。
- プライマリビューの線だけの層(`Viewport`): `CropService.box()` が null の間、`own` のペインの箱ごとに `CropLayer` を作って水色の線だけを描く(立面の副ペインの描画では隠れる)。
- 試験の口: `elevation()` の各要素に `crop`(設定)・`box`(切り取りに当てている箱か null)・`handles`(取っ手の id と画面の位置)・`outlines`(線だけで描いている箱の数)を足す。`layout()` に `paneOutlines`(プライマリビューで線だけで描いている箱の数)と各ペインの `crop` を足す。

### 58.16. プライマリ以外の 3D 表示のペイン(段階 ③)

- 型(`bridge-api.ts`): `PANE_KINDS = ['view3d', 'map']`。`PaneView3dSetting = { source: 'cloud' | 'pano'; projection: CloudProjection; nav: 'firstPerson' | 'orbit'; dollhouse: boolean; viewLock: ViewLock; markers: boolean }`、`PaneSetting = { kind; facing; crop; view: PaneView3dSetting }`。`PaneView3dSetting` は 2026-11-07 から `display: PaneDisplay`(`src/shared/pane-display.ts`。点の色・エッジの強調・点の大きさの方式と値・減衰の大きさ・点の透明度・背景色・表示クオリティ。既定 `DEFAULT_PANE_DISPLAY`、変更は `mergePaneDisplay`、AppSettings からの取り出しは `paneDisplayOf`)も持つ。`DEFAULT_PANE_VIEW = { source: 'cloud', projection: 'ortho', nav: 'orbit', dollhouse: false, viewLock: 'side', markers: true, display: DEFAULT_PANE_DISPLAY }`。
- `center-layout.ts`: `readCenterLayout` は `kind` が `elevation` なら `view3d` と `DEFAULT_PANE_VIEW` へ、`view` の欠けた・不正な項目は既定へ。`parseCenterLayout` は `view` を厳しく確かめる(`elevation` は拒む)。`fixCenterLayout` は 2 つ目以降の `map` を `view3d`(`DEFAULT_PANE_VIEW`)にする。`setPaneKind(l, slot, 'map')` は他の `map` を `view3d`(`DEFAULT_PANE_VIEW`)に、`setPaneView(l, slot, patch)` を足す(プライマリの位置は替えない)。`elevationSlots` は `view3dSlots`(プライマリ以外の出ている `view3d`)に改める。
- `PaneView`(`src/renderer/view/pane-view.ts`。WebGL を持たない): 透視のカメラと平行投影のカメラ、`CloudNavigator`(deps はペインの大きさ・`active` は点群の表示の間・平行移動とホイールの量はサイトの箱から・`projected` で平行投影のカメラへ写す)を持つ。口: `setState(view: PaneView3dSetting, facing)`(投影・カメラの種類・ビューの固定を当てる。視点が無ければ `fit()` で置く)、`setLockCenter(center)`(サイド・バードの固定の中心。距離・方位・仰角を保って注視点だけ移す。固定の解除と保存は view-lock 詳細設計 §60.5)、`fit()`(サイトの箱を収める。固定の間は固定の向きのまま。視点がまだ無いときと設定を当てたときの外接球の規則)、`fitBox(crop)`(帯の「全体を表示」。今の向きのまま効いているクロップの箱かサイトの箱の 8 頂点をちょうど収める。§5.6.1)、`orient(button)`(`cloud-preset.ts` の純関数。中心は効いている箱の中心かサイトの箱の中心)、`activeCamera`、`lodView(height, crop)`、`cloudCamera`。パノラマの表示: `openPano(pano, image)`(`PanoSphere` を撮影位置に置き、カメラを撮影位置へ。ナビゲータを止める)、`look(dx, dy, width)`(`cloud-camera.ts` の `look`)、`zoomFov(deltaY)`、`closePano()`(撮影位置の一人称から点群へ戻る)。
- 部品 `Pane3d`(`src/renderer/app/pane-3d.ts`。`elevation-pane.ts` を置き換える): 入力 `slot`・`setting: PaneSetting`・`host`。ナビゲータをペインの canvas に付け、副ペイン(`addSubView`)と LOD の口を足す。`only` は点群の表示なら点群の根、パノラマの表示ならペインの球、とクロップの線と取っ手の層。`before` は `uViewportHeight`・`uPixelRatio`・`uDollhouse`(ペインの入切)・クロップの差し替え(`linked` は何もしない = プライマリの入切と箱のまま、`own` はペインの箱、`off` は null)。サイド・バードの固定の中心は描くたびと選び直しのたびに §58.13 の規則で求めて `setLockCenter`(箱のドラッグの間は前の中心)。帯の操作は `setPaneView` で保存し、`PaneView.setState` へ写す。パノラマは `PanoViewService.panos()` から入るときは `nearestPano` で選び、`bridge.viewerPanoImage`(粗い → 細かい)で写真を読む。ロケーションマーカーは `markers` が真の間、`host.marks()`(`PanoViewController.subViewMarks()`。プライマリと同じ `PanoDiscs` の印のシーン)を `SubViewFrame.marks` に渡して 3D 表示に描かせる(`occlude = display.markerOcclusion && 点群の表示`。`before(camera, heightPx, depthTest)` は `#select` の後に `PanoDiscs.setVisible(true)`(プライマリの入切で隠していても出す)・`setDepthTest(depthTest)`・`update(camera, heightPx)` をし、奥行きの球を隠す。`after` で戻す)。当たりは `screenGroups(camera, w, h)` で写した円盤(半径は `max(r, 10 px)`)。2026-11-07 にそれまでの 2D の円盤(写した後の canvas に描く、遮蔽なし)から替えた(`PanoViewController.#select` は印の入切 `show` をグループの選びではなく `setGroups` の `visible` に写し、`#targetAt` は `show` が偽なら null。今のパノラマは描かない)。押した(4 px 以内のクリック)印は、パノラマの表示ならそのパノラマを開き、点群の表示ならナビゲータの `flyTo` で撮影位置へ動かす(カメラの種類と投影は変えない。固定の扱いは §60.3)。視点の印は `projectToScreen`(ペインの `cloudCamera`)で写した位置と、視線・水平の画角の両端の向きを 60 px 延ばした線。
- 帯の部品 `ViewToolbar`(`src/renderer/app/view-toolbar.ts`。右端に閉じるボタン `pane-close-<位置>` を置く): プライマリと同じ SVG のアイコン・`OrientIcon`・`ViewLockIcon`・同じクラスを使い、入力に状態、出力に操作を持つ。testid はプライマリと同じ名前の前に `pane-<位置>-` を付ける(例 `pane-bottom-right-view-kind-pano`)。プライマリの帯は今の viewport.ts のまま(既存の原文の試験を保つため。共通化は後の段階)。**プライマリの帯と `ViewToolbar` は同じアイコン・同じ並び・同じ無効の条件を保ち、どちらかを直すときは両方を同時に直す**(例外は「視点の操作」のボタンの出し方だけで、プライマリはフローティングの入切、副ペインはポップオーバー。§58.17)(片方だけ直さない。原文の試験 UT-6537 が両方の並びをそろえて見る)。クロップは、2026-11-07 から帯のクロップの塊(主ボタン `view-crop` と副ボタン `view-crop-settings`、副ボタンで開く `<sv-crop-popover>`。§10.15.5)で、`state.crop: PaneCrop` と操作 `{ kind: 'crop', crop }` を使う(主ボタンは入切、ポップオーバーの「当て方」は `own` と `linked` の選択。§9.14.6)。`Pane3d` は今の当て方と違うときだけ `cropChange` を出す。帯の並び(2026-11-07): `.lead` に「点群 / パノラマ」の組 `.modes.kind`(主ボタンと設定の副ボタン ▾ の `.split` が 2 つ。点群の副ボタン `view-kind-cloud-settings` は `data-display-toggle`・`displayOpen` の入切・点群の表示の間だけ押せ、パノラマの副ボタン `view-kind-pano-settings` は `data-pano-adjust-toggle`・`panoAdjustOpen` の入切で画質調整のポップオーバーを開く。§68.10。2026-11-07 に表示設定の「⋯」`view-display-menu` を点群の副ボタンに置き換えた)と 1 つの組 `.modes.cloud-tools`(`view-cloud-tools`。`position: relative`。中はロケーションマーカー)を置く。表示設定を開いている間は点群の `.split` の中に `<sv-display-popover>`(`display-popover.ts`。`:host` は `top: 34px; left: 0` の絶対位置、中は `<sv-display-panel>`、外のクリック(`[data-display-toggle]` を除く)と Escape で `closed`)を置く。ドールハウスは帯に置かず、`<sv-display-popover>` の入力 `dollhouse: DollhouseRow | null`(`{ on, disabled }`)と出力 `dollhouseChange: boolean` で表示設定のパネルの行に出す(`ViewToolbar.dollhouseRow` は `{ on: s().dollhouse, disabled: !s().ready || s().viewLock !== 'none' }`、`onDollhouse(on)` は今と違うときだけ `{ kind: 'dollhouse' }` を出す。2026-11-07)。`.lead` の後(右寄せ)に、点群の表示の間だけ、クロップの塊 `.split`(§10.15.5。2026-11-07)と `<sv-view-ops-menu [prefix]="prefix()" [lock]="s().viewLock" [groups]="viewOps()" (chosen)="viewOp($event)">`(§58.17)をこの順に置き、その後に全体を表示。`ViewToolbarState` に `display: PaneDisplay`、操作に `{ kind: 'display', patch }`(`Pane3d` は `mergePaneDisplay` で違うときだけ `viewChange({ display })`)と `{ kind: 'occlusion' }`(ロケーションマーカーの入切の右の遮蔽の入切 `pano-markers-occlusion`。マーカーを切っている間は無効。`Pane3d` は `display.markerOcclusion` を反転して `viewChange({ display })`。2026-11-07。全ペイン共通の項目 `SharedDisplay` と `{ kind: 'shared' }` は同日に除いた)。プライマリの帯(viewport.ts)も同じ並びで、`displayOpen`・`primaryDisplay = paneDisplayOf(settings)`・`patchDisplay`(`settings.patch`)を持ち、遮蔽の入切は `patchDisplay({ markerOcclusion: !primaryDisplay().markerOcclusion })`。帯のボタンは `.tools .btn { height: 30px; min-width: 32px }` でペインのメニュー(§58.6)と同じ 32 × 30 px に固定する(文字のボタンが無くなって組の高さが絵柄の 18 px に縮まないため。2026-11-07)。
- 閉じるボタン: `center-layout.ts` の `closable(l, slot)`(プライマリ以外で、その段を左右に分けているときだけ真)と `closePane(l, slot)`(閉じられなければ同じ参照。段の右 → 段の分割を解除、下の段の左 → 右の設定を左へ移して解除)。下の段の表示: `CenterLayout.bottomVisible`(既定 真)と `setBottomVisible(l, v)`。`readCenterLayout` は `split` 偽を `split` 真・`bottomVisible` 偽へ写し、`parseCenterLayout` は `split` が真で `bottomVisible` が真偽のものだけを受ける。`visibleSlots` の下の段は `split && bottomVisible`。トップバー(`top-bar.ts`)の `panel-toggles` は `panels.left.open`・`panels.right.open` と `setBottomVisible` を保存する。閉じた位置の `own` の箱は `CropService.setPaneBox` の消し(`paneCrop` の `box: null`)で捨てる。ペインのメニューから `pane-menu-unsplit-row`・`pane-menu-unsplit-center` を除く。
- 視錐台(`src/renderer/view/sight-frustum.ts`): `sightFrustum(cam: CloudCamera, aspect, depth)` は頂点(カメラの位置)と底面の 4 隅(視線の向きに depth 進んだ面の、縦 2 depth tan(fov/2)・横 × aspect の四角)を返す純関数。`frustumDepth(viewHeightM)` = 見える高さ × 0.08 を 1.5〜4 m に挟む。`SightFrustumLayer`(three の `Group`。稜線の `LineSegments`・側面の `Mesh`(不透明度 0.15)・頂点の球。`depthTest: false`、`renderOrder` 30)をペインごとに作ってシーンへ足し、副ペインの `only` に入れてそのペインの描画にだけ出す。
- 試験の口: `elevation()` を `panes3d()` に改め、各要素の `frustum`(頂点と底面の 4 隅の画面の px。描いていなければ null)を足し、各要素に `view`(PaneView3dSetting)・`source`・`panoId`(開いているパノラマ)・`camera`(ペインの CloudCamera)を足す。

### 58.17. 視点の操作のボタンとパネル(`view-ops-menu.ts`・`view-ops-panel.ts`・`view-ops-floating.ts`・`hover-menu.ts`)

機能設計 §58.15 を実現する。パネルの中身(3 段の格子)は 1 つの部品 `ViewOpsPanel` にし、その外枠をプライマリはフローティング `ViewOpsFloating`、副ペインはポップオーバー `ViewOpsMenu` にする。段の中身と押せる条件は呼び手(`Viewport`・`ViewToolbar`)が組む。ビューの固定の段とアイコンは §60.6。

#### 58.17.1. 部品の分け方

| 部品(置き場) | 持つもの | 持たないもの |
|---|---|---|
| `ViewOpsPanel`(`sv-view-ops-panel`。`view-ops-panel.ts`) | 段の題と 4 列の格子、選択肢の押した見た目・押せない見た目、押した選択肢の id を `chosen` で返す | 開閉・位置・状態 |
| `ViewOpsGlyph`(`sv-view-ops-glyph`。`view-ops-menu.ts`) | 帯のボタンの絵柄。固定の間は `<sv-view-lock-icon>`、それ以外は視点の操作の絵(カメラと上を回る弧の矢印) | ボタンの押した見た目 |
| `ViewOpsMenu`(`sv-view-ops-menu`。`view-ops-menu.ts`) | 副ペインのボタンとポップオーバー。開閉は `HoverMenu` | 段の中身 |
| `ViewOpsFloating`(`sv-view-ops-floating`。`view-ops-floating.ts`) | プライマリの窓の枠・位置・ドラッグ・ON / OFF と位置の保存(§58.17.3・§58.17.4) | 段の中身(入力で受ける) |
| `HoverMenu`(`hover-menu.ts`。Angular の DOM を持たない) | ホバーで開く・離れて閉じる・押して固定する時間の規則 | DOM |

- 選択肢を押してもパネルは閉じない(ポップオーバー・フローティングとも)。
- 選択肢のテスト ID は `prefix + id`(副ペインの `prefix` は `pane-<位置>-`、プライマリは空)。パネルのテスト ID はポップオーバーが `prefix + 'view-ops-panel'`、フローティングは窓の `view-ops-floating` の中に同じ `view-ops-panel` を置く。

#### 58.17.2. 段の型と組み立て(`view-ops-menu.ts`)

- `ViewOpsItem`(id・短い名前の鍵・題の鍵・絵柄・入切の状態(押すだけは null)・押せないか)と `ViewOpsGroup`(題の鍵と選択肢)。絵柄 `ViewOpsIcon` は `orbit`・`projection`・向き・固定の 4 種で、向きと固定は `OrientIcon`・`ViewLockIcon` で描く。
- `orientOps(buttons, disabled)` は `view-orient-<向き>`(押した見た目を持たない)、`lockOps(lock, disabled)` は `view-lock-<種類>`(`on` は今の固定と同じか)の段を返す。`parseViewOp(id)` は向き・固定・その他に分け、知らない向き・種類はその他にする。
- 段の題の鍵は `VIEW_OPS_TITLES`(カメラ・向き・固定)。

#### 58.17.3. プライマリ(`Viewport` と `ViewOpsFloating`)

- 段: `viewOps = computed(...)` が カメラ(`view-orbit`・`view-projection`)・向き・固定の 3 段を返す。押せない条件は、サイトの箱が無い(`!dollhouse.canToggle()`)、体積の計測の平面図(平行投影・向き・固定)、固定の間(オービット・向き)、パノラマの表示の間(3 段のすべて。`panoView.kind() !== 'cloud'`)。`viewOp(id)` は `parseViewOp` で向きなら `orientAt`、固定なら `toggleViewLock`、`view-orbit` は `dollhouse.setCamera`、`view-projection` は `setProjection`。
- 帯のボタン: 帯の右寄せの組に、サイトを開いている間は点群・パノラマのどちらの表示でも置く(`data-testid="view-ops"`、題と aria-label は `view.ops.menu`)。押すたびに `panels.viewOps.open` を反転して保存する。`aria-pressed` と `.on`(背景と枠)は `open` を写し、固定の有無では変えない。絵柄は `<sv-view-ops-glyph [lock]="viewLock()">`。ホバーでは何も開かない。
- 窓の置き場: `<sv-view-ops-floating>` は `Viewport` のテンプレートのペインの並び(`.layout`)の後、`paneTpl` の `ng-template` の前に 1 つ置き、入力に段(`viewOps()`)と既定の位置の手がかり(§58.17.3 の「既定の位置」)、出力 `chosen` を `viewOp` へつなぐ。
- 出す条件: `panels.viewOps.open` が真で、サイトを開いている(`SiteService.openHandle() !== null`)。右・左パネルのツール、3D モデル・スペースクリアの窓の有無にはよらない。
- 枠: 3D モデルの窓(§64.5)・`HideVolumeFloating` と同じ CSS の値(`position: fixed`・z-index 40・地・枠・角丸・影)と、中央パネル(`sv-viewport`)の箱の読み方(`ResizeObserver` と `resize`)。窓のテスト ID は `view-ops-floating`、`data-x`・`data-y` に今の位置。移動ハンドル(`view-ops-floating-head`。aria-label は `model3d.dock.move`)は移動の印と題(`view.ops.menu`)、右端に閉じるボタン(`view-ops-floating-close`)だけを置く。幅は `FLOAT_WIDTH_PX`(280 px)固定でふちの伸縮(`resize`)を持たず、高さは中身なり(上限は `floatMaxHeight`)。ダブルクリックには何も割り当てない。窓の上の `pointerdown`・`wheel` は `stopPropagation` して 3D 表示へ渡さない。
- 閉じる: ×(題と aria-label は `model3d.ops.close`)は `panels.viewOps.open` を偽にして保存するだけ(帯のボタンの OFF と同じ。固定は解かない)。
- 位置: 覚えた位置(`panels.viewOps` の x・y)があればそれを `clampFloat` で中央パネルの中へ挟み、無ければ既定の位置。ドラッグは `dragFloat` で挟みながら追い、離して位置が変わっていれば丸めた x・y を保存する(`HideVolumeFloating.startDrag` と同じ契機)。
- 既定の位置 `viewOpsDefaultPos(primaryRight, bandBottom, area)`(純関数。`view-ops-floating.ts`): x = primaryRight − `VIEW_OPS_INSET_PX`(12)− `FLOAT_WIDTH_PX`、y = bandBottom + `VIEW_OPS_INSET_PX` を `clampFloat` で挟む。primaryRight はプライマリのペインの幅(上の段を分けていれば `topLeftPx()`、そうでなければ中央パネルの幅)、bandBottom はプライマリの帯(`.tools`)の下端の中央パネルの上端からの px。どちらも `Viewport` が中央パネルの大きさの契機で読んで signal にし、覚えた位置が無い間は computed で求め直す(ペインの境目を動かすと窓も付いて動く)。
- パノラマの表示の間: 窓は出したまま、段の選択肢をすべて押せない見た目にする(上の「段」の条件)。
- 試験が読む要素: 中央パネルは `sv-viewport` の host に `data-testid="center-panel"`、プライマリの帯(`.tools`)は `data-testid="view-tools"`(既定の位置の bandBottom を読む要素と同じ)、窓は `view-ops-floating`(`data-x`・`data-y` は中央パネルの左上からの今の位置の px で、ドラッグの間も追う)、移動ハンドルは `view-ops-floating-head`、× は `view-ops-floating-close`、中身のパネルは窓の中の `view-ops-panel`。副ペインのポップオーバーは `pane-<位置>-view-ops-panel`、ボタンは `pane-<位置>-view-ops`(§58.17.5)。

#### 58.17.4. 設定 `panels.viewOps`

- 型 `ViewOpsPanelSettings`(`bridge-api.ts`): `open: boolean`・`x: number | null`・`y: number | null`(中央パネルの左上からの CSS の px。null は覚えた位置が無い)。既定 `{ open: false, x: null, y: null }`(`DEFAULT_SETTINGS.panels.viewOps`)。
- 不変条件: x と y はどちらも数か、どちらも null。数は `isModel3dPanelCoord` の範囲(0〜20,000)。
- 読み `readViewOpsPanel(v)`(`settings-store.ts`): `open` が真偽でなければ偽。x・y の片方でも範囲の数でなければ両方 null。`normalizeSettings` の `panels` に足す。
- 検証 `parseViewOpsPanelPatch(v)`(`bridge-api.ts`): 知るキーは `open`・`x`・`y`。`open` は真偽、x・y は範囲の数か null で、片方だけの変更・数と null の混在は拒む(null を返し、引数全体を拒む)。`parseSettingsPatch` の `panels` の知るキーに `viewOps` を足す。
- 合わせ方: main の反映(`settings-store.ts` の `panels` の合成)と renderer の写し(`settings.service.ts` の `mergeSettings`)に、他の窓と同じく `{ ...cur.panels.viewOps, ...patch.panels?.viewOps }` を足す。

#### 58.17.5. 副ペイン(`ViewToolbar` と `ViewOpsMenu`)

- 段: `viewOps = computed(...)` がプライマリと同じ 3 段を返す。押せない条件は、ペインの準備ができていない(`!s.ready`)、固定の間(オービット・向き)、`s.orbitDisabled`(オービット)。`viewOp(id)` は `orient`・`lock`・`orbit`・`projection` の操作を出す(`Pane3d` が設定へ写す)。
- `ViewOpsMenu`: 入力 `prefix`・`lock`・`groups`、出力 `chosen`。帯の右寄せの組に、点群の表示の間だけ置く。ボタンは `prefix + 'view-ops'`、`.on` は固定の間(`lock !== 'none'`)、`aria-expanded` はポップオーバーが開いているか、絵柄は `ViewOpsGlyph`。ポップオーバーはボタンの下(`top: 34px; right: 0`、幅 248 px、`z-index: var(--z-menu)`)に `ViewOpsPanel` を置く。
- 開閉(`HoverMenu`。定数 `HOVER_OPEN_MS` 100・`HOVER_CLOSE_MS` 200、時計は `HoverTimers` で差し替えられる): host の `pointerenter` で開く待ち、`pointerleave` で閉じる待ち(ボタンとパネルは同じ host の中なので、両方から離れたときだけ届く)、ボタンの押下で開いて固定(固定中の押下で閉じる)、`document:pointerdown` が host の外なら閉じる、Escape で閉じる。

#### 58.17.6. なぜその構造か

- パネルの中身を `ViewOpsPanel` に切り出したのは、プライマリ(フローティング)と副ペイン(ポップオーバー)で外枠が違っても、段の並び・押した見た目・テスト ID を 1 か所で保つため。
- フローティングをアプリの外枠(`app-shell.ts`。3D モデル・スペースクリアの窓の置き場)でなく `Viewport` に置くのは、段と押した後の処理がプライマリの状態(固定・カメラの種類・平面図・パノラマ)を持つ `Viewport` にあり、外枠に置くと段と処理を渡すだけのサービスが要るため。枠の見た目と重なりは `position: fixed` と同じ z-index で外枠の窓とそろう。
- 位置を `x`・`y` の null で「覚えた位置が無い」と表すのは、既定の位置がプライマリの大きさで変わり、固定の数を既定にすると狭い画面で帯を覆うため。
- 窓の部品を `HideVolumeFloating` の写しにし、共通の基底の部品を作らないのは、3 つの窓で持つボタン(埋め込む・ロック・表示・伸縮)が違い、共有できるのは純関数(`floating-layout.ts`)と CSS の値だけだから。
- ドールハウスの行を `DisplayPanel` が `DollhouseService` を inject して読むのでなく入力で受けるのは、副ペインのドールハウスがそのペインの `view.dollhouse`(§58.16)で、プライマリの `DollhouseService` と別の状態だから(同じパネルの部品を両方で使う)。右パネルの「表示」の区画(`primary-display-panel.ts`)は入力を渡さず、行を出さない。
