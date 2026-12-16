import '@fontsource-variable/inter';
import 'leaflet/dist/leaflet.css';
import './index.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App as AntApp, ConfigProvider } from 'antd';
import frFR from 'antd/locale/fr_FR';
import dayjs from 'dayjs';
import 'dayjs/locale/fr';
import { BrowserRouter } from 'react-router';
import { ApiError } from './api';
import App from './App';
import { BLACK, BLUE, GOLD, GREEN, RED } from './labels';

dayjs.locale('fr');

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
    <ConfigProvider
      locale={frFR}
      theme={{
        token: {
          colorPrimary: BLUE, colorLink: BLUE, colorInfo: BLUE, colorError: RED, colorWarning: GOLD, colorSuccess: GREEN,
          colorTextBase: BLACK, fontFamily: "'Inter Variable', Inter, system-ui, sans-serif", borderRadius: 6,
        },
        components: {
          Table: { headerBg: '#fafafa', headerColor: '#555555', rowHoverBg: '#eef2fb', cellPaddingBlockMD: 14 },
          Layout: { siderBg: BLACK, headerBg: '#ffffff', headerPadding: '0 24px' },
          Menu: { darkItemBg: BLACK, darkSubMenuItemBg: BLACK, darkItemSelectedBg: `${BLUE}8c`, darkGroupTitleColor: 'rgba(255,255,255,0.5)', darkItemDisabledColor: 'rgba(255,255,255,0.45)', itemHeight: 38, itemBorderRadius: 0, itemMarginInline: 0 },
        },
      }}
    >
      <AntApp>
        <QueryClientProvider client={client}>
          <BrowserRouter>
            <App />
          </BrowserRouter>
        </QueryClientProvider>
      </AntApp>
    </ConfigProvider>
  </StrictMode>,
);
