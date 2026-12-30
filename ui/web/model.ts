/* Reads one matched test into the streams the 3D view draws. Only recorded values; nothing is estimated. */
import type { MatchResult } from "../src/app/platform";

export type StreamId = "shell" | "bore" | "brine" | "permeate";
export type Stream = { flow: number | null; tds: number | null; psi: number | null };
export type Unit = {
  row: number;
  streams: Record<StreamId, Stream>;
  crossing: number | null;
  shellKw: number | null;
  boreKw: number | null;
  stats: [string, string][];
  warning: string | null;
};

export const STREAM_NAMES: Record<StreamId, string> = {
  shell: "Shell in", bore: "Bore in", brine: "Brine out", permeate: "Permeate out",
};

export const fmt = (n: number | null, digits = 3) =>
  n === null ? "not recorded" : n.toLocaleString("en-US", { maximumSignificantDigits: digits });
const withUnit = (n: number | null, unit: string) => (n === null ? "not recorded" : `${fmt(n)} ${unit}`);

export function readUnit(m: MatchResult): Unit {
  const get = (k: string): number | null => {
    const v = k in m.outputs ? m.outputs[k] : m.matched_inputs[k];
    return typeof v === "number" ? v : null;
  };
  const mode = String(m.matched_inputs["Membrane Mode (RO or OsARO)"] ?? "");
  const total = get("Total Flow In (GPM)"), permeate = get("Permeate Q (GPM)"), brine = get("Brine Q (GPM)");
  const gap = total !== null && permeate !== null && brine !== null ? total - permeate - brine : null;
  return {
    row: m.matched_row,
    streams: {
      // The sheet has no shell inlet pressure; brine pressure is measured at the shell outlet.
      shell: { flow: get("Shell In Q (GPM), Q Calculation"), tds: get("Shell In TDS (ppt NaCl)"), psi: null },
      bore: { flow: get("Bore In Q (GPM), TDS Calculation"), tds: get("Bore In TDS (ppt)"), psi: get("Bore In Pressure (psi)") },
      brine: { flow: brine, tds: get("Brine TDS (ppt)"), psi: get("Brine Pressure (psi)") },
      permeate: { flow: permeate, tds: get("Permeate TDS (ppt NaCl)"), psi: get("Permeate Pressure (psi)") },
    },
    crossing: get("Bore Side Flow Gain (GPM), TDS Calculation"),
    shellKw: get("VFD Power Measurement, Shell (kW)"),
    boreKw: get("VFD Power Measurement, Bore (kW)"),
    stats: [
      [`${mode} recovery`, withUnit(get(`${mode} Recovery (%)`), "%")],
      ["Flux, bore side", withUnit(get("Flux (LMH), Bore Side Calculation"), "LMH")],
      ["Shell pump power", withUnit(get("VFD Power Measurement, Shell (kW)"), "kW")],
      ["Energy per m³ gained", withUnit(get("Total Electrical Energy Consumption (kWh/m3 Bore Gain)"), "kWh")],
    ],
    warning: gap !== null && total !== null && Math.abs(gap) > 0.1 * Math.abs(total)
      ? `Check row ${m.matched_row} in the spreadsheet: ${fmt(total)} GPM goes in, but permeate and brine add up to ${fmt(permeate! + brine!)} GPM.`
      : null,
  };
}
