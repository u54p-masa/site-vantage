"""偽の llama-server(詳細設計 §15.11)。引数と環境を `-m` の隣のファイルへ控え、`--port` で待ち受ける。

`/health` は鍵なしで 200、他のパスは `Authorization: Bearer <LLAMA_API_KEY>` が無ければ 401。
`-m` の名前に `exit` を含めば待ち受けの前に終わり、`oom` を含めばメモリ不足の行を書いて終わる。
"""

from __future__ import annotations

import json
import os
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path


def main() -> int:
    args = sys.argv[1:]
    port = int(args[args.index("--port") + 1])
    model = Path(args[args.index("-m") + 1])
    Path(f"{model}.{port}.json").write_text(json.dumps({"argv": args, "env": dict(os.environ)}))
    print("fake-output-line 1", flush=True)
    print("fake-output-line 2", file=sys.stderr, flush=True)
    if "oom" in model.name:
        print("ggml_backend_cuda_buffer_type_alloc_buffer: allocating: cudaMalloc failed: out of memory",
              flush=True)
        return 1
    if "exit" in model.name:
        return 3
    key = os.environ.get("LLAMA_API_KEY", "")

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_: object) -> None:
            return

        def _send(self, status: int, body: bytes) -> None:
            self.send_response(status)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self) -> None:  # noqa: N802
            if self.path == "/health":
                self._send(200, b'{"status":"ok"}')
            else:
                self._send(404, b"")

        def do_POST(self) -> None:  # noqa: N802
            self.rfile.read(int(self.headers.get("Content-Length", "0")))
            if not key or self.headers.get("Authorization") != f"Bearer {key}":
                self._send(401, b'{"error":"unauthorized"}')
                return
            self._send(200, json.dumps({"choices": [{"message": {"content": "[]"}}]}).encode())

    HTTPServer(("127.0.0.1", port), Handler).serve_forever()
    return 0


if __name__ == "__main__":
    sys.exit(main())
