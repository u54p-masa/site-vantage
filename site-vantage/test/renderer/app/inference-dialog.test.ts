// inference-dialog.ts の操作の並び(機能設計 §14.5.7、詳細設計 §15.5.6)。勧める操作を主のボタンにする。
import { describe, expect, it } from 'vitest';
import { installChoices } from '../../../src/renderer/app/inference-dialog.ts';

const s = (installed: boolean, version: string | null, bundledVersion: string | null) => ({ installed, version, bundledVersion });
const keys = (c: ReturnType<typeof installChoices>) => c.map((x) => `${x.key}${x.primary ? '*' : ''}:${x.op}/${x.source}`);

describe('UT-2815 推論の部品のダイアログの操作の並び', () => {
  it('a〜e の状態で、同梱の版の操作・配布物の操作・戻し・取り除きを並べ、勧める操作を主にする', () => {
    expect(keys(installChoices(s(false, null, '0.2.0'), false))).toEqual(['installBundled*:install/bundled', 'installFile:install/file']);
    expect(keys(installChoices(s(false, null, null), false))).toEqual(['installFile*:install/file']);
    expect(keys(installChoices(s(true, '0.1.0', '0.2.0'), false))).toEqual(['updateBundled*:update/bundled', 'updateFile:update/file', 'remove:remove/file']);
    expect(keys(installChoices(s(true, '0.2.0', '0.2.0'), true))).toEqual(['updateFile*:update/file', 'rollback:rollback/file', 'remove:remove/file']);
    expect(keys(installChoices(s(true, '0.3.0', null), false))).toEqual(['updateFile*:update/file', 'remove:remove/file']);
    expect(keys(installChoices(null, false))).toEqual(['installFile*:install/file']);
  });
});
