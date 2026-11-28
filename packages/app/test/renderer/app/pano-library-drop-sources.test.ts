// ライブラリのドロップの置き場所を拾う口の配線の原文(詳細設計 §14.6.3・§21.4.4、機能設計 §13.11.2・§20.3.5。単体試験仕様 test-unit/model3d-input.yml)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (p: string): string => readFileSync(join(process.cwd(), 'src/renderer', p), 'utf8');

describe('UT-1566 Viewport のドロップは置き場所を controller.groundPickAt で拾い(パノラマの表示では奥行きの画像の面)、当たりが無ければ点を渡さず、当たりの手がかりを同じ点から作る', () => {
  it('drop の原文', () => {
    const v = read('app/viewport.ts');
    const drop = v.slice(v.indexOf('  protected drop(e: DragEvent): void {'));
    const body = drop.slice(0, drop.indexOf('\n  }\n'));
    expect(body).toContain('const hit = this.controller()?.groundPickAt(x, y) ?? null;');
    expect(body).not.toContain('pickAt(x, y)');
    expect(body).toContain('this.#placeFromLibrary(id, hit === null ? null : { x: hit.point[0], y: hit.point[1], z: hit.point[2] }, hit === null ? undefined : this.#dropHint(x, y, hit));');
    // ドロップを受ける条件はパノラマの表示でも同じ canPlace だけ(パノラマの表示で弾かない)。
    expect(v).toContain('if (!this.canPlace() || !(e.dataTransfer?.types.includes(LIBRARY_ITEM_DRAG_TYPE) ?? false)) return;');
    expect(body).toContain("if (!this.canPlace() || id === '') return;");
  });
});
