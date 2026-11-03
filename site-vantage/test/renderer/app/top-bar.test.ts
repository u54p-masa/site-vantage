// top-bar.ts のオフラインの印のツールチップ(機能設計 §7.15.6)。
import { describe, expect, it } from 'vitest';
import { offlineTooltipText } from '../../../src/renderer/app/top-bar.ts';

const t = (key: string, params: Readonly<Record<string, unknown>> = {}): string => (Object.keys(params).length === 0 ? key : `${key}${JSON.stringify(params)}`);

describe('トップバーのオフラインの印', () => {
  it('ツールチップは理由と最後にオンラインだった時刻。時刻が無ければその旨、オンラインなら空', () => {
    const at = new Date(2026, 10, 3, 10, 42).getTime();
    expect(offlineTooltipText(t, 'unreachable', at)).toBe(`offline.reason.unreachable offline.lastOnline${JSON.stringify({ time: new Date(at).toLocaleString() })}`);
    expect(offlineTooltipText(t, 'notLoggedIn', null)).toBe('offline.reason.notLoggedIn offline.neverOnline');
    expect(offlineTooltipText(t, null, at)).toBe('');
  });
});
