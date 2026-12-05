// 重なりの整理の吹き出しの行・配線の原文と辞書(詳細設計 §74.5.2・§74.5.3)。単体試験仕様 test-unit/overlap-2.yml の UT-9790・UT-9791・UT-9982。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(process.cwd(), 'src/renderer');
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');
const template = (src: string): string => src.slice(src.indexOf('template:'), src.indexOf('styles:'));
const dict = (lang: string): Record<string, unknown> => JSON.parse(read(`i18n/${lang}.json`)) as Record<string, unknown>;

describe('UT-9790 表示設定の吹き出しの「重なりの整理」の行: エッジの強調と同じ class、進み具合はチェックの横、主の画面とペインの帯の両方に同じ行を渡す', () => {
  it('a. display-panel: 行の status があるときだけ cloud-overlap-status を出し、文は辞書の cloudOverlapCounting・TooMany・Stopped', () => {
    const src = read('app/display-panel.ts');
    const tpl = template(src);
    expect(tpl).toMatch(/<input type="checkbox" data-testid="cloud-overlap" \[checked\]="o\.on" \(change\)="onOverlap\(\$event\)" \/>\s*<span>\{\{ i18n\.t\('settings\.cloudOverlap'\) \}\}<\/span>\s*<\/label>\s*@if \(o\.status; as st\) \{\s*<span data-testid="cloud-overlap-status">\{\{ overlapStatus\(st\) \}\}<\/span>/);
    // 見た目はエッジの強調のチェックと同じ class(新しい色・大きさを足さない)。
    expect(tpl.match(/<label class="field check"/g)?.length).toBe(2);
    expect(tpl.match(/<div class="field check"/g)?.length).toBe(1);
    expect(src).toContain("readonly overlap = input<OverlapRow | null>(null);");
    expect(src).toContain("readonly overlapChange = output<boolean>();");
    expect(src).toContain("this.i18n.t('settings.cloudOverlapCounting', { percent: st.percent })");
    expect(src).toContain("st.kind === 'tooMany' ? 'settings.cloudOverlapTooMany' : 'settings.cloudOverlapStopped'");
  });
  it('b. display-popover は行を中身へ渡し、変更を返す', () => {
    const pop = read('app/display-popover.ts');
    expect(pop).toContain('[overlap]="overlap()" (overlapChange)="overlapChange.emit($event)"');
    expect(pop).toContain('readonly overlap = input<OverlapRow | null>(null);');
  });
  it('c. 主の画面(viewport)とペインの帯(view-toolbar)は CloudOverlapService の行と setEnabled を渡し、帯の状態・操作に項目を足さない', () => {
    const vp = template(read('app/viewport.ts'));
    expect(vp).toContain('[overlap]="overlap.row()" (overlapChange)="overlap.setEnabled($event)"');
    const tbSrc = read('app/view-toolbar.ts');
    const tbTpl = template(tbSrc);
    expect(tbTpl).toMatch(/<sv-display-popover [^>]*\[overlap\]="overlap\.row\(\)"[^>]*\(overlapChange\)="overlap\.setEnabled\(\$event\)"/);
    expect(tbSrc).toContain('protected readonly overlap = inject(CloudOverlapService);');
    const state = tbSrc.slice(tbSrc.indexOf('export interface ViewToolbarState'), tbSrc.indexOf('export function paneCropToggled'));
    const actions = tbSrc.slice(tbSrc.indexOf('export type ViewToolbarAction'), tbSrc.indexOf('@Component'));
    expect(state).not.toMatch(/overlap/i);
    expect(actions).not.toMatch(/overlap/i);
  });
  it('d. 辞書は ja・en の両方に settings.cloudOverlap・Title・Counting({percent})・TooMany・Stopped を持つ', () => {
    for (const lang of ['ja', 'en']) {
      const s = dict(lang)['settings'] as Record<string, unknown>;
      for (const k of ['cloudOverlap', 'cloudOverlapTitle', 'cloudOverlapCounting', 'cloudOverlapTooMany', 'cloudOverlapStopped']) expect(typeof s[k], `${lang} ${k}`).toBe('string');
      expect(s['cloudOverlapCounting']).toContain('{percent}');
    }
    const ja = dict('ja')['settings'] as Record<string, unknown>;
    expect(ja['cloudOverlap']).toBe('重なりの整理');
    expect(ja['cloudOverlapCounting']).toBe('数え中 {percent} %');
    expect((dict('en')['settings'] as Record<string, unknown>)['cloudOverlap']).toBe('Overlap cleanup');
  });
});

describe('UT-9791 配線: app.config は CloudOverlapService を作って知らせと sync をつなぎ先に作る。viewport は判定と入切を点群へ渡し、試験の口 overlap を置く', () => {
  it('a. app.config.ts', () => {
    const cfg = read('app.config.ts');
    expect(cfg).toContain("site: { handle: () => site.openHandle(), overlap: () => site.capabilities().overlap, datasets: () => site.datasets() }, settings: inject(SettingsService)");
    expect(cfg).toContain('bridge.onOverlap((event) => overlap.event(event));');
    expect(cfg).toContain('effect(() => overlap.sync());');
    expect(cfg).toMatch(/inject\(MaskPreviewService\);\n\s+inject\(CloudOverlapService\);/);
  });
  it('b. viewport.ts: handle・controller・判定の替わりで OverlapJudgeLink を通して渡し、入切は setOverlapOn。口は overlapStats と合わせる', () => {
    const vp = read('app/viewport.ts');
    expect(vp).toMatch(/const c = this\.controller\(\);\n\s+const handle = this\.site\.openHandle\(\);\n\s+const judge = this\.overlap\.judge\(\);\n\s+untracked\(\(\) => \{\n\s+this\.#overlapLink\.apply\(c\?\.view \?\? null, handle, judge\);/);
    expect(vp).toMatch(/const on = this\.overlap\.enabled\(\);\n\s+untracked\(\(\) => \{\n\s+c\?\.view\.setOverlapOn\(on\);/);
    expect(vp).toContain('readonly #overlapLink = new OverlapJudgeLink();');
    expect(vp).toContain('overlap: () => this.#probeOverlap(),');
    expect(vp).toContain('return { ...this.overlap.probe(), ...c.view.overlapStats };');
  });
});

describe('UT-9982 進み具合の文はチェックの <label> の外(文を押しても入切が替わらない)。英語の数え中は % の前に空白を置かない(§74.5.2)', () => {
  it('a. display-panel: チェックと名前だけを <label> に入れ、status は同じ行の <label> の後', () => {
    const tpl = template(read('app/display-panel.ts'));
    const row = tpl.slice(tpl.indexOf('@if (overlap(); as o)'), tpl.indexOf('cloud-edl'));
    expect(row).toMatch(/<div class="field check" \[title\]="i18n\.t\('settings\.cloudOverlapTitle'\)">\s*<label class="check-label">\s*<input type="checkbox" data-testid="cloud-overlap"[^>]*\/>\s*<span>\{\{ i18n\.t\('settings\.cloudOverlap'\) \}\}<\/span>\s*<\/label>\s*@if \(o\.status; as st\) \{\s*<span data-testid="cloud-overlap-status">/);
    const label = row.slice(row.indexOf('<label'), row.indexOf('</label>'));
    expect(label).not.toContain('cloud-overlap-status');
  });
  it('b. 英語の cloudOverlapCounting は「Counting {percent}%」(英語のほかの進み具合の文と同じ)', () => {
    expect((dict('en')['settings'] as Record<string, unknown>)['cloudOverlapCounting']).toBe('Counting {percent}%');
  });
});
