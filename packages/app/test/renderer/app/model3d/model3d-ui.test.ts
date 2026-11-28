// mmview2 の見た目を写すための純関数と表(詳細設計 §14.14.2・§14.14.3)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import {
  BASE_NOTICE_MS,
  DEFAULT_RELOCATION,
  DEFAULT_SCALE_FACTOR,
  M3D_ICONS,
  MOVE_PRESETS,
  NEXT_TITLE_SORT,
  ROTATE_PRESETS,
  SCALE_FACTOR_PRESETS,
  TITLE_SORT_LABEL_KEYS,
  type TitleSort,
  baselineDisplacement,
  circlePath,
  effectiveSpace,
  modeShortcuts,
  nextRelocation,
  rectPath,
  visiblePivots,
} from '../../../../src/renderer/app/model3d/model3d-ui.ts';
import type { ModelTransform } from '../../../../src/renderer/view/model3d/model-transform.ts';

const zRot = (deg: number): ModelTransform['quaternion'] => {
  const q = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), (deg * Math.PI) / 180);
  return { x: q.x, y: q.y, z: q.z, w: q.w };
};
const tf = (pos: [number, number, number], deg: number, s: number): ModelTransform => ({ position: { x: pos[0], y: pos[1], z: pos[2] }, quaternion: zRot(deg), scale: { x: s, y: s, z: s } });

describe('UT-1570 並べ替えの状態の巡りと辞書のキー', () => {
  it('default → asc → desc → default', () => {
    const seen: TitleSort[] = [];
    let s: TitleSort = 'default';
    for (let i = 0; i < 3; i++) seen.push((s = NEXT_TITLE_SORT[s]));
    expect(seen).toEqual(['asc', 'desc', 'default']);
    expect(TITLE_SORT_LABEL_KEYS).toEqual({ default: 'model3d.panel.sort.default', asc: 'model3d.panel.sort.asc', desc: 'model3d.panel.sort.desc' });
  });
});

describe('UT-1571 rectPath と circlePath の形', () => {
  it('角丸・角なし・円', () => {
    const rounded = rectPath(4, 4, 16, 16, 2);
    expect(rounded.startsWith('M6 4h12')).toBe(true);
    expect(rounded.match(/a2 2 0 0 1/g)).toHaveLength(4);
    expect(rounded.endsWith('Z')).toBe(true);
    expect(rectPath(1, 2, 3, 4, 0)).toBe('M1 2h3v4h-3Z');
    expect(circlePath(12, 12, 3)).toBe('M9 12a3 3 0 1 0 6 0a3 3 0 1 0 -6 0Z');
    expect(rectPath(5, 11, 14, 9, 1.5)).toBe('M6.5 11h11a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1 -1.5 1.5h-11a1.5 1.5 0 0 1 -1.5 -1.5v-6a1.5 1.5 0 0 1 1.5 -1.5Z');
  });
});

describe('UT-1572 M3D_ICONS の名前と形', () => {
  it('詳細設計 §14.14.3 の名前を全部持ち、どの形も M で始まる', () => {
    const names = [
      'selectAll', 'clearSelection', 'sortDefault', 'sortAsc', 'sortDesc', 'show', 'hide', 'unlock', 'lock', 'duplicate', 'remove',
      'reference', 'referenceOn', 'edit', 'info', 'close', 'spinner',
      'move', 'rotate', 'scale', 'relocate', 'coordSite', 'coordObject',
      'deform', 'ratioLocked', 'ratioUnlocked', 'shrink', 'enlarge', 'limitVertical', 'limitHorizontal', 'pivotOrigin', 'pivotTop', 'pivotBottom', 'pivotPosX', 'pivotNegX', 'pivotPosY', 'pivotNegY', 'level', 'alignFace', 'baseRestore', 'baseSet', 'edges', 'bbox', 'transparent', 'disp',
      'refresh', 'settings', 'pencil', 'trash',
      // 操作パネルの切り離しと戻し・浮いた窓の見出し(詳細設計 §64.4・§64.5)
      'undock', 'dock', 'dragMove', 'closeBar', 'shortcutPrev', 'shortcutNext',
      // 干渉チェックのモード・自動実行・実行(詳細設計 §61.8)
      'collision', 'collisionAuto', 'addModel', 'library', 'play',
      // 3D 表示で描く多角形・矩形の立体(詳細設計 §69.9)
      'drawPolygon', 'drawRect', 'drawEdit',
      // スペースクリアのメニュー・操作のモード・形の欄(詳細設計 §62.20・§62.22)
      'clearSpace', 'shapeEdit', 'attributesEdit', 'convertPolygon',
    ];
    expect(Object.keys(M3D_ICONS).sort()).toEqual([...names].sort());
    for (const [name, shapes] of Object.entries(M3D_ICONS)) {
      expect(shapes.length, name).toBeGreaterThan(0);
      for (const s of shapes) expect(s.d, name).toMatch(/^M/);
    }
  });

  it('コマンドバーの表示・削除のアイコンは MM の model3d-view.ts と同じ d を持つ', () => {
    const mm = readFileSync(join(process.cwd(), '..', '..', 'ng-apps', 'projects', 'mmview2', 'src', 'app', 'right-panel', 'model3d-view.ts'), 'utf8');
    for (const name of ['show', 'hide', 'remove', 'duplicate', 'edit'] as const) {
      const d = M3D_ICONS[name].map((s) => s.d).find((x) => !x.includes('a2.6') && !x.startsWith('M10 8h8'));
      expect(mm, name).toContain(`d="${d}"`);
    }
  });
});

