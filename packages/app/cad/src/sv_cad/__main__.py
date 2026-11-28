"""sv_cad の命令の入口(詳細設計 §67.1.4)。

python -m sv_cad convert --in <入力> --out <出力.glb> --format step|iges|brep
    --linear-deflection <m> --angular-deflection <rad>
python -m sv_cad verify

結果と失敗は標準出力の 1 行の JSON で返す(main の parseChildLine が読む。詳細設計 §67.1.1)。
OCP の import の失敗は {"event":"error","kind":"env"}。引数の誤りは argparse の終了コード 2。
"""

from __future__ import annotations

import argparse
import json
import sys
from typing import Sequence


def emit(obj: dict) -> None:
    sys.stdout.write(json.dumps(obj, separators=(",", ":")) + "\n")
    sys.stdout.flush()


def positive_float(text: str) -> float:
    try:
        value = float(text)
    except ValueError:
        raise argparse.ArgumentTypeError("not a number")
    if not value > 0 or value != value or value == float("inf"):
        raise argparse.ArgumentTypeError("must be positive")
    return value


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="sv_cad")
    sub = parser.add_subparsers(dest="command", required=True)
    conv = sub.add_parser("convert")
    conv.add_argument("--in", dest="src", required=True)
    conv.add_argument("--out", required=True)
    conv.add_argument("--format", required=True, choices=("step", "iges", "brep"))
    conv.add_argument("--linear-deflection", type=positive_float, required=True)
    conv.add_argument("--angular-deflection", type=positive_float, required=True)
    sub.add_parser("verify")
    return parser


def run_convert(args: argparse.Namespace) -> int:
    try:
        from sv_cad import convert as conv
    except ImportError:
        emit({"event": "error", "kind": "env"})
        return 1
    try:
        result = conv.convert(args.src, args.out, args.format, args.linear_deflection, args.angular_deflection)
    except conv.ConvertError as error:
        emit({"event": "error", "kind": error.kind})
        return 1
    emit({"event": "result", "meshes": result.meshes, "triangles": result.triangles})
    return 0


def run_verify() -> int:
    try:
        from sv_cad import verify
    except ImportError:
        emit({"event": "error", "kind": "env"})
        return 1
    try:
        info = verify.verify()
    except Exception:
        emit({"event": "error", "kind": "verify"})
        return 1
    emit({"event": "result", "python": info["python"], "ocp": info["ocp"]})
    return 0


def main(argv: Sequence[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    if args.command == "convert":
        return run_convert(args)
    return run_verify()


if __name__ == "__main__":
    sys.exit(main())
