// ダウンロード(PIN)で取得できなかったときの詳細なログ(詳細設計 §49.10)。1 回の取得で 1 ファイル(JSON)を
// <userData>/logs/download/<インスタンス>/<サイト>/<開始時刻>.json に置き、サイトごとに新しい SKIP_LOG_KEEP 回分だけを残す。
// 中身の組み立てとマスクは純関数。トークン・Cookie・mandate・署名は書かない。
import { createHash } from 'node:crypto';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { PinReason, PinSkipKind, PinSkipReason } from '../../shared/cache-api.ts';

/** サイトごとに残すログの回数。 */
export const SKIP_LOG_KEEP = 20;
/** 1 つのログに書く取得できなかった件の上限(件数そのものは skipped)。 */
export const SKIP_LOG_MAX_ENTRIES = 1000;
/** 参照・URL・メッセージの 1 つの文字列の最大の長さ。 */
export const SKIP_LOG_MAX_TEXT = 1024;
/** ログの形の版。 */
export const SKIP_LOG_VERSION = 1;
/** マスクした値。 */
export const MASK = '***';

/** 応答の見出しのうちログに残すもの。 */
export interface SkipLogHeaders {
  readonly contentType: string | null;
  readonly contentLength: string | null;
  readonly location: string | null;
}

/** 取得できなかった 1 件(マスクの前)。 */
export interface SkipTrace {
  readonly kind: PinSkipKind;
  /** アイコンの出どころ(POI の種類・POI)。アイコン以外は無い。 */
  readonly from?: readonly ('poiType' | 'poi')[];
  /** 元の参照の文字列(アイコンの参照・データセットの ID・storage_file_path など)。 */
  readonly ref: string;
  /** 解いた URL。解けない・解かない(データセット・パノラマ)は null。 */
  readonly url: string | null;
  readonly reason: PinSkipReason;
  /** 応答の HTTP の状態(要求を出して失敗したとき)。 */
  readonly status?: number;
  /** 失敗の種別とメッセージ(例外のとき)。 */
  readonly error?: string;
  readonly headers?: SkipLogHeaders;
}

/** ログの組み立ての入力。 */
export interface SkipLogInput {
  readonly startedAt: number;
  readonly endedAt: number;
  readonly instanceUrl: string;
  readonly siteId: number;
  readonly siteName: string;
  /** 終わりの状態(done は飛ばしがあった完了、stopped は中断)。 */
  readonly state: 'done' | 'stopped' | 'checked';
  readonly skipped: number;
  readonly traces: readonly SkipTrace[];
  /** 中断の理由と例外(stopped のとき)。 */
  readonly failure?: { readonly reason: PinReason; readonly error: string | null };
}

/** クエリの名前のうち値を伏せるもの(トークン・認証・署名・鍵・mandate・セッション・Cookie・AWS の署名)。 */
const SECRET_PARAM = /token|auth|sig|key|credential|mandate|session|cookie|secret|password|^x-amz-|^policy$/i;

const cap = (text: string): string => (text.length > SKIP_LOG_MAX_TEXT ? `${text.slice(0, SKIP_LOG_MAX_TEXT)}…` : text);

/**
 * 文字列からトークンらしいものを伏せる。URL は利用者情報を外し、SECRET_PARAM のクエリの値を MASK にする。
 * data: の URL は先頭の型だけを残す。文中の Bearer の値・JWT の形(eyJ で始まる 3 区間)・Cookie の値も伏せる。
 */
export function maskSecrets(text: string): string {
  const trimmed = text.trim();
  const data = /^data:([^,;]*)[^,]*,/i.exec(trimmed);
  if (data !== null) return `data:${data[1]}…(${trimmed.length} 字)`;
  const masked = text.replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi, (raw) => {
    try {
      const url = new URL(raw);
      url.username = '';
      url.password = '';
      for (const k of [...url.searchParams.keys()]) if (SECRET_PARAM.test(k)) url.searchParams.set(k, MASK);
      return url.toString();
    } catch {
      return raw.replace(/\?.*$/, `?${MASK}`);
    }
  });
  const relative = /^[^:\s]+\?/.test(masked)
    ? masked.replace(/([?&])([^=&#]+)=([^&#]*)/g, (all, sep: string, k: string) => (SECRET_PARAM.test(decodeURIComponent(k)) ? `${sep}${k}=${MASK}` : all))
    : masked;
  return cap(
    relative
      .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, `$1 ${MASK}`)
      .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, MASK)
      .replace(/\b(cookie|set-cookie|x-authorization|authorization)\s*[:=]\s*[^\s,;]+/gi, `$1=${MASK}`),
  );
}

