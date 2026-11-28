// 部材の書き出しの組み立て(詳細設計 §18.4.4・§18.2.5・§20.4.5、機能設計 §17.7・§17.9.7・§19.10)。出す部材と階の組み立て、階の割り当て storeyOf、
// GlobalId の UUID(UUIDv5)、ifcExport・glbExport の payload、既定のファイル名、一時のファイルからの置き換え。
// 錠・推論の口・保存のダイアログの段取りは BimService が持つ。payload にインスタンスの鍵・サイト ID・パスを載せない(UUID だけ)。
import { createHash, randomUUID } from 'node:crypto';
import { open, rename, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { BIM_COLORS, type BimKindNameKey, type BimMember, type BimRecordMember } from '../../shared/bim-api.ts';
import { type BimObject, objectDisplayName } from '../../shared/bim-object-api.ts';
import type { FloorView } from '../../shared/bridge-api.ts';
import { type Result, err, ok } from '../../shared/result.ts';
import type { ExportMember, ExportObject, GlbExportPayload, IfcExportPayload } from '../ai/provider/inference-provider.ts';
import { instanceKey } from '../model3d/local-paths.ts';

/** サイトの名前空間の元の固定の UUID(§18.2.5)。変えると全部の GlobalId が変わる。 */
export const SV_IFC_NAMESPACE = '6f1d2a7e-3b9c-5e40-9a51-8c2f7d0e4b13';
/** 階の割り当ての許し(m。機能設計 §17.7.1)。 */
export const STOREY_MARGIN = 0.05;
/** 階の無いサイトの階の名前(機能設計 §17.7.1)。 */
export const DEFAULT_STOREY_NAME = '階 1';

export interface ExportStorey {
  readonly key: string;
  readonly building: string;
  readonly name: string;
  readonly elevation: number;
}

const settled = (m: BimRecordMember): boolean => m.state === 'approved' || m.state === 'edited';

/** 出す部材(承認と人が直した。オブジェクトを除く)。 */
export const exportable = (members: readonly BimRecordMember[]): BimMember[] => members.filter((m): m is BimMember => m.kind !== 'object' && settled(m));

/** 出すオブジェクトの候補(承認と人が直した。ファイルの照合は呼び手が行う。§20.4.5)。 */
export const exportableObjects = (members: readonly BimRecordMember[]): BimObject[] => members.filter((m): m is BimObject => m.kind === 'object' && settled(m));

/** オブジェクトの下端(外接箱の下端 center.z − size.z / 2。§20.4.5)。 */
export const objectBottom = (o: Pick<BimObject, 'box'>): number => o.box.center[2] - o.box.size[2] / 2;

/** 書き出すオブジェクトと記録に属するファイルの GLB。 */
export interface ExportObjectInput {
  readonly object: BimObject;
  readonly glb: Uint8Array;
}

/** 部材の下端(壁と柱は bottom、床と天井は height、配管は折れ線の最も低い z)。 */
export function memberBottom(m: Pick<BimMember, 'kind' | 'params'>): number {
  const p = m.params;
  switch (m.kind) {
    case 'wall':
    case 'column':
      return (p as { bottom: number }).bottom;
    case 'floor':
    case 'ceiling':
      return (p as { height: number }).height;
    case 'pipe':
      return Math.min(...(p as { axis: readonly (readonly number[])[] }).axis.map((a) => a[2]!));
  }
}

/** site model の階の列から階を組む。階の無いサイトは「階 1」(高さは出す部材の下端の最小)の 1 つ。 */
export function exportStoreys(floors: readonly FloorView[], members: readonly BimMember[], objects: readonly Pick<BimObject, 'box'>[] = []): ExportStorey[] {
  if (floors.length === 0) {
    const bottoms = [...members.map(memberBottom), ...objects.map(objectBottom)];
    return [{ key: 's0', building: '', name: DEFAULT_STOREY_NAME, elevation: bottoms.length === 0 ? 0 : Math.min(...bottoms) }];
  }
  return floors.map((f, i) => ({ key: `s${i}`, building: f.building ?? '', name: f.name, elevation: f.floor }));
}

/** 下端 + 0.05 m 以下に床がある階のうち床が最も高いもの。無ければ床の最も低い階。 */
export function storeyOf(m: Pick<BimMember, 'kind' | 'params'>, storeys: readonly ExportStorey[]): ExportStorey {
  return storeyAt(memberBottom(m), storeys);
}

/** オブジェクトの階(外接箱の下端で storeyOf と同じ規則。§20.4.5)。 */
export const objectStoreyOf = (o: Pick<BimObject, 'box'>, storeys: readonly ExportStorey[]): ExportStorey => storeyAt(objectBottom(o), storeys);

function storeyAt(bottom: number, storeys: readonly ExportStorey[]): ExportStorey {
  const limit = bottom + STOREY_MARGIN + 1e-9;
  let best: ExportStorey | null = null;
  let lowest = storeys[0]!;
  for (const s of storeys) {
    if (s.elevation < lowest.elevation) lowest = s;
    if (s.elevation <= limit && (best === null || s.elevation > best.elevation)) best = s;
  }
  return best ?? lowest;
}

// ---- GlobalId(§18.2.5) ----

const uuidBytes = (uuid: string): Buffer => Buffer.from(uuid.replace(/-/g, ''), 'hex');

/** UUIDv5(SHA-1。名前空間の 16 バイト + 名前の UTF-8)。 */
export function uuidV5(namespace: string, name: string): string {
  const h = createHash('sha1').update(uuidBytes(namespace)).update(Buffer.from(name, 'utf8')).digest();
  h[6] = (h[6]! & 0x0f) | 0x50;
  h[8] = (h[8]! & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

/** 階の名前の文字列(建物名 U+0000 階名 U+0000 床の高さを mm に丸めた整数)。 */
export const storeyName = (s: ExportStorey): string => `storey:${s.building}\u0000${s.name}\u0000${Math.round(s.elevation * 1000)}`;

/**
 * 要素の鍵 → UUID の表。鍵は project・site・building:<建物名>・storey:<階の key>・<部材の ID>・<部材の ID>/opening:<開口の ID>・
 * <部材の ID>/fill:<開口の ID>(door・window だけ)・<部材の ID>/segment:<区間の番号>。
 */
export function exportGuids(
  scope: { readonly instanceUrl: string; readonly siteId: number },
  storeys: readonly ExportStorey[],
  members: readonly BimMember[],
  objects: readonly Pick<BimObject, 'id'>[] = [],
): Record<string, string> {
  const ns = uuidV5(SV_IFC_NAMESPACE, `${instanceKey(scope.instanceUrl)}/${scope.siteId}`);
  const out: Record<string, string> = { project: uuidV5(ns, 'project'), site: uuidV5(ns, 'site') };
  for (const s of storeys) {
    out[`building:${s.building}`] = uuidV5(ns, `building:${s.building}`);
    out[`storey:${s.key}`] = uuidV5(ns, storeyName(s));
  }
  for (const m of members) {
    out[m.id] = m.id;
    if (m.kind === 'wall') {
      for (const o of m.params.openings) {
        out[`${m.id}/opening:${o.id}`] = uuidV5(m.id, `opening:${o.id}`);
        if (o.kind !== 'opening') out[`${m.id}/fill:${o.id}`] = uuidV5(m.id, `fill:${o.id}`);
      }
    }
    if (m.kind === 'pipe') for (let i = 0; i + 1 < m.params.axis.length; i++) out[`${m.id}/segment:${i}`] = uuidV5(m.id, `segment:${i}`);
  }
  // オブジェクトの GlobalId はオブジェクトの ID の UUID(§20.4.5)。
  for (const o of objects) out[o.id] = o.id;
  return out;
}

// ---- payload ----

const exportMember = (m: BimMember, storeyKey?: string): ExportMember => ({
  id: m.id,
  kind: m.kind,
  params: m.params,
  state: m.state,
  confidence: m.evidence.confidence,
  defaultThickness: m.defaultThickness,
  external: { ...m.external },
  ...(storeyKey === undefined ? {} : { storeyKey }),
});

/** 表示名(部材は種類の名前 + 通し番号、オブジェクトは objectDisplayName に kindNames.object を渡したもの)。 */
export const displayNames = (members: readonly BimMember[], kindNames: Readonly<Record<BimKindNameKey, string>>, objects: readonly BimObject[] = []): Record<string, string> => ({
  ...Object.fromEntries(members.map((m) => [m.id, `${kindNames[m.kind]} ${m.seq}`])),
  ...Object.fromEntries(objects.map((o) => [o.id, objectDisplayName(o, kindNames.object)])),
});

const base64 = (bytes: Uint8Array): string => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
const boxOf = (o: BimObject): ExportObject['box'] => ({ center: [...o.box.center], size: [...o.box.size], yaw: o.box.yaw });

export function ifcPayload(spec: {
  readonly scope: { readonly instanceUrl: string; readonly siteId: number };
  readonly siteName: string;
  readonly floors: readonly FloorView[];
  readonly members: readonly BimMember[];
  readonly objects?: readonly ExportObjectInput[];
  readonly kindNames: Readonly<Record<BimKindNameKey, string>>;
}): IfcExportPayload {
  const inputs = spec.objects ?? [];
  const objects = inputs.map((x) => x.object);
  const storeys = exportStoreys(spec.floors, spec.members, objects);
  return {
    members: spec.members.map((m) => exportMember(m, storeyOf(m, storeys).key)),
    objects: inputs.map(({ object: o, glb }) => ({
      id: o.id,
      name: objectDisplayName(o, spec.kindNames.object),
      state: o.state,
      confidence: o.evidence.confidence,
      points: o.points,
      touching: [...o.touching],
      labelName: o.nameCandidate?.name ?? null,
      external: { ...o.external },
      box: boxOf(o),
      storeyKey: objectStoreyOf(o, storeys).key,
      glb: base64(glb),
    })),
    storeys,
    siteName: spec.siteName,
    guids: exportGuids(spec.scope, storeys, spec.members, objects),
    names: displayNames(spec.members, spec.kindNames, objects),
  };
}

export const glbPayload = (members: readonly BimMember[], objects: readonly ExportObjectInput[], kindNames: Readonly<Record<BimKindNameKey, string>>): GlbExportPayload => ({
  members: members.map((m) => exportMember(m)),
  objects: objects.map(({ object: o, glb }) => ({ id: o.id, name: objectDisplayName(o, kindNames.object), box: boxOf(o), glb: base64(glb) })),
  names: displayNames(members, kindNames),
  colors: { ...BIM_COLORS },
});

/** 既定のファイル名「<サイトの名前>_YYYYMMDD-hhmm.<拡張子>」(時刻は PC の地方時)。 */
export function defaultExportName(siteName: string, now: Date, format: 'ifc' | 'glb'): string {
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${siteName}_${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}.${format}`;
}

// ---- 一時のファイルからの置き換え ----

/** 差し替えられる fs の口(試験で失敗を差し込む)。 */
export interface ExportFs {
  open: typeof open;
  rename: typeof rename;
  rm: typeof rm;
}
const defaultFs: ExportFs = { open, rename, rm };

/**
 * 選んだ先と同じフォルダに `.<名前>.<UUID>.tmp` で書いて fsync し、選んだ名前へ rename する。失敗・取り消しでは一時のファイルを消す。
 * 失敗は writeFailed、取り消しは aborted。
 */
export async function writeExportFile(path: string, bytes: Uint8Array, signal: AbortSignal, fs: ExportFs = defaultFs, uuid: () => string = randomUUID): Promise<Result<void>> {
  const tmp = join(dirname(path), `.${basename(path)}.${uuid()}.tmp`);
  const drop = async (r: Result<never>): Promise<Result<never>> => {
    await fs.rm(tmp, { force: true }).catch(() => undefined);
    return r;
  };
  if (signal.aborted) return err('aborted');
  try {
    const fh = await fs.open(tmp, 'w');
    try {
      await fh.writeFile(bytes);
      await fh.sync();
    } finally {
      await fh.close();
    }
  } catch {
    return drop(err('bim', { reason: 'writeFailed' }));
  }
  if (signal.aborted) return drop(err('aborted'));
  try {
    await fs.rename(tmp, path);
  } catch {
    return drop(err('bim', { reason: 'writeFailed' }));
  }
  return ok(undefined);
}
