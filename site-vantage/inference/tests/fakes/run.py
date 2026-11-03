"""E2E の推論の部品の起動の包み(詳細設計 §17.8)。偽のモデルを差し込んで `sv_inference` の `main` を呼ぶ。

`e2e/fake-inference/install.ts` が `SITE_VANTAGE_TEST_INFERENCE_COMMAND` をこのファイルと `inference/.venv` の
Python に向ける。面張り(mesh-child)と膜の削除・切り落とし・色付けは本物を使う。

- 環境変数 `SV_FAKE_VARIANT`(`gpu`・`cpu`。既定 `gpu`)で配布物の形を選ぶ。`cpu` ではモデルを持たない。
- 版の環境の置き場(manifest.json・work/)は `SV_FAKE_ROOT`(無ければ一時のフォルダ)に作る。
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


def _root() -> Path:
    root = Path(os.environ.get("SV_FAKE_ROOT") or tempfile.mkdtemp(prefix="sv-fake-inference-"))
    root.mkdir(parents=True, exist_ok=True)
    variant = "cpu" if os.environ.get("SV_FAKE_VARIANT") == "cpu" else "gpu"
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

    root = _root()
    entry.version_root = lambda: root  # type: ignore[assignment]

    def fake_residency(_root: Path, tier: int):  # type: ignore[no-untyped-def]
        return Residency(tier, "swap", ColorSam(), ColorQwen(), FakeDepth([])), _NoLlama()

    entry.build_residency = fake_residency  # type: ignore[assignment]
    return entry.main(argv)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
