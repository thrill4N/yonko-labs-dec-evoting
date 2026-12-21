import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The Analyst Dashboard runs on port 5174. In development, /api is proxied to
// the FastAPI backend so the session cookie stays on one origin.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5174,
    proxy: {
      '/api': { target: 'http://localhost:8000', changeOrigin: true },
    },
  },
});
