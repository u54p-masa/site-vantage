// 中央パネル(機能設計 §2.5・§13.11)。3D 表示と、右上の「全体を表示」、下端の状態行。
// 3D モデルの配線(詳細設計 §14.1.3・§14.8.2): Model3dLayer・Model3dController を SiteViewController に載せ、ModelLoadService の組み立てとシーンの口をつなぐ。
// 3D 表示のメニュー・ライブラリからのドロップ(型 application/x-sv-library-item)・処理中の札と読み込みの札・配置ダイアログもここに置く。
import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, computed, effect, inject, signal, untracked, viewChild, type OnDestroy } from '@angular/core';
import type { Object3D } from 'three';
import type { Point3 } from '../../shared/model3d-api.ts';
import { type Model3dProbe, type PickProbe, createRendererProbe, installRendererProbe } from '../../shared/test-probe.ts';
import { I18nService } from '../services/i18n.service.ts';
import { InstanceService } from '../services/instance.service.ts';
import { LibraryCatalogService } from '../services/library-catalog.service.ts';
import { FILE_NAME_ATTRIBUTE, ModelLoadService, type ModelBuilder, type ModelLayerPort } from '../services/model-load.service.ts';
import { Model3dBusyService } from '../services/model3d-busy.service.ts';
import { Model3dSceneService, attributeOf, transformOf } from '../services/model3d-scene.service.ts';
import { Model3dStorageService } from '../services/model3d-storage.service.ts';
import { APP_TARGET_PREFIX, NoticeService } from '../services/notice.service.ts';
import { SettingsService } from '../services/settings.service.ts';
import { SiteService } from '../services/site.service.ts';
import { ThemeService } from '../services/theme.service.ts';
import { UnsavedGuardService } from '../services/unsaved-guard.service.ts';
import { acceptedModelFileTypes, fileNameExtension } from '../view/model3d/file-types.ts';
import { resolveLoadCorrections } from '../view/model3d/load-corrections.ts';
import { ModelLoader, discardModelObject } from '../view/model3d/model-loader.ts';
import { Model3dController } from '../view/model3d/model3d-controller.ts';
import { AMBIENT_LIGHT_NAME, DIRECTIONAL_LIGHT_NAME, Model3dLayer } from '../view/model3d/model3d-layer.ts';
import { judgeOcctResultJson, OCCT_SOURCE_VERSION_FIELD, buildOcctGroup, serializeOcctResult } from '../view/model3d/occt-result-json.ts';
import type { OcctReadResult } from '../view/model3d/occt.worker.ts';
import type { PickHit } from '../view/pick.ts';
import { clampPointSize } from '../view/point-size.ts';
import { SiteViewController } from '../view/site-view-controller.ts';
import { ViewEngine } from '../view/view-engine.ts';
import { BusyCard } from './model3d/busy-card.ts';
import { LIBRARY_ITEM_DRAG_TYPE } from './model3d/library-panel.ts';
import { LoadBadge } from './model3d/load-badge.ts';
import { Model3dUiState } from './model3d/model3d-ops-panel.ts';
import { PlaceDialog, type PlaceDialogRequest, rejectPickedModelFile } from './model3d/place-dialog.ts';
import { ViewMenu, type ViewMenuItem } from './model3d/view-menu.ts';
import { StatusLine } from './status-line.ts';

/** scripts/build.ts --test-hooks のときだけ真(angular.json の define。詳細設計 §3.4)。 */
declare const __SV_TEST_HOOKS__: boolean;

/** 画面の部品が出す 3D モデルの知らせの対象。 */
const NOTICE_VIEW = 'app:model3d-view';

/** ModelLoadService の組み立ての口(ModelLoader と変換結果の JSON。詳細設計 §14.5)。 */
export class Model3dBuilder implements ModelBuilder<Object3D> {
  readonly #loader: Pick<ModelLoader, 'load'>;
  /** 直前の読み込みの時間(試験の口)。 */
  lastLoadMs: number | null = null;

