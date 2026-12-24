import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { CostFuelService } from './cost-fuel.service';
import { driverInput, vehicleInput } from './cost-inputs';
import { CostSettingsService } from './cost-settings.service';
import { CostSheetsService } from './cost-sheets.service';
import { ListCalculationsDto, TripDto } from './cost.dto';
import { computeTrip, employerCost, structureShareCents, vehicleCost } from './engine';

export const DISCLAIMER = 'Estimation de gestion. Les taux sociaux et fiscaux doivent être validés par votre expert-comptable.';

const MAX_STORED_CENTS = 2_000_000_000; // 20 millions d'euros : au-delà, une faute de frappe que la base refuserait

const missing = (what: string) =>
  new ConflictException({ statusCode: 409, code: 'COST_SHEET_MISSING', message: `Fiche coûts manquante : ${what}` });

@Injectable()
export class CostTripsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: CostSettingsService,
    private readonly fuel: CostFuelService,
    private readonly sheets: CostSheetsService,
  ) {}

  /** Calcule sans rien enregistrer. */
  async compute(dto: TripDto) {
    const pack = await this.settings.packFor(dto.year);
    const { settings } = pack;
    const fuel = await this.fuel.reference(settings, dto.fuelPriceTtcMc);

    const [truck, trailer, driver] = await Promise.all([
      this.prisma.truck.findUnique({ where: { id: dto.truckId }, include: { costSheet: true } }),
      dto.trailerId ? this.prisma.trailer.findUnique({ where: { id: dto.trailerId }, include: { costSheet: true } }) : null,
      this.prisma.driver.findUnique({ where: { id: dto.driverId }, include: { costSheet: true, user: { select: { firstName: true, lastName: true } } } }),
    ]);
    if (!truck) throw new NotFoundException('Camion introuvable');
    if (dto.trailerId && !trailer) throw new NotFoundException('Remorque introuvable');
    if (!driver) throw new NotFoundException('Conducteur introuvable');
    if (!truck.costSheet) throw missing(`camion ${truck.code}`);
    if (trailer && !trailer.costSheet) throw missing(`remorque ${trailer.code}`);
    if (!driver.costSheet) throw missing(`conducteur ${driver.user.firstName} ${driver.user.lastName}`);

    const activeTrucks = await this.prisma.truck.count({ where: { status: { not: 'RETIRED' } } });
    const truckCost = vehicleCost(vehicleInput(truck.costSheet, settings, fuel.net.netMc, structureShareCents(settings.structureCostCents, activeTrucks)));
    const trailerCost = trailer?.costSheet ? vehicleCost(vehicleInput(trailer.costSheet, settings, fuel.net.netMc, 0)) : null;
    const employer = employerCost(driverInput(driver.costSheet, settings, pack.contributions, pack.travelRates));

    const ckMc = truckCost.ck.totalMc + (trailerCost?.ck.totalMc ?? 0);
    const cjCentsPerDay = truckCost.cj.perDayCents + (trailerCost?.cj.perDayCents ?? 0);
    const ccCentsPerDay = employer.costPerDayCents;

    const trip = computeTrip({
      mode: dto.returnMode,
      outKm: dto.outKm,
      returnKm: dto.returnKm,
      outDays: dto.outDays,
      returnDays: dto.returnDays,
      tollsCents: dto.tollsCents,
      returnTollsCents: dto.returnTollsCents,
      extraFeesCents: dto.extraFeesCents,
      ckMc,
      ccCentsPerDay,
      cjCentsPerDay,
      emptyKmRatePpm: settings.emptyKmRatePpm,
      share: dto.returnMode === 'CHARGE' ? { basis: dto.shareBasis ?? 'KM', otherKm: dto.otherKm, otherDays: dto.otherDays } : undefined,
      priceCents: dto.priceCents,
      marginAlertPpm: settings.marginAlertPpm,
    });

    const toVerify = settings.toVerify || pack.contributions.some((c) => c.toVerify) || pack.travelRates.some((r) => r.toVerify);
    return {
      disclaimer: DISCLAIMER,
      settingsYear: settings.year,
      toVerify,
      fuel,
      // Les trois termes du trinôme, tels qu'utilisés (le détail des salaires reste sur la fiche conducteur)
      rates: {
        ckMc,
        ckParts: { truck: truckCost.ck, trailer: trailerCost?.ck ?? null },
        cjCentsPerDay,
        ccCentsPerDay,
      },
      truck: { id: truck.id, code: truck.code },
      trailer: trailer ? { id: trailer.id, code: trailer.code } : null,
      driver: { id: driver.id, name: `${driver.user.firstName} ${driver.user.lastName}`, reductionsMissing: driver.costSheet.reductionsAnnualCents === 0 },
      trip,
      warnings: [...truckCost.warnings, ...(trailerCost?.warnings ?? []), ...employer.warnings, ...trip.warnings],
    };
  }

  /** Calcule et enregistre : le résultat est figé avec l'année des paramètres et le prix du gazole du jour. */
  async save(dto: TripDto, actor: AuthUser) {
    const result = await this.compute(dto);
    if (Math.abs(result.trip.total.totalCents) > MAX_STORED_CENTS) throw new BadRequestException('Coût du trajet démesuré : vérifiez les péages, les frais et les km saisis');
    const input = JSON.parse(JSON.stringify(dto)) as Prisma.InputJsonObject;
    return this.prisma.$transaction(async (tx) => {
      const after = await tx.costCalculation.create({
        data: {
          label: dto.label,
          origin: dto.origin,
          destination: dto.destination,
          returnMode: dto.returnMode,
          truckId: dto.truckId,
          trailerId: dto.trailerId,
          driverId: dto.driverId,
          settingsYear: result.settingsYear,
          fuelPriceTtcMc: result.fuel.ttcMc,
          fuelPriceNetMc: result.fuel.net.netMc,
          fuelPriceDay: result.fuel.day ? new Date(`${result.fuel.day}T00:00:00Z`) : null,
          fuelPriceSource: result.fuel.source === 'OVERRIDE' ? 'MANUAL' : result.fuel.source,
          totalCostCents: result.trip.total.totalCents,
          priceCents: result.trip.priceCents,
          marginCents: result.trip.marginCents,
          input,
          result: JSON.parse(JSON.stringify(result)) as Prisma.InputJsonObject,
          createdById: actor.id,
        },
      });
      await this.audit.log({ actor, action: 'CREATE', entity: 'CostCalculation', entityId: after.id, after: { ...after, input: undefined, result: undefined } }, tx);
      return after;
    });
  }

  list({ limit }: ListCalculationsDto) {
    return this.prisma.costCalculation.findMany({
      orderBy: { createdAt: 'desc' },
      take: limit,
      select: {
        id: true, label: true, origin: true, destination: true, returnMode: true, settingsYear: true, totalCostCents: true,
        priceCents: true, marginCents: true, fuelPriceTtcMc: true, fuelPriceDay: true, createdAt: true,
      },
    });
  }

  async get(id: string) {
    const calculation = await this.prisma.costCalculation.findUnique({ where: { id } });
    if (!calculation) throw new NotFoundException('Calcul introuvable');
    return calculation;
  }

  async remove(id: string, actor: AuthUser) {
    await this.prisma.$transaction(async (tx) => {
      const before = await tx.costCalculation.findUnique({ where: { id } });
      if (!before) throw new NotFoundException('Calcul introuvable');
      if (await tx.quoteLine.count({ where: { costCalculationId: id } })) {
        throw new ConflictException('Ce calcul est relié à un devis : retirez-le du devis avant de le supprimer');
      }
      await tx.costCalculation.delete({ where: { id } });
      await this.audit.log({ actor, action: 'DELETE', entity: 'CostCalculation', entityId: id, before: { ...before, input: undefined, result: undefined } }, tx);
    });
  }
}
