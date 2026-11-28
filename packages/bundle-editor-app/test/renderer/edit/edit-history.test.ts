// renderer/edit/edit-history.ts(詳細設計 §4.26・§2.11。test-unit/app-edit.yml の UT-604)。
import { describe, expect, it } from 'vitest';
import { EditHistory, type HistoryEntry } from '../../../src/renderer/edit/edit-history.ts';

const h = (n: number): HistoryEntry => ({ before: { volumes: [], masks2d: [] }, after: { volumes: [], masks2d: [] } });
const entries = Array.from({ length: 202 }, (_, i) => h(i));

describe('UT-604 EditHistory は push でやり直しを捨て、200 操作を超えると古いものから捨て、clear で空にする', () => {
  it('UT-604 1〜4', () => {
    const [, h1, h2, h3] = entries as [HistoryEntry, HistoryEntry, HistoryEntry, HistoryEntry];
    const a = new EditHistory();
    a.push(h1);
    a.push(h2);
    expect(a.undo()?.before).toBe(h2.before);
    expect(a.undo()?.before).toBe(h1.before);
    expect(a.undo()).toBeNull();
    expect(a.redo()?.after).toBe(h1.after);
    // b. h1 を戻した後(h1 をやり直した状態)で h3 を足すと、h2 は捨てる。
    a.push(h3);
    expect(a.redo()).toBeNull();

    const c = new EditHistory();
    for (let i = 1; i <= 200; i++) c.push(entries[i]!);
    const got: (HistoryEntry | null)[] = [];
    for (let i = 0; i < 201; i++) got.push(c.undo());
    expect(got.slice(0, 200).every((e) => e !== null)).toBe(true);
    expect(got[200]).toBeNull();

    const d = new EditHistory();
    for (let i = 1; i <= 201; i++) d.push(entries[i]!);
    const back: (HistoryEntry | null)[] = [];
    for (let i = 0; i < 201; i++) back.push(d.undo());
    expect(back[199]?.before).toBe(entries[2]!.before);
    expect(back[200]).toBeNull();

    d.clear();
    expect(d.undo()).toBeNull();
    expect(d.redo()).toBeNull();
  });
});
