// プロジェクトエクスプローラーの文書の検証(詳細設計 §63.2)。
import { describe, expect, it } from 'vitest';
import { EMPTY_PROJECT_DOC, PROJECT_LIMITS, type ProjectDoc, parseProjectDoc, projectSummaries } from '../../src/shared/project-api.ts';

const view = { position: [1, 2, 3], yaw: 30, pitch: -10, fov: 60, projection: 'perspective', nav: 'firstPerson' } as const;
export const sampleDoc = (): ProjectDoc => ({
  nodes: [
    { id: 'p1', parentId: null, name: '本館', createdAt: 1 },
    { id: 'f1', parentId: 'p1', name: '2F', createdAt: 2 },
    { id: 'f2', parentId: 'f1', name: '機械室', createdAt: 3 },
    { id: 'p2', parentId: null, name: '別棟', createdAt: 4 },
  ],
  items: [
    { id: 'i1', nodeId: 'p1', kind: 'poi', ref: '12', name: 'POI', createdAt: 5 },
    { id: 'i2', nodeId: 'f1', kind: 'model3d', ref: 'm-a', name: 'モデル', createdAt: 5 },
    { id: 'i3', nodeId: 'f1', kind: 'hideVolume', ref: 'h-1', name: '領域', createdAt: 5 },
    { id: 'i4', nodeId: 'f2', kind: 'viewpoint', view, name: '視点 1', createdAt: 5 },
    { id: 'i5', nodeId: 'f2', kind: 'measure', ref: 'ms-1', name: '距離 1', createdAt: 5 },
    { id: 'i6', nodeId: 'f2', kind: 'volume', ref: 'v-1', name: '体積', createdAt: 5 },
    { id: 'i7', nodeId: 'p2', kind: 'related', link: { instanceId: 'inst', siteId: 7, projectId: 'px' }, name: '関連', createdAt: 5 },
  ],
  selectedProjectId: 'p1',
  intakeId: 'f1',
  expanded: ['f1'],
});

const with_ = (patch: (d: Record<string, any>) => void): unknown => {
  const d = JSON.parse(JSON.stringify(sampleDoc())) as Record<string, any>;
  patch(d);
  return d;
};

describe('プロジェクトの文書の検証', () => {
  it('UT-6900 正しい文書はそのまま返り、空の文書も通り、projectSummaries はプロジェクトだけを列の順に返す', () => {
    expect(parseProjectDoc(sampleDoc())).toEqual(sampleDoc());
    expect(parseProjectDoc(EMPTY_PROJECT_DOC)).toEqual(EMPTY_PROJECT_DOC);
    expect(projectSummaries(sampleDoc())).toEqual([{ id: 'p1', name: '本館' }, { id: 'p2', name: '別棟' }]);
  });

  it('UT-6322 視点の縮尺 orthoMpp を受けて返し、縮尺を持つ前の版の見える高さ orthoHeight も読み、どちらも 0 以下は null', () => {
    const withMpp = with_((d) => (d.items[3].view.orthoMpp = 0.05)) as ProjectDoc;
    expect((parseProjectDoc(withMpp)?.items[3] as { view?: { orthoMpp?: number } }).view?.orthoMpp).toBe(0.05);
    const legacy = with_((d) => (d.items[3].view.orthoHeight = 20)) as ProjectDoc;
    expect((parseProjectDoc(legacy)?.items[3] as { view?: { orthoHeight?: number } }).view?.orthoHeight).toBe(20);
    expect(parseProjectDoc(with_((d) => (d.items[3].view.orthoMpp = 0)))).toBeNull();
    expect(parseProjectDoc(with_((d) => (d.items[3].view.orthoMpp = 'x')))).toBeNull();
    expect(parseProjectDoc(with_((d) => (d.items[3].view.orthoHeight = -1)))).toBeNull();
  });

  it('UT-6901 形・上限の違反は null', () => {
    const bad: unknown[] = [
      [],
      null,
      with_((d) => (d.nodes[0].id = 'x'.repeat(65))),
      with_((d) => (d.nodes[1].id = 'a/b')),
      with_((d) => (d.nodes[0].name = '   ')),
      with_((d) => (d.nodes[0].name = 'あ'.repeat(101))),
      with_((d) => (d.items[0].kind = 'tour')),
      with_((d) => (d.items[3].view.position = [1, 2])),
      with_((d) => (d.items[3].view.position = [1e9, 0, 0])),
      with_((d) => (d.items[3].view.orthoHeight = 0)),
      with_((d) => (d.items[3].view.projection = 'fish')),
      with_((d) => (d.items[0].ref = '')),
      with_((d) => (d.items[0].ref = 'r'.repeat(129))),
      with_((d) => (d.items[6].link.siteId = -1)),
      { ...EMPTY_PROJECT_DOC, nodes: Array.from({ length: PROJECT_LIMITS.nodes + 1 }, (_, i) => ({ id: `n${i}`, parentId: null, name: 'n', createdAt: 0 })) },
    ];
    for (const v of bad) expect(parseProjectDoc(v)).toBeNull();
    // 名前の前後の空白は除いて受ける。
    expect(parseProjectDoc(with_((d) => (d.nodes[0].name = ' 本館 ')))?.nodes[0]?.name).toBe('本館');
  });

  it('UT-6902 整合の違反は null、視点 2 件は通る', () => {
    const bad: unknown[] = [
      with_((d) => (d.nodes[1].id = 'p1')),
      with_((d) => (d.items[0].id = 'p1')),
      with_((d) => (d.nodes[1].parentId = 'none')),
      with_((d) => {
        d.nodes[1].parentId = 'f2';
      }),
      {
        ...EMPTY_PROJECT_DOC,
        nodes: Array.from({ length: PROJECT_LIMITS.depth + 1 }, (_, i) => ({ id: `n${i}`, parentId: i === 0 ? null : `n${i - 1}`, name: 'n', createdAt: 0 })),
      },
      with_((d) => (d.items[0].nodeId = 'none')),
      with_((d) => d.items.push({ id: 'i9', nodeId: 'f1', kind: 'poi', ref: '12', name: 'dup', createdAt: 0 })),
      with_((d) => (d.selectedProjectId = 'f1')),
      with_((d) => (d.intakeId = 'none')),
      with_((d) => d.expanded.push('none')),
    ];
    for (const v of bad) expect(parseProjectDoc(v)).toBeNull();
    const depthOk = { ...EMPTY_PROJECT_DOC, nodes: Array.from({ length: PROJECT_LIMITS.depth }, (_, i) => ({ id: `n${i}`, parentId: i === 0 ? null : `n${i - 1}`, name: 'n', createdAt: 0 })) };
    expect(parseProjectDoc(depthOk)).not.toBeNull();
    const twoViews = with_((d) => d.items.push({ ...d.items[3], id: 'i8' }));
    expect(parseProjectDoc(twoViews)).not.toBeNull();
  });
});
