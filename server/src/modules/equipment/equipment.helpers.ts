import { Prisma } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { daysBetween, today } from '../../common/dates';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';

/**
 * Véhicule passé en « Retiré » : ses matériels sont détachés (affectations closes, matériels non affectés), chaque fermeture écrite dans le journal.
 * À appeler dans la transaction qui retire le véhicule. Renvoie le nombre de matériels détachés.
 */
export async function detachEquipment(
  tx: Prisma.TransactionClient,
  audit: AuditService,
  vehicle: { truckId: string } | { trailerId: string },
  actor: AuthUser,
): Promise<number> {
  const open = await tx.equipmentAssignment.findMany({ where: { ...vehicle, endedAt: null } });
  for (const before of open) {
    const after = await tx.equipmentAssignment.update({ where: { id: before.id }, data: { endedAt: new Date(), note: 'Véhicule retiré du parc' } });
    await audit.log({ actor, action: 'UPDATE', entity: 'EquipmentAssignment', entityId: before.id, before, after }, tx);
  }
  return open.length;
}

export interface EquipmentWarning {
  id: string;
  name: string;
  category: string;
  vehicleCode: string;
  nextControlAt: Date;
  daysOverdue: number;
}

/**
 * Matériels au contrôle échu qui sont sur ces camions ou remorques (hors service exclus). Sert d'avertissement non bloquant
 * pour une affectation : « Contrôle échu : extincteur ».
 */
export async function overdueEquipment(prisma: PrismaService, truckIds: string[], trailerIds: string[]) {
  const now = today();
  const rows = truckIds.length || trailerIds.length
    ? await prisma.equipmentAssignment.findMany({
      where: {
        endedAt: null,
        OR: [{ truckId: { in: truckIds } }, { trailerId: { in: trailerIds } }],
        equipment: { condition: { not: 'OUT_OF_SERVICE' }, nextControlAt: { lt: now } },
      },
      select: { truckId: true, trailerId: true, truck: { select: { code: true } }, trailer: { select: { code: true } }, equipment: { select: { id: true, name: true, category: true, nextControlAt: true } } },
      orderBy: { equipment: { nextControlAt: 'asc' } },
    })
    : [];
  const byVehicle = new Map<string, EquipmentWarning[]>();
  for (const row of rows) {
    const key = row.truckId ?? row.trailerId!;
    const list = byVehicle.get(key) ?? [];
    list.push({ id: row.equipment.id, name: row.equipment.name, category: row.equipment.category, vehicleCode: (row.truck ?? row.trailer)!.code, nextControlAt: row.equipment.nextControlAt!, daysOverdue: daysBetween(row.equipment.nextControlAt!, now) });
    byVehicle.set(key, list);
  }
  return byVehicle;
}
