// 作成・編集中の点群の見せ方(詳細設計 §62.26。単体試験仕様 test-unit/hide-volume-8.yml の UT-8691〜UT-8694・UT-8696・UT-8697)。
// 形の表の作成・編集中の行と原点、点の結果の純関数、頂点シェーダの原文の順、CloudView.setHideEdit、押せない理由と操作パネル・辞書・配線の原文。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Matrix4, PerspectiveCamera, Scene, type BufferGeometry, type Points, type ShaderMaterial } from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { AffineMatrix12 } from '../../../src/shared/bridge-api.ts';
import { nodeBox, type Vec3 } from '../../../src/shared/node-box.ts';
import { ok, type Result } from '../../../src/shared/result.ts';
import { CLOUD_VERTEX_SHADER, createCloudMaterial, createSharedUniforms } from '../../../src/renderer/view/cloud-material.ts';
import { CloudView, type NodeLoader } from '../../../src/renderer/view/cloud-view.ts';
import { HIDE_EDIT_ROW, HIDE_HIGHLIGHT_RGB, HIDE_TABLE_HEIGHT, HIDE_TABLE_WIDTH, hideNodeMatrix, hideOrigin, hidePointOutcome, packHideTable, type HideShape } from '../../../src/renderer/view/hide-volume.ts';
import { pointDisplayBlock } from '../../../src/renderer/view/hide-volume-session.ts';
import type { LodSelector } from '../../../src/renderer/view/lod-selector.ts';
import type { DecodedNode } from '../../../src/renderer/view/node-decode.ts';
import { NodeTree } from '../../../src/renderer/view/node-tree.ts';

const P0 = { origin: [0, 0, 0] as Vec3, orientationDeg: [0, 0, 0] as Vec3 };
const sq = (x0: number, y0: number, x1: number, y1: number, bottom = 0, top = 2): HideShape => ({ ...P0, vertices: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], bottom, top });
const read = (p: string): string => readFileSync(join(process.cwd(), p), 'utf8');

describe('UT-8691 形の表は除去の行の後に作成・編集中の立体の 1 行を持ち、原点はその立体の隅も含めて求める', () => {
  it('UT-8691 a. 表の寸法と行', () => {
    expect(HIDE_TABLE_HEIGHT).toBe(65);
    expect(HIDE_EDIT_ROW).toBe(64);
    expect(createSharedUniforms().uHideTable.value.image.height).toBe(65);
  });
  it('UT-8691 b. 作成・編集中の立体は行 64 に除去の行と同じ形で詰め、無ければ行 64 は 0', () => {
    const a = sq(1001, 2001, 1002, 2002, 51, 53);
    const e: HideShape = { origin: [1000.5, 2000.2, 50.7], orientationDeg: [0, 0, 0], vertices: [[0, 0], [2, 0], [2, 3], [0, 3]], bottom: 0, top: 3 };
    const origin: Vec3 = [1000, 2000, 50];
    const t = packHideTable([a], origin, undefined, e);
    const row = (r: number) => Array.from(t.slice(r * HIDE_TABLE_WIDTH * 4, (r + 1) * HIDE_TABLE_WIDTH * 4));
    expect(row(0)).toEqual(Array.from(packHideTable([a], origin)).slice(0, HIDE_TABLE_WIDTH * 4));
    expect(row(HIDE_EDIT_ROW)).toEqual(Array.from(packHideTable([e], origin)).slice(0, HIDE_TABLE_WIDTH * 4));
    expect(row(1).every((v) => v === 0)).toBe(true);
    expect(row(HIDE_EDIT_ROW).some((v) => v !== 0)).toBe(true);
    expect(Array.from(packHideTable([a], origin)).slice(HIDE_EDIT_ROW * HIDE_TABLE_WIDTH * 4).every((v) => v === 0)).toBe(true);
    // 除去の行が無くても行 64 に詰める。
    expect(Array.from(packHideTable([], origin, undefined, e)).slice(HIDE_EDIT_ROW * HIDE_TABLE_WIDTH * 4)).toEqual(row(HIDE_EDIT_ROW));
  });
  it('UT-8691 c. 原点は作成・編集中の立体の隅も含めた最小(1 m に切り下げ)', () => {
    const a = sq(1001, 2001, 1002, 2002, 51, 53);
    const e = sq(990.4, 2005, 991, 2006, 40.2, 41);
    expect(hideOrigin([a])).toEqual([1001, 2001, 51]);
    expect(hideOrigin([a], e)).toEqual([990, 2001, 40]);
    expect(hideOrigin([], e)).toEqual([990, 2005, 40]);
    expect(hideOrigin([], null)).toEqual([0, 0, 0]);
  });
});

