import { readFileSync } from "node:fs";
import { findMatches } from "../lookup.ts";

const data = JSON.parse(readFileSync(new URL("../data.json", import.meta.url), "utf8"));
const asked = JSON.parse(readFileSync(0, "utf8"));
process.stdout.write(JSON.stringify(asked.map(q => findMatches(data, q).matches)));
