// プロジェクトエクスプローラーの文書の型・上限・検証と口(詳細設計 §63.2)。main と renderer が同じ関数を使う。
// 移植元は mmview2 の project-explorer(ノードを IVION の POI に持つ)。SiteVantage はインスタンス・サイトごとのローカルの JSON 1 つに持つ(機能設計 §63.10)。
import type { CloudProjection } from './cloud-display.ts';
import type { CameraKind } from './dollhouse.ts';
import type { Result } from './result.ts';

export const PROJECT_CHANNELS = { get: 'project:get', put: 'project:put', peek: 'project:peek' } as const;

export const PROJECT_ITEM_KINDS = ['poi', 'model3d', 'hideVolume', 'viewPreset', 'viewpoint', 'measure', 'volume', 'related'] as const;
export type ProjectItemKind = (typeof PROJECT_ITEM_KINDS)[number];
/** 実体の ID(ref)で指す種類。 */
export const REF_ITEM_KINDS = ['poi', 'model3d', 'hideVolume', 'viewPreset', 'measure', 'volume'] as const;
export type RefItemKind = (typeof REF_ITEM_KINDS)[number];

/** 上限(詳細設計 §63.2)。 */
export const PROJECT_LIMITS = {
  nodes: 2000,
  items: 10000,
  nameLength: 100,
  idLength: 64,
  refLength: 128,
  depth: 16,
  expanded: 2000,
  fileBytes: 16 * 1024 * 1024,
  coordinate: 1e8,
} as const;

/** parentId が null のノードがプロジェクト、それ以外がフォルダ。 */
export interface ProjectNode {
  readonly id: string;
  readonly parentId: string | null;
  readonly name: string;
  readonly createdAt: number;
}

/** 視点のアイテムが控える視点(機能設計 §63.4)。 */
export interface SavedView {
  readonly position: readonly [number, number, number];
  readonly yaw: number;
  readonly pitch: number;
  readonly fov: number;
  /** 平行投影の縮尺(m/px。平行投影で控えたときだけ。詳細設計 §63.2)。 */
  readonly orthoMpp?: number;
  /** 縮尺を持つ前の版が書いた平行投影の見える高さ(m)。読むだけで書かない。開くときにその時の描く面の高さで縮尺へ直す(詳細設計 §63.6)。 */
  readonly orthoHeight?: number;
  readonly projection: CloudProjection;
  readonly nav: CameraKind;
}

export interface RelatedLink {
  readonly instanceId: string;
  readonly siteId: number;
  readonly projectId: string;
}

interface ItemBase {
  readonly id: string;
  readonly nodeId: string;
  /** 入れたときに控えた名前(実体が無いときに出す)。 */
  readonly name: string;
  readonly createdAt: number;
}
export interface RefItem extends ItemBase {
  readonly kind: RefItemKind;
  readonly ref: string;
}
export interface ViewpointItem extends ItemBase {
  readonly kind: 'viewpoint';
  readonly view: SavedView;
}
export interface RelatedItem extends ItemBase {
  readonly kind: 'related';
  readonly link: RelatedLink;
}
export type ProjectItem = RefItem | ViewpointItem | RelatedItem;

export interface ProjectDoc {
  readonly nodes: readonly ProjectNode[];
  readonly items: readonly ProjectItem[];
  readonly selectedProjectId: string | null;
  readonly intakeId: string | null;
  readonly expanded: readonly string[];
}

export const EMPTY_PROJECT_DOC: ProjectDoc = { nodes: [], items: [], selectedProjectId: null, intakeId: null, expanded: [] };

/** project:get の値。loadFailed は読めずに退避して空で始めた(最初の 1 回だけ真)。 */
export interface ProjectLoaded {
  readonly doc: ProjectDoc;
  readonly loadFailed: boolean;
}
export interface ProjectSaved {
  readonly saved: boolean;
}
export interface ProjectSummary {
  readonly id: string;
  readonly name: string;
}

export interface ProjectBridge {
  projectGet(handle: number): Promise<Result<ProjectLoaded>>;
  projectPut(handle: number, doc: ProjectDoc): Promise<Result<ProjectSaved>>;
  projectPeek(siteId: number): Promise<Result<readonly ProjectSummary[]>>;
}

// ---- 検証 ----

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const SAFE_ID = /^[0-9A-Za-z-]{1,64}$/;
export const isProjectId = (v: unknown): v is string => typeof v === 'string' && SAFE_ID.test(v);
/** 名前の字数(コードポイント)。 */
export const projectNameLength = (name: string): number => Array.from(name).length;
/** 名前を整える(前後の空白を除く)。空と上限超えは null。 */
export function normalizeProjectName(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const name = v.trim();
  return name === '' || projectNameLength(name) > PROJECT_LIMITS.nameLength ? null : name;
}
const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const isCoord = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= PROJECT_LIMITS.coordinate;
const isRef = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= PROJECT_LIMITS.refLength;

