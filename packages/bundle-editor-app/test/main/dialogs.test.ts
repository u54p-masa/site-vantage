// main/dialogs.ts(詳細設計 §3.9・§4.20・§3.14。test-unit/app-main.yml の UT-534・UT-535、test-unit/app-edit-process.yml の UT-587)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mergeDictionaries } from '../../scripts/merge-i18n.ts';
import type { MainStrings } from '../../src/main/strings.ts';
import { createFakeElectron } from './fake-electron.ts';

afterEach(() => vi.doUnmock('electron'));

async function load() {
  vi.resetModules();
  const fake = createFakeElectron();
  vi.doMock('electron', () => ({ ...fake.module, default: fake.module }));
  const dialogs = await import('../../src/main/dialogs.ts');
  return { fake, dialogs, dialog: fake.module['dialog'] as Record<string, ReturnType<typeof vi.fn>> };
}

const strings: MainStrings = { t: (key) => key };
const win = {} as never;

describe('UT-534 ファイルダイアログは呼ぶたびに dialog から引き、bundle は .bundle とすべてのファイル、プロジェクトは .json で、取り消しは null', () => {
  it('UT-534 a〜d', async () => {
    const { dialogs, dialog } = await load();
    const open = vi.fn(async () => ({ canceled: false, filePaths: ['/d/site.bundle'] }));
    const save = vi.fn(async (..._args: unknown[]) => ({ canceled: true }));
    dialog['showOpenDialog'] = open;
    dialog['showSaveDialog'] = save;
    expect(await dialogs.openBundleDialog(win, strings)).toBe('/d/site.bundle');
    const exts = (call: unknown[]) => (call[1] as { filters: { extensions: string[] }[] }).filters.flatMap((f) => f.extensions);
    expect(exts(open.mock.calls[0]!)).toEqual(expect.arrayContaining(['bundle', '*']));
    open.mockResolvedValueOnce({ canceled: true, filePaths: [] });
    expect(await dialogs.openBundleDialog(win, strings)).toBeNull();
    await dialogs.openProjectDialog(win, strings);
    expect(exts(open.mock.calls[2]!)).toEqual(['json']);
    expect(await dialogs.saveProjectDialog(win, strings, '/d/site.mask.json')).toBeNull();
    expect(((save.mock.calls[0] as unknown[])[1] as { defaultPath: string }).defaultPath.split('/').pop()).toBe('site.mask.json');
  });
});

describe('UT-535 confirmUnsaved は kind ごとに辞書の confirm の文言を出し、ボタンで save・discard・cancel を返す', () => {
  it('UT-535 合成した辞書で', async () => {
    const { dialogs, dialog } = await load();
    const app = JSON.parse(readFileSync(join(process.cwd(), 'packages/bundle-editor-app/src/renderer/i18n/ja.json'), 'utf8')) as Record<string, unknown>;
    const cli = JSON.parse(readFileSync(join(process.cwd(), 'packages/cli/src/i18n/ja.json'), 'utf8')) as Record<string, unknown>;
    const merged = mergeDictionaries(app, cli) as { confirm: Record<string, string> };
    const real: MainStrings = { t: (key) => key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], merged) as string };
    for (const kind of ['openBundle', 'openProject', 'newProject', 'closeBundle'] as const) {
      const results = new Set<string>();
      for (const response of [0, 1, 2]) {
        dialog['showMessageBox'] = vi.fn(async () => ({ response }));
        results.add(await dialogs.confirmUnsaved(win, real, kind));
        const opts = (dialog['showMessageBox']!.mock.calls[0]![1]) as { message: string; buttons: string[]; cancelId: number };
        expect(opts.message).toBe(merged.confirm[kind]);
        expect(opts.message.length).toBeGreaterThan(0);
        expect(opts.buttons).toHaveLength(3);
        if (response === opts.cancelId) expect([...results].at(-1)).toBe('cancel');
      }
      expect(results).toEqual(new Set(['save', 'discard', 'cancel']));
    }
  });
});

describe('UT-W143 ダイアログが取り消し以外でパスを返さないとき・保存先が空のときは null、確認のボタンの番号が範囲外なら cancel', () => {
  it('UT-W143 a〜c', async () => {
    const { dialogs, dialog } = await load();
    // a: 取り消しでないのに選んだパスが無い。
    dialog['showOpenDialog'] = vi.fn(async () => ({ canceled: false, filePaths: [] }));
    expect([await dialogs.openBundleDialog(win, strings), await dialogs.openProjectDialog(win, strings)]).toEqual([null, null]);
    dialog['showOpenDialog'] = vi.fn(async () => ({ canceled: false, filePaths: ['/d/a.mask.json', '/d/b.mask.json'] }));
    expect(await dialogs.openProjectDialog(win, strings)).toBe('/d/a.mask.json');
    dialog['showOpenDialog'] = vi.fn(async () => ({ canceled: true, filePaths: ['/d/a.mask.json'] }));
    expect(await dialogs.openProjectDialog(win, strings)).toBeNull();
    // b: 保存先が undefined・空・あり。
    const saved: (string | null)[] = [];
    for (const filePath of [undefined, '', '/d/site.mask.json']) {
      dialog['showSaveDialog'] = vi.fn(async () => ({ canceled: false, filePath }));
      saved.push(await dialogs.saveProjectDialog(win, strings, '/d/site.mask.json'));
    }
    expect(saved).toEqual([null, null, '/d/site.mask.json']);
    // c: ボタンの番号が範囲の外(-1・3)と境目(0・2)。
    const answers: string[] = [];
    for (const response of [-1, 0, 2, 3]) {
      dialog['showMessageBox'] = vi.fn(async () => ({ response }));
      answers.push(await dialogs.confirmUnsaved(win, strings, 'openBundle'));
    }
    expect(answers).toEqual(['cancel', 'save', 'cancel', 'cancel']);
  });
});

