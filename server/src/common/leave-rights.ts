import { LeaveType, LeaveUnit } from '@prisma/client';
import { addDays } from './dates';
import { daysOff, publicHolidays, workingDays } from './working-days';

/**
 * Compteur de congés payés : une estimation, le bulletin de paie fait foi.
 *
 * Règles retenues (Code du travail) :
 *  - 2,5 jours ouvrables par mois de travail effectif, 30 par an (L3141-3) ; période du 1er juin au 31 mai (R3141-4) ;
 *  - 24 jours de travail valent un mois (L3141-4) : entrée, sortie ou absence en cours de mois = jours du lundi au samedi / 24, un mois au plus ;
 *  - congés payés, RTT et arrêts liés au travail comptent comme du travail (L3141-5) ; un congé sans solde ne donne aucun droit ;
 *  - arrêt maladie non professionnel : 2 jours par mois, 24 par an (L3141-5-1) ;
 *  - une période terminée (ou close par la sortie) est arrondie au jour entier supérieur (L3141-7) ; la période en cours garde ses décimales ;
 *  - solde initial (repris du bulletin de paie) : il comprend les droits des mois terminés à sa date, et les congés pris jusque-là.
 *    Le plafond et l'arrondi portent sur l'année ENTIÈRE, mois d'avant le solde compris ; un congé à cheval se compte pour sa partie d'après ;
 *  - en jours ouvrés : 25 jours au lieu de 30 (x 5/6), arrondis eux aussi au jour supérieur.
 *
 * Un droit se compte en quarante-huitièmes de jour (entiers) : 2,5 / 24 = 5/48 par jour travaillé, 2 / 24 = 4/48 par jour de maladie.
 * Les soldes sont en centièmes de jour (entiers).
 */
const DAYS_PER_MONTH = 24;
const WORKED = 5;
const SICK = 4;
const PER_DAY = 48;

export const LEAVE_NOTE = 'Estimation, le bulletin de paie fait foi.';
export const LEAVE_ROUNDING = 'Entrée, sortie ou absence en cours de mois : 24 jours du lundi au samedi valent un mois. Période terminée : arrondie au jour entier supérieur. Période en cours : deux décimales. Solde initial : il comprend les droits des mois terminés à sa date ; le plafond annuel porte sur l’année entière.';

export interface LeaveRules {
  unit: LeaveUnit;
  /** Mois où commence la période de référence (6 : du 1er juin au 31 mai). */
  periodStartMonth: number;
  /** KEEP : les jours restants ne se perdent jamais seuls, la RH décide. EXPIRE : perdus après l'année de prise et le délai de report. */
  carryOver: 'KEEP' | 'EXPIRE';
  /** Délai de report après l'année de prise, en mois (EXPIRE seulement). */
  carryOverMonths: number;
}
export const LEAVE_RULES_DEFAULTS: LeaveRules = { unit: 'OUVRABLES', periodStartMonth: 6, carryOver: 'KEEP', carryOverMonths: 15 };

export interface LeaveLike { type: LeaveType; startDate: Date; endDate: Date; workRelated?: boolean }
export interface CounterInput {
  hiredAt: Date | null;
  leftOn: Date | null;
  opening: { days: number; on: Date; unit: LeaveUnit } | null;
  adjustments: { days: number; on: Date; unit: LeaveUnit }[];
  /** Congés validés, tous types. */
  approved: LeaveLike[];
  /** Demandes de congés payés en attente. */
  pending: LeaveLike[];
}
export interface CounterPeriod {
  label: string;
  from: string;
  to: string;
  /** Droits acquis sur la période, dans l'unité choisie. */
  acquired: number;
  /** Terminée : droits arrondis au jour supérieur. */
  closed: boolean;
}
export interface LeaveCounter {
  unit: LeaveUnit;
  /** Point de départ du calcul (date d'entrée ou solde initial) ; null : date d'entrée inconnue, compteur impossible. */
  from: string | null;
  /** Dernier jour compté dans les droits : fin du dernier mois terminé, ou sortie. */
  countedUntil: string | null;
  opening: number;
  adjustments: number;
  periods: CounterPeriod[];
  /** Jours perdus à l'échéance du report (jamais avec le réglage par défaut). */
  lost: number;
  /** solde initial + périodes + ajustements - perdus */
  acquired: number;
  taken: number;
  pending: number;
  /** acquis - pris - en attente */
  remaining: number;
  /** Jours restants de périodes dont l'année de prise est finie : à reporter ou à solder, la RH décide. */
  overdue: number;
  /** Ancienneté sans solde initial : les congés pris avant le logiciel ne sont pas connus, le compteur est à vérifier. */
  toVerify: boolean;
}

const iso = (day: Date) => day.toISOString().slice(0, 10);
const utc = (year: number, month: number, day: number) => new Date(Date.UTC(year, month, day));
const lastOfMonth = (day: Date) => utc(day.getUTCFullYear(), day.getUTCMonth() + 1, 0);
const min = (a: Date, b: Date) => (a < b ? a : b);
const max = (a: Date, b: Date) => (a > b ? a : b);

