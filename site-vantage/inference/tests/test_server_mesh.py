"""server.py の足した口(詳細設計 §17.3.4、機能設計 §16.3.4)。"""

from __future__ import annotations

import hashlib
import json
import socket
import threading
import time
from pathlib import Path
from typing import Any

import numpy as np

import mesh_inputs
from conftest import FakeQwen, FakeSam, Harness, face_blob
from fakes.depth import FakeDepth
from sv_inference import frames, protocol
from sv_inference.input_job import InputJobs
from sv_inference.lanes import Lanes
from sv_inference.mesh.child import ChildReport
from sv_inference.progress import ProgressTable
from sv_inference.residency import Residency

MIB = 1024 * 1024


class Runner:
    """子の代わり。決めた結果の本文を書くか、決めた終わり方を返す。gate が閉じていれば取り消しまで止まる。"""

    def __init__(self, outcome: str = "done", body: bytes = b"result-body", block: bool = False) -> None:
        self.outcome, self.body = outcome, body
        self.gate = threading.Event()
        if not block:
            self.gate.set()
        self.calls = 0
        self.modes: list[str] = []

    def __call__(self, job_dir: Path, threads: int, token: Any, on_progress: Any, mode: str) -> ChildReport:
        self.calls += 1
        self.modes.append(mode)
        on_progress("poisson", 0.25, None)
        while not self.gate.wait(0.02):
            if token.cancelled:
                return ChildReport("cancelled", 0, 12)
        if self.outcome == "done":
            (job_dir / "result.svf").write_bytes(self.body)
        return ChildReport(self.outcome, 0, 0)  # type: ignore[arg-type]


def _harness(factory: Any, tmp_path: Path, runner: Runner, residency: Residency | None = None,
             **kwargs: Any) -> Harness:
    lanes, table = Lanes(), ProgressTable()
    jobs = InputJobs(tmp_path, lanes, table, runner=runner, free_bytes=lambda p: 10**15)
    jobs.clear()
    log: list[str] = kwargs.pop("log", [])
    if residency is None:
        residency = Residency(2, "swap", FakeSam(log), FakeQwen(log), FakeDepth(log))
    return factory(residency, lanes=lanes, progress=table, jobs=jobs, **kwargs)


def _json(h: Harness, path: str, value: Any) -> Any:
    return h.send("POST", path, protocol.json_bytes(value))[0]


def _frame(h: Harness, path: str, header: dict[str, Any], blobs: list[bytes]) -> Any:
    return h.send("POST", path, frames.build(header, blobs), content_type=frames.CONTENT_TYPE)[0]


def _upload(h: Harness, rid: int, header: dict[str, Any], data: bytes) -> None:
    assert _json(h, "/v1/mesh-open", {"requestId": rid, "kind": "meshBuild", "header": header,
                                       "totalBytes": len(data)}).json() == {"requestId": rid}
    parts = [data[k:k + 32 * MIB] for k in range(0, len(data), 32 * MIB)]
    for seq, part in enumerate(parts):
        assert _frame(h, "/v1/mesh-part", {"requestId": rid, "seq": seq}, [part]).json() == {"received": seq}
    res = _json(h, "/v1/mesh-close", {"requestId": rid, "parts": len(parts), "totalBytes": len(data),
                                       "sha256": hashlib.sha256(data).hexdigest()})
    assert res.json() == {"started": True}


def _progress(h: Harness, rid: int) -> dict[str, Any]:
    return _json(h, "/v1/job-progress", {"requestId": rid}).json()


def _wait(cond: Any, limit: float = 10.0) -> None:
    deadline = time.monotonic() + limit
    while not cond():
        assert time.monotonic() < deadline
        time.sleep(0.02)


def _content_length_only(h: Harness, path: str, length: int, content_type: str) -> int:
    """本文を送らずに見出しだけを送り、拒否の状態のコードを読む(413 は本文を読まずに返る)。"""
    sock = socket.create_connection(("127.0.0.1", h.port), timeout=5)
    lines = [f"POST {path} HTTP/1.1", f"Host: {h.host}", f"X-SV-Time: {h.clock.now}", "X-SV-Nonce: " + "2" * 32,
             "X-SV-Signature: " + "0" * 64, f"Content-Type: {content_type}", f"Content-Length: {length}"]
    sock.sendall(("\r\n".join(lines) + "\r\n\r\n").encode("ascii"))
    status = int(sock.recv(64).split(b" ")[1])
    sock.close()
    return status


