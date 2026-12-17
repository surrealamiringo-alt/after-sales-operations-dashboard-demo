import path from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  root: path.resolve(__dirname, 'client'),
  resolve: { alias: {
    '@': path.resolve(__dirname, 'client/src'),
    '@client': path.resolve(__dirname, 'client'),
    '@shared': path.resolve(__dirname, 'shared'),
  } },
  esbuild: { jsx: 'automatic' },
  server: { host: '127.0.0.1', port: 5173, proxy: { '/api': 'http://127.0.0.1:3000' } },
  build: { outDir: path.resolve(__dirname, 'dist/client'), emptyOutDir: true }
});
