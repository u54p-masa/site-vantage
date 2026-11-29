// プロジェクトエクスプローラーの配線(詳細設計 §63.6)。他の機能のサービスから ProjectSources・ProjectActions を組む。
// 各サービスは必要な口だけを Pick で受ける(試験で偽にする)。他の機能の画面と保存には手を入れない。
import { IVION_CAPABILITIES, type InstanceView, type SiteCapabilities, type SiteView } from '../../shared/bridge-api.ts';
import type { CloudProjection } from '../../shared/cloud-display.ts';
import type { CameraKind } from '../../shared/dollhouse.ts';
import type { RelatedLink, RefItemKind, SavedView } from '../../shared/project-api.ts';
import type { RightSectionId } from '../../shared/right-sections.ts';
import type { CloudCamera } from '../view/cloud-camera.ts';
import type { Candidate, CandidateKind, ProjectActions, ProjectSources } from './project.service.ts';
import type { BulkKind } from './project-bulk.ts';
import type { ProjectOpId, ProjectRowState } from './project-row-ops.ts';
import type { LookPort } from './site.service.ts';

export interface ProjectPortDeps {
  readonly poi: {
    state(): string;
    rows(): readonly { readonly id: number; readonly title: string }[];
    open(id: number): void;
  };
  readonly scene: {
    rows(): readonly { readonly id: string; readonly visible: boolean; readonly working: { readonly title: string } }[];
    selectedId(): string | null;
    select(id: string | null): void;
  };
  readonly catalog: { listState(): string };
  readonly measure: {
    measurements(): readonly { readonly id: string; readonly name: string; readonly visible: boolean }[];
    loaded(): boolean;
    select(id: string | null): void;
    fit(id: string): void;
  };
  readonly volume: {
    records(): readonly { readonly id: string; readonly name: string }[];
    loadList(): Promise<void>;
    openRecord(item: never): Promise<void>;
  };
  readonly hide: {
    volumes(): readonly { readonly id: string; readonly name: string; readonly enabled: boolean }[];
    focus(id: string): void;
  };
  readonly viewPreset: {
    presets(): readonly { readonly id: string; readonly name: string }[];
    state(): string;
    restore(id: string): Promise<unknown>;
    saveQuick(): Promise<{ readonly id: string; readonly name: string } | null>;
  };
  readonly settings: {
    settings(): { readonly projection: CloudProjection };
    patch(patch: { readonly projection?: CloudProjection; readonly panels?: { readonly right?: { readonly open?: boolean; readonly section?: RightSectionId } } }): Promise<boolean>;
  };
  readonly dollhouse: { camera(): { readonly value: CameraKind }; setCamera(kind: CameraKind): void };
  readonly pano: { kind(): string; back(): void };
  /** settingsKey は開いているサイトの記録の鍵(詳細設計 §72.7.4。IVION はインスタンスの ID)。capabilities は開いているサイトの機能の有無(§72.7.6)。 */
  readonly site: { readonly lookPort: LookPort | null; sites(): readonly SiteView[]; openSite(site: SiteView): Promise<void>; settingsKey(): string | null; capabilities?(): SiteCapabilities };
  readonly instance: { selected(): Pick<InstanceView, 'id'> | null };
  /** 投影とカメラの種類の切り替えが当たるのを待つ(既定は 2 フレーム)。 */
  settle(): Promise<void>;
}

export function projectSources(d: ProjectPortDeps): ProjectSources {
  const list = (kind: CandidateKind): Candidate[] => {
    switch (kind) {
      case 'poi':
        return d.poi.rows().map((r) => ({ ref: String(r.id), name: r.title }));
      case 'model3d':
        return d.scene.rows().map((r) => ({ ref: r.id, name: r.working.title }));
      case 'measure':
        return d.measure.measurements().map((m) => ({ ref: m.id, name: m.name }));
      case 'hideVolume':
        return d.hide.volumes().map((v) => ({ ref: v.id, name: v.name }));
      case 'volume':
        return d.volume.records().map((r) => ({ ref: r.id, name: r.name }));
      case 'viewPreset':
        return d.viewPreset.presets().map((p) => ({ ref: p.id, name: p.name }));
    }
  };
  return {
    candidates: (kind) => list(kind).sort((a, b) => a.name.localeCompare(b.name)),
    ...(d.site.capabilities === undefined ? {} : { capabilities: () => d.site.capabilities?.() ?? IVION_CAPABILITIES }),
    nameOf: (kind: RefItemKind, ref: string): string | null => {
      switch (kind) {
        case 'poi':
          return d.poi.rows().find((r) => String(r.id) === ref)?.title ?? null;
        case 'model3d':
          return d.scene.rows().find((r) => r.id === ref)?.working.title ?? null;
        case 'measure':
          return d.measure.measurements().find((m) => m.id === ref)?.name ?? null;
        case 'volume':
          return d.volume.records().find((r) => r.id === ref)?.name ?? null;
        case 'hideVolume':
          return d.hide.volumes().find((v) => v.id === ref)?.name ?? null;
        case 'viewPreset':
          return d.viewPreset.presets().find((p) => p.id === ref)?.name ?? null;
        default:
          return null;
      }
    },
    known: (kind: RefItemKind): ReadonlySet<string> | null => {
      switch (kind) {
        case 'poi':
          return d.poi.state() === 'ready' ? new Set(d.poi.rows().map((r) => String(r.id))) : null;
        case 'model3d':
          return d.catalog.listState() === 'ready' ? new Set(d.scene.rows().map((r) => r.id)) : null;
        case 'measure':
          return d.measure.loaded() ? new Set(d.measure.measurements().map((m) => m.id)) : null;
        case 'viewPreset':
          return d.viewPreset.state() === 'ready' ? new Set(d.viewPreset.presets().map((p) => p.id)) : null;
        default:
          return null;
      }
    },
    selectedModel: () => d.scene.selectedId(),
  };
}

