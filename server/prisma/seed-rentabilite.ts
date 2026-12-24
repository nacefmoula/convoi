// Données de démonstration du « Résultat de gestion » : trois semaines de missions livrées avec km, jours et péages (prévus et réels),
// des factures qui regroupent plusieurs missions, une facture directe sans mission, un avoir, des règlements, deux interventions chiffrées,
// deux missions livrées pas encore facturées, et un camion (T-1198) à l'arrêt depuis sa panne.
//
// À lancer APRÈS seed.ts et seed-cost.ts (il a besoin des fiches coûts et du prix du gazole) : `npm run seed:rentabilite`.
// Rejouable sans risque : s'il existe déjà des missions de démonstration (repère dans `instructions`), il ne fait rien.
// Les dates sont relatives à aujourd'hui : l'écran reste parlant le jour de la démo.
import './demo-only';
import { ConfigService } from '@nestjs/config';
import { Prisma, PrismaClient } from '@prisma/client';
import { addDays, parisMidnight, today } from '../src/common/dates';
import { daysOff } from '../src/common/working-days';
import { PrismaService } from '../src/prisma/prisma.service';
import { AuditService } from '../src/modules/audit/audit.service';
import { MailService } from '../src/modules/billing/mail.service';
import { FilesService } from '../src/modules/files/files.service';
import { LocalStorageService } from '../src/modules/files/storage.service';
import { InvoicesService } from '../src/modules/invoices/invoices.service';
import { nextMissionReference } from '../src/modules/missions/reference';
import { SettingsService } from '../src/modules/settings/settings.service';

const prisma = new PrismaClient() as PrismaService;
const TAG = 'Données de démonstration du résultat de gestion';
const eur = (value: number) => Math.round(value * 100);
const sid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/**
 * Équipage : conducteur, camion, remorque éventuelle, dernier jour travaillé (décalage en jours ; absent = jusqu'à hier)
 * et coefficient de prix (chaque camion a ses clients et sa marge : positive partout, sauf T-1198 immobilisé).
 */
const CREWS = [
  { email: 'm.martin@convoi.example', truck: 'T-4521', trailer: 'R-1180', factor: 1.16 },
  { email: 'k.diallo@convoi.example', truck: 'T-3310', trailer: 'R-1145', factor: 1.05 },
  { email: 's.roche@convoi.example', truck: 'T-2207', trailer: null, factor: 1.02 },
  { email: 'l.petit@convoi.example', truck: 'T-5102', trailer: null, factor: 1.03 },
  { email: 'p.garcia@convoi.example', truck: 'T-1198', trailer: null, factor: 1.03, lastOffset: -8 }, // immobilisé depuis sa panne
];

/** Trajets : km de l'ALLER (le retour à vide s'ajoute au chiffrage), jours et péages de tout le trajet (centimes) et prix HT de base (multiplié par le coefficient de l'équipage). */
const LANES = [
  { client: 101, from: ['Lyon', '80 avenue de la Carrière'], to: ['Dijon', '12 rue des Entrepôts'], km: 195, days: 1, tolls: eur(36), price: 790 },
  { client: 103, from: ['Lyon', '80 avenue de la Carrière'], to: ['Grenoble', '3 chemin des Silos'], km: 115, days: 1, tolls: eur(18), price: 660 },
  { client: 104, from: ['Grenoble', '3 chemin des Silos'], to: ['Lyon', '80 avenue de la Carrière'], km: 115, days: 1, tolls: eur(18), price: 675 },
  { client: 101, from: ['Dijon', '12 rue des Entrepôts'], to: ['Lyon', '80 avenue de la Carrière'], km: 195, days: 1, tolls: eur(36), price: 800 },
  { client: 102, from: ['Lyon', '80 avenue de la Carrière'], to: ['Reims', '4 boulevard des Malteries'], km: 520, days: 2, tolls: eur(112), price: 1650 },
];

const at = (day: Date, hour: number) => new Date(parisMidnight(day).getTime() + hour * 3_600_000);
const iso = (day: Date) => day.toISOString().slice(0, 10);

/**
 * seed.ts a déjà émis une facture datée du jour : numéro 0001, avant celles des semaines passées. Si elle est encore seule, elle redevient
 * un brouillon et reprendra son tour. Sinon (base déjà utilisée), rien d'existant ne change : les nouvelles dates ne passent pas avant la dernière émise.
 */
