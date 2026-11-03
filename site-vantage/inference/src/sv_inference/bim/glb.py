"""GLB の組み立て(詳細設計 §18.7.10、機能設計 §17.7.3)。

trimesh の `Scene` に部材ごとに 1 つのノード(名前は要求の `names`、extras は `{memberId, kind}`)を、根のノード
`SiteVantage` の子として置く。頂点は出す部材の外接箱の中心からの相対(`shapes.py` の作り方)、根のノードの行列は
x 軸の周りに −90° の回転(Z-up から Y-up)とその中心の平行移動(回した値)。色は種類ごとの不透明の材質。
ドアと窓は出さない(壁の形が開口を抜けのまま作る)。
"""

from __future__ import annotations

from typing import Callable

import numpy as np

from . import shapes
from .params import GlbRequest

ROOT = "SiteVantage"
Y_UP = np.array([[1.0, 0, 0, 0], [0, 0, 1.0, 0], [0, -1.0, 0, 0], [0, 0, 0, 1.0]])  # x 軸の周りに −90°


def _rgba(color: str) -> list[int]:
    return [int(color[1:3], 16), int(color[3:5], 16), int(color[5:7], 16), 255]


def build_glb(request: GlbRequest, check: Callable[[], None] = lambda: None) -> tuple[bytes, int]:
    import trimesh
    from trimesh.visual.material import PBRMaterial

    meshes = []
    lo, hi = np.full(3, np.inf), np.full(3, -np.inf)
    for m in request.members:
        v, t = shapes.member_mesh64(m.kind, m.params, (0.0, 0.0, 0.0))
        lo, hi = np.minimum(lo, v.min(axis=0)), np.maximum(hi, v.max(axis=0))
        meshes.append((m, t))
    center = (lo + hi) / 2
    scene = trimesh.Scene()
    matrix = Y_UP.copy()
    matrix[:3, 3] = Y_UP[:3, :3] @ center
    scene.graph.update(frame_from=scene.graph.base_frame, frame_to=ROOT, matrix=matrix)
    for m, t in meshes:
        check()
        v, _ = shapes.member_mesh(m.kind, m.params, center)
        material = PBRMaterial(baseColorFactor=_rgba(request.colors[m.kind]), alphaMode="OPAQUE")
        mesh = trimesh.Trimesh(vertices=v.astype(np.float64), faces=t, process=False,
                               visual=trimesh.visual.TextureVisuals(material=material))
        scene.add_geometry(mesh, node_name=request.names[m.id], geom_name=m.id, parent_node_name=ROOT,
                           metadata={"memberId": m.id, "kind": m.kind})
    check()
    return bytes(scene.export(file_type="glb")), len(meshes)
