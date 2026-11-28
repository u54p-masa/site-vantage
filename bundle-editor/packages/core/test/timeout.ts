// 試験の中に書く制限の時間に掛ける倍率(詳細設計 §1.3)。カバレッジの計測は試験を遅くするので、
// vitest.config.ts が --coverage のときだけ倍率を BE_TIMEOUT_SCALE で渡す。カバレッジ無しでは 1 倍。
// 既定の制限(5 秒)は vitest.config.ts が延ばすので、ここを通すのは試験の中で数を書いた制限だけでよい。
export function timeout(ms: number): number {
  return ms * Number(process.env['BE_TIMEOUT_SCALE'] ?? '1');
}
