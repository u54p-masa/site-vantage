"""結果の枠の形の組み立てと読み(詳細設計 §17.3.4)。

見出しは `{status, depth: {value, auto}, stats, panoramas, libs, counts: {vertices, faces}}`、塊は
`vertices`(float32 × 3、L)・`colors`(u8 × 3)・`faces`(u32 × 3)・`marks`(u8)・`distances`(float32)の順。
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any

import numpy as np

from .. import frames
from .schema import MeshArrays

BLOB_NAMES = ("vertices", "colors", "faces", "marks", "distances")


def build(mesh: MeshArrays, colors: np.ndarray, marks: np.ndarray, distances: np.ndarray, *, status: str,
          depth: dict[str, Any], stats: dict[str, Any], panoramas: list[dict[str, Any]],
          libs: dict[str, str | None]) -> bytes:
    nv, nf = len(mesh.vertices), mesh.face_count
    if len(colors) != nv or len(marks) != nf or len(distances) != nf:
        raise ValueError("result lengths")
    header = {"status": status, "depth": depth, "stats": stats, "panoramas": panoramas, "libs": libs,
              "counts": {"vertices": nv, "faces": nf}}
    blobs = [np.ascontiguousarray(mesh.vertices, dtype="<f4").tobytes(),
             np.ascontiguousarray(colors, dtype=np.uint8).tobytes(),
             np.ascontiguousarray(mesh.faces, dtype="<u4").tobytes(),
             np.ascontiguousarray(marks, dtype=np.uint8).tobytes(),
             np.ascontiguousarray(distances, dtype="<f4").tobytes()]
    return frames.build(header, blobs)


def write(path: Path, body: bytes) -> None:
    """一時の名前へ書いてから名前を替える(途中で止まった子が半端な result.svf を残さない)。"""
    temp = path.with_suffix(".tmp")
    temp.write_bytes(body)
    os.replace(temp, path)


def parse(body: bytes) -> tuple[dict[str, Any], dict[str, np.ndarray]]:
    """結果の枠を読む(試験と確かめが使う)。"""
    header, blobs = frames.parse(body)
    nv, nf = header["counts"]["vertices"], header["counts"]["faces"]
    shapes = {"vertices": ("<f4", (nv, 3)), "colors": (np.uint8, (nv, 3)), "faces": ("<u4", (nf, 3)),
              "marks": (np.uint8, (nf,)), "distances": ("<f4", (nf,))}
    # 塊の始まりは 4 バイトにそろわないので、そろえた配列へ写す
    out = {name: np.frombuffer(blob, dtype=shapes[name][0]).reshape(shapes[name][1]).copy()
           for name, blob in zip(BLOB_NAMES, blobs)}
    return header, out
