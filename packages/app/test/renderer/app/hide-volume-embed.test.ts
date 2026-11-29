// 区画に埋め込む操作パネルの枠(詳細設計 §62.21.3・§73.5.2。単体試験仕様 test-unit/mask.yml の UT-9439〜UT-9441)。
// スペースクリアの区画とマスクの区画が共有する sv-hide-volume-embed。TestBed を使わず、部品を偽の注入で作り、入力は試験の値を返す関数に置き換える。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Injector, runInInjectionContext, signal } from '@angular/core';
import { describe, expect, it } from 'vitest';
import { HIDE_EMBED_HEIGHT_MAX, HideVolumeEmbed } from '../../../src/renderer/app/hide-volume-embed.ts';
import { HideVolumeService } from '../../../src/renderer/services/hide-volume.service.ts';
import { I18nService } from '../../../src/renderer/services/i18n.service.ts';
import { SettingsService, mergeSettings } from '../../../src/renderer/services/settings.service.ts';
import { DEFAULT_SETTINGS, type AppSettings, type SettingsPatch } from '../../../src/shared/bridge-api.ts';

const read = (p: string): string => readFileSync(join(process.cwd(), 'src', 'renderer', p), 'utf8');
const template = (src: string): string => /template: `([\s\S]*?)`,\n  styles:/.exec(src)![1]!;

interface EmbedView {
  embedHeight(): number | null;
  startSplit(e: PointerEvent): void;
  undock(): void;
}

function make(embedHeight: number, bodyHeight: number) {
  const patches: SettingsPatch[] = [];
  const settings = signal<AppSettings>(mergeSettings(DEFAULT_SETTINGS, { panels: { hideVolume: { dock: 'embed', embedHeight } } }));
  const injector = Injector.create({
    providers: [
      { provide: SettingsService, useValue: { settings, patch: async (p: SettingsPatch) => (patches.push(p), true) } },
      { provide: HideVolumeService, useValue: {} },
      { provide: I18nService, useValue: { t: (k: string) => k } satisfies Pick<I18nService, 't'> },
    ],
  });
  const view = runInInjectionContext(injector, () => new HideVolumeEmbed());
  // 入力は置く側の値の代わりに試験の値を返す関数にする(computed は読むときに this の値を引く)。
  Object.defineProperty(view, 'bodyHeight', { value: () => bodyHeight });
  Object.defineProperty(view, 'heading', { value: () => '題' });
  return { view: view as unknown as EmbedView, patches };
}

/** 分割ハンドルの代わり(捕捉の口と、イベントの受け)。 */
function handle(): EventTarget & { setPointerCapture(id: number): void } {
  return Object.assign(new EventTarget(), { setPointerCapture: () => {} });
}
const pointer = (type: string, clientY: number): Event => Object.assign(new Event(type), { clientY });

describe('UT-9439 分割ハンドルのドラッグは移動の間は保存せず、離したときに挟んだ高さを panels.hideVolume.embedHeight へ 1 回だけ書く', () => {
  it('移動・離す・捕捉を失う', () => {
    const { view, patches } = make(300, 600);
    expect(view.embedHeight()).toBe(300);
    const h = handle();
    view.startSplit({ button: 0, pointerId: 1, clientY: 500, currentTarget: h, preventDefault: () => {} } as unknown as PointerEvent);
    // 上へ 100 動かすと 100 高くなる(暫定値だけ)。
    h.dispatchEvent(pointer('pointermove', 400));
    expect(view.embedHeight()).toBe(400);
    // 上へ大きく動かすと、本体 − 最小 − ハンドル(600 − 100 − 6 = 494)に挟む。
    h.dispatchEvent(pointer('pointermove', -2000));
    expect(view.embedHeight()).toBe(494);
    expect(patches).toEqual([]);
    h.dispatchEvent(pointer('pointerup', -2000));
    h.dispatchEvent(pointer('lostpointercapture', -2000));
    expect(patches).toEqual([{ panels: { hideVolume: { embedHeight: 494 } } }]);
    // 離した後は暫定値を捨てて設定の値に戻る。
    expect(view.embedHeight()).toBe(300);
    // 左ボタンでなければ始めない。
    view.startSplit({ button: 2, pointerId: 1, clientY: 0, currentTarget: h, preventDefault: () => {} } as unknown as PointerEvent);
    h.dispatchEvent(pointer('pointerup', 0));
    expect(patches).toHaveLength(1);
    expect(HIDE_EMBED_HEIGHT_MAX).toBe(20000);
  });

  it('本体がハンドルより低ければ枠を出さない(embedHeight が null)', () => {
    expect(make(300, 6).view.embedHeight()).toBeNull();
  });
});

describe('UT-9440 「フローティング表示にする」は panels.hideVolume.dock を float にする', () => {
  it('undock', () => {
    const { view, patches } = make(300, 600);
    view.undock();
    expect(patches).toEqual([{ panels: { hideVolume: { dock: 'float' } } }]);
    expect(template(read('app/hide-volume-embed.ts'))).toContain('data-testid="hide-volume-panel-float"');
  });
});

describe('UT-9441 見出しの題は入力 heading を出し、スペースクリアとマスクの区画はどちらもこの部品を置き、枠の要素は display: contents', () => {
  it('原文', () => {
    const src = read('app/hide-volume-embed.ts');
    const tpl = template(src);
    expect(tpl).toContain('<span class="embed-title" data-testid="hide-volume-ops-title" (dblclick)="hide.viewSession()">{{ heading() }}</span>');
    expect(tpl).toMatch(/<div class="embed-body">\s*<sv-hide-volume-ops-panel \/>/);
    expect(src).toContain(':host { display: contents; }');
    for (const p of ['app/hide-volume-panel.ts', 'app/mask-panel.ts']) {
      const s = read(p);
      expect(s, p).toContain('<sv-hide-volume-embed [heading]="embedTitle()" [bodyHeight]="bodyHeight()" />');
      // 分割ハンドルのドラッグ・置き場の書き込み・枠の CSS は区画に持たない。
      expect(s, p).not.toMatch(/startSplit|undock\(\)|\.embed-splitter|<sv-hide-volume-ops-panel/);
    }
  });
});
