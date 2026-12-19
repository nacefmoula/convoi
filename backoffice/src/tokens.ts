/**
 * Couleurs du back-office, en clair et en sombre : la seule source. `theme.tsx` les donne à Ant Design et les pose en variables CSS
 * (`blueSoft` devient `--blue-soft`) ; `index.css` et les constantes ci-dessous lisent ces variables, donc suivent le thème.
 * Bleu = action principale ; rouge = urgence seulement (SOS, échu, perte) ; or = à surveiller ; vert = statut positif.
 */
export const PALETTE = {
  light: {
    blue: '#123CA3', blueHover: '#0E3087', blueText: '#123CA3', blueSoft: '#E7ECF8', blueFaint: '#F1F4FB',
    red: '#E51B24', redText: '#B8121A', redSoft: '#FDECEC',
    gold: '#C99724', goldText: '#7A5710', goldSoft: '#F8EED6', goldInk: '#1D1D1F',
    green: '#1F8A4C', greenText: '#17683A', greenSoft: '#E6F4EB',
    ink: '#1D1D1F', ink2: '#62626A', ink3: '#6C6C73',
    line: '#EBEBEF', border: '#D6D6DB', fill: '#F0F0F3', hover: '#F8F8FA',
    bgPage: '#F5F5F7', card: '#FFFFFF', elevated: '#FFFFFF',
    glass: 'rgba(255, 255, 255, 0.72)', glassSolid: '#FBFBFD', glow: 'rgba(18, 60, 163, 0.07)',
    shadow: '0 1px 2px rgba(0, 0, 0, 0.03), 0 2px 10px rgba(0, 0, 0, 0.035)', shadowRaised: '0 8px 30px rgba(0, 0, 0, 0.12)',
    chartFuel: '#2B6CD9', chartDriver: '#C99724', chartVehicle: '#00A3A3', chartStructure: '#7A4FC4', chartTolls: '#D6508F',
    onFuel: '#FFFFFF', onDriver: '#111111', onVehicle: '#111111', onStructure: '#FFFFFF', onTolls: '#111111',
  },
  dark: {
    // Le bleu de marque est trop sombre sur fond noir : #4469D6 porte du blanc (4,96:1), #9DB4F5 sert au texte
    blue: '#4469D6', blueHover: '#3D60C6', blueText: '#A9BDF7', blueSoft: '#1F2C50', blueFaint: '#222838',
    red: '#E51B24', redText: '#FF9EA2', redSoft: '#431C1F',
    gold: '#C99724', goldText: '#EBC56B', goldSoft: '#3B3016', goldInk: '#F3DCA6',
    green: '#3FB970', greenText: '#84DAA6', greenSoft: '#183423',
    ink: '#F5F5F7', ink2: '#AEAEB5', ink3: '#98989F',
    line: '#2E2E32', border: '#48484D', fill: '#2C2C2E', hover: '#242427',
    bgPage: '#000000', card: '#1C1C1E', elevated: '#2C2C2E',
    glass: 'rgba(28, 28, 30, 0.72)', glassSolid: '#161618', glow: 'rgba(68, 105, 214, 0.16)',
    shadow: '0 0 0 1px rgba(255, 255, 255, 0.04)', shadowRaised: '0 8px 30px rgba(0, 0, 0, 0.6)',
    chartFuel: '#5B93F0', chartDriver: '#D9A93E', chartVehicle: '#1FB5B5', chartStructure: '#A27BE6', chartTolls: '#E879B0',
    onFuel: '#111111', onDriver: '#111111', onVehicle: '#111111', onStructure: '#111111', onTolls: '#111111',
  },
} as const;

export type Mode = keyof typeof PALETTE;
/** `blueSoft` -> `--blue-soft`, `ink2` -> `--ink-2`. */
export const cssName = (key: string) => `--${key.replace(/([A-Z]|\d)/g, (c) => `-${c.toLowerCase()}`)}`;

export const BLUE = 'var(--blue)';
export const RED = 'var(--red)';
export const RED_TEXT = 'var(--red-text)';
export const GOLD = 'var(--gold)';
export const GREEN = 'var(--green)';
export const INK = 'var(--ink)';
export const INK_2 = 'var(--ink-2)';
export const LINE = 'var(--line)';
export const CARD = 'var(--card)';

/** Famille de couleur d'un statut : fond pâle et texte foncé. Seul le SOS est plein. */
export type Tone = 'blue' | 'blueLight' | 'gold' | 'red' | 'green' | 'neutral' | 'sos';
export const TONES: Record<Tone, { background: string; color: string }> = {
  blue: { background: 'var(--blue-soft)', color: 'var(--blue-text)' },
  blueLight: { background: 'var(--blue-faint)', color: 'var(--blue-text)' },
  gold: { background: 'var(--gold-soft)', color: 'var(--gold-ink)' }, // texte noir sur l'or ; l'icône garde l'or foncé (index.css)
  red: { background: 'var(--red-soft)', color: 'var(--red-text)' },
  green: { background: 'var(--green-soft)', color: 'var(--green-text)' },
  neutral: { background: 'var(--fill)', color: 'var(--ink-2)' },
  sos: { background: '#E51B24', color: '#FFFFFF' },
};

/**
 * Couleurs des graphiques du prix de revient : cinq teintes à part du rouge et du vert (réservés aux alertes et aux statuts
 * positifs). Validées pour les daltoniens (écart CVD >= 12 entre voisines, normal >= 19) ; l'or sous 3:1 sur blanc est
 * compensé par les valeurs écrites à côté de chaque barre (jamais la couleur seule). En sombre : mêmes teintes, éclaircies.
 */
export const CHART = {
  fuel: 'var(--chart-fuel)',
  driver: 'var(--chart-driver)',
  vehicle: 'var(--chart-vehicle)',
  structure: 'var(--chart-structure)',
  tolls: 'var(--chart-tolls)',
} as const;
/** Couleur du texte écrit dans un bloc de graphique (>= 4,5:1) : `--chart-fuel` -> `--on-fuel`. */
export const inkOn = (chart: string) => chart.replace('--chart-', '--on-');
