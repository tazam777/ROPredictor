/* Builds ROPredictor.html in the repository root: npm run build:web */
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import autoprefixer from "autoprefixer";
import tailwindcss from "tailwindcss";
import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

const at = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  root: at("."),
  plugins: [
    react(),
    viteSingleFile(),
    { name: "file-name", enforce: "post", generateBundle(_, bundle) {
      const page = bundle["index.html"];
      if (page) page.fileName = "ROPredictor.html";
    } },
  ],
  resolve: { alias: [{ find: "./platform", replacement: at("./platform.tsx") }] },
  // The page uses Tailwind only for its base styles.
  css: { postcss: { plugins: [tailwindcss({ content: [{ raw: "" }] }), autoprefixer()] } },
  build: { outDir: at("../.."), emptyOutDir: false, chunkSizeWarningLimit: 3000 },
});
