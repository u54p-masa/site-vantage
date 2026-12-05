// 中央パネル(機能設計 §2.5・§8.4.2・§8.4.3・§10.4.3・§10.4.5・§11.3・§12.8・§12.9・§13.11)。3D 表示と、右上の表示の切り替え「通常 / ドールハウス」・「平面図 / 3D」と「全体を表示」、右下の凡例、下端の状態行、計測の線とラベルの層と断面の帯、POI の吹き出しとカーソル。
// 体積の計測では平面図の入力(plan-input.ts)と重ね表示(volume-layer.ts)を配線する。
// 3D モデルの配線(詳細設計 §14.1.3・§14.8.2): Model3dLayer・Model3dController を SiteViewController に載せ、ModelLoadService の組み立てとシーンの口をつなぐ。
// 3D 表示のメニュー・ライブラリからのドロップ(型 application/x-sv-library-item)・処理中の札と読み込みの札・配置ダイアログもここに置く。
import { monoPointColor, pointOpacity } from '../../shared/cloud-display.ts';
import { type PaneDisplayPatch, paneDisplayOf } from '../../shared/pane-display.ts';
import { DisplayPopover } from './display-popover.ts';
import { PanoAdjustPopover } from './pano-adjust-popover.ts';
import { CropPopover } from './crop-popover.ts';
import { PanoAdjustService } from '../services/pano-adjust.service.ts';
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, afterNextRender, computed, effect, inject, signal, untracked, viewChild, viewChildren, type OnDestroy, type Signal } from '@angular/core';
import type { Object3D } from 'three';
import { type CadConvertRecord, cadUsable } from '../../shared/cad-api.ts';
import { CadStatusService } from '../services/cad-status.service.ts';
import type { Point3 } from '../../shared/model3d-api.ts';
import { type AiWorkFilesProbe, type CloudOverlapProbe, type HideVolumeProbe, type MaskPanoProbe, type MaskProbe, type Model3dProbe, type PhysicsProbe, type PickProbe, createRendererProbe, installRendererProbe } from '../../shared/test-probe.ts';
import { WORK_DIR } from '../ai/work-files.ts';
import { AiLabelService, type PanoMarkerState } from '../services/ai-label.service.ts';
import { LabelService } from '../services/label.service.ts';
import { PANO_STATE } from '../view/pano-markers.ts';
import { PlateRecordsService, type PlateMarkerRecord } from '../services/plate-records.service.ts';
import { PlateService } from '../services/plate.service.ts';
import { labelColorHex } from '../ai/label-colors.ts';
import { add as addVec, planeAxes } from '../../shared/plate-frame.ts';
import { flyTarget } from '../view/plate-fly.ts';
import type { PlateMarkerDraw } from '../view/plate-markers.ts';
import { CropService } from '../services/crop.service.ts';
import { HideVolumeService } from '../services/hide-volume.service.ts';
import { MaskService } from '../services/mask.service.ts';
import { MaskPreviewService } from '../services/mask-preview.service.ts';
import { CloudOverlapService, OverlapJudgeLink } from '../services/cloud-overlap.service.ts';
import { ViewPresetService } from '../services/view-preset.service.ts';
import { hideClipPlanes, hideOutlinePoints, hideOutlineSession } from '../view/hide-volume.ts';
import { HideHandleLayer, HideSessionInput } from '../view/hide-volume-handles.ts';
import { PanoMaskInput } from '../view/pano-mask-input.ts';
import { latLonToScreen } from '../view/pano-mask-project.ts';
import { hideBoxCenter, hideModelOrigin, saveBlock as hideSaveBlock, pointDisplayBlock, shortcutBlock as hideShortcutBlock } from '../view/hide-volume-session.ts';
import { HideVolumeLayer } from '../view/hide-volume-layer.ts';
import { TransformGizmo, gizmoProbeHandles } from '../view/model3d/gizmo.ts';
import type { OrientButton } from '../view/cloud-preset.ts';
import type { CloudProjection } from '../../shared/cloud-display.ts';
import { ViewOpsGlyph, parseViewOp, viewOpsPairs, type ViewOpsContent } from './view-ops-menu.ts';
import { ViewOpsFloating, viewOpsDefaultPos } from './view-ops-floating.ts';
import { AppLogo } from './app-logo.ts';
import type { ViewLock } from '../view/view-lock.ts';
import { DollhouseService } from '../services/dollhouse.service.ts';
import { VolumeService } from '../services/volume.service.ts';
import { PlanInput } from '../view/plan-input.ts';
import { planToScreen } from '../view/plan-camera.ts';
import { edgeMidpoints } from '../view/polygon-editor.ts';
import { VolumeLayer, type MarkerState } from '../view/volume-layer.ts';
import { heightRanges, legend, overlayFor, polygonPositions } from '../view/volume-overlay.ts';
import { formatNumber } from './volume-panel.ts';
import { MeasureService } from '../services/measure.service.ts';
import { createLabelFormatter, measureFormatOf } from '../view/measure-format.ts';
import { measureValues } from '../view/measure-math.ts';
import { MeasureGizmoInput } from '../view/measure-gizmo.ts';
import { MeasureOverlay } from '../view/measure-overlay.ts';
import { shortcutKind } from '../view/measure-tool.ts';
import { focusKind } from '../view/cloud-gesture.ts';
import { MeasureSectionBand } from './measure-section-band.ts';
import { I18nService } from '../services/i18n.service.ts';
import { InstanceService } from '../services/instance.service.ts';
import { LibraryCatalogService } from '../services/library-catalog.service.ts';
import { FILE_NAME_ATTRIBUTE, ModelLoadService, type ModelBuilder, type ModelLayerPort } from '../services/model-load.service.ts';
import { Model3dBusyService } from '../services/model3d-busy.service.ts';
import { Model3dSceneService, attributeOf, transformOf } from '../services/model3d-scene.service.ts';
import { Model3dStorageService } from '../services/model3d-storage.service.ts';
import { APP_TARGET_PREFIX, NoticeService } from '../services/notice.service.ts';
import { PoiService } from '../services/poi.service.ts';
import { ProjectService } from '../services/project.service.ts';
import { PoiFilterService } from '../services/poi-filter.service.ts';
import { PoiToolsService } from '../services/poi-tools.service.ts';
import { SettingsService } from '../services/settings.service.ts';
import { SiteService } from '../services/site.service.ts';
import { ThemeService } from '../services/theme.service.ts';
import { UnsavedGuardService } from '../services/unsaved-guard.service.ts';
import { acceptedModelFileTypes, fileNameExtension } from '../view/model3d/file-types.ts';
import { resolveLoadCorrections } from '../view/model3d/load-corrections.ts';
import { ModelLoader, discardModelObject, loadTiledModel } from '../view/model3d/model-loader.ts';
import { Model3dController } from '../view/model3d/model3d-controller.ts';
import { Model3dLayer, isSceneLight } from '../view/model3d/model3d-layer.ts';
import { judgeOcctResultJson, OCCT_SOURCE_VERSION_FIELD, buildOcctGroup, serializeOcctResult } from '../view/model3d/occt-result-json.ts';
import type { OcctReadResult } from '../view/model3d/occt.worker.ts';
import { type PickHit, pickNearest } from '../view/pick.ts';
import { fitPlaneAt } from '../view/model3d/plane-fit.ts';
import type { DropHint } from '../physics/surface-normal.ts';
import { ModelPhysicsService } from '../services/model-physics.service.ts';
import { ModelCollisionService } from '../services/model-collision.service.ts';
import { clampPointSize } from '../view/point-size.ts';
import { SiteViewController, type PoiPointerEvent } from '../view/site-view-controller.ts';
import { ViewEngine } from '../view/view-engine.ts';
import { BusyCard } from './model3d/busy-card.ts';
import { LIBRARY_ITEM_DRAG_TYPE } from './model3d/library-panel.ts';
import { LoadBadge } from './model3d/load-badge.ts';
import { CadConvertBadge } from './model3d/cad-convert-badge.ts';
import { Model3dUiState } from './model3d/model3d-ops-panel.ts';
import { PlaceDialog, type PlaceDialogRequest, rejectPickedModelFile } from './model3d/place-dialog.ts';
import { ViewMenu, type ViewMenuItem } from './model3d/view-menu.ts';
import { maskMenuShown, maskOutlineState, maskRowSummary } from './mask-ui.ts';
// 3D 表示で描く多角形・矩形の立体(詳細設計 §69.9)。
import { DrawPanel } from './model3d/draw-panel.ts';
import { Model3dDrawService } from '../services/model3d-draw.service.ts';
import { DrawController } from '../view/model3d/draw-controller.ts';
import { DrawLayer } from '../view/model3d/draw-layer.ts';
import { StatusLine } from './status-line.ts';
import { trackSplitDrag } from './splitter.ts';
import { NgTemplateOutlet } from '@angular/common';
import type { CenterLayout, PaneCrop, PaneSetting, PaneView3dSetting, RowLayout } from '../../shared/bridge-api.ts';
import { closable, closePane, mapShown, paneAt, ratioFromPx, resetRatio, setPaneCrop, setPaneView, setRatio, splitPx, visibleSlots, type PaneSlot } from '../../shared/center-layout.ts';
import { CropLayer } from '../view/crop-layer.ts';
import { Pane3d, PANE_OUTLINE_COLOR, type Pane3dHost } from './pane-3d.ts';
import { PaneMenu } from './pane-menu.ts';
import { MeshCompare } from './mesh/mesh-compare.ts';
import { MeshService } from '../services/mesh.service.ts';
import { MeshController } from '../view/mesh/mesh-controller.ts';
import { BimService } from '../services/bim.service.ts';
import { BimController } from '../view/bim/bim-controller.ts';
import { BimLegend } from './bim/bim-legend.ts';
import { MeshTiledService } from '../services/mesh-tiled.service.ts';
import { BridgeService } from '../services/bridge.service.ts';
import { TiledLayer } from '../view/mesh-tiled/tiled-layer.ts';
import { workerParser } from '../view/mesh-tiled/tile-loader.ts';
import { PanoViewService } from '../services/pano-view.service.ts';
import { jumpToPoi } from '../services/poi-jump.ts';
import { isUnregistered } from '../../shared/poi-api.ts';
import { sightLine } from '../view/poi-sight.ts';
import { FloorMapService } from '../services/floor-map.service.ts';
import { PanoViewController } from '../view/pano-view-controller.ts';
import { overlayPaints } from '../view/pano-overlay-pixels.ts';
import { FloorMap, type FloorMapHost } from './floor-map.ts';

/** scripts/build.ts --test-hooks のときだけ真(angular.json の define。詳細設計 §3.4)。 */
declare const __SV_TEST_HOOKS__: boolean;

/** 画面の部品が出す 3D モデルの知らせの対象。 */
const NOTICE_VIEW = 'app:model3d-view';

/** 試験の口 frameTimes が持つフレームの数。 */
const FRAME_TIMES_MAX = 10_000;

const PANO_STATE_OF: Readonly<Record<PanoMarkerState, (typeof PANO_STATE)[keyof typeof PANO_STATE]>> = {
  normal: PANO_STATE.normal,
  selected: PANO_STATE.selected,
  current: PANO_STATE.current,
  done: PANO_STATE.done,
};

/** プレートの記録の印の描き方(詳細設計 §16.11.4)。面の軸は法線から決める(床はパノラマの位置が分からないので +x を面へ写す)。確度が高・中は塗り。 */
export function plateMarkerDraw(r: PlateMarkerRecord): PlateMarkerDraw {
  const { e1, e2 } = planeAxes(r.n, r.center, addVec(r.center, r.n));
  const v = r.direction.vector;
  const arrow = v !== null && (r.direction.class === 'one' || r.direction.class === 'both') ? { vector: v, both: r.direction.class === 'both' } : null;
  return { id: r.id, center: r.center, e1, e2, w: r.width, h: r.height, color: labelColorHex(r.color), fill: r.confidence === 'high' || r.confidence === 'mid', arrow };
}

/** OPFS の ai-work/ の下のファイルの数と合計の大きさ(試験の口 aiWorkFiles。詳細設計 §15.11)。無ければ 0、読めなければ null。 */
async function countWorkFiles(): Promise<AiWorkFilesProbe | null> {
  interface Entry {
    readonly kind: 'file' | 'directory';
    getFile?(): Promise<{ readonly size: number }>;
    values?(): AsyncIterable<Entry>;
  }
  const walk = async (dir: Entry, out: { files: number; bytes: number }): Promise<void> => {
    for await (const entry of dir.values!()) {
      if (entry.kind === 'directory') await walk(entry, out);
      else {
        out.files++;
        out.bytes += (await entry.getFile!()).size;
      }
    }
  };
  try {
    const root = (await navigator.storage.getDirectory()) as unknown as { getDirectoryHandle(name: string): Promise<Entry> };
    let dir: Entry;
    try {
      dir = await root.getDirectoryHandle(WORK_DIR);
    } catch {
      return { files: 0, bytes: 0 };
    }
    const out = { files: 0, bytes: 0 };
    await walk(dir, out);
    return out;
  } catch {
    return null;
  }
}

/** ModelLoadService の組み立ての口(ModelLoader と変換結果の JSON。詳細設計 §14.5)。 */
export class Model3dBuilder implements ModelBuilder<Object3D> {
  readonly #loader: Pick<ModelLoader, 'load'>;
  /** 直前の読み込みの時間(試験の口)。 */
  lastLoadMs: number | null = null;

  constructor(loader: Pick<ModelLoader, 'load'>) {
    this.#loader = loader;
  }

  async build(fileName: string, bytes: Uint8Array, signal: AbortSignal, label?: string): Promise<{ readonly root: Object3D; readonly occtResult: unknown; readonly convert: CadConvertRecord | null }> {
    const started = performance.now();
    // 表示の読み込みは読み込んだバイト列をそのまま渡す(詳細設計 §14.5.1)。
    const buffer = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? (bytes.buffer as ArrayBuffer) : bytes.slice().buffer;
    const result = await this.#loader.load(fileNameExtension(fileName), buffer, signal, { transfer: true, ...(label === undefined ? {} : { label }) });
    this.lastLoadMs = performance.now() - started;
    return result;
  }

  parseConverted(bytes: Uint8Array): { readonly sourceVersion: string; build(): Object3D } | null {
    const judged = judgeOcctResultJson(bytes);
    if (judged.kind !== 'usable') return null;
    const version = judged.result[OCCT_SOURCE_VERSION_FIELD];
    if (typeof version !== 'string') return null;
    // 形式は名前にだけ使われる(変換結果からは元の形式を引けないので STEP の名前にする)。
    return { sourceVersion: version, build: () => buildOcctGroup(judged.result, 'step') };
  }

  serializeConverted(occtResult: unknown, sourceVersion: string): Uint8Array {
    return new TextEncoder().encode(serializeOcctResult(occtResult as OcctReadResult, sourceVersion));
  }

  /** タイル化したモデル(詳細設計 §19.3.4)。置いた配置は粗さの段 1 を全タイル分描く(段の入れ替えはしない)。 */
  buildTiled(manifest: Uint8Array, readFile: (name: string, signal: AbortSignal) => Promise<Uint8Array>, signal: AbortSignal): Promise<Object3D> {
    return loadTiledModel(manifest, readFile, signal, 1);
  }
}

/** ModelLoadService のシーンの口。3D 表示ができるまでは層が無く、来た中身は捨てる。 */
export class Model3dLayerAdapter implements ModelLayerPort<Object3D> {
  readonly #scene: Pick<Model3dSceneService, 'row' | 'requestRender'>;
  #layer: Model3dLayer | null = null;

  constructor(scene: Pick<Model3dSceneService, 'row' | 'requestRender'>) {
    this.#scene = scene;
  }

  get layer(): Model3dLayer | null {
    return this.#layer;
  }

  attach(layer: Model3dLayer | null): void {
    this.#layer = layer;
  }

  /** 記録の補正と変形で層へ足す(表示は行の値)。 */
  add(id: string, root: Object3D): void {
    const layer = this.#layer;
    const row = this.#scene.row(id);
    if (layer === null || row === null) {
      discardModelObject(root);
      return;
    }
    const attrs = Object.fromEntries(row.working.attributes.map((a) => [a.name, a.value]));
    const t = transformOf(row.working);
    layer.add(id, root, resolveLoadCorrections(attrs, attributeOf(row.working, FILE_NAME_ATTRIBUTE) ?? ''), {
      position: [t.position.x, t.position.y, t.position.z],
      quaternion: [t.quaternion.x, t.quaternion.y, t.quaternion.z, t.quaternion.w],
      scale: [t.scale.x, t.scale.y, t.scale.z],
    }, { visible: row.visible });
    this.#scene.requestRender();
  }

  remove(id: string): void {
    this.#layer?.remove(id);
  }
}

interface MenuState {
  readonly x: number;
  readonly y: number;
  readonly hit: PickHit | null;
  /** 3D モデルの項目を出す。 */
  readonly place: boolean;
  /** スペースクリアの項目の当たり(点群の源だけ。無ければ null。詳細設計 §62.22)。「マスクを追加」も同じ当たりを使う(詳細設計 §73.6.2)。 */
  readonly clear: PickHit | null;
}

/** マスクの輪郭の層の群の名前(詳細設計 §73.6.1。スペースクリアの層は HIDE_OUTLINE_GROUP_NAME・HIDE_FILL_GROUP_NAME)。 */
export const MASK_OUTLINE_GROUP_NAME = 'sv-mask-outline';
export const MASK_FILL_GROUP_NAME = 'sv-mask-fill';
/** マスクの輪郭の色(スペースクリアの水色・マゼンタ・黄と見分けがつく橙。§73.6.1)。 */
export const MASK_OUTLINE_COLOR = 0xff8c1a;

