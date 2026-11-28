// ProjectReveal(詳細設計 §63.7.2)。偽のスクロールの関数に、部品が渡す出来事を順に渡し、スクロールした行と回数を見る。
import { describe, expect, it } from 'vitest';
import { ProjectReveal } from '../../../src/renderer/app/project-reveal.ts';

function make() {
  const scrolled: string[] = [];
  const reveal = new ProjectReveal((id) => void scrolled.push(id));
  return { reveal, scrolled };
}

describe('ProjectReveal', () => {
  it('UT-8664 最初の実行と revealSerial が進んだときに選んだ行をスクロールし、選んだ行が null ならスクロールしない', () => {
    const { reveal, scrolled } = make();
    reveal.reveal('r1');
    expect(scrolled).toEqual(['r1']);
    reveal.selectionChanged('r2');
    reveal.reveal('r2');
    expect(scrolled).toEqual(['r1', 'r2']);
    const c = make();
    c.reveal.reveal(null);
    c.reveal.reveal(null);
    expect(c.scrolled).toEqual([]);
  });

  it('UT-8665 ツリーの高さが 0 か未観測から正に変わったら区画を出したとみなしてスクロールし、正から正への変化では入れた行がまだ選んだ行のときだけ入れ直す', () => {
    // a. 見せる要求なしで未観測から 120
    const a = make();
    a.reveal.resized(120, 'r1');
    expect(a.scrolled).toEqual(['r1']);
    // b. 0 → 0 → 120
    const b = make();
    b.reveal.resized(0, 'r1');
    b.reveal.resized(0, 'r1');
    expect(b.scrolled).toEqual([]);
    b.reveal.resized(120, 'r1');
    expect(b.scrolled).toEqual(['r1']);
    // c. 120 → 選んだ行が同じ r1 のまま変化の通知 → 200
    const c = make();
    c.reveal.resized(120, 'r1');
    c.reveal.selectionChanged('r1');
    c.reveal.resized(200, 'r1');
    expect(c.scrolled).toEqual(['r1', 'r1']);
    // d. 選んだ行 null で 0 → 120 → 200
    const d = make();
    d.reveal.resized(0, null);
    d.reveal.resized(120, null);
    d.reveal.resized(200, null);
    expect(d.scrolled).toEqual([]);
  });

  it('UT-8666 利用者の操作(wheel・pointerdown・touchstart・keydown の 4 通り)の後は高さが変わっても入れ直さず、次の見せる要求でまた入れる', () => {
    for (const event of ['wheel', 'pointerdown', 'touchstart', 'keydown']) {
      const { reveal, scrolled } = make();
      reveal.resized(120, 'r1');
      reveal.userActed();
      reveal.resized(200, 'r1');
      expect(scrolled, event).toEqual(['r1']);
      reveal.reveal('r1');
      reveal.resized(260, 'r1');
      expect(scrolled, event).toEqual(['r1', 'r1', 'r1']);
    }
  });

  it('UT-8667 入れた後に選んだ行が別の行に替わったら、元の行に戻っても入れ直さない', () => {
    const { reveal, scrolled } = make();
    reveal.resized(120, 'A');
    reveal.selectionChanged('B');
    reveal.selectionChanged('A');
    reveal.resized(200, 'A');
    expect(scrolled).toEqual(['A']);
  });
});
