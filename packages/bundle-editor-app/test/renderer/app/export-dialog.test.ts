// renderer/app/export-dialog.ts は処理の値を訊かない(詳細設計 §4.42。test-unit/app-blur-settings.yml の UT-914、mask2d-process.yml の UT-1663)。
import '@angular/compiler';
import { signal } from '@angular/core';
import { describe, expect, it } from 'vitest';
import { ExportDialog } from '../../../src/renderer/app/export-dialog.ts';
import { EDIT_PORTS } from '../../../src/renderer/app.config.ts';
import { BundleSession } from '../../../src/renderer/services/bundle-session.service.ts';
import { ErrorMessageService } from '../../../src/renderer/services/error-message.service.ts';
import { ExportSession } from '../../../src/renderer/services/export-session.service.ts';
import { t, v0 } from '../edit/fixtures.ts';
import { source, tagWith, world } from './component-world.ts';

interface Exposed {
  start(): void;
  output: { set(value: string): void };
  occlusion(): { marginPx: number; toleranceM: number };
  submitKey(): string;
}

const make = () => {
  const w = world(v0());
  const submitted: string[] = [];
  const session: Pick<ExportSession, 'dialogError' | 'checking' | 'closeDialog' | 'submit'> = {
    dialogError: signal(null),
    checking: signal(false),
    closeDialog: () => undefined,
    submit: async (output) => {
      submitted.push(output);
    },
  };
  const bundle: Pick<BundleSession, 'summary'> = { summary: signal(null) };
  const c = w.create(() => new ExportDialog(), [
    { provide: ExportSession, useValue: session },
    { provide: BundleSession, useValue: bundle },
    { provide: ErrorMessageService, useValue: new ErrorMessageService(() => '') },
    { provide: EDIT_PORTS, useValue: { exporter: { exportOutputDialog: async () => null } } },
  ]) as unknown as Exposed;
  return { w, c, submitted };
};

describe('UT-914 書き出しのダイアログは処理の値を入力させず、入力は出力先だけで、案内の 1 行と隠れの余裕の表示を出す', () => {
  const src = source('export-dialog.ts');
  const template = src.slice(src.indexOf('template: `'), src.indexOf('styles: `'));

  it('UT-914 1. 試験の口の集合が完全一致し、処理の入力の部品を使わない', () => {
    expect([...template.matchAll(/data-testid="([\w-]+)"/g)].map((m) => m[1])).toEqual([
      'export-dialog',
      'export-volumes-note',
      'export-output',
      'export-error',
      'export-cancel',
      'export-start',
    ]);
    for (const part of ['<select', '<be-strength-input', '<be-color-swatch-picker', 'testId=']) expect(template).not.toContain(part);
  });

  it('UT-914 2. 入力の要素は出力先の 1 つだけで、ボタンは参照・キャンセル・書き出すの 3 つ', () => {
    expect(template.match(/<input/g)).toHaveLength(1);
    expect(tagWith(src, 'data-testid="export-output"')).toContain('(change)="output.set($any($event.target).value)"');
    expect(template.match(/<button/g)).toHaveLength(3);
  });

  it('UT-914 3. 案内の 1 行の文言と、隠れの余裕は読むだけの表示', () => {
    expect(t('export.volumesNote')).toBe('処理は点群マスク・Panoマスクごとの設定を使います');
    expect(template).toContain("i18n.t('export.occlusionValue', occlusion())");
    const { c } = make();
    expect(c.occlusion()).toEqual({ marginPx: 3, toleranceM: 0.1 });
  });

  it('UT-914 4. 書き出すは出力先だけを submit に渡し、プロジェクトに書かない', () => {
    const { w, c, submitted } = make();
    c.output.set('/d/out.bundle');
    c.start();
    expect(submitted).toEqual(['/d/out.bundle']);
    expect(w.setValues).toHaveLength(0);
    expect(tagWith(src, 'data-testid="export-cancel"')).toContain('(click)="session.closeDialog()"');
  });
});

describe('UT-2007 ExportDialog は output の初期値と保存のダイアログに summary.bundle.kind を渡す', () => {
  it.each([
    ['nvd', '/d/a.zip', '/d/a_masked.nvd'],
    ['bundle', '/d/a.bundle', '/d/a_masked.bundle'],
  ] as const)('UT-2007 %s', async (kind, path, output) => {
    const calls: unknown[][] = [];
    const c = world(v0()).create(() => new ExportDialog(), [
      { provide: ExportSession, useValue: { dialogError: signal(null), checking: signal(false), closeDialog: () => undefined, submit: async () => undefined } },
      { provide: BundleSession, useValue: { summary: signal({ bundle: { path, kind } }) } },
      { provide: ErrorMessageService, useValue: new ErrorMessageService(() => '') },
      { provide: EDIT_PORTS, useValue: { exporter: { exportOutputDialog: async (...a: unknown[]) => (calls.push(a), null) } } },
    ]) as unknown as { output(): string; browse(): Promise<void> };
    expect(c.output()).toBe(output);
    await c.browse();
    expect(calls).toEqual([[output, kind]]);
  });
});
