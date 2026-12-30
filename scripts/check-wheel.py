# Copyright (c) 2026 wahidyankf
"""The wheel-check gate: the built wheel is typed, has no runtime dependency, and imports from an installed copy.

The logic lives in scripts/lib/wheel_check.py. Run it through uv, so that the locked environment builds the wheel:

    uv run --locked python scripts/check-wheel.py

Exit: 0 when every check passes; non-zero otherwise, with the finding on standard error.
"""

import sys
from pathlib import Path

from lib.wheel_check import main

if __name__ == "__main__":
    sys.exit(main(Path(__file__).resolve().parents[1]))
