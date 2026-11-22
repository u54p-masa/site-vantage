// プロジェクトエクスプローラーの行の操作と「⋮」のメニューの並び(詳細設計 §63.5.3・§63.6・§63.7.3)。純関数は値を直接渡し、
// ProjectRowPort は偽の各機能の口で、ProjectService は偽の rows で試す。部品・絵・辞書・配線は原文の照合で見る。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { EMPTY_PROJECT_DOC, type ProjectDoc, type ProjectItem } from '../../../src/shared/project-api.ts';
import { HIDE_VOLUME_ICONS } from '../../../src/renderer/app/hide-volume-ui.ts';
import { M3D_ICONS } from '../../../src/renderer/app/model3d/model3d-ui.ts';
import { PROJECT_ICONS } from '../../../src/renderer/app/project-icons.ts';
import { type ProjectRowDeps, type ProjectRowPort, projectRowPort } from '../../../src/renderer/services/project-ports.ts';
import {
  PROJECT_MENU_ITEMS,
  type ProjectIconName,
  type ProjectRowState,
  isRowDblclickIgnored,
  itemMenuEntries,
  nodeMenuEntries,
  projectMenuHead,
  projectRowOps,
} from '../../../src/renderer/services/project-row-ops.ts';
import { ProjectService } from '../../../src/renderer/services/project.service.ts';

const ROOT = join(process.cwd(), 'src/renderer');
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');
const brief = (ops: ReturnType<typeof projectRowOps>) => ops.map((o) => `${o.id}:${o.icon}:${o.pressed}:${o.on}:${o.enabled}`);
const model = (o: Partial<Extract<ProjectRowState, { kind: 'model3d' }>> = {}): ProjectRowState => ({ kind: 'model3d', visible: true, locked: true, writable: true, blocked: false, canWrite: true, ...o });
const hide = (o: Partial<Extract<ProjectRowState, { kind: 'hideVolume' }>> = {}): ProjectRowState => ({ kind: 'hideVolume', enabled: false, outlined: false, editing: false, canStart: true, ...o });

describe('project-row-ops の行のボタン', () => {
  it('UT-8911 3D モデルは表示・ロック・ジャンプを並べ、目は表示中を aria-pressed の真で示し、ロックはアンロック中だけアクセント色、読み込み中・競合のあいだは表示とロックを押せない', () => {
    expect(brief(projectRowOps(model()))).toEqual(['visible:eye:true:true:true', 'lock:lock:null:false:true', 'jump:jump:null:false:true']);
    expect(brief(projectRowOps(model({ locked: false })))).toEqual(['visible:eye:true:true:true', 'lock:unlock:null:true:true', 'jump:jump:null:false:true']);
    expect(brief(projectRowOps(model({ blocked: true })))).toEqual(['visible:eye:true:true:false', 'lock:lock:null:false:false', 'jump:jump:null:false:true']);
    const ops = projectRowOps(model());
    expect(ops.map((o) => o.labelKey)).toEqual(['model3d.row.hide', 'model3d.row.unlock', 'project.op.jump']);
    expect(projectRowOps(model({ locked: false }))[1]!.labelKey).toBe('model3d.row.lock');
  });

  it('UT-8912 3D モデルのロックは表示中で書ける配置にだけ出し、非表示の目は押していない状態で表示の文言になる', () => {
    expect(brief(projectRowOps(model({ visible: false })))).toEqual(['visible:eyeOff:false:false:true', 'jump:jump:null:false:true']);
    expect(projectRowOps(model({ visible: false }))[0]!.labelKey).toBe('model3d.row.show');
    expect(projectRowOps(model({ writable: false })).map((o) => o.id)).toEqual(['visible', 'jump']);
  });

  it('UT-8913 領域削除は除去・形状の表示・ジャンプを並べ、除去と形状はトグルで入りを aria-pressed に示し、直している立体のあいだは押せない', () => {
    expect(brief(projectRowOps(hide()))).toEqual(['hide:hideOff:false:false:true', 'outline:eyeOff:false:false:true', 'jump:jump:null:false:true']);
    expect(brief(projectRowOps(hide({ enabled: true, outlined: true })))).toEqual(['hide:hideOn:true:true:true', 'outline:eye:true:true:true', 'jump:jump:null:false:true']);
    expect(brief(projectRowOps(hide({ editing: true })))).toEqual(['hide:hideOff:false:false:false', 'outline:eyeOff:false:false:false', 'jump:jump:null:false:true']);
    expect(projectRowOps(hide()).map((o) => o.labelKey)).toEqual(['hideVolume.row.hideOn', 'hideVolume.row.showOutline', 'project.op.jump']);
    expect(projectRowOps(hide({ enabled: true, outlined: true })).map((o) => o.labelKey)).toEqual(['hideVolume.row.hideOff', 'hideVolume.row.hideOutline', 'project.op.jump']);
  });

  it('UT-8914 ビュープリセットは再現・編集(保存中は編集を押せない)、計測は表示・ジャンプを並べ、状態が null なら空', () => {
    expect(brief(projectRowOps({ kind: 'viewPreset', saving: false }))).toEqual(['restore:restore:null:false:true', 'edit:edit:null:false:true']);
    expect(brief(projectRowOps({ kind: 'viewPreset', saving: true }))).toEqual(['restore:restore:null:false:true', 'edit:edit:null:false:false']);
    expect(projectRowOps({ kind: 'viewPreset', saving: false }).map((o) => o.labelKey)).toEqual(['project.op.restore', 'viewPreset.edit']);
    expect(brief(projectRowOps({ kind: 'measure', visible: true }))).toEqual(['visible:eye:true:true:true', 'jump:jump:null:false:true']);
    expect(brief(projectRowOps({ kind: 'measure', visible: false }))).toEqual(['visible:eyeOff:false:false:true', 'jump:jump:null:false:true']);
    expect(projectRowOps({ kind: 'measure', visible: false })[0]!.labelKey).toBe('project.op.show');
    expect(projectRowOps(null)).toEqual([]);
  });
});

