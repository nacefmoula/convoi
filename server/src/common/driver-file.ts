import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

/** Avant d'écrire sur la fiche d'un conducteur : elle existe, et elle n'a pas été anonymisée (rien ne doit s'y ajouter ensuite). */
export async function assertDriverFileOpen(db: Prisma.TransactionClient, driverIds: string | string[]) {
  const ids = [driverIds].flat();
  const drivers = await db.driver.findMany({ where: { id: { in: ids } }, select: { anonymizedAt: true } });
  if (drivers.length !== ids.length) throw new NotFoundException('Conducteur introuvable');
  if (drivers.some((d) => d.anonymizedAt)) throw new ConflictException('Ce conducteur a été anonymisé : sa fiche ne se modifie plus');
}
