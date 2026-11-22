// プロジェクトエクスプローラーの配線(詳細設計 §63.6)。偽のサービスで試す。
import { describe, expect, it, vi } from 'vitest';
import type { SiteView } from '../../../src/shared/bridge-api.ts';
import type { SavedView } from '../../../src/shared/project-api.ts';
import { type ProjectPortDeps, projectActions, projectSources, savedViewMpp } from '../../../src/renderer/services/project-ports.ts';

function make() {
  const calls: string[] = [];
  const state = { selectedId: null as string | null, poi: 'loading', list: 'loading', loaded: false, pano: 'cloud', projection: 'perspective' as 'perspective' | 'ortho', nav: 'firstPerson' as 'firstPerson' | 'orbit', instance: 'i' as string | null, presets: 'loading', quick: true };
  let records = [{ id: 'v1', name: '体積 A' }];
  const look = { navigator: { camera: { position: [1, 2, 3] as const, yaw: 30, pitch: -10, fov: 60, orthoMpp: 0.05 } as { position: readonly [number, number, number]; yaw: number; pitch: number; fov: number; orthoMpp?: number } | null }, viewSize: () => ({ width: 800, height: 400 }), setLook: vi.fn((cam: unknown) => void calls.push(`setLook:${JSON.stringify(cam)}`)) };
  const sites: SiteView[] = [{ id: 7, name: 'S7', description: null } as unknown as SiteView, { id: 8, name: 'S8', description: null } as unknown as SiteView];
  const d: ProjectPortDeps = {
    poi: { state: () => state.poi, rows: () => [{ id: 2, title: 'b' }, { id: 1, title: 'a' }], shownPois: () => [{ id: 1 }], open: (id) => void calls.push(`poi:${id}`) },
    scene: { rows: () => [{ id: 'm1', visible: true, working: { title: 'モデル' } }, { id: 'm2', visible: false, working: { title: '隠す' } }], selectedId: () => state.selectedId, select: (id) => void calls.push(`scene:${id}`) },
    catalog: { listState: () => state.list },
    measure: { measurements: () => [{ id: 'x', name: '距離', visible: true }, { id: 'y', name: '高さ', visible: false }], loaded: () => state.loaded, select: (id) => void calls.push(`measure.select:${id}`), fit: (id) => void calls.push(`measure.fit:${id}`) },
    volume: {
      records: () => records,
      loadList: async () => {
        calls.push('volume.loadList');
        records = [...records, { id: 'v2', name: '体積 B' }];
      },
      openRecord: async (item: never) => void calls.push(`volume.open:${(item as { id: string }).id}`),
    },
    hide: { volumes: () => [{ id: 'h2', name: 'ろ', enabled: false }, { id: 'h1', name: 'い', enabled: true }], focus: (id) => void calls.push(`hide.focus:${id}`) },
    viewPreset: {
      presets: () => [{ id: 'vp2', name: 'ビュー B' }, { id: 'vp1', name: 'ビュー A' }],
      state: () => state.presets,
      restore: async (id) => void calls.push(`preset.restore:${id}`),
      saveQuick: async () => (state.quick ? { id: 'vp9', name: 'ビュー Q', extra: 1 } : null),
    },
    settings: {
      settings: () => ({ projection: state.projection }),
      patch: async (p) => {
        calls.push(`patch:${JSON.stringify(p)}`);
        if (p.projection !== undefined) state.projection = p.projection;
        return true;
      },
    },
    dollhouse: { camera: () => ({ value: state.nav }), setCamera: (k) => void calls.push(`setCamera:${k}`) },
    pano: { kind: () => state.pano, back: () => void calls.push('pano.back') },
    site: { lookPort: look as never, sites: () => sites, openSite: async (s) => void calls.push(`openSite:${s.id}`) },
    instance: { selected: () => (state.instance === null ? null : { id: state.instance }) },
    settle: async () => void calls.push('settle'),
  };
  return { d, calls, state, look };
}

