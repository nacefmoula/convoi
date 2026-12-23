/**
 * Données de démonstration (fictives).
 * Relançable sans risque : chaque élément n'est créé que s'il n'existe pas,
 * et les modifications faites dans l'application ne sont jamais écrasées.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ConfigService } from '@nestjs/config';
import { DriverDocumentType, EquipmentCategory, EquipmentCondition, Prisma, PrismaClient, Role, VehicleDocumentType, VehicleStatus, WaybillPageKind } from '@prisma/client';
import { addDays, parisMidnight, today } from '../src/common/dates';
import { nextNumber } from '../src/common/numbering';
import { CRITERIA, addMonthsTo, globalScore, monthOf } from '../src/common/rating';
import { hashPassword } from '../src/common/password';
import { workingDays } from '../src/common/working-days';
import { PrismaService } from '../src/prisma/prisma.service';
import { AuditService } from '../src/modules/audit/audit.service';
import { MailService } from '../src/modules/billing/mail.service';
import { computeTotals } from '../src/modules/billing/totals';
import { FilesService } from '../src/modules/files/files.service';
import { LocalStorageService } from '../src/modules/files/storage.service';
import { InvoicesService } from '../src/modules/invoices/invoices.service';
import { COMPANY_DEFAULTS } from '../src/modules/settings/company';
import { SettingsService } from '../src/modules/settings/settings.service';
import { DEMO_SESSION_ID, DONE_SHARE, STEP_SECONDS, route } from '../src/modules/demo/trajet';
import { nextMissionReference } from '../src/modules/missions/reference';

const prisma = new PrismaClient() as PrismaService;
// DEMO_PASSWORD : mot de passe choisi pour une démo en ligne (./demarrer.sh --en-ligne)
const DEMO_PASSWORD = process.env.DEMO_PASSWORD || 'Demo1234!';
const CUSTOM_PASSWORD = DEMO_PASSWORD !== 'Demo1234!';

/** Identifiant fixe, pour retrouver les éléments d'un lancement à l'autre. */
const sid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** Date relative à aujourd'hui, pour que les alertes restent parlantes le jour de la démo. */
const inDays = (days: number) => addDays(today(), days);

const OFFICE = [
  { email: 'admin@convoi.example', role: Role.SUPER_ADMIN, firstName: 'Admin', lastName: 'Convoi' },
  { email: 'exploitation@convoi.example', role: Role.EXPLOITATION, firstName: 'Sophie', lastName: 'Bernard' },
  { email: 'rh@convoi.example', role: Role.RH, firstName: 'Julie', lastName: 'Moreau' },
  { email: 'parc@convoi.example', role: Role.PARC, firstName: 'Thierry', lastName: 'Faure' },
  { email: 'compta@convoi.example', role: Role.COMPTA, firstName: 'Nadia', lastName: 'Lambert' },
];

type Doc = [DriverDocumentType, number | null, string?]; // type, expire dans N jours, numéro

const DRIVERS: { email: string; firstName: string; lastName: string; phone: string; docs: Doc[] }[] = [
  {
    email: 'm.martin@convoi.example',
    firstName: 'Marc',
    lastName: 'Martin',
    phone: '06 00 00 00 01',
    docs: [
      ['PERMIS_CE', 870, '12AB34567'],
      ['CARTE_CONDUCTEUR', 12, 'F0000123456'],
      ['FIMO_CQC', -36, 'FI-2021-889'],
      ['VISITE_MEDICALE', 270],
    ],
  },
  {
    email: 'k.diallo@convoi.example',
    firstName: 'Karim',
    lastName: 'Diallo',
    phone: '06 00 00 00 02',
    docs: [['PERMIS_CE', 900], ['CARTE_CONDUCTEUR', 27], ['FIMO_CQC', 700], ['VISITE_MEDICALE', 400]],
  },
  {
    email: 'l.petit@convoi.example',
    firstName: 'Louis',
    lastName: 'Petit',
    phone: '06 00 00 00 03',
    docs: [['PERMIS_CE', 49], ['CARTE_CONDUCTEUR', 600], ['FIMO_CQC', 500], ['VISITE_MEDICALE', 320]],
  },
  {
    email: 's.roche@convoi.example',
    firstName: 'Sami',
    lastName: 'Roche',
    phone: '06 00 00 00 04',
    docs: [['PERMIS_CE', 1200], ['CARTE_CONDUCTEUR', 800], ['FCO', 90], ['VISITE_MEDICALE', 210]],
  },
  {
    email: 'p.garcia@convoi.example',
    firstName: 'Paul',
    lastName: 'Garcia',
    phone: '06 00 00 00 05',
    docs: [['PERMIS_CE', 1500], ['CARTE_CONDUCTEUR', 950], ['FIMO_CQC', 640], ['VISITE_MEDICALE', 25]],
  },
];

const TRUCKS = [
  { code: 'T-4521', plate: 'AB-123-CD', brand: 'Renault Trucks', model: 'T 480', mileageKm: 412380, nextMaintenanceKm: 420000 },
  { code: 'T-3310', plate: 'EF-456-GH', brand: 'DAF', model: 'XF 480', mileageKm: 268900, nextMaintenanceKm: 300000 },
  { code: 'T-2207', plate: 'IJ-789-KL', brand: 'Volvo', model: 'FH 500', mileageKm: 521040, nextMaintenanceKm: 540000 },
  { code: 'T-5102', plate: 'MN-012-PQ', brand: 'Scania', model: 'R 450', mileageKm: 98750, nextMaintenanceKm: 120000 },
  { code: 'T-1198', plate: 'QR-345-ST', brand: 'Mercedes-Benz', model: 'Actros 1845', mileageKm: 634200, nextMaintenanceKm: 640000, status: VehicleStatus.IN_MAINTENANCE },
];

const TRAILERS = [
  { code: 'R-1180', plate: 'BC-234-DE', kind: 'Semi tautliner', brand: 'Krone' },
  { code: 'R-1145', plate: 'FG-567-HJ', kind: 'Semi frigorifique', brand: 'Schmitz Cargobull' },
  { code: 'R-2042', plate: 'KL-890-MN', kind: 'Semi tautliner', brand: 'Schmitz Cargobull' },
  { code: 'R-3007', plate: 'PQ-123-RS', kind: 'Porte-conteneur', brand: 'Lecitrailer' },
  { code: 'R-1201', plate: 'TV-456-WX', kind: 'Semi benne', brand: 'Benalu' },
];

