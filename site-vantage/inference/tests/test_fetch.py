"""fetch.py のモデルの取得(詳細設計 §15.5.3)。"""

from __future__ import annotations

import io
import json
import os
from pathlib import Path
from typing import Any

import pytest

from sv_inference import fetch

TOKEN = "hf_zzTokenMarker0123456789"


class _Http403(Exception):
    """huggingface_hub の HfHubHTTPError と同じく response.status_code を持つ例外の偽。"""

    def __init__(self) -> None:
        super().__init__("403 Client Error for url https://huggingface.co/x " + TOKEN)
        self.response = type("R", (), {"status_code": 403})()


def _run(argv: list[str], behavior: Any, tmp_path: Path) -> tuple[int, list[dict[str, Any]], list[dict[str, Any]]]:
    calls: list[dict[str, Any]] = []

    def download(**kwargs: Any) -> str:
        calls.append(dict(kwargs))
        assert "HF_TOKEN" not in os.environ
        if isinstance(behavior, Exception):
            raise behavior
        return str(tmp_path)

    out = io.StringIO()
    code = fetch.run(argv, io.StringIO(TOKEN + "\n"), out, download)
    lines = [json.loads(line) for line in out.getvalue().splitlines()]
    assert TOKEN not in out.getvalue()
    return code, lines, calls


def test_ut_1695_token_only_to_download(tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
                                        capfd: pytest.CaptureFixture[str]) -> None:
    """UT-1695 fetch.py は token を取得の引数にだけ渡し、403 を gated の行で返す。"""
    monkeypatch.chdir(tmp_path)
    monkeypatch.delenv("HF_TOKEN", raising=False)
    base = ["--repo", "facebook/sam3.1", "--revision", "abc123"]
    code, lines, calls = _run(base, None, tmp_path)  # a
    assert code == 0 and calls[0]["token"] == TOKEN and "allow_patterns" not in calls[0]
    assert [line["event"] for line in lines] == ["progress", "progress", "result"]
    code, lines, calls = _run(base, _Http403(), tmp_path)  # b
    assert code == 1 and lines[-1] == {"event": "error", "kind": "gated"} and "allow_patterns" not in calls[0]
    code, lines, calls = _run([*base, "--include", "a.gguf", "--include", "mmproj.gguf"], None, tmp_path)  # c
    assert code == 0 and calls[0]["allow_patterns"] == ["a.gguf", "mmproj.gguf"]
    assert "HF_TOKEN" not in os.environ
    assert list(tmp_path.iterdir()) == []
    captured = capfd.readouterr()
    assert TOKEN not in captured.out + captured.err


def test_fetch_error_kinds_and_args() -> None:
    """取得の例外の種別と、引数の誤り(詳細設計 §15.5.3)。"""
    named = {name: type(name, (Exception,), {})() for name in ("GatedRepoError", "RepositoryNotFoundError")}
    assert fetch.error_kind(named["GatedRepoError"]) == "gated"
    assert fetch.error_kind(named["RepositoryNotFoundError"]) == "notFound"
    assert fetch.error_kind(ConnectionError()) == "network"
    assert fetch.error_kind(ValueError()) == "failed"
    out = io.StringIO()
    assert fetch.run(["--repo"], io.StringIO(""), out) == 2
    assert json.loads(out.getvalue()) == {"event": "error", "kind": "badArgs"}
    long = io.StringIO()
    fetch.emit(long, {"event": "x", "pad": "y" * 5000})
    assert long.getvalue() == ""
