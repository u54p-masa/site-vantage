// フロアマップ(詳細設計 §21.4.7・§21.4.11、機能設計 §20.2・§20.5)。中央パネルの 3D 表示の下に分けた区画。見出しの行(題・階の選び・高さの帯の凡例・閉じる / 開く)と、
// 区画の残り全部の canvas を持つ。canvas の大きさは区画の大きさ(ResizeObserver)で決め、変わると描き直して収め直す。
// 描く順: 地(テーマの面の色)→ その階のカラーの地図のタイル(無ければグリッドマップの墨)→ クロップの箱の線と塗り(クロップ中。§9.11)→ パノラマの印(mmview2 の高さ別表示の輪。間引く)→ その階の POI の印(表示の木で入れたもの。間引かない。§41)
// → 選んだ POI の印(地図に POI を描いていないときだけ)→ 視点の扇と印 → 計測(§13.17)→ クロップの箱の取っ手 → 作成・編集中のスペースクリア(§62.27)。
// 計測の道具を地図で置ける種類にしている間、印の外のクリックは計測の点を置き(パノラマの印のクリックは移動のまま。POI の印は当たりにしない)、道具を選んでいない間は計測のラベルのクリックで計測を選ぶ。POI の印の当たりはパノラマの印より先に見る(クリックで選び、ダブルクリックで見えるパノラマへ移る)。
// 形状編集のモードのスペースクリアは、取っ手・ハンドル・内側の押下をクロップの箱と地図のパンとクリックより先に受け、形を変形・移動・回転する(式は view/map-hide-volume.ts、届け方は HideVolumeService)。
// クロップ中は箱の取っ手と内側の押下を地図のパンとクリックより先に受け、箱を変形・回転・平行移動する(式は view/map-crop.ts、届け方は CropService。詳細設計 §10.12)。
// 座標の換算は平面図と同じ PlanView に地図の回転(FloorMapService.rotation。画面の中心のまわり)を足したもの(式は view/floor-map-geom.ts。詳細設計 §21.4.6)。
// 右ドラッグと Shift + 左ドラッグで地図を回し、隅の 2 つのボタンで北を上・サイト座標の +y を上へ短く動かして戻す(機能設計 §20.5.13)。印のクリックは、点群の表示なら点群のまま撮影位置へ動き、パノラマの表示ならそのパノラマへ移る。
// 印の外は点群の表示なら視点をその位置へ移し、パノラマの表示ならその階の最も近いパノラマへ移る。カーソルは矢印のまま。
// DOM と canvas の配線なので単体試験のカバレッジに数えない(式は view/floor-map-geom.ts・floor-map-tiles.ts・map-marker.ts)。
import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, input, signal, untracked, viewChild, type OnDestroy } from '@angular/core';
import type { AffineMatrix12, FloorView } from '../../shared/bridge-api.ts';
import type { MeasurePoint, Measurement } from '../../shared/measure.ts';
import type { CropBox } from '../../shared/crop.ts';
import type { ViewPano } from '../../shared/viewer-api.ts';
import { CropService } from '../services/crop.service.ts';
import { HideVolumeService } from '../services/hide-volume.service.ts';
import { type FloorMapDrawn, FloorMapService } from '../services/floor-map.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { MeasureService } from '../services/measure.service.ts';
import { SettingsService } from '../services/settings.service.ts';
import { PanoViewService } from '../services/pano-view.service.ts';
import { PoiService } from '../services/poi.service.ts';
import { ProjectService } from '../services/project.service.ts';
import { SiteService } from '../services/site.service.ts';
import { ThemeService } from '../services/theme.service.ts';
import { CLICK_MOVE_PX } from '../view/constants.ts';
import { CROP_CORNER_BORDER, CROP_EDGE_COLOR } from '../view/crop-box.ts';
import type { HideSessionShape } from '../view/hide-volume-session.ts';
import { MAP_HIDE_STYLE, type MapHideLayout, type MapHideTarget, exceedsMapHideMove, isMapHideClick, layoutMapHide, mapHandleDrag, mapMovedHide, mapRotatedHide, pickMapHide } from '../view/map-hide-volume.ts';
import { MAP_CROP_DOT_PX, MAP_CROP_FILL_OPACITY, MAP_CROP_LINE_PX, MAP_CROP_ROTATE_COLOR, MAP_CROP_ROTATE_PX, type MapCropHandle, type MapCropLayout, dragMapCrop, layoutMapCrop, mapCropHandleId, pickMapCrop } from '../view/map-crop.ts';
import { MAP_ROTATE_ANIM_MS, applyAffine, arrowCssDeg, clampMarker, composeAffine, datasetFloors, fanOf, fanScreenAngles, fitMapRect, floorIndexOf, hitPano, mapFitRect, mapPixelToSite, panMap, rotateMapDrag, rotationTween, screenToSite, siteToScreenAffine, zoomMap } from '../view/floor-map-geom.ts';
import { levelForScale } from '../view/floor-map-raster.ts';
import { chooseTileLevel, tileDrawPlan, tilePlacement, tiledBounds, tiledMapForFloor, visibleTiles } from '../view/floor-map-tiles.ts';
import { HEIGHT_COLORS, type HeightBand, bandOf, floorZOf } from '../view/height-band.ts';
import { type MapMeasureLabelRect, drawMapMeasure, hitMapMeasureLabel, mapMeasureCamera, mapMeasures, mapPoint, mapPointHeight, onFirstMarker, placeableOnMap } from '../view/map-measure.ts';
import { drawList } from '../view/measure-draw.ts';
import { type MapGizmoHandle, type MapGizmoLayout, drawMapGizmo, layoutMapGizmo, pickMapGizmo } from '../view/map-gizmo.ts';
import { type MapGizmoDrag, beginMapGizmoDrag, mapDragPoint, mapGizmoTarget, mapHandleAt, mapHandleTargets, mapToolsAnchor, moveMapGizmoDrag, withPreview } from '../view/map-measure-edit.ts';
import { MEASURE_TOOL_ICONS, type MeasureToolAction } from '../view/measure-overlay.ts';
import { measureCenter } from '../view/measure-edit.ts';
import { createLabelFormatter, measureFormatOf } from '../view/measure-format.ts';
import { MAP_POI_PX, type MapPoiPlaced, floorPois, hitMapPoi, layoutMapPois } from '../view/map-poi.ts';
import { MAP_MARKER_HOVER_OPACITY, MAP_MARKER_MIN_PX, MAP_MARKER_OPACITY, MARKER_THIN_RATIO, drawRing, mapMarkerRadius, thinMarkers } from '../view/map-marker.ts';
import { nearestPano, PANO_EYE_HEIGHT_M } from '../view/pano-look.ts';
import type { PlanView } from '../view/plan-camera.ts';

/** Viewport が渡す 3D 表示の口。 */
export interface FloorMapHost {
  /** データセットの座標変換(まだ準備が無ければ null)。 */
  matrix(datasetId: number): AffineMatrix12 | null;
  /** 3D 表示の縦横比(扇の開き)。 */
  aspect(): number;
  /** 点群の表示の視点を (x, y, z) へ移す(z が null なら今の高さ。向きは保つ)。 */
  flyTo(x: number, y: number, z: number | null): void;
  /** 計測の点を置く(地図で決めた点、地図の canvas の px、時刻、始点の印の上か。詳細設計 §13.17.3)。 */
  measureClick(point: MeasurePoint, x: number, y: number, time: number, onFirst: boolean): void;
  /** 地図の点の印の押下・移動・離し・取り消し(計測の状態機械へ渡す。詳細設計 §13.21.3)。受けたら真。 */
  measureDown(measurement: Measurement, index: number, x: number, y: number): boolean;
  measureMove(x: number, y: number, hit: MeasurePoint | null): void;
  measureUp(click: { readonly point: MeasurePoint; readonly x: number; readonly y: number; readonly time: number; readonly onFirst: boolean } | null): void;
  measureCancel(): void;
  /** 地図のギズモで動かしている計測の写し(null で戻す。3D 表示にも描かせる)。 */
  measurePreview(measurement: Measurement | null): void;
}

/** 地図の POI の名札(Viewport の .poi-label と同じ見た目)。 */
interface MapPoiLabel {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly title: string;
  readonly state: 'hover' | 'selected';
}

const sameLabels = (a: readonly MapPoiLabel[], b: readonly MapPoiLabel[]): boolean => a.length === b.length && a.every((l, i) => l.id === b[i]!.id && l.x === b[i]!.x && l.y === b[i]!.y && l.title === b[i]!.title && l.state === b[i]!.state);

/** 絵の無い POI の印(3D 表示の既定の印と同じ形: 強調色の角丸の四角に白い丸)。 */
function drawDefaultPoi(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, accent: string): void {
  const h = size / 2;
  const r = 3;
  ctx.beginPath();
  ctx.moveTo(x - h + r, y - h);
  ctx.arcTo(x + h, y - h, x + h, y + h, r);
  ctx.arcTo(x + h, y + h, x - h, y + h, r);
  ctx.arcTo(x - h, y + h, x - h, y - h, r);
  ctx.arcTo(x - h, y - h, x + h, y - h, r);
  ctx.closePath();
  ctx.fillStyle = accent;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x, y, 5, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
}

