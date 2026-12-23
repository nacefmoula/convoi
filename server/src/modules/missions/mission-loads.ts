// Chargement d'une mission (seule ou groupée) : mètres de plancher, longueur utile de la remorque et taux de remplissage.
import { Prisma } from '@prisma/client';
import { STANDARD_LENGTH_M, fillRate, toCentimeters } from '../../common/loading';

type Loaded = { id: string; driverId: string | null; pickupAt: Date; truckId: string | null; trailerId: string | null; loadingMeters: Prisma.Decimal | null; loadGroupId: string | null };

export const GROUP_MISSION = {
  id: true, reference: true, status: true, driverId: true, pickupAt: true, truckId: true, trailerId: true, loadingMeters: true, loadGroupId: true,
  pickupCity: true, deliveryCity: true, client: { select: { name: true } },
} satisfies Prisma.MissionSelect;

export interface MissionLoad {
  /** Mètres de plancher de tout le chargement (les missions renseignées). */
  totalMeters: number;
  /** Au moins une mission du groupe n'a pas de mètres de plancher. */
  incomplete: boolean;
  capacityMeters: number;
  /** Remorque pas encore connue : longueur d'une semi standard. */
  assumedCapacity: boolean;
  trailerCode: string | null;
  fillPercent: number;
  over: boolean;
  group: null | { id: string; reference: string; missions: { id: string; reference: string; status: string; client: string; route: string; loadingMeters: number | null }[] };
  warnings: string[];
}

const meters = (cm: number) => `${(cm / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} m`;

/** Remplissage de chaque mission. Rien n'est renvoyé pour une mission sans mètres de plancher ni groupe. */
export async function missionLoads(db: Prisma.TransactionClient, missions: Loaded[]): Promise<Map<string, MissionLoad>> {
  const concerned = missions.filter((m) => m.loadingMeters !== null || m.loadGroupId);
  const result = new Map<string, MissionLoad>();
  if (!concerned.length) return result;

  const groupIds = [...new Set(concerned.flatMap((m) => m.loadGroupId ?? []))];
  const groups = new Map(
    (await db.loadGroup.findMany({
      where: { id: { in: groupIds } },
      include: { missions: { where: { status: { not: 'CANCELLED' } }, select: GROUP_MISSION, orderBy: { reference: 'asc' } } },
    })).map((g) => [g.id, g]),
  );
  const everyone: Loaded[] = [...concerned, ...[...groups.values()].flatMap((g) => g.missions)];
  const [assignments, trailers] = await Promise.all([
    db.assignment.findMany({
      where: { status: { not: 'CANCELLED' }, driverId: { in: [...new Set(everyone.flatMap((m) => m.driverId ?? []))] } },
      select: { driverId: true, startAt: true, endAt: true, trailerId: true },
      orderBy: { startAt: 'desc' },
    }),
    db.trailer.findMany({ select: { id: true, code: true, usefulLengthM: true } }),
  ]);
  const trailerById = new Map(trailers.map((t) => [t.id, t]));
  // Remorque figée à la livraison, sinon celle de l'affectation du conducteur au moment de l'enlèvement
  const trailerOf = (m: Loaded) =>
    trailerById.get(m.trailerId ?? assignments.find((a) => a.driverId === m.driverId && a.startAt <= m.pickupAt && a.endAt >= m.pickupAt)?.trailerId ?? '');

  for (const mission of concerned) {
    const group = mission.loadGroupId ? groups.get(mission.loadGroupId) : undefined;
    const members: Loaded[] = group?.missions ?? [mission];
    const cm = members.map((m) => toCentimeters(m.loadingMeters));
    const total = cm.reduce<number>((sum, v) => sum + (v ?? 0), 0);
    const incomplete = cm.some((v) => v === null);
    const trailer = trailerOf(mission) ?? members.map(trailerOf).find(Boolean);
    const capacity = toCentimeters(trailer?.usefulLengthM ?? STANDARD_LENGTH_M)!;
    const { percent, over } = fillRate(total, capacity);
    const warnings: string[] = [];
    if (over) warnings.push(`Capacité dépassée : ${meters(total)} de plancher pour ${meters(capacity)} utiles${trailer ? ` (remorque ${trailer.code})` : ''}.`);
    if (new Set(members.flatMap((m) => m.truckId ?? [])).size > 1) warnings.push('Missions livrées avec des camions différents : ce n’est plus un seul trajet. Dégroupez-les, ou corrigez le camion.');
    if (group && incomplete) warnings.push('Mètres de plancher manquants sur au moins une mission : le coût du chargement est partagé à parts égales.');
    result.set(mission.id, {
      totalMeters: total / 100,
      incomplete,
      capacityMeters: capacity / 100,
      assumedCapacity: !trailer,
      trailerCode: trailer?.code ?? null,
      fillPercent: percent,
      over,
      group: group
        ? {
            id: group.id,
            reference: group.reference,
            missions: group.missions.map((m) => ({
              id: m.id, reference: m.reference, status: m.status, client: m.client.name, route: `${m.pickupCity} → ${m.deliveryCity}`,
              loadingMeters: m.loadingMeters?.toNumber() ?? null,
            })),
          }
        : null,
      warnings,
    });
  }
  return result;
}
