import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { today } from '../../common/dates';
import { CRITERIA, addMonthsTo, globalScore, monthKey, monthOf, parseMonth } from '../../common/rating';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { SettingsService } from '../settings/settings.service';
import { SaveRatingDto } from './ratings.dto';

const INCLUDE = {
  scores: true,
  ratedBy: { select: { firstName: true, lastName: true } },
} satisfies Prisma.MonthlyRatingInclude;
type Row = Prisma.MonthlyRatingGetPayload<{ include: typeof INCLUDE }>;

const DRIVER = { id: true, status: true, user: { select: { firstName: true, lastName: true } } } as const;

@Injectable()
export class RatingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  coefficients() {
    return this.settings.ratingCoefficients();
  }

  /** Tous les conducteurs (hors sortis, sauf s'ils ont une note ce mois-là), avec leur note du mois et celle du mois d'avant. */
  async month(value: string) {
    const month = parseMonth(value);
    const previous = addMonthsTo(month, -1);
    const [drivers, ratings, before] = await Promise.all([
      this.prisma.driver.findMany({
        where: { OR: [{ status: { not: 'LEFT' } }, { ratings: { some: { month } } }] },
        select: DRIVER,
      }),
      this.prisma.monthlyRating.findMany({ where: { month }, include: INCLUDE }),
      this.prisma.monthlyRating.findMany({ where: { month: previous }, select: { driverId: true, globalScore: true } }),
    ]);
    const byDriver = new Map(ratings.map((r) => [r.driverId, r]));
    const last = new Map(before.map((r) => [r.driverId, Number(r.globalScore)]));
    const items = drivers
      .map((driver) => ({ driver, rating: byDriver.has(driver.id) ? view(byDriver.get(driver.id) as Row) : null, previous: last.get(driver.id) ?? null }))
      .sort((a, b) => a.driver.user.lastName.localeCompare(b.driver.user.lastName) || a.driver.user.firstName.localeCompare(b.driver.user.firstName));
    const scores = items.flatMap((i) => i.rating?.globalScore ?? []);
    return {
      month: monthKey(month),
      coefficients: await this.coefficients(),
      summary: {
        drivers: items.length,
        rated: scores.length,
        average: scores.length ? Math.round((scores.reduce((sum, s) => sum + s, 0) / scores.length) * 10) / 10 : null,
      },
      items,
    };
  }

  /** Les `months` derniers mois jusqu'au mois courant, du plus ancien au plus récent ; un mois sans note vaut `null`. */
  async history(driverId: string, months: number) {
    const driver = await this.prisma.driver.findUnique({ where: { id: driverId }, select: DRIVER });
    if (!driver) throw new NotFoundException('Conducteur introuvable');
    const end = monthOf(today());
    const start = addMonthsTo(end, -(months - 1));
    const ratings = await this.prisma.monthlyRating.findMany({ where: { driverId, month: { gte: start, lte: end } }, include: INCLUDE });
    const byMonth = new Map(ratings.map((r) => [monthKey(r.month), r]));
    const series = Array.from({ length: months }, (_, i) => {
      const key = monthKey(addMonthsTo(start, i));
      const rating = byMonth.get(key);
      return { month: key, rating: rating ? view(rating) : null };
    });
    const given = series.flatMap((s) => s.rating?.globalScore ?? []);
    return {
      driver,
      coefficients: await this.coefficients(),
      series,
      average: given.length ? Math.round((given.reduce((sum, s) => sum + s, 0) / given.length) * 10) / 10 : null,
    };
  }

  /**
   * Saisit ou corrige la note d'un mois. Une nouvelle note reçoit les coefficients en vigueur ; une note corrigée GARDE ceux de
   * sa saisie (modifier les coefficients dans les Paramètres ne change jamais une note existante). Pour adopter les coefficients
   * actuels, il faut le demander explicitement : `recalculate`.
   */
  async save(driverId: string, value: string, dto: SaveRatingDto, actor: AuthUser) {
    const month = parseMonth(value);
    if (month.getTime() > monthOf(today()).getTime()) throw new BadRequestException('On ne note pas un mois à venir');
    const criteria = dto.scores.map((s) => s.criterion);
    if (new Set(criteria).size !== CRITERIA.length || !CRITERIA.every((c) => criteria.includes(c))) {
      throw new BadRequestException('Les six critères doivent être notés, chacun une seule fois');
    }
    if (!(await this.prisma.driver.findUnique({ where: { id: driverId }, select: { id: true } }))) throw new NotFoundException('Conducteur introuvable');

    const current = await this.coefficients();

    return this.prisma.$transaction(async (tx) => {
      const before = await tx.monthlyRating.findUnique({ where: { driverId_month: { driverId, month } }, include: INCLUDE });
      const kept = new Map((before?.scores ?? []).map((s) => [s.criterion, Number(s.coefficient)]));
      const scores = dto.scores.map((s) => ({ criterion: s.criterion, score: s.score, coefficient: kept.get(s.criterion) ?? current[s.criterion], comment: s.comment ?? null }));
      const global = globalScore(scores);
      const rating = await tx.monthlyRating.upsert({
        where: { driverId_month: { driverId, month } },
        create: { driverId, month, globalScore: global, ratedById: actor.id },
        update: { globalScore: global, ratedById: actor.id },
      });
      await tx.monthlyRatingScore.deleteMany({ where: { ratingId: rating.id } });
      await tx.monthlyRatingScore.createMany({ data: scores.map((s) => ({ ...s, ratingId: rating.id })) });
      const after = await tx.monthlyRating.findUniqueOrThrow({ where: { id: rating.id }, include: INCLUDE });
      await this.audit.log({ actor, action: before ? 'UPDATE' : 'CREATE', entity: 'MonthlyRating', entityId: rating.id, before: before ? view(before) : undefined, after: view(after) }, tx);
      return view(after);
    });
  }

  /**
   * Recalcule une note avec les coefficients actuels (notes des critères inchangées). Demandé explicitement par la RH ;
   * écrit dans le journal avec `recalculated: true`.
   */
  async recalculate(driverId: string, value: string, actor: AuthUser) {
    const month = parseMonth(value);
    const current = await this.coefficients();
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.monthlyRating.findUnique({ where: { driverId_month: { driverId, month } }, include: INCLUDE });
      if (!before) throw new NotFoundException('Aucune note ce mois-là pour ce conducteur');
      if (before.scores.every((s) => Number(s.coefficient) === current[s.criterion])) {
        throw new ConflictException('Cette note utilise déjà les coefficients actuels');
      }
      const scores = before.scores.map((s) => ({ criterion: s.criterion, score: Number(s.score), coefficient: current[s.criterion] }));
      await tx.monthlyRating.update({ where: { id: before.id }, data: { globalScore: globalScore(scores), ratedById: actor.id } });
      for (const s of scores) await tx.monthlyRatingScore.update({ where: { ratingId_criterion: { ratingId: before.id, criterion: s.criterion } }, data: { coefficient: s.coefficient } });
      const after = await tx.monthlyRating.findUniqueOrThrow({ where: { id: before.id }, include: INCLUDE });
      await this.audit.log({ actor, action: 'UPDATE', entity: 'MonthlyRating', entityId: before.id, before: view(before), after: { ...view(after), recalculated: true } }, tx);
      return view(after);
    });
  }

  async remove(driverId: string, value: string, actor: AuthUser) {
    const month = parseMonth(value);
    const before = await this.prisma.monthlyRating.findUnique({ where: { driverId_month: { driverId, month } }, include: INCLUDE });
    if (!before) throw new NotFoundException('Aucune note ce mois-là pour ce conducteur');
    await this.prisma.$transaction(async (tx) => {
      await tx.monthlyRating.delete({ where: { id: before.id } });
      await this.audit.log({ actor, action: 'DELETE', entity: 'MonthlyRating', entityId: before.id, before: view(before) }, tx);
    });
    return { deleted: true };
  }
}

/** Une note telle que l'écran l'affiche : nombres (pas de texte), critères dans l'ordre. */
function view(row: Row) {
  const order = new Map(CRITERIA.map((c, i) => [c, i]));
  return {
    id: row.id,
    driverId: row.driverId,
    month: monthKey(row.month),
    globalScore: Number(row.globalScore),
    scores: [...row.scores]
      .sort((a, b) => (order.get(a.criterion) ?? 0) - (order.get(b.criterion) ?? 0))
      .map((s) => ({ criterion: s.criterion, score: Number(s.score), coefficient: Number(s.coefficient), comment: s.comment })),
    ratedBy: row.ratedBy,
    updatedAt: row.updatedAt,
  };
}
