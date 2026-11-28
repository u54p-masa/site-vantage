"""server.py の拒否の順・署名・待ち受け(機能設計 §14.3.4・§14.3.5、詳細設計 §15.2・§15.3.2)。"""

from __future__ import annotations

import base64
import io
import json
import logging
import socket
import threading
import time
from typing import Any

import pytest

from conftest import KEY, FakeSam, Harness, face_blob, make_residency, segment_header
from sv_inference import frames, server
from sv_inference.protocol import Detection

MARK = "zz-marker-4f1e"


def _lock(h: Harness) -> None:
    for _ in range(6):
        assert h.health(signature="0" * 64)[0].status == 401
    assert h.health()[0].status == 429


def _unsigned_empty(res: Any) -> bool:
    return "x-sv-signature" not in res.headers and res.body == b""


def test_ut_1608_reject_order(harness_factory: Any) -> None:
    """UT-1608 拒否の条件は表の順に確かめ、上の条件の応答を返す。"""
    h = harness_factory()
    wrong = f"localhost:{h.port}"
    before = h.auth.counts()[1]
    cases = [
        (dict(length=False, host=wrong), 413),  # a
        (dict(host=wrong, extra={"Origin": "http://x"}), 421),  # b
    ]
    for kwargs, status in cases:
        res, _ = h.health(**kwargs)
        assert res.status == status and _unsigned_empty(res)
    assert h.auth.counts()[1] == before
    locked = harness_factory()
    _lock(locked)
    for kwargs, status in [(dict(extra={"Origin": "app://site-vantage"}), 403),  # c
                           (dict(signature="0" * 64), 429)]:  # d
        res, _ = locked.health(**kwargs)
        assert res.status == status and _unsigned_empty(res)
        assert locked.auth.counts()[1] == 0
    e = harness_factory()
    res, _ = e.health(time=str(e.clock.now + 40_000), signature="0" * 64)  # e
    assert res.status == 401 and _unsigned_empty(res)
    assert e.auth.counts()[1] == 1


def _raw(h: Harness, lines: list[str]) -> socket.socket:
    sock = socket.create_connection(("127.0.0.1", h.port), timeout=0.5)
    sock.sendall(("\r\n".join(lines) + "\r\n\r\n").encode("ascii"))
    return sock


def _head(h: Harness, method: str = "POST", path: str = "/v1/segment") -> list[str]:
    return [f"{method} {path} HTTP/1.1", f"Host: {h.host}", f"X-SV-Time: {h.clock.now}",
            "X-SV-Nonce: " + "1" * 32, "X-SV-Signature: " + "0" * 64,
            "Content-Type: application/x-sv-frames"]


def test_ut_1609_body_limit_without_reading(harness: Harness) -> None:
    """UT-1609 本文の上限の拒否は本文を読まずに 413 で接続を閉じる。"""
    sock = _raw(harness, [*_head(harness), "Content-Length: 67108864"])  # a
    with pytest.raises(socket.timeout):
        sock.recv(100)
    sock.close()
    for extra in (["Content-Length: 67108865"], [], ["Transfer-Encoding: chunked"]):  # b・c・d
        sock = _raw(harness, [*_head(harness), *extra])
        data = b""
        while True:
            chunk = sock.recv(4096)
            if not chunk:
                break
            data += chunk
        sock.close()
        assert data.startswith(b"HTTP/1.1 413 ")
        assert data.endswith(b"\r\n\r\n")  # 本文なしで閉じる
    assert harness.server.rejects["bodyLimit"] == 3


def test_ut_1610_host_must_match_literally(harness: Harness) -> None:
    """UT-1610 Host は 127.0.0.1:<ポート> と文字どおり一致しなければ 421。"""
    p = harness.port
    assert harness.health()[0].status == 200
    for host in (f"localhost:{p}", "127.0.0.1", f"127.0.0.1:{p + 1}", f"[::1]:{p}", f" 127.0.0.1:{p}",
                 f"127.0.0.01:{p}", None):
        res, _ = harness.health(host=host)
        assert res.status == 421, host
        assert _unsigned_empty(res)


