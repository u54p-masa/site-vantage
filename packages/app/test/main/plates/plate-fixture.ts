// プレートの保存の試験の共通(詳細設計 §16.16): グループの定義・形・読み・まとめ・切り出しの控え・commit の入力と、handleDbMessage を直接呼ぶ口。
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach } from 'vitest';
import type { ClusterResult, Confidence, CylinderShape, PlaneShape, PlaceResult, Reading, Vec3Tuple } from '../../../src/shared/plate-api.ts';
import type { GroupDef } from '../../../src/shared/plate-group.ts';
import { matchKey, normalizeText } from '../../../src/shared/plate-text.ts';
import { createDbState, handleDbMessage, type CommitCrop, type CommitInput, type DbCoreOptions, type DbReply, type DbState } from '../../../src/main/plates/plate-db-core.ts';
import type { PlateCsvRow } from '../../../src/main/plates/plate-csv.ts';

export const INSTANCE_ID = '11111111-2222-4333-8444-555555555555';
export const INSTANCE_URL = 'https://ivion.example.test';
export const SITE_ID = 42;

export function useTmp(): () => string {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });
  return () => {
    const d = mkdtempSync(join(tmpdir(), 'sv-plate-'));
    dirs.push(d);
    return d;
  };
}

export const dbFile = (userData: string, siteId = SITE_ID): string => join(userData, 'plates', 'db', INSTANCE_ID, `${siteId}.sqlite`);

export function groupDef(id: string, over: Partial<GroupDef> = {}): GroupDef {
  return {
    id,
    rev: 1,
    builtin: false,
    enabled: true,
    name: { ja: `名前-${id}`, en: `name-${id}` },
    color: 3,
    detect: { prompt: 'plate', samWord: 'plate' },
    place: [{ facing: 'any', toleranceDeg: 30, floorHeight: null, ceilingMax: null, cylinder: 'any', radius: null, wall: 'any', size: null }],
    items: [
      { key: 'model', name: '型番', column: 'model' },
      { key: 'maker', name: 'メーカー', column: 'maker' },
      { key: 'room', name: '部屋', column: 'location' },
      { key: 'rating', name: '定格', column: null },
    ],
    hint: { text: '', script: 'mixed', vertical: false },
    direction: 'none',
    ...over,
  };
}

/** -y を向く縦の面(e2 = +z、e1 = +x)。 */
export function plane(center: Vec3Tuple, over: Partial<PlaneShape> = {}): PlaneShape {
  return { kind: 'plane', center, n: [0, -1, 0], e1: [1, 0, 0], e2: [0, 0, 1], w: 0.2, h: 0.1, fitted: true, ...over };
}

/** z の軸の円筒(中心での外向き -y)。 */
export function cylinder(center: Vec3Tuple, over: Partial<CylinderShape> = {}): CylinderShape {
  return {
    kind: 'cylinder', center, n: [0, -1, 0], axis: [0, 0, 1], axisPoint: [center[0], center[1] + 0.05, 0], radius: 0.05,
    tRange: [center[2] - 0.1, center[2] + 0.1], phiRange: [-0.5, 0.5], fitted: true, ...over,
  };
}

export const PLACE: PlaceResult = { facing: 90, floorHeight: 1.2, ceilingDistance: null, onCylinder: false, cylinderRadius: null, onWall: true, size: 0.2, place: 'wall', unknown: ['ceilingDistance'] };

export interface ReadingOptions {
  readonly confidence?: Confidence;
  readonly items?: Record<string, string>;
  readonly direction?: Pick<Reading, 'directionClass' | 'direction3d'>;
}

export function reading(cropId: string, text: string, o: ReadingOptions = {}): Reading {
  const normalized = normalizeText(text.split('\n'));
  return {
    cropId,
    vlm: { status: 'ok', readable: text !== '', lines: text === '' ? [] : text.split('\n'), items: o.items ?? {}, arrow: { kind: 'none' } },
    ocr: { status: 'ok', lines: text === '' ? [] : [{ text, score: 0.9, poly: [[0, 0], [10, 0], [10, 5], [0, 5]], vertical: false }], meanScore: text === '' ? 0 : 0.9 },
    confidence: o.confidence ?? (text === '' ? 'unreadable' : 'high'),
    adopted: text,
    normalized,
    key: matchKey(normalized),
    directionClass: o.direction?.directionClass ?? 'absent',
    direction3d: o.direction?.direction3d ?? null,
  };
}

export interface ClusterOptions {
  readonly rev?: number;
  readonly shape?: ClusterResult['shape'];
  readonly confidence?: Confidence;
  readonly direction?: ClusterResult['direction'];
  readonly representative?: string | null;
  readonly place?: PlaceResult;
}

export function cluster(groupId: string, center: Vec3Tuple, readings: readonly Reading[], o: ClusterOptions = {}): ClusterResult {
  const rep = o.representative !== undefined ? o.representative : (readings[0]?.cropId ?? null);
  const confidence = o.confidence ?? readings.find((r) => r.cropId === rep)?.confidence ?? 'unreadable';
  return {
    groupSnapshot: { groupId, rev: o.rev ?? 1 },
    sightingIds: readings.map((_, i) => i),
    readings,
    representative: rep,
    confidence,
    shape: o.shape ?? plane(center),
    place: o.place ?? PLACE,
    direction: o.direction ?? { kind: 'none', class: 'absent', vector: null, confidence: null },
    nearPanos: confidence === 'unreadable' ? [{ imageId: 7, distance: 2.5 }] : null,
    unknown: [],
  };
}

