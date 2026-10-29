// renderer/services/reader-port-receiver.service.ts(詳細設計 §3.9。test-unit/app-renderer.yml の UT-W130)。
import { describe, expect, it } from 'vitest';
import { ReaderPortReceiver, type PortMessageEvent, type PortWindow } from '../../../src/renderer/services/reader-port-receiver.service.ts';
import { READER_PORT_MESSAGE } from '../../../src/shared/bridge-api.ts';

describe('UT-W130 ReaderPortReceiver は送り手が自分の window でオリジンが app://bundle-editor、型の印と世代が合う port だけを受ける', () => {
  it('UT-W130 a〜e', async () => {
    let listener: ((e: PortMessageEvent) => void) | null = null;
    const win: PortWindow = { addEventListener: (_t, l) => (listener = l) };
    const receiver = new ReaderPortReceiver(win);
    const got: string[] = [];
    void receiver.waitFor(2).then((p) => got.push((p as unknown as { label: string }).label));
    const port = (label: string) => ({ label }) as unknown as MessagePort;
    const send = (label: string, e: Partial<PortMessageEvent>) =>
      listener!({ source: win, origin: 'app://bundle-editor', data: { type: READER_PORT_MESSAGE, generation: 2 }, ports: [port(label)], ...e });
    send('b', { source: {} });
    send('c', { origin: 'app://other' });
    send('d', { data: { generation: 2 } });
    send('e', { data: { type: READER_PORT_MESSAGE, generation: 1 } });
    send('a', {});
    await new Promise((r) => setTimeout(r, 0));
    expect(got).toEqual(['a']);
  });

  it('UT-W130 f〜h 先に届いた port・data がオブジェクトでない・port が無い', async () => {
    let listener: ((e: PortMessageEvent) => void) | null = null;
    const win: PortWindow = { addEventListener: (_t, l) => (listener = l) };
    const receiver = new ReaderPortReceiver(win);
    const port = (label: string) => ({ label }) as unknown as MessagePort;
    const send = (data: unknown, ports: MessagePort[]) => listener!({ source: win, origin: 'app://bundle-editor', data, ports });
    send(null, [port('g1')]);
    send('reader-port', [port('g2')]);
    send({ type: READER_PORT_MESSAGE, generation: 3 }, []);
    send({ type: READER_PORT_MESSAGE, generation: 3 }, [port('f')]);
    const label = (p: MessagePort) => (p as unknown as { label: string }).label;
    expect(label(await receiver.waitFor(3))).toBe('f');
    // 受け取った port は 1 度だけ渡す(2 度目の waitFor は次に届くものを待つ)
    const later = receiver.waitFor(3);
    send({ type: READER_PORT_MESSAGE, generation: 3 }, [port('next')]);
    expect(label(await later)).toBe('next');
  });
});