/** Centièmes de jour d'une unité vers l'autre (30 jours ouvrables = 25 jours ouvrés). */
export function convert(hundredths: number, from: LeaveUnit, to: LeaveUnit): number {
  if (from === to) return hundredths;
  return Math.round(from === 'OUVRABLES' ? (hundredths * 5) / 6 : (hundredths * 6) / 5);
}

/**
 * Jours décomptés pour une absence, bornes incluses.
 * Ouvrés : du lundi au vendredi. Ouvrables : du premier jour où la personne aurait travaillé à la veille de sa reprise, samedi compris
 * (un congé du lundi au vendredi compte donc 6 jours). Jamais les dimanches ni les jours fériés.
 */
export function leaveDays(from: Date, to: Date, unit: LeaveUnit): number {
  return countedDays(from, to, unit).length;
}

/** Les jours décomptés eux-mêmes : une absence à cheval sur deux périodes se partage sans perdre ni recompter un jour. */
function countedDays(from: Date, to: Date, unit: LeaveUnit): Date[] {
  if (!workingDays(from, to)) return [];
  const off = new Set(daysOff(from, addDays(to, 15)));
  let start = from;
  while (off.has(iso(start))) start = addDays(start, 1);
  let end = to;
  if (unit === 'OUVRABLES') while (off.has(iso(addDays(end, 1)))) end = addDays(end, 1);
  const holidays = new Set([start.getUTCFullYear(), end.getUTCFullYear()].flatMap(publicHolidays));
  const days: Date[] = [];
  for (let day = start; day <= end; day = addDays(day, 1)) {
    if (unit === 'OUVRES' ? !off.has(iso(day)) : day.getUTCDay() !== 0 && !holidays.has(iso(day))) days.push(day);
  }
  return days;
}

/** Première année (celle du début) de la période de référence d'un jour. */
const periodYear = (day: Date, startMonth: number) => day.getUTCFullYear() - (day.getUTCMonth() + 1 < startMonth ? 1 : 0);
const periodEnd = (year: number, startMonth: number, months = 0) => utc(year + 1, startMonth - 1 + months, 0);

/** Droits d'un mois (ou de la partie du mois entre `from` et `to`), en 1/48 de jour ouvrable. */
export function monthRights(from: Date, to: Date, absences: LeaveLike[]): number {
  let worked = 0;
  let sick = 0;
  for (let day = from; day <= to; day = addDays(day, 1)) {
    if (day.getUTCDay() === 0) continue;
    const absence = absences.find((a) => a.startDate <= day && a.endDate >= day);
    if (absence?.type === 'SANS_SOLDE') continue;
    if (absence?.type === 'MALADIE' && !absence.workRelated) sick++;
    else worked++;
  }
  const full = Math.min(DAYS_PER_MONTH, worked);
  return full * WORKED + Math.min(DAYS_PER_MONTH - full, sick) * SICK;
}

