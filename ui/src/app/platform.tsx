/* Where the page gets its data. The single-file version swaps this for web/platform.tsx. */
import type { ComponentType } from "react";

export type SchemaResponse = {
  excel_path: string;
  sheet: string | null;
  header_rows: number;
  headers: string[];
  configured: {
    categorical_inputs: string[];
    numeric_inputs: string[];
    output_columns: string[];
    tolerances: {
      default: { abs: number; pct: number };
      overrides: Record<string, { abs?: number; pct?: number }>;
    };
  };
};

export type MatchResult = {
  matched_row: number;
  distance: number;
  outputs: Record<string, any>;
  output_cells: Record<string, string>;
  matched_inputs: Record<string, any>;
};

export type PredictResponse = {
  matches: MatchResult[];
  /** How many rows matched before the "Results to return" limit. Single-file version only. */
  total?: number;
};

export type PredictPayload = {
  categorical: Record<string, string>;
  numeric: Record<string, number>;
  top_k: number;
};

export type UniqueValuesResponse = Record<string, string[]>;

export type VisualProps = {
  matches: MatchResult[];
  shown: MatchResult | null;
  onShow: (row: number) => void;
  onExample: (categorical: Record<string, string>, numeric: Record<string, string>) => void;
};

export type DataPickerProps = { onChange: () => void };

export const API_BASE =
  process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:8000";

/** Search on every change instead of on a button press. */
export const LIVE: boolean = false;
export const Visual: ComponentType<VisualProps> | null = null as ComponentType<VisualProps> | null;
export const DataPicker: ComponentType<DataPickerProps> | null = null as ComponentType<DataPickerProps> | null;
export const placeholderFor = (_key: string) => "e.g. 200";

export async function getSchema(): Promise<SchemaResponse> {
  const res = await fetch(`${API_BASE}/schema`, { cache: "no-store" });
  if (!res.ok) throw new Error(`Schema fetch failed: ${res.status}`);
  return res.json();
}

export async function getUniqueValues(): Promise<UniqueValuesResponse> {
  const res = await fetch(`${API_BASE}/unique_values`, { cache: "no-store" });
  return res.ok ? res.json() : {};
}

export async function predict(payload: PredictPayload): Promise<PredictResponse> {
  const res = await fetch(`${API_BASE}/predict`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(
      typeof data?.detail === "string" ? data.detail : JSON.stringify(data?.detail ?? data),
    );
  }
  return data;
}
