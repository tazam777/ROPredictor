"""Writes web/data.json from data.xlsx, using the loader and settings in main.py."""
import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
sys.dont_write_bytecode = True
os.chdir(ROOT)
import main  # noqa: E402

main.load_excel()
main.ensure_config_ok()
json.dump(
    {
        "schema": main.schema(),
        "unique": main.UNIQUE_VALUES,
        # Every column of the sheet in order, so a column's position gives its Excel letter.
        "columns": main.HEADERS,
        "excluded": main.EXCLUDE_OUTPUT_COLUMNS,
        "rows": [
            [r, [None if h in main.EXCLUDE_OUTPUT_COLUMNS else main.WS.cell(row=r, column=c + 1).value
                 for c, h in enumerate(main.HEADERS)]]
            for r in main.DATA_ROWS
        ],
    },
    open(ROOT / "ui/web/data.json", "w", encoding="utf-8"),
    ensure_ascii=False, separators=(",", ":"), allow_nan=False,
)
print(f"web/data.json: {len(main.DATA_ROWS)} rows")