/** 右パネルを開いて区画を出す。 */
/**
 * 視点のアイテムの平行投影の縮尺(m/px。詳細設計 §63.6)。縮尺を持てばその値、縮尺を持つ前の版の見える高さ(m)だけを持てば
 * 開く時の描く面の高さ heightPx で割った値。どちらも無い・高さが分からなければ null。
 */
export function savedViewMpp(view: Pick<SavedView, 'orthoMpp' | 'orthoHeight'>, heightPx: number | null): number | null {
  if (view.orthoMpp !== undefined) return view.orthoMpp;
  if (view.orthoHeight === undefined || heightPx === null || !(heightPx > 0)) return null;
  return view.orthoHeight / heightPx;
}

const showRight = (d: ProjectPortDeps, section: RightSectionId): void => void d.settings.patch({ panels: { right: { open: true, section } } });

export function projectActions(d: ProjectPortDeps): ProjectActions {
  return {
    open: async (kind, ref) => {
      switch (kind) {
        case 'poi': {
          const id = Number(ref);
          if (Number.isSafeInteger(id)) d.poi.open(id);
          return;
        }
        case 'model3d':
          showRight(d, 'models');
          d.scene.select(ref);
          return;
        case 'measure':
          showRight(d, 'measure');
          d.measure.select(ref);
          d.measure.fit(ref);
          return;
        case 'volume': {
          showRight(d, 'volume');
          let item = d.volume.records().find((r) => r.id === ref);
          if (item === undefined) {
            await d.volume.loadList();
            item = d.volume.records().find((r) => r.id === ref);
          }
          if (item !== undefined) await d.volume.openRecord(item as never);
          return;
        }
        case 'hideVolume':
          showRight(d, 'hideVolume');
          d.hide.focus(ref);
          return;
        case 'viewPreset':
          // 再現する(右パネルは替えない。再現の結果の知らせはビュープリセットの側が出す。機能設計 §63.4)。
          await d.viewPreset.restore(ref);
          return;
      }
    },
    saveView: async () => {
      const p = await d.viewPreset.saveQuick();
      return p === null ? null : { id: p.id, name: p.name };
    },
    goToView: async (view) => {
      if (d.pano.kind() === 'pano') d.pano.back();
      if (d.settings.settings().projection !== view.projection) await d.settings.patch({ projection: view.projection });
      d.dollhouse.setCamera(view.nav);
      await d.settle();
      const look = d.site.lookPort;
      if (look === null) return;
      const orthoMpp = savedViewMpp(view, look.viewSize?.().height ?? null);
      const cam: CloudCamera = { position: [view.position[0], view.position[1], view.position[2]], yaw: view.yaw, pitch: view.pitch, fov: view.fov, ...(orthoMpp === null ? {} : { orthoMpp }) };
      look.setLook(cam);
    },
    openSite: async (link: RelatedLink) => {
      if (d.instance.selected()?.id !== link.instanceId) return false;
      const site = d.site.sites().find((s) => s.id === link.siteId);
      if (site === undefined) return false;
      void d.site.openSite(site);
      return true;
    },
    // 関連の行の鍵は記録の鍵(詳細設計 §72.7.4)。IVION はインスタンスの ID で今までと同じ。
    instanceId: () => d.site.settingsKey(),
    // 3D モデルの一覧の行の押下(pick)と同じ口。open の 3D モデルと違って右パネルを出さない(詳細設計 §63.6)。
    selectModel: (id) => d.scene.select(id),
  };
}

