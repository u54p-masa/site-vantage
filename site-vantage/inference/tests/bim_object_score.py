"""合成の部屋のオブジェクトの数え方 `score_objects`(詳細設計 §20.8、機能設計 §19.13.2)。

真の箱(`fixtures/bim-room-objects.json` の `boxes`。座標は origin からの相対)と、オブジェクトの列を組む。
オブジェクトは `{box: {center, size, yaw}, vertices, faces, flags, ...}`(center は origin からの相対、vertices は
外接箱の中心からの相対。他のキーは記録へそのまま写す)。合否の判定は試験の側に置く。
"""

from __future__ import annotations

import math
from typing import Any

import numpy as np

from bim_room import box_frame, inside_box

MARK_FILLED = 2
RECORD_KEYS = ("touching", "nameCandidate", "depth", "faces", "seconds")


def _contact_planes(box: dict[str, Any]) -> list[tuple[np.ndarray, np.ndarray]]:
    """真の接する面の (面の上の点, 法線)。"""
    center, ex, ey = box_frame(box)
    ez = np.array([0.0, 0.0, 1.0])
    sx, sy, sz = box["size"]
    table = {"top": (ez, sz), "bottom": (-ez, sz), "+x": (ex, sx), "-x": (-ex, sx), "+y": (ey, sy), "-y": (-ey, sy)}
    return [(center + table[name][0] * table[name][1] / 2, table[name][0]) for name in box["contact"]]


def fill_holes(vertices: np.ndarray, faces: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """境界の辺(1 つの面だけに属する辺)をループにつなぎ、ループごとに重心の頂点から扇で塞ぐ(trimesh の `fill_holes` は
    networkx を要るので使わない)。塞ぐ面の向きは境界の辺の向きの逆(隣の面と向きをそろえる)。"""
    v = np.asarray(vertices, dtype=np.float64).reshape(-1, 3)
    f = np.asarray(faces, dtype=np.int64).reshape(-1, 3)
    directed = np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]])
    key = np.sort(directed, axis=1)
    _, inverse, counts = np.unique(key, axis=0, return_inverse=True, return_counts=True)
    boundary = directed[counts[inverse.reshape(-1)] == 1]
    nxt: dict[int, int] = {int(b): int(a) for a, b in boundary}  # 逆向きにたどる
    new_v, new_f = [v], [f]
    seen: set[int] = set()
    count = len(v)
    for start in list(nxt):
        if start in seen:
            continue
        loop = [start]
        seen.add(start)
        cur = nxt[start]
        while cur != start and cur in nxt and cur not in seen:
            loop.append(cur)
            seen.add(cur)
            cur = nxt[cur]
        if cur != start or len(loop) < 3:
            continue
        new_v.append(v[loop].mean(axis=0)[None, :])
        ring = np.asarray(loop)
        new_f.append(np.stack([ring, np.roll(ring, -1), np.full(len(ring), count)], axis=1))
        count += 1
    return np.concatenate(new_v), np.concatenate(new_f)


def signed_volume(vertices: np.ndarray, faces: np.ndarray) -> float:
    p = np.asarray(vertices, dtype=np.float64)[np.asarray(faces, dtype=np.int64)]
    return float(np.einsum("ij,ij->i", p[:, 0], np.cross(p[:, 1], p[:, 2])).sum() / 6.0)


def _volume(vertices: np.ndarray, faces: np.ndarray) -> float:
    return signed_volume(*fill_holes(vertices, faces))


def score_objects(truth_boxes: list[dict[str, Any]], objects: list[dict[str, Any]],
                  truth_members: dict[str, str] | None = None) -> dict[str, Any]:
    """組・見逃し・余り・寸法の差・接触面の距離・体積の割合と記録だけ取る値。truth_members は部材の ID → 要素の名前。"""
    pairs: dict[str, list[int]] = {b["name"]: [] for b in truth_boxes}
    extra = 0
    for k, o in enumerate(objects):
        center = np.asarray(o["box"]["center"], dtype=np.float64)[None, :]
        owner = [b["name"] for b in truth_boxes if inside_box(center, b)[0]]
        if owner:
            pairs[owner[0]].append(k)
        else:
            extra += 1
    out: dict[str, Any] = {"pairs": {}, "duplicates": 0, "missed": 0, "extra": extra, "size": {}, "contact": {},
                           "volume": {}, "record": {}}
    for b in truth_boxes:
        mine = pairs[b["name"]]
        if not mine:
            out["missed"] += 1
            continue
        out["duplicates"] += len(mine) - 1
        o = objects[mine[0]]
        out["pairs"][b["name"]] = mine[0]
        truth_h = sorted(b["size"][:2], reverse=True)
        got_h = sorted(o["box"]["size"][:2], reverse=True)
        out["size"][b["name"]] = [got_h[0] - truth_h[0], got_h[1] - truth_h[1], o["box"]["size"][2] - b["size"][2]]
        vertices = np.asarray(o["vertices"], dtype=np.float64)
        faces = np.asarray(o["faces"], dtype=np.int64)
        flags = np.asarray(o["flags"], dtype=np.uint8)
        filled = faces[(flags & MARK_FILLED) > 0]
        if len(filled):
            site = vertices[np.unique(filled)] + np.asarray(o["box"]["center"], dtype=np.float64)
            dist = np.min([np.abs((site - p) @ n) for p, n in _contact_planes(b)], axis=0)
            out["contact"][b["name"]] = float(dist.max())
        else:
            out["contact"][b["name"]] = None
        truth_volume = float(np.prod(b["size"]))
        out["volume"][b["name"]] = (_volume(vertices, faces) - truth_volume) / truth_volume
        record = {k: o[k] for k in RECORD_KEYS if k in o}
        if truth_members is not None and "touching" in o:
            record["touchingNames"] = [truth_members.get(t, t) for t in o["touching"]]
        record["yawDeg"] = math.degrees(o["box"]["yaw"])
        out["record"][b["name"]] = record
    return out
