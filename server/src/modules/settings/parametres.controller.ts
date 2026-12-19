import { BadRequestException, Body, Controller, Get, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { DriverDocumentType, Role } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayNotEmpty, ArrayUnique, IsArray, IsBoolean, IsEnum, IsInt, IsNotEmpty, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, Roles } from '../../common/auth/decorators';
import { AlertsService } from '../alerts/alerts.service';
import { DRIVER_DOCUMENT_LABELS } from '../alerts/expiry-alerts';
import { SettingsService } from './settings.service';
import { TEMPLATE_DEFAULTS, TEMPLATE_VARIABLES, Templates, UpdateTemplatesDto, checkTemplate } from './templates';

// ---------- Documents : seuils et blocage par type ----------

export class DocumentTypeSettingDto {
  @IsEnum(DriverDocumentType)
  type: DriverDocumentType;

  /** Seuils propres à ce type, en jours avant l'échéance ; `null` : ceux par défaut. */
  @IsOptional() @IsArray() @ArrayNotEmpty() @ArrayMaxSize(10) @IsInt({ each: true }) @Min(0, { each: true }) @Max(365, { each: true })
  thresholds: number[] | null;

  /** Un document échu ou manquant de ce type empêche de démarrer le service. */
  @IsBoolean()
  blocking: boolean;
}

export class DocumentSettingsDto {
  /** Seuils par défaut (types sans réglage propre). */
  @IsOptional() @IsArray() @ArrayNotEmpty() @ArrayMaxSize(10) @IsInt({ each: true }) @Min(0, { each: true }) @Max(365, { each: true })
  defaults?: number[];

  @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => DocumentTypeSettingDto)
  types: DocumentTypeSettingDto[];
}

// ---------- Check-lists d'état des lieux ----------

export class ChecklistItemDto {
  /** Absent pour un nouveau point ; un point existant garde son code (les anciens états des lieux y font référence). */
  @IsOptional() @IsString() @Matches(/^C\d{1,3}$/)
  code?: string;

  @IsString() @IsNotEmpty() @MaxLength(80)
  label: string;
}

export class ChecklistsDto {
  @IsArray() @ArrayNotEmpty() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => ChecklistItemDto)
  truck: ChecklistItemDto[];

  @IsArray() @ArrayNotEmpty() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => ChecklistItemDto)
  trailer: ChecklistItemDto[];
}

const sortDays = (list: number[]) => [...new Set(list)].sort((a, b) => b - a);

/**
 * Paramètres réservés au SUPER_ADMIN : documents (seuils, blocage), check-lists d'état des lieux, modèles de documents.
 * Chaque modification est écrite dans le journal d'audit (avant / après).
 */
@ApiTags('settings')
@ApiBearerAuth()
@Roles(Role.SUPER_ADMIN)
@Controller('settings')
export class ParametresController {
  constructor(
    private readonly settings: SettingsService,
    private readonly alerts: AlertsService,
  ) {}

  // ----- Documents -----

  @Get('documents')
  async documents() {
    const [defaults, custom, blocking] = await Promise.all([
      this.settings.alertThresholds(),
      this.settings.customThresholds(),
      this.settings.blockingDocuments(),
    ]);
    return {
      defaults,
      types: Object.values(DriverDocumentType).map((type) => ({
        type,
        label: DRIVER_DOCUMENT_LABELS[type],
        thresholds: custom[type] ?? defaults,
        custom: Boolean(custom[type]),
        blocking: blocking.includes(type),
      })),
    };
  }

  @Put('documents')
  async setDocuments(@Body() dto: DocumentSettingsDto, @CurrentUser() actor: AuthUser) {
    const types = dto.types.map((t) => t.type);
    if (new Set(types).size !== types.length) throw new BadRequestException('Un type de document ne peut être réglé qu’une fois');
    if (dto.defaults) await this.settings.save('alertThresholds', sortDays(dto.defaults), actor);
    await this.settings.save(
      'documentThresholds',
      Object.fromEntries(dto.types.filter((t) => t.thresholds).map((t) => [t.type, sortDays(t.thresholds!)])),
      actor,
    );
    await this.settings.save('blockingDocuments', dto.types.filter((t) => t.blocking).map((t) => t.type), actor);
    await this.alerts.syncExpiry(); // les alertes suivent les nouveaux seuils
    return this.documents();
  }

  // ----- Check-lists d'état des lieux -----

  @Get('checklists')
  async checklists() {
    const { truck, trailer } = await this.settings.checklists();
    return { truck, trailer };
  }

  /** Remplace les deux listes. Les codes existants sont conservés ; un nouveau point reçoit le code suivant. */
  @Put('checklists')
  async setChecklists(@Body() dto: ChecklistsDto, @CurrentUser() actor: AuthUser) {
    const before = await this.settings.checklists();
    const clean = (target: 'truck' | 'trailer') => {
      const known = new Set(before[target].map((i) => i.code));
      const items = dto[target];
      const labels = items.map((i) => i.label.trim());
      if (new Set(labels.map((l) => l.toLowerCase())).size !== labels.length) throw new BadRequestException('Deux points portent le même libellé');
      const used = items.flatMap((i) => (i.code ? [i.code] : []));
      if (new Set(used).size !== used.length) throw new BadRequestException('Deux points portent le même code');
      if (used.some((code) => !known.has(code))) throw new BadRequestException('Code de point inconnu : laissez-le vide pour un nouveau point');
      // Un code retiré ne sert plus jamais : les anciens états des lieux et les applications déjà ouvertes y font référence
      let next = Math.max(before.nextCode?.[target] ?? 0, ...[...known, ...used].map((c) => Number(c.slice(1))), 0) + 1;
      return items.map((item, i) => ({ code: item.code ?? `C${next++}`, label: labels[i] }));
    };
    const truck = clean('truck');
    const trailer = clean('trailer');
    const highest = (items: { code: string }[]) => Math.max(0, ...items.map((i) => Number(i.code.slice(1))));
    const nextCode = { truck: Math.max(highest(truck), before.nextCode?.truck ?? 0), trailer: Math.max(highest(trailer), before.nextCode?.trailer ?? 0) };
    await this.settings.save('checklists', { truck, trailer, nextCode }, actor);
    return { truck, trailer };
  }

  // ----- Modèles de documents -----

  @Get('templates')
  async templates() {
    return { values: await this.settings.templates(), defaults: TEMPLATE_DEFAULTS, variables: TEMPLATE_VARIABLES };
  }

  @Put('templates')
  async setTemplates(@Body() dto: UpdateTemplatesDto, @CurrentUser() actor: AuthUser) {
    const current = await this.settings.templates();
    const next: Templates = { ...current };
    for (const key of Object.keys(TEMPLATE_DEFAULTS) as (keyof Templates)[]) {
      const sent = dto[key];
      if (sent === undefined) continue;
      // Vide ou null : retour à la valeur par défaut (pour le devis, « rien » est la valeur par défaut)
      next[key] = sent === null || (sent.trim() === '' && key !== 'quoteFooter') ? TEMPLATE_DEFAULTS[key] : sent.trim() === '' ? '' : checkTemplate(key, sent);
    }
    await this.settings.save('documentTemplates', next, actor);
    return this.templates();
  }
}
