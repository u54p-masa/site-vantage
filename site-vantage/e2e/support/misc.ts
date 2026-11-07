// 領域 E(3D モデル・干渉チェック・スペースクリア・トップバー・メイン画面)の E2E の補助(2026-11-08)。
import type { PickProbe } from '../../src/shared/test-probe.ts';
import type { AppHandle } from './app.ts';

/** 点群に当たる canvas の点(canvas の左上からの px)を格子で探す。「3D モデルを追加」は当たりの点が要る(当たらないと押せない)。 */
export async function findCloudPixel(a: AppHandle): Promise<{ x: number; y: number }> {
  const box = (await a.testId('view-canvas').boundingBox())!;
  for (let gy = 1; gy < 10; gy++) {
    for (let gx = 1; gx < 10; gx++) {
      const x = Math.round((box.width * gx) / 10);
      const y = Math.round((box.height * gy) / 10);
      const hit = (await a.page.evaluate(([px, py]) => (globalThis as unknown as { __siteVantageTestRenderer: { pickAt(x: number, y: number): unknown } }).__siteVantageTestRenderer.pickAt(px!, py!), [x, y])) as PickProbe | null;
      if (hit?.kind === 'cloud') return { x, y };
    }
  }
  throw new Error('点群に当たる位置が見つかりません');
}

/**
 * 配置ダイアログの位置の欄(place-pos-x / -y / -z)へ値を入れる。
 * 右クリックのメニューの「原点を合わせて読込」(view-menu-load-origin)は 2026-11-07 に廃止したので、
 * 「3D モデルを追加」(view-menu-load)で当たりの点に置くダイアログを開き、この補助で原点などへ置き直す。
 */
export async function setPlacePosition(a: AppHandle, p: { x: number; y: number; z: number }): Promise<void> {
  for (const axis of ['x', 'y', 'z'] as const) {
    const input = a.testId(`place-pos-${axis}`);
    await input.fill(String(p[axis]));
    await input.dispatchEvent('change');
  }
}

/** 選んだモデルの操作パネルで操作モード「干渉チェック」を選ぶ(ショートカットの末尾。パネルが狭くて 2 行以上になっていれば全部の行を見せてから押す。ロックは外しておく)。 */
export async function openCollisionMode(a: AppHandle): Promise<void> {
  await a.testId('model3d-mode-collision').waitFor({ state: 'attached' });
  const expand = a.testId('model3d-mode-expand');
  if ((await expand.count()) > 0 && (await expand.getAttribute('aria-expanded')) !== 'true') await expand.click();
  await a.testId('model3d-mode-collision').click();
  await a.testId('model-collision').waitFor();
}