def test_ut_1611_origin_rejected(harness: Harness, monkeypatch: pytest.MonkeyPatch) -> None:
    """UT-1611 Origin のヘッダがあれば値を問わず 403。"""
    calls: list[str] = []
    real = harness.app.dispatch
    monkeypatch.setattr(harness.app, "dispatch", lambda *a: calls.append(a[1]) or real(*a))
    for origin in ("", "null", "app://site-vantage", f"http://127.0.0.1:{harness.port}"):
        res, _ = harness.health(extra={"Origin": origin})
        assert res.status == 403 and _unsigned_empty(res)
    assert calls == []


def test_ut_1612_signed_failures(harness_factory: Any) -> None:
    """UT-1612 認証の通った失敗は署名して返し、本文は種別だけ。"""
    gate = threading.Event()
    entered = threading.Event()

    def script(face: int, prompt: Any) -> list[Detection]:
        if prompt == "slow":
            entered.set()
            gate.wait(5)
        if prompt == "boom":
            raise RuntimeError(MARK + " stack")
        return []

    log: list[str] = []
    h = harness_factory(make_residency(log, sam=FakeSam(log, script)))
    res, nonce = h.send("GET", "/v1/health?x=1")
    replies = [(res, nonce, 400, {"error": "badRequest"})]  # a
    res, nonce = h.send("POST", "/v1/translate", json.dumps({"text": MARK, "x": 1}).encode())
    replies.append((res, nonce, 400, {"error": "badRequest"}))  # b
    res, nonce = h.send("POST", "/v1/translate", ("{" + MARK).encode())
    replies.append((res, nonce, 400, {"error": "badRequest"}))  # c
    blobs = [face_blob(f) for f in range(6)]
    first: dict[str, Any] = {}
    worker = threading.Thread(target=lambda: first.update(r=h.segment(segment_header(text="slow"), blobs)))
    worker.start()
    assert entered.wait(5)
    res, nonce = h.segment(segment_header(request_id=2), blobs)
    replies.append((res, nonce, 409, {"error": "busy"}))  # d
    gate.set()
    worker.join(5)
    assert first["r"][0].status == 200
    loading = harness_factory(make_residency([]), loaded=False)
    res, nonce = loading.segment(segment_header(), blobs)
    assert res.status == 503 and res.json() == {"error": "loading"} and res.signed_by(KEY, nonce)  # e
    for res, nonce, status, body in replies:
        assert res.status == status
        assert res.json() == body
        assert res.signed_by(KEY, nonce)
        assert MARK.encode() not in res.body
    res, nonce = h.segment(segment_header(request_id=3, text="boom", faces=1), blobs[:1])  # f
    assert res.status == 200 and res.signed_by(KEY, nonce)
    header, _ = frames.parse(res.body)
    assert header["faces"][0]["status"] == "modelFailed"
    assert MARK.encode() not in res.body and b"stack" not in res.body


def test_ut_1613_no_access_log(harness_factory: Any, capfd: pytest.CaptureFixture[str],
                               caplog: pytest.LogCaptureFixture, tmp_path: Any,
                               monkeypatch: pytest.MonkeyPatch) -> None:
    """UT-1613 推論の部品はアクセスログを出さず、拒否の記録は種別と回数だけ。"""
    monkeypatch.chdir(tmp_path)
    caplog.set_level(logging.DEBUG)
    marker_bytes = MARK.encode()

    def script(face: int, prompt: Any) -> list[Detection]:
        raise RuntimeError(MARK)

    log: list[str] = []
    h = harness_factory(make_residency(log, sam=FakeSam(log, script)))
    blobs = [face_blob(f, fill=0x7A) for f in range(6)]  # 目印の画素
    h.health(host=f"{MARK}:{h.port}")
    h.health(extra={"Origin": MARK})
    h.send("POST", f"/v1/{MARK}", MARK.encode())
    h.send("POST", "/v1/translate", json.dumps({"text": MARK}).encode(), signature="0" * 64)
    h.send("POST", "/v1/translate", json.dumps({"text": MARK, "x": 1}).encode())
    h.segment(segment_header(text=MARK), blobs)
    h.health(length=False)
    out = capfd.readouterr()
    text = out.out + out.err + caplog.text
    for form in (KEY.hex(), base64.b64encode(KEY).decode(), MARK, "GET /v1", "POST /v1", "HTTP/1.1"):
        assert form not in text
    assert KEY.decode("latin-1") not in text
    assert bytes([0x7A]) * 32 not in text.encode("utf-8", "replace")
    assert "reject kind=host count=1" in caplog.text
    assert "reject kind=origin count=1" in caplog.text
    assert "reject kind=signature count=1" in caplog.text
    assert "reject kind=bodyLimit count=1" in caplog.text
    assert list(tmp_path.iterdir()) == []


