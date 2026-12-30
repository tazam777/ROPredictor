/* Reads the first sheet of an .xlsx file in the browser, the way load_excel() in main.py does. */
import { toNumber, type Cell, type Data } from "./lookup";

async function unzip(buf: ArrayBuffer): Promise<(name: string) => Promise<Document | null>> {
  const v = new DataView(buf);
  let end = buf.byteLength - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("not a zip");
  const files = new Map<string, { method: number; size: number; at: number }>();
  let p = v.getUint32(end + 16, true);
  for (let n = v.getUint16(end + 10, true); n > 0; n--) {
    const nameLength = v.getUint16(p + 28, true);
    const name = new TextDecoder().decode(new Uint8Array(buf, p + 46, nameLength));
    files.set(name, { method: v.getUint16(p + 10, true), size: v.getUint32(p + 20, true), at: v.getUint32(p + 42, true) });
    p += 46 + nameLength + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  return async name => {
    const f = files.get(name);
    if (!f) return null;
    const start = f.at + 30 + v.getUint16(f.at + 26, true) + v.getUint16(f.at + 28, true);
    const packed = new Blob([new Uint8Array(buf, start, f.size)]);
    const xml = f.method === 0 ? await packed.text()
      : await new Response(packed.stream().pipeThrough(new DecompressionStream("deflate-raw"))).text();
    return new DOMParser().parseFromString(xml, "application/xml");
  };
}

const all = (e: Document | Element, tag: string) => [...e.getElementsByTagNameNS("*", tag)];
/** The text of a string item, without phonetic hints. */
const words = (e: Element) =>
  all(e, "t").filter(t => t.parentElement?.localName !== "rPh").map(t => t.textContent ?? "").join("");

export async function readFirstSheet(buf: ArrayBuffer): Promise<Map<number, Cell[]>> {
  const open = await unzip(buf);
  const book = await open("xl/workbook.xml"), rels = await open("xl/_rels/workbook.xml.rels");
  if (!book || !rels) throw new Error("not a workbook");
  const id = [...all(book, "sheet")[0].attributes].find(a => a.localName === "id" && a.prefix)?.value;
  const target = all(rels, "Relationship").find(r => r.getAttribute("Id") === id)?.getAttribute("Target") ?? "";
  const sheet = await open(target.startsWith("/") ? target.slice(1) : `xl/${target}`);
  if (!sheet) throw new Error("no sheet");
  const strings = await open("xl/sharedStrings.xml");
  const shared = strings ? all(strings, "si").map(words) : [];

  const rows = new Map<number, Cell[]>();
  let r = 0;
  for (const row of all(sheet, "row")) {
    r = Number(row.getAttribute("r")) || r + 1;
    const cells: Cell[] = [];
    let c = -1;
    for (const cell of all(row, "c")) {
      const letters = cell.getAttribute("r")?.replace(/\d+/g, "");
      c = letters ? [...letters].reduce((n, l) => n * 26 + l.charCodeAt(0) - 64, 0) - 1 : c + 1;
      const type = cell.getAttribute("t") ?? "n", value = all(cell, "v")[0]?.textContent ?? null;
      cells[c] = type === "inlineStr" ? words(cell)
        : value === null ? null
        : type === "s" ? shared[Number(value)]
        : type === "b" ? value === "1"
        : type === "n" ? toNumber(value)
        : value;
    }
    rows.set(r, Array.from(cells, x => x ?? null));
  }
  return rows;
}

/** Turns a spreadsheet into lookup data, keeping the inputs and tolerances of `base`. */
export async function readData(buf: ArrayBuffer, name: string, base: Data): Promise<Data> {
  let sheet: Map<number, Cell[]>;
  try {
    sheet = await readFirstSheet(buf);
  } catch {
    throw new Error(`${name} could not be read. Save it as an Excel workbook (.xlsx) and try again.`);
  }
  const { configured } = base.schema, inputs = [...configured.categorical_inputs, ...configured.numeric_inputs];
  const columns = (sheet.get(1) ?? []).map(h => String(h ?? "").trim());
  const missing = inputs.filter(c => !columns.includes(c));
  if (missing.length) throw new Error(`${name} has no column called ${missing.map(m => `"${m}"`).join(", ")} in row 1 of its first sheet.`);
  const hidden = (i: number) => base.excluded.includes(columns[i]);
  const rows: Data["rows"] = [...sheet]
    .filter(([r, cells]) => r > 1 && cells.some(v => String(v ?? "").trim() !== ""))
    .map(([r, cells]) => [r, columns.map((_, i) => (hidden(i) ? null : cells[i] ?? null))]);
  if (!rows.length) throw new Error(`${name} has no rows under its headers.`);
  const outputs = columns.filter((h, i) => h && !inputs.includes(h) && !hidden(i));
  if (!outputs.length) throw new Error(`${name} has no result columns.`);
  return {
    ...base,
    schema: { ...base.schema, excel_path: name, headers: columns.filter(Boolean), configured: { ...configured, output_columns: outputs } },
    columns,
    rows,
    unique: Object.fromEntries(configured.categorical_inputs.map(c => {
      const i = columns.lastIndexOf(c);
      return [c, [...new Set(rows.map(r => String(r[1][i] ?? "").trim()).filter(Boolean))].sort()];
    })),
  };
}
