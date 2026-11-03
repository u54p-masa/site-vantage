"""pano_depth.py の深度推定の 1 要求(詳細設計 §17.7.11・§17.3.3)。"""

from __future__ import annotations

import numpy as np
import pytest

from conftest import FakeQwen, FakeSam, Harness, make_residency
from fakes.depth import FakeDepth
from sv_inference import frames, pano_depth
from sv_inference.protocol import PanoDepthRequest
from sv_inference.residency import GpuMemoryError, Residency


def _residency(log: list[str], depth: FakeDepth) -> Residency:
    return Residency(2, "swap", FakeSam(log), FakeQwen(log), depth)


def _request(width: int = 2048, height: int = 1024) -> PanoDepthRequest:
    return PanoDepthRequest(5, width, height, memoryview(bytes(width * height * 3)))


def test_ut_2154_pano_depth() -> None:
    """UT-2154 pano_depth は大きさを確かめ、GPU のメモリの不足を 503 gpuMemory、時間切れ・失敗を 200 の中の status で返す。"""
    log: list[str] = []
    ok = pano_depth.run(_request(), _residency(log, FakeDepth(log)))  # a
    assert ok.status == "ok" and ok.depth is not None and ok.depth.dtype == np.float32
    assert ok.depth.shape == (1024, 2048) and ok.model == "fake-depth" and ok.precision == "fp16"
    assert pano_depth.run(_request(2047), _residency(log, FakeDepth(log))).status == "badFormat"  # b
    with pytest.raises(GpuMemoryError):  # c
        pano_depth.run(_request(), _residency(log, FakeDepth(log, fail=GpuMemoryError())))
    assert pano_depth.run(_request(), _residency(log, FakeDepth(log, fail=TimeoutError()))).status == "timeout"  # d
    failed = pano_depth.run(_request(), _residency(log, FakeDepth(log, fail=RuntimeError("secret"))))  # e
    assert failed.status == "modelFailed" and failed.depth is None


def test_depth_evicts_sam_and_qwen() -> None:
    """深度推定はどの段でも 1 つずつ載せる(SAM・Qwen3-VL を退かし、SAM を使う前に退かす)。"""
    log: list[str] = []
    residency = Residency(4, "together", FakeSam(log), FakeQwen(log), FakeDepth(log))
    residency.load()
    pano_depth.run(_request(), residency)
    assert residency.sam.place == "cpu" and residency.qwen.place == "none" and residency.depth.place == "gpu"
    residency.use_sam()
    assert residency.depth.place == "cpu"
    assert {m["id"] for m in residency.models()} == {"sam3.1", "qwen3-vl-4b", "fake-depth"}


def test_pano_depth_http(harness_factory) -> None:
    """HTTP の口: 枠の形の見出し {requestId, status, model, precision} と float32 の塊。GPU のメモリ不足は 503。"""
    log: list[str] = []
    h: Harness = harness_factory(_residency(log, FakeDepth(log)))
    body = frames.build({"requestId": 5, "width": 2048, "height": 1024}, [bytes(2048 * 1024 * 3)])
    res, _ = h.send("POST", "/v1/pano-depth", body, content_type=frames.CONTENT_TYPE)
    header, blobs = frames.parse(res.body)
    assert res.status == 200 and header["status"] == "ok" and len(blobs[0]) == 2048 * 1024 * 4
    oom: Harness = harness_factory(_residency(log, FakeDepth(log, fail=GpuMemoryError())))
    res, _ = oom.send("POST", "/v1/pano-depth", body, content_type=frames.CONTENT_TYPE)
    assert res.status == 503 and res.json() == {"error": "gpuMemory"}
    none: Harness = harness_factory(make_residency([]))
    res, _ = none.send("POST", "/v1/pano-depth", body, content_type=frames.CONTENT_TYPE)
    assert res.status == 200 and frames.parse(res.body)[0]["status"] == "modelFailed"
