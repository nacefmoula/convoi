// Données de départ du module « Prix de revient » : taux 2026 (tous « à vérifier »), fiches FICTIVES
// pour 2 camions, 2 remorques et 2 conducteurs de démonstration, et de quoi remplir le tableau de bord :
// 90 jours de prix moyens du gazole et 4 devis reliés à un calcul de trajet (marge confortable, faible, négative).
//
// Séparé de seed.ts et sans danger sur une base existante : uniquement des upsert avec `update: {}`,
// donc rien de ce qui a été modifié depuis n'est écrasé, et on peut le relancer à volonté.
//   npm run seed:cost   (./demarrer.sh l'appelle après seed.ts)
import './demo-only';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Prisma, PrismaClient } from '@prisma/client';
import { addDays, today } from '../src/common/dates';
import { leaseEnd } from '../src/common/lease';
import { nextNumber } from '../src/common/numbering';
import { PrismaService } from '../src/prisma/prisma.service';
import { AuditService } from '../src/modules/audit/audit.service';
import { computeTotals } from '../src/modules/billing/totals';
import { CostFuelService } from '../src/modules/cost/cost-fuel.service';
import { CostSettingsService } from '../src/modules/cost/cost-settings.service';
import { CostSheetsService } from '../src/modules/cost/cost-sheets.service';
import { CostTripsService } from '../src/modules/cost/cost-trips.service';
import { COST_YEAR, addCostReference, eur, pct } from '../src/modules/cost/cost-reference';
import { FuelSourceService } from '../src/modules/cost/fuel-source.service';

const prisma = new PrismaClient();
const YEAR = COST_YEAR;

/** En plus des taux publics (`cost-reference.ts`) : valeurs fictives de l'entreprise. */
const DEMO_SETTINGS = {
  structureCostCents: eur(36_000), // bureau, logiciel, comptable...
  manualFuelPriceTtcMc: 174_500, // 1,745 €/L : prix de repli tant qu'aucun prix n'est relevé
};

