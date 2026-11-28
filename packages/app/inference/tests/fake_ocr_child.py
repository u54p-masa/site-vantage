"""偽の OCR の子(詳細設計 §16.13)。ocr_proc.py と枠を話し、筋書きで遅れ・終わり・形の不正・準備の失敗を起こす。

試験は一時のフォルダに `src/sv_ocr/__main__.py`(この `main()` を呼ぶだけ)を置き、ocr_proc.py に `-m sv_ocr` で
起動させる。子の環境は ocr_proc.py が許した変数だけにするので、筋書きは `--models` のフォルダの `scenario.json`
で受ける(機能設計の「環境変数で受ける」の代わり。OCR の子の環境に筋書きの変数を通す口を足さないため)。

scenario.json: `{"spawns": [<起動ごとの振る舞い>…], "default": <振る舞い>}`。振る舞いは
- `ready`: `ok`(既定)・`exit`(準備の前に終わる)・`bad`(準備の枠の形の不正)・`notReady`(ready 偽)・`hold`(`gate-<n>` の
  ファイルができるまで準備を待つ)
- `request`: `ok`(既定)・`exit`(要求の間に終わる)・`hold`(`gate-<n>` を待ってから返す)・`badFrame`(壊れた枠)・`wrongId`
- `lines`: 返す行の列(既定は 1 行)。`echo` が真なら行の text に要求の script を入れる
起動の番号 n(1 から)は `spawns.txt` に数え、起動のたびに `spawned-<n>` を、要求を受けるたびに `requests-<n>`(数)を書く。
"""

from __future__ import annotations

import json
import os
import struct
import sys
import time
from pathlib import Path
from typing import Any

_LEN = struct.Struct("<I")
DEFAULT_LINES = [{"text": "AHU-3F-01", "score": 0.93, "poly": [[1, 1], [9, 1], [9, 5], [1, 5]], "vertical": False},
                 {"text": "空調機", "score": 0.88, "poly": [[1, 6], [9, 6], [9, 9], [1, 9]], "vertical": False}]


def _write(out: Any, header: dict[str, Any], blob: bytes = b"") -> None:
    head = json.dumps(header, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    out.write(_LEN.pack(len(head)) + head + _LEN.pack(len(blob)) + blob)
    out.flush()


def _exact(stream: Any, size: int) -> bytes | None:
    data = b""
    while len(data) < size:
        chunk = stream.read(size - len(data))
        if not chunk:
            return None
        data += chunk
    return data


def _read(stream: Any) -> tuple[dict[str, Any], bytes] | None:
    raw = _exact(stream, 4)
    if raw is None:
        return None
    head = _exact(stream, _LEN.unpack(raw)[0])
    blob_len = _exact(stream, 4)
    if head is None or blob_len is None:
        return None
    blob = _exact(stream, _LEN.unpack(blob_len)[0])
    if blob is None:
        return None
    return json.loads(head.decode("utf-8")), blob


def _wait_gate(folder: Path, n: int) -> None:
    gate = folder / f"gate-{n}"
    while not gate.exists():
        time.sleep(0.01)


def main() -> int:
    args = sys.argv[1:]
    folder = Path(args[args.index("--models") + 1])
    scenario = json.loads((folder / "scenario.json").read_text(encoding="utf-8"))
    counter = folder / "spawns.txt"
    n = int(counter.read_text()) + 1 if counter.exists() else 1
    counter.write_text(str(n))
    (folder / f"spawned-{n}").write_text(str(os.getpid()))
    spawns = scenario.get("spawns", [])
    plan = spawns[n - 1] if n <= len(spawns) else scenario.get("default", {})
    out = os.fdopen(os.dup(1), "wb", buffering=0)
    os.dup2(2, 1)
    print("fake ocr: loading", file=sys.stderr)
    ready = plan.get("ready", "ok")
    if ready == "exit":
        return 3
    if ready == "hold":
        _wait_gate(folder, n)
    if ready == "bad":
        _write(out, {"hello": True})
    else:
        _write(out, {"ready": ready != "notReady", "models": [{"id": "fake-rec", "revision": "abcdef0123456789"}]})
    stdin = sys.stdin.buffer
    while True:
        got = _read(stdin)
        if got is None:
            return 0
        header, _blob = got
        requests = folder / f"requests-{n}"
        requests.write_text(str(int(requests.read_text()) + 1 if requests.exists() else 1))
        behavior = plan.get("request", "ok")
        if behavior == "exit":
            return 4
        if behavior == "hold":
            _wait_gate(folder, n)
        if behavior == "badFrame":
            out.write(b"\xff\xff\xff\xff")
            out.flush()
            continue
        lines = plan.get("lines", DEFAULT_LINES)
        if plan.get("echo"):
            lines = [{**line, "text": header.get("script", "")} for line in lines]
        _write(out, {"id": header["id"] + (1 if behavior == "wrongId" else 0), "status": "ok", "lines": lines})


if __name__ == "__main__":
    sys.exit(main())
