"""mesh/result.py の結果の枠と、input_job.py の結果の塊の受け渡し(詳細設計 §17.3.4・§17.7.1)。"""

from __future__ import annotations

import hashlib
from pathlib import Path
from typing import Any

import numpy as np

import mesh_inputs
from sv_inference import frames
from sv_inference.mesh import result as result_frame
from sv_inference.mesh.schema import MeshArrays
from test_server_mesh import MIB, Runner, _harness, _progress, _upload, _wait


def test_ut_2187_result_parts(harness_factory: Any, tmp_path: Path) -> None:
    """UT-2187 結果の枠は見出しと 5 つの塊を持ち、mesh-result で 32 MiB の塊に分けて返す。"""
    nf, nv = 3_000_000, 1_500_002
    rng = np.random.default_rng(0)
    mesh = MeshArrays(rng.uniform(-1, 1, (nv, 3)), rng.integers(0, nv, (nf, 3)))
    body = result_frame.build(mesh, np.zeros((nv, 3), np.uint8), np.zeros(nf, np.uint8),
                              np.zeros(nf, np.float32), status="ok", depth={"value": 10, "auto": True},
                              stats={}, panoramas=[], libs={"open3d": "0.19.0"})
    h = _harness(harness_factory, tmp_path, Runner(body=body))
    small = mesh_inputs.header(10)
    _upload(h, 4, small, mesh_inputs.body(small))
    _wait(lambda: _progress(h, 4).get("state") == "done")
    info = _progress(h, 4)["result"]
    parts = []
    for seq in range(info["parts"]):
        res, _ = h.send("GET", f"/v1/mesh-result/4/{seq}", content_type=None)
        assert res.status == 200 and res.headers["content-type"] == "application/octet-stream"
        assert len(res.body) <= 32 * MIB
        parts.append(res.body)
    joined = b"".join(parts)
    assert info["parts"] == 3 and hashlib.sha256(joined).hexdigest() == info["sha256"]
    header, arrays = result_frame.parse(joined)
    assert set(header) - {"blobs"} == {"status", "depth", "stats", "panoramas", "libs", "counts"}
    assert header["counts"] == {"vertices": nv, "faces": nf}
    _, blobs = frames.parse(joined)
    assert [len(b) for b in blobs] == [nv * 12, nv * 3, nf * 12, nf, nf * 4]
    assert np.array_equal(arrays["faces"], mesh.faces.astype(np.uint32))
    res, _ = h.send("GET", "/v1/mesh-result/4/3", content_type=None)
    assert res.status == 400
    assert h.send("GET", "/v1/mesh-result/x/0", content_type=None)[0].status == 400
