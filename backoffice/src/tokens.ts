/** Couleurs de DESIGN.md § 2. Mêmes valeurs dans `index.css` (variables) : les modifier ensemble. */
export const BLUE = '#123CA3';
export const BLUE_HOVER = '#0E3087';
export const BLUE_SOFT = '#E8EDF8';
export const RED = '#E51B24';
export const RED_SOFT = '#FDECEC';
export const GOLD = '#C99724';
export const GOLD_SOFT = '#FAF3E3';
export const GOLD_TEXT = '#8A6514';
export const INK = '#111111';
export const INK_2 = '#4B5563';
export const INK_3 = '#8A93A3';
export const LINE = '#E5E7EB';
export const BG_PAGE = '#F5F6F8';
export const GREEN = '#1F8A4C';
export const GREEN_SOFT = '#E7F5EC';
export const NEUTRAL_SOFT = '#F1F2F4';

/** Famille de couleur d'un statut : fond doux et texte foncé. Seul le SOS est plein. */
export type Tone = 'blue' | 'blueLight' | 'gold' | 'red' | 'green' | 'neutral' | 'sos';
export const TONES: Record<Tone, { background: string; color: string }> = {
  blue: { background: BLUE_SOFT, color: BLUE },
  blueLight: { background: '#F3F6FC', color: BLUE },
  gold: { background: GOLD_SOFT, color: GOLD_TEXT },
  red: { background: RED_SOFT, color: '#B8121A' }, // rouge foncé : 4,5:1 sur le fond doux
  green: { background: GREEN_SOFT, color: '#17683A' },
  neutral: { background: NEUTRAL_SOFT, color: INK_2 },
  sos: { background: RED, color: '#FFFFFF' },
};

/**
 * Couleurs des graphiques du prix de revient : cinq teintes à part du rouge et du vert (réservés aux alertes et aux statuts
 * positifs). Validées pour les daltoniens (écart CVD >= 12 entre voisines, normal >= 19) ; l'or sous 3:1 sur blanc est
 * compensé par les valeurs écrites à côté de chaque barre (jamais la couleur seule).
 */
export const CHART = {
  fuel: '#2B6CD9',
  driver: '#C99724',
  vehicle: '#00A3A3',
  structure: '#7A4FC4',
  tolls: '#D6508F',
} as const;
