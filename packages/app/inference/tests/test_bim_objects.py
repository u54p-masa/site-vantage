"""bim/objects.py の子の段取り・つなぐと分けるの点の選び・取り消し・決まった結果・誤り(詳細設計 §20.7.2・§20.3.3)。

小さな形(床の上の箱と壁 1 面)を tests/bim_room.py の floor_scene で作る。孫の代わりに同じプロセスで面張りする
`fakes.objbuild.Inline` を使う試験と、本物の孫(objworker.Worker)を使う試験がある。
"""

from __future__ import annotations

import io
import json
import logging
import time
from pathlib import Path
from typing import Any

import numpy as np
import psutil
import pytest

import bim_room
from fakes import objbuild
from fakes.objbuild import Inline
from sv_inference.bim import clusters, contact, explain, naming, objects, objfiles, objmesh, objview
from sv_inference.input_job import InputJobs
from sv_inference.lanes import Lanes
from sv_inference.mesh import child as mesh_child
from sv_inference.progress import CancelToken, ProgressTable

COND = dict(bim_room.OBJECT_CONDITIONS)


class InlineTetra(Inline):
    """面張りを小さな閉じた形に替えた Inline(点の選びの試験で面張りの成否を混ぜない)。"""

    def run(self, task: Path, check: Any = lambda: None) -> str:
        from sv_inference.bim import objworker

        return objworker.handle(task, objbuild.tetra)


TWO = [((1.5, 1.5, 0.0), (0.4, 0.4, 0.4)), ((3.5, 3.5, 0.0), (0.4, 0.4, 0.4))]


def _result(job: Path) -> tuple[dict[str, Any], list[bytes]]:
    return objects.parse_result((job / "result.svf").read_bytes())