describe('project-row-ops の「⋮」のメニュー', () => {
  it('UT-8915 先頭の項目は 3D モデルの書ける配置に属性編集…(書き込みの途中・読み込み中・競合は押せない)、領域削除に編集(始められない・直している立体は押せない)で、ほかは無い', () => {
    expect(projectMenuHead(model())).toMatchObject({ id: 'attributes', labelKey: 'project.cmd.attributes', icon: 'edit', danger: false, enabled: true });
    expect(projectMenuHead(model({ canWrite: false }))?.enabled).toBe(false);
    expect(projectMenuHead(model({ blocked: true }))?.enabled).toBe(false);
    expect(projectMenuHead(model({ writable: false }))).toBeNull();
    expect(projectMenuHead(hide())).toMatchObject({ id: 'edit', labelKey: 'hideVolume.row.edit', icon: 'edit', enabled: true });
    expect(projectMenuHead(hide({ canStart: false }))?.enabled).toBe(false);
    expect(projectMenuHead(hide({ editing: true }))?.enabled).toBe(false);
    expect(projectMenuHead({ kind: 'viewPreset', saving: false })).toBeNull();
    expect(projectMenuHead({ kind: 'measure', visible: true })).toBeNull();
    expect(projectMenuHead(null)).toBeNull();
  });

  it('UT-8916 アイテムの並びは先頭の項目・開く・名前を変える・上へ・下へ・外す、ノードは作る・足す・今の視点・取り込み先・名前・(フォルダだけ上へ・下へ・すべて表示・すべて非表示)・削除で、外すと削除だけが赤', () => {
    const head = projectMenuHead(model());
    const items = itemMenuEntries(head, { rename: false, up: false, down: true });
    expect(items.map((e) => `${e.id}:${e.enabled}`)).toEqual(['attributes:true', 'open:true', 'rename:false', 'up:false', 'down:true', 'unlink:true']);
    expect(itemMenuEntries(null, { rename: true, up: true, down: true }).map((e) => e.id)).toEqual(['open', 'rename', 'up', 'down', 'unlink']);
    expect(nodeMenuEntries('project', { addFolder: false, addView: true, up: true, down: true, bulk: true }).map((e) => `${e.id}:${e.enabled}`)).toEqual(['addFolder:false', 'addItems:true', 'addView:true', 'setIntake:true', 'rename:true', 'remove:true']);
    expect(nodeMenuEntries('folder', { addFolder: true, addView: false, up: false, down: true, bulk: true }).map((e) => `${e.id}:${e.enabled}`)).toEqual(['addFolder:true', 'addItems:true', 'addView:false', 'setIntake:true', 'rename:true', 'up:false', 'down:true', 'showAll:true', 'hideAll:true', 'remove:true']);
    const danger = Object.entries(PROJECT_MENU_ITEMS).filter(([, v]) => v.danger).map(([k]) => k);
    expect(danger.sort()).toEqual(['remove', 'unlink']);
    expect(PROJECT_MENU_ITEMS.unlink.icon).toBe('unlink');
    expect(PROJECT_MENU_ITEMS.remove.icon).toBe('remove');
  });

  it('UT-8917 行のダブルクリックは発生元が行のボタンの欄(.ops)か「⋮」(.more)の内側なら受けず、行の余白・名前・要素でない発生元では受ける', () => {
    expect(isRowDblclickIgnored(null)).toBe(false);
    expect(isRowDblclickIgnored({} as EventTarget)).toBe(false);
    const saved = (globalThis as { Element?: unknown }).Element;
    class FakeElement {
      readonly inside: string | null;
      constructor(inside: string | null) {
        this.inside = inside;
      }
      closest(sel: string): unknown {
        return this.inside !== null && sel.split(',').map((x) => x.trim()).includes(this.inside) ? this : null;
      }
    }
    (globalThis as { Element?: unknown }).Element = FakeElement;
    try {
      expect(isRowDblclickIgnored(new FakeElement('.ops') as unknown as EventTarget)).toBe(true);
      expect(isRowDblclickIgnored(new FakeElement('.more') as unknown as EventTarget)).toBe(true);
      expect(isRowDblclickIgnored(new FakeElement(null) as unknown as EventTarget)).toBe(false);
    } finally {
      (globalThis as { Element?: unknown }).Element = saved;
    }
  });
});

