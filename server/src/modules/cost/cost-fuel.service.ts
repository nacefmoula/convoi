import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { CostFuelSource, CostYearSettings } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { daysBetween, toDate, today } from '../../common/dates';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { FuelPrice, fuelNetPrice } from './engine';
import { AddFuelPriceDto } from './cost.dto';
import { CostSettingsService } from './cost-settings.service';
import { FuelSourceError, FuelSourceService } from './fuel-source.service';

const SYSTEM = { id: null, ip: null };
const NATIONAL = 'FR';
const DEFAULT_ZONE = '38,69';

/** Résultat de la dernière tentative de relevé (gardé en mémoire : il sert à l'écran et à ne pas réessayer sans arrêt). */
export interface RefreshStatus {
  at: string;
  ok: boolean;
  error: string | null;
  manual: boolean;
}

export interface ZoneRefresh {
  zone: string;
  ok: boolean;
  priceTtcMc: number | null;
  stationCount: number | null;
  error: string | null;
}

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
  private readonly logger = new Logger(CostFuelService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: CostSettingsService,
    private readonly source: FuelSourceService,
  ) {}

  private lastRefresh: RefreshStatus | null = null;
  private running: Promise<ZoneRefresh[]> | null = null;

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

  /**
   * Prix du gazole d'un jour passé (résultat de gestion : le carburant d'une mission se chiffre au prix de SON jour) :
   * le dernier relevé de la zone jusqu'à ce jour, sinon le premier relevé après, sinon le prix de référence actuel.
   * `day` indique le jour du relevé réellement utilisé.
   */
  async referenceOn(settings: CostYearSettings, day: Date): Promise<FuelReference> {
    if (settings.fuelMode === 'MANUAL' && settings.manualFuelPriceTtcMc) return this.reference(settings);
    const near =
      (await this.prisma.fuelPrice.findFirst({ where: { zone: settings.fuelZone, day: { lte: day } }, orderBy: [{ day: 'desc' }, { createdAt: 'desc' }] })) ??
      (await this.prisma.fuelPrice.findFirst({ where: { zone: settings.fuelZone, day: { gt: day } }, orderBy: [{ day: 'asc' }, { createdAt: 'desc' }] }));
    if (!near) return this.reference(settings);
    const base = await this.reference(settings, near.priceTtcMc);
    return { ...base, source: near.source, day: near.day.toISOString().slice(0, 10), ageDays: Math.abs(daysBetween(near.day, day)), zone: near.zone, stationCount: near.stationCount };
  }

  /** Dernier prix enregistré pour une zone (le plus récent jour, puis le dernier ajouté). */
  latest(zone: string) {
    return this.prisma.fuelPrice.findFirst({ where: { zone }, orderBy: [{ day: 'desc' }, { createdAt: 'desc' }] });
  }

  /** Paramètres de l'année en cours (ou la plus récente avant) ; `null` tant qu'aucune année n'est saisie. */
  async currentSettings(): Promise<CostYearSettings | null> {
    try {
      return (await this.settings.packFor()).settings;
    } catch (error) {
      if (error instanceof ConflictException) return null;
      throw error;
    }
  }

  async overview() {
    const settings = await this.currentSettings();
    if (!settings) return { zone: null, mode: null, current: null, national: await this.latest(NATIONAL), history: [], lastRefresh: this.lastRefresh };
    const [history, national] = await Promise.all([
      this.prisma.fuelPrice.findMany({ where: { zone: settings.fuelZone }, orderBy: [{ day: 'desc' }, { createdAt: 'desc' }], take: 30 }),
      this.latest(NATIONAL),
    ]);
    let current: FuelReference | null = null;
    try {
      current = await this.reference(settings);
    } catch {
      current = null; // aucun prix : l'écran invite à en saisir un
    }
    return { zone: settings.fuelZone, mode: settings.fuelMode, current, national, history, lastRefresh: this.lastRefresh };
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

  /**
   * Relève le prix moyen du gazole sur la zone des paramètres, puis sur toute la France, et l'ajoute à l'historique
   * (une ligne par zone et par jour : un second relevé le même jour remplace le premier).
   * Ne lève jamais d'erreur à cause de la source : en cas d'échec, la dernière valeur enregistrée reste utilisée.
   * Deux demandes en même temps partagent le même relevé.
   */
  refresh(actor: { id: string | null; ip: string | null } = SYSTEM): Promise<ZoneRefresh[]> {
    this.running ??= this.doRefresh(actor).finally(() => (this.running = null));
    return this.running;
  }

  /** Vrai s'il manque le relevé du jour pour la zone et que la dernière tentative remonte à plus d'une heure. */
  async isDue(): Promise<boolean> {
    const settings = await this.currentSettings();
    if (!settings || settings.fuelMode !== 'LIVE') return false;
    if (this.lastRefresh && Date.now() - Date.parse(this.lastRefresh.at) < 3_600_000) return false;
    const done = await this.prisma.fuelPrice.count({ where: { zone: settings.fuelZone, day: today(), source: 'LIVE' } });
    return done === 0;
  }

  private async doRefresh(actor: { id: string | null; ip: string | null }): Promise<ZoneRefresh[]> {
    const settings = await this.currentSettings();
    const zone = settings?.fuelZone ?? DEFAULT_ZONE;
    const results: ZoneRefresh[] = [];
    for (const [name, departments] of [[zone, zone.split(',')], [NATIONAL, []]] as [string, string[]][]) {
      try {
        const { priceTtcMc, stationCount } = await this.source.average(departments);
        await this.saveLive(name, priceTtcMc, stationCount, actor);
        results.push({ zone: name, ok: true, priceTtcMc, stationCount, error: null });
      } catch (error) {
        const message = error instanceof FuelSourceError ? error.message : 'Relevé impossible';
        if (!(error instanceof FuelSourceError)) this.logger.error(error);
        results.push({ zone: name, ok: false, priceTtcMc: null, stationCount: null, error: message });
      }
    }
    const failed = results.find((r) => !r.ok);
    this.lastRefresh = { at: new Date().toISOString(), ok: !failed, error: failed?.error ?? null, manual: actor.id !== null };
    return results;
  }

  private async saveLive(zone: string, priceTtcMc: number, stationCount: number, actor: { id: string | null; ip: string | null }) {
    const day = today();
    await this.prisma.$transaction(async (tx) => {
      const before = await tx.fuelPrice.findFirst({ where: { zone, day, source: 'LIVE' } });
      const after = before
        ? await tx.fuelPrice.update({ where: { id: before.id }, data: { priceTtcMc, stationCount } })
        : await tx.fuelPrice.create({ data: { day, zone, priceTtcMc, stationCount, source: 'LIVE' } });
      await this.audit.log({ actor, action: before ? 'UPDATE' : 'CREATE', entity: 'FuelPrice', entityId: after.id, before, after }, tx);
    });
  }
}
