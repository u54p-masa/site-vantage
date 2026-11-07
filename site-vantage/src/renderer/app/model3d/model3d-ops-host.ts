// 3D モデルの操作パネルの宿の中身(詳細設計 §64.4、機能設計 §64.1)。区画と浮いた窓の両方が置き、同じ部品・同じ状態を描く(mmview2 の「宿が 2 つの姿を持つ」)。
// 選んでいる行が競合の下書きならその窓、そうでなければ操作パネル(「干渉チェック」は操作モードの 1 つとして操作パネルの中に描く。機能設計 §61.4)。
import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { Model3dSceneService } from '../../services/model3d-scene.service.ts';
import { ConflictDraftPanel } from './conflict-draft-panel.ts';
import { Model3dOpsPanel } from './model3d-ops-panel.ts';

@Component({
  selector: 'sv-model3d-ops-host',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Model3dOpsPanel, ConflictDraftPanel],
  template: `
    @if (scene.selected(); as s) {
      @if (s.conflict !== null) {
        <sv-conflict-draft-panel [row]="s" />
      } @else {
        <sv-model3d-ops-panel [row]="s" [floating]="floating()" />
      }
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; min-height: 0; }
  `,
})
export class Model3dOpsHost {
  protected readonly scene = inject(Model3dSceneService);
  /** 浮いた窓の中か(真なら操作パネルの見出しに「切り離す」を出さない)。 */
  readonly floating = input(false);
}
