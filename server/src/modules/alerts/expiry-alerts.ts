import { AlertType, DriverDocumentType, Prisma, VehicleDocumentType } from '@prisma/client';
import { daysBetween, formatDay, today } from '../../common/dates';
import { alertThreshold } from '../../common/expiry';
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
  AUTRE: 'Document',
};

export type WantedAlert = Prisma.AlertUncheckedCreateInput & { dedupeKey: string };

/**
 * Alertes qui devraient être ouvertes aujourd'hui : une par document, au palier atteint.
 * La clé contient la date d'échéance, pour alerter de nouveau si elle est corrigée.
 */
export async function wantedExpiryAlerts(prisma: PrismaService, thresholds: number[]): Promise<WantedAlert[]> {
  const now = today();
  const wanted: WantedAlert[] = [];
  const add = (prefix: string, expiresAt: Date, data: Omit<WantedAlert, 'dedupeKey' | 'thresholdDays'>) => {
    const thresholdDays = alertThreshold(daysBetween(now, expiresAt), thresholds);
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
    });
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
  return wanted;
}
