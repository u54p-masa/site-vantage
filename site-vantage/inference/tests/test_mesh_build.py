"""mesh/build.py の段取り(詳細設計 §17.7.4・§17.7.3)。縮めた合成の部屋(間隔 2 cm・ボクセル 5 cm)で流す。"""

from __future__ import annotations

import errno
import hashlib
import io
import json
import logging
import shutil
from pathlib import Path
from typing import Any, Callable

import numpy as np
import pytest

import mesh_room
from sv_inference.mesh import build, stages
from sv_inference.mesh import result as result_frame
from sv_inference.mesh.holes import FillResult
from sv_inference.mesh.schema import MeshArrays, PanoUse
from sv_inference.progress import Cancelled, CancelToken

VOXEL = 0.05


@pytest.fixture(scope="module")
def room() -> mesh_room.Room:
    return mesh_room.generate_room(mesh_room.load_spec(), spacing=0.02)


@pytest.fixture(scope="module")
def inputs(room: mesh_room.Room, tmp_path_factory: pytest.TempPathFactory) -> dict[str, mesh_room.RoomInput]:
    base = tmp_path_factory.mktemp("room-inputs")
    return {"one": mesh_room.build_input(room, base / "one", panoramas=[2], voxel=VOXEL),
            "three": mesh_room.build_input(room, base / "three", voxel=VOXEL),
            "estimate": mesh_room.build_input(room, base / "estimate", panoramas=[2], voxel=VOXEL, estimate=True),
            "seed": mesh_room.build_input(room, base / "seed", panoramas=[0, 2], voxel=VOXEL, seed=7)}


def _copy(src: mesh_room.RoomInput, dest: Path) -> Path:
    dest.mkdir(parents=True)
    for name in ("header.json", "input.bin"):
        shutil.copyfile(src.job_dir / name, dest / name)
    return dest


class Recorder:
    """段の関数をつつんで呼ばれた順と引数を控える(中身は本物か、差し替えた関数を呼ぶ)。"""

    def __init__(self, monkeypatch: pytest.MonkeyPatch) -> None:
        self.calls: list[tuple[str, dict[str, Any]]] = []
        self._mp = monkeypatch

    def wrap(self, name: str, replace: Callable[..., Any] | None = None,
             after: Callable[..., None] | None = None) -> None:
        real = getattr(stages, name)

        def call(*args: Any, **kwargs: Any) -> Any:
            self.calls.append((name, {"args": args, "kwargs": kwargs}))
            out = (replace or real)(*args, **kwargs)
            if after is not None:
                after(*args, **kwargs)
            return out

        self._mp.setattr(stages, name, call)

    def names(self) -> list[str]:
        return [n for n, _ in self.calls]


ORIENT = stages.orient_normals
_REAL_DISTANCE = stages.distance_marks
ALL = ["estimate_normals", "orient_normals", "depth_for", "poisson", "trim_density", "remove_membranes",
       "fill_holes", "clip_to_box", "colorize", "distance_marks"]


def _run(job: Path, token: CancelToken | None = None) -> list[tuple[str, float]]:
    events: list[tuple[str, float]] = []
    build.run_job(job, 2, lambda stage, ratio, detail: events.append((stage, ratio)), token or CancelToken(0))
    return events


