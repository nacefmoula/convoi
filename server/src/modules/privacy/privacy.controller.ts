import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { IsBoolean } from 'class-validator';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, Roles } from '../../common/auth/decorators';
import { Optional } from '../../common/validation';
import { SettingsService } from '../settings/settings.service';
import { PrivacyService } from './privacy.service';
import { RetentionDto } from './retention';

export class AnonymizeDriverDto {
  /** Confirme l'effacement avant la fin de la durée conseillée (sinon 409 `KEEP_LONGER`). */
  @Optional() @IsBoolean()
  early?: boolean;
}

/** Données personnelles : durées de conservation et anonymisation, réservées à l'administrateur. */
@ApiTags('privacy')
@ApiBearerAuth()
@Roles(Role.SUPER_ADMIN)
@Controller()
export class PrivacyController {
  constructor(
    private readonly privacy: PrivacyService,
    private readonly settings: SettingsService,
  ) {}

  @Get('settings/retention')
  overview() {
    return this.privacy.overview();
  }

  @Put('settings/retention')
  async save(@Body() dto: RetentionDto, @CurrentUser() actor: AuthUser) {
    await this.settings.save('retention', { ...dto }, actor);
    return this.privacy.overview();
  }

  @Post('drivers/:id/anonymize')
  @HttpCode(200)
  anonymize(@Param('id', ParseUUIDPipe) id: string, @Body() dto: AnonymizeDriverDto, @CurrentUser() actor: AuthUser) {
    return this.privacy.anonymizeDriver(id, dto.early === true, actor);
  }
}
