// プロジェクトのツリーの純関数(詳細設計 §63.4)。文書を替える関数は新しい文書を返し、引数を書き換えない。DOM も Angular も持たない。
// 移植元は mmview2 の project-explorer-tree.ts の組み立ての考え方と、同じアイテムは 1 か所だけの鍵(itemKey)。
import { IVION_CAPABILITIES, type SiteCapabilities } from './bridge-api.ts';
import { PROJECT_LIMITS, REF_ITEM_KINDS, type ProjectDoc, type ProjectItem, type ProjectNode, type RefItemKind, normalizeProjectName, projectItemKey } from './project-api.ts';
import { type Result, err, ok } from './result.ts';

export const itemKey = projectItemKey;
export const refKey = (kind: RefItemKind, ref: string): string => `${kind}#${ref}`;

export function findItemByKey(doc: ProjectDoc, key: string): ProjectItem | undefined {
  return doc.items.find((i) => itemKey(i) === key);
}

export const projectsOf = (doc: ProjectDoc): ProjectNode[] => doc.nodes.filter((n) => n.parentId === null);
export const childNodes = (doc: ProjectDoc, parentId: string): ProjectNode[] => doc.nodes.filter((n) => n.parentId === parentId);
export const childItems = (doc: ProjectDoc, nodeId: string): ProjectItem[] => doc.items.filter((i) => i.nodeId === nodeId);
const nodeOf = (doc: ProjectDoc, id: string): ProjectNode | undefined => doc.nodes.find((n) => n.id === id);

/** そのノードからプロジェクトまでの列(自分が先頭)。無ければ空。 */
function ancestry(doc: ProjectDoc, nodeId: string): ProjectNode[] {
  const out: ProjectNode[] = [];
  let cur = nodeOf(doc, nodeId);
  while (cur !== undefined && out.length <= PROJECT_LIMITS.depth) {
    out.push(cur);
    cur = cur.parentId === null ? undefined : nodeOf(doc, cur.parentId);
  }
  return out;
}

export function projectOf(doc: ProjectDoc, nodeId: string): string | null {
  const a = ancestry(doc, nodeId);
  return a.length === 0 ? null : a[a.length - 1]!.id;
}

/** プロジェクトを 1 とする深さ(無いノードは 0)。 */
export const depthOf = (doc: ProjectDoc, nodeId: string): number => ancestry(doc, nodeId).length;

/** プロジェクトからそのノードまでの名前の列。 */
export const nodePath = (doc: ProjectDoc, nodeId: string): string[] => ancestry(doc, nodeId).map((n) => n.name).reverse();

/** そのノードと下のノードの ID と、その中のアイテムの数。 */
export function subtree(doc: ProjectDoc, nodeId: string): { readonly nodes: ReadonlySet<string>; readonly items: number } {
  const nodes = new Set<string>();
  if (nodeOf(doc, nodeId) === undefined) return { nodes, items: 0 };
  nodes.add(nodeId);
  let grew = true;
  while (grew) {
    grew = false;
    for (const n of doc.nodes) {
      if (n.parentId !== null && nodes.has(n.parentId) && !nodes.has(n.id)) {
        nodes.add(n.id);
        grew = true;
      }
    }
  }
  return { nodes, items: doc.items.filter((i) => nodes.has(i.nodeId)).length };
}

/**
 * そのノードの下(深さを問わない)のアイテムを、ツリーの表示の順(各ノードの直下はフォルダの下を先、アイテムを後)で返す。展開の状態によらない。
 * 無いノードは空(まとめての表示の切り替えの対象を集める。詳細設計 §63.5.4)。
 */
export function subtreeItems(doc: ProjectDoc, nodeId: string): ProjectItem[] {
  const out: ProjectItem[] = [];
  if (nodeOf(doc, nodeId) === undefined) return out;
  const seen = new Set<string>();
  const walk = (id: string): void => {
    if (seen.has(id)) return;
    seen.add(id);
    for (const node of childNodes(doc, id)) walk(node.id);
    out.push(...childItems(doc, id));
  };
  walk(nodeId);
  return out;
}

/** 既定の名前 `<base> <count + 1>`(100 字で切る)。 */
export function defaultName(base: string, count: number): string {
  return Array.from(`${base} ${count + 1}`).slice(0, PROJECT_LIMITS.nameLength).join('');
}

/** ノードを足す。プロジェクトはそれを選び、フォルダは親を展開する。 */
export function addNode(doc: ProjectDoc, node: ProjectNode): Result<ProjectDoc> {
  if (doc.nodes.length >= PROJECT_LIMITS.nodes || doc.nodes.some((n) => n.id === node.id)) return err('invalidArgument');
  if (node.parentId === null) return ok({ ...doc, nodes: [...doc.nodes, node], selectedProjectId: node.id });
  const depth = depthOf(doc, node.parentId);
  if (depth === 0 || depth + 1 > PROJECT_LIMITS.depth) return err('invalidArgument');
  const expanded = doc.expanded.includes(node.parentId) ? doc.expanded : [...doc.expanded, node.parentId];
  return ok({ ...doc, nodes: [...doc.nodes, node], expanded });
}

