<!-- detailed-design.md のパーツ(§41 2D フロアマップの POI)。節番号(§)は通し番号。目次: ../detailed-design.md -->

## 41. 2D フロアマップの POI

上位は機能設計 §41(functional-design/map-poi.md)。フロアマップの詳細設計 §21.4.7・§21.4.11(detailed-design/pano-map.md)の `<sv-floor-map>` に POI の印を足す。他は §21 のまま。

### 41.1. ファイル構成

| ファイル | 変えること |
|---|---|
| `src/renderer/view/map-poi.ts`(新) | 階で絞る `floorPois`、画面の位置と間引きと重なりの順を決める `layoutMapPois`、当たりの `hitMapPoi`(純関数。canvas を知らない) |
| `src/renderer/services/poi.service.ts` | 表示の木の判定を signal で持ち、地図が描く `shownPois`(表示の木で出す、位置未登録でない POI と絵の ID)と、絵の `iconImage` を足す。3D 表示へ渡すもの(`#syncView`)は変えない |
| `src/renderer/services/floor-map.service.ts` | `FloorMapDrawn` に `pois`・`poiHidden`・`poiHover` を足す |
| `src/shared/test-probe.ts` | `FloorMapProbe.drawn` に同じ 3 つを足す |
| `src/renderer/app/floor-map.ts` | POI の印を描き、名札を出し、ホバー・クリック・ダブルクリックを受ける |

### 41.2. `map-poi.ts`

```ts
/** 地図に描く POI(PoiService.shownPois の行)。 */
export interface MapPoiSource { readonly id: number; readonly location: Vec3; readonly importance: number; readonly iconId: number | null }
/** 画面の印の一辺(px。3D 表示の POI_MARKER_PX と同じ)。 */
export const MAP_POI_PX = POI_MARKER_PX;
/** 間引きの間隔の比(印の一辺に掛ける。パノラマの印の MARKER_THIN_RATIO と同じ)。 */
export const MAP_POI_THIN_RATIO = MARKER_THIN_RATIO;
/** 出している階の POI(shown が null なら全部)。階は floorIndexOf(floors, location[2])。 */
export function floorPois<T extends Pick<MapPoiSource, 'location'>>(pois: readonly T[], floors: readonly FloorView[], shown: number | null): T[];
export interface MapPoiPlaced { readonly id: number; readonly x: number; readonly y: number; readonly iconId: number | null }
/**
 * 画面の位置(toScreen はサイトの x・y → canvas の px)へ置き、canvas(w × h)に四角が掛からない印を除き、残す順(選んでいる POI → importance の降順 → id の昇順)に
 * 間隔 spacing(= size × MAP_POI_THIN_RATIO)より近い印を間引く。drawn は描く順(残す順の逆。最後が最も上)、hidden は間引いた数(画面の外は数えない)。
 */
export function layoutMapPois(pois: readonly MapPoiSource[], toScreen: (x: number, y: number) => readonly [number, number], w: number, h: number, selectedId: number | null, size?: number): { readonly drawn: MapPoiPlaced[]; readonly hidden: number };
/** (x, y) を一辺 size の四角に含む印のうち、最も上(drawn の後ろ)のもの。無ければ null。 */
export function hitMapPoi(drawn: readonly Pick<MapPoiPlaced, 'id' | 'x' | 'y'>[], x: number, y: number, size?: number): number | null;
```

- 間引きは一辺 spacing の格子の升に残した印を入れ、近くの 3 × 3 の升だけと比べる(件数に比例する手間。§4.41)。比べる距離はユークリッド距離で、ちょうど spacing は残す(`thinMarkers` と同じ)。
- 画面の外: 中心が [−size / 2, w + size / 2] × [−size / 2, h + size / 2] の外の印。

### 41.3. `PoiService` に足すもの

```ts
/** 表示の木の判定(setShown で替える。既定は出さない)。 */
readonly #shown = signal<(poi: PoiView) => boolean>(() => false);
/** 表示の木で出す POI のうち位置未登録でないものと、印の絵の ID(読み込み済みの最初の候補。フロアマップが描く。詳細設計 §41.3)。 */
readonly shownPois = computed<readonly MapPoiSource[]>(() => …);
/** 読み込んだ絵(無ければ null)。 */
iconImage(iconId: number): CanvasImageSource | null;
```

- `shownPois` は一覧・判定・`iconUrls`(絵が届くたびに替わる)に依る。`#syncView` は `this.#shown()` を読むだけで、3D 表示へ渡す列は変えない。

### 41.4. `<sv-floor-map>` に足すもの

- `#floorPois = computed(() => floorPois(poi.shownPois(), map.floors(), map.shownFloor()))`。描き直しの effect は `#floorPois`・`poi.selectedId`・`poi.rows`・`#poiHover` も読む。
- `#draw`: パノラマの印の後に、`layoutMapPois(#floorPois(), (x, y) => applyAffine(toScreen, x, y), w, h, selectedId)` の `drawn` を順に描く(ホバーしている印は最後にもう一度描く)。絵は `poi.iconImage(iconId)` を `drawImage(image, x − 16, y − 16, 32, 32)`、無ければ `drawDefaultPoi`(強調色の角丸の四角 + 白い丸)。選んだ POI の 5 px の丸(§20.5.3)は、選んだ POI が `drawn` に無いときだけ描く。
- 名札: `#poiLabels`(signal)に、ホバーの POI と選んでいる POI のうち `drawn` にあるものを `{ id, x, y, title, state: 'hover' | 'selected' }` で置く(同じなら置き直さない)。題名は `poi.rows()` の `title`。テンプレートは `.body` の中に `<div class="poi-label" data-testid="floor-map-poi-label" [attr.data-poi-id] [attr.data-state]>` を `left = x + 16`・`top = y`(縦は中央)で置く。見た目は Viewport の `.poi-label` と同じ値。
- `move`: 押していなければ `hitMapPoi` を先に見て、当たれば `#poiHover` に置き `#hover`(パノラマ)を null、外れればこれまでどおり。`leave` は両方を null。
- `#click`: `hitMapPoi` が当たれば `poi.select(id)` して終わり。外れれば今まで(§21.4.11)。
- `(dblclick)`: `hitMapPoi` が当たれば `preventDefault` して `poi.jump(id)`。
- `drawn` に `pois`(`{ id, x, y, size, icon }`。`icon` は絵で描いたか)・`poiHidden`・`poiHover` を足す。

### 41.5. 単体試験の方針

- `map-poi.ts` の 3 つの関数(階の絞り込み・画面の外・間引きの順と格子・描く順・当たりの重なり)と、`PoiService.shownPois`・`iconImage`(判定の入切・位置未登録・絵の候補の選び)を単体試験で網羅する。
- `floor-map.ts` は DOM と canvas の配線なので単体試験のカバレッジに数えない(§21 と同じ)。E2E(`e2e/map-poi.spec.ts`)で見る。

### 41.6. 対応関係

| 要件 | 機能設計 | 詳細設計 | 単体試験 | 機能試験 |
|---|---|---|---|---|
| REQ-720・REQ-721 | §41.2 | §41.2 `floorPois`・§41.3 | UT-5300〜UT-5303・UT-5310〜UT-5312 | FT-2700・FT-2701・FT-2703 |
| REQ-722・REQ-723 | §41.3 | §41.2 `layoutMapPois`・§41.4 | UT-5304〜UT-5307 | FT-2700 |
| REQ-724・REQ-725 | §41.4 | §41.2 `hitMapPoi`・§41.4 | UT-5308・UT-5309 | FT-2702 |
