"""ocr_proc.py の OCR の子(詳細設計 §16.4.5)。子は tests/fake_ocr_child.py に替える。"""

from __future__ import annotations

import io
import json
import os
import struct
import threading
import time
from pathlib import Path
from typing import Any

import pytest

from conftest import StepClock
from sv_inference import lanes, ocr_proc
from sv_inference.ocr_proc import OcrModel, OcrProcess, OcrStartError

VECTORS = Path(__file__).parent / "vectors" / "ocr-frames.json"
RGB = bytes(2 * 1 * 3)


def _read(proc: OcrProcess, request_id: int = 1) -> Any:
    return proc.read(request_id, 2, 1, "mixed", False, RGB)


def _in_thread(fn: Any) -> tuple[threading.Thread, dict[str, Any]]:
    box: dict[str, Any] = {}

    def run() -> None:
        try:
            box["r"] = fn()
        except Exception as exc:  # noqa: BLE001
            box["e"] = exc

    thread = threading.Thread(target=run, daemon=True)
    thread.start()
    return thread, box


class _Pipe(io.BytesIO):
    def flush(self) -> None:
        pass


class _RecordedChild:
    """subprocess.Popen の使う口だけを持つ偽(起動の引数を控える試験の相手)。"""

    def __init__(self, args: list[str], **kwargs: Any) -> None:
        self.args, self.kwargs = args, kwargs
        ready = ocr_proc.build_frame({"ready": True, "models": []})
        self.stdin, self.stdout, self.stderr = _Pipe(), io.BytesIO(ready), io.BytesIO(b"x\ny\n")
        self.pid = 1
        self.killed = False

    def poll(self) -> int | None:
        return 0 if self.killed else None

    def kill(self) -> None:
        self.killed = True

    def wait(self, timeout: float | None = None) -> int:
        return 0


def test_ut_1971_command_and_env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """UT-1971 OCR の子は版の環境の Python で、許した変数とスレッドの変数だけの環境で起動する。"""
    made: list[_RecordedChild] = []
    jobs: list[Any] = []

    class FakeJob:
        def __init__(self) -> None:
            jobs.append(self)
            self.assigned: list[Any] = []

        def assign(self, proc: Any) -> None:
            self.assigned.append(proc)

        def close(self) -> None:
            pass

    monkeypatch.setattr(ocr_proc, "_WindowsJob", FakeJob)
    version = tmp_path / "versions" / "0.2.0"
    environ = {"PATH": "/usr/bin", "TEMP": "/t", "SystemRoot": "C:\\Windows", "HF_HOME": "/hf",
               "SV_INFERENCE_KEY": "f" * 64, "LLAMA_API_KEY": "k", "HTTPS_PROXY": "http://x", "PYTHONUNBUFFERED": "1"}
    models = [OcrModel("PP-OCRv5_mobile_det", "a" * 40), OcrModel("PP-OCRv5_server_rec", "b" * 40),
              OcrModel("PP-LCNet_x1_0_textline_ori", "c" * 40)]
    for platform in ("linux", "win32"):
        proc = OcrProcess(version / "ocr", tmp_path / "models", models, environ=environ, platform=platform,
                          popen=lambda args, **kw: made.append(_RecordedChild(args, **kw)) or made[-1])
        assert _read(proc).status == "modelFailed"  # 偽の子は要求に答えない(読みの口の後に終わる)
        proc.close()
    linux, win = made
    assert linux.args == [str(version / "ocr" / ".venv" / "bin" / "python"), "-m", "sv_ocr",
                          "--models", str(tmp_path / "models"),
                          "--model", "PP-OCRv5_mobile_det@" + "a" * 40, "--model", "PP-OCRv5_server_rec@" + "b" * 40,
                          "--model", "PP-LCNet_x1_0_textline_ori@" + "c" * 40]
    assert win.args[0] == str(version / "ocr" / ".venv" / "Scripts" / "python.exe")
    for child in made:
        assert child.kwargs["env"] == {"PATH": "/usr/bin", "TEMP": "/t", "SystemRoot": "C:\\Windows",
                                       "PYTHONUNBUFFERED": "1", "OMP_NUM_THREADS": "4", "MKL_NUM_THREADS": "4",
                                       "FLAGS_use_mkldnn": "1"}
        assert child.kwargs["cwd"] == str(version / "ocr" / "src")
    assert linux.kwargs["preexec_fn"] is ocr_proc._set_parent_death_signal and "creationflags" not in linux.kwargs
    assert win.kwargs["creationflags"] == 0x08000000 and "preexec_fn" not in win.kwargs
    assert len(jobs) == 1 and jobs[0].assigned == [win]
    assert repr(proc) == "OcrProcess()"


