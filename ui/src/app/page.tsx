"use client";

import { useEffect, useMemo, useState } from "react";
import styles from "./page.module.css";

import {
  API_BASE, DataPicker, getSchema, getUniqueValues, LIVE, placeholderFor, predict, Visual,
  type PredictResponse, type SchemaResponse, type UniqueValuesResponse,
} from "./platform";

export default function Page() {
  const [dataVersion, setDataVersion] = useState(0);
  const [schema, setSchema] = useState<SchemaResponse | null>(null);
  const [uniqueVals, setUniqueVals] = useState<UniqueValuesResponse>({});
  const [loadingSchema, setLoadingSchema] = useState(false);
  const [schemaError, setSchemaError] = useState<string | null>(null);

  const [topK, setTopK] = useState(5);
  const [categorical, setCategorical] = useState<Record<string, string>>({});
  const [numeric, setNumeric] = useState<Record<string, string>>({});

  const [predictLoading, setPredictLoading] = useState(false);
  const [predictError, setPredictError] = useState<string | null>(null);
  const [results, setResults] = useState<PredictResponse | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const matches = results?.matches ?? [];
  const shown = matches.find((m) => m.matched_row === picked) ?? matches[0] ?? null;

  useEffect(() => {
    let cancelled = false;

    async function loadEverything() {
      setLoadingSchema(true);
      setSchemaError(null);

      try {
        const data = await getSchema();
        if (cancelled) return;

        setSchema(data);

        // init inputs from schema
        const initCat: Record<string, string> = {};
        data.configured.categorical_inputs.forEach((k) => (initCat[k] = ""));
        setCategorical(initCat);

        const initNum: Record<string, string> = {};
        data.configured.numeric_inputs.forEach((k) => (initNum[k] = ""));
        setNumeric(initNum);

        // fetch dropdown options
        const uvData = await getUniqueValues();
        if (!cancelled) setUniqueVals(uvData);
      } catch (e: any) {
        if (!cancelled) setSchemaError(e?.message ?? "Failed to load schema");
      } finally {
        if (!cancelled) setLoadingSchema(false);
      }
    }

    loadEverything();
    return () => {
      cancelled = true;
    };
  }, [dataVersion]);

  const canSubmit = useMemo(() => {
    if (!schema) return false;
    const hasCat = Object.values(categorical).some((v) => v.trim() !== "");
    const hasNum = Object.values(numeric).some((v) => v.trim() !== "");
    return hasCat || hasNum;
  }, [schema, categorical, numeric]);

  async function onSubmit() {
    if (!schema) return;

    setPredictLoading(true);
    setPredictError(null);
    setResults(null);

    const catPayload: Record<string, any> = {};
    for (const key of schema.configured.categorical_inputs) {
      const v = (categorical[key] ?? "").trim();
      if (v) catPayload[key] = v;
    }

    const numPayload: Record<string, number> = {};
    for (const key of schema.configured.numeric_inputs) {
      const raw = (numeric[key] ?? "").trim();
      if (!raw) continue;
      const val = Number(raw);
      if (!Number.isFinite(val)) {
        setPredictError(`Numeric input "${key}" must be a valid number.`);
        setPredictLoading(false);
        return;
      }
      numPayload[key] = val;
    }

    try {
      setResults(await predict({ categorical: catPayload, numeric: numPayload, top_k: topK }));
    } catch (e: any) {
      setPredictError(e?.message ?? "Predict request failed");
    } finally {
      setPredictLoading(false);
    }
  }

  // Single-file version: search again whenever an input changes.
  useEffect(() => {
    if (!LIVE) return;
    if (canSubmit) {
      onSubmit();
    } else {
      setPredictError(null);
      setResults(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canSubmit, categorical, numeric, topK]);

  function resetForm() {
    if (!schema) return;

    const initCat: Record<string, string> = {};
    schema.configured.categorical_inputs.forEach((k) => (initCat[k] = ""));
    setCategorical(initCat);

    const initNum: Record<string, string> = {};
    schema.configured.numeric_inputs.forEach((k) => (initNum[k] = ""));
    setNumeric(initNum);

    setTopK(5);
    setPredictError(null);
    setResults(null);
  }

  return (
    <main className={styles.page}>
      <div className={styles.container}>
        <header className={styles.header}>
          <h1 className={styles.title}>ROPredictor</h1>
          <p className={styles.subtitle}>
            Excel-backed deterministic lookup. Choose categorical inputs from Excel dropdowns and
            enter numeric values to fetch closest matches with cell references.
          </p>
          <div className={styles.apiLine}>
            {LIVE ? "Data: " : "API: "}
            <span className={`${styles.mono}`}>{LIVE ? schema?.excel_path : API_BASE}</span>
            {DataPicker && <DataPicker onChange={() => setDataVersion((v) => v + 1)} />}
          </div>
        </header>

        <section className={styles.grid}>
          {/* Inputs */}
          <div className={styles.card}>
            <div className={styles.cardHeader}>
              <h2 className={styles.cardTitle}>Inputs</h2>
              <button className={`${styles.btn} ${styles.btnGhost}`} onClick={resetForm}>
                Reset
              </button>
            </div>

            <div className={styles.cardBody}>
              {loadingSchema && <div className={styles.hint}>Loading…</div>}

              {schemaError && <div className={styles.errorBox}>{schemaError}</div>}

              {schema && (
                <>
                  {/* Categorical dropdowns */}
                  <div className={styles.row}>
                    <div className={styles.sectionLabel}>Categorical (from Excel)</div>
                    <div className={styles.fieldGrid}>
                      {schema.configured.categorical_inputs.map((key) => {
                        const options = uniqueVals[key] ?? [];
                        return (
                          <div key={key} className={styles.field}>
                            <label className={styles.label}>{key}</label>
                            <select
                              value={categorical[key] ?? ""}
                              onChange={(e) =>
                                setCategorical((p) => ({ ...p, [key]: e.target.value }))
                              }
                              className={styles.select}
                            >
                              <option value="">(Any)</option>
                              {options.map((v) => (
                                <option key={v} value={v}>
                                  {v}
                                </option>
                              ))}
                            </select>
                            {options.length === 0 && (
                              <div className={styles.hint}>
                                No dropdown values loaded. Ensure backend <span className={styles.mono}>/unique_values</span> works.
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Numeric inputs */}
                  <div className={styles.row} style={{ marginTop: 14 }}>
                    <div className={styles.sectionLabel}>Numeric</div>
                    <div className={styles.fieldGrid}>
                      {schema.configured.numeric_inputs.map((key) => (
                        <div key={key} className={styles.field}>
                          <label className={styles.label}>{key}</label>
                          <input
                            value={numeric[key] ?? ""}
                            onChange={(e) => setNumeric((p) => ({ ...p, [key]: e.target.value }))}
                            inputMode="decimal"
                            placeholder={placeholderFor(key)}
                            className={styles.input}
                          />
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Top K */}
                  <div className={styles.sliderRow}>
                    <div className={styles.sliderTop}>
                      <div className={styles.sectionLabel}>Results to return</div>
                      <div className={styles.hint}>
                        <span className={styles.mono}>{topK}</span>
                      </div>
                    </div>
                    <input
                      type="range"
                      min={1}
                      max={20}
                      value={topK}
                      onChange={(e) => setTopK(Number(e.target.value))}
                      className={styles.slider}
                    />
                    <div className={styles.hint}>
                      Ordered deterministically by distance, then Excel row.
                    </div>
                  </div>

                  {/* Submit */}
                  <div className={styles.actions}>
                    {!LIVE && (
                      <button
                        onClick={onSubmit}
                        disabled={!canSubmit || predictLoading}
                        className={`${styles.btn} ${styles.btnPrimary} ${
                          !canSubmit || predictLoading ? styles.btnDisabled : ""
                        }`}
                      >
                        {predictLoading ? "Searching…" : "Find matches"}
                      </button>
                    )}
                    {LIVE && results && (
                      <div className={styles.hint} role="status">
                        Showing {matches.length} of {results.total} matching tests. Updates as you
                        change inputs.
                      </div>
                    )}

                    {predictError && <div className={styles.errorBox}>{predictError}</div>}
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Results */}
          <div className={styles.column}>
          {Visual && (
            <Visual
              matches={matches}
              shown={shown}
              onShow={setPicked}
              onExample={(cat, num) => {
                setCategorical((p) => ({ ...Object.fromEntries(Object.keys(p).map((k) => [k, ""])), ...cat }));
                setNumeric((p) => ({ ...Object.fromEntries(Object.keys(p).map((k) => [k, ""])), ...num }));
              }}
            />
          )}
          <div className={styles.card}>
            <div className={styles.cardHeader}>
              <h2 className={styles.cardTitle}>Results</h2>
              {!LIVE && (
                <a
                  className={styles.link}
                  href={`${API_BASE}/docs`}
                  target="_blank"
                  rel="noreferrer"
                >
                  API Docs
                </a>
              )}
            </div>

            <div className={styles.cardBody}>
              {!results && (
                <div className={styles.resultsEmpty}>
                  {LIVE ? "Choose or type any input" : "Submit inputs"} to see the closest matching rows and their outputs.
                </div>
              )}

              {results && (
                <div style={{ display: "grid", gap: 12 }}>
                  {results.matches.map((m) => (
                    <div key={`${m.matched_row}-${m.distance}`} className={styles.matchCard}>
                      <div className={styles.matchTop}>
                        <div className={styles.pillRow}>
                          <div className={styles.pill}>
                            Excel Row: <span className={styles.mono}>{m.matched_row}</span>
                          </div>
                          <div className={styles.pill}>
                            Distance:{" "}
                            <span className={styles.mono}>
                              {Number.isFinite(m.distance) ? m.distance.toFixed(6) : String(m.distance)}
                            </span>
                          </div>
                        </div>
                        {Visual && (
                          <button
                            className={`${styles.btn} ${styles.btnGhost}`}
                            aria-pressed={m === shown}
                            onClick={() => setPicked(m.matched_row)}
                          >
                            {m === shown ? "Shown in 3D" : "Show in 3D"}
                          </button>
                        )}
                      </div>

                      <div className={styles.tableWrap}>
                        <table className={styles.table}>
                          <thead className={styles.thead}>
                            <tr>
                              <th>Output</th>
                              <th>Value</th>
                              <th>Cell</th>
                            </tr>
                          </thead>
                          <tbody className={styles.tbody}>
                            {Object.keys(m.outputs).map((k) => (
                              <tr key={k}>
                                <td>{k}</td>
                                <td className={styles.valueMono}>{String(m.outputs[k])}</td>
                                <td className={styles.cellMono}>{m.output_cells[k]}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      <div className={styles.details}>
                        <details>
                          <summary className={styles.summary}>
                            Show matched inputs for this row
                          </summary>
                          <div style={{ marginTop: 10 }} className={styles.tableWrap}>
                            <table className={styles.table}>
                              <thead className={styles.thead}>
                                <tr>
                                  <th>Input</th>
                                  <th>Value</th>
                                </tr>
                              </thead>
                              <tbody className={styles.tbody}>
                                {Object.keys(m.matched_inputs).map((k) => (
                                  <tr key={k}>
                                    <td>{k}</td>
                                    <td className={styles.valueMono}>
                                      {String(m.matched_inputs[k])}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </details>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className={styles.footer}>
                Dropdown values are derived from your Excel categorical columns.
              </div>
            </div>
          </div>
          </div>
        </section>
      </div>
    </main>
  );
}