/** 行の操作の口が読む・呼ぶ各機能の口(詳細設計 §63.6)。各機能の一覧の行と同じ口だけを Pick で受ける。 */
export interface ProjectRowDeps {
  readonly scene: {
    rows(): readonly { readonly id: string; readonly visible: boolean; readonly locked: boolean; readonly writable: boolean; readonly load: string; readonly conflict: unknown }[];
    select(id: string | null): void;
    setLocked(id: string, locked: boolean): void;
  };
  readonly catalog: { setVisible(id: string, visible: boolean): unknown };
  readonly storage: { status(): { readonly placementsWritable: boolean } | null };
  readonly busy: { canWrite(): boolean };
  /** 視点をモデルへ移す(Model3dUiState.focus。3D 表示が置く)。 */
  readonly ui: { focus(id: string): void };
  readonly hide: {
    volumes(): readonly { readonly id: string; readonly enabled: boolean }[];
    outlined(): ReadonlySet<string>;
    session(): { readonly targetId: string | null } | null;
    canStart(): boolean;
    toggle(id: string, on: boolean): void;
    setOutlined(id: string, on: boolean): void;
    viewVolume(id: string): void;
    startEdit(id: string): void;
  };
  readonly viewPreset: {
    presets(): readonly { readonly id: string }[];
    session(): { readonly saving: boolean } | null;
    restore(id: string): Promise<unknown>;
    openEdit(id: string): unknown;
  };
  readonly measure: {
    measurements(): readonly { readonly id: string; readonly visible: boolean }[];
    setVisible(id: string, visible: boolean): void;
    fit(id: string): void;
  };
  readonly settings: Pick<ProjectPortDeps['settings'], 'patch'>;
  /** POI の一覧と、利用者が隠した POI の ID(PoiService.hiddenIds・setHidden。詳細設計 §63.5.4)。 */
  readonly poi: {
    rows(): readonly { readonly id: number }[];
    hiddenIds(): ReadonlySet<number>;
    setHidden(ids: ReadonlySet<number>): void;
  };
}

/** 行の操作の口(詳細設計 §63.5.3・§63.6)。state は各機能の signal を読むので、テンプレートから呼べば変化に追従する。 */
export interface ProjectRowPort {
  /** その実体の行の操作の状態。操作を持たない種類・実体が一覧に無ければ null。 */
  state(kind: RefItemKind, ref: string): ProjectRowState | null;
  /** 行のボタン・「⋮」の先頭の項目(edit)の押下。押せるかは呼び手(ProjectService.runOp)が確かめる。 */
  run(kind: RefItemKind, ref: string, op: ProjectOpId): void;
}

export function projectRowPort(d: ProjectRowDeps): ProjectRowPort {
  const open = (section: RightSectionId): void => void d.settings.patch({ panels: { right: { open: true, section } } });
  const model = (ref: string) => d.scene.rows().find((r) => r.id === ref);
  const volume = (ref: string) => d.hide.volumes().find((v) => v.id === ref);
  const measurement = (ref: string) => d.measure.measurements().find((m) => m.id === ref);
  return {
    state: (kind, ref) => {
      switch (kind) {
        case 'model3d': {
          const r = model(ref);
          if (r === undefined) return null;
          const writable = (d.storage.status()?.placementsWritable ?? false) && r.writable;
          return { kind, visible: r.visible, locked: r.locked, writable, blocked: r.load === 'loading' || r.conflict !== null, canWrite: d.busy.canWrite() };
        }
        case 'hideVolume': {
          const v = volume(ref);
          if (v === undefined) return null;
          return { kind, enabled: v.enabled, outlined: d.hide.outlined().has(ref), editing: d.hide.session()?.targetId === ref, canStart: d.hide.canStart() };
        }
        case 'viewPreset':
          return d.viewPreset.presets().some((p) => p.id === ref) ? { kind, saving: d.viewPreset.session()?.saving === true } : null;
        case 'measure': {
          const m = measurement(ref);
          return m === undefined ? null : { kind, visible: m.visible };
        }
        case 'poi': {
          const id = Number(ref);
          return d.poi.rows().some((r) => r.id === id) ? { kind, shown: !d.poi.hiddenIds().has(id) } : null;
        }
        default:
          return null;
      }
    },
    run: (kind, ref, op) => {
      switch (kind) {
        case 'model3d': {
          const r = model(ref);
          if (r === undefined) return;
          // 3D モデルの一覧の行と同じ口(表示は PlacementCatalogService.setVisible、ロックは場面、ジャンプは行のダブルクリックの focus)。
          if (op === 'visible') void d.catalog.setVisible(ref, !r.visible);
          else if (op === 'lock') d.scene.setLocked(ref, !r.locked);
          else if (op === 'jump') {
            d.scene.select(ref);
            d.ui.focus(ref);
          }
          return;
        }
        case 'hideVolume': {
          const v = volume(ref);
          if (v === undefined) return;
          if (op === 'hide') d.hide.toggle(ref, !v.enabled);
          else if (op === 'outline') d.hide.setOutlined(ref, !d.hide.outlined().has(ref));
          else if (op === 'jump') d.hide.viewVolume(ref);
          else if (op === 'edit') {
            open('hideVolume');
            d.hide.startEdit(ref);
          }
          return;
        }
        case 'viewPreset':
          if (op === 'restore') void d.viewPreset.restore(ref);
          else if (op === 'edit') {
            open('viewPreset');
            d.viewPreset.openEdit(ref);
          }
          return;
        case 'measure': {
          const m = measurement(ref);
          if (m === undefined) return;
          if (op === 'visible') d.measure.setVisible(ref, !m.visible);
          else if (op === 'jump') d.measure.fit(ref);
          return;
        }
        case 'poi': {
          // ピンの表示のトグル: 利用者が隠した POI の集合へ足す・除く(描画だけを変える)。
          const id = Number(ref);
          if (op !== 'pin' || !d.poi.rows().some((r) => r.id === id)) return;
          const next = new Set(d.poi.hiddenIds());
          if (next.has(id)) next.delete(id);
          else next.add(id);
          d.poi.setHidden(next);
          return;
        }
      }
    },
  };
}

