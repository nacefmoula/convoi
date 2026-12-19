import { AlertType, DriverDocumentType, Prisma, VehicleDocumentType } from '@prisma/client';
import { daysBetween, formatDay, today } from '../../common/dates';
import { Thresholds, alertThreshold } from '../../common/expiry';
import { EQUIPMENT_THRESHOLDS } from '../../common/equipment';
import { LEASE_THRESHOLDS, leaseEnd } from '../../common/lease';
import { PrismaService } from '../../prisma/prisma.service';

export const DRIVER_DOCUMENT_LABELS: Record<DriverDocumentType, string> = {
  PERMIS_CE: 'Permis C+E',
  CARTE_CONDUCTEUR: 'Carte conducteur',
  FIMO_CQC: 'FIMO / CQC',
  FCO: 'FCO',
  VISITE_MEDICALE: 'Visite médicale',
  AUTRE: 'Document',
};

export const VEHICLE_DOCUMENT_LABELS: Record<VehicleDocumentType, string> = {
  CARTE_GRISE: 'Carte grise',
  ASSURANCE: 'Assurance',
  CONTROLE_TECHNIQUE: 'Contrôle technique',
  TACHYGRAPHE: 'Tachygraphe',
  CONTRAT_LOCATION: 'Contrat de location',
  ECHEANCIER_LOCATION: 'Échéancier de location',
  AVENANT_LOCATION: 'Avenant au contrat',
  AUTRE: 'Document',
};

export type WantedAlert = Prisma.AlertUncheckedCreateInput & { dedupeKey: string };

/**
 * Alertes qui devraient être ouvertes aujourd'hui : une par document, au palier atteint.
 * La clé contient la date d'échéance, pour alerter de nouveau si elle est corrigée.
 */
export async function wantedExpiryAlerts(prisma: PrismaService, thresholds: Thresholds): Promise<WantedAlert[]> {
  const now = today();
  const wanted: WantedAlert[] = [];
  const add = (prefix: string, expiresAt: Date, data: Omit<WantedAlert, 'dedupeKey' | 'thresholdDays'>, type?: string) => {
    const thresholdDays = alertThreshold(daysBetween(now, expiresAt), thresholds, type);
    if (thresholdDays === null) return;
    const dedupeKey = `${prefix}:${expiresAt.toISOString().slice(0, 10)}:${thresholdDays}`;
    wanted.push({ ...data, thresholdDays, dedupeKey });
  };

  const driverDocuments = await prisma.driverDocument.findMany({
    where: { archivedAt: null, expiresAt: { not: null }, driver: { status: { not: 'LEFT' } } },
    include: { driver: { select: { user: { select: { firstName: true, lastName: true } } } } },
  });
  for (const doc of driverDocuments) {
    const { firstName, lastName } = doc.driver.user;
    add(`driverDocument:${doc.id}`, doc.expiresAt!, {
      type: AlertType.DRIVER_DOCUMENT,
      title: `${DRIVER_DOCUMENT_LABELS[doc.type]} — ${firstName} ${lastName} : échéance le ${formatDay(doc.expiresAt!)}`,
      description: doc.type === 'FIMO_CQC' || doc.type === 'FCO' ? 'Formation FCO à planifier' : null,
      driverId: doc.driverId,
      driverDocumentId: doc.id,
    }, doc.type);
  }

  const vehicleDocuments = await prisma.vehicleDocument.findMany({
    where: {
      archivedAt: null,
      expiresAt: { not: null },
      OR: [{ truck: { status: { not: 'RETIRED' } } }, { trailer: { status: { not: 'RETIRED' } } }],
    },
    include: { truck: { select: { code: true } }, trailer: { select: { code: true } } },
  });
  for (const doc of vehicleDocuments) {
    const code = doc.truck?.code ?? doc.trailer?.code;
    add(`vehicleDocument:${doc.id}`, doc.expiresAt!, {
      type: AlertType.VEHICLE_DOCUMENT,
      title: `${VEHICLE_DOCUMENT_LABELS[doc.type]} — ${code} : échéance le ${formatDay(doc.expiresAt!)}`,
      vehicleDocumentId: doc.id,
    });
  }

  // Fins de contrat LLD / LOA : J-90 et J-30, puis à l'échéance et au-delà tant que le contrat n'est pas clos ou le véhicule retiré
  const sheets = await prisma.vehicleCostSheet.findMany({
    where: {
      holding: { in: ['LLD', 'LOA'] },
      leaseOutcome: null,
      OR: [{ truck: { status: { not: 'RETIRED' } } }, { trailer: { status: { not: 'RETIRED' } } }],
    },
    include: { truck: { select: { code: true } }, trailer: { select: { code: true } } },
  });
  for (const sheet of sheets) {
    const end = leaseEnd(sheet);
    if (!end) continue;
    const alertAt = alertThreshold(daysBetween(now, end), LEASE_THRESHOLDS);
    if (alertAt === null) continue;
    const code = sheet.truck?.code ?? sheet.trailer?.code;
    wanted.push({
      type: AlertType.LEASE_END,
      title: `Fin de contrat ${sheet.holding} — ${code} : échéance le ${formatDay(end)}`,
      description: sheet.lessor ? `Organisme : ${sheet.lessor}` : null,
      costSheetId: sheet.id,
      thresholdDays: alertAt,
      dedupeKey: `lease:${sheet.id}:${end.toISOString().slice(0, 10)}:${alertAt}`,
    });
  }

  // Contrôles périodiques des matériels : J-30, puis échus tant que le contrôle n'est pas enregistré (hors service : plus d'alerte)
  const equipment = await prisma.equipment.findMany({ where: { nextControlAt: { not: null }, condition: { not: 'OUT_OF_SERVICE' } } });
  for (const item of equipment) {
    const due = item.nextControlAt!;
    const alertAt = alertThreshold(daysBetween(now, due), EQUIPMENT_THRESHOLDS);
    if (alertAt === null) continue;
    wanted.push({
      type: AlertType.EQUIPMENT_CONTROL,
      title: `Contrôle périodique — ${item.name}${item.serialNumber ? ` n° ${item.serialNumber}` : ''} : échéance le ${formatDay(due)}`,
      equipmentId: item.id,
      thresholdDays: alertAt,
      dedupeKey: `equipment:${item.id}:${due.toISOString().slice(0, 10)}:${alertAt}`,
    });
  }
  return wanted;
}
