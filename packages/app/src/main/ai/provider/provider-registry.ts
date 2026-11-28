// 推論の口の実装の表と、設定の種類から 1 つを作る createProvider(詳細設計 §15.17.1・§15.17.5)。
// これを import してよいのは main/main.ts の配線だけ。実装を足すときは PROVIDERS に 1 行足す(ai-service.ts・幾何・写し・保存・renderer は変えない)。
import { type LocalContext, createLocalProvider } from './local-provider.ts';
import type { InferenceProvider, LocalAdmin, ProviderKind } from './inference-provider.ts';

/** 実装を作る材料。今は local の材料だけ(remote を足すタスクで資格情報などの材料を足す)。 */
export type ProviderContext = LocalContext;

/** 作った口と、在れば導入・token の管理。AiService はこの 2 つだけを受ける。 */
export interface ProviderBundle {
  readonly provider: InferenceProvider;
  readonly admin: LocalAdmin | null;
}

export type ProviderFactory = (ctx: ProviderContext) => ProviderBundle;

/** 実装の表(種類 → 作り方)。 */
export const PROVIDERS: Readonly<Record<ProviderKind, ProviderFactory>> = {
  local: (ctx) => {
    const { provider, admin } = createLocalProvider(ctx);
    return { provider, admin };
  },
};

/** 既定の種類。設定の種類が無い・表に無いときに使う。 */
export const DEFAULT_PROVIDER: ProviderKind = 'local';

/** 設定の aiLabel.provider から 1 つ作る。表に無い種類は local にする。 */
export function createProvider(kind: string | undefined, ctx: ProviderContext, table: Readonly<Record<string, ProviderFactory>> = PROVIDERS): ProviderBundle {
  const factory = kind !== undefined && Object.hasOwn(table, kind) ? table[kind] : undefined;
  return (factory ?? table[DEFAULT_PROVIDER] ?? PROVIDERS[DEFAULT_PROVIDER])(ctx);
}
