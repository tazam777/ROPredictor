"""Asks main.py and web/lookup.ts the same questions and compares every value they return."""
import json
import os
import random
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT))
sys.dont_write_bytecode = True
os.chdir(ROOT)
import main  # noqa: E402

N = int(sys.argv[1]) if len(sys.argv) > 1 else 3000
main.load_excel()
rng = random.Random(1)


def question():
    """Some inputs of a real row, sometimes nudged to the edge of the tolerance or past it."""
    row = rng.choice(main.DATA_ROWS)
    cat, num = {}, {}
    for c in main.CATEGORICAL_INPUTS:
        if rng.random() < 0.4:
            cat[c] = rng.choice([main.get_cell_value(row, c), rng.choice(main.UNIQUE_VALUES[c]).upper()])
    for c in main.NUMERIC_INPUTS:
        v = main.try_float(main.get_cell_value(row, c))
        if v is not None and rng.random() < 0.4:
            a, p = main.numeric_tols_for(c)
            num[c] = v + rng.choice([0, 0, 1, -1, rng.uniform(-1.2, 1.2)]) * max(a, p * abs(v))
    return {"categorical": cat, "numeric": num, "top_k": rng.choice([1, 5, 20])}


asked = [question() for _ in range(N)]
expected = []
for q in asked:
    try:
        expected.append([m.model_dump() for m in main.find_matches(main.PredictRequest(**q))])
    except main.HTTPException as e:
        assert e.status_code == 404
        expected.append([])

out = subprocess.run(["node", "--no-warnings", "ui/web/test/answer.mjs"], input=json.dumps(asked),
                     capture_output=True, text=True, encoding="utf-8")
if out.returncode:
    sys.exit(out.stderr)
wrong = [i for i, (a, b) in enumerate(zip(expected, json.loads(out.stdout), strict=True)) if a != b]
print(f"{N} lookups, {sum(map(bool, expected))} with matches, {len(wrong)} different")
if wrong:
    sys.exit(f"First difference: {asked[wrong[0]]}")
