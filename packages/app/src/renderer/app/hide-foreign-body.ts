// 操作パネルの宿(埋め込み・浮いた窓)に、よそのセッションの中身(HideForeignSession.body)を置く部品(詳細設計 §62.28.7)。
// 置き方は客の属性の欄(placeGuestAttributes。§62.28.2)と同じく ViewContainerRef で作る。よそのセッションが替われば作り直し、無ければ空にする。
import { ChangeDetectionStrategy, Component, ViewContainerRef, effect, inject, untracked, viewChild } from '@angular/core';
import { HideVolumeService } from '../services/hide-volume.service.ts';
import { placeGuestAttributes } from './hide-volume-ops-panel.ts';

@Component({
  selector: 'sv-hide-foreign-body',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<ng-container #foreignBody />`,
  styles: `
    :host { display: contents; }
  `,
})
export class HideForeignBody {
  readonly #hide = inject(HideVolumeService);
  private readonly foreignBody = viewChild('foreignBody', { read: ViewContainerRef });

  constructor() {
    // 置き場は自分のテンプレートにあり、よそのセッションが替われば作り直す(ops-panel の客の部品と同じ置き方。§62.28.2)。
    effect(() => {
      const host = this.foreignBody() ?? null;
      const type = this.#hide.foreign()?.body ?? null;
      untracked(() => placeGuestAttributes(host, type));
    });
  }
}