const CLIENTS = [
  { id: sid(101), name: 'Logistik Est', address: '12 rue des Entrepôts', postalCode: '21000', city: 'Dijon', contactName: 'Claire Vautrin', email: 'exploitation@logistik-est.example' },
  { id: sid(102), name: 'Brasserie Nord', address: '4 boulevard des Malteries', postalCode: '51100', city: 'Reims', contactName: 'Hugo Lemaire', email: 'transport@brasserie-nord.example', paymentTermsDays: 7 },
  { id: sid(103), name: 'Matériaux Rhône', address: '80 avenue de la Carrière', postalCode: '69007', city: 'Lyon', contactName: 'Inès Perrin', email: 'appro@materiaux-rhone.example' },
  { id: sid(104), name: 'Agro Alpes', address: '3 chemin des Silos', postalCode: '38000', city: 'Grenoble', contactName: 'Yann Morel', email: 'quai@agro-alpes.example' },
];

const checklist = (items: string[]) => items.map((label, i) => ({ code: `C${i + 1}`, label }));

const SETTINGS: Record<string, object> = {
  alertThresholds: [90, 60, 30, 7, 0],
  blockingDocuments: [], // aucun document ne bloque le démarrage par défaut
  ratingCoefficients: {
    PONCTUALITE: 2,
    CONDUITE_ECO: 1,
    TEMPS_TRAVAIL: 2,
    TEMPS_CONDUITE: 2,
    COMMUNICATION_CLIENT: 1,
    RELATION_ENTREPRISE: 1,
  },
  checklists: {
    truck: checklist(['Pneus et feux OK', 'Cabine propre', 'Niveaux vérifiés', 'Extincteur et gilet présents']),
    trailer: checklist(['Pneus et feux OK', 'Bâche et portes en bon état', 'Béquilles et attelage OK', 'Sangles présentes']),
  },
  company: COMPANY_DEFAULTS,
};

/** Instant relatif à aujourd'hui, à l'heure française donnée. */
const at = (days: number, hour: number) => new Date(parisMidnight(inDays(days)).getTime() + hour * 3_600_000);

/** Affectations, un conducteur en service sur la route Lyon → Dijon, et quelques missions. */
async function seedActivity() {
  const driverId = async (email: string) =>
    (await prisma.driver.findFirstOrThrow({ where: { user: { email } } })).id;
  const marc = await driverId('m.martin@convoi.example');
  const karim = await driverId('k.diallo@convoi.example');
  const sami = await driverId('s.roche@convoi.example');

  const assign = async (id: string, driver: string, truck: string, trailer: string, days: [number, number]) => {
    // Déjà créée : elle a pu être modifiée ou terminée dans l'application
    if (await prisma.assignment.count({ where: { id } })) return false;
    const data = {
      id,
      driverId: driver,
      truckId: (await prisma.truck.findUniqueOrThrow({ where: { code: truck } })).id,
      trailerId: (await prisma.trailer.findUniqueOrThrow({ where: { code: trailer } })).id,
      startAt: parisMidnight(inDays(days[0])),
      endAt: parisMidnight(inDays(days[1] + 1)),
      byOffice: true,
    };
    try {
      await prisma.assignment.create({ data });
      return true;
    } catch {
      // Le véhicule a été affecté autrement dans l'application : on n'y touche pas
      console.log(`Affectation de démonstration ignorée (${truck} déjà pris).`);
      return false;
    }
  };

  // Sami est en route : son trajet est recalé pour finir « maintenant » à chaque lancement
  const points = route();
  const done = Math.round(points.length * DONE_SHARE);
  const startedAt = new Date(Date.now() - (done - 1) * STEP_SECONDS * 1000);
  const session = await prisma.dutySession.findUnique({ where: { id: DEMO_SESSION_ID } });
  const positions = points.slice(0, done).map((point, i) => ({
    ...point,
    dutySessionId: DEMO_SESSION_ID,
    driverId: session?.driverId ?? sami,
    recordedAt: new Date(startedAt.getTime() + i * STEP_SECONDS * 1000),
  }));

  if (session?.status === 'ACTIVE') {
    await prisma.gpsPosition.deleteMany({ where: { dutySessionId: DEMO_SESSION_ID } });
    await prisma.dutySession.update({
      where: { id: DEMO_SESSION_ID },
      data: { startedAt, pausedAt: null, resumedAt: null },
    });
    await prisma.gpsPosition.createMany({ data: positions });
  } else if (!session && (await assign(sid(3001), sami, 'T-2207', 'R-2042', [-1, 3]))) {
    if (!(await prisma.dutySession.count({ where: { driverId: sami, status: { not: 'ENDED' } } }))) {
      const tablet = await prisma.device.upsert({
        where: { driverId_installationId: { driverId: sami, installationId: 'demo-tablette-cabine' } },
        update: {},
        create: { driverId: sami, installationId: 'demo-tablette-cabine', name: 'Tablette cabine (démo)', platform: 'ANDROID' },
      });
      await prisma.assignment.update({ where: { id: sid(3001) }, data: { status: 'ACTIVE' } });
      await prisma.dutySession.create({
        data: { id: DEMO_SESSION_ID, driverId: sami, assignmentId: sid(3001), deviceId: tablet.id, startedAt },
      });
      await prisma.gpsPosition.createMany({ data: positions });
    }
  }

  // Marc et Karim ont un véhicule mais n'ont pas démarré : état des lieux à faire (parcours de démonstration)
  await assign(sid(3004), marc, 'T-4521', 'R-1180', [0, 4]);
  await assign(sid(3003), karim, 'T-3310', 'R-1145', [0, 4]);

  // Contacts fictifs : numéros inventés de la plage réservée à la fiction (01 99 00 xx xx), jamais de vrais numéros
  const [lyon, dijon, reims, grenoble] = [
    { address: '80 avenue de la Carrière', city: 'Lyon', contact: 'Mme Garnier (quai 3)', phone: '01 99 00 12 01' },
    { address: '12 rue des Entrepôts', city: 'Dijon', contact: 'M. Lambert (réception)', phone: '01 99 00 12 02' },
    { address: '4 boulevard des Malteries', city: 'Reims', contact: 'Mme Roussel (accueil)', phone: '01 99 00 12 03' },
    { address: '3 chemin des Silos', city: 'Grenoble', contact: 'M. Perrin (silos)', phone: '01 99 00 12 04' },
  ];
  const arrival = new Date(startedAt.getTime() + points.length * STEP_SECONDS * 1000);
  const soon = new Date(Math.ceil(Date.now() / 1_800_000) * 1_800_000); // prochaine demi-heure
  const missions = [
    { n: 1, driverId: sami, client: 101, from: lyon, to: dijon, pickupAt: startedAt, deliveryAt: arrival, goods: 'Pièces industrielles (33 palettes)', weightKg: 18500, status: 'IN_PROGRESS' as const, startedAt, enRouteAt: startedAt, arrivedAt: startedAt, loadedAt: startedAt },
    { n: 2, driverId: marc, client: 102, from: lyon, to: reims, pickupAt: soon, deliveryAt: new Date(soon.getTime() + 6 * 3_600_000), goods: 'Fûts vides', weightKg: 9000, status: 'PLANNED' as const },
    { n: 3, driverId: karim, client: 104, from: grenoble, to: lyon, pickupAt: at(1, 7), deliveryAt: at(1, 10), goods: 'Céréales en big bags', weightKg: 22000, status: 'PLANNED' as const },
    { n: 4, driverId: null, client: 103, from: lyon, to: grenoble, pickupAt: at(2, 8), deliveryAt: at(2, 11), goods: 'Matériaux de construction', weightKg: 24000, status: 'DRAFT' as const },
    { n: 5, driverId: karim, client: 103, from: lyon, to: grenoble, pickupAt: at(-1, 8), deliveryAt: at(-1, 11), goods: 'Agrégats', weightKg: 25000, status: 'DELIVERED' as const, startedAt: at(-1, 8), deliveredAt: at(-1, 11) },
  ];
  for (const { n, client, from, to, ...mission } of missions) {
    const id = sid(3100 + n);
    if (await prisma.mission.count({ where: { id } })) continue;
    await prisma.$transaction(async (tx) => {
      await tx.mission.create({
        data: {
          ...mission,
          id,
          reference: await nextMissionReference(tx),
          clientId: sid(client),
          pickupAddress: from.address,
          pickupCity: from.city,
          pickupContactName: from.contact,
          pickupContactPhone: from.phone,
          deliveryAddress: to.address,
          deliveryCity: to.city,
          deliveryContactName: to.contact,
          deliveryContactPhone: to.phone,
        },
      });
    });
  }
}

