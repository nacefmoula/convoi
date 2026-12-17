import { BadRequestException, Body, Controller, Get, Patch, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { DriverDocumentType, Prisma, Role } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayNotEmpty, ArrayUnique, IsArray, IsEnum, IsInt, IsNumber, IsObject, Max, Min, ValidateNested } from 'class-validator';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, Roles } from '../../common/auth/decorators';
import { PrismaService } from '../../prisma/prisma.service';
import { AlertsService } from '../alerts/alerts.service';
import { AuditService } from '../audit/audit.service';
import { CRITERIA } from '../../common/rating';
import { COMPANY_DEFAULTS, Company, UpdateCompanyDto } from './company';
import { SettingsService } from './settings.service';

export class AlertThresholdsDto {
  /** @example [90, 60, 30, 7, 0] */
  @IsArray() @ArrayNotEmpty() @ArrayMaxSize(10) @IsInt({ each: true }) @Min(0, { each: true }) @Max(365, { each: true })
  thresholds: number[];
}

export class BlockingDocumentsDto {
  /** Types de documents qui empêchent de démarrer le service (liste vide : aucun blocage). */
  @IsArray() @ArrayUnique() @IsEnum(DriverDocumentType, { each: true })
  types: DriverDocumentType[];
}

/** Poids de chaque critère dans la note globale : de 0 (ignoré) à 10, deux décimales au plus. */
export class RatingCoefficientsInner {
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(10) PONCTUALITE: number;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(10) CONDUITE_ECO: number;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(10) TEMPS_TRAVAIL: number;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(10) TEMPS_CONDUITE: number;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(10) COMMUNICATION_CLIENT: number;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(10) RELATION_ENTREPRISE: number;
}

export class RatingCoefficientsDto {
  @IsObject() @ValidateNested() @Type(() => RatingCoefficientsInner)
  coefficients: RatingCoefficientsInner;
}

@ApiTags('settings')
@ApiBearerAuth()
@Roles(Role.SUPER_ADMIN)
@Controller('settings')
export class SettingsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly alerts: AlertsService,
    private readonly settings: SettingsService,
  ) {}

  @Get()
  list() {
    return this.prisma.appSetting.findMany({ orderBy: { key: 'asc' } });
  }

  @Put('alertThresholds')
  async setThresholds(@Body() dto: AlertThresholdsDto, @CurrentUser() actor: AuthUser) {
    const saved = await this.save('alertThresholds', [...new Set(dto.thresholds)].sort((a, b) => b - a), actor);
    await this.alerts.syncExpiry();
    return saved;
  }

  @Put('blockingDocuments')
  setBlockingDocuments(@Body() dto: BlockingDocumentsDto, @CurrentUser() actor: AuthUser) {
    return this.save('blockingDocuments', dto.types, actor);
  }

  /** Coefficients de la notation mensuelle. Les notes déjà saisies gardent les leurs jusqu'à leur prochaine correction. */
  @Put('ratingCoefficients')
  async setRatingCoefficients(@Body() { coefficients }: RatingCoefficientsDto, @CurrentUser() actor: AuthUser) {
    const values = Object.fromEntries(CRITERIA.map((c) => [c, coefficients[c]]));
    if (Object.values(values).every((v) => v === 0)) throw new BadRequestException('Au moins un coefficient doit être supérieur à zéro');
    await this.save('ratingCoefficients', values, actor);
    return this.settings.ratingCoefficients();
  }

  @Get('company')
  company() {
    return this.settings.company();
  }

  /** Identité et mentions légales, reprises dans les PDF. Les factures déjà émises ne changent pas. */
  @Patch('company')
  async setCompany(@Body() dto: UpdateCompanyDto, @CurrentUser() actor: AuthUser) {
    const changes = Object.entries(dto)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => [key, value ?? COMPANY_DEFAULTS[key as keyof Company]]);
    await this.save('company', { ...(await this.settings.company()), ...Object.fromEntries(changes) }, actor);
    return this.settings.company();
  }

  private save(key: string, value: Prisma.InputJsonValue, actor: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.appSetting.findUnique({ where: { key } });
      const after = await tx.appSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
      await this.audit.log({ actor, action: 'UPDATE', entity: 'AppSetting', entityId: key, before, after }, tx);
      return after;
    });
  }
}
