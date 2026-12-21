import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The Analyst Dashboard runs on port 5174. In development, /api is proxied to
// the FastAPI backend so the session cookie stays on one origin.
export default defineConfig({
  // Served under /analytics/ so both apps can share one deployment link.
  base: '/analytics/',
  plugins: [react()],
  server: {
    port: 5174,
    proxy: {
      '/api': { target: 'http://localhost:8000', changeOrigin: true },
    },
  },
});
