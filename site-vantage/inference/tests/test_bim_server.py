"""server.py の部材の当てはめの口(詳細設計 §18.3.4・§18.3.3)。"""

from __future__ import annotations

import hashlib
import json
import logging
from pathlib import Path
from typing import Any

import numpy as np
import pytest

import bim_room
from conftest import segment_header
from sv_inference import frames
from sv_inference.bim import fit
from sv_inference.mesh.child import ChildReport
from test_bim_params import ifc_payload
from test_server_mesh import MIB, Runner, _content_length_only, _frame, _harness, _json, _progress, _wait

MARK_ID = "47114711-4711-4711-8711-471147114711"
MARK_ORIGIN = 4711.0815


def _upload(h: Any, rid: int, header: dict[str, Any], data: bytes) -> None:
    assert _json(h, "/v1/bim-open", {"requestId": rid, "kind": "bimFit", "header": header,
                                     "totalBytes": len(data)}).json() == {"requestId": rid}
    assert _frame(h, "/v1/bim-part", {"requestId": rid, "seq": 0}, [data]).json() == {"received": 0}
    assert _json(h, "/v1/bim-close", {"requestId": rid, "parts": 1, "totalBytes": len(data),
                                      "sha256": hashlib.sha256(data).hexdigest()}).json() == {"started": True}


def _small() -> tuple[dict[str, Any], bytes]:
    head = bim_room.small_header(10)
    return head, bim_room.small_body(np.zeros((10, 3)), np.zeros(10, np.uint8))


def test_ut_2382_routes(harness_factory: Any, tmp_path: Path) -> None:
    """UT-2382 bim-open・part・close・result の口と本文の上限、queued、読み込み中も受け、cancel、書き出しの 409。"""
    h = _harness(harness_factory, tmp_path / "a", Runner())
    head, data = _small()
    _upload(h, 1, head, data)  # a
    _wait(lambda: _progress(h, 1).get("state") == "done")
    answer = _progress(h, 1)
    assert set(answer) == {"state", "stage", "ratio", "result"} and answer["result"]["parts"] == 1
    assert answer["result"]["sha256"] == hashlib.sha256(b"result-body").hexdigest()
    res = h.send("GET", "/v1/bim-result/1/0", content_type=None)[0]
    assert res.status == 200 and res.body == b"result-body"
    assert _content_length_only(h, "/v1/bim-part", 32 * MIB + 64 * 1024 + 1, frames.CONTENT_TYPE) == 413  # b
    big = bim_room.small_header(2_600_000)
    total = sum(b["length"] for b in big["blobs"])
    assert _json(h, "/v1/bim-open", {"requestId": 40, "kind": "bimFit", "header": big, "totalBytes": total}).status == 200
    assert _frame(h, "/v1/bim-part", {"requestId": 40, "seq": 0}, [bytes(32 * MIB)]).json() == {"received": 0}
    blocked = Runner(block=True)  # c
    q = _harness(harness_factory, tmp_path / "c", blocked)
    _upload(q, 2, head, data)
    _wait(lambda: _progress(q, 2).get("state") == "running")
    _upload(q, 3, head, data)
    assert _progress(q, 3)["state"] == "queued"
    res = _json(q, "/v1/ifc-export", {"requestId": 9, "payload": ifc_payload()})  # g
    assert res.status == 409 and res.json() == {"error": "busy"}
    assert _json(q, "/v1/cancel", {"requestId": 2}).json() == {"found": True}  # f
    _wait(lambda: _progress(q, 2).get("state") == "cancelled")
    assert q.app.progress.get(2).token.cancelled
    blocked.gate.set()
    _wait(lambda: _progress(q, 3).get("state") == "done")
    res = _json(h, "/v1/ifc-export", {"requestId": 20, "payload": ifc_payload()})  # d
    header, blobs = frames.parse(res.body)
    assert res.status == 200 and set(header) == {"status", "invalid", "counts", "blobs"}
    assert header["status"] == "ok" and len(blobs) == 1 and bytes(blobs[0]).startswith(b"ISO-10303-21")
    glb_payload = {k: v for k, v in ifc_payload().items() if k in ("members", "names")}
    glb_payload["members"] = [{k: v for k, v in m.items() if k != "storeyKey"} for m in glb_payload["members"]]
    glb_payload["colors"] = {"floor": "#7cb342"}
    res = _json(h, "/v1/glb-export", {"requestId": 21, "payload": glb_payload})
    header, blobs = frames.parse(res.body)
    assert set(header) == {"count", "blobs"} and header["count"] == 1 and bytes(blobs[0])[:4] == b"glTF"
    loading = _harness(harness_factory, tmp_path / "e", Runner(), loaded=False)  # e
    assert loading.app.state == "loading"
    _upload(loading, 4, head, data)
    gpu = _harness(harness_factory, tmp_path / "h", Runner(block=True))  # h
    assert gpu.app.lanes.acquire("gpu", 77)
    _upload(gpu, 5, head, data)
    _wait(lambda: _progress(gpu, 5).get("state") == "running")
    gpu.app.lanes.release("gpu", 77)
    res, _ = gpu.segment(segment_header(request_id=6), [bytes(1008 * 1008 * 3)] * 6)
    assert res.status != 409


