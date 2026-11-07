// 描画のサービス(詳細設計 §69.7、機能設計 §69.2・§69.9)。入口(3D 表示のメニュー・一覧の行)・操作パネル・保存をつなぎ、
// 描画の状態を signal で画面へ出す。状態の正は viewport が付けるコントローラ(DrawController)で、変わるたびに changed で写す。
// 描画の状態は設定にも保存先にも置かない。新しい描画は配置ダイアログ(型 draw)を開き、保存した描画の編集は目録の saveDrawing で上書きする。
import { computed, signal } from '@angular/core';
import type { Point3, Quaternion4 } from '../../shared/model3d-api.ts';
import { type Result, err, ok } from '../../shared/result.ts';
import { frameFromPose, toWorld, type DrawOrientation, type DrawShape } from '../view/model3d/draw-geometry.ts';
import { type DrawSpec, drawPlacement, drawTitleParams, isDrawModelFile, readDrawModel, serializeDrawModel } from '../view/model3d/draw-model.ts';
import { type DrawReject, type DrawState, drawMeasures, drawPhase } from '../view/model3d/draw-session.ts';
import { FILE_NAME_ATTRIBUTE } from './model-load.service.ts';
import { attributeOf, transformOf, type Model3dSceneService } from './model3d-scene.service.ts';
import type { Model3dStorageService } from './model3d-storage.service.ts';
import type { NoticeService } from './notice.service.ts';
import { NOTICE_DRAW, type PlacementCatalogService } from './placement-catalog.service.ts';

/** 上端の帯の知らせの対象(保存先の失敗の文言は model3d.errors.*。目録の saveDrawing と同じ)。 */
export { NOTICE_DRAW };

/** viewport のコントローラの口(DrawController が満たす)。 */
export interface DrawPort {
  readonly state: DrawState | null;
  start(shape: DrawShape): void;
  startEdit(id: string, spec: DrawSpec, frame: ReturnType<typeof frameFromPose>, scale: { readonly x: number; readonly y: number; readonly z: number }): void;
  stop(): void;
  setOrientation(o: DrawOrientation): void;
  setHeight(h: number): boolean;
  close(): void;
  clear(): void;
  removeVertex(i: number): void;
}

/** 配置ダイアログを型 draw で開く要求(viewport が placeRequest へ置く)。 */
export interface DrawSaveRequest {
  readonly file: File;
  readonly position: Point3;
  readonly quaternion: Quaternion4;
  readonly title: string;
  readonly memo: string;
  /** 作成を押した(描画を終える)。 */
  readonly submitted: () => void;
}

export interface Model3dDrawDeps {
  readonly catalog: Pick<PlacementCatalogService, 'saveDrawing'>;
  readonly scene: Pick<Model3dSceneService, 'row'>;
  readonly storage: Pick<Model3dStorageService, 'readFile'>;
  readonly notices: Pick<NoticeService, 'report' | 'clear'>;
  /** 開いているサイトの取り回し番号(無ければ null)。 */
  handle(): number | null;
  /** 描画の編集の間、その行のモデルを 3D 表示で隠す(null で戻す)。 */
  hide(id: string | null): void;
  /** 訳す。 */
  t(key: string, params?: Readonly<Record<string, string | number>>): string;
}

