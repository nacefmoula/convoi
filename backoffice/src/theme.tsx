import { App as AntApp, ConfigProvider, theme, type ThemeConfig } from 'antd';
import frFR from 'antd/locale/fr_FR';
import { useLayoutEffect, useSyncExternalStore, type ReactNode } from 'react';
import { cssName, PALETTE, type Mode } from './tokens';

/** Choix de l'utilisateur, gardé dans ce navigateur. « auto » suit le réglage clair / sombre de l'ordinateur. */
export type ThemeChoice = 'auto' | Mode;
const KEY = 'convoi.theme';
const EVENT = 'convoi:theme';
const system = window.matchMedia('(prefers-color-scheme: dark)');
/** « Réduire les animations » : Ant Design s'en passe tout à fait (voir aussi index.css). */
const still = window.matchMedia('(prefers-reduced-motion: reduce)');

const subscribe = (notify: () => void) => {
  window.addEventListener(EVENT, notify);
  window.addEventListener('storage', notify);
  system.addEventListener('change', notify);
  still.addEventListener('change', notify);
  return () => {
    window.removeEventListener(EVENT, notify);
    window.removeEventListener('storage', notify);
    system.removeEventListener('change', notify);
    still.removeEventListener('change', notify);
  };
};
const readChoice = (): ThemeChoice => {
  const saved = localStorage.getItem(KEY);
  return saved === 'light' || saved === 'dark' ? saved : 'auto';
};
const readMode = (): Mode => {
  const choice = readChoice();
  return choice === 'auto' ? (system.matches ? 'dark' : 'light') : choice;
};

export function useThemeChoice() {
  const choice = useSyncExternalStore(subscribe, readChoice);
  const choose = (next: ThemeChoice) => {
    localStorage.setItem(KEY, next);
    window.dispatchEvent(new Event(EVENT));
  };
  return { choice, choose };
}

/** Pose la palette en variables CSS et `data-theme` sur la page. */
function paint(mode: Mode) {
  const { style, dataset } = document.documentElement;
  for (const [key, value] of Object.entries(PALETTE[mode])) style.setProperty(cssName(key), value);
  style.colorScheme = mode; // barres de défilement et champs du navigateur
  dataset.theme = mode;
}
paint(readMode()); // avant le premier affichage : pas d'éclair blanc en sombre

