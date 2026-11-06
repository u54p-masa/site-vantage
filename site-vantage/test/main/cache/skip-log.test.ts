// 取得できなかったときの詳細なログ(単体試験 test-unit/cache-download.yml の UT-6150・UT-6151。詳細設計 §49.10)。
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MASK, SKIP_LOG_KEEP, SKIP_LOG_MAX_ENTRIES, type SkipLogInput, buildSkipLog, errorText, logSegment, maskSecrets, pruneSkipLogs, skipLogPath, writeSkipLog } from '../../../src/main/cache/skip-log.ts';
import { IvionError } from '../../../src/main/ivion-client.ts';
import { useTmp } from '../helpers.ts';

const tmp = useTmp();
const T0 = Date.UTC(2026, 10, 6, 5, 31, 0);

const input = (over: Partial<SkipLogInput> = {}): SkipLogInput => ({
  startedAt: T0,
  endedAt: T0 + 65_000,
  instanceUrl: 'https://kke.example/iv',
  siteId: 7,
  siteName: 'RVCテスト２',
  state: 'done',
  skipped: 2,
  traces: [
    { kind: 'icon', from: ['poiType'], ref: 'https://icons.example/a.png?x_authorization=SECRET1', url: 'https://icons.example/a.png?x_authorization=SECRET1', reason: 'outside' },
    { kind: 'icon', from: ['poiType', 'poi'], ref: 'img/poi_custom/missing.png?token=SECRET2&v=2', url: 'https://kke.example/iv/img/poi_custom/missing.png?token=SECRET2&v=2', reason: 'notFound', status: 404, error: 'notFound 404', headers: { contentType: 'text/plain', contentLength: '9', location: 'https://u:pw@kke.example/login?mandate=SECRET3' } },
  ],
  ...over,
});

describe('UT-6150 ログの中身は時刻・ホストまでのインスタンス・サイト・件ごとの種類・参照・解いた URL・理由・状態・見出しを持ち、トークンを伏せる', () => {
  it('a. buildSkipLog の形', () => {
    const log = buildSkipLog(input());
    expect(log).toMatchObject({ version: 1, startedAt: '2026-11-06T05:31:00.000Z', endedAt: '2026-11-06T05:32:05.000Z', instance: 'https://kke.example', siteId: 7, siteName: 'RVCテスト２', state: 'done', skipped: 2 });
    expect(log['entries']).toEqual([
      { kind: 'icon', from: ['poiType'], ref: `https://icons.example/a.png?x_authorization=${encodeURIComponent(MASK)}`, url: `https://icons.example/a.png?x_authorization=${encodeURIComponent(MASK)}`, reason: 'outside' },
      {
        kind: 'icon',
        from: ['poiType', 'poi'],
        ref: `img/poi_custom/missing.png?token=${MASK}&v=2`,
        url: `https://kke.example/iv/img/poi_custom/missing.png?token=${encodeURIComponent(MASK)}&v=2`,
        reason: 'notFound',
        status: 404,
        error: 'notFound 404',
        headers: { contentType: 'text/plain', contentLength: '9', location: `https://kke.example/login?mandate=${encodeURIComponent(MASK)}` },
      },
    ]);
    const text = JSON.stringify(log);
    for (const secret of ['SECRET1', 'SECRET2', 'SECRET3', 'pw@']) expect(text).not.toContain(secret);
  });
  it('b. 中断の理由と例外、件の上限', () => {
    const many = Array.from({ length: SKIP_LOG_MAX_ENTRIES + 5 }, (_, i) => ({ kind: 'pano' as const, ref: `7/p/${i}.nvr`, url: null, reason: 'notFound' as const }));
    const log = buildSkipLog(input({ state: 'stopped', traces: many, failure: { reason: 'network', error: 'network: fetch failed Bearer abc.def' } }));
    expect(log['failure']).toEqual({ reason: 'network', error: `network: fetch failed Bearer ${MASK}` });
    expect(log['entries']).toHaveLength(SKIP_LOG_MAX_ENTRIES);
    expect(log['omitted']).toBe(5);
  });
  it('c. maskSecrets と errorText', () => {
    expect(maskSecrets('data:image/png;base64,AAAAAAAA')).toBe('data:image/png…(30 字)');
    expect(maskSecrets('poi/image/1?X_Authorization=t&w=1')).toBe(`poi/image/1?X_Authorization=${MASK}&w=1`);
    expect(maskSecrets('https://s3.example/a.nvr?X-Amz-Signature=abc&X-Amz-Credential=k&part=1')).toBe(`https://s3.example/a.nvr?X-Amz-Signature=${encodeURIComponent(MASK)}&X-Amz-Credential=${encodeURIComponent(MASK)}&part=1`);
    expect(maskSecrets('token eyJhbGciOi.eyJzdWIiOi.c2ln here')).toBe(`token ${MASK} here`);
    expect(maskSecrets('cookie: sid=1; x-authorization=Bearer q')).toContain(`cookie=${MASK}`);
    expect(maskSecrets('x'.repeat(3000)).length).toBeLessThanOrEqual(1025);
    expect(errorText(new IvionError('notFound', { status: 404 }))).toBe('notFound 404');
    expect(errorText(new IvionError('invalid', { reason: 'icon' }))).toBe('invalid icon');
    expect(errorText(new TypeError('fetch failed https://a.example/?token=z'))).toBe(`TypeError: fetch failed https://a.example/?token=${encodeURIComponent(MASK)}`);
  });
});

describe('UT-6151 ログはサイトのフォルダに開始時刻の名前で書き、サイトごとに新しい 20 回分だけを残し、書けなくても null を返すだけ', () => {
  it('a. パスと書き込みと間引き', async () => {
    const root = tmp();
    expect(skipLogPath(root, 'inst-1', 7, T0)).toBe(join(root, 'inst-1', '7', '2026-11-06T05-31-00.000Z.json'));
    expect(logSegment('../x')).toMatch(/^[0-9a-f]{16}$/);
    expect(logSegment('a|b')).toMatch(/^[0-9a-f]{16}$/);
    const paths: (string | null)[] = [];
    for (let i = 0; i < SKIP_LOG_KEEP + 3; i++) paths.push(await writeSkipLog(root, 'inst-1', input({ startedAt: T0 + i * 60_000 })));
    const dir = join(root, 'inst-1', '7');
    const left = readdirSync(dir).sort();
    expect(left).toHaveLength(SKIP_LOG_KEEP);
    expect(left[0]).toBe('2026-11-06T05-34-00.000Z.json');
    expect(existsSync(paths.at(-1)!)).toBe(true);
    expect(JSON.parse(readFileSync(paths.at(-1)!, 'utf8'))).toMatchObject({ siteId: 7, skipped: 2 });
    // 他のサイトのフォルダと .json でないファイルは触らない。
    mkdirSync(join(root, 'inst-1', '8'));
    writeFileSync(join(root, 'inst-1', '8', 'a.json'), '{}');
    writeFileSync(join(dir, 'note.txt'), 'x');
    expect(await pruneSkipLogs(dir, 1)).toHaveLength(SKIP_LOG_KEEP - 1);
    expect(readdirSync(dir).sort()).toEqual(['2026-11-06T05-53-00.000Z.json', 'note.txt']);
    expect(readdirSync(join(root, 'inst-1', '8'))).toEqual(['a.json']);
  });
  it('b. 書けなければ null', async () => {
    const root = tmp();
    writeFileSync(join(root, 'blocked'), 'file');
    expect(await writeSkipLog(join(root, 'blocked'), 'i', input())).toBeNull();
  });
});