class _RecordingSocket:
    """socket.socket の setsockopt・bind だけを控える偽(待ち受けを開く関数が使う口だけ)。"""

    def __init__(self, family: int, kind: int) -> None:
        self.calls: list[tuple[Any, ...]] = [("new", family, kind)]

    def setsockopt(self, level: int, name: int, value: int) -> None:
        self.calls.append(("setsockopt", level, name, value))

    def bind(self, address: tuple[str, int]) -> None:
        self.calls.append(("bind", address))


def test_ut_1627_listen_socket_options() -> None:
    """UT-1627 推論の部品は 127.0.0.1:0 にだけ待ち受け、OS に応じたソケットの指定を付ける。"""
    win = server.open_listen_socket("win32", _RecordingSocket)  # type: ignore[arg-type]
    linux = server.open_listen_socket("linux", _RecordingSocket)  # type: ignore[arg-type]
    exclusive = getattr(socket, "SO_EXCLUSIVEADDRUSE", -5)
    assert ("bind", ("127.0.0.1", 0)) in win.calls and ("bind", ("127.0.0.1", 0)) in linux.calls  # type: ignore[attr-defined]
    assert ("setsockopt", socket.SOL_SOCKET, exclusive, 1) in win.calls  # type: ignore[attr-defined]
    assert win.calls.index(("setsockopt", socket.SOL_SOCKET, exclusive, 1)) < win.calls.index(  # type: ignore[attr-defined]
        ("bind", ("127.0.0.1", 0)))
    assert [c for c in linux.calls if c[0] == "setsockopt"] == []  # type: ignore[attr-defined]
    # 本物の待ち受けも SO_REUSEADDR を付けない
    real = server.open_listen_socket()
    try:
        assert real.getsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR) == 0
        assert real.getsockname()[0] == "127.0.0.1"
    finally:
        real.close()
    assert server.InferenceServer.allow_reuse_address is False
    assert server.InferenceServer.allow_reuse_port is False


def test_ut_w903_each_condition_alone(harness_factory: Any, monkeypatch: pytest.MonkeyPatch) -> None:
    """UT-W903 server.py の拒否の順の分岐。"""
    for method, path, body in (("GET", "/v1/health", b""), ("POST", "/v1/cancel", b'{"requestId":1}')):
        h = harness_factory()
        reached: list[str] = []
        real = h.app.dispatch
        monkeypatch.setattr(h.app, "dispatch", lambda *a, _r=real, _l=reached: _l.append(a[1]) or _r(*a))
        assert h.send(method, path, body, length=False)[0].status == 413
        assert h.send(method, path, body, extra={"Transfer-Encoding": "chunked"})[0].status == 413
        assert h.send(method, path, body, extra={"Content-Length": "0"})[0].status == 413  # 2 つある
        assert h.send(method, path, body, host="localhost")[0].status == 421
        assert h.send(method, path, body, extra={"Origin": "x"})[0].status == 403
        assert h.send(method, path, body, time=str(h.clock.now - 60_000))[0].status == 401
        assert h.send(method, path, body, nonce="NOTHEX")[0].status == 401
        assert h.send(method, path, body, signature=None)[0].status == 401
        assert reached == []
        res, nonce = h.send(method, path, body)
        assert res.status == 200 and res.signed_by(KEY, nonce) and reached == [path]
        for _ in range(3):
            h.send(method, path, body, signature="1" * 64)
        assert h.send(method, path, body)[0].status == 429  # 6 回目の失敗で拒否の期間
        assert reached == [path]