/** 頂点の一覧の行(サイト座標)。 */
export interface DrawVertexRow {
  readonly index: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export class Model3dDrawService {
  readonly #deps: Model3dDrawDeps;
  #port: DrawPort | null = null;
  #hidden: string | null = null;
  readonly state = signal<DrawState | null>(null);
  readonly reject = signal<DrawReject | null>(null);
  readonly saving = signal(false);
  readonly active = computed(() => this.state() !== null);
  readonly phase = computed(() => {
    const s = this.state();
    return s === null ? null : drawPhase(s);
  });
  readonly measures = computed(() => {
    const s = this.state();
    return s === null ? null : drawMeasures(s);
  });
  /** 頂点の一覧(形が決まる前は置いた頂点、矩形の置いている途中は 1 つ目の角)。 */
  readonly vertices = computed<readonly DrawVertexRow[]>(() => {
    const s = this.state();
    const f = s?.frame ?? null;
    if (s === null || f === null) return [];
    const pts = s.rect !== null ? [s.rect.start] : s.points;
    return pts.map((p, index) => {
      const [x, y, z] = toWorld(f, p);
      return { index, x, y, z };
    });
  });
  /** 配置ダイアログを型 draw で開く関数(viewport が置く)。 */
  openSave: ((request: DrawSaveRequest) => void) | null = null;

  constructor(deps: Model3dDrawDeps) {
    this.#deps = deps;
  }

  /** viewport のコントローラを付ける(null で外す。外すと描画を終える)。 */
  attach(port: DrawPort | null): void {
    if (port === null && this.#port !== null) this.cancel();
    this.#port = port;
  }

  /** コントローラの状態が変わった(DrawController の changed)。 */
  changed(state: DrawState | null, reject: DrawReject | null): void {
    this.state.set(state);
    this.reject.set(reject);
  }

  /** 入口: 新しい描画を始める(今の描画は捨てる)。 */
  start(shape: DrawShape): void {
    const port = this.#port;
    if (port === null) return;
    this.#setHidden(null);
    port.start(shape);
  }

  /** 入口: 保存した描画を直す。行が無い・描画モデルでない・読めないなら始めない。 */
  async edit(id: string): Promise<Result<void>> {
    const port = this.#port;
    const handle = this.#deps.handle();
    const row = this.#deps.scene.row(id);
    if (port === null || handle === null || row === null) return err('aborted');
    const name = attributeOf(row.working, FILE_NAME_ATTRIBUTE) ?? '';
    if (!isDrawModelFile(name) || row.conflict !== null) return err('invalid');
    const read = await this.#deps.storage.readFile({ area: 'placementModel', handle, id, name });
    if (this.#deps.handle() !== handle) return err('aborted');
    if (!read.ok) {
      this.#deps.notices.report(NOTICE_DRAW, read.error.kind);
      return read;
    }
    const spec = readDrawModel(read.value.bytes);
    if (spec === null) {
      this.#deps.notices.report(NOTICE_DRAW, 'corrupt');
      return err('corrupt');
    }
    const t = transformOf(row.working);
    port.startEdit(id, spec, frameFromPose(t.position, t.quaternion), t.scale);
    this.#setHidden(id);
    return ok(undefined);
  }

  setOrientation(o: DrawOrientation): void {
    this.#port?.setOrientation(o);
  }

  setHeight(h: number): boolean {
    return this.#port?.setHeight(h) ?? false;
  }

  close(): void {
    this.#port?.close();
  }

  clear(): void {
    this.#port?.clear();
  }

  removeVertex(i: number): void {
    this.#port?.removeVertex(i);
  }

  /** キャンセル(パネルの閉じる・キャンセル・サイトの切り替え): 描画をやめ、隠したモデルを戻す。 */
  cancel(): void {
    this.#port?.stop();
    this.#setHidden(null);
    this.state.set(null);
    this.reject.set(null);
    this.saving.set(false);
  }

  /** サイトを開いた・閉じた。 */
  siteChanged(): void {
    if (this.state() !== null) this.cancel();
  }

  /** 保存: 新しい描画は配置ダイアログを開き、編集は同じ記録を上書きする。形が決まっていなければ何もしない。 */
  async save(): Promise<Result<void>> {
    const s = this.state();
    if (s === null || !s.closed || s.frame === null || this.saving()) return err('aborted');
    const placed = drawPlacement(s.frame, s.points, s.height, s.shape, s.orientation, s.scale);
    const bytes = serializeDrawModel(placed.spec);
    if (s.editId === null) {
      const open = this.openSave;
      if (open === null) return err('aborted');
      const file = new File([bytes as Uint8Array<ArrayBuffer>], 'draw.svdraw', { type: 'application/json' });
      open({ file, position: placed.position, quaternion: placed.quaternion, ...this.titleAndMemo(placed.spec), submitted: () => this.#finish() });
      return ok(undefined);
    }
    this.saving.set(true);
    try {
      const result = await this.#deps.catalog.saveDrawing(s.editId, bytes, placed.position, placed.quaternion);
      // 保存の間に描画を替えた・やめたなら、終えない。
      if (this.state() !== s && this.state()?.editId !== s.editId) return result;
      if (result.ok) this.#finish();
      return result;
    } finally {
      this.saving.set(false);
    }
  }

  /** 配置ダイアログの題とメモの初期値(保存を押した時点の表示言語)。 */
  titleAndMemo(spec: DrawSpec): { readonly title: string; readonly memo: string } {
    const p = drawTitleParams(spec);
    const title = this.#deps.t(spec.shape === 'rect' ? 'model3dDraw.save.titleRect' : 'model3dDraw.save.titlePolygon', p);
    const memo = this.#deps.t('model3dDraw.save.memo', { ...p, shape: this.#deps.t(`model3dDraw.shape.${spec.shape}`), orientation: this.#deps.t(`model3dDraw.orientationName.${spec.orientation}`) });
    return { title, memo };
  }

  #finish(): void {
    this.#port?.stop();
    this.#setHidden(null);
    this.state.set(null);
    this.reject.set(null);
  }

  #setHidden(id: string | null): void {
    if (this.#hidden === id) return;
    this.#hidden = id;
    this.#deps.hide(id);
  }
}