// ---------- Fiches fictives ----------
type Sheet = Prisma.VehicleCostSheetUncheckedCreateInput;
const note = 'Données fictives de démonstration';
const TRUCKS: Record<string, Omit<Sheet, 'truckId' | 'trailerId'>> = {
  'T-4521': {
    holding: 'LOA', monthlyRentCents: eur(2380), rentMonths: 60, rentEndDate: new Date('2029-06-30'),
    insuranceAnnualCents: eur(6900), taxesAnnualCents: eur(850), parkingAnnualCents: eur(1200),
    consumptionDeciL: 315, annualKm: 110_000, tyreSetCents: eur(3200), tyreLifeKm: 120_000, maintenancePerKmMc: 9_000, note,
  },
  'T-3310': {
    holding: 'ACHAT', purchasePriceCents: eur(118_000), residualValueCents: eur(35_000), amortizationYears: 6,
    insuranceAnnualCents: eur(6400), taxesAnnualCents: eur(850), parkingAnnualCents: eur(1200),
    consumptionDeciL: 320, annualKm: 105_000, tyreSetCents: eur(3100), tyreLifeKm: 115_000, maintenanceAnnualCents: eur(11_000), note,
  },
  // Trois autres camions, aux profils variés (location longue durée, achat récent très roulant, LOA courte) : toutes les valeurs
  // sont inventées et « à vérifier », pour qu'aucun camion de démonstration ne reste « à compléter ».
  'T-1198': {
    holding: 'LLD', monthlyRentCents: eur(2650), rentMonths: 48, rentEndDate: new Date('2028-03-31'),
    insuranceAnnualCents: eur(7200), taxesAnnualCents: eur(850), parkingAnnualCents: eur(1100),
    consumptionDeciL: 308, annualKm: 120_000, tyreSetCents: eur(3400), tyreLifeKm: 125_000, maintenancePerKmMc: 7_500, toVerify: true, note,
  },
  'T-2207': {
    holding: 'ACHAT', purchasePriceCents: eur(132_000), residualValueCents: eur(48_000), amortizationYears: 7,
    insuranceAnnualCents: eur(7800), taxesAnnualCents: eur(850), parkingAnnualCents: eur(1500),
    consumptionDeciL: 326, annualKm: 95_000, tyreSetCents: eur(3300), tyreLifeKm: 110_000, maintenanceAnnualCents: eur(9500), toVerify: true, note,
  },
  'T-5102': {
    holding: 'LOA', monthlyRentCents: eur(2210), rentMonths: 36, rentEndDate: new Date('2027-09-30'),
    insuranceAnnualCents: eur(6500), taxesAnnualCents: eur(850), parkingAnnualCents: eur(900),
    consumptionDeciL: 312, annualKm: 130_000, tyreSetCents: eur(3000), tyreLifeKm: 118_000, maintenancePerKmMc: 11_000, toVerify: true, note,
  },
};
const TRAILERS: Record<string, Omit<Sheet, 'truckId' | 'trailerId'>> = {
  'R-1180': {
    holding: 'ACHAT', purchasePriceCents: eur(36_000), residualValueCents: eur(9000), amortizationYears: 8,
    insuranceAnnualCents: eur(900), taxesAnnualCents: eur(600),
    annualKm: 110_000, tyreSetCents: eur(1800), tyreLifeKm: 150_000, maintenanceAnnualCents: eur(2400), note,
  },
  'R-1145': {
    holding: 'LLD', monthlyRentCents: eur(1150), rentMonths: 60, rentEndDate: new Date('2028-11-30'),
    insuranceAnnualCents: eur(1400), taxesAnnualCents: eur(600),
    annualKm: 100_000, tyreSetCents: eur(2000), tyreLifeKm: 140_000, maintenanceAnnualCents: eur(4500), note,
  },
};
const DRIVERS: Record<string, Prisma.DriverCostSheetUncheckedCreateInput> = {
  'm.martin@convoi.example': {
    driverId: "", baseMonthlyCents: eur(2380), overtimeMonthlyCents: eur(220), benefitsAnnualCents: eur(600),
    travelMeals: 110, travelNights: 25, atmpRatePpm: pct(2.8), note,
  },
  's.roche@convoi.example': {
    driverId: "", baseMonthlyCents: eur(2650), overtimeMonthlyCents: eur(180), seniorityBonusAnnualCents: eur(480),
    benefitsAnnualCents: eur(600), travelMeals: 120, travelSnacks: 20, travelNights: 30, atmpRatePpm: pct(2.8), note,
  },
};

// ---------- Historique du gazole ----------
const HISTORY_DAYS = 90;
const HISTORY_FILE = join(__dirname, 'demo', 'gazole-officiel.json');
interface HistoryPrice { day: string; zone: string; priceTtcMc: number; stationCount: number }

/**
 * Prix moyens du gazole des 90 derniers jours.
 * 1. Les vrais prix officiels (fichier `demo/gazole-officiel.json`, produit par `npm run gazole:archive`).
 * 2. À défaut (fichier absent ou illisible), un historique de DÉMONSTRATION, marqué `DEMO` : la courbe l'annonce.
 * Idempotent : un prix n'est ajouté que si la zone n'a encore rien ce jour-là ; rien d'existant n'est modifié.
 */
async function seedFuelHistory() {
  let prices: HistoryPrice[] = [];
  let origin: 'LIVE' | 'DEMO' = 'LIVE';
  try {
    prices = (JSON.parse(readFileSync(HISTORY_FILE, 'utf8')) as { prices: HistoryPrice[] }).prices;
  } catch {
    prices = [];
  }
  if (!prices.length) {
    origin = 'DEMO';
    prices = demoHistory();
    console.log('Historique du gazole officiel introuvable : historique de DÉMONSTRATION créé (marqué « données de démonstration »).');
  }
  let created = 0;
  for (const p of prices) {
    const day = new Date(`${p.day}T00:00:00Z`);
    if (await prisma.fuelPrice.count({ where: { zone: p.zone, day } })) continue;
    await prisma.fuelPrice.create({ data: { day, zone: p.zone, priceTtcMc: p.priceTtcMc, stationCount: p.stationCount, source: origin } });
    created++;
  }
  return { created, origin };
}

