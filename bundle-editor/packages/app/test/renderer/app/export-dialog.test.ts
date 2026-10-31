// renderer/app/export-dialog.ts の塗りつぶしの色と点群のぼかしの強さ(詳細設計 §4.42。test-unit/app-blur-settings.yml の UT-914)。
import '@angular/compiler';
import { signal } from '@angular/core';
import { describe, expect, it } from 'vitest';
import type { Volume } from '@bundle-editor/core/geometry';
import { ExportDialog } from '../../../src/renderer/app/export-dialog.ts';
import { EDIT_PORTS } from '../../../src/renderer/app.config.ts';
import { writeExportForm, type ExportForm } from '../../../src/renderer/edit/export-form.ts';
import type { ProjectValue } from '../../../src/renderer/edit/mask-ops.ts';
import { BundleSession } from '../../../src/renderer/services/bundle-session.service.ts';
import { ErrorMessageService } from '../../../src/renderer/services/error-message.service.ts';
import { ExportSession } from '../../../src/renderer/services/export-session.service.ts';
import { A, B, v0 } from '../edit/fixtures.ts';
import { source, tagWith, world } from './component-world.ts';

interface Exposed {
  fillOn(): boolean;
  cloudStrengthOn(): boolean;
  setFillColor(color: string | null): void;
  form(): ExportForm;
  start(): void;
}

const make = (volumes: readonly Volume[]) => {
  const w = world({ ...v0(), volumes: [...volumes] } as ProjectValue);
  const submitted: ExportForm[] = [];
  const session: Pick<ExportSession, 'dialogError' | 'checking' | 'closeDialog' | 'submit'> = {
    dialogError: signal(null),
    checking: signal(false),
    closeDialog: () => undefined,
    submit: async (form) => {
      submitted.push(form);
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

describe('UT-914 書き出しのダイアログは塗りつぶしの色と点群の強さを持ち、点群の色の選択を持たず、ダイアログの中の色は書き出すまでプロジェクトに書かない', () => {
  const src = source('export-dialog.ts');

  it('UT-914 1. 試験の口', () => {
    expect(src).toContain('data-testid="export-fill-color"');
    expect(src).toContain('data-testid="export-cloud-strength"');
    expect(src).not.toContain('export-color');
    expect(tagWith(src, 'data-testid="export-fill-color"')).toContain('[disabled]="!fillOn()"');
    expect(tagWith(src, 'data-testid="export-cloud-strength"')).toContain('[disabled]="!cloudStrengthOn()"');
  });

  it('UT-914 2. gaussian で fill のボリュームが無ければ色は押せず、あれば押せる。blur・mosaic が無ければ点群の強さは押せない', () => {
    expect(make([A, B]).c.fillOn()).toBe(false);
    expect(make([A, { ...B, pointCloud: 'fill' }]).c.fillOn()).toBe(true);
    expect(make([A, { ...B, pointCloud: 'fill' }]).c.cloudStrengthOn()).toBe(false);
  });

  it('UT-914 3. 色を選んでキャンセルすると書かず、書き出すとその色で submit する', () => {
    const cancel = make([A, { ...B, pointCloud: 'fill' }]);
    cancel.c.setFillColor('#000000');
    expect(tagWith(src, 'data-testid="export-cancel"')).toContain('(click)="session.closeDialog()"');
    expect(cancel.w.setValues).toHaveLength(0);
    const go = make([A, { ...B, pointCloud: 'fill' }]);
    go.c.setFillColor('#000000');
    go.c.start();
    expect(go.w.setValues).toHaveLength(0);
    expect(go.submitted.map((f) => f.fillColor)).toEqual(['#000000']);
    // submit が書き込みに使う writeExportForm(UT-W179 3)で fillColor を書く。
    expect(writeExportForm(go.w.value().export, go.submitted[0]!).panorama?.fillColor).toBe('#000000');
  });
});
