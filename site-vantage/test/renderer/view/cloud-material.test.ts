// 点の材質と色の管理(詳細設計 §1.5・§5.6)。
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Scene } from 'three';
import { describe, expect, it } from 'vitest';
import { CLOUD_FRAGMENT_SHADER, createCloudMaterial, createSharedUniforms } from '../../../src/renderer/view/cloud-material.ts';
import { CloudView } from '../../../src/renderer/view/cloud-view.ts';

describe('cloud-material', () => {
  it('UT-252 シェーダは modelViewMatrix を使い、固定 px と頂点の色だけを持つ', () => {
    const shared = createSharedUniforms();
    const material = createCloudMaterial(shared);
    const vs = material.vertexShader;
    expect(vs).toContain('projectionMatrix * modelViewMatrix * vec4(position, 1.0)');
    expect(vs).not.toMatch(/\bmodelMatrix\b/);
    expect(vs).not.toMatch(/\bviewMatrix\b/);
    expect(material.vertexColors).toBe(true);
    // uniform は固定 px と画素比だけで、クロップ・プレビュー・強調を持たない。
    expect([...(vs + CLOUD_FRAGMENT_SHADER).matchAll(/uniform\s+\w+\s+(\w+)/g)].map((m) => m[1])).toEqual(['uFixedPx', 'uPixelRatio']);
    expect(Object.keys(material.uniforms)).toEqual(['uFixedPx', 'uPixelRatio']);
    expect(vs + CLOUD_FRAGMENT_SHADER).not.toMatch(/crop|preview|highlight/i);
    // 全ノードで共有し、設定で変えられる。
    expect(material.uniforms).toBe(shared);
    const view = new CloudView(new Scene(), { loadNode: () => new Promise(() => undefined), loadProxy: () => new Promise(() => undefined) }, { stats: () => undefined, changed: () => undefined });
    view.setPointSize(5);
    expect(view.sharedUniforms.uFixedPx.value).toBe(5);
    material.dispose();
  });

  it('UT-253 色の管理を切る', () => {
    const dir = join(process.cwd(), 'src/renderer/view');
    const sources = readdirSync(dir).filter((f) => f.endsWith('.ts')).map((f) => readFileSync(join(dir, f), 'utf8'));
    expect(sources.some((s) => s.includes('ColorManagement.enabled = false'))).toBe(true);
  });
});
