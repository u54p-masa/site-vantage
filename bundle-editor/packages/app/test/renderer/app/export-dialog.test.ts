// renderer/app/export-dialog.ts の 5 つの設定(詳細設計 §4.42。test-unit/app-blur-settings.yml の UT-914)。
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
  strengthOn(): boolean;
  editable(): boolean;
  setMethod(method: string): void;
  setStrength(strengthDeg: number): void;
  setFillColor(color: string | null): void;
  setCloudStrength(strengthCm: number): void;
  setCloudFillColor(color: string | null): void;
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

describe('UT-914 書き出しのダイアログは 2D マスクのパノラマへの処理の 3 つと新しいボリュームの点群への処理の既定の 2 つを持ち、強さは be-strength-input、ダイアログの中の値は書き出すまでプロジェクトに書かない', () => {
  const src = source('export-dialog.ts');

  it('UT-914 1. 試験の口と押せる条件の配線', () => {
    for (const id of ['data-testid="export-method"', 'data-testid="export-fill-color"', 'data-testid="export-cloud-fill-color"', 'data-testid="export-volumes-note"']) expect(src).toContain(id);
    expect(src).not.toContain('export-color"');
    expect(tagWith(src, 'data-testid="export-fill-color"')).toContain('[disabled]="!fillOn()"');
    expect(tagWith(src, 'testId="export-strength"')).toContain('[disabled]="!strengthOn()"');
    expect(tagWith(src, 'testId="export-strength"')).toContain('(committed)="setStrength($event)"');
    expect(tagWith(src, 'testId="export-cloud-strength"')).toContain('[disabled]="!editable()"');
    expect(tagWith(src, 'testId="export-cloud-strength"')).toContain('(committed)="setCloudStrength($event)"');
    expect(tagWith(src, 'data-testid="export-cloud-fill-color"')).toContain('[disabled]="!editable()"');
    expect(tagWith(src, 'data-testid="export-method"')).toContain('[disabled]="!editable()"');
  });

  it('UT-914 2. 2D マスクの色は方式がべた塗りのときだけ押せ、強さはべた塗りでは押せない。点群の 2 つは書き出し中以外いつも押せる', () => {
    const { w, c } = make([A, B]);
    expect([c.fillOn(), c.strengthOn(), c.editable()]).toEqual([false, true, true]);
    c.setMethod('fill');
    expect([c.fillOn(), c.strengthOn(), c.editable()]).toEqual([true, false, true]);
    w.edit.readOnly.set(true);
    expect([c.fillOn(), c.strengthOn(), c.editable()]).toEqual([false, false, false]);
  });

  it('UT-914 3. 5 つの値を変えてキャンセルすると書かず、書き出すとその 5 つで submit する', () => {
    const cancel = make([A, B]);
    cancel.c.setFillColor('#000000');
    expect(tagWith(src, 'data-testid="export-cancel"')).toContain('(click)="session.closeDialog()"');
    expect(cancel.w.setValues).toHaveLength(0);
    const go = make([A, B]);
    go.c.setMethod('mosaic');
    go.c.setStrength(2.5);
    go.c.setFillColor('#000000');
    go.c.setCloudStrength(12);
    go.c.setCloudFillColor('#ABCDEF');
    go.c.start();
    expect(go.w.setValues).toHaveLength(0);
    expect(go.submitted).toEqual([{ method: 'mosaic', strengthDeg: 2.5, fillColor: '#000000', strengthCm: 12, cloudFillColor: '#abcdef' }]);
    // submit が書き込みに使う writeExportForm(UT-W179 3)で 5 つを書く。
    const written = writeExportForm(go.w.value().export, go.submitted[0]!);
    expect([written.panorama, written.pointCloud]).toEqual([{ method: 'mosaic', strengthDeg: 2.5, fillColor: '#000000' }, { strengthCm: 12, fillColor: '#abcdef' }]);
  });
});
