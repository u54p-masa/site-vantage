"""見出しと入力のファイルを手で組む部品(schema・inputs・input_job・server の試験が使う)。"""

from __future__ import annotations

import copy
import hashlib
from pathlib import Path
from typing import Any

import numpy as np

from sv_inference.mesh import schema

PIXELS = schema.GRID_PIXELS


def header(points: int = 10, *, panoramas: list[dict[str, Any]] | None = None, hole_fill: bool = True,
           threads: int = 1) -> dict[str, Any]:
    panos = panoramas if panoramas is not None else [
        {"index": 0, "position": [0.5, 0.0, 0.0], "depthSource": "cloud", "mask": True, "estimate": True},
        {"index": 1, "position": [-0.5, 0.0, 0.0], "depthSource": "tile", "mask": False, "estimate": False}]
    return {"version": 1, "yaw": 0.25, "box": {"center": [0.0, 0.0, 0.0], "half": [1.0, 1.0, 1.0]},
            "range": {"center": [0.0, 0.0, 0.0], "half": [2.0, 2.0, 2.0]},
            "voxel": {"size": 0.02, "origin": [0.0, 0.0, 0.0]},
            "conditions": {"depth": "auto", "densityPercent": 1.0, "distanceThreshold": 0.05, "holeFill": hole_fill,
                           "threads": threads, "seed": 0},
            "points": {"count": points}, "panoramas": panos, "blobs": schema.layout(points, panos)}


def body(h: dict[str, Any], *, seed: int = 0) -> bytes:
    """見出しの塊の並びどおりの input.bin(値は決めたもの)。"""
    rng = np.random.default_rng(seed)
    parts: list[bytes] = []
    for blob in h["blobs"]:
        name, length = blob["name"], blob["length"]
        if name == "positions":
            parts.append(rng.uniform(-1, 1, length // 4).astype("<f4").tobytes())
        elif name.startswith("depth-") or name.startswith("estimate-"):
            parts.append(np.full(length // 4, 3.0, dtype="<f4").tobytes())
        elif name.startswith("mask-"):
            data = bytearray(length)
            data[0] = 0b10000001
            parts.append(bytes(data))
        else:
            parts.append(bytes((k * 7) % 251 for k in range(min(length, 256))) * (length // 256)
                         + bytes(length % 256))
    return b"".join(parts)


def mutate(h: dict[str, Any], **changes: Any) -> dict[str, Any]:
    out = copy.deepcopy(h)
    out.update(changes)
    return out


def write_job(directory: Path, h: dict[str, Any], data: bytes) -> Path:
    import json

    directory.mkdir(parents=True, exist_ok=True)
    (directory / "header.json").write_text(json.dumps(h), encoding="utf-8")
    (directory / "input.bin").write_bytes(data)
    return directory


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


# ---- タイル化メッシュ(詳細設計 §19.3.3・§19.7.3) ----

TILE = {"name": "B2", "origin": [5.0, 5.0, 2.0], "lod": {"ratios": [0.25, 0.0625]}}


def tile_header(points: int = 10, **kwargs: Any) -> dict[str, Any]:
    """見出しに `tile` を足した meshBuild の見出し。"""
    return {**header(points, **kwargs), "tile": copy.deepcopy(TILE)}


def lod_header(vertices: int, faces: int, *, threads: int = 1,
               half: tuple[float, float, float] = (1.0, 1.0, 1.0)) -> dict[str, Any]:
    return {"version": 1, "box": {"center": [0.0, 0.0, 0.0], "half": list(half)},
            "lod": {"ratios": [0.25, 0.0625]}, "threads": threads, "blobs": schema.lod_layout(vertices, faces)}


def lod_body(vertices: np.ndarray, colors: np.ndarray, faces: np.ndarray) -> bytes:
    """meshLod の input.bin(vertices float32 × 3・colors u8 × 3 を 4 の倍数へ詰める・faces u32 × 3)。"""
    n = len(vertices)
    color_bytes = np.ascontiguousarray(colors, dtype=np.uint8).tobytes()
    return (np.ascontiguousarray(vertices, dtype="<f4").tobytes() + color_bytes
            + b"\0" * (schema.padded(n * 3) - n * 3) + np.ascontiguousarray(faces, dtype="<u4").tobytes())
