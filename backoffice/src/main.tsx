import '@fontsource-variable/inter';
import 'leaflet/dist/leaflet.css';
import './index.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import dayjs from 'dayjs';
import 'dayjs/locale/fr';
import { createBrowserRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { ApiError } from './api';
import App, { Broken } from './App';
import { watchFocus } from './focus';
import { ThemeProvider } from './theme';

dayjs.locale('fr');
watchFocus();

const client = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5_000,
      // Hors ligne, une demande échoue tout de suite, avec son message : mise en attente, elle partirait seule plus tard, sans prévenir
      networkMode: 'always',
      // Inutile de réessayer une demande refusée par l'API
      retry: (count, error) => count < 2 && !(error instanceof ApiError && error.status >= 400 && error.status < 500),
    },
    mutations: { networkMode: 'always' },
  },
});

// Une seule route : les pages sont dans `App`. Ce type de routeur permet d'avertir avant de quitter une saisie (`draft.tsx`)
const router = createBrowserRouter([{ path: '*', element: <App />, errorElement: <Broken /> }]);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </ThemeProvider>
  </StrictMode>,
);