export function renameNode(doc: ProjectDoc, id: string, input: string): ProjectDoc {
  const name = normalizeProjectName(input);
  if (name === null || nodeOf(doc, id) === undefined) return doc;
  return { ...doc, nodes: doc.nodes.map((n) => (n.id === id ? { ...n, name } : n)) };
}

export function renameItem(doc: ProjectDoc, id: string, input: string): ProjectDoc {
  const name = normalizeProjectName(input);
  if (name === null || !doc.items.some((i) => i.id === id)) return doc;
  return { ...doc, items: doc.items.map((i) => (i.id === id ? { ...i, name } : i)) };
}

/** 下のノードと中のアイテムを消し、取り込み先・展開から外す。選んだプロジェクトを消したら残りの先頭を選ぶ。 */
export function removeNode(doc: ProjectDoc, id: string): ProjectDoc {
  const { nodes: gone } = subtree(doc, id);
  if (gone.size === 0) return doc;
  const nodes = doc.nodes.filter((n) => !gone.has(n.id));
  const selectedProjectId = doc.selectedProjectId !== null && gone.has(doc.selectedProjectId) ? (nodes.find((n) => n.parentId === null)?.id ?? null) : doc.selectedProjectId;
  return {
    nodes,
    items: doc.items.filter((i) => !gone.has(i.nodeId)),
    selectedProjectId,
    intakeId: doc.intakeId !== null && gone.has(doc.intakeId) ? null : doc.intakeId,
    expanded: doc.expanded.filter((e) => !gone.has(e)),
  };
}

export interface AddItemsResult {
  readonly doc: ProjectDoc;
  readonly added: readonly ProjectItem[];
  /** 足さなかったもの。existing は既に入っている行(件数の上限で止めたものは null)。 */
  readonly skipped: readonly { readonly item: ProjectItem; readonly existing: ProjectItem | null }[];
}

/** アイテムを末尾へ足す。鍵が既にある・同じ呼び出しの中で重なるものは足さない。視点はいつも足す。 */
export function addItems(doc: ProjectDoc, nodeId: string, items: readonly ProjectItem[]): AddItemsResult {
  if (nodeOf(doc, nodeId) === undefined) return { doc, added: [], skipped: items.map((item) => ({ item, existing: null })) };
  const byKey = new Map<string, ProjectItem>();
  for (const i of doc.items) {
    const k = itemKey(i);
    if (k !== null) byKey.set(k, i);
  }
  const added: ProjectItem[] = [];
  const skipped: { item: ProjectItem; existing: ProjectItem | null }[] = [];
  for (const raw of items) {
    const item = { ...raw, nodeId } as ProjectItem;
    const k = itemKey(item);
    const existing = k === null ? undefined : byKey.get(k);
    if (existing !== undefined) {
      skipped.push({ item, existing });
      continue;
    }
    if (doc.items.length + added.length >= PROJECT_LIMITS.items) {
      skipped.push({ item, existing: null });
      continue;
    }
    if (k !== null) byKey.set(k, item);
    added.push(item);
  }
  return { doc: added.length === 0 ? doc : { ...doc, items: [...doc.items, ...added] }, added, skipped };
}

export function removeItem(doc: ProjectDoc, id: string): ProjectDoc {
  return doc.items.some((i) => i.id === id) ? { ...doc, items: doc.items.filter((i) => i.id !== id) } : doc;
}

/** 入れ替える相手の列の位置(動かせなければ null)。 */
function swapTarget<T extends { readonly id: string }>(list: readonly T[], same: (x: T) => boolean, id: string, dir: -1 | 1): readonly [number, number] | null {
  const idx = list.findIndex((x) => x.id === id);
  if (idx < 0) return null;
  let j = idx + dir;
  while (j >= 0 && j < list.length && !same(list[j]!)) j += dir;
  return j >= 0 && j < list.length ? [idx, j] : null;
}

function swapped<T>(list: readonly T[], a: number, b: number): T[] {
  const out = [...list];
  [out[a], out[b]] = [out[b]!, out[a]!];
  return out;
}

export function canMoveSibling(doc: ProjectDoc, id: string, dir: -1 | 1): boolean {
  const node = nodeOf(doc, id);
  if (node !== undefined) return node.parentId !== null && swapTarget(doc.nodes, (n) => n.parentId === node.parentId, id, dir) !== null;
  const item = doc.items.find((i) => i.id === id);
  return item !== undefined && swapTarget(doc.items, (i) => i.nodeId === item.nodeId, id, dir) !== null;
}

