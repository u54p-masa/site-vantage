// main/dialogs.ts(詳細設計 §3.9・§4.20。test-unit/app-main.yml の UT-534・UT-535)。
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
    const app = JSON.parse(readFileSync(join(process.cwd(), 'packages/app/src/renderer/i18n/ja.json'), 'utf8')) as Record<string, unknown>;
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