@Component({
  selector: 'sv-viewport',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [StatusLine, MeasureSectionBand, ViewMenu, PlaceDialog, BusyCard, LoadBadge, CadConvertBadge, MeshCompare, BimLegend, FloorMap, ViewOpsGlyph, ViewOpsFloating, AppLogo, PaneMenu, Pane3d, DisplayPopover, PanoAdjustPopover, CropPopover, NgTemplateOutlet, DrawPanel],
  host: { 'data-testid': 'center-panel', '(dragover)': 'dragOver($event)', '(drop)': 'drop($event)', '(window:keydown)': 'measureShortcut($event)' },
  template: `
    <!-- 中央パネルの分割レイアウト(詳細設計 §58.5)。プライマリビュー(上の段の左)は @if で包まず、WebGL の canvas を作り直さない。 -->
    <div class="row top" [class.fill]="!bottomShown()" [style.height.px]="bottomShown() ? topPx() : null">
    <div class="pane primary" data-testid="layout-pane-top-left" data-slot="top-left" data-kind="view3d" [class.fill]="!layout().top.split" [style.width.px]="layout().top.split ? topLeftPx() : null">
    <div class="stage">
      <canvas #canvas data-testid="view-canvas" (contextmenu)="$event.preventDefault()"></canvas>
      <canvas #markCanvas class="mark-layer" data-testid="mark-canvas"></canvas>
      <div #layer class="measure-layer" data-testid="measure-layer"></div>
      <canvas #magnifier class="pano-magnifier" data-testid="pano-magnifier"></canvas>
      @if (meshRect(); as r) {
        <div class="mesh-rect" [style.left.px]="r.x" [style.top.px]="r.y" [style.width.px]="r.w" [style.height.px]="r.h"></div>
      }
      <sv-bim-legend />
      @if (mesh.comparing() !== null) {
        @if (meshController(); as mc) {
          <sv-mesh-compare [controller]="mc" />
        }
      }
      @if (locateMarker(); as m) {
        <div class="locate-marker" data-testid="poi-locate-marker" [style.left.px]="m.x" [style.top.px]="m.y"></div>
      }
      <!-- POI の名札(IVION Web と同じく、ホバー中と選択中の印の右に題名だけを出す。詳細設計 §33.8)。 -->
      @for (l of poiLabels(); track l.id) {
        <div class="poi-label" data-testid="poi-label" [attr.data-poi-id]="l.id" [attr.data-state]="l.state" [style.left.px]="l.x + 16" [style.top.px]="l.y">{{ l.title }}</div>
      }
      @if (site.selectedSite() !== null) {
        <div #tools class="tools" data-testid="view-tools">
          <!-- 点群 / パノラマの切り替えとロケーションマーカーは上部の左端、残りは右寄せ(機能設計 §20.2。2026-11-06)。 -->
          <div class="lead">
            <!-- パノラマ / 点群の切り替え(アイコン。パノラマが先。2026-11-07 ユーザー指示)と、それぞれの右隣の設定の副ボタン(▾)。点群の ▾ は表示設定のパネル(§47.2)、パノラマの ▾ は画質調整のパネル(§68.2)を開く(2026-11-07 ユーザー指示。帯の「⋯」は点群の ▾ に置き換えた)。その右にロケーションマーカーの組(機能設計 §20.2。オービット・平行投影は右寄せの「視点の操作」§58.15 へ、クロップは右寄せの独立したボタン §9.14.1 へ、ドールハウスは表示設定のパネルへ移した)。 -->
            <div class="modes kind" role="group" [attr.aria-label]="i18n.t('panoView.kindLabel')">
              <div class="split">
              <button type="button" class="btn icon-toggle" data-testid="view-kind-pano" [class.on]="panoView.kind() === 'pano'" [attr.aria-pressed]="panoView.kind() === 'pano'" [disabled]="panoView.kind() !== 'pano' && !panoView.canEnter()" [title]="panoTitle()" [attr.aria-label]="i18n.t('panoView.pano')" (click)="panoView.toggle('pano')"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M1.6 3.8c4.3 1.7 8.5 1.7 12.8 0v8.4c-4.3-1.7-8.5-1.7-12.8 0z" /><path d="M4 10.2l2.4-2.6 1.7 1.6 1.5-1.2 2.4 2.1" /></svg></button>
                <!-- パノラマの画質調整(機能設計 §68.2)。主ボタンが ON(パノラマの表示)のときだけ押せ、色も主ボタンと同じ(2026-11-07 ユーザー指示)。 -->
                <button type="button" class="btn caret" data-testid="view-kind-pano-settings" data-pano-adjust-toggle aria-haspopup="dialog" [class.on]="panoView.kind() === 'pano'" [class.open]="panoAdjustOpen() && panoView.kind() === 'pano'" [attr.aria-expanded]="panoAdjustOpen() && panoView.kind() === 'pano'" [disabled]="panoView.kind() !== 'pano'" [title]="i18n.t('panoAdjust.panelTitle')" [attr.aria-label]="i18n.t('panoAdjust.panelTitle')" (click)="panoAdjustOpen.set(!panoAdjustOpen())"><svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2.5 4l2.5 2.5 2.5-2.5" /></svg></button>
                @if (panoAdjustOpen() && panoView.kind() === 'pano') {
                  <sv-pano-adjust-popover (closed)="panoAdjustOpen.set(false)" />
                }
              </div>
              <div class="split">
              <button type="button" class="btn icon-toggle" data-testid="view-kind-cloud" [class.on]="panoView.kind() === 'cloud'" [attr.aria-pressed]="panoView.kind() === 'cloud'" [title]="i18n.t('panoView.cloud')" [attr.aria-label]="i18n.t('panoView.cloud')" (click)="panoView.toggle('cloud')"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 4.5h.01M8.5 3h.01M12.5 5.5h.01M5.5 8.5h.01M10 8h.01M13 11.5h.01M4 12.5h.01M8 13h.01" stroke-width="2.2" /></svg></button>
                <!-- 表示設定(ペインごと。機能設計 §47.2)。押すと組の下にフローティングのパネルを開く。点群の表示の間だけ押せる。 -->
                <button type="button" class="btn caret" data-testid="view-kind-cloud-settings" data-display-toggle aria-haspopup="dialog" [class.on]="panoView.kind() === 'cloud'" [class.open]="displayOpen() && panoView.kind() === 'cloud'" [attr.aria-expanded]="displayOpen() && panoView.kind() === 'cloud'" [disabled]="panoView.kind() !== 'cloud'" [title]="i18n.t('view.displayMenu')" [attr.aria-label]="i18n.t('view.displayMenu')" (click)="displayOpen.set(!displayOpen())"><svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2.5 4l2.5 2.5 2.5-2.5" /></svg></button>
                @if (displayOpen() && panoView.kind() === 'cloud') {
                  <sv-display-popover [display]="primaryDisplay()" [dollhouse]="dollhouseRow()" (displayChange)="patchDisplay($event)" (dollhouseChange)="dollhouse.setMode($event ? 'dollhouse' : 'normal')" [overlap]="overlap.row()" (overlapChange)="overlap.setEnabled($event)" (closed)="displayOpen.set(false)" />
                }
              </div>
            </div>
            <div class="modes cloud-tools" data-testid="view-cloud-tools" role="group" [attr.aria-label]="i18n.t('view.cloudToolsLabel')">
            @if (panoView.panos().length > 0) {
              <button type="button" class="btn icon-toggle" data-testid="pano-markers-toggle" [class.on]="panoView.showMarkers()" [attr.aria-pressed]="panoView.showMarkers()" [title]="i18n.t(panoView.showMarkers() ? 'panoView.markersOnTitle' : 'panoView.markersOffTitle')" [attr.aria-label]="i18n.t('panoView.markers')" (click)="panoView.showMarkers.set(!panoView.showMarkers())">
                <!-- ロケーションマーカー(斜めから見た床の円盤の上にカメラ)。切っている間は斜線を重ねる(機能設計 §20.1)。 -->
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <ellipse cx="8" cy="12" rx="6.3" ry="2.3" />
                  <path d="M6.6 4.2h2.8l.6 1h1.5a.8.8 0 0 1 .8.8v3.4a.8.8 0 0 1-.8.8H4.5a.8.8 0 0 1-.8-.8V6a.8.8 0 0 1 .8-.8H6z" />
                  <circle cx="8" cy="7.6" r="1.3" />
                  @if (!panoView.showMarkers()) {
                    <path class="slash" d="M2.5 2.5l11 11" />
                  }
                </svg>
              </button>
              <!-- 遮蔽されたロケーションマーカーを非表示(機能設計 §20.5.12。2026-11-07 ユーザー指示で表示設定のパネルから帯のアイコンボタンにした)。壁の後ろに隠れた印。 -->
              <button type="button" class="btn icon-toggle" data-testid="pano-markers-occlusion" [class.on]="primaryDisplay().markerOcclusion" [attr.aria-pressed]="primaryDisplay().markerOcclusion" [disabled]="!panoView.showMarkers()" [title]="i18n.t('settings.markerOcclusionTitle')" [attr.aria-label]="i18n.t('settings.markerOcclusion')" (click)="patchDisplay({ markerOcclusion: !primaryDisplay().markerOcclusion })">
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M1.5 2.5h5.5v11H1.5z" />
                  <path d="M7 12.2c.6 1.2 2.7 2.1 5.3 2.1 1 0 1.9-.1 2.7-.4" />
                  <path d="M9.4 5.2h.6l.6 1h1.5a.8.8 0 0 1 .8.8v3.4a.8.8 0 0 1-.8.8H9.4" />
                </svg>
              </button>
            }
            </div>
          </div>
          <!-- クロップの入切と設定の副ボタン(▾)の塊(機能設計 §9.14.1。2026-11-07 ユーザー指示で視点の操作のパネルから独立させた)。点群の塊と同じ作法で、副ボタンは主ボタンが ON のときだけ押せ、色も主ボタンと同じ。点群の表示の間で平面図でないときだけ出す。 -->
          @if (cropShown()) {
            <div class="split crop" role="group" [attr.aria-label]="i18n.t('settings.crop')">
              <button type="button" class="btn icon-toggle" data-testid="view-crop" [class.on]="crop.active()" [attr.aria-pressed]="crop.active()" [disabled]="!crop.canToggle()" [title]="i18n.t('settings.cropTitle')" [attr.aria-label]="i18n.t('settings.crop')" (click)="crop.setEnabled(!crop.active())"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 1.5v10h10" /><path d="M1.5 4.5h10v10" /></svg></button>
              <button type="button" class="btn caret" data-testid="view-crop-settings" data-crop-toggle aria-haspopup="dialog" [class.on]="crop.active()" [class.open]="cropOpen() && crop.active()" [attr.aria-expanded]="cropOpen() && crop.active()" [disabled]="!crop.active()" [title]="i18n.t('cropMode.panelTitle')" [attr.aria-label]="i18n.t('cropMode.panelTitle')" (click)="cropOpen.set(!cropOpen())"><svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2.5 4l2.5 2.5 2.5-2.5" /></svg></button>
              @if (cropOpen() && crop.active()) {
                <sv-crop-popover (closed)="cropOpen.set(false)" />
              }
            </div>
          }
          <!-- 視点の操作(機能設計 §58.15): オービット・平行投影、向き(§45.3)、ビューの固定(§60.3)をまとめたパネルのフローティングの ON / OFF。押した見た目は ON / OFF だけを写し、絵柄は固定の間はその固定のアイコン。パノラマの表示の間も出す(詳細設計 §58.17.3)。 -->
          <button type="button" class="btn icon-btn view-ops-btn" data-testid="view-ops" [class.on]="viewOpsOpen()" [attr.aria-pressed]="viewOpsOpen()" [title]="i18n.t('view.ops.menu')" [attr.aria-label]="i18n.t('view.ops.menu')" (click)="toggleViewOps()"><sv-view-ops-glyph [lock]="viewLock()" /></button>
          @if (volume.measuring()) {
            <div class="seg" role="group">
              <button type="button" class="btn" data-testid="view-plan" [class.btn-primary]="volume.plan()" [attr.aria-pressed]="volume.plan()" (click)="volume.setPlan(true)">{{ i18n.t('volume.plan') }}</button>
              <button type="button" class="btn" data-testid="view-3d" [class.btn-primary]="!volume.plan()" [attr.aria-pressed]="!volume.plan()" (click)="volume.setPlan(false)">{{ i18n.t('volume.view3d') }}</button>
            </div>
          }
          <!-- 全体を表示(機能設計 §2.5)。押すだけのアイコンのボタン(入切でないので aria-pressed を付けない)。点群の表示の間だけ出す(2026-11-06)。 -->
          @if (panoView.kind() === 'cloud') {
            <button type="button" class="btn icon-btn" data-testid="view-fit" [title]="i18n.t('view.fit')" [attr.aria-label]="i18n.t('view.fit')" (click)="panoView.back(); controller()?.fitSite()">
              <!-- 四隅の角で囲んだ枠(全体を画面に収める)。 -->
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M2 5.5V2h3.5M10.5 2H14v3.5M14 10.5V14h-3.5M5.5 14H2v-3.5" />
                <path d="M6 6h4v4H6z" />
              </svg>
            </button>
          }
        </div>
        @if (panoView.current(); as p) {
          <div class="mode-label pano-label" data-testid="pano-label" [attr.data-stage]="panoView.stage()">{{ i18n.t('panoView.label', { dataset: datasetLabel(p.datasetId), id: p.imageId }) }}・{{ i18n.t(panoView.stage() === 'fine' ? 'panoView.stageFine' : 'panoView.stageCoarse') }}</div>
        }
        @if (volume.measuring()) {
          <div class="mode-label" data-testid="view-mode">{{ i18n.t(volume.plan() ? 'volume.planLabel' : 'volume.view3dLabel') }}</div>
        }
        @if (legendView(); as l) {
          <div class="legend" data-testid="volume-legend">
            <div class="legend-title">{{ i18n.t('volume.legend') }}</div>
            <div class="legend-body">
              <div class="legend-bar" [style.background]="l.gradient"></div>
              <div class="legend-ticks"><span>+{{ l.top }} m</span><span>0</span><span>{{ l.bottom }} m</span></div>
            </div>
          </div>
        }
        @if (volume.menu(); as m) {
          <div class="vertex-menu" [style.left.px]="m.x" [style.top.px]="m.y">
            <button type="button" class="btn btn-sm" data-testid="volume-vertex-delete" [attr.aria-disabled]="volume.editor().vertices.length <= 3" (click)="volume.editor().vertices.length > 3 && volume.removeVertex(m.index); volume.closeMenu()">{{ i18n.t('volume.deleteVertex') }}</button>
          </div>
        }
        <sv-status-line />
      } @else {
        <div class="guide splash">
          <sv-logo class="splash-logo" />
          <div data-testid="view-guide">{{ i18n.t('view.guide') }}</div>
        </div>
      }
      @if (fatal()) {
        <div class="guide fatal" data-testid="view-fatal">{{ i18n.t('view.noWebgl') }}</div>
      }
      <sv-pane-menu slot="top-left" [layout]="layout()" (changed)="saveLayout($event)" />
      <div class="cards">
        @if (projects.picking()) {
          <!-- 画面から拾うモードの案内(機能設計 §63.6.1)。 -->
          <div class="pick-banner" data-testid="project-pick-banner" role="status">
            <span class="pick-text">{{ i18n.t('project.pickBanner', { path: projects.intakePath() ?? '' }) }}</span>
            <button type="button" class="btn btn-sm" data-testid="project-pick-end" (click)="projects.setPicking(false)">{{ i18n.t('project.pickEnd') }}</button>
          </div>
        }
        <sv-busy-card />
        <sv-load-badge />
        <sv-cad-convert-badge />
      </div>
      @if (menu(); as m) {
        <sv-view-menu [x]="m.x" [y]="m.y" [hit]="m.hit !== null" [place]="m.place" [draw]="panoView.kind() === 'cloud'" [clearSpace]="m.clear !== null" [addMask]="maskMenuShown(m.clear, mask.canEdit())" [savePreset]="true" (chosen)="menuChosen($event)" (closed)="closeMenu()" />
      }
      <sv-model3d-draw-panel />
    </div>
    @if (measure.sectionRequest().measurement !== null) {
      <sv-measure-section-band />
    }
    </div>
    @if (layout().top.split) {
      <div class="vsplit" data-testid="layout-splitter-top" [title]="i18n.t('layout.splitter')" (pointerdown)="startSplit($event, 'top')" (dblclick)="resetSplit('top')"></div>
      <ng-container [ngTemplateOutlet]="paneTpl" [ngTemplateOutletContext]="{ $implicit: 'top-right' }" />
    }
    </div>
    @if (bottomShown()) {
      <div class="hsplit" data-testid="layout-splitter-center" [title]="i18n.t('layout.splitter')" (pointerdown)="startSplit($event, 'center')" (dblclick)="resetSplit('center')"></div>
      <div class="row bottom">
        <ng-container [ngTemplateOutlet]="paneTpl" [ngTemplateOutletContext]="{ $implicit: 'bottom-left' }" />
        @if (layout().bottom.split) {
          <div class="vsplit" data-testid="layout-splitter-bottom" [title]="i18n.t('layout.splitter')" (pointerdown)="startSplit($event, 'bottom')" (dblclick)="resetSplit('bottom')"></div>
          <ng-container [ngTemplateOutlet]="paneTpl" [ngTemplateOutletContext]="{ $implicit: 'bottom-right' }" />
        }
      </div>
    }
    <!-- プライマリの「視点の操作」のフローティング(ペインの並びの後に 1 つ。詳細設計 §58.17.3)。ON で、サイトを開いている間だけ出す。 -->
    @if (viewOpsShown()) {
      <sv-view-ops-floating [ops]="viewOps()" [defaultPos]="viewOpsDefault()" (chosen)="viewOp($event)" />
    }
    <ng-template #paneTpl let-slot>
      @let p = paneOf(slot);
      <div class="pane" [attr.data-testid]="'layout-pane-' + slot" [attr.data-slot]="slot" [attr.data-kind]="p.kind" [class.fill]="isRight(slot) || !rowOf(slot).split" [style.width.px]="!isRight(slot) && rowOf(slot).split ? leftPx(slot) : null">
        @if (site.selectedSite() === null) {
          <div class="pane-guide" data-testid="layout-pane-guide">{{ i18n.t('layout.noSite') }}</div>
          <sv-pane-menu [slot]="slot" [layout]="layout()" (changed)="saveLayout($event)" />
        } @else if (p.kind === 'map') {
          <sv-floor-map class="in-pane" [host]="floorHost" />
          <sv-pane-menu [slot]="slot" [layout]="layout()" (changed)="saveLayout($event)" />
          <!-- 閉じるボタン(分割の解除。機能設計 §58.4)。2D マップは上に重ねる帯の右端(3D と同じ位置・見た目)。 -->
          @if (isClosable(slot)) {
          <button type="button" class="btn icon-btn pane-close" [attr.data-testid]="'pane-close-' + slot" [title]="i18n.t('layout.closePane')" [attr.aria-label]="i18n.t('layout.closePane')" (click)="closePane(slot)">
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
          </button>
          }
        } @else {
          <sv-pane-3d [slot]="slot" [setting]="p" [closable]="isClosable(slot)" [host]="pane3dHost" (viewChange)="savePaneView(slot, $event)" (cropChange)="savePaneCrop(slot, $event)" (close)="closePane(slot)" />
          <sv-pane-menu [slot]="slot" [layout]="layout()" (changed)="saveLayout($event)" />
        }
      </div>
    </ng-template>
    <input #file type="file" hidden data-testid="view-model-file" [accept]="accept" (change)="filePicked($event)" />
    @if (placeRequest(); as r) {
      <sv-place-dialog [request]="r" (closed)="placeRequest.set(null)" />
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; overflow: hidden; background: var(--app-bg); }
    .row { display: flex; flex: none; min-height: 0; min-width: 0; overflow: hidden; }
    .row.fill, .row.bottom { flex: 1; }
    .pane { position: relative; display: flex; flex-direction: column; flex: none; min-width: 0; min-height: 0; overflow: hidden; background: var(--app-bg); }
    .pane.fill { flex: 1; }
    .pane > sv-floor-map, .pane > sv-pane-3d { flex: 1; min-height: 0; }
    /* 帯(.tools)の外にあるので、帯のボタンと同じ寸法(高さ 30 px・幅 32 px)をここで与える(2026-11-07 ユーザー指示「サイズ感そろえて」)。 */
    .pane-close { position: absolute; top: 8px; right: 8px; z-index: 2; display: inline-flex; align-items: center; justify-content: center; box-sizing: border-box; height: 30px; min-width: 32px; padding: 0 6px; }
    .pane-close svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.4; stroke-linecap: round; }
    .pane-guide { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; padding: 24px; font-size: 13px; color: var(--muted); text-align: center; }
    .hsplit { flex: none; height: 5px; cursor: row-resize; touch-action: none; background: var(--border); }
    .vsplit { flex: none; width: 5px; cursor: col-resize; touch-action: none; background: var(--border); }
    .hsplit:hover, .vsplit:hover { background: var(--accent); }
    .stage { position: relative; flex: 1; min-height: 0; overflow: hidden; }
    canvas { display: block; width: 100%; height: 100%; touch-action: none; }
    /* 上部の左右 8 px の間に広げ、.lead を左端に、残りを右寄せにする。隙間のクリックは 3D 表示へ通す(機能設計 §20.2)。 */
    .tools { position: absolute; top: 8px; left: 48px; right: 8px; display: flex; justify-content: flex-end; gap: 8px; pointer-events: none; }
    .tools > * { pointer-events: auto; }
    .lead { display: flex; gap: 8px; margin-right: auto; pointer-events: none; }
    .lead > * { pointer-events: auto; }
    .modes { display: flex; }
    .cloud-tools { position: relative; }
    .modes .btn:first-child { border-top-right-radius: 0; border-bottom-right-radius: 0; }
    .modes .btn:last-child { margin-left: -1px; border-top-left-radius: 0; border-bottom-left-radius: 0; }
    .modes .btn.on { color: var(--on-emphasis); background: var(--accent); border-color: var(--accent); }
    /* 点群 / パノラマの主ボタンと設定の副ボタン(▾)の組(機能設計 §68.2)。主ボタンと隙間なく 1 つの塊にし、組と組の間を 4px あける。 */
    /* パノラマと点群の 2 つの塊を 1 つのグループボタンにつなぐ(隙間なし・枠を 1 px 重ね・外側の角だけ丸める。2026-11-07 ユーザー指示)。 */
    .kind { gap: 0; }
    .kind .split + .split { margin-left: -1px; }
    .kind .split:first-child .caret { border-top-right-radius: 0; border-bottom-right-radius: 0; }
    .kind .split:last-child .icon-toggle { border-top-left-radius: 0; border-bottom-left-radius: 0; }
    .split { position: relative; display: flex; }
    .split .caret { margin-left: -1px; border-top-left-radius: 0; border-bottom-left-radius: 0; }
    .crop .icon-toggle { border-top-right-radius: 0; border-bottom-right-radius: 0; }
    .cloud-tools .btn:not(:first-child) { margin-left: -1px; }
    .cloud-tools .btn:not(:first-child):not(:last-child) { border-radius: 0; }
    .icon-toggle, .icon-btn { display: inline-flex; align-items: center; justify-content: center; padding: 0 6px; }
    /* 帯のボタンはペインのメニュー(.menu-btn)と同じ 32 × 30 px。文字のボタンが無くなって組の高さが絵柄の 18 px に縮まないよう固定する(2026-11-07)。 */
    .tools .btn { box-sizing: border-box; height: 30px; min-width: 32px; }
    /* 副ボタンは主ボタンの半分ほどの幅・同じ高さ。開いている間だけ押した見た目にする(主ボタンの .on とは別)。 */
    .tools .caret { display: inline-flex; align-items: center; justify-content: center; min-width: 16px; width: 16px; padding: 0; }
    .caret svg { width: 10px; height: 10px; fill: none; stroke: currentColor; stroke-width: 1.4; stroke-linecap: round; stroke-linejoin: round; }
    /* 副ボタンの色は主ボタンと同じ(ON はアクセント色で塗り、OFF は淡く)。開いている間は少し暗くする(2026-11-07 ユーザー指示)。 */
    .caret:not(.on) { opacity: 0.75; }
    .caret.on { color: var(--on-emphasis); background: var(--accent); border-color: var(--accent); }
    .caret.on.open { filter: brightness(0.88); }
    .icon-toggle svg, .icon-btn svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.4; stroke-linecap: round; stroke-linejoin: round; }
    .icon-toggle:not(.on) { opacity: 0.75; }
    .icon-toggle.on { color: var(--on-emphasis); background: var(--accent); border-color: var(--accent); }
    /* 押した見た目の入切は、ホバーでも地を替えない(汎用の .btn:hover が地を薄い灰にして白の前景が読めなくなるため。2026-11-06)。 */
    .stage .tools .btn.on:hover:not([aria-disabled='true']) { background: var(--accent); }
    /* 視点の操作のボタンの ON は背景と枠(他の入切のボタンと同じ)。 */
    .view-ops-btn.on { color: var(--on-emphasis); background: var(--accent); border-color: var(--accent); }
    .seg { display: flex; }
    .seg .btn:first-child { border-top-right-radius: 0; border-bottom-right-radius: 0; }
    .seg .btn:last-child { border-top-left-radius: 0; border-bottom-left-radius: 0; margin-left: -1px; }
    /* 左下に置く(上部の中央のツールバーと、狭い窓で重なっていたため。2026-11-05)。 */
    .mode-label { position: absolute; bottom: 10px; left: 12px; font-size: 12px; color: var(--muted); pointer-events: none; }
    .legend { position: absolute; right: 8px; bottom: 36px; padding: 6px 8px; font-size: 11px; background: var(--panel-bg); border: 1px solid var(--border); border-radius: 4px; }
    .legend-title { margin-bottom: 4px; color: var(--muted); }
    .legend-body { display: flex; gap: 6px; }
    .legend-bar { width: 14px; height: 120px; border: 1px solid var(--border); }
    .legend-ticks { display: flex; flex-direction: column; justify-content: space-between; }
    .vertex-menu { position: absolute; z-index: var(--z-menu); padding: 4px; background: var(--panel-bg); border: 1px solid var(--border); border-radius: 4px; }
    .measure-layer { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
    .mark-layer { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
    /* パノラマの表示の計測の拡大鏡(詳細設計 §13.15.3)。置き場と大きさは PanoMagnifier が style で当てる。 */
    .pano-magnifier { position: absolute; display: none; pointer-events: none; border-radius: 50%; box-shadow: 0 1px 6px rgba(0, 0, 0, 0.5); }
    .guide { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; padding: 24px; font-size: 14px; color: var(--muted); text-align: center; pointer-events: none; }
    /* 起動直後のロゴ(機能設計 §2.5)。ペインの幅の 50 %、最大 520px で案内の文の上に置く。 */
    .splash { flex-direction: column; gap: 20px; }
    .splash-logo { width: 50%; max-width: 520px; }
    .fatal { color: var(--state-danger-text); }
    .locate-marker { position: absolute; width: 14px; height: 14px; margin: -7px 0 0 -7px; border-radius: 50%; background: #00e5ff; border: 2px solid #ffffff; box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.5); pointer-events: none; }
    /* IVION Web の名札: 印の右に接した濃い半透明の帯に白い題名(テーマに関わらず同じ。3D 表示の上に重ねるため)。 */
    .poi-label { position: absolute; transform: translateY(-50%); max-width: 320px; height: 32px; box-sizing: border-box; display: flex; align-items: center; padding: 0 8px; font-size: 12px; color: #ffffff; background: rgba(32, 33, 36, 0.82); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; pointer-events: none; }
    .mesh-rect { position: absolute; border: 1px dashed var(--accent); background: rgba(51, 204, 255, 0.12); pointer-events: none; }
    .cards { position: absolute; top: 8px; left: 50%; transform: translateX(-50%); z-index: calc(var(--z-modal) + 3); display: flex; flex-direction: column; gap: 6px; pointer-events: none; }
    /* 画面から拾うモードの案内(機能設計 §63.6.1)。案内の帯だけは押せる。 */
    .pick-banner { display: flex; align-items: center; gap: 8px; max-width: min(640px, 90vw); padding: 6px 10px; font-size: 12px; color: var(--app-fg); background: var(--panel-bg); border: 1px solid var(--accent); border-radius: 6px; box-shadow: 0 2px 8px rgba(0, 0, 0, 0.25); pointer-events: auto; }
    .pick-text { min-width: 0; }
    .pick-banner .btn { flex: none; }
  `,
})
export class Viewport implements OnDestroy {
  protected readonly i18n = inject(I18nService);
  protected readonly site = inject(SiteService);
  readonly #settings = inject(SettingsService);
  /** 帯の点群の副ボタン(▾)の表示設定のパネルの開閉(機能設計 §47.2・§68.2)。 */
  protected readonly displayOpen = signal(false);
  /** 帯のクロップの副ボタン(▾)の設定のパネルの開閉(機能設計 §9.14.1)。 */
  protected readonly cropOpen = signal(false);
  /** 帯のパノラマの副ボタン(▾)の画質調整のパネルの開閉(機能設計 §68.2)。 */
  protected readonly panoAdjustOpen = signal(false);
  /** パノラマの画質調整の状態(アプリ全体で 1 組。詳細設計 §68.8)。 */
  readonly #panoAdjust = inject(PanoAdjustService);
  /** プライマリビューの表示設定 = AppSettings の同じ名前の項目。 */
  protected readonly primaryDisplay = computed(() => paneDisplayOf(this.#settings.settings()));
  readonly #theme = inject(ThemeService);
  readonly #instances = inject(InstanceService);
  readonly #notices = inject(NoticeService);
  protected readonly crop = inject(CropService);
  /** 今のビューの固定の種類(SiteViewController の viewLockChanged で写す。機能設計 §60.3)。 */
  protected readonly viewLock = signal<ViewLock>('none');
  /** 平行投影を選んでいるか(設定 projection。機能設計 §53.5)。 */
  protected readonly ortho = computed(() => this.#settings.settings().projection === 'ortho');
  /** スペースクリアの塗る範囲(詳細設計 §62.24.5)。設定のほかの値の変化で枠線の effect を流さない。 */
  readonly #hideFill = computed(() => this.#settings.settings().panels.hideVolume.fill);
  readonly #crop = this.crop;
  protected readonly dollhouse = inject(DollhouseService);
  protected readonly volume = inject(VolumeService);
  readonly #volumeLayer = new VolumeLayer();
  /** スペースクリア(詳細設計 §62.8)と、下書きの平面図の重ね。 */
  protected readonly hide = inject(HideVolumeService);
  /** ビュープリセット(右クリックの「現在のビューを保存」と、向きのボタン・固定で進んでいる再現を打ち切る。詳細設計 §70.10)。 */
  readonly #presets = inject(ViewPresetService);
  /**
   * 「視点の操作」のフローティングの中身(カメラの段と、向きと鍵の組。詳細設計 §58.17.3)。押せない条件: サイトの箱が無い、体積の計測の平面図(平行投影・向き・鍵)、
   * 固定の間(オービット・向き。鍵は固定先の切り替えと解除に押せる)、パノラマの表示の間(すべて。窓は出したまま押せない見た目にする)。スペースクリアのセッションの間も押せる。
   */
  protected readonly viewOps = computed<ViewOpsContent>(() => {
    const noBox = !this.dollhouse.canToggle();
    const plan = this.volume.measuring() && this.volume.plan();
    const pano = this.panoView.kind() !== 'cloud';
    const lock = this.viewLock();
    return {
      camera: [
        { id: 'view-orbit', label: 'view.orbit', title: 'view.orbit', icon: 'orbit', on: this.dollhouse.isOrbit(), disabled: noBox || lock !== 'none' || pano },
        { id: 'view-projection', label: 'view.ops.ortho', title: 'view.projectionTitle', icon: 'projection', on: this.ortho(), disabled: noBox || plan || pano },
      ],
      pairs: viewOpsPairs(lock, noBox || plan || lock !== 'none' || pano, noBox || plan || pano),
    };
  });
  /** 「視点の操作」のフローティングの ON / OFF(設定 panels.viewOps.open。詳細設計 §58.17.4)。 */
  protected readonly viewOpsOpen = computed(() => this.#settings.settings().panels.viewOps.open);
  /** フローティングを出すか(ON で、サイトを開いている。詳細設計 §58.17.3)。 */
  protected readonly viewOpsShown = computed(() => this.viewOpsOpen() && this.site.openHandle() !== null);
  /** 帯のクロップの塊を出すか(点群の表示の間で、体積の計測の平面図でない。機能設計 §9.14.1)。 */
  protected readonly cropShown = computed(() => this.panoView.kind() === 'cloud' && !(this.volume.measuring() && this.volume.plan()));
  /** 表示設定のパネルのドールハウスの行(プライマリの DollhouseService の状態。固定の間とサイトの箱が無い間は押せない。機能設計 §11.3)。 */
  protected readonly dollhouseRow = computed(() => ({ on: this.dollhouse.isDollhouse(), disabled: !this.dollhouse.canToggle() || this.viewLock() !== 'none' }));
  /** 立体の枠線の層(詳細設計 §62.14)。 */
  readonly #hideOutline = new HideVolumeLayer();
  /** マスク(詳細設計 §73.6)と、その輪郭の層(スペースクリアの層を、名前と色を替えてもう 1 つ。§62.28.5)。 */
  protected readonly mask = inject(MaskService);
  readonly #maskPreview = inject(MaskPreviewService);
  /** 重なりの整理(詳細設計 §74.5)。 */
  protected readonly overlap = inject(CloudOverlapService);
  readonly #overlapLink = new OverlapJudgeLink();
  /** メニューの「マスクを追加」を出す条件(詳細設計 §73.6.2)。 */
  protected readonly maskMenuShown = maskMenuShown;
  readonly #maskOutline = new HideVolumeLayer(undefined, { groupName: MASK_OUTLINE_GROUP_NAME, fillGroupName: MASK_FILL_GROUP_NAME, color: MASK_OUTLINE_COLOR });
  protected readonly measure = inject(MeasureService);
  protected readonly poi = inject(PoiService);
  /** 画面から拾うモードの案内と、POI の印・計測のラベルのクリックの受け(機能設計 §63.6.1)。 */
  protected readonly projects = inject(ProjectService);
  /** 表示の木の入切を印へ効かせる(作るだけで追従の effect が動く。詳細設計 §33.4)。 */
  readonly #poiFilter = inject(PoiFilterService);
  protected readonly poiTools = inject(PoiToolsService);
  readonly #injector = inject(Injector);
  /** 位置登録モードで拾った点の画面の位置(機能設計 §26.6)。 */
  protected readonly locateMarker = signal<{ readonly x: number; readonly y: number } | null>(null);
  readonly #aiLabel = inject(AiLabelService);
  /** CAD 変換の部品の状態と札(試験の口。詳細設計 §67.9)。 */
  readonly #cad = inject(CadStatusService);
  protected readonly mesh = inject(MeshService);
  readonly #bim = inject(BimService);
  #bimController: BimController | null = null;
  /** メッシュ化の層とコントローラ(詳細設計 §17.5.4。3D 表示ができる前は null)。 */
  protected readonly meshController = signal<MeshController | null>(null);
  protected readonly tiled = inject(MeshTiledService);
  /** パノラマの表示とフロアマップ(詳細設計 §21.4.8)。 */
  protected readonly panoView = inject(PanoViewService);
  /** パノラマの主ボタンが押せないか(副ボタン ▾ も同じ条件で押せない。機能設計 §68.2)。 */
  protected readonly panoKindDisabled = computed(() => this.panoView.kind() !== 'pano' && !this.panoView.canEnter());
  readonly #floorMap = inject(FloorMapService);
  #panoController: PanoViewController | null = null;
  /** 中央パネルの大きさ(ペインの大きさを決める。詳細設計 §58.5)。 */
  readonly #hostHeight = signal(window.innerHeight);
  readonly #hostWidth = signal(window.innerWidth);
  /** 境目のドラッグ中のレイアウト(離したら保存する)。 */
  readonly #dragLayout = signal<CenterLayout | null>(null);
  protected readonly layout = computed(() => this.#dragLayout() ?? this.#settings.settings().center);
  /** 下の段を出しているか(上下の分割は常にあり、トップバーの入切で隠す。詳細設計 §58.16)。 */
  protected readonly bottomShown = computed(() => this.layout().split && this.layout().bottomVisible);
  protected readonly topPx = computed(() => splitPx(this.#hostHeight(), this.layout().ratio));
  protected readonly topLeftPx = computed(() => splitPx(this.#hostWidth(), this.layout().top.ratio));
  /** プライマリの帯(.tools)の下端の、中央パネルの上端からの px(フローティングの既定の位置。詳細設計 §58.17.3)。 */
  readonly #bandBottom = signal(0);
  private readonly tools = viewChild<ElementRef<HTMLElement>>('tools');
  /** フローティングの既定の位置: プライマリの描画面の右端(上の段を分けていれば topLeftPx()、そうでなければ中央パネルの幅)と帯の下端から求める。 */
  protected readonly viewOpsDefault = computed(() => viewOpsDefaultPos(this.layout().top.split ? this.topLeftPx() : this.#hostWidth(), this.#bandBottom(), { width: this.#hostWidth(), height: this.#hostHeight() }));
  /** プライマリ以外の 3D 表示のペインの口(詳細設計 §58.16)。 */
  protected readonly pane3dHost: Pane3dHost = {
    engine: () => this.#engine,
    controller: this.controllerSignal(),
    aspect: () => (this.#engine === null ? 1 : this.#engine.width / Math.max(1, this.#engine.height)),
    hideOutline: () => (this.#engine === null ? null : this.#hideOutline),
    maskOutline: () => (this.#engine === null ? null : this.#maskOutline),
    marks: () => this.#panoController?.subViewMarks() ?? null,
  };
  private readonly panes3d = viewChildren(Pane3d);
  /** プライマリビューで線だけで描いている他のペインの箱(詳細設計 §58.15)。 */
  readonly #paneOutlines: CropLayer[] = [];
  #paneOutlineCount = 0;
  readonly #hostEl = inject(ElementRef<HTMLElement>);
  /** フロアマップの 3D 表示の口。 */
  protected readonly floorHost: FloorMapHost = {
    matrix: (id) => this.controller()?.view.datasetMatrix(id) ?? null,
    aspect: () => (this.#engine === null ? 1 : this.#engine.width / Math.max(1, this.#engine.height)),
    flyTo: (x, y, z) => {
      const c = this.controller();
      const cam = c?.navigator.camera ?? null;
      if (c === null || cam === null) return;
      c.navigator.flyTo({ ...cam, position: [x, y, z ?? cam.position[2]] });
    },
    // 地図のクリックで計測の点を置く(詳細設計 §13.17.3)。
    measureClick: (point, x, y, time, onFirst) => this.controller()?.measure?.placeAt(point, x, y, time, onFirst),
    // 地図での計測の点のドラッグとギズモの写し(詳細設計 §13.21.2)。
    measureDown: (m, index, x, y) => this.controller()?.measure?.mapDown(m, index, x, y) ?? false,
    measureMove: (x, y, hit) => this.controller()?.measure?.mapMove(x, y, hit),
    measureUp: (click) => this.controller()?.measure?.mapUp(click),
    measureCancel: () => this.controller()?.measure?.cancel(),
    measurePreview: (m) => {
      this.controller()?.measure?.setPreview(m);
      this.measure.previewChanged(m);
    },
  };
  /** パノラマの切り替えの題(使えない理由)。 */
  protected readonly panoTitle = computed(() => {
    const reason = this.panoView.reason();
    if (reason !== null) return this.i18n.t(`panoView.reason.${reason}`);
    return this.panoView.blocked() ? this.i18n.t('panoView.reason.blocked') : this.i18n.t('panoView.title');
  });
  readonly #tiledApi = inject(BridgeService).api;
  #tiledLayer: TiledLayer | null = null;
  /** Alt + ドラッグの矩形の選択(canvas の CSS px)。 */
  protected readonly meshRect = signal<{ x: number; y: number; w: number; h: number } | null>(null);
  readonly #labels = inject(LabelService);
  readonly #plates = inject(PlateService);
  readonly #plateRecords = inject(PlateRecordsService);
  /** 3D 表示のフレームの時間(ms。試験の口 frameTimes。詳細設計 §15.11)。古いものから捨てる。 */
  readonly #frameTimes: number[] = [];
  /** 吹き出しの位置(canvas の CSS px。ホバーで当たっている間)。 */
  /** 名札(ホバー中・選択中の描いている印。描くたびに位置を決め直す)。 */
  protected readonly poiLabels = signal<readonly { readonly id: number; readonly x: number; readonly y: number; readonly title: string; readonly state: 'hover' | 'selected' }[]>([]);
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly layer = viewChild.required<ElementRef<HTMLElement>>('layer');
  private readonly markCanvas = viewChild.required<ElementRef<HTMLCanvasElement>>('markCanvas');
  private readonly magnifierCanvas = viewChild.required<ElementRef<HTMLCanvasElement>>('magnifier');
  #overlay: MeasureOverlay | null = null;
  readonly #scene = inject(Model3dSceneService);
  /** 3D モデルの簡易物理(詳細設計 §65.15)。 */
  readonly #physics = inject(ModelPhysicsService, { optional: true });
  /** 干渉チェック(クラスターへ視点を移す口を付ける。詳細設計 §61.13)。 */
  readonly #collision = inject(ModelCollisionService, { optional: true });
  readonly #busy = inject(Model3dBusyService);
  readonly #storage = inject(Model3dStorageService);
  readonly #library = inject(LibraryCatalogService);
  readonly #loads = inject(ModelLoadService) as ModelLoadService<Object3D>;
  readonly #builder = inject(Model3dBuilder);
  readonly #adapter = inject(Model3dLayerAdapter);
  readonly #ui = inject(Model3dUiState);
  readonly #guard = inject(UnsavedGuardService);
  private readonly fileInput = viewChild.required<ElementRef<HTMLInputElement>>('file');
  protected readonly controller = signal<SiteViewController | null>(null);
  protected readonly fatal = signal(false);
  protected readonly menu = signal<MenuState | null>(null);
  protected readonly placeRequest = signal<PlaceDialogRequest | null>(null);
  readonly #draw = inject(Model3dDrawService);
  protected readonly accept = acceptedModelFileTypes().accept;
  #engine: ViewEngine | null = null;
  #model3d: Model3dController | null = null;
  #modelLayer: Model3dLayer | null = null;
  /** ファイルの選択を開いたときの初期位置。 */
  #pickPosition: Point3 | null = null;
  /** ファイルを選ぶ間の簡易物理の手がかり。 */
  #pickHint: DropHint | undefined = undefined;
  readonly #off: (() => void)[] = [];

  /** 3D モデルを置けるか(サイトを開いていて、保存先が使えて配置に書ける。機能設計 §13.11.1)。3D モデルの旗が偽のサイトでは置けない(右クリックのメニューの項目とライブラリからのドロップ。bundle は手順 6 から旗が真で置ける。詳細設計 §72.7.6)。 */
  protected readonly canPlace = computed(() => {
    const s = this.#storage.status();
    return this.site.selectedSite() !== null && this.site.capabilities().model3d && s !== null && s.state === 'ready' && s.placementsWritable;
  });

  protected paneOf(slot: PaneSlot): PaneSetting {
    return paneAt(this.layout(), slot);
  }

  protected rowOf(slot: PaneSlot): RowLayout {
    return slot.startsWith('top') ? this.layout().top : this.layout().bottom;
  }

  protected isRight(slot: PaneSlot): boolean {
    return slot.endsWith('right');
  }

  protected leftPx(slot: PaneSlot): number {
    return splitPx(this.#hostWidth(), this.rowOf(slot).ratio);
  }

  /** 3D 表示のペインの選択肢を保存する(詳細設計 §58.16)。 */
  protected patchDisplay(p: PaneDisplayPatch): void {
    void this.#settings.patch(p);
  }

  protected savePaneView(slot: PaneSlot, patch: Partial<PaneView3dSetting>): void {
    const next = setPaneView(this.layout(), slot, patch);
    if (next !== this.layout()) this.saveLayout(next);
  }

  protected savePaneCrop(slot: PaneSlot, crop: PaneCrop): void {
    const next = setPaneCrop(this.layout(), slot, crop);
    if (next !== this.layout()) this.saveLayout(next);
  }

  protected isClosable(slot: PaneSlot): boolean {
    return closable(this.layout(), slot);
  }

  /** ペインの閉じるボタン(分割の解除。閉じた位置の own の箱は捨てる。詳細設計 §58.16)。 */
  protected closePane(slot: PaneSlot): void {
    const next = closePane(this.layout(), slot);
    if (next === this.layout()) return;
    this.#crop.clearPaneBox(slot);
    this.saveLayout(next);
  }

  /** レイアウトを保存する(詳細設計 §58.5)。 */
  protected saveLayout(next: CenterLayout): void {
    void this.#settings.patch({ center: next });
  }

  /** 境目のドラッグ(詳細設計 §58.5)。動かす間は表示のレイアウト、離したら保存する。 */
  protected startSplit(e: PointerEvent, which: 'center' | 'top' | 'bottom'): void {
    const vertical = which === 'center';
    const total = vertical ? this.#hostHeight() : this.#hostWidth();
    const base = this.layout();
    const start = vertical ? this.topPx() : splitPx(total, which === 'top' ? base.top.ratio : base.bottom.ratio);
    const from = vertical ? e.clientY : e.clientX;
    let next = base;
    trackSplitDrag(
      e,
      (ev) => {
        const px = start + ((vertical ? ev.clientY : ev.clientX) - from);
        next = setRatio(base, which, ratioFromPx(px, total));
        this.#dragLayout.set(next);
      },
      () => {
        this.#dragLayout.set(null);
        if (next !== base) this.saveLayout(next);
      },
    );
  }

  /** 境目のダブルクリックで既定の比へ戻す。 */
  protected resetSplit(which: 'center' | 'top' | 'bottom'): void {
    const next = resetRatio(this.layout(), which);
    if (next !== this.layout()) this.saveLayout(next);
  }

  /** controller の signal(立面の口へ渡す)。 */
  private controllerSignal(): Signal<SiteViewController | null> {
    return computed(() => this.controller());
  }

  constructor() {
    // 中央パネルの高さを追う(地図の区画の高さを収める)。
    afterNextRender(() => {
      const el = this.#hostEl.nativeElement;
      const ro = new ResizeObserver(() => {
        this.#hostHeight.set(el.clientHeight);
        this.#hostWidth.set(el.clientWidth);
        this.#measureBand();
      });
      ro.observe(el);
      this.#hostHeight.set(el.clientHeight);
      this.#hostWidth.set(el.clientWidth);
      this.#off.push(() => ro.disconnect());
    });
    afterNextRender(() => this.#start());
    // 帯はサイトを開いてから出るので、帯の要素が替わったら下端を読み直す(詳細設計 §58.17.3)。
    effect(() => {
      const el = this.tools()?.nativeElement ?? null;
      untracked(() => {
        if (el !== null) this.#measureBand();
      });
    });
    // クロップを切ったら設定のポップオーバーも閉じる(詳細設計 §10.15.5)。
    effect(() => {
      if (!this.crop.active()) untracked(() => this.cropOpen.set(false));
    });
    // パノラマの表示へ入ったらクロップを切る(箱も消す。機能設計 §45.2。2026-11-07 ユーザー指示「パノラマ表示にしたらクロップは OFF にする」)。
    effect(() => {
      if (this.panoView.kind() !== 'pano') return;
      untracked(() => {
        if (this.crop.active()) this.crop.setEnabled(false);
      });
    });
    // パノラマの画質調整の状態を写真の球へ写す。PanoViewController は controller を置く前に作るので、controller の変化で作り直しにも当てる(詳細設計 §68.7)。
    effect(() => {
      const state = this.#panoAdjust.state();
      this.controller();
      untracked(() => this.#panoController?.setPanoAdjust(state));
    });
    // プリセットの解析はプライマリの今の写真で行う(パノラマの表示でなければ null で「解析できませんでした」。詳細設計 §68.8)。
    inject(DestroyRef).onDestroy(this.#panoAdjust.setAnalyzer(() => this.#panoController?.setPanoAdjust(this.#panoAdjust.state()) ?? null));
    // プライマリビューがクロップしていない間、立面のペインの own の箱を線だけで描く(詳細設計 §58.15)。
    effect(() => {
      const c = this.controller();
      const primary = this.#crop.box();
      const boxes = this.#crop.paneBoxes();
      const l = this.#settings.settings().center;
      untracked(() => {
        const engine = this.#engine;
        if (c === null || engine === null) return;
        const shown = primary !== null ? [] : visibleSlots(l).flatMap((slot) => {
          const pane = paneAt(l, slot);
          const box = boxes.get(slot);
          return slot !== 'top-left' && pane.kind === 'view3d' && pane.crop === 'own' && box !== undefined ? [box] : [];
        });
        while (this.#paneOutlines.length < shown.length) this.#paneOutlines.push(new CropLayer(engine.scene, engine.camera));
        this.#paneOutlines.forEach((layer, i) => {
          const box = shown[i];
          layer.update(box === undefined ? null : { box, handles: [], hover: null, metersPerPx: () => 1, edgeColor: PANE_OUTLINE_COLOR });
        });
        this.#paneOutlineCount = shown.length;
        engine.requestRender();
      });
    });
    // 2D マップのペインが出ているかを地図の開閉へ写す(詳細設計 §58.5)。
    effect(() => {
      const shown = mapShown(this.layout());
      untracked(() => this.#floorMap.syncOpen(shown));
    });
    // 選択はモデルと部材で 1 つ(詳細設計 §18.5.6): 部材を選んだらモデルの選択を外し、モデルを選んだら部材の選択を外す。
    effect(() => {
      const id = this.#bim.selected();
      untracked(() => {
        if (id !== null && this.#scene.selectedId() !== null) this.#scene.select(null);
      });
    });
    effect(() => {
      const id = this.#scene.selectedId();
      untracked(() => {
        if (id !== null && this.#bim.selected() !== null) this.#bim.select(null);
      });
    });
    effect(() => {
      const c = this.controller();
      const { pointBudget, pointSize, pointSizeMode, attenuatedPointSize, pointColorMode, edl, pointTransparency, cloudQuality, background } = this.#settings.settings();
      untracked(() => {
        c?.setBudget(pointBudget);
        c?.setPointSize(clampPointSize(pointSize), pointSizeMode, attenuatedPointSize);
        // 点群の表示の設定(詳細設計 §47.6)。
        c?.setCloudDisplay({ colorMode: pointColorMode, opacity: pointOpacity(pointTransparency), edl, quality: cloudQuality, monoColor: monoPointColor(background) });
      });
    });
    effect(() => {
      const c = this.controller();
      // 3D の背景は設定の背景色(テーマに連動させない。詳細設計 §12.14)。印の強調色はテーマの変化で読み直す。
      const color = this.#settings.settings().background;
      this.#theme.background();
      if (color !== '')
        untracked(() => {
          c?.setBackground(color);
          // 印の縁と既定の印は強調色(テーマの --accent)。
          const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
          if (accent !== '') {
            c?.setPoiAccent(accent);
            c?.setPanoAccent(accent);
            c?.setPlateAccent(accent);
          }
        });
    });
    // AI のラベル付けのパノラマの印(詳細設計 §15.10.4)。選んだパノラマを対象にして条件を変えられる間だけ、押した印で選ぶ・外す。
    effect(() => {
      const c = this.controller();
      const items = this.#aiLabel.markerItems();
      const pickable = this.#aiLabel.targetMode() === 'selected' && this.#aiLabel.section().editable;
      // AI のラベル付けの状態を見せる間(印を選ぶ間・実行の間)だけ出す。他は床の円盤の印(PanoViewController)が同じ位置に描く(詳細設計 §21.4.12)。
      // パノラマの表示の間は出さない(隣の印は PanoViewController が床に描く)。「印」で隠した間も、印を選ぶ間は出す(詳細設計 §21.4.8)。
      const stateful = pickable || this.#aiLabel.runState() !== null;
      const shown = this.panoView.kind() === 'cloud' && stateful && (this.panoView.showMarkers() || pickable);
      untracked(() => {
        c?.setPanoMarkers(shown ? items.map((m) => ({ imageId: m.imageId, position: m.position, state: PANO_STATE_OF[m.state] })) : []);
        c?.onPanoPick(pickable ? (id) => this.#aiLabel.toggle(id) : null);
      });
    });
    // パノラマの表示(詳細設計 §21.4.8): 入れない操作の間、点群の表示の印(AI のラベル付けの印を出している間は出さない)と隣の印。
    effect(() => {
      // 3D モデルの再配置のモードの間も入れる(2026-11-10 ユーザー指示「再配置のモードの間は、パノラマの表示へ入れません。この制約は外してください」。機能設計 §20.3.1)。
      const blocked = this.volume.measuring() || this.mesh.selecting();
      untracked(() => this.panoView.blocked.set(blocked));
    });
    // オービットの間に入ったら、カメラの種類の状態も一人称へ戻す(3D 表示は PanoViewController が入る前に一人称へ戻している)。
    effect(() => {
      const pano = this.panoView.kind() === 'pano';
      untracked(() => {
        if (pano && this.dollhouse.isOrbit()) this.dollhouse.setCamera('firstPerson');
      });
    });
    effect(() => {
      const c = this.controller();
      const panos = this.panoView.panos();
      // 「印」で隠した間は当たりにも使わない。AI のラベル付けの層が同じ位置に描いている間は描かずに当たりだけに使う。
      const show = this.panoView.showMarkers();
      // AI のラベル付けの層が状態を見せている間は円盤を描かずに当たりだけに使う。
      const aiStateful = (this.#aiLabel.targetMode() === 'selected' && this.#aiLabel.section().editable) || this.#aiLabel.runState() !== null;
      const draw = show && !(aiStateful && this.#aiLabel.markerItems().length > 0);
      const marks = this.panoView.marks();
      // 3D 表示に出す印は階・距離・数で選ぶ(機能設計 §20.5.11)。
      const floors = this.dollhouse.floors() ?? [];
      untracked(() => this.#panoController?.setMarkers(c === null || panos.length === 0 ? [] : marks, floors, show, draw));
    });
    // プレートの記録の印と押した印・飛ぶ(詳細設計 §16.11.4)。押した印は記録を選び詳細を出す(飛ばない)。一覧で選ぶと飛ぶ。
    effect(() => {
      const c = this.controller();
      const markers = this.#plateRecords.markers();
      const selected = this.#plateRecords.selectedId();
      untracked(() => {
        c?.setPlateMarkers(markers.map(plateMarkerDraw), selected);
        c?.onPlatePick(markers.length === 0 ? null : (id) => void this.#plateRecords.select(id));
      });
    });
    // 一覧で選んだ記録は、代表の読みのパノラマを開けるならプレートの中心へ向けて開き、開けなければ飛ぶ(詳細設計 §21.4.8)。
    effect(() => {
      const c = this.controller();
      const fly = this.#plateRecords.flyRequest();
      if (fly === null) return;
      untracked(() => {
        const toFly = (): void => void c?.flyToPlate(flyTarget(fly.center, fly.n, fly.longSide, fly.e2));
        if (fly.pano === null || !this.panoView.has(fly.pano.imageId) || !this.panoView.canEnter()) {
          toFly();
          return;
        }
        void this.panoView.open(fly.pano.imageId, { target: fly.center }).then((opened) => {
          if (!opened && this.#plateRecords.flyRequest() === fly) toFly();
        });
      });
    });
    effect(() => {
      const c = this.controller();
      const enabled = this.#instances.dialog() === null && this.volume.confirm() === null && this.measure.confirm() === null && this.placeRequest() === null;
      untracked(() => c?.setInputEnabled(enabled));
    });
    // クロップの箱を 3D 表示へ渡す。自分が出した箱は CropController が同じ参照で捨てる(詳細設計 §10.4)。
    effect(() => {
      const c = this.controller();
      // 矩形は箱、フロアはフロアの箱、奥行きは null(詳細設計 §10.15.3)。
      const box = this.#crop.viewBox();
      // 2D フロアマップのドラッグの途中の箱は選び直しを間引く(詳細設計 §10.12.2)。
      untracked(() => c?.setCrop(box, this.#crop.mapLive()));
    });
    // スペースクリアの立体を 3D 表示へ渡す(詳細設計 §62.8)。
    effect(() => {
      const c = this.controller();
      const shapes = this.hide.shapes();
      untracked(() => {
        c?.view.setHideShapes(shapes);
        this.#engine?.requestRender();
      });
    });
    // 作成・編集中の立体と点群の見せ方を 3D 表示へ渡す(詳細設計 §62.26.5。形が変わるたび・チェックを替えるたびに次の描画で効く)。
    effect(() => {
      const c = this.controller();
      const edit = this.hide.editShape();
      const display = this.hide.pointDisplay();
      untracked(() => {
        c?.view.setHideEdit(edit, display);
        this.#engine?.requestRender();
      });
    });
    // 立体の枠線と塗りを描き直す(足す・消す・保存・形状の表示・ホバー・セッションの形の変化は全部この signal を通る。詳細設計 §62.14.7)。
    // 塗る範囲は設定の panels.hideVolume.fill(詳細設計 §62.24.5)。
    effect(() => {
      const c = this.controller();
      const volumes = this.hide.volumes();
      const outlined = this.hide.outlined();
      const hoverId = this.hide.hoverId();
      const session = this.hide.session();
      const guest = this.hide.guest();
      const fill = this.#hideFill();
      untracked(() => {
        // 客のセッションの形はスペースクリアの層に描かない(客の層が描く。詳細設計 §62.28.5)。
        const s = hideOutlineSession(session, guest !== null);
        this.#hideOutline.update(c === null ? null : { volumes, outlined, hoverId, session: s, fill });
        this.#engine?.requestRender();
      });
    });
    // マスクの輪郭を描き直す(形の読める行・輪郭の目・ホバー・客が mask のときのセッションの形。塗る範囲はスペースクリアと同じ設定。詳細設計 §73.6.1)。
    effect(() => {
      const c = this.controller();
      const rows = this.mask.rows();
      const outlined = this.mask.outlined();
      const hoverId = this.mask.hoverId();
      const session = this.hide.session();
      const guestKey = this.hide.guest()?.key ?? null;
      const fill = this.#hideFill();
      untracked(() => {
        this.#maskOutline.update(c === null ? null : maskOutlineState(rows, outlined, hoverId, session, guestKey, fill));
        this.#engine?.requestRender();
      });
    });
    // マスクの当たる範囲の重ね表示をパノラマの表示の面へ渡す(詳細設計 §73.15.4)。controller の作り直しでも当て直す。
    // 塗り方は区分が届いた・編集中の区画が替わったときだけ作る(方式「なし」の替わりは求め直しで区分が届く。区画の列は読むだけにする)。
    effect(() => {
      this.controller();
      const layer = this.#maskPreview.overlayLayer();
      untracked(() => this.#panoController?.setOverlay(layer?.value ?? null, layer === null ? [] : overlayPaints(this.mask.effectiveVolumes(), layer.editingId)));
    });
    // マスクの点群のプレビューの判定を点群へ渡す(詳細設計 §73.16.4)。CloudView は engine と一緒に作り直すので、controller の作り直しでも当て直す。
    effect(() => {
      const c = this.controller();
      const judge = this.#maskPreview.cloudJudge();
      untracked(() => {
        c?.view.setMaskJudge(judge);
        this.#engine?.requestRender();
      });
    });
    // 重なりの整理の判定を点群へ渡す(詳細設計 §74.5.3)。CloudView は engine と一緒に作り直すので、controller の作り直しでも当て直す。
    // handle が替わった・閉じたら、先に null を渡して前の handle の印と世代を外す(OverlapJudgeLink。§74.4.3)。
    effect(() => {
      const c = this.controller();
      const handle = this.site.openHandle();
      const judge = this.overlap.judge();
      untracked(() => {
        this.#overlapLink.apply(c?.view ?? null, handle, judge);
        this.#engine?.requestRender();
      });
    });
    // 重なりの整理の入切を点群へ渡す(uniform を書くだけ。§74.4.2・§74.5.3)。
    effect(() => {
      const c = this.controller();
      const on = this.overlap.enabled();
      untracked(() => {
        c?.view.setOverlapOn(on);
        this.#engine?.requestRender();
      });
    });
    // 2D フロアマップでドラッグを始めたら描き直し、3D 表示の隅の取っ手を消す(描く前に持ち手が mapDragging を見る。詳細設計 §62.27.4)。
    effect(() => {
      if (this.hide.mapDrag() !== null) untracked(() => this.#engine?.requestRender());
    });
    // 箱の編集の入切を 3D 表示へ渡す(切ると枠と取っ手を描かず当たりを取らない。詳細設計 §10.13.2)。矩形のモードのときだけ入れる(詳細設計 §10.15.3)。
    effect(() => {
      const c = this.controller();
      const edit = this.#crop.boxEditable();
      untracked(() => c?.crop.setEditable(edit));
    });
    // XYZ 軸と回転のギズモの表示(設定 cropGizmo)を 3D 表示へ渡す(詳細設計 §10.14.4)。
    effect(() => {
      const c = this.controller();
      const gizmo = this.#settings.settings().cropGizmo;
      untracked(() => c?.crop.setGizmo(gizmo));
    });
    // 奥行きのモードのニアとファーを 3D 表示へ渡す(詳細設計 §10.15.4。2026-11-07 に階の切り取りの高さを置き換えた)。
    effect(() => {
      const c = this.controller();
      const depth = this.#crop.depth();
      untracked(() => c?.setDepthCrop(depth));
    });
    // カメラの種類・ドールハウスを 3D 表示へ渡す。利用者の切り替えだけを動きにする(詳細設計 §12.7.2)。
    effect(() => {
      const c = this.controller();
      const camera = this.dollhouse.camera();
      untracked(() => c?.setCamera(camera.value, camera.byUser));
    });
    effect(() => {
      const c = this.controller();
      const on = this.dollhouse.isDollhouse();
      untracked(() => c?.setDollhouse(on));
    });
    // 投影を 3D 表示へ渡す(詳細設計 §53.10)。
    effect(() => {
      const c = this.controller();
      const projection = this.#settings.settings().projection;
      untracked(() => c?.setProjection(projection));
    });
    // 重ね表示(ポリゴンと上面の格子)を計測の状態に合わせる。
    effect(() => {
      const c = this.controller();
      const measuring = this.volume.measuring();
      const editor = this.volume.editor();
      const provisional = this.volume.provisional();
      const result = this.volume.result();
      const failure = this.volume.failure();
      const plan = this.volume.plan();
      const show = this.volume.showOverlay();
      const invalid = this.volume.dragInvalid();
      const box = this.site.bounds();
      untracked(() => this.#syncLayer(c, measuring, editor, provisional, result, failure, plan, show, invalid, box));
    });
    // 計測の写し・道具・ラベルの文字列・断面・「見る」・止める事象をコントローラへ渡す(詳細設計 §13.10)。
    effect(() => {
      const m = this.controller()?.measure ?? null;
      const list = this.measure.measurements();
      const selected = this.measure.selectedId();
      untracked(() => m?.setMeasurements(list, selected));
    });
    effect(() => {
      const m = this.controller()?.measure ?? null;
      const tool = this.measure.tool();
      untracked(() => m?.setTool(tool));
    });
    effect(() => {
      const m = this.controller()?.measure ?? null;
      const format = measureFormatOf(this.#settings.settings(), this.measure.geo());
      this.i18n.language();
      untracked(() => m?.setFormatter(createLabelFormatter(format, (key, params) => this.i18n.t(key, params))));
    });
    effect(() => {
      const m = this.controller()?.measure ?? null;
      const d = this.#settings.settings().measureDisplay;
      untracked(() => m?.setDisplay({ names: d.names, segments: d.segments, cursor: d.cursor, plane: d.plane }));
    });
    effect(() => {
      const m = this.controller()?.measure ?? null;
      const request = this.measure.sectionRequest();
      untracked(() => m?.scanSection(request.measurement));
    });
    effect(() => {
      const c = this.controller();
      const request = this.measure.fitRequest();
      if (request !== null) untracked(() => c?.fitPoints(request.measurement.points));
    });
    effect(() => {
      const m = this.controller()?.measure ?? null;
      this.measure.stops();
      untracked(() => m?.stop());
    });
    // 処理中の対象はギズモを出さない(Model3dBusyService の写し)。
    effect(() => {
      const targets = this.#busy.targets();
      untracked(() => {
        this.#scene.busyTargets.set(targets);
        this.#scene.requestRender();
      });
    });
    // 選択の枠の設定と、移動のギズモに水平の回転を出す設定が変われば当て直す(ギズモは描く前に作り直す。詳細設計 §14.14.11)。
    effect(() => {
      this.#settings.settings().model3d.selectionBox;
      this.#settings.settings().model3d.gizmoMoveWithRotate;
      untracked(() => this.#scene.requestRender());
    });
    // サイトを閉じたらメニューを閉じる。
    effect(() => {
      if (this.site.selectedSite() === null) untracked(() => this.menu.set(null));
    });
    // 再配置のモードと計測の道具は同時に持たない。後から選んだほうを残す(機能設計 §13.11.3)。
    effect(() => {
      const tool = this.measure.tool();
      untracked(() => {
        if (tool !== null && this.#scene.mode() === 'relocate') this.#scene.setMode('move');
      });
    });
    effect(() => {
      const mode = this.#scene.mode();
      untracked(() => {
        if (mode === 'relocate' && this.measure.tool() !== null) this.measure.tool.set(null);
      });
    });
  }

  /** 凡例(色分けを出しているときだけ)。 */
  protected readonly legendView = computed(() => {
    const r = this.volume.result();
    if (r === null || !this.volume.showOverlay()) return null;
    const { maxFill, maxCut } = heightRanges(r);
    const l = legend(maxFill, maxCut);
    const css = (c: readonly [number, number, number]): string => `rgb(${Math.round(c[0] * 255)}, ${Math.round(c[1] * 255)}, ${Math.round(c[2] * 255)})`;
    const zero = l.top - l.bottom === 0 ? 50 : (l.top / (l.top - l.bottom)) * 100;
    return { top: formatNumber(l.top), bottom: formatNumber(l.bottom), gradient: `linear-gradient(to bottom, ${css(l.topColor)} 0%, ${css(l.zeroColor)} ${zero}%, ${css(l.bottomColor)} 100%)` };
  });

  #syncLayer(
    c: SiteViewController | null,
    measuring: boolean,
    editor: ReturnType<VolumeService['editor']>,
    provisional: readonly (number | null)[],
    result: ReturnType<VolumeService['result']>,
    failure: ReturnType<VolumeService['failure']>,
    plan: boolean,
    show: boolean,
    invalid: boolean,
    box: ReturnType<SiteService['bounds']>,
  ): void {
    if (c === null) return;
    if (!measuring) {
      this.#volumeLayer.setPolygon(null, false, [], false, null);
      this.#volumeLayer.setGrid(null);
      c.setOverlay(null);
      return;
    }
    const first = editor.vertices[0];
    const origin: readonly [number, number, number] = result?.record.grid.origin ?? [first?.[0] ?? 0, first?.[1] ?? 0, box?.min[2] ?? 0];
    this.#volumeLayer.setOrigin(origin);
    this.#volumeLayer.setPixelRatio(c.view.sharedUniforms.uPixelRatio.value as number);
    const planZ = (box?.max[2] ?? origin[2]) - origin[2];
    const confirmed = result?.record.vertices.map((v) => v.z) ?? null;
    const arrays = polygonPositions(editor.vertices, origin, plan, confirmed, provisional, planZ);
    const states: MarkerState[] = editor.vertices.map((_, i) =>
      failure?.reason === 'vertexNoPoints' && failure.vertex === i ? 'error' : editor.selected === i ? 'selected' : arrays.undetermined[i] === 1 ? 'undetermined' : 'normal',
    );
    let mids: Float32Array | null = null;
    if (editor.closed && plan) {
      const m = edgeMidpoints(editor);
      mids = new Float32Array(m.length * 3);
      m.forEach(([x, y], i) => mids!.set([x - origin[0], y - origin[1], planZ], i * 3));
    }
    this.#volumeLayer.setPolygon(arrays, editor.closed, states, invalid, mids);
    this.#volumeLayer.setGrid(overlayFor(result, show));
    c.setOverlay(this.#volumeLayer);
  }

  #start(): void {
    let engine: ViewEngine;
    try {
      engine = new ViewEngine(this.canvas().nativeElement);
    } catch {
      this.fatal.set(true);
      return;
    }
    this.#engine = engine;
    const canvas = this.canvas().nativeElement;
    const measure = this.measure;
    // ホバーの道具(色・非表示・削除。機能設計 §12.18.3)。
    const overlay = new MeasureOverlay(this.layer().nativeElement, {
      run: (action, id) => {
        if (action === 'color') measure.recolor(id);
        else if (action === 'hide') measure.setVisible(id, false);
        else measure.requestRemove(id);
      },
      title: (action) => this.i18n.t(`measure.hover.${action}`),
      leave: () => this.controller()?.requestRender(),
    });
    this.#overlay = overlay;
    const controller = new SiteViewController({
      engine,
      measure: {
        writer: overlay,
        nameFor: (kind) => measure.nameFor(kind),
        newId: () => crypto.randomUUID(),
        toolsBlocked: () => (this.#measureGizmoView?.hoveredAxis ?? null) !== null || (this.#measureGizmo?.dragging ?? false),
        events: {
          add: (m) => measure.add(m),
          update: (m) => measure.update(m),
          select: (id) => measure.select(id),
          // 画面から拾うモードのあいだ、ラベルのクリックは計測を選ばずに取り込み先へ入れる(機能設計 §63.6.1)。
          labelClick: (id) => this.projects.pickClick('measure', id),
          confirmRemove: (id) => measure.requestRemove(id),
          tool: (kind) => measure.toolChanged(kind),
          placing: (m) => measure.placingChanged(m),
          preview: (m) => measure.previewChanged(m),
          section: (state) => measure.sectionChanged(state),
          // カーソルは SiteViewController がクロップ・計測・POI の順にまとめて当てる。
          cursor: () => undefined,
        },
      },
      loader: this.site.nodeLoader,
      stats: (s) => this.site.setStats(s),
      contextLost: () => {
        const lowered = this.#settings.stepDownBudget();
        if (lowered) this.#notices.report(`${APP_TARGET_PREFIX}gpu`, 'gpuBudgetLowered');
        return lowered;
      },
      fatal: (fatal) => this.fatal.set(fatal),
      cropChanged: (box, done) => this.#crop.viewChanged(box, done),
      viewLockChanged: (lock) => this.viewLock.set(lock),
    });
    controller.attach(this.canvas().nativeElement, window);
    const volume = this.volume;
    const planInput = new PlanInput({
      frames: engine,
      active: () => controller.planOn && controller.inputEnabled && volume.measuring(),
      size: () => ({ width: engine.width, height: engine.height }),
      view: () => controller.planView,
      setView: (v) => controller.setPlanView(v),
      box: () => controller.view.bounds(),
      editor: () => volume.editor(),
      editable: () => volume.editable(),
      add: (p) => volume.add(p),
      close: () => volume.close(),
      select: (i) => volume.select(i),
      dragMove: (kind, i, p) => volume.dragMove(kind, i, p),
      dragEnd: () => volume.dragEnd(),
      menu: (i, x, y) => volume.openMenu(i, x, y),
      key: (code) => volume.key(code),
    });
    this.#offPlan = planInput.attach(this.canvas().nativeElement, window);
    const hide = this.hide;
    // 枠線の層: 描く直前にプライマリの切り取りと線の解像度を当てる(天井は signal でないので effect でなくここで読む。詳細設計 §62.14.7)。
    // 高さのドラッグ中かも持ち手のフィールドなので、ここで読んで水色の上面と縞の上面を差し替える(詳細設計 §62.24.6)。
    engine.scene.add(this.#hideOutline.group);
    this.#off.push(
      engine.beforeEachRender(() => {
        this.#hideOutline.setView(hideClipPlanes(controller.view.crop, controller.view.depth), engine.width, engine.height);
        this.#hideOutline.setTopFill(this.#hideInput?.topFill ?? false);
      }),
    );
    // マスクの輪郭の層も同じ当て方(詳細設計 §73.6.1)。
    engine.scene.add(this.#maskOutline.group);
    this.#off.push(
      engine.beforeEachRender(() => {
        this.#maskOutline.setView(hideClipPlanes(controller.view.crop, controller.view.depth), engine.width, engine.height);
        this.#maskOutline.setTopFill(this.#hideInput?.topFill ?? false);
      }),
    );
    hide.attachView({
      camera: () => controller.navigator.camera,
      aspect: () => {
        const { width, height } = controller.viewSize();
        return height > 0 ? width / height : 1;
      },
      placeViewAt: (camera, target) => controller.placeViewAt(camera, target),
    });
    volume.attachView({
      beginMeasure: () => controller.beginMeasure(),
      endMeasure: () => controller.endMeasure(),
      setPlan: (on) => controller.setPlan(on),
      fitPlan: (rect) => controller.fitPlan(rect),
      volumeDrawnNodes: () => controller.view.volumeDrawnNodes(),
      loadBudget: controller.view.loadBudget,
      retainedPositions: (d, n) => controller.view.retainedPositions(d, n),
    });
    controller.onPoiPointer((e) => this.#poiPointer(e));
    this.#startPano(engine, controller, canvas);
    this.#startPoiJump(controller, canvas);
    this.#startLocate(engine, controller, canvas);
    this.#startPoiLabels(engine, controller);
    this.#startModel3d(engine, controller);
    this.#startHideSession(engine, controller);
    this.#startMeasureGizmo(engine, controller);
    this.#startPanoMask(engine, controller);
    this.#startDraw(engine, controller);
    this.#labels.attachView(controller.view);
    this.#aiLabel.attachView(controller.view);
    this.#startMesh(engine, controller, canvas);
    this.#plates.attachView(controller.view);
    this.site.attachView(controller);
    this.poi.attachView(controller);
    this.#crop.attachView(controller);
    this.controller.set(controller);
    if (__SV_TEST_HOOKS__) {
      const dollhouse = (): { service: DollhouseService; navigator: SiteViewController['navigator']; view: SiteViewController['view'] } | null => {
        const c = this.controller();
        return c === null ? null : { service: this.dollhouse, navigator: c.navigator, view: c.view };
      };
      const planToScreenAt = (x: number, y: number): readonly [number, number] | null => {
        const v = controller.planView;
        return v === null ? null : planToScreen(v, x, y, engine.width, engine.height);
      };
      installRendererProbe(globalThis, {
        ...createRendererProbe(
          () => this.controller()?.view ?? null,
          () => this.controller()?.crop ?? null,
          dollhouse,
          () => ({ probe: () => volume.probe(), planToScreen: planToScreenAt }),
          () => {
            const m = this.controller()?.measure ?? null;
            const gizmo = this.#measureGizmoView;
            return m === null
              ? null
              : {
                  measurements: () => this.measure.measurements(),
                  selectedId: () => this.measure.selectedId(),
                  values: measureValues,
                  controller: m,
                  hoverTools: () => this.#overlay?.toolsId ?? null,
                  gizmo: () => (gizmo === null || this.#measureGizmo?.targetId == null ? null : { id: this.#measureGizmo.targetId, handles: gizmoProbeHandles(gizmo, (q) => controller.projectPoint(q)) }),
                };
          },
          () => this.controller()?.poiScreenPositions() ?? null,
        ),
        model3d: () => this.#probeModel3d(),
        pickAt: (x, y) => this.#probePick(x, y),
        project: (p) => this.controller()?.projectPoint([p.x, p.y, p.z]) ?? null,
        physics: () => this.#probePhysics(),
        physicsTuning: (t) => this.#physics?.setTuning(t),
        aiRun: () => this.#aiLabel.probe(),
        meshRun: () => this.mesh.probe(),
        meshLayer: () => this.mesh.layerProbe(),
        meshTiledRun: () => this.tiled.probe(),
        meshTiledLayer: () => this.#tiledLayer?.probe() ?? null,
        bimLayer: () => this.#bimController?.probe() ?? null,
        hideVolume: () => this.#probeHideVolume(),
        mask: () => this.#probeMask(),
        overlap: () => this.#probeOverlap(),
        maskPano: () => this.#probeMaskPano(),
        maskPanoScreen: (lat, lon) => {
          const pano = this.#panoController?.current ?? null;
          const cam = controller.navigator.camera;
          if (pano === null || cam === null || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
          const { width, height } = controller.viewSize();
          return latLonToScreen(cam, pano, [lat, lon], width, height);
        },
        panoOpen: (imageId) => this.panoView.open(imageId),
        cadConvert: () => {
          const last = this.#cad.lastConvert();
          return {
            installed: cadUsable(this.#cad.status()),
            lastEngine: last === null ? null : last.method === 'native' ? 'native' : last.method === 'reused' ? null : 'wasm',
            lastMethod: last?.method ?? null,
            lastMs: last?.ms ?? null,
            fallback: last?.fallback ?? null,
            badge: this.#cad.badge()?.phase ?? null,
            count: this.#cad.convertCount(),
          };
        },
        plateRun: () => this.#plates.probe(),
        panoView: () => {
          const pc = this.#panoController;
          const cam = controller.navigator.camera;
          return { ...this.panoView.probe(), position: cam === null ? null : [...cam.position], camera: cam === null ? null : { yaw: cam.yaw, pitch: cam.pitch, fov: cam.fov }, cloudVisible: controller.view.root.visible, markers: pc === null ? [] : pc.screenMarkers().map((m) => ({ imageId: m.imageId, x: m.x, y: m.y, r: m.r })), shown: pc === null ? [] : [...pc.shownGroups], occluded: pc === null ? [] : [...pc.occludedGroups], depthImageId: pc?.depthImageId ?? null, depthSphere: pc?.depthSphere ?? false, modelDepth: pc?.modelDepth ?? false, cloudDepth: pc?.cloudDepth ?? false, hover: pc?.hover.id ?? null, hoverSub: pc?.hover.sub ?? null, decor: pc?.hover.decor ?? false, decors: pc?.hover.decors ?? [], subs: pc === null ? [] : pc.screenSubs().map((m) => ({ imageId: m.imageId, x: m.x, y: m.y, r: m.r })), hoverTimes: pc === null ? [] : [...pc.hoverTimes], renderTimes: pc === null ? [] : [...pc.renderTimes], wipe: pc?.wipe ?? null, wipeMs: pc?.wipeMs ?? 0, magnifier: pc?.magnifier ?? null };
        },
        setPanoWipeMs: (ms) => {
          if (this.#panoController !== null && Number.isFinite(ms)) this.#panoController.wipeMs = ms;
        },
        setPanoPrefetchCount: (count) => {
          if (Number.isSafeInteger(count) && count >= 0) this.panoView.prefetchCount = count;
        },
        floorMap: () => {
          const map = this.#floorMap;
          const drawn = map.drawnProbe?.() ?? null;
          return { open: map.open(), state: map.state(), reason: map.reason(), floor: map.shownFloor(), auto: map.choice() === 'auto', floors: map.floors().length, rotation: map.rotation(), northUp: map.northUp(), drawn };
        },
        cloudDisplay: () => this.controller()?.cloudDisplayProbe() ?? null,
        layout: () => {
          const l = this.layout();
          const panes = visibleSlots(l).map((slot) => {
            const p = paneAt(l, slot);
            const r = (this.#hostEl.nativeElement as HTMLElement).querySelector(`[data-testid="layout-pane-${slot}"]`)?.getBoundingClientRect();
            return { slot, kind: p.kind, facing: p.facing, crop: p.crop, x: r?.x ?? 0, y: r?.y ?? 0, width: r?.width ?? 0, height: r?.height ?? 0 };
          });
          return { layout: l, panes, paneOutlines: this.#paneOutlineCount };
        },
        panes3d: () => this.panes3d().map((p) => p.probe()),
        frameTimes: () => (this.controller() === null ? null : [...this.#frameTimes]),
        aiWorkFiles: () => countWorkFiles(),
      });
      let last: number | null = null;
      this.#off.push(
        engine.beforeEachRender(() => {
          const now = performance.now();
          if (last !== null) this.#frameTimes.push(now - last);
          if (this.#frameTimes.length > FRAME_TIMES_MAX) this.#frameTimes.splice(0, this.#frameTimes.length - FRAME_TIMES_MAX);
          last = now;
        }),
      );
    }
  }

  /** パノラマの表示(詳細設計 §21.4.3・§21.4.8)。入力は他の聞き手より先に受ける(window の捕捉の段)。フロアマップの視点を描くたびに写す。 */
  /** POI の名札(詳細設計 §33.8)。ホバー中と選択中の印が描かれていれば、描くたびに画面の位置を写す。題名は PoiService の行から引く。 */
  #startPoiLabels(engine: ViewEngine, controller: SiteViewController): void {
    const place = (): void => {
      const rows = untracked(() => this.poi.rows());
      const wanted: [number | null, 'hover' | 'selected'][] = [
        [untracked(() => this.poi.selectedId()), 'selected'],
        [untracked(() => this.poi.hoverId()), 'hover'],
      ];
      const next: { id: number; x: number; y: number; title: string; state: 'hover' | 'selected' }[] = [];
      for (const [id, state] of wanted) {
        if (id === null || next.some((l) => l.id === id)) continue;
        const at = controller.poiScreenPosition(id);
        const row = rows.find((r) => r.id === id);
        if (at === null || row === undefined || at.x < 0 || at.y < 0 || at.x > engine.width || at.y > engine.height) continue;
        next.push({ id, x: at.x, y: at.y, title: row.title, state });
      }
      const cur = untracked(() => this.poiLabels());
      if (next.length !== cur.length || next.some((l, i) => l.id !== cur[i]!.id || l.x !== cur[i]!.x || l.y !== cur[i]!.y || l.title !== cur[i]!.title || l.state !== cur[i]!.state)) this.poiLabels.set(next);
    };
    this.#off.push(engine.beforeEachRender(place));
    const ref = effect(
      () => {
        this.poi.selectedId();
        this.poi.hoverId();
        this.poi.rows();
        untracked(() => {
          place();
          controller.requestRender();
        });
      },
      { injector: this.#injector },
    );
    this.#off.push(() => ref.destroy());
  }

  /** POIツールの位置登録モード(詳細設計 §26.7)。Ctrl+クリック(4 px 以内)とダブルクリックで点を拾い、拾った点に印を出す。 */
  #startLocate(engine: ViewEngine, controller: SiteViewController, canvas: HTMLCanvasElement): void {
    const DRAG_PX = 4;
    let down: { x: number; y: number } | null = null;
    const local = (e: MouseEvent): { x: number; y: number } => {
      const r = canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const active = (): boolean => this.poiTools.locate() && !controller.panoOn && (controller.measure === null || controller.measure.snapshot().kind === null);
    const pickAt = (p: { x: number; y: number }): void => {
      const hit = controller.pickAt(p.x, p.y);
      if (hit !== null) this.poiTools.pick([hit.point[0], hit.point[1], hit.point[2]]);
    };
    const onDown = (e: PointerEvent): void => {
      if (!active() || e.button !== 0 || !(e.ctrlKey || e.metaKey)) return;
      down = local(e);
      // 同じ操作の見回しを止める。
      e.stopImmediatePropagation();
      e.preventDefault();
    };
    const onUp = (e: PointerEvent): void => {
      const d = down;
      down = null;
      if (d === null || !active()) return;
      e.stopImmediatePropagation();
      const p = local(e);
      if (Math.hypot(p.x - d.x, p.y - d.y) <= DRAG_PX) pickAt(p);
    };
    const onDouble = (e: MouseEvent): void => {
      if (!active()) return;
      e.preventDefault();
      pickAt(local(e));
    };
    canvas.addEventListener('pointerdown', onDown, true);
    canvas.addEventListener('pointerup', onUp, true);
    canvas.addEventListener('dblclick', onDouble, true);
    this.#off.push(() => {
      canvas.removeEventListener('pointerdown', onDown, true);
      canvas.removeEventListener('pointerup', onUp, true);
      canvas.removeEventListener('dblclick', onDouble, true);
    });
    const place = (): void => {
      const point = untracked(() => this.poiTools.picked());
      const next = point === null ? null : controller.projectPoint(point);
      const cur = untracked(() => this.locateMarker());
      if (next === null ? cur !== null : cur === null || cur.x !== next.x || cur.y !== next.y) this.locateMarker.set(next === null || next.x < 0 || next.y < 0 || next.x > engine.width || next.y > engine.height ? null : next);
    };
    this.#off.push(engine.beforeEachRender(place));
    const ref = effect(
      () => {
        this.poiTools.picked();
        untracked(() => {
          place();
          controller.requestRender();
        });
      },
      { injector: this.#injector },
    );
    this.#off.push(() => ref.destroy());
  }

  /**
   * POI のダブルクリックで見えるパノラマへ移る(詳細設計 §39.4)。点群の表示の印のダブルクリックをここで受け(パノラマの表示の間は
   * PanoViewController の poiDouble が受ける)、POIツールの行のダブルクリックと同じく PoiService.jump を呼ぶ。
   */
  #startPoiJump(controller: SiteViewController, canvas: HTMLCanvasElement): void {
    this.poi.setJump((id) =>
      void jumpToPoi(
        {
          location: (poiId) => {
            const loc = this.poi.list()?.pois.find((p) => p.id === poiId)?.location ?? null;
            return loc === null || isUnregistered(loc) ? null : loc;
          },
          panos: () => this.panoView.panos(),
          canEnter: () => this.panoView.canEnter(),
          inPano: () => this.panoView.kind() === 'pano',
          open: (imageId, target) => this.panoView.open(imageId, { target }),
          back: () => this.panoView.back(),
          focus: (poiId) => this.poi.focus(poiId),
          judge: (from, to) => sightLine(controller.view.drawnNodes(), from, to),
          notices: this.#notices,
        },
        id,
      ),
    );
    const onDouble = (e: MouseEvent): void => {
      if (controller.panoOn || !controller.inputEnabled || this.poiTools.locate() || this.measure.tool() !== null) return;
      const r = canvas.getBoundingClientRect();
      const id = controller.poiIdAt(e.clientX - r.left, e.clientY - r.top);
      if (id === null) return;
      e.preventDefault();
      this.poi.jump(id);
    };
    canvas.addEventListener('dblclick', onDouble);
    this.#off.push(() => {
      canvas.removeEventListener('dblclick', onDouble);
      this.poi.setJump(null);
    });
  }

  #startPano(engine: ViewEngine, controller: SiteViewController, canvas: HTMLCanvasElement): void {
    const pano = new PanoViewController({
      engine,
      overlay: this.markCanvas().nativeElement,
      magnifier: this.magnifierCanvas().nativeElement,
      // 拡大鏡の入切と、点群の表示(平行投影を含む)でも出すこと(機能設計 §12.18.5)。
      magnifierOn: () => this.#settings.settings().measureDisplay.magnifier,
      site: controller,
      events: {
        pick: (id) => void this.panoView.open(id),
        back: () => this.panoView.back(),
        visit: (id) => this.panoView.visit(id),
        poiPointer: (note) => controller.panoPoiPointer(note),
        poiDouble: (x, y) => {
          const id = controller.poiIdAt(x, y);
          if (id !== null) this.poi.jump(id);
        },
        // パノラマの表示の右クリックのメニュー(機能設計 §20.3.9)。当たりは奥行きの画像の面。3D モデルを置けるときだけ開き、「パノラマで見る」は出さない。
        menu: (x, y, hit) => {
          // セッション・よそのセッション(パノラマのマスク)の間はメニューを開かない(詳細設計 §62.22・§62.28.7)。
          if (this.hide.busySession()) return;
          const place = this.canPlace();
          const clear = hit !== null && this.hide.canStart() ? hit : null;
          // 「現在のビューを保存」はいつも出すので、サイトを開いていればメニューを開く(詳細設計 §70.10)。
          this.menu.set({ x, y, hit, place, clear });
        },
        // スペースクリアを置く前のクリックは当たりの面の点で置く(詳細設計 §62.18)。
        surfaceClick: (_x, _y, hit) => {
          if (!this.hide.placing() || hit === null) return false;
          this.hide.place(hit.point, hit.normal ?? null);
          return true;
        },
        closeMenu: () => this.closeMenu(),
        // canvas の押下はこの部品が window の捕捉の段で止め、ポップオーバーの外クリックの受けへ届かないので、ここで閉じる(詳細設計 §68.10)。
        pressed: () => {
          this.panoAdjustOpen.set(false);
          this.displayOpen.set(false);
        },
        // Escape も同じく止められるので、開いているポップオーバーを閉じるだけにする(パノラマの表示のまま)。
        escape: () => {
          if (!this.panoAdjustOpen()) return false;
          this.panoAdjustOpen.set(false);
          return true;
        },
      },
      menuOpen: () => this.menu() !== null,
      // 計測の道具・体積の計測・メッシュ化の面の選択・3D モデルの再配置・AI のラベル付けの印の選びの間は、点群の表示の印を受けない(機能設計 §20.3.7)。
      blocked: () => this.panoView.blocked() || this.measure.tool() !== null || this.#scene.mode() === 'relocate' || (this.#aiLabel.targetMode() === 'selected' && this.#aiLabel.section().editable),
      // 3D モデルの再配置のモードの間は、パノラマの表示の印も当たりにしない(機能設計 §20.3.5)。
      relocating: () => this.#scene.mode() === 'relocate',
      // パノラマの奥行きが届いたら POI(visibility_check)の隠れを並べ直す(詳細設計 §21.4.16)。
      poisChanged: () => controller.refreshPois(),
    });
    this.#panoController = pano;
    controller.setPanoHidden((p, bias) => pano.panoHidden(p, bias));
    // パノラマの表示の再配置は奥行きの画像の面を拾う(詳細設計 §21.4.4)。
    controller.setPanoSurface((x, y) => pano.surfaceAt(x, y));
    // ロケーションマーカーの遮蔽の入切(設定 markerOcclusion。詳細設計 §21.4.16)。
    const ref = effect(
      () => {
        const on = this.#settings.settings().markerOcclusion;
        untracked(() => pano.setOcclusion(on));
      },
      { injector: this.#injector },
    );
    this.#off.push(() => ref.destroy());
    this.#off.push(pano.attach(canvas, window));
    this.panoView.attachView(pano);
    this.#off.push(engine.beforeEachRender(() => this.#floorMap.camera.set(controller.navigator.camera)));
  }

  /** データセットの表示名(パノラマの表示の左上の札)。 */
  protected datasetLabel(id: number): string {
    return this.site.datasets().find((d) => d.id === id)?.label ?? String(id);
  }

  /** メッシュ化の層と面の選択(詳細設計 §17.5.4・§17.5.5)。選択のモードの間、左クリックは面の選択で、見回しは 4 px より動かしたときだけ。 */
  #startMesh(engine: ViewEngine, controller: SiteViewController, canvas: HTMLCanvasElement): void {
    const mc = new MeshController({
      scene: engine.scene,
      renderer: engine.renderer,
      requestRender: () => engine.requestRender(),
      cloudRoot: controller.view.root,
      pickQuery: (x, y) => controller.pickQuery(x, y),
      camera: () => engine.camera,
      size: () => ({ width: engine.width, height: engine.height }),
    });
    this.meshController.set(mc);
    this.mesh.attachReader(controller.view);
    this.mesh.attachView(mc);
    // タイル化したモデルの層(詳細設計 §19.5.3)。描く前に毎フレーム段の入れ替えを進める。
    const tiledLayer = new TiledLayer({
      scene: engine.scene,
      requestRender: () => engine.requestRender(),
      camera: () => engine.camera,
      fetch: (tile, level) => {
        const work = this.tiled.work();
        return work === null ? Promise.resolve({ ok: false, error: { kind: 'aborted' } }) : this.#tiledApi.meshTiledTileGlb({ workId: work.workId, tile, level });
      },
      createParser: () => workerParser(new Worker(new URL('../view/mesh-tiled/tile-glb.worker.ts', import.meta.url), { type: 'module' })),
      cloudLoading: () => controller.view.pendingUploads > 0,
      now: () => performance.now(),
    });
    this.#tiledLayer = tiledLayer;
    this.tiled.attachReader(controller.view);
    this.tiled.attachView(tiledLayer);
    this.#off.push(engine.beforeEachRender(() => tiledLayer.frame()));
    // 遮蔽 ON の間、メッシュ・タイル化したモデルの面はロケーションマーカーを寄せ無しの深度で隠す(詳細設計 §21.4.16)。
    this.#off.push(engine.registerOccluder(mc.layer.root), engine.registerOccluder(tiledLayer.root));
    const DRAG_PX = 4;
    let down: { x: number; y: number; rect: boolean } | null = null;
    const local = (e: PointerEvent): { x: number; y: number } => {
      const r = canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const onDown = (e: PointerEvent): void => {
      if (!this.mesh.selecting() || e.button !== 0) return;
      const p = local(e);
      down = { ...p, rect: e.altKey };
      if (e.altKey) {
        // 矩形の選択の間は見回さない。
        e.stopImmediatePropagation();
        e.preventDefault();
      }
    };
    const onMove = (e: PointerEvent): void => {
      if (down === null || !down.rect) return;
      const p = local(e);
      this.meshRect.set({ x: Math.min(down.x, p.x), y: Math.min(down.y, p.y), w: Math.abs(p.x - down.x), h: Math.abs(p.y - down.y) });
      e.stopImmediatePropagation();
    };
    const onUp = (e: PointerEvent): void => {
      const d = down;
      down = null;
      if (d === null || !this.mesh.selecting()) return;
      const p = local(e);
      const mode = e.shiftKey ? 'add' : e.ctrlKey || e.metaKey ? 'remove' : 'replace';
      if (d.rect) {
        this.meshRect.set(null);
        e.stopImmediatePropagation();
        this.mesh.selectFaces(mc.facesInRect({ x0: d.x, y0: d.y, x1: p.x, y1: p.y }), mode === 'replace' ? 'replace' : mode);
        return;
      }
      if (Math.hypot(p.x - d.x, p.y - d.y) > DRAG_PX) return;
      this.mesh.selectFaces(mc.connectedFaces(p.x, p.y, this.mesh.deleted()), mode);
    };
    const onKey = (e: KeyboardEvent): void => {
      if (!this.mesh.selecting() || this.mesh.result() === null) return;
      const t = e.target as HTMLElement | null;
      if (t !== null && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (e.key === 'Delete') this.mesh.deleteFaces();
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') this.mesh.undo();
      else if (e.key === 'Escape' && this.mesh.comparing() === null) this.mesh.clearSelection();
      else return;
      e.preventDefault();
    };
    canvas.addEventListener('pointerdown', onDown, true);
    canvas.addEventListener('pointermove', onMove, true);
    canvas.addEventListener('pointerup', onUp, true);
    window.addEventListener('keydown', onKey);
    this.#off.push(() => {
      canvas.removeEventListener('pointerdown', onDown, true);
      canvas.removeEventListener('pointermove', onMove, true);
      canvas.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('keydown', onKey);
    });
  }

  /** 3D モデルの層とコントローラを載せる(詳細設計 §14.6・§14.7)。 */
  #startModel3d(engine: ViewEngine, controller: SiteViewController): void {
    const layer = new Model3dLayer(engine);
    this.#modelLayer = layer;
    this.#adapter.attach(layer);
    this.#collision?.attachView({ fitSphere: (center, radius) => controller.fitSphere(center, radius) });
    const settings = (): ReturnType<SettingsService['settings']>['model3d'] => this.#settings.settings().model3d;
    // 部材の重ね(詳細設計 §18.5.5・§18.5.6)。選択はモデルと部材で 1 つにし、ギズモは Model3dController のものを使う。
    const bim = this.#bim;
    const labels = this.#labels;
    const bc = new BimController({
      scene: engine.scene,
      requestRender: () => engine.requestRender(),
      drawnNodeEntries: () => controller.view.drawnNodeEntries(),
      setOverlay: (overlay) => labels.setOverlay(overlay),
      fitSphere: (center, radius) => controller.fitSphere(center, radius),
      lookFrom: (position, target) => void controller.flyToPlate({ position, target, up: [0, 0, 1] }),
      select: (id) => bim.select(id),
      move: (id, params) => void bim.change(id, 'move', params),
      setSplitPlane: (patch) => void bim.setSplitPlane(patch),
    });
    this.#bimController = bc;
    // 遮蔽 ON の間、オブジェクトの重ねの不透明な面はロケーションマーカーを寄せ無しの深度で隠す(詳細設計 §21.4.16)。
    this.#off.push(engine.registerOccluder(bc.objectLayer.root));
    bim.attachReader(controller.view);
    bim.attachView(bc);
    const physics = this.#physics;
    const m3d = new Model3dController({
      bim: bc,
      ...(physics === null ? {} : { physics }),
      site: controller,
      layer,
      scene: this.#scene,
      events: {
        openMenu: (x, y, hit) => {
          const place = this.canPlace();
          // スペースクリアの項目は点群の源だけで拾う(3D モデルの面には置かない。詳細設計 §62.22)。
          const query = controller.pickQuery(x, y);
          const cloud = query === null ? null : pickNearest([controller.cloudPickable], query);
          // 置く向きの面の法線はメニューを開いた時点で当てはめて控える(選ぶまでにカーソルはメニューへ動く。詳細設計 §62.22)。
          const fit = query === null || cloud === null ? null : fitPlaneAt(controller.view.drawnNodes(), query, cloud.point).normal;
          const clear = cloud !== null && this.hide.canStart() ? { ...cloud, ...(fit === null ? {} : { normal: fit }) } : null;
          // 「現在のビューを保存」はいつも出すので、サイトを開いていればメニューを開く(詳細設計 §70.10)。
          this.menu.set({ x, y, hit, place, clear });
        },
        closeMenu: () => this.menu.set(null),
        planeFitFailed: () => this.#notices.report(NOTICE_VIEW, 'planeFitFailed', 1),
      },
      drawnNodes: () => controller.view.drawnNodes(),
      // 計測の道具を選んでいる間はギズモを隠して当たりを無効にし、選択とメニューも計測へ譲る(機能設計 §13.11.3)。
      // 描画の間も計測の道具と同じく退かせる(詳細設計 §69.9)。
      measureTool: () => this.measure.tool() !== null || this.#draw.active(),
      // スペースクリアのセッションの間はギズモの当たりの押下だけを受ける(ギズモは出したまま。詳細設計 §62.22)。
      gizmoOnly: () => this.hide.editing(),
      menuOpen: () => this.menu() !== null,
      relocation: () => this.#ui.relocation(),
      scaleLocked: () => this.#ui.scaleLocked(),
      simultaneous: () => settings().simultaneous,
      moveWithRotate: () => settings().gizmoMoveWithRotate,
      selectionBox: () => (settings().selectionBox.visible ? { color: settings().selectionBox.color, opacity: settings().selectionBox.opacity } : null),
    });
    this.#model3d = m3d;
    this.#ui.focus = (id) => m3d.focusModel(id);
    // 変形の関節は層のロボットから読み、動かした値を場面へ写す(詳細設計 §14.8.6)。
    this.#ui.joints = (id) => m3d.urdfJoints(id);
    this.#ui.setJoint = (id, name, value) => m3d.setUrdfJoint(id, name, value);
    this.#off.push(controller.useModel3d(m3d), m3d.attach(this.canvas().nativeElement, window));
    // 3D 表示ができる前に読み込み済みのモデルは無い(ModelLoadService は層が無いあいだ捨てる)。行の状態を層へ写す。
    m3d.syncLayer();
  }

  /** 描画の層とコントローラを載せる(詳細設計 §69.9)。持ち手は列の先頭、取っ手は描く前に置き直す。保存は配置ダイアログの型 draw で開く。 */
  #startDraw(engine: ViewEngine, controller: SiteViewController): void {
    const layer = new DrawLayer(engine.scene, () => controller.camera);
    const draw = new DrawController({
      camera: () => controller.navigator.camera,
      size: () => controller.viewSize(),
      pickAt: (x, y) => controller.pickAt(x, y),
      normalAt: (x, y, hit) => {
        const query = controller.pickQuery(x, y);
        if (hit.source !== 'cloud') return hit.normal ?? null;
        return query === null ? null : fitPlaneAt(controller.view.drawnNodes(), query, hit.point).normal;
      },
      layer,
      requestRender: () => controller.requestRender(),
      changed: (state, reject) => this.#draw.changed(state, reject),
      cursorChanged: () => controller.applyDrawCursor(),
    });
    this.#draw.openSave = (r) => this.placeRequest.set({ type: 'draw', ...r });
    this.#draw.attach(draw);
    this.#off.push(controller.useDraw(draw), engine.beforeEachRender(() => draw.prepareFrame()), () => {
      this.#draw.attach(null);
      this.#draw.openSave = null;
      layer.dispose();
    });
  }

  /**
   * スペースクリアのセッションの持ち手・ハンドルの層・ギズモを載せる(詳細設計 §62.8・§62.18・§62.19)。
   * ギズモは 3D モデルの調停の実体を借りず別に作り、その root を 3D モデルの層の overlay へ足す(光源と描く順を共有する)。
   */
  #startHideSession(engine: ViewEngine, controller: SiteViewController): void {
    const hide = this.hide;
    const layer = new HideHandleLayer(engine.scene);
    const gizmo = new TransformGizmo();
    gizmo.root.name = 'sv-hide-volume-gizmo';
    this.#modelLayer?.overlay.add(gizmo.root);
    const input = new HideSessionInput({
      session: () => hide.session(),
      setShape: (shape, notice) => hide.setShape(shape, notice),
      reject: (notice) => hide.reject(notice),
      selectVertex: (i) => hide.selectVertex(i),
      place: (p, normal) => hide.place(p, normal),
      removeSelected: () => hide.removeSelected(),
      camera: () => controller.camera,
      size: () => controller.viewSize(),
      pickQuery: (x, y) => controller.pickQuery(x, y),
      project: (p) => controller.projectPoint(p),
      // パノラマの表示の間は今のパノラマの奥行きの画像の面で拾う(詳細設計 §62.18・§21.4.4)。
      groundPickable: () => controller.groundPickable,
      drawnNodes: () => controller.view.drawnNodes(),
      gizmo,
      // 2D フロアマップのドラッグの間は押下を取らず隅の取っ手を消す(詳細設計 §62.27.4)。
      mapDragging: () => hide.mapDrag() !== null,
      // 3D モデルと同じ設定「移動のギズモに水平の回転を出す」(詳細設計 §62.17.4)。
      moveWithRotate: () => this.#settings.settings().model3d.gizmoMoveWithRotate,
      layer,
      // 選んでいる 3D モデルのギズモに当たれば押下を 3D モデルへ渡す(詳細設計 §62.18 の順 2)。
      otherGizmoHit: (x, y) => this.#model3d?.gizmoHitAt(x, y) ?? false,
      planeFitFailed: () => this.#notices.report(NOTICE_VIEW, 'planeFitFailed', 1),
      requestRender: () => controller.requestRender(),
    });
    this.#hideInput = input;
    this.#hideGizmo = gizmo;
    this.#hideHandles = layer;
    this.#off.push(controller.useHideSession(input), engine.beforeEachRender(() => input.prepareFrame()), () => {
      this.#hideInput = null;
      this.#hideGizmo = null;
      this.#hideHandles = null;
      gizmo.dispose();
      layer.dispose();
    });
  }

  /**
   * パノラマのマスクの持ち手と層を載せる(詳細設計 §73.23.1)。持ち手はパノラマの表示の持ち手の列の先頭(計測のギズモ・スペースクリアより先)。
   * 描くたびに溜めたドラッグを当て、層へ今の状態を渡す(層は中身が替わったときだけ作り直す)。状態が替わったら描き直しを頼む。
   */
  #startPanoMask(engine: ViewEngine, controller: SiteViewController): void {
    const pano = this.#panoController;
    if (pano === null) return;
    const input = new PanoMaskInput({
      session: () => this.mask.panoSession(),
      pano: () => pano.current,
      camera: () => controller.navigator.camera,
      size: () => controller.viewSize(),
      requestRender: () => controller.requestRender(),
    });
    const ref = effect(
      () => {
        const s = this.mask.panoSession();
        s?.draft();
        s?.shape();
        s?.mode();
        s?.selected();
        s?.away();
        this.mask.effectiveMasks2d();
        this.mask.outlined();
        this.mask.hoverId();
        this.#maskPreview.panoMaskFill();
        untracked(() => controller.requestRender());
      },
      { injector: this.#injector },
    );
    this.#off.push(
      controller.usePanoMask(input),
      engine.beforeEachRender(() => {
        input.frame();
        pano.maskLayer.update(
          input.layerState({ masks: this.mask.effectiveMasks2d(), outlined: this.mask.outlined(), hoverId: this.mask.hoverId(), fill: this.#maskPreview.panoMaskFill() }),
        );
      }),
      () => ref.destroy(),
    );
  }

  /**
   * 選んだ計測の全体の移動・水平の回転のギズモを載せる(詳細設計 §13.18.2)。ギズモは別に作り、その root を 3D モデルの層の overlay へ足す(スペースクリアと同じ)。
   * 出すのは、選んだ計測の表示を入れていて、計測の道具を選んでいない間だけ。
   */
  #startMeasureGizmo(engine: ViewEngine, controller: SiteViewController): void {
    const m = controller.measure;
    if (m === null) return;
    const gizmo = new TransformGizmo();
    gizmo.root.name = 'sv-measure-gizmo';
    this.#modelLayer?.overlay.add(gizmo.root);
    const input = new MeasureGizmoInput({
      gizmo,
      target: () => {
        const s = this.measure.selected();
        return s !== null && s.visible && !m.active && this.hide.session() === null ? s : null;
      },
      camera: () => controller.camera,
      size: () => controller.viewSize(),
      // 地図も動かしている写しを描く(詳細設計 §13.21.2)。
      preview: (x) => {
        m.setPreview(x);
        this.measure.previewChanged(x);
      },
      commit: (x) => this.measure.update(x),
      requestRender: () => controller.requestRender(),
    });
    this.#measureGizmo = input;
    this.#measureGizmoView = gizmo;
    this.#off.push(controller.useMeasureGizmo(input), engine.beforeEachRender(() => input.prepareFrame()), () => {
      this.#measureGizmo = null;
      this.#measureGizmoView = null;
      gizmo.dispose();
    });
  }

  #measureGizmo: MeasureGizmoInput | null = null;
  #measureGizmoView: TransformGizmo | null = null;

  #hideInput: HideSessionInput | null = null;
  #hideGizmo: TransformGizmo | null = null;
  #hideHandles: HideHandleLayer | null = null;

  /** スペースクリアの試験の口(詳細設計 §62.14.8・§62.23・§62.24.9)。3D 表示が無ければ null。 */
  #probeHideVolume(): HideVolumeProbe | null {
    const controller = this.controller();
    if (this.#engine === null || controller === null) return null;
    const s = this.hide.session();
    const input = this.#hideInput;
    const shape = s?.shape ?? null;
    const panelSettings = this.#settings.settings().panels;
    const p = panelSettings.hideVolume;
    const right = panelSettings.right;
    // 埋め込みの区画は客のセッションなら客の区画(詳細設計 §62.28.5)。
    const shown = s === null ? null : p.dock === 'float' ? 'float' : right.open && right.section === (this.hide.guest()?.section ?? 'hideVolume') ? 'embed' : null;
    const gizmo = this.#hideGizmo;
    return {
      outlines: this.#hideOutline.probe(),
      preview: this.#hideOutline.probePreview(),
      session:
        s === null
          ? null
          : {
              kind: s.kind,
              targetId: s.targetId,
              placed: shape !== null,
              mode: s.mode,
              space: s.space,
              shape: shape?.kind ?? null,
              // 頂点・下・上は局所、points・modelOrigin・boxCenter は向きを掛けたサイト座標(詳細設計 §62.23)。
              origin: shape?.origin ?? null,
              orientationDeg: shape?.orientationDeg ?? null,
              vertices: shape === null ? [] : shape.vertices.map(([x, y]) => [x, y] as const),
              bottom: shape?.bottom ?? null,
              top: shape?.top ?? null,
              points: shape === null ? [] : hideOutlinePoints(shape).points,
              modelOrigin: shape === null ? null : hideModelOrigin(shape).site,
              boxCenter: shape === null ? null : hideBoxCenter(shape).site,
              level: s.relocation.levelHorizontal,
              name: s.name,
              selected: s.selected,
              saveBlock: hideSaveBlock(s),
              notice: s.notice,
              shortcutsEnabled: hideShortcutBlock(s) === null,
              topFill: input?.topFill ?? false,
              dragging: input?.dragKind ?? null,
            },
      handles: (input?.handles ?? []).map((h) => ({ kind: h.kind, face: h.face, index: h.index, x: h.x, y: h.y, selected: h.selected })),
      grip: (() => {
        const g = input?.grip ?? null;
        return g === null ? null : { face: g.face, index: g.index, hovered: g.hovered, vertical: { x: g.vertical.x, y: g.vertical.y }, rotate: { x: g.rotate.x, y: g.rotate.y } };
      })(),
      gizmoHandles: gizmo === null ? [] : gizmoProbeHandles(gizmo, (q) => controller.projectPoint(q)),
      proxy: (() => {
        const pose = input?.proxyPose() ?? null;
        return pose === null ? null : { position: pose.position, orientationDeg: pose.orientationDeg };
      })(),
      plate: this.#hideHandles?.probe().plate ?? false,
      axes: this.#hideHandles?.probe().axes ?? false,
      hoverId: this.hide.hoverId(),
      panel: { dock: p.dock, x: p.x, y: p.y, width: p.width, embedHeight: p.embedHeight, shown },
      fill: this.#hideOutline.probeFill(),
      points: { ...this.hide.pointDisplay(), blocked: pointDisplayBlock(this.panoView.kind()), applied: controller.view.hideEditApplied },
    };
  }

  /** マスクの試験の口(詳細設計 §73.6.3)。3D 表示が無ければ null。 */
  #probeMask(): MaskProbe | null {
    if (this.#engine === null || this.controller() === null) return null;
    return {
      status: this.mask.status(),
      rows: this.mask.rows().map((r) => ({ id: r.id, name: r.name, summary: maskRowSummary(r), readable: r.shape !== null, outlined: this.mask.outlined().has(r.id) })),
      masks2dCount: this.mask.masks2dCount(),
      editing: this.mask.editing(),
      hoverId: this.mask.hoverId(),
      outlines: this.#maskOutline.probe(),
      preview: this.#maskOutline.probePreview(),
      service: this.#maskPreview.serviceState(),
      counts: [...this.#maskPreview.counts()].map(([id, c]) => ({ id, kind: c.kind, done: c.kind === 'done' ? c.total : c.done, total: c.total, found: [...c.found], unreadable: c.unreadable })),
      panoPreview: this.#maskPreview.probePano(),
      overlay: this.#maskPreview.probeOverlay(),
      cloudPreview: { ...this.#maskPreview.probeCloud(), applied: this.controller()?.view.maskJudgeApplied ?? false },
    };
  }

  /** 重なりの整理の試験の口(詳細設計 §74.5.4)。3D 表示が無ければ null。 */
  #probeOverlap(): CloudOverlapProbe | null {
    const c = this.controller();
    if (this.#engine === null || c === null) return null;
    return { ...this.overlap.probe(), ...c.view.overlapStats };
  }

  /** パノラマの 2D マスクの試験の口(詳細設計 §73.25)。3D 表示が無ければ null。 */
  #probeMaskPano(): MaskPanoProbe | null {
    if (this.#engine === null || this.controller() === null) return null;
    const s = this.mask.panoSession();
    const draft = s?.draft() ?? null;
    const points = draft === null ? 0 : draft.kind === 'polygon' ? draft.points.length : draft.phase === 'corner' ? 1 : 0;
    return {
      panos: this.panoView.panos().map((p) => p.imageId),
      masks: this.mask.masks2d().map((m) => ({ id: m.id, name: m.mask.name ?? null, imageId: m.imageId, shape: m.mask.shape })),
      session:
        s === null
          ? null
          : { kind: s.kind, tool: s.start.tool, imageId: s.imageId(), points, shape: s.shape(), mode: s.mode(), notice: s.notice(), away: s.away(), saveBlock: s.saveBlock() },
    };
  }

  // ---- メニュー(機能設計 §13.11.1) ----

  /** 投影を切り替えて保存する(機能設計 §53.5)。 */
  /** 向きのボタン: クロップ中に一人称なら、箱の周りを回れるようカメラの種類もオービットへ替える(機能設計 §45.3。2026-11-06)。 */
  protected orientAt(b: OrientButton): void {
    this.#presets.interrupt();
    if (this.crop.viewBox() !== null && !this.dollhouse.isOrbit()) this.dollhouse.setCamera('orbit');
    this.controller()?.orient(b);
  }

  /** 固定のボタン: 押している 1 つなら解き、そうでなければその固定へ入る(機能設計 §60.3)。 */
  protected toggleViewLock(lock: Exclude<ViewLock, 'none'>): void {
    this.#presets.interrupt();
    this.controller()?.setViewLock(this.viewLock() === lock ? 'none' : lock);
  }

  /** 帯の「視点の操作」のボタン: フローティングの ON / OFF を反転して保存する(詳細設計 §58.17.3)。 */
  protected toggleViewOps(): void {
    void this.#settings.patch({ panels: { viewOps: { open: !this.viewOpsOpen() } } });
  }

  /** プライマリの帯の下端を読む(中央パネルの上端からの px)。帯が無ければ何もしない。 */
  #measureBand(): void {
    const tools = this.tools()?.nativeElement;
    if (tools === undefined) return;
    const bottom = Math.round(tools.getBoundingClientRect().bottom - (this.#hostEl.nativeElement as HTMLElement).getBoundingClientRect().top);
    if (bottom !== this.#bandBottom()) this.#bandBottom.set(bottom);
  }

  /** 「視点の操作」のパネルの選択肢を押した(今までの帯のボタンと同じ処理。詳細設計 §58.17)。 */
  protected viewOp(id: string): void {
    const op = parseViewOp(id);
    if (op.kind === 'orient') this.orientAt(op.orient);
    else if (op.kind === 'lock') this.toggleViewLock(op.lock);
    else if (id === 'view-orbit') this.dollhouse.setCamera(this.dollhouse.isOrbit() ? 'firstPerson' : 'orbit');
    else if (id === 'view-projection') this.setProjection(this.ortho() ? 'perspective' : 'ortho');
  }

  protected setProjection(projection: CloudProjection): void {
    void this.#settings.patch({ projection });
  }

  protected closeMenu(): void {
    if (this.menu() === null) return;
    this.menu.set(null);
    this.#model3d?.menuSelected();
  }

  protected menuChosen(item: ViewMenuItem): void {
    const m = this.menu();
    this.closeMenu();
    if (m === null) return;
    const point = m.hit === null ? null : { x: m.hit.point[0], y: m.hit.point[1], z: m.hit.point[2] };
    // 簡易物理の手がかり(当たりの点・源・法線・視線の向き。詳細設計 §65.15.1)。
    const hint = m.hit === null ? undefined : this.#dropHint(m.x, m.y, m.hit);
    if (item === 'savePreset') {
      // 現在のビューを保存: 保存パネルを開き、埋め込みなら右パネルのビュープリセットの区画を出す(詳細設計 §70.10)。
      if (this.#presets.openCreate() && this.#settings.settings().panels.viewPreset.dock === 'embed') void this.#settings.patch({ panels: { right: { open: true, section: 'viewPreset' } } });
    } else if (item === 'hideVolume') {
      // スペースクリアを追加: 点群の当たりを中心に矩形を置いて始め、埋め込みなら右パネルの区画を出す(詳細設計 §62.22)。
      if (m.clear === null) return;
      this.hide.startCreate(m.clear.point, m.clear.normal ?? null);
      if (this.hide.editing() && this.#settings.settings().panels.hideVolume.dock === 'embed') void this.#settings.patch({ panels: { right: { open: true, section: 'hideVolume' } } });
    } else if (item === 'mask') {
      // マスクを追加: スペースクリアと同じ当たりで始め、埋め込みなら右パネルの区画「マスク」を出す(詳細設計 §73.6.2)。
      if (m.clear === null || !maskMenuShown(m.clear, this.mask.canEdit())) return;
      this.mask.startCreate(m.clear.point, m.clear.normal ?? null);
      if (this.mask.editing() && this.#settings.settings().panels.hideVolume.dock === 'embed') void this.#settings.patch({ panels: { right: { open: true, section: 'mask' } } });
    } else if (item === 'drawPolygon' || item === 'drawRect') {
      // 描画を始める(詳細設計 §69.9)。計測の道具を選んでいれば外す。
      if (this.measure.tool() !== null) this.measure.tool.set(null);
      this.#draw.start(item === 'drawRect' ? 'rect' : 'polygon');
    } else if (item === 'load') {
      if (point === null) return;
      this.#openFilePicker(point, hint);
    } else {
      this.#placeFromLibrary(this.#library.selectedId(), point, hint);
    }
  }

  /** 配置のクリックの当たりを落とす手がかりにする。点群の当たりの法線は再配置の選択面に合わせると同じ fitPlaneAt で求め、メッシュとパノラマの面の当たりは持っている法線を使う(詳細設計 §65.8)。 */
  #dropHint(x: number, y: number, hit: PickHit): DropHint | undefined {
    const controller = this.controller();
    const query = controller?.pickQuery(x, y) ?? null;
    if (controller === null || query === null) return undefined;
    const normal = hit.source === 'cloud' ? fitPlaneAt(controller.view.drawnNodes(), query, hit.point).normal : (hit.normal ?? null);
    return { point: hit.point, source: hit.source === 'mesh' ? 'mesh' : 'cloud', normal, view: query.ray.direction };
  }

  #openFilePicker(position: Point3, hint?: DropHint): void {
    this.#pickPosition = position;
    this.#pickHint = hint;
    this.fileInput().nativeElement.click();
  }

  protected filePicked(e: Event): void {
    const el = e.target as HTMLInputElement;
    const file = el.files?.[0];
    el.value = '';
    const position = this.#pickPosition;
    const hint = this.#pickHint;
    this.#pickPosition = null;
    this.#pickHint = undefined;
    if (file === undefined || position === null) return;
    const rejected = rejectPickedModelFile(file);
    if (rejected !== null) {
      this.#notices.report(NOTICE_VIEW, rejected, 1);
      return;
    }
    this.placeRequest.set({ type: 'local', file, position, ...(hint === undefined ? {} : { hint }) });
  }

  /** ライブラリのアイテムを置く。選んでいない・見つからないときは警告して終える(REQ-102)。点が無ければ点もモデルも無い旨を知らせる。 */
  #placeFromLibrary(itemId: string | null, point: Point3 | null, hint?: DropHint): void {
    const item = itemId === null ? null : (this.#library.items().find((i) => i.id === itemId) ?? null);
    if (item === null) {
      this.#notices.report(NOTICE_VIEW, 'noLibraryItem', 1);
      return;
    }
    if (point === null) {
      this.#notices.report(NOTICE_VIEW, 'noTarget', 1);
      return;
    }
    this.placeRequest.set({ type: 'library', item, position: point, ...(hint === undefined ? {} : { hint }) });
  }

  // ---- ドロップ(機能設計 §13.11.2) ----

  /**
   * 計測の種類を数字のキーで選ぶ(機能設計 §12.16.2)。サイトを開いていて、ダイアログ・確認が出ておらず、体積の計測の間でなく、入力欄・選択欄・スライダにフォーカスが無いときだけ受ける。
   * 押したままのくり返しは受けない(巡る種類が飛ばないように)。
   */
  protected measureShortcut(e: KeyboardEvent): void {
    if (e.repeat || !this.measure.open() || this.volume.measuring()) return;
    if (this.#instances.dialog() !== null || this.volume.confirm() !== null || this.measure.confirm() !== null || this.placeRequest() !== null) return;
    const el = e.target as { tagName?: unknown; type?: unknown; isContentEditable?: unknown } | null;
    const focus = el !== null && typeof el === 'object' && typeof el.tagName === 'string' ? focusKind({ tagName: el.tagName, type: typeof el.type === 'string' ? el.type : undefined, isContentEditable: el.isContentEditable === true }) : 'none';
    if (focus === 'text' || focus === 'select' || focus === 'slider') return;
    // Ctrl+C・Ctrl+V で選んだ計測を写して貼る(機能設計 §12.18.2)。貼るのは置いている途中・ドラッグの間でないときだけ。
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.code === 'KeyC' || e.code === 'KeyV')) {
      const m = this.controller()?.measure ?? null;
      if (e.code === 'KeyC') {
        if (this.measure.copy()) e.preventDefault();
        return;
      }
      const mode = m?.snapshot().mode ?? 'idle';
      if (mode === 'placing' || mode === 'dragging' || (this.#measureGizmo?.dragging ?? false)) return;
      if (this.measure.paste(m?.hoverPoint() ?? null)) e.preventDefault();
      return;
    }
    const kind = shortcutKind(e, this.measure.tool());
    if (kind === null) return;
    e.preventDefault();
    this.measure.selectTool(kind);
  }

  protected dragOver(e: DragEvent): void {
    if (!this.canPlace() || !(e.dataTransfer?.types.includes(LIBRARY_ITEM_DRAG_TYPE) ?? false)) return;
    e.preventDefault();
    if (e.dataTransfer !== null) e.dataTransfer.dropEffect = 'copy';
  }

  protected drop(e: DragEvent): void {
    const id = e.dataTransfer?.getData(LIBRARY_ITEM_DRAG_TYPE) ?? '';
    if (!this.canPlace() || id === '') return;
    e.preventDefault();
    const rect = this.canvas().nativeElement.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    // 置き場所は地の源とメッシュで拾う(パノラマの表示では今のパノラマの奥行きの画像の面。機能設計 §20.3.5)。
    const hit = this.controller()?.groundPickAt(x, y) ?? null;
    this.#placeFromLibrary(id, hit === null ? null : { x: hit.point[0], y: hit.point[1], z: hit.point[2] }, hit === null ? undefined : this.#dropHint(x, y, hit));
  }

  // ---- 試験の口(詳細設計 §14.10) ----

  #probePick(x: number, y: number): PickProbe | null {
    const hit = this.controller()?.pickAt(x, y) ?? null;
    if (hit === null) return null;
    const n = hit.normal ?? null;
    return { kind: hit.source === 'mesh' ? 'mesh' : 'cloud', point: { x: hit.point[0], y: hit.point[1], z: hit.point[2] }, normal: n === null ? null : { x: n[0], y: n[1], z: n[2] } };
  }

  #probePhysics(): PhysicsProbe | null {
    const layer = this.#modelLayer;
    if (layer === null || this.#engine === null) return null;
    const overlays: { id: string; title: string; kind: 'hit' | 'outside' }[] = [];
    for (const r of this.#scene.rows()) {
      const kind = layer.physicsTint(r.id);
      if (kind !== null) overlays.push({ id: r.id, title: r.working.title, kind });
    }
    return { overlays, contacts: layer.physicsContactCount(), index: this.#physics?.index() ?? null };
  }

  #probeModel3d(): Model3dProbe | null {
    const controller = this.controller();
    const engine = this.#engine;
    const layer = this.#modelLayer;
    const m3d = this.#model3d;
    if (controller === null || engine === null || layer === null || m3d === null) return null;
    const px = (p: readonly [number, number, number]): { x: number; y: number } | null => controller.projectPoint(p);
    const rows = this.#scene.rows().map((r) => {
      const outer = layer.get(r.id)?.outer ?? null;
      const t = transformOf(r.working);
      const position = outer === null ? t.position : { x: outer.position.x, y: outer.position.y, z: outer.position.z };
      const quaternion = outer === null ? t.quaternion : { x: outer.quaternion.x, y: outer.quaternion.y, z: outer.quaternion.z, w: outer.quaternion.w };
      const scale = outer === null ? t.scale : { x: outer.scale.x, y: outer.scale.y, z: outer.scale.z };
      return {
        id: r.id,
        title: r.working.title,
        visible: r.visible,
        locked: r.locked,
        unsaved: r.dirty,
        conflict: r.conflict !== null,
        loadState: r.load === 'ready' ? ('loaded' as const) : r.load === 'idle' ? ('none' as const) : r.load,
        position,
        quaternion,
        scale,
        originPx: px([position.x, position.y, position.z]),
      };
    });
    const handles = gizmoProbeHandles(m3d.gizmo, px);
    const memory = engine.renderer.info.memory;
    return {
      rows,
      selectedId: this.#scene.selectedId(),
      mode: this.#scene.mode(),
      gizmoHandles: handles,
      draftCount: this.#guard.draftCount(),
      conversions: this.#loads.converted,
      reuses: this.#loads.reused,
      lastLoadMs: this.#builder.lastLoadMs,
      memory: { geometries: memory.geometries, textures: memory.textures },
      lights: engine.scene.children.filter(isSceneLight).map((c) => c.name),
    };
  }

  /** 当たりを POI の状態へ渡す(文言は PoiService から引く)。 */
  #poiPointer(e: PoiPointerEvent): void {
    switch (e.kind) {
      case 'hover':
        this.poi.setHover(e.id);
        return;
      case 'click':
        // 画面から拾うモードのあいだ、印のクリックは POI を選ばずに取り込み先へ入れる(機能設計 §63.6.1)。
        if (e.id !== null && this.projects.pickClick('poi', String(e.id))) return;
        this.poi.select(e.id);
        return;
      case 'leave':
        this.poi.setHover(null);
        return;
      case 'escape':
        this.poi.select(null);
    }
  }

  #offPlan: (() => void) | null = null;

  ngOnDestroy(): void {
    this.#offPlan?.();
    this.volume.detachView();
    this.#volumeLayer.dispose();
    this.site.detachView();
    this.#crop.detachView();
    this.poi.detachView();
    this.#labels.detachView();
    this.#aiLabel.attachView(null);
    this.panoView.attachView(null);
    this.#panoController?.dispose();
    this.mesh.attachView(null);
    this.mesh.attachReader(null);
    this.#bim.attachView(null);
    this.#bim.attachReader(null);
    this.#bimController?.dispose();
    this.meshController()?.dispose();
    this.tiled.attachView(null);
    this.tiled.attachReader(null);
    this.#tiledLayer?.dispose();
    for (const off of this.#off.splice(0)) off();
    this.#model3d?.dispose();
    this.#adapter.attach(null);
    this.#collision?.attachView(null);
    this.#modelLayer?.dispose();
    this.controller()?.dispose();
    this.#overlay?.dispose();
    for (const l of this.#paneOutlines.splice(0)) l.dispose();
    this.#hideOutline.dispose();
    this.#maskOutline.dispose();
    this.hide.detachView();
  }
}