/** Deux lettres de voiture à affecter, un devis envoyé et une facture émise avec sa lettre en annexe. */
async function seedBilling() {
  // Mêmes services que l'API : le PDF, le numéro et le journal sont ceux d'une vraie facture
  const config = new ConfigService();
  const audit = new AuditService(prisma);
  const files = new FilesService(prisma, new LocalStorageService(config));
  const invoices = new InvoicesService(prisma, audit, files, new SettingsService(prisma, audit), new MailService(config));
  const compta = await prisma.user.findUniqueOrThrow({ where: { email: 'compta@convoi.example' } });
  const actor = { id: compta.id, role: compta.role, driverId: null, deviceId: null, ip: null };

  type Scan = [WaybillPageKind, position: number, filename: string];
  const addWaybill = async (
    id: string,
    email: string,
    scans: Scan[],
    data: Omit<Prisma.WaybillUncheckedCreateInput, 'id' | 'driverId' | 'pages'>,
  ) => {
    if (await prisma.waybill.count({ where: { id } })) return;
    const driver = await prisma.driver.findFirstOrThrow({ where: { user: { email } } });
    await files.transaction({ ...actor, id: driver.userId }, async (tx, ops) => {
      const pages: { kind: WaybillPageKind; position: number; fileId: string }[] = [];
      for (const [kind, position, filename] of scans) {
        const buffer = readFileSync(join(__dirname, 'demo', filename));
        const fileId = await ops.add({ buffer, originalname: filename, size: buffer.length }, { ownerDriverId: driver.id });
        pages.push({ kind, position, fileId });
      }
      await tx.waybill.create({ data: { ...data, id, driverId: driver.id, pages: { create: pages } } });
    });
  };
  const missionId = async (n: number) =>
    (await prisma.mission.findUnique({ where: { id: sid(3100 + n) }, select: { id: true } }))?.id;

  // À affecter : celle de Sami (client repris de sa mission), et celle de Louis, avec réserve et sans mission
  await addWaybill(
    sid(4001),
    's.roche@convoi.example',
    [['DOCUMENT', 1, 'cmr-1051-1.jpg'], ['DOCUMENT', 2, 'cmr-1051-2.jpg'], ['CARGO', 1, 'chargement.jpg']],
    { number: '1051', missionId: await missionId(1), clientId: sid(101) },
  );
  await addWaybill(
    sid(4002),
    'l.petit@convoi.example',
    [['DOCUMENT', 1, 'cmr-1052-1.jpg'], ['DOCUMENT', 2, 'cmr-1052-2.jpg'], ['RESERVE', 1, 'reserve.jpg']],
    {
      number: '1052',
      clientHint: 'Brasserie Nord (Reims)',
      hasReserve: true,
      reserveReason: '2 palettes filmées abîmées à droite, cartons écrasés',
      scannedAt: at(-1, 16),
    },
  );

  // Livraison d'hier (Karim), déjà affectée et facturée
  await addWaybill(
    sid(4003),
    'k.diallo@convoi.example',
    [['DOCUMENT', 1, 'cmr-1050-1.jpg'], ['DOCUMENT', 2, 'cmr-1050-2.jpg']],
    {
      number: '1050',
      missionId: await missionId(5),
      clientId: sid(103),
      status: 'ASSIGNED',
      assignedById: compta.id,
      assignedAt: new Date(),
      scannedAt: at(-1, 11),
    },
  );
  if (!(await prisma.invoiceLine.count({ where: { waybillId: sid(4003) } }))) {
    const draft = await invoices.createFromWaybills([sid(4003)], actor);
    const [{ designation }] = draft.lines;
    await invoices.update(draft.id, {
      lines: [
        { designation, waybillId: sid(4003), quantity: 1, unitPriceHt: 420, vatRate: 20 },
        { designation: 'Attente au chargement', quantity: 2, unit: 'h', unitPriceHt: 45, vatRate: 20 },
      ],
    }, actor);
    await invoices.issue(draft.id, actor);
  }

  if (!(await prisma.quote.count({ where: { id: sid(5001) } }))) {
    const lines = [
      { designation: 'Transport Grenoble - Lyon, céréales en big bags (par voyage)', quantity: 4, unit: 'voyage', unitPriceHt: 390, vatRate: 20 },
      { designation: 'Immobilisation au-delà de 2 h de chargement', quantity: 3, unit: 'h', unitPriceHt: 45, vatRate: 20 },
    ];
    await prisma.$transaction(async (tx) =>
      tx.quote.create({
        data: {
          id: sid(5001),
          number: await nextNumber(tx, 'D'),
          clientId: sid(104),
          issueDate: today(),
          validUntil: inDays(30),
          status: 'SENT',
          notes: 'Prix hors surcharge carburant.',
          ...computeTotals(lines),
          lines: { create: lines.map((line, i) => ({ ...line, position: i + 1 })) },
        },
      }),
    );
  }
}

