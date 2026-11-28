// renderer/app/cloud-process-settings.ts と edit-toolbar.ts・viewport.ts・app-shell.ts の点群のプレビューの置き方と配線
// (詳細設計 §4.54・§5.43。test-unit/app-cloud-process-preview.yml の UT-1076・UT-1077)。部品は component-world.ts の実物の EditStore で作る。
import '@angular/compiler';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { CloudProcessValues, Volume } from '@bundle-editor/core/geometry';
import { CLOUD_PROCESS_METHODS, CloudProcessSettings } from '../../../src/renderer/app/cloud-process-settings.ts';
import { v0 } from '../edit/fixtures.ts';
import { source, tagWith, world } from './component-world.ts';

interface Exposed {
  target(): { volume: Volume; process: CloudProcessValues } | null;
  ro(): boolean;
  write(volume: Volume, patch: Record<string, unknown>): void;
  pick(volume: Volume, color: string | null): void;
  fillText(fillColor: string): string;
}

const make = () => {
  const w = world(v0());
  const c = w.create(() => new CloudProcessSettings()) as unknown as Exposed;
  return { w, c };
};

describe('UT-1076 道具の行の点群への処理は選択中のボリュームの pointCloud を指し、方式・強さ・色の変更をそのボリュームの属性の変更として履歴に入れる', () => {
  const src = source('cloud-process-settings.ts');

  it('UT-1076 1. 選択中のボリュームが無い・2D マスクのときは何も出さず、ボリュームのときは既定値で埋めた値を指す', () => {
    const { w, c } = make();
    expect(c.target()).toBeNull();
    w.edit.select('M');
    expect(c.target()).toBeNull();
    w.edit.select('A');
    expect(c.target()?.volume.id).toBe('A');
    expect(c.target()?.process).toEqual({ method: 'cut', strengthCm: 5, fillColor: '#808080' });
    expect(CLOUD_PROCESS_METHODS).toEqual(['cut', 'blur', 'mosaic', 'fill']);
    expect(src.indexOf('@if (target(); as t) {')).toBeGreaterThan(0);
  });

  it('UT-1076 2. 方式・強さ・色はそれぞれ 1 操作として履歴に入り、取り消しで戻る', () => {
    const { w, c } = make();
    w.edit.select('A');
    const a = (): Volume => w.value().volumes.find((v) => v.id === 'A')!;
    c.write(a(), { method: 'blur' });
    c.write(a(), { strengthCm: 12 });
    c.write(a(), { method: 'fill' });
    c.pick(a(), '#00ff00');
    expect(a().pointCloud).toMatchObject({ method: 'fill', strengthCm: 12, fillColor: '#00ff00' });
    c.pick(a(), null);
    expect(a().pointCloud.fillColor).toBe('#808080');
    // ほかのボリュームと書き出し設定は変わらない。
    expect(w.value().volumes.find((v) => v.id === 'B')!.pointCloud).toEqual(v0().volumes[1]!.pointCloud);
    expect(w.value().export).toEqual(v0().export);
    for (let i = 0; i < 5; i++) w.edit.undo();
    expect(a().pointCloud).toEqual(v0().volumes[0]!.pointCloud);
    expect(w.edit.canUndo()).toBe(false);
    expect(['#808080', '#1f2a44', 'average'].map((f) => c.fillText(f))).toEqual(['#808080', '#1f2a44', '平均色']);
  });

  it('UT-1076 3. 書き出し中は書かず、方式・強さ・色の要素がどれも disabled', () => {
    const { w, c } = make();
    w.edit.select('A');
    w.edit.readOnly.set(true);
    expect(c.ro()).toBe(true);
    c.write(w.value().volumes[0]!, { method: 'mosaic' });
    expect(w.value().volumes[0]!.pointCloud.method).toBe('cut');
    for (const attr of ["[attr.data-testid]=\"'cloud-process-' + m\"", 'testId="cloud-process-strength"', 'data-testid="cloud-process-fill-color"']) {
      expect(tagWith(src, attr)).toContain('[disabled]="ro()"');
    }
  });

  it('UT-1076 4. 方式ごとに出し分け、強さは cm の be-strength-input(1 刻み)、色の枠は上に開く', () => {
    const blurAt = src.indexOf("@if (t.process.method === 'blur' || t.process.method === 'mosaic') {");
    const fillAt = src.indexOf("} @else if (t.process.method === 'fill') {");
    expect([blurAt > 0, fillAt > blurAt]).toEqual([true, true]);
    expect(src.slice(blurAt, fillAt)).toContain('testId="cloud-process-strength"');
    expect(src.slice(blurAt, fillAt)).not.toContain('cloud-process-fill-color');
    const strength = tagWith(src, 'testId="cloud-process-strength"');
    for (const s of ['unit="cm"', '[step]="1"', '[parse]="parseCm"', '[value]="t.process.strengthCm"', '(committed)="write(t.volume, { strengthCm: $event })"', '[slider]="wide()"']) expect(strength).toContain(s);
    expect(tagWith(src, 'testId="cloud-process-fill"')).toContain('direction="up"');
    expect(tagWith(src, "[attr.data-testid]=\"'cloud-process-' + m\"")).toContain('(click)="write(t.volume, { method: m })"');
    expect(tagWith(src, "[attr.data-testid]=\"'cloud-process-' + m\"")).toContain('[attr.aria-pressed]="t.process.method === m"');
  });
});