function makePort() {
  const calls: string[] = [];
  const st = {
    writable: true,
    rowWritable: true,
    load: 'ready',
    conflict: null as unknown,
    canWrite: true,
    session: null as { targetId: string | null } | null,
    canStart: true,
    outlined: new Set<string>(['h2']),
    saving: false,
  };
  const d: ProjectRowDeps = {
    scene: {
      rows: () => [
        { id: 'm1', visible: true, locked: true, writable: st.rowWritable, load: st.load, conflict: st.conflict },
        { id: 'm2', visible: false, locked: false, writable: true, load: 'none', conflict: null },
      ],
      select: (id) => void calls.push(`scene.select:${id}`),
      setLocked: (id, l) => void calls.push(`scene.setLocked:${id}:${l}`),
    },
    catalog: { setVisible: (id, v) => void calls.push(`catalog.setVisible:${id}:${v}`) },
    storage: { status: () => ({ placementsWritable: st.writable }) },
    busy: { canWrite: () => st.canWrite },
    ui: { focus: (id) => void calls.push(`ui.focus:${id}`) },
    hide: {
      volumes: () => [{ id: 'h1', enabled: false }, { id: 'h2', enabled: true }],
      outlined: () => st.outlined,
      session: () => st.session,
      canStart: () => st.canStart,
      toggle: (id, on) => void calls.push(`hide.toggle:${id}:${on}`),
      setOutlined: (id, on) => void calls.push(`hide.setOutlined:${id}:${on}`),
      viewVolume: (id) => void calls.push(`hide.viewVolume:${id}`),
      startEdit: (id) => void calls.push(`hide.startEdit:${id}`),
    },
    viewPreset: {
      presets: () => [{ id: 'vp1' }],
      session: () => ({ saving: st.saving }),
      restore: async (id) => void calls.push(`preset.restore:${id}`),
      openEdit: (id) => void calls.push(`preset.openEdit:${id}`),
    },
    measure: {
      measurements: () => [{ id: 'x', visible: true }],
      setVisible: (id, v) => void calls.push(`measure.setVisible:${id}:${v}`),
      fit: (id) => void calls.push(`measure.fit:${id}`),
    },
    settings: { patch: async (p) => (calls.push(`patch:${JSON.stringify(p)}`), true) },
    poi: { rows: () => [], hiddenIds: () => new Set<number>(), setHidden: (ids) => void calls.push(`poi.setHidden:${[...ids].join(',')}`) },
  };
  return { port: projectRowPort(d), calls, st };
}