describe('UT-8692 hidePointOutcome は除去 → 外 → 中の順で、4 通りの組み合わせの見え方を返す', () => {
  const removal = sq(0, 0, 1, 1);
  const edit = sq(0, 0, 4, 4);
  const inside: Vec3 = [2, 2, 1];
  const outside: Vec3 = [6, 2, 1];
  const removed: Vec3 = [0.5, 0.5, 1];
  const D = (insideOnly: boolean, highlight: boolean) => ({ insideOnly, highlight });
  it('UT-8692 a. 4 通り(中・外)', () => {
    expect([hidePointOutcome(inside, [removal], edit, D(false, false)), hidePointOutcome(outside, [removal], edit, D(false, false))]).toEqual(['normal', 'normal']);
    expect([hidePointOutcome(inside, [removal], edit, D(true, false)), hidePointOutcome(outside, [removal], edit, D(true, false))]).toEqual(['normal', 'outside']);
    expect([hidePointOutcome(inside, [removal], edit, D(false, true)), hidePointOutcome(outside, [removal], edit, D(false, true))]).toEqual(['highlight', 'normal']);
    expect([hidePointOutcome(inside, [removal], edit, D(true, true)), hidePointOutcome(outside, [removal], edit, D(true, true))]).toEqual(['highlight', 'outside']);
  });
  it('UT-8692 b. ほかの立体の除去で消えた点は、作成・編集中の立体の中でもどの組み合わせでも removed(マゼンタにしない)', () => {
    for (const d of [D(false, false), D(true, false), D(false, true), D(true, true)]) expect(hidePointOutcome(removed, [removal], edit, d)).toBe('removed');
  });
  it('UT-8692 c. 作成・編集中の立体が無ければ見せ方によらず normal。底面より下・上面より上は外', () => {
    expect(hidePointOutcome(outside, [], null, D(true, true))).toBe('normal');
    expect(hidePointOutcome([2, 2, -0.1], [], edit, D(true, true))).toBe('outside');
    expect(hidePointOutcome([2, 2, 2.1], [], edit, D(false, true))).toBe('normal');
  });
});

describe('UT-8693 頂点シェーダは除去の判定の後に作成・編集中の行で、外の点を描かず中の点をマゼンタにし、2 つの uniform は共有', () => {
  it('UT-8693 a. svInside を除去のループと作成・編集中の行で共有する', () => {
    const src = CLOUD_VERTEX_SHADER;
    expect(src).toContain('uniform bool uHideEditInside;');
    expect(src).toContain('uniform bool uHideEditHighlight;');
    expect(src).toMatch(/bool svHidden\(vec3 p\) \{[\s\S]*?if \(svInside\(p, i\)\) return true;/);
    expect(src).toContain('bool inEdit = svInside(hideP, 64);');
  });
  it('UT-8693 b. 順: 除去 → 見せ方のどちらかが真のときだけ判定 → 外を描かない → 中の色を置き換える → 範囲', () => {
    const src = CLOUD_VERTEX_SHADER;
    const order = ['uHideCount > 0 && svHidden(hideP)', 'if (uHideEditInside || uHideEditHighlight)', 'if (uHideEditInside && !inEdit)', 'if (uHideEditHighlight && inEdit) vColor = vec3(1.0, 0.0, 1.0);', 'if (uRangeFar'];
    const at = order.map((t) => src.indexOf(t));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((x, y) => x - y)).toEqual(at);
    expect(src.indexOf('vColor = uColorMode')).toBeLessThan(at[3]!);
    expect(HIDE_HIGHLIGHT_RGB).toEqual([1, 0, 1]);
  });
  it('UT-8693 c. 既定は 2 つとも偽で、全ノードの材質が同じ物を持つ', () => {
    const shared = createSharedUniforms();
    expect(shared.uHideEditInside.value).toBe(false);
    expect(shared.uHideEditHighlight.value).toBe(false);
    const m1 = createCloudMaterial(shared);
    const m2 = createCloudMaterial(shared);
    expect(m1.uniforms.uHideEditInside).toBe(m2.uniforms.uHideEditInside);
    expect(m1.uniforms.uHideEditHighlight).toBe(shared.uHideEditHighlight);
  });
});