/** Messages déjà envoyés. Marc a tout lu : aucun message ne vient interrompre le parcours de démonstration. */
async function seedMessages() {
  const sender = await prisma.user.findUniqueOrThrow({ where: { email: 'exploitation@convoi.example' } });
  const drivers = await prisma.driver.findMany({ where: { status: 'ACTIVE' }, include: { user: true } });
  const minutes = (date: Date, n: number) => new Date(date.getTime() + n * 60_000);
  const add = async (id: string, createdAt: Date, subject: string, body: string, to: string[], read: string[]) => {
    if (await prisma.message.count({ where: { id } })) return;
    const receipts = drivers
      .filter((d) => to.includes(d.user.lastName))
      .map((d) => {
        const readAt = read.includes(d.user.lastName) ? minutes(createdAt, 2 + read.indexOf(d.user.lastName) * 7) : null;
        return { driverId: d.id, deliveredAt: readAt, readAt };
      });
    if (receipts.length) await prisma.message.create({ data: { id, senderId: sender.id, createdAt, subject, body, receipts: { create: receipts } } });
  };
  const all = DRIVERS.map((d) => d.lastName);
  await add(sid(6001), at(-1, 7), "Verglas sur l'A6", "Verglas signalé sur l'A6 entre Mâcon et Beaune. Réduisez votre vitesse et gardez vos distances.", all, ['Martin', 'Roche', 'Diallo']);
  await add(sid(6002), at(-1, 17), 'Document manquant', "Merci d'apporter votre nouveau permis au bureau avant vendredi.", ['Petit'], []);
}

/** 1er juin de la période de référence en cours. */
const leavePeriodStart = () => new Date(Date.UTC(today().getUTCFullYear() - (today().getUTCMonth() < 5 ? 1 : 0), 5, 1));

/** Congés de Marc déjà pris, un congé validé à venir (Paul) et une demande à traiter par la RH (Louis). */
async function seedLeaves() {
  const rh = await prisma.user.findUniqueOrThrow({ where: { email: 'rh@convoi.example' } });
  const add = async (id: string, email: string, from: Date, to: Date, data: Partial<Prisma.LeaveUncheckedCreateInput>) => {
    const driver = await prisma.driver.findFirst({ where: { user: { email } } });
    if (!driver || (await prisma.leave.count({ where: { id } }))) return;
    // Le conducteur a pu poser un autre congé dans l'application
    if (await prisma.leave.count({ where: { driverId: driver.id, startDate: { lte: to }, endDate: { gte: from } } })) return;
    const decision = data.status === 'APPROVED' ? { decidedById: rh.id, decidedAt: new Date() } : {};
    const period = { startDate: from, endDate: to, days: workingDays(from, to) };
    await prisma.leave.create({ data: { id, driverId: driver.id, type: 'CONGES_PAYES', ...period, ...decision, ...data } });
  };
  // Une semaine entière, du lundi au vendredi, pour éviter une période sans jour ouvré
  const week = (weeks: number) => {
    const monday = addDays(today(), weeks * 7 + ((8 - today().getUTCDay()) % 7));
    return [monday, addDays(monday, 4)] as const;
  };
  await add(sid(7001), 'm.martin@convoi.example', new Date('2026-08-03'), new Date('2026-08-14'), { status: 'APPROVED' });
  await add(sid(7002), 'p.garcia@convoi.example', ...week(0), { status: 'APPROVED' });
  await add(sid(7003), 'l.petit@convoi.example', ...week(0), { comment: 'Fêtes de fin d’année en famille' });
}

/** Notes de frais : une à valider (Karim), une à rembourser (Paul), une déjà remboursée (Marc). */
async function seedExpenses() {
  const files = new FilesService(prisma, new LocalStorageService(new ConfigService()));
  const compta = await prisma.user.findUniqueOrThrow({ where: { email: 'compta@convoi.example' } });
  const decided = { decidedById: compta.id, decidedAt: new Date() };
  const add = async (id: string, email: string, photo: string, days: number, data: Pick<Prisma.ExpenseUncheckedCreateInput, 'category' | 'amountTtc'> & Partial<Prisma.ExpenseUncheckedCreateInput>) => {
    const driver = await prisma.driver.findFirst({ where: { user: { email } } });
    if (!driver || (await prisma.expense.count({ where: { id } }))) return;
    const actor = { id: driver.userId, role: Role.CONDUCTEUR, driverId: driver.id, deviceId: null, ip: null };
    await files.transaction(actor, async (tx, ops) => {
      const buffer = readFileSync(join(__dirname, 'demo', photo));
      const receiptId = await ops.add({ buffer, originalname: photo, size: buffer.length }, { ownerDriverId: driver.id, imageOnly: true });
      await tx.expense.create({ data: { ...data, id, driverId: driver.id, spentAt: inDays(days), receiptId } });
    });
  };
  await add(sid(8001), 'k.diallo@convoi.example', 'ticket-peage.jpg', -1, { category: 'PEAGE', amountTtc: 38.4, comment: 'Badge télépéage en panne' });
  await add(sid(8002), 'p.garcia@convoi.example', 'ticket-repas.jpg', -2, { category: 'REPAS', amountTtc: 15.9, status: 'APPROVED', ...decided });
  await add(sid(8003), 'm.martin@convoi.example', 'ticket-repas.jpg', -9, { category: 'REPAS', amountTtc: 15.9, status: 'REIMBURSED', reimbursedAt: at(-3, 10), ...decided });
}

/** Le camion T-1198, déjà à l'atelier, et un petit défaut signalé sur une remorque. Ceux de Marc restent disponibles. */
async function seedRepairs() {
  const parc = await prisma.user.findUniqueOrThrow({ where: { email: 'parc@convoi.example' } });
  const paul = await prisma.driver.findFirst({ where: { user: { email: 'p.garcia@convoi.example' } } });
  const karim = await prisma.driver.findFirst({ where: { user: { email: 'k.diallo@convoi.example' } } });
  const truck = await prisma.truck.findUnique({ where: { code: 'T-1198' } });
  const trailer = await prisma.trailer.findUnique({ where: { code: 'R-1145' } });

  if (paul && truck?.status === 'IN_MAINTENANCE' && !(await prisma.breakdown.count({ where: { id: sid(9001) } }))) {
    const description = 'Voyant moteur allumé et perte de puissance en montée';
    const followed = { status: 'IN_PROGRESS' as const, handledById: parc.id, createdAt: at(-2, 15) };
    await prisma.breakdown.create({
      data: {
        ...followed, id: sid(9001), driverId: paul.id, truckId: truck.id, category: 'MOTEUR', description, immobilized: true,
        alert: { create: { ...followed, type: 'BREAKDOWN', title: 'Véhicule immobilisé — T-1198 : Moteur', description: `Paul Garcia : ${description}`, driverId: paul.id, truckId: truck.id } },
        maintenanceRequests: { create: { id: sid(9101), truckId: truck.id, description: 'Diagnostic moteur et remplacement du turbo', status: 'IN_PROGRESS', handledById: parc.id, createdAt: at(-1, 9) } },
      },
    });
  }
  if (karim && trailer && !(await prisma.maintenanceRequest.count({ where: { id: sid(9102) } }))) {
    const description = 'Joint de porte arrière abîmé, le froid s’échappe';
    await prisma.maintenanceRequest.create({
      data: {
        id: sid(9102), driverId: karim.id, trailerId: trailer.id, description, createdAt: at(-1, 18),
        alert: { create: { type: 'MAINTENANCE_REQUEST', title: 'Demande de maintenance — R-1145', description: `Karim Diallo : ${description}`, driverId: karim.id, createdAt: at(-1, 18) } },
      },
    });
  }
}

