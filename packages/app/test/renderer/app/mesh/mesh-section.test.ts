// mesh-section.ts の統計の行(機能設計 §16.8.2 の統計の表)。辞書は本物の ja.json を引き、文言の差し込みを確かめる。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { statsLines, type MeshStatsInfo, type Translate } from '../../../../src/renderer/app/mesh/mesh-section.ts';
import { formatDate } from '../../../../src/renderer/app/volume-panel.ts';
import type { MeshStats } from '../../../../src/shared/mesh-api.ts';

const ja = JSON.parse(readFileSync(join(process.cwd(), 'src/renderer/i18n/ja.json'), 'utf8')) as Record<string, unknown>;
const t: Translate = (key, params = {}) => {
  const v = key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], ja);
  if (typeof v !== 'string') return key;
  return v.replace(/\{(\w+)\}/g, (_, k: string) => String(params[k] ?? `{${k}}`));
};

const STATS: MeshStats = {
  points: { range: 5000, box: 4000, representatives: 3000, filled: 0 },
  faces: { initial: 20, density: 2, membrane: 6, manual: 0, filled: 0, current: 12 },
  marks: { far: 2, filled: 0, suspect: 1, pointed: 0 },
  membrane: { rounds: 2, visibleRatio: 0.8, undecidedRatio: 0.1 },
  skippedStages: [{ stage: 'holes', reason: 'noGpu' }],
  mask: { applied: true },
  skippedPanoramas: { membrane: {}, holes: { noGpu: 3 }, pointing: { panoNetwork: 1, faceTimeout: 2 } },
  depth: { value: 10, auto: true },
  durationMs: 61_400,
};
const INFO: MeshStatsInfo = {
  conditions: { voxelSize: 0.05, depth: 'auto', densityPercent: 1, distanceThreshold: 0.05, holeFill: true, opacity: 0.5, depthUsed: 10, depthAuto: true },
  datasetNames: ['mesh-room', 'DS2'],
  ranAt: '2026-11-03T10:00:00.000Z',
  variant: 'gpu',
  form: 'wsl',
};

describe('UT-2120 統計の行に飛ばしたパノラマと条件(§16.6 の値・深さ・データセットの名前・実行した日時・推論の部品の形・所要時間)を出す', () => {
  it('a 飛ばしたパノラマを使い道ごと・理由ごとの枚数で出し、無い使い道は「なし」', () => {
    const pano = statsLines(STATS, 12, 0, t, INFO).find((l) => l.startsWith('飛ばしたパノラマ'));
    const r = (k: string): string => t(`mesh.reason.${k}`);
    expect(pano).toBe(`飛ばしたパノラマ: 膜の判定 なし・穴の補完 ${r('noGpu')} 3 枚・指摘 ${r('panoNetwork')} 1 枚、${r('faceTimeout')} 2 枚`);
  });
  it('b 条件の行にボクセル・深さ(自動(10))・密度・距離・穴の補完、データセットの名前、実行した日時と推論の部品の形が出る', () => {
    const text = statsLines(STATS, 12, 0, t, INFO).join('\n');
    expect(text).toContain('条件: ボクセル 5 cm・Poisson 法の深さ 自動(10)・削る密度の下位の割合 1%・印の距離の閾値 5 cm・穴の補完 する');
    expect(text).toContain('データセット: mesh-room、DS2');
    expect(text).toContain(`実行: ${formatDate(INFO.ranAt)}・GPU を使う・WSL2`);
    expect(text).toContain('所要時間 61 秒');
  });
  it('c 深さを指定し穴の補完を切った条件、形が分からない結果', () => {
    const info: MeshStatsInfo = { ...INFO, conditions: { ...INFO.conditions, depth: 11, depthUsed: 11, depthAuto: false, holeFill: false }, form: null, variant: 'cpu' };
    const text = statsLines(STATS, 12, 0, t, info).join('\n');
    expect(text).toContain('Poisson 法の深さ 11・');
    expect(text).toContain('穴の補完 しない');
    expect(text).toContain(`実行: ${formatDate(INFO.ranAt)}・CPU のみ\n`);
  });
});
