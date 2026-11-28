"""結果の枠の形の組み立てと読み(詳細設計 §17.3.4・§19.3.3)。

見出しは `{status, depth: {value, auto}, stats, panoramas, libs, counts: {vertices, faces}}`、塊は
`vertices`(float32 × 3、L)・`colors`(u8 × 3)・`faces`(u32 × 3)・`marks`(u8)・`distances`(float32)の順。
粗さの段があるとき(見出しの `tile.lod`)は、その後に段ごとの `l<k>-vertices`・`l<k>-colors`・`l<k>-faces` を
k = 1, 2 の順に足し、`counts` に `l<k>: {vertices, faces}` と `lod: {snapped, retargeted, outOfTolerance}` を足す。
`meshLod` の結果は `{status: 'ok', counts: {l1, l2, lod}, libs}` と粗さの段の塊だけを持つ。
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any

import numpy as np

from .. import frames
from .schema import MeshArrays

BLOB_NAMES = ("vertices", "colors", "faces", "marks", "distances")
LEVEL_BLOBS = ("vertices", "colors", "faces")


def _level_blobs(levels: list[MeshArrays]) -> tuple[dict[str, Any], list[bytes]]:
    counts: dict[str, Any] = {}
    blobs: list[bytes] = []
    for k, level in enumerate(levels, start=1):
        if level.colors is None or len(level.colors) != len(level.vertices):
            raise ValueError("level lengths")
        counts[f"l{k}"] = {"vertices": len(level.vertices), "faces": level.face_count}
        blobs += [np.ascontiguousarray(level.vertices, dtype="<f4").tobytes(),
                  np.ascontiguousarray(level.colors, dtype=np.uint8).tobytes(),
                  np.ascontiguousarray(level.faces, dtype="<u4").tobytes()]
    return counts, blobs


def build(mesh: MeshArrays, colors: np.ndarray, marks: np.ndarray, distances: np.ndarray, *, status: str,
          depth: dict[str, Any], stats: dict[str, Any], panoramas: list[dict[str, Any]],
          libs: dict[str, str | None], levels: list[MeshArrays] | None = None,
          lod: dict[str, int] | None = None) -> bytes:
    nv, nf = len(mesh.vertices), mesh.face_count
    if len(colors) != nv or len(marks) != nf or len(distances) != nf:
        raise ValueError("result lengths")
    counts: dict[str, Any] = {"vertices": nv, "faces": nf}
    blobs = [np.ascontiguousarray(mesh.vertices, dtype="<f4").tobytes(),
             np.ascontiguousarray(colors, dtype=np.uint8).tobytes(),
             np.ascontiguousarray(mesh.faces, dtype="<u4").tobytes(),
             np.ascontiguousarray(marks, dtype=np.uint8).tobytes(),
             np.ascontiguousarray(distances, dtype="<f4").tobytes()]
    if levels is not None:
        level_counts, level_blobs = _level_blobs(levels)
        counts.update(level_counts)
        counts["lod"] = dict(lod or {})
        blobs += level_blobs
    header = {"status": status, "depth": depth, "stats": stats, "panoramas": panoramas, "libs": libs,
              "counts": counts}
    return frames.build(header, blobs)


def build_lod(levels: list[MeshArrays], lod: dict[str, int], libs: dict[str, str | None]) -> bytes:
    """`meshLod` の結果の枠。"""
    counts, blobs = _level_blobs(levels)
    counts["lod"] = dict(lod)
    return frames.build({"status": "ok", "counts": counts, "libs": libs}, blobs)


def write(path: Path, body: bytes) -> None:
    """一時の名前へ書いてから名前を替える(途中で止まった子が半端な result.svf を残さない)。"""
    temp = path.with_suffix(".tmp")
    temp.write_bytes(body)
    os.replace(temp, path)


def _level_shapes(counts: dict[str, Any]) -> list[tuple[str, Any, tuple[int, ...]]]:
    out = []
    k = 1
    while f"l{k}" in counts:
        nv, nf = counts[f"l{k}"]["vertices"], counts[f"l{k}"]["faces"]
        out += [(f"l{k}-vertices", "<f4", (nv, 3)), (f"l{k}-colors", np.uint8, (nv, 3)),
                (f"l{k}-faces", "<u4", (nf, 3))]
        k += 1
    return out


def parse(body: bytes) -> tuple[dict[str, Any], dict[str, np.ndarray]]:
    """結果の枠を読む(試験と確かめが使う)。`meshBuild` と `meshLod` の両方を読む。"""
    header, blobs = frames.parse(body)
    counts = header["counts"]
    shapes: list[tuple[str, Any, tuple[int, ...]]] = []
    if "vertices" in counts:
        nv, nf = counts["vertices"], counts["faces"]
        shapes = [("vertices", "<f4", (nv, 3)), ("colors", np.uint8, (nv, 3)), ("faces", "<u4", (nf, 3)),
                  ("marks", np.uint8, (nf,)), ("distances", "<f4", (nf,))]
    shapes += _level_shapes(counts)
    if len(shapes) != len(blobs):
        raise ValueError("result blobs")
    # 塊の始まりは 4 バイトにそろわないので、そろえた配列へ写す
    out = {name: np.frombuffer(blob, dtype=dtype).reshape(shape).copy()
           for (name, dtype, shape), blob in zip(shapes, blobs)}
    return header, out