const config = (mode: Mode, motion: boolean): ThemeConfig => {
  const c = PALETTE[mode];
  // En sombre, Ant Design ternit les couleurs de base : on remet les nôtres, dont le contraste est vérifié.
  const exact = { colorPrimary: c.blue, colorInfo: c.blue, colorLink: c.blueText, colorError: c.red, colorWarning: c.gold, colorSuccess: c.green };
  const base = mode === 'dark' ? theme.darkAlgorithm : theme.defaultAlgorithm;
  return {
    algorithm: [base, (_seed, map) => ({ ...map!, ...exact })],
    token: {
      colorPrimary: c.blue, colorPrimaryHover: c.blueHover, colorPrimaryActive: c.blueHover, colorPrimaryBg: c.blueSoft, colorPrimaryText: c.blueText,
      colorLink: c.blueText, colorLinkHover: c.blueText, colorLinkActive: c.blueText, colorInfo: c.blue, colorInfoBg: c.blueSoft, colorInfoBorder: 'transparent',
      colorError: c.red, colorErrorBg: c.redSoft, colorErrorBorder: 'transparent', colorWarning: c.gold, colorWarningBg: c.goldSoft, colorWarningBorder: 'transparent',
      colorSuccess: c.green, colorSuccessBg: c.greenSoft, colorSuccessBorder: 'transparent',
      colorText: c.ink, colorTextHeading: c.ink, colorTextSecondary: c.ink2, colorTextTertiary: c.ink2, colorTextDescription: c.ink2, colorTextPlaceholder: c.ink3,
      colorBorder: c.border, colorBorderSecondary: c.line, colorSplit: c.line, colorBgLayout: c.bgPage, colorBgContainer: c.card, colorBgElevated: c.elevated,
      controlItemBgActive: c.blueSoft, controlItemBgHover: c.hover,
      fontFamily: "'Inter Variable', Inter, system-ui, sans-serif", fontSize: 14, fontWeightStrong: 550,
      borderRadius: 10, borderRadiusLG: 14, borderRadiusSM: 8, controlHeight: 36, controlHeightSM: 28,
      motion, motionDurationFast: '0.15s', motionDurationMid: '0.15s', motionDurationSlow: '0.2s',
      boxShadowSecondary: c.shadowRaised,
    },
    components: {
      Button: { fontWeight: 500, primaryShadow: 'none', defaultShadow: 'none', dangerShadow: 'none', defaultHoverColor: c.ink, defaultHoverBorderColor: c.ink3, defaultActiveColor: c.ink, defaultActiveBorderColor: c.ink3 },
      Card: { headerFontSize: 16, headerBg: 'transparent', colorBorderSecondary: 'transparent' },
      Table: {
        headerBg: c.card, headerColor: c.ink2, headerSplitColor: 'transparent', rowHoverBg: c.hover, borderColor: c.line,
        headerSortActiveBg: c.card, headerSortHoverBg: c.hover, bodySortBg: 'transparent', cellPaddingBlockMD: 8, cellPaddingInlineMD: 14,
      },
      Tabs: { itemColor: c.ink2, itemHoverColor: c.ink, itemActiveColor: c.ink, itemSelectedColor: c.ink, inkBarColor: c.blueText, horizontalItemGutter: 24 },
      Segmented: { trackBg: c.fill, itemSelectedBg: mode === 'dark' ? '#48484D' : '#FFFFFF', itemColor: c.ink2, itemSelectedColor: c.ink },
      Typography: { fontSizeHeading2: 28, fontSizeHeading3: 28, fontSizeHeading5: 16 },
      Layout: { siderBg: 'transparent', headerBg: 'transparent', bodyBg: 'transparent', headerPadding: '0 24px', headerHeight: 56 },
      Menu: {
        itemBg: 'transparent', subMenuItemBg: 'transparent', itemColor: c.ink, itemHoverColor: c.ink, itemHoverBg: 'var(--side-hover)',
        itemSelectedBg: c.blueSoft, itemSelectedColor: c.blueText, itemActiveBg: c.blueSoft, itemBorderRadius: 8, activeBarBorderWidth: 0,
      },
      Descriptions: { labelColor: c.ink2, labelBg: 'transparent' },
      Drawer: { colorBgElevated: mode === 'dark' ? c.card : c.elevated },
      Modal: { titleFontSize: 18 },
      Tooltip: { colorBgSpotlight: mode === 'dark' ? '#48484D' : '#1D1D1F' },
      Select: { optionSelectedBg: c.blueSoft },
    },
  };
};
const CONFIG = { light: config('light', true), dark: config('dark', true) };
const STILL = { light: config('light', false), dark: config('dark', false) };

/** Formulaire incomplet : on va au premier champ à corriger, et il reçoit le focus. */
export const FIRST_ERROR = { block: 'center', focus: true } as const;
const FORM = { scrollToFirstError: FIRST_ERROR };

/** Thème d'Ant Design, langue et formulaires, pour toute l'application. */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const mode = useSyncExternalStore(subscribe, readMode);
  const calm = useSyncExternalStore(subscribe, () => still.matches);
  useLayoutEffect(() => paint(mode), [mode]);
  return (
    <ConfigProvider locale={frFR} theme={(calm ? STILL : CONFIG)[mode]} form={FORM}>
      <AntApp>{children}</AntApp>
    </ConfigProvider>
  );
}

/** Logo Convoi, dans la version lisible sur le fond du thème (le changement se fait en CSS). */
export const Logo = ({ alt }: { alt: string }) => (
  <span className="logo" role="img" aria-label={alt}>
    <img className="logo-light" src="/logo-convoi.png" alt="" />
    <img className="logo-dark" src="/logo-convoi-blanc.png" alt="" />
  </span>
);
