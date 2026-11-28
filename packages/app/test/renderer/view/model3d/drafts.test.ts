// drafts.ts(詳細設計 §14.8.3)。
import { describe, expect, it } from 'vitest';
import { countDrafts, draftKey, EMPTY_DRAFTS, putDrafts, takeDrafts, type DraftEntry } from '../../../../src/renderer/view/model3d/drafts.ts';
import type { PlacementInput } from '../../../../src/shared/model3d-api.ts';

const content = (title: string): PlacementInput => ({ title, description: '', position: { x: 0, y: 0, z: 0 }, quaternion: { x: 0, y: 0, z: 0, w: 1 }, attributes: [], held: {} });
const entry = (title: string): DraftEntry => ({ version: 'v1', content: content(title) });

describe('drafts', () => {
  it('UT-1386 drafts の表は鍵ごとに入れ・取り出し・数える', () => {
    const us1 = draftKey('https://u', 1);
    let t = putDrafts(EMPTY_DRAFTS, us1, [
      ['a', entry('A')],
      ['b', entry('B')],
    ]);
    t = putDrafts(t, draftKey('https://u', 2), [['c', entry('C')]]);
    t = putDrafts(t, draftKey('https://u2', 1), [['d', entry('D')]]);
    expect(countDrafts(t)).toBe(4);
    const taken = takeDrafts(t, us1);
    expect([...taken.drafts!.keys()]).toEqual(['a', 'b']);
    expect(countDrafts(taken.table)).toBe(2);
    expect(takeDrafts(taken.table, us1).drafts).toBeNull();
    // 入れ直しは置き換え。
    const mutable = entry('A2') as { version: string; content: PlacementInput & { title: string } };
    let t2 = putDrafts(taken.table, us1, [['a', entry('A')]]);
    t2 = putDrafts(t2, us1, [['a', mutable]]);
    expect(countDrafts(t2)).toBe(3);
    // 渡した値を変えても表の中身が変わらない。
    mutable.content.title = 'changed';
    mutable.version = 'vx';
    expect(takeDrafts(t2, us1).drafts!.get('a')).toEqual({ version: 'v1', content: content('A2') });
    // 空の入れは表を変えない。
    expect(putDrafts(t2, draftKey('https://z', 9), [])).toBe(t2);
  });
});
