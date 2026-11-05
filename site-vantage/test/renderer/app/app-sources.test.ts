// 部品のテンプレートと辞書・CSP の原文照合(詳細設計 §1.4・機能設計 §2.11)。
import { MESH_BUILD_STAGES, MESH_MARK_KINDS, MESH_REASONS, MESH_STAGES } from '../../../src/shared/mesh-api.ts';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ERROR_KINDS } from '../../../src/shared/result.ts';
import { AUTH_REASONS } from '../../../src/shared/bridge-api.ts';
import { CACHE_KINDS } from '../../../src/shared/cache-api.ts';
import { AI_INSTALL_OPS, AI_REASONS } from '../../../src/shared/ai-api.ts';

const ROOT = join(process.cwd(), 'src/renderer');
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');
const dict = (lang: string): Record<string, unknown> => JSON.parse(read(`i18n/${lang}.json`)) as Record<string, unknown>;

function flat(o: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' && v !== null ? flat(v as Record<string, unknown>, `${prefix}${k}.`) : [`${prefix}${k}`]));
}

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? sources(p) : p.endsWith('.ts') ? [p] : [];
  });
}

describe('辞書', () => {
  const ja = flat(dict('ja'));
  const en = flat(dict('en'));

  it('ja と en のキーが一致する', () => {
    expect([...ja].sort()).toEqual([...en].sort());
  });

  it('コードが固定のキーで引く文言がすべて辞書にある', () => {
    const missing: string[] = [];
    for (const file of sources(ROOT)) {
      for (const m of readFileSync(file, 'utf8').matchAll(/i18n\.t\('([a-zA-Z.]+)'/g)) if (!ja.includes(m[1]!) && !m[1]!.endsWith('.')) missing.push(m[1]!);
    }
    expect(missing).toEqual([]);
  });

  it('動的に引くキーがすべてある', () => {
    for (const k of ERROR_KINDS) expect(ja).toContain(`errors.${k}`);
    for (const r of AUTH_REASONS) expect(ja).toContain(`login.reason.${r}`);
    for (const r of ['oldVersion', 'notPotree2', 'noReferenceSystem', 'encoding', 'noPosition', 'noRgb', 'metadata']) expect(ja).toContain(`datasets.reason.${r}`);
    for (const k of ['settingsReset', 'gpuBudgetLowered', 'cropSaveFailed']) expect(ja).toContain(`notice.${k}`);
    for (const kind of CACHE_KINDS) {
      expect(ja).toContain(`cache.kind.${kind}`);
      for (const k of ['cacheDiskFull', 'cacheDiskError', 'cacheIndexReset']) expect(ja).toContain(`notice.${k}.${kind}`);
    }
    for (const s of ['queued', 'estimating', 'checking']) expect(ja).toContain(`cache.state.${s}`);
    for (const a of ['cancel', 'unpin', 'resume', 'check', 'refetch']) expect(ja).toContain(`cache.action.${a}`);
    for (const kind of CACHE_KINDS) expect(ja).toContain(`cache.side.${kind}`);
    for (const r of ['notLoggedIn', 'unreachable']) expect(ja).toContain(`offline.reason.${r}`);
    expect(ja).toContain('notice.backOnline');
    // AI のラベル付け(詳細設計 §15.9.2): 理由のコードは全部、辞書の aiLabel にだけ置く。
    for (const r of AI_REASONS) expect(ja).toContain(`aiLabel.reason.${r}`);
    for (const s of ['unavailable', 'stopped', 'preparing', 'idle', 'busy', 'stopping', 'failed']) expect(ja).toContain(`aiLabel.process.${s}`);
    for (const s of ['default', 'starting', 'verifying', 'loading', 'connecting']) expect(ja).toContain(`aiLabel.prepare.${s}`);
    for (const s of ['segment', 'points', 'mapping', 'merge', 'save']) expect(ja).toContain(`aiLabel.stage.${s}`);
    for (const s of ['select', 'extract', 'hash', 'check', 'env', 'verifyEnv', 'askWsl', 'wslImage', 'wslImport', 'wslSetup', 'selectModels', 'consent', 'fetch', 'verifySample', 'record', 'cleanup']) expect(ja).toContain(`aiLabel.install.stage.${s}`);
    for (const op of AI_INSTALL_OPS) expect(ja).toContain(`aiLabel.install.op.${op}`);
    for (const s of ['partial', 'stale', 'unreadable', 'loading']) expect(ja).toContain(`aiLabel.list.${s}`);
    expect(ja).toContain('aiLabel.install.stage.askCpu');
    // メッシュ化(詳細設計 §17.3.2): 理由のコード・段階・印は全部、辞書の mesh にだけ置く。
    for (const r of MESH_REASONS) expect(ja).toContain(`mesh.reason.${r}`);
    for (const s of [...MESH_STAGES, ...MESH_BUILD_STAGES]) expect(ja).toContain(`mesh.stage.${s}`);
    for (const k of MESH_MARK_KINDS) expect(ja).toContain(`mesh.mark.${k}`);
    for (const b of ['noSite', 'noCrop', 'busy', 'probing', 'running', 'op']) expect(ja).toContain(`mesh.block.${b}`);
    for (const o of ['saving', 'registering', 'exporting', 'loading', 'deleting']) expect(ja).toContain(`mesh.op.${o}`);
    for (const v of ['gpu', 'cpu']) expect(ja).toContain(`mesh.variant.${v}`);
  });
});

describe('原文', () => {
  it('CSP の meta は app-protocol.ts と同じ値', () => {
    const html = /content="(default-src[^"]+)"/.exec(read('index.html'))![1]!;
    expect(readFileSync(join(process.cwd(), 'src/main/app-protocol.ts'), 'utf8')).toContain(html);
  });

  it('シェーダは modelViewMatrix を使い、modelMatrix を別に掛けない', () => {
    const s = read('view/cloud-material.ts');
    expect(s).toContain('modelViewMatrix');
    expect(s).not.toContain('modelMatrix');
  });
});

