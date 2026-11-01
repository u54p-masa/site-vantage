// renderer/app/mask-panel.ts・mask-list-panel.ts の一覧のクリックとダブルクリック・削除のボタン(詳細設計 §4.22。test-unit/app-edit-branches.yml の UT-925〜UT-927・UT-990〜UT-994)。
import '@angular/compiler';
import { signal, type WritableSignal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import { EditViewRef } from '../../../src/renderer/app/edit-view-ref.ts';
import { MaskPanel } from '../../../src/renderer/app/mask-panel.ts';
import { BundleSession } from '../../../src/renderer/services/bundle-session.service.ts';
import type { BundleSummary } from '../../../src/shared/summary.ts';
import type { ViewController } from '../../../src/renderer/view/view-controller.ts';
import { v0 } from '../edit/fixtures.ts';
import { source, tagWith, world } from './component-world.ts';

interface Exposed {
  choose(id: string): void;
  jump(id: string): void;
  remove(id: string): void;
}

/** M の対象(ds-a の 0 番)を地点 0/00000 として持つ要約。panoramas を空にすると鍵が引けない。 */
const summaryOf = (withPano: boolean): BundleSummary =>
  ({
    datasets: [{ folder: 'ds-a', position: 0 }],
    panoramas: withPano ? [{ key: '0/00000', dataset: 0, index: 0, name: '00000' }] : [],
  }) as unknown as BundleSummary;

const make = (summary: BundleSummary | null = summaryOf(true)) => {
  const w = world(v0());
  const session: Pick<BundleSession, 'summary'> = { summary: signal(summary) as WritableSignal<BundleSummary | null> };
  const controller: Pick<ViewController, 'focusVolume' | 'lookAtLatLon'> = { focusVolume: vi.fn(), lookAtLatLon: vi.fn() };
  const view = new EditViewRef();
  view.controller = controller as ViewController;
  const c = w.create(() => new MaskPanel(), [
    { provide: BundleSession, useValue: session },
    { provide: EditViewRef, useValue: view },
  ]) as unknown as Exposed;
  return { w, c, controller };
};

describe('UT-925 一覧の項目をクリックすると選択中にするだけで、表示と視点は動かさない', () => {
  it('UT-925 1・2. ボリューム・2D マスクとも選択中になり、focusVolume・lookAtLatLon を呼ばない。要約が無くても選ぶ', () => {
    const { w, c, controller } = make();
    c.choose('A');
    expect(w.edit.selection()?.id).toBe('A');
    c.choose('M');
    expect(w.edit.selection()?.id).toBe('M');
    const none = make(null);
    none.c.choose('B');
    expect(none.w.edit.selection()?.id).toBe('B');
    for (const ctl of [controller, none.controller]) {
      expect(ctl.focusVolume).not.toHaveBeenCalled();
      expect(ctl.lookAtLatLon).not.toHaveBeenCalled();
    }
  });

  it('UT-925 3. 値に無い id は選択を変えない', () => {
    const { w, c } = make();
    c.choose('A');
    c.choose('X');
    expect(w.edit.selection()?.id).toBe('A');
  });
});

describe('UT-926 一覧の項目をダブルクリックすると選択中にしたうえで、ボリュームは focusVolume、2D マスクは対象の地点の中心の方向へ lookAtLatLon', () => {
  it('UT-926 1. ボリュームは選択中にして focusVolume を値の A で 1 回呼び、lookAtLatLon は呼ばない', () => {
    const { w, c, controller } = make();
    c.jump('A');
    expect(w.edit.selection()?.id).toBe('A');
    expect(controller.focusVolume).toHaveBeenCalledTimes(1);
    expect(controller.focusVolume).toHaveBeenCalledWith(w.value().volumes.find((v) => v.id === 'A'));
    expect(controller.lookAtLatLon).not.toHaveBeenCalled();
  });

  it('UT-926 2. 2D マスクは選択中にして lookAtLatLon("0/00000", 15, 35) を 1 回呼び、focusVolume は呼ばない', () => {
    const { w, c, controller } = make();
    c.jump('M');
    expect(w.edit.selection()?.id).toBe('M');
    expect(controller.lookAtLatLon).toHaveBeenCalledTimes(1);
    expect(controller.lookAtLatLon).toHaveBeenCalledWith('0/00000', 15, 35);
    expect(controller.focusVolume).not.toHaveBeenCalled();
  });

  it('UT-926 3. 鍵が引けない 2D マスクは選ぶだけ、要約が無い・値に無い id は何もしない', () => {
    const noKey = make(summaryOf(false));
    noKey.c.jump('M');
    expect(noKey.w.edit.selection()?.id).toBe('M');
    const none = make(null);
    none.c.jump('A');
    expect(none.w.edit.selection()).toBeNull();
    const unknown = make();
    unknown.c.jump('X');
    expect(unknown.w.edit.selection()).toBeNull();
    for (const ctl of [noKey.controller, none.controller, unknown.controller]) {
      expect(ctl.focusVolume).not.toHaveBeenCalled();
      expect(ctl.lookAtLatLon).not.toHaveBeenCalled();
    }
  });
});

describe('UT-927 一覧の行はクリックで choose、ダブルクリックで jump を出し、枠はそれぞれを choose・jump へつなぐ', () => {
  it('UT-927 1・2', () => {
    const row = tagWith(source('mask-list-panel.ts'), `[attr.data-testid]="'mask-' + item.id"`);
    expect(row).toContain('(click)="choose.emit(item.id)"');
    expect(row).toContain('(dblclick)="jump.emit(item.id)"');
    const list = tagWith(source('mask-panel.ts'), '<be-mask-list-panel');
    expect(list).toContain('(choose)="choose($event)"');
    expect(list).toContain('(jump)="jump($event)"');
  });
});

describe('UT-990 一覧の削除のボタンを押すとそのマスクを確かめずに消し、取り消しで戻せる', () => {
  it('UT-990 1〜3. ボリューム A・2D マスク M を消し、取り消すと M が戻る', () => {
    const { w, c } = make();
    c.remove('A');
    expect(w.value().volumes.map((v) => v.id)).toEqual(['B']);
    expect(w.value().masks2d.map((m) => m.id)).toEqual(['M']);
    c.remove('M');
    expect(w.value().masks2d).toEqual([]);
    expect(w.edit.undo()).toBe(true);
    expect(w.value().masks2d.map((m) => m.id)).toEqual(['M']);
    expect(w.value().volumes.map((v) => v.id)).toEqual(['B']);
  });
});

describe('UT-991 一覧の削除のボタンで他の項目を消しても選択は変わらず、表示と視点は動かさない', () => {
  it('UT-991 1〜4', () => {
    const { w, c, controller } = make();
    c.choose('B');
    c.remove('M');
    expect(w.edit.selection()?.id).toBe('B');
    c.remove('B');
    expect(w.edit.selection()).toBeNull();
    const before = w.setValues.length;
    c.remove('X');
    expect(w.setValues.length).toBe(before);
    expect(controller.focusVolume).not.toHaveBeenCalled();
    expect(controller.lookAtLatLon).not.toHaveBeenCalled();
  });
});

describe('UT-992 読むだけのときは一覧の削除のボタンを押せず、押しても消さない', () => {
  it('UT-992 1. ボタンは読むだけのとき disabled', () => {
    const button = tagWith(source('mask-list-panel.ts'), `[attr.data-testid]="'mask-remove-' + item.id"`);
    expect(button).toContain('[disabled]="edit.readOnly()"');
  });

  it('UT-992 2. 読むだけのときに A を消しても値は変わらない', () => {
    const { w, c } = make();
    w.edit.readOnly.set(true);
    c.remove('A');
    expect(w.value().volumes.map((v) => v.id)).toEqual(['A', 'B']);
    expect(w.setValues).toEqual([]);
  });
});

describe('UT-993 一覧の削除のボタンはクリック・ダブルクリック・キーを行へ伝えずに remove を出し、マスクの枠は remove へつなぐ', () => {
  it('UT-993 1〜3', () => {
    const src = source('mask-list-panel.ts');
    const button = tagWith(src, `[attr.data-testid]="'mask-remove-' + item.id"`);
    expect(button).toContain('(click)="$event.stopPropagation(); remove.emit(item.id)"');
    expect(button).toContain('(dblclick)="$event.stopPropagation()"');
    expect(button).toContain('(keydown)="$event.stopPropagation()"');
    expect(button).toContain(`[title]="i18n.t('maskList.remove')"`);
    expect(button).toContain(`[attr.aria-label]="i18n.t('maskList.remove')"`);
    expect(src.slice(src.indexOf(button) + button.length)).toMatch(/^\s*<svg class="trash"/);
    const list = tagWith(source('mask-panel.ts'), '<be-mask-list-panel');
    expect(list).toContain('(remove)="remove($event)"');
    const row = src.indexOf(`[attr.data-testid]="'mask-' + item.id"`);
    const at = src.indexOf(`[attr.data-testid]="'mask-remove-' + item.id"`);
    expect(row).toBeLessThan(at);
    // 追加のボタンは枠の一番上(一覧の行より前)に置く。
    expect(src.indexOf('data-testid="add-volume"')).toBeLessThan(row);
    expect(src.indexOf('data-testid="add-mask2d"')).toBeLessThan(row);
  });
});

describe('UT-994 一覧の行は button を入れ子にしない形でキーでも選べ、削除のボタンはカーソルを載せた項目と選択中の項目にだけ見える', () => {
  it('UT-994 1〜3', () => {
    const src = source('mask-list-panel.ts');
    const row = tagWith(src, `[attr.data-testid]="'mask-' + item.id"`);
    expect(row.startsWith('<div')).toBe(true);
    expect(row).toContain('role="button"');
    expect(row).toContain('tabindex="0"');
    expect(row).toContain('(keydown.enter)="choose.emit(item.id)"');
    expect(row).toContain('(keydown.space)="$event.preventDefault(); choose.emit(item.id)"');
    expect(src).toMatch(/\.remove \{[^}]*visibility: hidden;/);
    expect(src).toContain('.item:hover .remove, .item.selected .remove { visibility: visible; }');
    expect(src).toContain(`grid-template-areas: 'kind name process remove' 'kind range range range';`);
  });
});
