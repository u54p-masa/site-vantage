// main/strings.ts と main.ts の起動の止め方(詳細設計 §3.11。test-unit/app-main.yml の UT-536)。
import { promises as fsp } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadStrings } from '../../src/main/strings.ts';
import { bootMain } from './boot.ts';

afterEach(() => vi.doUnmock('electron'));

describe('UT-536 メインは起動時に合成済みの辞書を読み、読めない・confirm か app が無ければ起動を止める', () => {
  it('UT-536 loadStrings の a〜e', async () => {
    const dir = await fsp.mkdtemp(join(tmpdir(), 'be-app-strings-'));
    try {
      const write = async (name: string, text: string) => {
        const p = join(dir, name);
        await fsp.writeFile(p, text);
        return p;
      };
      const ok = await write('a.json', JSON.stringify({ confirm: { title: '確認' }, app: { title: 'アプリ {x}' } }));
      const cases = [
        ['b', join(dir, 'none.json')],
        ['c', await write('c.json', '{')],
        ['d', await write('d.json', JSON.stringify({ app: {} }))],
        ['e', await write('e.json', JSON.stringify({ confirm: {} }))],
      ] as const;
      const failed: string[] = [];
      for (const [label, path] of cases) {
        try {
          loadStrings(path);
        } catch {
          failed.push(label);
        }
      }
      expect(failed).toEqual(['b', 'c', 'd', 'e']);
      const s = loadStrings(ok);
      expect(s.t('confirm.title')).toBe('確認');
      expect(s.t('app.title', { x: 1 })).toBe('アプリ 1');
    } finally {
      await fsp.rm(dir, { recursive: true, force: true });
    }
  });

  it('UT-536 読めなければ BrowserWindow を作らずに止める', async () => {
    const { fake, window } = await bootMain({ stringsFail: true });
    expect(window).toBeUndefined();
    expect(fake.calls).toContain('exit:1');
  });
});
