"""bim/inputs.py の点の読みと、開く・子の空きの不足(詳細設計 §18.7.2・§18.7.3)。"""

from __future__ import annotations

import errno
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
