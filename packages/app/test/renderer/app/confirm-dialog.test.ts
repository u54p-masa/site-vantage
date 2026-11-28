// 確認のダイアログの見た目 layout 'framed'(詳細設計 §62.10.1、機能設計 §62.3.1。単体試験仕様 test-unit/hide-volume-6.yml の UT-7484)。
// テンプレートは TestBed なしでは起こさないので原文で見て、閉じ方は部品の close() と ConfirmRequests の答えで確かめる。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Injector, runInInjectionContext, signal } from '@angular/core';
import { describe, expect, it } from 'vitest';
import { ConfirmDialog, ConfirmRequests, type ConfirmRequest } from '../../../src/renderer/app/confirm-dialog.ts';
import { I18nService } from '../../../src/renderer/services/i18n.service.ts';
import { InstanceService } from '../../../src/renderer/services/instance.service.ts';
import { MeasureService } from '../../../src/renderer/services/measure.service.ts';
import { UnsavedGuardService } from '../../../src/renderer/services/unsaved-guard.service.ts';

const SRC = readFileSync(join(process.cwd(), 'src/renderer/app/confirm-dialog.ts'), 'utf8');

interface DialogView {
  close(): void;
  confirmRequest(): void;
}

function make(): { dialog: DialogView; requests: ConfirmRequests } {
  const requests = new ConfirmRequests();
  const injector = Injector.create({
    providers: [
      { provide: ConfirmRequests, useValue: requests },
      { provide: I18nService, useValue: { t: (k: string) => k } satisfies Pick<I18nService, 't'> },
      { provide: InstanceService, useValue: { dialog: signal(null) } satisfies Pick<InstanceService, 'dialog'> },
      { provide: MeasureService, useValue: { confirm: signal(null), cancelRemove: () => undefined } satisfies Pick<MeasureService, 'confirm' | 'cancelRemove'> },
      { provide: UnsavedGuardService, useValue: { request: signal(null), answer: () => undefined } satisfies Pick<UnsavedGuardService, 'request' | 'answer'> },
    ],
  });
  const dialog = runInInjectionContext(injector, () => new ConfirmDialog()) as unknown as DialogView;
  return { dialog, requests };
}

const ask = (requests: ConfirmRequests, layout?: ConfirmRequest['layout']): { answer: () => boolean | undefined } => {
  let got: boolean | undefined;
  void requests.ask({ title: 't', body: 'b', confirmLabel: 'c', ...(layout === undefined ? {} : { layout }) }).then((ok) => {
    got = ok;
  });
  return { answer: () => got };
};

describe('UT-7484 確認の layout framed は線で区切った幅 min(36rem, 100vw − 3rem) の枠で確定を赤の文字と枠にし、背景の押下と Escape で閉じず、既定の layout は今のまま', () => {
  it('UT-7484 1. styles の .modal.framed・境の線・.btn-danger-outline', () => {
    expect(SRC).toContain("readonly layout?: 'default' | 'framed';");
    expect(SRC).toContain('.modal.framed { width: min(36rem, calc(100vw - 3rem));');
    expect(SRC).toContain('.framed-head { flex: none; padding: 14px 16px; border-bottom: 1px solid var(--border); }');
    expect(SRC).toContain('.framed-foot { flex: none; margin-top: 0; padding: 12px 16px; border-top: 1px solid var(--border); }');
    expect(SRC).toContain('.btn-danger-outline { color: var(--state-danger-text); background: var(--panel-bg); border-color: var(--state-danger); }');
  });
  it('UT-7484 2. framed の確定ボタンは btn-danger-outline、背景に押下の束縛を持たない', () => {
    const framed = /@if \(r\.layout === 'framed'\) \{([\s\S]*?)\} @else \{/.exec(SRC)![1]!;
    expect(framed).toContain('<div class="modal-backdrop"></div>');
    expect(framed).toContain('<div class="modal framed" role="dialog" aria-modal="true" data-testid="dialog">');
    expect(framed).toMatch(/<div class="framed-head"><h2 class="modal-title">\{\{ r\.title \}\}<\/h2><\/div>\s*<div class="framed-body">[\s\S]*?<div class="btn-row framed-foot">/);
    expect(framed).toContain('class="btn btn-danger-outline" data-testid="dialog-confirm" (click)="confirmRequest()"');
    expect(framed).toContain('data-testid="dialog-cancel" (click)="requests.answer(false)"');
    expect(framed).not.toContain('btn-danger"');
  });
  it('UT-7484 a. framed は背景の押下と Escape(close)では閉じず答えを返さない。キャンセルで偽・確定で真', async () => {
    const { dialog, requests } = make();
    const first = ask(requests, 'framed');
    dialog.close();
    await Promise.resolve();
    expect(requests.current()).not.toBeNull();
    expect(first.answer()).toBeUndefined();
    requests.answer(false);
    await Promise.resolve();
    expect(first.answer()).toBe(false);
    const second = ask(requests, 'framed');
    dialog.confirmRequest();
    await Promise.resolve();
    expect(second.answer()).toBe(true);
    expect(requests.current()).toBeNull();
  });
  it('UT-7484 b. layout なしは今までどおり close で閉じて偽', async () => {
    const { dialog, requests } = make();
    const r = ask(requests);
    dialog.close();
    await Promise.resolve();
    expect(requests.current()).toBeNull();
    expect(r.answer()).toBe(false);
    expect(SRC).toMatch(/\} @else \{\s*<div class="modal-backdrop" \(pointerdown\)="close\(\)"><\/div>/);
    expect(SRC).toContain("host: { '(document:keydown.escape)': 'close()' },");
  });
});
