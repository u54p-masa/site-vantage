// notice.service.ts(詳細設計 §5.7)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ErrorKind } from '../../../src/shared/result.ts';
import { NoticeService, noticeKey, storageErrorKey } from '../../../src/renderer/services/notice.service.ts';

describe('notice.service', () => {
  it('同じ組を 1 件にまとめ、件数だけ更新し、対象の成功で消す', () => {
    const n = new NoticeService();
    n.report('a', 'network');
    n.report('a', 'network');
    n.report('a', 'network', 7);
    expect(n.notices()).toEqual([{ target: 'a', kind: 'network', count: 7 }]);
    n.report('a', 'server');
    expect(n.notices().length).toBe(2);
    n.report('app:x', 'y');
    expect(n.appNotices().map((x) => x.target)).toEqual(['app:x']);
    n.clear('a');
    expect(n.of('a')).toBeNull();
    expect(n.of('app:x')).not.toBeNull();
    n.clearPrefix('app:');
    expect(n.notices()).toEqual([]);
  });
});

describe('UT-301 知らせは対象と kind で 1 件へまとめ、成功で消す', () => {
  it('件数が 3 で、成功でその対象の 2 件が消える', () => {
    const n = new NoticeService();
    for (let i = 0; i < 3; i++) n.report('a', 'network');
    n.report('a', 'server');
    n.report('b', 'network');
    expect(n.notices().length).toBe(3);
    n.clear('a');
    expect(n.notices().map((x) => x.target)).toEqual(['b']);
  });
});

describe('UT-302 ノードの失敗は点群の 1 件にまとめ、件数だけを更新する', () => {
  it('kind ごとに 1 件で件数の合計が 5。0 件で消える', () => {
    const n = new NoticeService();
    for (const kind of ['server', 'network', 'server', 'network', 'server']) n.report('cloud', kind);
    expect(n.notices().map((x) => x.kind).sort()).toEqual(['network', 'server']);
    expect(n.notices().reduce((sum, x) => sum + x.count, 0)).toBe(5);
    n.clear('cloud');
    expect(n.notices()).toEqual([]);
  });
});

describe('UT-303 aborted と busy は知らせず、知らせの値に秘密を持てない', () => {
  it('aborted と busy は増えない', () => {
    const n = new NoticeService();
    n.report('a', 'aborted');
    n.report('a', 'busy');
    expect(n.notices()).toEqual([]);
  });

  it('知らせの値が対象・kind・件数だけを持ち、URL を持つキーが無い', () => {
    const n = new NoticeService();
    n.report('a', 'server');
    expect(Object.keys(n.notices()[0]!).sort()).toEqual(['count', 'kind', 'target']);
    expect(n.of('a')).toEqual({ target: 'a', kind: 'server', count: 1 });
  });
});

describe('UT-W216 オフラインにした失敗の知らせを帯に出さない分岐', () => {
  it('a offline の間の network の失敗は 3 回出しても出さず、b forbidden と c online の間の network は既存どおり出す', () => {
    const n = new NoticeService();
    n.report('cloud', 'server');
    n.report('sites', 'network');
    n.setOffline(true);
    // オフラインになった時点で今ある network の知らせも印へまとめる。
    expect(n.notices().map((x) => x.kind)).toEqual(['server']);
    for (let i = 0; i < 3; i++) n.report('app:datasets', 'network');
    n.report('x', 'offline');
    expect(n.appNotices()).toEqual([]);
    n.report('app:y', 'forbidden');
    expect(n.appNotices()).toEqual([{ target: 'app:y', kind: 'forbidden', count: 1 }]);
    n.setOffline(false);
    n.report('app:sites', 'network');
    expect(n.of('app:sites')).toEqual({ target: 'app:sites', kind: 'network', count: 1 });
  });
});