/** Historique inventé, reproductible : une marche douce autour de 1,95 €/L (zone) et 1,94 €/L (France). */
function demoHistory(): HistoryPrice[] {
  const out: HistoryPrice[] = [];
  let seed = 11;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let zone = 2.1;
  let france = 2.08;
  const end = today().toISOString().slice(0, 10);
  for (let back = HISTORY_DAYS - 1; back >= 0; back--) {
    zone += (random() - 0.56) * 0.02;
    france += (random() - 0.56) * 0.02;
    const day = addDays(new Date(`${end}T00:00:00Z`), -back).toISOString().slice(0, 10);
    out.push({ day, zone: '38,69', priceTtcMc: Math.round(zone * 100_000), stationCount: 0 });
    out.push({ day, zone: 'FR', priceTtcMc: Math.round(france * 100_000), stationCount: 0 });
  }
  return out;
}

// ---------- Devis de démonstration ----------
const sid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

// Chaque devis est relié à un vrai calcul de trajet (le moteur du module) ; le prix de vente est fixé pour viser la marge voulue.
const DEMO_QUOTES = [
  { n: 6101, client: 101, status: 'ACCEPTED' as const, marginPct: 28, quantity: 6, unit: 'voyage', note: 'confortable',
    trip: { label: 'Démo : Villefranche-sur-Saône - Dijon', origin: 'Villefranche-sur-Saône', destination: 'Dijon', returnMode: 'VIDE' as const, outKm: 245, outDays: 1, tollsCents: eur(29), returnTollsCents: eur(29), truck: 'T-4521', trailer: 'R-1180', driver: 'm.martin@convoi.example' } },
  { n: 6102, client: 103, status: 'SENT' as const, marginPct: 3, quantity: 2, unit: 'voyage', note: 'faible',
    trip: { label: 'Démo : Villefranche-sur-Saône - Marseille', origin: 'Villefranche-sur-Saône', destination: 'Marseille', returnMode: 'TAUX_MOYEN' as const, outKm: 315, outDays: 1, tollsCents: eur(41), returnTollsCents: 0, truck: 'T-3310', trailer: 'R-1145', driver: 's.roche@convoi.example' } },
  { n: 6103, client: 102, status: 'ACCEPTED' as const, marginPct: -7, quantity: 1, unit: 'voyage', note: 'négative',
    trip: { label: 'Démo : Villefranche-sur-Saône - Reims', origin: 'Villefranche-sur-Saône', destination: 'Reims', returnMode: 'VIDE' as const, outKm: 640, outDays: 2, tollsCents: eur(92), returnTollsCents: eur(92), truck: 'T-4521', trailer: 'R-1180', driver: 'm.martin@convoi.example' } },
  { n: 6104, client: 104, status: 'SENT' as const, marginPct: 18, quantity: 1, unit: 'voyage', note: 'correcte',
    trip: { label: 'Démo : Villefranche-sur-Saône - Paris', origin: 'Villefranche-sur-Saône', destination: 'Paris', returnMode: 'VIDE' as const, outKm: 470, outDays: 1, tollsCents: eur(68), returnTollsCents: eur(68), truck: 'T-3310', trailer: 'R-1145', driver: 's.roche@convoi.example' } },
];

/**
 * 4 devis envoyés ou acceptés, reliés à un calcul de trajet : une marge confortable, une correcte, une faible, une négative.
 * Idempotent : un devis déjà présent (même identifiant) n'est jamais refait ni modifié.
 */
