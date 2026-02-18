from __future__ import annotations

from typing import Any, Dict, List, Optional, Tuple

import openpyxl
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from openpyxl.utils import get_column_letter
from pydantic import BaseModel, Field


# =========================
# CONFIG (EDIT THESE)
# =========================
EXCEL_PATH = "data.xlsx"
SHEET_NAME: Optional[str] = None  # None => first sheet
HEADER_ROWS = 1  # header row count in your Excel

# Defaults
DEFAULT_TOP_K = 5
ABS_TOL_DEFAULT = 0.0
PCT_TOL_DEFAULT = 0.02  # 2%

# Inputs (filters)
CATEGORICAL_INPUTS = [
    "Shell Feed",
    "Bore Feed",
    "Configuration",
    "Membrane Mode (RO or OsARO)",
]

NUMERIC_INPUTS = [
    "Membrane ID (μm)",
    "Membrane Area (m2)",
    "Bore In Pressure (psi)",
    "Brine Pressure (psi)",
    "Shell in GPM",
    "Bore In Q (GPM)",
    "Permeate Pressure (psi)",
]

# Outputs (AUTO): everything except inputs, minus exclusions below
EXCLUDE_OUTPUT_COLUMNS = ["NOTES"]  # add more headers here if you want to hide them
OUTPUT_COLUMNS: List[str] = []  # filled automatically after Excel loads

# Per-column numeric tolerances
NUMERIC_TOLERANCES = {
    "Bore In Pressure (psi)": {"abs": 5, "pct": 0.01},
    "Brine Pressure (psi)": {"abs": 10, "pct": 0.01},
    "Shell in GPM": {"abs": 0.5, "pct": 0.02},
    "Bore In Q (GPM)": {"abs": 2.0, "pct": 0.02},
    "Permeate Pressure (psi)": {"abs": 5, "pct": 0.02},
}


# =========================
# FastAPI app + CORS
# =========================
app = FastAPI(title="ROPredictor API", version="1.0.0")

# Dev CORS: allow Next.js dev server(s)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:3000",
        "http://127.0.0.1:3000",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# =========================
# Helpers
# =========================
def norm_str(x: Any) -> str:
    return "" if x is None else str(x).strip()


def try_float(x: Any) -> Optional[float]:
    if x is None:
        return None
    if isinstance(x, (int, float)):
        return float(x)
    s = str(x).strip()
    if s == "":
        return None
    try:
        return float(s)
    except Exception:
        return None


def to_na(x: Any) -> Any:
    # backend returns "NA" for missing cells
    if x is None:
        return "NA"
    if isinstance(x, str) and x.strip() == "":
        return "NA"
    return x


def cell_ref(row_1based: int, col_1based: int) -> str:
    return f"{get_column_letter(col_1based)}{row_1based}"


def numeric_tols_for(col: str) -> Tuple[float, float]:
    spec = NUMERIC_TOLERANCES.get(col, {})
    abs_tol = float(spec.get("abs", ABS_TOL_DEFAULT))
    pct_tol = float(spec.get("pct", PCT_TOL_DEFAULT))
    return abs_tol, pct_tol


def numeric_match_ok(query_val: float, row_val: float, col: str) -> Tuple[bool, float, float]:
    abs_tol, pct_tol = numeric_tols_for(col)
    diff = abs(row_val - query_val)
    threshold = max(abs_tol, pct_tol * abs(query_val))
    return (diff <= threshold), diff, threshold


# =========================
# Load Excel once
# =========================
WB = None
WS = None
HEADERS: List[str] = []
COL_INDEX: Dict[str, int] = {}  # header -> 1-based column idx
DATA_ROWS: List[int] = []  # excel 1-based row numbers that contain data

# Cached dropdown values for categorical inputs
UNIQUE_VALUES: Dict[str, List[str]] = {}