def test_ut_2763_stages(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """UT-2763 run の子は remove → cluster → mesh の順で、進みの mesh の行は detail に塊の総数、ratio に済んだ割合を出す。"""
    pts, cols, members = bim_room.floor_scene(TWO, wall=True)
    bim_room.scene_job(tmp_path, pts, cols, members)
    calls: list[str] = []
    for module, name in ((explain, "remove"), (clusters, "split"), (contact, "supplement"), (objview, "select"),
                         (objmesh, "build"), (naming, "describe")):
        real = getattr(module, name)
        monkeypatch.setattr(module, name, lambda *a, _n=f"{module.__name__.split('.')[-1]}.{name}", _r=real, **k:
                            (calls.append(_n), _r(*a, **k))[1])
    lines: list[tuple[str, float, int | None]] = []
    code = objects.run_job(tmp_path, 1, lambda *a: lines.append(a), CancelToken(0), worker_factory=Inline)
    assert code == 0
    per = ["contact.supplement", "objview.select", "objmesh.build", "naming.describe"]
    assert calls == ["explain.remove", "clusters.split"] + per * 2
    stages = [s for s, _, _ in lines]
    assert stages == sorted(stages, key=["remove", "cluster", "mesh"].index)
    mesh = [(r, d) for s, r, d in lines if s == "mesh"]
    assert [d for _, d in mesh] == [2, 2, 2] and [r for r, _ in mesh] == [0.0, 0.5, 1.0]
    assert all(d is None for s, _, d in lines if s != "mesh")
    head, blobs = _result(tmp_path)
    assert len(head["objects"]) == 2 and len(blobs) == 4
    # 子の入口(本物の孫と同じ形の行): 標準出力は {stage, ratio, detail} の行だけ
    job = tmp_path / "main"
    pts, cols, members = bim_room.floor_scene(TWO[:1])
    bim_room.scene_job(job, pts, cols, members, panoramas=[])
    out = io.StringIO()
    assert objects.main(job, 1, io.StringIO(""), out, f"{objbuild.PATH}:tetra") == 0
    rows = [json.loads(x) for x in out.getvalue().splitlines()]
    assert all(set(r) == {"stage", "ratio", "detail"} for r in rows)
    assert [r for r in rows if r["stage"] == "mesh"][-1] == {"stage": "mesh", "ratio": 1.0, "detail": 1}


def _targets(tmp_path: Path) -> tuple[list[dict[str, Any]], list[bytes], np.ndarray, np.ndarray, list[dict[str, Any]]]:
    """床の上の近い 2 つの箱 P・Q を 1 つずつ run して、対象(外接箱と GLB)と 2 つの箱の点を返す。"""
    p_box = ((1.5, 1.5, 0.0), (0.4, 0.4, 0.4))
    q_box = ((1.5 + 0.4 + 0.08, 1.5, 0.0), (0.4, 0.4, 0.4))  # 面の間が 8 cm
    targets, glbs = [], []
    for k, b in enumerate((p_box, q_box)):
        pts, cols, members = bim_room.floor_scene([b])
        job = tmp_path / f"run{k}"
        bim_room.scene_job(job, pts, cols, members, panoramas=[])
        assert objects.run_job(job, 1, lambda *a: None, CancelToken(0), worker_factory=Inline) == 0
        head, blobs = _result(job)
        (o,) = head["objects"]
        targets.append({"id": bim_room.member_id(10 + k), "box": o["box"], "blob": f"glb-{k}"})
        glbs.append(blobs[o["glb"]])
    pts, cols, members = bim_room.floor_scene([p_box, q_box])
    return targets, glbs, pts, cols, members


def _distance(glb: bytes, box: dict[str, Any], points: np.ndarray) -> np.ndarray:
    import open3d as o3d

    v, _, f = objfiles.read_glb(glb)
    scene = o3d.t.geometry.RaycastingScene()
    scene.add_triangles(o3d.core.Tensor((v + np.asarray(box["center"])).astype(np.float32)),
                        o3d.core.Tensor(f.astype(np.uint32)))
    return scene.compute_distance(o3d.core.Tensor(np.asarray(points, np.float32))).numpy()


def test_ut_2764_join_split(tmp_path: Path) -> None:
    """UT-2764 join は対象の点の和集合を 1 塊にし、split は平面の表と裏に分けて点の多いほうを keep にする。"""
    targets, glbs, pts, cols, members = _targets(tmp_path)
    gap = np.array([[1.74, 1.5, z] for z in np.arange(0.1, 0.3, 0.01)])  # P・Q の面の間(両方の対象の点)
    probe = np.array([[1.5, 1.5, 0.4 + d] for d in np.arange(0.05, 0.07, 0.0005)])
    dist = _distance(glbs[0], targets[0]["box"], probe)
    outside = probe[(dist > COND["voxel"] + 0.0009) & (dist < COND["voxel"] + 0.002)][:3]  # c ボクセル + 0.001 前後
    assert len(outside) > 0
    assert (_distance(glbs[0], targets[0]["box"], gap) <= COND["voxel"]).all()
    assert (_distance(glbs[1], targets[1]["box"], gap) <= COND["voxel"]).all()
    allp = np.vstack([pts, gap, outside])
    allc = np.vstack([cols, np.full((len(gap) + len(outside), 3), 7, np.uint8)])
    job = tmp_path / "join"
    bim_room.scene_job(job, allp, allc, members, panoramas=[], mode="join", targets=targets, glbs=glbs)
    assert objects.run_job(job, 1, lambda *a: None, CancelToken(0), worker_factory=Inline) == 0
    head, _ = _result(job)
    (joined,) = head["objects"]  # a
    boxes = (allp[:, 2] > COND["explainWall"] + 1e-6) & (np.abs(allp[:, 0] - 1.74) <= 0.44 + 1e-9) \
        & (np.abs(allp[:, 1] - 1.5) <= 0.2 + 1e-9)
    expected = int(boxes.sum()) - len(outside)
    assert joined["points"] == expected and joined["role"] is None
    job = tmp_path / "split"
    cx = targets[0]["box"]["center"][0]
    plane = {"point": [cx + 0.1, 0.0, 0.0], "normal": [2.0, 0.0, 0.0]}
    bim_room.scene_job(job, allp, allc, members, panoramas=[], mode="split", targets=targets[:1], glbs=glbs[:1],
                       plane=plane)
    assert objects.run_job(job, 1, lambda *a: None, CancelToken(0), worker_factory=Inline) == 0
    head, _ = _result(job)
    keep, new = head["objects"]  # b
    assert (keep["role"], new["role"]) == ("keep", "new") and keep["points"] > new["points"]
    assert keep["box"]["center"][0] < cx + 0.1 < new["box"]["center"][0]


def _split_counts(tmp_path: Path, front: int, back: int, on_plane: int, monkeypatch: pytest.MonkeyPatch
                  ) -> tuple[dict[str, Any], int]:
    """対象の点の選びを決めた点に替え、平面 x = 0(法線 +x)の表 front・裏 back・平面の上 on_plane の点で split する。"""
    xs = np.concatenate([np.full(front, 0.5), np.full(back, -0.5), np.zeros(on_plane)])
    pts = np.stack([xs, np.linspace(0, 1, len(xs)), np.full(len(xs), 1.0)], axis=1) + np.array([3.0, 3.0, 0.0])
    monkeypatch.setattr(objects, "target_points", lambda positions, remaining, *a: remaining)
    box = {"center": [3.0, 3.5, 1.0], "size": [1.2, 1.2, 0.2], "yaw": 0.0}
    glb = objfiles.write_glb(np.zeros((3, 3)), np.zeros((3, 3), np.uint8), np.array([[0, 1, 2]]))
    bim_room.scene_job(tmp_path, pts, np.zeros((len(pts), 3), np.uint8), [], panoramas=[], mode="split",
                       targets=[{"id": bim_room.member_id(9), "box": box, "blob": "glb-0"}], glbs=[glb],
                       plane={"point": [3.0, 0.0, 0.0], "normal": [1.0, 0.0, 0.0]})
    code = objects.run_job(tmp_path, 1, lambda *a: None, CancelToken(0), worker_factory=InlineTetra)
    return _result(tmp_path)[0], code


def test_ut_2765_split_too_small(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """UT-2765 split の片側が捨てる塊の点の数に満たなければ splitTooSmall、同じ数なら表を keep、平面の上は表。"""
    head, code = _split_counts(tmp_path / "a", 1000, 499, 0, monkeypatch)  # a
    assert code == 0 and head["status"] == "splitTooSmall" and head["objects"] == []
    head, _ = _split_counts(tmp_path / "b", 600, 600, 0, monkeypatch)  # b
    keep = next(o for o in head["objects"] if o["role"] == "keep")
    assert keep["box"]["center"][0] > 3.0 and keep["points"] == 600
    head, _ = _split_counts(tmp_path / "c", 500, 600, 100, monkeypatch)  # c 距離 0 の点は表に数える
    keep = next(o for o in head["objects"] if o["role"] == "keep")
    assert keep["points"] == 600 and keep["box"]["center"][0] > 3.0 - 1e-6


def test_ut_2766_cancel(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """UT-2766 取り消しは段の確かめで止め、孫が止まらなければ mesh/child.py が 2 秒で子と孫を終わらせる。"""
    pts, cols, members = bim_room.floor_scene(TWO, wall=True)
    bim_room.scene_job(tmp_path / "a", pts, cols, members, panoramas=[])
    token = CancelToken(0)
    real_domain, real_split = explain.domain, clusters.split
    seen: list[str] = []
    monkeypatch.setattr(explain, "domain", lambda *a, **k: (token.cancel(), real_domain(*a, **k))[1])  # a
    monkeypatch.setattr(clusters, "split", lambda *a, **k: (seen.append("split"), real_split(*a, **k))[1])
    assert objects.run_job(tmp_path / "a", 1, lambda *a: None, token, worker_factory=Inline) == 12
    assert seen == [] and not (tmp_path / "a" / "result.svf").exists()
    monkeypatch.setattr(explain, "domain", real_domain)
    bim_room.scene_job(tmp_path / "b", pts, cols, members, panoramas=[])
    token = CancelToken(0)
    supp: list[int] = []
    real_supp = contact.supplement
    monkeypatch.setattr(contact, "supplement", lambda *a, **k: (supp.append(1), real_supp(*a, **k))[1])

    def emit(stage: str, ratio: float, detail: Any) -> None:
        if stage == "cluster" and 0 < ratio < 1:
            token.cancel()  # b 連結の途中

    assert objects.run_job(tmp_path / "b", 1, emit, token, worker_factory=Inline) == 12 and supp == []
    monkeypatch.undo()
    # c 本物の子(mesh-child --mode bim-objects)と、10 秒眠る孫
    job = tmp_path / "c"
    pts, cols, members = bim_room.floor_scene(TWO[:1])
    bim_room.scene_job(job, pts, cols, members, panoramas=[])
    data = (job / "input.bin").read_bytes()
    header = json.loads((job / "header.json").read_text())
    procs: list[Any] = []

    def runner(job_dir: Path, threads: int, tok: Any, on_progress: Any, mode: str) -> Any:
        command = mesh_child.child_command(job_dir, threads, mode) + ["--worker-build", f"{objbuild.PATH}:sleep_long"]
        return mesh_child.run_child(job_dir, threads, tok, on_progress, command=command, mode=mode,
                                    on_spawn=procs.append)

    lanes, table = Lanes(), ProgressTable()
    jobs = InputJobs(tmp_path / "work", lanes, table, runner=runner, free_bytes=lambda p: 10**15)
    jobs.clear()
    import hashlib

    jobs.open(5, "bimObjects", header, len(data))
    jobs.part(5, 0, data)
    jobs.close(5, 1, len(data), hashlib.sha256(data).hexdigest())
    deadline = time.monotonic() + 60
    family: list[psutil.Process] = []
    while time.monotonic() < deadline:
        answer = table.answer(5)
        if answer.get("stage") == "mesh" and procs:
            family = psutil.Process(procs[0].pid).children(recursive=True)
            if family:
                break
        time.sleep(0.05)
    assert family, "孫が起きない"
    time.sleep(0.5)
    started = time.monotonic()
    assert table.cancel(5)
    while table.answer(5).get("state") != "cancelled":
        assert time.monotonic() - started < 10
        time.sleep(0.05)
    while procs[0].poll() is None or any(p.is_running() and p.status() != psutil.STATUS_ZOMBIE for p in family):
        assert time.monotonic() - started < 2 + 3
        time.sleep(0.05)


def _two_runs(tmp_path: Path, seed: int) -> tuple[dict[str, Any], list[bytes]]:
    pts, cols, members = bim_room.floor_scene(TWO)
    bim_room.scene_job(tmp_path, pts, cols, members, conditions={**COND, "seed": seed})
    assert objects.run_job(tmp_path, 1, lambda *a: None, CancelToken(0)) == 0
    return _result(tmp_path)


def test_ut_2767_deterministic(tmp_path: Path) -> None:
    """UT-2767 同じ要求を 2 回流すと GLB と印のバイト列が同じ(本物の孫。Open3D のスレッドは 1)。"""
    first = _two_runs(tmp_path / "a", 0)
    second = _two_runs(tmp_path / "b", 0)
    assert [o["box"] for o in first[0]["objects"]] == [o["box"] for o in second[0]["objects"]]
    assert first[1] == second[1] and len(first[1]) == 4
    other = _two_runs(tmp_path / "c", 7)
    assert len(other[0]["objects"]) == 2
    from sv_inference.bim import objworker

    assert objworker.worker_env()["OMP_NUM_THREADS"] == "1"


MARK = "objects-secret-4711"


def test_ut_2768_errors(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str],
                        caplog: pytest.LogCaptureFixture) -> None:
    """UT-2768 誤りは §18.7.3 の写しに従い、塊が 0 でも全部を飛ばしても ok で空の列と統計を返す。"""
    caplog.set_level(logging.DEBUG)
    floor_only, cols, members = bim_room.floor_scene([])
    bim_room.scene_job(tmp_path / "a", floor_only, cols, members, panoramas=[])
    assert objects.run_job(tmp_path / "a", 1, lambda *a: None, CancelToken(0), worker_factory=Inline) == 0  # a
    head, _ = _result(tmp_path / "a")
    assert head["status"] == "ok" and head["objects"] == [] and head["stats"]["remaining"] == 0
    assert set(head["stats"]) == {"points", "removed", "remaining", "clusters", "discarded", "skipped", "overLimit",
                                  "supplemented", "noMembrane", "objects", "durationMs"}
    pts, cols, members = bim_room.floor_scene(TWO[:1])
    for k, (exc, code) in enumerate(((MemoryError(), 10), (ValueError(MARK), 1),
                                     (OSError(28, "no space"), 11))):  # b・c
        job = tmp_path / f"b{k}"
        bim_room.scene_job(job, pts, cols, members, panoramas=[])
        monkeypatch.setattr(clusters, "split", lambda *a, _e=exc, **kw: (_ for _ in ()).throw(_e))
        out = io.StringIO()
        assert objects.main(job, 1, io.StringIO(""), out, f"{objbuild.PATH}:tetra") == code
        assert MARK not in out.getvalue()
    captured = capsys.readouterr()
    assert MARK not in captured.out and MARK not in captured.err and MARK not in caplog.text
    monkeypatch.undo()
    from sv_inference.bim.schema import SchemaError, parse_objects_header  # d

    header = json.loads((tmp_path / "b0" / "header.json").read_text())
    header["conditions"].pop("fillGrid")
    with pytest.raises(SchemaError):
        parse_objects_header(header)


def test_ut_w1461_mode_branches(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """UT-W1461 objects の mode ごとの分岐と、統計の理由ごとの数。"""
    glb = objfiles.write_glb(np.array([[0, 0, 0], [0.1, 0, 0], [0, 0.1, 0]]), np.zeros((3, 3), np.uint8),
                             np.array([[0, 1, 2]]))
    floor_only, cols, members = bim_room.floor_scene([])
    targets = [{"id": bim_room.member_id(20 + k), "box": {"center": [1.0 + k, 1.0, 0.0], "size": [0.3, 0.3, 0.1],
                                                          "yaw": 0.0}, "blob": f"glb-{k}"} for k in range(2)]
    bim_room.scene_job(tmp_path / "a", floor_only, cols, members, panoramas=[], mode="join", targets=targets,
                       glbs=[glb, glb])
    assert objects.run_job(tmp_path / "a", 1, lambda *a: None, CancelToken(0), worker_factory=Inline) == 0  # a
    head, _ = _result(tmp_path / "a")
    assert head["status"] == "ok" and head["objects"] == [] and head["stats"]["clusters"] == 0
    bim_room.scene_job(tmp_path / "b", floor_only, cols, members, panoramas=[], mode="split", targets=targets[:1],
                       glbs=[glb], plane={"point": [1.0, 1.0, 0.0], "normal": [0.0, 0.0, 1.0]})
    assert objects.run_job(tmp_path / "b", 1, lambda *a: None, CancelToken(0), worker_factory=Inline) == 0  # b
    assert _result(tmp_path / "b")[0]["status"] == "splitTooSmall"
    four = TWO + [((1.5, 3.5, 0.0), (0.4, 0.4, 0.4)), ((3.5, 1.5, 0.0), (0.4, 0.4, 0.4))]  # c
    pts, cols, members = bim_room.floor_scene(four + [((5.0, 5.0, 0.0), (0.4, 0.4, 0.4))])
    pts = np.vstack([pts, np.stack([np.linspace(0.3, 5.7, 3000), np.full(3000, 5.8), np.full(3000, 1.0)], axis=1)])
    cols = np.vstack([cols, np.zeros((3000, 3), np.uint8)])
    bim_room.scene_job(tmp_path / "c", pts, cols, members, panoramas=[], conditions={**COND, "tooLargeEdge": 5})
    outcomes = iter(["timeout", "failed", "empty"])

    class Mixed(Inline):
        def run(self, task: Path, check: Any = lambda: None) -> str:
            return next(outcomes, None) or super().run(task, check)

    assert objects.run_job(tmp_path / "c", 1, lambda *a: None, CancelToken(0), worker_factory=Mixed) == 0
    head, _ = _result(tmp_path / "c")
    assert head["stats"]["skipped"] == {"tooLarge": 1, "timeout": 1, "failed": 1, "empty": 1}
    assert len(head["objects"]) == 2
    assert objects._glb_bytes(glb + bytes(8)) == glb and objects._glb_bytes(b"xx") == b"xx"
