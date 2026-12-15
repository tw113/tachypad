import { defineConfig } from 'vite';
import { browserDemoPlugin } from './scripts/browser-demo-plugin.mjs';

const browserDemo = process.env.VITE_BROWSER_DEMO === '1';

// Tauri expects a fixed dev port and serves the built files from dist/.
export default defineConfig({
  clearScreen: false,
  plugins: browserDemo
    ? [{ ...browserDemoPlugin(), enforce: 'pre' as const }]
    : [],
  // Browser demo shims @tauri-apps/* modules; keep them out of pre-bundling.
  optimizeDeps: browserDemo
    ? { exclude: ['@tauri-apps/api', '@tauri-apps/plugin-dialog'] }
    : undefined,
  server: { port: 1420, strictPort: true },
  build: { target: 'es2022', outDir: 'dist', emptyOutDir: true },
});