async function seedDemoQuotes() {
  const actorUser = await prisma.user.findFirst({ where: { role: 'COMPTA' } });
  if (!actorUser) return console.log('Devis de démonstration ignorés : aucun compte COMPTA (lancez d’abord « npm run seed »).');
  const actor = { id: actorUser.id, role: actorUser.role, driverId: null, deviceId: null, ip: null };

  const audit = new AuditService(prisma as unknown as PrismaService);
  const settings = new CostSettingsService(prisma as unknown as PrismaService, audit);
  const fuel = new CostFuelService(prisma as unknown as PrismaService, audit, settings, new FuelSourceService());
  const sheets = new CostSheetsService(prisma as unknown as PrismaService, audit, settings, fuel);
  const trips = new CostTripsService(prisma as unknown as PrismaService, audit, settings, fuel, sheets);

  let created = 0;
  for (const demo of DEMO_QUOTES) {
    if (await prisma.quote.count({ where: { id: sid(demo.n) } })) continue;
    const client = await prisma.client.findUnique({ where: { id: sid(demo.client) } });
    const t = demo.trip;
    const [truck, trailer, user] = await Promise.all([
      prisma.truck.findUnique({ where: { code: t.truck } }),
      prisma.trailer.findUnique({ where: { code: t.trailer } }),
      prisma.user.findUnique({ where: { email: t.driver }, include: { driver: true } }),
    ]);
    if (!client || !truck || !trailer || !user?.driver) {
      console.log(`Devis de démonstration ${demo.n} ignoré : client, camion, remorque ou conducteur introuvable.`);
      continue;
    }
    // Le calcul est refait avec le moteur (jamais deux calculs pour le même libellé) ; le prix en découle
    const existing = await prisma.costCalculation.findFirst({ where: { label: t.label } });
    const calculation =
      existing ??
      (await trips.save(
        {
          label: t.label, origin: t.origin, destination: t.destination, returnMode: t.returnMode, outKm: t.outKm, outDays: t.outDays,
          tollsCents: t.tollsCents, returnTollsCents: t.returnTollsCents, truckId: truck.id, trailerId: trailer.id, driverId: user.driver.id,
        },
        actor,
      ));
    // Prix de vente par voyage, arrondi à l'euro, pour que la marge visée tombe juste : prix = coût / (1 - marge)
    const unitPriceHt = Math.round(calculation.totalCostCents / 100 / (1 - demo.marginPct / 100));
    const lines = [{ designation: `Transport ${t.origin} - ${t.destination} (par voyage)`, quantity: demo.quantity, unit: demo.unit, unitPriceHt, vatRate: 20, costCalculationId: calculation.id }];
    await prisma.$transaction(async (tx) =>
      tx.quote.create({
        data: {
          id: sid(demo.n),
          number: await nextNumber(tx, 'D'),
          clientId: client.id,
          issueDate: today(),
          validUntil: addDays(today(), 30),
          status: demo.status,
          notes: 'Devis de démonstration (prix de revient relié).',
          ...computeTotals(lines),
          lines: { create: lines.map((line, i) => ({ ...line, position: i + 1 })) },
        },
      }),
    );
    created++;
  }
  return created;
}