describe('project-ports', () => {
  it('UT-6935 projectSources は候補・名前・既知の集合を返し、表示中だけと読み終わる前を守る', () => {
    const { d, state } = make();
    const s = projectSources(d);
    expect(s.candidates('poi', false)).toEqual([{ ref: '1', name: 'a' }, { ref: '2', name: 'b' }]);
    expect(s.candidates('poi', true)).toEqual([{ ref: '1', name: 'a' }]);
    expect(s.candidates('model3d', true)).toEqual([{ ref: 'm1', name: 'モデル' }]);
    expect(s.candidates('measure', true)).toEqual([{ ref: 'x', name: '距離' }]);
    expect(s.candidates('volume', false)).toEqual([{ ref: 'v1', name: '体積 A' }]);
    expect(s.candidates('volume', true)).toEqual([]);
    expect(s.nameOf('poi', '2')).toBe('b');
    expect(s.nameOf('model3d', 'm2')).toBe('隠す');
    expect(s.nameOf('measure', 'none')).toBeNull();
    expect(s.nameOf('hideVolume', 'h')).toBeNull();
    expect(s.nameOf('hideVolume', 'h2')).toBe('ろ');
    for (const k of ['poi', 'model3d', 'measure', 'volume', 'hideVolume'] as const) expect(s.known(k)).toBeNull();
    state.poi = 'ready';
    state.list = 'ready';
    state.loaded = true;
    expect(s.known('poi')).toEqual(new Set(['1', '2']));
    expect(s.known('model3d')).toEqual(new Set(['m1', 'm2']));
    expect(s.known('measure')).toEqual(new Set(['x', 'y']));
    expect(s.known('volume')).toBeNull();
  });

  it('UT-6936 projectActions.open は POI を開き、モデル・計測・体積は右パネルの区画を出して選び、体積は無ければ読み直し、ビュープリセットは右パネルを替えずに再現する', async () => {
    const { d, calls } = make();
    const a = projectActions(d);
    await a.open('poi', '12');
    await a.open('model3d', 'm1');
    await a.open('measure', 'x');
    await a.open('volume', 'v2');
    await a.open('viewPreset', 'vp1');
    const right = (section: string) => `patch:${JSON.stringify({ panels: { right: { open: true, section } } })}`;
    expect(calls).toEqual(['poi:12', right('models'), 'scene:m1', right('measure'), 'measure.select:x', 'measure.fit:x', right('volume'), 'volume.loadList', 'volume.open:v2', 'preset.restore:vp1']);
  });

  it('UT-6945 領域削除の候補はサイトの立体(画面から拾うは入っている立体だけ)で、開くと右パネルのスペースクリアの区画を出して focus する', async () => {
    const { d, calls } = make();
    const s = projectSources(d);
    expect(s.candidates('hideVolume', false)).toEqual([{ ref: 'h1', name: 'い' }, { ref: 'h2', name: 'ろ' }]);
    expect(s.candidates('hideVolume', true)).toEqual([{ ref: 'h1', name: 'い' }]);
    expect(s.known('hideVolume')).toBeNull();
    await projectActions(d).open('hideVolume', 'h2');
    expect(calls).toEqual([`patch:${JSON.stringify({ panels: { right: { open: true, section: 'hideVolume' } } })}`, 'hide.focus:h2']);
  });

  it('UT-6937 saveView はビュープリセットの saveQuick の ID と名前だけを返し(保存できなければ null)、goToView は前の版の視点のアイテムを開く', async () => {
    const { d, calls, state } = make();
    const a = projectActions(d);
    expect(await a.saveView()).toEqual({ id: 'vp9', name: 'ビュー Q' });
    state.quick = false;
    expect(await a.saveView()).toBeNull();
    state.projection = 'ortho';
    const v: SavedView = { position: [4, 5, 6], yaw: 1, pitch: 2, fov: 50, projection: 'perspective', nav: 'firstPerson' };
    state.pano = 'pano';
    calls.length = 0;
    await a.goToView(v);
    expect(calls).toEqual(['pano.back', `patch:${JSON.stringify({ projection: 'perspective' })}`, 'setCamera:firstPerson', 'settle', `setLook:${JSON.stringify({ position: [4, 5, 6], yaw: 1, pitch: 2, fov: 50 })}`]);
  });

  it('UT-6321 視点のアイテムの縮尺: 縮尺を持てばその値、縮尺を持つ前の版の見える高さだけなら開く時の描く面の高さで割った値を setLook へ渡す', async () => {
    expect(savedViewMpp({ orthoMpp: 0.05, orthoHeight: 20 }, 400)).toBe(0.05);
    expect(savedViewMpp({ orthoHeight: 20 }, 400)).toBe(0.05);
    expect(savedViewMpp({ orthoHeight: 20 }, null)).toBeNull();
    expect(savedViewMpp({ orthoHeight: 20 }, 0)).toBeNull();
    expect(savedViewMpp({}, 400)).toBeNull();
    const { d, calls } = make();
    const a = projectActions(d);
    const legacy: SavedView = { position: [4, 5, 6], yaw: 1, pitch: 2, fov: 50, orthoHeight: 20, projection: 'ortho', nav: 'firstPerson' };
    await a.goToView(legacy);
    expect(calls.at(-1)).toBe(`setLook:${JSON.stringify({ position: [4, 5, 6], yaw: 1, pitch: 2, fov: 50, orthoMpp: 0.05 })}`);
    await a.goToView({ ...legacy, orthoMpp: 0.2 });
    expect(calls.at(-1)).toBe(`setLook:${JSON.stringify({ position: [4, 5, 6], yaw: 1, pitch: 2, fov: 50, orthoMpp: 0.2 })}`);
  });

  it('UT-6938 projectActions.openSite', async () => {
    const { d, calls } = make();
    const a = projectActions(d);
    expect(await a.openSite({ instanceId: 'j', siteId: 7, projectId: 'p' })).toBe(false);
    expect(await a.openSite({ instanceId: 'i', siteId: 9, projectId: 'p' })).toBe(false);
    expect(await a.openSite({ instanceId: 'i', siteId: 8, projectId: 'p' })).toBe(true);
    expect(calls).toEqual(['openSite:8']);
    expect(a.instanceId()).toBe('i');
  });
  it('UT-8663 projectSources.selectedModel は scene.selectedId をそのまま返し、projectActions.selectModel は scene.select だけを呼んで右パネルを出さない', () => {
    const { d, calls, state } = make();
    const s = projectSources(d);
    const a = projectActions(d);
    expect(s.selectedModel()).toBeNull();
    state.selectedId = 'a';
    expect(s.selectedModel()).toBe('a');
    a.selectModel('a');
    a.selectModel(null);
    expect(calls).toEqual(['scene:a', 'scene:null']);
  });
});
