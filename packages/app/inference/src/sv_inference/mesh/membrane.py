"""膜の削除(詳細設計 §17.7.8、機能設計 §16.5.5)。

パノラマから見えた点への視線を、その点より手前で遮る面を膜として削る。光線は Open3D の `RaycastingScene` に
262,144 本ずつ当てる。全部のパノラマを当てた後に塞いだ面を削って場を作り直し、新しく塞いだ面が無くなるか
回数の上限で終える。
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Callable

import numpy as np

from .grid import GRID_EPS, Classified, classify, local_direction
from .inputs import PanoGrid
from .poisson import compact
from .schema import MeshArrays

RAY_BATCH = 262_144
BLOCK_MIN, BLOCK_RATIO = 0.1, 0.01
MARK_SUSPECT = 4


@dataclass
class MembraneStats:
    rounds: int = 0
    blocked: dict[int, int] = field(default_factory=dict)  # パノラマ(格子の index)ごとの塞いだ面の数
    visible_pixels: dict[int, int] = field(default_factory=dict)  # 1 回目の、光線を出した見えた画素の数
    unknown_pixels: dict[int, int] = field(default_factory=dict)
    total_pixels: int = 0
    removed: int = 0

    @property
    def visible_ratio(self) -> float:
        return sum(self.visible_pixels.values()) / self.total_pixels if self.total_pixels else 0.0

    @property
    def unknown_ratio(self) -> float:
        return sum(self.unknown_pixels.values()) / self.total_pixels if self.total_pixels else 0.0

    def to_json(self) -> dict[str, Any]:
        return {"rounds": self.rounds, "visibleRatio": self.visible_ratio, "undecidedRatio": self.unknown_ratio,
                "removed": self.removed,
                "panoramas": [{"index": k, "blocked": v} for k, v in sorted(self.blocked.items())]}


@dataclass
class _Rays:
    origin: np.ndarray
    directions: np.ndarray  # (m, 3) float32
    d: np.ndarray  # 見えた画素の距離(決められない画素は −1)


def scene_of(mesh: MeshArrays) -> Any:
    import open3d as o3d

    scene = o3d.t.geometry.RaycastingScene()
    if mesh.face_count:
        scene.add_triangles(o3d.core.Tensor(mesh.vertices.astype(np.float32)),
                            o3d.core.Tensor(mesh.faces.astype(np.uint32)))
    return scene


def cast(scene: Any, origin: np.ndarray, directions: np.ndarray, empty: bool) -> tuple[np.ndarray, np.ndarray]:
    """距離 t と当たった面(当たりなしは inf・−1)。"""
    import open3d as o3d

    m = len(directions)
    if empty or m == 0:
        return np.full(m, np.inf, dtype=np.float32), np.full(m, -1, dtype=np.int64)
    rays = np.empty((m, 6), dtype=np.float32)
    rays[:, :3] = origin
    rays[:, 3:] = directions
    hit = scene.cast_rays(o3d.core.Tensor(rays))
    t = hit["t_hit"].numpy()
    prim = hit["primitive_ids"].numpy().astype(np.int64)
    prim[~np.isfinite(t)] = -1
    return t, prim


def _rays_of(grid: PanoGrid, cls: Classified, allowed: np.ndarray | None) -> _Rays:
    pick = cls.rays | cls.unknown
    if allowed is not None:
        pick &= np.asarray(allowed, dtype=bool)
    i, j = np.nonzero(pick)
    h, w = grid.shape
    directions = local_direction(i, j, w, h, grid.yaw).astype(np.float32)
    d = np.where(cls.visible[i, j], cls.d[i, j], -1).astype(np.float64)
    return _Rays(grid.position.astype(np.float32), directions, d)


def remove_membranes(mesh: MeshArrays, marks: np.ndarray, grids: list[PanoGrid], rays: list[np.ndarray] | None,
                     rounds: int, *, step: Callable[[float], None] | None = None
                     ) -> tuple[MeshArrays, np.ndarray, np.ndarray, MembraneStats]:
    """膜を削ったメッシュ・印・各面の元の面の番号・統計を返す。rays はパノラマごとの光線を出す画素の真偽の格子。"""
    stats = MembraneStats()
    classes = [classify(g) for g in grids]
    ray_sets = [_rays_of(g, c, None if rays is None else rays[k]) for k, (g, c) in enumerate(zip(grids, classes))]
    for g, r in zip(grids, ray_sets):
        stats.total_pixels += g.shape[0] * g.shape[1]
        stats.visible_pixels[g.index] = int((r.d >= 0).sum())
        stats.unknown_pixels[g.index] = int((r.d < 0).sum())
        stats.blocked[g.index] = 0
    current = mesh
    parent = np.arange(mesh.face_count, dtype=np.int64)
    out_marks = np.asarray(marks, dtype=np.uint8).copy()
    blocked = seen = unknown = np.zeros(0, dtype=np.int64)
    batches = sum(max(1, -(-len(r.directions) // RAY_BATCH)) for r in ray_sets) or 1
    for round_no in range(1, rounds + 1):
        stats.rounds = round_no
        f = current.face_count
        scene = scene_of(current)
        blocked = np.zeros(f, dtype=np.int64)
        seen = np.zeros(f, dtype=np.int64)
        unknown = np.zeros(f, dtype=np.int64)
        per_pano: list[np.ndarray] = []
        done = 0
        for grid, r in zip(grids, ray_sets):
            pano_blocked = np.zeros(f, dtype=bool)
            for start in range(0, max(1, len(r.directions)), RAY_BATCH):
                part = slice(start, start + RAY_BATCH)
                t, prim = cast(scene, r.origin, r.directions[part], f == 0)
                d = r.d[part]
                hit = prim >= 0
                vis = d >= 0
                tol = np.maximum(BLOCK_MIN, d * BLOCK_RATIO)
                is_blocked = hit & vis & (t < d - tol - GRID_EPS)
                is_seen = hit & vis & (np.abs(t - d) <= tol + GRID_EPS)
                is_unknown = hit & ~vis
                blocked += np.bincount(prim[is_blocked], minlength=f)
                seen += np.bincount(prim[is_seen], minlength=f)
                unknown += np.bincount(prim[is_unknown], minlength=f)
                pano_blocked[prim[is_blocked]] = True
                done += 1
                if step is not None:
                    step(((round_no - 1) + done / batches) / rounds)
            per_pano.append(pano_blocked)
        remove = blocked > 0
        for grid, pano_blocked in zip(grids, per_pano):
            stats.blocked[grid.index] += int(pano_blocked.sum())
        if not remove.any():
            break
        current, _ = compact(current, ~remove)
        parent = parent[~remove]
        out_marks = out_marks[~remove]
        blocked, seen, unknown = blocked[~remove], seen[~remove], unknown[~remove]
        stats.removed += int(remove.sum())
    suspect = (blocked == 0) & (seen == 0) & (unknown > 0)
    out_marks[suspect] |= MARK_SUSPECT
    return current, out_marks, parent, stats
