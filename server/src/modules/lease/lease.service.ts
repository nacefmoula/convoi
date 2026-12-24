import { detachEquipment } from '../equipment/equipment.helpers';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, VehicleStatus } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { addDays, daysBetween, toDate, today } from '../../common/dates';
import { LEASE_THRESHOLDS, addMonths, leaseEnd, wholeMonths } from '../../common/lease';
import { PrismaService } from '../../prisma/prisma.service';
import { AlertsService } from '../alerts/alerts.service';
import { AuditService } from '../audit/audit.service';
import { retirement } from '../fleet/retirement';
import { EndLeaseDto, ListLeasesDto, UpdateLeaseDto } from './lease.dto';

export type LeaseKind = 'truck' | 'trailer';
/** CLOSED = contrat terminé (restitué ou acheté) ; ENDED = date dépassée mais pas encore réglée. */
export type LeaseStatus = 'ACTIVE' | 'ENDING' | 'ENDED' | 'INCOMPLETE' | 'CLOSED';

const SOON = Math.max(...LEASE_THRESHOLDS);
/** Au moins 3 mois de recul avant de projeter les kilomètres à l'échéance. */
const MIN_DAYS_FOR_PROJECTION = 90;

type Sheet = Prisma.VehicleCostSheetGetPayload<{ include: { truck: { select: { id: true; code: true; plate: true; status: true; mileageKm: true } }; trailer: { select: { id: true; code: true; plate: true; status: true } } } }>;
const INCLUDE = {
  truck: { select: { id: true, code: true, plate: true, status: true, mileageKm: true } },
  trailer: { select: { id: true, code: true, plate: true, status: true } },
} as const;

