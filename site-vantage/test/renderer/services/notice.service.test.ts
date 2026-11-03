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
