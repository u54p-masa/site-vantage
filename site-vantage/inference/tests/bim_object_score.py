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
RECORD_KEYS = ("touching", "nameCandidate", "depth", "faceCount", "seconds")
CONTACT_EDGE = 0.03  # 接触面の距離で除く縁の帯(説明済みの点の閾値 explainWall の既定。機能設計 §19.13.2)


def _contact_faces(box: dict[str, Any]) -> list[tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]]:
    """真の接する面の (面の中心, 法線, 面の 2 軸 (2, 3), 2 軸の半分の辺)。"""
    center, ex, ey = box_frame(box)
    ez = np.array([0.0, 0.0, 1.0])
    sx, sy, sz = box["size"]
    table = {"top": (ez, sz, ex, sx, ey, sy), "bottom": (-ez, sz, ex, sx, ey, sy), "+x": (ex, sx, ey, sy, ez, sz),
             "-x": (-ex, sx, ey, sy, ez, sz), "+y": (ey, sy, ex, sx, ez, sz), "-y": (-ey, sy, ex, sx, ez, sz)}
    out = []
    for name in box["contact"]:
        n, s, e1, l1, e2, l2 = table[name]
        out.append((center + n * s / 2, n, np.stack([e1, e2]), np.array([l1, l2]) / 2))
    return out


def contact_distance(box: dict[str, Any], site: np.ndarray, faces: np.ndarray) -> float | None:
    """補完で足した面(site は頂点のサイトの座標、faces はその面)のうち、3 頂点とも真の接する面を各辺から CONTACT_EDGE
    縮めた矩形に射影が落ちる面の頂点から、その接する面までの距離の最大(機能設計 §19.13.2)。数える面が無ければ None。"""
    best: float | None = None
    for origin, normal, axes, half in _contact_faces(box):
        rel = site - origin
        inner = np.all(np.abs(rel @ axes.T) <= half - CONTACT_EDGE, axis=1)
        counted = faces[inner[faces].all(axis=1)]
        if len(counted):
            d = float(np.abs(rel[np.unique(counted)] @ normal).max())
            best = d if best is None else max(best, d)
    return best


def fill_holes(vertices: np.ndarray, faces: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """境界の辺(1 つの面だけに属する辺)を逆向きにたどって閉じた輪に分け、輪ごとに重心の頂点から扇で塞ぐ(trimesh の
    `fill_holes` は networkx を要るので使わない)。1 つの頂点から境界の辺が 2 本以上出るとき(穴どうしが頂点で接する)も、
    頂点ごとの出る辺の列から使った辺を除きながらたどり、たどる途中で同じ頂点に戻ったらそこまでを 1 つの輪として
    切り出す。塞ぐ面の向きは境界の辺の向きの逆(隣の面と向きをそろえる)。"""
    v = np.asarray(vertices, dtype=np.float64).reshape(-1, 3)
    f = np.asarray(faces, dtype=np.int64).reshape(-1, 3)
    directed = np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]])
    key = np.sort(directed, axis=1)
    _, inverse, counts = np.unique(key, axis=0, return_inverse=True, return_counts=True)
    boundary = directed[counts[inverse.reshape(-1)] == 1]
    out_edges: dict[int, list[int]] = {}
    for a, b in boundary:  # 逆向きにたどる
        out_edges.setdefault(int(b), []).append(int(a))
    rings: list[list[int]] = []
    for start in list(out_edges):
        while out_edges[start]:
            loop, at = [start], {start: 0}
            cur = out_edges[start].pop()
            while out_edges.get(cur) or cur in at:
                if cur in at:  # 同じ頂点に戻った: そこからの輪を切り出す(8 の字を 2 つの輪に分ける)
                    k = at[cur]
                    rings.append(loop[k:])
                    for x in loop[k + 1:]:
                        del at[x]
                    loop = loop[:k + 1]
                    if not out_edges.get(cur):
                        break
                else:
                    at[cur] = len(loop)
                    loop.append(cur)
                cur = out_edges[cur].pop()
    new_v, new_f = [v], [f]
    count = len(v)
    for loop in rings:
        if len(loop) < 3:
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
        site = vertices + np.asarray(o["box"]["center"], dtype=np.float64)
        out["contact"][b["name"]] = contact_distance(b, site, filled) if len(filled) else None
        truth_volume = float(np.prod(b["size"]))
        out["volume"][b["name"]] = (_volume(vertices, faces) - truth_volume) / truth_volume
        record = {k: o[k] for k in RECORD_KEYS if k in o}
        if truth_members is not None and "touching" in o:
            record["touchingNames"] = [truth_members.get(t, t) for t in o["touching"]]
        record["yawDeg"] = math.degrees(o["box"]["yaw"])
        out["record"][b["name"]] = record
    return out