/** 例外を「種別(状態): メッセージ」の 1 行へ(IvionError なら kind・status・reason)。 */
export function errorText(error: unknown): string {
  if (error instanceof Error) {
    const e = error as Error & { kind?: unknown; status?: unknown; reason?: unknown };
    const head = [typeof e.kind === 'string' ? e.kind : e.name, typeof e.status === 'number' ? String(e.status) : null, typeof e.reason === 'string' ? e.reason : null].filter((x) => x !== null).join(' ');
    return maskSecrets(e.message !== '' && e.message !== e.kind ? `${head}: ${e.message}` : head);
  }
  return maskSecrets(String(error));
}

/** インスタンスの URL のホストまで(オリジン)。読めなければ空。 */
const originOf = (url: string): string => {
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
};

/** ログの中身(JSON にする値)。traces は SKIP_LOG_MAX_ENTRIES 件まで、文字列はすべて maskSecrets を通す。 */
export function buildSkipLog(input: SkipLogInput): Record<string, unknown> {
  const entries = input.traces.slice(0, SKIP_LOG_MAX_ENTRIES).map((t) => ({
    kind: t.kind,
    ...(t.from === undefined || t.from.length === 0 ? {} : { from: [...t.from] }),
    ref: maskSecrets(t.ref),
    url: t.url === null ? null : maskSecrets(t.url),
    reason: t.reason,
    ...(t.status === undefined ? {} : { status: t.status }),
    ...(t.error === undefined ? {} : { error: maskSecrets(t.error) }),
    ...(t.headers === undefined
      ? {}
      : { headers: { contentType: t.headers.contentType === null ? null : cap(t.headers.contentType), contentLength: t.headers.contentLength === null ? null : cap(t.headers.contentLength), location: t.headers.location === null ? null : maskSecrets(t.headers.location) } }),
  }));
  return {
    version: SKIP_LOG_VERSION,
    startedAt: new Date(input.startedAt).toISOString(),
    endedAt: new Date(input.endedAt).toISOString(),
    instance: originOf(input.instanceUrl),
    siteId: input.siteId,
    siteName: cap(input.siteName),
    state: input.state,
    skipped: input.skipped,
    ...(input.failure === undefined ? {} : { failure: { reason: input.failure.reason, error: input.failure.error === null ? null : maskSecrets(input.failure.error) } }),
    entries,
    ...(input.traces.length > SKIP_LOG_MAX_ENTRIES ? { omitted: input.traces.length - SKIP_LOG_MAX_ENTRIES } : {}),
  };
}

/** フォルダ名に使えるインスタンスの ID(英数字と ._- の 64 字まで。他は sha256 の先頭 16 桁)。 */
export function logSegment(instanceId: string): string {
  return /^[A-Za-z0-9._-]{1,64}$/.test(instanceId) && instanceId !== '.' && instanceId !== '..' ? instanceId : createHash('sha256').update(instanceId).digest('hex').slice(0, 16);
}

/** ログのファイルのパス。名前は開始時刻の ISO 形式の : を - にしたもの(並べると時刻の順)。 */
export function skipLogPath(root: string, instanceId: string, siteId: number, startedAt: number): string {
  return join(root, logSegment(instanceId), String(siteId), `${new Date(startedAt).toISOString().replaceAll(':', '-')}.json`);
}

/** ログのファイルの操作(試験で偽にする)。 */
export interface SkipLogFs {
  mkdir(dir: string): Promise<void>;
  writeFile(path: string, text: string): Promise<void>;
  readdir(dir: string): Promise<string[]>;
  rm(path: string): Promise<void>;
}

export const nodeSkipLogFs: SkipLogFs = {
  mkdir: async (dir) => void (await mkdir(dir, { recursive: true })),
  writeFile: (path, text) => writeFile(path, text, 'utf8'),
  readdir: (dir) => readdir(dir),
  rm: (path) => rm(path, { force: true }),
};

/** サイトのフォルダの .json を名前の新しい順に keep 件だけ残し、消したパスを返す。 */
export async function pruneSkipLogs(dir: string, keep: number, fs: SkipLogFs = nodeSkipLogFs): Promise<string[]> {
  const names = (await fs.readdir(dir)).filter((n) => n.endsWith('.json')).sort().reverse();
  const old = names.slice(keep).map((n) => join(dir, n));
  for (const p of old) await fs.rm(p);
  return old;
}

/** ログを書き、古いものを間引く。書いたパスを返す(書けなければ null。仕事は止めない)。 */
export async function writeSkipLog(root: string, instanceId: string, input: SkipLogInput, fs: SkipLogFs = nodeSkipLogFs, keep = SKIP_LOG_KEEP): Promise<string | null> {
  const path = skipLogPath(root, instanceId, input.siteId, input.startedAt);
  const dir = join(root, logSegment(instanceId), String(input.siteId));
  try {
    await fs.mkdir(dir);
    await fs.writeFile(path, `${JSON.stringify(buildSkipLog(input), null, 2)}\n`);
    await pruneSkipLogs(dir, keep, fs);
    return path;
  } catch {
    return null;
  }
}