  constructor(loader: Pick<ModelLoader, 'load'>) {
    this.#loader = loader;
  }

  async build(fileName: string, bytes: Uint8Array, signal: AbortSignal): Promise<{ readonly root: Object3D; readonly occtResult: unknown }> {
    const started = performance.now();
    // 表示の読み込みは読み込んだバイト列をそのまま渡す(詳細設計 §14.5.1)。
    const buffer = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? (bytes.buffer as ArrayBuffer) : bytes.slice().buffer;
    const result = await this.#loader.load(fileNameExtension(fileName), buffer, signal, { transfer: true });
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
}

@Component({
  selector: 'sv-viewport',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [StatusLine, ViewMenu, PlaceDialog, BusyCard, LoadBadge],
  host: { '(dragover)': 'dragOver($event)', '(drop)': 'drop($event)' },
  template: `
    <canvas #canvas data-testid="view-canvas" (contextmenu)="$event.preventDefault()"></canvas>
    @if (site.selectedSite() !== null) {
      <button type="button" class="btn fit" data-testid="view-fit" (click)="controller()?.fitSite()">{{ i18n.t('view.fit') }}</button>
      <sv-status-line />
    } @else {
      <div class="guide" data-testid="view-guide">{{ i18n.t('view.guide') }}</div>
    }
    @if (fatal()) {
      <div class="guide fatal" data-testid="view-fatal">{{ i18n.t('view.noWebgl') }}</div>
    }
    <div class="cards">
      <sv-busy-card />
      <sv-load-badge />
    </div>
    @if (menu(); as m) {
      <sv-view-menu [x]="m.x" [y]="m.y" [hit]="m.hit !== null" (chosen)="menuChosen($event)" (closed)="closeMenu()" />
    }
    <input #file type="file" hidden data-testid="view-model-file" [accept]="accept" (change)="filePicked($event)" />
    @if (placeRequest(); as r) {
      <sv-place-dialog [request]="r" (closed)="placeRequest.set(null)" />
    }
  `,
  styles: `
    :host { position: relative; display: block; overflow: hidden; background: var(--app-bg); }
    canvas { display: block; width: 100%; height: 100%; touch-action: none; }
    .fit { position: absolute; top: 8px; right: 8px; }
    .guide { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; padding: 24px; font-size: 14px; color: var(--muted); text-align: center; pointer-events: none; }
    .fatal { color: var(--state-danger-text); }
    .cards { position: absolute; top: 8px; left: 50%; transform: translateX(-50%); display: flex; flex-direction: column; gap: 6px; pointer-events: none; }
  `,
})
export class Viewport implements OnDestroy {
  protected readonly i18n = inject(I18nService);
  protected readonly site = inject(SiteService);
  readonly #settings = inject(SettingsService);
  readonly #theme = inject(ThemeService);
  readonly #instances = inject(InstanceService);
  readonly #notices = inject(NoticeService);
  readonly #scene = inject(Model3dSceneService);
  readonly #busy = inject(Model3dBusyService);
  readonly #storage = inject(Model3dStorageService);
  readonly #library = inject(LibraryCatalogService);
  readonly #loads = inject(ModelLoadService) as ModelLoadService<Object3D>;
  readonly #builder = inject(Model3dBuilder);
  readonly #adapter = inject(Model3dLayerAdapter);
  readonly #ui = inject(Model3dUiState);
  readonly #guard = inject(UnsavedGuardService);
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly fileInput = viewChild.required<ElementRef<HTMLInputElement>>('file');
  protected readonly controller = signal<SiteViewController | null>(null);
  protected readonly fatal = signal(false);
  protected readonly menu = signal<MenuState | null>(null);
  protected readonly placeRequest = signal<PlaceDialogRequest | null>(null);
  protected readonly accept = acceptedModelFileTypes().accept;
  #engine: ViewEngine | null = null;
  #model3d: Model3dController | null = null;
  #layer: Model3dLayer | null = null;
  /** ファイルの選択を開いたときの初期位置。 */
  #pickPosition: Point3 | null = null;
  readonly #off: (() => void)[] = [];

