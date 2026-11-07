// cad-convert-dialog.ts・model3d-settings.ts・right-panel.ts の原文と辞書の照合(詳細設計 §67.8.3・§67.13)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CAD_CONVERT_METHODS, CAD_INSTALL_STAGES, CAD_REASONS } from '../../../../src/shared/cad-api.ts';

const read = (p: string): string => readFileSync(join(process.cwd(), 'src', 'renderer', p), 'utf8');
const dict = (lang: string): Record<string, unknown> => JSON.parse(read(`i18n/${lang}.json`)) as Record<string, unknown>;
const has = (d: Record<string, unknown>, key: string): boolean => key.split('.').reduce<unknown>((o, k) => (o !== null && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), d) !== undefined;
/** テンプレートの中の @if / @else の枝の範囲(見出しの位置から次の } @else までの文字列)。 */
const branch = (src: string, head: string): string => {
  const at = src.indexOf(head);
  expect(at, head).toBeGreaterThanOrEqual(0);
  const next = src.indexOf('} @else', at + head.length);
  return src.slice(at, next < 0 ? undefined : next);
};

describe('UT-7162 ダイアログのテンプレートの data-testid と出し分けの条件', () => {
  it('testid・枝・無い操作', () => {
    const src = read('app/model3d/cad-convert-dialog.ts');
    for (const id of ['cad-convert-dialog', 'cad-convert-status', 'cad-convert-install', 'cad-convert-update', 'cad-convert-remove', 'cad-convert-remove-confirm', 'cad-convert-progress', 'cad-convert-cancel', 'cad-convert-checks', 'cad-convert-failure', 'cad-convert-last', 'cad-convert-close']) {
      expect(src, id).toContain(`data-testid="${id}"`);
    }
    // ジョブの枝に中止、壊れの枝に入れ直し(install)と取り除き、導入済みの枝に更新と取り除き、未導入の枝に導入だけ。
    const busy = branch(src, '@if (busy()) {\n            @if (cad.status()?.job?.op');
    expect(busy).toContain('cad-convert-cancel');
    expect(busy).not.toMatch(/cad-convert-(install|update|remove)"/);
    const broken = branch(src, '} @else if (recordBroken()) {');
    expect(broken).toContain('data-testid="cad-convert-install"');
    expect(broken).toContain('data-testid="cad-convert-remove"');
    expect(broken).toContain("run('install')");
    expect(broken).not.toContain('cad-convert-update');
    const inst = branch(src, '} @else if (installed()) {');
    expect(inst).toContain('data-testid="cad-convert-update"');
    expect(inst).toContain('data-testid="cad-convert-remove"');
    expect(inst).toContain('[class.btn-primary]="updatePrimary()"');
    expect(inst).not.toContain('cad-convert-install');
    expect(src).toMatch(/updatePrimary = computed\(\(\) => \{[\s\S]*?s\.updateOffered/);
    const fresh = src.slice(src.indexOf('} @else {\n            <button type="button" class="btn btn-primary" data-testid="cad-convert-install"'));
    expect(fresh).toContain('cad-convert-install');
    // progress は busy の枝の中。
    expect(src.indexOf('cad-convert-progress')).toBeGreaterThan(src.indexOf('@if (busy()) {'));
    // 配布物のファイルの選択と前の版へ戻す操作が無い。
    expect(src).not.toMatch(/rollback|selectPackage|type="file"|showOpenDialog/);
    // 中止(理由 cancelled)は失敗として出さない(FT-4716)。
    expect(src).toMatch(/failureText = computed\(\(\) => \{[\s\S]*?if \(e\?\.reason === 'cancelled' \|\| f === 'cancelled'\) return null;/);
    // Escape と枠の外の押下で閉じる(inference-dialog.ts と同じ型)。
    expect(src).toContain("'(document:keydown.escape)': 'close()'");
    expect(src).toContain('class="modal-backdrop" (pointerdown)="close()"');
  });
});

describe('UT-7163 3D モデルの設定の末尾の項・右パネルの置き場と、辞書 cadConvert の ja・en', () => {
  it('置き場とキー', () => {
    const settings = read('app/model3d/model3d-settings.ts');
    const tpl = settings.slice(settings.indexOf('template: `'), settings.indexOf('styles:'));
    const lines = tpl.split('\n').filter((l) => /data-testid="model3d-settings-/.test(l));
    expect(lines.at(-1)).toContain('data-testid="model3d-settings-cad"');
    const panel = read('app/right-panel.ts');
    expect(panel).toMatch(/<sv-inference-dialog \/>\s*\n\s*<sv-cad-convert-dialog \/>/);
    // サイトを開いていないときも設定の小さな窓(末尾の CAD 変換の部品の項)へ届く(機能設計 §67.5、FT-4712)。
    const noSite = panel.slice(panel.indexOf('@if (site.selectedSite() === null) {'), panel.indexOf('data-testid="model3d-no-site"'));
    expect(noSite).toContain('data-testid="model3d-settings-open"');
    expect(noSite).toContain('<sv-model3d-settings (closed)="noSiteSettings.set(false)" />');
    const sources = [read('app/model3d/cad-convert-dialog.ts'), read('app/model3d/cad-convert-badge.ts'), read('app/model3d/place-dialog.ts'), settings].join('\n');
    const keys = new Set<string>([...sources.matchAll(/'(cadConvert\.[A-Za-z.]+?)'/g)].map((m) => m[1]!).filter((k) => !k.endsWith('.')));
    for (const r of CAD_REASONS) keys.add(`cadConvert.reason.${r}`);
    for (const s of CAD_INSTALL_STAGES) keys.add(`cadConvert.stage.${s}`);
    for (const m of CAD_CONVERT_METHODS) keys.add(`cadConvert.method.${m}`);
    for (const i of ['os', 'disk', 'uv']) keys.add(`cadConvert.check.${i}`);
    for (const e of ['native', 'wasm']) keys.add(`cadConvert.engine.${e}`);
    expect(keys.size).toBeGreaterThan(40);
    for (const lang of ['ja', 'en']) {
      const d = dict(lang);
      for (const k of keys) expect(has(d, k), `${lang} ${k}`).toBe(true);
      expect(has(d, 'errors.cad'), lang).toBe(true);
    }
  });
});