/** Date passée, relative à maintenant (jours et heure de la journée), pour un journal toujours récent le jour de la démo. */
const ago = (days: number, hour: number, minute = 0) => {
  const date = new Date(addDays(today(), -days));
  date.setUTCHours(hour - 1, minute, 0, 0); // heure de Paris approximative (UTC+1 en hiver)
  return date;
};

/** Notes RH fictives sur deux conducteurs (visibles de la RH et du SUPER_ADMIN seulement). */
async function seedNotes() {
  const rh = await prisma.user.findUniqueOrThrow({ where: { email: 'rh@convoi.example' } });
  const notes: [number, string, number, string][] = [
    [7001, 'm.martin@convoi.example', 12, "Entretien du mois : souhaite faire plus de longues distances à partir de mars. À revoir lors du bilan annuel."],
    [7002, 'm.martin@convoi.example', 3, "FIMO à renouveler avant la fin de l'année : formation à planifier avec l'organisme habituel."],
    [7003, 'k.diallo@convoi.example', 6, "Retour de congés : point d'accueil fait, aucun sujet particulier."],
  ];
  for (const [n, email, days, body] of notes) {
    const driver = await prisma.driver.findFirstOrThrow({ where: { user: { email } }, select: { id: true } });
    const createdAt = ago(days, 10);
    await prisma.driverNote.upsert({
      where: { id: sid(n) },
      update: {},
      create: { id: sid(n), driverId: driver.id, authorId: rh.id, body, createdAt, updatedAt: createdAt },
    });
  }
}

/**
 * Rendez-vous RH, avertissements et planification FCO de démonstration (fictifs, rejouables sans doublon).
 * Les envois passent par la messagerie : message confidentiel, lu ou non par le conducteur.
 */
async function seedHr() {
  const rh = await prisma.user.findUniqueOrThrow({ where: { email: 'rh@convoi.example' } });
  const driverId = async (email: string) => (await prisma.driver.findFirstOrThrow({ where: { user: { email } }, select: { id: true } })).id;
  const at = (days: number, hour: number) => new Date(inDays(days).getTime() + hour * 3_600_000); // heure UTC, proche de l'heure de Paris

  /** Message confidentiel du bureau RH, avec son accusé (null = pas encore lu). */
  const message = async (n: number, to: string, subject: string, body: string, sentDaysAgo: number, readDaysAgo: number | null) => {
    const driver = await driverId(to);
    const sent = ago(sentDaysAgo, 9);
    await prisma.message.upsert({
      where: { id: sid(n) },
      update: {},
      create: {
        id: sid(n), senderId: rh.id, subject, body, confidential: true, createdAt: sent,
        receipts: { create: [{ driverId: driver, deliveredAt: sent, readAt: readDaysAgo === null ? null : ago(readDaysAgo, 18) }] },
      },
    });
    return sid(n);
  };

  const appointments: [number, string, 'FCO' | 'MEDICAL' | 'EVALUATION' | 'OTHER', string, Date, string | null, string | null, 'PLANNED' | 'DONE' | 'ABSENT' | 'POSTPONED', number | null, number | null, Partial<Prisma.AppointmentUncheckedCreateInput>?][] = [
    // id, conducteur, nature, objet, date, lieu, notes, statut, envoyé il y a N jours, lu il y a N jours
    [7101, 'm.martin@convoi.example', 'FCO', 'Formation continue FCO', at(14, 7), 'Centre de formation de Bourgoin-Jallieu', 'Durée : 5 jours. Repas du midi pris en charge.', 'PLANNED', 2, null],
    [7102, 'p.garcia@convoi.example', 'MEDICAL', 'Visite médicale', at(20, 9), 'Médecine du travail, Villefranche-sur-Saône', null, 'PLANNED', 4, 3],
    [7103, 'k.diallo@convoi.example', 'EVALUATION', 'Entretien annuel', at(5, 13), 'Bureau RH', 'Prévoir 45 minutes.', 'PLANNED', null, null],
    [7104, 'l.petit@convoi.example', 'OTHER', "Point d'accueil", at(-10, 8), 'Bureau RH', null, 'DONE', 12, 12],
    // Échus : un « à clôturer » (date passée, toujours à venir), un absent, un reporté (remplacé par le 7108)
    [7105, 's.roche@convoi.example', 'EVALUATION', 'Entretien de suivi', at(-2, 13), 'Bureau RH', 'Bilan de fin de période d\'essai.', 'PLANNED', 6, 5],
    [7106, 'l.petit@convoi.example', 'EVALUATION', 'Entretien après avertissement', at(-6, 14), 'Bureau RH', null, 'ABSENT', 9, 8, { closedAt: at(-6, 16), closeNote: 'Ne s\'est pas présenté, injoignable ce jour-là.' }],
    [7107, 'k.diallo@convoi.example', 'MEDICAL', 'Visite médicale périodique', at(-8, 9), 'Médecine du travail, Villefranche-sur-Saône', null, 'POSTPONED', 14, 13, { closedAt: at(-9, 10), closeNote: 'Camion immobilisé ce jour-là.' }],
    [7108, 'k.diallo@convoi.example', 'MEDICAL', 'Visite médicale périodique', at(9, 9), 'Médecine du travail, Villefranche-sur-Saône', null, 'PLANNED', null, null, { postponedFromId: sid(7107) }],
  ];
  for (const [n, email, kind, subject, scheduledAt, location, notes, status, sentAgo, readAgo, extra] of appointments) {
    const driver = await driverId(email);
    const messageId = sentAgo === null ? null : await message(7300 + (n - 7100), email, `Rendez-vous : ${subject}`, `Rendez-vous : ${subject}.\n${location ?? ''}`, sentAgo, readAgo);
    await prisma.appointment.upsert({
      where: { id: sid(n) },
      update: {},
      create: {
        id: sid(n), driverId: driver, kind, status, subject, scheduledAt, location, notes, createdById: rh.id,
        messageId, sentAt: sentAgo === null ? null : ago(sentAgo, 9), doneAt: status === 'DONE' ? scheduledAt : null,
        createdAt: ago((sentAgo ?? 3) + 1, 9), updatedAt: ago(sentAgo ?? 3, 9), ...extra,
      },
    });
  }

  const warnings: [number, string, string, string | null, number, number | null, number | null, boolean][] = [
    // id, conducteur, motif, détail, faits il y a N jours, remis il y a N jours, envoyé il y a N jours (lu le lendemain), archivé
    [7201, 'l.petit@convoi.example', 'Retards répétés', 'Trois retards au chargement en novembre.', 30, 29, 29, false],
    [7202, 'k.diallo@convoi.example', 'Carte conducteur non insérée', "Contrôle routier : carte absente du lecteur pendant 40 minutes. Enregistré, pas encore envoyé.", 4, null, null, false],
    [7203, 'm.martin@convoi.example', 'Non-respect des consignes de sécurité', 'Gilet non porté sur un site client. Archivé après entretien.', 210, 209, 209, true],
  ];
  for (const [n, email, reason, description, daysAgo, handedAgo, sentAgo, archived] of warnings) {
    const driver = await driverId(email);
    const occurredAt = addDays(today(), -daysAgo);
    const messageId = sentAgo === null ? null : await message(7310 + (n - 7200), email, 'Avertissement', `Avertissement concernant les faits du ${occurredAt.toLocaleDateString('fr-FR', { timeZone: 'UTC' })} : ${reason}.`, sentAgo, sentAgo - 1);
    await prisma.warning.upsert({
      where: { id: sid(n) },
      update: {},
      create: {
        id: sid(n), driverId: driver, reason, description, occurredAt, documentHandedOn: handedAgo === null ? null : addDays(today(), -handedAgo), createdById: rh.id,
        messageId, sentAt: sentAgo === null ? null : ago(sentAgo, 9), archivedAt: archived ? ago(150, 10) : null, archivedById: archived ? rh.id : null,
        createdAt: ago(daysAgo - 1, 9), updatedAt: ago(sentAgo ?? daysAgo - 1, 9),
      },
    });
  }
}

