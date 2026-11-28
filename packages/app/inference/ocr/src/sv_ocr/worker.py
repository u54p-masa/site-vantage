"""OCR の子の枠の繰り返し(詳細設計 §16.4.5)。

- 始めに標準出力の記述子を `os.dup` で控えて枠の出口にし、記述子 1 を標準エラーへ付け替える(PaddleOCR と
  PaddlePaddle の出力が枠に混ざらないため)。読み手を読むのはその後。
- 読み手を読み終えたら準備の枠 `{ready: true, models}` を 1 つ書き、要求の枠に 1 つずつ応答の枠を返す。
- 要求の見出しは `{id, width, height, script, vertical}`、塊は RGB。応答の見出しは `{id, status, lines}` で塊は長さ 0。
- 見出しが読めない・塊の長さが `width × height × 3` と合わない要求は `badFormat`、読み手の例外は `modelFailed`
  を返して続ける(例外の文を返さない)。標準入力の終わりで 0 で終わり、枠の途中の終わり・上限の超えは 1 で終わる。
- 受けた画像と読んだ文字列をファイルとログに書かない(要件 §4.15.4)。
"""

from __future__ import annotations

import argparse
import math
import os
import sys
from pathlib import Path
from typing import IO, Any, Callable, Protocol

import numpy as np

from . import frames

REQUEST_KEYS = {"id", "width", "height", "script", "vertical"}
SCRIPTS = ("latin", "japanese", "mixed")
SIDE_MAX = 4096


class Reader(Protocol):
    """読み手(engine.py の `PaddleReader` と試験の偽が満たす)。"""

    #: 準備の枠に載せるモデル(`{id, revision}` の列)。
    models: list[dict[str, str]]

    def read(self, image: np.ndarray, *, script: str, vertical: bool) -> list[dict[str, Any]]: ...


Loader = Callable[[Path, list[str]], Reader]


def detach_stdout() -> IO[bytes]:  # pragma: no cover — 記述子を付け替えるので子プロセスの試験(UT-1976)で見る
    """標準出力の記述子を控えて枠の出口にし、記述子 1 と sys.stdout を標準エラーへ付け替える。"""
    out = os.fdopen(os.dup(1), "wb", buffering=0)
    sys.stdout.flush()
    os.dup2(2, 1)
    sys.stdout = sys.stderr
    return out


def _write(out: IO[bytes], header: dict[str, Any]) -> None:
    out.write(frames.build(header))
    out.flush()


def _is_int(value: object) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def _request(head: bytes, blob: bytes) -> tuple[object, dict[str, Any] | None]:
    """要求を確かめる。(応答に返す id, 正しければ要求) を返す。"""
    try:
        header = frames.decode_header(head)
    except frames.FrameError:
        return None, None
    request_id = header.get("id")
    reply_id = request_id if _is_int(request_id) else None
    width, height = header.get("width"), header.get("height")
    if (set(header) != REQUEST_KEYS or reply_id is None or not _is_int(width) or not _is_int(height)
            or not 1 <= width <= SIDE_MAX or not 1 <= height <= SIDE_MAX  # type: ignore[operator]
            or header.get("script") not in SCRIPTS or not isinstance(header.get("vertical"), bool)
            or len(blob) != width * height * 3):  # type: ignore[operator]
        return reply_id, None
    return reply_id, header


def _finite(value: object) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    number = float(value)
    return number if math.isfinite(number) else None


def clean_lines(lines: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """読み手の行を応答の形 `{text, score, poly(4 点), vertical}` にそろえる。形の違う行は読み手の失敗。"""
    out: list[dict[str, Any]] = []
    for line in lines:
        text, score, poly = line.get("text"), _finite(line.get("score")), line.get("poly")
        if not isinstance(text, str) or score is None or not isinstance(poly, list) or len(poly) != 4:
            raise ValueError("bad line")
        points: list[list[float]] = []
        for point in poly:
            if not isinstance(point, (list, tuple)) or len(point) != 2:
                raise ValueError("bad point")
            x, y = _finite(point[0]), _finite(point[1])
            if x is None or y is None:
                raise ValueError("bad point")
            points.append([x, y])
        out.append({"text": text, "score": min(max(score, 0.0), 1.0), "poly": points,
                    "vertical": bool(line.get("vertical", False))})
    return out


def serve(reader: Reader, stdin: IO[bytes], out: IO[bytes]) -> int:
    """準備の枠を書き、要求の枠を 1 つずつ読んで応答する。"""
    _write(out, {"ready": True, "models": list(reader.models)})
    while True:
        try:
            frame = frames.read_frame(stdin)
        except frames.FrameError:
            return 1
        if frame is None:
            return 0
        reply_id, request = _request(*frame)
        if request is None:
            _write(out, {"id": reply_id, "status": "badFormat", "lines": []})
            continue
        image = np.frombuffer(frame[1], dtype=np.uint8).reshape(request["height"], request["width"], 3)
        try:
            lines = clean_lines(reader.read(image, script=request["script"], vertical=request["vertical"]))
        except Exception:  # noqa: BLE001 — 種別だけを返す(例外の文に読んだ文字列を載せない)
            _write(out, {"id": reply_id, "status": "modelFailed", "lines": []})
            continue
        _write(out, {"id": reply_id, "status": "ok", "lines": lines})


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(prog="sv_ocr", add_help=False)
    parser.add_argument("--models", required=True)
    parser.add_argument("--model", action="append", default=[])
    return parser.parse_args(argv)


def main(argv: list[str], load: Loader | None = None, stdin: IO[bytes] | None = None) -> int:
    """標準出力を付け替えてから読み手を読み、枠を話す。読み手を読めなければ準備の枠を書かずに 1 で終わる。"""
    try:
        args = parse_args(argv)
    except SystemExit:
        return 2
    out = detach_stdout()
    if load is None:  # pragma: no cover — 製品の読み手(engine.py)は GPU の PC の確かめで見る
        from .engine import load_reader as load
    try:
        reader = load(Path(args.models), list(args.model))
    except Exception:  # noqa: BLE001 — 種別も返さず終わる(親が起動の失敗に数える)
        return 1
    return serve(reader, stdin if stdin is not None else sys.stdin.buffer, out)
