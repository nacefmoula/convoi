import '@fontsource-variable/inter';
import 'leaflet/dist/leaflet.css';
import './index.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import dayjs from 'dayjs';
import 'dayjs/locale/fr';
import { BrowserRouter } from 'react-router';
import { ApiError } from './api';
import App from './App';
import { watchFocus } from './focus';
import { ThemeProvider } from './theme';

dayjs.locale('fr');
watchFocus();

const client = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5_000,
      // Inutile de réessayer une demande refusée par l'API
      retry: (count, error) => count < 2 && !(error instanceof ApiError && error.status >= 400 && error.status < 500),
    },
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <QueryClientProvider client={client}>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </QueryClientProvider>
    </ThemeProvider>
  </StrictMode>,
);