/** Colonnes propres au contrat : vidées quand on supprime le contrat (erreur de saisie). */
const CONTRACT_COLUMNS = {
  rentMonths: null, rentEndDate: null, rentStartDate: null, lessor: null, contractNumber: null, contractKm: null, contractStartKm: null,
  extraKmMc: null, contactName: null, contactPhone: null, contactEmail: null,
  leaseOutcome: null, leaseEndedOn: null, leaseEndNote: null, active: true,
} as const;
/** Un nouveau contrat repart d'une fiche active, sans issue. */
const OPEN_CONTRACT = { leaseOutcome: null, leaseEndedOn: null, leaseEndNote: null, active: true } as const;
const MAX_MONTHS = 240;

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
        OR: [
          // Contrats en cours : seulement les véhicules encore au parc
          { holding: { in: ['LLD', 'LOA'] }, leaseOutcome: null, OR: [{ truck: { status: { not: 'RETIRED' } } }, { trailer: { status: { not: 'RETIRED' } } }] },
          // Contrats terminés : toujours consultables, même si le véhicule est parti
          { leaseOutcome: { not: null } },
        ],
      },
      include: INCLUDE,
    });
    const now = today();
    const all = sheets.map((sheet) => this.view(sheet, now)).sort(byEnd);
    const running = all.filter((l) => l.status !== 'ENDED' && l.status !== 'CLOSED');
    const next = running.find((l) => l.endDate && l.daysLeft! >= 0);
    const summary = {
      count: running.length,
      endingSoon: running.filter((l) => l.status === 'ENDING').length,
      monthlyRentCents: running.reduce((sum, l) => sum + l.monthlyRentCents, 0),
      next: next ? { kind: next.kind, vehicleId: next.vehicleId, code: next.code, endDate: next.endDate, daysLeft: next.daysLeft } : null,
    };
    const closed = all.filter((l) => l.status === 'CLOSED').sort((a, b) => (b.closedOn?.getTime() ?? 0) - (a.closedOn?.getTime() ?? 0));
    const shown = { all, running, ending: all.filter((l) => l.status === 'ENDING'), ended: all.filter((l) => l.status === 'ENDED'), closed }[view];
    return { summary, items: shown };
  }

  /** Contrat d'un véhicule, ou `lease: null` s'il n'est pas en location. */
  async get(kind: LeaseKind, id: string) {
    const vehicle = await this.findVehicle(kind, id);
    const sheet = await this.prisma.vehicleCostSheet.findUnique({ where: where(kind, id), include: INCLUDE });
    const isLease = sheet && (sheet.holding === 'LLD' || sheet.holding === 'LOA' || sheet.leaseOutcome);
    return { vehicle, lease: isLease ? this.view(sheet, today()) : null };
  }

  async save(kind: LeaseKind, id: string, dto: UpdateLeaseDto, actor: AuthUser) {
    await this.findVehicle(kind, id);
    const start = toDate(dto.rentStartDate) as Date;
    if (dto.contractKm && dto.contractKmPerYear) throw new BadRequestException('Indiquez les km contractuels au total ou par an, pas les deux');
    // Saisi par an ou au total : on stocke toujours le total sur la durée du contrat
    const contractKm = dto.contractKmPerYear ? Math.round((dto.contractKmPerYear * dto.rentMonths) / 12) : (dto.contractKm ?? null);
    if (contractKm !== null && contractKm > 5_000_000) throw new BadRequestException('Kilométrage contractuel trop élevé');
    const data = {
      ...OPEN_CONTRACT,
      holding: dto.holding,
      monthlyRentCents: dto.monthlyRentCents,
      rentMonths: dto.rentMonths,
      rentStartDate: start,
      // La fin est toujours calculée : début + durée - 1 jour
      rentEndDate: leaseEnd({ rentStartDate: start, rentMonths: dto.rentMonths, rentEndDate: null }),
      lessor: dto.lessor ?? null,
      contractNumber: dto.contractNumber ?? null,
      contractKm,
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

  /**
   * Termine le contrat, selon l'issue :
   * - RETURNED : véhicule restitué. La fiche coûts devient inactive (elle ne compte plus dans le prix de revient), tout est gardé.
   * - PURCHASED : option d'achat levée (LOA). La fiche passe en « achat » au prix de rachat, amorti ensuite.
   * - EXTENDED : prolongation. Le contrat continue avec la nouvelle fin et le nouveau loyer.
   * La comptabilité revoit la fiche coûts dans les trois cas.
   */
  async end(kind: LeaseKind, id: string, dto: EndLeaseDto, actor: AuthUser) {
    const vehicle = await this.findVehicle(kind, id);
    if (dto.retireVehicle && dto.outcome !== 'RETURNED') throw new BadRequestException('« Retiré » ne concerne que la restitution du véhicule');
    await this.prisma.$transaction(async (tx) => {
      const before = await tx.vehicleCostSheet.findUnique({ where: where(kind, id) });
      if (!before || before.holding === 'ACHAT') throw new NotFoundException("Ce véhicule n'a pas de contrat de location en cours");
      if (before.leaseOutcome) throw new ConflictException('Ce contrat est déjà terminé');
      const on = toDate(dto.date) ?? today();
      if (dto.outcome !== 'EXTENDED' && before.rentStartDate && on < before.rentStartDate) {
        throw new BadRequestException('La date de fin ne peut pas précéder le début du contrat');
      }
      let data: Prisma.VehicleCostSheetUncheckedUpdateInput;
      if (dto.outcome === 'RETURNED') {
        data = { leaseOutcome: 'RETURNED', leaseEndedOn: on, leaseEndNote: dto.note ?? null, active: false, toVerify: true };
        // Même transaction : si le véhicule ne peut pas être retiré, le contrat n'est pas terminé non plus
        if (dto.retireVehicle && vehicle.status !== 'RETIRED') await this.retire(tx, kind, id, vehicle.status, on, actor);
      } else if (dto.outcome === 'PURCHASED') {
        if (before.holding !== 'LOA') throw new BadRequestException("L'option d'achat n'existe qu'en LOA");
        data = {
          leaseOutcome: 'PURCHASED', leaseEndedOn: on, leaseEndNote: dto.note ?? null, toVerify: true,
          holding: 'ACHAT', purchasePriceCents: dto.purchasePriceCents, amortizationYears: dto.amortizationYears, residualValueCents: dto.residualValueCents ?? null,
        };
      } else {
        const months = this.monthsUntil(before, toDate(dto.endDate) as Date);
        const rentChanged = before.monthlyRentCents !== dto.monthlyRentCents;
        data = {
          rentMonths: months,
          rentEndDate: leaseEnd({ rentStartDate: before.rentStartDate, rentMonths: months, rentEndDate: null }),
          monthlyRentCents: dto.monthlyRentCents,
          ...(rentChanged ? { toVerify: true } : {}),
        };
      }
      const after = await tx.vehicleCostSheet.update({ where: { id: before.id }, data });
      await this.audit.log({ actor, action: 'UPDATE', entity: 'VehicleCostSheet', entityId: before.id, before, after }, tx);
    });
    // Les alertes de fin de contrat se ferment (restitué, acheté) ou se recalent sur la nouvelle date (prolongé)
    await this.alerts.syncExpiry();
    return this.get(kind, id);
  }

  /** Passe le véhicule en « Retiré » (comme sur sa fiche) au lendemain de la restitution, sauf s'il est encore affecté à un conducteur. */
  private async retire(tx: Prisma.TransactionClient, kind: LeaseKind, id: string, from: VehicleStatus, returnedOn: Date, actor: AuthUser) {
    const assigned = await tx.assignment.count({ where: { [kind === 'truck' ? 'truckId' : 'trailerId']: id, status: { in: ['PLANNED', 'ACTIVE'] }, endAt: { gte: new Date() } } });
    if (assigned) throw new ConflictException('Ce véhicule est affecté à un conducteur : terminez son affectation, ou décochez « Passer le véhicule en Retiré »');
    const data = { status: 'RETIRED' } as const;
    if (kind === 'truck') await tx.truck.update({ where: { id }, data: { ...data, ...retirement(from, 'RETIRED', addDays(returnedOn, 1)) } });
    else await tx.trailer.update({ where: { id }, data });
    await this.audit.log({ actor, action: 'UPDATE', entity: kind === 'truck' ? 'Truck' : 'Trailer', entityId: id, before: { status: from }, after: data }, tx);
    // Ses matériels sont détachés, comme quand on retire le véhicule depuis sa fiche
    await detachEquipment(tx, this.audit, kind === 'truck' ? { truckId: id } : { trailerId: id }, actor);
  }

  /** Durée en mois entiers jusqu'à la nouvelle fin : un contrat finit la veille d'un jour anniversaire de son début. */
  private monthsUntil(sheet: { rentStartDate: Date | null; rentMonths: number | null; rentEndDate: Date | null }, newEnd: Date): number {
    const start = sheet.rentStartDate;
    if (!start) throw new BadRequestException('Renseignez d\'abord la date de début du contrat');
    const current = leaseEnd(sheet);
    if (current && newEnd <= current) throw new BadRequestException('La nouvelle fin doit être postérieure à la fin actuelle');
    const next = addDays(newEnd, 1);
    const raw = (next.getUTCFullYear() - start.getUTCFullYear()) * 12 + (next.getUTCMonth() - start.getUTCMonth());
    const months = [raw, raw + 1, raw - 1].find((m) => m > 0 && addDays(addMonths(start, m), -1).getTime() === newEnd.getTime());
    if (!months) throw new BadRequestException('La fin doit tomber la veille d\'un jour anniversaire du début (durée en mois entiers)');
    if (months > MAX_MONTHS) throw new BadRequestException(`Durée trop longue (${MAX_MONTHS} mois au plus)`);
    return months;
  }

  /**
   * Supprime le contrat : uniquement pour corriger une erreur de saisie. Le véhicule repasse en « achat » sur la fiche coûts
   * (active, à revoir par la comptabilité). Pour un contrat réellement terminé, utiliser « Terminer le contrat ». Le contrat reste dans le journal.
   */
  async remove(kind: LeaseKind, id: string, actor: AuthUser) {
    await this.findVehicle(kind, id);
    await this.prisma.$transaction(async (tx) => {
      const before = await tx.vehicleCostSheet.findUnique({ where: where(kind, id) });
      if (!before || (before.holding === 'ACHAT' && !before.leaseOutcome)) throw new NotFoundException("Ce véhicule n'a pas de contrat de location");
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
    const closed = sheet.leaseOutcome !== null;
    const status: LeaseStatus = closed ? 'CLOSED' : daysLeft === null ? 'INCOMPLETE' : daysLeft < 0 ? 'ENDED' : daysLeft <= SOON ? 'ENDING' : 'ACTIVE';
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
      // Après un rachat la fiche est en « achat » : le contrat, lui, était une LOA
      holding: (sheet.leaseOutcome === 'PURCHASED' ? 'LOA' : sheet.holding) as 'LLD' | 'LOA',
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
      contractKmPerYear: sheet.contractKm && durationMonths ? Math.round((sheet.contractKm * 12) / durationMonths) : null,
      startKm: sheet.contractStartKm,
      currentKm,
      drivenKm,
      extraKmMc: sheet.extraKmMc,
      projectedKm,
      projectedOverrunCents,
      outcome: sheet.leaseOutcome,
      closedOn: sheet.leaseEndedOn,
      closeNote: sheet.leaseEndNote,
      purchase: sheet.leaseOutcome === 'PURCHASED' ? { priceCents: sheet.purchasePriceCents, amortizationYears: sheet.amortizationYears, residualValueCents: sheet.residualValueCents } : null,
      active: sheet.active,
      contact: { name: sheet.contactName, phone: sheet.contactPhone, email: sheet.contactEmail },
      toVerify: sheet.toVerify,
    };
  }
}

const where = (kind: LeaseKind, id: string) => (kind === 'truck' ? { truckId: id } : { trailerId: id });
/** Fin la plus proche d'abord ; les contrats sans date de fin en dernier. */
const byEnd = (a: { endDate: Date | null; code: string }, b: { endDate: Date | null; code: string }) =>
  (a.endDate?.getTime() ?? Infinity) - (b.endDate?.getTime() ?? Infinity) || a.code.localeCompare(b.code);