def test_ut_1972_frames_and_time(ocr_factory: Any) -> None:
    """UT-1972 準備の枠の後に 1 要求ずつ話し、時間切れは子を止めて timeout にする。"""
    proc, place = ocr_factory()  # a
    result = _read(proc)
    assert result.status == "ok" and [line["text"] for line in result.lines] == ["AHU-3F-01", "空調機"]
    assert proc.ready_models == [{"id": "fake-rec", "revision": "abcdef0123456789"}]
    assert _read(proc, 2).status == "ok" and place.spawns() == 1  # 同じ子で続ける

    clock = StepClock()  # b の 119 秒
    proc, place = ocr_factory({"spawns": [{"ready": "hold"}]}, clock=clock)
    thread, box = _in_thread(lambda: _read(proc))
    place.wait_spawned(1)
    clock.offset = 119
    time.sleep(0.3)
    place.open_gate(1)
    thread.join(20)
    assert box["r"].status == "ok"

    clock = StepClock()  # b の 121 秒
    proc, place = ocr_factory({"spawns": [{"ready": "hold"}]}, clock=clock)
    thread, box = _in_thread(lambda: _read(proc))
    place.wait_spawned(1)
    clock.offset = 121
    thread.join(20)
    assert box["r"].status == "modelFailed" and proc._failures == 1 and not proc.running

    clock = StepClock()  # c の 31 秒
    proc, place = ocr_factory({"spawns": [{"request": "hold"}]}, clock=clock)
    thread, box = _in_thread(lambda: _read(proc))
    place.wait_file("requests-1")
    clock.offset = 31
    thread.join(20)
    assert box["r"].status == "timeout" and not proc.running and proc._failures == 0
    assert _read(proc, 2).status == "ok" and place.spawns() == 2  # 次の要求で起動し直す


def test_ut_1973_start_failures(ocr_factory: Any) -> None:
    """UT-1973 起動に続けて 2 回失敗すると ocrStart で、準備まで進めば数えを戻す。"""
    proc, place = ocr_factory({"spawns": [{"ready": "exit"}, {"ready": "bad"}]})  # a
    assert _read(proc).status == "modelFailed"
    with pytest.raises(OcrStartError):
        _read(proc, 2)
    with pytest.raises(OcrStartError):
        _read(proc, 3)
    assert place.spawns() == 2 and proc.disabled
    proc, place = ocr_factory({"spawns": [{"ready": "exit"}, {"request": "exit"}, {"ready": "exit"}]})  # b・c
    assert _read(proc).status == "modelFailed"
    assert _read(proc, 2).status == "modelFailed"  # c. 要求の間に終わる(起動の失敗に数えない)
    assert proc._failures == 0
    assert _read(proc, 3).status == "modelFailed"
    assert _read(proc, 4).status == "ok" and place.spawns() == 4 and not proc.disabled


