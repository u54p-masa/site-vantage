// メッシュの worker の試験の共通の値(詳細設計 §17.5.3)。begin と、サイト座標の点からノードを組む関数。
import type { AffineMatrix12 } from '../../../src/shared/bridge-api.ts';
import type { MeshBoxL, MeshFrame } from '../../../src/shared/mesh-box.ts';
import type { Vec3 } from '../../../src/shared/node-box.ts';
import { type MeshBegin, type MeshNode, type MeshResponse, VOXEL_TABLE_LIMIT_BYTES } from '../../../src/renderer/mesh/mesh-protocol.ts';

export const IDENTITY: AffineMatrix12 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];

export function begin(over: { frame: MeshFrame; box: MeshBoxL; range: MeshBoxL; voxelSize?: number; voxelOrigin?: Vec3; tableLimitBytes?: number; generation?: number }): MeshBegin {
  return {
    type: 'begin',
    generation: over.generation ?? 1,
    frame: over.frame,
    box: over.box,
    range: over.range,
    voxel: { size: over.voxelSize ?? 0.02, origin: over.voxelOrigin ?? [0, 0, 0] },
    matrices: { '7': IDENTITY },
    tableLimitBytes: over.tableLimitBytes ?? VOXEL_TABLE_LIMIT_BYTES,
  };
}

/** サイト座標の点(倍精度)を nodeMin からの単精度にしてノードにする。 */
export function node(nodeMin: Vec3, sites: readonly Vec3[], colors: readonly (readonly [number, number, number])[] | null, target: 'voxel' | 'depth' = 'voxel', generation = 1): MeshNode {
  const positions = new Float32Array(sites.length * 3);
  sites.forEach((p, i) => {
    for (let a = 0; a < 3; a++) positions[i * 3 + a] = p[a]! - nodeMin[a]!;
  });
  const c = colors === null ? null : Uint8Array.from(colors.flat());
  return { type: 'node', generation, target, dataset: 7, nodeMin, points: sites.length, positions, colors: c };
}

export function collector(): { readonly out: MeshResponse[]; readonly post: (m: MeshResponse) => void } {
  const out: MeshResponse[] = [];
  return { out, post: (m) => void out.push(m) };
}
