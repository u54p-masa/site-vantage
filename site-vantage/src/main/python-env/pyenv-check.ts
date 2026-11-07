// 導入の前の uv の点検(詳細設計 §66.4)。uv --version が時間のうちに終了コード 0 で返れば使えるとする。
// 起こせない・0 以外・時間切れは noUv にし、例外を外へ出さない。版の値は見ない(開発の PATH の uv は版を問わないため)。

/** uv --version を待つ上限(ミリ秒)。 */
export const UV_CHECK_TIMEOUT_MS = 10_000;

/** 子を起こして終わりを待つ口(install-check.ts の RunLike の部分)。起こせなければ reject。 */
export type UvCheckRun = (command: string, args: readonly string[]) => Promise<{ readonly status: number | null }>;

export async function checkUv(input: { readonly uv: string; readonly run: UvCheckRun; readonly timeoutMs?: number }): Promise<'noUv' | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), input.timeoutMs ?? UV_CHECK_TIMEOUT_MS);
  });
  try {
    const r = await Promise.race([input.run(input.uv, ['--version']), timeout]);
    return r !== null && r.status === 0 ? null : 'noUv';
  } catch {
    return 'noUv';
  } finally {
    clearTimeout(timer);
  }
}
