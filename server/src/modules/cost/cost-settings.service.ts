import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { CostContribution, CostTravelRate, CostYearSettings, Prisma } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { parisDay } from '../../common/dates';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import {
  CreateContributionDto,
  CreateTravelRateDto,
  UpdateContributionDto,
  UpdateTravelRateDto,
  UpdateYearSettingsDto,
} from './cost.dto';

export interface YearPack {
  settings: CostYearSettings;
  contributions: CostContribution[];
  travelRates: CostTravelRate[];
}

@Injectable()
export class CostSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  currentYear(): number {
    return Number(parisDay(new Date()).slice(0, 4));
  }

  async years() {
    return this.prisma.costYearSettings.findMany({ orderBy: { year: 'desc' } });
  }

  /** Paramètres, cotisations et barème d'une année exacte. */
  async pack(year: number): Promise<YearPack> {
    const settings = await this.prisma.costYearSettings.findUnique({ where: { year } });
    if (!settings) throw new NotFoundException(`Aucun paramètre de prix de revient pour ${year}`);
    return this.packOf(settings);
  }

  /**
   * Paramètres à utiliser pour une année : celle demandée, sinon la plus récente avant elle.
   * (Un calcul de janvier ne doit pas échouer parce que l'année n'est pas encore saisie.)
   */
  async packFor(year: number = this.currentYear()): Promise<YearPack> {
    const settings = await this.prisma.costYearSettings.findFirst({ where: { year: { lte: year } }, orderBy: { year: 'desc' } });
    if (!settings) {
      throw new ConflictException({
        statusCode: 409,
        code: 'COST_SETTINGS_MISSING',
        message: `Aucun paramètre de prix de revient pour ${year} ni avant : renseignez-les dans Paramètres`,
      });
    }
    return this.packOf(settings);
  }

  /** Comme `packFor`, mais `null` quand aucune année n'est saisie (pour afficher une fiche sans la bloquer). */
  async packOrNull(year?: number): Promise<YearPack | null> {
    try {
      return await this.packFor(year);
    } catch (error) {
      if (error instanceof ConflictException) return null;
      throw error;
    }
  }

  private async packOf(settings: CostYearSettings): Promise<YearPack> {
    const [contributions, travelRates] = await Promise.all([
      this.prisma.costContribution.findMany({ where: { year: settings.year }, orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }] }),
      this.prisma.costTravelRate.findMany({ where: { year: settings.year }, orderBy: { code: 'asc' } }),
    ]);
    return { settings, contributions, travelRates };
  }

  /** Année plausible (comme dans les DTO) ; l'année est dans l'adresse, hors de la validation du corps. */
  private checkYear(year: number) {
    if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new BadRequestException('Année invalide (entre 2000 et 2100)');
  }

  async updateYear(year: number, dto: UpdateYearSettingsDto, actor: AuthUser) {
    this.checkYear(year);
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.costYearSettings.findUnique({ where: { year } });
      if (!before && dto.pmssMonthlyCents === undefined) {
        throw new BadRequestException({ statusCode: 400, code: 'PMSS_REQUIRED', message: 'Nouvelle année : le plafond mensuel de la Sécurité sociale (pmssMonthlyCents) est obligatoire' });
      }
      const after = before
        ? await tx.costYearSettings.update({ where: { year }, data: dto as Prisma.CostYearSettingsUncheckedUpdateInput })
        : await tx.costYearSettings.create({ data: { ...(dto as Omit<UpdateYearSettingsDto, 'pmssMonthlyCents'>), year, pmssMonthlyCents: dto.pmssMonthlyCents! } });
      await this.audit.log({ actor, action: before ? 'UPDATE' : 'CREATE', entity: 'CostYearSettings', entityId: String(year), before, after }, tx);
      return after;
    });
  }

  /** Copie les paramètres, cotisations et barème vers une autre année ; tout est à revérifier. */
  async duplicate(year: number, targetYear: number | undefined, actor: AuthUser) {
    const target = targetYear ?? year + 1;
    this.checkYear(target);
    if (target === year) throw new ConflictException('L’année de destination doit être différente');
    const source = await this.pack(year);
    if (await this.prisma.costYearSettings.findUnique({ where: { year: target } })) {
      throw new ConflictException(`Les paramètres ${target} existent déjà : modifiez-les directement`);
    }
    const note = `copie de ${year}`;
    await this.prisma.$transaction(async (tx) => {
      const { createdAt: _c, updatedAt: _u, ...settings } = source.settings;
      await tx.costYearSettings.create({ data: { ...settings, year: target, source: note, toVerify: true } });
      await tx.costContribution.createMany({
        data: source.contributions.map(({ id: _id, createdAt: _c2, updatedAt: _u2, ...c }) => ({ ...c, year: target, source: note, toVerify: true })),
      });
      await tx.costTravelRate.createMany({
        data: source.travelRates.map(({ id: _id, createdAt: _c3, updatedAt: _u3, ...r }) => ({ ...r, year: target, source: note, toVerify: true })),
      });
      await this.audit.log(
        {
          actor,
          action: 'CREATE',
          entity: 'CostYearSettings',
          entityId: String(target),
          after: { ...settings, year: target, copiedFrom: year, contributions: source.contributions.length, travelRates: source.travelRates.length },
        },
        tx,
      );
    });
    return this.pack(target);
  }

  /** Marque comme vérifiés (avec l'expert-comptable) les paramètres, cotisations et tarifs de l'année. */
  async verifyYear(year: number, actor: AuthUser) {
    await this.pack(year);
    await this.prisma.$transaction(async (tx) => {
      const [contributions, travelRates, settings] = await Promise.all([
        tx.costContribution.updateMany({ where: { year, toVerify: true }, data: { toVerify: false } }),
        tx.costTravelRate.updateMany({ where: { year, toVerify: true }, data: { toVerify: false } }),
        tx.costYearSettings.update({ where: { year }, data: { toVerify: false } }),
      ]);
      await this.audit.log(
        { actor, action: 'UPDATE', entity: 'CostYearSettings', entityId: String(year), after: { toVerify: false, verified: { contributions: contributions.count, travelRates: travelRates.count }, year: settings.year } },
        tx,
      );
    });
    return this.pack(year);
  }

  // ---------- Cotisations ----------
  contributions(year: number) {
    return this.prisma.costContribution.findMany({ where: { year }, orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }] });
  }

  async createContribution(dto: CreateContributionDto, actor: AuthUser) {
    await this.requireYear(dto.year);
    return this.prisma.$transaction(async (tx) => {
      const after = await tx.costContribution.create({ data: dto });
      await this.audit.log({ actor, action: 'CREATE', entity: 'CostContribution', entityId: after.id, after }, tx);
      return after;
    });
  }

  async updateContribution(id: string, dto: UpdateContributionDto, actor: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.costContribution.findUnique({ where: { id } });
      if (!before) throw new NotFoundException('Cotisation introuvable');
      if (dto.year !== undefined) await this.requireYear(dto.year);
      const after = await tx.costContribution.update({ where: { id }, data: dto as Prisma.CostContributionUncheckedUpdateInput });
      await this.audit.log({ actor, action: 'UPDATE', entity: 'CostContribution', entityId: id, before, after }, tx);
      return after;
    });
  }

  async deleteContribution(id: string, actor: AuthUser) {
    await this.prisma.$transaction(async (tx) => {
      const before = await tx.costContribution.findUnique({ where: { id } });
      if (!before) throw new NotFoundException('Cotisation introuvable');
      await tx.costContribution.delete({ where: { id } });
      await this.audit.log({ actor, action: 'DELETE', entity: 'CostContribution', entityId: id, before }, tx);
    });
  }

  // ---------- Barème des frais de route ----------
  travelRates(year: number) {
    return this.prisma.costTravelRate.findMany({ where: { year }, orderBy: { code: 'asc' } });
  }

  async createTravelRate(dto: CreateTravelRateDto, actor: AuthUser) {
    await this.requireYear(dto.year);
    return this.prisma.$transaction(async (tx) => {
      const after = await tx.costTravelRate.create({ data: dto });
      await this.audit.log({ actor, action: 'CREATE', entity: 'CostTravelRate', entityId: after.id, after }, tx);
      return after;
    });
  }

  async updateTravelRate(id: string, dto: UpdateTravelRateDto, actor: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.costTravelRate.findUnique({ where: { id } });
      if (!before) throw new NotFoundException('Tarif introuvable');
      if (dto.year !== undefined) await this.requireYear(dto.year);
      const after = await tx.costTravelRate.update({ where: { id }, data: dto as Prisma.CostTravelRateUncheckedUpdateInput });
      await this.audit.log({ actor, action: 'UPDATE', entity: 'CostTravelRate', entityId: id, before, after }, tx);
      return after;
    });
  }

  async deleteTravelRate(id: string, actor: AuthUser) {
    await this.prisma.$transaction(async (tx) => {
      const before = await tx.costTravelRate.findUnique({ where: { id } });
      if (!before) throw new NotFoundException('Tarif introuvable');
      await tx.costTravelRate.delete({ where: { id } });
      await this.audit.log({ actor, action: 'DELETE', entity: 'CostTravelRate', entityId: id, before }, tx);
    });
  }

  /** Une cotisation ou un tarif ne s'ajoute qu'à une année dont les paramètres existent. */
  private async requireYear(year: number) {
    if (!(await this.prisma.costYearSettings.findUnique({ where: { year }, select: { year: true } }))) {
      throw new NotFoundException(`Créez d’abord les paramètres ${year}`);
    }
  }
}
