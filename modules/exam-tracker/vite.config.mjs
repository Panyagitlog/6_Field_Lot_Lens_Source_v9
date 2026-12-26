// Exam Tracker screens, built into out/exam-tracker with the Lot Lens toolchain (npm run build:exam-tracker).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
const here = path.dirname(fileURLToPath(import.meta.url));
export default {
  root: here,
  base: './',
  publicDir: false,
  plugins: [react()],
  build: { outDir: path.resolve(here, '../../out/exam-tracker'), emptyOutDir: true },
};