describe('UT-365 サイトの節の見出しに再読み込みのアイコンボタンを置く', () => {
  const src = read('app/site-list.ts');
  const head = /<div class="panel-head">([\s\S]*?)<\/div>/.exec(src)![1]!;
  const button = /<button[^>]*data-testid="sites-reload"[^>]*>([\s\S]*?)<\/button>/.exec(head);

  it('見出しの中の cmd-btn で、文言はツールチップと読み上げ名の両方に辞書から引く', () => {
    expect(button).not.toBeNull();
    const tag = button![0];
    expect(tag).toContain('class="cmd-btn"');
    expect(tag).toContain(`[title]="i18n.t('sites.reload')"`);
    expect(tag).toContain(`[attr.aria-label]="i18n.t('sites.reload')"`);
    expect(button![1]!).toMatch(/<svg[^>]*aria-hidden="true"/);
    expect(button![1]!.replace(/<svg[\s\S]*<\/svg>/, '').trim()).toBe('');
  });

  it('押すと sites:list を読み直す loadSites を呼び、読み直しの間とログインが無いオフラインの間は押せない', () => {
    const tag = button![0];
    expect(tag).toContain('(click)="site.loadSites()"');
    expect(tag).toContain(`[disabled]="site.sitesState() === 'loading' || site.offline() === 'notLoggedIn'"`);
  });

  it('ja と en に文言がある', () => {
    for (const lang of ['ja', 'en']) {
      const sites = dict(lang)['sites'] as Record<string, unknown>;
      expect(typeof sites['reload'], lang).toBe('string');
      expect((sites['reload'] as string).length, lang).toBeGreaterThan(0);
    }
  });
});

describe('UT-852 右パネルにクロップのスイッチと箱をリセットを置き、状態行にクロップ中を添える', () => {
  // 2026-11-05 に表示の設定から断面の区画(clip-panel.ts)へ移した(機能設計 §21.11)。
  const panel = read('app/clip-panel.ts');
  const status = read('app/status-line.ts');

  it('断面の区画にスイッチとボタンがこの順にあり、押せる条件を CropService から引く', () => {
    const toggle = /<input[^>]*data-testid="crop-toggle"[^>]*\/>/.exec(panel)![0];
    const reset = /<button[^>]*data-testid="crop-reset"[^>]*>/.exec(panel)![0];
    expect(panel.indexOf(toggle)).toBeGreaterThan(panel.indexOf("i18n.t('settings.clipTitle')"));
    expect(panel.indexOf(reset)).toBeGreaterThan(panel.indexOf(toggle));
    expect(toggle).toContain('role="switch"');
    expect(toggle).toContain('[checked]="crop.active()"');
    expect(toggle).toContain('[disabled]="!crop.canToggle()"');
    expect(reset).toContain('[disabled]="!crop.canReset()"');
    expect(reset).toContain('(click)="crop.reset()"');
    // 言語に応じた説明を title と aria-label に付ける(機能設計 §9.3)。
    expect(toggle).toContain(`[title]="i18n.t('settings.cropTitle')"`);
    expect(toggle).toContain(`[attr.aria-label]="i18n.t('settings.cropTitle')"`);
    expect(reset).toContain(`[title]="i18n.t('settings.cropResetTitle')"`);
    expect(reset).toContain(`[attr.aria-label]="i18n.t('settings.cropResetTitle')"`);
    // 押せる条件: 入っている間はいつでも切れ、入っていなければサイトの箱が要る。リセットはクロップ中でサイトの箱があるとき。
    const service = read('services/crop.service.ts');
    expect(service).toContain('readonly canToggle = computed(() => this.active() || (this.#site() !== null && this.#deps.bounds() !== null));');
    expect(service).toContain('readonly canReset = computed(() => this.active() && this.#deps.bounds() !== null);');
  });

  it('状態行は表示点数の後にクロップ中のときだけ文言を出す', () => {
    const drawn = status.indexOf('data-testid="view-drawn"');
    const block = /@if \(crop\.active\(\)\) \{\s*<span[^>]*data-testid="view-cropping"[^>]*>\{\{ i18n\.t\('view\.cropping'\) \}\}<\/span>\s*\}/.exec(status);
    expect(block).not.toBeNull();
    expect(status.indexOf(block![0])).toBeGreaterThan(drawn);
  });

  it('app.config.ts が CropService を提供し、文言のキーが ja と en にある', () => {
    expect(read('app.config.ts')).toContain('provide: CropService');
    for (const lang of ['ja', 'en']) {
      const keys = flat(dict(lang));
      for (const k of ['settings.crop', 'settings.cropReset', 'settings.cropTitle', 'settings.cropResetTitle', 'view.cropping', 'notice.cropSaveFailed']) expect(keys, `${lang} ${k}`).toContain(k);
    }
  });
});