// ---------- Contrats LLD / LOA fictifs (écran « LLD / LOA » du parc) ----------
// Posés une seule fois, sur les fiches en location qui n'ont pas encore de date de début : on ne réécrit jamais un contrat saisi à la main.
// Loyer et durée restent ceux de la fiche coûts. Variété voulue : un camion au rythme de km correct, un camion qui roule beaucoup,
// un contrat qui se termine dans moins de 90 jours (alerte « À traiter ») et une remorque.
const LEASES: Record<string, { kind: 'truck' | 'trailer'; start: string; months: number } & Partial<Sheet>> = {
  'T-4521': {
    kind: 'truck', start: '2024-07-01', months: 60, lessor: 'Rhône Location Finance', contractNumber: 'LOA-2024-0457',
    contractKm: 600_000, contractStartKm: 98_000, extraKmMc: 9_000,
    contactName: 'Isabelle Garnier', contactPhone: '01 99 00 12 34', contactEmail: 'gestion@rhone-location-finance.example',
  },
  'T-1198': {
    kind: 'truck', start: '2024-04-01', months: 48, lessor: 'Alpes Poids Lourds Bail', contractNumber: 'LLD-2024-1198',
    contractKm: 480_000, contractStartKm: 230_000, extraKmMc: 7_000,
    contactName: 'Mathieu Roux', contactPhone: '01 99 00 45 67', contactEmail: 'contrats@alpes-pl-bail.example',
  },
  'T-5102': {
    kind: 'truck', start: '2024-03-01', months: 36, lessor: 'Rhône Location Finance', contractNumber: 'LOA-2024-0212',
    contractKm: 120_000, contractStartKm: 0, extraKmMc: 12_000,
    contactName: 'Isabelle Garnier', contactPhone: '01 99 00 12 34', contactEmail: 'gestion@rhone-location-finance.example',
  },
  'R-1145': {
    kind: 'trailer', start: '2023-12-01', months: 60, lessor: 'Alpes Poids Lourds Bail', contractNumber: 'LLD-2023-0877',
    contactName: 'Mathieu Roux', contactPhone: '01 99 00 45 67', contactEmail: 'contrats@alpes-pl-bail.example',
  },
};

// Deux contrats terminés, pour le filtre « Terminés » : une remorque restituée (fiche inactive) et un camion dont l'option d'achat a été levée.
async function seedEndedLeases(): Promise<number> {
  let done = 0;
  const trailer = await prisma.trailer.findUnique({ where: { code: 'R-2042' } });
  if (trailer && !(await prisma.vehicleCostSheet.findUnique({ where: { trailerId: trailer.id } }))) {
    const rentStartDate = new Date('2021-03-01');
    await prisma.vehicleCostSheet.create({
      data: {
        trailerId: trailer.id, holding: 'LLD', monthlyRentCents: eur(980), rentMonths: 36, rentStartDate,
        rentEndDate: leaseEnd({ rentStartDate, rentMonths: 36, rentEndDate: null }),
        lessor: 'Alpes Poids Lourds Bail', contractNumber: 'LLD-2021-0310', contactName: 'Mathieu Roux', contactPhone: '01 99 00 45 67',
        leaseOutcome: 'RETURNED', leaseEndedOn: new Date('2024-02-29'), leaseEndNote: 'Restituée en fin de contrat, état des lieux sans réserve.',
        active: false, toVerify: false, note,
      },
    });
    done++;
  }
  const truck = await prisma.truck.findUnique({ where: { code: 'T-2207' } });
  const sheet = truck ? await prisma.vehicleCostSheet.findUnique({ where: { truckId: truck.id } }) : null;
  if (sheet && sheet.holding === 'ACHAT' && !sheet.rentStartDate && !sheet.leaseOutcome) {
    const rentStartDate = new Date('2021-09-01');
    await prisma.vehicleCostSheet.update({
      where: { id: sheet.id },
      data: {
        monthlyRentCents: eur(2290), rentMonths: 48, rentStartDate, rentEndDate: leaseEnd({ rentStartDate, rentMonths: 48, rentEndDate: null }),
        lessor: 'Rhône Location Finance', contractNumber: 'LOA-2021-0988', contactName: 'Isabelle Garnier', contactPhone: '01 99 00 12 34',
        contractKm: 400_000, contractStartKm: 90_000, extraKmMc: 8_000,
        leaseOutcome: 'PURCHASED', leaseEndedOn: new Date('2025-08-31'), leaseEndNote: 'Option d\'achat levée à l\'échéance.',
      },
    });
    done++;
  }
  return done;
}