def test_ut_2182_order(inputs: dict, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """UT-2182 build.py は normals → poisson → membrane → holes → clip → color の順に段を呼び、段の名前で進みを出す。"""
    rec = Recorder(monkeypatch)
    for name in ALL:
        rec.wrap(name)
    job = _copy(inputs["one"], tmp_path / "job")
    events = _run(job)
    assert rec.names() == ["depth_for", "estimate_normals", "orient_normals", "poisson", "trim_density",
                           "remove_membranes", "clip_to_box", "colorize", "distance_marks"]
    calls = dict(rec.calls)
    assert calls["orient_normals"]["kwargs"]["fallback"] == "nearest"
    membrane_args = calls["remove_membranes"]["args"]
    assert membrane_args[3] is None and membrane_args[4] == 3
    box = calls["clip_to_box"]["args"][1]
    assert box.half == tuple(inputs["one"].header["box"]["half"])
    stages_seen = []
    for stage, _ in events:
        if not stages_seen or stages_seen[-1] != stage:
            stages_seen.append(stage)
    assert stages_seen == ["normals", "poisson", "membrane", "holes", "clip", "color"]
    for stage in stages_seen:
        ratios = [r for s, r in events if s == stage]
        assert ratios == sorted(ratios)
    header, arrays = result_frame.parse((job / "result.svf").read_bytes())
    assert header["status"] == "ok" and header["depth"] == {"value": 9, "auto": True}
    assert header["stats"]["skippedStages"] == [{"stage": "holes", "reason": "conditionOff"}]
    assert header["panoramas"] == [{"index": 0, "membrane": {"state": "used"}, "holes": {"state": "notPlanned"}}]
    assert header["libs"]["open3d"] and len(arrays["marks"]) == header["counts"]["faces"] > 0


def test_ut_2181_cancel_points(inputs: dict, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """UT-2181 子は段の間と段の中の区切り(パノラマごと・光線の束ごと)で取り消しを確かめる。"""
    first = CancelToken(0)
    rec = Recorder(monkeypatch)
    rec.wrap("orient_normals", after=lambda *a, **k: first.cancel())
    rec.wrap("poisson")
    job = _copy(inputs["one"], tmp_path / "a")
    with pytest.raises(Cancelled):  # a
        _run(job, first)
    assert "poisson" not in rec.names() and not (job / "result.svf").exists()
    monkeypatch.setattr(stages, "orient_normals", ORIENT)
    from sv_inference.mesh import membrane

    token = CancelToken(0)
    origins: list[tuple[float, ...]] = []
    real_cast = membrane.cast

    def cast(scene: Any, origin: np.ndarray, directions: np.ndarray, empty: bool) -> Any:
        origins.append(tuple(np.round(origin, 4)))
        token.cancel()  # 1 枚目のパノラマの最初の束の後に印
        return real_cast(scene, origin, directions, empty)

    monkeypatch.setattr(membrane, "cast", cast)
    job = _copy(inputs["three"], tmp_path / "b")
    with pytest.raises(Cancelled):  # b
        _run(job, token)
    assert len(set(origins)) == 1 and not (job / "result.svf").exists()


def _fill_of(points: np.ndarray, count: int) -> FillResult:
    rng = np.random.default_rng(0)
    base = points[rng.choice(len(points), count, replace=False)] + 0.001
    normals = np.tile([0.0, 1.0, 0.0], (count, 1))
    return FillResult(base, np.full((count, 3), 7, np.uint8), normals, np.zeros(count, np.int64),
                      {0: PanoUse("used")})


def test_ut_2183_holes(inputs: dict, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """UT-2183 穴の補完は補う点があれば normals〜membrane を補う点を fixed にして 1 回だけやり直し、無ければやり直さない。"""
    rec = Recorder(monkeypatch)
    rec.wrap("estimate_normals")
    rec.wrap("fill_holes", replace=lambda mesh, points, grids, extent, voxel, step=None: _fill_of(points, 100))
    _run(_copy(inputs["estimate"], tmp_path / "a"))  # a
    assert rec.names().count("estimate_normals") == 2 and rec.names().count("fill_holes") == 1
    second = [c for n, c in rec.calls if n == "estimate_normals"][1]
    flags = second["args"][2][0]
    assert flags.sum() == 100 and flags[-100:].all()
    rec.calls.clear()
    rec.wrap("fill_holes", replace=lambda mesh, points, grids, extent, voxel, step=None: _fill_of(points, 0))
    job = _copy(inputs["estimate"], tmp_path / "b")  # b
    _run(job)
    assert rec.names().count("estimate_normals") == 1
    header, _ = result_frame.parse((job / "result.svf").read_bytes())
    assert header["stats"]["skippedStages"] == [] and header["stats"]["points"]["filled"] == 0
    rec.calls.clear()
    job = _copy(inputs["estimate"], tmp_path / "c")  # c: holeFill 偽(推定の塊も外す必要は無い形で、条件だけ切る)
    head = json.loads((job / "header.json").read_text())
    head["conditions"]["holeFill"] = False
    for pano in head["panoramas"]:
        pano["estimate"] = False
    blobs = [b for b in head["blobs"] if not b["name"].startswith(("estimate-", "rgb-"))]
    head["blobs"] = blobs
    (job / "header.json").write_text(json.dumps(head))
    data = (job / "input.bin").read_bytes()[: blobs[-1]["offset"] + blobs[-1]["length"]]
    (job / "input.bin").write_bytes(data)
    _run(job)
    header, _ = result_frame.parse((job / "result.svf").read_bytes())
    assert header["stats"]["skippedStages"] == [{"stage": "holes", "reason": "conditionOff"}]
    assert "fill_holes" not in rec.names()
    job = _copy(inputs["one"], tmp_path / "d")  # d: 推定のあるパノラマが無い(holeFill 真)
    head = json.loads((job / "header.json").read_text())
    head["conditions"]["holeFill"] = True
    (job / "header.json").write_text(json.dumps(head))
    _run(job)
    header, _ = result_frame.parse((job / "result.svf").read_bytes())
    assert header["stats"]["skippedStages"] == [{"stage": "holes", "reason": "noDepthEstimate"}]


def test_ut_2184_filled_marks(inputs: dict, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """UT-2184 補完で足した面は 3 頂点の最も近い点がすべて補う点の面で、印は clip の parent で写す。"""
    fill_pts = np.array([[0.1, 0.1, 0.1], [0.2, 0.1, 0.1], [0.1, 0.2, 0.1]])
    rep_like = np.array([[-0.5, -0.5, -0.5], [-0.6, -0.5, -0.5], [-0.5, -0.6, -0.5]])
    # 面 0: 補う点 1・面 1: 2・面 2: 0・面 3: 全部(3)
    verts = np.concatenate([fill_pts, rep_like])
    faces = np.array([[0, 3, 4], [0, 1, 3], [3, 4, 5], [0, 1, 2]])
    rerun_mesh = MeshArrays(verts, faces)
    count = {"poisson": 0}

    def fake_poisson(points: np.ndarray, normals: np.ndarray, depth: int) -> Any:
        count["poisson"] += 1
        return rerun_mesh, np.ones(len(verts))

    def fake_fill(mesh: Any, points: np.ndarray, grids: Any, extent: Any, voxel: Any, step: Any = None) -> FillResult:
        return FillResult(fill_pts, np.full((3, 3), 9, np.uint8), np.tile([0, 0, 1.0], (3, 1)), np.zeros(3, np.int64),
                          {0: PanoUse("used")})

    split = MeshArrays(verts, np.array([[0, 3, 4], [0, 1, 3], [0, 1, 3], [3, 4, 5], [0, 1, 2]]))
    rec = Recorder(monkeypatch)
    rec.wrap("poisson", replace=fake_poisson)
    rec.wrap("remove_membranes", replace=lambda mesh, marks, grids, rays, rounds, step=None: (
        mesh, np.zeros(mesh.face_count, np.uint8), np.arange(mesh.face_count), _stats()))
    rec.wrap("fill_holes", replace=fake_fill)
    rec.wrap("clip_to_box", replace=lambda mesh, box: (split, np.array([0, 1, 1, 2, 3])))
    job = _copy(inputs["estimate"], tmp_path / "job")
    _run(job)
    _, arrays = result_frame.parse((job / "result.svf").read_bytes())
    filled = (arrays["marks"] & 2) > 0
    assert filled.tolist() == [False, False, False, False, True]
    assert arrays["marks"][1] == arrays["marks"][2]


def _stats() -> Any:
    from sv_inference.mesh.membrane import MembraneStats

    return MembraneStats(rounds=1)


def test_ut_2185_seed_and_order(inputs: dict, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """UT-2185 段に入る前に Open3D と NumPy の乱数に見出しの種を与え、点は受けた順・パノラマは見出しの順に処理する。"""
    import open3d as o3d

    events: list[tuple[str, Any]] = []
    real_seed, real_rng = o3d.utility.random.seed, np.random.default_rng
    monkeypatch.setattr(o3d.utility.random, "seed", lambda s: (events.append(("o3d", s)), real_seed(s))[1])
    monkeypatch.setattr(np.random, "default_rng", lambda s=None: (events.append(("rng", s)), real_rng(s))[1])
    rec = Recorder(monkeypatch)
    rec.wrap("estimate_normals")
    rec.wrap("orient_normals")
    rec.wrap("poisson", after=lambda *a, **k: events.append(("poisson", None)))
    job = _copy(inputs["seed"], tmp_path / "job")
    _run(job)
    assert events[:2] == [("o3d", 7), ("rng", 7)] and ("poisson", None) in events
    points = rec.calls[0][1]["args"][0]
    expected = np.frombuffer((job / "input.bin").read_bytes()[: len(points) * 12], dtype="<f4").reshape(-1, 3)
    assert np.array_equal(points, expected.astype(np.float64))
    grids = [c for n, c in rec.calls if n == "orient_normals"][0]["args"][2]
    assert [g.index for g in grids] == [0, 1]


def test_ut_2186_inside_check(inputs: dict, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """UT-2186 返す前に頂点が箱の各辺の半分 + 0.1 mm の内かを確かめ、外れれば modelFailed、面が 0 なら empty。"""
    half = inputs["one"].header["box"]["half"]

    def tri(dx: float) -> MeshArrays:
        return MeshArrays(np.array([[half[0] + dx, 0, 0], [0, 0.1, 0], [0, 0, 0.1]]), np.array([[0, 1, 2]]))

    rec = Recorder(monkeypatch)
    rec.wrap("clip_to_box", replace=lambda mesh, box: (tri(2e-4), np.array([0])))  # a
    job = _copy(inputs["one"], tmp_path / "a")
    assert build.main(job, 2, io.StringIO(""), io.StringIO()) == build.EXIT_FAILED
    assert not (job / "result.svf").exists()
    rec.wrap("clip_to_box", replace=lambda mesh, box: (MeshArrays(np.zeros((0, 3)), np.zeros((0, 3))),
                                                       np.zeros(0, np.int64)))  # b
    job = _copy(inputs["one"], tmp_path / "b")
    assert build.main(job, 2, io.StringIO(""), io.StringIO()) == build.EXIT_DONE
    assert result_frame.parse((job / "result.svf").read_bytes())[0]["status"] == "empty"
    rec.wrap("clip_to_box", replace=lambda mesh, box: (tri(1e-4), np.array([0])))  # c
    job = _copy(inputs["one"], tmp_path / "c")
    assert build.main(job, 2, io.StringIO(""), io.StringIO()) == build.EXIT_DONE
    assert result_frame.parse((job / "result.svf").read_bytes())[0]["status"] == "ok"


@pytest.mark.parametrize("exc,code", [(MemoryError(), build.EXIT_MEMORY),
                                      (OSError(errno.ENOSPC, "no space"), build.EXIT_DISK),
                                      (OSError(errno.EACCES, "denied"), build.EXIT_FAILED),
                                      (RuntimeError("boom"), build.EXIT_FAILED)])
def test_ut_w1172_exit_codes(inputs: dict, tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
                             exc: BaseException, code: int) -> None:
    """UT-W1172 build.py の終わり方の分岐(MemoryError・空きの不足・他の OSError・段の例外)。"""
    def boom(*args: Any, **kwargs: Any) -> Any:
        raise exc

    monkeypatch.setattr(stages, "estimate_normals", boom)
    job = _copy(inputs["one"], tmp_path / "job")
    out = io.StringIO()
    assert build.main(job, 2, io.StringIO(""), out) == code
    assert not (job / "result.svf").exists()
    assert "boom" not in out.getvalue() and "denied" not in out.getvalue()


def test_ut_2192_no_leak(inputs: dict, room: mesh_room.Room, tmp_path: Path, harness_factory: Any,
                         caplog: pytest.LogCaptureFixture, monkeypatch: pytest.MonkeyPatch) -> None:
    """UT-2192 点・画像・メッシュを作業の置き場の外とログに書かない(本物の子で、開く〜結果の受け取りまで)。"""
    from sv_inference.input_job import InputJobs
    from sv_inference.lanes import Lanes
    from sv_inference.progress import ProgressTable
    from test_server_mesh import _progress, _upload, _wait

    caplog.set_level(logging.DEBUG)
    temp = tmp_path / "temp"
    temp.mkdir()
    monkeypatch.setenv("TMP", str(temp))
    monkeypatch.setenv("TEMP", str(temp))
    head = json.loads((inputs["one"].job_dir / "header.json").read_text())
    data = bytearray((inputs["one"].job_dir / "input.bin").read_bytes())
    np.frombuffer(data, dtype="<f4", count=1)  # 位置の先頭(x)に目印の値を入れる
    data[0:4] = np.array([1234.5678], dtype="<f4").tobytes()
    data = bytes(data)

    class Clock:
        now = 0.0

        def __call__(self) -> float:
            return self.now

    clock = Clock()
    lanes, table = Lanes(), ProgressTable()
    work = tmp_path / "work"
    jobs = InputJobs(work, lanes, table, clock=clock, free_bytes=lambda p: 10**15)
    jobs.clear()
    h = harness_factory(None, lanes=lanes, progress=table, jobs=jobs)
    _upload(h, 7, head, data)
    _wait(lambda: _progress(h, 7).get("state") in ("done", "failed"), 120)
    answer = _progress(h, 7)
    assert answer["state"] == "done"
    body = b"".join(h.send("GET", f"/v1/mesh-result/7/{k}", content_type=None)[0].body
                    for k in range(answer["result"]["parts"]))
    assert hashlib.sha256(body).hexdigest() == answer["result"]["sha256"]
    clock.now += 60
    jobs.sweep()
    assert not (work / "jobs" / "7").exists()
    text = caplog.text
    assert "1234.5678" not in text and "1234.567" not in text and str(work) not in text
    assert list(temp.iterdir()) == []
    assert sorted(p.name for p in tmp_path.iterdir()) == ["temp", "work"]


# ---- タイル化メッシュの段 lod(詳細設計 §19.7.1・§19.3.3) ----

def _with_tile(src: mesh_room.RoomInput, dest: Path, *, lod: bool = True) -> Path:
    job = _copy(src, dest)
    head = json.loads((job / "header.json").read_text())
    head["tile"] = {"name": "B2", "origin": [5.0, 5.0, 2.0]}
    if lod:
        head["tile"]["lod"] = {"ratios": [0.25, 0.0625]}
    (job / "header.json").write_text(json.dumps(head))
    return job


def _stage_runs(events: list[tuple[str, float]]) -> list[str]:
    seen: list[str] = []
    for stage, _ in events:
        if not seen or seen[-1] != stage:
            seen.append(stage)
    return seen


def test_ut_2566_lod_stage(inputs: dict, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """UT-2566 段 lod は見出しに tile.lod があるときだけ color の後に流し、結果に粗さの段の塊と counts.lod を足す。"""
    rec = Recorder(monkeypatch)
    for name in ALL + ["decimate_lod"]:
        rec.wrap(name)
    job = _with_tile(inputs["one"], tmp_path / "a")  # a
    events = _run(job)
    assert rec.names()[-3:] == ["colorize", "distance_marks", "decimate_lod"]
    assert _stage_runs(events) == ["normals", "poisson", "membrane", "holes", "clip", "color", "lod"]
    lod_ratios = [r for s, r in events if s == "lod"]
    assert lod_ratios == sorted(lod_ratios) and lod_ratios[0] == 0.0 and lod_ratios[-1] == 1.0
    header, arrays = result_frame.parse((job / "result.svf").read_bytes())
    counts = header["counts"]
    assert set(counts) == {"vertices", "faces", "l1", "l2", "lod"}
    assert set(counts["lod"]) == {"snapped", "retargeted", "outOfTolerance"}
    assert list(arrays) == ["vertices", "colors", "faces", "marks", "distances", "l1-vertices", "l1-colors",
                            "l1-faces", "l2-vertices", "l2-colors", "l2-faces"]
    for k, ratio in ((1, 0.25), (2, 0.0625)):
        assert counts[f"l{k}"] == {"vertices": len(arrays[f"l{k}-vertices"]), "faces": len(arrays[f"l{k}-faces"])}
        assert abs(counts[f"l{k}"]["faces"] / counts["faces"] - ratio) <= 0.1 * ratio
    rec.calls.clear()
    plain = _copy(inputs["one"], tmp_path / "b")  # b: tile なし(§16 の 1 つの箱)
    events = _run(plain)
    assert "decimate_lod" not in rec.names() and "lod" not in _stage_runs(events)
    header_b, arrays_b = result_frame.parse((plain / "result.svf").read_bytes())
    assert set(header_b["counts"]) == {"vertices", "faces"} and len(arrays_b) == 5
    rec.calls.clear()
    no_lod = _with_tile(inputs["one"], tmp_path / "c", lod=False)  # tile はあるが lod が無い
    _run(no_lod)
    assert "decimate_lod" not in rec.names()
    assert set(result_frame.parse((no_lod / "result.svf").read_bytes())[0]["counts"]) == {"vertices", "faces"}


def test_ut_2567_lod_cancel(inputs: dict, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """UT-2567 段 lod の取り消しは段の間で確かめる。"""
    from sv_inference.mesh import lod

    token = CancelToken(0)
    rec = Recorder(monkeypatch)
    rec.wrap("distance_marks", after=lambda *a, **k: token.cancel())  # a: color の終わり
    rec.wrap("decimate_lod")
    job = _with_tile(inputs["one"], tmp_path / "a")
    with pytest.raises(Cancelled):
        _run(job, token)
    assert "decimate_lod" not in rec.names() and not (job / "result.svf").exists()
    monkeypatch.setattr(stages, "distance_marks", _REAL_DISTANCE)
    token = CancelToken(0)
    targets: list[int] = []

    def simplify(vertices: np.ndarray, faces: np.ndarray, target: int, **options: Any) -> Any:
        targets.append(target)
        token.cancel()  # b: 段 1 の減らしの間(目標どおりの面の数を返し、作り直しに入らない)
        return vertices, faces[:target]

    monkeypatch.setattr(lod, "simplify", simplify)
    job = _with_tile(inputs["one"], tmp_path / "b")
    with pytest.raises(Cancelled):
        _run(job, token)
    assert len(targets) == 1 and not (job / "result.svf").exists()  # 段 2 を始めずに終わる




def test_lod_mode(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """mesh-child --mode lod の本体(run_lod_job)は decimate_lod だけを呼び、結果の枠に粗さの段 2 つ・counts・libs を書く。"""
    import mesh_inputs
    from mesh_shapes import square

    fine = square((0.0, 0.0, 0.0), 2, 0.9, 32)
    colors = np.random.default_rng(3).integers(0, 256, (len(fine.vertices), 3)).astype(np.uint8)
    job = mesh_inputs.write_job(tmp_path / "lod", mesh_inputs.lod_header(len(fine.vertices), fine.face_count),
                                mesh_inputs.lod_body(fine.vertices, colors, fine.faces))
    out = io.StringIO()
    assert build.main(job, 2, io.StringIO(""), out, "lod") == build.EXIT_DONE
    lines = [json.loads(line) for line in out.getvalue().splitlines()]
    assert {line["stage"] for line in lines} == {"lod"} and lines[-1]["ratio"] == 1.0
    header, arrays = result_frame.parse((job / "result.svf").read_bytes())
    assert header["status"] == "ok" and set(header["counts"]) == {"l1", "l2", "lod"} and header["libs"]["open3d"]
    assert list(arrays) == ["l1-vertices", "l1-colors", "l1-faces", "l2-vertices", "l2-colors", "l2-faces"]
    bad = mesh_inputs.write_job(tmp_path / "bad", mesh_inputs.lod_header(len(fine.vertices), fine.face_count),
                                mesh_inputs.lod_body(fine.vertices, colors, fine.faces + len(fine.vertices)))
    assert build.main(bad, 2, io.StringIO(""), io.StringIO(), "lod") == build.EXIT_FAILED
