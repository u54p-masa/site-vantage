// ViewController の重なりの整理(詳細設計 §5.56。test-unit/app-cloud-overlap-winner.yml の UT-1887・UT-1888)。足場は equirect-harness.ts。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Texture } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CloudView } from '../../../src/renderer/view/cloud-view.ts';
import type { OverlapMessage } from '../../../src/shared/protocol.ts';
import { equirectHarness, pano, summaryOf } from './equirect-harness.ts';

vi.mock('../../../src/renderer/view/edit-icons.ts', () => ({ iconTexture: () => new Texture() }));

const message = (over: Partial<OverlapMessage> = {}): OverlapMessage => ({ t: 'overlap', generation: 3, levelsDone: 1, levelsTotal: 6, percent: 12, counting: true, ...over });
const summary = summaryOf([pano('P', [1, 0, 0, 0], 0)]);

afterEach(() => vi.restoreAllMocks());

describe('UT-1887 ViewController は開いたら overlapStart を送り、通知で格子と進み具合を更新し、ON / OFF と消したデータセットを渡す', () => {
  it('UT-1887 開始と通知', async () => {
    const data = vi.spyOn(CloudView.prototype, 'setOverlapGeneration');
    const h = equirectHarness({ summary });
    try {
      await h.open();
      const ops = h.sent.map((r) => r.op);
      expect(ops.filter((o) => o === 'overlapStart')).toHaveLength(1);
      expect(ops.indexOf('overlapStart')).toBeGreaterThan(ops.lastIndexOf('cloudPrepare'));
      expect(h.sent.filter((r) => r.op === 'overlapHidden')).toEqual([]);
      await h.emit(message());
      expect(data.mock.lastCall).toEqual([3]);
      expect(h.overlap.progress()).toEqual({ percent: 12 });
      await h.emit(message({ generation: 4, levelsDone: 6, counting: false }));
      expect(data.mock.lastCall).toEqual([4]);
      expect(h.overlap.progress()).toBeNull();
    } finally {
      h.dispose();
    }
  });
  it('UT-1887 ON / OFF', async () => {
    const enabled = vi.spyOn(CloudView.prototype, 'setOverlapEnabled');
    const h = equirectHarness({ summary });
    try {
      await h.open();
      expect(enabled.mock.lastCall).toEqual([true]);
      h.overlap.setEnabled(false);
      h.controller.refreshOverlap();
      expect(enabled.mock.lastCall).toEqual([false]);
    } finally {
      h.dispose();
    }
  });
  it('UT-1887 消したデータセットを送る。始める前は送らない', async () => {
    const h = equirectHarness({ summary });
    try {
      h.hiddenClouds.set(new Set([1]));
      h.controller.refreshCloudVisibility();
      expect(h.sent.filter((r) => r.op === 'overlapHidden')).toEqual([]);
      await h.open();
      const hidden = () => h.sent.filter((r) => r.op === 'overlapHidden').map((r) => (r.args as unknown as { datasets: number[] }).datasets);
      h.controller.refreshCloudVisibility();
      await h.settle();
      expect(hidden().at(-1)).toEqual([1]);
      h.hiddenClouds.set(new Set());
      h.controller.refreshCloudVisibility();
      await h.settle();
      expect(hidden().at(-1)).toEqual([]);
    } finally {
      h.dispose();
    }
  });
  it('UT-1887 閉じたら通知を受けず、進み具合を消す', async () => {
    const data = vi.spyOn(CloudView.prototype, 'setOverlapGeneration');
    const h = equirectHarness({ summary });
    try {
      await h.open();
      await h.emit(message());
      data.mockClear();
      h.controller.setSummary(null);
      expect(h.overlap.progress()).toBeNull();
      await h.emit(message());
      expect(data).not.toHaveBeenCalled();
      expect(h.overlap.progress()).toBeNull();
    } finally {
      h.dispose();
    }
  });
});

