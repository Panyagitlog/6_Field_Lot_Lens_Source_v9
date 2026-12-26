import path from "node:path";
import { defineConfig } from "electron-vite";
import base from "./vite.config.js";
const entry = (kind) => ({
  build: {
    outDir: "out/" + kind,
    rollupOptions: {
      input: { index: path.resolve("electron", kind + ".ts") },
      output: { format: "cjs", entryFileNames: "index.cjs" },
    },
  },
});
export default defineConfig((env) => ({
  main: entry("main"),
  preload: entry("preload"),
  renderer: {
    ...base(env),
    build: { ...base(env).build, minify: "esbuild" },
    root: process.cwd(),
    publicDir: path.resolve("public"),
  },
}));
