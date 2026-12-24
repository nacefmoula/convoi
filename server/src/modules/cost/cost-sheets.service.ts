import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, VehicleCostSheet } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { toDate } from '../../common/dates';
import { assertDriverFileOpen } from '../../common/driver-file';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { CostFuelService, FuelReference } from './cost-fuel.service';
import { driverInput, vehicleInput } from './cost-inputs';
import { CostSettingsService, YearPack } from './cost-settings.service';
import { UpdateDriverSheetDto, UpdateVehicleSheetDto } from './cost.dto';
import { EmployerCost, VehicleCost, employerCost, structureShareCents, vehicleCost } from './engine';

type Kind = 'truck' | 'trailer';
const NO_SETTINGS = 'Aucun paramètre de prix de revient pour cette année : renseignez-les dans Paramètres pour voir les calculs.';

@Injectable()
export class CostSheetsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: CostSettingsService,
    private readonly fuel: CostFuelService,
  ) {}

  // ---------- Camions et remorques ----------
  async vehicle(kind: Kind, id: string, year?: number) {
    const vehicle = await this.findVehicle(kind, id);
    const sheet = await this.prisma.vehicleCostSheet.findUnique({ where: kind === 'truck' ? { truckId: id } : { trailerId: id } });
    // Sans paramètres de l'année, la fiche reste lisible et modifiable : seuls les calculs manquent
    const pack = await this.settings.packOrNull(year);
    if (!pack) return { [kind]: vehicle, sheet, year: null, fuel: null, costs: null, warnings: [NO_SETTINGS] };
    return { [kind]: vehicle, sheet, year: pack.settings.year, ...(await this.vehicleCosts(kind, sheet, pack)), warnings: [] as string[] };
  }

  /** CK et CJ d'une fiche. Un prix du gazole manquant n'empêche pas l'affichage : le carburant est alors à 0, avec un avertissement. */
  async vehicleCosts(kind: Kind, sheet: VehicleCostSheet | null, pack: YearPack): Promise<{ fuel: FuelReference | null; costs: VehicleCost | null }> {
    // Contrat restitué : la fiche est gardée pour l'historique mais ne compte plus
    if (!sheet || !sheet.active) return { fuel: null, costs: null };
    let fuel: FuelReference | null = null;
    let fuelMissing = false;
    try {
      fuel = await this.fuel.reference(pack.settings);
    } catch (error) {
      if (!(error instanceof ConflictException)) throw error;
      fuelMissing = true;
    }
    const activeTrucks = await this.prisma.truck.count({ where: { status: { not: 'RETIRED' } } });
    const share = kind === 'truck' ? structureShareCents(pack.settings.structureCostCents, activeTrucks) : 0;
    const costs = vehicleCost(vehicleInput(sheet, pack.settings, fuel?.net.netMc ?? 0, share));
    if (fuelMissing && sheet.consumptionDeciL) costs.warnings.push('Prix du gazole manquant : carburant compté à 0.');
    return { fuel, costs };
  }

  async saveVehicle(kind: Kind, id: string, dto: UpdateVehicleSheetDto, actor: AuthUser) {
    await this.findVehicle(kind, id);
    const where = kind === 'truck' ? { truckId: id } : { trailerId: id };
    const { rentEndDate, ...rest } = dto;
    const data = { ...rest, ...(rentEndDate !== undefined ? { rentEndDate: toDate(rentEndDate) } : {}) } as Prisma.VehicleCostSheetUncheckedUpdateInput;
    await this.prisma.$transaction(async (tx) => {
      const before = await tx.vehicleCostSheet.findUnique({ where });
      const after = await tx.vehicleCostSheet.upsert({ where, update: data, create: { ...(data as Prisma.VehicleCostSheetUncheckedCreateInput), ...where } });
      await this.audit.log({ actor, action: before ? 'UPDATE' : 'CREATE', entity: 'VehicleCostSheet', entityId: after.id, before, after }, tx);
    });
    return this.vehicle(kind, id);
  }

  private async findVehicle(kind: Kind, id: string) {
    const select = { id: true, code: true, plate: true, status: true } as const;
    const vehicle = kind === 'truck' ? await this.prisma.truck.findUnique({ where: { id }, select }) : await this.prisma.trailer.findUnique({ where: { id }, select });
    if (!vehicle) throw new NotFoundException(kind === 'truck' ? 'Camion introuvable' : 'Remorque introuvable');
    return vehicle;
  }

  // ---------- Conducteurs ----------
  async driver(id: string, year?: number) {
    const driver = await this.findDriver(id);
    const sheet = await this.prisma.driverCostSheet.findUnique({ where: { driverId: id } });
    const pack = await this.settings.packOrNull(year);
    if (!pack) return { driver, sheet, year: null, employer: null, toVerify: true, warnings: [NO_SETTINGS] };
    const employer = sheet ? employerCost(driverInput(sheet, pack.settings, pack.contributions, pack.travelRates)) : null;
    return { driver, sheet, year: pack.settings.year, employer, toVerify: pack.settings.toVerify || pack.contributions.some((c) => c.toVerify), warnings: [] as string[] };
  }

  async saveDriver(id: string, dto: UpdateDriverSheetDto, actor: AuthUser) {
    await assertDriverFileOpen(this.prisma, id);
    const data = { ...dto } as Prisma.DriverCostSheetUncheckedUpdateInput;
    await this.prisma.$transaction(async (tx) => {
      const before = await tx.driverCostSheet.findUnique({ where: { driverId: id } });
      const after = await tx.driverCostSheet.upsert({ where: { driverId: id }, update: data, create: { ...(data as Prisma.DriverCostSheetUncheckedCreateInput), driverId: id } });
      await this.audit.log({ actor, action: before ? 'UPDATE' : 'CREATE', entity: 'DriverCostSheet', entityId: after.id, before, after }, tx);
    });
    return this.driver(id);
  }

  private async findDriver(id: string) {
    const driver = await this.prisma.driver.findUnique({
      where: { id },
      select: { id: true, employeeNo: true, status: true, user: { select: { firstName: true, lastName: true } } },
    });
    if (!driver) throw new NotFoundException('Conducteur introuvable');
    return driver;
  }

  /** Coût employeur d'un conducteur pour une année donnée (utilisé par le calcul de trajet). */
  employerFor(sheet: Parameters<typeof driverInput>[0], pack: YearPack): EmployerCost {
    return employerCost(driverInput(sheet, pack.settings, pack.contributions, pack.travelRates));
  }
}
