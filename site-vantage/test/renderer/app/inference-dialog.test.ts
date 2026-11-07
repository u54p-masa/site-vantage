// inference-dialog.ts の操作の並び(機能設計 §14.5.7、詳細設計 §15.5.6)と問いの箱(詳細設計 §17.7.12)。勧める操作を主のボタンにする。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { askStage, installChoices } from '../../../src/renderer/app/inference-dialog.ts';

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

describe('UT-2029 導入ダイアログは CPU のみの形の申し出(askCpu)の箱を出す', () => {
  const src = readFileSync(join(process.cwd(), 'src/renderer/app/inference-dialog.ts'), 'utf-8');
  const p = (stage: 'askCpu' | 'askWsl' | 'askOlder' | 'check', versions?: { picked: string; bundled: string }) => ({ stage, versions });
  it('a. 段 askCpu で導入が進行中なら askCpu の箱を出し、この待ちでは失敗文を出さない', () => {
    expect(askStage(p('askCpu'), true)).toBe('askCpu');
    expect(src).toContain("if (f !== undefined && !this.askWsl() && !this.askCpu()) return");
  });
  it('b. 導入が進行中でなければ出さない', () => {
    expect(askStage(p('askCpu'), false)).toBeNull();
    expect(askStage(null, true)).toBeNull();
    expect(askStage(p('check'), true)).toBeNull();
  });
  it('c. 段 askWsl なら askWsl の箱を出し、askCpu は出さない(askOlder は版があるときだけ)', () => {
    expect(askStage(p('askWsl'), true)).toBe('askWsl');
    expect(askStage(p('askOlder', { picked: '0.1.0', bundled: '0.2.0' }), true)).toBe('askOlder');
    expect(askStage(p('askOlder'), true)).toBeNull();
  });
  it('d. 続けるは install(\'continueCpu\')、やめるは cancelInstall() を呼び、文言は両言語の辞書にある', () => {
    expect(src).toContain('data-testid="inference-ask-cpu"');
    expect(src).toContain(`data-testid="inference-continue-cpu" (click)="ai.install('continueCpu')"`);
    expect(src).toContain('data-testid="inference-stop-cpu" (click)="ai.cancelInstall()"');
    for (const lang of ['ja', 'en']) {
      const dict = JSON.parse(readFileSync(join(process.cwd(), `src/renderer/i18n/${lang}.json`), 'utf-8')) as { aiLabel: { install: { askCpu?: string; op: { continueCpu?: string; stop?: string } } } };
      expect(dict.aiLabel.install.askCpu).toBeTruthy();
      expect(dict.aiLabel.install.op.continueCpu).toBeTruthy();
      expect(dict.aiLabel.install.op.stop).toBeTruthy();
    }
  });
});

describe('UT-7955 askWsl の箱は確かめの理由を出し、理由の辞書が両言語にそろう(詳細設計 §15.5.9)', () => {
  const src = readFileSync(join(process.cwd(), 'src/renderer/app/inference-dialog.ts'), 'utf-8');
  const dicts = ['ja', 'en'].map((lang) => JSON.parse(readFileSync(join(process.cwd(), `src/renderer/i18n/${lang}.json`), 'utf-8')) as { aiLabel: { reason: Record<string, string>; install: { askWsl: string } } });
  it('a. askWsl の文は進みの failure の理由を {reason} に入れる', () => {
    expect(src).toContain("i18n.t('aiLabel.install.askWsl', { reason: failureText() })");
    expect(src).toContain('const f = this.ai.installProgress()?.failure;');
    for (const d of dicts) expect(d.aiLabel.install.askWsl).toMatch(/\{reason\}$/);
    // 理由が無いときは句点で終わる(ja)。
    expect(dicts[0]!.aiLabel.install.askWsl.replace('{reason}', '')).toBe('Windows で直接の形の確かめに通りませんでした。');
  });
  it('b. 確かめの理由 7 つの文言が ja・en の aiLabel.reason にある', () => {
    for (const d of dicts) {
      for (const k of ['verifyTorch', 'verifyCuda', 'verifySam', 'verifyLlamaMissing', 'verifyLlamaTag', 'verifyLlamaCuda', 'verifyOpen3d']) expect(d.aiLabel.reason[k], k).toBeTruthy();
    }
    expect(dicts[0]!.aiLabel.reason['verifyLlamaCuda']).toBe('llama.cpp が CUDA の GPU を認めません(CUDA の実行時の部品を確かめてください)。');
  });
});