describe('UT-1888 ビューの欄のチェックボックスと進み具合と文言', () => {
  it('UT-1888 原文と辞書', () => {
    const viewport = readFileSync(join(process.cwd(), 'packages/bundle-editor-app/src/renderer/app/viewport.ts'), 'utf8');
    expect(viewport).toContain(`<input type="checkbox" data-testid="cloud-overlap-winner" [checked]="overlap.enabled()" (change)="setOverlap($event)" />{{ i18n.t('cloud.overlapWinner') }}`);
    expect(viewport).toContain(`data-testid="cloud-overlap-progress">{{ i18n.t('cloud.overlapProgress', { percent: p.percent }) }}`);
    const dict = JSON.parse(readFileSync(join(process.cwd(), 'packages/bundle-editor-app/src/renderer/i18n/ja.json'), 'utf8')) as Record<string, Record<string, string>>;
    expect(dict['cloud']!['overlapWinner']).toBe('重なりの整理');
    expect(dict['cloud']!['overlapProgress']).toBe('{percent}%');
    expect(dict['project']!['overlapSaveFailed']).toContain('{reason}');
    expect(dict['appWarning']!['OVERLAP_TOO_MANY_DATASETS']).toContain('{limit}');
  });
});

describe('UT-1938 renderVolumeThumb は点群表示で読み込みが落ち着くまで null で、ビューのカメラを動かさない', () => {
  it('UT-1938 パノラマ表示・未準備は null、点群プレビューの間も null', async () => {
    const h = equirectHarness({ summary });
    try {
      await h.open();
      const volume = { id: 'V', name: 'V', orientation: 'horizontal', shape: { type: 'rect', center: [0, 0], width: 1, depth: 1, rotationDeg: 0 }, zBottom: 0, zTop: 1, pointCloud: { method: 'cut' }, panorama: { method: 'none' } };
      const ctl = h.controller as unknown as { renderVolumeThumb(v: unknown, size: number): Uint8ClampedArray | null };
      expect(ctl.renderVolumeThumb(volume, 8)).toBeNull();
    } finally {
      h.dispose();
    }
  });
});

describe('UT-2052 数えの途中は点群表示に「重なりの整理中」の札を出す', () => {
  it('UT-2052 ON で点群表示のときだけ、割合を添えて出す', () => {
    const viewport = readFileSync(join(process.cwd(), 'packages/bundle-editor-app/src/renderer/app/viewport.ts'), 'utf8');
    expect(viewport).toMatch(/@if \(overlap\.enabled\(\) && nav\.mode\(\) === 'cloud' && overlap\.progress\(\); as p\) \{/);
    expect(viewport).toContain(`data-testid="cloud-overlap-busy"`);
    const ja = JSON.parse(readFileSync(join(process.cwd(), 'packages/bundle-editor-app/src/renderer/i18n/ja.json'), 'utf8')) as { cloud: Record<string, string> };
    expect(ja.cloud['overlapBusy']).toBe('重なりの整理中 ({percent}%)');
  });
});

describe('UT-2059 ViewController は重なりの整理の ON / OFF が変わると選び直す', () => {
  it('UT-2059 refreshOverlap は印の切り替えのあとで CloudView.update を呼ぶ', async () => {
    const update = vi.spyOn(CloudView.prototype, 'update');
    const enabled = vi.spyOn(CloudView.prototype, 'setOverlapEnabled');
    const h = equirectHarness({ summary });
    try {
      await h.open();
      update.mockClear();
      h.overlap.setEnabled(false);
      h.controller.refreshOverlap();
      expect(update).toHaveBeenCalledTimes(1);
      expect(enabled.mock.invocationCallOrder.at(-1)!).toBeLessThan(update.mock.invocationCallOrder[0]!);
    } finally {
      h.dispose();
      update.mockRestore();
      enabled.mockRestore();
    }
  });
});
