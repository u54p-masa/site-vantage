"""偽の面張りの子(詳細設計 §17.11)。childproc.py・mesh/child.py の試験が `python fakes/child.py <動き> …` で起動する。

- `env <出力>`: 環境と PR_SET_PDEATHSIG の値を JSON で書いて 0 で終わる。
- `hang <孫の pid の出力>`: 孫を起こして pid を書き、標準入力を読まずに止まる(取り消しで終わらない子)。
- `exit <終わりの値> <置き場>`: 進みの行・JSON でない行・標準エラー 3 行を出し、0 なら result.svf を書いて終わる。
- `obey <印>`: cancel の行を読んだら印を書いて 12 で終わる。
- `count <出力>`: 届いた cancel の行の数を数えて書き、12 で終わる。
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import time
from pathlib import Path


def _pdeathsig() -> int:
    import ctypes

    libc = ctypes.CDLL("libc.so.6", use_errno=True)
    value = ctypes.c_int(0)
    libc.prctl(2, ctypes.byref(value))  # PR_GET_PDEATHSIG
    return int(value.value)


def main(argv: list[str]) -> int:
    mode = argv[0]
    if mode == "env":
        Path(argv[1]).write_text(json.dumps({"env": dict(os.environ), "pdeathsig": _pdeathsig()}))
        return 0
    if mode == "hang":
        grand = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"])
        Path(argv[1]).write_text(str(grand.pid))
        print(json.dumps({"stage": "poisson", "ratio": 0.1, "detail": None}), flush=True)
        while True:
            time.sleep(0.1)
    if mode == "exit":
        code, directory = int(argv[1]), Path(argv[2])
        print("not json", flush=True)
        print(json.dumps({"stage": "poisson", "ratio": 0.5, "detail": None}), flush=True)
        for k in range(3):
            print(f"secret-error-text {k}", file=sys.stderr, flush=True)
        if code == 0:
            (directory / "result.svf").write_bytes(b"result")
        return code
    if mode == "obey":
        print(json.dumps({"stage": "normals", "ratio": 0.0, "detail": None}), flush=True)
        for line in sys.stdin:
            if line.strip() == "cancel":
                Path(argv[1]).write_text("cancel")
                return 12
        return 0
    if mode == "count":
        import select

        seen = 0
        while True:
            ready, _, _ = select.select([sys.stdin], [], [], 0.6 if seen else 30)
            if not ready:
                break
            line = sys.stdin.readline()
            if not line:
                break
            seen += line.strip() == "cancel"
        Path(argv[1]).write_text(str(seen))
        return 12
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