/**
 * Notation mensuelle de démonstration : coefficients réglés, puis douze mois de notes fictives pour chaque conducteur (valeurs calculées,
 * sans hasard : le seed rejoué donne les mêmes notes). Ce mois-ci, trois conducteurs sont déjà notés, deux restent « à noter ».
 */
async function seedRatings() {
  const rh = await prisma.user.findUniqueOrThrow({ where: { email: 'rh@convoi.example' } });
  const coefficients = { PONCTUALITE: 2, CONDUITE_ECO: 1.5, TEMPS_TRAVAIL: 2, TEMPS_CONDUITE: 2, COMMUNICATION_CLIENT: 1, RELATION_ENTREPRISE: 1 };
  await prisma.appSetting.upsert({ where: { key: 'ratingCoefficients' }, update: {}, create: { key: 'ratingCoefficients', value: coefficients } });

  // Profil de chaque conducteur : notes de départ par critère (ordre de CRITERIA) et pente mensuelle
  const profiles: [string, number[], number, boolean][] = [
    ['s.roche@convoi.example', [9, 8.5, 9, 9, 9.5, 9], 0, true],
    ['m.martin@convoi.example', [8, 7.5, 8.5, 8, 7.5, 8], 0.05, true],
    ['p.garcia@convoi.example', [7, 7, 7.5, 7.5, 7, 7.5], 0.08, true],
    ['k.diallo@convoi.example', [7.5, 6, 7.5, 7, 8, 7], -0.03, false],
    ['l.petit@convoi.example', [4.5, 6, 6.5, 6, 6, 5], 0.2, false], // en progrès depuis son avertissement
  ];
  const comments: Record<string, string> = {
    's.roche@convoi.example': 'Toujours à l\'heure, très apprécié des clients.',
    'l.petit@convoi.example': 'Retards au chargement : point fait avec lui.',
  };
  const thisMonth = monthOf(today());
  for (const [driverIndex, [email, base, slope, ratedNow]] of profiles.entries()) {
    const driverId = (await prisma.driver.findFirstOrThrow({ where: { user: { email } }, select: { id: true } })).id;
    for (let delta = ratedNow ? 0 : -1; delta >= -12; delta--) {
      const month = addMonthsTo(thisMonth, delta);
      const step = 12 + delta; // 0 = il y a un an
      const scores = CRITERIA.map((criterion, i) => {
        const wobble = (((step * 7 + i * 3 + driverIndex * 5) % 5) - 2) * 0.5; // -1 à +1, par pas de 0,5
        const value = Math.min(10, Math.max(0, base[i] + slope * step + wobble * 0.5));
        return { criterion, score: Math.round(value * 2) / 2, coefficient: (coefficients as Record<string, number>)[criterion], comment: i === 0 && step === 11 ? comments[email] ?? null : null };
      });
      await prisma.monthlyRating.upsert({
        where: { driverId_month: { driverId, month } },
        update: {},
        create: {
          id: sid(7400 + driverIndex * 20 + step), driverId, month, globalScore: globalScore(scores), ratedById: rh.id,
          createdAt: addDays(month, 27), updatedAt: addDays(month, 27),
          scores: { create: scores },
        },
      });
    }
  }
}

/**
 * Matériels de démonstration : dix fiches, dont un extincteur au contrôle échu (alerte), deux contrôles à moins de 30 jours,
 * un matériel hors service et un transpalette non affecté. Dates relatives à aujourd'hui, identifiants fixes : le seed se rejoue sans doublon.
 */