async function reopenSeedInvoice(files: FilesService, actor: Parameters<InvoicesService['issue']>[1]) {
  const issued = await prisma.invoice.findMany({ where: { status: 'ISSUED' }, include: { lines: { select: { waybillId: true } }, payments: true, reminders: true }, orderBy: { issueDate: 'desc' } });
  const [only] = issued;
  if (!only?.issueDate) return { first: null, base: null };
  if (issued.length > 1 || only.payments.length || only.reminders.length || !only.lines.some((l) => l.waybillId === sid(4003))) return { first: only.issueDate, base: null };
  await files.transaction(actor, async (tx, ops) => {
    await tx.invoice.update({ where: { id: only.id }, data: { status: 'DRAFT', number: null, issueDate: null, dueDate: null, clientSnapshot: Prisma.DbNull, pdfId: null } });
    await ops.remove(only.pdfId);
    await tx.numberSequence.delete({ where: { prefix_year: { prefix: 'F', year: only.issueDate!.getUTCFullYear() } } });
  });
  return { first: null, base: { id: only.id, issueDate: only.issueDate } };
}

async function main() {
  if (await prisma.mission.count({ where: { instructions: TAG } })) return console.log('Résultat de gestion : données déjà présentes, rien à faire.');
  if (!(await prisma.costYearSettings.count()) || !(await prisma.vehicleCostSheet.count())) {
    return console.log('Résultat de gestion : lancez d’abord `npm run seed:cost` (fiches coûts et prix du gazole).');
  }

  // Les autres conducteurs n'avaient pas de fiche coût employeur : fiches fictives, « à vérifier »
  const sheets: Record<string, Prisma.DriverCostSheetUncheckedCreateInput> = {
    'k.diallo@convoi.example': { driverId: '', baseMonthlyCents: eur(2420), overtimeMonthlyCents: eur(200), benefitsAnnualCents: eur(600), travelMeals: 110, travelNights: 20, atmpRatePpm: 28_000, note: 'Données fictives de démonstration' },
    'l.petit@convoi.example': { driverId: '', baseMonthlyCents: eur(2290), overtimeMonthlyCents: eur(160), benefitsAnnualCents: eur(600), travelMeals: 100, travelNights: 15, atmpRatePpm: 28_000, note: 'Données fictives de démonstration' },
    'p.garcia@convoi.example': { driverId: '', baseMonthlyCents: eur(2510), overtimeMonthlyCents: eur(190), seniorityBonusAnnualCents: eur(360), benefitsAnnualCents: eur(600), travelMeals: 115, travelNights: 25, atmpRatePpm: 28_000, note: 'Données fictives de démonstration' },
  };
  const drivers = new Map<string, string>();
  for (const { email } of CREWS) {
    const driver = await prisma.driver.findFirstOrThrow({ where: { user: { email } } });
    drivers.set(email, driver.id);
    if (sheets[email]) await prisma.driverCostSheet.upsert({ where: { driverId: driver.id }, update: {}, create: { ...sheets[email], driverId: driver.id } });
  }

  // La mission livrée du seed de base (Karim, hier) n'avait ni km ni camion : on les renseigne (sans toucher à une mission déjà corrigée)
  const t3310 = await prisma.truck.findUniqueOrThrow({ where: { code: 'T-3310' } });
  const r1145 = await prisma.trailer.findUniqueOrThrow({ where: { code: 'R-1145' } });
  await prisma.mission.updateMany({
    where: { id: sid(3105), plannedKm: null, actualKm: null },
    data: { plannedKm: 115, plannedDays: 1, plannedTollsCents: eur(18), truckId: t3310.id, trailerId: r1145.id },
  });

  // ---------- Missions livrées : un trajet par jour ouvré et par camion, sur trois semaines ----------
  const start = addDays(today(), -21);
  const off = new Set(daysOff(start, addDays(today(), -1)));
  const compta = await prisma.user.findUniqueOrThrow({ where: { email: 'compta@convoi.example' } });
  const created: { id: string; day: Date; client: number; price: number; waybillId: string; driver: string }[] = [];
  let n = 0;
  for (const [crewIndex, crew] of CREWS.entries()) {
    const truck = await prisma.truck.findUniqueOrThrow({ where: { code: crew.truck } });
    const trailer = crew.trailer ? await prisma.trailer.findUniqueOrThrow({ where: { code: crew.trailer } }) : null;
    let busyUntil = -99;
    for (let offset = -21; offset <= -1; offset++) {
      const day = addDays(today(), offset);
      if (off.has(iso(day)) || offset <= busyUntil || offset > (crew.lastOffset ?? -1)) continue;
      const lane = LANES[(n + crewIndex) % LANES.length];
      n++;
      // Un aller-retour de deux jours occupe aussi le jour ouvré suivant (jamais pendant un week-end)
      let end = day;
      for (let d = 1; d < lane.days; d++) {
        end = addDays(end, 1);
        while (off.has(iso(end))) end = addDays(end, 1);
      }
      if (end.getTime() >= today().getTime()) continue;
      busyUntil = Math.round((end.getTime() - today().getTime()) / 86_400_000);
      const real = n % 3 !== 0; // un tiers des missions n'a pas de km réels (GPS absent) : le calcul garde le prévu
      const drift = 1 + ((n % 5) - 2) * 0.015;
      const mission = await prisma.$transaction(async (tx) => {
        const row = await tx.mission.create({
          data: {
            id: sid(7800 + n),
            reference: await nextMissionReference(tx),
            clientId: sid(lane.client),
            driverId: drivers.get(crew.email)!,
            pickupAddress: lane.from[1], pickupCity: lane.from[0], pickupAt: at(day, 7),
            deliveryAddress: lane.to[1], deliveryCity: lane.to[0], deliveryAt: at(end, 16),
            goods: 'Marchandises diverses', weightKg: 18_000, instructions: TAG, status: 'DELIVERED',
            startedAt: at(day, 7), deliveredAt: at(end, 16),
            plannedKm: lane.km, plannedDays: lane.days, plannedTollsCents: lane.tolls,
            actualKm: real ? Math.round(lane.km * drift) : null,
            actualDays: real ? lane.days : null,
            actualsFrozenAt: real ? at(end, 16) : null,
            truckId: truck.id, trailerId: trailer?.id ?? null,
          },
        });
        const waybill = await tx.waybill.create({
          data: { number: String(2000 + n), numberKey: String(2000 + n), driverId: row.driverId!, missionId: row.id, clientId: row.clientId, status: 'ASSIGNED', assignedById: compta.id, assignedAt: at(end, 18), scannedAt: at(end, 17) },
        });
        return { row, waybillId: waybill.id };
      });
      created.push({ id: mission.row.id, day: end, client: lane.client, price: Math.round(lane.price * crew.factor), waybillId: mission.waybillId, driver: crew.email });
    }
  }

  // ---------- Factures : une par client et par semaine, sauf les deux derniers jours ouvrés (livrés, pas encore facturés) ----------
  const config = new ConfigService();
  const audit = new AuditService(prisma);
  const files = new FilesService(prisma, new LocalStorageService(config));
  const invoices = new InvoicesService(prisma, audit, files, new SettingsService(prisma, audit), new MailService(config));
  const actor = { id: compta.id, role: compta.role, driverId: null, deviceId: null, ip: null };
  const cutoff = addDays(today(), -3);
  const groups = new Map<string, typeof created>();
  for (const m of created) {
    if (m.day.getTime() > cutoff.getTime()) continue; // livré récemment : à facturer
    const monday = addDays(m.day, -((m.day.getUTCDay() + 6) % 7));
    groups.set(`${m.client}|${iso(monday)}`, [...(groups.get(`${m.client}|${iso(monday)}`) ?? []), m]);
  }
  // Chaque facture est datée du lendemain de sa dernière livraison, comme une vraie facturation. Elles sont émises dans l'ordre des dates :
  // les numéros se suivent comme le calendrier, et le PDF porte la bonne date.
  const { first: firstDate, base } = await reopenSeedInvoice(files, actor);
  const dated = (day: Date) => new Date(Math.min(today().getTime(), Math.max(day.getTime(), firstDate?.getTime() ?? 0)));
  const toIssue: { day: Date; draft: () => Promise<{ id: string }>; client?: number }[] = [...groups.values()].map((group) => ({
    day: dated(addDays(group.reduce((last, m) => (m.day > last.day ? m : last), group[0]).day, 1)),
    client: group[0].client,
    draft: async () => {
      const draft = await invoices.createFromWaybills(group.map((g) => g.waybillId), actor);
      return invoices.update(draft.id, {
        lines: draft.lines.map((line) => ({ designation: line.designation, waybillId: line.waybillId!, quantity: 1, unitPriceHt: group.find((g) => g.waybillId === line.waybillId)!.price, vatRate: 20 })),
      }, actor);
    },
  }));
  // Une facture directe, sans lettre de voiture ni mission (« Non rattaché » à l'écran)
  toIssue.push({
    day: dated(addDays(today(), -4)),
    draft: () => invoices.create({ clientId: sid(103), lines: [{ designation: 'Stockage de palettes, forfait du mois', quantity: 1, unitPriceHt: 450, vatRate: 20 }] }, actor),
  });
  if (base) toIssue.push({ day: base.issueDate, draft: () => Promise.resolve({ id: base.id }) });

  const issuedIds: { id: string; client: number; issued: Date }[] = [];
  for (const { day, draft, client } of toIssue.sort((a, b) => a.day.getTime() - b.day.getTime())) {
    const { id } = await draft();
    await invoices.issue(id, actor, { on: day });
    if (client) issuedIds.push({ id, client, issued: day });
  }

  // Un avoir partiel et des règlements
  const first = issuedIds.find((i) => i.client === 103) ?? issuedIds[0];
  if (first) {
    const credit = await invoices.createCreditNote(first.id, { reason: 'Remise commerciale accordée', lines: [{ designation: 'Remise commerciale', quantity: 1, unitPriceHt: 60, vatRate: 20 }] }, actor);
    await invoices.issue(credit.id, actor, { on: dated(addDays(first.issued, 3)) });
  }
  // La Brasserie Nord paie à 7 jours, et tard : sa première facture reste impayée, la deuxième l'est à moitié (page « Relances »)
  const late = issuedIds.filter((i) => i.client === 102).map((i) => i.id);
  for (const [index, invoice] of issuedIds.entries()) {
    const full = await invoices.get(invoice.id);
    const share = late.includes(invoice.id) ? (['none', 'half'][late.indexOf(invoice.id)] ?? 'none') : ['all', 'half', 'none'][index % 3];
    if (share === 'none') continue;
    const amount = share === 'half' ? Number(full.totalTtc) / 2 : Number(full.totalTtc) - Number(full.creditedTtc);
    const paidOn = addDays(invoice.issued, 12).getTime() > today().getTime() ? today() : addDays(invoice.issued, 12);
    await invoices.addPayment(invoice.id, { amount: Math.round(amount * 100) / 100, paidOn: iso(paidOn), method: 'Virement' }, actor);
  }

  // ---------- Deux interventions chiffrées (coût HT saisi à la clôture) ----------
  const parc = await prisma.user.findUniqueOrThrow({ where: { email: 'parc@convoi.example' } });
  const karim = drivers.get('k.diallo@convoi.example')!;
  const t4521 = await prisma.truck.findUniqueOrThrow({ where: { code: 'T-4521' } });
  const closedAt = (days: number) => at(addDays(today(), -days), 16);
  if (!(await prisma.maintenanceRequest.count({ where: { id: sid(9201) } }))) {
    await prisma.maintenanceRequest.create({
      data: { id: sid(9201), truckId: t4521.id, description: 'Révision des freins et vidange', status: 'CLOSED', handledById: parc.id, resolution: 'Plaquettes et disques avant remplacés, vidange faite', costHtCents: eur(1240), createdAt: closedAt(8), closedAt: closedAt(6) },
    });
  }
  if (!(await prisma.breakdown.count({ where: { id: sid(9202) } }))) {
    await prisma.breakdown.create({
      data: { id: sid(9202), driverId: karim, truckId: t3310.id, category: 'PNEU', description: 'Pneu avant gauche éclaté sur l’autoroute', status: 'CLOSED', handledById: parc.id, resolution: 'Pneu remplacé sur place', costHtCents: eur(380), createdAt: closedAt(9), closedAt: closedAt(9) },
    });
  }

  // Une note de frais de parking validée (sans justificatif en démonstration) : ajoutée aux frais réels
  if (!(await prisma.expense.count({ where: { id: sid(9301) } }))) {
    await prisma.expense.create({
      data: { id: sid(9301), driverId: karim, category: 'PARKING', amountTtc: 28.5, vatAmount: 4.75, spentAt: addDays(today(), -5), comment: 'Parking sécurisé, Reims', status: 'APPROVED', decidedById: compta.id, decidedAt: addDays(today(), -4) },
    });
  }

  // Une seconde note sans TVA saisie : son HT est estimé (TTC / 1,2) et l'écran le signale
  if (!(await prisma.expense.count({ where: { id: sid(9302) } }))) {
    await prisma.expense.create({
      data: { id: sid(9302), driverId: karim, category: 'AUTRE', amountTtc: 36, spentAt: addDays(today(), -6), comment: 'Lavage de la citerne', status: 'APPROVED', decidedById: compta.id, decidedAt: addDays(today(), -5) },
    });
  }

  console.log(`Résultat de gestion : ${created.length} missions livrées, ${groups.size + 1} factures, un avoir, 2 interventions chiffrées.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
