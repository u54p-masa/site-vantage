// 根から proxy を辿って全塊と全ノードの範囲を列挙する(詳細設計 §8.1・§8.6.2)。塊の読みは関数で受ける。
// 範囲が安全な整数を超える・ファイルの外を指すものは invalid。塊の合計が予算を超えたら unsupported。
import { readHierarchyChunk } from '../../shared/potree-hierarchy.ts';
import { IvionError } from '../ivion-client.ts';

export interface WalkChunk {
  readonly name: string;
  readonly offset: number;
  readonly size: number;
  readonly bytes: Uint8Array;
}

export interface WalkRange {
  readonly name: string;
  readonly offset: number;
  readonly size: number;
}

export interface WalkResult {
  readonly chunks: WalkChunk[];
  /** 大きさが 0 のノードは読まないので含めない。 */
  readonly nodes: WalkRange[];
}

/** 塊の合計の予算(複数のデータセットをまたいで減らす)。 */
export interface WalkBudget {
  remaining: number;
}

export interface WalkOptions {
  readonly firstChunkSize: number;
  readonly hierarchySize: number;
  readonly octreeSize: number;
  readonly visibility: boolean;
  readonly read: (offset: number, size: number, signal: AbortSignal) => Promise<Uint8Array>;
  readonly signal: AbortSignal;
  readonly budget: WalkBudget;
}

const invalid = (): IvionError => new IvionError('invalid', { reason: 'range' });

function inFile(offset: number | null, size: number | null, fileSize: number): { offset: number; size: number } {
  if (offset === null || size === null || !Number.isSafeInteger(offset + size) || offset + size > fileSize) throw invalid();
  return { offset, size };
}

export async function walkHierarchy(options: WalkOptions): Promise<WalkResult> {
  const chunks: WalkChunk[] = [];
  const nodes: WalkRange[] = [];
  const queue: { name: string; offset: number; size: number }[] = [{ name: 'r', ...inFile(0, options.firstChunkSize, options.hierarchySize) }];
  while (queue.length > 0) {
    const next = queue.shift()!;
    if (options.signal.aborted) throw new IvionError('aborted');
    if (next.size > options.budget.remaining) throw new IvionError('unsupported');
    options.budget.remaining -= next.size;
    const bytes = await options.read(next.offset, next.size, options.signal);
    if (options.signal.aborted) throw new IvionError('aborted');
    let parsed;
    try {
      parsed = readHierarchyChunk(bytes, next.name, options.visibility);
    } catch {
      throw invalid();
    }
    chunks.push({ ...next, bytes });
    for (const node of parsed.nodes) {
      const range = inFile(node.offset, node.size, options.octreeSize);
      if (range.size > 0) nodes.push({ name: node.name, ...range });
    }
    for (const proxy of parsed.proxies) queue.push({ name: proxy.name, ...inFile(proxy.offset, proxy.size, options.hierarchySize) });
  }
  return { chunks, nodes };
}
