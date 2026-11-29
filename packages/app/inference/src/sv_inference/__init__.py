"""SiteVantage の推論の部品(詳細設計 §15.1.3)。"""

import os

from . import torch_env

# torch を読む前に立てる(下位のコマンドと子プロセスのどの入口も、まずこのパッケージを読む)。
torch_env.prepare(os.environ)
