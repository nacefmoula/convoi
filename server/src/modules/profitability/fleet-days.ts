// Quand chaque camion fait partie du parc, en jours de Paris (AAAA-MM-JJ, qui se comparent comme du texte).
import { addDays, parisDay } from '../../common/dates';
import { PrismaService } from '../../prisma/prisma.service';

export interface FleetWindow {
  id: string;
  createdOn: string;
  /** Premier signe de lui : création de sa fiche, mission, affectation ou début du contrat. */
  from: string;
  /** Dernier jour dans le parc (null : il y est toujours) : veille du retrait, ou fin du contrat s'il a été restitué. */
  to: string | null;
  /** Premier jour où il est « Retiré » (null : il ne l'est pas). */
  retiredOn: string | null;
}

const utcDay = (date: Date) => date.toISOString().slice(0, 10);
const earliest = (days: string[]) => days.reduce<string | undefined>((first, day) => (first === undefined || day < first ? day : first), undefined);

/** En dehors de ces jours, un camion sans activité n'est pas « à l'arrêt » : il n'est pas là. */
export async function fleetWindows(prisma: PrismaService): Promise<Map<string, FleetWindow>> {
  const [trucks, missions, assignments] = await Promise.all([
    prisma.truck.findMany({
      select: { id: true, status: true, retiredOn: true, updatedAt: true, createdAt: true, costSheet: { select: { active: true, rentStartDate: true, leaseEndedOn: true } } },
    }),
    prisma.mission.groupBy({ by: ['truckId'], where: { truckId: { not: null }, status: { in: ['IN_PROGRESS', 'DELIVERED'] } }, _min: { pickupAt: true } }),
    prisma.assignment.groupBy({ by: ['truckId'], where: { status: { not: 'CANCELLED' } }, _min: { startAt: true } }),
  ]);
  const mission = new Map(missions.map((m) => [m.truckId, m._min.pickupAt]));
  const assignment = new Map(assignments.map((a) => [a.truckId, a._min.startAt]));
  return new Map(trucks.map((t) => {
    const createdOn = parisDay(t.createdAt);
    const days = [createdOn, ...[mission.get(t.id), assignment.get(t.id)].flatMap((d) => (d ? [parisDay(d)] : []))];
    if (t.costSheet?.rentStartDate) days.push(utcDay(t.costSheet.rentStartDate));
    // Sans date de retrait (donnée saisie hors de l'application), la dernière modification en tient lieu
    const retiredOn = t.status !== 'RETIRED' ? null : t.retiredOn ? utcDay(t.retiredOn) : parisDay(t.updatedAt);
    const ends = [
      retiredOn && utcDay(addDays(new Date(`${retiredOn}T00:00:00Z`), -1)),
      t.costSheet && !t.costSheet.active && t.costSheet.leaseEndedOn && utcDay(t.costSheet.leaseEndedOn),
    ].flatMap((d) => (d ? [d] : []));
    return [t.id, { id: t.id, createdOn, from: earliest(days)!, to: earliest(ends) ?? null, retiredOn }];
  }));
}

/**
 * Nombre de camions entre lesquels se partagent les frais de structure ce jour-là. Un camion acheté ou retiré plus tard ne change donc plus
 * les mois déjà écoulés. Avant la saisie du tout premier camion, le parc est celui de ce jour de saisie (missions reprises après coup).
 */
export function trucksSharingStructure(fleet: Iterable<FleetWindow>, day: string): number {
  const all = [...fleet];
  const start = earliest(all.map((t) => t.createdOn));
  const on = start && day < start ? start : day;
  return all.filter((t) => t.from <= on && (!t.retiredOn || on < t.retiredOn)).length;
}