/** 視点の形を確かめる(ビュープリセットの状態も同じ形を使う。詳細設計 §70.2)。合わなければ null。 */
export function parseSavedView(v: unknown): SavedView | null {
  if (!isRecord(v)) return null;
  const p = v['position'];
  if (!Array.isArray(p) || p.length !== 3 || !p.every(isCoord)) return null;
  const { yaw, pitch, fov, orthoMpp, orthoHeight, projection, nav } = v;
  if (!isCoord(yaw) || !isCoord(pitch) || !isCoord(fov) || fov <= 0) return null;
  if (orthoMpp !== undefined && (!isCoord(orthoMpp) || orthoMpp <= 0)) return null;
  if (orthoHeight !== undefined && (!isCoord(orthoHeight) || orthoHeight <= 0)) return null;
  if (projection !== 'perspective' && projection !== 'ortho') return null;
  if (nav !== 'firstPerson' && nav !== 'orbit') return null;
  return { position: [p[0] as number, p[1] as number, p[2] as number], yaw, pitch, fov, ...(orthoMpp === undefined ? {} : { orthoMpp }), ...(orthoHeight === undefined ? {} : { orthoHeight }), projection, nav };
}

function parseNode(v: unknown): ProjectNode | null {
  if (!isRecord(v) || !isProjectId(v['id']) || !isTime(v['createdAt'])) return null;
  const parentId = v['parentId'];
  if (parentId !== null && !isProjectId(parentId)) return null;
  const name = normalizeProjectName(v['name']);
  if (name === null) return null;
  return { id: v['id'], parentId, name, createdAt: v['createdAt'] };
}

function parseItem(v: unknown): ProjectItem | null {
  if (!isRecord(v) || !isProjectId(v['id']) || !isProjectId(v['nodeId']) || !isTime(v['createdAt'])) return null;
  const name = normalizeProjectName(v['name']);
  if (name === null) return null;
  const base = { id: v['id'], nodeId: v['nodeId'], name, createdAt: v['createdAt'] };
  const kind = v['kind'];
  if (kind === 'viewpoint') {
    const view = parseSavedView(v['view']);
    return view === null ? null : { ...base, kind, view };
  }
  if (kind === 'related') {
    const l = v['link'];
    if (!isRecord(l) || !isProjectId(l['instanceId']) || !isProjectId(l['projectId']) || !Number.isSafeInteger(l['siteId']) || (l['siteId'] as number) < 0) return null;
    return { ...base, kind, link: { instanceId: l['instanceId'], siteId: l['siteId'] as number, projectId: l['projectId'] } };
  }
  if (!(REF_ITEM_KINDS as readonly unknown[]).includes(kind) || !isRef(v['ref'])) return null;
  return { ...base, kind: kind as RefItemKind, ref: v['ref'] };
}

/** 同じアイテムを 2 か所に入れない鍵(視点は null)。tree の itemKey と同じ(詳細設計 §63.4)。 */
export function projectItemKey(item: ProjectItem): string | null {
  if (item.kind === 'viewpoint') return null;
  if (item.kind === 'related') return `related#${item.link.instanceId}/${item.link.siteId}/${item.link.projectId}`;
  return `${item.kind}#${item.ref}`;
}

/** 文書を確かめる(詳細設計 §63.2)。形・上限・整合のどれかが合わなければ null。 */
export function parseProjectDoc(v: unknown): ProjectDoc | null {
  if (!isRecord(v)) return null;
  const { nodes: rawNodes, items: rawItems, expanded: rawExpanded, selectedProjectId, intakeId } = v;
  if (!Array.isArray(rawNodes) || !Array.isArray(rawItems) || !Array.isArray(rawExpanded)) return null;
  if (rawNodes.length > PROJECT_LIMITS.nodes || rawItems.length > PROJECT_LIMITS.items || rawExpanded.length > PROJECT_LIMITS.expanded) return null;
  const nodes: ProjectNode[] = [];
  for (const n of rawNodes) {
    const node = parseNode(n);
    if (node === null) return null;
    nodes.push(node);
  }
  const items: ProjectItem[] = [];
  for (const i of rawItems) {
    const item = parseItem(i);
    if (item === null) return null;
    items.push(item);
  }
  const byId = new Map<string, ProjectNode>();
  for (const n of nodes) {
    if (byId.has(n.id)) return null;
    byId.set(n.id, n);
  }
  // 親が在り、輪が無く、深さが上限まで。
  for (const n of nodes) {
    let depth = 1;
    let cur = n;
    while (cur.parentId !== null) {
      const parent = byId.get(cur.parentId);
      if (parent === undefined) return null;
      cur = parent;
      if (++depth > PROJECT_LIMITS.depth) return null;
    }
  }
  const ids = new Set(byId.keys());
  const keys = new Set<string>();
  for (const i of items) {
    if (ids.has(i.id) || !byId.has(i.nodeId)) return null;
    ids.add(i.id);
    const key = projectItemKey(i);
    if (key !== null) {
      if (keys.has(key)) return null;
      keys.add(key);
    }
  }
  if (selectedProjectId !== null && (typeof selectedProjectId !== 'string' || byId.get(selectedProjectId)?.parentId !== null)) return null;
  if (intakeId !== null && (typeof intakeId !== 'string' || !byId.has(intakeId))) return null;
  const expanded: string[] = [];
  for (const e of rawExpanded) {
    if (typeof e !== 'string' || !byId.has(e)) return null;
    expanded.push(e);
  }
  return { nodes, items, selectedProjectId: selectedProjectId as string | null, intakeId: intakeId as string | null, expanded };
}

/** プロジェクトの { id, name } の列(列の順)。 */
export function projectSummaries(doc: ProjectDoc): ProjectSummary[] {
  return doc.nodes.filter((n) => n.parentId === null).map((n) => ({ id: n.id, name: n.name }));
}
