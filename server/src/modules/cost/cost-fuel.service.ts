import { ConflictException, Injectable } from '@nestjs/common';
import { CostFuelSource, CostYearSettings } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { daysBetween, toDate, today } from '../../common/dates';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { FuelPrice, fuelNetPrice } from './engine';
import { AddFuelPriceDto } from './cost.dto';
import { CostSettingsService } from './cost-settings.service';

export interface FuelReference {
  ttcMc: number;
  /** D'où vient le prix : saisi pour ce calcul, relevé en ligne, ou saisi à la main. */
  source: 'OVERRIDE' | CostFuelSource;
  /** Jour du prix (AAAA-MM-JJ), à afficher quand il est ancien : « prix du JJ/MM ». */
  day: string | null;
  ageDays: number | null;
  zone: string | null;
  stationCount: number | null;
  net: FuelPrice;
}

@Injectable()
export class CostFuelService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: CostSettingsService,
  ) {}

  /**
   * Prix du gazole à utiliser. Ne dépend jamais d'une source externe en direct : on lit le dernier prix
   * enregistré (relevé ou saisi), puis, à défaut, le prix de carte des paramètres. Seule l'absence totale de prix bloque.
   */
  async reference(settings: CostYearSettings, overrideTtcMc?: number): Promise<FuelReference> {
    const net = (ttcMc: number) =>
      fuelNetPrice({
        ttcMc,
        vatRecoverable: settings.fuelVatRecoverable,
        vatRatePpm: settings.fuelVatRatePpm,
        cardDiscountPpm: settings.fuelCardDiscountPpm,
        ticpeRefundCentsPerHl: settings.ticpeRefundCentsPerHl,
      });
    const day = today();
    const ref = (ttcMc: number, source: FuelReference['source'], at: Date | null, zone: string | null, stationCount: number | null): FuelReference => ({
      ttcMc,
      source,
      day: at ? at.toISOString().slice(0, 10) : null,
      ageDays: at ? Math.max(0, daysBetween(at, day)) : null,
      zone,
      stationCount,
      net: net(ttcMc),
    });

    if (overrideTtcMc !== undefined) return ref(overrideTtcMc, 'OVERRIDE', day, null, null);
    const manual = settings.manualFuelPriceTtcMc;
    if (settings.fuelMode === 'MANUAL' && manual) return ref(manual, 'MANUAL', null, null, null);

    const latest = await this.latest(settings.fuelZone);
    if (latest) return ref(latest.priceTtcMc, latest.source, latest.day, latest.zone, latest.stationCount);
    if (manual) return ref(manual, 'MANUAL', null, null, null);
    throw new ConflictException({
      statusCode: 409,
      code: 'FUEL_PRICE_MISSING',
      message: 'Aucun prix du gazole : saisissez le prix de votre carte carburant dans Paramètres ou dans ce calcul',
    });
  }

  /** Dernier prix enregistré pour une zone (le plus récent jour, puis le dernier ajouté). */
  latest(zone: string) {
    return this.prisma.fuelPrice.findFirst({ where: { zone }, orderBy: [{ day: 'desc' }, { createdAt: 'desc' }] });
  }

  /** Paramètres de l'année en cours (ou la plus récente avant) ; `null` tant qu'aucune année n'est saisie. */
  private async currentSettings(): Promise<CostYearSettings | null> {
    try {
      return (await this.settings.packFor()).settings;
    } catch (error) {
      if (error instanceof ConflictException) return null;
      throw error;
    }
  }

  async overview() {
    const settings = await this.currentSettings();
    if (!settings) return { zone: null, mode: null, current: null, national: await this.latest('FR'), history: [] };
    const [history, national] = await Promise.all([
      this.prisma.fuelPrice.findMany({ where: { zone: settings.fuelZone }, orderBy: [{ day: 'desc' }, { createdAt: 'desc' }], take: 30 }),
      this.latest('FR'),
    ]);
    let current: FuelReference | null = null;
    try {
      current = await this.reference(settings);
    } catch {
      current = null; // aucun prix : l'écran invite à en saisir un
    }
    return { zone: settings.fuelZone, mode: settings.fuelMode, current, national, history };
  }

  async add(dto: AddFuelPriceDto, actor: AuthUser) {
    const zone = dto.zone ?? (await this.currentSettings())?.fuelZone ?? 'FR';
    const day = toDate(dto.day) ?? today();
    if (day.getTime() > today().getTime()) throw new ConflictException('La date du prix ne peut pas être dans le futur');
    return this.prisma.$transaction(async (tx) => {
      const after = await tx.fuelPrice.create({
        data: { day, zone, priceTtcMc: dto.priceTtcMc, stationCount: dto.stationCount ?? 0, source: 'MANUAL' },
      });
      await this.audit.log({ actor, action: 'CREATE', entity: 'FuelPrice', entityId: after.id, after }, tx);
      return after;
    });
  }
}
