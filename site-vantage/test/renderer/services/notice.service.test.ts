// notice.service.ts(詳細設計 §5.7)。
import { describe, expect, it } from 'vitest';
import { NoticeService } from '../../../src/renderer/services/notice.service.ts';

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
