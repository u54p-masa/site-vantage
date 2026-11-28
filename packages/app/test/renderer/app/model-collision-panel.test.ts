// 「干渉チェック」のモードの中身の原文と辞書、操作パネルの中の置き場(詳細設計 §61.8。単体試験仕様 test-unit/model-collision.yml)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(process.cwd(), 'src', 'renderer');
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');
const MM = join(process.cwd(), '..', '..', 'ng-apps', 'projects', 'mmview2', 'src', 'app');

const KEYS = [
  'mode', 'run', 'clear', 'tooltipRun', 'tooltipClear',
  'groundMargin', 'sphereRadius', 'bboxMargin', 'tooltipGroundMargin', 'tooltipSphereRadius', 'tooltipBboxMargin',
  'excludeBottom', 'marginPreview', 'hideModel', 'flashSpheres', 'tooltipExcludeBottom', 'tooltipMarginPreview', 'tooltipHideModel', 'tooltipFlashSpheres',
  'hit', 'clearResult', 'failed', 'failedReason.hierarchy', 'failedReason.invalid', 'note', 'noteUnreadable', 'pending',
  'autoRun', 'tooltipAutoRun', 'modeLockedWhileChecking', 'modeMultiTransformOn', 'modeDisabled', 'opModeMoved',
  'blocked.hidden', 'blocked.loading', 'blocked.noShape', 'blocked.preparing',
];

/** mmview2 の辞書のキー → SiteVantage のキー(値が同じでなければならない組)。 */
const SAME_AS_MM: Record<string, string> = {
  collisionMode: 'mode', runCheck: 'run', clearResults: 'clear', tooltipModelCheckRun: 'tooltipRun', tooltipModelCheckClear: 'tooltipClear',
  groundMargin: 'groundMargin', sphereRadius: 'sphereRadius', bboxMargin: 'bboxMargin',
  tooltipModelCheckGroundMargin: 'tooltipGroundMargin', tooltipModelCheckSphereRadius: 'tooltipSphereRadius', tooltipModelCheckBboxMargin: 'tooltipBboxMargin',
  excludeBottom: 'excludeBottom', marginPreview: 'marginPreview', hideModel: 'hideModel', flashSpheres: 'flashSpheres',
  tooltipModelCheckExcludeBottom: 'tooltipExcludeBottom', tooltipModelCheckMarginPreview: 'tooltipMarginPreview', tooltipModelCheckHideModel: 'tooltipHideModel', tooltipModelCheckFlashSpheres: 'tooltipFlashSpheres',
  checkHit: 'hit', checkClear: 'clearResult', checkFailed: 'failed', modelCheckPending: 'pending',
  modelCheckAutoRun: 'autoRun', tooltipModelCheckAutoRun: 'tooltipAutoRun',
  opModeLockedWhileChecking: 'modeLockedWhileChecking', collisionModeMultiTransformOn: 'modeMultiTransformOn', modelCollisionDisabled: 'modeDisabled', opModeMovedToTranslate: 'opModeMoved',
};

const pick = (o: unknown, path: string): unknown => path.split('.').reduce<unknown>((v, p) => (v as Record<string, unknown>)?.[p], o);

