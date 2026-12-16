import { PrismaClient } from '@prisma/client';
import { addDays } from '../../common/dates';

export const RETENTION_DAYS = 60;

/**
 * Supprime les positions de plus de 60 jours. Le journal ne garde que leur nombre :
 * y copier les positions reviendrait à les conserver.
 */
export async function purgeOldPositions(prisma: PrismaClient, now = new Date()): Promise<number> {
  const before = addDays(now, -RETENTION_DAYS);
  const { count } = await prisma.gpsPosition.deleteMany({ where: { recordedAt: { lt: before } } });
  if (count) {
    await prisma.auditLog.create({
      data: { action: 'DELETE', entity: 'GpsPosition', after: { count, anterieuresAu: before.toISOString() } },
    });
  }
  return count;
}
