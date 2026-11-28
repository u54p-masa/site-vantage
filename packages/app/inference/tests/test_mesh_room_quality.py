"""合成の部屋による精度(詳細設計 §17.8・§17.11、機能設計 §16.11、要件 §4.16.7)。

部屋は間隔 5 mm・雑音 2 mm で作り、main の入力を再現して実際の段の関数(CPU)で面張りする。版は 4 つ
(点群から作る奥行き・奥行きのタイル・偽の深度推定・偽のマスク)で、偽の深度推定の版は段の呼び出しを数えるため
この試験の中で、他は面張りの子(mesh/child.py)で並べて流す。合否の値は要件 §4.16.7 の仮置きの合格線。
"""

from __future__ import annotations

import os
import threading
from typing import Any

import numpy as np
import pytest

import mesh_room
import mesh_score
from sv_inference.mesh import build, stages
from sv_inference.mesh import result as result_frame
from sv_inference.mesh.child import run_child
from sv_inference.progress import CancelToken

MEMBRANE_MAX = 0.01
DISTANCE_MAX = 0.01
BACKFACE_MAX = 0.01
FILLED_MAX = 0.05
RIM = 0.02


class Room:
    def __init__(self, job: mesh_room.RoomInput) -> None:
        self.job = job
        self.header, self.mesh = result_frame.parse((job.job_dir / "result.svf").read_bytes())


@pytest.fixture(scope="module")
def rooms(tmp_path_factory: pytest.TempPathFactory) -> dict[str, Any]:
    spec = mesh_room.load_spec()
    room = mesh_room.generate_room(spec)
    base = tmp_path_factory.mktemp("quality")
    threads = max(1, (os.cpu_count() or 4) // 3)
    jobs = {"cloud": mesh_room.build_input(room, base / "cloud", threads=threads),
            "tile": mesh_room.build_input(room, base / "tile", tile=True, threads=threads),
            "mask": mesh_room.build_input(room, base / "mask", mask=True, density=0.0, threads=threads)}
    reports: dict[str, Any] = {}

    def run(name: str) -> None:
        reports[name] = run_child(jobs[name].job_dir, threads, CancelToken(0), lambda *_: None)

    workers = [threading.Thread(target=run, args=(name,)) for name in jobs]
    for w in workers:
        w.start()
    estimate = mesh_room.build_input(room, base / "estimate", estimate=True, threads=threads)
    calls: list[str] = []
    real = stages.estimate_normals

    def counted(*args: Any, **kwargs: Any) -> Any:
        calls.append("estimate_normals")
        return real(*args, **kwargs)

    mp = pytest.MonkeyPatch()
    mp.setattr(stages, "estimate_normals", counted)
    try:
        build.run_job(estimate.job_dir, threads, lambda *_: None, CancelToken(0))
    finally:
        mp.undo()
    for w in workers:
        w.join()
    assert all(r.outcome == "done" for r in reports.values()), reports
    out: dict[str, Any] = {name: Room(job) for name, job in jobs.items()}
    out["estimate"] = Room(estimate)
    out["estimateCalls"] = calls
    out["room"] = room
    return out


def _rim(points: np.ndarray, rect: dict[str, Any]) -> np.ndarray:
    """点が矩形の縁(2 cm 以内)の上か(壁の面から ±5 cm)。"""
    axis = rect["axis"]
    on = np.abs(points[:, axis] - rect["value"]) <= 0.05 + 0.2  # 開口の側面(壁の厚み)を含む
    near_edge = np.zeros(len(points), dtype=bool)
    inside = np.ones(len(points), dtype=bool)
    for k, (lo, hi) in rect["ranges"].items():
        k = int(k)
        inside &= (points[:, k] >= lo - RIM) & (points[:, k] <= hi + RIM)
        near_edge |= (np.abs(points[:, k] - lo) <= RIM) | (np.abs(points[:, k] - hi) <= RIM)
    return on & inside & near_edge


def _marked_in(r: Room, rect: dict[str, Any], bit: int) -> np.ndarray:
    c = r.mesh["vertices"][r.mesh["faces"]].mean(axis=1)
    inside = np.abs(c[:, rect["axis"]] - rect["value"]) <= 0.02
    for k, (lo, hi) in rect["ranges"].items():
        inside &= (c[:, int(k)] >= lo) & (c[:, int(k)] <= hi)
    return inside & ((r.mesh["marks"] & bit) > 0)


def test_ut_2155_cloud(rooms: dict[str, Any]) -> None:
    """UT-2155 合成の部屋(点群から作る奥行き)で、開口と点の抜けの膜が 1% 以下で開口が開いたまま(AC-433・AC-435)。

    密度の切り落としは部屋の入り隅にも小さな穴を開けるので、境界の辺のすべてではなく、開口の縁に境界の辺があることを見る。
    """
    r = rooms["cloud"]
    assert mesh_score.membrane_ratio(r.mesh, r.job.rect_l("opening")) <= MEMBRANE_MAX
    assert mesh_score.membrane_ratio(r.mesh, r.job.rect_l("gap")) <= MEMBRANE_MAX
    edges = mesh_score.cut_edges(r.mesh, r.job.box)
    assert _rim(edges["otherMidpoints"], r.job.rect_l("opening")).any()


def test_ut_2156_tile(rooms: dict[str, Any]) -> None:
    """UT-2156 合成の部屋(奥行きのタイルのある版)でも膜が 1% 以下。"""
    r = rooms["tile"]
    assert mesh_score.membrane_ratio(r.mesh, r.job.rect_l("opening")) <= MEMBRANE_MAX
    assert mesh_score.membrane_ratio(r.mesh, r.job.rect_l("gap")) <= MEMBRANE_MAX


def test_ut_2157_clip(rooms: dict[str, Any]) -> None:
    """UT-2157 合成の部屋で箱の外の頂点が 0 個で、切り口が箱の面に沿って開いたまま(AC-438)。"""
    r = rooms["cloud"]
    assert mesh_score.outside_vertices(r.mesh, r.job.box) == 0
    assert mesh_score.cut_edges(r.mesh, r.job.box)["onBox"] >= 1
    v, f = r.mesh["vertices"].astype(np.float64), r.mesh["faces"].astype(np.int64)
    c = v[f].mean(axis=1)
    n = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
    n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-300)
    half = np.asarray(r.job.box.half)
    for axis in range(3):
        for sign in (1, -1):
            on_face = np.abs(c[:, axis] - sign * half[axis]) <= 1e-4
            capping = on_face & (np.abs(n[:, axis]) > 0.999)
            assert not capping.any()