describe('ProjectRowPort', () => {
  it('UT-8918 state は各機能の一覧から行の状態を組み、書けるは保存先と記録の両方、読み込み中・競合は blocked、一覧に無い実体と操作を持たない種類は null', () => {
    const { port, st } = makePort();
    expect(port.state('model3d', 'm1')).toEqual({ kind: 'model3d', visible: true, locked: true, writable: true, blocked: false, canWrite: true });
    st.writable = false;
    expect(port.state('model3d', 'm1')).toMatchObject({ writable: false });
    st.writable = true;
    st.rowWritable = false;
    expect(port.state('model3d', 'm1')).toMatchObject({ writable: false });
    st.load = 'loading';
    expect(port.state('model3d', 'm1')).toMatchObject({ blocked: true });
    st.load = 'ready';
    st.conflict = { draft: 1 };
    st.canWrite = false;
    expect(port.state('model3d', 'm1')).toMatchObject({ blocked: true, canWrite: false });
    expect(port.state('model3d', 'none')).toBeNull();
    st.session = { targetId: 'h1' };
    st.canStart = false;
    expect(port.state('hideVolume', 'h1')).toEqual({ kind: 'hideVolume', enabled: false, outlined: false, editing: true, canStart: false });
    expect(port.state('hideVolume', 'h2')).toEqual({ kind: 'hideVolume', enabled: true, outlined: true, editing: false, canStart: false });
    expect(port.state('hideVolume', 'none')).toBeNull();
    st.saving = true;
    expect(port.state('viewPreset', 'vp1')).toEqual({ kind: 'viewPreset', saving: true });
    expect(port.state('viewPreset', 'none')).toBeNull();
    expect(port.state('measure', 'x')).toEqual({ kind: 'measure', visible: true });
    expect(port.state('measure', 'none')).toBeNull();
    expect(port.state('poi', '1')).toBeNull();
    expect(port.state('volume', 'v')).toBeNull();
  });

  it('UT-8919 run は各機能の一覧の行と同じ口を呼び、編集は右パネルのその区画を出してから始め、一覧に無い実体は何もしない', () => {
    const { port, calls } = makePort();
    port.run('model3d', 'm1', 'visible');
    port.run('model3d', 'm2', 'visible');
    port.run('model3d', 'm1', 'lock');
    port.run('model3d', 'm1', 'jump');
    port.run('hideVolume', 'h1', 'hide');
    port.run('hideVolume', 'h2', 'outline');
    port.run('hideVolume', 'h1', 'outline');
    port.run('hideVolume', 'h1', 'jump');
    port.run('hideVolume', 'h1', 'edit');
    port.run('viewPreset', 'vp1', 'restore');
    port.run('viewPreset', 'vp1', 'edit');
    port.run('measure', 'x', 'visible');
    port.run('measure', 'x', 'jump');
    port.run('model3d', 'none', 'visible');
    port.run('hideVolume', 'none', 'edit');
    port.run('measure', 'none', 'jump');
    expect(calls).toEqual([
      'catalog.setVisible:m1:false',
      'catalog.setVisible:m2:true',
      'scene.setLocked:m1:false',
      'scene.select:m1',
      'ui.focus:m1',
      'hide.toggle:h1:true',
      'hide.setOutlined:h2:false',
      'hide.setOutlined:h1:true',
      'hide.viewVolume:h1',
      'patch:{"panels":{"right":{"open":true,"section":"hideVolume"}}}',
      'hide.startEdit:h1',
      'preset.restore:vp1',
      'patch:{"panels":{"right":{"open":true,"section":"viewPreset"}}}',
      'preset.openEdit:vp1',
      'measure.setVisible:x:false',
      'measure.fit:x',
    ]);
  });
});

