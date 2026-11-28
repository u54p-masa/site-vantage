// window の口(詳細設計 §3.9)を型付きで包む。口が無ければ起動時に止める。
import type { BundleEditorBridge } from '../../shared/bridge-api.ts';

export function getBridge(win: { bundleEditor?: BundleEditorBridge }): BundleEditorBridge {
  const bridge = win.bundleEditor;
  if (bridge === undefined) throw new Error('preload の口(window.bundleEditor)がありません');
  return bridge;
}
