"""合成の部屋(詳細設計 §17.8・§19.8、機能設計 §16.11・§18.11)。単体試験・見本・E2E が同じ部屋を使う。

部屋の正は `fixtures/mesh-room.json`(E2E の偽 IVION も読む)。部屋の模型(面・点・座標・奥行き・間引き・入力の再現)は
導入先で見本の入力を作るため `sv_inference.mesh.sample` に置き(詳細設計 §17.7.12)、ここはそれを読み込んで、
タイル化メッシュの入力の再現と E2E の書き出し `dump`・見本の書き出し `dump_sample` を足す。
"""

from __future__ import annotations

import json
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np

import tile_grid
from sv_inference.mesh import schema
from sv_inference.mesh.sample import (  # noqa: F401 — 試験が mesh_room.<名前> で使う
    H,
    NEAR_MIN,
    SAMPLE_THREADS,
    SAMPLE_VOXEL,
    SPHERE,
    W,
    Rect,
    Room,
    RoomInput,
    _depth,
    _inside,
    _rect_points,
    _visible_through_opening,
    _wall_axis,
    build_input,
    build_sample,
    cloud_depth_grid,
    crop_center,
    fake_estimate,
    fake_mask,
    generate_room,
    local_to_l,
    local_to_site,
    site_to_local,
    surfaces,
    truth_depth,
    truth_mesh,
    voxel_index,
    voxel_units,
    voxelize,
)
from sv_inference.mesh.sample import load_spec as _load_spec

SPEC_PATH = Path(__file__).parent / "fixtures" / "mesh-room.json"
TILED_SPEC_PATH = Path(__file__).parent / "fixtures" / "mesh-room-tiled.json"


def load_spec(path: Path = SPEC_PATH) -> dict[str, Any]:
    return _load_spec(path)


# ---- タイル化メッシュの入力の再現(詳細設計 §19.8・§19.2.1) ----

LOD_RATIOS = [0.25, 0.0625]


@dataclass
class TileInput:
    name: str
    tile: tile_grid.Tile
    job_dir: Path
    header: dict[str, Any]
    origin: np.ndarray  # o_t(R)
    origin_q: tuple[int, int, int]
    panoramas: list[int]  # 使うパノラマ(部屋の定義の番号)
    reps_q: np.ndarray  # 代表の点の R の値(0.1 mm の単位、float64。o_t を引く前)
    reps_l: np.ndarray  # 送る代表の点(L の単精度)


@dataclass
class TiledRoom:
    spec: dict[str, Any]
    room: Room
    grid: tile_grid.Grid
    center: np.ndarray  # R の原点(範囲の底面の中心)のサイト座標
    tiles: list[TileInput]
    points_r: np.ndarray  # 範囲の中の全解像度の点(R)
    panoramas_r: np.ndarray

    def tile(self, name: str) -> TileInput:
        return next(t for t in self.tiles if t.name == name)

    def rect_r(self, which: str) -> dict[str, Any]:
        """開口(opening)か点の抜け(gap)の矩形を R で。"""
        part = self.spec[which]
        axis, high, _ = _wall_axis(part["wall"])
        value = self.spec["size"][axis] * high
        c = crop_center(self.spec)
        other = 1 - axis
        return {"axis": axis, "value": value - c[axis],
                "ranges": {other: (part["u"][0] - c[other], part["u"][1] - c[other]),
                           2: (part["z"][0] - c[2], part["z"][1] - c[2])}, "depth": _depth(self.spec, which)}


