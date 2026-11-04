"""E2E の推論の部品の起動の包み(詳細設計 §17.8)。偽のモデルを差し込んで `sv_inference` の `main` を呼ぶ。

`e2e/fake-inference/install.ts` が `SITE_VANTAGE_TEST_INFERENCE_COMMAND` をこのファイルと `inference/.venv` の
Python に向ける。面張り(mesh-child)と膜の削除・切り落とし・色付けは本物を使う。

- 下位のコマンドの前の引数 `--variant`(`gpu`・`cpu`。既定 `gpu`)で配布物の形を選ぶ。`cpu` ではモデルを持たない。
- 版の環境の置き場(manifest.json・work/)は `--root`(無ければ一時のフォルダ)に作る。
- `--log` を渡すと標準エラーをそのファイルへ追記する(main は推論の部品の標準エラーを読み捨てるので、E2E が落ちたときの手がかりにする)。
- 導入の記録の形は直接(native)なので、hello で名乗る形を native にする。
- 推論の部品の子の環境は main が許した変数だけなので、これらは環境変数ではなく引数で受ける。
- `gpu` の形の偽: SAM・Qwen3-VL は `fakes/models.py`、深度推定は `fakes/depth.py`(色で決める)。
配布物は tests/ を含まないので、本番ではこの差し込みを使えない。
"""

from __future__ import annotations

import json
import os
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))  # tests/ を import の先にする(fakes パッケージ)


def _split(argv: list[str]) -> tuple[str, Path | None, Path | None, list[str]]:
    """先頭の `--variant`・`--root`・`--log` を取り、残り(下位のコマンドと引数)を返す。"""
    variant, root, log, rest = "gpu", None, None, list(argv)
    while len(rest) >= 2 and rest[0] in ("--variant", "--root", "--log"):
        if rest[0] == "--variant":
            variant = "cpu" if rest[1] == "cpu" else "gpu"
        elif rest[0] == "--root":
            root = Path(rest[1])
        else:
            log = Path(rest[1])
        rest = rest[2:]
    return variant, root, log, rest


def _root(variant: str, given: Path | None) -> Path:
    root = given or Path(tempfile.mkdtemp(prefix="sv-fake-inference-"))
    root.mkdir(parents=True, exist_ok=True)
    manifest = {"variant": variant, "models": [], "tiers": [] if variant == "cpu" else [
        {"tier": 2, "residency": "swap", "qwen": "qwen3-vl-4b"}], "llama": None}
    (root / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    return root


class _NoLlama:
    def close(self) -> None:
        return


def main(argv: list[str]) -> int:
    import sv_inference.__main__ as entry
    from fakes.depth import FakeDepth
    from fakes.models import ColorQwen, ColorSam
    from sv_inference.residency import Residency

    variant, given, log, rest = _split(argv)
    if log is not None:
        fd = os.open(log, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o644)
        os.dup2(fd, 2)
        os.close(fd)
    root = _root(variant, given)
    entry.version_root = lambda: root  # type: ignore[assignment]
    # E2E の導入の記録は直接の形(native)なので、Linux でも hello の形を native と名乗る(本物は Windows 以外を wsl とする)。
    entry.detect_form = lambda: "native"  # type: ignore[assignment]

    def fake_residency(_root: Path, tier: int):  # type: ignore[no-untyped-def]
        return Residency(tier, "swap", ColorSam(), ColorQwen(), FakeDepth([])), _NoLlama()

    entry.build_residency = fake_residency  # type: ignore[assignment]
    return entry.main(rest)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