def test_ut_2188_http(harness_factory: Any, tmp_path: Path) -> None:
    """UT-2188 HTTP の口は HMAC と本文の上限を確かめ、job-progress の state と result・failure を返す。"""
    h = _harness(harness_factory, tmp_path, Runner())
    head = mesh_inputs.header(3_000_000)
    total = sum(b["length"] for b in head["blobs"])
    res, _ = h.send("POST", "/v1/mesh-open", protocol.json_bytes(  # a
        {"requestId": 1, "kind": "meshBuild", "header": head, "totalBytes": total}), signature=None)
    assert res.status == 401 and res.body == b""
    assert _json(h, "/v1/mesh-open", {"requestId": 1, "kind": "meshBuild", "header": head,
                                       "totalBytes": total}).status == 200
    assert _frame(h, "/v1/mesh-part", {"requestId": 1, "seq": 0}, [bytes(32 * MIB)]).json() == {"received": 0}  # b
    assert _frame(h, "/v1/mesh-part", {"requestId": 1, "seq": 1}, [bytes(32 * MIB + 1)]).status == 400
    assert _content_length_only(h, "/v1/mesh-part", 32 * MIB + 64 * 1024 + 1, frames.CONTENT_TYPE) == 413
    assert _content_length_only(h, "/v1/pano-depth", 16 * MIB + 1, frames.CONTENT_TYPE) == 413  # c
    assert _content_length_only(h, "/v1/mesh-compare", 64 * MIB + 1, frames.CONTENT_TYPE) == 413  # d
    small = mesh_inputs.header(10)  # e
    data = mesh_inputs.body(small)
    _upload(h, 2, small, data)
    _wait(lambda: _progress(h, 2).get("state") == "done")
    answer = _progress(h, 2)
    assert answer["result"] == {"parts": 1, "totalBytes": len(b"result-body"),
                                "sha256": hashlib.sha256(b"result-body").hexdigest()}
    failing = _harness(harness_factory, tmp_path / "f", Runner("memory"))
    _upload(failing, 3, small, data)
    _wait(lambda: _progress(failing, 3).get("state") == "failed")
    assert _progress(failing, 3)["failure"] == {"kind": "resource", "reason": "memory"}
    assert _progress(h, 999) == {"stage": "", "ratio": 0}  # f


def test_ut_2189_no_lanes(harness_factory: Any, tmp_path: Path) -> None:
    """UT-2189 job-progress・mesh-result・mesh-part・cancel は lanes.py の通り道を取らず、通り道が使われている間も答える。"""
    runner = Runner(block=True)
    gate = threading.Event()
    log: list[str] = []

    def slow(rgb: np.ndarray) -> np.ndarray:
        gate.wait(20)
        return np.zeros((1024, 2048), dtype=np.float32)

    residency = Residency(2, "swap", FakeSam(log), FakeQwen(log), FakeDepth(log, script=slow))
    h = _harness(harness_factory, tmp_path, runner, residency)
    small = mesh_inputs.header(10)
    data = mesh_inputs.body(small)
    _upload(h, 1, small, data)  # cpu の席を止まらない子でふさぐ
    lanes = h.app.lanes
    _wait(lambda: lanes.held("cpu") == 1)
    pano = threading.Thread(target=lambda: _frame(h, "/v1/pano-depth", {"requestId": 50, "width": 2048,
                                                                         "height": 1024},
                                                  [bytes(2048 * 1024 * 3)]), daemon=True)
    pano.start()
    _wait(lambda: lanes.held("gpu") == 1)
    other = h.app.jobs
    assert other is not None
    other.open(2, "meshBuild", small, len(data))  # 開いた別のジョブ
    started = time.monotonic()
    assert _progress(h, 1)["state"] == "running"
    assert _frame(h, "/v1/mesh-part", {"requestId": 2, "seq": 0}, [data[:8]]).json() == {"received": 0}
    assert _json(h, "/v1/cancel", {"requestId": 2}).json() == {"found": True}
    assert h.send("GET", "/v1/mesh-result/1/0", content_type=None)[0].status == 400  # まだ済んでいない
    assert time.monotonic() - started < 5
    assert lanes.held("cpu") == 1 and lanes.held("gpu") == 1
    gate.set()
    runner.gate.set()
    pano.join(10)


def test_mesh_compare_http(harness_factory: Any, tmp_path: Path) -> None:
    """mesh-compare の口: 枠の形の要求と JSON {requestId, faces, model, tier}。"""
    log: list[str] = []
    qwen = FakeQwen(log, lambda face, text: json.dumps([{"box_2d": [0, 0, 100, 100], "label": "x"}]))
    h = _harness(harness_factory, tmp_path, Runner(), Residency(3, "swap", FakeSam(log), qwen))
    res = _frame(h, "/v1/mesh-compare", {"requestId": 8, "faceSize": 1008,
                                          "faces": [{"face": 0, "photo": 0, "render": 1}]},
                 [face_blob(0), face_blob(1)])
    assert res.status == 200
    out = res.json()
    assert out["requestId"] == 8 and out["tier"] == 3 and out["faces"][0]["items"][0]["text"] == "x"
    bad = _frame(h, "/v1/mesh-compare", {"requestId": 8, "faceSize": 1000,
                                          "faces": [{"face": 0, "photo": 0, "render": 1}]},
                 [face_blob(0), face_blob(1)])
    assert bad.status == 400
