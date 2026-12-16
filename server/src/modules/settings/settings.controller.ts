import { Body, Controller, Get, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { ArrayMaxSize, ArrayNotEmpty, IsArray, IsInt, Max, Min } from 'class-validator';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, Roles } from '../../common/auth/decorators';
import { PrismaService } from '../../prisma/prisma.service';
import { AlertsService } from '../alerts/alerts.service';
import { AuditService } from '../audit/audit.service';

export class AlertThresholdsDto {
  /** @example [90, 60, 30, 7, 0] */
  @IsArray() @ArrayNotEmpty() @ArrayMaxSize(10) @IsInt({ each: true }) @Min(0, { each: true }) @Max(365, { each: true })
  thresholds: number[];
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
  ) {}

  @Get()
  list() {
    return this.prisma.appSetting.findMany({ orderBy: { key: 'asc' } });
  }

  @Put('alertThresholds')
  async setThresholds(@Body() dto: AlertThresholdsDto, @CurrentUser() actor: AuthUser) {
    const key = 'alertThresholds';
    const value = [...new Set(dto.thresholds)].sort((a, b) => b - a);
    const saved = await this.prisma.$transaction(async (tx) => {
      const before = await tx.appSetting.findUnique({ where: { key } });
      const after = await tx.appSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
      await this.audit.log({ actor, action: 'UPDATE', entity: 'AppSetting', entityId: key, before, after }, tx);
      return after;
    });
    await this.alerts.syncExpiry();
    return saved;
  }
}
