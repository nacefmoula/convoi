import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { daysBetween, toDate, today } from '../../common/dates';
import { LEASE_THRESHOLDS, leaseEnd, wholeMonths } from '../../common/lease';
import { PrismaService } from '../../prisma/prisma.service';
import { AlertsService } from '../alerts/alerts.service';
import { AuditService } from '../audit/audit.service';
import { ListLeasesDto, UpdateLeaseDto } from './lease.dto';

export type LeaseKind = 'truck' | 'trailer';
export type LeaseStatus = 'ACTIVE' | 'ENDING' | 'ENDED' | 'INCOMPLETE';

const SOON = Math.max(...LEASE_THRESHOLDS);
/** Au moins 3 mois de recul avant de projeter les kilomètres à l'échéance. */
const MIN_DAYS_FOR_PROJECTION = 90;

type Sheet = Prisma.VehicleCostSheetGetPayload<{ include: { truck: { select: { id: true; code: true; plate: true; status: true; mileageKm: true } }; trailer: { select: { id: true; code: true; plate: true; status: true } } } }>;
const INCLUDE = {
  truck: { select: { id: true, code: true, plate: true, status: true, mileageKm: true } },
  trailer: { select: { id: true, code: true, plate: true, status: true } },
} as const;

/** Colonnes propres au contrat : vidées quand on supprime le contrat. */
const CONTRACT_COLUMNS = {
  rentMonths: null, rentEndDate: null, rentStartDate: null, lessor: null, contractNumber: null, contractKm: null, contractStartKm: null,
  extraKmMc: null, contactName: null, contactPhone: null, contactEmail: null,
} as const;

/**
 * Contrats LLD / LOA. Ils vivent dans la fiche coûts du véhicule (`VehicleCostSheet`) : le loyer, la durée et la fin sont
 * les mêmes colonnes que celles du prix de revient, saisis une seule fois. Cet écran est réservé au parc (et à l'administrateur) :
 * il ne renvoie que les données du contrat, rien du reste de la fiche coûts.
 */
