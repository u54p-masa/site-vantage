// 編集のサービスの試験の偽物(要求の口は edit-ports.ts の MaskRequests・ExportBridge の型から導出し、実物に無い口を生やさない)。
// 要求ごとに応答を外から決められるよう、保留の Promise を記録する。
import type { CountProgress, ExportBridge, ExportEvent, MaskRequests } from '../../../src/renderer/services/edit-ports.ts';

export interface Pending<A, V> {
  readonly args: A;
  readonly signal: AbortSignal;
  resolve(value: V): void;
  reject(error: unknown): void;
}

type ArgsOf<K extends keyof MaskRequests> = Parameters<MaskRequests[K]>[0];
type ValueOf<K extends keyof MaskRequests> = Awaited<ReturnType<MaskRequests[K]>>;

export interface FakeRequests {
  readonly requests: MaskRequests;
  readonly overlay: Pending<ArgsOf<'overlay'>, ValueOf<'overlay'>>[];
  readonly preview: Pending<ArgsOf<'preview'>, ValueOf<'preview'>>[];
  readonly count: (Pending<ArgsOf<'count'>, void> & { progress(p: CountProgress): void })[];
  readonly checkOutput: Pending<ArgsOf<'checkOutput'>, ValueOf<'checkOutput'>>[];
  readonly cloudPreview: Pending<ArgsOf<'cloudPreview'>, ValueOf<'cloudPreview'>>[];
}

export function fakeRequests(): FakeRequests {
  const f: FakeRequests = {
    overlay: [],
    preview: [],
    count: [],
    checkOutput: [],
    cloudPreview: [],
    requests: {
      overlay: (args, signal) => new Promise((resolve, reject) => f.overlay.push({ args, signal, resolve, reject })),
      preview: (args, signal) => new Promise((resolve, reject) => f.preview.push({ args, signal, resolve, reject })),
      count: (args, options) =>
        new Promise((resolve, reject) => f.count.push({ args, signal: options.signal, resolve, reject, progress: options.onProgress })),
      checkOutput: (args) => new Promise((resolve, reject) => f.checkOutput.push({ args, signal: new AbortController().signal, resolve, reject })),
      cloudPreview: (args, signal) => new Promise((resolve, reject) => f.cloudPreview.push({ args, signal, resolve, reject })),
    },
  };
  return f;
}

export interface FakeExporter {
  readonly exporter: ExportBridge;
  readonly calls: { readonly name: keyof ExportBridge; readonly args: readonly unknown[] }[];
  emit(event: ExportEvent): void;
}

/** 書き出しの口の偽物。応答は overrides で決める。 */
export function fakeExporter(overrides: Partial<ExportBridge> = {}): FakeExporter {
  const calls: FakeExporter['calls'] = [];
  let listener: ((event: ExportEvent) => void) | null = null;
  const record =
    <K extends keyof ExportBridge>(name: K, fallback: ExportBridge[K]) =>
    (...args: unknown[]) => {
      calls.push({ name, args });
      return ((overrides[name] ?? fallback) as (...a: unknown[]) => unknown)(...args);
    };
  const exporter: ExportBridge = {
    nodeStatus: record('nodeStatus', async () => ({ ok: true })) as ExportBridge['nodeStatus'],
    exportOutputDialog: record('exportOutputDialog', async () => null) as ExportBridge['exportOutputDialog'],
    exportConfirmOverwrite: record('exportConfirmOverwrite', async () => true) as ExportBridge['exportConfirmOverwrite'],
    exportStart: record('exportStart', async () => 'started' as const) as ExportBridge['exportStart'],
    exportAbort: record('exportAbort', async () => undefined) as ExportBridge['exportAbort'],
    onExportEvent: (l) => {
      listener = l;
      return () => {
        listener = null;
      };
    },
  };
  return { exporter, calls, emit: (e) => listener?.(e) };
}

export const aborted = { code: 'ABORTED', params: {} };