def test_ut_1974_frames(ocr_factory: Any) -> None:
    """UT-1974 OCR の枠は長さ付きの見出しと塊で、上限を超える枠を拒む。"""
    vectors = json.loads(VECTORS.read_text(encoding="utf-8"))
    for case in vectors["cases"]:
        blob = bytes.fromhex(case["blob"])
        built = ocr_proc.build_frame(case["header"], blob)
        assert built.hex() == case["frame"], case["name"]
        head, got = ocr_proc.read_frame(io.BytesIO(built))  # type: ignore[misc]
        assert ocr_proc.decode_header(head) == case["header"] and got == blob
    head = b'{"a":"' + b"x" * (ocr_proc.HEADER_MAX - 8) + b'"}'
    frame = struct.pack("<I", len(head)) + head + struct.pack("<I", ocr_proc.BLOB_MAX) + bytes(ocr_proc.BLOB_MAX)
    got = ocr_proc.read_frame(io.BytesIO(frame))
    assert got is not None and len(got[0]) == ocr_proc.HEADER_MAX and len(got[1]) == ocr_proc.BLOB_MAX
    for bad in (struct.pack("<I", ocr_proc.HEADER_MAX + 1), struct.pack("<I", 2) + b"{}" +
                struct.pack("<I", ocr_proc.BLOB_MAX + 1), b"\x02\x00\x00\x00{", b"\x02\x00"):
        with pytest.raises(ocr_proc.FrameError):
            ocr_proc.read_frame(io.BytesIO(bad + b"x" * 8 if bad.startswith(b"\x02\x00\x00\x00{}") else bad))
    with pytest.raises(ocr_proc.FrameError):
        ocr_proc.build_frame({"a": "x" * ocr_proc.HEADER_MAX})
    for bad_head in (b"nope", b"[]"):
        with pytest.raises(ocr_proc.FrameError):
            ocr_proc.decode_header(bad_head)
    # 子が上限を超える枠・切れた枠・別の ID を書いたら、その要求は modelFailed
    for request in ("badFrame", "wrongId"):
        proc, _ = ocr_factory({"spawns": [{"request": request}]})
        assert _read(proc).status == "modelFailed" and not proc.running
    proc, _ = ocr_factory({"spawns": [{"lines": [{"text": "x", "score": 0.5, "poly": [[0, 0]] * 3,
                                                  "vertical": False}]}]})
    assert _read(proc).status == "modelFailed"
    proc, _ = ocr_factory()
    assert proc.read(1, 2, 1, "mixed", False, bytes(ocr_proc.BLOB_MAX + 1)).status == "badFormat"


def _alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    try:
        with open(f"/proc/{pid}/stat", encoding="ascii") as stat:
            return stat.read().split()[2] != "Z"
    except OSError:
        return False


def test_ut_w1082_branches(ocr_factory: Any, tmp_path: Path) -> None:
    """UT-W1082 止めの失敗(既に終わっている)・ready 偽・通り道の 2 回の返し・停止のときの子の片付け。"""
    proc, place = ocr_factory({"spawns": [{"ready": "notReady"}]})
    assert _read(proc).status == "modelFailed" and proc._failures == 1
    proc, place = ocr_factory()
    assert _read(proc).status == "ok"
    pid = int((place.models / "spawned-1").read_text())
    child = proc._proc
    assert child is not None
    child.kill()
    child.wait()
    proc.stop()  # 既に終わっている子の止め
    proc.stop()  # 子の無いときの止め
    assert _read(proc, 2).status == "ok" and place.spawns() == 2
    pid = int((place.models / "spawned-2").read_text())
    proc.close()  # 推論の部品の停止
    deadline = time.monotonic() + 5
    while _alive(pid) and time.monotonic() < deadline:
        time.sleep(0.05)
    assert not _alive(pid)
    held = lanes.Lanes()
    assert held.acquire("cpu", 5) and not held.acquire("cpu", 6) and held.busy and held.held() == ["cpu"]
    held.release("cpu", 5)
    held.release("cpu", 5)  # 2 回目の返しは何もしない
    assert not held.busy and held.find(5) is None
    # 取り消し: 準備の待ちの間・要求の間
    proc, place = ocr_factory({"spawns": [{"ready": "hold"}, {"request": "hold"}]})
    thread, box = _in_thread(lambda: _read(proc))
    place.wait_spawned(1)
    proc.cancel()
    thread.join(20)
    assert box["r"].status == "cancelled" and proc._failures == 0
    thread, box = _in_thread(lambda: _read(proc, 2))
    place.wait_file("requests-2")
    proc.cancel()
    thread.join(20)
    assert box["r"].status == "cancelled" and not proc.running
    # 起こせない Python
    missing = OcrProcess(tmp_path / "none" / "ocr", tmp_path / "m", [], python=tmp_path / "no-python",
                         environ={})
    assert _read(missing).status == "modelFailed"
    with pytest.raises(OcrStartError):
        _read(missing)
    missing.close()
    assert ocr_proc.venv_python(Path("/v/ocr"), "linux") == Path("/v/ocr/.venv/bin/python")