async function seedLeases(): Promise<number> {
  let done = await seedEndedLeases();
  for (const [code, { kind, start, months, ...contract }] of Object.entries(LEASES)) {
    const vehicle = kind === 'truck' ? await prisma.truck.findUnique({ where: { code } }) : await prisma.trailer.findUnique({ where: { code } });
    if (!vehicle) continue;
    const where = kind === 'truck' ? { truckId: vehicle.id } : { trailerId: vehicle.id };
    const sheet = await prisma.vehicleCostSheet.findUnique({ where });
    if (!sheet || (sheet.holding !== 'LLD' && sheet.holding !== 'LOA') || sheet.rentStartDate) continue;
    const rentStartDate = new Date(start);
    await prisma.vehicleCostSheet.update({
      where: { id: sheet.id },
      data: { ...(contract as Prisma.VehicleCostSheetUncheckedUpdateInput), rentStartDate, rentMonths: months, rentEndDate: leaseEnd({ rentStartDate, rentMonths: months, rentEndDate: null }) },
    });
    done++;
  }
  // Quelques documents du contrat (sans copie : la démonstration n'a pas de PDF à fournir)
  const t4521 = await prisma.truck.findUnique({ where: { code: 'T-4521' } });
  if (t4521) {
    const docs = [['CONTRAT_LOCATION', 'LOA-2024-0457', 2100], ['ECHEANCIER_LOCATION', '60 loyers', 2101]] as const;
    for (const [type, number, n] of docs) {
      const id = `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
      await prisma.vehicleDocument.upsert({ where: { id }, update: {}, create: { id, truckId: t4521.id, type, number } });
    }
  }
  return done;
}

async function main() {
  const count = async () => [
    await prisma.costYearSettings.count(), await prisma.costContribution.count(), await prisma.costTravelRate.count(),
    await prisma.vehicleCostSheet.count(), await prisma.driverCostSheet.count(),
  ];
  const before = await count();

  await addCostReference(prisma, DEMO_SETTINGS);

  const sheetFor = async (kind: 'truck' | 'trailer', code: string, data: Omit<Sheet, 'truckId' | 'trailerId'>) => {
    const vehicle = kind === 'truck' ? await prisma.truck.findUnique({ where: { code } }) : await prisma.trailer.findUnique({ where: { code } });
    if (!vehicle) return console.log(`Fiche coûts ignorée : ${code} n'existe pas.`);
    const where = kind === 'truck' ? { truckId: vehicle.id } : { trailerId: vehicle.id };
    await prisma.vehicleCostSheet.upsert({ where, update: {}, create: { ...data, ...where } });
  };
  for (const [code, data] of Object.entries(TRUCKS)) await sheetFor('truck', code, data);
  for (const [code, data] of Object.entries(TRAILERS)) await sheetFor('trailer', code, data);
  const leases = await seedLeases();

  for (const [email, data] of Object.entries(DRIVERS)) {
    const user = await prisma.user.findUnique({ where: { email }, include: { driver: true } });
    if (!user?.driver) {
      console.log(`Fiche coût employeur ignorée : ${email} n'existe pas.`);
      continue;
    }
    await prisma.driverCostSheet.upsert({ where: { driverId: user.driver.id }, update: {}, create: { ...data, driverId: user.driver.id } });
  }

  const [settings, contributions, travelRates, vehicles, drivers] = (await count()).map((n, i) => n - before[i]);
  const history = await seedFuelHistory();
  const quotes = (await seedDemoQuotes()) ?? 0;
  console.log(`Tableau de bord : ${history.created} prix du gazole ajoutés (${history.origin === 'LIVE' ? 'relevés officiels' : 'DÉMONSTRATION'}), ${quotes} devis de démonstration, ${leases} contrat(s) LLD / LOA renseigné(s).`);
  console.log(
    `Prix de revient ${YEAR} prêt (créé : ${settings} paramètre, ${contributions} cotisations, ${travelRates} tarifs, ` +
      `${vehicles} fiches véhicule, ${drivers} fiches conducteur). Taux « à vérifier » avec l'expert-comptable.`,
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