def load_excel() -> None:
    global WB, WS, HEADERS, COL_INDEX, DATA_ROWS, UNIQUE_VALUES, OUTPUT_COLUMNS

    WB = openpyxl.load_workbook(EXCEL_PATH, data_only=True)
    WS = WB[SHEET_NAME] if SHEET_NAME else WB.worksheets[0]

    header_row = 1
    max_col = WS.max_column
    HEADERS = [norm_str(WS.cell(row=header_row, column=c).value) for c in range(1, max_col + 1)]
    COL_INDEX = {h: i + 1 for i, h in enumerate(HEADERS) if h}

    # Determine data rows
    DATA_ROWS = []
    for r in range(HEADER_ROWS + 1, WS.max_row + 1):
        is_empty = True
        for c in range(1, max_col + 1):
            v = WS.cell(row=r, column=c).value
            if v is not None and str(v).strip() != "":
                is_empty = False
                break
        if not is_empty:
            DATA_ROWS.append(r)

    # AUTO output columns: everything except inputs and excluded columns
    inputs_set = set(CATEGORICAL_INPUTS + NUMERIC_INPUTS)
    exclude_set = set(EXCLUDE_OUTPUT_COLUMNS)

    OUTPUT_COLUMNS = [
        h
        for h in HEADERS
        if h
        and h in COL_INDEX
        and h not in inputs_set
        and h not in exclude_set
    ]

    # Build unique categorical values cache (for dropdowns)
    UNIQUE_VALUES = {}
    for col in CATEGORICAL_INPUTS:
        if col not in COL_INDEX:
            continue
        vals = set()
        col_idx = COL_INDEX[col]
        for r in DATA_ROWS:
            v = WS.cell(row=r, column=col_idx).value
            s = norm_str(v)
            if s != "":
                vals.add(s)
        UNIQUE_VALUES[col] = sorted(vals)


# =========================
# API Models
# =========================
class PredictRequest(BaseModel):
    categorical: Dict[str, Any] = Field(default_factory=dict)
    numeric: Dict[str, float] = Field(default_factory=dict)
    top_k: int = Field(default=DEFAULT_TOP_K, ge=1, le=50)


class MatchResult(BaseModel):
    matched_row: int
    distance: float
    outputs: Dict[str, Any]
    output_cells: Dict[str, str]
    matched_inputs: Dict[str, Any]


class PredictResponse(BaseModel):
    matches: List[MatchResult]


# =========================
# Validation + Matching
# =========================
def ensure_config_ok() -> None:
    if not CATEGORICAL_INPUTS and not NUMERIC_INPUTS:
        raise HTTPException(
            status_code=500,
            detail="Server config missing: set CATEGORICAL_INPUTS and/or NUMERIC_INPUTS in main.py",
        )

    # Validate input headers exist
    missing_inputs = [col for col in (CATEGORICAL_INPUTS + NUMERIC_INPUTS) if col not in COL_INDEX]
    if missing_inputs:
        raise HTTPException(
            status_code=500,
            detail={
                "error": "Some configured INPUT columns are not found in Excel headers.",
                "missing_columns": missing_inputs,
                "hint": "Call GET /schema and copy header names exactly into config lists.",
            },
        )

    # Validate outputs were detected
    if not OUTPUT_COLUMNS:
        raise HTTPException(
            status_code=500,
            detail={
                "error": "No OUTPUT columns detected after excluding inputs.",
                "hint": "Check EXCLUDE_OUTPUT_COLUMNS and confirm Excel headers are present.",
            },
        )


def get_cell_value(row_1based: int, col_name: str) -> Any:
    col = COL_INDEX[col_name]
    return WS.cell(row=row_1based, column=col).value


def row_matches_categoricals(row_1based: int, cat_inputs: Dict[str, Any]) -> bool:
    # strict equality (case-insensitive string compare)
    for col in CATEGORICAL_INPUTS:
        if col not in cat_inputs:
            continue
        qv = cat_inputs[col]
        rv = get_cell_value(row_1based, col)
        if norm_str(rv).lower() != norm_str(qv).lower():
            return False
    return True


def row_numeric_distance_if_ok(row_1based: int, num_inputs: Dict[str, float]) -> Optional[float]:
    """
    Returns deterministic distance if all numeric constraints pass tolerance; otherwise None.
    Distance = sum(diff / threshold) over provided numeric constraints.
    """
    dist = 0.0
    for col in NUMERIC_INPUTS:
        if col not in num_inputs:
            continue
        qv = try_float(num_inputs[col])
        rv = try_float(get_cell_value(row_1based, col))
        if qv is None or rv is None:
            return None
        ok, diff, threshold = numeric_match_ok(qv, rv, col)
        if not ok:
            return None
        denom = threshold if threshold > 0 else (abs(qv) if abs(qv) > 0 else 1.0)
        dist += (diff / denom)
    return dist


