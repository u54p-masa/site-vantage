"""合成の大きな部屋をタイルに分けた面張りの精度(詳細設計 §19.8・§19.11、機能設計 §18.11、要件 §4.18.5)。

部屋(床 18 m × 14 m・高さ 3 m)を tests/fixtures/mesh-room-tiled.json で作り、build_tile_inputs で 2 × 2 の 4 タイルの
入力にして、実際の段の関数(CPU)で面張りする。結果の頂点は L なので、o_t を倍精度で足して R にしてから数える。
合否の値は要件 §4.18.5 の仮置きの合格線(継ぎ目の隙間 ≤ ボクセル・継ぎ目の重なり 0・芯の外の頂点 0・粗さの段 ±10%、
範囲全体で §4.16.7)。
"""

from __future__ import annotations

import hashlib
import shutil
import threading
import time
from pathlib import Path
from typing import Any

import numpy as np
import pytest

import mesh_room
import mesh_score
from sv_inference.input_job import PART_MAX, InputJobs
from sv_inference.lanes import Lanes
from sv_inference.mesh import result as result_frame
from sv_inference.mesh.child import run_child
from sv_inference.progress import CancelToken, ProgressTable

THREADS = 2
SEAM_GAP_MAX = 0.02  # ボクセルの大きさ
MEMBRANE_MAX = 0.01
DISTANCE_MAX = 0.01
BACKFACE_MAX = 0.01
LEVELS = (("l1", 0.25), ("l2", 0.0625))
SEAMS = (("A1", "B1", 0, 0.5), ("A2", "B2", 0, 0.5), ("A1", "A2", 1, 2.5), ("B1", "B2", 1, 2.5))
DISTANCE_SAMPLE = 7  # 点群との距離は全解像度の点を 7 つおきに数える


class TileResult:
    def __init__(self, tile: mesh_room.TileInput, body: bytes) -> None:
        self.tile = tile
        self.header, arrays = result_frame.parse(body)
        self.levels: dict[str, dict[str, np.ndarray]] = {}
        for prefix, key in (("", "l0"), ("l1-", "l1"), ("l2-", "l2")):
            self.levels[key] = {"vertices": arrays[f"{prefix}vertices"].astype(np.float64) + tile.origin,
                                "colors": arrays[f"{prefix}colors"], "faces": arrays[f"{prefix}faces"].astype(np.int64)}

    def face_counts(self) -> tuple[int, int, int]:
        return tuple(len(self.levels[k]["faces"]) for k in ("l0", "l1", "l2"))  # type: ignore[return-value]


def _run_all(tiled: mesh_room.TiledRoom, base: Path, parallel: int) -> dict[str, TileResult]:
    """入力を写した置き場で面張りの子を同時に parallel 本まで動かす。"""
    out: dict[str, TileResult] = {}
    pending = list(tiled.tiles)
    lock = threading.Lock()

    def worker() -> None:
        while True:
            with lock:
                if not pending:
                    return
                tile = pending.pop(0)
            job = base / tile.name
            job.mkdir(parents=True)
            for name in ("header.json", "input.bin"):
                shutil.copyfile(tile.job_dir / name, job / name)
            report = run_child(job, THREADS, CancelToken(0), lambda *_: None)
            assert report.outcome == "done", (tile.name, report)
            with lock:
                out[tile.name] = TileResult(tile, (job / "result.svf").read_bytes())

    workers = [threading.Thread(target=worker) for _ in range(parallel)]
    for w in workers:
        w.start()
    for w in workers:
        w.join()
    assert set(out) == {t.name for t in tiled.tiles}
    return out


@pytest.fixture(scope="module")
def tiled(tmp_path_factory: pytest.TempPathFactory) -> mesh_room.TiledRoom:
    spec = mesh_room.load_spec(mesh_room.TILED_SPEC_PATH)
    return mesh_room.build_tile_inputs(spec, tmp_path_factory.mktemp("tiled-inputs"), threads=THREADS)


@pytest.fixture(scope="module")
def results(tiled: mesh_room.TiledRoom, tmp_path_factory: pytest.TempPathFactory) -> dict[str, TileResult]:
    return _run_all(tiled, tmp_path_factory.mktemp("tiled-run"), len(tiled.tiles))