/** クロップの箱の取っ手(詳細設計 §10.12.3): 隅と辺の中点は黄の丸、回転は橙の丸に白の回転の矢印。強調は白の縁。 */
function drawCropHandles(ctx: CanvasRenderingContext2D, layout: MapCropLayout, hover: string | null): void {
  ctx.beginPath();
  ctx.moveTo(layout.rotateBase[0], layout.rotateBase[1]);
  const rot = layout.handles.find((h) => h.handle.kind === 'rotate')!;
  ctx.lineTo(rot.x, rot.y);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = CROP_EDGE_COLOR;
  ctx.stroke();
  for (const h of layout.handles) {
    const isRotate = h.handle.kind === 'rotate';
    const r = isRotate ? MAP_CROP_ROTATE_PX : MAP_CROP_DOT_PX;
    ctx.beginPath();
    ctx.arc(h.x, h.y, r, 0, Math.PI * 2);
    ctx.fillStyle = isRotate ? MAP_CROP_ROTATE_COLOR : CROP_EDGE_COLOR;
    ctx.fill();
    const strong = h.id === hover;
    ctx.lineWidth = strong ? 2 : 1;
    ctx.strokeStyle = strong ? '#ffffff' : CROP_CORNER_BORDER;
    ctx.stroke();
    if (isRotate) drawRotateArrow(ctx, h.x, h.y, r);
  }
}

/** 回転の矢印: 3/4 周の白の円弧と、終わりの矢じり(クロップの箱とスペースクリアの回転の取っ手で共有)。 */
function drawRotateArrow(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  const a0 = -Math.PI * 0.25;
  const a1 = Math.PI * 1.25;
  const ar = r * 0.5;
  ctx.beginPath();
  ctx.arc(x, y, ar, a0, a1);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();
  const ex = x + ar * Math.cos(a1);
  const ey = y + ar * Math.sin(a1);
  ctx.beginPath();
  ctx.moveTo(ex + 3, ey);
  ctx.lineTo(ex, ey - 3);
  ctx.lineTo(ex - 1.5, ey + 2);
  ctx.closePath();
  ctx.fillStyle = '#ffffff';
  ctx.fill();
}

/**
 * 作成・編集中のスペースクリア(詳細設計 §62.27.3): 下から 塗り → 線 → 回転の取っ手と結ぶ線 → 中点 → 隅・頂点 → 回転の取っ手。
 * 色・大きさは 3D 表示のハンドルと回転の取っ手と同じ。取っ手は載せている間とドラッグ中に縁を白の 2 px にする。
 */
