"""sv_ocr/worker.py の枠の繰り返し(詳細設計 §16.4.5)。engine.py は偽の読み手に替える。"""

from __future__ import annotations

import io
import json
import struct
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest

from conftest import FakeReader
from sv_ocr import frames, worker

HERE = Path(__file__).resolve().parent
SRC = HERE.parent / "src"
MARK = "zz-ocr-marker-91c3"


def _request(request_id: int, width: int = 2, height: int = 1, *, vertical: bool = False,
             script: str = "mixed", blob: bytes | None = None) -> bytes:
    header = {"id": request_id, "width": width, "height": height, "script": script, "vertical": vertical}
    return frames.build(header, bytes(width * height * 3) if blob is None else blob)


def _replies(data: bytes) -> list[dict[str, Any]]:
    stream = io.BytesIO(data)
    out = []
    while True:
        frame = frames.read_frame(stream)
        if frame is None:
            return out
        assert frame[1] == b""
        out.append(frames.decode_header(frame[0]))


def test_ut_1976_stdout_is_frames_only() -> None:
    """UT-1976 標準出力を付け替えてから読み手を読み、準備の枠と応答の枠だけを標準出力に書く。"""
    code = ("import sys; sys.path[:0] = [sys.argv[1], sys.argv[2]];"
            "from conftest import FakeReader; from sv_ocr import worker;"
            "made = [];"
            "rc = worker.main(['--models', 'm'], load=lambda d, m: made.append(FakeReader()) or made[0]);"
            "print('calls', [c['vertical'] for c in made[0].calls], file=sys.stderr); sys.exit(rc)")
    stdin = _request(1, vertical=True) + _request(2, vertical=False)
    proc = subprocess.run([sys.executable, "-I", "-c", code, str(SRC), str(HERE)], input=stdin,
                          capture_output=True, timeout=60, check=False)
    assert proc.returncode == 0
    replies = _replies(proc.stdout)
    assert replies[0] == {"ready": True, "models": [{"id": "fake-det", "revision": "r1"}]}
    assert [r["id"] for r in replies[1:]] == [1, 2] and all(r["status"] == "ok" for r in replies[1:])
    line = replies[1]["lines"][0]
    assert set(line) == {"text", "score", "poly", "vertical"} and len(line["poly"]) == 4
    err = proc.stderr.decode()
    assert "fake reader: loading models" in err and err.count("fake reader: reading") == 2
    assert "calls [True, False]" in err  # vertical 偽の要求は縦の行の検出を使わない引数で読む
    assert b"fake reader" not in proc.stdout


def _serve(reader: Any, data: bytes) -> tuple[int, list[dict[str, Any]]]:
    out = io.BytesIO()
    code = worker.serve(reader, io.BytesIO(data), out)
    return code, _replies(out.getvalue())


def test_ut_1977_bad_requests_continue() -> None:
    """UT-1977 形の不正な要求に badFormat を返して続け、読み手の例外は modelFailed で文を返さない。"""
    bad_json = struct.pack("<I", 8) + b"not json" + struct.pack("<I", 0)
    data = bad_json + _request(2, blob=b"\x00" * 5) + _request(3)
    code, replies = _serve(FakeReader(), data)
    assert code == 0
    assert replies[1] == {"id": None, "status": "badFormat", "lines": []}
    assert replies[2] == {"id": 2, "status": "badFormat", "lines": []}
    assert replies[3]["status"] == "ok"
    failing = FakeReader(fail=RuntimeError(MARK))
    code, replies = _serve(failing, _request(4))
    assert replies[1] == {"id": 4, "status": "modelFailed", "lines": []}
    assert MARK not in json.dumps(replies)


def test_ut_w1083_worker_branches(monkeypatch: pytest.MonkeyPatch) -> None:
    """UT-W1083 標準入力の終わり・長さの途中の終わり・塊の長さ 0・行が 0 の読み・形の違う行・main の段。"""
    assert _serve(FakeReader(), b"")[0] == 0
    assert _serve(FakeReader(), b"\x05\x00")[0] == 1  # 長さの途中での終わり
    code, replies = _serve(FakeReader(), frames.build({"id": 1, "width": 1, "height": 1, "script": "latin",
                                                       "vertical": False}, b""))
    assert replies[1]["status"] == "badFormat"  # 塊の長さ 0
    code, replies = _serve(FakeReader(lines=[]), _request(5))
    assert replies[1] == {"id": 5, "status": "ok", "lines": []}
    for bad in ({"id": True, "width": 1, "height": 1, "script": "latin", "vertical": False},
                {"id": 1, "width": 0, "height": 1, "script": "latin", "vertical": False},
                {"id": 1, "width": 1, "height": 1, "script": "greek", "vertical": False},
                {"id": 1, "width": 1, "height": 1, "script": "latin", "vertical": 1},
                {"id": 1, "width": 1, "height": 1, "script": "latin", "vertical": False, "x": 1}):
        _, replies = _serve(FakeReader(), frames.build(bad, b"\x00" * 3))
        assert replies[1]["status"] == "badFormat"
    for lines in ([{"text": 1, "score": 0.5, "poly": [[0, 0]] * 4}],
                  [{"text": "a", "score": "x", "poly": [[0, 0]] * 4}],
                  [{"text": "a", "score": 0.5, "poly": [[0, 0]] * 3}],
                  [{"text": "a", "score": 0.5, "poly": [[0, 0], [0, 0], [0, 0], [0]]}],
                  [{"text": "a", "score": 0.5, "poly": [[0, 0], [0, 0], [0, 0], [0, float("nan")]]}]):
        _, replies = _serve(FakeReader(lines=lines), _request(6))  # type: ignore[arg-type]
        assert replies[1]["status"] == "modelFailed"
    _, replies = _serve(FakeReader(lines=[{"text": "a", "score": 1.5, "poly": [(0, 0)] * 4, "vertical": True}]),
                        _request(7))
    assert replies[1]["lines"] == [{"text": "a", "score": 1.0, "poly": [[0.0, 0.0]] * 4, "vertical": True}]
    # main: 引数の不正・読み手の読み込みの失敗・正常
    out = io.BytesIO()
    monkeypatch.setattr(worker, "detach_stdout", lambda: out)
    assert worker.main([]) == 2

    def broken(models: Path, specs: list[str]) -> Any:
        raise RuntimeError(MARK)

    assert worker.main(["--models", "m"], load=broken) == 1 and out.getvalue() == b""
    seen: list[Any] = []
    assert worker.main(["--models", "m", "--model", "a@1"], load=lambda d, m: seen.append((d, m)) or FakeReader(),
                       stdin=io.BytesIO(b"")) == 0
    assert seen == [(Path("m"), ["a@1"])] and _replies(out.getvalue())[0]["ready"] is True
