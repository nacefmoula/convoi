import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Le navigateur appelle /api sur le même port que le site : Vite relaie vers l'API.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: { '/api': process.env.API_URL ?? 'http://127.0.0.1:3001' },
  },
  build: { chunkSizeWarningLimit: 2500 },
});
