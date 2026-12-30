# Copyright (c) 2026 wahidyankf
"""Retire the bundled npm from the selected mise-managed CI Node image.

The logic lives in scripts/lib/retire_ci_node_npm.py. The workflow runs this entry as python3 -I, which keeps the
script's own directory off the import path, so the entry adds that directory before it imports the module.
"""

import importlib
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
retire = importlib.import_module("lib.retire_ci_node_npm")

if __name__ == "__main__":
    sys.exit(retire.run(sys.argv, out=sys.stdout, err=sys.stderr))