describe('ProjectService の行の操作', () => {
  const doc = (): ProjectDoc => ({
    ...EMPTY_PROJECT_DOC,
    nodes: [{ id: 'p', parentId: null, name: 'P', createdAt: 0 }],
    selectedProjectId: 'p',
    items: [
      { id: 'im', nodeId: 'p', kind: 'model3d', ref: 'm1', name: 'm1', createdAt: 0 },
      { id: 'ib', nodeId: 'p', kind: 'model3d', ref: 'gone', name: 'gone', createdAt: 0 },
      { id: 'ih', nodeId: 'p', kind: 'hideVolume', ref: 'h1', name: 'h1', createdAt: 0 },
      { id: 'iv', nodeId: 'p', kind: 'viewpoint', name: '視点', createdAt: 0, view: { position: [0, 0, 0], yaw: 0, pitch: 0, fov: 60, projection: 'perspective', nav: 'firstPerson' } },
    ],
  });
  function make(rows?: ProjectRowPort, known: ReadonlySet<string> | null = new Set(['m1'])) {
    const s = new ProjectService({
      bridge: { projectGet: async () => ({ ok: true, value: { doc: doc(), loadFailed: false } }), projectPut: async () => ({ ok: true, value: { saved: true } }), projectPeek: async () => ({ ok: true, value: [] }) },
      notices: { report: vi.fn(), clear: vi.fn() },
      sources: { candidates: () => [], nameOf: () => null, known: (k) => (k === 'model3d' ? known : null), selectedModel: () => null },
      actions: { open: vi.fn(), saveView: async () => null, goToView: async () => undefined, openSite: async () => true, instanceId: () => 'i', selectModel: vi.fn() },
      ...(rows === undefined ? {} : { rows }),
      newId: () => 'n',
      now: () => 0,
      t: (k) => k,
    });
    return s;
  }
  const item = (s: ProjectService, id: string): ProjectItem => s.doc()!.items.find((i) => i.id === id)!;

  it('UT-8920 rowOps・menuHead は rows の状態から並びを返し、参照切れ・視点・rows が無いときは空と null、runOp は今の並びで押せる操作だけを rows.run へ渡す', async () => {
    const st: { model: ProjectRowState | null; hide: ProjectRowState | null } = { model: model({ blocked: true }), hide: hide() };
    const run = vi.fn();
    const rows: ProjectRowPort = { state: (k) => (k === 'model3d' ? st.model : k === 'hideVolume' ? st.hide : null), run };
    const s = make(rows);
    await s.siteChanged(1, 7);
    expect(s.rowOps(item(s, 'im')).map((o) => o.id)).toEqual(['visible', 'lock', 'jump']);
    expect(s.menuHead(item(s, 'im'))).toMatchObject({ id: 'attributes', enabled: false });
    expect(s.rowOps(item(s, 'ib'))).toEqual([]);
    expect(s.menuHead(item(s, 'ib'))).toBeNull();
    expect(s.rowOps(item(s, 'iv'))).toEqual([]);
    expect(s.menuHead(item(s, 'ih'))).toMatchObject({ id: 'edit', enabled: true });
    s.runOp(item(s, 'im'), 'visible');
    s.runOp(item(s, 'im'), 'jump');
    s.runOp(item(s, 'im'), 'restore');
    s.runOp(item(s, 'ih'), 'edit');
    st.hide = hide({ editing: true });
    s.runOp(item(s, 'ih'), 'edit');
    s.runOp(item(s, 'ih'), 'hide');
    s.runOp(item(s, 'ib'), 'jump');
    s.runOp(item(s, 'iv'), 'jump');
    expect(run.mock.calls).toEqual([
      ['model3d', 'm1', 'jump'],
      ['hideVolume', 'h1', 'edit'],
    ]);
    expect(s.selectedRow()).toBeNull();
    const bare = make();
    await bare.siteChanged(1, 7);
    expect(bare.rowOps(item(bare, 'im'))).toEqual([]);
    expect(bare.menuHead(item(bare, 'im'))).toBeNull();
    bare.runOp(item(bare, 'im'), 'jump');
  });
});