describe('UT-1077 点群表示の道具の行に点群のプレビューの切り替えと処理を置き、ビューは作成中の札と誤りを出して強調を止め、AppShell は値・bundle・ヘルパーの状態をつなぐ', () => {
  it('UT-1077 1. 道具の行(点群表示の枝だけ)', () => {
    const toolbar = source('edit-toolbar.ts');
    const start = toolbar.indexOf("@if (nav.mode() === 'cloud') {");
    const cloud = toolbar.slice(start, toolbar.indexOf('} @else {', start));
    const pano = toolbar.slice(toolbar.indexOf('} @else {', start), toolbar.indexOf('styles:'));
    const toggle = tagWith(toolbar, 'data-testid="toggle-cloud-preview"');
    expect(toggle).toContain('[class.active]="cloudPreview.enabled()"');
    expect(toggle).toContain('(click)="cloudPreview.setEnabled(!cloudPreview.enabled())"');
    expect(toggle).toContain('[disabled]="previewDisabled()"');
    expect(cloud).toContain("{{ i18n.t('edit.cloudPreview') }}");
    expect(cloud).toContain('data-testid="cloud-preview-busy-spin"');
    expect(cloud.match(/<be-cloud-process-settings \/>/g)).toHaveLength(1);
    expect(pano).not.toContain('cloud-preview');
    expect(pano).not.toContain('be-cloud-process-settings');
  });

  it('UT-1077 2. ビューの札・誤り・強調の止め方と、AppShell の配線', () => {
    const viewport = source('viewport.ts').replace(/\s+/g, ' ');
    expect(viewport).toContain("@if (cloudPreview.busy() && nav.mode() === 'cloud') {");
    expect(viewport).toContain(`data-testid="cloud-preview-busy"><span class="spin" aria-hidden="true"></span>{{ i18n.t('edit.cloudPreviewBusy', { seconds: cloudBusyClock.seconds() }) }}`);
    expect(viewport).toContain("if (cloudPreviewError !== null && this.nav.mode() === 'cloud') return this.i18n.t('edit.cloudPreviewFailed'");
    expect(viewport).toContain("const on = this.#edit.highlight() && this.nav.mode() === 'cloud' && !this.cloudPreview.enabled();");
    expect(viewport).toContain('this.#cloudSink.sink = this.#controller.cloudPreviewSink();');
    expect(viewport).toContain('cloudPreview: this.cloudPreview,');
    const shell = source('app-shell.ts').replace(/\s+/g, ' ');
    expect(shell).toContain('this.#preview.refresh(); this.#cloudPreview.refresh();');
    expect(shell).toContain('this.#session.summary(); untracked(() => this.#cloudPreview.reset());');
    expect(shell).toContain('this.#preview.setServiceState(state); this.#cloudPreview.setServiceState(state);');
    const controller = readFileSync(join(process.cwd(), 'packages/bundle-editor-app/src/renderer/view/view-controller.ts'), 'utf8');
    // ドラッグの始まり・終わり・捨てるときに、ぼかしのプレビューと同じ所で点群のプレビューにも知らせる。
    expect(controller.match(/deps\.cloudPreview\.setDragging\(true\)/g)).toHaveLength(1);
    expect(controller.match(/deps\.cloudPreview\.setDragging\(false\)/g)).toHaveLength(2);
    expect(controller.match(/deps\.preview\.setDragging\(/g)).toHaveLength(3);
  });

  it('UT-1077 3. 辞書の文言', () => {
    const dict = JSON.parse(readFileSync(join(process.cwd(), 'packages/bundle-editor-app/src/renderer/i18n/ja.json'), 'utf8')) as { edit: Record<string, string> };
    expect([dict.edit['cloudPreview'], dict.edit['cloudPreviewBusy'], dict.edit['cloudPreviewFailed'], dict.edit['cloudProcessHint']]).toEqual([
      '点群のプレビュー',
      '点群のプレビューを作成中… {seconds} 秒',
      '点群のプレビューを作れません({message})',
      '選択中の点群マスクの点群への処理(属性の欄と同じ値。取り消しで戻せます)',
    ]);
  });
});