/** Compteur à la date `asOf`. Les droits d'un mois sont acquis quand il est terminé, comme sur le bulletin de paie. */
export function leaveCounter({ hiredAt, leftOn, opening, adjustments, approved, pending }: CounterInput, rules: LeaveRules, asOf: Date): LeaveCounter {
  const { unit, periodStartMonth: startMonth } = rules;
  const start = opening?.on ?? hiredAt;
  // Un solde daté du dernier jour d'un mois (bulletin de paie) comprend ce jour ; sinon c'est le solde au matin de sa date
  const monthEnd = opening && iso(opening.on) === iso(lastOfMonth(opening.on));
  const since = monthEnd ? addDays(opening.on, 1) : start;
  const hundredths = (a: { days: number; unit: LeaveUnit }) => convert(Math.round(a.days * 100), a.unit, unit);
  const paid = (list: LeaveLike[]) => list.filter((l) => l.type === 'CONGES_PAYES' && (!since || l.endDate >= since));
  const cost = (l: LeaveLike) => countedDays(l.startDate, l.endDate, unit).filter((day) => (!since || day >= since) && (!leftOn || day <= leftOn)).length * 100; // après la sortie, un congé validé n'est pas pris
  const pendingTotal = paid(pending).reduce((sum, l) => sum + cost(l), 0);
  if (!start) {
    const taken = paid(approved).reduce((sum, l) => sum + cost(l), 0);
    return { unit, from: null, countedUntil: null, opening: 0, adjustments: 0, periods: [], lost: 0, acquired: 0, taken: taken / 100, pending: pendingTotal / 100, remaining: 0, overdue: 0, toVerify: true };
  }

  // ---------- droits par période de référence ----------
  const lastMonthEnd = addDays(utc(asOf.getUTCFullYear(), asOf.getUTCMonth(), 1), -1);
  const gone = leftOn && leftOn <= asOf ? leftOn : null;
  const until = gone ?? lastMonthEnd;
  const monthly = (from: Date, to: Date) => {
    const units = new Map<number, number>();
    for (let month = from; month <= to; month = addDays(lastOfMonth(month), 1)) {
      const year = periodYear(month, startMonth);
      units.set(year, (units.get(year) ?? 0) + monthRights(month, min(lastOfMonth(month), to), approved));
    }
    return units;
  };
  // Premier jour dont les droits s'ajoutent : l'entrée, ou le mois qui suit le dernier mois terminé compris dans le solde initial
  const afterOpening = monthEnd ? since! : opening ? utc(opening.on.getUTCFullYear(), opening.on.getUTCMonth(), 1) : null;
  const first = afterOpening && hiredAt ? max(afterOpening, hiredAt) : (afterOpening ?? start);
  // Droits de la même année déjà dans le solde initial : ils comptent pour le plafond et l'arrondi, pas une seconde fois dans le total.
  // Date d'entrée inconnue : la personne est supposée présente depuis le début de l'année de référence, pour ne jamais dépasser le plafond
  const firstYear = periodYear(first, startMonth);
  const yearStart = utc(firstYear, startMonth - 1, 1);
  const included = afterOpening ? (monthly(max(hiredAt ?? yearStart, yearStart), addDays(first, -1)).get(firstYear) ?? 0) : 0;
  const exact = (value: number) => (unit === 'OUVRABLES' ? Math.round((value * 100) / PER_DAY) : Math.round((value * 500) / (PER_DAY * 6)));
  const periods = [...monthly(first, until)].map(([year, value]) => {
    const end = periodEnd(year, startMonth);
    const closed = end <= until || !!gone;
    const before = year === firstYear ? included : 0;
    const working = Math.ceil((before + value) / PER_DAY);
    const rights = (closed ? (unit === 'OUVRABLES' ? working : Math.ceil((working * 5) / 6)) * 100 : exact(before + value)) - exact(before);
    const label = startMonth === 1 ? `${year}` : `${year}-${year + 1}`;
    return { year, closed, hundredths: rights, label, from: max(first, utc(year, startMonth - 1, 1)), to: gone ? min(end, gone) : end };
  });

  // ---------- réserves de jours, de la plus ancienne à la plus récente ----------
  const reserve = (year: number, value: number) => ({ year, left: value });
  const openingTotal = opening ? hundredths(opening) : 0;
  // Un ajustement antérieur au solde initial y est déjà compris
  const known = adjustments.filter((a) => a.on <= asOf && (!opening || a.on >= opening.on));
  const adjusted = known.reduce((sum, a) => sum + hundredths(a), 0);
  const reserves = [
    ...(opening ? [reserve(periodYear(addDays(opening.on, -1), startMonth), openingTotal)] : []),
    ...periods.map((p) => reserve(p.year, p.hundredths)),
    ...known.filter((a) => a.days > 0).map((a) => reserve(periodYear(a.on, startMonth), hundredths(a))),
  ].sort((a, b) => a.year - b.year);
  // Une période se prend jusqu'à la fin de la suivante, plus le délai de report
  const usableUntil = (year: number, months = 0) => periodEnd(year + 1, startMonth, months);
  const expiresOn = (year: number) => (rules.carryOver === 'EXPIRE' ? usableUntil(year, rules.carryOverMonths) : null);
  const uses = [
    ...paid(approved).map((l) => ({ on: max(l.startDate, since!), value: cost(l) })),
    ...known.filter((a) => a.days < 0).map((a) => ({ on: a.on, value: -hundredths(a) })),
  ].sort((a, b) => a.on.getTime() - b.on.getTime());
  for (const use of uses) {
    for (const r of reserves) {
      const expiry = expiresOn(r.year);
      if (r.left <= 0 || (expiry && expiry < use.on)) continue;
      const taken = Math.min(r.left, use.value);
      r.left -= taken;
      use.value -= taken;
      if (!use.value) break;
    }
  }
  const lost = reserves.reduce((sum, r) => { const expiry = expiresOn(r.year); return sum + (expiry && expiry < asOf ? r.left : 0); }, 0);
  const overdue = reserves.reduce((sum, r) => { const expiry = expiresOn(r.year); return sum + (usableUntil(r.year) < asOf && !(expiry && expiry < asOf) ? r.left : 0); }, 0);

  const taken = paid(approved).reduce((sum, l) => sum + cost(l), 0);
  const acquired = openingTotal + periods.reduce((sum, p) => sum + p.hundredths, 0) + adjusted - lost;
  return {
    unit,
    from: iso(start),
    countedUntil: until >= first ? iso(until) : null,
    opening: openingTotal / 100,
    adjustments: adjusted / 100,
    periods: periods.map(({ label, from, to, closed, hundredths: value }) => ({ label, from: iso(from), to: iso(to), acquired: value / 100, closed })),
    lost: lost / 100,
    acquired: acquired / 100,
    taken: taken / 100,
    pending: pendingTotal / 100,
    remaining: (acquired - taken - pendingTotal) / 100,
    overdue: overdue / 100,
    // Embauche avant la période de référence en cours, sans reprise du bulletin de paie
    toVerify: !opening && start < utc(periodYear(asOf, startMonth), startMonth - 1, 1),
  };
}