  /** 3D モデルを置けるか(サイトを開いていて、保存先が使えて配置に書ける。機能設計 §13.11.1)。 */
  protected readonly canPlace = computed(() => {
    const s = this.#storage.status();
    return this.site.selectedSite() !== null && s !== null && s.state === 'ready' && s.placementsWritable;
  });

  constructor() {
    afterNextRender(() => this.#start());
    effect(() => {
      const c = this.controller();
      const { pointBudget, pointSize } = this.#settings.settings();
      untracked(() => {
        c?.setBudget(pointBudget);
        c?.setPointSize(clampPointSize(pointSize));
      });
    });
    effect(() => {
      const c = this.controller();
      const color = this.#theme.background();
      if (color !== '') untracked(() => c?.setBackground(color));
    });
    effect(() => {
      const c = this.controller();
      const enabled = this.#instances.dialog() === null && this.placeRequest() === null;
      untracked(() => c?.setInputEnabled(enabled));
    });
    // 処理中の対象はギズモを出さない(Model3dBusyService の写し)。
    effect(() => {
      const targets = this.#busy.targets();
      untracked(() => {
        this.#scene.busyTargets.set(targets);
        this.#scene.requestRender();
      });
    });
    // 選択の枠の設定が変われば当て直す。
    effect(() => {
      this.#settings.settings().model3d.selectionBox;
      untracked(() => this.#scene.requestRender());
    });
    // サイトを閉じたらメニューを閉じる。
    effect(() => {
      if (this.site.selectedSite() === null) untracked(() => this.menu.set(null));
    });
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
    const controller = new SiteViewController({
      engine,
      loader: this.site.nodeLoader,
      stats: (s) => this.site.setStats(s),
      contextLost: () => {
        const lowered = this.#settings.stepDownBudget();
        if (lowered) this.#notices.report(`${APP_TARGET_PREFIX}gpu`, 'gpuBudgetLowered');
        return lowered;
      },
      fatal: (fatal) => this.fatal.set(fatal),
    });
    controller.attach(this.canvas().nativeElement, window);
    this.#startModel3d(engine, controller);
    this.site.attachView(controller);
    this.controller.set(controller);
    if (__SV_TEST_HOOKS__) {
      installRendererProbe(globalThis, {
        ...createRendererProbe(() => this.controller()?.view ?? null),
        model3d: () => this.#probeModel3d(),
        pickAt: (x, y) => this.#probePick(x, y),
        project: (p) => this.controller()?.projectPoint([p.x, p.y, p.z]) ?? null,
      });
    }
  }

  /** 3D モデルの層とコントローラを載せる(詳細設計 §14.6・§14.7)。 */
  #startModel3d(engine: ViewEngine, controller: SiteViewController): void {
    const layer = new Model3dLayer(engine);
    this.#layer = layer;
    this.#adapter.attach(layer);
    const settings = (): ReturnType<SettingsService['settings']>['model3d'] => this.#settings.settings().model3d;
    const m3d = new Model3dController({
      site: controller,
      layer,
      scene: this.#scene,
      events: {
        openMenu: (x, y, hit) => {
          if (this.canPlace()) this.menu.set({ x, y, hit });
        },
        closeMenu: () => this.menu.set(null),
        planeFitFailed: () => this.#notices.report(NOTICE_VIEW, 'planeFitFailed', 1),
      },
      drawnNodes: () => controller.view.drawnNodes(),
      // 計測の道具はまだ無い(site-vantage-measure)。
      measureTool: () => false,
      menuOpen: () => this.menu() !== null,
      relocation: () => this.#ui.relocation(),
      scaleLocked: () => this.#ui.scaleLocked(),
      simultaneous: () => settings().simultaneous,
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

  // ---- メニュー(機能設計 §13.11.1) ----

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
    if (item === 'load') {
      if (point === null) return;
      this.#openFilePicker(point);
    } else if (item === 'loadAtOrigin') {
      this.#openFilePicker({ x: 0, y: 0, z: 0 });
    } else {
      this.#placeFromLibrary(this.#library.selectedId(), point);
    }
  }

  #openFilePicker(position: Point3): void {
    this.#pickPosition = position;
    this.fileInput().nativeElement.click();
  }

  protected filePicked(e: Event): void {
    const el = e.target as HTMLInputElement;
    const file = el.files?.[0];
    el.value = '';
    const position = this.#pickPosition;
    this.#pickPosition = null;
    if (file === undefined || position === null) return;
    const rejected = rejectPickedModelFile(file);
    if (rejected !== null) {
      this.#notices.report(NOTICE_VIEW, rejected, 1);
      return;
    }
    this.placeRequest.set({ type: 'local', file, position });
  }

  /** ライブラリのアイテムを置く。選んでいない・見つからないときは警告して終える(REQ-102)。点が無ければ点もモデルも無い旨を知らせる。 */
  #placeFromLibrary(itemId: string | null, point: Point3 | null): void {
    const item = itemId === null ? null : (this.#library.items().find((i) => i.id === itemId) ?? null);
    if (item === null) {
      this.#notices.report(NOTICE_VIEW, 'noLibraryItem', 1);
      return;
    }
    if (point === null) {
      this.#notices.report(NOTICE_VIEW, 'noTarget', 1);
      return;
    }
    this.placeRequest.set({ type: 'library', item, position: point });
  }

  // ---- ドロップ(機能設計 §13.11.2) ----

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
    const hit = this.controller()?.pickAt(e.clientX - rect.left, e.clientY - rect.top) ?? null;
    this.#placeFromLibrary(id, hit === null ? null : { x: hit.point[0], y: hit.point[1], z: hit.point[2] });
  }

  // ---- 試験の口(詳細設計 §14.10) ----

  #probePick(x: number, y: number): PickProbe | null {
    const hit = this.controller()?.pickAt(x, y) ?? null;
    if (hit === null) return null;
    const n = hit.normal ?? null;
    return { kind: hit.source === 'mesh' ? 'mesh' : 'cloud', point: { x: hit.point[0], y: hit.point[1], z: hit.point[2] }, normal: n === null ? null : { x: n[0], y: n[1], z: n[2] } };
  }