describe('UT-1389 保存先の失敗の種別ごとに ja と en の文言があり、文言にパスと原文の差し込みが無い', () => {
  const read = (lang: string) => JSON.parse(readFileSync(join(process.cwd(), `src/renderer/i18n/${lang}.json`), 'utf8')) as Record<string, Record<string, Record<string, string>>>;
  const lookup = (dict: ReturnType<typeof read>, key: string): string | undefined => key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], dict) as string | undefined;
  const STORAGE_KINDS: ErrorKind[] = ['notFound', 'readOnly', 'forbidden', 'conflict', 'network', 'outcomeUnknown', 'rateLimited', 'noSpace', 'authRequired', 'reauthResumable', 'corrupt', 'aborted', 'storageUnavailable'];

  it('aborted を除く 13 の種別の文言、invalidArgument は「保存先の処理に失敗した」、aborted は知らせない', () => {
    const n = new NoticeService();
    for (const kind of [...STORAGE_KINDS, 'invalidArgument' as const]) n.reportStorage(`app:model3d-k-${kind}`, { kind, ...(kind === 'rateLimited' ? { retryAfterMs: 5000 } : {}) });
    expect(n.notices().map((x) => x.kind)).not.toContain('aborted');
    expect(n.notices()).toHaveLength(13);
    for (const lang of ['ja', 'en']) {
      const dict = read(lang);
      for (const notice of n.notices()) {
        const text = lookup(dict, noticeKey(notice));
        expect(typeof text, `${lang} ${notice.kind}`).toBe('string');
      }
      expect(lookup(dict, storageErrorKey({ kind: 'rateLimited' })!)).toBeTypeOf('string');
      expect(storageErrorKey({ kind: 'invalidArgument' })).toBe('model3d.errors.failed');
      expect(lookup(dict, 'model3d.errors.failed')).toBe(lang === 'ja' ? '保存先の処理に失敗しました。' : 'The storage operation failed.');
      // 差し込みは待つ秒だけで、パス・原文の項目が無い。
      const holes = new Set<string>();
      for (const text of Object.values(dict['model3d']!['errors']!)) for (const m of text.matchAll(/\{(\w+)\}/g)) holes.add(m[1]!);
      expect([...holes]).toEqual(['seconds']);
      for (const text of Object.values(dict['model3d']!['notice']!)) for (const m of text.matchAll(/\{(\w+)\}/g)) expect(['succeeded', 'failed', 'titles', 'filesLeft', 'restored', 'conflicts', 'deleted', 'total']).toContain(m[1]);
    }
    expect(storageErrorKey({ kind: 'aborted' })).toBeNull();
    expect(n.of('app:model3d-k-rateLimited')?.params).toEqual({ seconds: 5 });
    expect(() => n.reportStorage('sites', { kind: 'network' })).toThrow();
    // 3D モデルの対象でなければ従来の notice.<kind>。
    expect(noticeKey({ target: 'app:gpu', kind: 'gpuBudgetLowered' })).toBe('notice.gpuBudgetLowered');
    expect(noticeKey({ target: 'app:model3d-draft', kind: 'draftRestored' })).toBe('model3d.notice.draftRestored');
  });
});

describe('UT-1401 上端の帯のボタンは、再認証で再開できる失敗にログイン、通信できない・回数の制限にやり直しの関数があるときだけ再試行', () => {
  it('種別とやり直しの関数でボタンが決まり、再試行は知らせを消してから 1 回呼ぶ', () => {
    const n = new NoticeService();
    const calls: string[] = [];
    n.reportStorage('app:model3d-place', { kind: 'network' }, () => calls.push('place'));
    n.reportStorage('app:model3d-cancel', { kind: 'rateLimited', retryAfterMs: 2500 }, () => calls.push('cancel'));
    n.reportStorage('app:model3d-reauth', { kind: 'reauthResumable' });
    n.reportStorage('app:model3d-conflict', { kind: 'conflict' }, () => calls.push('conflict'));
    n.reportStorage('app:model3d-remove', { kind: 'network' });
    const action = (t: string) => n.action(n.of(t)!);
    expect(action('app:model3d-place')).toBe('retry');
    expect(action('app:model3d-cancel')).toBe('retry');
    expect(n.of('app:model3d-cancel')!.params).toEqual({ seconds: 3 });
    expect(action('app:model3d-reauth')).toBe('login');
    // 再試行の種別でない・やり直しの関数が無いものはボタンを出さない
    expect(action('app:model3d-conflict')).toBeNull();
    expect(action('app:model3d-remove')).toBeNull();
    // 3D モデルの外の知らせには出さない
    n.report('app:gpu', 'network');
    expect(n.action(n.of('app:gpu')!)).toBeNull();
    // 再試行は知らせを消してから関数を呼ぶ(関数の中で同じ対象へ知らせ直せる)
    n.retry('app:model3d-place');
    expect(calls).toEqual(['place']);
    expect(n.of('app:model3d-place')).toBeNull();
    n.retry('app:model3d-place');
    expect(calls).toEqual(['place']);
    // 次の知らせで置き換え、関数の無い知らせで捨てる。clear・clearPrefix で捨てる
    n.reportStorage('app:model3d-cancel', { kind: 'network' });
    expect(action('app:model3d-cancel')).toBeNull();
    n.reportStorage('app:model3d-place', { kind: 'network' }, () => calls.push('place2'));
    n.clear('app:model3d-place');
    n.reportStorage('app:model3d-place', { kind: 'network' });
    expect(action('app:model3d-place')).toBeNull();
    n.reportStorage('app:model3d-place', { kind: 'network' }, () => calls.push('place3'));
    n.clearPrefix('app:model3d-');
    n.retry('app:model3d-place');
    expect(calls).toEqual(['place']);
    // aborted は知らせず、関数も持たない
    n.reportStorage('app:model3d-place', { kind: 'aborted' }, () => calls.push('aborted'));
    expect(n.of('app:model3d-place')).toBeNull();
    n.retry('app:model3d-place');
    expect(calls).toEqual(['place']);
  });
});
