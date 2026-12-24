import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Prisma, Role } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, Roles } from '../../common/auth/decorators';
import { REMINDER_DEFAULTS, REMINDER_VARIABLES, ReminderSettingsDto, checkReminders } from '../settings/reminders';
import { SettingsService } from '../settings/settings.service';
import { DisputeDto, FormalNoticeDto, ListRemindersDto, PostedDto, ResolveReminderDto, SendReminderDto } from './reminders.dto';
import { RemindersService } from './reminders.service';

/** Relance des factures impayées : COMPTA et SUPER_ADMIN. */
@ApiTags('reminders')
@ApiBearerAuth()
@Roles(Role.COMPTA)
@Controller('reminders')
export class RemindersController {
  constructor(private readonly reminders: RemindersService) {}

  @Get()
  list(@Query() query: ListRemindersDto) {
    return this.reminders.list(query);
  }

  /** Envoie tout de suite les relances automatiques du jour (refusé si l'option est désactivée). */
  @Post('run')
  @HttpCode(200)
  run() {
    return this.reminders.runAutomatic();
  }

  @Get('invoices/:id')
  forInvoice(@Param('id', ParseUUIDPipe) id: string) {
    return this.reminders.forInvoice(id);
  }

  @Post('invoices/:id/send')
  @HttpCode(200)
  send(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SendReminderDto, @CurrentUser() actor: AuthUser) {
    return this.reminders.send(id, dto, actor);
  }

  /** Projet de mise en demeure en PDF : jamais envoyé par le logiciel. */
  @Post('invoices/:id/formal-notice')
  @HttpCode(200)
  formalNotice(@Param('id', ParseUUIDPipe) id: string, @Body() dto: FormalNoticeDto, @CurrentUser() actor: AuthUser) {
    return this.reminders.formalNotice(id, dto, actor);
  }

  @Post('invoices/:id/dispute')
  @HttpCode(200)
  openDispute(@Param('id', ParseUUIDPipe) id: string, @Body() dto: DisputeDto, @CurrentUser() actor: AuthUser) {
    return this.reminders.dispute(id, dto.reason, actor);
  }

  @Delete('invoices/:id/dispute')
  closeDispute(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.reminders.dispute(id, null, actor);
  }

  @Post(':id/posted')
  @HttpCode(200)
  posted(@Param('id', ParseUUIDPipe) id: string, @Body() dto: PostedDto, @CurrentUser() actor: AuthUser) {
    return this.reminders.posted(id, dto.sentOn, actor);
  }

  @Post(':id/resolve')
  @HttpCode(200)
  resolve(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ResolveReminderDto, @CurrentUser() actor: AuthUser) {
    return this.reminders.resolve(id, dto.sent, actor);
  }
}

/** Délais, textes, taux et envoi automatique : administrateur seulement. */
@ApiTags('settings')
@ApiBearerAuth()
@Roles(Role.SUPER_ADMIN)
@Controller('settings/reminders')
export class ReminderSettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get()
  async get() {
    return { values: await this.settings.reminders(), defaults: REMINDER_DEFAULTS, variables: REMINDER_VARIABLES };
  }

  @Put()
  async set(@Body() dto: ReminderSettingsDto, @CurrentUser() actor: AuthUser) {
    await this.settings.save('reminders', JSON.parse(JSON.stringify(checkReminders(dto))) as Prisma.InputJsonObject, actor);
    return this.get();
  }
}
