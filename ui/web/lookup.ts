/* The lookup in main.py, in TypeScript. Change both together; `npm run test:web` compares them. */

export type Cell = string | number | boolean | null;
type Tol = { abs?: number; pct?: number };
export type Data = {
  schema: {
    excel_path: string;
    headers: string[];
    configured: {
      categorical_inputs: string[];
      numeric_inputs: string[];
      output_columns: string[];
      tolerances: { default: { abs: number; pct: number }; overrides: Record<string, Tol> };
    };
  };
  unique: Record<string, string[]>;
  columns: string[];
  excluded: string[];
  rows: [number, Cell[]][];
};
type Query = { categorical: Record<string, unknown>; numeric: Record<string, number>; top_k: number };

const text = (x: unknown) => (x === null || x === undefined ? "" : String(x).trim());

export function toNumber(x: unknown): number | null {
  if (typeof x === "number") return x;
  const s = text(x);
  if (s === "" || !Number.isFinite(Number(s))) return null;
  return Number(s);
}

export function columnLetter(n: number): string {
  let s = "";
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

const orNA = (x: Cell) => (text(x) === "" ? "NA" : x);

export function findMatches(data: Data, q: Query) {
  const { categorical_inputs, numeric_inputs, output_columns, tolerances } = data.schema.configured;
  // As in main.py, the last column wins if a header is repeated.
  const at = Object.fromEntries(data.columns.map((h, i) => [h, i]));

  const distance = (cells: Cell[]): number | null => {
    let sum = 0;
    for (const col of numeric_inputs) {
      if (!(col in q.numeric)) continue;
      const want = q.numeric[col], have = toNumber(cells[at[col]]);
      if (have === null) return null;
      const abs = tolerances.overrides[col]?.abs ?? tolerances.default.abs;
      const pct = tolerances.overrides[col]?.pct ?? tolerances.default.pct;
      const diff = Math.abs(have - want), threshold = Math.max(abs, pct * Math.abs(want));
      if (!(diff <= threshold)) return null;
      sum += diff / (threshold > 0 ? threshold : Math.abs(want) || 1);
    }
    return sum;
  };

  const scored: { d: number; row: number; cells: Cell[] }[] = [];
  for (const [row, cells] of data.rows) {
    const same = categorical_inputs.every(
      c => !(c in q.categorical) || text(cells[at[c]]).toLowerCase() === text(q.categorical[c]).toLowerCase(),
    );
    const d = same ? distance(cells) : null;
    if (d !== null) scored.push({ d, row, cells });
  }
  scored.sort((a, b) => a.d - b.d || a.row - b.row);

  return {
    total: scored.length,
    matches: scored.slice(0, q.top_k).map(({ d, row, cells }) => ({
      matched_row: row,
      distance: d,
      outputs: Object.fromEntries(output_columns.map(c => [c, orNA(cells[at[c]])])),
      output_cells: Object.fromEntries(output_columns.map(c => [c, `${columnLetter(at[c] + 1)}${row}`])),
      matched_inputs: Object.fromEntries([...categorical_inputs, ...numeric_inputs].map(c => [c, orNA(cells[at[c]])])),
    })),
  };
}