const ROOT_BOX = { min: [0, 0, 0], max: [8, 8, 8] } as const;
const MATRIX: AffineMatrix12 = [0.8, -0.6, 0, 1000, 0.6, 0.8, 0, 2000, 0, 0, 1, 50];
const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};
const decoded = (points: number): DecodedNode => ({ points, positions: new Float32Array(points * 3), colors: new Uint8Array(points * 3) });

describe('UT-8694 CloudView.setHideEdit は立体があり見せ方のどちらかが真のときだけ表の行 64 と 2 つの uniform を立て、原点が変わればノードの行列を書き直す', () => {
  it('UT-8694 a〜d', async () => {
    const nodes: { resolve: (r: Result<DecodedNode>) => void }[] = [];
    const loader: NodeLoader = { loadNode: () => new Promise((resolve) => nodes.push({ resolve })), loadProxy: () => new Promise(() => undefined) };
    const cloud = [{ name: 'r', points: 10, offset: 0, size: 10 }];
    const select = vi.fn<LodSelector['select']>(() => ({ selected: [{ dataset: 0, name: 'r', points: 10, priority: 1 }], proxies: [] }));
    const view = new CloudView(new Scene(), loader, { stats: () => undefined, changed: () => undefined }, { selector: { select } });
    view.setDatasets([0]);
    view.addPrepared(0, { rootBox: ROOT_BOX, matrix: MATRIX, tree: new NodeTree({ nodes: cloud, proxies: [] }, null), pointBytes: 24 });
    view.update(new PerspectiveCamera(), 100);
    for (const n of nodes.splice(0)) n.resolve(ok(decoded(10)));
    await flush();
    view.flushUploads();
    const points = view.root.getObjectByName('0/r') as Points<BufferGeometry, ShaderMaterial>;
    const expectMatrix = (origin: Vec3) => {
      const k = hideNodeMatrix(origin, MATRIX, nodeBox(ROOT_BOX, 'r').min);
      const e = points.material.uniforms['uHideMatrix']!.value as Matrix4;
      const want = new Matrix4().set(k[0]!, k[1]!, k[2]!, k[3]!, k[4]!, k[5]!, k[6]!, k[7]!, k[8]!, k[9]!, k[10]!, k[11]!, 0, 0, 0, 1);
      e.elements.forEach((v, i) => expect(v).toBeCloseTo(want.elements[i]!, 6));
    };
    const u = view.sharedUniforms;
    const tex = u.uHideTable.value;
    const editRow = () => Array.from((tex.image.data as Float32Array).slice(HIDE_EDIT_ROW * HIDE_TABLE_WIDTH * 4));
    const a = sq(1001.5, 2001.5, 1003, 2003, 50, 52);
    const e = sq(1200.2, 2200.2, 1201, 2201, 60, 61);
    view.setHideShapes([a]);
    // a 見せ方が 2 つとも偽なら立体を表に入れず、原点も動かさない
    view.setHideEdit(e, { insideOnly: false, highlight: false });
    expect([u.uHideEditInside.value, u.uHideEditHighlight.value]).toEqual([false, false]);
    expect(view.hideEditApplied).toEqual({ insideOnly: false, highlight: false });
    expect(editRow().every((v) => v === 0)).toBe(true);
    expectMatrix([1001, 2001, 50]);
    // b 片方が真なら行 64 に詰め、原点を作成・編集中の立体も含めて求め直す
    const version = tex.version;
    view.setHideEdit(e, { insideOnly: false, highlight: true });
    expect([u.uHideEditInside.value, u.uHideEditHighlight.value]).toEqual([false, true]);
    expect(view.hideEditApplied).toEqual({ insideOnly: false, highlight: true });
    expect(tex.version).toBeGreaterThan(version);
    expect(Array.from(tex.image.data as Float32Array)).toEqual(Array.from(packHideTable([a], [1001, 2001, 50], undefined, e)));
    expect(u.uHideCount.value).toBe(1);
    expectMatrix([1001, 2001, 50]);
    view.setHideEdit(sq(990.5, 2005, 991, 2006, 40, 41), { insideOnly: true, highlight: true });
    expect([u.uHideEditInside.value, u.uHideEditHighlight.value]).toEqual([true, true]);
    expectMatrix([990, 2001, 40]);
    // c 除去の立体を替えても作成・編集中の行と見せ方は残る
    view.setHideShapes([]);
    expect(u.uHideCount.value).toBe(0);
    expect([u.uHideEditInside.value, u.uHideEditHighlight.value]).toEqual([true, true]);
    expectMatrix([990, 2005, 40]);
    // d 立体が無ければ見せ方が真でも 2 つとも偽で、行 64 は 0
    view.setHideEdit(null, { insideOnly: true, highlight: true });
    expect(view.hideEditApplied).toEqual({ insideOnly: false, highlight: false });
    expect(editRow().every((v) => v === 0)).toBe(true);
  });
});

