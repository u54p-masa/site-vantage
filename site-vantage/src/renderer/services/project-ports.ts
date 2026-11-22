// プロジェクトエクスプローラーの配線(詳細設計 §63.6)。他の機能のサービスから ProjectSources・ProjectActions を組む。
// 各サービスは必要な口だけを Pick で受ける(試験で偽にする)。他の機能の画面と保存には手を入れない。
import type { InstanceView, SiteView } from '../../shared/bridge-api.ts';
import type { CloudProjection } from '../../shared/cloud-display.ts';
import type { CameraKind } from '../../shared/dollhouse.ts';
import type { RelatedLink, RefItemKind, SavedView } from '../../shared/project-api.ts';
import type { RightSectionId } from '../../shared/right-sections.ts';
import type { CloudCamera } from '../view/cloud-camera.ts';
import type { Candidate, CandidateKind, ProjectActions, ProjectSources } from './project.service.ts';
import type { LookPort } from './site.service.ts';

export interface ProjectPortDeps {
  readonly poi: {
    state(): string;
    rows(): readonly { readonly id: number; readonly title: string }[];
    shownPois(): readonly { readonly id: number }[];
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
  readonly site: { readonly lookPort: LookPort | null; sites(): readonly SiteView[]; openSite(site: SiteView): Promise<void> };
  readonly instance: { selected(): Pick<InstanceView, 'id'> | null };
  /** 投影とカメラの種類の切り替えが当たるのを待つ(既定は 2 フレーム)。 */
  settle(): Promise<void>;
}

export function projectSources(d: ProjectPortDeps): ProjectSources {
  const list = (kind: CandidateKind, shownOnly: boolean): Candidate[] => {
    switch (kind) {
      case 'poi': {
        const shown = shownOnly ? new Set(d.poi.shownPois().map((p) => p.id)) : null;
        return d.poi.rows().filter((r) => shown === null || shown.has(r.id)).map((r) => ({ ref: String(r.id), name: r.title }));
      }
      case 'model3d':
        return d.scene.rows().filter((r) => !shownOnly || r.visible).map((r) => ({ ref: r.id, name: r.working.title }));
      case 'measure':
        return d.measure.measurements().filter((m) => !shownOnly || m.visible).map((m) => ({ ref: m.id, name: m.name }));
      case 'hideVolume':
        return d.hide.volumes().filter((v) => !shownOnly || v.enabled).map((v) => ({ ref: v.id, name: v.name }));
      case 'volume':
        return shownOnly ? [] : d.volume.records().map((r) => ({ ref: r.id, name: r.name }));
      case 'viewPreset':
        return shownOnly ? [] : d.viewPreset.presets().map((p) => ({ ref: p.id, name: p.name }));
    }
  };
  return {
    candidates: (kind, shownOnly) => list(kind, shownOnly).sort((a, b) => a.name.localeCompare(b.name)),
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
    instanceId: () => d.instance.selected()?.id ?? null,
    // 3D モデルの一覧の行の押下(pick)と同じ口。open の 3D モデルと違って右パネルを出さない(詳細設計 §63.6)。
    selectModel: (id) => d.scene.select(id),
  };
}
