# Single-file web version

`ROPredictor.html` in the repository root is the whole app in one file. Double-click it to open it in
a browser. It needs no install, server or internet connection.

It is the same page as the Next.js app (`src/app/page.tsx`) with a 3D view of the selected test.
`platform.tsx` replaces the calls to the Python server, and `lookup.ts` is a copy of the matching in `main.py`.

**The spreadsheet's values are inside the file** (all columns except `NOTES`), so anyone you send it to gets the data.

The "Load Excel" button reads another `.xlsx` with the same column names (`xlsx.ts`). It stays in that browser only,
and does not change the file. To change the built-in data for everyone, replace `data.xlsx` and rebuild.

Run these in `ui/`, after `npm install` there and `pip install -r requirements.txt` in the root:

- `npm run build:web` rebuilds `ROPredictor.html`. Do this after changing `data.xlsx`, `main.py`, `src/` or `web/`.
- `npm run test:web` compares `lookup.ts` with `main.py` on random questions (Node 22.18 or later).
