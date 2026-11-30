// 操作パネルの宿(埋め込み・浮いた窓)がよそのセッションを出す(詳細設計 §62.28.7・§73.21.5。単体試験仕様 test-unit/mask-7.yml の UT-9672・UT-9673)。
// 宿のテンプレートは起こさないので、出す条件・置き方は原文で見る(hide-volume-sources.test.ts と同じ流儀)。HideForeignBody の置き方も原文と placeGuestAttributes で見る(effect は試験の注入では作れない)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { signal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import { placeGuestAttributes } from '../../../src/renderer/app/hide-volume-ops-panel.ts';
import type { HideForeignSession } from '../../../src/renderer/services/hide-volume.service.ts';

const read = (p: string): string => readFileSync(join(process.cwd(), 'src', 'renderer', p), 'utf8');
const template = (src: string): string => /template: `([\s\S]*?)`,\n  styles:/.exec(src)![1]!;

describe('UT-9672 埋め込みと浮いた窓は、スペースクリアの操作パネルの後によそのセッションの中身(sv-hide-foreign-body)を置き、浮いた窓はよそのセッションでも出して題を title にする', () => {
  it('原文', () => {
    const embed = template(read('app/hide-volume-embed.ts'));
    expect(embed).toMatch(/<div class="embed-body">\s*<sv-hide-volume-ops-panel \/>\s*<sv-hide-foreign-body \/>\s*<\/div>/);
    const floating = read('app/hide-volume-floating.ts');
    expect(template(floating)).toMatch(/<div class="floating-panel-body">\s*<sv-hide-volume-ops-panel \/>\s*<sv-hide-foreign-body \/>\s*<\/div>/);
    // 浮いた窓: スペースクリアの条件はそのままで、よそのセッションでも同じ置き場・サイトの条件で出す。題はよそのセッションの title。
    expect(floating).toContain("this.hide.foreign() !== null && this.#settings.settings().panels.hideVolume.dock === 'float' && this.#site.openHandle() !== null");
    expect(template(floating)).toContain('<span class="drag-title">{{ f.title() }}</span>');
    expect(floating).toContain('this.hide.foreign()?.title() ?? this.title()');
    // × と題のダブルクリックは今のまま(hide.cancel・hide.viewSession がよそのセッションへ渡す)。
    expect(floating).toMatch(/data-testid="hide-volume-floating-close"[^>]*\(click\)="hide\.cancel\(\)"/);
    // マスクの区画は、よそのセッション(section が mask)の題を見出しへ渡す。
    const panel = read('app/mask-panel.ts');
    expect(panel).toContain("this.hide.foreign()?.section === 'mask'");
  });
});

describe('UT-9673 HideForeignBody はよそのセッションの body を、客の属性の欄と同じ placeGuestAttributes で置き場に作り、無ければ空にする', () => {
  it('置き方', () => {
    const src = read('app/hide-foreign-body.ts');
    expect(src).toContain("selector: 'sv-hide-foreign-body'");
    expect(src).toContain('const type = this.#hide.foreign()?.body ?? null;');
    expect(src).toContain('untracked(() => placeGuestAttributes(host, type));');
    expect(src).toContain(':host { display: contents; }');
    // placeGuestAttributes は前を消してから作り、null なら空にする。
    const host = { clear: vi.fn(), createComponent: vi.fn() };
    class Body {}
    const f: HideForeignSession = { key: 'maskPano', section: 'mask', title: signal('題'), body: Body, cancel: () => {}, view: () => {} };
    placeGuestAttributes(host, f.body);
    expect(host.clear).toHaveBeenCalledTimes(1);
    expect(host.createComponent).toHaveBeenCalledWith(Body);
    placeGuestAttributes(host, null);
    expect(host.clear).toHaveBeenCalledTimes(2);
    expect(host.createComponent).toHaveBeenCalledTimes(1);
  });
});