/** まとめての表示の切り替えが読む・呼ぶ各機能の口(詳細設計 §63.5.4・§63.6)。 */
export interface ProjectBulkDeps {
  readonly scene: { rows(): readonly { readonly id: string; readonly visible: boolean; readonly load: string; readonly conflict: unknown }[] };
  readonly catalog: { setVisible(id: string, visible: boolean): Promise<void> };
  readonly hide: {
    volumes(): readonly { readonly id: string; readonly enabled: boolean }[];
    session(): { readonly targetId: string | null } | null;
    enabledCount(): number;
    setEnabled(ids: readonly string[], on: boolean): void;
  };
  readonly measure: {
    measurements(): readonly { readonly id: string; readonly visible: boolean }[];
    setVisible(id: string, visible: boolean): void;
  };
  readonly poi: ProjectRowDeps['poi'];
}

/** まとめての表示の切り替えの 1 件の今の状態(一覧に無ければ ProjectBulkPort.itemState は null)。 */
export interface BulkItemState {
  /** 表示中(領域削除は除去が有効)か。 */
  readonly on: boolean;
  /** 押せない状態(3D モデルの読み込み中・競合、直している立体)。 */
  readonly blocked: boolean;
}

/** まとめての表示の切り替えの口(詳細設計 §63.5.4)。 */
export interface ProjectBulkPort {
  itemState(kind: BulkKind, ref: string): BulkItemState | null;
  hiddenPois(): ReadonlySet<number>;
  setHiddenPois(ids: ReadonlySet<number>): void;
  /** 今、除去が有効な立体の数。 */
  hideEnabledCount(): number;
  /** 領域削除の除去を、渡した立体だけ有効 / 無効にする(1 回の保存)。 */
  setHideEnabled(refs: readonly string[], on: boolean): void;
  /** 3D モデルを表示 / 非表示へ合わせ(表示は読み込みを待つ)、合ったかを返す。 */
  setModelVisible(ref: string, on: boolean): Promise<boolean>;
  setMeasureVisible(ref: string, on: boolean): void;
}

export function projectBulkPort(d: ProjectBulkDeps): ProjectBulkPort {
  const model = (ref: string) => d.scene.rows().find((r) => r.id === ref);
  return {
    itemState: (kind, ref) => {
      switch (kind) {
        case 'model3d': {
          const r = model(ref);
          return r === undefined ? null : { on: r.visible, blocked: r.load === 'loading' || r.conflict !== null };
        }
        case 'hideVolume': {
          const v = d.hide.volumes().find((x) => x.id === ref);
          return v === undefined ? null : { on: v.enabled, blocked: d.hide.session()?.targetId === ref };
        }
        case 'measure': {
          const m = d.measure.measurements().find((x) => x.id === ref);
          return m === undefined ? null : { on: m.visible, blocked: false };
        }
      }
    },
    hiddenPois: () => d.poi.hiddenIds(),
    setHiddenPois: (ids) => d.poi.setHidden(ids),
    hideEnabledCount: () => d.hide.enabledCount(),
    setHideEnabled: (refs, on) => {
      if (refs.length > 0) d.hide.setEnabled(refs, on);
    },
    setModelVisible: async (ref, on) => {
      await d.catalog.setVisible(ref, on);
      const r = model(ref);
      return r !== undefined && r.visible === on && r.load !== 'failed';
    },
    setMeasureVisible: (ref, on) => d.measure.setVisible(ref, on),
  };
}