def test_server_dispatch_and_lifecycle(harness_factory: Any) -> None:
    """hello・health・cancel・shutdown の応答の形と、準備の行・標準入力の見張り(詳細設計 §15.2.1・§15.3.2)。"""
    h = harness_factory()
    res, nonce = h.send("POST", "/v1/hello", b'{"challenge":"0f0e0d0c0b0a09080706050403020100"}')
    assert res.json() == {"apiVersion": 1, "port": h.port, "pid": 4242, "form": "wsl",
                          "challenge": "0f0e0d0c0b0a09080706050403020100", "serverTime": h.clock.now}
    assert h.send("POST", "/v1/hello", b'{"challenge":"0F"}')[0].json() == {"error": "badRequest"}
    assert h.send("POST", "/v1/hello", b'{"challenge":"00112233445566778899aabbccddeeff"}',
                  content_type="text/plain")[0].status == 400
    health = h.health()[0].json()
    assert health == {"state": "idle", "tier": 2, "precision": "fp16", "form": "wsl",
                      "models": [{"id": "sam3.1", "revision": "sam-rev", "place": "gpu"},
                                 {"id": "qwen3-vl-4b", "revision": "qwen-rev", "place": "none"}],
                      "gpuMemoryUsedMiB": 123}
    assert h.send("GET", "/v1/health", b"x")[0].status == 400
    assert h.send("POST", "/v1/cancel", b'{"requestId":7}')[0].json() == {"found": False}
    assert h.send("POST", "/v1/cancel", b'{"requestId":0}')[0].status == 400
    assert h.send("PUT", "/v1/health")[0].status == 400
    assert h.send("POST", "/v1/segment", frames.build(segment_header(faces=1), [face_blob(0)]))[0].status == 400
    assert h.send("POST", "/v1/shutdown", b"x")[0].status == 400
    res, _ = h.send("POST", "/v1/shutdown")
    assert res.status == 200 and res.json() == {}
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        try:
            socket.create_connection(("127.0.0.1", h.port), timeout=0.2).close()
        except OSError:
            break
        time.sleep(0.05)
    assert server.ready_line(52011, 77) == b'{"sv":"ready","api":1,"port":52011,"pid":77}\n'
    seen = threading.Event()
    server.watch_stdin(io.BytesIO(b"abc"), seen.set).join(2)
    assert seen.is_set()
    assert server.detect_form("win32") == "native" and server.detect_form("linux") == "wsl"