def test_ut_2574_tile_inputs(tiled: mesh_room.TiledRoom) -> None:
    """UT-2574 build_tile_inputs は部屋を 2 × 2 のタイルに分け、重なりの中の代表の点を両方のタイルで同じ R の値にする
    (AC-567)。"""
    from tile_grid import serpentine

    assert [t.name for t in tiled.tiles] == ["A1", "B1", "A2", "B2"]
    assert serpentine(tiled.grid.cols, tiled.grid.rows) == ["A1", "B1", "B2", "A2"]
    a1, b1 = tiled.tile("A1"), tiled.tile("B1")
    assert a1.tile.core.max[0] == b1.tile.core.min[0] == 0.5
    assert a1.tile.core.max[1] == tiled.tile("A2").tile.core.min[1] == 2.5
    # 重なりの中の代表の点: R の 0.1 mm の単位の値(o_t を引く前)が一致し、送る値 + o_t も単精度の丈で一致する
    lo = np.array([b1.tile.expanded.min[0], a1.tile.expanded.min[1], -1.0]) * 1e4
    hi = np.array([a1.tile.expanded.max[0], a1.tile.expanded.max[1], 5.0]) * 1e4
    margin = 0.05e4  # 広げた範囲の端のボクセルは片側だけに点を持ちうるので外す

    def overlap(t: mesh_room.TileInput) -> tuple[np.ndarray, np.ndarray]:
        keep = np.all((t.reps_q > lo + margin) & (t.reps_q < hi - margin), axis=1)
        order = np.lexsort(t.reps_q[keep].T[::-1])
        return t.reps_q[keep][order], t.reps_l[keep][order].astype(np.float64) + t.origin

    qa, ra = overlap(a1)
    qb, rb = overlap(b1)
    assert len(qa) > 1000 and np.array_equal(qa, qb)
    assert np.abs(ra - rb).max() <= 2e-6
    shared = len(tiled.spec["panoramas"]) - 1  # (0.5, −3.0, 1.5) のパノラマ
    assert np.allclose(tiled.panoramas_r[shared], [0.5, -3.0, 1.5])
    assert shared in a1.panoramas and shared in b1.panoramas
    assert shared not in tiled.tile("A2").panoramas and shared not in tiled.tile("B2").panoramas
    assert all(len(t.panoramas) >= 3 for t in tiled.tiles)
    head = a1.header
    assert head["voxel"]["origin"] == list(-a1.origin) and head["tile"]["origin"] == list(a1.origin)
    assert head["tile"]["lod"] == {"ratios": [0.25, 0.0625]}


def test_ut_2575_seam_gap(tiled: mesh_room.TiledRoom, results: dict[str, TileResult]) -> None:
    """UT-2575 合成の大きな部屋を 4 タイルで面張りすると、継ぎ目の隙間の幅がどの共有の面でもボクセルの大きさ以下
    (AC-569)。"""
    gaps = {}
    for a, b, axis, value in SEAMS:
        gaps[(a, b)] = mesh_score.seam_gap(results[a].levels["l0"], results[b].levels["l0"], (axis, value))
    for key, out in gaps.items():
        assert out["edges"] > 0 and out["gap"] <= SEAM_GAP_MAX, (key, out)
    # 開口は継ぎ目 x = 0.5 をまたぐので、開口の中には両側とも継ぎ目の上の縁が無い(反対側に面が無い所を作らない)
    rect = tiled.rect_r("opening")
    (z0, z1) = rect["ranges"][2]
    for name in ("A1", "B1"):
        a, b = mesh_score.plane_edges(results[name].levels["l0"], 0, 0.5)
        mid = (a + b) / 2
        inside = (np.abs(mid[:, 1] - rect["value"]) <= 0.05) & (mid[:, 2] > z0 + 0.1) & (mid[:, 2] < z1 - 0.1)
        assert not inside.any(), name


def test_ut_2576_overlap_and_outside(results: dict[str, TileResult]) -> None:
    """UT-2576 継ぎ目の重なりが 0 で、各タイルの芯の外の頂点が全段で 0(AC-565・AC-569)。"""
    fine = {name: r.levels["l0"] for name, r in results.items()}
    assert mesh_score.seam_overlap(fine, list(SEAMS)) == 0
    for r in results.values():
        for key in ("l0", "l1", "l2"):
            assert mesh_score.tile_outside_vertices(r.levels[key], r.tile.tile.core) == 0, (r.tile.name, key)


def _combined(results: dict[str, TileResult]) -> dict[str, np.ndarray]:
    verts, faces, base = [], [], 0
    for r in results.values():
        verts.append(r.levels["l0"]["vertices"])
        faces.append(r.levels["l0"]["faces"] + base)
        base += len(r.levels["l0"]["vertices"])
    return {"vertices": np.concatenate(verts), "faces": np.concatenate(faces)}


