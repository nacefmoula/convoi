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
import { BG_PAGE, BLUE, BLUE_HOVER, BLUE_SOFT, GOLD, GREEN, INK, INK_2, INK_3, LINE, RED } from './tokens';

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
          colorPrimary: BLUE, colorPrimaryHover: BLUE_HOVER, colorLink: BLUE, colorLinkHover: BLUE_HOVER, colorInfo: BLUE,
          colorError: RED, colorWarning: GOLD, colorSuccess: GREEN, colorTextBase: INK, colorText: INK, colorTextSecondary: INK_2,
          colorTextPlaceholder: INK_3, colorBorder: '#D1D5DB', colorBorderSecondary: LINE, colorBgLayout: BG_PAGE, controlItemBgActive: BLUE_SOFT,
          fontFamily: "'Inter Variable', Inter, system-ui, sans-serif", fontSize: 14, fontWeightStrong: 600,
          borderRadius: 8, borderRadiusLG: 12, controlHeight: 36, motionDurationMid: '0.15s', motionDurationSlow: '0.2s',
        },
        components: {
          Card: { borderRadiusLG: 8, headerFontSize: 16 },
          Table: { headerBg: '#FAFAFB', headerColor: INK_2, headerSplitColor: 'transparent', rowHoverBg: '#F7F9FD', cellPaddingBlockMD: 6, cellPaddingInlineMD: 12, borderColor: LINE },
          Typography: { fontSizeHeading2: 24, fontSizeHeading3: 24, fontSizeHeading5: 16 },
          Layout: { siderBg: INK, headerBg: '#ffffff', headerPadding: '0 24px' },
          Menu: { darkItemBg: INK, darkSubMenuItemBg: INK, darkItemSelectedBg: 'rgba(255,255,255,0.08)', darkItemHoverBg: 'rgba(255,255,255,0.05)', darkItemColor: 'rgba(255,255,255,0.72)', darkGroupTitleColor: INK_3, darkItemDisabledColor: 'rgba(255,255,255,0.45)', itemHeight: 36, itemBorderRadius: 0, itemMarginInline: 0 },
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