describe('UT-6814 「干渉チェック」の中身の原文・辞書・置き場', () => {
  it('a 原文は mmview2 の model-collision-panel と同じ並びと CSS を持つ', () => {
    const src = read('app/model3d/model-collision-panel.ts');
    for (const id of ['model-collision', 'model-collision-run', 'model-collision-clear', 'model-collision-result', 'model-collision-note', 'model-collision-pending', 'model-collision-ground', 'model-collision-radius', 'model-collision-margin', 'model-collision-exclude-bottom', 'model-collision-preview', 'model-collision-hide-model', 'model-collision-flash'])
      expect(src, id).toContain(`data-testid="${id}"`);
    for (const gone of ['model-collision-cancel', 'model-collision-progress', 'model-collision-summary', 'model-collision-show-points', 'block-title']) expect(src, gone).not.toContain(gone);
    // 並び: 実行・結果クリア → 結果 → 付記 / 判定中 → 数値 3 項目 → チェック 4 項目(mmview2 と同じ順)
    const order = ['class="btn run-btn"', 'model-collision-clear', 'class="result"', 'class="note"', 'class="pending"', 'model-collision-ground', 'model-collision-radius', 'model-collision-margin', 'model-collision-exclude-bottom', 'model-collision-preview', 'model-collision-hide-model', 'model-collision-flash'];
    let at = -1;
    for (const s of order) {
      const i = src.indexOf(s, at + 1);
      expect(i, s).toBeGreaterThan(at);
      at = i;
    }
    expect(src).toContain('<span class="spinner"></span>');
    expect(src).toContain('<sv-m3d-icon class="run-icon" name="play" />');
    expect(src).toContain('[attr.data-hits]="svc.result()?.hits ?? null"');
    expect(src).toContain('[attr.data-drawn]="svc.drawn()"');
    // CSS の値は mmview2 の写し
    const mm = readFileSync(join(MM, 'carryin-route', 'model-collision-panel.ts'), 'utf8');
    for (const css of ['background: var(--app-bg);', 'border-radius: 3px;', 'width: 68px;', 'gap: 5px;', 'color: #d1242f;', 'background: rgba(209, 36, 47, 0.12);', 'background: var(--hover-bg);', 'white-space: pre-wrap;', 'animation: model-collision-panel-spin 0.8s linear infinite;']) {
      expect(src, css).toContain(css);
      expect(mm, css).toContain(css);
    }
    expect(src).not.toContain('.run-btn:not([aria-disabled');
    // 置き場: 操作パネルの @switch の 'collision' の枝。宿の中身に別枠は無い。
    const ops = read('app/model3d/model3d-ops-panel.ts');
    expect(ops).toMatch(/@case \('collision'\) \{[\s\S]*?<sv-model-collision-panel \/>/);
    expect(read('app/model3d/model3d-ops-host.ts')).not.toContain('sv-model-collision-panel');
    expect(read('app/model3d/model3d-panel.ts')).toContain('<sv-model3d-ops-host [floating]="false" />');
  });
  it('b 辞書は ja / en にそろい、mmview2 の文言と同じ', () => {
    for (const lang of ['ja', 'en']) {
      const c = (JSON.parse(read(`i18n/${lang}.json`)) as { model3d: { collision: Record<string, unknown> } }).model3d.collision;
      for (const k of KEYS) expect(typeof pick(c, k), `${lang} ${k}`).toBe('string');
      const mm = (JSON.parse(readFileSync(join(MM, 'carryin-route', 'i18n', `${lang}.json`), 'utf8')) as { carryinRoute: Record<string, string> }).carryinRoute;
      for (const [mmKey, svKey] of Object.entries(SAME_AS_MM)) expect(c[svKey], `${lang} ${svKey}`).toBe(mm[mmKey]!.replace(/\{\{(\w+)\}\}/g, '{$1}'));
    }
  });
});

/**
 * origin/moha-devel-main の mmview2 `melco-collision/i18n/{ja,en}.json` と `melco-shared/i18n/{ja,en}.json`(melco.msg)の値の写し(移植元はこの作業ツリーに無いので値を持つ)。
 * キーは melco のキー → SiteVantage の `model3d.collision` のキー。
 */
const MELCO: Record<'ja' | 'en', Record<string, [string, string]>> = {
  ja: {
    boxMode: ['boxMode', '簡易モード'],
    meshMode: ['meshMode', '高精度モード'],
    tooltipBoxMode: ['tooltipBoxMode', 'モデルの外接ボックスで判定します'],
    tooltipMeshMode: ['tooltipMeshMode', 'モデルのメッシュ形状で判定します(初回のみデータを準備します)'],
    surfaceMargin: ['surfaceMargin', '表面マージン(m)'],
    tooltipSurfaceMargin: ['tooltipSurfaceMargin', '各点の周囲に設ける許容半径(球)。メッシュ表面がこの距離内にあれば干渉と判定します(0 のとき既定 0.005m)。'],
    cluster: ['cluster', 'クラスター{{id}}'],
    tooltipZoom: ['tooltipZoom', 'このクラスターにカメラを移動'],
    verdictIncomplete: ['verdictIncomplete', '判定できた範囲では干渉なし'],
    KAN_005: ['verdictHit', '干渉があり（{{N}} クラスター）'],
    KAN_006: ['verdictNone', '干渉なし'],
    KAN_028: ['verdictCapped', '（干渉点が多いため、表示は一部に限っています。全 {{total}} 点のうち {{shown}} 点）'],
  },
  en: {
    boxMode: ['boxMode', 'Simple mode'],
    meshMode: ['meshMode', 'High-precision mode'],
    tooltipBoxMode: ['tooltipBoxMode', 'Check against the model bounding box'],
    tooltipMeshMode: ['tooltipMeshMode', 'Check against the model mesh shape (data is prepared the first time only)'],
    surfaceMargin: ['surfaceMargin', 'Surface margin (m)'],
    tooltipSurfaceMargin: ['tooltipSurfaceMargin', 'Tolerance radius (sphere) around each point. A point interferes if the mesh surface is within this distance (0 uses the default 0.005 m).'],
    cluster: ['cluster', 'Cluster {{id}}'],
    tooltipZoom: ['tooltipZoom', 'Move the camera to this cluster'],
    verdictIncomplete: ['verdictIncomplete', 'No interference within the range that could be checked'],
    KAN_005: ['verdictHit', 'Interference found ({{N}} clusters)'],
    KAN_006: ['verdictNone', 'No interference'],
    KAN_028: ['verdictCapped', ' (there are many interference points, so only some are shown: {{shown}} of {{total}} points)'],
  },
};

describe('UT-6829 方式の切り替え・表面マージン・判定の帯・クラスターの行の原文と辞書(melco-collision の写し)', () => {
  it('a 原文: 先頭に方式の 2 つのボタン、高精度で表面マージンの名前、結果の後にクラスターの行と ⌖', () => {
    const src = read('app/model3d/model-collision-panel.ts');
    for (const id of ['model-collision-mode-box', 'model-collision-mode-mesh', 'model-collision-clusters', 'model-collision-cluster', 'model-collision-zoom']) expect(src, id).toContain(`data-testid="${id}"`);
    const order = ['class="seg"', 'model-collision-mode-box', 'model-collision-mode-mesh', 'class="btn run-btn"', 'class="result"', 'class="note"', 'model-collision-clusters', 'model-collision-ground', 'model-collision-margin'];
    let at = -1;
    for (const s of order) {
      const i = src.indexOf(s, at + 1);
      expect(i, s).toBeGreaterThan(at);
      at = i;
    }
    expect(src).toContain("cond.meshMode ? 'model3d.collision.surfaceMargin' : 'model3d.collision.bboxMargin'");
    expect(src).toContain("cond.meshMode ? 'model3d.collision.tooltipSurfaceMargin' : 'model3d.collision.tooltipBboxMargin'");
    expect(src).toContain('(mouseenter)="svc.hoverCluster(c.id)" (mouseleave)="svc.hoverCluster(null)"');
    expect(src).toContain('(click)="svc.focusCluster(c.id)">⌖</button>');
    expect(src).toContain('if (r.mesh) return verdictLine(');
    // CSS は melco の .seg-btn.on・.kind-ok・.row の値
    for (const css of ['.seg-btn.on { border-color: var(--accent-emphasis); color: var(--accent); background: color-mix(in srgb, var(--accent-emphasis) 12%, var(--app-bg)); }', '.result.kind-ok { color: #1a7f37; background: rgba(26, 127, 55, 0.12); }', 'max-height: 220px; overflow-y: auto;']) expect(src, css).toContain(css);
  });
  it('b 辞書は ja / en にそろい、melco の文言と同じ。高精度の失敗の理由を持つ', () => {
    for (const lang of ['ja', 'en'] as const) {
      const c = (JSON.parse(read(`i18n/${lang}.json`)) as { model3d: { collision: Record<string, unknown> } }).model3d.collision;
      for (const [, [svKey, value]] of Object.entries(MELCO[lang])) expect(c[svKey], `${lang} ${svKey}`).toBe(value.replace(/\{\{(\w+)\}\}/g, '{$1}'));
      expect(typeof pick(c, 'failedReason.mesh'), lang).toBe('string');
    }
  });
});
