// 部品からビューの制御へ届く口(Viewport が作った ViewController を入れる)と、一覧の項目に載せたマスク。
import { Injectable, signal } from '@angular/core';
import type { ViewController } from '../view/view-controller.ts';

@Injectable({ providedIn: 'root' })
export class EditViewRef {
  controller: ViewController | null = null;
  readonly hoverId = signal<string | null>(null);
}
