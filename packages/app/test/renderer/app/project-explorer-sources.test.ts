// プロジェクトエクスプローラーの区画・左パネル・各機能の created・SiteService の lookPort(詳細設計 §63.1・§63.6・§63.7、スペースクリアとの結合は §62.13)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { IVION_CAPABILITIES } from '../../../src/shared/bridge-api.ts';
import { LEFT_SECTIONS } from '../../../src/shared/left-sections.ts';
import { LEFT_SECTION_ICONS, LEFT_SECTION_LABEL_KEYS, disabledLeftSections } from '../../../src/renderer/app/left-toolbar-layout.ts';
import { MeasureService } from '../../../src/renderer/services/measure.service.ts';
import { NoticeService } from '../../../src/renderer/services/notice.service.ts';
import { SiteService } from '../../../src/renderer/services/site.service.ts';
import { ok } from '../../../src/shared/result.ts';

const ROOT = join(process.cwd(), 'src/renderer');
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');
const dict = (lang: string): Record<string, unknown> => JSON.parse(read(`i18n/${lang}.json`)) as Record<string, unknown>;
const lookup = (d: Record<string, unknown>, key: string): unknown => key.split('.').reduce<unknown>((o, k) => (o !== null && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), d);
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('プロジェクトエクスプローラーの区画', () => {
  it('UT-6940 左パネルの節に project が末尾に入り、サイトを開いていない間は押せず、題の鍵と異なる絵柄を持つ', () => {
    expect(LEFT_SECTIONS).toEqual(['site', 'dataset', 'poi', 'project', 'cache']);
    expect(LEFT_SECTION_LABEL_KEYS.project).toBe('leftToolbar.section.project');
    expect(LEFT_SECTION_ICONS.project.length).toBeGreaterThan(0);
    for (const id of ['site', 'dataset', 'poi'] as const) expect(LEFT_SECTION_ICONS.project).not.toBe(LEFT_SECTION_ICONS[id]);
    expect([...disabledLeftSections({ login: false, sites: true }, false, IVION_CAPABILITIES)]).toEqual(['poi', 'project']);
    expect(disabledLeftSections({ login: false, sites: true }, true, IVION_CAPABILITIES).has('project')).toBe(false);
  });

  it('UT-6941 左パネルの区画と部品のテスト ID と、原文が引く辞書キーが ja と en にある', () => {
    const panel = read('app/left-panel.ts');
    expect(panel).toContain(`data-testid="left-section-project" [hidden]="shown() !== 'project'"`);
    expect(panel.slice(panel.indexOf('left-section-project'))).toContain('<sv-project-explorer');
    const explorer = read('app/project-explorer.ts');
    const dialog = read('app/project-add-dialog.ts');
    for (const id of ['project-explorer', 'project-add', 'project-select', 'project-menu', 'project-intake', 'project-intake-path', 'project-pick', 'project-intake-clear', 'project-intaken', 'project-intake-undo', 'project-already', 'project-row', 'project-toggle', 'project-broken', 'project-row-menu', 'project-name-dialog', 'project-name-input', 'project-name-ok']) {
      expect(explorer.includes(`"${id}"`) || explorer.includes(`'${id}'`)).toBe(true);
    }
    // メニューの項目は並び(project-row-ops.ts)を @for で描き、テスト ID は project-cmd-<ID>(詳細設計 §63.7.3)。
    expect(explorer).toContain(`[attr.data-testid]="'project-cmd-' + e.id"`);
    const ops = read('services/project-row-ops.ts');
    for (const cmd of ['addFolder', 'addItems', 'addView', 'setIntake', 'rename', 'up', 'down', 'remove', 'open', 'unlink', 'attributes', 'edit']) expect(ops).toContain(`  ${cmd}: { labelKey:`);
    for (const id of ['project-add-dialog', 'project-add-filter', 'project-add-unassigned', 'project-add-row', 'project-add-check', 'project-add-site', 'project-add-ok', 'project-add-cancel']) expect(dialog).toContain(`data-testid="${id}"`);
    expect(dialog).toContain(`'project-add-tab-' + k`);
    const ja = dict('ja');
    const en = dict('en');
    const keys = new Set<string>();
    for (const src of [explorer, dialog, read('services/project.service.ts'), ops]) for (const m of src.matchAll(/'((?:project|notice|leftToolbar)\.[A-Za-z.]+[A-Za-z])'/g)) keys.add(m[1]!);
    for (const kind of ['poi', 'model3d', 'hideVolume', 'viewpoint', 'measure', 'volume', 'related']) keys.add(`project.kind.${kind}`);
    for (const cmd of ['addFolder', 'addItems', 'addView', 'setIntake', 'rename', 'up', 'down', 'remove', 'open', 'unlink']) keys.add(`project.cmd.${cmd}`);
    for (const k of ['projectSaveFailed', 'projectLoadFailed', 'projectSiteUnavailable', 'projectRelatedMissing']) keys.add(`notice.${k}`);
    keys.add('leftToolbar.section.project');
    expect(keys.size).toBeGreaterThan(40);
    const same = new Set(['project.kind.poi', 'project.dialog.relatedName']);
    for (const k of keys) {
      const a = lookup(ja, k);
      const b = lookup(en, k);
      expect(typeof a, `ja ${k}`).toBe('string');
      expect(typeof b, `en ${k}`).toBe('string');
      if (!same.has(k)) expect(a, k).not.toBe(b);
    }
  });

  it('UT-6946 app.config はスペースクリアの created を notifyCreated へ渡し、HideVolumeService を配線の口に渡し、領域削除の未対応の文言は辞書に無い', () => {
    const cfg = read('app.config.ts');
    const start = cfg.indexOf('provide: ProjectService');
    const factory = cfg.slice(start, cfg.indexOf('provideAppInitializer(', start));
    expect(factory).toContain('const hide = inject(HideVolumeService);');
    expect(factory).toMatch(/\n {10}hide,\n/);
    expect(factory).toMatch(/const c = hide\.created\(\);\s*if \(c !== null\) untracked\(\(\) => service\.notifyCreated\('hideVolume', c\.id, c\.name\)\);/);
    for (const lang of ['ja', 'en']) expect(lookup(dict(lang), 'notice.projectHideVolumeUnsupported'), lang).toBeUndefined();
    expect(read('services/project.service.ts')).not.toContain('projectHideVolumeUnsupported');
  });

  it('UT-6942 計測・配置・体積のサービスは created を置き、計測は読み終えると loaded を真にする', async () => {
    const api = {
      measureList: vi.fn(async () => ok({ measurements: [], loadFailed: false })),
      measurePut: vi.fn(async (_h: number, m: never) => ok({ measurement: m, saved: true })),
      measureRemove: vi.fn(async () => ok({ saved: true })),
    };
    const s = new MeasureService({ bridge: api as never, notices: new NoticeService(), kindName: (k) => k });
    expect(s.loaded()).toBe(false);
    await s.siteChanged(1);
    expect(s.loaded()).toBe(true);
    const m = { id: 'a', kind: 'point', name: '点 1', visible: true, points: [[0, 0, 0]], createdAt: 0 } as const;
    s.add(m);
    expect(s.created()).toEqual({ id: 'a', name: '点 1', seq: 1 });
    s.add({ ...m, id: 'b', name: '点 2' });
    expect(s.created()).toEqual({ id: 'b', name: '点 2', seq: 2 });
    const pending = s.siteChanged(2);
    expect(s.loaded()).toBe(false);
    await pending;
    await flush();
    const catalog = read('services/placement-catalog.service.ts');
    expect(catalog).toContain('this.created.update((c) => ({ id: row.id, name: content.title, seq: (c?.seq ?? 0) + 1 }));');
    expect(catalog.indexOf('this.created.update')).toBeGreaterThan(catalog.indexOf('async place('));
    expect(catalog.indexOf('this.created.update')).toBeLessThan(catalog.indexOf('async duplicate('));
    const volume = read('services/volume.service.ts');
    expect(volume).toContain("if ('saved' in result.value) {");
    expect(volume).toContain('this.created.update((c) => ({ id, name: record.name, seq: (c?.seq ?? 0) + 1 }));');
  });

  it('UT-6943 SiteService.attachView は setLook と navigator を持つビューを lookPort にし、持たないビューと detachView で null', () => {
    const s = new SiteService({ bridge: { api: {} } as never, notices: new NoticeService(), decode: vi.fn() as never, parseHierarchy: vi.fn() as never, clearDecoders: vi.fn() } as never);
    const port = { setDatasets: vi.fn(), addPrepared: vi.fn(), setHidden: vi.fn(), retryFailed: vi.fn(), dropDataset: vi.fn() };
    const withLook = { ...port, navigator: { camera: null }, setLook: vi.fn() };
    s.attachView(withLook);
    expect(s.lookPort).toBe(withLook);
    s.detachView();
    expect(s.lookPort).toBeNull();
    s.attachView(port);
    expect(s.lookPort).toBeNull();
  });
  it('UT-8668 区画の行は字下げを padding-left でなく先頭の .indent の幅で作り、種類の文字・名前・字下げを縮められ、矢印・絵柄・札・「⋮」は縮めない', () => {
    const src = read('app/project-explorer.ts');
    expect(src).not.toContain('padding-left.px');
    expect(src).not.toMatch(/padding-left\s*:/);
    const row = src.slice(src.indexOf('data-testid="project-row"'));
    const first = row.slice(row.indexOf('>') + 1).trimStart();
    expect(first.startsWith('<span class="indent"')).toBe(true);
    expect(first.slice(0, first.indexOf('</span>'))).toContain('[style.width.px]="8 + r.depth * 16"');
    const rule = (sel: string): string => {
      const m = src.match(new RegExp(`\\n\\s*${sel.replace('.', '\\.')}(?:,[^{]*)? \\{([^}]*)\\}`));
      expect(m, sel).not.toBeNull();
      return m![1]!;
    };
    for (const sel of ['.kind', '.name', '.indent']) {
      expect(rule(sel), sel).toContain('min-width: 0');
      expect(rule(sel), sel).not.toContain('flex: none');
    }
    for (const sel of ['.toggle', '.glyph', '.tag', '.more']) expect(rule(sel), sel).toContain('flex: none');
  });

  it('UT-8669 区画の部品は行の押下を ProjectService.select へ、見せる要求・ツリーの高さ・利用者の操作を ProjectReveal へ渡し、app.config は selectedId を modelSelectionChanged へ渡す effect を持つ', () => {
    const src = read('app/project-explorer.ts');
    expect(src).toContain('(click)="projects.select(r.id)"');
    expect(src).toContain(`data-testid="project-toggle" [attr.aria-label]="i18n.t(r.expanded ? 'project.collapse' : 'project.expand')" (click)="$event.stopPropagation();`);
    expect(src).toMatch(/data-testid="project-row-menu"[^>]*\(pointerdown\)="\$event\.stopPropagation\(\)" \(click\)="\$event\.stopPropagation\(\);/);
    for (const word of ['new ProjectReveal(', 'this.projects.revealSerial()', 'new ResizeObserver(', "'wheel'", "'pointerdown'", "'touchstart'", "'keydown'", 'scrollIntoView({ block: \'nearest\' })', 'afterNextRender(', '.reveal(', '.resized(', '.userActed()', '.selectionChanged(']) expect(src, word).toContain(word);
    const cfg = read('app.config.ts');
    const start = cfg.indexOf('provide: ProjectService');
    const factory = cfg.slice(start, cfg.indexOf('provideAppInitializer(', start));
    expect(factory).toMatch(/effect\(\(\) => \{\s*const id = scene\.selectedId\(\);\s*untracked\(\(\) => service\.modelSelectionChanged\(id\)\);\s*\}\);/);
    expect(factory).toContain('const scene = inject(Model3dSceneService);');
  });

  it('UT-8737 画面から拾うは区画のボタンでモードを入切し、3D 表示の案内・POI の印・計測のラベル・2D フロアマップの印・3D モデルの形を pickClick へつなぎ、区画を出さなくなると抜け、ダイアログは拾う口を持たない', () => {
    const explorer = read('app/project-explorer.ts');
    expect(explorer).toContain(`data-testid="project-pick" [class.on]="projects.picking()" [attr.aria-pressed]="projects.picking()" (click)="projects.setPicking(!projects.picking())"`);
    expect(explorer).toContain(`'(document:keydown.escape)': 'onEscape($event)'`);
    expect(explorer).toContain('if (this.projects.picking() && !isTextEntry(e?.target ?? null)) this.projects.setPicking(false);');
    const viewport = read('app/viewport.ts');
    for (const word of ['@if (projects.picking())', 'data-testid="project-pick-banner"', 'data-testid="project-pick-end" (click)="projects.setPicking(false)"', "i18n.t('project.pickBanner', { path: projects.intakePath() ?? '' })", "i18n.t('project.pickEnd')", "labelClick: (id) => this.projects.pickClick('measure', id)", "if (e.id !== null && this.projects.pickClick('poi', String(e.id))) return;"]) expect(viewport, word).toContain(word);
    expect(read('app/floor-map.ts')).toContain("if (!this.#projects.pickClick('poi', String(poi))) this.#poi.select(poi);");
    const panel = read('app/left-panel.ts');
    expect(panel).toContain("if (this.shown() !== 'project') untracked(() => projects.setPicking(false));");
    expect(panel).toContain('inject(DestroyRef).onDestroy(() => projects.setPicking(false));');
    const cfg = read('app.config.ts');
    const start = cfg.indexOf('provide: ProjectService');
    const factory = cfg.slice(start, cfg.indexOf('provideAppInitializer(', start));
    expect(factory).toContain('if (!service.picking()) return;');
    expect(factory).toContain("onCleanup(untracked(() => scene.registerPickClickReceiver((id) => service.pickClick('model3d', id))));");
    const dialog = read('app/project-add-dialog.ts');
    for (const word of ['PICK_KINDS', 'pickTitle', 'input(false)']) expect(dialog, word).not.toContain(word);
    for (const lang of ['ja', 'en']) {
      const d = dict(lang);
      expect(lookup(d, 'project.pickBanner') as string, lang).toContain('{path}');
      expect(typeof lookup(d, 'project.pickEnd'), lang).toBe('string');
      expect(lookup(d, 'project.dialog.pickTitle'), lang).toBeUndefined();
    }
  });
});