def build_tile_inputs(spec: dict[str, Any], out_dir: Path, *, room: Room | None = None, threads: int = 2,
                      seed: int = 0, density: float = 1.0, threshold: float = 0.05) -> TiledRoom:
    """部屋の点を R に置き、タイルごとに広げた範囲で切り、R の原点からの間引きと o_t の差し引きで main と同じ入力を作る。

    間引きは R(ボクセルの原点は R の 0)で行い、代表の点を出すときだけ o_t を 0.1 mm の整数で引く。見出しの
    `voxel.origin` は −o_t、`tile` は名前・o_t・粗さの段の比。パノラマは広げた範囲の中に撮影位置があるものを使い、
    番号は部屋の定義の番号のまま(範囲全体の使うパノラマの番号)。格子は点群から作る(穴の補完なし)。
    """
    room = room or generate_room(spec)
    tiling = spec["tiling"]
    size = tuple(spec["crop"]["size"])
    grid = tile_grid.make_grid(size, tiling["tileSize"], tiling["overlap"])  # type: ignore[arg-type]
    center = local_to_site(spec, crop_center(spec)[None])[0]
    site = room.site
    points_r = tile_grid.site_to_r(site, center, spec["yaw"])
    panos_r = tile_grid.site_to_r(room.panoramas_site, center, spec["yaw"])
    v = spec["voxel"]
    in_range = tile_grid.Box((-size[0] / 2, -size[1] / 2, 0.0), (size[0] / 2, size[1] / 2, size[2])).contains(points_r)
    tiles: list[TileInput] = []
    for t in grid.tiles:
        oq = tile_grid.output_origin_q(t)
        o = np.asarray(oq, dtype=np.float64) / tile_grid.QUANTUM
        inside = t.expanded.contains(points_r)
        reps_l, rep_colors = voxelize(points_r[inside], room.colors[inside], v, (0.0, 0.0, 0.0), oq)
        reps_q, _ = voxel_units(points_r[inside], room.colors[inside], v)
        chosen = [k for k in range(len(panos_r)) if t.expanded.contains(panos_r[k][None])[0]]
        entries: list[dict[str, Any]] = []
        grids: list[bytes] = []
        for k in chosen:
            depth_grid, count = cloud_depth_grid(site, room.panoramas_site[k])
            entries.append({"index": k, "position": list(panos_r[k] - o), "depthSource": "cloud", "mask": False,
                            "estimate": False})
            grids += [depth_grid.astype("<f4").tobytes(), count.tobytes(), bytes(W * H // 8)]
        n = len(reps_l)
        header = {"version": 1, "yaw": spec["yaw"],
                  "box": {"center": list(np.asarray(t.core.center) - o), "half": list(t.core.half)},
                  "range": {"center": list(np.asarray(t.expanded.center) - o), "half": list(t.expanded.half)},
                  "voxel": {"size": v, "origin": list(-o)},
                  "conditions": {"depth": "auto", "densityPercent": density, "distanceThreshold": threshold,
                                 "holeFill": False, "threads": threads, "seed": seed},
                  "points": {"count": n}, "panoramas": entries, "blobs": schema.layout(n, entries),
                  "tile": {"name": t.name, "origin": list(o), "lod": {"ratios": list(LOD_RATIOS)}}}
        job_dir = out_dir / t.name
        job_dir.mkdir(parents=True, exist_ok=True)
        (job_dir / "header.json").write_text(json.dumps(header), encoding="utf-8")
        with open(job_dir / "input.bin", "wb") as f:
            f.write(reps_l.astype("<f4").tobytes())
            f.write(rep_colors.tobytes() + b"\0" * (schema.padded(n * 3) - n * 3))
            for blob in grids:
                f.write(blob)
        tiles.append(TileInput(t.name, t, job_dir, header, o, oq, chosen, reps_q, reps_l))
    return TiledRoom(spec, room, grid, center, tiles, points_r[in_range], panos_r)


def dump(room: Room, out_dir: Path) -> None:
    """E2E のための書き出し: サイト座標の点(float64 × 3)・色(u8 × 3)・部屋の定義(パノラマのサイトの位置)。

    クロップの箱はサイト座標の中心・辺・yaw で書く。定義の箱は中心と半分の辺(`mesh-room.json`)か、底面の中心と辺
    (`mesh-room-tiled.json`。R の原点)の形で、後者は中心を辺の高さの半分だけ上げる。
    """
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "points.f64").write_bytes(np.ascontiguousarray(room.site, dtype="<f8").tobytes())
    (out_dir / "colors.u8").write_bytes(np.ascontiguousarray(room.colors, dtype=np.uint8).tobytes())
    crop = room.spec["crop"]
    center = crop_center(room.spec)
    if "half" in crop:
        size = [2 * h for h in crop["half"]]
    else:
        size = [float(v) for v in crop["size"]]
        center = center + np.asarray([0.0, 0.0, size[2] / 2])
    meta = {"count": int(len(room.local)), "yaw": room.spec["yaw"], "origin": room.spec["origin"],
            "panoramas": [list(p) for p in room.panoramas_site],
            "crop": {"center": list(local_to_site(room.spec, center[None])[0]), "size": size, "yaw": room.spec["yaw"]}}
    (out_dir / "room.json").write_text(json.dumps(meta), encoding="utf-8")


def dump_sample(out_dir: Path) -> None:
    """面張りの見本(§17.7.12): 間隔 2 cm・パノラマ 1 枚に縮めた部屋の入力(`build_sample`)と基準を書く。

    基準 `samples/mesh/reference.json` を作り直すときに使う(入力 job/・box-points.npy は git に置かず、導入先の確かめが作る)。
    """
    from sv_inference.mesh import measure
    from sv_inference.mesh import result as result_frame
    from sv_inference.mesh.build import run_job
    from sv_inference.progress import CancelToken

    job = build_sample(out_dir / "job", load_spec())
    run_job(job.job_dir, SAMPLE_THREADS, lambda *_: None, CancelToken(0))
    header, arrays = result_frame.parse((job.job_dir / "result.svf").read_bytes())
    (job.job_dir / "result.svf").unlink()
    rect = job.rect_l("opening")
    reference = {"faces": int(header["counts"]["faces"]), "facesTolerance": 0.01,
                 "membraneRatioMax": 0.01, "distanceMedianMax": 0.01, "rect": rect,
                 "measured": {"membraneRatio": measure.membrane_ratio(arrays["vertices"], arrays["faces"], rect),
                              "distanceMedian": measure.distance_median(job.box_points_l, arrays["vertices"],
                                                                        arrays["faces"])}}
    np.save(out_dir / "box-points.npy", job.box_points_l.astype(np.float32))
    (out_dir / "reference.json").write_text(json.dumps(reference), encoding="utf-8")


if __name__ == "__main__":  # pragma: no cover — 基準を作り直すときに見本を書く
    dump_sample(Path(sys.argv[1]))