describe('行の操作の部品・絵・辞書・配線', () => {
  it('UT-8921 区画の部品は種類ごとの操作を .ops の中に project-op-<ID> の絵のボタンで描き、押下とダブルクリックを行へ伝えず、aria-pressed・aria-disabled を並びから当て、ダブルクリックは isRowDblclickIgnored で捨てる', () => {
    const src = read('app/project-explorer.ts');
    expect(src).toContain('@let ops = projects.rowOps(r.item);');
    expect(src).toContain(`<span class="ops" (click)="$event.stopPropagation()" (dblclick)="$event.stopPropagation()">`);
    expect(src).toContain(`[attr.data-testid]="'project-op-' + o.id"`);
    expect(src).toContain('[attr.aria-pressed]="o.pressed"');
    expect(src).toContain('[attr.aria-disabled]="!o.enabled || null"');
    expect(src).toContain('[class.on]="o.on"');
    expect(src).toContain('(click)="runOp(r.item, o)"');
    expect(src).toContain('(dblclick)="onDouble(r, $event)"');
    expect(src).toContain('if (isRowDblclickIgnored(e?.target ?? null)) return;');
    expect(src).toMatch(/\.ops \{ flex: none;[^}]*gap: 2px;/);
    expect(src).toMatch(/\.op \{[^}]*width: 22px; height: 22px;/);
    // ボタンは札の後・「⋮」の前
    const at = (s: string) => src.indexOf(s);
    expect(at('data-testid="project-broken"')).toBeLessThan(at('@let ops = projects.rowOps'));
    expect(at('@let ops = projects.rowOps')).toBeLessThan(at('data-testid="project-row-menu"'));
  });

  it('UT-8922 「⋮」のメニューは並びを @for で描き、項目の先頭に 16 px の飾りの絵(aria-hidden)を置き、赤の項目に danger を当て、属性編集…は配置ダイアログの edit を開き、編集は runOp へ渡す', () => {
    const src = read('app/project-explorer.ts');
    expect(src).toContain('@for (e of menuEntries(); track e.id)');
    expect(src).toContain('[class.danger]="e.danger"');
    expect(src).toContain('[disabled]="!e.enabled"');
    expect(src).toMatch(/<svg class="menu-icon"[^>]*aria-hidden="true"/);
    expect(src).toMatch(/\.menu-icon \{ flex: none; width: 16px; height: 16px; \}/);
    expect(src).toMatch(/\.menu button \{ display: flex; align-items: center; gap: 8px;/);
    expect(src).toMatch(/\.menu button\.danger \{ color: var\(--danger/);
    expect(src).toContain(`this.attributesRequest.set({ type: 'edit', row, handle })`);
    expect(src).toContain('<sv-place-dialog [request]="r" (closed)="attributesRequest.set(null)" />');
    expect(src).toContain(`if (item !== undefined) this.projects.runOp(item, 'edit');`);
    const cfg = read('app.config.ts');
    expect(cfg).toMatch(/rows: projectRowPort\(\{[\s\S]*?storage: inject\(Model3dStorageService\),[\s\S]*?busy: inject\(Model3dBusyService\),[\s\S]*?ui: inject\(Model3dUiState\),/);
  });

  it('UT-8923 絵はすべての名前に線を持ち、目・除去・鉛筆・ごみ箱・+ はスペースクリアの区画と同じ値、ロック / アンロックは 3D モデルの区画と同じ形', () => {
    const names: ProjectIconName[] = ['eye', 'eyeOff', 'lock', 'unlock', 'jump', 'hideOn', 'hideOff', 'restore', 'edit', 'open', 'addFolder', 'addItems', 'addView', 'setIntake', 'up', 'down', 'unlink', 'remove'];
    expect(Object.keys(PROJECT_ICONS).sort()).toEqual([...names].sort());
    for (const n of names) expect(PROJECT_ICONS[n].length, n).toBeGreaterThan(0);
    expect(PROJECT_ICONS.eye).toBe(HIDE_VOLUME_ICONS.eye);
    expect(PROJECT_ICONS.eyeOff).toBe(HIDE_VOLUME_ICONS.eyeOff);
    expect(PROJECT_ICONS.hideOn).toBe(HIDE_VOLUME_ICONS.hideOn);
    expect(PROJECT_ICONS.hideOff).toBe(HIDE_VOLUME_ICONS.hideOff);
    expect(PROJECT_ICONS.edit).toBe(HIDE_VOLUME_ICONS.edit);
    expect(PROJECT_ICONS.remove).toBe(HIDE_VOLUME_ICONS.trash);
    expect(PROJECT_ICONS.addItems).toBe(HIDE_VOLUME_ICONS.add);
    expect(PROJECT_ICONS.lock).toEqual(M3D_ICONS.lock.map((s) => s.d));
    expect(PROJECT_ICONS.unlock).toEqual(M3D_ICONS.unlock.map((s) => s.d));
  });

  it('UT-8924 行のボタンとメニューの項目の文言のキーが ja と en にあり、両者が違う', () => {
    const ja = JSON.parse(read('i18n/ja.json')) as Record<string, unknown>;
    const en = JSON.parse(read('i18n/en.json')) as Record<string, unknown>;
    const lookup = (d: Record<string, unknown>, key: string): unknown => key.split('.').reduce<unknown>((o, k) => (o !== null && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), d);
    const keys = new Set<string>();
    const states: ProjectRowState[] = [model(), model({ locked: false }), model({ visible: false }), hide(), hide({ enabled: true, outlined: true }), { kind: 'viewPreset', saving: false }, { kind: 'measure', visible: true }];
    for (const st of states) for (const o of projectRowOps(st)) keys.add(o.labelKey);
    for (const v of Object.values(PROJECT_MENU_ITEMS)) keys.add(v.labelKey);
    expect(keys.size).toBeGreaterThan(20);
    for (const k of keys) {
      expect(typeof lookup(ja, k), `ja ${k}`).toBe('string');
      expect(typeof lookup(en, k), `en ${k}`).toBe('string');
      expect(lookup(ja, k), k).not.toBe(lookup(en, k));
    }
    expect(lookup(ja, 'project.op.jump')).toBe('ジャンプ');
    expect(lookup(ja, 'project.cmd.attributes')).toBe('属性編集…');
  });
});
