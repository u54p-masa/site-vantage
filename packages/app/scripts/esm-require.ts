// ESM に束ねた node の入口の先頭に置く(詳細設計 §72.6.6)。依存の CommonJS が組み込みのモジュールを require する(yauzl の fs など)と、
// esbuild の ESM の束には require が無いので「Dynamic require of "fs" is not supported」で落ちる。createRequire で require を置く。
export const ESM_REQUIRE_BANNER = "import { createRequire as __svCreateRequire } from 'node:module'; const require = __svCreateRequire(import.meta.url);";
