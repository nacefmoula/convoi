// Coût d'un transport, formule « trinôme » du CNR :
//   CK x km totaux (en charge + à vide) + (CC + CJ) x jours mobilisés + péages + frais spécifiques.
// Trois façons de compter le retour (voir ReturnMode). Centimes entiers ; le coût au km est arrondi une seule fois.
import { MC_PER_CENT, PPM, assertCents, mulDiv } from './money';

export type ReturnMode = 'VIDE' | 'CHARGE' | 'TAUX_MOYEN';

export interface TripInput {
  mode: ReturnMode;
  /** Km en charge à l'aller. */
  outKm: number;
  /** Km du retour (VIDE et CHARGE) ; par défaut ceux de l'aller. Ignoré en TAUX_MOYEN. */
  returnKm?: number;
  /** Jours mobilisés pour l'aller (par défaut 1) et pour le retour (par défaut 0). */
  outDays?: number;
  returnDays?: number;
  /** Jours du conducteur pour tout le déplacement, s'ils diffèrent de ceux du camion. */
  driverDays?: number;
  tollsCents?: number;
  /** Péages du retour ; par défaut ceux de l'aller. */
  returnTollsCents?: number;
  /** Frais spécifiques du trajet (hors frais de déplacement déjà inclus dans le coût conducteur). */
  extraFeesCents?: number;
  /** Terme kilométrique du tracteur + de la remorque, en Mc par km. */
  ckMc: number;
  /** Termes journaliers : conducteur (CC) et véhicules (CJ), en centimes par jour. */
  ccCentsPerDay: number;
  cjCentsPerDay: number;
  /** Part de km à vide de l'entreprise, en millionièmes (TAUX_MOYEN). */
  emptyKmRatePpm?: number;
  /** Retour chargé : l'autre mission qui occupe le retour, et la clé de répartition. */
  share?: { basis: 'KM' | 'DAYS'; otherKm?: number; otherDays?: number };
  priceCents?: number | null;
  /** Marge (millionièmes du prix) sous laquelle l'alerte passe à l'orange. */
  marginAlertPpm?: number;
}

export interface CostParts {
  km: number;
  days: number;
  ckCents: number;
  ccCents: number;
  cjCents: number;
  tollsCents: number;
  feesCents: number;
  totalCents: number;
}

export interface TripResult {
  mode: ReturnMode;
  /** Coût de l'aller seul. */
  outbound: CostParts;
  /** Coût de l'aller et du retour pour tout le déplacement, avant partage. */
  fullRoundTrip: CostParts;
  /** Coût attribué à ce transport (identique au précédent sauf retour chargé ou taux moyen). */
  total: CostParts;
  /** Retour chargé : part restant à la charge de l'autre mission. */
  otherMissionCents: number | null;
  emptyKm: number;
  /** Prix de revient par km parcouru, en Mc. */
  costPerKmMc: number | null;
  /** Prix minimal par km en charge pour ne pas perdre d'argent, en Mc. */
  breakEvenPerLoadedKmMc: number | null;
  priceCents: number | null;
  marginCents: number | null;
  /** Marge en % du prix (deux décimales). */
  marginPercent: number | null;
  marginLevel: 'NEGATIVE' | 'LOW' | 'OK' | null;
  warnings: string[];
}

const kmCostCents = (km: number, ckMc: number) => mulDiv(km * ckMc, 1, MC_PER_CENT);

function parts(km: number, days: number, tolls: number, fees: number, input: TripInput): CostParts {
  const ckCents = kmCostCents(km, input.ckMc);
  const ccCents = (input.driverDays ?? days) * input.ccCentsPerDay;
  const cjCents = days * input.cjCentsPerDay;
  return { km, days, ckCents, ccCents, cjCents, tollsCents: tolls, feesCents: fees, totalCents: ckCents + ccCents + cjCents + tolls + fees };
}

/** Chaque poste (et les km, les jours) est réparti à part ; le total est la somme des postes, donc toujours cohérent. */
function scaled(p: CostParts, num: number, den: number): CostParts {
  const f = (v: number) => mulDiv(v, num, den);
  const ckCents = f(p.ckCents), ccCents = f(p.ccCents), cjCents = f(p.cjCents), tollsCents = f(p.tollsCents), feesCents = f(p.feesCents);
  return { km: f(p.km), days: f(p.days), ckCents, ccCents, cjCents, tollsCents, feesCents, totalCents: ckCents + ccCents + cjCents + tollsCents + feesCents };
}

function checkCount(value: number | undefined, name: string) {
  if (value !== undefined && (!Number.isInteger(value) || value < 0)) throw new RangeError(`${name} : entier positif attendu`);
}