def test_server_failed_load_and_errors(harness_factory: Any) -> None:
    """読み込みの失敗の種別と、処理の例外は種別だけの 503(詳細設計 §15.2.2)。"""
    from sv_inference.residency import GpuMemoryError

    log: list[str] = []
    oom = harness_factory(make_residency(log, sam=FakeSam(log, fail={"load": GpuMemoryError()})))
    assert oom.health()[0].json()["state"] == "failed"
    res, _ = oom.send("POST", "/v1/translate", b'{"text":"chair"}')
    assert res.status == 503 and res.json() == {"error": "gpuMemory"}
    broken = harness_factory(make_residency(log, sam=FakeSam(log, fail={"load": RuntimeError(MARK)})))
    res, _ = broken.segment(segment_header(), [face_blob(f) for f in range(6)])
    assert res.status == 503 and res.json() == {"error": "modelFailed"}

    h = harness_factory()

    def explode(*_: Any) -> Any:
        raise RuntimeError(MARK)

    h.app.dispatch = explode  # type: ignore[method-assign]
    res, nonce = h.health()
    assert res.status == 503 and res.json() == {"error": "modelFailed"} and res.signed_by(KEY, nonce)
    # 本文が Content-Length より短いまま閉じた要求は署名の失敗に数える
    sock = socket.create_connection(("127.0.0.1", h.port), timeout=2)
    sock.sendall((f"GET /v1/health HTTP/1.1\r\nHost: {h.host}\r\nX-SV-Time: {h.clock.now}\r\n"
                  f"X-SV-Nonce: {'2' * 32}\r\nX-SV-Signature: {'0' * 64}\r\nContent-Length: 5\r\n\r\nab").encode())
    sock.shutdown(socket.SHUT_WR)
    assert sock.recv(100).startswith(b"HTTP/1.1 401 ")
    sock.close()
    # 要求の行が読めないときも本文を付けない
    sock = socket.create_connection(("127.0.0.1", h.port), timeout=2)
    sock.sendall(b"GET /" + b"a" * 70_000 + b" HTTP/1.1\r\n\r\n")
    data = sock.recv(1000)
    sock.close()
    # 区切りの後に空白の無い Host も送ったままの値で比べる
    sock = socket.create_connection(("127.0.0.1", h.port), timeout=2)
    sock.sendall((f"GET /v1/health HTTP/1.1\r\nHost:{h.host}\r\nContent-Length: 0\r\n\r\n").encode())
    assert sock.recv(100).startswith(b"HTTP/1.1 401 ")  # Host は通り、署名が無い
    sock.close()
    assert data.startswith(b"HTTP/1.1 414 ") and data.endswith(b"\r\n\r\n")


def _serve_process(tmp_path: Any) -> tuple[Any, int]:
    """`serve` を子プロセスで起こす(tests/fakes/run.py の CPU のみの形。鍵は全 0)。core は書かせない。"""
    import resource
    import subprocess
    import sys
    from pathlib import Path

    run = Path(__file__).resolve().parent / "fakes" / "run.py"
    proc = subprocess.Popen(
        [sys.executable, str(run), "--variant", "cpu", "--root", str(tmp_path / "root"), "serve"],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, cwd=tmp_path,
        preexec_fn=lambda: resource.setrlimit(resource.RLIMIT_CORE, (0, 0)))
    assert proc.stdin is not None and proc.stdout is not None
    proc.stdin.write(b"00" * 32 + b"\n")
    proc.stdin.flush()
    ready = json.loads(proc.stdout.readline())
    return proc, int(ready["port"])


def _signed_post(port: int, path: str) -> int:
    import hashlib
    import hmac
    import http.client
    import os

    host, now, nonce = f"127.0.0.1:{port}", str(time.time_ns() // 1_000_000), os.urandom(16).hex()
    canonical = "\n".join(("SV1-REQ", "POST", path, host, now, nonce, hashlib.sha256(b"").hexdigest())).encode()
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    conn.request("POST", path, body=b"", headers={
        "Host": host, "X-SV-Time": now, "X-SV-Nonce": nonce,
        "X-SV-Signature": hmac.new(bytes(32), canonical, hashlib.sha256).hexdigest()})
    status = conn.getresponse().status
    conn.close()
    return status


@pytest.mark.parametrize("ending", ["stdin", "shutdown"])
def test_ut_2196_serve_exits_cleanly(tmp_path: Any, ending: str) -> None:
    """UT-2196 `serve` は標準入力の終わりでも、標準入力を開いたままの /v1/shutdown でも 0 で終わり、終わりの処理で落ちない。"""
    proc, port = _serve_process(tmp_path)
    try:
        if ending == "stdin":
            proc.stdin.close()
        else:
            assert _signed_post(port, "/v1/shutdown") == 200
        code = proc.wait(timeout=20)
        err = proc.stderr.read().decode("utf-8", "replace")
    finally:
        if proc.poll() is None:
            proc.kill()
            proc.wait()
        for stream in (proc.stdin, proc.stdout, proc.stderr):
            if stream is not None and not stream.closed:
                stream.close()
    assert code == 0, err
    assert "Fatal Python error" not in err
    assert not list(tmp_path.glob("core*"))