@Injectable()
export class LeaseService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly alerts: AlertsService,
  ) {}

  /** Tous les contrats des véhicules en service, avec le récapitulatif des contrats en cours. */
  async list({ view = 'all' }: ListLeasesDto) {
    const sheets = await this.prisma.vehicleCostSheet.findMany({
      where: {
        holding: { in: ['LLD', 'LOA'] },
        OR: [{ truck: { status: { not: 'RETIRED' } } }, { trailer: { status: { not: 'RETIRED' } } }],
      },
      include: INCLUDE,
    });
    const now = today();
    const all = sheets.map((sheet) => this.view(sheet, now)).sort(byEnd);
    const running = all.filter((l) => l.status !== 'ENDED');
    const next = running.find((l) => l.endDate && l.daysLeft! >= 0);
    const summary = {
      count: running.length,
      endingSoon: running.filter((l) => l.status === 'ENDING').length,
      monthlyRentCents: running.reduce((sum, l) => sum + l.monthlyRentCents, 0),
      next: next ? { kind: next.kind, vehicleId: next.vehicleId, code: next.code, endDate: next.endDate, daysLeft: next.daysLeft } : null,
    };
    const shown = { all, running, ending: all.filter((l) => l.status === 'ENDING'), ended: all.filter((l) => l.status === 'ENDED') }[view];
    return { summary, items: shown };
  }

  /** Contrat d'un véhicule, ou `lease: null` s'il n'est pas en location. */
  async get(kind: LeaseKind, id: string) {
    const vehicle = await this.findVehicle(kind, id);
    const sheet = await this.prisma.vehicleCostSheet.findUnique({ where: where(kind, id), include: INCLUDE });
    const isLease = sheet && (sheet.holding === 'LLD' || sheet.holding === 'LOA');
    return { vehicle, lease: isLease ? this.view(sheet, today()) : null };
  }

  async save(kind: LeaseKind, id: string, dto: UpdateLeaseDto, actor: AuthUser) {
    await this.findVehicle(kind, id);
    const start = toDate(dto.rentStartDate) as Date;
    const data = {
      holding: dto.holding,
      monthlyRentCents: dto.monthlyRentCents,
      rentMonths: dto.rentMonths,
      rentStartDate: start,
      // La fin est toujours calculée : début + durée - 1 jour
      rentEndDate: leaseEnd({ rentStartDate: start, rentMonths: dto.rentMonths, rentEndDate: null }),
      lessor: dto.lessor ?? null,
      contractNumber: dto.contractNumber ?? null,
      contractKm: dto.contractKm ?? null,
      contractStartKm: dto.contractStartKm ?? null,
      extraKmMc: dto.extraKmMc ?? null,
      contactName: dto.contactName ?? null,
      contactPhone: dto.contactPhone ?? null,
      contactEmail: dto.contactEmail ?? null,
    };
    await this.prisma.$transaction(async (tx) => {
      const before = await tx.vehicleCostSheet.findUnique({ where: where(kind, id) });
      // Un loyer modifié (ou une fiche créée ici) est à vérifier par la comptabilité, qui calcule le prix de revient
      const changedRent = !before || before.monthlyRentCents !== data.monthlyRentCents || before.holding !== data.holding;
      const full = { ...data, ...(changedRent ? { toVerify: true } : {}) };
      const after = await tx.vehicleCostSheet.upsert({
        where: where(kind, id),
        update: full,
        create: { ...full, ...where(kind, id) } as Prisma.VehicleCostSheetUncheckedCreateInput,
      });
      await this.audit.log({ actor, action: before ? 'UPDATE' : 'CREATE', entity: 'VehicleCostSheet', entityId: after.id, before, after }, tx);
    });
    await this.alerts.syncExpiry();
    return this.get(kind, id);
  }

  /** Supprime le contrat : le véhicule repasse en « achat » sur la fiche coûts, à revoir par la comptabilité. L'ancien contrat reste dans le journal. */
  async remove(kind: LeaseKind, id: string, actor: AuthUser) {
    await this.findVehicle(kind, id);
    await this.prisma.$transaction(async (tx) => {
      const before = await tx.vehicleCostSheet.findUnique({ where: where(kind, id) });
      if (!before || before.holding === 'ACHAT') throw new NotFoundException("Ce véhicule n'a pas de contrat de location");
      const after = await tx.vehicleCostSheet.update({ where: { id: before.id }, data: { ...CONTRACT_COLUMNS, holding: 'ACHAT', monthlyRentCents: 0, toVerify: true } });
      await this.audit.log({ actor, action: 'UPDATE', entity: 'VehicleCostSheet', entityId: before.id, before, after }, tx);
    });
    await this.alerts.syncExpiry();
    return this.get(kind, id);
  }

  private async findVehicle(kind: LeaseKind, id: string) {
    const select = { id: true, code: true, plate: true, status: true } as const;
    const vehicle = kind === 'truck' ? await this.prisma.truck.findUnique({ where: { id }, select }) : await this.prisma.trailer.findUnique({ where: { id }, select });
    if (!vehicle) throw new NotFoundException(kind === 'truck' ? 'Camion introuvable' : 'Remorque introuvable');
    return vehicle;
  }

  /** Un contrat tel que l'écran l'affiche : dates, avancement dans la durée et dans le kilométrage, projection. */
  private view(sheet: Sheet, now: Date) {
    const vehicle = sheet.truck ?? sheet.trailer!;
    const kind: LeaseKind = sheet.truck ? 'truck' : 'trailer';
    const start = sheet.rentStartDate;
    const end = leaseEnd(sheet);
    const daysLeft = end ? daysBetween(now, end) : null;
    const status: LeaseStatus = daysLeft === null ? 'INCOMPLETE' : daysLeft < 0 ? 'ENDED' : daysLeft <= SOON ? 'ENDING' : 'ACTIVE';
    const durationMonths = sheet.rentMonths ?? null;
    const monthsElapsed = start && durationMonths ? Math.min(durationMonths, wholeMonths(start, now)) : null;

    // Kilomètres : seulement pour un camion (la remorque n'a pas de compteur) dont le compteur de départ est connu
    const currentKm = sheet.truck ? sheet.truck.mileageKm : null;
    const drivenKm = currentKm !== null && sheet.contractStartKm !== null ? Math.max(0, currentKm - sheet.contractStartKm) : null;
    let projectedKm: number | null = null;
    let projectedOverrunCents: number | null = null;
    if (drivenKm !== null && start && end && sheet.contractKm) {
      const elapsedDays = daysBetween(start, now);
      if (elapsedDays >= MIN_DAYS_FOR_PROJECTION) {
        projectedKm = Math.round((drivenKm / elapsedDays) * (daysBetween(start, end) + 1));
        // 1 centime = 1 000 Mc
        projectedOverrunCents = sheet.extraKmMc ? Math.round((Math.max(0, projectedKm - sheet.contractKm) * sheet.extraKmMc) / 1000) : null;
      }
    }

    return {
      id: sheet.id,
      kind,
      vehicleId: vehicle.id,
      code: vehicle.code,
      plate: vehicle.plate,
      holding: sheet.holding as 'LLD' | 'LOA',
      lessor: sheet.lessor,
      contractNumber: sheet.contractNumber,
      monthlyRentCents: sheet.monthlyRentCents,
      startDate: start,
      endDate: end,
      daysLeft,
      status,
      durationMonths,
      monthsElapsed,
      contractKm: sheet.contractKm,
      startKm: sheet.contractStartKm,
      currentKm,
      drivenKm,
      extraKmMc: sheet.extraKmMc,
      projectedKm,
      projectedOverrunCents,
      contact: { name: sheet.contactName, phone: sheet.contactPhone, email: sheet.contactEmail },
      toVerify: sheet.toVerify,
    };
  }
}

const where = (kind: LeaseKind, id: string) => (kind === 'truck' ? { truckId: id } : { trailerId: id });
/** Fin la plus proche d'abord ; les contrats sans date de fin en dernier. */
const byEnd = (a: { endDate: Date | null; code: string }, b: { endDate: Date | null; code: string }) =>
  (a.endDate?.getTime() ?? Infinity) - (b.endDate?.getTime() ?? Infinity) || a.code.localeCompare(b.code);
