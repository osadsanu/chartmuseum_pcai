import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// `npm run dev` serves the UI on :5173 and forwards /api to the Python server.
export default defineConfig({
  base: './',
  plugins: [react()],
  server: {
    proxy: {
      '/api': { target: process.env.CMWEB_API ?? 'http://127.0.0.1:8080' },
    },
  },
  build: { outDir: 'dist', chunkSizeWarningLimit: 1200 },
});
