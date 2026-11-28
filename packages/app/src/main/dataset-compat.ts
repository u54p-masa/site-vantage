// metadata の適合判定(詳細設計 §5.4)。適合しなければ unsupported を理由付きで返す。ガイドの対象(IVION 11.9.5 以降の BROTLI 形式)に合わせる。
import { type CloudAttribute, type CloudMetadata, MAX_READ_BYTES, type VisibilityMetadata } from '../shared/bridge-api.ts';
import type { Vec3 } from '../shared/node-box.ts';
import type { InvalidReason } from '../shared/result.ts';
import { IvionError } from './ivion-client.ts';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const unsupported = (reason: InvalidReason): IvionError => new IvionError('unsupported', { reason });

function vec3(v: unknown): Vec3 | null {
  if (!Array.isArray(v) || v.length !== 3 || !v.every((n) => typeof n === 'number' && Number.isFinite(n))) return null;
  return [v[0] as number, v[1] as number, v[2] as number];
}

function readAttributes(v: unknown): CloudAttribute[] | null {
  if (!Array.isArray(v)) return null;
  const out: CloudAttribute[] = [];
  for (const a of v) {
    if (!isRecord(a) || typeof a['name'] !== 'string' || typeof a['size'] !== 'number' || !Number.isInteger(a['size']) || a['size'] <= 0) return null;
    out.push({ name: a['name'], size: a['size'] });
  }
  return out;
}

function readFirstChunk(json: Record<string, unknown>): number | null {
  const h = json['hierarchy'];
  const n = isRecord(h) ? h['firstChunkSize'] : undefined;
  return typeof n === 'number' && Number.isSafeInteger(n) && n > 0 && n <= MAX_READ_BYTES ? n : null;
}

/** 属性が type × 3 か。 */
function hasTriple(raw: unknown[], name: string, type: string): boolean {
  return raw.some((a) => isRecord(a) && a['name'] === name && a['type'] === type && a['numElements'] === 3);
}

export function parseCloudMetadata(json: unknown): CloudMetadata {
  if (!isRecord(json)) throw unsupported('metadata');
  if (json['encoding'] !== 'BROTLI') throw unsupported('encoding');
  const attributes = readAttributes(json['attributes']);
  if (attributes === null) throw unsupported('metadata');
  const raw = json['attributes'] as unknown[];
  if (!hasTriple(raw, 'position', 'int32')) throw unsupported('noPosition');
  if (!hasTriple(raw, 'rgb', 'uint16')) throw unsupported('noRgb');
  const bb = json['boundingBox'];
  const min = isRecord(bb) ? vec3(bb['min']) : null;
  const max = isRecord(bb) ? vec3(bb['max']) : null;
  const scale = vec3(json['scale']);
  const offset = vec3(json['offset']);
  const firstChunkSize = readFirstChunk(json);
  if (min === null || max === null || scale === null || offset === null || firstChunkSize === null) throw unsupported('metadata');
  if (!scale.every((n) => n > 0) || !min.every((n, i) => n < (max[i] as number))) throw unsupported('metadata');
  const spacingRaw = json['spacing'];
  const spacing = typeof spacingRaw === 'number' && Number.isFinite(spacingRaw) && spacingRaw > 0 ? spacingRaw : Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 128;
  const points = json['points'];
  const rgb = raw.find((a) => isRecord(a) && a['name'] === 'rgb');
  const rgbMax = isRecord(rgb) ? vec3(rgb['max']) : null;
  return {
    points: typeof points === 'number' && Number.isFinite(points) && points >= 0 ? points : 0,
    boundingBox: { min, max },
    scale,
    offset,
    spacing,
    attributes,
    firstChunkSize,
    colorDivisor: rgbMax !== null && Math.max(...rgbMax) <= 255 ? 1 : 256,
  };
}

export function parseVisibilityMetadata(json: unknown): VisibilityMetadata {
  if (!isRecord(json)) throw unsupported('metadata');
  if (json['encoding'] !== 'BROTLI') throw unsupported('encoding');
  const firstChunkSize = readFirstChunk(json);
  if (firstChunkSize === null) throw unsupported('metadata');
  return { firstChunkSize };
}

/** ストリーミングに対応する最小の版(ガイドの対象)。 */
const MINIMUM_VERSION = [11, 9, 5] as const;

/** version.json の version が最小の版より古いか。読めなければ null(判定を飛ばす)。 */
export function isOlderThanMinimum(version: unknown): boolean | null {
  const m = typeof version === 'string' ? /^(\d+)\.(\d+)\.(\d+)/.exec(version.trim()) : null;
  if (m === null) return null;
  for (let i = 0; i < 3; i++) {
    const v = Number(m[i + 1]);
    const min = MINIMUM_VERSION[i] as number;
    if (v !== min) return v < min;
  }
  return false;
}