describe('UT-1573 visiblePivots', () => {
  it('垂直と水平', () => {
    expect(visiblePivots('vertical')).toEqual(['origin', 'top', 'bottom']);
    expect(visiblePivots('horizontal')).toEqual(['origin', 'pos-x', 'neg-x', 'pos-y', 'neg-y']);
  });
});

describe('UT-1574 baselineDisplacement の OBJECT 座標', () => {
  it('移動は基準の姿勢の軸の成分、回転は基準からの回転、スケールは今の値', () => {
    expect(baselineDisplacement(tf([0, 0, 0], 90, 1), tf([0, 1, 0], 120, 2), 'object')).toEqual({ move: '1.000, 0.000, 0.000', rotate: '0.0, 0.0, 30.0', scale: '2.0, 2.0, 2.0' });
  });
});

describe('UT-1575 baselineDisplacement のサイト座標', () => {
  it('移動はサイトの軸の成分、回転は今 · 基準⁻¹', () => {
    expect(baselineDisplacement(tf([0, 0, 0], 90, 1), tf([0, 1, 0], 120, 2), 'site')).toEqual({ move: '0.000, 1.000, 0.000', rotate: '0.0, 0.0, 30.0', scale: '2.0, 2.0, 2.0' });
  });
});

describe('UT-1576 baselineDisplacement の 0 の判定', () => {
  it('差がどれも 0.001 未満なら null、スケールだけ違えば null でない', () => {
    expect(baselineDisplacement(tf([1, 2, 3], 10, 1), tf([1.0005, 2, 3], 10, 1), 'object')).toBeNull();
    expect(baselineDisplacement(tf([1, 2, 3], 10, 1), tf([1, 2, 3], 10, 1.01), 'site')).toEqual({ move: '0.000, 0.000, 0.000', rotate: '0.0, 0.0, 0.0', scale: '1.0, 1.0, 1.0' });
  });
});

describe('UT-1577 modeShortcuts と effectiveSpace', () => {
  it('変形は可動モデルだけ。座標系は移動・回転だけ', () => {
    expect(modeShortcuts(false)).toEqual(['move', 'rotate', 'scale', 'relocate', 'collision']);
    expect(modeShortcuts(true)).toEqual(['move', 'rotate', 'scale', 'relocate', 'deform', 'collision']);
    expect((['move', 'rotate', 'scale', 'relocate', 'deform'] as const).map((m) => effectiveSpace(m, 'site'))).toEqual(['site', 'site', 'object', 'object', 'object']);
  });
});

describe('UT-1578 プリセットと既定の値', () => {
  it('mmview2 と同じ', () => {
    expect(MOVE_PRESETS).toEqual([
      { mm: 1, label: '1mm' },
      { mm: 10, label: '1cm' },
      { mm: 100, label: '10cm' },
    ]);
    expect(ROTATE_PRESETS).toEqual([10, 1, 0.1]);
    expect(SCALE_FACTOR_PRESETS).toEqual([2, 10, 1000]);
    expect(DEFAULT_SCALE_FACTOR).toBe(1.1);
    expect(BASE_NOTICE_MS).toBe(3000);
  });
});

describe('UT-1579 nextRelocation', () => {
  it('既定・制限の切り替えで原点へ戻す・同じ制限は同じ物・切り替え', () => {
    expect(DEFAULT_RELOCATION).toEqual({ limit: 'vertical', pivot: 'origin', levelHorizontal: false, alignToFace: false });
    const a = nextRelocation(DEFAULT_RELOCATION, { pivot: 'bottom' });
    expect(a.pivot).toBe('bottom');
    expect(nextRelocation(a, { pivot: 'bottom' })).toBe(a);
    const b = nextRelocation(a, { limit: 'horizontal' });
    expect(b).toEqual({ limit: 'horizontal', pivot: 'origin', levelHorizontal: false, alignToFace: false });
    expect(nextRelocation(b, { limit: 'horizontal' })).toBe(b);
    const c = nextRelocation(b, { toggle: 'align' });
    expect(c.alignToFace).toBe(true);
    expect(nextRelocation(c, { toggle: 'level' }).levelHorizontal).toBe(true);
    expect(nextRelocation(nextRelocation(c, { toggle: 'align' }), { toggle: 'level' })).toEqual({ ...b, levelHorizontal: true });
  });
});

describe('UT-1592 操作モードのショートカットの表示名', () => {
  it('modeShortcuts が返すどのモードも ja・en の辞書に model3d.ops.mode.<id> を持つ', () => {
    for (const lang of ['ja', 'en']) {
      const dict = JSON.parse(readFileSync(join(process.cwd(), 'src', 'renderer', 'i18n', `${lang}.json`), 'utf8')) as { model3d: { ops: { mode: Record<string, string> } } };
      for (const m of modeShortcuts(true)) expect(typeof dict.model3d.ops.mode[m], `${lang}: ${m}`).toBe('string');
    }
  });
});