def build_match(row_1based: int, distance: float) -> MatchResult:
    outputs: Dict[str, Any] = {}
    output_cells: Dict[str, str] = {}
    matched_inputs: Dict[str, Any] = {}

    # include matched row's input values (useful for UI)
    for col in (CATEGORICAL_INPUTS + NUMERIC_INPUTS):
        if col in COL_INDEX:
            matched_inputs[col] = to_na(get_cell_value(row_1based, col))

    # include ALL outputs (auto)
    for col in OUTPUT_COLUMNS:
        col_idx = COL_INDEX[col]
        val = get_cell_value(row_1based, col)
        outputs[col] = to_na(val)
        output_cells[col] = cell_ref(row_1based, col_idx)

    return MatchResult(
        matched_row=row_1based,
        distance=distance,
        outputs=outputs,
        output_cells=output_cells,
        matched_inputs=matched_inputs,
    )


def find_matches(req: PredictRequest) -> List[MatchResult]:
    ensure_config_ok()

    cat_inputs = req.categorical or {}
    num_inputs = req.numeric or {}

    # Optional: reject unknown keys so UI mistakes are caught immediately
    for k in cat_inputs.keys():
        if k not in CATEGORICAL_INPUTS:
            raise HTTPException(status_code=400, detail=f'Unknown categorical key: "{k}"')
    for k in num_inputs.keys():
        if k not in NUMERIC_INPUTS:
            raise HTTPException(status_code=400, detail=f'Unknown numeric key: "{k}"')

    scored: List[Tuple[float, int]] = []
    for r in DATA_ROWS:
        if not row_matches_categoricals(r, cat_inputs):
            continue
        d = row_numeric_distance_if_ok(r, num_inputs)
        if d is None:
            continue
        scored.append((d, r))

    if not scored:
        raise HTTPException(
            status_code=404,
            detail={
                "error": "No rows matched within tolerances.",
                "hint": "Loosen tolerances or provide fewer constraints.",
            },
        )

    scored.sort(key=lambda t: (t[0], t[1]))  # deterministic
    top = scored[: req.top_k]
    return [build_match(row, dist) for (dist, row) in top]


# =========================
# Routes
# =========================
@app.on_event("startup")
def startup() -> None:
    load_excel()


@app.get("/health")
def health() -> Dict[str, Any]:
    return {
        "ok": True,
        "rows_loaded": len(DATA_ROWS),
        "cols": len(HEADERS),
        "sheet": WS.title if WS else None,
        "outputs_detected": len(OUTPUT_COLUMNS),
        "excluded_outputs": EXCLUDE_OUTPUT_COLUMNS,
    }


@app.get("/schema")
def schema() -> Dict[str, Any]:
    return {
        "excel_path": EXCEL_PATH,
        "sheet": WS.title if WS else None,
        "header_rows": HEADER_ROWS,
        "headers": [h for h in HEADERS if h],
        "configured": {
            "categorical_inputs": CATEGORICAL_INPUTS,
            "numeric_inputs": NUMERIC_INPUTS,
            "output_columns": OUTPUT_COLUMNS,  # NOW: auto list of ALL outputs
            "excluded_outputs": EXCLUDE_OUTPUT_COLUMNS,
            "tolerances": {
                "default": {"abs": ABS_TOL_DEFAULT, "pct": PCT_TOL_DEFAULT},
                "overrides": NUMERIC_TOLERANCES,
            },
        },
    }


@app.get("/unique_values")
def unique_values() -> Dict[str, List[str]]:
    """
    Values for dropdowns. Built from the Excel at startup.
    """
    ensure_config_ok()
    return UNIQUE_VALUES


@app.post("/predict", response_model=PredictResponse)
def predict(req: PredictRequest) -> PredictResponse:
    matches = find_matches(req)
    return PredictResponse(matches=matches)