describe('UT-587 exportConfirmOverwrite は辞書の文言で既にあるファイルのパスを示し、上書きのボタンだけ true を返す', () => {
  it('UT-587 a〜c 合成した辞書で', async () => {
    const { dialogs, dialog } = await load();
    const app = JSON.parse(readFileSync(join(process.cwd(), 'packages/bundle-editor-app/src/renderer/i18n/ja.json'), 'utf8')) as Record<string, unknown>;
    const cli = JSON.parse(readFileSync(join(process.cwd(), 'packages/cli/src/i18n/ja.json'), 'utf8')) as Record<string, unknown>;
    const merged = mergeDictionaries(app, cli);
    const real: MainStrings = { t: (key) => key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], merged) as string };
    const targets = [{ bundle: '/o/out.bundle' }, { bundle: '/o/out.bundle', report: '/o/out.report.json' }, { report: '/o/out.report.json' }] as const;
    for (const t of targets) {
      const answers: boolean[] = [];
      for (const response of [0, 1, 5]) {
        dialog['showMessageBox'] = vi.fn(async () => ({ response }));
        answers.push(await dialogs.exportConfirmOverwrite(win, real, t));
        const opts = dialog['showMessageBox']!.mock.calls[0]![1] as { title: string; message: string; detail: string; buttons: string[]; cancelId: number };
        // 文言は辞書の空でない値。
        for (const text of [opts.title, opts.message, ...opts.buttons]) {
          expect(typeof text).toBe('string');
          expect(text.length).toBeGreaterThan(0);
        }
        expect(opts.buttons[opts.cancelId]).toBe(real.t('confirm.cancel'));
        const shown = `${opts.message}\n${opts.detail}`;
        for (const path of Object.values(t)) expect(shown).toContain(path);
        if (!('report' in t)) expect(shown).not.toContain('/o/out.report.json');
      }
      // 上書きのボタン(0)だけ true。キャンセル(1)と範囲外(5)は false。
      expect(answers).toEqual([true, false, false]);
    }
  });
});

describe('UT-2003 開くダイアログの最初のフィルタは NavVis bundle / NVD の bundle と nvd で、すべてのファイルを残す', () => {
  it('UT-2003 filters', async () => {
    const { dialogs, dialog } = await load();
    const open = vi.fn(async (..._a: unknown[]) => ({ canceled: true, filePaths: [] }));
    dialog['showOpenDialog'] = open;
    await dialogs.openBundleDialog(win, strings);
    const { filters } = open.mock.calls[0]![1] as { filters: { name: string; extensions: string[] }[] };
    expect(filters[0]!.name).toBe('app.openFilter');
    expect(new Set(filters[0]!.extensions)).toEqual(new Set(['bundle', 'nvd']));
    expect(filters.some((f) => f.extensions.includes('*'))).toBe(true);
  });
});

describe('UT-2004 exportOutputDialog のフィルタは種類で決まり、既定のパスの拡張子では決めない', () => {
  it.each([
    ['/d/x.nvd', 'nvd', 'app.nvdFilter', ['nvd']],
    ['/d/x.bundle', 'bundle', 'app.bundleFilter', ['bundle']],
    ['/d/x.bundle', 'nvd', 'app.nvdFilter', ['nvd']],
    ['/d/x.nvd', 'bundle', 'app.bundleFilter', ['bundle']],
  ] as const)('UT-2004 %s %s', async (path, kind, name, extensions) => {
    const { dialogs, dialog } = await load();
    const save = vi.fn(async (..._a: unknown[]) => ({ canceled: true }));
    dialog['showSaveDialog'] = save;
    await dialogs.exportOutputDialog(win, strings, path, kind);
    const o = save.mock.calls[0]![1] as { defaultPath: string; filters: { name: string; extensions: string[] }[] };
    expect(o.defaultPath).toBe(path);
    expect(o.filters[0]).toEqual({ name, extensions });
    expect(o.filters.some((f) => f.extensions.includes('*'))).toBe(true);
  });
});
