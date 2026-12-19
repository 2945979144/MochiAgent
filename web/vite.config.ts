import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  base: './',
  server: {
    proxy: {
      '/api/gateway': {
        target: 'http://127.0.0.1:8787',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/api\/gateway/, ''),
      },
    },
  },
  build: {
    outDir: '../app/src/main/assets/www',
    emptyOutDir: true,
    assetsInlineLimit: 0,
    sourcemap: false,
  },
});
