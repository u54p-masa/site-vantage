// 編集の試験の基準の値 V0(test-unit/app-edit.yml の冒頭)と、辞書から文言を引く t。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Mask2d, Volume } from '@bundle-editor/core/geometry';
import type { ProjectValue } from '../../../src/renderer/edit/mask-ops.ts';

export const A: Volume = {
  id: 'A',
  name: 'A',
  shape: { type: 'rect', center: [0, 0], width: 4, depth: 2, rotationDeg: 0 },
  zBottom: 0,
  zTop: 2,
  pointCloud: { method: 'cut', strengthCm: 5, fillColor: '#808080' },
  panorama: { method: 'gaussian', strengthDeg: 1, fillColor: '#808080' },
};

export const B: Volume = {
  id: 'B',
  name: 'B',
  shape: {
    type: 'polygon',
    points: [
      [0, 0],
      [2, 0],
      [2, 2],
      [0, 2],
    ],
  },
  zBottom: 0,
  zTop: 1,
  pointCloud: { method: 'cut', strengthCm: 5, fillColor: '#808080' },
  panorama: { method: 'gaussian', strengthDeg: 1, fillColor: '#808080' },
};

export const M: Mask2d = { id: 'M', target: { dataset: 'ds-a', index: 0 }, shape: { type: 'rect', latMin: 10, latMax: 20, lonMin: 30, lonMax: 40 }, panorama: { method: 'gaussian', strengthDeg: 1, fillColor: '#808080' } };

export function v0(): ProjectValue {
  return {
    version: 3,
    source: { fileName: 's.bundle', size: 10, serial: '1' },
    volumes: [A, B],
    masks2d: [M],
    export: { occlusion: { marginPx: 3 }, x: 1 },
  };
}

/** 深く凍結する。 */
export function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}

const dict = JSON.parse(readFileSync(join(process.cwd(), 'packages/bundle-editor-app/src/renderer/i18n/ja.json'), 'utf8')) as Record<string, unknown>;

/** I18nService の interpolate と同じ {name} の差し込み(i18n.service.ts は Angular の transloco を読むので試験から import しない)。 */
const interpolate = (text: string, params: Readonly<Record<string, unknown>>): string =>
  text.replace(/\{(\w+)\}/g, (whole, name: string) => (name in params ? String(params[name]) : whole));

/** 実物の辞書から文言を引く(I18nService.t と同じ差し込み)。 */
export function t(key: string, params: Readonly<Record<string, unknown>> = {}): string {
  const raw = key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], dict);
  return interpolate(typeof raw === 'string' ? raw : key, params);
}

export const near = (a: number, b: number): boolean => Math.abs(a - b) <= 1e-9;