describe('UT-700 POI の説明は文字の差し込みで出し、HTML として組み込まない', () => {
  const detail = read('app/poi-detail.ts');
  const list = read('app/poi-list.ts');

  it('innerHTML・outerHTML・bypassSecurityTrust が無く、iframe・object・embed を使わない', () => {
    for (const src of [detail, list]) {
      for (const word of ['innerHTML', 'outerHTML', 'bypassSecurityTrust', '<iframe', '<object', '<embed']) expect(src).not.toContain(word);
      expect(src).toMatch(/<img \[src\]="url" alt="" \/>/);
    }
  });

  it('説明を {{ }} の差し込みで出し、white-space: pre-line を持つ', () => {
    const desc = /<div class="desc" data-testid="poi-detail-description">([\s\S]*?)<\/div>/.exec(detail)?.[1] ?? '';
    expect(desc.trim()).toMatch(/^\{\{[^}]*d\.description[^}]*\}\}$/);
    expect(detail).toMatch(/\.desc \{[^}]*white-space: pre-line/);
  });
});

describe('UT-701 POIツールの区画に「POI を表示」を置き、辞書に pois と poiDetail の節がある', () => {
  it('チェックボックスが showPois を表示し、変えると showPois だけの patch を出す(表示の設定から POIツールへ移した。詳細設計 §26.6)', () => {
    expect(existsSync(join(ROOT, 'app/settings-panel.ts'))).toBe(false);
    const src = read('app/poi-tools.ts');
    expect(src).toMatch(/<input type="checkbox" data-testid="show-pois" \[checked\]="showPois\(\)" \(change\)="onShowPois\(\$event\)" \/>/);
    expect(src).toContain(`{{ i18n.t('settings.showPois') }}`);
    expect(src).toContain('protected readonly showPois = computed(() => this.#settings.settings().showPois);');
    expect(src).toMatch(/onShowPois\(e: Event\): void \{\s*void this\.#settings\.patch\(\{ showPois: \(e\.target as HTMLInputElement\)\.checked \}\);\s*\}/);
  });

  it('ja と en の両方に pois と poiDetail の節があり、値が空でない', () => {
    for (const lang of ['ja', 'en']) {
      const d = dict(lang);
      for (const section of ['pois', 'poiDetail']) {
        const values = Object.values(d[section] as Record<string, unknown>);
        expect(values.length, `${lang}.${section}`).toBeGreaterThan(0);
        for (const v of values) expect(typeof v === 'string' && v.length > 0, `${lang}.${section}`).toBe(true);
      }
      expect((d['settings'] as Record<string, string>)['showPois']).toBeTruthy();
    }
  });
});

describe('UT-378 状態行の項の区切りを辞書から引き、テンプレートに和文の区切りを書かない', () => {
  const src = read('app/status-line.ts');
  const template = /template: `([\s\S]*?)`/.exec(src)![1]!;

  it('テンプレートの文字に日本語が無く、区切りを view.separator から引く', () => {
    expect(template.replace(/\{\{[\s\S]*?\}\}/g, '')).not.toMatch(/[　-ヿ一-鿿]/);
    expect(template.match(/i18n\.t\('view\.separator'\)/g)?.length).toBe(2);
  });

  it('ja は中黒、en は日本語を含まない区切り', () => {
    const sep = (lang: string): string => (dict(lang)['view'] as Record<string, string>)['separator']!;
    expect(sep('ja')).toBe('・');
    expect(sep('en').trim().length).toBeGreaterThan(0);
    expect(sep('en')).not.toMatch(/[　-ヿ一-鿿]/);
  });
});