describe('UT-8696 区画「点群の表示」は下段の上に 2 つのチェックを置き、パノラマの表示のときだけ aria-disabled で押せず理由を出し、押すとサービスの toggle を呼ぶ', () => {
  const panel = read('src/renderer/app/hide-volume-ops-panel.ts');
  it('UT-8696 a. pointDisplayBlock は pano で panorama、cloud で null', () => {
    expect(pointDisplayBlock('pano')).toBe('panorama');
    expect(pointDisplayBlock('cloud')).toBeNull();
  });
  it('UT-8696 b. 置き場は知らせの行の後・保存の行の前で、@if の外(モード・置く前によらず出す)。見出し・2 つのチェックの順と testid', () => {
    const at = ['data-testid="hide-volume-ops-notice"', 'data-testid="hide-volume-point-display"', "hideVolume.editor.pointDisplay.title", 'data-testid="hide-volume-points-inside-only"', 'data-testid="hide-volume-points-highlight"', 'class="save-row"'].map((t) => panel.indexOf(t));
    expect(at.every((v, i) => v >= 0 && (i === 0 || v > at[i - 1]!))).toBe(true);
    const block = panel.slice(panel.indexOf('<div class="point-display"'), panel.indexOf('class="save-row"'));
    expect(block).not.toMatch(/@if|@switch/);
    expect(block).toContain('role="group"');
    expect(block).toMatch(/<label class="point-display-row"[^>]*>\s*<input type="checkbox"/);
    expect(block).toContain('[checked]="hide.pointDisplay().insideOnly"');
    expect(block).toContain('[checked]="hide.pointDisplay().highlight"');
    expect(block.match(/\[attr\.aria-disabled\]="pointDisplayReason\(\) !== null \|\| null"/g)).toHaveLength(2);
    expect(block).not.toMatch(/\[disabled\]/);
    expect(block).toContain('data-testid="hide-volume-point-display-checks" [svTooltip]="pointDisplayReason()"');
    expect(block.match(/\[attr\.aria-describedby\]="pointDisplayReason\(\) === null \? null : reasonId\('pointDisplay'\)"/g)).toHaveLength(2);
    expect(panel).toMatch(/@if \(pointDisplayReason\(\); as reason\) \{\s*<span class="float-btn-reason" \[id\]="reasonId\('pointDisplay'\)">/);
  });
  it('UT-8696 c. 理由はパノラマの表示の文、手続きは押せるときだけ toggle を呼び、チェックの見た目を設定の値へ戻す', () => {
    expect(panel).toContain("pointDisplayBlock(this.#pano.kind()) === null ? null : this.i18n.t('hideVolume.editor.reason.pointDisplayPanorama')");
    expect(panel).toMatch(/toggleInsideOnly\(e: Event\): void \{\s*if \(this\.pointDisplayReason\(\) === null\) this\.hide\.togglePointsInsideOnly\(\);\s*\(e\.target as HTMLInputElement\)\.checked = this\.hide\.pointDisplay\(\)\.insideOnly;/);
    expect(panel).toMatch(/toggleHighlight\(e: Event\): void \{\s*if \(this\.pointDisplayReason\(\) === null\) this\.hide\.togglePointsHighlight\(\);\s*\(e\.target as HTMLInputElement\)\.checked = this\.hide\.pointDisplay\(\)\.highlight;/);
  });
  it('UT-8696 d. CSS は mmview2 の .point-display の値(上に線を引かない)', () => {
    expect(panel).toContain('.point-display { display: flex; flex-direction: column; gap: 5px; }');
    expect(panel).toContain('.point-display-label { font-size: 13px; line-height: 19px; color: var(--muted); }');
    expect(panel).toContain('.point-display-row { display: flex; align-items: center; gap: 6px; min-height: 23px; font-size: 13px; cursor: pointer; }');
    expect(panel).toContain('.point-display-row.disabled { opacity: 0.4; cursor: default; }');
    expect(/\.point-display \{[^}]*border/.test(panel)).toBe(false);
  });
  it('UT-8696 e. 辞書は ja / en に mmview2 と同じ文言', () => {
    const want = {
      ja: { title: '点群の表示', insideOnly: 'クリア領域内の点群のみ描画', highlight: 'クリア領域の点群をハイライト表示', reason: 'パノラマ表示では点群が描かれないため選べません' },
      en: { title: 'Point cloud display', insideOnly: 'Draw only the points inside the Clear Space', highlight: 'Highlight the points inside the Clear Space', reason: 'Not available in panorama view because the point cloud is not drawn' },
    } as const;
    for (const lang of ['ja', 'en'] as const) {
      const d = (JSON.parse(read(`src/renderer/i18n/${lang}.json`)) as { hideVolume: { editor: { pointDisplay: Record<string, string>; reason: Record<string, string> } } }).hideVolume.editor;
      expect(d.pointDisplay).toEqual({ title: want[lang].title, insideOnly: want[lang].insideOnly, highlight: want[lang].highlight });
      expect(d.reason['pointDisplayPanorama']).toBe(want[lang].reason);
    }
  });
});

describe('UT-8697 配線: viewport は editShape と pointDisplay を setHideEdit へ渡して描き直しを頼み、口 points を返す', () => {
  it('UT-8697 c. 原文', () => {
    const vp = read('src/renderer/app/viewport.ts');
    expect(vp).toMatch(/const edit = this\.hide\.editShape\(\);\s*const display = this\.hide\.pointDisplay\(\);\s*untracked\(\(\) => \{\s*c\?\.view\.setHideEdit\(edit, display\);\s*this\.#engine\?\.requestRender\(\);/);
    expect(vp).toContain('points: { ...this.hide.pointDisplay(), blocked: pointDisplayBlock(this.panoView.kind()), applied: controller.view.hideEditApplied },');
  });
});
