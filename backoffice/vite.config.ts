import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

// Le navigateur appelle /api sur le même port que le site : Vite relaie vers l'API. Son adresse : variable API_URL, sinon
// `API_URL=` dans backoffice/.env (non suivi par Git), sinon le port 3001. Elle doit être de la même version que le back-office.
export default defineConfig(({ mode }) => ({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: { '/api': loadEnv(mode, import.meta.dirname, 'API_URL').API_URL ?? 'http://127.0.0.1:3001' },
  },
  build: { chunkSizeWarningLimit: 2500 },
}));