def _fit_runner(job_dir: Path, threads: int, token: Any, on_progress: Any, mode: str) -> ChildReport:
    code = fit.run_job(job_dir, threads, lambda s, r: on_progress(s, r, None), token)
    return ChildReport({0: "done", 10: "memory", 11: "disk", 12: "cancelled"}.get(code, "modelFailed"), 0, code)


def _no_mark(root: Path, inside: Path | None) -> None:
    for path in root.rglob("*"):
        if path.is_file() and (inside is None or inside not in path.parents):
            text = path.read_bytes()
            assert MARK_ID.encode() not in text and str(MARK_ORIGIN).encode() not in text, path


def test_ut_2383_no_leak(harness_factory: Any, tmp_path: Path, caplog: pytest.LogCaptureFixture,
                         monkeypatch: pytest.MonkeyPatch) -> None:
    """UT-2383 推論の部品は点・部材・書き出した内容をログと jobs/<requestId>/ の外のファイルに書かない。"""
    caplog.set_level(logging.DEBUG)
    work = tmp_path / "work"
    h = _harness(harness_factory, work, _fit_runner)
    from sv_inference.verify import bim_sample_points

    pts, panos = bim_sample_points()
    head = bim_room.small_header(len(pts))
    lo, hi = pts.min(axis=0), pts.max(axis=0)
    head.update(origin=[MARK_ORIGIN, 0.0, 0.0], panoramas=[{"imageId": 1, "position": list(panos[0])}],
                range={"center": ((lo + hi) / 2).tolist(), "size": (hi - lo + 1).tolist(), "yaw": 0.0})
    data = bim_room.small_body(pts, np.zeros(len(pts), np.uint8))
    _upload(h, 7, head, data)
    _wait(lambda: _progress(h, 7).get("state") == "done", 120)
    job = work / "jobs" / "7"
    assert sorted(p.name for p in job.iterdir()) == ["header.json", "result.svf"]  # 入力は済んだら消す
    payload = ifc_payload()
    old = payload["members"][0]["id"]
    payload["members"][0]["id"] = MARK_ID
    payload["guids"][MARK_ID] = MARK_ID
    del payload["guids"][old]
    payload["names"] = {MARK_ID: "x"}
    assert _json(h, "/v1/ifc-export", {"requestId": 8, "payload": payload}).status == 200
    _no_mark(work, job)
    monkeypatch.setattr(fit, "fit_members", lambda *a, **k: (_ for _ in ()).throw(ValueError(MARK_ID)))
    _upload(h, 9, head, data)
    _wait(lambda: _progress(h, 9).get("state") == "failed", 60)
    assert _progress(h, 9)["failure"] == {"kind": "modelFailed"}
    _no_mark(work, job)
    assert MARK_ID not in caplog.text and str(MARK_ORIGIN) not in caplog.text


def test_ut_2382_export_failures(harness_factory: Any, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """UT-2382 書き出しの取り消し・メモリ・他の失敗と、検証の誤り(塊なし)。"""
    from sv_inference.bim import ifc
    from sv_inference.progress import Cancelled

    h = _harness(harness_factory, tmp_path, Runner())
    for exc, code in ((Cancelled(), "cancelled"), (MemoryError(), "memory"), (RuntimeError("x"), "modelFailed")):
        def boom(*_a: Any, _e: BaseException = exc, **_k: Any) -> Any:
            raise _e

        monkeypatch.setattr(ifc, "build_ifc", boom)
        res = _json(h, "/v1/ifc-export", {"requestId": 31, "payload": ifc_payload()})
        assert res.status == 503 and res.json() == {"error": code}
    monkeypatch.setattr(ifc, "build_ifc", lambda *a, **k: (None, ["00000000-0000-4000-8000-0000000000aa"], {}))
    res = _json(h, "/v1/ifc-export", {"requestId": 32, "payload": ifc_payload()})
    header, blobs = frames.parse(res.body)
    assert header["status"] == "schemaInvalid" and blobs == [] and h.app.lanes.held("cpu") == 0
    monkeypatch.setattr(ifc, "build_ifc", lambda *a, **k: (_ for _ in ()).throw(ifc.GuidMissing("guid")))
    assert _json(h, "/v1/ifc-export", {"requestId": 33, "payload": ifc_payload()}).status == 400
    assert _json(h, "/v1/glb-export", {"requestId": 34, "payload": {"members": []}}).status == 400
    assert json.loads(_json(h, "/v1/ifc-export", {"requestId": 0, "payload": {}}).body)["error"] == "badRequest"
