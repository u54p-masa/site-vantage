"""`python -m sv_ocr --models <重みの置き場> --model <名前>@<revision> …`(詳細設計 §16.4.5)。

推論の部品の `ocr_proc.py` が版の環境の `ocr/.venv` の Python で、`ocr/src` を作業のフォルダにして起動する。
pytest のカバレッジから除く(詳細設計 §16.16)。
"""

from __future__ import annotations

import sys

from .worker import main

if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