function checkInput(input: TripInput) {
  for (const [name, value] of [['km aller', input.outKm], ['km retour', input.returnKm], ['jours aller', input.outDays], ['jours retour', input.returnDays], ['jours du conducteur', input.driverDays]] as const) {
    checkCount(value, name);
  }
  for (const [name, value] of [['CK', input.ckMc], ['CC', input.ccCentsPerDay], ['CJ', input.cjCentsPerDay], ['péages', input.tollsCents ?? 0], ['péages retour', input.returnTollsCents ?? 0], ['frais', input.extraFeesCents ?? 0]] as const) {
    assertCents(value, name);
  }
  if (input.priceCents !== null && input.priceCents !== undefined) assertCents(input.priceCents, 'prix proposé');
}

/** Marge sur le prix proposé, et couleur de l'alerte. */
function marginOf(totalCents: number, price: number | null | undefined, alertPpm = 0): Pick<TripResult, 'priceCents' | 'marginCents' | 'marginPercent' | 'marginLevel'> {
  if (price === null || price === undefined) return { priceCents: null, marginCents: null, marginPercent: null, marginLevel: null };
  const marginCents = price - totalCents;
  const marginPpm = price === 0 ? -1 : mulDiv(marginCents, PPM, price);
  return {
    priceCents: price,
    marginCents,
    marginPercent: price === 0 ? null : mulDiv(marginCents, 10_000, price) / 100,
    marginLevel: marginCents < 0 ? 'NEGATIVE' : marginPpm < alertPpm ? 'LOW' : 'OK',
  };
}

export function computeTrip(input: TripInput): TripResult {
  checkInput(input);
  const warnings: string[] = [];
  const outDays = input.outDays ?? 1;
  const returnKm = input.returnKm ?? input.outKm;
  const returnDays = input.returnDays ?? 0;
  const tolls = input.tollsCents ?? 0;
  const returnTolls = input.returnTollsCents ?? tolls;
  const fees = input.extraFeesCents ?? 0;
  if (input.outKm === 0) warnings.push('0 km : seuls les jours et frais sont comptés.');

  const outbound = parts(input.outKm, outDays, tolls, fees, input);

  let fullRoundTrip: CostParts;
  let total: CostParts;
  let emptyKm = 0;
  let otherMissionCents: number | null = null;

  if (input.mode === 'VIDE') {
    // Les km sont additionnés avant d'être convertis en euros : un seul arrondi
    fullRoundTrip = parts(input.outKm + returnKm, outDays + returnDays, tolls + returnTolls, fees, input);
    total = fullRoundTrip;
    emptyKm = returnKm;
  } else if (input.mode === 'TAUX_MOYEN') {
    const rate = input.emptyKmRatePpm ?? 0;
    if (!Number.isInteger(rate) || rate < 0 || rate >= PPM) throw new RangeError('taux de km à vide : entre 0 % et moins de 100 %');
    // part à vide = vide / (vide + chargé) : vide = chargé x taux / (1 - taux)
    emptyKm = mulDiv(input.outKm, rate, PPM - rate);
    fullRoundTrip = parts(input.outKm + emptyKm, outDays, tolls, fees, input);
    total = fullRoundTrip;
  } else {
    fullRoundTrip = parts(input.outKm + returnKm, outDays + returnDays, tolls + returnTolls, fees, input);
    const share = input.share ?? { basis: 'KM' as const };
    const mine = share.basis === 'KM' ? input.outKm : outDays;
    const other = share.basis === 'KM' ? (share.otherKm ?? returnKm) : (share.otherDays ?? returnDays);
    checkCount(other, 'autre mission');
    if (mine + other === 0) {
      warnings.push('Retour chargé : aucune clé de répartition (0 km ou 0 jour), le coût n’est pas partagé.');
      total = fullRoundTrip;
    } else {
      total = scaled(fullRoundTrip, mine, mine + other);
    }
    otherMissionCents = fullRoundTrip.totalCents - total.totalCents;
  }

  return {
    mode: input.mode,
    outbound,
    fullRoundTrip,
    total,
    otherMissionCents,
    emptyKm,
    costPerKmMc: total.km > 0 ? mulDiv(total.totalCents * MC_PER_CENT, 1, total.km) : null,
    breakEvenPerLoadedKmMc: input.outKm > 0 ? mulDiv(total.totalCents * MC_PER_CENT, 1, input.outKm) : null,
    ...marginOf(total.totalCents, input.priceCents, input.marginAlertPpm),
    warnings,
  };
}