/** 同じ親のフォルダ同士・同じノードのアイテム同士で 1 つ前(−1)・後ろ(+1)と入れ替える。プロジェクトと端は動かさない。 */
export function moveSibling(doc: ProjectDoc, id: string, dir: -1 | 1): ProjectDoc {
  if (!canMoveSibling(doc, id, dir)) return doc;
  const node = nodeOf(doc, id);
  if (node !== undefined) {
    const [a, b] = swapTarget(doc.nodes, (n) => n.parentId === node.parentId, id, dir)!;
    return { ...doc, nodes: swapped(doc.nodes, a, b) };
  }
  const item = doc.items.find((i) => i.id === id)!;
  const [a, b] = swapTarget(doc.items, (i) => i.nodeId === item.nodeId, id, dir)!;
  return { ...doc, items: swapped(doc.items, a, b) };
}

export function setIntake(doc: ProjectDoc, id: string | null): ProjectDoc {
  if (id !== null && nodeOf(doc, id) === undefined) return doc;
  return id === doc.intakeId ? doc : { ...doc, intakeId: id };
}

export function selectProject(doc: ProjectDoc, id: string): ProjectDoc {
  const node = nodeOf(doc, id);
  if (node === undefined || node.parentId !== null || doc.selectedProjectId === id) return doc;
  return { ...doc, selectedProjectId: id };
}

export function toggleExpanded(doc: ProjectDoc, id: string): ProjectDoc {
  if (nodeOf(doc, id) === undefined) return doc;
  return { ...doc, expanded: doc.expanded.includes(id) ? doc.expanded.filter((e) => e !== id) : [...doc.expanded, id] };
}

/** そのノードと祖先を展開する(入れたアイテムが見えるように)。 */
export function expandTo(doc: ProjectDoc, nodeId: string): ProjectDoc {
  const ids = ancestry(doc, nodeId).map((n) => n.id).filter((id) => !doc.expanded.includes(id));
  return ids.length === 0 ? doc : { ...doc, expanded: [...doc.expanded, ...ids.reverse()] };
}

/**
 * そのモデルを指す 3D モデルのアイテムが、そのプロジェクトの下(深さを問わない)にあればそれ(詳細設計 §63.4、機能設計 §63.3.3)。
 * 鍵 model3d#<modelId> で引くので見つかるのは多くても 1 件。別のプロジェクトにある・無い・projectId が null なら undefined。
 */
export function modelItemIn(doc: ProjectDoc, projectId: string | null, modelId: string): ProjectItem | undefined {
  if (projectId === null) return undefined;
  const item = findItemByKey(doc, refKey('model3d', modelId));
  return item !== undefined && projectOf(doc, item.nodeId) === projectId ? item : undefined;
}

export type TreeRow =
  | { readonly type: 'node'; readonly id: string; readonly depth: number; readonly node: ProjectNode; readonly expanded: boolean; readonly hasChildren: boolean }
  | { readonly type: 'item'; readonly id: string; readonly depth: number; readonly item: ProjectItem };

/** 実体の種類のうち、その機能を持つサイトで出すもの(詳細設計 §72.7.6)。POI は poi、3D モデルは model3d が真のときだけ。並びは REF_ITEM_KINDS の順。 */
export function refKindsFor(c: SiteCapabilities): readonly RefItemKind[] {
  return REF_ITEM_KINDS.filter((k) => (k === 'poi' ? c.poi : k === 'model3d' ? c.model3d : true));
}

/**
 * 表示行。ノードの直下はフォルダを先、アイテムを後に並べ、展開していないフォルダの下は出さない。深さはプロジェクトの直下を 0 とする。
 * 開いているサイトが持たない機能のアイテム(bundle の POI・3D モデル)は出さない(文書には残す。詳細設計 §72.7.6)。視点と関連は機能の一覧ではないので出す。
 */
export function treeRows(doc: ProjectDoc, projectId: string | null, c: SiteCapabilities = IVION_CAPABILITIES): TreeRow[] {
  if (projectId === null || nodeOf(doc, projectId) === undefined) return [];
  const expanded = new Set(doc.expanded);
  const kinds = new Set<string>(refKindsFor(c));
  const shown = (i: ProjectItem): boolean => i.kind === 'viewpoint' || i.kind === 'related' || kinds.has(i.kind);
  const rows: TreeRow[] = [];
  const walk = (parentId: string, depth: number): void => {
    if (depth >= PROJECT_LIMITS.depth) return;
    for (const node of childNodes(doc, parentId)) {
      const open = expanded.has(node.id);
      rows.push({ type: 'node', id: node.id, depth, node, expanded: open, hasChildren: doc.nodes.some((n) => n.parentId === node.id) || doc.items.some((i) => i.nodeId === node.id && shown(i)) });
      if (open) walk(node.id, depth + 1);
    }
    for (const item of childItems(doc, parentId)) if (shown(item)) rows.push({ type: 'item', id: item.id, depth, item });
  };
  walk(projectId, 0);
  return rows;
}
