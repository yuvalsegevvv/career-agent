import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Dev: `npm run dev:server` (API on :3001) + `npm run dev:client` (UI on :5173, /api proxied).
// Prod: `npm run build` → dist/client, served by the API server.
export default defineConfig({
  root: 'client',
  plugins: [react()],
  build: { outDir: '../dist/client', emptyOutDir: true },
  server: { port: 5173, proxy: { '/api': 'http://localhost:3001' } },
});