def test_ut_2577_whole_range(tiled: mesh_room.TiledRoom, results: dict[str, TileResult]) -> None:
    """UT-2577 4 タイルを並べた範囲全体で点群との距離・膜・面の表裏が §4.16.7 の合格線を満たす(AC-569)。"""
    whole = _combined(results)
    assert mesh_score.distance_median(tiled.points_r[::DISTANCE_SAMPLE], whole) <= DISTANCE_MAX
    assert mesh_score.membrane_ratio(whole, tiled.rect_r("opening")) <= MEMBRANE_MAX
    assert mesh_score.membrane_ratio(whole, tiled.rect_r("gap")) <= MEMBRANE_MAX
    assert mesh_score.backface_ratio(whole, tiled.panoramas_r) <= BACKFACE_MAX


def test_ut_2578_lod(results: dict[str, TileResult]) -> None:
    """UT-2578 各タイルの粗さの段は面の数が 1/4・1/16 の ±10% で、色の差が 0(AC-570)。"""
    for r in results.values():
        fine = r.levels["l0"]
        for key, ratio in LEVELS:
            assert 0.9 * ratio <= mesh_score.lod_ratio(fine, r.levels[key]) <= 1.1 * ratio, (r.tile.name, key)
            assert mesh_score.lod_color_error(fine, r.levels[key]) == 0, (r.tile.name, key)
        counts = r.header["counts"]
        assert counts["l1"]["faces"] == len(r.levels["l1"]["faces"]) and set(counts["lod"]) == \
            {"snapped", "retargeted", "outOfTolerance"}


def test_ut_2579_open_seams(results: dict[str, TileResult]) -> None:
    """UT-2579 継ぎ目の切り口は開いたままで、共有の面を塞ぐ面を足さない(§6.18.3)。"""
    for a, b, axis, value in SEAMS:
        for name in (a, b):
            mesh = results[name].levels["l0"]
            assert mesh_score.capping_faces(mesh, axis, value) == 0, (name, axis)
            assert len(mesh_score.plane_edges(mesh, axis, value)[0]) >= 1, (name, axis)


def test_ut_2580_repeat_and_parallel(tiled: mesh_room.TiledRoom, results: dict[str, TileResult],
                                     tmp_path: Path) -> None:
    """UT-2580 同じ入力を 1 つずつ流した結果と、N 2 で 2 つの子を同時に動かした結果で、タイルごとの面の数が一致する
    (AC-581)。"""
    base = {name: r.face_counts() for name, r in results.items()}
    again = _run_all(tiled, tmp_path / "serial", 1)  # a
    assert {name: r.face_counts() for name, r in again.items()} == base
    table, lanes = ProgressTable(), Lanes(cpu_max=2)  # b: 推論の部品の入力のジョブで、cpu の席 2 つ
    jobs = InputJobs(tmp_path / "parallel", lanes, table)
    jobs.clear()
    started: dict[int, str] = {}
    peak = [0]
    for rid, tile in enumerate(tiled.tiles, start=1):
        data = (tile.job_dir / "input.bin").read_bytes()
        jobs.open(rid, "meshBuild", tile.header, len(data))
        chunks = [data[k:k + PART_MAX] for k in range(0, len(data), PART_MAX)]
        for seq, chunk in enumerate(chunks):
            jobs.part(rid, seq, chunk)
        jobs.close(rid, len(chunks), len(data), hashlib.sha256(data).hexdigest())
        started[rid] = tile.name
    deadline = time.monotonic() + 1800
    while not all(table.answer(rid).get("state") in ("done", "failed") for rid in started):
        assert time.monotonic() < deadline
        peak[0] = max(peak[0], lanes.held("cpu"))
        time.sleep(0.5)
    assert peak[0] == 2
    for rid, name in started.items():
        assert table.answer(rid)["state"] == "done", name
        parts = table.answer(rid)["result"]["parts"]
        body = b"".join(jobs.result_part(rid, k) for k in range(parts))
        assert TileResult(tiled.tile(name), body).face_counts() == base[name], name


def test_tiles_not_empty(results: dict[str, Any]) -> None:
    """各タイルの細かい段が面を持つ(合成の大きな部屋の面張りが空にならない)。"""
    assert all(r.face_counts()[0] > 10_000 for r in results.values())
