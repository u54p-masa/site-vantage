"""面張りの見本の合成の部屋(詳細設計 §17.7.12・§17.8)。導入先で見本の入力を作り、単体試験と同じ部屋を使う。

部屋の定義は同じフォルダの `mesh-room.json`(試験の `tests/fixtures/mesh-room.json` と同じ中身。単体試験が一致を見る)。
座標は 3 つ: 部屋の局所(角が原点)、サイト(origin + Rz(yaw)·局所)、フレーム L(クロップの箱の中心が原点で、軸は部屋の軸。
L = 局所 − crop.center)。点を作る `generate_room`、正解の奥行き `truth_depth`、点群から作る格子 `cloud_depth_grid`
(`mesh-depth.ts` の対)、間引き `voxelize`(`mesh-voxel.ts` の対)、偽の推定とマスク、main が作る入力の再現 `build_input`、
確かめの見本の入力 `build_sample`。生成は決定的(部屋の seed と入力の seed の `default_rng`)。
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import numpy as np

from . import schema
from .grid import direction_pixel, pixel_direction, rotate_z
from .holes import quantize

SPEC_PATH = Path(__file__).with_name("mesh-room.json")

W, H = schema.GRID_WIDTH, schema.GRID_HEIGHT
SPHERE = 15.0
SAMPLE_VOXEL = 0.05  # 見本のボクセル(確かめを数十秒で済ませるため)
NEAR_MIN = 0.5


def load_spec(path: Path = SPEC_PATH) -> dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


# ---- 面(局所の座標の矩形) ----

@dataclass
class Rect:
    """軸 axis が value の平面の矩形。u・v はそれ以外の 2 軸(番号の小さい順)の範囲。"""

    name: str
    axis: int
    value: float
    u: tuple[float, float]
    v: tuple[float, float]
    normal: int  # 法線の向き(+1・−1、axis の向き)
    holes: list[tuple[tuple[float, float], tuple[float, float]]] = field(default_factory=list)  # 点の無い所
    truth_holes: list[tuple[tuple[float, float], tuple[float, float]]] = field(default_factory=list)  # 本当の穴

    @property
    def others(self) -> tuple[int, int]:
        a, b = [k for k in range(3) if k != self.axis]
        return a, b


def _wall_axis(wall: str) -> tuple[int, float, int]:
    """壁の名前(x0・x1・y0・y1)→ 軸、局所の値の印(0 か 1)、内向きの法線の向き。"""
    axis = 0 if wall[0] == "x" else 1
    high = wall[1] == "1"
    return axis, 1.0 if high else 0.0, -1 if high else 1


def _depth(spec: dict[str, Any], which: str) -> float:
    """開口は壁の厚みを外の向きの符号つきで(膜は外の面にも張りうる)。点の抜けは厚みの無い壁なので 0。"""
    if which != "opening":
        return 0.0
    _, _, normal = _wall_axis(spec[which]["wall"])
    return -normal * spec["wallThickness"]


def surfaces(spec: dict[str, Any]) -> list[Rect]:
    sx, sy, sz = spec["size"]
    t = spec["wallThickness"]
    op, gap = spec["opening"], spec["gap"]
    rects = [Rect("floor", 2, 0.0, (0, sx), (0, sy), 1), Rect("ceiling", 2, sz, (0, sx), (0, sy), -1),
             Rect("x0", 0, 0.0, (0, sy), (0, sz), 1), Rect("x1", 0, sx, (0, sy), (0, sz), -1),
             Rect("y0", 1, 0.0, (0, sx), (0, sz), 1), Rect("y1", 1, sy, (0, sx), (0, sz), -1)]
    by_name = {r.name: r for r in rects}
    o_axis, o_high, o_normal = _wall_axis(op["wall"])
    wall = by_name[op["wall"]]
    hole = (tuple(op["u"]), tuple(op["z"]))
    wall.holes.append(hole)  # type: ignore[arg-type]
    wall.truth_holes.append(hole)  # type: ignore[arg-type]
    gap_wall = by_name[gap["wall"]]
    gap_wall.holes.append((tuple(gap["u"]), tuple(gap["z"])))  # type: ignore[arg-type]
    # 開口の側面(壁の厚み)と開口の先の壁。開口は x1 か x0 の壁(u が y)として作る
    face_value = wall.value
    out_dir = -o_normal  # 部屋の外の向き
    depth_range = tuple(sorted((face_value, face_value + out_dir * t)))
    u0, u1 = op["u"]
    z0, z1 = op["z"]
    other = 1 - o_axis  # 壁に沿う水平の軸
    rects.append(Rect("jamb", other, u0, depth_range, (z0, z1), 1))  # type: ignore[arg-type]
    rects.append(Rect("jamb", other, u1, depth_range, (z0, z1), -1))  # type: ignore[arg-type]
    lintel = (depth_range, (u0, u1)) if other == 1 else ((u0, u1), depth_range)  # 上の面の u・v は x・y の順
    rects.append(Rect("jamb", 2, z1, lintel[0], lintel[1], -1))  # type: ignore[arg-type]
    beyond_value = face_value + out_dir * op["beyond"]
    ext = op["beyondExtent"]
    rects.append(Rect("beyond", o_axis, beyond_value, tuple(ext["u"]), tuple(ext["z"]), o_normal))  # type: ignore[arg-type]
    return rects


def _inside(u: np.ndarray, v: np.ndarray, holes: list[Any]) -> np.ndarray:
    out = np.zeros(u.shape, dtype=bool)
    for (ua, ub), (va, vb) in holes:
        out |= (u > ua) & (u < ub) & (v > va) & (v < vb)
    return out


def _rect_points(rect: Rect, spacing: float) -> np.ndarray:
    us = np.arange(rect.u[0] + spacing / 2, rect.u[1], spacing)
    vs = np.arange(rect.v[0] + spacing / 2, rect.v[1], spacing)
    uu, vv = np.meshgrid(us, vs, indexing="ij")
    uu, vv = uu.reshape(-1), vv.reshape(-1)
    keep = ~_inside(uu, vv, rect.holes)
    uu, vv = uu[keep], vv[keep]
    pts = np.empty((len(uu), 3))
    a, b = rect.others
    pts[:, rect.axis] = rect.value
    pts[:, a] = uu
    pts[:, b] = vv
    return pts


# ---- 座標 ----

def local_to_site(spec: dict[str, Any], points: np.ndarray) -> np.ndarray:
    return np.asarray(spec["origin"]) + rotate_z(np.asarray(points, dtype=np.float64), spec["yaw"])


def site_to_local(spec: dict[str, Any], points: np.ndarray) -> np.ndarray:
    return rotate_z(np.asarray(points, dtype=np.float64) - np.asarray(spec["origin"]), -spec["yaw"])


def crop_center(spec: dict[str, Any], crop: dict[str, Any] | None = None) -> np.ndarray:
    return np.asarray((crop or spec["crop"])["center"], dtype=np.float64)


def local_to_l(spec: dict[str, Any], points: np.ndarray, crop: dict[str, Any] | None = None) -> np.ndarray:
    return np.asarray(points, dtype=np.float64) - crop_center(spec, crop)


# ---- 点 ----

@dataclass
class Room:
    spec: dict[str, Any]
    local: np.ndarray  # 局所の座標の点(float64)
    colors: np.ndarray  # u8 × 3
    sources: np.ndarray  # 面の名前の列の番号
    names: list[str]
    panoramas_local: np.ndarray

    @property
    def site(self) -> np.ndarray:
        return local_to_site(self.spec, self.local)

    @property
    def panoramas_site(self) -> np.ndarray:
        return local_to_site(self.spec, self.panoramas_local)


def _visible_through_opening(spec: dict[str, Any], points: np.ndarray, panos: np.ndarray) -> np.ndarray:
    """開口の先の壁の点のうち、どれかのパノラマからの線分が開口(壁の厚みの両面)を通るもの。"""
    op = spec["opening"]
    axis, _, normal = _wall_axis(op["wall"])
    face = spec["size"][axis] if op["wall"][1] == "1" else 0.0
    planes = [face, face - normal * spec["wallThickness"]]
    other = 1 - axis
    out = np.zeros(len(points), dtype=bool)
    for pano in panos:
        ok = np.ones(len(points), dtype=bool)
        for plane in planes:
            s = (plane - pano[axis]) / (points[:, axis] - pano[axis])
            hit = pano + (points - pano) * s[:, None]
            ok &= (s > 0) & (s < 1) & (hit[:, other] > op["u"][0]) & (hit[:, other] < op["u"][1]) \
                & (hit[:, 2] > op["z"][0]) & (hit[:, 2] < op["z"][1])
        out |= ok
    return out


def generate_room(spec: dict[str, Any], *, spacing: float | None = None, seed: int | None = None) -> Room:
    step = spec["spacing"] if spacing is None else spacing
    rng = np.random.default_rng(spec["seed"] if seed is None else seed)
    panos = np.asarray(spec["panoramas"], dtype=np.float64)
    names: list[str] = []
    chunks, colors, sources = [], [], []
    for rect in surfaces(spec):
        pts = _rect_points(rect, step)
        if rect.name == "beyond":
            pts = pts[_visible_through_opening(spec, pts, panos)]
        pts[:, rect.axis] += rng.normal(0.0, spec["noise"], len(pts))
        if rect.name not in names:
            names.append(rect.name)
        chunks.append(pts)
        colors.append(np.tile(np.asarray(spec["colors"][rect.name], dtype=np.uint8), (len(pts), 1)))
        sources.append(np.full(len(pts), names.index(rect.name), dtype=np.int16))
    return Room(spec, np.concatenate(chunks), np.concatenate(colors), np.concatenate(sources), names, panos)


# ---- 正解の面と奥行き ----

def truth_mesh(spec: dict[str, Any], cell: float = 0.1) -> tuple[np.ndarray, np.ndarray, np.ndarray, list[str]]:
    """正解の面(局所の座標の三角形)。点の抜けは面があり、開口は穴。面ごとの面の名前の番号を返す。"""
    vertices, faces, owners = [], [], []
    names: list[str] = []
    base = 0
    for rect in surfaces(spec):
        if rect.name not in names:
            names.append(rect.name)
        us = np.arange(rect.u[0], rect.u[1] - 1e-9, cell)
        vs = np.arange(rect.v[0], rect.v[1] - 1e-9, cell)
        a, b = rect.others
        for u in us:
            for v in vs:
                u2, v2 = min(u + cell, rect.u[1]), min(v + cell, rect.v[1])
                cu, cv = np.array([(u + u2) / 2]), np.array([(v + v2) / 2])
                if _inside(cu, cv, rect.truth_holes)[0]:
                    continue
                quad = np.zeros((4, 3))
                quad[:, rect.axis] = rect.value
                quad[:, a] = [u, u2, u2, u]
                quad[:, b] = [v, v, v2, v2]
                vertices.append(quad)
                faces += [[base, base + 1, base + 2], [base, base + 2, base + 3]]
                owners += [names.index(rect.name)] * 2
                base += 4
    return np.concatenate(vertices), np.asarray(faces, dtype=np.int32), np.asarray(owners), names


def truth_depth(spec: dict[str, Any], pano_local: np.ndarray, width: int = W, height: int = H
                ) -> tuple[np.ndarray, np.ndarray]:
    """パノラマの格子(サイトの軸)の正解の奥行きと写真の色(当たりが無い画素は 0・黒)。"""
    import open3d as o3d

    verts, faces, owners, names = truth_mesh(spec)
    scene = o3d.t.geometry.RaycastingScene()
    scene.add_triangles(o3d.core.Tensor(verts.astype(np.float32)), o3d.core.Tensor(faces.astype(np.uint32)))
    i, j = np.meshgrid(np.arange(height), np.arange(width), indexing="ij")
    directions = rotate_z(pixel_direction(i, j, width, height), -spec["yaw"]).reshape(-1, 3)
    rays = np.concatenate([np.tile(pano_local, (len(directions), 1)), directions], axis=1).astype(np.float32)
    hit = scene.cast_rays(o3d.core.Tensor(rays))
    t = hit["t_hit"].numpy()
    prim = hit["primitive_ids"].numpy().astype(np.int64)
    ok = np.isfinite(t)
    depth = np.where(ok, t, 0).astype(np.float32).reshape(height, width)
    palette = np.asarray([spec["colors"][n] for n in names], dtype=np.uint8)
    rgb = np.zeros((height * width, 3), dtype=np.uint8)
    rgb[ok] = palette[owners[prim[ok]]]
    return depth, rgb.reshape(height, width, 3)


def cloud_depth_grid(points_site: np.ndarray, pano_site: np.ndarray, width: int = W, height: int = H,
                     radius: float = SPHERE) -> tuple[np.ndarray, np.ndarray]:
    """点群から作る格子(`mesh-depth.ts` の対): 画素ごとの最も近い距離と点の数(255 で頭打ち)。"""
    rel = np.asarray(points_site, dtype=np.float64) - np.asarray(pano_site, dtype=np.float64)
    d = np.linalg.norm(rel, axis=1)
    keep = (d >= NEAR_MIN) & (d <= radius)
    rel, d = rel[keep], d[keep]
    i, j = direction_pixel(rel, width, height)
    flat = i * width + j
    depth = np.full(width * height, np.inf)
    np.minimum.at(depth, flat, d)
    count = np.minimum(np.bincount(flat, minlength=width * height), 255).astype(np.uint8)
    depth = np.where(np.isfinite(depth), depth, 0).astype(np.float32)
    return depth.reshape(height, width), count.reshape(height, width)


# ---- 間引き(mesh-voxel.ts の対) ----

def voxel_index(points: np.ndarray, v: float, origin: np.ndarray | tuple[float, ...]) -> tuple[np.ndarray, ...]:
    """q(0.1 mm の整数)、ボクセルの番号、ボクセルの角からの差(0.1 mm の整数)。"""
    q = quantize(points)
    step = int(quantize(np.array([v]))[0])
    oq = quantize(np.asarray(origin, dtype=np.float64))
    k = np.floor_divide(q - oq, step)
    return q, k, q - (oq + k * step)


def voxel_units(points_l: np.ndarray, colors: np.ndarray, v: float, origin: np.ndarray | tuple[float, ...] = (0, 0, 0),
                shift_q: np.ndarray | tuple[int, ...] = (0, 0, 0)) -> tuple[np.ndarray, np.ndarray]:
    """代表の点を 0.1 mm の単位の倍精度(角の整数 − shift_q + 角からの差の平均)で、色(四捨五入の 8 ビット)と返す。"""
    _, k, off = voxel_index(points_l, v, origin)
    order = np.lexsort((k[:, 2], k[:, 1], k[:, 0]))
    k, off, cols = k[order], off[order], np.asarray(colors, dtype=np.int64)[order]
    change = np.ones(len(k), dtype=bool)
    change[1:] = np.any(k[1:] != k[:-1], axis=1)
    group = np.cumsum(change) - 1
    n = int(group[-1]) + 1 if len(group) else 0
    counts = np.bincount(group, minlength=n).astype(np.int64)
    sums = np.stack([np.bincount(group, weights=off[:, a], minlength=n) for a in range(3)], axis=1)
    csum = np.stack([np.bincount(group, weights=cols[:, a], minlength=n) for a in range(3)], axis=1)
    corner = quantize(np.asarray(origin, dtype=np.float64)) + k[change] * int(quantize(np.array([v]))[0])
    units = corner - np.asarray(shift_q, dtype=np.int64) + sums / counts[:, None]
    mean_colors = np.floor(csum / counts[:, None] + 0.5).astype(np.uint8)
    return units, mean_colors


def voxelize(points_l: np.ndarray, colors: np.ndarray, v: float, origin: np.ndarray | tuple[float, ...] = (0, 0, 0),
             shift_q: np.ndarray | tuple[int, ...] = (0, 0, 0)) -> tuple[np.ndarray, np.ndarray]:
    """代表の点(L の単精度、番号の (x, y, z) の符号付きの辞書順)と色(四捨五入の 8 ビット)。

    shift_q は代表の点から引く 0.1 mm の整数(タイルの出力の原点 o_t。間引きは R で行い、出すときだけ引く。§19.2.1)。
    """
    units, mean_colors = voxel_units(points_l, colors, v, origin, shift_q)
    return (units / 10_000).astype(np.float32), mean_colors


# ---- 入力の再現 ----

@dataclass
class RoomInput:
    job_dir: Path
    header: dict[str, Any]
    box_points_l: np.ndarray  # 箱の中の全解像度の点(L)
    panoramas_l: np.ndarray
    spec: dict[str, Any]
    crop: dict[str, Any]

    def rect_l(self, which: str) -> dict[str, Any]:
        """開口(opening)か点の抜け(gap)の矩形を L で(壁の面の軸・値と 2 軸の範囲)。"""
        spec = self.spec
        part = spec[which]
        axis, high, _ = _wall_axis(part["wall"])
        value = spec["size"][axis] * high
        c = crop_center(spec, self.crop)
        other = 1 - axis
        u = (part["u"][0] - c[other], part["u"][1] - c[other])
        z = (part["z"][0] - c[2], part["z"][1] - c[2])
        return {"axis": axis, "value": value - c[axis], "ranges": {other: u, 2: z}, "depth": _depth(spec, which)}

    @property
    def box(self) -> schema.BoxL:
        return schema.BoxL((0.0, 0.0, 0.0), tuple(self.crop["half"]))  # type: ignore[arg-type]


def fake_estimate(spec: dict[str, Any], truth: np.ndarray, rng: np.random.Generator) -> np.ndarray:
    """偽の深度推定: 正解の奥行きに尺度・偏り・雑音を加える(当たりの無い画素は 0)。"""
    fd = spec["fakeDepth"]
    noise = rng.normal(0.0, fd["noise"], truth.shape)
    return np.where(truth > 0, fd["scale"] * truth + fd["bias"] + noise, 0).astype(np.float32)


def fake_mask(spec: dict[str, Any], pano_local: np.ndarray, width: int = W, height: int = H) -> np.ndarray:
    """偽の写り込みのマスク: 開口(外へ margin 広げた矩形)の方向の画素。"""
    op = spec["opening"]
    margin = spec["fakeMask"]["margin"]
    axis, high, _ = _wall_axis(op["wall"])
    plane = spec["size"][axis] * high
    i, j = np.meshgrid(np.arange(height), np.arange(width), indexing="ij")
    directions = rotate_z(pixel_direction(i, j, width, height), -spec["yaw"])
    with np.errstate(divide="ignore", invalid="ignore"):
        s = (plane - pano_local[axis]) / directions[..., axis]
    hit = pano_local + directions * s[..., None]
    other = 1 - axis
    return (s > 0) & (hit[..., other] > op["u"][0] - margin) & (hit[..., other] < op["u"][1] + margin) \
        & (hit[..., 2] > op["z"][0] - margin) & (hit[..., 2] < op["z"][1] + margin)


def build_input(room: Room, out_dir: Path, *, tile: bool = False, estimate: bool = False, mask: bool = False,
                hole_fill: bool | None = None, panoramas: list[int] | None = None, crop: dict[str, Any] | None = None,
                voxel: float | None = None, depth: int | str = "auto", density: float = 1.0,
                threshold: float = 0.05, threads: int = 4, seed: int = 0) -> RoomInput:
    """main が作る入力(見出しと input.bin)を再現する。"""
    spec = room.spec
    crop = crop or spec["crop"]
    v = spec["voxel"] if voxel is None else voxel
    rng = np.random.default_rng(seed)
    center = crop_center(spec, crop)
    half = np.asarray(crop["half"], dtype=np.float64)
    expand = spec["expand"]
    points_l = local_to_l(spec, room.local, crop)
    in_range = np.all(np.abs(points_l) <= half + expand, axis=1)
    in_box = np.all(np.abs(points_l) <= half, axis=1)
    reps, rep_colors = voxelize(points_l[in_range], room.colors[in_range], v)
    chosen = list(range(len(room.panoramas_local))) if panoramas is None else panoramas
    site = room.site
    pano_entries: list[dict[str, Any]] = []
    grids: list[bytes] = []
    for n, k in enumerate(chosen):
        local = room.panoramas_local[k]
        if tile:
            depth_grid, _ = truth_depth(spec, local)
            count = np.zeros((H, W), dtype=np.uint8)
        else:
            depth_grid, count = cloud_depth_grid(site, room.panoramas_site[k])
        entry = {"index": n, "position": list(local_to_l(spec, local[None], crop)[0]),
                 "depthSource": "tile" if tile else "cloud", "mask": mask, "estimate": estimate}
        pano_entries.append(entry)
        grids += [depth_grid.astype("<f4").tobytes(), count.tobytes()]
        grids.append(np.packbits(fake_mask(spec, local), bitorder="big").tobytes() if mask
                     else bytes(W * H // 8))
        if estimate:
            truth, rgb = truth_depth(spec, local)
            grids += [fake_estimate(spec, truth, rng).astype("<f4").tobytes(), rgb.tobytes()]
    n_points = len(reps)
    colors_blob = rep_colors.tobytes() + b"\0" * (schema.padded(n_points * 3) - n_points * 3)
    header = {"version": 1, "yaw": spec["yaw"], "box": {"center": [0.0, 0.0, 0.0], "half": list(half)},
              "range": {"center": [0.0, 0.0, 0.0], "half": list(half + expand)},
              "voxel": {"size": v, "origin": [0.0, 0.0, 0.0]},
              "conditions": {"depth": depth, "densityPercent": density, "distanceThreshold": threshold,
                             "holeFill": estimate if hole_fill is None else hole_fill, "threads": threads,
                             "seed": seed},
              "points": {"count": n_points}, "panoramas": pano_entries,
              "blobs": schema.layout(n_points, pano_entries)}
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "header.json").write_text(json.dumps(header), encoding="utf-8")
    with open(out_dir / "input.bin", "wb") as f:
        f.write(reps.astype("<f4").tobytes())
        f.write(colors_blob)
        for blob in grids:
            f.write(blob)
    del center
    return RoomInput(out_dir, header, points_l[in_box], np.asarray([e["position"] for e in pano_entries]),
                     spec, crop)


# ---- 確かめの見本(詳細設計 §17.7.12) ----

SAMPLE_SPACING = 0.02  # 見本の点の間隔
SAMPLE_PANORAMA = 2  # 見本に使うパノラマ(定義の 3 枚のうちの 1 枚)
SAMPLE_THREADS = 2


def build_sample(job_dir: Path, spec: dict[str, Any] | None = None) -> RoomInput:
    """確かめの見本の入力(見出しと input.bin)を job_dir に書く: 間隔 2 cm・パノラマ 1 枚・ボクセル 5 cm に縮めた部屋。

    返す RoomInput の box_points_l は箱の中の全解像度の点(距離の中央値の基準)。同じ定義なら何度作っても同じバイトになる。
    """
    room = generate_room(load_spec() if spec is None else spec, spacing=SAMPLE_SPACING)
    return build_input(room, job_dir, panoramas=[SAMPLE_PANORAMA], voxel=SAMPLE_VOXEL, threads=SAMPLE_THREADS)

