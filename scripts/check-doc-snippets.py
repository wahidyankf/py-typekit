# Copyright (c) 2026 wahidyankf
"""The doc-snippets gate: every documented Python block is real under strict Pyright.

The logic lives in scripts/lib/doc_snippets.py. Usage: uv run --locked python scripts/check-doc-snippets.py
Exit:  0 when every block holds; 1 naming each block that does not; Pyright's own failure propagates as a crash.
"""

import sys
from pathlib import Path

from lib.doc_snippets import main

if __name__ == "__main__":
    sys.exit(main(Path(__file__).resolve().parents[1]))