export function crop(imageId: number, quality: number, shape: ClusterResult['shape'], tag = imageId): CommitCrop {
  return {
    imageId,
    datasetId: 3,
    panoPosition: [shape.center[0], shape.center[1] - 2, 1.5],
    box: { x0: 10, x1: 20, y0: 30, y1: 40 },
    distance: 2,
    viewAngleDeg: 10,
    apparentPx: 80,
    quality,
    shape,
    outline: [[1, 2], [3, 4], [5, 6], [7, 8]],
    cropJpeg: new Uint8Array([0xff, 0xd8, 1, tag & 0xff, 0xff, 0xd9]),
    contextJpeg: new Uint8Array([0xff, 0xd8, 2, tag & 0xff, 0xff, 0xd9]),
  };
}

let runSeq = 0;
/** 実行の ID(UUID の形)。 */
export const runId = (): string => `00000000-0000-4000-8000-${String(++runSeq).padStart(12, '0')}`;

export function commitInput(clusters: readonly ClusterResult[], crops: Record<string, CommitCrop>, defs: readonly GroupDef[], over: { runId?: string; mergeDistanceCm?: number } = {}): CommitInput {
  return {
    run: {
      runId: over.runId ?? runId(),
      ending: 'done',
      startedAt: '2026-11-03T00:00:00.000Z',
      snapshots: defs.map((def) => ({ groupId: def.id, rev: def.rev, def })),
      targetCount: 10,
      models: [{ id: 'qwen', revision: 'r1' }],
      tier: 2,
      precision: 'fp16',
      form: 'gguf',
      conditions: { radius: 8, fine: false, readCount: 2, mergeDistanceCm: over.mergeDistanceCm ?? 30 },
      counts: { searched: 10, skipped: { nvrMissing: 1 }, placeMismatch: 2, readFailed: 0 },
    },
    clusters,
    crops,
  };
}

/** まとめ 1 つと、その読みの切り出しの控え(cropId は <prefix>-<i>、良さは qualities の順)。 */
export function simpleCluster(
  groupId: string,
  center: Vec3Tuple,
  texts: readonly string[],
  prefix: string,
  o: { qualities?: readonly number[]; imageBase?: number; rev?: number; items?: Record<string, string>; confidence?: Confidence; shape?: ClusterResult['shape'] } = {},
): { cluster: ClusterResult; crops: Record<string, CommitCrop> } {
  const shape = o.shape ?? plane(center);
  const readings = texts.map((t, i) => reading(`${prefix}-${i}`, t, { ...(o.items === undefined ? {} : { items: o.items }), ...(o.confidence === undefined ? {} : { confidence: o.confidence }) }));
  const crops: Record<string, CommitCrop> = {};
  texts.forEach((_, i) => {
    crops[`${prefix}-${i}`] = crop((o.imageBase ?? 100) + i, o.qualities?.[i] ?? 0.9 - i * 0.1, shape);
  });
  return { cluster: cluster(groupId, center, readings, { shape, ...(o.rev === undefined ? {} : { rev: o.rev }) }), crops };
}

// ---- handleDbMessage を直接呼ぶ ----

export interface Reply {
  readonly reply: DbReply;
  readonly chunks: (readonly PlateCsvRow[])[];
}

export class Core {
  readonly state: DbState;
  #id = 1;
  constructor(options: DbCoreOptions = {}) {
    this.state = createDbState(options);
  }

  raw(op: string, args?: unknown): Reply {
    const replies: DbReply[] = [];
    const chunks: (readonly PlateCsvRow[])[] = [];
    handleDbMessage(this.state, { id: this.#id++, op, args }, (r) => {
      if ('chunk' in r) chunks.push(r.chunk);
      else replies.push(r);
    });
    if (replies.length !== 1) throw new Error(`replies ${replies.length}`);
    return { reply: replies[0]!, chunks };
  }

  /** 成功の値(失敗なら例外)。 */
  ok<T>(op: string, args?: unknown): T {
    const r = this.raw(op, args).reply;
    if (!('ok' in r) || !r.ok) throw new Error(`${op} failed: ${JSON.stringify(r)}`);
    return r.value as T;
  }

  /** 失敗の種別と理由。 */
  fail(op: string, args?: unknown): { kind: string; reason?: string } {
    const r = this.raw(op, args).reply;
    if (!('ok' in r) || r.ok) throw new Error(`${op} did not fail`);
    return r.reason === undefined ? { kind: r.kind } : { kind: r.kind, reason: r.reason };
  }

  open(userData: string, over: Partial<{ instanceId: string; instanceUrl: string; siteId: unknown }> = {}): Reply {
    return this.raw('open', { userData, instanceId: INSTANCE_ID, instanceUrl: INSTANCE_URL, siteId: SITE_ID, ...over });
  }
}

/** 試験の確かめ用に、別の接続で読む(本体の読みの関数を通さない)。 */
export function sql<T = Record<string, unknown>>(file: string, query: string, ...params: (string | number | null)[]): T[] {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return db.prepare(query).all(...params) as T[];
  } finally {
    db.close();
  }
}