def test_ut_2158_distance_backface(rooms: dict[str, Any]) -> None:
    """UT-2158 合成の部屋で点群との距離の中央値が 1 cm 以下・表裏の逆の面が 1% 以下(AC-440・AC-430)。"""
    r = rooms["cloud"]
    assert mesh_score.distance_median(r.job.box_points_l, r.mesh) <= DISTANCE_MAX
    assert mesh_score.backface_ratio(r.mesh, r.job.panoramas_l) <= BACKFACE_MAX


def test_ut_2159_fill(rooms: dict[str, Any]) -> None:
    """UT-2159 偽の深度推定で点の抜けが補われ、補完の印が付き、補った点が正解の壁から 5 cm 以内(AC-437)。"""
    r = rooms["estimate"]
    gap = r.job.rect_l("gap")
    filled = _marked_in(r, gap, 2)
    assert filled.any()
    centroids = r.mesh["vertices"][r.mesh["faces"][filled]].mean(axis=1)
    assert mesh_score.filled_distance(centroids, gap) <= FILLED_MAX
    assert rooms["estimateCalls"].count("estimate_normals") == 2  # normals〜membrane のやり直しが 1 回だけ
    assert r.header["stats"]["points"]["filled"] > 0
    assert mesh_score.membrane_ratio(r.mesh, r.job.rect_l("opening")) <= MEMBRANE_MAX


def test_ut_2160_no_fill(rooms: dict[str, Any]) -> None:
    """UT-2160 穴の補完を行わないと、点の抜けは補われずに開いたまま残る。"""
    r = rooms["cloud"]
    gap = r.job.rect_l("gap")
    assert mesh_score.membrane_ratio(r.mesh, gap) <= MEMBRANE_MAX
    assert not ((r.mesh["marks"] & 2) > 0).any()
    edges = mesh_score.cut_edges(r.mesh, r.job.box)
    assert _rim(edges["otherMidpoints"], gap).any()


def test_ut_2161_mask(rooms: dict[str, Any]) -> None:
    """UT-2161 マスクの画素は膜の判定から外され、その方向でだけ当たった面は削らずに塞いだ疑いの印になる(AC-436)。

    密度の切り落としが先に膜を消さないよう、この版は密度の切り落としを 0% で面張りする。
    """
    r = rooms["mask"]
    assert _marked_in(r, r.job.rect_l("opening"), 4).any()
    assert mesh_score.membrane_ratio(r.mesh, r.job.rect_l("opening")) > MEMBRANE_MAX


def expected_colors(spec: dict[str, Any], verts_local: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """頂点ごとに最も近い正解の面の色、その面までの距離、面の縁(点の無い所の縁を含む)までの距離。"""
    best = np.full(len(verts_local), np.inf)
    color = np.zeros((len(verts_local), 3), dtype=np.int64)
    margin = np.full(len(verts_local), np.inf)
    for rect in mesh_room.surfaces(spec):
        a, b = rect.others
        u, v = verts_local[:, a], verts_local[:, b]
        du = np.maximum(np.maximum(rect.u[0] - u, u - rect.u[1]), 0)
        dv = np.maximum(np.maximum(rect.v[0] - v, v - rect.v[1]), 0)
        dist = np.sqrt((verts_local[:, rect.axis] - rect.value) ** 2 + du**2 + dv**2)
        edge = np.minimum(np.minimum(np.abs(u - rect.u[0]), np.abs(u - rect.u[1])),
                          np.minimum(np.abs(v - rect.v[0]), np.abs(v - rect.v[1])))
        for (ua, ub), (va, vb) in rect.holes:  # 開口と点の抜けの縁も面の縁として数える
            hu = np.maximum(np.maximum(ua - u, u - ub), 0)
            hv = np.maximum(np.maximum(va - v, v - vb), 0)
            edge = np.minimum(edge, np.hypot(hu, hv))
        closer = dist < best
        best[closer] = dist[closer]
        color[closer] = spec["colors"][rect.name]
        margin[closer] = edge[closer]
    return color, best, margin


def test_ut_2162_colors(rooms: dict[str, Any]) -> None:
    """UT-2162 合成の部屋の頂点の色は近い面の色になる(AC-439)。"""
    r = rooms["cloud"]
    spec = r.job.spec
    verts_local = r.mesh["vertices"].astype(np.float64) + mesh_room.crop_center(spec, r.job.crop)
    color, best, margin = expected_colors(spec, verts_local)
    interior = (margin > 0.05) & (best < 0.02)
    assert interior.sum() > 1000
    assert np.array_equal(r.mesh["colors"][interior].astype(np.int64), color[interior])
