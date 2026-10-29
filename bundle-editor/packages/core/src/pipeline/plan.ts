// エントリごとの扱いの仕分け(詳細設計 §4.8)。roundtrip は §2.2 の規則に当たる全部を変換に、
// export はマスクの計画(mask/plan.ts の MaskPlan)に当たるものだけを変換にする(開くパノラマの nvr・候補ノードを持つ点群のまとまり・処理する PLY)。
import type { Bundle } from '../bundle/bundle.ts';
import type { MaskPlan } from '../mask/plan.ts';
import type { ZipEntry } from '../zip/reader.ts';

export type CloudRole = 'metadata' | 'hierarchy' | 'octree';

export type EntryPlan =
  | { readonly kind: 'copy'; readonly entry: ZipEntry }
  /** dataset はデータセットの位置(DatasetInfo.position)、panorama はパノラマの番号(PanoramaInfo.index)。 */
  | { readonly kind: 'nvr'; readonly entry: ZipEntry; readonly dataset: number; readonly panorama: number }
  | { readonly kind: 'cloud'; readonly entry: ZipEntry; readonly dataset: number; readonly role: CloudRole }
  | { readonly kind: 'ply'; readonly entry: ZipEntry; readonly dataset: number };

export type PlanMode = 'roundtrip' | 'export';

/** 変換の扱い(copy 以外)。エントリの番号で引く。 */
type Transform = Exclude<EntryPlan, { readonly kind: 'copy' }> extends infer P
  ? P extends EntryPlan
    ? Omit<P, 'entry'>
    : never
  : never;

/** パノラマの nvr として扱う名前(データセットのフォルダ直下の pano/<数字>.nvr)。 */
const PANO_NVR_RE = /^pano\/(\d+)\.nvr$/;

/**
 * 仕分ける。結果はエントリの番号の順(bundle.reader.entries と同じ長さ)。
 * export は mask の計画に当たるものだけを変換にし、計画を省くか空なら全部写す。
 */
export function planEntries(bundle: Bundle, mode: PlanMode, mask?: MaskPlan): EntryPlan[] {
  const entries = bundle.reader.entries;
  const transforms = new Map<number, Transform>();
  if (mode === 'export') {
    if (mask !== undefined) addMaskTransforms(bundle, mask, transforms);
    return withTransforms(entries, transforms);
  }

  // 同じ名前のエントリは最初のものだけを変換し、2 つ目以降は写す(§2.1。構造の読みは最初のものを使う)。
  const firstIndexOf = new Map<string, number>();
  for (const entry of entries) if (!firstIndexOf.has(entry.name)) firstIndexOf.set(entry.name, entry.index);

  for (const ds of bundle.datasets) {
    const prefix = `${ds.folder}/`;
    for (const [name, index] of firstIndexOf) {
      if (!name.startsWith(prefix)) continue;
      const m = PANO_NVR_RE.exec(name.slice(prefix.length));
      if (m !== null) transforms.set(index, { kind: 'nvr', dataset: ds.position, panorama: Number(m[1]) });
    }
    if (ds.cloud !== null) {
      transforms.set(ds.cloud.metadata.index, { kind: 'cloud', dataset: ds.position, role: 'metadata' });
      transforms.set(ds.cloud.hierarchy.index, { kind: 'cloud', dataset: ds.position, role: 'hierarchy' });
      transforms.set(ds.cloud.octree.index, { kind: 'cloud', dataset: ds.position, role: 'octree' });
    }
    if (ds.ply !== null) transforms.set(ds.ply.index, { kind: 'ply', dataset: ds.position });
  }
  return withTransforms(entries, transforms);
}

/** export の変換: 計画のパノラマの nvr(計画が引いたエントリ)・候補ノードを持つデータセットの cloud/ の 3 エントリ・計画の PLY。 */
function addMaskTransforms(bundle: Bundle, mask: MaskPlan, transforms: Map<number, Transform>): void {
  for (const p of mask.panoramas) transforms.set(p.entryIndex, { kind: 'nvr', dataset: p.dataset, panorama: p.panorama });
  for (const c of mask.clouds) {
    const cloud = bundle.datasets[c.dataset]?.cloud ?? null;
    if (cloud === null) continue;
    transforms.set(cloud.metadata.index, { kind: 'cloud', dataset: c.dataset, role: 'metadata' });
    transforms.set(cloud.hierarchy.index, { kind: 'cloud', dataset: c.dataset, role: 'hierarchy' });
    transforms.set(cloud.octree.index, { kind: 'cloud', dataset: c.dataset, role: 'octree' });
  }
  for (const p of mask.plys) transforms.set(p.entryIndex, { kind: 'ply', dataset: p.dataset });
}

function withTransforms(entries: readonly ZipEntry[], transforms: ReadonlyMap<number, Transform>): EntryPlan[] {
  return entries.map((entry): EntryPlan => {
    const t = transforms.get(entry.index);
    return t === undefined ? { kind: 'copy', entry } : ({ ...t, entry } as EntryPlan);
  });
}
