"""モデルの取得(詳細設計 §15.5.3)。

`--repo <repo> --revision <revision>`(取るファイルを絞るときは `--include <名前>` を名前ごとに)で起動し、
Hugging Face の token を標準入力の 1 行目で受ける。token は `huggingface_hub.snapshot_download` の
`token` 引数に渡すだけで、`HF_TOKEN` に置かず、ファイルとログに書かない。
進みは標準出力の 1 行 4 KiB までの JSON(`progress`・`result`・`error`)だけで返す。
"""

from __future__ import annotations

import argparse
import json
import sys
from typing import IO, Any, Callable

LINE_MAX = 4096


def emit(stream: IO[str], event: dict[str, Any]) -> None:
    line = json.dumps(event, ensure_ascii=False, separators=(",", ":"))
    if len(line.encode("utf-8")) < LINE_MAX:
        stream.write(line + "\n")
        stream.flush()


def error_kind(exc: BaseException) -> str:
    """取得の例外を種別にする。401・403 と申請の未承認は `gated`。"""
    name = type(exc).__name__
    status = getattr(getattr(exc, "response", None), "status_code", None)
    if name == "GatedRepoError" or status in (401, 403):
        return "gated"
    if name in ("RepositoryNotFoundError", "RevisionNotFoundError", "EntryNotFoundError") or status == 404:
        return "notFound"
    if isinstance(exc, OSError) or name in ("LocalEntryNotFoundError", "ConnectionError", "Timeout"):
        return "network"
    return "failed"


def _snapshot_download(**kwargs: Any) -> str:  # pragma: no cover — 試験は偽に替える
    from huggingface_hub import snapshot_download

    return str(snapshot_download(**kwargs))


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(prog="sv_inference fetch", add_help=False)
    parser.add_argument("--repo", required=True)
    parser.add_argument("--revision", required=True)
    parser.add_argument("--include", action="append", default=[])
    return parser.parse_args(argv)


def run(argv: list[str], stdin: IO[str], stdout: IO[str],
        download: Callable[..., str] = _snapshot_download) -> int:
    try:
        args = parse_args(argv)
    except SystemExit:
        emit(stdout, {"event": "error", "kind": "badArgs"})
        return 2
    token = stdin.readline().strip() or None
    kwargs: dict[str, Any] = {"repo_id": args.repo, "revision": args.revision, "token": token}
    if args.include:
        kwargs["allow_patterns"] = list(args.include)
    emit(stdout, {"event": "progress", "stage": "fetch", "done": 0, "total": 1})
    try:
        download(**kwargs)
    except Exception as exc:  # noqa: BLE001 — 種別だけを返す(例外の文に token や URL を載せない)
        emit(stdout, {"event": "error", "kind": error_kind(exc)})
        return 1
    finally:
        token = None
        kwargs.clear()
    emit(stdout, {"event": "progress", "stage": "fetch", "done": 1, "total": 1})
    emit(stdout, {"event": "result", "repo": args.repo, "revision": args.revision})
    return 0


def main(argv: list[str]) -> int:  # pragma: no cover — __main__ から呼ぶ
    return run(argv, sys.stdin, sys.stdout)