async function seedEquipment() {
  const parc = await prisma.user.findUniqueOrThrow({ where: { email: 'parc@convoi.example' } });
  const files = new FilesService(prisma, new LocalStorageService(new ConfigService()));
  const actor = { id: parc.id, role: Role.PARC, driverId: null, deviceId: null, ip: null };
  type Item = {
    category: EquipmentCategory; name: string; serial?: string; boughtDays?: number; euros?: number; condition?: EquipmentCondition;
    every?: number; next?: number; notes?: string;
    on?: string; // code du camion (T-) ou de la remorque (R-)
    controlDays?: number; // dernier contrôle réalisé (jours par rapport à aujourd'hui)
    withFile?: boolean;
  };
  const items: Item[] = [
    { category: 'EXTINGUISHER', name: 'Extincteur à poudre ABC 6 kg', serial: 'EXT-4521-A', boughtDays: -700, euros: 89, every: 12, next: -12, on: 'T-4521', controlDays: -377, withFile: true, notes: 'Contrôle annuel à faire passer par le prestataire habituel' },
    { category: 'EXTINGUISHER', name: 'Extincteur à poudre ABC 6 kg', serial: 'EXT-3310-A', boughtDays: -500, euros: 89, every: 12, next: 18, on: 'T-3310', controlDays: -347 },
    { category: 'EXTINGUISHER', name: 'Extincteur à poudre ABC 2 kg', serial: 'EXT-1180-B', boughtDays: -200, euros: 45, condition: 'NEW', every: 12, next: 165, on: 'R-1180', controlDays: -200 },
    { category: 'STRAPS', name: 'Sangles à cliquet 5 t (lot de 10)', boughtDays: -90, euros: 240, condition: 'NEW', on: 'R-1180' },
    { category: 'STRAPS', name: 'Sangles à cliquet 5 t (lot de 8)', boughtDays: -900, euros: 190, condition: 'WORN', notes: 'Plusieurs sangles effilochées : à remplacer', on: 'R-2042' },
    { category: 'CHAINS', name: "Chaînes d'arrimage 8 mm (jeu de 4)", serial: 'CH-2207', boughtDays: -400, euros: 320, every: 12, next: 120, on: 'T-2207', controlDays: -245 },
    { category: 'PALLET_JACK', name: 'Transpalette manuel 2,5 t', serial: 'TP-1145', boughtDays: -600, euros: 280, every: 12, next: 45, on: 'R-1145', controlDays: -320 },
    { category: 'VEST', name: 'Gilets haute visibilité (lot de 6)', boughtDays: -60, euros: 36, condition: 'NEW', on: 'T-5102' },
    { category: 'PALLET_JACK', name: 'Transpalette électrique 1,5 t', serial: 'TPE-0007', boughtDays: -300, euros: 1450, every: 12, next: 25, controlDays: -340, notes: 'À l\'atelier, pas encore affecté' },
    { category: 'EXTINGUISHER', name: 'Extincteur à eau 6 l', serial: 'EXT-OLD-1', boughtDays: -2500, euros: 60, condition: 'OUT_OF_SERVICE', every: 12, next: -100, notes: 'Percuteur défectueux, retiré du service', on: '-T-1198' },
  ];
  for (const [i, item] of items.entries()) {
    const id = sid(7600 + i);
    if (await prisma.equipment.count({ where: { id } })) continue;
    // « -T-1198 » : affectation passée, déjà terminée (historique)
    const past = item.on?.startsWith('-') ? item.on.slice(1) : null;
    const code = past ?? item.on;
    const truck = code?.startsWith('T-') ? await prisma.truck.findUnique({ where: { code } }) : null;
    const trailer = code?.startsWith('R-') ? await prisma.trailer.findUnique({ where: { code } }) : null;
    await files.transaction(actor, async (tx, ops) => {
      await tx.equipment.create({
        data: {
          id, category: item.category, name: item.name, serialNumber: item.serial ?? null,
          purchasedAt: item.boughtDays === undefined ? null : inDays(item.boughtDays), valueCents: item.euros === undefined ? null : item.euros * 100,
          condition: item.condition ?? 'GOOD', notes: item.notes ?? null, controlEveryMonths: item.every ?? null,
          nextControlAt: item.next === undefined ? null : inDays(item.next),
        },
      });
      if (truck || trailer) {
        await tx.equipmentAssignment.create({
          data: {
            id: sid(7650 + i), equipmentId: id, truckId: truck?.id, trailerId: trailer?.id, assignedById: parc.id,
            startedAt: inDays(item.boughtDays !== undefined ? Math.max(item.boughtDays, -300) : -30),
            endedAt: past ? inDays(-100) : null, note: past ? 'Passé hors service' : null,
          },
        });
      }
      // L'extincteur échu a changé de camion : un historique à montrer
      if (i === 0) {
        const other = await tx.truck.findUnique({ where: { code: 'T-3310' } });
        await tx.equipmentAssignment.create({
          data: { id: sid(7690), equipmentId: id, truckId: other?.id, assignedById: parc.id, startedAt: inDays(-690), endedAt: inDays(-300), note: 'Remplacé sur T-3310 par un extincteur neuf' },
        });
      }
      if (item.controlDays !== undefined) {
        let fileId: string | undefined;
        if (item.withFile) {
          const buffer = readFileSync(join(__dirname, 'demo', 'controle-extincteur.pdf'));
          fileId = await ops.add({ buffer, originalname: 'controle-extincteur.pdf', size: buffer.length });
        }
        await tx.equipmentControl.create({
          data: {
            id: sid(7700 + i), equipmentId: id, performedAt: inDays(item.controlDays), nextControlAt: item.next === undefined ? null : inDays(item.next),
            note: item.withFile ? 'Conforme' : null, fileId, createdById: parc.id,
          },
        });
      }
    });
  }
}

