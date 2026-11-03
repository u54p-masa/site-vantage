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
