"""bim/inputs.py の点の読みと、開く・子の空きの不足(詳細設計 §18.7.2・§18.7.3)。"""

from __future__ import annotations

import errno
import json
from pathlib import Path
from typing import Any

import numpy as np
import pytest

from bim_room import sample_job, small_body, small_header
from sv_inference.bim import fit, inputs
from sv_inference.bim.schema import parse_fit_header
from sv_inference.input_job import DISK_RESERVE, InputJobs, JobError
from sv_inference.lanes import Lanes
from sv_inference.mesh import result as result_frame
from sv_inference.progress import CancelToken, ProgressTable


def test_ut_2372_memmap(tmp_path: Path) -> None:
    """UT-2372 inputs.py は input.bin を塊の表の位置で memmap し、float32 の (n, 3) と uint8 の (n,) を写しなしで返す。"""
    pts = np.array([[1, 2, 3], [4, 5, 6], [7, 8, 9], [10, 11, 12], [13, 14, 15]], np.float32)
    kinds = np.array([1, 2, 3, 6, 7], np.uint8)
    job = tmp_path / "jobs" / "1"
    job.mkdir(parents=True)
    (job / "input.bin").write_bytes(small_body(pts, kinds))
    assert (job / "input.bin").stat().st_size == 60 + 8
    before = sorted(p.name for p in tmp_path.rglob("*"))
    positions, got = inputs.load(parse_fit_header(small_header(5)), job / "input.bin")
    assert positions.dtype == np.float32 and positions.shape == (5, 3) and np.array_equal(positions, pts)
    assert got.dtype == np.uint8 and got.shape == (5,) and np.array_equal(got, kinds)
    assert isinstance(positions.base, np.memmap) or isinstance(positions, np.memmap)
    assert isinstance(got.base, np.memmap) or isinstance(got, np.memmap)
    assert sorted(p.name for p in tmp_path.rglob("*")) == before


def test_ut_2374_disk(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """UT-2374 開くときの空きが totalBytes + 2 GiB に満たなければ 503 disk、子の空きの不足は終わり方 11。"""
    head = small_header(10)
    total = 132
    for free, ok in ((total + DISK_RESERVE - 1, False), (total + DISK_RESERVE, True)):
        jobs = InputJobs(tmp_path / str(free), Lanes(), ProgressTable(), free_bytes=lambda _p, f=free: f)
        if ok:
            assert jobs.open(1, "bimFit", head, total) == {"requestId": 1}
        else:
            with pytest.raises(JobError) as err:
                jobs.open(1, "bimFit", head, total)
            assert (err.value.status, err.value.code) == (503, "disk")
    job = tmp_path / "job"
    sample_job(job)

    def full(_path: Path, _body: bytes) -> None:
        raise OSError(errno.ENOSPC, "no space")

    monkeypatch.setattr(result_frame, "write", full)
    assert fit.run_job(job, 2, lambda *_: None, CancelToken(0)) == 11


# ---- オブジェクト化の形 2(詳細設計 §20.3.4・§20.7.1) ----

def _objects_job(tmp_path: Path, n: int, glbs: list[bytes] | None = None, mode: str = "run") -> dict[str, Any]:
    import bim_room

    rel = np.arange(n * 3, dtype=np.float32).reshape(n, 3)
    colors = (np.arange(n * 3) % 251).astype(np.uint8).reshape(n, 3)
    labels = (np.arange(n) % 3).astype(np.uint8)
    targets = None
    plane = None
    if glbs:
        targets = [{"id": bim_room.member_id(30 + k), "box": {"center": [0, 0, 0], "size": [1, 1, 1], "yaw": 0},
                    "blob": f"glb-{k}"} for k in range(len(glbs))]
    if mode == "split":
        plane = {"point": [0, 0, 0], "normal": [1, 0, 0]}
    return bim_room.scene_job(tmp_path, rel, colors, [], labels=labels, mode=mode, targets=targets, plane=plane,
                              glbs=glbs)


def test_ut_2769_objects_input(tmp_path: Path) -> None:
    """UT-2769 形 2 の見出しは塊の表の並びと長さを確かめ、読みが位置・色・ラベルの番号の 3 つの配列と対象の GLB を返す。"""
    from sv_inference.bim.schema import SchemaError, parse_objects_header

    head = _objects_job(tmp_path / "a", 5)  # a
    assert [(b["name"], b["length"]) for b in head["blobs"]] == [("positions", 60), ("colors", 16), ("labels", 8)]
    header = parse_objects_header(head)
    pos, col, lab, glbs = inputs.load_objects(header, tmp_path / "a" / "input.bin")
    assert pos.dtype == np.float32 and pos.shape == (5, 3) and pos[4].tolist() == [12.0, 13.0, 14.0]
    assert col.dtype == np.uint8 and col.shape == (5, 3) and col.reshape(-1).tolist() == list(range(15))
    assert lab.dtype == np.uint8 and lab.tolist() == [0, 1, 2, 0, 1] and glbs == {}
    blobs = [b"glTF" + bytes(8) + b"x" * 4, b"glTF" + bytes(12) + b"y" * 4]  # b
    head = _objects_job(tmp_path / "b", 5, blobs, mode="join")
    pos, col, lab, glbs = inputs.load_objects(parse_objects_header(head), tmp_path / "b" / "input.bin")
    assert glbs == {"glb-0": blobs[0], "glb-1": blobs[1]}
    bad = []
    c = json.loads(json.dumps(head))
    c["blobs"][1]["length"] = 15  # c 色を詰めていない
    bad.append(c)
    d = json.loads(json.dumps(head))
    d["blobs"][3]["length"] = 0  # d 長さ 0 の glb の塊
    bad.append(d)
    e = json.loads(json.dumps(head))
    for blob in e["blobs"][3:]:
        blob["offset"] += 4  # e labels と glb の間に隙間
    bad.append(e)
    f = json.loads(json.dumps(head))
    f["points"]["format"] = 1  # f
    bad.append(f)
    g = json.loads(json.dumps(head))
    g["blobs"][3]["name"] = "other"
    bad.append(g)
    h = json.loads(json.dumps(head))
    h["blobs"] = h["blobs"][:2]
    bad.append(h)
    order = json.loads(json.dumps(head))
    order["targets"] = order["targets"][::-1]
    bad.append(order)
    for value in bad:
        with pytest.raises(SchemaError):
            parse_objects_header(value)
