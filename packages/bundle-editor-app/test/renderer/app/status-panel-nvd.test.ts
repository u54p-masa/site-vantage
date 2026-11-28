// 状態の欄の NVD の注記とボタンの文言(詳細設計 §4.75.5。test-unit/nvd.yml の UT-2009)。テンプレートは描かず、値と原文の配線を見る。
import '@angular/compiler';
import { signal } from '@angular/core';
import { describe, expect, it } from 'vitest';
import { StatusPanel } from '../../../src/renderer/app/status-panel.ts';
import { BundleSession } from '../../../src/renderer/services/bundle-session.service.ts';
import { CloudSettings } from '../../../src/renderer/services/cloud-settings.service.ts';
import { ErrorMessageService } from '../../../src/renderer/services/error-message.service.ts';
import { ExportSession, type ExportRow } from '../../../src/renderer/services/export-session.service.ts';
import { HitCountService } from '../../../src/renderer/services/hit-count.service.ts';
import { NavigationService } from '../../../src/renderer/services/navigation.service.ts';
import type { BundleKind } from '../../../src/shared/summary.ts';
import { v0 } from '../edit/fixtures.ts';
import { source, tagWith, world } from './component-world.ts';

interface Exposed {
  nvdNote(): boolean;
  openExportedKey(): string;
  exportRow(): { state: string } | null;
}
const DONE: ExportRow = { state: 'done', output: '/o.nvd', report: '/o.report.json', elapsedMs: 1000 };

function make(row: ExportRow, exportKind: BundleKind, summaryKind: BundleKind): Exposed {
  const summary = { bundle: { kind: summaryKind }, datasets: [], panoramas: [], floors: [] };
  const exporter = { row: signal(row), exportKind: signal(exportKind), node: signal(null), serviceState: signal('ready') };
  return world(v0()).create(() => new StatusPanel(), [
    { provide: ExportSession, useValue: exporter },
    { provide: BundleSession, useValue: { summary: signal(summary), warnings: signal([]), openProgress: signal(null) } },
    { provide: NavigationService, useValue: new NavigationService() },
    { provide: CloudSettings, useValue: new CloudSettings() },
    { provide: ErrorMessageService, useValue: new ErrorMessageService(() => '') },
    { provide: HitCountService, useValue: { error: signal(null) } },
  ]) as unknown as Exposed;
}

describe('UT-2009 状態の欄の done の行は exportKind が nvd のときだけ注記とボタンの文言を替える', () => {
  const src = source('status-panel.ts');
  it('UT-2009 a〜d', () => {
    const a = make(DONE, 'nvd', 'bundle');
    expect([a.nvdNote(), a.openExportedKey()]).toEqual([true, 'export.openExportedNvd']);
    const b = make(DONE, 'bundle', 'nvd');
    expect([b.nvdNote(), b.openExportedKey()]).toEqual([false, 'export.openExported']);
    const c = make({ state: 'running', progress: null }, 'nvd', 'nvd');
    expect(c.nvdNote()).toBe(false);
    expect(c.exportRow()!.state).toBe('running');
    const d = make({ state: 'failed', error: { code: 'X', params: {} } }, 'nvd', 'nvd');
    expect(d.nvdNote()).toBe(false);
  });
  it('UT-2009 テンプレートの配線: 注記は nvdNote の下、開くボタンは done の枝だけ', () => {
    expect(src).toMatch(/@if \(nvdNote\(\)\) \{\s*<div class="detail" data-testid="export-nvd-note">\{\{ i18n\.t\('export\.nvdNote'\) \}\}/);
    expect(tagWith(src, 'data-testid="export-open"')).toContain('exporter.openExported()');
    expect(src).toMatch(/row\.state === 'done'\) \{\s*<button data-testid="export-open"[^>]*>\{\{ i18n\.t\(openExportedKey\(\)\) \}\}/);
  });
});
