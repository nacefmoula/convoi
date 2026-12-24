// Durées de conservation des données personnelles : réglages, valeurs par défaut et effacement automatique (fonctions sans Nest, testées seules).
import { Prisma, PrismaClient } from '@prisma/client';
import { IsInt, Max, Min } from 'class-validator';
import { addDays } from '../../common/dates';
import { addMonths } from '../../common/lease';
import { RETENTION_DAYS } from '../gps/purge';

export interface RetentionSettings {
  /** Journal d'audit : qui a fait quoi, et quand. */
  auditMonths: number;
  /** Connexions et adresses IP. Au moins 4 mois : le blocage des connexions reconnaît une adresse habituelle sur 90 jours. */
  connectionMonths: number;
  /** Position d'un SOS, après sa clôture (l'assurance peut en avoir besoin). */
  sosPositionMonths: number;
  /** Conducteur parti : en dessous, ses données servent encore (paie, litiges) et l'anonymisation demande une confirmation de plus. */
  departedDriverMonths: number;
}

/** Valeurs prudentes, à valider avec un conseil en protection des données. */
export const RETENTION_DEFAULTS: RetentionSettings = { auditMonths: 60, connectionMonths: 12, sosPositionMonths: 12, departedDriverMonths: 60 };

export class RetentionDto implements RetentionSettings {
  @IsInt() @Min(12) @Max(120) auditMonths: number;
  @IsInt() @Min(4) @Max(36) connectionMonths: number;
  @IsInt() @Min(2) @Max(60) sosPositionMonths: number;
  @IsInt() @Min(0) @Max(120) departedDriverMonths: number;
}

/**
 * Efface ce qui a dépassé sa durée. Le journal garde seulement des nombres : y recopier ce qu'on efface reviendrait à le conserver.
 * Les positions GPS du service ont leur propre purge (`gps/purge.ts`, 60 jours).
 */
export async function purgePersonalData(prisma: PrismaClient, settings: RetentionSettings, now = new Date()) {
  const before = (months: number) => addMonths(now, -months);
  const connections = before(settings.connectionMonths);
  const noPosition = { latitude: null, longitude: null };
  const positioned: Prisma.AlertWhereInput = { OR: [{ latitude: { not: null } }, { longitude: { not: null } }] };
  const [journal, logins, addresses, sos, lost] = await prisma.$transaction([
    prisma.auditLog.deleteMany({ where: { createdAt: { lt: before(settings.auditMonths) } } }),
    prisma.auditLog.deleteMany({ where: { action: { in: ['LOGIN', 'LOGIN_BLOCKED'] }, createdAt: { lt: connections } } }),
    prisma.auditLog.updateMany({ where: { ip: { not: null }, createdAt: { lt: connections } }, data: { ip: null } }),
    prisma.alert.updateMany({ where: { type: 'SOS', closedAt: { lt: before(settings.sosPositionMonths) }, ...positioned }, data: noPosition }),
    // « GPS coupé » : une position du service comme les autres
    prisma.alert.updateMany({ where: { type: 'GPS_LOST', createdAt: { lt: addDays(now, -RETENTION_DAYS) }, ...positioned }, data: noPosition }),
  ]);
  await prisma.session.deleteMany({ where: { expiresAt: { lt: now } } }); // sessions éteintes : rien à garder, rien à compter
  const counts = { journal: journal.count, connexions: logins.count, adressesIp: addresses.count, positionsSos: sos.count, positionsGpsCoupe: lost.count };
  if (Object.values(counts).some((n) => n > 0)) await prisma.auditLog.create({ data: { action: 'DELETE', entity: 'PersonalData', after: counts } });
  return counts;
}
