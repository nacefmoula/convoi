import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, DriverOnly, Roles } from '../../common/auth/decorators';
import { CloseAlertDto, HideReadDto, ListAlertsDto } from './alerts.dto';
import { AlertsService } from './alerts.service';

@ApiTags('alerts')
@ApiBearerAuth()
@Roles(Role.EXPLOITATION, Role.RH, Role.PARC, Role.COMPTA)
@Controller()
export class AlertsController {
  constructor(private readonly alerts: AlertsService) {}

  @Get('alerts')
  list(@Query() query: ListAlertsDto, @CurrentUser() user: AuthUser) {
    return this.alerts.list(query, user);
  }

  /** Centre de notifications : l'état « lu » et « supprimé » est propre à chaque utilisateur. */
  @Post('alerts/read-all')
  @HttpCode(200)
  readAll(@CurrentUser() user: AuthUser) {
    return this.alerts.markAllRead(user);
  }

  @Delete('alerts')
  hideRead(@Query() _query: HideReadDto, @CurrentUser() user: AuthUser) {
    return this.alerts.hideRead(user);
  }

  @Post('alerts/:id/read')
  @HttpCode(200)
  read(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.alerts.markRead(id, user);
  }

  @Delete('alerts/:id')
  @HttpCode(204)
  hide(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.alerts.hide(id, user);
  }

  @Get('alerts/:id')
  get(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.alerts.get(id, user);
  }

  @Post('alerts/:id/take')
  @HttpCode(200)
  take(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.alerts.handle(id, 'IN_PROGRESS', user);
  }

  @Post('alerts/:id/close')
  @HttpCode(200)
  close(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CloseAlertDto, @CurrentUser() user: AuthUser) {
    return this.alerts.handle(id, 'CLOSED', user, dto.note);
  }

  @Get('me/alerts')
  @DriverOnly()
  mine(@CurrentUser() user: AuthUser) {
    return this.alerts.listForDriver(user.driverId!);
  }
}
