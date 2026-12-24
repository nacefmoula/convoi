import { Prisma } from '@prisma/client';

/** Euros vers centimes entiers (la moitié monte) : la seule conversion du logiciel, pour que tous les écrans et exports arrondissent pareil. */
export const toCents = (euros: Prisma.Decimal.Value) => new Prisma.Decimal(euros).times(100).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP).toNumber();
