// 点群の版(詳細設計 §15.8.3、機能設計 §14.10)。データセットごとに metadata.json の SHA-256・hierarchy.bin の全体の SHA-256・octree.bin の全長の組。
// hierarchy.bin は Range で 64 MiB ずつ読みながら SHA-256 を求め、長さは PinSource.probe(Content-Range の全長)で読む。
// 覚え: userData/ai/cloud-versions.json に、データセットごとの 3 つのファイルの {etag, length} と求めた版を置き、どれも同じなら求め直さない。
// ETag が無いファイルがあれば毎回求める。求められない(読めない・取り消し)データセットは null(確かめられない)として返し、覚えを書かない。
// PIN したサイトはキャッシュの記録から求める(取り込みのときにつなぐ)。
import { createHash, type Hash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { CloudVersion } from '../../shared/ai-api.ts';
import { writeJsonAtomic } from '../json-file.ts';
import type { DataRef, PinSource } from '../site-session.ts';

/** 使う通信の口。 */
export type CloudVersionSource = Pick<PinSource, 'probe' | 'fetchTo'>;

/** 覚えの範囲(インスタンスの URL は正規化の後)。 */
export interface CloudVersionScope {
  readonly instanceUrl: string;
  readonly siteId: number;
}

/** hierarchy.bin を読む 1 回の大きさ。 */
export const HIERARCHY_CHUNK_BYTES = 64 * 1024 * 1024;
const MEMO_FORMAT = 1;

const FILES = {
  metadata: { prefixPath: 'cloud/metadata.json' },
  hierarchy: { layer: 'cloud', file: 'hierarchy' },
  octree: { layer: 'cloud', file: 'octree' },
} as const satisfies Record<string, DataRef>;
type FileName = keyof typeof FILES;
const FILE_NAMES = Object.keys(FILES) as FileName[];

interface FileStamp {
  readonly etag: string;
  readonly length: number;
}
interface MemoEntry {
  readonly files: Readonly<Record<FileName, FileStamp>>;
  readonly version: CloudVersion;
}
interface MemoFile {
  readonly format: typeof MEMO_FORMAT;
  readonly entries: Record<string, MemoEntry>;
}

/** userData の下の覚えのファイル。 */
export const cloudVersionsFile = (userData: string): string => join(userData, 'ai', 'cloud-versions.json');

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isHex64 = (v: unknown): boolean => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
const isLength = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

function isMemoEntry(v: unknown): v is MemoEntry {
  if (!isRecord(v) || !isRecord(v['files']) || !isRecord(v['version'])) return false;
  const files = v['files'];
  const version = v['version'];
  return (
    FILE_NAMES.every((n) => isRecord(files[n]) && typeof files[n]['etag'] === 'string' && isLength(files[n]['length'])) &&
    isHex64(version['metadataSha256']) &&
    isHex64(version['hierarchySha256']) &&
    isLength(version['octreeLength'])
  );
}

const keyOf = (scope: CloudVersionScope, datasetId: number): string => `${scope.siteId}:${datasetId}@${scope.instanceUrl}`;

export class CloudVersions {
  readonly #file: string;
  #memo: Map<string, MemoEntry> | null = null;

  /** file は cloudVersionsFile(userData)。 */
  constructor(file: string) {
    this.#file = file;
  }

  /** 覚えを読む。無い・壊れているときは空(求め直す)。 */
  #load(): Map<string, MemoEntry> {
    if (this.#memo !== null) return this.#memo;
    const memo = new Map<string, MemoEntry>();
    try {
      const json: unknown = JSON.parse(readFileSync(this.#file, 'utf8'));
      if (isRecord(json) && json['format'] === MEMO_FORMAT && isRecord(json['entries'])) {
        for (const [k, e] of Object.entries(json['entries'])) if (isMemoEntry(e)) memo.set(k, e);
      }
    } catch {
      // 無い・読めない覚えは空とする。
    }
    this.#memo = memo;
    return memo;
  }

  #save(memo: Map<string, MemoEntry>): void {
    try {
      mkdirSync(dirname(this.#file), { recursive: true });
      const out: MemoFile = { format: MEMO_FORMAT, entries: Object.fromEntries(memo) };
      writeJsonAtomic(this.#file, out);
    } catch {
      // 覚えを書けなくても版は返す(次は求め直す)。
    }
  }

  /** データセットの ID(10 進の文字列)→ 版か null。取り消されたら残りは null。 */
  async compute(scope: CloudVersionScope, source: CloudVersionSource, datasetIds: readonly number[], signal: AbortSignal): Promise<Record<string, CloudVersion | null>> {
    const memo = this.#load();
    const out: Record<string, CloudVersion | null> = {};
    let changed = false;
    for (const id of datasetIds) {
      if (signal.aborted) {
        out[String(id)] = null;
        continue;
      }
      try {
        const found = await this.#one(scope, source, id, memo, signal);
        out[String(id)] = found.version;
        if (found.memo !== null) {
          memo.set(keyOf(scope, id), found.memo);
          changed = true;
        }
      } catch {
        out[String(id)] = null;
      }
    }
    if (changed) this.#save(memo);
    return out;
  }

  async #one(scope: CloudVersionScope, source: CloudVersionSource, id: number, memo: Map<string, MemoEntry>, signal: AbortSignal): Promise<{ version: CloudVersion; memo: MemoEntry | null }> {
    const probes = {} as Record<FileName, { size: number; etag: string | null }>;
    for (const name of FILE_NAMES) probes[name] = await source.probe(id, FILES[name]);
    if (signal.aborted) throw new Error('aborted');
    const stamps = FILE_NAMES.every((n) => probes[n].etag !== null) ? (Object.fromEntries(FILE_NAMES.map((n) => [n, { etag: probes[n].etag!, length: probes[n].size }])) as Record<FileName, FileStamp>) : null;
    const known = memo.get(keyOf(scope, id));
    if (stamps !== null && known !== undefined && FILE_NAMES.every((n) => known.files[n].etag === stamps[n].etag && known.files[n].length === stamps[n].length)) {
      return { version: known.version, memo: null };
    }
    const metadataSha256 = await hashFile(source, id, 'metadata', probes.metadata, signal);
    const hierarchySha256 = await hashFile(source, id, 'hierarchy', probes.hierarchy, signal);
    const version: CloudVersion = { metadataSha256, hierarchySha256, octreeLength: probes.octree.size };
    return { version, memo: stamps === null ? null : { files: stamps, version } };
  }
}

/**
 * ファイルの全体を 64 MiB ずつ読みながら SHA-256 を求める。読みの途中のやり直し(sink.reset)では、その範囲の前までの状態へ戻す。
 * 読んだ ETag が probe と違えば(途中で変わった)失敗。
 */
async function hashFile(source: CloudVersionSource, id: number, name: FileName, probe: { size: number; etag: string | null }, signal: AbortSignal): Promise<string> {
  let hash: Hash = createHash('sha256');
  for (let offset = 0; offset < probe.size; offset += HIERARCHY_CHUNK_BYTES) {
    const size = Math.min(HIERARCHY_CHUNK_BYTES, probe.size - offset);
    const base = hash.copy();
    let current = hash;
    const fetched = await source.fetchTo(
      id,
      FILES[name],
      offset,
      size,
      {
        write: async (chunk) => {
          current.update(chunk);
        },
        reset: async () => {
          current = base.copy();
        },
      },
      signal,
    );
    if (fetched.length !== size || (probe.etag !== null && fetched.etag !== null && fetched.etag !== probe.etag)) throw new Error('changed');
    hash = current;
  }
  return hash.digest('hex');
}
