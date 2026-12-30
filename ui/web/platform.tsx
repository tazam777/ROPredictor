/* Stands in for src/app/platform.tsx in the single-file version: same names, no server. */
import { useState } from "react";
import css from "../src/app/page.module.css";
import type { DataPickerProps, PredictPayload, PredictResponse, SchemaResponse, UniqueValuesResponse } from "../src/app/platform";
import raw from "./data.json";
import { findMatches, toNumber, type Data } from "./lookup";
import { readData } from "./xlsx";

export { default as Visual } from "./Membrane3D";
export const API_BASE = "";
export const LIVE: boolean = true;

const builtIn = raw as unknown as Data;
const KEY = "ropredictor.data.v1";
export let data: Data = saved() ?? builtIn;

// A loaded spreadsheet is remembered in this browser. Storage can be blocked or full; the page works without it.
function saved(): Data | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null");
    // Inputs and tolerances always come from this file, not from storage.
    return v?.rows?.length && v.schema?.configured?.output_columns
      ? { ...v, schema: { ...v.schema, configured: { ...builtIn.schema.configured, output_columns: v.schema.configured.output_columns } } }
      : null;
  } catch {
    return null;
  }
}
function switchTo(next: Data) {
  data = next;
  try {
    localStorage.removeItem(KEY);
    if (next !== builtIn) localStorage.setItem(KEY, JSON.stringify(next));
  } catch { /* not remembered */ }
}

export function DataPicker({ onChange }: DataPickerProps) {
  const [error, setError] = useState("");
  const load = async (file: File | undefined) => {
    if (!file) return;
    setError("");
    try {
      switchTo(await readData(await file.arrayBuffer(), file.name, builtIn));
      onChange();
    } catch (e) {
      setError(e instanceof Error ? e.message : "That file could not be read.");
    }
  };
  return (
    <>
      <span className={css.pickerRow}>
        <span>{data.rows.length} tests</span>
        <label className={css.picker}>
          Load Excel
          <input type="file" accept=".xlsx,.xlsm" onChange={e => { void load(e.target.files?.[0]); e.target.value = ""; }} />
        </label>
        {data !== builtIn && (
          <button className={css.picker} onClick={() => { setError(""); switchTo(builtIn); onChange(); }}>Use built-in data</button>
        )}
      </span>
      {error && <div className={css.errorBox} role="alert">{error}</div>}
    </>
  );
}

export const placeholderFor = (key: string) => {
  const i = data.columns.lastIndexOf(key);
  const values = data.rows.map(r => toNumber(r[1][i])).filter(v => v !== null);
  const show = (n: number) => String(Number(n.toFixed(2)));
  return values.length ? `${show(Math.min(...values))} to ${show(Math.max(...values))} in the data` : "";
};

export async function getSchema() { return data.schema as unknown as SchemaResponse; }
export async function getUniqueValues() { return data.unique as UniqueValuesResponse; }
export async function predict(q: PredictPayload): Promise<PredictResponse> {
  const found = findMatches(data, q);
  if (!found.total) throw new Error("No tests in the data match these inputs closely enough. Clear or change one of them.");
  return found;
}
