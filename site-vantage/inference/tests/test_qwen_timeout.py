"""models/qwen.py の問いの時間の上限(既定 300 秒、環境変数 SV_QWEN_TIMEOUT_SEC で 30〜1,800 秒)。"""

from __future__ import annotations

from pathlib import Path

import pytest

from sv_inference.llama_server import LlamaServer
from sv_inference.models import qwen


@pytest.mark.parametrize("raw,expected", [
    (None, 300.0), ("30", 30.0), ("1800", 1800.0), (" 600.5 ", 600.5), ("29.9", 300.0), ("1801", 300.0),
    ("0", 300.0), ("-5", 300.0), ("abc", 300.0), ("", 300.0), ("nan", 300.0), ("inf", 300.0),
])
def test_request_timeout(raw: str | None, expected: float) -> None:
    environ = {} if raw is None else {qwen.TIMEOUT_ENV: raw}
    assert qwen.request_timeout(environ) == expected


def test_qwen_uses_env_timeout(monkeypatch: pytest.MonkeyPatch) -> None:
    server = LlamaServer(Path("llama-server"), Path("m.gguf"), Path("mm.gguf"))
    monkeypatch.delenv(qwen.TIMEOUT_ENV, raising=False)
    assert qwen.Qwen(server, "q", "r")._timeout == 300.0
    monkeypatch.setenv(qwen.TIMEOUT_ENV, "900")
    assert qwen.Qwen(server, "q", "r")._timeout == 900.0
    assert qwen.Qwen(server, "q", "r", timeout=5.0)._timeout == 5.0
    server.close()
