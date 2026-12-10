import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// The build goes straight into the skill's static folder as one classic script (app.js) and one stylesheet
// (app.css) with fixed names: the GUI server serves only those paths, and users never build anything.
// index.html, theme.js and favicon.png there are plain files kept as they are, so the folder is never emptied.
const out = fileURLToPath(new URL('../assets/dougle_gui/static', import.meta.url));

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [react()],
  publicDir: false,
  // Korean text stays as UTF-8 in the bundle instead of \u escapes (half the size, readable in a diff).
  esbuild: { charset: 'utf8' },
  build: {
    outDir: out,
    emptyOutDir: false,
    target: 'es2020',
    cssTarget: 'chrome120',
    cssCodeSplit: false,
    cssMinify: false,
    modulePreload: false,
    reportCompressedSize: false,
    rollupOptions: {
      input: fileURLToPath(new URL('./src/main.tsx', import.meta.url)),
      output: {
        format: 'iife',
        inlineDynamicImports: true,
        entryFileNames: 'app.js',
        assetFileNames: asset => (asset.names?.[0] ?? asset.name ?? '').endsWith('.css') ? 'app.css' : '[name][extname]',
      },
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    include: ['src/**/*.test.{ts,tsx}'],
    // Tests read the stylesheet's text (app.css?raw) to check the phone layout's rules.
    css: { include: [/app\.css/] },
  },
});
