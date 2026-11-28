// ノードの木(詳細設計 §5.4・§5.5)。点群と可視性の 2 つの階層を持ち、塊を受けて広げる。proxy は読むまで木に残し、読んだら同じ名前の実ノードで置き換える。
import { VISIBILITY_FULL, VISIBILITY_NONE, VISIBILITY_PARTIAL, type HierarchyChunk } from '../../shared/potree-hierarchy.ts';

export interface ByteRange {
  readonly offset: number;
  readonly size: number;
}

/** 選択が読むノード。 */
export interface LodNode {
  /** 描く点数(全不可視と proxy は 0)。 */
  readonly points: number;
  /** 未読の proxy か。 */
  readonly proxy: boolean;
}

interface TreeNode extends LodNode {
  /** 階層が述べる点数(全不可視でも元の値)。 */
  readonly rawPoints: number;
  readonly range: { readonly offset: number | null; readonly size: number | null };
}

interface VisibilityEntry {
  readonly type: number;
  readonly range: { readonly offset: number | null; readonly size: number | null };
}

const toRange = (r: { readonly offset: number | null; readonly size: number | null } | undefined): ByteRange | null =>
  r !== undefined && r.offset !== null && r.size !== null && r.size > 0 ? { offset: r.offset, size: r.size } : null;

/** ノードの読み方。 */
export type NodePlan =
  | { readonly kind: 'skip' }
  | { readonly kind: 'invalid' }
  | { readonly kind: 'read'; readonly points: number; readonly cloud: ByteRange; readonly mask: ByteRange | null };

/** proxy の塊の読み方。 */
export type ProxyPlan = { readonly kind: 'invalid' } | { readonly kind: 'read'; readonly cloud: ByteRange; readonly visibility: ByteRange | null };

export class NodeTree {
  readonly hasVisibility: boolean;
  readonly #nodes = new Map<string, TreeNode>();
  readonly #visibility = new Map<string, VisibilityEntry>();
  readonly #visibilityProxies = new Map<string, { readonly offset: number | null; readonly size: number | null }>();

  /** 根の塊で作る。可視性が無いデータセットは visibility が null。 */
  constructor(cloud: HierarchyChunk, visibility: HierarchyChunk | null) {
    this.hasVisibility = visibility !== null;
    this.insert(cloud, visibility);
  }

  /** 選択が読む表。 */
  get nodes(): ReadonlyMap<string, LodNode> {
    return this.#nodes;
  }

  get size(): number {
    return this.#nodes.size;
  }

  /** 塊を木へ入れる。proxy を同じ名前の実ノードで置き換える。 */
  insert(cloud: HierarchyChunk, visibility: HierarchyChunk | null): void {
    if (visibility !== null) {
      for (const p of visibility.proxies) this.#visibilityProxies.set(p.name, { offset: p.offset, size: p.size });
      for (const n of visibility.nodes) {
        this.#visibility.set(n.name, { type: n.visibility ?? -1, range: { offset: n.offset, size: n.size } });
        this.#visibilityProxies.delete(n.name);
      }
    }
    for (const p of cloud.proxies) this.#nodes.set(p.name, { points: 0, rawPoints: 0, proxy: true, range: { offset: p.offset, size: p.size } });
    for (const n of cloud.nodes) {
      const hidden = this.#visibility.get(n.name)?.type === VISIBILITY_NONE;
      this.#nodes.set(n.name, { points: hidden ? 0 : n.points, rawPoints: n.points, proxy: false, range: { offset: n.offset, size: n.size } });
    }
  }

  /** ノードの読み方。全不可視は通信しない。可視性の木に無いノードと未知の種別は invalid(ガイドは 2 つの木が同期すると定める)。 */
  planNode(name: string): NodePlan {
    const node = this.#nodes.get(name);
    if (node === undefined || node.proxy) return { kind: 'invalid' };
    let mask: ByteRange | null = null;
    if (this.hasVisibility) {
      const v = this.#visibility.get(name);
      if (v === undefined) return { kind: 'invalid' };
      if (v.type === VISIBILITY_NONE) return { kind: 'skip' };
      if (v.type === VISIBILITY_PARTIAL) {
        mask = toRange(v.range);
        if (mask === null) return { kind: 'invalid' };
      } else if (v.type !== VISIBILITY_FULL) {
        return { kind: 'invalid' };
      }
    }
    if (node.rawPoints === 0) return { kind: 'skip' };
    const cloud = toRange(node.range);
    return cloud === null ? { kind: 'invalid' } : { kind: 'read', points: node.rawPoints, cloud, mask };
  }

  /** proxy の読み方。可視性があれば同じ名前の塊も要る。 */
  planProxy(name: string): ProxyPlan {
    const node = this.#nodes.get(name);
    if (node === undefined || !node.proxy) return { kind: 'invalid' };
    const cloud = toRange(node.range);
    if (cloud === null) return { kind: 'invalid' };
    if (!this.hasVisibility) return { kind: 'read', cloud, visibility: null };
    const visibility = toRange(this.#visibilityProxies.get(name));
    return visibility === null ? { kind: 'invalid' } : { kind: 'read', cloud, visibility };
  }
}
