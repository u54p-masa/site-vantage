// safe-log.ts(詳細設計 §5.8、機能設計 §1.4)。
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { logLine, safeLog, type LogFields } from '../../src/main/safe-log.ts';
import { loggedIn, makeBackend, NODE_COMPRESSED, NODE_PLAIN, settle } from './backend-harness.ts';
import { useTmp } from './helpers.ts';

const tmp = useTmp();
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('safe-log', () => {
  beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => undefined));

  it('UT-170 固定の項目だけを出す', () => {
    const line = logLine('readFailed', { kind: 'server', status: 503, datasetId: 7, url: 'https://x/?sig=URLMARK', headers: { a: 'HEADERMARK' }, message: 'MESSAGEMARK', node: 'r0NODEMARK' } as unknown as LogFields);
    expect(line).toBe('[site-vantage] readFailed kind=server status=503 dataset=7');
    const withError = logLine('ipcFailed', { kind: new Error('ERRORMARK') } as unknown as LogFields);
    expect(withError).toBe('[site-vantage] ipcFailed');
  });
  it('UT-9354 bundle の警告の件数とコードだけを出し、コードの形でないものは落とす(詳細設計 §5.8・§72.6.4)', () => {
    expect(logLine('bundleWarnings', { count: 3, codes: ['SITE_MODEL_UNREADABLE', 'PANO_INFO_MISSING'] })).toBe('[site-vantage] bundleWarnings count=3 codes=SITE_MODEL_UNREADABLE,PANO_INFO_MISSING');
    const bad = { count: '/home/a.bundle', codes: ['/home/a.bundle', 'OK_1', 'x y', 7] } as unknown as LogFields;
    expect(logLine('bundleWarnings', bad)).toBe('[site-vantage] bundleWarnings codes=OK_1');
    expect(logLine('bundleWarnings', { codes: 'SITE' } as unknown as LogFields)).toBe('[site-vantage] bundleWarnings');
  });
  it('型を外して渡された秘密を落とす', () => {
    const bad = { kind: 'https://x/?sig=secret', status: 'Bearer secret', datasetId: 'secret' } as unknown as LogFields;
    expect(logLine('ipcFailed', bad)).toBe('[site-vantage] ipcFailed');
  });
  it('console.error へ出す', () => {
    safeLog('authFailed');
    expect(console.error).toHaveBeenCalledWith('[site-vantage] authFailed');
  });
  it('UT-171 src/main の console の直接呼び出しは safe-log.ts だけ', () => {
    const dir = join(process.cwd(), 'src/main');
    const files = readdirSync(dir).filter((f) => f.endsWith('.ts'));
    expect(files).toContain('safe-log.ts');
    for (const f of files) {
      if (f === 'safe-log.ts') continue;
      expect(readFileSync(join(dir, f), 'utf8'), f).not.toMatch(/\bconsole\./);
    }
  });
  it('UT-1321 src/main/model3d は console を直接呼ばない', () => {
    const dir = join(process.cwd(), 'src/main/model3d');
    const files = readdirSync(dir).filter((f) => f.endsWith('.ts'));
    expect(files).toContain('model3d-backend.ts');
    for (const f of files) expect(readFileSync(join(dir, f), 'utf8'), f).not.toMatch(/\bconsole\./);
  });
  it('UT-172 fetch の例外のメッセージは kind へ分類したら捨てる', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const mark = 'https://secret.example/?token=FETCHMARK';
    const reject = (prefix: string) => () => {
      throw new Error(`${prefix} ${mark}`);
    };
    const spies = (['log', 'info', 'warn', 'debug'] as const).map((k) => vi.spyOn(console, k).mockImplementation(() => undefined));
    const errorSpy = vi.mocked(console.error);
    const leaked = (v: unknown): void => {
      expect(JSON.stringify(v)).not.toContain('FETCHMARK');
      expect(JSON.stringify([errorSpy.mock.calls, ...spies.map((s) => s.mock.calls)])).not.toContain('FETCHMARK');
    };

    const failingApi = makeBackend(tmp(), { '/api/sites': reject('net::ERR_FAILED') });
    loggedIn(failingApi);
    // 届かない失敗はオフラインの一覧(PIN したサイト)で返す(詳細設計 §8.10.4)。
    const network = await failingApi.b.sitesList();
    expect(network).toEqual({ sites: [], offline: 'unreachable' });
    leaked(network);

    const certApi = makeBackend(tmp(), { '/api/sites': reject('net::ERR_CERT_DATE_INVALID') });
    loggedIn(certApi);
    const tls = await certApi.b.sitesList().catch((e: unknown) => e as { kind: string });
    expect((tls as { kind: string }).kind).toBe('tls');
    leaked(String(tls));

    const failingRead = makeBackend(tmp(), { 'cloud/octree.bin': reject('net::ERR_FAILED') });
    loggedIn(failingRead);
    await failingRead.b.sitesList();
    const { handle } = await failingRead.b.siteOpen(7);
    await settle(failingRead.b.datasetOpen(handle, 1));
    const read = await settle(failingRead.b.cloudReadNode({ handle, datasetId: 1, layer: 'cloud', offset: 0, size: NODE_COMPRESSED.length, requestId: 1, expectedBytes: NODE_PLAIN.length })).catch((e: unknown) => e as { kind: string; toResultError(): unknown });
    expect((read as { kind: string }).kind).toBe('network');
    leaked((read as { toResultError(): unknown }).toResultError());
    leaked(String(read));
  });
  it('UT-W50 safe-log の省略できる項目の分岐', () => {
    expect(logLine('readFailed')).toBe('[site-vantage] readFailed');
    expect(logLine('readFailed', { kind: 'network' })).toBe('[site-vantage] readFailed kind=network');
    expect(logLine('readFailed', { status: 500 })).toBe('[site-vantage] readFailed status=500');
    expect(logLine('readFailed', { kind: 'server', status: 500, datasetId: 1 })).toBe('[site-vantage] readFailed kind=server status=500 dataset=1');
    expect(logLine('readFailed', { kind: undefined, status: undefined } as unknown as LogFields)).not.toContain('undefined');
  });
});
