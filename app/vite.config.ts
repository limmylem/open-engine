import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  // Relative asset paths: the build runs from any folder or host (including artifacts).
  base: './',
  plugins: [react()],
  worker: { format: 'iife' },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
});
