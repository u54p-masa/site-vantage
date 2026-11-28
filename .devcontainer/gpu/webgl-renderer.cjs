// Playwright で Chromium を headless で起こし、WebGL の UNMASKED_RENDERER_WEBGL を 1 行で出す(PROBE_RENDERER=…)。
// probe-gpu.sh と check-gpu.sh が、Playwright MCP と同じ Playwright・同じ起動の仕方で測るために使う。
// 引数は Chromium へそのまま渡す。環境変数は呼び出し元のものを引き継ぐ(WAYLAND_DISPLAY と DISPLAY を外すのは呼び出し側)。
// playwright は ../playwright-mcp.sh node が、Playwright MCP の同梱のものを解決できるようにして渡す。
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ headless: true, args: process.argv.slice(2) });
  try {
    const page = await browser.newPage();
    const renderer = await page.evaluate(() => {
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl2') || c.getContext('webgl');
      if (!gl) return 'NONE';
      const d = gl.getExtension('WEBGL_debug_renderer_info');
      return d ? gl.getParameter(d.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    });
    console.log(`PROBE_RENDERER=${renderer}`);
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(`webgl-renderer: ${e.message}`);
  process.exit(1);
});
