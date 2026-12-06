import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const buildSha = (process.env.VITE_BUILD_SHA || '').trim().slice(0, 7) || 'dev';

export default defineConfig({
  base: './',
  plugins: [react()],
  define: {
    __APP_BUILD_SHA__: JSON.stringify(buildSha),
  },
  server: {
    host: true,
    port: 5173,
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
});