/** Journal d'audit de démonstration : quelques semaines d'activité fictive pour que l'écran soit rempli (aucune position GPS). */
async function seedAuditLog() {
  const users = new Map((await prisma.user.findMany({ select: { id: true, email: true } })).map((u) => [u.email.split('@')[0], u.id]));
  type Row = [daysAgo: number, hour: number, who: string, action: string, entity: string, entityId: string | undefined, before: object | undefined, after: object | undefined];
  const rows: Row[] = [
    [20, 8, 'admin', 'LOGIN', 'User', undefined, undefined, undefined],
    [20, 9, 'admin', 'UPDATE', 'AppSetting', undefined, { rateLimit: 5 }, { rateLimit: 10 }],
    [19, 14, 'rh', 'UPDATE', 'Driver', undefined, { phone: '06 00 00 00 01' }, { phone: '06 00 00 00 11' }],
    [18, 10, 'parc', 'CREATE', 'Truck', undefined, undefined, { code: 'T-5102', plate: 'GH-512-JK', status: 'AVAILABLE' }],
    [18, 11, 'parc', 'CREATE', 'VehicleDocument', undefined, undefined, { type: 'ASSURANCE', expiresAt: '2027-06-30' }],
    [17, 9, 'compta', 'CREATE', 'Quote', undefined, undefined, { number: 'D-2026-0004', status: 'DRAFT' }],
    [17, 15, 'compta', 'UPDATE', 'Quote', undefined, { status: 'DRAFT' }, { status: 'SENT' }],
    [15, 8, 'exploitation', 'CREATE', 'Mission', undefined, undefined, { title: 'Lyon → Dijon', status: 'PLANNED' }],
    [15, 9, 'exploitation', 'UPDATE', 'Mission', undefined, { status: 'DRAFT' }, { status: 'PLANNED' }],
    [14, 16, 'exploitation', 'SEND', 'Message', undefined, undefined, { subject: 'Consignes de la semaine', recipients: 5 }],
    [13, 10, 'rh', 'UPDATE', 'Leave', undefined, { status: 'PENDING' }, { status: 'APPROVED' }],
    [12, 10, 'rh', 'CREATE', 'DriverNote', sid(7001), undefined, { body: '(note RH)' }],
    [11, 14, 'compta', 'UPDATE', 'Expense', undefined, { status: 'PENDING' }, { status: 'APPROVED' }],
    [10, 9, 'compta', 'CREATE', 'Invoice', undefined, undefined, { status: 'DRAFT' }],
    [10, 11, 'compta', 'UPDATE', 'Invoice', undefined, { status: 'DRAFT' }, { status: 'ISSUED', number: 'F-2026-0003' }],
    [9, 8, 'admin', 'LOGIN', 'User', undefined, undefined, undefined],
    [9, 9, 'admin', 'CREATE', 'User', undefined, undefined, { email: 'stagiaire@convoi.example', role: 'EXPLOITATION' }],
    [9, 9, 'admin', 'UPDATE', 'User', undefined, { isActive: true }, { isActive: false }],
    [8, 13, 'parc', 'UPDATE', 'MaintenanceRequest', undefined, { status: 'OPEN' }, { status: 'IN_PROGRESS' }],
    [7, 10, 'parc', 'UPDATE', 'Truck', undefined, { mileage: 411200 }, { mileage: 412380 }],
    [6, 10, 'rh', 'CREATE', 'DriverNote', sid(7003), undefined, { body: '(note RH)' }],
    [6, 15, 'exploitation', 'UPDATE', 'Waybill', undefined, { status: 'TO_ASSIGN' }, { status: 'ASSIGNED' }],
    [5, 9, 'compta', 'CREATE', 'Payment', undefined, undefined, { amount: '1800' }],
    [4, 11, 'compta', 'UPDATE', 'VehicleCostSheet', undefined, { monthlyRentCents: 185000 }, { monthlyRentCents: 189000 }],
    [3, 10, 'rh', 'CREATE', 'DriverNote', sid(7002), undefined, { body: '(note RH)' }],
    [3, 14, 'rh', 'CREATE', 'DriverDocument', undefined, undefined, { type: 'VISITE_MEDICALE', expiresAt: '2027-09-14' }],
    [2, 8, 'exploitation', 'UPDATE', 'Alert', undefined, { status: 'OPEN' }, { status: 'CLOSED' }],
    [2, 16, 'compta', 'DELETE', 'Invoice', undefined, { status: 'DRAFT' }, undefined],
    [1, 9, 'parc', 'DELETE', 'VehicleDocument', undefined, { type: 'AUTRE' }, undefined],
    [1, 10, 'admin', 'EXPORT', 'AuditLog', undefined, undefined, { lignes: 42 }],
    [0, 8, 'admin', 'LOGIN', 'User', undefined, undefined, undefined],
  ];
  for (const [i, [daysAgo, hour, who, action, entity, entityId, before, after]] of rows.entries()) {
    await prisma.auditLog.upsert({
      where: { id: sid(8000 + i) },
      update: {},
      create: {
        id: sid(8000 + i),
        userId: users.get(who) ?? null,
        action,
        entity,
        entityId,
        before,
        after,
        ip: `192.168.1.${20 + (i % 6)}`,
        createdAt: ago(daysAgo, hour, (i * 7) % 60),
      },
    });
  }
}

async function main() {
  const passwordHash = await hashPassword(DEMO_PASSWORD);

  for (const user of OFFICE) {
    await prisma.user.upsert({ where: { email: user.email }, update: CUSTOM_PASSWORD ? { passwordHash } : {}, create: { ...user, passwordHash } });
  }

  for (const [i, { docs, email, firstName, lastName, phone }] of DRIVERS.entries()) {
    const { driver } = await prisma.user.upsert({
      where: { email },
      // Mot de passe personnalisé : il remplace aussi celui d'une base déjà créée avec le mot de passe par défaut
      update: CUSTOM_PASSWORD ? { passwordHash } : {},
      create: {
        email,
        firstName,
        lastName,
        phone,
        passwordHash,
        role: Role.CONDUCTEUR,
        driver: {
          create: {
            employeeNo: `Convoi-${String(i + 1).padStart(3, '0')}`,
            hiredAt: new Date('2025-03-03'),
            contractType: 'CDI',
            // Solde repris du bulletin de paie au début de la période de référence en cours
            leaveOpeningDays: 14,
            leaveOpeningOn: leavePeriodStart(),
            leaveOpeningUnit: 'OUVRABLES',
          },
        },
      },
      select: { driver: { select: { id: true } } },
    });
    if (!driver) continue;

    for (const [j, [type, days, number]] of docs.entries()) {
      const id = sid(1000 + i * 10 + j);
      const expiresAt = days === null ? null : inDays(days);
      await prisma.driverDocument.upsert({
        where: { id },
        update: {},
        create: { id, driverId: driver.id, type, number, expiresAt },
      });
    }
  }

  for (const truck of TRUCKS) {
    await prisma.truck.upsert({ where: { code: truck.code }, update: {}, create: truck });
  }
  for (const trailer of TRAILERS) {
    await prisma.trailer.upsert({ where: { code: trailer.code }, update: {}, create: trailer });
  }

  const t4521 = await prisma.truck.findUniqueOrThrow({ where: { code: 'T-4521' } });
  const vehicleDocs: [VehicleDocumentType, number | null][] = [
    ['CARTE_GRISE', null],
    ['ASSURANCE', 200],
    ['CONTROLE_TECHNIQUE', 40],
    ['TACHYGRAPHE', 300],
  ];
  for (const [i, [type, days]] of vehicleDocs.entries()) {
    const id = sid(2000 + i);
    const expiresAt = days === null ? null : inDays(days);
    await prisma.vehicleDocument.upsert({
      where: { id },
      update: {},
      create: { id, truckId: t4521.id, type, expiresAt },
    });
  }

  for (const client of CLIENTS) {
    await prisma.client.upsert({ where: { id: client.id }, update: {}, create: client });
  }
  await prisma.contract.upsert({
    where: { number: 'CT-2026-04' },
    update: {},
    create: { number: 'CT-2026-04', clientId: sid(101), label: 'Transports réguliers Lyon - Dijon', startDate: new Date('2026-01-01') },
  });

  for (const [key, value] of Object.entries(SETTINGS)) {
    await prisma.appSetting.upsert({ where: { key }, update: {}, create: { key, value } });
  }

  await seedActivity();
  await seedBilling();
  await seedMessages();
  await seedLeaves();
  await seedExpenses();
  await seedRepairs();
  await seedNotes();
  await seedHr();
  await seedRatings();
  await seedEquipment();
  await seedAuditLog();

  console.log(`Données de démonstration prêtes (mot de passe des comptes : ${CUSTOM_PASSWORD ? 'celui de DEMO_PASSWORD' : DEMO_PASSWORD}).`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
