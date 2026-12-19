// Affichage et saisie : le back-office parle en euros et en %, l'API en centimes et en millionièmes.
import { euros } from '../format';

const number = (digits: number) => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: digits });
const n2 = number(2);
const n4 = number(4);

/** 12 345 centimes -> « 123,45 € » (arrondi au centime à l'affichage). */
export const eur = (cents: number | null | undefined) => (cents === null || cents === undefined ? '-' : euros(cents / 100));
/** Coût au km ou prix au litre en Mc -> « 0,5605 €/km ». */
export const mcPer = (mc: number | null | undefined, unit: string, digits = 4) =>
  mc === null || mc === undefined ? '-' : `${number(digits).format(mc / 100_000)} €/${unit}`;
export const perKm = (mc: number | null | undefined) => mcPer(mc, 'km');
export const perLitre = (mc: number | null | undefined) => mcPer(mc, 'L', 4);
/** 130 000 -> « 13 % » ; 85 500 -> « 8,55 % ». */
export const pct = (ppm: number) => `${n4.format(ppm / 10_000)} %`;
export const pct2 = (value: number | null) => (value === null ? '-' : `${n2.format(value)} %`);
export const km = (value: number) => `${new Intl.NumberFormat('fr-FR').format(value)} km`;

/** Conversions pour les champs : valeur d'écran (euros, %, €/km...) <-> valeur de l'API. */
export const toCents = (euros: number) => Math.round(euros * 100);
export const toPpm = (percent: number) => Math.round(percent * 10_000);
export const toMc = (euros: number) => Math.round(euros * 100_000);
export const toDeciL = (litres: number) => Math.round(litres * 10);

/** « 38,69 » -> « départements 38 et 69 ». */
export const zoneLabel = (zone: string | null) => (zone === 'FR' ? 'moyenne nationale' : zone ? `départements ${zone.split(',').join(', ')}` : '-');
export const dayFr = (iso: string | null | undefined) => (iso ? iso.slice(8, 10) + '/' + iso.slice(5, 7) : '-');