  #probeModel3d(): Model3dProbe | null {
    const controller = this.controller();
    const engine = this.#engine;
    const layer = this.#layer;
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
    const gizmo = m3d.gizmo;
    const handles: { name: string; x: number; y: number }[] = [];
    if (gizmo.target !== null && gizmo.root.visible) {
      const root = gizmo.root;
      root.updateMatrixWorld(true);
      const reach = gizmo.mode === 'scale' ? 0.8 : 0.5;
      for (const [name, local] of [['center', [0, 0, 0]], ['x', [reach, 0, 0]], ['y', [0, reach, 0]], ['z', [0, 0, reach]]] as const) {
        const p = root.localToWorld(root.position.clone().set(local[0], local[1], local[2]));
        const s = px([p.x, p.y, p.z]);
        if (s !== null) handles.push({ name, ...s });
      }
    }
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
      lights: engine.scene.children.filter((c) => c.name === AMBIENT_LIGHT_NAME || c.name === DIRECTIONAL_LIGHT_NAME).map((c) => c.name),
    };
  }

  ngOnDestroy(): void {
    this.site.detachView();
    for (const off of this.#off.splice(0)) off();
    this.#model3d?.dispose();
    this.#adapter.attach(null);
    this.#layer?.dispose();
    this.controller()?.dispose();
  }
}
