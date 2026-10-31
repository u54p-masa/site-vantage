// renderer/view/view-controller.ts のカーソルを決める所(詳細設計 §4.27。test-unit/app-edit-draft.yml の UT-716)。
// 決め方は edit-look.ts の純粋な関数 editCursor に切り出してあり、ViewController はそれを 1 か所で呼ぶだけ(原文で確かめる)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROTATE_CURSOR, editCursor } from '../../../src/renderer/edit/edit-look.ts';

describe('UT-716 カーソルは回転のハンドル > マーカー > 既定の順に 1 か所で決める', () => {
  it('UT-716 1・2. 4 通り', () => {
    const rows = { a: editCursor(true, true), b: editCursor(true, false), c: editCursor(false, true), d: editCursor(false, false) };
    expect(rows).toEqual({ a: ROTATE_CURSOR, b: ROTATE_CURSOR, c: 'pointer', d: '' });
    expect(new Set(Object.values(rows))).toEqual(new Set([ROTATE_CURSOR, 'pointer', '']));
  });

  it('UT-716 ViewController はカーソルを editCursor の 1 か所でだけ書く', () => {
    const src = readFileSync(join(process.cwd(), 'packages/app/src/renderer/view/view-controller.ts'), 'utf8');
    const writes = [...src.matchAll(/style\.cursor\s*=\s*([^;]+);/g)].map((m) => m[1]!.trim());
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatch(/^editCursor\(/);
  });
});
