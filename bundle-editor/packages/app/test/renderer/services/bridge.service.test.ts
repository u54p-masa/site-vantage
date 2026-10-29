// renderer/services/bridge.service.ts(詳細設計 §3.9。test-unit/app-renderer.yml の UT-W134)。
import { describe, expect, it } from 'vitest';
import { getBridge } from '../../../src/renderer/services/bridge.service.ts';
import type { BundleEditorBridge } from '../../../src/shared/bridge-api.ts';

describe('UT-W134 window の口(bundleEditor)が無ければ起動時に止め、あればそのまま返す', () => {
  it('UT-W134 a・b', () => {
    const bridge = {} as BundleEditorBridge;
    expect(getBridge({ bundleEditor: bridge })).toBe(bridge);
    expect(() => getBridge({})).toThrow('preload の口(window.bundleEditor)がありません');
  });
});