function drawHideVolume(ctx: CanvasRenderingContext2D, layout: MapHideLayout, gripStrong: boolean): void {
  const st = MAP_HIDE_STYLE;
  if (layout.outline.length >= 2) {
    ctx.beginPath();
    layout.outline.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    ctx.closePath();
    ctx.globalAlpha = st.fillOpacity;
    ctx.fillStyle = st.color;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.lineWidth = st.linePx;
    ctx.strokeStyle = st.color;
    ctx.stroke();
  }
  const rot = layout.rotate;
  if (rot !== null) {
    ctx.beginPath();
    ctx.moveTo(rot.base[0], rot.base[1]);
    ctx.lineTo(rot.grip[0], rot.grip[1]);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = CROP_EDGE_COLOR;
    ctx.stroke();
  }
  const dot = (x: number, y: number, d: number, color: string): void => {
    ctx.beginPath();
    ctx.arc(x, y, d / 2, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  };
  for (const h of layout.handles) {
    if (h.kind !== 'mid') continue;
    ctx.globalAlpha = st.midOpacity;
    dot(h.x, h.y, st.handlePx, st.color);
    ctx.globalAlpha = 1;
  }
  for (const h of layout.handles) {
    if (h.kind === 'mid') continue;
    if (h.selected) {
      dot(h.x, h.y, st.selectedOuterPx, '#ffffff');
      dot(h.x, h.y, st.selectedInnerPx, st.selectedColor);
    } else dot(h.x, h.y, st.handlePx, st.color);
  }
  if (rot !== null) {
    const [x, y] = rot.grip;
    ctx.beginPath();
    ctx.arc(x, y, MAP_CROP_ROTATE_PX, 0, Math.PI * 2);
    ctx.fillStyle = MAP_CROP_ROTATE_COLOR;
    ctx.fill();
    ctx.lineWidth = gripStrong ? 2 : 1;
    ctx.strokeStyle = gripStrong ? '#ffffff' : CROP_CORNER_BORDER;
    ctx.stroke();
    drawRotateArrow(ctx, x, y, MAP_CROP_ROTATE_PX);
  }
}

/**
 * 地図のスペースクリアのドラッグ(詳細設計 §62.27.4)。start は押した時の形(Esc で戻す先)、base は頂点のドラッグの基の形(中点から足した後は足した形)。
 * toSite は押した時点の見え方で canvas の px をサイト座標へ換算する(離すまで同じ換算を使う)。from は押した位置のサイト座標、px・time は押した位置と時刻。
 */
interface HideMapDrag {
  kind: MapHideTarget['kind'];
  index: number;
  readonly start: HideSessionShape;
  base: HideSessionShape;
  readonly toSite: (x: number, y: number) => readonly [number, number];
  readonly from: readonly [number, number];
  readonly center: readonly [number, number];
  readonly px: readonly [number, number];
  readonly time: number;
  moved: boolean;
  inserted: boolean;
}

/** 地図を回すドラッグ(右ドラッグか Shift + 左ドラッグ。機能設計 §20.5.13)。start は押した時の角度、from は押した canvas の px。 */
interface RotateDrag {
  readonly start: number;
  readonly from: readonly [number, number];
  moved: boolean;
}

/** 地図のクロップの箱のドラッグ(詳細設計 §10.12.3)。from はサイト座標、px は押した canvas の px。last は最後に出した箱。 */
interface CropDrag {
  readonly handle: MapCropHandle;
  readonly start: CropBox;
  readonly from: readonly [number, number];
  readonly px: readonly [number, number];
  moved: boolean;
  last: CropBox;
}

const FAN_PX = 28;
const VIEW_MARK_PX = 6;
const POI_PX = 5;
const BANDS: readonly HeightBand[] = ['low', 'medium', 'high'];

const css = (name: string, fallback: string): string => {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v === '' ? fallback : v;
};

const floorLabel = (floors: readonly FloorView[], f: FloorView): string => {
  const buildings = new Set(floors.map((x) => x.building).filter((b) => b !== null));
  return buildings.size > 1 && f.building !== null ? `${f.building} / ${f.name}` : f.name;
};

@Component({
  selector: 'sv-floor-map',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="floor-map" data-testid="floor-map" [class.closed]="!map.open()" [attr.data-floor]="map.shownFloor()" [attr.data-auto]="map.choice() === 'auto'">
      <div class="head">
        @if (map.open() && map.floors().length > 0) {
          <select class="floor" data-testid="floor-map-floor" [attr.aria-label]="i18n.t('floorMap.floor')" (change)="choose($event)">
            <option value="auto" [selected]="map.choice() === 'auto'">{{ autoLabel() }}</option>
            @for (f of map.floors(); track $index) {
              <option [value]="$index" [selected]="map.choice() === $index">{{ labelOf(f) }}</option>
            }
          </select>
        }
        @if (map.open()) {
          <span class="legend" data-testid="floor-map-legend" [title]="i18n.t('floorMap.legend')">
            @for (b of bands; track b) {
              <span class="chip"><span class="swatch" [style.background]="colors[b]"></span>{{ i18n.t(bandKey(b)) }}</span>
            }
          </span>
        }
        <span class="spacer"></span>
      </div>
      @if (map.open()) {
        <div #body class="body">
          @if (map.reason(); as r) {
            <div class="reason" data-testid="floor-map-reason" [attr.data-reason]="r">{{ i18n.t('floorMap.reason.' + r) }}</div>
          } @else {
            <canvas
              #canvas
              data-testid="floor-map-canvas"
              (pointerdown)="down($event)"
              (pointermove)="move($event)"
              (pointerup)="up($event)"
              (pointercancel)="cancelPointer()"
              (pointerleave)="leave($event)"
              (wheel)="wheel($event)"
              (dblclick)="double($event)"
              (contextmenu)="$event.preventDefault()"
              [style.cursor]="cursor() || null"
            ></canvas>
            @for (l of poiLabels(); track l.id) {
              <div class="poi-label" data-testid="floor-map-poi-label" [attr.data-poi-id]="l.id" [attr.data-state]="l.state" [style.left.px]="l.x + poiHalf" [style.top.px]="l.y">{{ l.title }}</div>
            }
            @if (measureTools(); as t) {
              <div class="measure-tools" data-testid="floor-map-measure-tools" [attr.data-id]="t.id" [style.left.px]="t.x" [style.top.px]="t.y" (pointerenter)="toolsEnter()" (pointerleave)="toolsLeave()" (pointerdown)="$event.stopPropagation()">
                @for (a of toolActions; track a) {
                  <button type="button" [attr.data-testid]="'floor-map-measure-' + a" [attr.data-action]="a" [title]="i18n.t('measure.hover.' + a)" [attr.aria-label]="i18n.t('measure.hover.' + a)" (click)="runTool(a, t.id, $event)">
                    <svg viewBox="0 0 16 16" aria-hidden="true"><path [attr.d]="toolIcons[a]" /></svg>
                  </button>
                }
              </div>
            }
          }
        </div>
        @if (!map.reason()) {
          <div class="compass" data-testid="floor-map-compass">
            <button type="button" class="dir" data-testid="map-north" [class.on]="northOn()" [attr.aria-pressed]="northOn()" [attr.aria-label]="i18n.t('floorMap.northUp')" [title]="i18n.t('floorMap.northUp')" (click)="turnTo(map.northUp())">
              <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" [style.transform]="'rotate(' + northArrow() + 'deg)'"><path d="M10 2 L14.5 12 L10 10 L5.5 12 Z" fill="#d93025" /><path d="M10 10 L14.5 12 L10 18 L5.5 12 Z" fill="currentColor" opacity="0.45" /></svg>
            </button>
            <button type="button" class="dir" data-testid="map-site-up" [class.on]="siteUpOn()" [attr.aria-pressed]="siteUpOn()" [attr.aria-label]="i18n.t('floorMap.siteUp')" [title]="i18n.t('floorMap.siteUp')" (click)="turnTo(0)">
              <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" [style.transform]="'rotate(' + siteArrow() + 'deg)'"><path d="M8 2 L12 7 L9 7 L9 17 L7 17 L7 7 L4 7 Z" fill="currentColor" /><text x="15" y="17" text-anchor="middle" font-size="7" font-weight="700" fill="currentColor">Y</text></svg>
            </button>
          </div>
        }
      }
    </div>
  `,
  styles: `
    :host { display: block; min-height: 0; overflow: hidden; }
    :host(.in-pane) { height: 100%; }
    .floor-map { position: relative; height: 100%; background: var(--surface); }
    /* 上の帯は 3D ビューの上部の道具と同じく地図の上に重ねる(詳細設計 §58.11。2026-11-07 ユーザー指示)。左はペインのメニューの右(40 px)、右端 8 px。隙間のクリックは地図へ通す。 */
    .head { position: absolute; top: 8px; left: 48px; right: 8px; z-index: 1; display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--app-fg); pointer-events: none; }
    .head > * { pointer-events: auto; }
    .spacer { flex: 1; pointer-events: none; }
    .floor { max-width: 180px; height: 30px; padding: 0 8px; font-size: 12px; color: var(--app-fg); background: var(--panel-bg); border: 1px solid var(--border); border-radius: 4px; cursor: pointer; }
    .legend { display: flex; align-items: center; gap: 8px; height: 30px; box-sizing: border-box; padding: 0 8px; color: var(--muted); background: var(--panel-bg); border: 1px solid var(--border); border-radius: 4px; white-space: nowrap; overflow: hidden; }
    .chip { display: inline-flex; align-items: center; gap: 3px; }
    .swatch { display: inline-block; width: 10px; height: 10px; border-radius: 50%; border: 2px solid rgb(51, 51, 51); }
    .icon { width: 22px; height: 20px; padding: 0; font-size: 13px; line-height: 1; color: var(--app-fg); background: none; border: 1px solid transparent; border-radius: 3px; cursor: pointer; }
    .icon:hover { background: var(--hover-bg); border-color: var(--border); }
    .body { position: absolute; inset: 0; overflow: hidden; }
    canvas { position: absolute; inset: 0; display: block; width: 100%; height: 100%; touch-action: none; cursor: default; }
    .poi-label { position: absolute; transform: translateY(-50%); max-width: 320px; height: 32px; box-sizing: border-box; display: flex; align-items: center; padding: 0 8px; font-size: 12px; color: #ffffff; background: rgba(32, 33, 36, 0.82); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; pointer-events: none; }
    /* 方位の 2 つのボタン(機能設計 §20.5.13): 地図の右下に縦に並べる。今の向きが一致している間は押した見た目(アクセントの面)。 */
    .compass { position: absolute; right: 8px; bottom: 8px; z-index: 1; display: flex; flex-direction: column; gap: 4px; }
    .dir { display: flex; align-items: center; justify-content: center; width: 30px; height: 30px; padding: 0; color: var(--app-fg); background: var(--panel-bg); border: 1px solid var(--border); border-radius: 4px; cursor: pointer; }
    .dir:hover { background: var(--hover-bg); }
    .dir.on { color: #ffffff; background: var(--accent); border-color: var(--accent); }
    .reason { box-sizing: border-box; padding: 46px 10px 8px; font-size: 12px; color: var(--state-warning-text); }
  `,
})
export class FloorMap implements OnDestroy {
  protected readonly i18n = inject(I18nService);
  protected readonly map = inject(FloorMapService);
  readonly #pano = inject(PanoViewService);
  readonly #poi = inject(PoiService);
  readonly #projects = inject(ProjectService);
  readonly #site = inject(SiteService);
  readonly #theme = inject(ThemeService);
  readonly #crop = inject(CropService);
  /** 作成・編集中のスペースクリアの表示と操作(機能設計 §62.7)。 */
  readonly #hide = inject(HideVolumeService);
  /** 計測の表示と地図での置き(機能設計 §12.17)。 */
  readonly #measure = inject(MeasureService);
  readonly #settings = inject(SettingsService);
  readonly host = input<FloorMapHost | null>(null);
  private readonly canvas = viewChild<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly body = viewChild<ElementRef<HTMLElement>>('body');
  protected readonly bands = BANDS;
  protected readonly colors = HEIGHT_COLORS;
  /** 地図の見え方(階・区画の大きさ・地図が替わると収め直す)。 */
  readonly #view = signal<PlanView | null>(null);
  /** canvas の CSS px の大きさ(区画の大きさ)。 */
  protected readonly size = signal<readonly [number, number]>([1, 1], { equal: (a, b) => a[0] === b[0] && a[1] === b[1] });
  readonly #hover = signal<number | null>(null);
  /** 地図でホバーしている POI(地図の中だけの状態。§41.4)。 */
  readonly #poiHover = signal<number | null>(null);
  /** 出している POI の名札。 */
  protected readonly poiLabels = signal<readonly MapPoiLabel[]>([], { equal: sameLabels });
  protected readonly poiHalf = MAP_POI_PX / 2;
  #resize: ResizeObserver | null = null;
  protected press: { x: number; y: number; lastX: number; lastY: number; moved: number } | null = null;
  /** クロップの箱のドラッグ(クロップ中だけ。§10.12.3)。 */
  #cropDrag: CropDrag | null = null;
  /** 最後に描いたクロップの箱の置き方(当たりに使う)。 */
  #cropLayout: MapCropLayout | null = null;
  /** ホバーしているクロップの取っ手(識別)。 */
  readonly #cropHover = signal<string | null>(null);
  /** スペースクリアのドラッグ(形状編集のモードの間だけ。§62.27.4)。 */
  #hideDrag: HideMapDrag | null = null;
  /** 最後に描いたスペースクリアの置き方(当たりに使う)。 */
  #hideLayout: MapHideLayout | null = null;
  /** スペースクリアの回転の取っ手に載せているか。 */
  readonly #hideGripHover = signal(false);
  /** canvas のカーソル(空なら既定)。 */
  protected readonly cursor = signal('');
  /** 地図で計測の点を置ける間のカーソルの位置(候補を描く。§13.17.4)。 */
  readonly #measureHover = signal<readonly [number, number] | null>(null, { equal: (a, b) => a === b || (a !== null && b !== null && a[0] === b[0] && a[1] === b[1]) });
  /** 最後に描いた計測のラベルの矩形(当たりに使う)。 */
  #measureLabels: readonly MapMeasureLabelRect[] = [];
  /** 地図での計測の点のドラッグ(押した px・押した時の点・3 px を超えて動いたか。状態は計測の状態機械が持つ。§13.21.4)。 */
  #measureDrag: { readonly px: readonly [number, number]; readonly original: MeasurePoint; moved: boolean } | null = null;
  /** 地図のギズモのドラッグと、最後に描いたギズモの置き方・載せているハンドル(§13.21.4)。 */
  #gizmoDrag: MapGizmoDrag | null = null;
  #gizmoLayout: MapGizmoLayout | null = null;
  readonly #gizmoHover = signal<MapGizmoHandle | null>(null);
  /** 道具を選んでいない間のカーソルの位置(ホバーの道具の判定)。 */
  readonly #measureCursor = signal<readonly [number, number] | null>(null, { equal: (a, b) => a === b || (a !== null && b !== null && a[0] === b[0] && a[1] === b[1]) });
  /** ホバーの道具(色を変える・非表示・削除。§12.21.4)と、カーソルが道具の上にいるか。 */
  protected readonly measureTools = signal<{ readonly id: string; readonly x: number; readonly y: number } | null>(null, { equal: (a, b) => a === b || (a !== null && b !== null && a.id === b.id && a.x === b.x && a.y === b.y) });
  #toolsHovered = false;
  protected readonly toolActions: readonly MeasureToolAction[] = ['color', 'hide', 'remove'];
  protected readonly toolIcons = MEASURE_TOOL_ICONS;
  /** 選んでいる計測の種類を地図で置けるか(§12.17.2)。 */
  readonly #measurePlaceable = computed(() => {
    const kind = this.#measure.tool();
    return kind !== null && placeableOnMap(kind);
  });
  /** 地図を回すドラッグ。 */
  #rotateDrag: RotateDrag | null = null;
  /** 北・サイト座標の +y へ戻す動き(requestAnimationFrame の番号)。 */
  #turnFrame: number | null = null;
  /** 方位のボタンの押した見た目(今の角度が一致している間)。 */
  protected readonly northOn = computed(() => this.map.rotation() === this.map.northUp());
  protected readonly siteUpOn = computed(() => this.map.rotation() === 0);
  /** 矢印の CSS の回し(北は FloorMapService.north、分からなければサイト座標の +y。サイト座標の矢印は +y)。 */
  protected readonly northArrow = computed(() => arrowCssDeg(this.map.north() ?? 90, this.map.rotation()));
  protected readonly siteArrow = computed(() => arrowCssDeg(90, this.map.rotation()));
  readonly #onKey = (e: KeyboardEvent): void => {
    // 地図での計測の点・ギズモのドラッグは押した時へ戻す(§12.21.2・§12.21.3)。
    if (e.key === 'Escape' && (this.#measureDrag !== null || this.#gizmoDrag !== null)) {
      e.preventDefault();
      e.stopPropagation();
      this.#cancelMeasureDrag();
      return;
    }
    if (e.key !== 'Escape' || (this.#hideDrag === null && this.#cropDrag === null && this.#rotateDrag === null)) return;
    e.preventDefault();
    e.stopPropagation();
    this.#cancelHideDrag();
    this.#cancelCropDrag();
    this.#cancelRotate();
  };
  /** 描いたもの(試験の口)。 */
  drawn: FloorMapDrawn = { view: null, panos: [], hidden: 0, camera: null, poi: null, maps: 0, tiles: 0, pending: 0, size: [1, 1], hover: null, pois: [], poiHover: null, crop: null, hide: null, measure: { ids: [], markers: [], labels: [], candidate: null, placeable: false, gizmo: null, tools: null } };

  /** データセット → 置く階(パノラマの最も多い階。パノラマの無いデータセットは無い)。 */
  readonly #datasetFloors = computed(() => datasetFloors(this.#pano.panos(), this.map.floors()));

  /** 出している階のパノラマ(階の無いサイトは全部)。 */
  readonly #floorPanos = computed<readonly ViewPano[]>(() => {
    const floors = this.map.floors();
    const shown = this.map.shownFloor();
    return shown === null ? this.#pano.panos() : this.#pano.panos().filter((p) => floorIndexOf(floors, p.position[2]) === shown);
  });

  /** 出している階の、表示の木で入れた POI(機能設計 §41.2)。 */
  readonly #floorPois = computed(() => floorPois(this.#poi.shownPois(), this.map.floors(), this.map.shownFloor()));

  /** 出している階のカラーの地図(無い・読めない階は null。機能設計 §20.5.5)。 */
  readonly #floorTiled = computed(() => {
    const shown = this.map.shownFloor();
    const t = tiledMapForFloor(this.map.tiled().map((x) => ({ ...x, floorId: x.info.floorId })), shown === null ? undefined : this.map.floors()[shown]);
    this.map.tilesVersion();
    return t === null || this.map.tilesFailed(t.info.id) ? null : t;
  });

  /** 出している階のカラーの地図の ID(タイルが届くたびに収め直さないよう、値で比べる)。 */
  readonly #floorTiledId = computed(() => this.#floorTiled()?.info.id ?? null);

  /** 出している階に置くグリッドマップ(カラーの地図がある階は描かない)。 */
  readonly #floorMaps = computed(() => {
    if (this.#floorTiledId() !== null) return [];
    const shown = this.map.shownFloor();
    const of = this.#datasetFloors();
    return this.map.maps().filter((m) => shown === null || !of.has(m.datasetId) || of.get(m.datasetId) === shown);
  });

  protected readonly autoLabel = computed(() => {
    const floors = this.map.floors();
    const shown = this.map.shownFloor();
    const f = shown === null ? undefined : floors[shown];
    return f === undefined ? this.i18n.t('floorMap.auto') : this.i18n.t('floorMap.autoFloor', { floor: floorLabel(floors, f) });
  });

  constructor() {
    this.map.drawnProbe = () => this.drawn;
    window.addEventListener('keydown', this.#onKey, true);
    // 区画の大きさを追う(境目のドラッグ・ウィンドウ・左右のパネル)。
    effect((onCleanup) => {
      const body = this.body()?.nativeElement ?? null;
      if (body === null) return;
      const ro = new ResizeObserver(() => this.size.set([Math.max(1, body.clientWidth), Math.max(1, body.clientHeight)]));
      ro.observe(body);
      this.size.set([Math.max(1, body.clientWidth), Math.max(1, body.clientHeight)]);
      this.#resize = ro;
      onCleanup(() => ro.disconnect());
    });
    // 階・区画の大きさ・地図・パノラマの一覧・座標変換(準備の届き)が替わると収め直す。
    effect(() => {
      this.map.shownFloor();
      this.size();
      this.#floorMaps();
      this.#floorTiledId();
      this.#floorPanos();
      this.#site.bounds();
      untracked(() => this.#fit());
    });
    effect(() => {
      const canvas = this.canvas()?.nativeElement ?? null;
      this.#view();
      this.map.rotation();
      this.map.camera();
      this.map.tilesVersion();
      this.#floorTiled();
      this.#pano.current();
      this.#poi.selectedLocation();
      this.#floorPois();
      this.#poi.selectedId();
      this.#poi.rows();
      this.#poiHover();
      this.#theme.background();
      this.#theme.theme();
      this.size();
      this.#hover();
      this.#crop.mapBox();
      this.#crop.edit();
      this.#cropHover();
      this.#hide.session();
      this.#hide.mapDrag();
      this.#hideGripHover();
      this.#measure.measurements();
      this.#measure.selectedId();
      this.#measure.placing();
      this.#measurePlaceable();
      this.#measureHover();
      this.#measure.preview();
      this.#measure.tool();
      this.#gizmoHover();
      this.#measureCursor();
      this.#settings.settings();
      this.i18n.language();
      untracked(() => this.#draw(canvas));
    });
  }

  protected labelOf(f: FloorView): string {
    return floorLabel(this.map.floors(), f);
  }

  protected bandKey(b: HeightBand): string {
    return b === 'low' ? 'floorMap.bandLow' : b === 'medium' ? 'floorMap.bandMedium' : 'floorMap.bandHigh';
  }

  protected choose(e: Event): void {
    const v = (e.target as HTMLSelectElement).value;
    this.map.choice.set(v === 'auto' ? 'auto' : Number(v));
  }

  #fit(): void {
    const host = this.host();
    const corners: (readonly [number, number])[] = [];
    const tiled = this.#floorTiled();
    if (tiled !== null) {
      const b = tiledBounds(tiled.info, tiled.nodes);
      if (b !== null) corners.push([b.x0, b.y0], [b.x1, b.y1]);
    }
    if (host !== null) {
      for (const m of this.#floorMaps()) {
        const matrix = host.matrix(m.datasetId);
        if (matrix === null) continue;
        const t = mapPixelToSite(m, m.height, matrix);
        for (const [i, j] of [[0, 0], [m.width, 0], [0, m.height], [m.width, m.height]] as const) corners.push(applyAffine(t, i, j));
      }
    }
    // パノラマがあればその範囲 + 3 m、無ければ地図の範囲(10 m 四方より狭ければ広げる。§20.5.3)。
    const rect = mapFitRect(this.#floorPanos().map((p) => [p.position[0], p.position[1]] as const), corners);
    const [w, h] = this.size();
    // 回した地図では、回した矩形の外接で収める(回転は収め直しの合図にしない。§20.5.13)。
    const rotation = this.map.rotation();
    if (rect === null) {
      const b = this.#site.bounds();
      this.#view.set(b === null ? null : fitMapRect({ x0: b.min[0], y0: b.min[1], x1: b.max[0], y1: b.max[1] }, w / h, rotation));
      return;
    }
    this.#view.set(fitMapRect(rect, w / h, rotation));
  }

  #draw(canvas: HTMLCanvasElement | null): void {
    const view = this.#view();
    const [w, h] = this.size();
    const empty = (): FloorMapDrawn => ({ view, panos: [], hidden: 0, camera: null, poi: null, maps: 0, tiles: 0, pending: 0, size: [w, h], hover: null, pois: [], poiHover: null, crop: null, hide: null, measure: { ids: [], markers: [], labels: [], candidate: null, placeable: this.#measurePlaceable(), gizmo: null, tools: null } });
    if (canvas === null) {
      this.drawn = empty();
      this.#cropLayout = null;
      this.#hideLayout = null;
      this.#measureLabels = [];
      this.#gizmoLayout = null;
      this.#setTools(null);
      this.poiLabels.set([]);
      return;
    }
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext('2d');
    if (ctx === null) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = css('--surface', '#ffffff');
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const host = this.host();
    if (view === null) {
      this.drawn = empty();
      this.#cropLayout = null;
      this.#hideLayout = null;
      this.#measureLabels = [];
      this.#gizmoLayout = null;
      this.#setTools(null);
      this.poiLabels.set([]);
      return;
    }
    const rotation = this.map.rotation();
    const toScreen = siteToScreenAffine(view, w, h, rotation);
    const metersPerPx = view.height / h;
    // カラーの地図のタイル(機能設計 §20.5.5): 画面の 1 px に合う段の、見えているノードを描く。読めていないタイルは祖先の部分で代わりに描く。
    let drawnTiles = 0;
    let pending = 0;
    const tiled = this.#floorTiled();
    const access = tiled === null ? null : this.map.tilesOf(tiled.info.id);
    if (tiled !== null && access !== null) {
      const level = chooseTileLevel(tiled.info, metersPerPx);
      const corners = ([[0, 0], [w, 0], [0, h], [w, h]] as const).map(([x, y]) => screenToSite(view, x, y, w, h, rotation));
      const targets = visibleTiles(tiled.info, tiled.nodes, level, corners);
      // 選んだ段のタイルの復号を始める(届くと描き直す)。
      for (const k of targets) access.image(k);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      const px = tiled.info.tilePx;
      // 自分の画像で描けていないノードの数(試験の口。詳細設計 §37.4.2)。
      pending = targets.filter((k) => !access.has(k)).length;
      for (const d of tileDrawPlan(tiled.nodes, targets, (k) => access.has(k))) {
        const image = access.image(d.source);
        if (image === null) continue;
        const t = composeAffine(toScreen, tilePlacement(tiled.info, tiled.nodes[d.target]!));
        ctx.setTransform(t[0] * dpr, t[1] * dpr, t[2] * dpr, t[3] * dpr, t[4] * dpr, t[5] * dpr);
        // 隣り合うタイルの継ぎ目が見えないよう、描く先を 0.5 px 広げる。
        ctx.drawImage(image, d.u * image.width, d.v * image.height, d.size * image.width, d.size * image.height, -0.25, -0.25, px + 0.5, px + 0.5);
        drawnTiles++;
      }
    }
    let drawnMaps = 0;
    if (host !== null) {
      for (const m of this.#floorMaps()) {
        const matrix = host.matrix(m.datasetId);
        if (matrix === null) continue;
        const t = composeAffine(toScreen, mapPixelToSite(m, m.height, matrix));
        // 画面の 1 px あたりの画像の画素の数から墨の段を選び、段の縮みの分だけ拡大を足す(§20.5.3)。
        const perPx = 1 / Math.sqrt(Math.abs(t[0] * t[3] - t[1] * t[2]) || 1);
        const k = levelForScale(perPx, m.levels.length);
        const level = m.levels[k] ?? { image: m.image, width: m.width, height: m.height };
        const sx = m.width / level.width;
        const sy = m.height / level.height;
        ctx.setTransform(t[0] * sx * dpr, t[1] * sx * dpr, t[2] * sy * dpr, t[3] * sy * dpr, t[4] * dpr, t[5] * dpr);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.filter = this.#theme.theme() === 'dark' ? 'invert(1)' : 'none';
        ctx.drawImage(level.image, 0, 0);
        ctx.filter = 'none';
        drawnMaps++;
      }
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // クロップの箱の水平の断面(機能設計 §9.11): 黄の線と薄い塗り。地図の上、印の下。出している階に依らず描く。
    const cropBox = this.#crop.mapBox();
    const cropLayout = cropBox === null ? null : layoutMapCrop(cropBox, (x, y) => applyAffine(toScreen, x, y), rotation);
    this.#cropLayout = cropLayout;
    if (cropLayout !== null) {
      ctx.beginPath();
      cropLayout.corners.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
      ctx.closePath();
      ctx.globalAlpha = MAP_CROP_FILL_OPACITY;
      ctx.fillStyle = CROP_EDGE_COLOR;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.lineWidth = MAP_CROP_LINE_PX;
      ctx.strokeStyle = CROP_EDGE_COLOR;
      ctx.stroke();
    }
    const accent = css('--accent', '#1a73e8');
    const fg = css('--app-fg', '#1f2328');
    // パノラマの印(機能設計 §20.5.6): 実寸 0.4 m で 8 px を下回らない輪。今のパノラマを先に残して重なりを間引く。
    const current = this.#pano.current()?.imageId ?? null;
    const floors = this.map.floors();
    const panos = this.#floorPanos();
    const r = mapMarkerRadius(metersPerPx);
    const points = panos.map((p) => {
      const [x, y] = applyAffine(toScreen, p.position[0], p.position[1]);
      return { imageId: p.imageId, x, y, band: bandOf(p, floors) };
    });
    const first = points.findIndex((p) => p.imageId === current);
    const keep = thinMarkers(points, r * 2 * MARKER_THIN_RATIO, first < 0 ? undefined : first);
    const hover = this.#hover();
    const shown: FloorMapDrawn['panos'][number][] = [];
    points.forEach((p, i) => {
      if (!keep[i]) return;
      const strong = p.imageId === current || p.imageId === hover;
      drawRing(ctx, p.x, p.y, r, HEIGHT_COLORS[p.band], strong ? MAP_MARKER_HOVER_OPACITY : MAP_MARKER_OPACITY);
      shown.push({ imageId: p.imageId, x: p.x, y: p.y, r });
    });
    // その階の POI の印(機能設計 §41.3): 3D と同じ絵を 32 px の四角で、間引かずに、上に描く順(選んでいる POI が最も上)の逆に描く。ホバーは最後にもう一度描く。
    const selectedId = this.#poi.selectedId();
    const poiHover = this.#poiHover();
    const placed = layoutMapPois(this.#floorPois(), (x, y) => applyAffine(toScreen, x, y), w, h, selectedId);
    const half = MAP_POI_PX / 2;
    const drawnPois: FloorMapDrawn['pois'][number][] = [];
    const drawPoi = (p: MapPoiPlaced): boolean => {
      const image = p.iconId === null ? null : this.#poi.iconImage(p.iconId);
      if (image === null) drawDefaultPoi(ctx, p.x, p.y, MAP_POI_PX, accent);
      else ctx.drawImage(image, p.x - half, p.y - half, MAP_POI_PX, MAP_POI_PX);
      return image !== null;
    };
    for (const p of placed) drawnPois.push({ id: p.id, x: p.x, y: p.y, size: MAP_POI_PX, icon: drawPoi(p) });
    const hovered = placed.find((p) => p.id === poiHover);
    if (hovered !== undefined) drawPoi(hovered);
    const titles = new Map(this.#poi.rows().map((row) => [row.id, row.title]));
    const labels: MapPoiLabel[] = [];
    for (const [id, state] of [[selectedId, 'selected'], [poiHover, 'hover']] as const) {
      const p = id === null || labels.some((l) => l.id === id) ? undefined : placed.find((d) => d.id === id);
      if (p !== undefined) labels.push({ id: p.id, x: p.x, y: p.y, title: titles.get(p.id) ?? '', state });
    }
    this.poiLabels.set(labels);
    let poi: FloorMapDrawn['poi'] = null;
    const loc = this.#poi.selectedLocation();
    // 選んだ POI を地図に描いていなければ、これまでどおり位置に小さな丸を描く(§20.5.3)。
    if (loc !== null && !drawnPois.some((p) => p.id === selectedId)) {
      const [x, y] = applyAffine(toScreen, loc[0], loc[1]);
      poi = { x, y };
      ctx.beginPath();
      ctx.arc(x, y, POI_PX, 0, Math.PI * 2);
      ctx.fillStyle = css('--state-warning-text', '#d97706');
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = fg;
      ctx.stroke();
    }
    let camera: FloorMapDrawn['camera'] = null;
    const cam = this.map.camera();
    if (cam !== null) {
      const [cx, cy] = applyAffine(toScreen, cam.position[0], cam.position[1]);
      // 地図の外の視点(全体を見下ろす視点など)は縁の内側へ寄せ、縁取りを破線にする(§20.5.3)。
      const { x, y, outside } = clampMarker(cx, cy, w, h);
      const fan = fanOf(cam, host?.aspect() ?? 1);
      camera = { x, y, outside, heading: fan.heading };
      // 画面は y が下向きなので、サイトの反時計回りの角度は符号を反す。地図の回転を足す。
      const [a0, a1] = fanScreenAngles(fan.heading, fan.spread, rotation);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.arc(x, y, FAN_PX, a0, a1);
      ctx.closePath();
      ctx.globalAlpha = 0.35;
      ctx.fillStyle = accent;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = accent;
      ctx.setLineDash(outside ? [4, 3] : []);
      ctx.stroke();
      ctx.setLineDash([]);
      drawRing(ctx, x, y, VIEW_MARK_PX, '#ffffff', 1);
    }
    // 計測(機能設計 §12.17.1): 3D 表示と同じ描画の列を、地図の換算のカメラで上から見た形に描く。クロップの箱の取っ手とスペースクリアの下。
    const measure = this.#drawMeasure(ctx, toScreen, w, h);
    // クロップの箱の取っ手は最も上に描く(当たりも最も先に見る)。
    // 箱の編集を切っている間は矩形だけを残し、取っ手を描かない(詳細設計 §10.13.3)。
    const cropEdit = this.#crop.edit();
    const cropHover = !cropEdit ? null : this.#cropDrag === null ? this.#cropHover() : mapCropHandleId(this.#cropDrag.handle);
    if (cropLayout !== null && cropEdit) drawCropHandles(ctx, cropLayout, cropHover);
    // 作成・編集中のスペースクリアは地図の描き物の最も上に描く(当たりもクロップの箱より先に見る。§62.27.3)。
    const hideLayout = layoutMapHide(this.#hide.session(), (x, y) => applyAffine(toScreen, x, y));
    this.#hideLayout = hideLayout;
    const hideDrag = this.#hideDrag;
    const gripStrong = hideDrag === null ? this.#hideGripHover() : hideDrag.kind === 'rotate';
    if (hideLayout !== null) drawHideVolume(ctx, hideLayout, gripStrong);
    const hide: FloorMapDrawn['hide'] =
      hideLayout === null
        ? null
        : {
            level: hideLayout.level,
            outline: hideLayout.outline.map(([x, y]) => [x, y] as const),
            handles: hideLayout.handles.map((h) => ({ kind: h.kind, index: h.index, x: h.x, y: h.y, selected: h.selected })),
            rotate: hideLayout.rotate === null ? null : { x: hideLayout.rotate.grip[0], y: hideLayout.rotate.grip[1], base: hideLayout.rotate.base },
            gripHover: gripStrong,
            drag: this.#hide.mapDrag(),
          };
    const crop: FloorMapDrawn['crop'] = cropLayout === null ? null : { corners: cropLayout.corners.map(([x, y]) => [x, y] as const), handles: cropEdit ? cropLayout.handles.map((h) => ({ id: h.id, x: h.x, y: h.y })) : [], hover: cropHover };
    this.drawn = { view, panos: shown, hidden: points.length - shown.length, camera, poi, maps: drawnMaps, tiles: drawnTiles, pending, size: [w, h], hover, pois: drawnPois, poiHover: hovered === undefined ? null : hovered.id, crop, hide, measure };
  }

  /** 計測を描き、ラベルの矩形を控えて試験の口の値を返す(詳細設計 §13.17.4)。候補は地図で置ける種類を選んでいてカーソルが地図の上にある間だけ。 */
  #drawMeasure(ctx: CanvasRenderingContext2D, toScreen: ReturnType<typeof siteToScreenAffine>, w: number, h: number): FloorMapDrawn['measure'] {
    const placing = this.#measure.placing();
    const placeable = this.#measurePlaceable();
    const list = mapMeasures(withPreview(this.#measure.measurements(), this.#measure.preview()), this.map.floors(), this.map.shownFloor());
    const hover = placeable ? this.#measureHover() : null;
    const candidate = hover === null ? null : this.#measurePointAt(hover[0], hover[1]);
    const labels = createLabelFormatter(measureFormatOf(this.#settings.settings()), (key, params) => this.i18n.t(key, params));
    const items = drawList({ measurements: list, selectedId: this.#measure.selectedId(), placing, candidate, camera: mapMeasureCamera(toScreen, w, h), labels });
    const rects = drawMapMeasure(ctx, items);
    this.#measureLabels = rects;
    const ids = [...list.filter((m) => m.id !== placing?.id).map((m) => m.id), ...(placing === null ? [] : [placing.id])];
    const markers: FloorMapDrawn['measure']['markers'][number][] = [];
    let at: readonly [number, number] | null = null;
    for (const it of items) {
      if (it.type === 'marker' && it.index >= 0) markers.push({ id: it.id, index: it.index, x: it.x, y: it.y });
      else if (it.type === 'candidate') at = [it.x, it.y];
    }
    // 選んだ計測のギズモ(道具を選んでいない間。§12.21.3)を計測の上に描く。
    const target = mapGizmoTarget(list, this.#measure.selectedId(), this.#measure.tool() !== null, this.#measureDrag !== null || this.#hide.session() !== null);
    const center = target === null ? null : measureCenter(target.points);
    const layout = center === null ? null : layoutMapGizmo([center[0], center[1]], toScreen);
    this.#gizmoLayout = layout;
    const active = this.#gizmoDrag?.handle ?? this.#gizmoHover();
    if (layout !== null) drawMapGizmo(ctx, layout, active);
    // ホバーの道具: 道具を選んでいない間、ラベルの上(ギズモのハンドルと点の印の上を除く)か、道具の上にいる間(§12.21.4)。
    const cursor = this.#measureCursor();
    const busy = this.#measure.tool() !== null || this.#measureDrag !== null || this.#gizmoDrag !== null;
    let toolsId = this.#toolsHovered ? (untracked(() => this.measureTools())?.id ?? null) : null;
    if (toolsId === null && !busy && cursor !== null && this.#gizmoHover() === null && !this.#overMeasureHandle(cursor[0], cursor[1], toScreen)) toolsId = hitMapMeasureLabel(rects, cursor[0], cursor[1]);
    const anchor = toolsId === null || busy ? null : mapToolsAnchor(rects, toolsId);
    this.#setTools(anchor === null || toolsId === null ? null : { id: toolsId, x: anchor[0], y: anchor[1] });
    const gizmo = layout === null || target === null ? null : { id: target.id, x: layout.center[0], y: layout.center[1], ax: layout.ax, ay: layout.ay, active };
    return { ids, markers, labels: rects.map((r) => ({ id: r.id, x: (r.x0 + r.x1) / 2, y: (r.y0 + r.y1) / 2, text: r.text })), candidate: at, placeable, gizmo, tools: untracked(() => this.measureTools())?.id ?? null };
  }

  #setTools(t: { readonly id: string; readonly x: number; readonly y: number } | null): void {
    if (t === null) this.#toolsHovered = false;
    this.measureTools.set(t);
  }

  /** px が地図で動かせる点の印の上か。 */
  #overMeasureHandle(x: number, y: number, toScreen: ReturnType<typeof siteToScreenAffine>): boolean {
    return mapHandleAt(this.#handleTargets(), (sx, sy) => applyAffine(toScreen, sx, sy), x, y) !== null;
  }

  /** 地図で点を動かせる計測(地図に描いている選んだ計測と、置いている途中の計測)。 */
  #handleTargets(): Measurement[] {
    const list = mapMeasures(withPreview(this.#measure.measurements(), this.#measure.preview()), this.map.floors(), this.map.shownFloor());
    return mapHandleTargets(list, this.#measure.selectedId(), this.#measure.placing());
  }

  /** 今の見え方の換算(見え方が無ければ null)。 */
  #toScreen(): ReturnType<typeof siteToScreenAffine> | null {
    const view = this.#view();
    if (view === null) return null;
    const [w, h] = this.size();
    return siteToScreenAffine(view, w, h, this.map.rotation());
  }

  protected toolsEnter(): void {
    this.#toolsHovered = true;
  }

  protected toolsLeave(): void {
    this.#setTools(null);
  }

  /** ホバーの道具のボタン(3D 表示の道具と同じ働き。§12.18.3)。押した後は道具を消す。 */
  protected runTool(action: MeasureToolAction, id: string, e: Event): void {
    e.stopPropagation();
    this.#setTools(null);
    if (action === 'color') this.#measure.recolor(id);
    else if (action === 'hide') this.#measure.setVisible(id, false);
    else this.#measure.requestRemove(id);
  }

  /** 地図での計測の点のドラッグとギズモのドラッグをやめ、押した時へ戻す(保存しない)。 */
  #cancelMeasureDrag(): void {
    if (this.#measureDrag !== null) {
      this.#measureDrag = null;
      this.host()?.measureCancel();
      this.cursor.set('');
    }
    if (this.#gizmoDrag !== null) {
      this.#gizmoDrag = null;
      this.host()?.measurePreview(null);
      this.cursor.set('');
    }
  }

  /** 計測のカーソルの形(ドラッグ中は掴んだ手、ギズモのハンドル・点の印の上は手)。当てたら真。 */
  #measureCursorUpdate(at: readonly [number, number] | null): boolean {
    if (this.#gizmoDrag !== null || this.#measureDrag?.moved === true) {
      this.cursor.set('grabbing');
      return true;
    }
    if (at === null) return false;
    const t = this.#toScreen();
    if (this.#gizmoHover() !== null || (t !== null && this.#overMeasureHandle(at[0], at[1], t))) {
      this.cursor.set('grab');
      return true;
    }
    return false;
  }

  /** canvas の px で置く計測の点(高さと面への寄せを含む。§12.17.2)。見え方が無い・面へ寄せられなければ null。 */
  #measurePointAt(x: number, y: number): MeasurePoint | null {
    const xy = this.#siteAt(x, y);
    if (xy === null) return null;
    const placing = this.#measure.placing();
    const shown = this.map.shownFloor();
    const floors = this.map.floors();
    const near = placing === null || placing.points.length === 0 ? nearestPano(this.#floorPanos(), [xy[0], xy[1], 0]) : null;
    const z = mapPointHeight(placing, near === null ? null : floorZOf(near, floors), shown === null ? null : (floors[shown] ?? null));
    return mapPoint(placing, xy, z);
  }

  #local(e: { clientX: number; clientY: number; currentTarget: EventTarget | null }): [number, number] {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  /** 描いた印のうち (x, y) の当たり(印の半径の中で最も近い。8 px より小さい印は 8 px)。 */
  #hit(x: number, y: number): number | null {
    const r = this.drawn.panos[0]?.r ?? MAP_MARKER_MIN_PX;
    return hitPano(this.drawn.panos, x, y, Math.max(MAP_MARKER_MIN_PX, r));
  }

  /** canvas の px のサイト座標(見え方が無ければ null)。 */
  #siteAt(x: number, y: number): readonly [number, number] | null {
    const view = this.#view();
    if (view === null) return null;
    const [w, h] = this.size();
    return screenToSite(view, x, y, w, h, this.map.rotation());
  }

  /** クロップの箱の当たり(クロップ中でないか、箱の編集を切っていれば null)。 */
  #cropHit(x: number, y: number): MapCropHandle | null {
    const layout = this.#cropLayout;
    return layout === null || this.#crop.mapBox() === null || !this.#crop.edit() ? null : pickMapCrop(layout, x, y);
  }

  /** スペースクリアの当たり(形状編集のモードで置いた後だけ。ほかは null)。 */
  #hideHit(x: number, y: number): MapHideTarget | null {
    const s = this.#hide.session();
    return s === null || s.shape === null || s.mode !== 'shape' ? null : pickMapHide(this.#hideLayout, x, y);
  }

  /** スペースクリアのドラッグを始める(押した時点の見え方で換算を控える)。 */
  #beginHideDrag(target: MapHideTarget, x: number, y: number): boolean {
    const shape = this.#hide.session()?.shape ?? null;
    const view = this.#view();
    const layout = this.#hideLayout;
    if (shape === null || view === null || layout === null) return false;
    const [w, h] = this.size();
    const rotation = this.map.rotation();
    const toSite = (px: number, py: number): readonly [number, number] => screenToSite(view, px, py, w, h, rotation);
    const index = target.kind === 'rotate' || target.kind === 'inside' ? -1 : target.index;
    this.#hideDrag = { kind: target.kind, index, start: shape, base: shape, toSite, from: toSite(x, y), center: layout.center, px: [x, y], time: performance.now(), moved: false, inserted: false };
    if (target.kind === 'vertex') this.#hide.selectVertex(target.index);
    this.#hide.mapDrag.set(target.kind);
    return true;
  }

  /** スペースクリアのドラッグの移動。押した時の形から求め直す(内側は 5 px を超えてから)。 */
  #moveHide(d: HideMapDrag, x: number, y: number): void {
    const s = this.#hide.session();
    // セッションが終わった・形状編集でなくなったら、地図のドラッグだけをやめる。
    if (s === null || s.shape === null || s.mode !== 'shape') {
      this.#endHideDrag();
      return;
    }
    if (d.kind === 'inside' && !d.moved && !exceedsMapHideMove(d.px, [x, y])) return;
    const to = d.toSite(x, y);
    if (d.kind === 'inside') {
      d.moved = true;
      this.#hide.setShape(mapMovedHide(d.start, d.from, to));
      return;
    }
    if (d.kind === 'rotate') {
      const next = mapRotatedHide(d.start, d.center, d.from, to);
      if (next === null) return;
      d.moved = true;
      this.#hide.setShape(next);
      return;
    }
    const r = mapHandleDrag(d.kind === 'vertex' ? d.base : d.start, { kind: d.kind, index: d.index }, to);
    if (typeof r === 'string') {
      // 中点で頂点を足せなければ知らせてドラッグを終え、頂点は形を最後に受け付けたまま知らせだけを出す(3D 表示と同じ)。
      this.#hide.reject(r);
      if (d.kind === 'mid') this.#endHideDrag();
      return;
    }
    d.moved = true;
    if (r.inserted !== undefined) {
      d.kind = 'vertex';
      d.index = r.inserted;
      d.base = r.shape;
      d.inserted = true;
      this.#hide.mapDrag.set('vertex');
      this.#hide.setShape(r.shape);
      this.#hide.selectVertex(r.inserted);
      return;
    }
    this.#hide.setShape(r.shape);
  }

  #endHideDrag(): void {
    this.#hideDrag = null;
    this.#hide.mapDrag.set(null);
  }

  /** 押した時の形へ戻してスペースクリアのドラッグを終える(Esc・取り消し)。 */
  #cancelHideDrag(): void {
    const d = this.#hideDrag;
    if (d === null) return;
    this.#endHideDrag();
    if (d.inserted) this.#hide.selectVertex(null);
    if (d.moved) this.#hide.setShape(d.start);
  }

  /** クロップの箱の取っ手のカーソル。取っ手の外は、地図で計測の点を置ける間は十字(§12.17.2)、ほかは既定。 */
  #setCropCursor(hit: MapCropHandle | null): void {
    this.cursor.set(this.#cropDrag !== null ? 'grabbing' : hit === null ? (this.#measurePlaceable() ? 'crosshair' : '') : hit.kind === 'inside' ? 'move' : 'grab');
  }

  protected down(e: PointerEvent): void {
    // 右ドラッグと Shift + 左ドラッグは地図を回す(クロップの箱・スペースクリア・パンより先。§20.5.13)。
    if (e.button === 2 || (e.button === 0 && e.shiftKey)) {
      const [x, y] = this.#local(e);
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
      this.#stopTurn();
      this.press = null;
      this.#rotateDrag = { start: this.map.rotation(), from: [x, y], moved: false };
      return;
    }
    if (e.button !== 0) return;
    const [x, y] = this.#local(e);
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    this.#stopTurn();
    // 形状編集のモードのスペースクリアの取っ手・ハンドル・内側(クロップの箱より先。§62.27.4)。内側は 5 px を超えて動くまで形を変えない。
    const hideHit = this.#hideHit(x, y);
    if (hideHit !== null && this.#beginHideDrag(hideHit, x, y)) {
      this.press = null;
      return;
    }
    // クロップの取っ手か箱の内側なら箱の操作(§10.12.3)。内側は動くまで箱を変えず、動かずに離せばクリック。
    const hit = this.#cropHit(x, y);
    const box = this.#crop.mapBox();
    const from = this.#siteAt(x, y);
    if (hit !== null && box !== null && from !== null) {
      this.#cropDrag = { handle: hit, start: box, from, px: [x, y], moved: false, last: box };
      this.press = null;
      this.#setCropCursor(hit);
      if (hit.kind !== 'inside') this.#cropHover.set(mapCropHandleId(hit));
      return;
    }
    // 計測のギズモのハンドル、次に点の印(クロップの箱の後、地図のパンより先。§12.21.2・§12.21.3)。
    if (this.#beginMeasureDrag(x, y)) {
      this.press = null;
      return;
    }
    this.press = { x, y, lastX: x, lastY: y, moved: 0 };
  }

  /** 計測のギズモか点の印の押下なら、そのドラッグを始めて真を返す。 */
  #beginMeasureDrag(x: number, y: number): boolean {
    const layout = this.#gizmoLayout;
    const handle = layout === null ? null : pickMapGizmo(layout, x, y);
    const from = this.#siteAt(x, y);
    const target = this.#measure.selected();
    if (handle !== null && from !== null && target !== null) {
      this.#gizmoDrag = beginMapGizmoDrag(handle, withPreview([target], this.#measure.preview())[0]!, from, [x, y]);
      this.#setTools(null);
      return true;
    }
    const t = this.#toScreen();
    const hit = t === null ? null : mapHandleAt(this.#handleTargets(), (sx, sy) => applyAffine(t, sx, sy), x, y);
    if (hit === null || this.host()?.measureDown(hit.measurement, hit.index, x, y) !== true) return false;
    this.#measureDrag = { px: [x, y], original: hit.measurement.points[hit.index]!, moved: false };
    this.#setTools(null);
    return true;
  }

  /** クロップの箱のドラッグの移動。押した時の箱から求め直す。 */
  #moveCrop(d: CropDrag, x: number, y: number): void {
    // 箱の編集を切ったら押した時の箱へ戻してやめる(保存しない。詳細設計 §10.13.3)。
    if (!this.#crop.edit()) {
      this.#cancelCropDrag();
      return;
    }
    const now = this.#crop.mapBox();
    // 切った・サイトが替わった・3D 側から別の箱が置かれたら、地図のドラッグだけをやめる。
    if (now === null || (now !== d.last && now !== d.start)) {
      this.#cropDrag = null;
      this.#setCropCursor(null);
      return;
    }
    if (!d.moved) {
      // 取っ手も内側も、クリックの判定の距離を超えて動くまでは箱を変えない(取っ手の下の印を押す手ぶれで箱を変えない。2026-11-06)。
      if (!(Math.hypot(x - d.px[0], y - d.px[1]) > CLICK_MOVE_PX)) return;
      d.moved = true;
      this.#setCropCursor(d.handle);
    }
    const to = this.#siteAt(x, y);
    if (to === null) return;
    const next = dragMapCrop(d.start, d.handle, d.from, to);
    if (next === null) return;
    d.last = next;
    this.#crop.mapDrag(next, false);
  }

  #cancelCropDrag(): void {
    const d = this.#cropDrag;
    if (d === null) return;
    this.#cropDrag = null;
    this.#setCropCursor(null);
    if (d.last !== d.start) this.#crop.mapCancel(d.start);
  }

  protected cancelPointer(): void {
    this.press = null;
    this.#cancelMeasureDrag();
    this.#cancelHideDrag();
    this.#cancelCropDrag();
    this.#cancelRotate();
  }

  /** 回すドラッグをやめ、押した時の角度へ戻す(保存しない)。 */
  #cancelRotate(): void {
    const d = this.#rotateDrag;
    if (d === null) return;
    this.#rotateDrag = null;
    this.map.setRotation(d.start, false);
  }

  /** 回すドラッグの移動: 画面の中心のまわりの角の差だけ回す(クリックの判定の距離を超えてから)。保存は離した時。 */
  #moveRotate(d: RotateDrag, x: number, y: number): void {
    if (!d.moved) {
      if (!(Math.hypot(x - d.from[0], y - d.from[1]) > CLICK_MOVE_PX)) return;
      d.moved = true;
    }
    const [w, h] = this.size();
    const next = rotateMapDrag(d.start, [w / 2, h / 2], d.from, [x, y]);
    if (next !== null) this.map.setRotation(next, false);
  }

  /** 方位のボタン: target の角度へ近い向きに MAP_ROTATE_ANIM_MS で動かし、終わりに保存する。 */
  protected turnTo(target: number): void {
    this.#stopTurn();
    const from = this.map.rotation();
    if (from === target) return;
    const t0 = performance.now();
    const step = (now: number): void => {
      const t = (now - t0) / MAP_ROTATE_ANIM_MS;
      const done = t >= 1;
      this.map.setRotation(rotationTween(from, target, t), done);
      this.#turnFrame = done ? null : requestAnimationFrame(step);
    };
    this.#turnFrame = requestAnimationFrame(step);
  }

  /** 戻す動きを止める(途中の角度を保存する)。 */
  #stopTurn(): void {
    if (this.#turnFrame === null) return;
    cancelAnimationFrame(this.#turnFrame);
    this.#turnFrame = null;
    this.map.setRotation(this.map.rotation(), true);
  }

  protected move(e: PointerEvent): void {
    const p = this.press;
    const [x, y] = this.#local(e);
    const rd = this.#rotateDrag;
    if (rd !== null) {
      this.#moveRotate(rd, x, y);
      return;
    }
    const hd = this.#hideDrag;
    if (hd !== null) {
      this.#moveHide(hd, x, y);
      return;
    }
    const d = this.#cropDrag;
    if (d !== null) {
      this.#moveCrop(d, x, y);
      return;
    }
    const gd = this.#gizmoDrag;
    if (gd !== null) {
      const to = this.#siteAt(x, y);
      const next = to === null ? null : moveMapGizmoDrag(gd, to, [x, y], CLICK_MOVE_PX);
      if (next !== null) this.host()?.measurePreview(next);
      this.#measureCursorUpdate(null);
      return;
    }
    const md = this.#measureDrag;
    if (md !== null) {
      if (!md.moved && Math.hypot(x - md.px[0], y - md.px[1]) > CLICK_MOVE_PX) md.moved = true;
      const to = this.#siteAt(x, y);
      this.host()?.measureMove(x, y, to === null ? null : mapDragPoint(md.original, to));
      this.#measureCursorUpdate(null);
      return;
    }
    if (p === null) {
      this.#hideGripHover.set(this.#hideHit(x, y)?.kind === 'rotate');
      const crop = this.#cropHit(x, y);
      this.#cropHover.set(crop === null || crop.kind === 'inside' ? null : mapCropHandleId(crop));
      this.#setCropCursor(crop);
      this.#measureHover.set(this.#measurePlaceable() ? [x, y] : null);
      // 計測のギズモ・点の印の上のカーソルと、ホバーの道具の判定の位置(§12.21)。クロップの取っ手の上はクロップを優先する。
      const layout = this.#gizmoLayout;
      this.#gizmoHover.set(crop === null && layout !== null ? pickMapGizmo(layout, x, y) : null);
      this.#measureCursor.set(this.#measure.tool() === null ? [x, y] : null);
      if (crop === null) this.#measureCursorUpdate([x, y]);
      // POI の印の当たりをパノラマの印より先に見る(§41.4)。
      const poi = hitMapPoi(this.drawn.pois, x, y);
      this.#poiHover.set(poi);
      this.#hover.set(poi === null ? this.#hit(x, y) : null);
      return;
    }
    const view = this.#view();
    if (view === null) return;
    p.moved = Math.max(p.moved, Math.hypot(x - p.x, y - p.y));
    if (p.moved > CLICK_MOVE_PX) this.#view.set(panMap(view, x - p.lastX, y - p.lastY, this.size()[1], this.map.rotation()));
    p.lastX = x;
    p.lastY = y;
  }

  protected leave(e?: PointerEvent): void {
    this.#hover.set(null);
    this.#measureHover.set(null);
    this.#gizmoHover.set(null);
    this.#measureCursor.set(null);
    // ホバーの道具の上へ移ったときは道具を残す(道具から離れたときに消す)。
    const to = e?.relatedTarget as { closest?: (sel: string) => unknown } | null | undefined;
    if (to?.closest?.('.measure-tools') == null) this.#setTools(null);
    this.#poiHover.set(null);
    if (this.#hideDrag === null) this.#hideGripHover.set(false);
    if (this.#cropDrag === null) {
      this.#cropHover.set(null);
      this.#setCropCursor(null);
    }
  }

  /** ダブルクリック: POI の印なら見えるパノラマへ移る(3D 表示の印と同じ PoiService.jump。§41.4)。 */
  protected double(e: MouseEvent): void {
    const [x, y] = this.#local(e);
    // 地図で計測の点を置いている間のダブルクリックは計測を終える(2 回のクリックで状態機械が決める)だけにする(§12.17.2)。
    if (this.#measurePlaceable()) {
      e.preventDefault();
      return;
    }
    const id = hitMapPoi(this.drawn.pois, x, y);
    if (id === null) return;
    e.preventDefault();
    this.#poi.jump(id);
  }

  protected up(e: PointerEvent): void {
    const rd = this.#rotateDrag;
    if (rd !== null) {
      // 回したら離した時に保存する。動かさずに離したら何もしない(右クリックにも Shift + クリックにも働きを持たせない)。
      this.#rotateDrag = null;
      if (this.map.rotation() !== rd.start) this.map.setRotation(this.map.rotation(), true);
      return;
    }
    const hd = this.#hideDrag;
    if (hd !== null) {
      // 内側を動かさずに 1 秒未満で離したら地図の通常のクリック。ハンドル・取っ手を動かさずに離したら何もしない(頂点は押した時に選んである)。
      this.#endHideDrag();
      const [x, y] = this.#local(e);
      this.#hideGripHover.set(this.#hideHit(x, y)?.kind === 'rotate');
      if (hd.kind === 'inside' && !hd.moved && isMapHideClick(hd.px, [x, y], performance.now() - hd.time)) this.#click(x, y);
      return;
    }
    if (this.#endMeasureDrag(e)) return;
    const d = this.#cropDrag;
    if (d !== null && !this.#crop.edit()) {
      this.#cancelCropDrag();
      return;
    }
    if (d !== null) {
      this.#cropDrag = null;
      const [x, y] = this.#local(e);
      this.#setCropCursor(this.#cropHit(x, y));
      // 箱を変えていれば離した時に保存する。内側を動かさずに離したら今までどおりのクリック。取っ手を動かさずに離したときも、印の上ならその印のクリック(2026-11-06)。
      if (d.last !== d.start) this.#crop.mapDrag(d.last, true);
      else if (!d.moved && (d.handle.kind === 'inside' || hitMapPoi(this.drawn.pois, x, y) !== null || this.#hit(x, y) !== null)) this.#click(x, y);
      return;
    }
    const p = this.press;
    this.press = null;
    if (p === null || p.moved > CLICK_MOVE_PX) return;
    const [x, y] = this.#local(e);
    this.#click(x, y);
  }

  /** 計測のギズモ・点のドラッグを離す。どちらかのドラッグだったら真。 */
  #endMeasureDrag(e: PointerEvent): boolean {
    const [x, y] = this.#local(e);
    const g = this.#gizmoDrag;
    if (g !== null) {
      // 動かしていれば離した時に 1 回だけ保存する(§12.21.3)。
      this.#gizmoDrag = null;
      this.host()?.measurePreview(null);
      if (g.moved && g.current !== g.start) this.#measure.update(g.current);
      this.cursor.set('');
      this.#measureCursorUpdate([x, y]);
      return true;
    }
    const md = this.#measureDrag;
    if (md === null) return false;
    this.#measureDrag = null;
    // 動かさずに離したら、地図で置ける間はその位置のクリック(点を置く。パノラマの印なら移る)として扱う(§12.21.2)。
    if (!md.moved && this.#measurePlaceable()) {
      if (this.#hit(x, y) !== null) {
        this.host()?.measureUp(null);
        this.#click(x, y);
        return true;
      }
      const point = this.#measurePointAt(x, y);
      const t = this.#toScreen();
      this.host()?.measureUp(point === null ? null : { point, x, y, time: performance.now(), onFirst: t !== null && onFirstMarker(this.#measure.placing(), (sx, sy) => applyAffine(t, sx, sy), x, y) });
    } else this.host()?.measureUp(null);
    this.cursor.set('');
    if (!this.#measureCursorUpdate([x, y])) this.#setCropCursor(null);
    return true;
  }

  #click(x: number, y: number): void {
    const inPano = this.#pano.kind() === 'pano';
    // 地図で計測の点を置ける間: パノラマの印は今までどおり移り、印の外は計測の点を置く。POI の印は当たりにしない(機能設計 §12.17.2)。
    if (this.#measurePlaceable()) {
      const marker = this.#hit(x, y);
      if (marker !== null) {
        if (inPano) void this.#pano.open(marker);
        else this.#pano.visit(marker);
        return;
      }
      const point = this.#measurePointAt(x, y);
      if (point === null) return;
      const view = this.#view();
      const [w, h] = this.size();
      const toScreen = view === null ? null : siteToScreenAffine(view, w, h, this.map.rotation());
      const first = toScreen !== null && onFirstMarker(this.#measure.placing(), (sx, sy) => applyAffine(toScreen, sx, sy), x, y);
      this.host()?.measureClick(point, x, y, performance.now(), first);
      return;
    }
    // 道具を選んでいない間は、計測のラベルで計測を選ぶ(POI・パノラマの印より先。画面から拾うモードなら取り込み先へ入れる。§12.17.3)。
    const label = this.#measure.tool() === null ? hitMapMeasureLabel(this.#measureLabels, x, y) : null;
    if (label !== null) {
      if (!this.#projects.pickClick('measure', label)) this.#measure.select(label);
      return;
    }
    // POI の印は選ぶだけ(視点は動かさない。§41.4)。画面から拾うモードなら選ばずに取り込み先へ入れる(機能設計 §63.6.1)。
    const poi = hitMapPoi(this.drawn.pois, x, y);
    if (poi !== null) {
      if (!this.#projects.pickClick('poi', String(poi))) this.#poi.select(poi);
      return;
    }
    const hit = this.#hit(x, y);
    if (hit !== null) {
      // 点群の表示では点群のまま撮影位置へ動き、パノラマの表示ではそのパノラマへ移る(機能設計 §20.5.4・§20.3.7)。
      if (inPano) void this.#pano.open(hit);
      else this.#pano.visit(hit);
      return;
    }
    const view = this.#view();
    if (view === null) return;
    const [w, h] = this.size();
    const [sx, sy] = screenToSite(view, x, y, w, h, this.map.rotation());
    if (inPano) {
      const near = nearestPano(this.#floorPanos(), [sx, sy, 0]);
      if (near !== null) void this.#pano.open(near.imageId);
      return;
    }
    const shown = this.map.shownFloor();
    const floor = shown === null ? undefined : this.map.floors()[shown];
    this.host()?.flyTo(sx, sy, floor === undefined ? null : floor.floor + PANO_EYE_HEIGHT_M);
  }

  protected wheel(e: WheelEvent): void {
    const view = this.#view();
    if (view === null) return;
    e.preventDefault();
    const [x, y] = this.#local(e);
    const [w, h] = this.size();
    this.#view.set(zoomMap(view, x, y, e.deltaY, w, h, this.map.rotation()));
  }

  /** 試験の口: サイト座標 → canvas の px(見え方が無ければ null)。 */
  screenOf(x: number, y: number): readonly [number, number] | null {
    const view = this.#view();
    if (view === null) return null;
    const [w, h] = this.size();
    return applyAffine(siteToScreenAffine(view, w, h, this.map.rotation()), x, y);
  }

  ngOnDestroy(): void {
    window.removeEventListener('keydown', this.#onKey, true);
    this.#stopTurn();
    this.#cancelRotate();
    this.#cancelHideDrag();
    this.#cancelCropDrag();
    this.#resize?.disconnect();
    if (this.map.drawnProbe !== null) this.map.drawnProbe = null;
  }
}
